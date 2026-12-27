// Where a project's tokens went (T-159), read from Claude Code's own session records. Pure: meter.ts reads the files and
// keeps the statistics file; view.tsx draws. Everything here is an ESTIMATE from public prices: no record says what
// share of the plan's quota a piece of work used, and nothing drawn from this may say so.

import type { AgentRecord, LedgerItem } from '../types'

const HOUR = 3_600_000
/** How far back the shares go, in hours: the last 7 days. */
export const WINDOW_HOURS = 7 * 24

// ── What a message weighs ──

/**
 * What each model's input costs, USD per million tokens, and what reading the cache costs beside it, as Anthropic lists
 * them (platform.claude.com/docs/en/about-claude/pricing, read 2026-12-27). Output is 5 × the input price for every
 * model there, a 5-minute cache write 1.25 ×, a 1-hour one 2 ×. The cache read is not the same for all: 0.1 × for most,
 * 0.05 × for Opus and Sonnet 5.5 and 5.6, 0.025 × for Fable and Mythos 5.1 and 5.2.
 */
export const PRICES: Readonly<Record<string, readonly [input: number, cacheRead: number]>> = {
  'fable-5.2': [8, 0.025],
  'fable-5.1': [10, 0.025],
  'fable-5.0': [10, 0.1],
  'opus-5.6': [4, 0.05],
  'opus-5.5': [4, 0.05],
  'opus-5.0': [5, 0.1],
  'opus-4.8': [5, 0.1],
  'opus-4.7': [5, 0.1],
  'opus-4.6': [5, 0.1],
  'opus-4.5': [5, 0.1],
  'opus-4.1': [15, 0.1],
  'opus-4.0': [15, 0.1],
  'sonnet-5.6': [2, 0.05],
  'sonnet-5.5': [2, 0.05],
  'sonnet-5.0': [2, 0.1],
  'sonnet-4.6': [3, 0.1],
  'sonnet-4.5': [3, 0.1],
  'sonnet-4.0': [3, 0.1],
  'haiku-5.5': [0.1, 0.1],
  'haiku-4.5': [1, 0.1],
}
/** A model the list does not have yet counts as the newest of its family; one of no known family, as the newest Opus. */
const NEWEST: Readonly<Record<string, string>> = { fable: 'fable-5.2', opus: 'opus-5.6', sonnet: 'sonnet-5.6', haiku: 'haiku-5.5' }
const OUTPUT = 5
const WRITE_5M = 1.25
const WRITE_1H = 2
/** Fast mode doubles a model's prices. */
const FAST = 2
/** Haiku 5.5 costs 5 × as much for a prompt over 100,000 tokens. */
const HAIKU_LONG = { over: 100_000, times: 5 }

/** The prices of a model by its id (`claude-opus-5-6`, `claude-opus-4-5-20251101`). */
export function priceOf(model: string): { name: string; input: number; cacheRead: number } {
  // Mythos costs what Fable of the same version does.
  const family = (/fable|mythos|opus|sonnet|haiku/i.exec(model)?.[0] ?? 'opus').toLowerCase().replace('mythos', 'fable')
  const version = /[a-z]-(\d{1,2})(?:-(\d{1,2})(?!\d))?(?!\d)/i.exec(model)
  const exact = version ? `${family}-${version[1]}.${version[2] ?? 0}` : ''
  const name = PRICES[exact] ? exact : NEWEST[family]!
  const [input, cacheRead] = PRICES[name]!

  return { name, input, cacheRead }
}

const count = (n: unknown) => (typeof n === 'number' && Number.isFinite(n) && n > 0 ? n : 0)

/**
 * What one message used, in millionths of a list-price dollar, and how much of it went to reading the context again
 * from the cache. Only ever compared with other messages, never shown as money: a plan is not billed by it.
 */
export function weigh(model: string, usage: Record<string, unknown>): { total: number; reread: number } {
  const { name, input, cacheRead } = priceOf(model)
  const made = (usage.cache_creation && typeof usage.cache_creation === 'object' ? usage.cache_creation : {}) as Record<string, unknown>
  const hour = count(made.ephemeral_1h_input_tokens)
  // The breakdown where there is one; a record without it says only how much was written: the cheaper write.
  const five = made.ephemeral_5m_input_tokens === undefined ? Math.max(0, count(usage.cache_creation_input_tokens) - hour) : count(made.ephemeral_5m_input_tokens)
  const read = count(usage.cache_read_input_tokens)
  const fresh = count(usage.input_tokens)
  const isLong = name === 'haiku-5.5' && fresh + read + five + hour > HAIKU_LONG.over
  const price = input * (usage.speed === 'fast' ? FAST : 1) * (isLong ? HAIKU_LONG.times : 1)
  const reread = read * cacheRead * price

  return { total: Math.round((fresh + five * WRITE_5M + hour * WRITE_1H + count(usage.output_tokens) * OUTPUT) * price + reread), reread: Math.round(reread) }
}

// ── Reading a record's text ──

/** One assistant message of a record: its id, the hour (since 1970) it was written in, and what it weighs. */
export type Spent = { id: string; hour: number; total: number; reread: number }

/** Bytes of a text as UTF-8 (a lone half of a pair counts as U+FFFD does, 3). */
export function bytesOf(text: string): number {
  let bytes = 0
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i)
    if (code < 0x80) bytes += 1
    else if (code < 0x800) bytes += 2
    else if (code >= 0xd800 && code < 0xdc00 && (text.charCodeAt(i + 1) & 0xfc00) === 0xdc00) {
      bytes += 4
      i++
    } else bytes += 3
  }

  return bytes
}

function lineOf(line: string): Record<string, unknown> | null {
  try {
    const row = JSON.parse(line) as unknown

    return row && typeof row === 'object' ? (row as Record<string, unknown>) : null
  } catch {
    return null
  }
}

/** The hour a line was written in, or null where it does not say. */
function hourOf(row: Record<string, unknown> | null): number | null {
  const at = typeof row?.timestamp === 'string' ? Date.parse(row.timestamp) : NaN

  return Number.isFinite(at) ? Math.floor(at / HOUR) : null
}

/** What an assistant line spent; null for any other line, and for one that is damaged, or says no id, time or usage. */
function spentOf(line: string): Spent | null {
  const row = lineOf(line)
  const message = row?.type === 'assistant' ? (row.message as Record<string, unknown> | null | undefined) : null
  const hour = hourOf(row)
  if (!message || typeof message.id !== 'string' || !message.id || hour === null || !message.usage || typeof message.usage !== 'object') return null
  const { total, reread } = weigh(typeof message.model === 'string' ? message.model : '', message.usage as Record<string, unknown>)

  return total > 0 ? { id: message.id, hour, total, reread } : null
}

/** What only an assistant line has unescaped: other lines, by far the longest, are never parsed. */
const MARK = '"usage":{'

/**
 * The messages in a piece of a record, and how many of its last bytes belong to a line that has not ended there: those
 * are read again with what follows. A piece may start within a line: what is left of it says nothing.
 */
export function spentIn(text: string): { found: Spent[]; rest: number } {
  const end = text.lastIndexOf('\n') + 1
  const found: Spent[] = []
  for (let at = text.indexOf(MARK); at >= 0 && at < end; ) {
    const stop = text.indexOf('\n', at)
    const one = spentOf(text.slice(text.lastIndexOf('\n', at) + 1, stop))
    if (one) found.push(one)
    at = text.indexOf(MARK, stop)
  }

  return { found, rest: bytesOf(text.slice(end)) }
}

/** The hour of the first whole line in a piece that says one, or null. */
export function hourIn(text: string): number | null {
  for (let at = text.indexOf('\n') + 1; at > 0; ) {
    const stop = text.indexOf('\n', at)
    if (stop < 0) return null
    const hour = hourOf(lineOf(text.slice(at, stop)))
    if (hour !== null) return hour
    at = stop + 1
  }

  return null
}

// ── The statistics ──

/** One conversation: a session's own, or an agent's (`session`: the one it ran in, `parent`: the agent that started it). */
export type Source = {
  session: string
  /** An agent's: the work items its description leads with. */
  codes?: number[]
  parent?: string
  /** What it spent by the hour: all of it, and what went to reading its context again. */
  hours: Record<string, [total: number, reread: number]>
}

/**
 * What the statistics file holds (~/.claude/project-pm/usage/<project>.json): figures and ids alone, no word of any
 * conversation. It can be deleted at any time: the last 7 days are then read again.
 */
export type UsageBook = {
  v: 1
  /** How far each record was read, in bytes, by its path under the records' folder. */
  read: Record<string, number>
  sources: Record<string, Source>
  /** The messages counted, by hour, so that none counts twice, whichever record it is in. */
  seen: Record<string, string[]>
  /** The records of this project's PM sessions (an earlier PM's own talk is still the PM's). */
  pms: string[]
}

export const emptyBook = (): UsageBook => ({ v: 1, read: {}, sources: {}, seen: {}, pms: [] })

/** The statistics as kept, or empty ones for a file that is missing, damaged or of another version. */
export function bookOf(value: unknown): UsageBook {
  const kept = value as Partial<UsageBook> | null | undefined
  const isMap = (one: unknown) => !!one && typeof one === 'object' && !Array.isArray(one)
  const isSound =
    kept?.v === 1 &&
    isMap(kept.read) &&
    isMap(kept.sources) &&
    isMap(kept.seen) &&
    Array.isArray(kept.pms) &&
    Object.values(kept.read!).every(at => Number.isInteger(at) && at >= 0) &&
    Object.values(kept.seen!).every(Array.isArray) &&
    Object.values(kept.sources!).every(one => typeof one?.session === 'string' && isMap(one.hours) && Object.values(one.hours).every(pair => Array.isArray(pair) && pair.every(Number.isFinite)))

  return isSound ? (kept as UsageBook) : emptyBook()
}

/** The first hour of the last 7 days. */
export const sinceHour = (now: number) => Math.floor(now / HOUR) - WINDOW_HOURS + 1

/** What of an id is kept: its end, which is random; the whole of a short one. */
const shortId = (id: string) => (id.length > 14 ? id.slice(-12) : id)

/** The ids the statistics have counted, to look up quickly. */
export const seenIds = (book: UsageBook) => new Set(Object.values(book.seen).flat())

/**
 * Counts the messages of a conversation, each once: a message takes one line per block of it, and a resumed or forked
 * session may copy earlier ones into a record of its own. A copy counts where it was first read. `seen`: seenIds(book).
 */
export function countSpent(book: UsageBook, seen: Set<string>, name: string, source: Omit<Source, 'hours'>, found: readonly Spent[], since: number) {
  for (const { id, hour, total, reread } of found) {
    const short = shortId(id)
    if (hour < since || seen.has(short)) continue
    seen.add(short)
    ;(book.seen[hour] ??= []).push(short)
    const one = (book.sources[name] ??= { ...source, hours: {} })
    const sum = (one.hours[hour] ??= [0, 0])
    sum[0] += total
    sum[1] += reread
  }
}

/** Forgets what is older than 7 days, and how far records were read that are gone or were not written to since. */
export function forgetOld(book: UsageBook, seen: Set<string>, since: number, paths: ReadonlySet<string>) {
  for (const hour of Object.keys(book.seen)) {
    if (Number(hour) >= since) continue
    for (const id of book.seen[hour]!) seen.delete(id)
    delete book.seen[hour]
  }
  for (const [name, one] of Object.entries(book.sources)) {
    for (const hour of Object.keys(one.hours)) if (Number(hour) < since) delete one.hours[hour]
    if (!Object.keys(one.hours).length) delete book.sources[name]
  }
  for (const path of Object.keys(book.read)) if (!paths.has(path)) delete book.read[path]
}

// ── Whose it is ──

/** The codes a description leads with, one or several: "T-12", "T-12 T-13", "T-12、T-13", "T-12 and T-13". */
const LEAD = /^\s*T-\d+\b(?:[\s,、，;/+&]*(?:(?:and|和|與|及)\s*)?T-\d+\b)*/i

/** The work items a description leads with, each once: "T-12 QA" → 12; "T-12 T-13 QA" → both. */
export function codesOf(description: string): number[] {
  return [...new Set([...(LEAD.exec(description)?.[0] ?? '').matchAll(/T-(\d+)/gi)].map(m => Number(m[1])))]
}

/**
 * How many QA rounds that `item` failed are on record since `since` (ms): the PM's QA agents that answered [fail], or
 * the ledger's own verdict where no agent gave one. An older round nobody recorded is not in it.
 */
export function failsOf(item: LedgerItem, agents: readonly AgentRecord[], since: number): number {
  const failed = agents.filter(one => {
    const lead = LEAD.exec(one.description)?.[0] ?? ''

    return codesOf(one.description).includes(item.id) && /^\s*QA\b/i.test(one.description.slice(lead.length)) && /^\s*\[fail\]/i.test(one.result ?? '') && (one.endedAt ?? 0) >= since
  }).length

  return failed || (item.qa?.result === 'fail' && item.qa.at >= since ? 1 : 0)
}

/** What decides whose a conversation is: the ledger, the PM's records, and the ids a record's session goes by as an owner. */
export type Whose = { ledger: readonly LedgerItem[]; isPm: (record: string) => boolean; idsOf: (record: string) => readonly string[] }

const same = (a: string | null | undefined, b: string) => !!a && a.trim().toLowerCase() === b.trim().toLowerCase()

/** The work items `ids` own or owned, those open during `hour` alone: what a session does after they closed is not theirs. */
function ownedAt(ledger: readonly LedgerItem[], ids: readonly string[], hour: number): number[] {
  return ledger
    .filter(item => ids.some(id => same(item.owner, id) || (item.formerOwners ?? []).some(former => same(former, id))))
    .filter(item => Math.floor(item.createdAt / HOUR) <= hour && (item.status === 'open' || Math.floor((item.closedAt ?? item.updatedAt) / HOUR) >= hour))
    .map(item => item.id)
}

/** The items an agent works on: those its description leads with, else its parent agent's, that the ledger has. */
function agentCodes(book: UsageBook, name: string, ledger: readonly LedgerItem[]): number[] {
  let one: Source | undefined = book.sources[name]
  // An agent started by an agent, by an agent: a few steps up at most.
  for (let up = 0; one && up < 8; up++) {
    const codes = (one.codes ?? []).filter(id => ledger.some(item => item.id === id))
    if (codes.length) return codes
    one = one.parent ? book.sources[`agent:${one.parent}`] : undefined
  }

  return ledger.filter(item => same(item.owner, name) || (item.formerOwners ?? []).some(former => same(former, name))).map(item => item.id)
}

/** What the last 7 days' usage went to: one work item, the PM's own conversation, or neither. */
export type Share = { kind: 'item' | 'pm' | 'other'; id?: number; total: number; reread: number }

/** All of it by what it went to, the largest first. Work several items share is split evenly between them. */
export function sharesOf(book: UsageBook, whose: Whose, since: number): Share[] {
  const all = new Map<string, Share>()
  const add = (kind: Share['kind'], id: number | undefined, total: number, reread: number) => {
    const key = `${kind}:${id ?? ''}`
    const one = all.get(key) ?? { kind, ...(id === undefined ? {} : { id }), total: 0, reread: 0 }
    all.set(key, { ...one, total: one.total + total, reread: one.reread + reread })
  }
  for (const [name, one] of Object.entries(book.sources)) {
    const isAgent = one.codes !== undefined
    const own = isAgent ? agentCodes(book, name, whose.ledger) : []
    const isPm = whose.isPm(one.session)
    for (const [hour, [total, reread]] of Object.entries(one.hours)) {
      if (Number(hour) < since) continue
      const items = own.length ? own : isPm ? [] : ownedAt(whose.ledger, whose.idsOf(one.session), Number(hour))
      for (const id of items) add('item', id, total / items.length, reread / items.length)
      if (!items.length) add(isPm && !isAgent ? 'pm' : 'other', undefined, total, reread)
    }
  }

  return [...all.values()].sort((a, b) => b.total - a.total)
}

/** One line of the picture: what it is, and its whole percent of the project's last 7 days. */
export type ShareRow = { kind: Share['kind']; id?: number; percent: number; reread: number }

/** How many work items are named; the rest are counted under "other work". */
export const ITEMS_SHOWN = 3

/**
 * The lines the board draws: the items that took the most, the PM's own conversation, and all else; whole percents that
 * add up to 100 (the largest remainders are rounded up). One under 1 % is left out. Empty where nothing was read.
 * `reread`: the share of it, 0 to 1, spent reading its context again.
 */
export function shareRows(shares: readonly Share[]): ShareRow[] {
  const items = shares.filter(one => one.kind === 'item')
  const rest = [...items.slice(ITEMS_SHOWN), ...shares.filter(one => one.kind === 'other')]
  const sum = (list: readonly Share[], field: 'total' | 'reread') => list.reduce((n, one) => n + one[field], 0)
  const lines: Share[] = [...items.slice(0, ITEMS_SHOWN), ...shares.filter(one => one.kind === 'pm'), { kind: 'other', total: sum(rest, 'total'), reread: sum(rest, 'reread') }]
  const all = sum(lines, 'total')
  if (!(all > 0)) return []
  const exact = lines.map(one => (one.total / all) * 100)
  const percents = exact.map(Math.floor)
  const byRemainder = exact.map((n, i) => ({ i, left: n - percents[i]! })).sort((a, b) => b.left - a.left)
  const missing = 100 - percents.reduce((a, b) => a + b, 0)
  for (const { i } of byRemainder.slice(0, missing)) percents[i]! += 1

  return lines.map((one, i) => ({ kind: one.kind, ...(one.id === undefined ? {} : { id: one.id }), percent: percents[i]!, reread: one.total > 0 ? one.reread / one.total : 0 })).filter(one => one.percent > 0)
}

/** From this share on, reading the context again is said to be why: it is at least half of it. */
export const REREAD_SAID = 0.5

/**
 * What the records prove of why the largest line is the largest, or null: how many failed QA rounds were recorded
 * (`fails`), and the percent spent reading its context again, where that is half or more. "Other work" is many things
 * at once: nothing is said of it.
 */
export function whyLargest(rows: readonly ShareRow[], failsOf: (id: number) => number): { kind: 'item' | 'pm'; id?: number; fails: number; reread: number } | null {
  const top = [...rows].sort((a, b) => b.percent - a.percent)[0]
  if (!top || top.kind === 'other') return null
  const fails = top.id === undefined ? 0 : failsOf(top.id)
  const reread = top.reread >= REREAD_SAID ? Math.round(top.reread * 100) : 0

  return fails || reread ? { kind: top.kind, ...(top.id === undefined ? {} : { id: top.id }), fails, reread } : null
}
