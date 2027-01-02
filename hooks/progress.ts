// How far along its steps a work item is, in percent (T-116): one rule for every surface that shows it, the creature
// in the PM's band (hooks/organism.ts) and the web board's galaxy (hooks/galaxy.ts, fed by core/src/tools.ts).
//
// It is worked out from what is already stored, never estimated: how many steps are behind the item, not how much time
// is left. The highest step with evidence counts, and only a closed item is at 100. What sent it back (a failed QA, a
// failed CI) or holds it (an owner that stopped, or waits on the person) is said in words and never shows a later step.

import type { AgentRecord, CiCheck, LedgerItem, Report, Session } from '../types'
import { isAskingPerson, isLeftUncommitted, isPmsToHandle } from './agents'
import { t } from './messages'
import type { MessageKey } from './messages'
import type { QaShown } from './qa'
import type { Status } from './sessions'

/** What each step is worth. */
export const STEP_PERCENT = { unassigned: 0, assigned: 10, started: 25, committed: 50, reported: 70, qa: 85, ci: 95, closed: 100 } as const

/** Where an item stands, each a word (`progress.step.…`). Who is at work (whodoes.ts withWorks) makes it `begun` (nobody now), `checking` or `redoing`. */
export type ProgressStep =
  | 'unassigned'
  | 'assigned'
  | 'started'
  | 'committed'
  | 'begun'
  | 'checking'
  | 'redoing'
  | 'waitingQa'
  | 'qaPassed'
  | 'qaSkipped'
  | 'waitingCi'
  | 'ciPassed'
  | 'closed'
  | 'qaFailed'
  | 'ciFailed'
  | 'stopped'
  | 'limit'
  | 'asking'

export type Progress = { percent: number; step: ProgressStep }

/** The steps that hold an item back: drawn broken, whatever their hue. */
export const isHeldBack = (step: ProgressStep) => step === 'qaFailed' || step === 'ciFailed' || step === 'stopped' || step === 'limit'
/** The steps at which someone is at work on an item, where who is now is not known: what waits for its QA or for CI, was held back, or is only assigned is not. */
export const isUnderWay = (step: ProgressStep) => step === 'started' || step === 'committed'
/** A step in words; what is checked or redone in those of the strip above the prompt, `code` the item's where it is not beside them. */
export const stepWord = (step: ProgressStep, of: 'progress' | 'work' = 'progress', code = '') =>
  step === 'checking' || step === 'redoing' ? t(`band.${step}`, { what: code }).trim() : t(`${of}.step.${step}` as MessageKey)

/** The order a short list shows items in: what waits on the person, what failed, what stopped, what is due; the rest after. */
const NEED: readonly ProgressStep[] = ['asking', 'qaFailed', 'ciFailed', 'limit', 'stopped', 'waitingQa', 'unassigned', 'waitingCi']
export const needRank = (step: ProgressStep) => (NEED.includes(step) ? NEED.indexOf(step) : NEED.length)

export type ProgressFacts = {
  /** The item's QA as the boards read it (qaShown): `awaiting` is an owner that has delivered. */
  qa: QaShown | null
  /** Its owner, when an agent the PM's records hold. */
  agent?: Pick<AgentRecord, 'state' | 'commit' | 'isCommitFound' | 'uncommitted' | 'result'>
  /** Its owner, when a session in the list: its status as the boards read it, its report, and what it last said. */
  session?: Pick<Session, 'isRunning' | 'lastActivityAt'> & { status: Status; report?: Report; reportAt?: number; words: string }
  /** GitHub's last answer for that session: it counts only for the words the session still stands by. */
  ci?: CiCheck
}

/** What holds the item, by its owner now; null when nothing does. After QA passed, an owner that is merely old holds nothing. */
function holdOf(f: ProgressFacts, isPassed: boolean): ProgressStep | null {
  const { agent, session } = f
  if (session?.status === 'failed') return 'ciFailed'
  if (session?.status === 'asking' || (agent && isAskingPerson(agent))) return 'asking'
  if (session?.status === 'limit') return 'limit'
  if (session?.status === 'open' || agent?.state === 'failed' || agent?.state === 'lost' || (agent && isPmsToHandle(agent)) || (agent && isLeftUncommitted(agent))) return 'stopped'
  if (!isPassed && (session?.status === 'stale' || agent?.state === 'dropped')) return 'stopped'
  if (session?.status === 'ci' && f.qa !== 'awaiting') return 'waitingCi'

  return null
}

/**
 * An item's progress, or null for a dropped one. The steps and their evidence:
 *   assigned   it has an owner
 *   started    its owner is an agent, or a session that runs now or was active after the item was made
 *   committed  the core holds a commit for it, or its owner's own report names one (made after the item)
 *   reported   its owner has delivered, as the boards read it (the item awaits QA)
 *   qa         QA passed, or was skipped with a reason
 *   ci         after that, GitHub says the CI its owner's latest words left running passed (sessions only)
 *   closed     the ledger says done
 */
export function progressOf(item: Pick<LedgerItem, 'owner' | 'status' | 'createdAt'> & { commits?: string[] }, f: ProgressFacts): Progress | null {
  const P = STEP_PERCENT
  if (item.status === 'dropped') return null
  if (item.status === 'done') return { percent: P.closed, step: 'closed' }
  if (f.qa === 'fail') return { percent: P.committed, step: 'qaFailed' }
  if (!item.owner?.trim()) return { percent: P.unassigned, step: 'unassigned' }

  const { agent, session } = f
  const isPassed = f.qa === 'pass' || f.qa === 'skipped'
  const hold = holdOf(f, isPassed)
  // CI runs on a commit: one that failed is back at it, as a failed QA is, unless QA has passed since.
  if (hold === 'ciFailed') return { percent: isPassed ? P.qa : P.committed, step: hold }
  if (isPassed) {
    const isGreen = !!session && f.ci?.state === 'success' && f.ci.words === session.words
    if (isGreen && !hold) return { percent: P.ci, step: 'ciPassed' }

    return { percent: P.qa, step: hold ?? (f.qa === 'pass' ? 'qaPassed' : 'qaSkipped') }
  }
  if (f.qa === 'awaiting') return { percent: P.reported, step: 'waitingQa' }
  const isReportedCommit = !!session?.report?.commit && (session.reportAt ?? 0) > item.createdAt
  if (item.commits?.length || agent?.commit || isReportedCommit) return { percent: P.committed, step: hold ?? 'committed' }
  const isStarted = !!agent || (!!session && (session.isRunning || Date.parse(session.lastActivityAt) > item.createdAt))

  return isStarted ? { percent: P.started, step: hold ?? 'started' } : { percent: P.assigned, step: hold ?? 'assigned' }
}
