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
  /** How many pieces of work go on, an open item once however many are at it: as many as the board's list has rows for them. */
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
  /** Not all is known yet: of the agents, or of the chats. Who is known to be at work is; "nobody" is not. */
  isUnsure: boolean
  /** The agents' records are an earlier process's and were not looked at yet: not known of them, whatever is of the chats. */
  isAgentsUnsure: boolean
  /** The person asked the PM to carry on, and it has not started yet. */
  isAsked: boolean
}

/**
 * Whether the creature in the band stays awake, as the words beside it say somebody is at work or GitHub's tests are
 * waited for. With the quota used up, a turn that just ended is nobody's work.
 */
export const isAwake = (hands: Hands) => hands.count > 0 || hands.pm === 'now' || hands.isCi || (hands.pm === 'just' && !hands.isOut)

/** What stands before a code that is only looked at or compared with, not worked on. */
const COMPARED = /(?:\b(?:as|at|like|unlike|than|after|before|since|from|see)|\bcompar\w*\b[^.;:]*?\b(?:with|to|against)|像|照|跟|比|依)\s*$/i
/** One that is looked at to be worked on, as what follows its codes says; what names another code is about that one. */
const LOOKED_AT = /\blook(?:ing)?\s+at\s*$/i
const THEN_WORKED_ON = /^\s*,?\s*(?:(?:and|then|&)\s+)+(?:fix|repair|correct|redo|finish|complete|solve|resolve|improve|update|change|rework)\b(?!.*\bT-\d)/i

const NEXT_CODE = /^(?:\s*[、，,/+&＋]\s*|\s+(?:and\s+)?|\s*[和與及]\s*)T-(\d+)\b/i
/** The same, but for a comma. */
const NEXT_BESIDE = /^(?:\s*[/+&＋]\s*|\s+(?:and\s+)?|\s*[和與及]\s*)T-(\d+)\b/i

/** The further codes right after one: `、T-13`, ` and T-14`; `rest` is what follows them. */
function codesAfter(text: string, join = NEXT_CODE): { codes: number[]; rest: string } {
  const codes: number[] = []
  let rest = text
  for (;;) {
    const next = join.exec(rest)
    if (!next) return { codes, rest }
    codes.push(Number(next[1]))
    rest = rest.slice(next[0].length)
  }
}

// How a check is named beside isQaDescription's own form (qa.ts): which one it is may stand before the word, and the word
// may stand before the code. Where more follows the word it may be work about checks (`T-9 second QA page`): plain work.
const OPENS = '^[\\s[［【(（]*'
const WHICH = '(?:(?:an?|the|second|third|fourth|last|final|first|full|new|another|independent|external|\\d+(?:st|nd|rd|th))[\\s,]+)*'
const WHICH_ZH = '(?:獨立|独立|重新|最後|最后|再次?|請|请|第\\s*[\\d一二三四五六七八九十]+\\s*[次輪轮])*\\s*'
const WORD_ENDS = '(?=\\s*(?:$|[:：,，.。（(、]|第?\\s*[\\d一二三四五六七八九十]+\\s*[次輪轮]))'
const CHECK_BEFORE = new RegExp(`${OPENS}(?:(?:run|do)\\s+)?${WHICH}QA(?:\\s+(?:of|on|for))?\\s*[:：]?[\\s[［【(（]*$`, 'i')
const CHECK_BEFORE_ZH = new RegExp(`${OPENS}${WHICH_ZH}[驗验]收\\s*[:：]?[\\s[［【(（]*$`)
const CHECK_AFTER = new RegExp(`^[\\]］】)）]?\\s*[:：]?\\s*(?:${WHICH}QA|${WHICH_ZH}[驗验]收)${WORD_ENDS}`, 'i')
const NOTHING_BEFORE = new RegExp(`${OPENS}$`)
/** What follows a code that was checked where the work is to mend what the check found, or is on what checks it. */
const AFTER_A_CHECK = /^\s*(?:failed|failures?|findings?|report)\b/i
const AFTER_A_CHECK_ZH = /^\s*(?:的\s*)?(?:沒過|没过|不過|不过|未過|未过|失敗|失败|工具|腳本|脚本|清單|清单|報告|报告|流程)/

/** Whether a description names a check of its codes, by what stands before and after them. */
function isCheck(before: string, rest: string): boolean {
  // The same words after the code as isQaDescription (qa.ts) asks for, or the same word before it.
  if (/^[\]］】)）]?\s+QA(?=$|[\s:：,，.。（(、]|-\d)/i.test(rest) || /^\W*QA\b(?!-)/i.test(before)) return true
  if (CHECK_BEFORE.test(before)) return !AFTER_A_CHECK.test(rest)
  if (CHECK_BEFORE_ZH.test(before)) return !AFTER_A_CHECK_ZH.test(rest)

  return NOTHING_BEFORE.test(before) && CHECK_AFTER.test(rest)
}

/**
 * The codes a description is about, and whether it is a QA agent's: those it leads with (`T-12、T-13 QA`, `[T-9] fix`),
 * else the first it names (`QA T-12`, `Fix for T-12`).
 */
export function readDescription(description: string): { codes: number[]; isQa: boolean } {
  // Codes named together are looked at, or compared with, together: none of them is what it is about. Behind a comma
  // after a comparison stands what it is about (`After T-9, T-10 fix`).
  let past = 0
  const first = [...description.matchAll(/(?<![\w-])T-(\d+)\b/gi)].find(one => {
    const before = description.slice(0, one.index)
    const end = one.index + one[0].length
    if (one.index < past) return false
    if (!COMPARED.test(before)) return true
    const isLookedAt = LOOKED_AT.test(before)
    const { rest } = codesAfter(description.slice(end), isLookedAt ? NEXT_CODE : NEXT_BESIDE)
    if (isLookedAt && THEN_WORKED_ON.test(rest)) return true
    past = description.length - rest.length

    return false
  })
  if (!first) return { codes: [], isQa: false }
  const before = description.slice(0, first.index)
  const { codes, rest } = codesAfter(description.slice(first.index + first[0].length))

  return { codes: [...new Set([Number(first[1]), ...codes])], isQa: isCheck(before, rest) }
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
  isAgentsUnsure: boolean
  chats: readonly ChatAtWork[]
}
export type HandsFacts = WorkFacts & {
  /** Which chats ran is known of an earlier process only. */
  isChatsUnsure: boolean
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

/** Work at no open item: a piece, and a row of the board's list, by itself, whatever number it names. */
export const isOffLedger = (one: Work) => one.uids.length === 0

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
  const ofAgents = (f.isAgentsUnsure ? [] : f.agents.filter(one => one.state === 'running')).map(one => {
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

/**
 * The items that wait for the person's answer to what the PM asks (T-308): those it names, else its own. One somebody is
 * at work on goes on meanwhile. `asks` is the PM's open question (sessions.ts pmAsks).
 */
export function withPmAsks(items: CosmosInput['items'], asks: string | null, pmId: string | null, works: readonly Work[]): CosmosInput['items'] {
  if (!asks) return items
  const named = new Set((asks.match(/\bT-\d+/gi) ?? []).map(code => itemCode(Number(code.slice(2)))))
  const isMeant = (item: CosmosInput['items'][number]) => (items.some(one => named.has(one.code)) ? named.has(item.code) : !!pmId && isSameId(item.owner, pmId))

  return items.map(item => (isMeant(item) && !works.some(one => one.uids.includes(item.uid)) ? { ...item, progress: { percent: item.progress?.percent ?? 0, step: 'asking' } } : item))
}

export function handsOf(f: HandsFacts, works: Work[], now: number): Hands {
  const ended = [
    f.pmEndedAt,
    ...f.agents.filter(one => one.state !== 'running').map(one => one.endedAt ?? 0),
    ...f.chats.filter(one => !one.isRunning && f.items.some(item => isSameId(item.owner, one.id))).map(one => one.endedAt),
  ]
  const isJust = ended.some(at => now - at >= 0 && now - at < JUST_MS)

  return {
    count: new Set(works.flatMap(one => one.uids)).size + works.filter(isOffLedger).length,
    works,
    pm: f.isPmWorking ? 'now' : isJust ? 'just' : null,
    isCi: f.isCi,
    isOut: f.isOut || f.limitText !== null,
    limitText: f.limitText,
    isUnsure: f.isAgentsUnsure || f.isChatsUnsure,
    isAgentsUnsure: f.isAgentsUnsure,
    isAsked: isStillAsked(f.askedAt, f.pmTurnAt, now),
  }
}

/** Whether a press still waits for the PM's turn: none began or ended since, and it is not too long ago. */
export const isStillAsked = (askedAt: number, pmTurnAt: number, now: number) => askedAt > 0 && pmTurnAt <= askedAt && Math.abs(now - askedAt) < CONTINUE_MS
