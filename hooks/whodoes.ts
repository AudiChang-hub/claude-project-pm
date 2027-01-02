// Who is at work now, for the PM's band (T-286): the agents that run, the owner chats that run, the PM's own turn, and
// GitHub's tests. It goes by what runs, not by how far an item is (progress.ts isUnderWay): an item that failed its QA is
// at work while an agent redoes it, and one that was started is not once nobody is. Pure: band.tsx gathers the facts.

import type { AgentRecord } from '../types'
import { itemOf } from './agents'
import type { CosmosInput } from './galaxy'
import { t } from './messages'
import { isSameId } from './qa'
import { itemCode } from './sessions'

/** How long after a turn, an agent or an owner chat ended the PM is still taken to be at work: the next message is on its way. */
export const JUST_MS = 60_000
/** A press whose turn never started lets the button come back after this long. */
export const CONTINUE_MS = 10 * 60_000
/** How many codes one line names; the rest are counted. */
const CODES_SAID = 3

/** One that is at work: `codes` are its items', `name` what it is called without one, `since` when its round began (null: not known). */
export type Work = { codes: string[]; name: string; kind: 'qa' | 'redo' | 'plain'; since: number | null }

export type Hands = {
  /** How many pieces of work go on, an item once however many are at it. */
  count: number
  /** The newest of them. */
  latest: Work | null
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

/** The codes a description leads with, and whether it is a QA agent's: `T-12、T-13 QA`. itemOf reads the first alone. */
export function readDescription(description: string): { codes: number[]; isQa: boolean } {
  const first = itemOf(description)
  if (first === null) return { codes: [], isQa: false }
  const codes = [first]
  let rest = description.replace(/^\s*T-\d+\b/i, '')
  for (;;) {
    const next = /^(?:\s*[、，,/+&＋]\s*|\s+(?:and\s+)?|\s*[和與及]\s*)T-(\d+)\b/i.exec(rest)
    if (!next) break
    codes.push(Number(next[1]))
    rest = rest.slice(next[0].length)
  }

  // The same words after the code as isQaDescription (qa.ts) asks for.
  return { codes: [...new Set(codes)], isQa: /^\s+QA(?=$|[\s:：,，.。（(、]|-\d)/i.test(rest) }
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

export type HandsFacts = {
  items: CosmosInput['items']
  /** The PM's agents, as its records hold them. */
  agents: readonly AgentRecord[]
  isUnsure: boolean
  /** An item's owner when it is a chat other than the PM's: whether it runs, since when, and when its last turn ended. */
  chatOf: (owner: string) => { isRunning: boolean; since: number | null; endedAt: number } | null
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

export function handsOf(f: HandsFacts, now: number): Hands {
  const works: (Work & { key: string })[] = []
  const ended = [f.pmEndedAt]
  for (const one of f.agents) {
    if (one.state !== 'running') {
      if (one.endedAt) ended.push(one.endedAt)
      continue
    }
    if (f.isUnsure) continue
    const { codes: led, isQa } = readDescription(one.description)
    const owned = f.items.filter(item => isSameId(item.owner, `agent:${one.id}`)).map(item => item.code)
    const codes = [...new Set([...led.map(itemCode), ...owned])]
    const isRedo = !isQa && f.items.some(item => codes.includes(item.code) && (item.progress?.step === 'qaFailed' || item.progress?.step === 'ciFailed'))
    works.push({ key: `agent:${one.id}`, codes, name: one.description.trim(), kind: isQa ? 'qa' : isRedo ? 'redo' : 'plain', since: one.resumedAt ?? one.startedAt ?? null })
  }
  const chats = new Map<string, Work & { key: string }>()
  for (const item of f.items) {
    const chat = item.owner ? f.chatOf(item.owner) : null
    if (!chat) continue
    if (!chat.isRunning) {
      ended.push(chat.endedAt)
      continue
    }
    const isRedo = item.progress?.step === 'qaFailed' || item.progress?.step === 'ciFailed'
    const held = chats.get(item.owner!)
    if (held) {
      held.codes.push(item.code)
      if (isRedo) held.kind = 'redo'
    } else chats.set(item.owner!, { key: item.owner!, codes: [item.code], name: '', kind: isRedo ? 'redo' : 'plain', since: chat.since })
  }
  works.push(...chats.values())
  // The newest: one whose start is not known, or is still to come by this clock, after those that say.
  const began = (one: Work) => (one.since !== null && one.since <= now ? one.since : -Infinity)
  const latest = works.reduce<Work | null>((best, one) => (best === null || began(one) > began(best) ? one : best), null)
  const isJust = ended.some(at => now - at >= 0 && now - at < JUST_MS)

  return {
    count: new Set(works.flatMap(one => (one.codes.length ? one.codes : [one.key]))).size,
    latest,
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
