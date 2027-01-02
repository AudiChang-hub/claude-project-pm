// Usage and power (T-159), the hooks' side: what the board's area says is read here, the records a piece at a time, and
// power-saving mode holds the PM's new dispatches. It asks no model anything. While the board is closed nothing is read
// but the battery, when the PM dispatches with the mode on (or once, where nobody chose and it is not known yet whether
// there is a battery), and the computer and the quota as a turn of the PM's ends, for its band (T-160). The rules are in
// usage.ts and power.ts; view.tsx draws.
//
// Which way the charge goes (T-181) takes a few readings. Each look leaves its own in the mod's store, for every window
// of the computer and the next process: so a dispatch has a trend with the board closed too, from the looks as the PM's
// turns ended, those at the dispatches before, and those of other projects' windows. Nothing is looked at for it alone.

import { atom, read, update } from 'claude-code'
import type { EngineInterface } from 'claude-code'

import type { AgentRecord, Me, Meter, ProjectFile, Track } from '../types'
import { PANE, changeMine, dataDir, readJson, reason, sameJson } from './actions'
import { rowTurnedOn, saveOption, savedSwitch } from './options'
import { handoverFromOf, isHandoverBrief } from './context'
import { limitsStill, meterNow, quotaOutNow } from './condition'
import { t } from './messages'
import { CPU_APART_MS, HOLD_BELOW, RESUME_AT, commandFor, cpuShare, holdAfter, isRecent, isWithin, keptWith, readingOf, trendOf } from './power'
import type { Battery, Charge, Reading, System, Trend } from './power'
import { keyFile } from './sessions'
import { bookOf, codesOf, countSpent, failsOf, forgetOld, hourIn, seenIds, shareRows, sharesOf, sinceHour, spentIn, whyLargest } from './usage'
import type { Source, UsageBook } from './usage'

export const NO_METER: Meter = { limits: [], limitsAt: null, battery: null, trend: null, lookedAt: null, cpu: null, isSaving: false, isHeld: false, passedAt: null, rows: [], why: null, isReading: false }

// The engine reads each module's state refs from its own source: these name the same values as the other modules'.
const me = atom({ plugin: 'project-pm', key: 'me' } as const, null as Me | null)
const tracks = atom({ plugin: 'project-pm', key: 'tracks' } as const, {} as Record<string, Track>)
const projects = atom({ plugin: 'project-pm', key: 'projects' } as const, {} as Record<string, ProjectFile>)
const agents = atom({ plugin: 'project-pm', key: 'agents' } as const, [] as AgentRecord[])
const meter = atom({ plugin: 'project-pm', key: 'meter' } as const, NO_METER)

const HOUR = 3_600_000
/** How often the computer is looked at while the board is open: each look starts a program. */
export const LOOK_MS = 2 * 60_000
/** … and as a turn of the PM's ends, while it is closed: what was read less than this ago is still good (T-160). */
export const TURN_LOOK_MS = 10 * 60_000
/** The second look, which the processor's share needs, comes with the next round. */
const SECOND_LOOK_MS = 25_000
/** A computer that never answered is not asked every time: only the board's figures wait for this, a dispatch does not. */
export const SILENT_MS = 30 * 60_000
/** Two looks further apart than this say nothing of now. */
const LOOKS_APART_MS = 5 * 60_000
/** A look this fresh is good enough to decide a dispatch by. */
const FRESH_MS = 30_000
const LOOK_TIMEOUT_MS = 15_000
/** How often the records are read on while the board is open. */
export const RECORDS_MS = 5 * 60_000
/** One read of a record: `$.fs.read`'s most. */
const PIECE = 4 * 1024 * 1024
/** A record longer than this is not read from its start: where the last 7 days begin is looked for first. */
const LONG = 8 * 1024 * 1024
const PROBE = 256 * 1024

/** Writes what changed into the board's state, and nothing where nothing did: a write draws the board again. */
async function note($: EngineInterface, change: Partial<Meter>) {
  const now = await read($, meter)
  if (!sameJson(now, { ...now, ...change })) await update($, meter, was => ({ ...was, ...change }))
}

// ── Power-saving mode: the option ──

/** The mod's store: new dispatches are held (Hold), for every window and the next process. */
const HOLD_KEY = 'powerHold'

/** `since`: when a battery that was read began it; `at`: when one that was read last said that it goes on. */
type Hold = { since: number; at: number }

/** What the person chose, as last looked at; null: nothing, and the mode is on where the computer has a battery (T-181). */
let chosen: boolean | null = null
/** The same, by settings.json alone (the `/config` row). The row shows "off" for a switch nobody touched too: only what this copy was loaded with tells the two apart. */
let byRow: boolean | null = null
/** An organization holds the row. */
let isLocked = false
/** The last word of a terminal that turned it on (options.ts rowTurnedOn); undefined: not looked at yet. */
let rowOnSeen: unknown = undefined
/** Whether this computer has a battery that can be read; null: not known yet. */
let hasBattery: boolean | null = null
/** `chosen` is what a look at what is saved found, or the person said here; not only what this copy was loaded with. */
let isChoiceRead = false
/** The store cannot be read now, and nothing found before says what the person chose: they may have turned it off, so nothing is held until it can be. */
let isUnread = false
/** Looks in a row that were answered without a battery, where there was one. */
let misses = 0
/** So many of them, and there is none any more: one alone may be a bad reading. */
const GONE_AFTER = 3
/** The hold as this copy of the module last left it: for a store that cannot be read. */
let heldHere: Hold | null = null
/** The PM was refused a dispatch since the hold began: it is told when it ends. */
let wasRefused = false

/** The person's choice, as settings.json or the store holds it now. */
function choose(value: boolean) {
  chosen = value
  byRow = value
  isChoiceRead = true
  isUnread = false
}

/**
 * The `powerSaving` option as this copy of the module was loaded with it. It has no default in plugin.json: only a value
 * that somebody saved is true or false, and any other is nobody's choice.
 */
export function setPowerSaving(value: unknown) {
  chosen = byRow = typeof value === 'boolean' ? value : null
  isLocked = false
  rowOnSeen = undefined
  hasBattery = null
  misses = 0
  isChoiceRead = isUnread = false
}

/** Whether it is on by what was last known, though that cannot be read now. */
const wasLastOn = () => chosen ?? hasBattery === true
export const isPowerSavingOn = () => !isUnread && wasLastOn()

/**
 * Why it is on or off: the person's choice, the organization's, or by itself (`auto`: there is a battery; `none`: a look
 * found none). `unknown`: no look has said yet whether there is one; `unread`: what is saved cannot be read now.
 */
export function powerWhy(): 'on' | 'off' | 'lock' | 'auto' | 'none' | 'unknown' | 'unread' {
  if (isUnread) return 'unread'
  if (chosen === null) return hasBattery === null ? 'unknown' : hasBattery ? 'auto' : 'none'

  return isLocked ? 'lock' : chosen ? 'on' : 'off'
}

/**
 * Whether the mode is on now, by what is saved: another window may have changed it since this copy was loaded. The store's
 * word goes first (options.ts), then the `/config` row; a window that lists no rows goes by the word a terminal left as it
 * turned the row on. Where nothing says anything it is left at what it was; so it is where the store cannot be read and
 * a choice was found before. Without one it is not known then, and off for as long; a hold there is stays as it is kept.
 */
export async function modeNow($: EngineInterface): Promise<boolean> {
  const wasOn = wasLastOn()
  const wasUnread = isUnread
  if (hasBattery === null && (await chargesKept($)).length) hasBattery = true
  const saved = await savedSwitch($, 'powerSaving').catch(() => undefined)
  const rowOn = await rowTurnedOn($).catch(() => rowOnSeen)
  if (saved) {
    if (saved.by !== 'row') chosen = saved.isOn
    // Off in the row may be nobody's word, as long as nothing else was ever seen there.
    else chosen = byRow = saved.isOn || (byRow === null ? null : false)
    isLocked = saved.by === 'lock'
  } else if (saved === null && rowOnSeen !== undefined && rowOn !== null && rowOn !== rowOnSeen) choose(true)
  rowOnSeen = rowOn
  if (saved !== undefined) isChoiceRead = chosen !== null
  isUnread = saved === undefined && !isChoiceRead
  if (isUnread) {
    await note($, { isSaving: false, isHeld: false })

    return false
  }
  if (wasOn && !isPowerSavingOn()) await modeChanged($)
  // On since, in another window, or known again: a hold it began already stands.
  else if ((!wasOn || wasUnread) && isPowerSavingOn()) await note($, { isSaving: true })

  return isPowerSavingOn()
}

/** The mode was turned on or off: what was held before, and a pass for it, is over. */
async function modeChanged($: EngineInterface) {
  wasRefused = false
  await keepHold($, null)
  await note($, { isSaving: isPowerSavingOn(), isHeld: false, passedAt: null })
}

/** The `/config` row was set in the menu, `was` before it: this copy goes by it until the engine loads the next one. "Off" where it showed off already is a choice too, if it was nobody's. */
export async function powerRowChanged($: EngineInterface, value: unknown, was: unknown) {
  if (value === was && chosen !== null) return
  const wasOn = wasLastOn()
  choose(value === true)
  if (isPowerSavingOn() !== wasOn) await modeChanged($)
}

/** A copy loaded with the mode off leaves no hold behind for when it is turned on again, however it was turned off. */
export async function dropHoldWhenOff($: EngineInterface) {
  if (!(await modeNow($)) && !isUnread) await keepHold($, null)
}

/** Turns it on or off from the board or `/pm power`: null, or why it was not saved (it is then left as it was). */
export async function savePowerSaving($: EngineInterface, value: boolean): Promise<string | null> {
  const was = (await modeNow($)) || (isUnread && wasLastOn())
  const failure = await saveOption($, 'powerSaving', value)
  if (failure !== null) return failure
  choose(value)
  if (value !== was) await modeChanged($)
  // On, the board says at once whether anything is held.
  if (value) await look($)

  return null
}

/**
 * Whether a dispatch is to ask the battery: the mode is on; or nobody chose, and a look, made now, finds one. That look
 * is made once: a computer without a battery is not asked again for it, nor one that did not answer for a good while.
 */
async function isAtWork($: EngineInterface): Promise<boolean> {
  if (await modeNow($)) return true
  if (isUnread || chosen !== null || hasBattery !== null || (last && isWithin(last.at, await $.clock.now(), SILENT_MS))) return false
  await look($)

  return isPowerSavingOn()
}

/** The person lets the next dispatch through. */
export async function letOnePass($: EngineInterface) {
  await note($, { passedAt: await $.clock.now() })
}

/** A pass that was taken, and the hold it was for. */
export type Pass = { at: number; since: number }

/**
 * Nothing was started with the pass after all: it is good again, as long as what it was for still stands. Not once the
 * mode is off, or that hold is over: it would let through work of another day.
 */
export async function givePassBack($: EngineInterface, pass: Pass) {
  if (!(await modeNow($))) return
  const hold = await holdKept($)
  if (hold?.since !== pass.since || !isRecent(hold.at, await $.clock.now())) return
  await update($, meter, was => (was.passedAt === null ? { ...was, passedAt: pass.at } : was))
}

/** `/pm power on|off|once`; alone, it says how it stands. */
export async function changePower($: EngineInterface, wanted: string): Promise<string> {
  if (/^(once|這次|一次)$/i.test(wanted)) {
    if (!(await isAtWork($))) return t('power.onceOff')
    await letOnePass($)

    return t('power.passing')
  }
  const value = /^(on|開|開啟)$/i.test(wanted) ? true : /^(off|關|關閉)$/i.test(wanted) ? false : null
  if (value === null) {
    const now = t((await isAtWork($)) ? 'auto.nowOn' : isUnread ? 'power.nowUnread' : 'auto.nowOff')

    return t('power.usage', { now: powerWhy() === 'auto' ? t('power.nowAuto', { now }) : now })
  }
  const failure = await savePowerSaving($, value)
  if (failure !== null) return t('power.notSaved', { reason: failure })

  return t(value ? 'power.turnedOn' : 'power.turnedOff')
}

// ── The computer ──

async function keepHold($: EngineInterface, hold: Hold | null) {
  heldHere = hold
  await (hold ? $.store.set(HOLD_KEY, hold) : $.store.delete(HOLD_KEY)).catch(() => undefined)
}

/** The hold as it was kept; null for none, or one without its times. */
async function holdKept($: EngineInterface): Promise<Hold | null> {
  try {
    const kept = (await $.store.get(HOLD_KEY)) as { since?: unknown; at?: unknown } | null | undefined

    return typeof kept?.at === 'number' && typeof kept.since === 'number' ? { since: kept.since, at: kept.at } : null
  } catch {
    return heldHere
  }
}

/** The mod's store: the last readings of the charge (Charge), from every window of the computer. */
const TRACK_KEY = 'powerTrack'

async function chargesKept($: EngineInterface): Promise<Charge[]> {
  const kept = await $.store.get(TRACK_KEY).catch(() => null)
  const isCharge = (one: unknown): one is Charge => {
    const { at, percent, isPluggedIn } = (one ?? {}) as Partial<Charge>

    return typeof at === 'number' && typeof percent === 'number' && (isPluggedIn === null || typeof isPluggedIn === 'boolean')
  }

  return Array.isArray(kept) ? kept.filter(isCharge) : []
}

/** Which way the charge goes, by the last look; null: not known. */
let trend: Trend | null = null

/** Takes a look's battery into what is kept: whether there is one, and which way its charge goes. */
async function follow($: EngineInterface, { battery, cores }: Reading, at: number) {
  trend = null
  if (!battery) {
    // Nothing read at all says nothing of the battery.
    if (cores === null) return
    misses += 1
    if (hasBattery && misses < GONE_AFTER) return
    if (hasBattery) await $.store.delete(TRACK_KEY).catch(() => undefined)
    hasBattery = false

    return
  }
  misses = 0
  hasBattery = true
  const now: Charge = { at, percent: battery.percent, isPluggedIn: battery.isPluggedIn }
  const kept = await chargesKept($)
  trend = trendOf(kept, now)
  const next = keptWith(kept, now)
  if (next) await $.store.set(TRACK_KEY, next).catch(() => undefined)
  // The fall is over: the PM is told anew of the next one.
  if ((battery.percent >= RESUME_AT || trend?.kind === 'rising') && (await toldKept($))) await $.store.delete(TOLD_KEY).catch(() => undefined)
}

/**
 * The hold on new dispatches by the battery as it was read at `at`, kept for the next look; null for none. A hold that
 * no look has confirmed for a while is over (isRecent): the charge now decides alone. A battery that cannot
 * be read never holds, and changes nothing that is kept.
 */
async function holdNow($: EngineInterface, battery: Battery | null, at: number): Promise<Hold | null> {
  if (!isPowerSavingOn() || !battery) return null
  const kept = await holdKept($)
  const isGoing = !!kept && isRecent(kept.at, at)
  const hold = holdAfter(isGoing, battery, trend?.kind === 'falling') ? { since: isGoing ? kept.since : at, at: isGoing ? Math.max(kept.at, at) : at } : null
  if (!sameJson(kept, hold)) await keepHold($, hold)
  // Given for this hold, a pass is good as long as it goes on; else for a while from when it was given, also where the
  // hold was only forgotten meanwhile. The battery back, it is over with its hold.
  const isPassGood = (passedAt: number) => battery.percent < RESUME_AT && ((isGoing && !!hold && passedAt >= hold.since) || isRecent(passedAt, at))
  await update($, meter, was => (was.passedAt !== null && !isPassGood(was.passedAt) ? { ...was, passedAt: null } : was))

  return hold
}

/** The system this session runs on, and Windows' folder. */
async function systemOf($: EngineInterface): Promise<{ system: System; root?: string }> {
  const root = (await $.env.get('SystemRoot'))?.trim() || undefined
  const platform = await $.session.info().then(info => info.platform, () => undefined)
  if (platform === 'windows') return { system: 'windows', root }
  if (platform === 'macos') return { system: 'macos' }
  if (platform === 'linux' || platform === 'wsl') return { system: 'linux' }
  if (root) return { system: 'windows', root }

  return { system: (await $.fs.exists('/usr/bin/open').catch(() => false)) ? 'macos' : 'linux' }
}

/** The last look and when; `isPaired` once a look before it gave a processor's share, or could have. */
let last: { at: number; reading: Reading; isPaired: boolean } | null = null
const saysNothing = (reading: Reading) => !reading.battery && !Object.keys(reading.cpu).length
/** It answered once: then one look that fails (a busy computer) is followed by the next as usual. */
let hasAnswered = false
const nextLookIn = (one: NonNullable<typeof last>) => (saysNothing(one.reading) && !hasAnswered ? SILENT_MS : one.isPaired ? LOOK_MS : SECOND_LOOK_MS)
/** The look under way: a dispatch and a round that come together share one. */
let looking: Promise<Battery | null> | null = null

/** One look at the computer, and what the board and the hold make of it. Null where the battery cannot be read, or there is none. */
function look($: EngineInterface): Promise<Battery | null> {
  looking ??= takeLook($).finally(() => {
    looking = null
  })

  return looking
}

async function takeLook($: EngineInterface): Promise<Battery | null> {
  const { system, root } = await systemOf($)
  const answer = await $.process.run(commandFor(system, root), { timeoutMs: LOOK_TIMEOUT_MS }).catch(() => null)
  const at = await $.clock.now()
  const reading = readingOf(system, answer?.stdout ?? '')
  hasAnswered ||= !saysNothing(reading)
  // One by a clock that was set back since is no look to measure from, nor to go by.
  const before = last && isWithin(last.at, at, LOOKS_APART_MS) ? last : null
  // Two right after each other: the share shown stays, and the older look stays the one to measure from.
  const isTooSoon = !!before && at - before.at < CPU_APART_MS
  if (!isTooSoon) last = { at, reading, isPaired: !!before }
  else last = { ...before, reading: { ...before.reading, battery: reading.battery } }
  await follow($, reading, at)
  const isHeld = (await holdNow($, reading.battery, at)) !== null
  await note($, {
    battery: reading.battery,
    trend,
    ...(isTooSoon ? {} : { cpu: cpuShare(before, { at, reading }) }),
    lookedAt: at,
    isSaving: isPowerSavingOn(),
    isHeld,
  })
  if (reading.battery && !isHeld && wasRefused) {
    wasRefused = false
    // One that was only forgotten ends without a word: the battery is not back.
    if (reading.battery.percent >= RESUME_AT) $.ui.toast(t('power.resumed', { percent: reading.battery.percent }))
  }

  return reading.battery
}

/**
 * Whether the PM's new dispatch (an Agent call, or a start_session with `prompt`) waits for the battery: why, in words
 * for the PM; else the one pass the person gave, where it took that (`pass`). The PM's hand-over of itself is no new
 * work and never waits. Whatever fails here holds nothing.
 */
export async function heldDispatch($: EngineInterface, prompt = ''): Promise<{ deny: string } | { pass: Pass | null }> {
  const free = { pass: null }
  try {
    const self = await read($, me)
    if (!self?.isPm || (self.id && handoverFromOf(prompt) === self.id) || !(await isAtWork($))) return free
    const battery = last && isWithin(last.at, await $.clock.now(), FRESH_MS) ? last.reading.battery : await look($)
    const hold = battery && (await holdNow($, battery, await $.clock.now()))
    if (!hold) return free
    // One dispatch alone takes the pass, however many ask at once.
    let passedAt: number | null = null
    await update($, meter, was => {
      passedAt = was.passedAt

      return passedAt === null ? was : { ...was, passedAt: null }
    })
    if (passedAt !== null) return { pass: { at: passedAt, since: hold.since } }
    wasRefused = true

    // Another session's hand-over is kept to start later (quota.ts afterStartSession), and the PM is told so.
    return { deny: t('power.held', { percent: battery.percent }) + (isHandoverBrief(prompt) ? t('power.heldHandover') : '') }
  } catch (err) {
    $.ui.log(`project-pm: power: ${reason(err)}`)

    return free
  }
}

// ── The PM is told once that the charge falls (T-181) ──

/** The mod's store: the PMs that were told of the fall there is, and at which charge. */
const TOLD_KEY = 'powerTold'
type Told = Record<string, { at: number; percent: number }>
/** Longer ago than this it was another fall, whatever went on between. */
const TOLD_MS = 6 * HOUR

async function toldKept($: EngineInterface): Promise<Told | null> {
  const kept = await $.store.get(TOLD_KEY).catch(() => null)

  return kept && typeof kept === 'object' ? (kept as Told) : null
}

/**
 * What the PM is to hear beside a prompt, or an agent or session it has just started: that the charge falls, between
 * HOLD_BELOW and RESUME_AT, and to go one at a time. Once for each fall, and null else; it costs a computer without a
 * battery nothing. It goes by the last look and makes none.
 */
export async function takeReminder($: EngineInterface): Promise<string | null> {
  const self = await read($, me)
  const noted = await read($, meter)
  if (!self?.isPm || !self.id || noted.isHeld || noted.trend?.kind !== 'falling' || !noted.battery) return null
  const { percent } = noted.battery
  const now = await $.clock.now()
  if (percent < HOLD_BELOW || percent >= RESUME_AT || !isRecent(noted.lookedAt, now) || !(await modeNow($))) return null
  const told = (await toldKept($)) ?? {}
  const before = told[self.id]
  // A charge higher than it was then has been charged since.
  if (before && isWithin(before.at, now, TOLD_MS) && percent <= before.percent + 1) return null
  // One that cannot be written down would be said at every turn.
  const isKept = await $.store.set(TOLD_KEY, { ...told, [self.id]: { at: now, percent } }).then(() => true, () => false)

  return isKept ? t('power.slow', { percent }) : null
}

/** The prompt it went with was not taken: the next one has it. */
export async function giveReminderBack($: EngineInterface) {
  const self = await read($, me)
  const { [self?.id ?? '']: _mine, ...rest } = (await toldKept($)) ?? {}
  await $.store.set(TOLD_KEY, rest)
}

// ── The account's quota ──

/** The quota windows the engine has a reading of. One whose window has started over since says nothing of now. */
async function limitsNow($: EngineInterface, now: number): Promise<Meter['limits']> {
  const { rateLimits } = await $.session.usage()

  return (['five_hour', 'seven_day'] as const).flatMap(kind => {
    const one = (rateLimits ?? []).find(limit => limit.kind === kind)
    if (typeof one?.percentUsed !== 'number' || !Number.isFinite(one.percentUsed)) return []
    const at = one.resetsAt ? Date.parse(one.resetsAt) : NaN
    if (at <= now) return []

    return [{ kind, percent: Math.round(one.percentUsed), resetsAt: Number.isFinite(at) ? at : null }]
  })
}

/**
 * Reads the quota into the board's state. When it was read is noted anew only every so often: each note draws the board
 * and the band again.
 */
async function readLimits($: EngineInterface, now: number) {
  const limits = await limitsNow($, now)
  const was = await read($, meter)
  const isStamped = was.limitsAt !== null && isWithin(was.limitsAt, now, TURN_LOOK_MS) && sameJson(was.limits, limits)
  await note($, { limits, limitsAt: isStamped ? was.limitsAt : now })
}

// ── The records ──

type RecordFile = { path: string; key: string; size: number; mtimeMs: number; name: string; session: string; agent?: string }

/** Claude Code's folder of session records, and this session's own record, by its transcript's path. */
async function recordsHome($: EngineInterface): Promise<{ root: string; own: string; folder: string | null }> {
  const path = await $.session.info().then(info => info.transcriptPath.replace(/\\/g, '/'), () => '')
  const parts = path.split('/')
  if (parts.length > 2 && path.endsWith('.jsonl')) return { root: parts.slice(0, -2).join('/'), own: parts.at(-1)!.slice(0, -'.jsonl'.length), folder: parts.at(-2)! }
  const config = (await $.env.get('CLAUDE_CONFIG_DIR'))?.trim().replace(/\\/g, '/').replace(/\/+$/, '')

  return { root: `${config || (await dataDir($)).replace(/\/project-pm$/, '')}/projects`, own: await $.session.id(), folder: null }
}

/**
 * The records written to since `since` (ms) by this project's sessions, and by the agents they started: in the folder
 * Claude Code names after the project's path (whatever is no letter or digit as `-`), and those of its worktrees. The
 * sessions' come first, the oldest first: an agent forked from a session, or a session from another, copies what the
 * first one said, and it counts where it was said.
 */
async function recordFiles($: EngineInterface, root: string, folder: string | null, projectPath: string, since: number): Promise<RecordFile[]> {
  const named = projectPath.replace(/[^a-zA-Z0-9]/g, '-').toLowerCase()
  const isOurs = (name: string) => name === folder || name.toLowerCase() === named || [`${named}--claude-worktrees-`, `${named}--worktrees-`].some(start => name.toLowerCase().startsWith(start))
  const list = (path: string) => $.fs.list(path).catch(() => [])
  const sessions: RecordFile[] = []
  const started: RecordFile[] = []
  for (const { name: dir } of (await list(root)).filter(one => one.kind !== 'file' && isOurs(one.name))) {
    const entries = await list(`${root}/${dir}`)
    const folders = new Set(entries.filter(one => one.kind !== 'file').map(one => one.name))
    for (const { name: file, kind, size, mtimeMs } of entries) {
      if (kind !== 'file' || !file.endsWith('.jsonl') || mtimeMs < since) continue
      const session = file.slice(0, -'.jsonl'.length)
      sessions.push({ path: `${root}/${dir}/${file}`, key: `${dir}/${file}`, size, mtimeMs, name: session, session })
      if (!folders.has(session)) continue
      const own = `${dir}/${session}/subagents`
      for (const one of await list(`${root}/${own}`)) {
        const agent = /^agent-(.+)\.jsonl$/.exec(one.name)?.[1]
        if (one.kind === 'file' && agent && one.mtimeMs >= since) started.push({ path: `${root}/${own}/${one.name}`, key: `${own}/${one.name}`, size: one.size, mtimeMs: one.mtimeMs, name: `agent:${agent}`, session, agent })
      }
    }
  }
  const byAge = (a: RecordFile, b: RecordFile) => a.mtimeMs - b.mtimeMs

  return [...sessions.sort(byAge), ...started.sort(byAge)]
}

/**
 * Where a long record's last 7 days begin, or a little before: it is written in order of time, so halving it a few
 * times finds the place. A piece that does not say when it was written is taken as wanted: rather too much is read.
 */
async function startOf($: EngineInterface, path: string, size: number, since: number): Promise<number> {
  let [from, to] = [0, size]
  while (to - from > LONG) {
    const middle = Math.floor((from + to) / 2)
    const hour = hourIn(await $.fs.read(path, { offset: middle, length: PROBE }))
    if (hour !== null && hour < since) from = middle
    else to = middle
  }

  return from
}

/** Reads one record on from where it was left. One shorter than that was written anew: from its start, where what was counted does not count again. */
async function readOn($: EngineInterface, one: RecordFile, source: Omit<Source, 'hours'>, stats: UsageBook, seen: Set<string>, since: number) {
  let at = stats.read[one.key] ?? (one.size > LONG ? await startOf($, one.path, one.size, since) : 0)
  if (at > one.size) at = 0
  while (at < one.size) {
    const length = Math.min(PIECE, one.size - at)
    const text = await $.fs.read(one.path, { offset: at, length })
    const { found, rest } = spentIn(text)
    countSpent(stats, seen, one.name, source, found, since)
    // A line longer than a piece (a picture) is stepped over: an assistant's never is that long.
    if (text.includes('\n')) at += length - Math.min(rest, length - 1)
    else if (length === PIECE) at += length
    stats.read[one.key] = at
    if (length < PIECE) break
  }
}

/** Whose an agent's record is: the codes its description leads with, and the agent that started it. Nothing else of it is kept. */
async function agentSource($: EngineInterface, one: RecordFile): Promise<Omit<Source, 'hours'>> {
  const meta = await readJson<{ description?: unknown; parentAgentId?: unknown }>($, one.path.replace(/\.jsonl$/, '.meta.json'))

  return {
    session: one.session,
    codes: codesOf(typeof meta?.description === 'string' ? meta.description : ''),
    ...(typeof meta?.parentAgentId === 'string' ? { parent: meta.parentAgentId } : {}),
  }
}

/** The statistics as this copy of the module holds them, by their file. */
let held: { file: string; stats: UsageBook; seen: Set<string>; desktop: Record<string, unknown> | null } | null = null
let recordsAt = 0

/** Reads what the records say since the last time, and keeps the statistics file. */
async function readRecords($: EngineInterface, self: Me, now: number) {
  const file = `${await dataDir($)}/usage/${keyFile(self.projectKey)}.json`
  if (held?.file !== file) {
    const stats = bookOf(await readJson($, file))
    held = { file, stats, seen: seenIds(stats), desktop: null }
    if (!Object.keys(stats.read).length) await note($, { isReading: true })
  }
  const { stats, seen } = held
  const before = JSON.stringify(stats)
  const { root, own, folder } = await recordsHome($)
  const since = sinceHour(now)
  if (!stats.pms.includes(own)) stats.pms.push(own)
  const files = await recordFiles($, root, folder, self.projectPath, since * HOUR)
  forgetOld(stats, seen, since, new Set(files.map(one => one.key)))
  for (const one of files) {
    if (stats.read[one.key] === one.size) continue
    try {
      const known = stats.sources[one.name]
      await readOn($, one, known ?? (one.agent ? await agentSource($, one) : { session: one.session }), stats, seen, since)
    } catch (err) {
      // One that does not open now is read on the next time.
      $.ui.log(`project-pm: usage: ${reason(err)}`)
    }
  }
  const text = JSON.stringify(stats)
  if (text === before && held.desktop) return
  // Whose transcript is whose (the desktop app's ids): a session new to it has written a record since.
  held.desktop = (await readJson<Record<string, unknown>>($, `${await dataDir($)}/transcripts.json`)) ?? {}
  if (text !== before) await $.fs.write(file, text)
}

/** The shares as the ledger stands now: an item given an owner later takes what that owner had spent on it. */
async function noteShares($: EngineInterface, self: Me, now: number) {
  if (!held) return
  const { stats } = held
  const desktop = held.desktop ?? {}
  const since = sinceHour(now)
  const project = (await read($, projects))[self.projectKey]
  const all = await read($, tracks)
  const idsOf = (record: string) => [desktop[record], `claude-code:${record}`].filter(id => typeof id === 'string')
  // A PM, now or before: this session's own records, the project's PM by its id, and one that handed itself over.
  const isPm = (record: string) => stats.pms.includes(record) || idsOf(record).some(id => id === project?.pmId || !!all[id]?.selfHandoff?.to)
  const ledger = project?.ledger ?? []
  const rows = shareRows(sharesOf(stats, { ledger, isPm, idsOf }, since))
  const mine = await read($, agents)
  const why = whyLargest(rows, id => {
    const item = ledger.find(one => one.id === id)

    return item ? failsOf(item, mine, since * HOUR) : 0
  })
  await note($, { rows, why })
}

// ── The round ──

/** A round is under way: the first reading of the records may take longer than the poll. */
let isBusy = false

/** The poll's part of it, for the PM's board while it is open; closed, nothing is read. */
export async function meterRound($: EngineInterface): Promise<void> {
  if (isBusy) return
  isBusy = true
  try {
    await readAll($)
  } finally {
    isBusy = false
  }
}

/** Each part by itself: one that fails leaves the others. */
async function part($: EngineInterface, run: () => Promise<unknown>) {
  await run().catch(err => $.ui.log(`project-pm: usage: ${reason(err)}`))
}

/** The figures too old to say anything of now go from the state, so that a band nothing else draws again drops them (T-160). */
async function forgetStale($: EngineInterface, now: number) {
  const noted = await read($, meter)
  const { battery, trend, cpu, isHeld } = meterNow(noted, now)
  await note($, { battery, trend, cpu, isHeld, limits: limitsStill(noted, now) })
}

/** Keeps in this chat's own record that a usage limit ended its turn (T-308): it cannot read the words of its own error. */
async function noteRanOut($: EngineInterface, now: number) {
  const out = quotaOutNow(await read($, meter), now)
  if (out) await changeMine($, track => (track.endedInError ? { ...track, outUntil: out.resetsAt } : track))
}

/**
 * A turn of the PM's ended: its band shows this computer and the quota with the board closed too (T-160). The quota is the
 * engine's to say; the computer is looked at, which starts a program, only once the last look is a while ago.
 */
export async function meterAfterTurn($: EngineInterface, endedInError = false): Promise<void> {
  const self = await read($, me)
  if (!self?.id || self.isScratch || (!self.isPm && !endedInError)) return
  const now = await $.clock.now()
  await part($, () => readLimits($, now))
  if (endedInError) await part($, () => noteRanOut($, now))
  if (!self.isPm) return
  await part($, async () => note($, { isSaving: await modeNow($) }))
  if (!last || !isWithin(last.at, now, Math.max(TURN_LOOK_MS, nextLookIn(last)))) await part($, () => look($))
}

async function readAll($: EngineInterface) {
  const self = await read($, me)
  if (!self?.id || !self.isPm || self.isScratch) return
  const now = await $.clock.now()
  await part($, () => forgetStale($, now))
  if (!(await $.ui.panes()).some(pane => pane.id === PANE && pane.isPlaced && pane.isShown)) return
  await part($, () => readLimits($, now))
  await part($, async () => note($, { isSaving: await modeNow($) }))
  if (!last || !isWithin(last.at, now, nextLookIn(last))) await part($, () => look($))
  if (!held || !isWithin(recordsAt, now, RECORDS_MS)) {
    recordsAt = now
    await part($, () => readRecords($, self, now))
  }
  await part($, () => noteShares($, self, now))
  await part($, () => note($, { isReading: false }))
}
