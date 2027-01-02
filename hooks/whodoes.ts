// Who is at work now (T-286): the agents that run, the chats that run, the PM's own turn, and GitHub's tests. It goes by
// what runs, not by how far an item is: an item that failed its QA is at work while an agent redoes it, and one that was
// started is not once nobody is. The one answer for the strip above the prompt (bandwords.ts), the board's list
// (workpage.tsx) and the creature (organism.ts), so that they never differ. Pure: boardmodel.ts gathers the facts.

import type { AgentRecord } from '../types'
import type { CosmosInput } from './galaxy'
import { t } from './messages'
import { STEP_PERCENT, isUnderWay } from './progress'
import { isSameId } from './qa'
import { itemCode } from './sessions'

/** How long after a turn, an agent or an owner chat ended the PM is still taken to be at work: the next message is on its way. */
export const JUST_MS = 60_000
/** A press whose turn never started lets the button come back after this long. */
export const CONTINUE_MS = 10 * 60_000
/** How many codes one line names; the rest are counted. */
const CODES_SAID = 3

/**
 * One that is at work: `ref` is its chat's id or `agent:` and its agent's, `uids` the open items it is at, `codes` what
 * they are called, `name` what it is called itself, `since` when its round began (null: not known).
 */
export type Work = { ref: string; uids: string[]; codes: string[]; name: string; kind: 'qa' | 'redo' | 'plain'; since: number | null }

export type Hands = {
  /** How many pieces of work go on, an item once however many are at it. */
  count: number
  /** All of them, the newest first. */
  works: Work[]
  /** The PM's own turn runs; `just`: the last one, or another's work, ended within JUST_MS. */
  pm: 'now' | 'just' | null
  /** GitHub is known to run tests. */
  isCi: boolean
  /** A usage limit is used up; `limitText` says so where the PM's own last turn ended on it. */
  isOut: boolean
  limitText: string | null
  /** The agents' records are an earlier process's and were not looked at yet: neither "at work" nor "nobody" is known. */
  isUnsure: boolean
  /** The person asked the PM to carry on, and it has not started yet. */
  isAsked: boolean
}

/**
 * Whether the creature in the band stays awake, as the words beside it say somebody is at work or GitHub's tests are
 * waited for. With the quota used up, a turn that just ended is nobody's work.
 */
export const isAwake = (hands: Hands) => hands.count > 0 || hands.pm === 'now' || hands.isCi || (hands.pm === 'just' && !hands.isOut)

/** What stands before a code that is only looked at or compared with, not worked on. */
const COMPARED = /(?:\b(?:as|at|like|unlike|than|after|before|since|from|see)|像|照|跟|比|依)\s*$/i

/**
 * The codes a description is about, and whether it is a QA agent's: those it leads with (`T-12、T-13 QA`, `[T-9] fix`),
 * else the first it names (`QA T-12`, `Fix for T-12`).
 */
export function readDescription(description: string): { codes: number[]; isQa: boolean } {
  const first = [...description.matchAll(/(?<![\w-])T-(\d+)\b/gi)].find(one => !COMPARED.test(description.slice(0, one.index)))
  if (!first) return { codes: [], isQa: false }
  const before = description.slice(0, first.index)
  const codes = [Number(first[1])]
  let rest = description.slice(first.index + first[0].length)
  for (;;) {
    const next = /^(?:\s*[、，,/+&＋]\s*|\s+(?:and\s+)?|\s*[和與及]\s*)T-(\d+)\b/i.exec(rest)
    if (!next) break
    codes.push(Number(next[1]))
    rest = rest.slice(next[0].length)
  }

  // The same words after the code as isQaDescription (qa.ts) asks for, or the same word before it.
  return { codes: [...new Set(codes)], isQa: /^[\]］】)）]?\s+QA(?=$|[\s:：,，.。（(、]|-\d)/i.test(rest) || /^\W*QA\b(?!-)/i.test(before) }
}

/** How long it has gone on, in words; '' where the clock does not say. */
export function minutesText(since: number | null, now: number): string {
  const ms = since === null ? NaN : now - since
  if (!(ms >= 0)) return ''
  const all = Math.floor(ms / 60_000)
  if (all < 1) return t('band.justBegun')
  const [h, m] = [Math.floor(all / 60), all % 60]

  return h === 0 ? t('band.minutes', { m }) : m === 0 ? t('band.hours', { h }) : t('band.hoursMinutes', { h, m })
}

/** What one is doing, in words: `重修 T-278`. What it is about comes last, so that a cut leaves the verb. */
export function workText(one: Work): string {
  const { codes } = one
  const shown = codes.slice(0, CODES_SAID).join(t('band.codeJoiner'))
  const what = !codes.length ? one.name || t('band.unnamed') : codes.length > CODES_SAID ? t('band.codesMore', { codes: shown, more: codes.length - CODES_SAID }) : shown

  return one.kind === 'plain' ? what : t(one.kind === 'qa' ? 'band.checking' : 'band.redoing', { what })
}

/** A chat other than the PM's: whether it runs, since when, and when its last turn ended. */
export type ChatAtWork = { id: string; name: string; isRunning: boolean; since: number | null; endedAt: number }

export type WorkFacts = {
  items: CosmosInput['items']
  /** The PM's agents, as its records hold them, and how its project's items' uids begin: their codes are its own. */
  agents: readonly AgentRecord[]
  scope: string
  isUnsure: boolean
  chats: readonly ChatAtWork[]
}
export type HandsFacts = WorkFacts & {
  isPmWorking: boolean
  /** When the PM's own last turn ended, as far as is known. */
  pmEndedAt: number
  isCi: boolean
  isOut: boolean
  limitText: string | null
  /** When the person last asked the PM to carry on (0: never), and the PM's last sign of a turn after that. */
  askedAt: number
  pmTurnAt: number
}

const isFailed = (item: CosmosInput['items'][number]) => item.progress?.step === 'qaFailed' || item.progress?.step === 'ciFailed'

/** All that are at work, the newest first. */
export function worksOf(f: WorkFacts, now: number): Work[] {
  const work = (ref: string, name: string, since: number | null, mine: CosmosInput['items'], named: string[] = [], isQa = false): Work => ({
    ref,
    uids: mine.map(item => item.uid),
    codes: mine.length ? mine.map(item => item.code) : named,
    name,
    kind: isQa ? 'qa' : mine.some(isFailed) ? 'redo' : 'plain',
    since,
  })
  const ofAgents = (f.isUnsure ? [] : f.agents.filter(one => one.state === 'running')).map(one => {
    const { codes, isQa } = readDescription(one.description)
    const named = codes.map(itemCode)
    const ref = `agent:${one.id}`
    // A code that no open item has is said where the name leads with it; elsewhere it may be a mere mention.
    const mine = f.items.filter(item => isSameId(item.owner, ref) || (item.uid.startsWith(f.scope) && named.includes(item.code)))

    return work(ref, one.description.trim(), one.resumedAt ?? one.startedAt ?? null, mine, /^[\s[［【(（]*T-\d/i.test(one.description) ? named : [], isQa)
  })
  const ofChats = f.chats.filter(one => one.isRunning).map(one => work(one.id, one.name, one.since, f.items.filter(item => isSameId(item.owner, one.id))))
  // One whose start is not known, or is still to come by this clock, after those that say.
  const began = (one: Work) => (one.since !== null && one.since <= now ? one.since : 0)

  return [...ofAgents, ...ofChats].sort((a, b) => began(b) - began(a))
}

/** The items as they stand with those at work on them: one that is redone has not failed, and one that is checked does not wait for it. */
export function withWorks(items: CosmosInput['items'], works: readonly Work[], isHeldByPm: (item: CosmosInput['items'][number]) => boolean = () => false): CosmosInput['items'] {
  return items.map(item => {
    const { progress } = item
    if (!progress || progress.step === 'asking') return item
    const one = works.find(w => w.uids.includes(item.uid))
    if (!one) return isUnderWay(progress.step) && !isHeldByPm(item) ? { ...item, progress: { ...progress, step: 'begun' } } : item
    const step = one.kind === 'qa' ? 'checking' : isFailed(item) ? 'redoing' : isUnderWay(progress.step) ? progress.step : 'started'

    return { ...item, kind: 'normal', progress: { percent: one.kind === 'qa' ? progress.percent : Math.max(progress.percent, STEP_PERCENT.started), step } }
  })
}

export function handsOf(f: HandsFacts, works: Work[], now: number): Hands {
  const ended = [
    f.pmEndedAt,
    ...f.agents.filter(one => one.state !== 'running').map(one => one.endedAt ?? 0),
    ...f.chats.filter(one => !one.isRunning && f.items.some(item => isSameId(item.owner, one.id))).map(one => one.endedAt),
  ]
  const isJust = ended.some(at => now - at >= 0 && now - at < JUST_MS)

  return {
    count: new Set(works.flatMap(one => (one.uids.length ? one.uids : one.codes.length ? one.codes : [one.ref]))).size,
    works,
    pm: f.isPmWorking ? 'now' : isJust ? 'just' : null,
    isCi: f.isCi,
    isOut: f.isOut || f.limitText !== null,
    limitText: f.limitText,
    isUnsure: f.isUnsure,
    isAsked: isStillAsked(f.askedAt, f.pmTurnAt, now),
  }
}

/** Whether a press still waits for the PM's turn: none began or ended since, and it is not too long ago. */
export const isStillAsked = (askedAt: number, pmTurnAt: number, now: number) => askedAt > 0 && pmTurnAt <= askedAt && Math.abs(now - askedAt) < CONTINUE_MS
