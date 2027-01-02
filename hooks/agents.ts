// The PM's agents: what a task notification says of one, the state its reply leaves it in, the brief each one is
// given, and the notification as the PM reads it. Pure: actions.ts keeps the records and register.tsx the hooks.

import type { AgentMark, AgentRecord, AgentState, LedgerItem } from '../types'
import { t } from './messages'
import { isSameId, qaBrief } from './qa'
import { keptQuestion, parseQuestion, withQuestion, withoutQuestion } from '../core/src/question'
import type { Kept } from '../core/src/question'

/** One line, cut to `max` characters (the same as sessions.ts's clip, which imports this file). */
function clip(text: string, max: number): string {
  const flat = text.replace(/\s+/g, ' ').trim()

  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat
}

/** Agent types that only read (role.text names them): they work in the PM's folder. Any other works in a git worktree of its own. */
export const READ_ONLY_TYPES: readonly string[] = ['Explore', 'Plan', 'claude-code-guide', 'web-fetch']

/** How long an agent's first line is kept, and how many agents the PM's track keeps (the latest; running ones always). */
export const RESULT_LINE = 120
export const AGENTS_KEPT = 50

/** The work item an agent's description leads with: T-12 → 12. */
export function itemOf(description: string): number | null {
  const m = /^\s*T-(\d+)\b/i.exec(description)

  return m ? Number(m[1]) : null
}

/** What one `<task-notification>` says of a finished agent (or command: the caller keeps those it knows). */
export type Notice = {
  id: string
  status: string
  result: string
  tokens?: number
  tools?: number
  durationMs?: number
  worktree?: { path: string; branch: string }
  /**
   * It stopped with background work of its own still running: `completed`, yet the agent may resume and the same
   * task-id notifies again, so its result may be interim (T-69). Set only then.
   */
  interim?: true
}

const field = (block: string, name: string) => new RegExp(`<${name}>([\\s\\S]*?)</${name}>`).exec(block)?.[1]
/** The agent's reply: from its first `<result>` to its last `</result>`, so a reply that writes `</result>` itself is whole (T-71). */
const RESULT = /<result>([\s\S]*)<\/result>/

/** A status that ends an agent however its reply reads. */
const FAILED = /failed|killed|stopped|error/i
/**
 * What the engine's note and summary say of an agent that stopped while background work of its own still runs, or
 * (should an engine say so) while agents it started still run (T-71).
 */
const INTERIM_NOTE = /stopped with background work of its own still running|the result below may be interim/i
const INTERIM_SUMMARY = /is waiting on (its own background work|agents it started)/i

/**
 * Whether a notification's body (between its tags) is interim: the agent stopped with background work of its own still
 * running, and the same task-id notifies again (T-69). By the engine's own words, the note or the summary, never the
 * agent's result: everything from its first `<result>` to its last `</result>` is left out, so a reply that quotes the
 * engine's tags (a report about this very rule) reads as the final one it is. One that failed or was killed has ended.
 */
export function isInterimNotice(block: string): boolean {
  const own = block.replace(RESULT, '')
  const status = field(own, 'status')?.trim() ?? ''

  return !FAILED.test(status) && (INTERIM_NOTE.test(field(own, 'note') ?? '') || INTERIM_SUMMARY.test(field(own, 'summary') ?? ''))
}

/** Every notification in a prompt's text. */
export function noticesOf(text: string): Notice[] {
  return [...text.matchAll(/<task-notification>([\s\S]*?)<\/task-notification>/g)].flatMap(m => {
    const block = m[1]!
    const id = field(block, 'task-id')?.trim()
    if (!id) return []
    const number = (name: string) => {
      const value = Number(field(block, name))
      return Number.isFinite(value) && field(block, name) !== undefined ? value : undefined
    }
    const path = field(block, 'worktreePath')?.trim()
    const branch = field(block, 'worktreeBranch')?.trim()

    return [{
      id,
      status: field(block, 'status')?.trim() ?? '',
      result: RESULT.exec(block)?.[1]?.trim() ?? '',
      tokens: number('subagent_tokens'),
      tools: number('tool_uses'),
      durationMs: number('duration_ms'),
      worktree: path && branch ? { path, branch } : undefined,
      ...(isInterimNotice(block) ? { interim: true as const } : {}),
    }]
  })
}

/**
 * What an Agent call answered that waited for its agent (T-133), as the notification it will never get: the engine may
 * run one in the foreground whatever the call asked (a `web-fetch` agent), and its report is then the call's own result.
 * Null for an agent launched in the background: its end is still to come. Of the result's blocks, those the harness put
 * before and after the report are left out. One that stopped at its turn limit, or gave no report, has not finished.
 */
export function noticeOfCall(result: unknown): Notice | null {
  const r = (result ?? {}) as Record<string, unknown>
  if (r.status !== 'completed' || typeof r.agentId !== 'string') return null
  const number = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? value : undefined)
  const blocks = Array.isArray(r.content) ? (r.content as { text?: unknown }[]).map(one => (typeof one?.text === 'string' ? one.text : '')) : []
  const own = blocks.slice(number(r.harnessNoteCount) ?? 0, blocks.length - (number(r.harnessTailCount) ?? 0)).join('\n').trim()
  const handedBack = (r.handbackReport as { text?: unknown } | undefined)?.text
  const limit = r.turnLimit as { note?: unknown } | undefined
  const why = [limit?.note, r.noReportNote].find(note => typeof note === 'string') as string | undefined

  return {
    id: r.agentId,
    status: limit || r.noReportNote || r.handback === 'withheld' ? 'failed' : 'completed',
    result: (typeof handedBack === 'string' && handedBack.trim()) || own || why || blocks.join('\n').trim(),
    tokens: number(r.totalTokens),
    tools: number(r.totalToolUseCount),
    durationMs: number(r.totalDurationMs),
    worktree: typeof r.worktreePath === 'string' && typeof r.worktreeBranch === 'string' ? { path: r.worktreePath, branch: r.worktreeBranch } : undefined,
  }
}

/**
 * A line the harness puts before a reply, never its writer's: nothing but one closed tag with a dash in its name, as
 * `<artifact-content-authored-by-others/>` (some of the reply may be written by others), also with its marks escaped.
 */
const MARKER_LINE = /^(?:<|&lt;)[a-z][a-z0-9]*(?:-[a-z0-9]+)+(?:\s[^<>]{0,200})?\/(?:>|&gt;)$/i

/** What the harness says under such a line, and of a reply its own check found something in (T-295). */
const MARKER_WORDS = /^(?:This agent|The (?:result|report) below)\b.*\b(?:not|never) (?:as )?instructions\b/i
const CHECK_LINE = /^\[harness: subagent output\b.*\]$/i

/** The lines the harness put before a reply, as they came; none for an ordinary reply, or one that holds nothing else (T-117, T-295). */
export function markersOf(result: string): string[] {
  const lines = result.split('\n').map(line => line.trim()).filter(Boolean)
  const real = lines.findIndex((line, i) => !MARKER_LINE.test(line) && !CHECK_LINE.test(line) && !(i > 0 && MARKER_WORDS.test(line)))

  return real > 0 ? lines.slice(0, real) : []
}

/**
 * A reply's first line, as the brief asks an agent to write it: `[status, commit] summary`. The lines the harness puts
 * before it are not it (markersOf).
 */
export function firstLine(result: string): string {
  return clip(result.split('\n').filter(line => line.trim())[markersOf(result).length] ?? '', RESULT_LINE)
}

/** The commit a first line names: `[done, 3fa1c2e] …`. */
export function commitOfLine(line: string): string | undefined {
  return /^\[[^\]]*?\b([0-9a-f]{7,40})\b[^\]]*\]/i.exec(line)?.[1]?.toLowerCase()
}

/**
 * Where a finished agent stands: failed or stopped; waiting on the person (its first line says waiting_user or
 * blocked); to verify (it committed in a worktree, for the PM to merge); else done. `isCutOff`: its reply is an error's
 * own words (sessions.ts isErrorReply), so an API error or a usage limit ended it: failed, also when its notification
 * says completed (T-100).
 */
export function stateOf(status: string, line: string, isIsolated: boolean, isCutOff = false): AgentState {
  if (FAILED.test(status) || isCutOff) return 'failed'
  if (/^\[\s*(waiting_user|blocked)\b/i.test(line)) return 'decide'
  if (isIsolated && commitOfLine(line)) return 'verify'

  return 'done'
}

/**
 * What is kept of a reply (T-256): its first line and, where it waits for the person, its question in the standard form
 * behind it. One the harness says others may have written some of (markersOf) asks nothing by itself: a press would make
 * those words the person's, so the PM puts it in its own.
 */
export function keptReply(result: string, state: AgentState): string {
  const line = firstLine(result)
  const isAsking = state === 'decide' && /^\[\s*waiting_user\b/i.test(line) && !markersOf(result).length

  return withQuestion(line, isAsking ? parseQuestion(result) : null)
}

/** The first line of an agent's reply, or its words so far, without the question kept behind it. */
export const agentLine = (one: Pick<AgentRecord, 'result'>): string => withoutQuestion(one.result ?? '')

/** The question an agent waits with, pressed already or not; null for one the PM has to put into words first. */
export const questionOfAgent = (one: Pick<AgentRecord, 'state' | 'result'>): Kept | null => (one.state === 'decide' ? keptQuestion(one.result) : null)

/**
 * Whether an agent waits for the person (T-256): it stopped to ask, and its question is one a card can show and nobody
 * answered yet. Any other that stopped (blocked, no question, answered) is the PM's to handle.
 */
export const isAskingPerson = (one: Pick<AgentRecord, 'state' | 'result'>): boolean => questionOfAgent(one)?.answered === null

/** Whether an agent that stopped is the PM's to handle, not the person's. */
export const isPmsToHandle = (one: Pick<AgentRecord, 'state' | 'result'>): boolean => one.state === 'decide' && !isAskingPerson(one)

/**
 * An ended agent the PM's SendMessage set going again (T-96): running from `now`, with no end, and no words yet of this
 * round (the last round's reply was the PM's to read, and a running agent's line is its progress). One still running
 * only gets the message: it is left as it is.
 */
export function resumedAgent(one: AgentRecord, now: number): AgentRecord {
  if (one.state === 'running') return one
  const { endedAt: _ended, result: _result, ...rest } = one

  return { ...rest, state: 'running', resumedAt: now }
}

/** The PM's own agent a SendMessage `to` names (`a1b2c3`, `agent:a1b2c3`, however spaced or cased), or undefined. */
export function agentOfRecipient(agents: readonly AgentRecord[], to: string): AgentRecord | undefined {
  const id = to.trim().replace(/^agent:/i, '')

  return id ? agents.find(a => isSameId(`agent:${a.id}`, `agent:${id}`)) : undefined
}

/**
 * What the PM's mod adds to an agent's prompt: the rules it works by, how to report, and the guidelines. One that may
 * write puts its full account in `detail`; one that only reads cannot write a file, so it puts it in its reply, which
 * the mod keeps. A QA agent gets the checklist and answers pass or fail instead of the usual first line (qa.ts).
 */
export function briefOf(detail: string | null, item: number | null, isIsolated: boolean, guidelines: string | null, isQa = false): string {
  const code = item === null ? t('agent.noItem') : `T-${String(item).padStart(2, '0')}`
  const qa = isQa ? qaBrief(code) : null
  const rules = [t('agent.brief', { item: code }), qa ? qa.reply : t('agent.briefReply')]
  rules.push(isIsolated && detail ? t('agent.briefDetailFile', { detail }) : t('agent.briefDetailReply'))
  const parts = [rules.join('\n')]
  parts.push(isIsolated ? t('agent.briefWorktree') : t('agent.briefReadOnly'))
  if (qa) parts.push(qa.checklist)
  if (guidelines) parts.push(guidelines)

  return `\n\n---\n${parts.join('\n\n')}`
}

/**
 * A notification as the PM reads it: each known agent's reply cut to its first line and the file the rest is in. Where
 * the harness put lines before it, that some of it may be written by others is said behind that line (T-117, T-295).
 * Anything else (a background command's notification, an agent the PM did not start) stays as it was.
 */
export function shortNotices(text: string, known: Readonly<Record<string, AgentRecord>>): string {
  return text.replace(/<task-notification>([\s\S]*?)<\/task-notification>/g, (whole, block: string) => {
    const id = field(block, 'task-id')?.trim()
    const record = id ? known[id] : undefined
    const result = field(block, 'result')
    if (!record || result === undefined) return whole
    // Under its first line: what it left that its report does not say (T-114), and who asks the person what it asks (T-256).
    const asks = record.state !== 'decide' || /^\[\s*blocked/i.test(firstLine(result)) ? '' : t(isAskingPerson(record) ? 'agent.onCard' : 'agent.toWords')
    const first = [firstLine(result), markersOf(result).length ? t('agent.othersWords') : ''].filter(Boolean).join(' ')
    const line = [first, leftText(record), asks].filter(Boolean).join('\n')
    const kept = record.detail ? `${line}\n${t('agent.detailLine', { path: record.detail })}` : line

    return whole.replace(/<result>[\s\S]*?<\/result>/, `<result>${kept}</result>`)
  })
}

/**
 * What the person's closing of an ended agent's work items settles it as: once every item it owns is closed (none
 * open) after it ended, done when any is done, dropped when all were dropped. One that owns none (a QA agent) goes by
 * its own work item (`item`, looked up in `own`: the PM's project's ledger, where its code means that item). Null while
 * it runs, while one is open, for one that owns none and names no item, and when the items were closed before it ended
 * (its own end says more then). One waiting on a decision is dropped once the PM started another agent (of `agents`)
 * on the same work item after it ended: the PM took its answer on (T-74), even while that item is still open.
 */
export function settledAgentState(one: AgentRecord, ledger: LedgerItem[], own: LedgerItem[] = ledger, agents: readonly AgentRecord[] = []): AgentState | null {
  if (one.state === 'running' || one.endedAt === undefined) return null
  const endedAt = one.endedAt
  if (one.state === 'decide' && one.item !== null && agents.some(b => b.id !== one.id && b.item === one.item && b.startedAt > endedAt)) return 'dropped'
  const owned = ledger.filter(item => isSameId(item.owner, `agent:${one.id}`))
  // One that owns nothing (a QA agent: qa_by may not be the owner) settles by its own work item, in the PM's project.
  const settling = owned.length ? owned : own.filter(item => one.item !== null && item.id === one.item)
  if (settling.length === 0 || settling.some(item => item.status === 'open')) return null
  if (Math.max(...settling.map(item => item.updatedAt)) < one.endedAt) return null

  return settling.some(item => item.status === 'done') ? 'done' : 'dropped'
}

/** The agents as the person's closing of their work items settles them (settledAgentState), for a board that reads them. */
export function settledAgents(agents: AgentRecord[], ledger: LedgerItem[]): AgentRecord[] {
  return agents.map(one => {
    if (isSettledAgent(one.state)) return one
    const state = settledAgentState(one, ledger, ledger, agents)

    return state ? { ...one, state } : one
  })
}

/**
 * The agents as the PM marked them (T-74, the ledger's agent_done): an ended agent takes the state of its mark made
 * since it ended. An agent that ran again afterwards (sent a message) and ended later says more than the older mark.
 */
export function markedAgents(agents: AgentRecord[], marks: readonly AgentMark[] = []): AgentRecord[] {
  if (marks.length === 0) return agents

  return agents.map(one => {
    const mark = markOf(one, marks)

    return mark && mark.state !== one.state ? { ...one, state: mark.state } : one
  })
}

/** The PM's latest mark of an ended agent that still stands (made at or after it ended), or undefined. */
export function markOf(one: AgentRecord, marks: readonly AgentMark[]): AgentMark | undefined {
  if (one.state === 'running' || one.endedAt === undefined) return undefined
  const endedAt = one.endedAt

  return marks.filter(m => m.id === one.id && m.at >= endedAt).sort((a, b) => b.at - a.at)[0]
}

/**
 * The PM's own agent a mark names (`a1b2c3` or `agent:a1b2c3`, however spaced or cased), or why it cannot be marked: no
 * such agent of this PM's, or one still running (its own end will say where it stands).
 */
export function agentToMark(agents: readonly AgentRecord[], written: string): { one: AgentRecord } | { error: 'notFound' | 'running' } {
  const id = written.trim().replace(/^agent:/i, '')
  const one = id ? agents.find(a => isSameId(`agent:${a.id}`, `agent:${id}`)) : undefined
  if (!one) return { error: 'notFound' }

  return one.state === 'running' ? { error: 'running' } : { one }
}

/** Why agent_done marked nothing, in words: the agent still runs, or none of the PM's has that id (and which have one). */
export function agentMarkRefusal(error: 'notFound' | 'running', written: string, agents: readonly AgentRecord[]): string {
  if (error === 'running') return t('ledger.agentRunning', { id: written.trim() })
  const known = agents.filter(a => a.state !== 'running').slice(-5).map(a => `${a.id} (${agentName(a)})`)

  return known.length ? t('ledger.agentNotFound', { id: written.trim(), known: known.join('; ') }) : t('ledger.agentNoneToMark', { id: written.trim() })
}

/** The marks once `mark` is added: one per agent, the latest. */
export function withMark(marks: readonly AgentMark[] | undefined, mark: AgentMark): AgentMark[] {
  return [...(marks ?? []).filter(m => m.id !== mark.id), mark]
}

/** States an agent's work ends in: it needs nothing more, and folds away after a while. */
export function isSettledAgent(state: AgentState): boolean {
  return state === 'done' || state === 'dropped'
}

// ── What an agent left that its report does not say (T-114) ──

/**
 * Whether what became of an agent's work is read from the worktree it left: its report named no commit, or the one it
 * named is merged (`isCommitFound` false) and changes stay uncommitted beside it.
 */
export function isReadFromWorktree(one: AgentRecord): boolean {
  return one.isolated && !!one.worktree && (!one.commit || one.isCommitFound !== undefined)
}

/** Whether changes nobody committed are all that is left of an agent's work: there is nothing to verify or merge yet. */
export function isLeftUncommitted(one: Pick<AgentRecord, 'state' | 'commit' | 'isCommitFound' | 'uncommitted'>): boolean {
  return one.state === 'verify' && !!one.uncommitted && (!one.commit || one.isCommitFound === false)
}

/** An agent's state as people read it; one to verify that has no commit says why there is none. */
export function agentStateText(one: AgentRecord): string {
  if (isLeftUncommitted(one)) return t('agent.state.uncommitted')

  if (isPmsToHandle(one)) return t('agent.state.pm')

  return t(one.state === 'verify' && !one.commit ? 'agent.state.unread' : `agent.state.${one.state}`)
}

/** What an agent to verify left that its report does not say, in words: commits, changes not committed, or not known yet; '' for nothing. */
export function leftText(one: AgentRecord): string {
  if (one.state !== 'verify') return ''
  const { branch = '', path = '' } = one.worktree ?? {}
  const parts = [
    one.commit && one.isCommitFound ? t('agent.left.commit', { commit: one.commit, branch }) : '',
    one.uncommitted ? t('agent.left.files', { n: one.uncommitted, path }) : '',
  ].filter(Boolean)

  return parts.length || one.commit ? parts.join(t('agent.left.joiner')) : t('agent.left.unread', { branch })
}

/**
 * Why an agent that owns a work item keeps it from closing, or null: it is done, or it goes by its worktree and the
 * PM said outright that what it left is dropped (agent_done). One rule for the mod's ledger and the core's.
 */
export function agentBlocker(one: AgentRecord, marks: readonly AgentMark[] = []): string | null {
  if (one.state === 'done') return null
  if (isReadFromWorktree(one) && markOf(one, marks)?.state === 'dropped') return null
  if (one.state === 'verify' && isReadFromWorktree(one)) return t('blocker.agentLeft', { name: agentName(one), left: leftText(one) })

  return t('blocker.agent', { name: agentName(one), why: t(`agent.state.${one.state}`) })
}

/**
 * Why an agent the PM before this one started keeps its item from closing, by that PM's record of it, or null: done as
 * far as that record says (T-122). This PM can neither follow nor mark it, so it says where to look instead.
 */
export function formerAgentBlocker(one: AgentRecord, marks: readonly AgentMark[] = []): string | null {
  return agentBlocker(one, marks) && t('blocker.agentFormer', { why: t('blocker.agent', { name: agentName(one), why: agentStateText(one) }) })
}

/** An agent as a short name: its description, else its id. */
export function agentName(record: AgentRecord): string {
  return record.description || record.id
}
