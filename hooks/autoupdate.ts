// Automatic updates of the core (T-125, the user's decision of 2026-12-26; docs/design/v1-core.md 5.5). Off unless the
// person turns it on: then nothing here runs, and an older core's project gets the 更新 card alone, as before.
//
// On, a session that keeps a board (the PM, or one with the pane open) does what a press of 更新 does, for a project that
// is set up already and by an older core than this mod: it gets the program of the mod's version in the background,
// checked against SHA256SUMS (setup.ts), waits for this chat's own turn to end, and has it run `project-pm update`
// (core/src/update.ts). That applies it once however many windows ask, puts a failed one back, and changes nothing where
// a setting was not agreed to before: the person is asked on the card instead.
//
// Nobody else at work holds it up (T-257, the user's decision of 2027-01-01): not other chats, agents, background
// commands nor a terminal, as at a press of 更新. Who hands out work all day would never get one else. A session's record that
// cannot be read does (unreadRecords), here as in the core.
//
// A download is kept only while it may be of use: after a question or a failure that is tried again, for whichever
// window tries next (keptProgram); else it is emptied (clearDownloads).

import type { EngineInterface } from 'claude-code'
import { atom, read, update } from 'claude-code'

import type { Actor } from '../core/src/types'
import type { AutoUpdate, Me, Sessions, Setup, SetupError, Track } from '../types'
import { MGMT, PANE, dataDir, readCopy, reason, textOf } from './actions'
import { coreHome, forgetCore, markSetUpHere } from './core'
import { isOlderVersion } from './coreversion'
import { t } from './messages'
import { isTrack } from './projectfile'
import { BEHIND_MS, GONE_MS, parseSessions, projectKey } from './sessions'
import { INSTALL_MS, NO_SETUP, answerOf, appliedKey, busyPhases, changeCard, coreVersionNow, downloadFolder, forgetAuto, forgetUnsaved, isApplied, isPressFailure, isProjectSetUp, isSeen, isStillChecked, isWithin, keepOnCard, leftOf, markApplied, markWasSetUp, modVersion, notesOf, placesOf, programOf, endNotReady, isAwaited, isHeldBack, notReadyOf, showNotReady, spaceNotReady, readInstallLog, recordKey, recordOf, restOf, runCore, texts, unreadHow, whyNotRun, withoutAsks } from './setup'
import type { Places } from './setup'
import { isSavedOn, saveOption, savedSwitch } from './options'
import type { SavedSwitch } from './options'
import { readLeft, readTurns } from './turns'

const me = atom({ plugin: 'project-pm', key: 'me' } as const, null as Me | null)
const sessions = atom({ plugin: 'project-pm', key: 'sessions' } as const, { list: [], fetchedAt: 0, error: null } as Sessions)
const setup = atom({ plugin: 'project-pm', key: 'setup' } as const, NO_SETUP)
const auto = atom({ plugin: 'project-pm', key: 'autoUpdate' } as const, null as AutoUpdate | null)

const MINUTE = 60_000
const HOUR = 60 * MINUTE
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
/** The mod's store had the last word (options.ts), or could not be read: then nothing is downloaded. */
let isByStore = false
let isStoreUnread = false
/** The store took nothing as an update was last looked for (autoUpdateRound): none is made by itself until it does. */
let isStoreShut = false
/** Off, and no download left (autoUpdateRound). */
let isCleared = false

/** The `autoUpdate` option as this copy of the module was loaded with it: anything but true is off. */
export function setAutoUpdate(value: unknown) {
  isOn = value === true
  isOffElsewhere = false
  isByStore = false
  isCleared = false
  isStoreShut = false
  // On again, it waits for the turn that goes on then, as the card says (T-257).
  if (!isOn) readyAt = null
  forgetUnsaved()
}

export const isAutoUpdateOn = () => isOn && !isOffElsewhere && !isStoreUnread
/** Whether an update is made by itself: on, and what it has to keep of it can be kept. Else the person has the buttons, as where it is off. */
export const isAutoUpdateAtWork = () => isAutoUpdateOn() && !isStoreShut

/**
 * Whether it is on now, by what is saved: another window may have changed it since this copy was loaded. Asked before
 * each download and right before an update is applied. The store's word goes before the `/config` row's, unless an
 * organization holds the row (options.ts); a store that cannot be read counts as off until it can. Without either it stays at what this copy was loaded with. An
 * update the core is at already is not stopped.
 */
export async function isStillOn($: EngineInterface): Promise<boolean> {
  let saved: SavedSwitch | null
  try {
    saved = await savedSwitch($, 'autoUpdate')
    isStoreUnread = false
  } catch {
    isStoreUnread = true

    return false
  }
  if (!saved) {
    // The store's word was taken back by a change in a `/config` this window does not see: which way is not known here.
    if (isByStore) isOffElsewhere = true

    return isAutoUpdateOn()
  }
  // A row alone turns nothing on that was off as this copy was loaded; what the store said is taken back by it both ways.
  if (saved.isOn && !isAutoUpdateOn() && (saved.by !== 'row' || isByStore)) setAutoUpdate(true)
  isOffElsewhere = !saved.isOn
  isByStore = saved.by === 'store'

  return isAutoUpdateOn()
}

/** Turns it on or off for this computer: null, or why it was not saved. */
export async function saveAutoUpdate($: EngineInterface, value: boolean): Promise<string | null> {
  const failure = await saveOption($, 'autoUpdate', value)
  if (failure !== null) return failure
  setAutoUpdate(value)
  isStoreUnread = false
  nextLook = 0
  if (!value) {
    await putAway($, null, true)
    await clearAll($)
  }

  return null
}

/** `/pm auto-update on|off`; alone, it says how it stands. */
export async function changeAutoUpdate($: EngineInterface, wanted: string): Promise<string> {
  const value = /^(on|開|開啟)$/i.test(wanted) ? true : /^(off|關|關閉)$/i.test(wanted) ? false : null
  if (value === null) return t('auto.usage', { now: t((await isStillOn($)) ? 'auto.nowOn' : 'auto.nowOff') })
  const failure = await saveAutoUpdate($, value)
  if (failure !== null) return t('auto.notSaved', { reason: failure })

  return t(value ? 'auto.turnedOn' : 'auto.turnedOff')
}

/** When init last set the project up or updated it, as its log has it, ms; null where the log does not say. */
function setUpAt(log: object | null, project: string): number | null {
  const { entries } = (log ?? {}) as { entries?: { project?: unknown; at?: unknown }[] }
  const times = (entries ?? []).flatMap(one => (one.project === project && typeof one.at === 'number' ? [one.at] : []))

  return times.length ? Math.max(...times) : null
}

/**
 * Whether it was an automatic update that brought the project to `to`, and no press in another window nor `init` in a
 * terminal: one was begun right before the log's last change. A log without times says nothing against it.
 */
async function isByItself($: EngineInterface, log: object | null, project: string, to: string, held: AutoUpdate | null): Promise<boolean> {
  const at = setUpAt(log, project)
  if (at === null) return true
  const applied = (await $.store.get(appliedKey(project)).catch(() => null)) as { to?: unknown; at?: unknown } | null | undefined

  return [applied, held?.state === 'applying' ? held : null].some(one => one?.to === to && typeof one.at === 'number' && at >= one.at && at - one.at < INSTALL_MS)
}

/** Whether the person has set the project up again since a question or a failure: it is about what was before. That an update ran and the project is older still stays (`error` null). */
function isOver(held: AutoUpdate, log: object | null): boolean {
  const at = setUpAt(log, held.project)

  return at !== null && at > held.at && (held.state === 'ask' || (held.state === 'failed' && held.error !== null))
}

/**
 * Off, the card shows nothing of an automatic update any more, so none is kept as if it did (T-137): not what it asked,
 * above all. Where something of the person's is kept, by the one held or by `last`, goes on among the card's own notes.
 * `isJustOff`: the person turned them off here, right now.
 */
async function putAway($: EngineInterface, last: AutoUpdate | null = null, isJustOff = false) {
  const held = await read($, auto)
  for (const one of [held, last]) if (one) await keepOnCard($, one.project, leftOf(one))
  // A window loaded while they were off may come here after they are on again: what is asked by then is new.
  // While that is not known, it stays asked.
  if (!isStoreUnread && (isJustOff || isOn || !(await isSavedOn($, 'autoUpdate')))) await dropQuestions($, [held, last].flatMap(one => (one ? [one.project] : [])))
  if (held) await update($, auto, () => null)
}

/**
 * What an automatic update asked, of any project, is over once they are turned off (T-151): on again, the core is asked
 * anew, and asks only what still holds. `projects`: looked at too where the store does not list what it keeps.
 */
async function dropQuestions($: EngineInterface, projects: string[]) {
  const self = (await read($, me))?.projectKey
  const kept = (await $.store.keys().catch(() => [] as string[])).flatMap(key => (key.startsWith(recordKey('')) ? [key.slice(recordKey('').length)] : []))
  for (const project of new Set([...(self ? [self] : []), ...projects, ...kept])) {
    const record = await recordOf($, project)
    if (record?.state !== 'ask') continue
    const rest = restOf(record)
    await (rest ? $.store.set(recordKey(project), rest) : $.store.delete(recordKey(project))).catch(() => undefined)
  }
}

/** What the card shows of it; the same again draws nothing. Turned off meanwhile, it shows none. */
async function show($: EngineInterface, now: AutoUpdate | null) {
  if (!isAutoUpdateOn()) return putAway($, now)
  await update($, auto, held => (JSON.stringify(held) === JSON.stringify(now) ? held : now))
}

/** How many of this chat's turns have ended since this copy was loaded, and how many had as the program was there to be applied; null while none is. */
let turnsEnded = 0
let readyAt: number | null = null

/** A turn of this chat ended: an update that waited for it is applied now, also where the next turn begins at once (T-257). */
export async function turnEnded($: EngineInterface): Promise<void> {
  turnsEnded++
  if (readyAt === null) return
  nextLook = 0
  await autoUpdateRound($)
}

/** Since when it is not known whether a turn of this chat runs, as the app has not listed its chats to this process yet; null while it is. */
let unlistedAt: number | null = null

/**
 * Whether a turn of this chat goes on (turns.ts), or may. Its record alone is no proof: a turn cut off with its process
 * leaves its start there (T-293). It counts where the app's list says the same, also of a start this process did not
 * hear; and while nobody can tell: right after its start, which that list may be older than; until the app has listed
 * its chats, for BEHIND_MS at most; and after that only where this process may have begun it, for a day.
 */
async function isInTurn($: EngineInterface, self: Me, now: number): Promise<boolean> {
  const { isOld, fetchedAt, list } = await read($, sessions)
  const isListed = !isOld && fetchedAt !== 0
  unlistedAt = isListed ? null : (unlistedAt ?? now)
  if ((await readTurns($))(self.id)) return true
  const copy = await readCopy($, `${await dataDir($)}/sessions/${self.id}.json`, isTrack)
  const at = copy.state === 'sound' ? (copy.file as Track).turnStartedAt : undefined
  if (at === undefined) return false
  if (isWithin(now, at, BEHIND_MS)) return true
  if (unlistedAt === null) return list.some(one => one.id === self.id && one.isRunning)

  return isWithin(now, unlistedAt, BEHIND_MS) || (isWithin(now, at, GONE_MS) && (await readLeft($))(self.id, at))
}

/** The core's records of sessions that were looked at, by file: one is read again only once it is written anew (T-138). */
const actorSeen = new Map<string, { mtimeMs: number; isUnread: boolean }>()

/**
 * The records of this project's sessions, and the core's of any, that cannot be read, in words, and what to do; none
 * where all can. The core stops at its own too (core/src/update.ts), but to hear it costs reading its program of 100 MB.
 */
async function unreadRecords($: EngineInterface, self: Me): Promise<string[]> {
  const unread: string[] = []
  // An app that does not answer holds nothing up: whom it would name is not waited for.
  const listed = await $.mcp.call(MGMT, 'list_sessions', { limit: 100 }).then(result => (result.isError ? [] : parseSessions(textOf(result))), () => [])
  for (const id of [self.id!, ...listed.filter(one => one.id !== self.id && projectKey(one.cwd) === self.projectKey).map(one => one.id)]) {
    const file = `${await dataDir($)}/sessions/${id}.json`
    // One that names no session, or has no list of steps, is as good as damaged (T-127, T-135).
    const copy = await readCopy($, file, isTrack)
    if (copy.state === 'closed') unread.push(`${file}: ${copy.reason}`)
    else if (copy.state === 'damaged') unread.push(file)
  }
  const dir = `${await coreHome($)}/actors`
  for (const { name, mtimeMs } of await $.fs.list(dir).catch(() => [])) {
    if (!name.endsWith('.json')) continue
    const file = `${dir}/${name}`
    let seen = actorSeen.get(file)
    if (seen?.mtimeMs !== mtimeMs) {
      const { state } = await readCopy($, file, one => typeof (one as Partial<Actor>).id === 'string')
      seen = { mtimeMs, isUnread: state === 'damaged' || state === 'closed' }
      if (state !== 'closed') actorSeen.set(file, seen)
    }
    if (seen.isUnread) unread.push(file)
  }

  return unread.length ? [...unread.map(reason => t('auto.unsure', { reason })), t('auto.unsureHow')] : []
}

/** Whether a window is at a download, by what it said as it began. */
function isLeased(lease: { until?: unknown } | null | undefined, now: number): boolean {
  return typeof lease?.until === 'number' && isWithin(now, lease.until - LEASE_MS, LEASE_MS)
}

/**
 * Whether this window is the one to download now. Only so that several do not each fetch 100 MB: each downloads to a file
 * of its own, and the core applies an update once, so two that both pass here do no harm.
 */
async function takesLease($: EngineInterface, self: Me, now: number): Promise<boolean> {
  const held = (await $.store.get('autoUpdateLease').catch(() => null)) as { until?: unknown } | null | undefined
  if (isLeased(held, now)) return false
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
  if (lockSeen && isWithin(now, lockSeen.at, SIGN_MS)) return true
  const lease = (await $.store.get('autoUpdateLease').catch(() => null)) as { until?: unknown } | null | undefined
  if (isLeased(lease, now)) return true
  for (const key of await $.store.keys().catch(() => [] as string[])) {
    if (!key.startsWith(recordKey(''))) continue
    const one = (await $.store.get(key).catch(() => null)) as Partial<AutoUpdate> | null | undefined
    // Written right before the core is started, which takes its lock a moment later.
    if (one?.state === 'applying' && typeof one.at === 'number' && isWithin(now, one.at, INSTALL_MS)) return true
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
  if (isWithin(now, sweptAt, LEFT_MS)) return
  sweptAt = now
  const own = downloadOf(self.id!, '')
  await clearDownloads($, one => (isUpToDate || one.version !== to) && (one.name.startsWith(own) || now - one.mtimeMs >= LEFT_MS))
}

/**
 * `to` is what the project runs now: the card says so, to reopen what is open, and what else the core had to say.
 * `isAuto`: it was updated automatically, by this window or another. `left`: what the record of it, which goes, says of
 * where something of the person's is kept.
 */
async function settle($: EngineInterface, project: string, from: string, to: string, isAuto: boolean, left: string[], notes: string[] = []) {
  sweptAt = 0
  await markApplied($, project, to)
  await keepOnCard($, project, left)
  await $.store.delete(recordKey(project)).catch(() => undefined)
  await show($, null)
  // One that says so already, by a press, stays; what the core had to say goes on it too.
  const isSaid = (s: Setup) => s.phase === 'done' && s.project === project && s.upgrade?.to === to
  // Answered with 知道了 already (T-285): only something new the core has to say brings a card.
  const isOld = !notes.length && (await isSeen($, project, to))
  await changeCard($, s => (busyPhases.has(s.phase) ? s : isSaid(s) ? (notes.length ? { ...s, notes: notesOf(notes, s.notes) } : s) : isOld ? { phase: 'set', project, changes: [], notes: [], error: null, failed: [], version: to } : { phase: 'done', project, changes: [], notes, error: null, failed: [], upgrade: { from, to }, ...(isAuto ? { isAuto } : {}) }))
}

/**
 * Has the setup card offer this version, which is where an automatic update says how it stands: the card outlives a
 * reload of the mod, and may still say that all is set up, or offer an older version (T-125). `isNews` shows a hidden
 * card again too: the toast points there. What a press said stays, and the card has the news below it.
 */
async function offer($: EngineInterface, project: string, upgrade: { from: string; to: string }, isNews = false) {
  await changeCard($, s => {
    if (s.project !== project || s.phase === 'unknown' || busyPhases.has(s.phase) || isPressFailure(s)) return s
    if (s.phase === 'ready' && s.upgrade?.to === upgrade.to) {
      const isHidden = !!s.isHidden && !isNews
      // News takes the place of what a press asked before it (T-137).
      const card = isNews ? withoutAsks(s) : s

      return card === s && s.upgrade.from === upgrade.from && !!s.isHidden === isHidden ? s : { ...card, upgrade, isHidden }
    }

    return { phase: 'ready', project, changes: [], notes: [], error: null, failed: [], upgrade }
  })
}

/**
 * Set up no more, as uninstall does it in another window or a terminal: a card that says it is, offers an update, or
 * says that one did not work, is looked at anew. A removal that did not finish still says what is left.
 */
async function dropOffer($: EngineInterface, project: string) {
  await forgetAuto($, project)
  const isOfSetup = (s: Setup) => s.phase === 'set' || s.phase === 'done' || (s.phase === 'ready' && !!s.upgrade) || (s.phase === 'failed' && (s.error === 'log' || (!!s.upgrade && s.error !== 'remove')))
  await changeCard($, s => (s.project === project && isOfSetup(s) ? NO_SETUP : s))
}

/**
 * The project runs `version`, no older than this mod: another window updated it, a person did in a terminal, or this
 * window before it was loaded anew. A card that says otherwise, or a record left behind, is brought in line; `left` is
 * what that record says of where something of the person's is kept.
 */
async function follow($: EngineInterface, project: string, version: string, held: AutoUpdate | null, left: string[], log: object | null) {
  const card = await read($, setup)
  const isIts = card.project === project
  const said = !isIts ? undefined : card.phase === 'set' ? card.version : card.phase === 'done' ? card.upgrade?.to : card.phase === 'ready' || (isPressFailure(card) && card.error !== 'remove') ? card.upgrade?.from : undefined
  const isOldNews = said !== undefined && (card.phase === 'ready' || card.phase === 'failed' || isOlderVersion(said, version))
  const isAuto = await isByItself($, log, project, version, held)
  // One that was cut off as it was applied, and worked: this is where it is said.
  const isCutOff = held?.state === 'applying' && held.to === version && isAuto
  if (isOldNews || isCutOff) await settle($, project, said ?? held!.from, version, isAuto, left)
  else if (isIts && (card.phase === 'ready' || card.phase === 'removed' || (card.phase === 'failed' && card.error === 'log'))) {
    // It says that the project is not set up, or that this cannot be told.
    await changeCard($, s => (s.phase === card.phase && s.project === project ? { phase: 'set', project, changes: [], notes: [], error: null, failed: [], version } : s))
  }
  await keepOnCard($, project, left)
  await $.store.delete(recordKey(project)).catch(() => undefined)
  await show($, null)
}

/** What holds the core up that it says what to do about, since when, and until when it is not asked again: it is the same each time. */
let stuck: { project: string; to: string; lines: string[]; isPassing: boolean; since: number; until: number } | null = null
/** The update the core last said it could not do now, as another one is under way: once may be chance, then it is asked less often (T-138). */
let heldUp: string | null = null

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
  // The setup card may never look while the project is set up, as where it was set up in a terminal: seen here, a removal
  // later is known for one, and gets nothing ready by itself (T-167).
  await markWasSetUp($, project)
  const from = await coreVersionNow($, kept.log, self.projectPath, project)
  if (!from) return LOOK_MS
  const record = await recordOf($, project)
  const held = record && isOver(record, kept.log) ? null : record
  const isOlder = isOlderVersion(from, to)
  // Where something of the person's is kept still holds where that is of an earlier version of the mod, or the project
  // was brought up to date since, and in any case where this window's card says so (T-144).
  const shown = await read($, auto)
  const left = notesOf(leftOf(isOlder ? held : record), leftOf(shown?.project === project ? shown : null))
  if (!isOlder) {
    await follow($, project, from, held, left, kept.log)
    await sweep($, self, now, to, true)

    return LOOK_MS
  }
  await sweep($, self, now, to, false)
  const before = held?.to === to ? held : null
  const tries = before?.tries ?? 0
  const base: AutoUpdate = { project, from, to, state: 'downloading', at: now, error: null, lines: left, tries, nextAt: 0, bytes: null }
  /** Whether the core was started on it: from then on what it said is kept, whatever the log has. */
  let hasRun = false
  /** Stops for now, and says so: kept for every window. A toast only for news, never for the same thing again. */
  const stop = async (change: Partial<AutoUpdate>, toast: string | null) => {
    // A download takes minutes: the person may have updated the project, or removed its setup, meanwhile.
    const stands = hasRun ? kept : await readInstallLog($)
    if (!('unread' in stands) && !(isProjectSetUp(stands.log, project) && isOlderVersion((await coreVersionNow($, stands.log, self.projectPath, project)) ?? '', to))) return 0
    const record = { ...base, ...change, lines: [...(change.lines ?? []), ...base.lines] }
    await $.store.set(recordKey(project), record)
    await show($, record)
    const isNews = before?.state !== record.state || before.error !== record.error || (record.state === 'ask' && JSON.stringify(before.lines) !== JSON.stringify(record.lines))
    // A press asked the same, and its question is on the card: it is not asked twice (T-137).
    const { asks, notes } = await read($, setup)
    const isAsked = record.state === 'ask' && !!asks && record.lines.every(line => [...asks, t('setup.notes'), ...notes].includes(line))
    if (toast && isNews && !isAsked) {
      // It says to look at the card.
      await offer($, project, { from, to }, true)
      $.ui.toast(toast)
    }

    return LOOK_MS
  }
  /**
   * An update to this version ran, and the project is older by the log all the same (a setting it cannot reach, say, or
   * an older core that set the project up again since): whatever the reason, none is made by itself any more for this
   * version (T-125), and the card says what may be done (T-138).
   */
  const isStillOlder = (stands = from, notes: string[] = [], at = now) => stop({ state: 'failed', from: stands, at, lines: notes.length ? [t('setup.notes'), ...notes] : [], tries: MAX_TRIES, nextAt: at + AGAIN_MS }, t('auto.toastFailed', { project: self.projectName, version: to }))
  const card = await read($, setup)
  // By a press, in another window, or before this one was opened or loaded anew: it was made, and is not made again (T-144).
  const isMade = (card.phase === 'done' && card.project === project && card.upgrade?.to === to) || (await isApplied($, project, to))
  if (isMade && !(before?.state === 'failed' && before.error === null)) return isStillOlder()
  await offer($, project, { from, to })
  // A release GitHub does not have yet (T-206) is no try, and is asked for when it is due, not by this record's time.
  const awaited = await notReadyOf($, to)
  const isWaiting = isAwaited(awaited)
  if (isHeldBack(awaited, now, true)) {
    await spaceNotReady($, awaited)
    await showNotReady($, project, { from, to })
    await show($, before)

    return LOOK_MS
  }
  // What an earlier version's says of that is said from now on, whatever holds this one up; its own says it itself.
  if (!before) await keepOnCard($, project, left)
  // A time further off than any that is set here was set before the clock was put back: it is due (T-251).
  const spacing = before?.error === 'offline' || (before?.error === 'download' && !tries) ? OFFLINE_MS : AGAIN_MS
  // One that is being applied is not begun beside, also where the clock was put back a little since.
  const isEarly = !!before && ((now < before.nextAt && before.nextAt - now <= spacing) || (before.state === 'applying' && isWithin(now, before.at, INSTALL_MS)))
  if (before && ((isEarly && !isWaiting) || tries >= MAX_TRIES)) {
    await show($, before)

    return LOOK_MS
  }
  if (busyPhases.has(card.phase)) return 0
  /** Turned off meanwhile, in another window: nothing more is begun, and nothing is said of it. */
  const turnedOff = async () => {
    readyAt = null
    await show($, null)

    return LOOK_MS
  }
  /** The program's own download began: before that, a release that is not there yet (this mod may be newer) costs nothing. */
  let hasBegun = false
  const failed = async (error: SetupError, lines: string[] = []) => {
    if (error === 'notReady') {
      await showNotReady($, project, { from, to })
      await show($, before)

      return LOOK_MS
    }
    // Whatever else it is, it is no longer waited for: the card offers the update again, with this below it.
    await endNotReady($, project, to)
    if (error !== 'offline' && (error !== 'download' || hasBegun)) return stop({ state: 'failed', error, lines, tries: error === 'platform' ? MAX_TRIES : tries + 1, nextAt: now + AGAIN_MS }, t('auto.toastFailed', { project: self.projectName, version: to }))
    if (!before || (before.state === 'failed' && !tries)) return stop({ state: 'failed', error, lines, nextAt: now + OFFLINE_MS }, null)
    // What was asked, or did not work, before still stands: once this is over it is no news either.
    const waiting = { ...before, nextAt: now + OFFLINE_MS }
    await $.store.set(recordKey(project), waiting)
    await show($, waiting)

    return LOOK_MS
  }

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

    // Turned off in the first seconds: no further address is gone on to. The one curl is at by now ends by itself.
    return isStillOn($)
  })
  if (!isHere) await $.store.delete('autoUpdateLease').catch(() => undefined)
  if (!isHere && !(await isStillOn($))) return turnedOff()
  if (program !== places.installed && program !== places.downloaded) return failed(program as SetupError, unreadHow(places))
  await endNotReady($, project, to)

  // ── Once this chat's turn has ended ──
  /** `lines`: what holds it up, where that is not the turn. */
  const waits = async (lines: string[] = [], isPassing = false) => {
    await show($, { ...base, state: 'waiting', at: 0, lines: [...lines, ...base.lines], ...(lines.length ? { isHeld: true as const } : {}), ...(isPassing ? { isPassing: true as const } : {}) })

    return 0
  }
  readyAt ??= turnsEnded
  const unread = await unreadRecords($, self)
  if (unread.length) return waits(unread)
  // One that ended since it was there counts, whatever began after it: there may only ever be seconds between two.
  if (turnsEnded === readyAt && (await isInTurn($, self, now))) return waits()
  // The same answer would cost reading 100 MB, and a start of the core, each time.
  if (stuck?.project === project && stuck.to === to && now < stuck.until && stuck.until - now <= STUCK_MS) {
    await waits(stuck.lines, stuck.isPassing)

    return LOOK_MS
  }
  // Checked once more right before it changes anything, as 更新 does.
  // One that cannot be read counts as a try, as one that is another file does: neither goes on for ever.
  const why = await whyNotRun($, program, places)
  if (why) return failed(why, unreadHow(places))
  if (!(await isStillOn($))) return turnedOff()
  // A press here, or another window, may have got to it meanwhile: how it stands now is looked at anew.
  if (busyPhases.has((await read($, setup)).phase) || JSON.stringify(await recordOf($, project)) !== JSON.stringify(record)) return 0

  // ── Applied, by the core ──
  // Counted before it starts: one cut off (the app closed) is not tried again and again.
  const applying: AutoUpdate = { ...base, state: 'applying', at: await $.clock.now(), tries: tries + 1, nextAt: now + AGAIN_MS }
  await $.store.set(recordKey(project), applying)
  await show($, applying)
  hasRun = true
  readyAt = null
  markSetUpHere()
  const ran = await runCore($, program, ['update'], self.projectPath)
  const out = ran ? answerOf(ran.stdout, 'state') : null
  const isHeldUpAgain = heldUp === `${project} ${to}`
  heldUp = out?.state === 'busy' ? `${project} ${to}` : null
  forgetCore()
  const lines = texts(out?.lines)
  const notes = texts(out?.notes)
  // What the core said is held against the log: that is what the next look goes by.
  const after = await readInstallLog($)
  const isUnread = 'unread' in after
  const log = isUnread ? null : after.log
  const isSetUp = isProjectSetUp(log, project)
  const version = isSetUp ? await coreVersionNow($, log, self.projectPath, project) : null
  // One that gave no answer (its time was up, say) may have worked all the same.
  const isDone = out?.state === 'updated' || out?.state === 'current' || (!out && version !== null && !isOlderVersion(version, to))
  if (version !== null && isOlderVersion(version, to) && (isDone || out?.state === 'notSetUp')) {
    await letGo()

    return isStillOlder(version, notes, await $.clock.now())
  }
  if (isDone && (isUnread || isSetUp)) {
    // `current`: someone else did it, right before.
    const isOwn = out?.state !== 'current'
    if (isOwn) await markApplied($, project, to, applying.at)
    await settle($, project, from, to, isOwn || (await isByItself($, log, project, to, null)), left, notes)
    // While the log cannot be read there is no telling whether that holds: it is not begun again at once.
    if (isUnread) await $.store.set(recordKey(project), applying)
    if (isOwn) $.ui.toast(t(notes.length ? 'auto.toastDoneNotes' : 'auto.toastDone', { project: self.projectName, version: to }))

    return LOOK_MS
  }
  if (isDone || out?.state === 'notSetUp') {
    // Setup was removed while this was under way: there is nothing to update, and nothing went wrong.
    await dropOffer($, project)
    await letGo()

    return LOOK_MS
  }
  if (out?.state === 'busy') {
    const goesOn = before ?? restOf(held)
    if (goesOn) await $.store.set(recordKey(project), goesOn)
    else await $.store.delete(recordKey(project))
    // With what to do about it: a record that cannot be read stays so until someone sees to it. Once may be chance.
    // What ends by itself: another window at the setup, which has nothing to do said of it, or a push that runs (T-257).
    const isPassing = out.isLocked === true
    const all = isPassing && !notes.length ? [t('auto.otherWindow')] : [...lines, ...notes]
    const isSame = notes.length > 0 && stuck?.project === project && stuck.to === to && JSON.stringify(stuck.lines) === JSON.stringify(all)
    const since = isSame ? stuck!.since : now
    // A push is over in minutes: looked at every LOOK_MS for an hour, and then as seldom as the rest.
    stuck = notes.length ? { project, to, lines: all, isPassing, since, until: isSame && (!isPassing || now - since >= STUCK_MS) ? now + STUCK_MS : 0 } : null
    await waits(all, isPassing)

    return isHeldUpAgain ? LOOK_MS : SOON_MS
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

/** Whether a card that waits for a release may leave the asking to this: on, and this version not given up on (T-206). */
export async function isGotByItself($: EngineInterface): Promise<boolean> {
  if (!(await isStillOn($)) || isStoreShut) return false
  const self = await read($, me)
  const record = self ? await recordOf($, self.projectKey) : null

  return !(record && record.to === (await modVersion($)) && record.tries >= MAX_TRIES)
}

/** Whether the store takes what is written. */
async function doesStoreTake($: EngineInterface): Promise<boolean> {
  try {
    await $.store.set('storeProbe', true)
    await $.store.delete('storeProbe')

    return true
  } catch {
    return false
  }
}

/**
 * The poll's part of it, one look at a time. Off, it only puts away what is kept of it and empties what downloads there
 * are, once: `/config` loads the mod anew as it turns it off, and nothing else would.
 */
export async function autoUpdateRound($: EngineInterface): Promise<void> {
  if (isLooking || (!isOn && isCleared)) return
  isLooking = true
  try {
    const now = await $.clock.now()
    // One further off than any that is set was set before the clock was put back.
    if (now < nextLook && nextLook - now <= LOOK_MS) return
    // Off as it was loaded says nothing of what is saved: while that is not known, nothing is put away.
    if (!isOn && !(await isStillOn($)) && isStoreUnread) {
      nextLook = now + SOON_MS

      return
    }
    if (!isOn) {
      nextLook = now + LOOK_MS
      await putAway($)
      isCleared = await clearAll($)

      return
    }
    const self = await read($, me)
    if (!self?.id || self.isScratch) return
    if (!self.isPm && !(await $.ui.panes()).some(pane => pane.id === PANE)) return
    nextLook = now + LOOK_MS
    // Turned off in another window: this one's card says so too.
    if (!(await isStillOn($))) {
      // Not known, for now: nothing is begun, and nothing put away.
      if (isStoreUnread) return void (nextLook = now + SOON_MS)
      readyAt = null
      await show($, null)
      await clearAll($)

      return
    }
    if (isStoreShut && !(await doesStoreTake($))) return
    isStoreShut = false
    const wait = await look($, self, now).catch(async err => {
      isStoreShut = !(await doesStoreTake($))
      throw err
    })
    nextLook = (await $.clock.now()) + wait
    if (!isAutoUpdateOn() && !isStoreUnread) await clearAll($)
  } finally {
    isLooking = false
  }
}
