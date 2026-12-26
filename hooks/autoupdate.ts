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
//
// A download is kept only while it may be of use: after a question or a failure that is tried again, for whichever
// window tries next (keptProgram); else it is emptied (clearDownloads).

import type { EngineInterface } from 'claude-code'
import { atom, read, update } from 'claude-code'

import type { AutoUpdate, Me, Setup, SetupError, Track } from '../types'
import { MGMT, PANE, dataDir, readCopy, reason, textOf } from './actions'
import { coreHome, forgetCore, markSetUpHere } from './core'
import { installedCoreVersion, isOlderVersion } from './coreversion'
import { t } from './messages'
import { isTrack } from './projectfile'
import { backgroundOf, parseSessions, projectKey } from './sessions'
import { INSTALL_MS, NO_SETUP, busyPhases, downloadFolder, isProjectSetUp, isStillChecked, isStillTheSame, jsonOf, modVersion, placesOf, programOf, readInstallLog, runCore, texts } from './setup'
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
/** How long the core is not asked again once it has said twice that a record cannot be read. */
const STUCK_MS = HOUR
/** How long one window's download keeps the others from starting theirs: longer than curl's own limit. */
const LEASE_MS = 15 * MINUTE

let isOn = false
/** Turned off since this copy was loaded, in another window (isStillOn). */
let isOffElsewhere = false
/** Off, and no download left (autoUpdateRound). */
let isCleared = false

/** The `autoUpdate` option as this copy of the module was loaded with it: anything but true is off. */
export function setAutoUpdate(value: unknown) {
  isOn = value === true
  isOffElsewhere = false
  isCleared = false
}

export const isAutoUpdateOn = () => isOn && !isOffElsewhere

/**
 * Whether it is on now, by the `/config` row itself: another window may have turned it off since this copy was loaded.
 * Asked before each download and right before an update is applied. An engine that does not list the row leaves it at
 * what this copy was loaded with. An update the core is at already is not stopped.
 */
async function isStillOn($: EngineInterface): Promise<boolean> {
  try {
    const row = (await $.config.list()).find(one => one.key === AUTO_ROW)
    if (row) isOffElsewhere = row.value !== true
  } catch {
    // Not to be told: as it was.
  }

  return isAutoUpdateOn()
}

/** Turns it on or off for this computer, as the `/config` row does: null, or why it was not saved. */
export async function saveAutoUpdate($: EngineInterface, value: boolean): Promise<string | null> {
  try {
    const result = await $.config.set({ key: AUTO_ROW, value })
    if ('deny' in result && result.deny) return result.deny
  } catch (err) {
    return reason(err)
  }
  setAutoUpdate(value)
  nextLook = 0
  if (!value) {
    await update($, auto, () => null)
    await clearAll($)
  }

  return null
}

/** `/pm auto-update on|off`; alone, it says how it stands. */
export async function changeAutoUpdate($: EngineInterface, wanted: string): Promise<string> {
  const value = /^(on|開|開啟)$/i.test(wanted) ? true : /^(off|關|關閉)$/i.test(wanted) ? false : null
  if (value === null) return t('auto.usage', { now: t(isAutoUpdateOn() ? 'auto.nowOn' : 'auto.nowOff') })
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
    // One that names no session, or has no list of steps, may have held an agent: it is as good as damaged (T-127, T-135).
    const copy = await readCopy($, file, isTrack)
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

// ── The downloads: about 100 MB each ──

/** An automatic update's own download, by its file's name (downloadOf); the first group is its version. */
const DOWNLOAD = /^auto-.*project-pm-(\d+\.\d+\.\d+)(?:\.exe)?$/
/** How old another window's download is before it is taken for left behind: no download or update takes so long. */
const LEFT_MS = 24 * HOUR

/** The download's name for a session: two windows never write to the same file, nor to the one a press of 更新 fills. */
const downloadOf = (id: string, name: string) => `auto-${id.replace(/[^\w-]/g, '_')}-${name}`

/** The downloads there are, but the empty ones. */
async function downloadsIn($: EngineInterface) {
  const folder = await downloadFolder($)
  const found = await $.fs.list(folder).catch(() => [])

  return found.flatMap(({ name, size, mtimeMs }) => {
    const version = DOWNLOAD.exec(name)?.[1]

    return version && size ? [{ file: `${folder}/${name}`, name, version, mtimeMs }] : []
  })
}

/** This version's program as any window has downloaded and checked it, and not used it up; or null. */
async function keptProgram($: EngineInterface, places: Places): Promise<string | null> {
  for (const { file, version } of await downloadsIn($)) if (version === places.version && (await isStillChecked($, file))) return file

  return null
}

/** Empties the downloads `isDone` is said of. One that is running, or cannot be written, waits for the next time. */
async function clearDownloads($: EngineInterface, isDone: (one: { name: string; version: string; mtimeMs: number }) => boolean) {
  for (const one of await downloadsIn($)) if (isDone(one)) await $.fs.write(one.file, '').catch(() => undefined)
}

/** How long the core's install lock may go without a sign, one every 2 s, before what held it is taken to have ended. */
const SIGN_MS = MINUTE
/** The install lock as last seen, and since when it stands without a new sign. */
let lockSeen: { mtimeMs: number; at: number } | null = null

/** Whether a window may be at a download, or the core at an update that runs one: each says so before it begins. */
async function isInUse($: EngineInterface): Promise<boolean> {
  const now = await $.clock.now()
  const sign = await $.fs.stat(`${await coreHome($)}/install-log.json.lock`).catch(() => null)
  if (!sign) lockSeen = null
  else if (lockSeen?.mtimeMs !== sign.mtimeMs) lockSeen = { mtimeMs: sign.mtimeMs, at: now }
  if (lockSeen && now - lockSeen.at < SIGN_MS) return true
  const lease = (await $.store.get('autoUpdateLease').catch(() => null)) as { until?: unknown } | null | undefined
  if (typeof lease?.until === 'number' && lease.until > now && lease.until <= now + LEASE_MS) return true
  for (const key of await $.store.keys().catch(() => [] as string[])) {
    if (!key.startsWith(recordKey(''))) continue
    const one = (await $.store.get(key).catch(() => null)) as Partial<AutoUpdate> | null | undefined
    // Written right before the core is started, which takes its lock a moment later.
    if (one?.state === 'applying' && typeof one.at === 'number' && now - one.at < INSTALL_MS) return true
  }

  return false
}

/** Turned off: no download is of use any more, but one that is in use is left for the next look. Whether all are gone. */
async function clearAll($: EngineInterface): Promise<boolean> {
  if (await isInUse($)) return false
  await clearDownloads($, () => true)

  return !(await downloadsIn($)).length
}

/** When the downloads left behind were last looked for. */
let sweptAt = 0

/**
 * Empties, once a day and right after an update, what is of no more use: this session's own, and what a window that is
 * gone left behind, of another version, or of any once this version is what the project runs (init keeps its own copy
 * of the program, which every other project takes then). Not at once as an update ends: another window may be starting
 * the same file for another project at that moment.
 */
async function sweep($: EngineInterface, self: Me, now: number, to: string, isUpToDate: boolean) {
  if (now - sweptAt < LEFT_MS) return
  sweptAt = now
  const own = downloadOf(self.id!, '')
  await clearDownloads($, one => (isUpToDate || one.version !== to) && (one.name.startsWith(own) || now - one.mtimeMs >= LEFT_MS))
}

/** This version is what the project runs now: the card says so, to reopen what is open, and what else the core had to say. */
async function settle($: EngineInterface, project: string, from: string, to: string, notes: string[] = []) {
  sweptAt = 0
  await $.store.delete(recordKey(project)).catch(() => undefined)
  await show($, null)
  // One that says so already, by a press, stays; what the core had to say goes on it too.
  const isSaid = (s: Setup) => s.phase === 'done' && s.project === project && s.upgrade?.to === to
  await update($, setup, (s): Setup => (busyPhases.has(s.phase) ? s : isSaid(s) ? (notes.length ? { ...s, notes } : s) : { phase: 'done', project, changes: [], notes, error: null, failed: [], upgrade: { from, to }, isAuto: true }))
}

/**
 * Has the setup card offer this version, which is where an automatic update says how it stands: the card outlives a
 * reload of the mod, and may still say that all is set up, or offer an older version (T-125). A failure of a press stays
 * until there is `isNews`, which shows a hidden card again too: the toast points there.
 */
async function offer($: EngineInterface, project: string, upgrade: { from: string; to: string }, isNews = false) {
  await update($, setup, (s): Setup => {
    if (s.project !== project || s.phase === 'unknown' || busyPhases.has(s.phase) || (s.phase === 'failed' && !isNews)) return s
    if (s.phase === 'ready' && s.upgrade?.to === upgrade.to) return isNews && s.isHidden ? { ...s, isHidden: false } : s

    return { phase: 'ready', project, changes: [], notes: [], error: null, failed: [], upgrade }
  })
}

/** Set up no more, as uninstall does it in another window or a terminal: the card offers no update, and is looked at anew. */
async function dropOffer($: EngineInterface, project: string) {
  await show($, null)
  await update($, setup, (s): Setup => (s.project === project && s.phase === 'ready' && s.upgrade ? NO_SETUP : s))
}

/** Why the core could not tell whether anyone is at work, and until when it is not asked again: it is the same each time. */
let stuck: { project: string; to: string; lines: string[]; until: number } | null = null

/** One look: updates the project where there is something to update and nothing stands in the way. When to look again, ms. */
async function look($: EngineInterface, self: Me, now: number): Promise<number> {
  const project = self.projectKey
  const to = await modVersion($)
  const kept = await readInstallLog($)
  // A record that cannot be read is said by the setup card. A project that is not set up is never set up here.
  if (!to || 'unread' in kept) return LOOK_MS
  if (!isProjectSetUp(kept.log, project)) {
    await dropOffer($, project)

    return LOOK_MS
  }
  const from = installedCoreVersion(kept.log, project)
  if (!from) return LOOK_MS
  const held = await recordOf($, project)
  if (!isOlderVersion(from, to)) {
    // Another window did it, or this one before it was loaded again: its card still offers the update, or it left a record.
    const card = await read($, setup)
    const said = card.project !== project ? null : card.phase === 'set' ? card.version : card.phase === 'done' ? card.upgrade?.to : null
    const old = held?.to === to ? held.from : card.project === project && card.phase === 'ready' && card.upgrade?.to === to ? card.upgrade.from : from === to && said && isOlderVersion(said, to) ? said : null
    if (old !== null) await settle($, project, old, to)
    else if (held) await $.store.delete(recordKey(project)).catch(() => undefined)
    await sweep($, self, now, to, true)

    return LOOK_MS
  }
  await sweep($, self, now, to, false)
  await offer($, project, { from, to })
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
    if (toast && isNews) {
      // It says to look at the card.
      await offer($, project, { from, to }, true)
      $.ui.toast(toast)
    }

    return LOOK_MS
  }
  /** Turned off meanwhile, in another window: nothing more is begun, and nothing is said of it. */
  const turnedOff = async () => {
    await show($, null)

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
  // One that is there already, whichever window got it, else a file of this session's own.
  const places: Places = { ...found, downloaded: (await keptProgram($, found)) ?? found.downloaded.replace(/[^/]*$/, name => downloadOf(self.id!, name)) }
  /** This session's own download is of no more use. */
  const letGo = () => clearDownloads($, one => one.name.startsWith(downloadOf(self.id!, '')))
  const isHere = (await isStillChecked($, places.installed)) || (await isStillChecked($, places.downloaded))
  if (!isHere) {
    if (!(await isStillOn($))) return turnedOff()
    if (!(await takesLease($, self, now))) return SOON_MS
    await show($, base)
  }
  const program = await programOf($, places, async bytes => {
    hasBegun = true
    await show($, { ...base, bytes })
  })
  if (!isHere) await $.store.delete('autoUpdateLease').catch(() => undefined)
  if (!isHere && !(await isStillOn($))) return turnedOff()
  if (program !== places.installed && program !== places.downloaded) return failed(program as SetupError)

  // ── Only while the project is idle ──
  const waits = async (lines: string[]) => {
    await show($, { ...base, state: 'waiting', at: 0, lines })

    return 0
  }
  const working = await workIn($, self, now)
  if (working.length) return waits(working)
  // The same answer would cost reading 100 MB, and a start of the core, each time.
  if (stuck?.project === project && stuck.to === to && now < stuck.until) {
    await waits(stuck.lines)

    return LOOK_MS
  }
  // Checked once more right before it changes anything, as 更新 does; that takes seconds, so who is at work is asked again.
  if (!(await isStillTheSame($, program, places))) return failed('checksum')
  const still = await workIn($, self, await $.clock.now())
  if (still.length) return waits(still)
  if (!(await isStillOn($))) return turnedOff()

  // ── Applied, by the core ──
  // Counted before it starts: one cut off (the app closed) is not tried again and again.
  const applying: AutoUpdate = { ...base, state: 'applying', at: await $.clock.now(), tries: tries + 1, nextAt: now + AGAIN_MS }
  await $.store.set(recordKey(project), applying)
  await show($, applying)
  markSetUpHere()
  const ran = await runCore($, program, ['update'], self.projectPath)
  const out = ran ? jsonOf(ran.stdout) : null
  forgetCore()
  const lines = texts(out?.lines)
  const notes = texts(out?.notes)
  if (out?.state === 'updated' || out?.state === 'current') {
    await settle($, project, from, to, notes)
    if (out.state === 'updated') $.ui.toast(t(notes.length ? 'auto.toastDoneNotes' : 'auto.toastDone', { project: self.projectName, version: to }))

    return LOOK_MS
  }
  if (out?.state === 'notSetUp') {
    // Setup was removed while this was under way: there is nothing to update, and nothing went wrong.
    await $.store.delete(recordKey(project)).catch(() => undefined)
    await dropOffer($, project)
    await letGo()

    return LOOK_MS
  }
  if (out?.state === 'busy') {
    if (before) await $.store.set(recordKey(project), before)
    else await $.store.delete(recordKey(project))
    // With what to do about it: a record that cannot be read stays so until someone sees to it. Once may be chance.
    const all = [...lines, ...notes]
    const isSame = notes.length > 0 && stuck?.project === project && stuck.to === to && JSON.stringify(stuck.lines) === JSON.stringify(all)
    stuck = notes.length ? { project, to, lines: all, until: isSame ? now + STUCK_MS : 0 } : null
    await waits(all)

    return SOON_MS
  }
  if (out?.state !== 'ask' && !lines.length) lines.push(t('auto.noAnswer'))
  // What else the core had to say, below what it asks about, or why it failed.
  if (notes.length) lines.push(t('setup.notes'), ...notes)
  if (out?.state === 'ask') return stop({ state: 'ask', lines, nextAt: now + AGAIN_MS }, t('auto.toastAsk', { project: self.projectName, version: to }))

  // Not tried again by itself: a press of 更新 gets its own.
  if (tries + 1 >= MAX_TRIES) await letGo()

  return failed('init', lines)
}

/** A look under way, set before the first await, and when the next one is due. */
let isLooking = false
let nextLook = 0

/**
 * The poll's part of it, one look at a time. Off, it only empties what downloads there are, once: `/config` loads the
 * mod anew as it turns it off, and nothing else would.
 */
export async function autoUpdateRound($: EngineInterface): Promise<void> {
  if (isLooking || (!isOn && isCleared)) return
  isLooking = true
  try {
    const now = await $.clock.now()
    if (now < nextLook) return
    if (!isOn) {
      nextLook = now + LOOK_MS
      isCleared = await clearAll($)

      return
    }
    const self = await read($, me)
    if (!self?.id || self.isScratch) return
    if (!self.isPm && !(await $.ui.panes()).some(pane => pane.id === PANE)) return
    nextLook = now + LOOK_MS
    // Turned off in another window: this one's card says so too.
    if (!(await isStillOn($))) {
      await show($, null)
      await clearAll($)

      return
    }
    const wait = await look($, self, now)
    nextLook = (await $.clock.now()) + wait
    if (!isAutoUpdateOn()) await clearAll($)
  } finally {
    isLooking = false
  }
}
