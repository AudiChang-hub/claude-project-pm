import { expect, test } from 'claude-code/testing'

import { LIST_ROWS, ORGANISM_H, SPACE, bandHeight, growthOf, organismBand } from '../hooks/organism'
import type { Growth } from '../hooks/organism'
import { cosmosScene, galaxySvg } from '../hooks/galaxy'
import type { CosmosInput, CosmosItem, CosmosSession } from '../hooks/galaxy'
import { MESSAGES, setLang } from '../hooks/messages'
import type { MessageKey } from '../hooks/messages'
import { STEP_PERCENT, isHeldBack, needRank, progressOf, stepWord } from '../hooks/progress'
import type { ProgressFacts, ProgressStep } from '../hooks/progress'
import type { Status } from '../hooks/sessions'
import { bandWidth } from '../hooks/sky'
import type { AgentState } from '../types'

// T-116: how far along its steps each open work item is, in the PM's band and on the web board. Synthetic Acme data only.
const NOW = Date.UTC(2026, 11, 1, 12)
const HOUR = 3_600_000
const MADE = NOW - 10 * HOUR

// ── The rule ──

const work = (extra: Partial<Parameters<typeof progressOf>[0]> = {}) => ({ owner: 'local_s1' as string | null, status: 'open' as const, createdAt: MADE, ...extra })
/** An owner session: idle since before the item was made, unless said otherwise. */
const by = (status: Status, extra: Partial<NonNullable<ProgressFacts['session']>> = {}): NonNullable<ProgressFacts['session']> => ({ status, isRunning: status === 'running', lastActivityAt: new Date(MADE - HOUR).toISOString(), words: 'Pushed; CI is still running.', ...extra })
const after = { lastActivityAt: new Date(MADE + HOUR).toISOString() }
const agent = (state: AgentState, commit?: string) => ({ state, commit })
const said = (item: Parameters<typeof progressOf>[0], facts: ProgressFacts) => {
  const p = progressOf(item, facts)

  return p ? `${p.percent} ${p.step}` : 'none'
}

test('each step is worth its percent, by the evidence already stored (T-116)', () => {
  expect(STEP_PERCENT).toEqual({ unassigned: 0, assigned: 10, started: 25, committed: 50, reported: 70, qa: 85, ci: 95, closed: 100 })
  // Unassigned, assigned (its owner has not been active since the item was made), started.
  expect(said(work({ owner: null }), { qa: null })).toBe('0 unassigned')
  expect(said(work({ owner: '  ' }), { qa: null })).toBe('0 unassigned')
  expect(said(work(), { qa: null, session: by('waiting') })).toBe('10 assigned')
  expect(said(work(), { qa: null, session: by('running') })).toBe('25 started')
  expect(said(work(), { qa: null, session: by('waiting', after) })).toBe('25 started')
  expect(said(work({ owner: 'agent:a1' }), { qa: null, agent: agent('running') })).toBe('25 started')
  // A commit: the core's record on the item, the agent's own, or the session's report since the item was made.
  expect(said(work({ commits: ['3fa1c2e'] }), { qa: null, session: by('running') })).toBe('50 committed')
  expect(said(work({ commits: [] }), { qa: null, session: by('running') })).toBe('25 started')
  expect(said(work({ owner: 'agent:a1' }), { qa: null, agent: agent('running', '3fa1c2e') })).toBe('50 committed')
  const report = { status: 'in_progress' as const, summary: 'Halfway', commit: '3fa1c2e' }
  expect(said(work(), { qa: null, session: by('running', { report, reportAt: MADE + HOUR }) })).toBe('50 committed')
  // A report older than the item is about other work.
  expect(said(work(), { qa: null, session: by('running', { report, reportAt: MADE - HOUR }) })).toBe('25 started')
  // Delivered (the boards say it awaits QA), with a commit or without.
  expect(said(work(), { qa: 'awaiting', session: by('done', after) })).toBe('70 waitingQa')
  expect(said(work({ owner: 'agent:a1' }), { qa: 'awaiting', agent: agent('verify', '3fa1c2e') })).toBe('70 waitingQa')
  // QA passed, or skipped with a reason.
  expect(said(work(), { qa: 'pass', session: by('done', after) })).toBe('85 qaPassed')
  expect(said(work(), { qa: 'skipped', session: by('done', after) })).toBe('85 qaSkipped')
  // Closed, and only then 100; a dropped item has none.
  expect(said(work({ status: 'done' }), { qa: 'pass' })).toBe('100 closed')
  expect(said(work({ status: 'dropped' }), { qa: null })).toBe('none')
})

test('CI green counts after QA, for the words the owner still stands by (T-116)', () => {
  const session = by('done', after)
  const ci = { words: session.words, target: 'run 1', state: 'success' as const, checkedAt: NOW }
  expect(said(work(), { qa: 'pass', session, ci })).toBe('95 ciPassed')
  expect(said(work(), { qa: 'skipped', session, ci })).toBe('95 ciPassed')
  // QA is still due: that is the step it is at.
  expect(said(work(), { qa: 'awaiting', session, ci })).toBe('70 waitingQa')
  // An answer for older words, or no answer yet, is no evidence.
  expect(said(work(), { qa: 'pass', session, ci: { ...ci, words: 'An older turn.' } })).toBe('85 qaPassed')
  for (const state of ['pending', 'unknown'] as const) expect(said(work(), { qa: 'pass', session: by('ci', after), ci: { ...ci, state } })).toBe('85 waitingCi')
})

test('a failed QA, a failed CI and an owner that stopped are said, and never at a later step (T-116)', () => {
  const session = by('done', after)
  const green = { words: session.words, target: 'run 1', state: 'success' as const, checkedAt: NOW }
  // QA failed goes back to 50, whatever else is known.
  expect(said(work({ commits: ['3fa1c2e'] }), { qa: 'fail', session, ci: green })).toBe('50 qaFailed')
  // CI failed: back at the commit, or at the QA it has passed; never 95.
  expect(said(work(), { qa: null, session: by('failed', after) })).toBe('50 ciFailed')
  expect(said(work(), { qa: 'pass', session: by('failed', after) })).toBe('85 ciFailed')
  // Stopped: at the step it had reached.
  expect(said(work(), { qa: null, session: by('open', after) })).toBe('25 stopped')
  expect(said(work({ commits: ['3fa1c2e'] }), { qa: null, session: by('open', after) })).toBe('50 stopped')
  expect(said(work(), { qa: null, session: by('limit', after) })).toBe('25 limit')
  expect(said(work(), { qa: null, session: by('stale', after) })).toBe('25 stopped')
  for (const state of ['failed', 'lost', 'dropped'] as const) expect(said(work({ owner: 'agent:a1' }), { qa: null, agent: agent(state) })).toBe('25 stopped')
  expect(said(work(), { qa: 'pass', session: by('open', after), ci: green })).toBe('85 stopped')
  // Waiting on the person.
  expect(said(work(), { qa: null, session: by('asking', after) })).toBe('25 asking')
  expect(said(work({ owner: 'agent:a1' }), { qa: null, agent: { ...agent('decide'), result: '[waiting_user] x\nQUESTION: Which?\n- A :: a\n- B :: b' } })).toBe('25 asking')
  // Stopped without a question a card can show: the PM's to handle (T-256).
  expect(said(work({ owner: 'agent:a1' }), { qa: null, agent: agent('decide') })).toBe('25 stopped')
  // An owner merely idle for long after QA passed holds nothing.
  expect(said(work(), { qa: 'pass', session: by('stale', after) })).toBe('85 qaPassed')
})

test('an agent that left only changes nobody committed has stopped at the step it had reached; one with a commit found waits for QA (T-114)', () => {
  const left = (extra: object) => ({ ...agent('verify'), commit: undefined, ...extra })
  expect(said(work({ owner: 'agent:a1' }), { qa: null, agent: left({ uncommitted: 2 }) })).toBe('25 stopped')
  expect(said(work({ owner: 'agent:a1' }), { qa: null, agent: left({}) })).toBe('25 started')
  expect(said(work({ owner: 'agent:a1' }), { qa: 'awaiting', agent: left({ commit: '3fa1c2e', isCommitFound: true, uncommitted: 2 }) })).toBe('70 waitingQa')
  expect(said(work({ owner: 'agent:a1' }), { qa: 'pass', agent: left({ commit: '3fa1c2e', isCommitFound: false, uncommitted: 2 }) })).toBe('85 stopped')
})

test('no open item reads 100, whatever its facts (T-116)', () => {
  const statuses: Status[] = ['running', 'asking', 'failed', 'limit', 'open', 'unreleased', 'ci', 'waiting', 'done', 'stale']
  for (const qa of [null, 'awaiting', 'pass', 'fail', 'skipped'] as const)
    for (const status of statuses)
      for (const state of ['success', 'failure', 'pending', 'unknown'] as const) {
        const session = by(status, after)
        const p = progressOf(work({ commits: ['3fa1c2e'] }), { qa, session, ci: { words: session.words, target: '', state, checkedAt: NOW } })!
        expect(p.percent).toBeLessThanOrEqual(95)
        // What holds an item back is never past QA; a failed QA is at the commit.
        if (isHeldBack(p.step)) expect(p.percent).toBeLessThanOrEqual(p.step === 'qaFailed' ? 50 : 85)
      }
})

test('every progress word is in both languages, with the same placeholders (T-116)', () => {
  const keys = Object.keys(MESSAGES.en).filter(k => k.startsWith('progress.')) as MessageKey[]
  expect(keys.length).toBeGreaterThanOrEqual(20)
  const names = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map(m => m[1]).sort().join(',')
  for (const k of keys) {
    expect(MESSAGES['zh-TW'][k]?.trim()).toBeTruthy()
    expect(`${k}: ${names(MESSAGES['zh-TW'][k])}`).toBe(`${k}: ${names(MESSAGES.en[k])}`)
  }
})

// ── The drawings ──

const session = (ref: string, status: Status, extra: Partial<CosmosSession> = {}): CosmosSession => ({ ref, name: `Acme ${ref}`, status, isHandoff: false, background: 0, said: '', next: '', time: '', codes: [], ...extra })
const kindOf: Partial<Record<ProgressStep, CosmosItem['kind']>> = { qaFailed: 'qaFailed', waitingQa: 'qaAwaiting', unassigned: 'unassigned' }
const item = (code: string, owner: string | null, percent: number, step: ProgressStep, title = `Acme ${code}`): CosmosItem => ({ uid: `acme:${code}`, code, title, kind: kindOf[step] ?? 'normal', owner, ownerName: owner ?? 'Nobody yet', said: '', progress: { percent, step } })
const base = (): CosmosInput => ({
  sessions: [session('s1', 'asking'), session('s2', 'failed'), session('s3', 'open'), session('s4', 'unreleased'), session('s5', 'running')],
  agents: [
    { ref: 'a1', name: 'T-13 Add alt text to product images', state: 'running', said: '', time: '' },
    { ref: 'a2', name: 'T-14 Fix the typo in order emails', state: 'verify', said: '', time: '' },
  ],
  items: [],
  done: 6,
  ratio: 6 / 11,
})
const LONG = 'Keep every customer\'s saved addresses when two Acme accounts are merged, with the default one asked for at the next checkout'
const LONG_ZH = '合併兩個 Acme 帳號時保留每一筆已儲存的收件地址，並在下一次結帳時詢問要用哪一筆當預設地址（含海外地址）'
/** board.html's five open items. */
const acme = (): CosmosInput => ({
  ...base(),
  items: [
    item('T-06', 's2', 50, 'ciFailed', 'Checkout total ignores the coupon'),
    item('T-07', 's1', 25, 'asking', 'Pick the search ranking for sold-out items'),
    item('T-11', 's4', 70, 'waitingQa', 'Order export with tax columns'),
    item('T-13', 'agent:a1', 25, 'started', 'Add alt text to product images'),
    item('T-14', 'agent:a2', 70, 'waitingQa', 'Fix the typo in order emails'),
  ],
})
/** Every step at once, long titles, four-digit codes, unassigned ones. */
const many = (): CosmosInput => ({
  ...base(),
  items: [
    item('T-1006', 's5', 25, 'started', LONG),
    item('T-1007', 's5', 85, 'qaPassed', LONG_ZH),
    item('T-1008', 's5', 95, 'ciPassed', 'WWWWWWWWMMMMMMMM@@@@……——%%%%'),
    item('T-1009', 's4', 70, 'waitingQa', LONG_ZH),
    item('T-1010', 's3', 50, 'stopped', LONG),
    item('T-1011', 's2', 85, 'ciFailed', LONG),
    item('T-1012', 's1', 25, 'asking', LONG_ZH),
    item('T-1013', 'agent:a1', 50, 'committed', '🛒🛒🛒 Acme 🧾🧾🧾🧾🧾🧾🧾🧾🧾'),
    item('T-1014', 'agent:a2', 50, 'qaFailed', LONG),
    ...Array.from({ length: 7 }, (_, i) => item(`T-${1020 + i}`, null, 0, 'unassigned', LONG)),
  ],
})
const lone = (): CosmosInput => ({ sessions: [], agents: [], items: [item('T-21', null, 0, 'unassigned')], done: 14, ratio: 14 / 15 })
const DAY = 24 * HOUR
const growth = (): Growth => growthOf(Array.from({ length: 6 }, (_, i) => ({ id: i + 1, status: 'done', createdAt: NOW - 240 * DAY, closedAt: NOW - (200 - 30 * i) * DAY })), [20, 50, 80, 110].map((d, i) => ({ tag: `v0.${i + 1}.0`, at: NOW - d * DAY })), ['a1', 'a2'], [], NOW)
const KEYS = ['acme-storefront', 'nimbus-notes-web', 'orbit-ledger-34']
const WIDTHS = [50, 56, 68, 80, 88, 95, 105, 118, 150, 170].map(bandWidth)
const draw = (input: CosmosInput, width = 849, key = KEYS[0]!) => organismBand(input, growth(), key, 'Acme Storefront', width)
const unescape = (text: string) => text.replace(/&#(\d+);/g, (_, d: string) => String.fromCharCode(Number(d)))
const rows = (source: string) => [...source.matchAll(/<g data-item="([^"]+)">/g)].map(m => m[1]!)

test('with no open item the band is as tall as it was, with no list and no ring (T-116)', () => {
  setLang('en')
  for (const width of WIDTHS) {
    const { leaf } = draw(base(), width)
    expect(leaf.height).toBe(ORGANISM_H)
    expect(leaf.source).not.toMatch(/data-pct|data-part="progress"/)
    expect(leaf.alt).not.toContain('progress')
  }
})

for (const lang of ['en', 'zh-TW'] as const)
  test(`the band with its list, at every width: compact, no words on others or on a mark, none off it, 11 px and more (T-116, ${lang})`, { timeoutMs: 20_000 }, () => {
    const faults: string[] = []
    setLang(lang)
    for (const [name, input] of [['acme', acme()], ['many', many()], ['lone', lone()]] as const)
      for (const key of KEYS)
        for (const width of WIDTHS) {
          const where = `${lang} ${name} ${key} at ${width}`
          const { leaf, boxes, overlaps } = draw(input, width, key)
          for (const o of overlaps) faults.push(`${where}: ${o}`)
          for (const [x0, y0, x1, y1, what] of boxes) if (x0 < 0 || y0 < 0 || x1 > width || y1 > leaf.height) faults.push(`${where}: "${what}" off the picture`)
          const list = rows(leaf.source)
          const cols = list.length > LIST_ROWS ? 2 : 1
          if (leaf.height !== bandHeight(Math.min(LIST_ROWS, Math.ceil(list.length / cols)))) faults.push(`${where}: ${leaf.height} px tall for ${list.length} rows`)
          if (leaf.height > 252) faults.push(`${where}: ${leaf.height} px, over what the app shows whole`)
          const more = input.items.length - list.length
          if (more !== 0 && !leaf.source.includes(`>${lang === 'en' ? `+${more} more` : `+${more} 項`}</text>`)) faults.push(`${where}: ${more} folded, not said`)
          const sizes = [...leaf.source.matchAll(/<text [^>]*font-size="([\d.]+)"/g)].map(m => Number(m[1]))
          if (Math.min(...sizes) < 11) faults.push(`${where}: a word at ${Math.min(...sizes)} px`)
          if (leaf.source.length >= 131_072) faults.push(`${where}: ${leaf.source.length} characters`)
          // Each row says its item's code, percent and step in words.
          for (const code of list) {
            const row = leaf.source.slice(leaf.source.indexOf(`<g data-item="${code}">`))
            const { percent, step } = input.items.find(i => i.code === code)!.progress!
            const words = [...row.matchAll(/<text [^>]*>([^<]*)<\/text>/g)].slice(0, 4).map(m => unescape(m[1]!))
            for (const word of [code, `${percent}%`, stepWord(step)]) if (!words.includes(word)) faults.push(`${where}: ${code} does not say ${word}`)
          }
        }
    setLang('en')
    expect(faults).toEqual([])
  })

test('two columns when wide, one when narrow; the items that most need someone first, the rest folded (T-116)', () => {
  setLang('en')
  expect(rows(draw(acme(), 849).leaf.source)).toEqual(['T-07', 'T-06', 'T-11', 'T-14'])
  expect(rows(draw(acme(), 489).leaf.source)).toEqual(['T-07', 'T-06'])
  // Asking you, failed, stopped, awaiting QA, unassigned, on CI, then the rest.
  const steps: ProgressStep[] = ['started', 'waitingCi', 'unassigned', 'waitingQa', 'stopped', 'ciFailed', 'qaFailed', 'asking']
  expect([...steps].sort((a, b) => needRank(a) - needRank(b))).toEqual([...steps].reverse())
  // What is folded is in the tooltip of "+N more", with its percent and step.
  expect(unescape(draw(acme(), 849).leaf.source)).toContain('<title>T-13 Add alt text to product images: 25% · in progress</title>')
})

test('every ring is filled clockwise by its percent, and one held back is broken, not told by color alone (T-116)', () => {
  setLang('en')
  const { leaf } = draw(acme())
  const buds = [...leaf.source.matchAll(/data-bud="\w+"><title>([^<]*)<\/title>([^]*?)<\/g>/g)]
  expect(buds.length).toBe(acme().items.length)
  for (const [, title, markup] of buds) {
    const it = acme().items.find(i => title!.startsWith(i.code))!
    expect(title).toContain(`${it.progress!.percent}% · ${stepWord(it.progress!.step)}`)
    expect(title).toContain('not the time left')
    const arc = /data-pct="(\d+)" d="M0 -7\.4A7\.4 7\.4 0 (\d) 1 ([-\d.]+) ([-\d.]+)"([^>]*)/.exec(markup!)!
    expect(Number(arc[1])).toBe(it.progress!.percent)
    expect(arc[2]).toBe(it.progress!.percent > 50 ? '1' : '0')
    // The arc's end, as a turn from the top.
    const turn = (Math.atan2(Number(arc[3]), -Number(arc[4])) / (Math.PI * 2) + 1) % 1
    expect(Math.abs(turn * 100 - it.progress!.percent)).toBeLessThan(0.5)
    expect(arc[5]!.includes('stroke-dasharray')).toBe(isHeldBack(it.progress!.step))
  }
  // An unassigned item's spore has the ring, empty, and its words the percent.
  const alone = draw(lone()).leaf.source
  const spores = alone.slice(alone.indexOf('data-form="spores"'))
  expect(spores).toContain('<circle r="7.4"')
  expect(alone).toMatch(/>1 unassigned · (T-21 · )?0%<\/text>/)
})

test('the band\'s alt names each open item with its percent and step, in both languages (T-116)', () => {
  for (const lang of ['en', 'zh-TW'] as const) {
    setLang(lang)
    const { alt } = draw(many(), 489).leaf
    for (const it of many().items) expect(alt.slice(alt.indexOf(`${it.code} `))).toMatch(new RegExp(`^${it.code} [^;；]*${it.progress!.percent}%[^;；]*${stepWord(it.progress!.step)}`))
  }
  setLang('en')
})

test('a title is the person\'s own text: escaped wherever it is drawn, cut to its room (T-116)', () => {
  setLang('en')
  const nasty = '</title><script>alert(1)</script>"\'&\n\u0007{at}'
  const input = { ...base(), items: [item('T-06', 's5', 25, 'started', nasty), item('T-07', null, 0, 'unassigned', nasty)] }
  for (const width of WIDTHS) {
    const { source } = draw(input, width).leaf
    expect(source).not.toMatch(/<script|\u0007/)
    expect(source).not.toContain('"\'&')
  }
  const { source } = draw(many()).leaf
  expect(source).not.toContain(`>${LONG.replace(/'/g, '&#39;')}</text>`)
  expect(source).toMatch(/clip-path="url\(#og-li-0\)"><text [^>]*>[^<]+…<\/text>/)
})

test('the list\'s and the rings\' words are 4.5:1 on the band\'s space, their marks 3:1 (T-116)', () => {
  const lum = (hex: string) => {
    const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(v => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!
  }
  const onSpace = (hex: string) => (lum(hex) + 0.05) / (lum(SPACE) + 0.05)
  setLang('en')
  const { source } = draw(many()).leaf
  for (const [, hex] of source.matchAll(/<text [^>]*fill="(#[0-9a-f]{6})"/g)) expect(`${hex} ${onSpace(hex!) >= 4.5}`).toBe(`${hex} true`)
  for (const [, hex] of source.matchAll(/data-pct="\d+"[^>]*stroke="(#[0-9a-f]{6})"/g)) expect(`${hex} ${onSpace(hex!) >= 3}`).toBe(`${hex} true`)
  // Nothing of it moves: the rings and the list are still, with or without reduced motion.
  expect(source.slice(source.indexOf('data-part="progress"'))).not.toMatch(/class="og-/)
})

test('the web board\'s galaxy says the same percent and step for an item, and its old words where none is given (T-116)', () => {
  setLang('en')
  const wide = galaxySvg(cosmosScene(acme()), 'web', { id: 'g', isInteractive: true })
  for (const it of acme().items) expect(wide.bodies.find(b => b.card.code === it.code && b.type !== 'comet' && b.type !== 'whitedwarf')?.word).toBe(`${it.progress!.percent}% · ${stepWord(it.progress!.step)}`)
  const plain = acme().items.map(({ progress: _progress, ...rest }) => rest)
  expect(cosmosScene({ ...acme(), items: plain }).bodies.find(b => b.card.code === 'T-11')?.word).toBe('Awaiting QA')
})
