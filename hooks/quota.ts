// Context and quota (T-48, M8), the hooks' side: what each session records of its own context, the PM compacting
// itself, the hand-overs, and the PM's SendMessage weighed by what waking costs. The decisions are in context.ts.

import { atom, read, update } from 'claude-code'
import type { EngineInterface } from 'claude-code'

import type { Me, PendingHandoff, ProjectFile, Session, Sessions, Track } from '../types'
import { MGMT, askMine, changeMine, claim, dataDir, getMine, identify, openProject, readCopy, reason, sameJson, str, textOf } from './actions'
import {
  COMPACT_DELAY_MS,
  contextOf,
  getThresholds,
  effectiveTokens,
  handoverFromOf,
  handoverMarker,
  hasWorkLeft,
  holdsSend,
  idleOf,
  idleText,
  isHandoverBrief,
  isUnstartedAnswer,
  isUserPrompt,
  needsHandoff,
  pmHandoverPath,
  sendKey,
  shouldCompact,
  startedIdOf,
  tokensText,
  usageTokens,
  wakeCost,
  withAutoCompact,
  withoutAutoCompact,
} from './context'
import type { ContextMark, UsageLike } from './context'
import { clip, handoverSourceOf, hasAlikeHandoffs, isHandoffSettled, projectKey, sessionName, sessionsTitled, startedAlikeText, startedLike, UNKNOWN_ID, withPendingHandoff, withStarted, withoutStartedHandoff } from './sessions'
import type { BoardInput } from './sessions'
import { projectIn } from './projectfile'
import { fromBase64 } from './sha256'
import type { Copy } from './projectfile'
import { t } from './messages'

// The engine reads each module's state refs from its own source: these name the same values as the other modules'.
const me = atom({ plugin: 'project-pm', key: 'me' } as const, null as Me | null)
const sessions = atom({ plugin: 'project-pm', key: 'sessions' } as const, { list: [], fetchedAt: 0, error: null } as Sessions)
const tracks = atom({ plugin: 'project-pm', key: 'tracks' } as const, {} as Record<string, Track>)
const projects = atom({ plugin: 'project-pm', key: 'projects' } as const, {} as Record<string, ProjectFile>)
const liveContext = atom({ plugin: 'project-pm', key: 'liveContext' } as const, {} as Record<string, ContextMark>)
/** The sessions this one started of late, by title: the app may not list them yet when a hand-over of the title is held (T-159). */
const startedLately = atom({ plugin: 'project-pm', key: 'startedLately' } as const, [] as { title: string; id: string }[])

/** The window the pane's last-resort button sets in the project's settings.local.json: Claude Code then compacts there itself. */
export const BUTTON_WINDOW = 300_000

/** How long after `$.command.run` a compaction may still come in before the try counts as failed. */
export const COMMAND_GRACE_MS = 60_000

/** How often, and how long apart, a new PM checks that the old PM started it (its start_session answer comes after the start). */
const CLAIM_RETRIES_MS = [2_000, 5_000, 15_000, 30_000]

// ── The turn: whether it is the person's own, and what it left the context at ──

/** Whether the turn running now was started by the person's own message: start_session works only in such a turn. */
let isUserTurn = false

export function noteSubmit(e: { text: string; isMeta?: boolean; command?: unknown; origin?: { kind?: string; name?: string } }) {
  // This mod's own wake-ups are not the person's; another plugin's prompt is (the test host's included).
  isUserTurn = isUserPrompt({ ...e, origin: e.origin?.kind === 'plugin' && e.origin.name !== 'project-pm' ? undefined : e.origin })
}

export function isPersonTurn(): boolean {
  return isUserTurn
}

/**
 * The context the last request read: the engine's live figure (what the status line shows), else the turn's usage.
 * The turn's usage sums every request of the turn, so it stands in only when the live figure is not there.
 */
async function measure($: EngineInterface, usage: UsageLike): Promise<number | null> {
  try {
    const live = (await $.session.usage()).context?.tokens
    if (typeof live === 'number' && live > 0) return live
  } catch {
    // An engine without the figure: the turn's own usage.
  }

  return usageTokens(usage)
}

/** Whether a compaction of the PM is under way (scheduled, or trying), so one threshold crossing compacts once. */
let isCompacting = false

/**
 * A main-loop turn ended: its context goes into this session's track (and, the first turn after a compaction, as the
 * compaction's measured "after"). The PM past its threshold compacts itself, between turns.
 */
export async function afterTurn($: EngineInterface, usage: UsageLike) {
  const tokens = await measure($, usage)
  if (tokens === null) return
  const now = await $.clock.now()
  await changeMine($, track => {
    const next: Track = { ...track, context: { tokens, at: now } }
    // The figure after a compaction counts the summary alone; the next turn's counts the whole prompt, as people see it.
    if (track.compacted && !track.compacted.isMeasured && tokens < track.compacted.before) next.compacted = { ...track.compacted, after: tokens, isMeasured: true }
    // The turn that was told to hand the PM over ended with no new PM: the button is what is left.
    if (track.selfHandoff?.shownAt && !track.selfHandoff.to && !track.selfHandoff.failedAt) next.selfHandoff = { ...track.selfHandoff, failedAt: now }

    return next
  })
  const self = await read($, me)
  const mine = getMine()
  if (!self?.isPm || !mine || isCompacting || !shouldCompact(tokens, getThresholds().compact, mine.compactFailedAt)) return
  isCompacting = true
  // A moment after the turn: the session is between turns by then, where a compaction is taken.
  $.clock.after(COMPACT_DELAY_MS, () => {
    void compactSelf($, tokens)
      .catch(err => $.ui.log(`project-pm: ${reason(err)}`))
      .finally(() => {
        isCompacting = false
      })
  })
}

/**
 * The PM compacts itself: `$.session.compact` (the interactive CLI), else `/compact` through `$.command.run` (the desktop
 * app, an SDK session, refuses the first). Both failing, it is told to hand itself over (prompt.compose), and is not
 * tried again until its context has grown by RETRY_AFTER.
 */
export async function compactSelf($: EngineInterface, tokens: number): Promise<'compact' | 'command' | 'failed'> {
  const instructions = t('context.compactInstructions')
  const startedAt = await $.clock.now()
  try {
    const done = compactedSizes(await $.session.compact({ instructions }))
    if (done) {
      await recordCompaction($, done.tokensBefore ?? tokens, done.tokensAfter, 'plugin')

      return 'compact'
    }
  } catch {
    // Refused (an SDK session, a turn running): the command next.
  }
  const isCompactedSince = () => (getMine()?.compactedAt ?? 0) >= startedAt
  try {
    await $.command.run({ command: 'compact', args: instructions })
    if (isCompactedSince()) return 'command'
    // Run, but no compaction seen yet: it may still be queued behind a turn.
    $.clock.after(COMMAND_GRACE_MS, () => {
      if (!isCompactedSince()) void compactFailed($, tokens).catch(() => undefined)
    })

    return 'command'
  } catch {
    // Not there either.
  }
  await compactFailed($, tokens)

  return 'failed'
}

async function compactFailed($: EngineInterface, tokens: number) {
  const now = await $.clock.now()
  await changeMine($, track => ({ ...track, compactFailedAt: tokens, selfHandoff: track.selfHandoff && !track.selfHandoff.failedAt ? track.selfHandoff : { at: now, tokens } }))
}

/** A compaction's sizes, or null when a hook vetoed it (`{ skip }`). */
export function compactedSizes(result: unknown): { tokensBefore?: number; tokensAfter?: number } | null {
  const r = (result ?? {}) as { skip?: unknown; tokensBefore?: unknown; tokensAfter?: unknown }
  if (typeof r.skip === 'string') return null
  const size = (n: unknown) => (typeof n === 'number' && Number.isFinite(n) ? n : undefined)

  return { tokensBefore: size(r.tokensBefore), tokensAfter: size(r.tokensAfter) }
}

/** A compaction of the main conversation, any trigger: the size it left, and for the PM its card's before and after. */
export async function recordCompaction($: EngineInterface, before: number | undefined, after: number | undefined, trigger: string) {
  if (typeof after !== 'number' || !(after > 0)) return
  const now = await $.clock.now()
  const self = await read($, me)
  await changeMine($, track => {
    const next: Track = { ...track, compactedTo: after, compactedAt: now }
    // Claude Code's idle compaction (precompute) is not the PM's doing: its card keeps the last one it made.
    if (self?.isPm && trigger !== 'precompute') {
      const from = before ?? track.context?.tokens ?? 0
      next.compacted = { before: from, after, at: now, isMeasured: false }
      delete next.compactFailedAt
      if (!next.selfHandoff?.to) delete next.selfHandoff
    }

    return next
  })
}

// ── What the turn is told (prompt.compose) ──

/** Whether a session still has work to hand over (context.ts hasWorkLeft), by its project's ledger. */
function hasWork(id: string, track: Track | undefined, project: ProjectFile | undefined): boolean {
  return hasWorkLeft(id, track, project?.ledger ?? [])
}

export type Section = { id: string; text: string; scope: 'session' }

/**
 * The quota sections of this turn's system prompt: a session past the hand-over threshold with work left is asked to
 * hand over; the PM, on the person's own turn, to hand itself over (compaction failed) and to start the hand-overs the
 * app would not start before.
 */
export async function quotaSections($: EngineInterface): Promise<Section[]> {
  const self = await read($, me)
  const mine = getMine()
  if (!self?.id || !mine) return []
  const project = (await read($, projects))[self.projectKey]
  const mark = mine.context ?? null
  if (!self.isPm) {
    if (!project?.pmId || project.isDismissed || !mark) return []
    if (!needsHandoff(mark, mine, getThresholds().handoff, hasWork(self.id, mine, project))) return []
    const text = t('context.handoffAsk', { tokens: tokensText(effectiveTokens(mark, mine)), threshold: tokensText(getThresholds().handoff), template: t('handover.template') })

    return [{ id: 'project-pm:handoff', text, scope: 'session' }]
  }
  if (!isUserTurn) return []
  const out: Section[] = []
  const handoff = mine.selfHandoff
  if (handoff && !handoff.to && !handoff.failedAt && mark && effectiveTokens(mark, mine) >= getThresholds().compact) {
    const path = pmHandoverPath(await dataDir($), self.projectName, handoff.at)
    const text = t('context.selfHandoff', { tokens: tokensText(effectiveTokens(mark, mine)), path, marker: handoverMarker(self.id), project: self.projectName })
    out.push({ id: 'project-pm:self-handoff', text, scope: 'session' })
    if (!handoff.shownAt) {
      const now = await $.clock.now()
      await changeMine($, track => (track.selfHandoff ? { ...track, selfHandoff: { ...track.selfHandoff, shownAt: now } } : track))
    }
  }
  // One started some other way since, or held too long, is not asked for again (T-60).
  await prunePendingHandoffs($, self)
  const pending = getMine()?.pendingHandoffs ?? []
  if (pending.length) {
    const list = pending.map(one => t('context.pendingItem', { title: one.title, prompt: clip(one.prompt, 600) }) + startedAlikeText(one)).join('\n')
    out.push({ id: 'project-pm:pending-handoffs', text: t('context.pending', { list }) + (hasAlikeHandoffs(pending) ? `\n${t('context.pendingAlike')}` : ''), scope: 'session' })
  }

  return out
}

// ── The PM's round: live figures, and an idle session to hand over ──

/** Parses get_usage's answer: `{ context: { status: 'ok', tokensUsed } }`; an idle session's is not ok. */
export function liveTokensOf(text: string): number | null {
  try {
    const context = (JSON.parse(text) as { context?: { status?: unknown; tokensUsed?: unknown } }).context
    const used = context?.tokensUsed

    return context?.status === 'ok' && typeof used === 'number' && used > 0 ? used : null
  } catch {
    return null
  }
}

/** The last activity each running session had when get_usage was last asked about it. */
const usageAskedAt = new Map<string, string>()

/**
 * The PM's round: the desktop app's live context of the project's running sessions (get_usage), and an idle session
 * past the hand-over threshold with work left, for which the PM is woken once (a turn of the mod's, not the person's).
 */
export async function quotaRound($: EngineInterface) {
  const self = await read($, me)
  if (!self?.id || !self.isPm) return
  const list = (await read($, sessions)).list.filter(one => projectKey(one.cwd) === self.projectKey && one.id !== self.id)
  const now = await $.clock.now()
  const held = await read($, liveContext)
  const live: Record<string, ContextMark> = {}
  for (const one of list.filter(s => s.isRunning)) {
    // Asked again only once the session did something since: a quiet PM asks the app nothing new (as its other rounds).
    if (usageAskedAt.get(one.id) === one.lastActivityAt) {
      if (held[one.id]) live[one.id] = held[one.id]!
      continue
    }
    usageAskedAt.set(one.id, one.lastActivityAt)
    try {
      const result = await $.mcp.call(MGMT, 'get_usage', { session_id: one.id })
      const tokens = result.isError ? null : liveTokensOf(textOf(result))
      if (tokens !== null) live[one.id] = { tokens, at: now }
      else if (held[one.id]) live[one.id] = held[one.id]!
    } catch {
      if (held[one.id]) live[one.id] = held[one.id]!
    }
  }
  if (!sameJson(held, live)) await update($, liveContext, () => live)
  await prunePendingHandoffs($, self)
  const all = await read($, tracks)
  const project = (await read($, projects))[self.projectKey]
  for (const one of list) {
    if (one.isRunning || getMine()?.handoffAsked?.[one.id] !== undefined) continue
    const track = all[one.id]
    const mark = contextOf(track, live[one.id])
    if (!mark || !needsHandoff(mark, track, getThresholds().handoff, hasWork(one.id, track, project))) continue
    await changeMine($, mine => ({ ...mine, handoffAsked: { ...(mine.handoffAsked ?? {}), [one.id]: now } }))
    const text = t('context.wakePm', { name: sessionName(one, track), id: one.id, tokens: tokensText(effectiveTokens(mark, track)) })
    void $.prompt.submit({ text }).catch(err => $.ui.log(`project-pm: ${reason(err)}`))
    // One a round: the PM's turn takes it from there.
    break
  }
}

// ── The PM's SendMessage, weighed by what waking costs ──

/** The PM's sends held once, by recipient and message, and when. */
const heldSends = new Map<string, number>()

/** The session a SendMessage `to` names: its id, or its title. */
function recipientOf(list: Session[], to: string): Session | undefined {
  const bare = to.replace(/\s*\[[^\]]*\]\s*$/, '').trim()

  return list.find(one => one.id === bare) ?? list.find(one => !!one.title && one.title.trim() === bare)
}

/**
 * Why the PM's SendMessage waits, once: an idle session whose wake costs WAKE_ASK or more. The same message again
 * within RESEND_MS goes through, as does a send to a session the PM was woken to ask for hand-over notes.
 */
export async function heldSendReason($: EngineInterface, input: Record<string, unknown>): Promise<string | null> {
  const self = await read($, me)
  const to = str(input.to)?.trim()
  if (!self?.isPm || !to) return null
  const one = recipientOf((await read($, sessions)).list, to)
  if (!one || one.isRunning || one.id === self.id) return null
  if (getMine()?.handoffAsked?.[one.id] !== undefined) return null
  const track = (await read($, tracks))[one.id]
  const mark = contextOf(track, (await read($, liveContext))[one.id])
  if (!mark) return null
  const now = await $.clock.now()
  const idle = idleOf(one, track, now)
  const tokens = effectiveTokens(mark, track)
  const cost = wakeCost(tokens, idle)
  const key = sendKey(one.id, str(input.message) ?? '')
  if (!holdsSend(cost, idle, heldSends.get(key), now)) return null
  heldSends.set(key, now)

  return t('context.sendHeld', { name: sessionName(one, track), tokens: tokensText(cost), context: tokensText(tokens), time: idleText(idle) })
}

/** Forgets the held sends (a test's fresh start). */
export function forgetHeldSends() {
  heldSends.clear()
}

// ── start_session: hand-overs the app would not start, and the PM's own ──

/** A tool's answer as text: a string, MCP content, or anything else as JSON. */
function answerText(value: unknown): string {
  if (typeof value === 'string') return value
  if (Array.isArray(value)) return value.map(part => (typeof part === 'string' ? part : str((part as { text?: unknown })?.text) ?? '')).join('\n')
  if (value && typeof value === 'object' && Array.isArray((value as { content?: unknown }).content)) return answerText((value as { content: unknown }).content)

  return value === undefined ? '' : JSON.stringify(value)
}

/** Whether a start_session, once answered, started nothing: it was refused, or its answer is a proposal alone (isUnstartedAnswer). */
export function isUnstarted(result: { deny?: string; isError?: boolean; result?: unknown }): boolean {
  if (result.deny !== undefined || result.isError === true) return true
  const answer = answerText(result.result)

  return !startedIdOf(answer) && isUnstartedAnswer(answer)
}

/**
 * The PM's start_session, once answered: a hand-over the app refused (a turn another session's message started) is kept
 * for the person's next message; one that started leaves that list. The PM's own hand-over notes the new PM.
 */
export async function afterStartSession($: EngineInterface, input: Record<string, unknown>, result: { deny?: string; isError?: boolean; result?: unknown }) {
  const self = await read($, me)
  if (!self?.isPm) return
  const prompt = str(input.prompt) ?? ''
  const title = str(input.title)?.trim() || clip(prompt, 60)
  const isRefused = result.deny !== undefined || result.isError === true
  const answer = isRefused ? '' : answerText(result.result)
  const id = isRefused ? null : startedIdOf(answer)
  const isOwn = handoverFromOf(prompt) === self.id
  const now = await $.clock.now()
  // The session it comes from, recorded so that its own activity is never taken for the new one's (T-60).
  const everyone = (await read($, sessions)).list
  const list = everyone.filter(one => projectKey(one.cwd) === self.projectKey)
  const project = (await read($, projects))[self.projectKey]
  const from = handoverSourceOf({ title, prompt }, list, await read($, tracks), project?.ledger ?? [], getMine()?.handoffAsked, self.id)
  const brief = { title, prompt, ...(from ? { from } : {}) }
  // Started, with a local id or without one (a cloud session; T-60): not a hand-over to start again.
  if (!isUnstarted(result)) {
    // A cloud session is noted by its own id.
    const started = id ?? /\bsession_[0-9a-z]+/i.exec(answer)?.[0] ?? null
    await update($, startedLately, was => [...was, { title, id: started ?? UNKNOWN_ID }].slice(-50))
    await changeMine($, track => {
      const pending = withoutStartedHandoff(track.pendingHandoffs ?? [], brief, started)
      const next: Track = { ...track, pendingHandoffs: pending }
      if (!pending.length) delete next.pendingHandoffs
      if (isOwn && id) next.selfHandoff = { ...(track.selfHandoff ?? { at: now, tokens: track.context?.tokens ?? 0 }), to: id }

      return next
    })

    return
  }
  if (isOwn || !isHandoverBrief(prompt)) return
  // A session that is there already is not the one it is to start, whatever its title is later (T-159).
  const lately = (await read($, startedLately)).filter(one => one.title === title).map(one => one.id)
  const sources = [...new Set([...list.map(one => one.id).filter(one => one !== self.id), ...sessionsTitled(title, everyone, await read($, tracks), self.id), ...lately])]
  const entry = { ...brief, at: now, ...(sources.length ? { sources } : {}) }
  await changeMine($, track => ({ ...track, pendingHandoffs: withPendingHandoff(track.pendingHandoffs ?? [], entry) }))
}

/** How long a hand-over may wait to start before it is dropped as stale (T-60): its work items stay on the ledger. */
export const PENDING_HANDOFF_MS = 7 * 24 * 3_600_000

/**
 * The PM's hand-overs to start, less those settled (isHandoffSettled: the new session was started some other way, or
 * the work items it names are closed) and those held longer than PENDING_HANDOFF_MS (T-60). One that stays notes the
 * sessions of its title at work since, which may be for it or for another of that title (T-159). Written only on a change.
 */
async function prunePendingHandoffs($: EngineInterface, self: Me) {
  const pending = getMine()?.pendingHandoffs ?? []
  if (!pending.length) return
  const everyone = (await read($, sessions)).list
  const project = (await read($, projects))[self.projectKey]
  const mine = getMine()!
  const input: BoardInput = {
    project: { name: self.projectName, path: self.projectPath },
    sessions: everyone.filter(one => projectKey(one.cwd) === self.projectKey),
    everyone,
    tracks: { ...(await read($, tracks)), [mine.id]: mine },
    words: {},
    ledger: project?.ledger ?? [],
    now: await $.clock.now(),
    isIncludingDone: false,
    pmId: self.id,
  }
  const isOver = (one: PendingHandoff) => input.now - one.at >= PENDING_HANDOFF_MS || isHandoffSettled(one, input)
  // Judged as they were read: one held or noted since is left as it is.
  const judged = pending.map(one => ({ one, isOver: isOver(one), started: startedLike(one, input) }))
  if (!judged.some(row => row.isOver || row.started.length)) return
  await changeMine($, track => {
    const left = (track.pendingHandoffs ?? []).flatMap(one => {
      const row = judged.find(({ one: was }) => was.at === one.at && was.prompt === one.prompt && was.title === one.title && was.from === one.from)

      return row?.isOver ? [] : [withStarted(one, row?.started ?? [])]
    })
    const next: Track = { ...track, pendingHandoffs: left }
    if (!left.length) delete next.pendingHandoffs

    return next
  })
}

/**
 * The new PM of a hand-over claims the project when its brief names the old PM, that PM is still the project's, and
 * the old PM's own track says it started this session. The old PM's answer may come after the start: asked again a few times.
 * A track that still cannot be read at the last of them is said, not taken for one that names nobody (T-120).
 */
export async function claimHandover($: EngineInterface, from: string, attempt = 0): Promise<boolean> {
  const self = await identify($)
  if (!self?.id || self.isPm || self.isScratch) return false
  // One that cannot be read right now is asked about again, and claimed only once it can (T-113).
  const { project, blocked } = await openProject($, self.projectKey, self.projectName, self.projectPath)
  const file = `${await dataDir($)}/sessions/${from}.json`
  const old: Copy = project.pmId === from ? await readCopy($, file) : { state: 'none' }
  if (!blocked && old.state === 'sound' && (old.file as Track).selfHandoff?.to === self.id) {
    const { text, isDone } = await claim($, from)
    if (!isDone) $.ui.toast(text)

    return isDone
  }
  const wait = CLAIM_RETRIES_MS[attempt]
  if ((blocked || project.pmId === from) && wait !== undefined) $.clock.after(wait, () => void claimHandover($, from, attempt + 1).catch(() => undefined))
  else if (blocked) $.ui.toast(blocked)
  else if (old.state === 'closed' || old.state === 'damaged') {
    const why = old.state === 'closed' ? t('claim.recordShut', { reason: old.reason }) : t('claim.recordDamaged')
    $.ui.toast(t('claim.handoverUnread', { project: self.projectName, file, why }))
  }

  return false
}

// ── The pane's last resort: Claude Code compacts the project's sessions itself ──

/** The settings file the button writes: the project's own, local to this machine. */
export function buttonSettingsPath(projectPath: string): string {
  return `${projectPath.replace(/\\/g, '/').replace(/\/+$/, '')}/.claude/settings.local.json`
}

/** Whether the pane offers the button: the PM's compaction and its own hand-over both failed. */
export function needsButton(track: Track | null | undefined): boolean {
  return !!track?.selfHandoff?.failedAt && !track.selfHandoff.to && !track.autoCompactSet
}

/**
 * The settings file's text, null where there is none; `why` where it does not open, or is not UTF-8 (T-126): the
 * engine reads what is no UTF-8 as U+FFFD, and that written back would garble the file. The sign may also be the
 * person's own: the bytes say.
 */
async function settingsText($: EngineInterface, path: string): Promise<{ text: string | null } | { why: string }> {
  try {
    // None is there: the button makes one, and the undo has nothing to do. One that is there and does not open is no such thing (T-118).
    if (!(await $.fs.exists(path))) return { text: null }
    const text = await $.fs.read(path)
    const signs = text.split('\uFFFD').length - 1
    if (signs) {
      const bytes = fromBase64((await $.fs.read(path, { as: 'bytes' })).base64)
      const own = bytes.filter((byte, i) => byte === 0xef && bytes[i + 1] === 0xbf && bytes[i + 2] === 0xbd).length
      if (own !== signs) return { why: t('context.buttonNotUtf8', { path }) }
    }

    return { text }
  } catch (err) {
    return { why: t('context.buttonShut', { path, reason: reason(err) }) }
  }
}

/**
 * The button: `autoCompactWindow` in the project's settings.local.json, every other byte as it was; the text before kept
 * for the undo, in this session's own record: nothing is set while that has not been loaded (T-126).
 */
export async function setAutoCompact($: EngineInterface): Promise<string> {
  const self = await read($, me)
  if (!self) return t('context.buttonFailed', { reason: 'no project' })
  const own = await askMine($, 'set')
  if ('unread' in own) return t('context.buttonFailed', { reason: own.unread })
  const path = buttonSettingsPath(self.projectPath)
  const found = await settingsText($, path)
  if ('why' in found) return t('context.buttonFailed', { reason: found.why })
  const before = found.text
  const text = withAutoCompact(before, BUTTON_WINDOW)
  if (text === null) return t('context.buttonFailed', { reason: t('context.buttonUnreadable', { path }) })
  try {
    await $.fs.write(path, text)
  } catch (err) {
    return t('context.buttonFailed', { reason: reason(err) })
  }
  const now = await $.clock.now()
  await changeMine($, track => ({ ...track, autoCompactSet: { path, before, at: now } }))

  return t('context.buttonDone')
}

/**
 * The undo: the file as it was, byte for byte, when nothing else changed it since; else only the key put back. Where it
 * cannot be read, understood or written, nothing is undone, and that is said: the text before stays kept, to try again
 * (T-120). So where this session's own record, which holds that text, has not been loaded (T-122).
 */
export async function undoAutoCompact($: EngineInterface): Promise<string> {
  const failed = (why: string) => t('context.buttonNotUndone', { reason: why })
  const own = await askMine($, 'undo')
  if ('unread' in own) return failed(own.unread)
  const set = own.track.autoCompactSet
  if (!set) return t('context.buttonUndone')
  const found = await settingsText($, set.path)
  if ('why' in found) return failed(found.why)
  // None is there any more: the setting went with it.
  const now = found.text
  if (now !== null) {
    if (!('value' in projectIn(now))) return failed(t('context.buttonUnreadable', { path: set.path }))
    const previous = set.before === null ? null : previousWindow(set.before)
    const wrote = withAutoCompact(set.before, BUTTON_WINDOW)
    const text = now === wrote && set.before !== null ? set.before : withoutAutoCompact(now, previous)
    try {
      await $.fs.write(set.path, text)
    } catch (err) {
      return failed(reason(err))
    }
  }
  await changeMine($, track => {
    const next = { ...track }
    delete next.autoCompactSet

    return next
  })

  return t('context.buttonUndone')
}

/** The `autoCompactWindow` a settings text held before the button, or null. */
function previousWindow(text: string): number | string | null {
  try {
    const value = (JSON.parse(text) as Record<string, unknown>).autoCompactWindow

    return typeof value === 'number' || typeof value === 'string' ? value : null
  } catch {
    return null
  }
}
