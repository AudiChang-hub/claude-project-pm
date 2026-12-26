// Automatic updates of the core (T-125, the user's decision of 2026-12-26; docs/design/v1-core.md 5.5). Off unless the
// person turns it on: then nothing here runs, and an older core's project gets the 更新 card alone, as before.
//
// On, a session that keeps a board (the PM, or one with the pane open) does what a press of 更新 does, for a project that
// is set up already and by an older core than this mod: it gets the program of the mod's version in the background,
// checked against SHA256SUMS (setup.ts), waits until the project is idle, and has it run `project-pm update`
// (core/src/update.ts). That applies it once however many windows ask, puts a failed one back, and changes nothing where
// a setting was not agreed to before: the person is asked on the card instead.
//
// Idle (workIn): no session of the project runs or did anything in the last two minutes, this one included, and none
// has an agent or a background command going; the core looks at the terminal's sessions itself. What cannot be told
// (the app does not answer, a record cannot be read) counts as at work.

import type { EngineInterface } from 'claude-code'
import { atom, read, update } from 'claude-code'

import type { AutoUpdate, Me, Setup, SetupError, Track } from '../types'
import { MGMT, PANE, dataDir, readCopy, reason, textOf } from './actions'
import { forgetCore, markSetUpHere } from './core'
import { installedCoreVersion, isOlderVersion } from './coreversion'
import { t } from './messages'
import { backgroundOf, parseSessions, projectKey } from './sessions'
import { NO_SETUP, busyPhases, isProjectSetUp, isStillChecked, isStillTheSame, jsonOf, modVersion, placesOf, programOf, readInstallLog, runCore, texts } from './setup'
import type { Places } from './setup'

const me = atom({ plugin: 'project-pm', key: 'me' } as const, null as Me | null)
const setup = atom({ plugin: 'project-pm', key: 'setup' } as const, NO_SETUP)
const auto = atom({ plugin: 'project-pm', key: 'autoUpdate' } as const, null as AutoUpdate | null)

/** The `/config` row of the `autoUpdate` option (plugin.json `userConfig`): off unless the person turned it on. */
const AUTO_ROW = 'project-pm.autoUpdate'

const MINUTE = 60_000
const HOUR = 60 * MINUTE
/** How long a session that just did something still counts as at work (core/src/update.ts QUIET_MS). */
export const QUIET_MS = 2 * MINUTE
/** A turn or an agent marked running for this long ended with its process (core/src/update.ts GONE_MS). */
const GONE_MS = 24 * HOUR
/** How often it is looked whether there is anything to update, and how soon again where another window is at it. */
const LOOK_MS = 5 * MINUTE
const SOON_MS = MINUTE
/** After an update that did not work: how long until the next try, and how many there are; offline, or before the release is out, is no try. */
const AGAIN_MS = 24 * HOUR
const OFFLINE_MS = HOUR
export const MAX_TRIES = 3
/** How long one window's download keeps the others from starting theirs: longer than curl's own limit. */
const LEASE_MS = 15 * MINUTE
/** How long `project-pm update` may take: init's own steps, and putting all of them back. */
const UPDATE_MS = 10 * MINUTE

let isOn = false

/** The `autoUpdate` option as this copy of the module was loaded with it: anything but true is off. */
export function setAutoUpdate(value: unknown) {
  isOn = value === true
}

export const isAutoUpdateOn = () => isOn

/** Turns it on or off for this computer, as the `/config` row does: null, or why it was not saved. */
export async function saveAutoUpdate($: EngineInterface, value: boolean): Promise<string | null> {
  try {
    const result = await $.config.set({ key: AUTO_ROW, value })
    if ('deny' in result && result.deny) return result.deny
  } catch (err) {
    return reason(err)
  }
  isOn = value
  nextLook = 0
  if (!value) await update($, auto, () => null)

  return null
}

/** `/pm auto-update on|off`; alone, it says how it stands. */
export async function changeAutoUpdate($: EngineInterface, wanted: string): Promise<string> {
  const value = /^(on|開|開啟)$/i.test(wanted) ? true : /^(off|關|關閉)$/i.test(wanted) ? false : null
  if (value === null) return t('auto.usage', { now: t(isOn ? 'auto.nowOn' : 'auto.nowOff') })
  const failure = await saveAutoUpdate($, value)
  if (failure !== null) return t('auto.notSaved', { reason: failure })

  return t(value ? 'auto.turnedOn' : 'auto.turnedOff')
}

/** What stopped a version's update for a project, kept for every window and the next start: they all go by it. */
const recordKey = (project: string) => `autoUpdate:${project}`

async function recordOf($: EngineInterface, project: string): Promise<AutoUpdate | null> {
  const kept = (await $.store.get(recordKey(project)).catch(() => null)) as AutoUpdate | null | undefined

  return kept && typeof kept === 'object' && kept.project === project && typeof kept.to === 'string' ? kept : null
}

/** What the card shows of it; the same again draws nothing. */
async function show($: EngineInterface, now: AutoUpdate | null) {
  await update($, auto, held => (JSON.stringify(held) === JSON.stringify(now) ? held : now))
}

/** Who is at work in this session's project, in words, or that it cannot be told; none when it is idle. */
export async function workIn($: EngineInterface, self: Me, now: number): Promise<string[]> {
  let mine
  try {
    const result = await $.mcp.call(MGMT, 'list_sessions', { limit: 100 })
    if (result.isError) throw new Error(textOf(result) || t('error.listFailed'))
    // The newest hundred: one that runs is among them. This session is not in the list.
    mine = parseSessions(textOf(result)).filter(one => one.id !== self.id && projectKey(one.cwd) === self.projectKey)
  } catch (err) {
    return [t('auto.unsure', { reason: reason(err) })]
  }
  const names = mine.filter(one => one.isRunning || !(now - Date.parse(one.lastActivityAt) >= QUIET_MS)).map(one => one.title)
  if (names.length) return names.map(title => t('auto.atWork', { title }))
  const lines: string[] = []
  for (const one of [{ id: self.id!, title: '' }, ...mine]) {
    const file = `${await dataDir($)}/sessions/${one.id}.json`
    const copy = await readCopy($, file)
    if (copy.state === 'none') continue
    if (copy.state !== 'sound') {
      lines.push(t('auto.unsure', { reason: copy.state === 'closed' ? copy.reason : file }))
      continue
    }
    const track = copy.file as Track
    const isLive = (at: number) => now - at < GONE_MS
    const hasAgents = Array.isArray(track.agents) && track.agents.some(a => a.state === 'running' && isLive(Math.max(a.startedAt, a.resumedAt ?? 0)))
    // The list says whether another session runs; of this one, only its own record does.
    const isInTurn = one.id === self.id && ((track.turnStartedAt !== undefined && isLive(track.turnStartedAt)) || now - (track.turnAt ?? 0) < QUIET_MS)
    if (isInTurn || hasAgents || backgroundOf(track, now).length) lines.push(one.id === self.id ? t('auto.selfAtWork') : t('auto.atWork', { title: one.title }))
  }

  return lines
}

/**
 * Whether this window is the one to download now. Only so that several do not each fetch 100 MB: each downloads to a file
 * of its own, and the core applies an update once, so two that both pass here do no harm.
 */
async function takesLease($: EngineInterface, self: Me, now: number): Promise<boolean> {
  const held = (await $.store.get('autoUpdateLease').catch(() => null)) as { until?: unknown } | null | undefined
  if (typeof held?.until === 'number' && held.until > now && held.until <= now + LEASE_MS) return false
  await $.store.set('autoUpdateLease', { by: self.id, until: now + LEASE_MS })
  const after = (await $.store.get('autoUpdateLease').catch(() => null)) as { by?: unknown } | null | undefined

  return after?.by === self.id
}

/** This version is what the project runs now: the card says so, and to reopen what is open. */
async function settle($: EngineInterface, project: string, from: string, to: string) {
  await $.store.delete(recordKey(project)).catch(() => undefined)
  await show($, null)
  await update($, setup, (s): Setup => (busyPhases.has(s.phase) || s.phase === 'done' ? s : { phase: 'done', project, changes: [], notes: [], error: null, failed: [], upgrade: { from, to }, isAuto: true }))
}

/** One look: updates the project where there is something to update and nothing stands in the way. When to look again, ms. */
async function look($: EngineInterface, self: Me, now: number): Promise<number> {
  const project = self.projectKey
  const to = await modVersion($)
  const kept = await readInstallLog($)
  // A record that cannot be read is said by the setup card. A project that is not set up is never set up here.
  if (!to || 'unread' in kept || !isProjectSetUp(kept.log, project)) return LOOK_MS
  const from = installedCoreVersion(kept.log, project)
  if (!from) return LOOK_MS
  const held = await recordOf($, project)
  if (!isOlderVersion(from, to)) {
    // Another window did it, or this one before it was loaded again: its card still offers the update, or it left a record.
    const card = await read($, setup)
    const old = held?.to === to ? held.from : card.project === project && card.phase === 'ready' && card.upgrade?.to === to ? card.upgrade.from : null
    if (old !== null) await settle($, project, old, to)
    else if (held) await $.store.delete(recordKey(project)).catch(() => undefined)

    return LOOK_MS
  }
  const before = held?.to === to ? held : null
  if (before && (now < before.nextAt || before.tries >= MAX_TRIES)) {
    await show($, before)

    return LOOK_MS
  }
  if (busyPhases.has((await read($, setup)).phase)) return 0

  const tries = before?.tries ?? 0
  const base: AutoUpdate = { project, from, to, state: 'downloading', at: now, error: null, lines: [], tries, nextAt: 0, bytes: null }
  /** Stops for now, and says so: kept for every window. A toast only for news, never for the same thing again. */
  const stop = async (change: Partial<AutoUpdate>, toast: string | null) => {
    const record = { ...base, ...change }
    await $.store.set(recordKey(project), record)
    await show($, record)
    const isNews = before?.state !== record.state || before.error !== record.error || (record.state === 'ask' && JSON.stringify(before.lines) !== JSON.stringify(record.lines))
    if (toast && isNews) $.ui.toast(toast)

    return LOOK_MS
  }
  /** The program's own download began: before that, a release that is not there yet (this mod may be newer) costs nothing. */
  let hasBegun = false
  const failed = (error: SetupError, lines: string[] = []) =>
    error === 'offline' || (error === 'download' && !hasBegun)
      ? stop({ state: 'failed', error, lines, nextAt: now + OFFLINE_MS }, null)
      : stop({ state: 'failed', error, lines, tries: error === 'platform' ? MAX_TRIES : tries + 1, nextAt: now + AGAIN_MS }, t('auto.toastFailed', { project: self.projectName, version: to }))

  // ── The program, in the background ──
  const found = await placesOf($)
  if (typeof found === 'string') return failed(found)
  // A file of this session's own: two windows never write to the same one, nor to the one a press of 更新 fills.
  const places: Places = { ...found, downloaded: found.downloaded.replace(/project-pm-(?=[^/]*$)/, `auto-${self.id!.replace(/[^\w-]/g, '_')}-project-pm-`) }
  const isHere = (await isStillChecked($, places.installed)) || (await isStillChecked($, places.downloaded))
  if (!isHere) {
    if (!(await takesLease($, self, now))) return SOON_MS
    await show($, base)
  }
  const program = await programOf($, places, async bytes => {
    hasBegun = true
    await show($, { ...base, bytes })
  })
  if (!isHere) await $.store.delete('autoUpdateLease').catch(() => undefined)
  if (program !== places.installed && program !== places.downloaded) return failed(program as SetupError)

  // ── Only while the project is idle ──
  const waits = async (lines: string[]) => {
    await show($, { ...base, state: 'waiting', at: 0, lines })

    return 0
  }
  const working = await workIn($, self, now)
  if (working.length) return waits(working)
  // Checked once more right before it changes anything, as 更新 does; that takes seconds, so who is at work is asked again.
  if (!(await isStillTheSame($, program, places))) return failed('checksum')
  const still = await workIn($, self, await $.clock.now())
  if (still.length) return waits(still)
  if (!isOn) return LOOK_MS

  // ── Applied, by the core ──
  // Counted before it starts: one cut off (the app closed) is not tried again and again.
  const applying: AutoUpdate = { ...base, state: 'applying', at: await $.clock.now(), tries: tries + 1, nextAt: now + AGAIN_MS }
  await $.store.set(recordKey(project), applying)
  await show($, applying)
  markSetUpHere()
  const ran = await runCore($, program, ['update'], self.projectPath, UPDATE_MS)
  const out = ran ? jsonOf(ran.stdout) : null
  forgetCore()
  const lines = texts(out?.lines)
  if (out?.state === 'updated' || out?.state === 'current') {
    await settle($, project, from, to)
    if (out.state === 'updated') $.ui.toast(t('auto.toastDone', { project: self.projectName, version: to }))
    // Nothing runs it any more, and the core keeps its own copy: 100 MB less.
    if (program === places.downloaded) await $.fs.write(places.downloaded, '').catch(() => undefined)

    return LOOK_MS
  }
  if (out?.state === 'busy') {
    if (before) await $.store.set(recordKey(project), before)
    else await $.store.delete(recordKey(project))
    await waits(lines)

    return SOON_MS
  }
  if (out?.state === 'ask') return stop({ state: 'ask', lines, nextAt: now + AGAIN_MS }, t('auto.toastAsk', { project: self.projectName, version: to }))

  return failed('init', lines.length ? lines : [t('auto.noAnswer')])
}

/** A look under way, set before the first await, and when the next one is due. */
let isLooking = false
let nextLook = 0

/** The poll's part of it: nothing at all while it is off, and one look at a time. */
export async function autoUpdateRound($: EngineInterface): Promise<void> {
  if (!isOn || isLooking) return
  isLooking = true
  try {
    const now = await $.clock.now()
    if (now < nextLook) return
    const self = await read($, me)
    if (!self?.id || self.isScratch) return
    if (!self.isPm && !(await $.ui.panes()).some(pane => pane.id === PANE)) return
    nextLook = now + LOOK_MS
    const wait = await look($, self, now)
    nextLook = (await $.clock.now()) + wait
  } finally {
    isLooking = false
  }
}
