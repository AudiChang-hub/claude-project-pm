import { expect, test } from 'claude-code/testing'

import { HOLD_BELOW, RESUME_AT, commandFor, cpuShare, holdAfter, readingOf } from '../hooks/power'
import type { Reading } from '../hooks/power'
import { PRICES, bookOf, bytesOf, codesOf, countSpent, emptyBook, failsOf, forgetOld, hourIn, priceOf, seenIds, shareRows, sharesOf, sinceHour, spentIn, weigh, whyLargest } from '../hooks/usage'
import type { Share, Source, UsageBook } from '../hooks/usage'
import type { AgentRecord, LedgerItem } from '../types'

// T-159: the rules behind the board's usage and power. Every record, name and sample here is made up (Acme Storefront).
const HOUR = 3_600_000
const NOW = Date.UTC(2026, 11, 1, 12)
const H = NOW / HOUR
const at = (hoursAgo: number) => new Date(NOW - hoursAgo * HOUR).toISOString()

/** An assistant line as Claude Code writes one. */
const line = (id: string, usage: object, extra: object = {}, message: object = {}) =>
  `${JSON.stringify({ type: 'assistant', timestamp: at(1), ...extra, message: { id, model: 'claude-opus-5-6', usage, content: [], ...message } })}\n`
const ONE = { input_tokens: 1_000, output_tokens: 200 }
/** ONE on Opus 5.6: (1,000 + 200 × 5) × 4. */
const ONE_WEIGHS = 8_000

// ── What a message weighs ──

test('a message weighs its tokens by the model\'s listed prices, the cache by its kind (T-159)', () => {
  expect(weigh('claude-opus-5-6', { input_tokens: 100 })).toEqual({ total: 400, reread: 0 })
  expect(weigh('claude-opus-5-6', { output_tokens: 100 }).total).toBe(2_000)
  expect(weigh('claude-opus-5-6', { cache_creation_input_tokens: 300, cache_creation: { ephemeral_5m_input_tokens: 100, ephemeral_1h_input_tokens: 200 } }).total).toBe(100 * 1.25 * 4 + 200 * 2 * 4)
  // Without the breakdown, the cheaper write.
  expect(weigh('claude-opus-5-6', { cache_creation_input_tokens: 100 }).total).toBe(500)
  // Reading the cache: a twentieth on Opus 5.6, a fortieth on Fable 5.2, a tenth on Haiku 4.5.
  expect(weigh('claude-opus-5-6', { cache_read_input_tokens: 1_000 })).toEqual({ total: 200, reread: 200 })
  expect(weigh('claude-fable-5-2', { cache_read_input_tokens: 1_000 })).toEqual({ total: 200, reread: 200 })
  expect(weigh('claude-haiku-4-5-20251001', { cache_read_input_tokens: 1_000 })).toEqual({ total: 100, reread: 100 })
  // Fast mode doubles it; Haiku 5.5 costs five times as much past 100,000 tokens of prompt.
  expect(weigh('claude-opus-5-6', { input_tokens: 100, speed: 'fast' }).total).toBe(800)
  expect(weigh('claude-haiku-5-5', { input_tokens: 100_000 }).total).toBe(10_000)
  expect(weigh('claude-haiku-5-5', { input_tokens: 100_001 }).total).toBe(50_001)
  // Nothing readable weighs nothing.
  expect(weigh('claude-opus-5-6', { input_tokens: 'many', output_tokens: -5, cache_read_input_tokens: null })).toEqual({ total: 0, reread: 0 })
})

test('a model is priced by its version; one not listed yet as the newest of its family (T-159)', () => {
  const name = (model: string) => priceOf(model).name
  expect(name('claude-opus-4-5-20251101')).toBe('opus-4.5')
  expect(name('claude-opus-4-20250514')).toBe('opus-4.0')
  expect(name('claude-sonnet-5')).toBe('sonnet-5.0')
  expect(name('claude-mythos-5-2')).toBe('fable-5.2')
  expect(name('claude-sonnet-9-1')).toBe('sonnet-5.6')
  expect(name('claude-3-5-haiku-20241022')).toBe('haiku-5.5')
  expect(name('something-else')).toBe('opus-5.6')
  expect(name('')).toBe('opus-5.6')
})

test('every listed model keeps its price and what reading its cache costs (T-159)', () => {
  // Anthropic's list of 2026-12-27: dollars per million input tokens, and a cache read as a part of that.
  const listed: [model: string, input: number, cacheRead: number][] = [
    ['claude-fable-5-2', 8, 0.025],
    ['claude-fable-5-1', 10, 0.025],
    ['claude-fable-5', 10, 0.1],
    ['claude-opus-5-6', 4, 0.05],
    ['claude-opus-5-5', 4, 0.05],
    ['claude-opus-5', 5, 0.1],
    ['claude-opus-4-8', 5, 0.1],
    ['claude-opus-4-7', 5, 0.1],
    ['claude-opus-4-6', 5, 0.1],
    ['claude-opus-4-5-20251101', 5, 0.1],
    ['claude-opus-4-1-20250805', 15, 0.1],
    ['claude-opus-4-20250514', 15, 0.1],
    ['claude-sonnet-5-6', 2, 0.05],
    ['claude-sonnet-5-5', 2, 0.05],
    ['claude-sonnet-5', 2, 0.1],
    ['claude-sonnet-4-6', 3, 0.1],
    ['claude-sonnet-4-5-20250929', 3, 0.1],
    ['claude-sonnet-4-20250514', 3, 0.1],
    ['claude-haiku-5-5', 0.1, 0.1],
    ['claude-haiku-4-5-20251001', 1, 0.1],
  ]
  expect(listed.map(([model]) => [model, priceOf(model).input, priceOf(model).cacheRead])).toEqual(listed)
  // Each by its own line, none by its family's newest; and the test names every line there is.
  expect(listed.map(([model]) => priceOf(model).name).sort()).toEqual(Object.keys(PRICES).sort())
})

// ── Reading a record ──

test('only whole assistant lines with an id, a time and a usage are taken; damaged ones are passed over (T-159)', () => {
  const text = [
    line('msg_1', ONE),
    '{"type":"assistant","message":{"id":"msg_cut","usage":{"input_tokens":5\n',
    `${JSON.stringify({ type: 'user', timestamp: at(1), toolUseResult: { usage: ONE } })}\n`,
    line('msg_no_time', ONE, { timestamp: undefined }),
    line('msg_bad_time', ONE, { timestamp: 'yesterday' }),
    line('', ONE),
    line('msg_zero', { input_tokens: 0, output_tokens: 0 }),
    `${JSON.stringify({ type: 'assistant', timestamp: at(1), message: null, x: { usage: {} } })}\n`,
    'null "usage":{\n',
    '\n',
    line('msg_2', ONE),
  ].join('')
  expect(spentIn(text)).toEqual({ found: [{ id: 'msg_1', hour: H - 1, total: ONE_WEIGHS, reread: 0 }, { id: 'msg_2', hour: H - 1, total: ONE_WEIGHS, reread: 0 }], rest: 0 })
  expect(spentIn('')).toEqual({ found: [], rest: 0 })
})

test('a line that has not ended yet is left for the next time, counted in bytes (T-159)', () => {
  const half = '{"type":"assistant","note":"首頁節慶橫幅 🎄","message":{"usage":{'
  const { found, rest } = spentIn(line('msg_1', ONE) + half)
  expect(found.map(one => one.id)).toEqual(['msg_1'])
  expect(rest).toBe(new TextEncoder().encode(half).length)
  expect(bytesOf('aé首🎄')).toBe(1 + 2 + 3 + 4)
  // No line ends in it at all.
  expect(spentIn(half).found).toEqual([])
})

test('the first whole line that says when it was written tells how old a piece is (T-159)', () => {
  expect(hourIn(`…cut line"timestamp":"2020-01-01T00:00:00Z"}\n{"type":"summary"}\n${line('msg_1', ONE)}`)).toBe(H - 1)
  expect(hourIn('no line ends here')).toBeNull()
  expect(hourIn('cut\n{"type":"summary"}\n')).toBeNull()
})

// ── Counting once ──

const session = (name: string): Omit<Source, 'hours'> => ({ session: name })
const totalOf = (book: UsageBook, name: string) => Object.values(book.sources[name]?.hours ?? {}).reduce((n, [total]) => n + total, 0)

test('a message counts once: on several lines of a record, in a copy in another record, and after a restart (T-159)', () => {
  let book = emptyBook()
  let seen = seenIds(book)
  const since = sinceHour(NOW)
  const spent = (text: string) => spentIn(text).found
  // One message, a line for each of its three blocks.
  countSpent(book, seen, 's1', session('s1'), spent(line('msg_0123456789abcdefgh', ONE).repeat(3)), since)
  expect(totalOf(book, 's1')).toBe(ONE_WEIGHS)
  // A resumed or forked session's record starts with a copy of it, then goes on.
  countSpent(book, seen, 's2', session('s2'), spent(line('msg_0123456789abcdefgh', ONE, { sessionId: 's2' }) + line('msg_new_in_the_second', ONE)), since)
  expect(totalOf(book, 's1')).toBe(ONE_WEIGHS)
  expect(totalOf(book, 's2')).toBe(ONE_WEIGHS)
  // The statistics as kept on disk, loaded by the next process.
  book = bookOf(JSON.parse(JSON.stringify(book)))
  seen = seenIds(book)
  countSpent(book, seen, 's3', session('s3'), spent(line('msg_0123456789abcdefgh', ONE) + line('msg_new_in_the_second', ONE)), since)
  expect(book.sources.s3).toBeUndefined()
})

test('what is older than 7 days is not counted, and is forgotten once it is (T-159)', () => {
  const book = emptyBook()
  const seen = seenIds(book)
  countSpent(book, seen, 's1', session('s1'), spentIn(line('msg_old', ONE, { timestamp: at(7 * 24) }) + line('msg_edge', ONE, { timestamp: at(7 * 24 - 1) }) + line('msg_now', ONE, { timestamp: at(0) })).found, sinceHour(NOW))
  expect(totalOf(book, 's1')).toBe(2 * ONE_WEIGHS)
  book.read = { 'p/s1.jsonl': 10, 'p/gone.jsonl': 20 }
  forgetOld(book, seen, sinceHour(NOW + 2 * HOUR), new Set(['p/s1.jsonl']))
  expect(totalOf(book, 's1')).toBe(ONE_WEIGHS)
  expect([...seen]).toEqual(['msg_now'])
  expect(book.read).toEqual({ 'p/s1.jsonl': 10 })
  forgetOld(book, seen, sinceHour(NOW + 9 * 24 * HOUR), new Set())
  expect(book).toEqual(emptyBook())
})

test('a statistics file that is missing, damaged or of another version starts anew (T-159)', () => {
  const sound: UsageBook = { v: 1, read: { a: 1 }, sources: { s: { session: 's', hours: { [H]: [1, 0] } } }, seen: { [H]: ['x'] }, pms: ['s'] }
  expect(bookOf(JSON.parse(JSON.stringify(sound)))).toEqual(sound)
  for (const bad of [null, undefined, 'x', [], {}, { ...sound, v: 2 }, { ...sound, read: null }, { ...sound, read: { a: -1 } }, { ...sound, seen: { [H]: 'x' } }, { ...sound, pms: 'x' }, { ...sound, sources: { s: null } }, { ...sound, sources: { s: { session: 's', hours: { [H]: ['a', 0] } } } }]) {
    expect(bookOf(bad)).toEqual(emptyBook())
  }
})

// ── Whose it is ──

const item = (id: number, extra: Partial<LedgerItem> = {}): LedgerItem => ({ id, text: `Acme item ${id}`, owner: null, status: 'open', note: '', createdAt: NOW - 100 * HOUR, updatedAt: NOW - 100 * HOUR, ...extra })
const bookWith = (sources: Record<string, [Partial<Source>, number, number?, number?]>): UsageBook => ({
  ...emptyBook(),
  sources: Object.fromEntries(Object.entries(sources).map(([name, [one, total, reread = 0, hoursAgo = 1]]) => [name, { session: name, ...one, hours: { [H - hoursAgo]: [total, reread] } } as Source])),
})
const said = (shares: Share[]) => Object.fromEntries(shares.map(one => [one.id ?? one.kind, one.total]))
const whose = (ledger: LedgerItem[]) => ({ ledger, isPm: (record: string) => record === 'pm', idsOf: (record: string) => [`local_${record}`] })

test('the work items a description leads with, and none it only mentions (T-159)', () => {
  expect(codesOf('T-12 Fix the tax rounding')).toEqual([12])
  expect(codesOf('T-12 QA')).toEqual([12])
  expect(codesOf('T-06 T-11、T-07 QA')).toEqual([6, 11, 7])
  expect(codesOf('t-6 and T-7, T-6 follow-up to T-99')).toEqual([6, 7])
  expect(codesOf('Look at T-12')).toEqual([])
  expect(codesOf('')).toEqual([])
})

test('an agent\'s work goes to its codes, evenly; a session\'s to the items it owned then; the rest to the PM or to other work (T-159)', () => {
  const ledger = [item(6), item(7), item(11, { owner: 'local_s1' }), item(12, { owner: 'local_new', formerOwners: ['LOCAL_S2 '] }), item(13, { owner: 'local_s3', status: 'done', closedAt: NOW - 10 * HOUR }), item(14, { owner: 'agent:named' })]
  const agent = (codes: number[], extra: Partial<Source> = {}): Partial<Source> => ({ session: 'pm', codes, ...extra })
  const book = bookWith({
    pm: [{}, 100],
    'agent:a': [agent([6]), 40],
    // QA of two items.
    'agent:b': [agent([6, 7]), 20],
    // A code the ledger does not have, and none at all.
    'agent:c': [agent([99]), 3],
    'agent:d': [agent([]), 4],
    // Started by agent a, without a code of its own; and one that owns an item by its id.
    'agent:e': [agent([], { parent: 'a' }), 8],
    'agent:named': [agent([]), 16],
    s1: [{}, 1_000],
    // A session's own agent counts for what the session works on.
    'agent:f': [{ session: 's1', codes: [] }, 500],
    s2: [{}, 2_000],
    // It went on after its item closed.
    s3: [{}, 5_000, 0, 9],
    s4: [{}, 7],
  })
  expect(said(sharesOf(book, whose(ledger), sinceHour(NOW)))).toEqual({ pm: 100, 6: 58, 7: 10, 14: 16, 11: 1_500, 12: 2_000, other: 5_000 + 7 + 3 + 4 })
})

test('the board names three items, the PM and the rest, in whole percents that add up to 100 (T-159)', () => {
  const of = (kind: Share['kind'], total: number, id?: number, reread = 0): Share => ({ kind, total, reread, ...(id === undefined ? {} : { id }) })
  const rows = shareRows([of('item', 34, 6, 20.4), of('item', 21, 11), of('pm', 19), of('item', 14, 7), of('item', 8, 8), of('other', 4)])
  expect(rows.map(one => [one.id ?? one.kind, one.percent])).toEqual([[6, 34], [11, 21], [7, 14], ['pm', 19], ['other', 12]])
  expect(Math.round(rows[0]!.reread * 100)).toBe(60)
  const thirds = shareRows([of('item', 1, 1), of('item', 1, 2), of('pm', 1)])
  expect(thirds.map(one => one.percent).sort()).toEqual([33, 33, 34])
  // Nothing read is no line at all, never a 0 %; nor is one under a percent.
  expect(shareRows([])).toEqual([])
  expect(shareRows([of('item', 1_000, 1), of('pm', 1)]).map(one => one.kind)).toEqual(['item'])
})

test('why the largest is the largest: only what the records prove (T-159)', () => {
  const row = (kind: 'item' | 'pm' | 'other', percent: number, reread: number, id?: number) => ({ kind, percent, reread, ...(id === undefined ? {} : { id }) })
  const none = () => 0
  expect(whyLargest([row('item', 60, 0.6, 6), row('pm', 40, 0.9)], () => 3)).toEqual({ kind: 'item', id: 6, fails: 3, reread: 60 })
  expect(whyLargest([row('item', 60, 0.49, 6)], none)).toBeNull()
  expect(whyLargest([row('item', 60, 0.5, 6)], none)).toEqual({ kind: 'item', id: 6, fails: 0, reread: 50 })
  expect(whyLargest([row('item', 20, 0.9, 6), row('pm', 80, 0.7)], () => 2)).toEqual({ kind: 'pm', fails: 0, reread: 70 })
  // Many things at once: nothing is said of them. Nor of nothing.
  expect(whyLargest([row('item', 20, 0.9, 6), row('other', 80, 0.7)], () => 2)).toBeNull()
  expect(whyLargest([], none)).toBeNull()

  const qa = (description: string, result: string, endedAt = NOW): AgentRecord => ({ id: description, description, item: 6, type: 'general-purpose', isolated: true, state: 'done', startedAt: NOW, endedAt, result })
  const agents = [qa('T-06 QA', '[fail] no test'), qa('T-11 T-06 QA round 2', '[fail] still none'), qa('T-06 QA 3', '[pass] fine'), qa('T-06 Fix it', '[fail] odd words'), qa('T-60 QA', '[fail] other'), qa('T-06 QA', '[fail] long ago', NOW - 300 * HOUR)]
  expect(failsOf(item(6), agents, NOW - 168 * HOUR)).toBe(2)
  // No agent gave a verdict: the ledger's own.
  expect(failsOf(item(6, { qa: { result: 'fail', by: 'user', at: NOW, note: '' } }), [], NOW - 168 * HOUR)).toBe(1)
  expect(failsOf(item(6, { qa: { result: 'pass', by: 'user', at: NOW, note: '' } }), [], NOW - 168 * HOUR)).toBe(0)
})

// ── The battery and the processor, by each system's own words ──

test('Windows: the battery, the cores and Claude\'s processes (T-159)', () => {
  const said = (status: string, percent = '47') => readingOf('windows', `battery ${percent} ${status}\r\ncores 16\r\ncpu 4312@639000000000000000 61250\r\ncpu 9001@ 40\r\n`)
  expect(said('1')).toEqual({ battery: { percent: 47, isPluggedIn: false }, cores: 16, cpu: { '4312@639000000000000000': 61_250, '9001@': 40 } })
  for (const status of ['4', '5']) expect(said(status).battery?.isPluggedIn).toBe(false)
  for (const status of ['2', '3', '6', '7', '8', '9']) expect(said(status).battery?.isPluggedIn).toBe(true)
  for (const status of ['10', '11', '']) expect(said(status).battery).toEqual({ percent: 47, isPluggedIn: null })
  // No battery, one that does not say its charge, and no answer at all.
  expect(readingOf('windows', 'cores 16\r\n').battery).toBeNull()
  expect(readingOf('windows', 'battery  2\r\ncores 16\r\n').battery).toBeNull()
  expect(readingOf('windows', 'battery 255 2\r\n').battery).toBeNull()
  expect(readingOf('windows', '')).toEqual({ battery: null, cores: null, cpu: {} })
  expect(commandFor('windows', 'D:\\Windows\\')[0]).toBe('D:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe')
  expect(commandFor('windows').at(-1)).not.toContain('"')
})

test('macOS: pmset and ps (T-159)', () => {
  const battery = (text: string) => readingOf('macos', text).battery
  const ps = [
    '  501 Tue Dec  1 09:12:44 2026     1:02.50 /Applications/Claude.app/Contents/MacOS/Claude',
    '  777 Tue Dec  1 10:00:01 2026     0:03.25 /Applications/Claude.app/Contents/Frameworks/Claude Helper (Renderer).app/Contents/MacOS/Claude Helper (Renderer)',
    '  888 Tue Dec  1 10:00:01 2026   1-01:00:00 /Users/dev/.claude/local/node',
  ].join('\n')
  const whole = readingOf('macos', `Now drawing from 'Battery Power'\n -InternalBattery-0 (id=4653155)\t47%; discharging; 3:12 remaining present: true\ncores 10\n${ps}\n`)
  expect(whole).toEqual({ battery: { percent: 47, isPluggedIn: false }, cores: 10, cpu: { '501@Tue Dec 1 09:12:44 2026': 62_500, '777@Tue Dec 1 10:00:01 2026': 3_250 } })
  expect(battery("Now drawing from 'AC Power'\n -InternalBattery-0 (id=4653155)\t100%; charged; 0:00 remaining present: true\n")).toEqual({ percent: 100, isPluggedIn: true })
  expect(battery("Now drawing from 'AC Power'\n -InternalBattery-0 (id=4653155)\t61%; charging; (no estimate) present: true\n")).toEqual({ percent: 61, isPluggedIn: true })
  // A Mac mini; one on an office UPS.
  expect(battery("Now drawing from 'AC Power'\n")).toBeNull()
  expect(battery("Now drawing from 'UPS Power'\n -ACME UPS (id=123)\t90%; discharging; 1:00 remaining present: true\n")).toBeNull()
})

test('Linux: /sys/class/power_supply and ps; a mouse\'s battery is not the computer\'s (T-159)', () => {
  const battery = (...supplies: string[]) => readingOf('linux', `${supplies.map(one => `supply|${one}`).join('\n')}\ncores 8\n`).battery
  expect(battery('Mains||0||', 'Battery|||47|Discharging')).toEqual({ percent: 47, isPluggedIn: false })
  expect(battery('Mains||1||', 'Battery|||47|Charging')).toEqual({ percent: 47, isPluggedIn: true })
  expect(battery('USB||1||', 'Battery|||80|Not charging')).toEqual({ percent: 80, isPluggedIn: true })
  // Two batteries: their mean, and plugged in where one of them charges.
  expect(battery('Battery|||40|Unknown', 'Battery|||60|Charging')).toEqual({ percent: 50, isPluggedIn: true })
  expect(battery('Battery|||47|Unknown')).toEqual({ percent: 47, isPluggedIn: null })
  expect(battery('Battery|Device||12|Discharging')).toBeNull()
  expect(battery('Mains||1||')).toBeNull()
  expect(battery('Battery||||Discharging')).toBeNull()
  expect(readingOf('linux', 'cores 8\n  4312 Tue Dec  1 09:12:44 2026 01:00:05 claude\n  4400 Tue Dec  1 09:12:44 2026 00:00:05 grep\n').cpu).toEqual({ '4312@Tue Dec 1 09:12:44 2026': 3_605_000 })
})

test('Claude\'s share of the processor is measured between two looks, and unknown without them (T-159)', () => {
  const look = (cpu: Record<string, number>, seconds: number, cores: number | null = 4) => ({ at: NOW + seconds * 1_000, reading: { battery: null, cores, cpu } as Reading })
  // 48 s of processor time in 100 s on 4 cores; a process started since counts whole, one that ended since not at all.
  expect(cpuShare(look({ a: 10_000, gone: 90_000 }, 0), look({ a: 50_000, b: 8_000 }, 100))).toBe(12)
  expect(cpuShare(null, look({ a: 1 }, 0))).toBeNull()
  expect(cpuShare(look({ a: 1 }, 0), look({ a: 1 }, 1))).toBeNull()
  expect(cpuShare(look({ a: 1 }, 0), look({}, 100))).toBeNull()
  expect(cpuShare(look({}, 0), look({ a: 1 }, 100))).toBeNull()
  expect(cpuShare(look({ a: 1 }, 0), look({ a: 2 }, 100, null))).toBeNull()
  expect(cpuShare(look({ a: 0 }, 0), look({ a: 9_000_000 }, 100))).toBe(100)
})

// ── When dispatches are held ──

test('held below 50% off mains, until 75%, whatever else (T-159)', () => {
  expect([HOLD_BELOW, RESUME_AT]).toEqual([50, 75])
  const off = (percent: number) => ({ percent, isPluggedIn: false })
  const on = (percent: number) => ({ percent, isPluggedIn: true })
  // It begins below 50, not at it, and only when known to be off mains.
  expect(holdAfter(false, off(50))).toBe(false)
  expect(holdAfter(false, off(49))).toBe(true)
  expect(holdAfter(false, on(20))).toBe(false)
  expect(holdAfter(false, { percent: 20, isPluggedIn: null })).toBe(false)
  // It ends at 75, not below it, plugged in or not.
  expect(holdAfter(true, off(74))).toBe(true)
  expect(holdAfter(true, on(74))).toBe(true)
  expect(holdAfter(true, on(75))).toBe(false)
  expect(holdAfter(true, off(75))).toBe(false)
})
