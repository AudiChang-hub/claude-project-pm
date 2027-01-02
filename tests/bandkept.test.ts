// T-309: the PM's row above the prompt is never lost. A row whose hook throws, or whose tree the engine refuses, is left
// out without a word: here is every agent's state and every odd record drawn, a project as large as a real one beside
// another plugin's row, and what stands there when the creature, or all of it, cannot be drawn.
import { expect, mock } from 'claude-code/testing'

import { MESSAGES, getLang, setLang, t } from '../hooks/messages'
import type { Lang } from '../hooks/messages'
import { KEY, MINUTE, NOW as ACME_NOW, acmeState, agent, item, pretend, textOf } from './acme'
import type { Drawn } from './acme'
import { A_ITEM, BAND_PROPS, DIR, NOW, PANE_PROPS, PROJECT, PROJECT_FILE, SESSIONS, START, TEST_MS, ZH, agentWorld, notice, settlingGit, test, textsOf, track, world } from './pm.shared'
import type { Counts, Files } from './pm.shared'
import { projectKey } from '../hooks/sessions'

const LANGS = ['zh-TW', 'en'] as const
/** What the desktop app takes of one picture, and of the words of all rows together, measured on Claude Code 2.1.358. */
const SVG_MOST = 131_072
const WORDS_MOST = 100_000
/** What an agent that stopped may have said: for the person on a card, or the PM's to handle. */
const ASKS = '[waiting_user] 要哪一種？\nQUESTION: 要哪一種？\n- 甲 :: 照舊\n- 乙 :: 換新'
const STOPPED = { 'asks the person': ASKS, 'asks without a card': '[waiting_user] 要一起改匯入嗎？', blocked: '[blocked] 缺測試帳號', 'says nothing': '' }

const band = ($: any, props: object = {}) => $.ui.mount({ plugin: 'project-pm', surface: 'desktop', component: 'AbovePrompt', props: { ...BAND_PROPS, ...props } } as never)
const mine = (ledger: unknown[], more: object = {}) => JSON.stringify({ key: projectKey(PROJECT), name: 'Acme 商店後台', path: PROJECT, pmId: 'local_pm', isDismissed: false, ledger, nextId: ledger.length + 1, ...more })
const wordsOf = async (ui: any) => (await textsOf(ui)).join('\n')
/** The same of a row the engine drew. */
const hasCreature = async (ui: any): Promise<boolean> => (await ui.findAll({ type: 'Svg' })).some((one: any) => String(one.props.source).includes('class="og'))
const creature = (b: { all: Drawn[] }) => b.all.find(one => one.type === 'Svg' && String(one.props?.source).includes('class="og'))

// ── What took the row away on 2027-01-02 ──

for (const lang of LANGS)
  for (const isBandOpen of [false, true])
    test(`the creature is drawn whatever an agent stopped at (T-309, ${lang}, ${isBandOpen ? 'opened' : 'closed'})`, async () => {
      setLang(lang)
      for (const [name, result] of Object.entries(STOPPED)) {
        const state = { ...acmeState(), isBandOpen, agents: [agent('a11', 'T-11 alt text', 11, { state: 'decide', endedAt: ACME_NOW - MINUTE, result })] }
        const drawn = await pretend(state).band()
        expect(`${name}: ${!!creature(drawn)}`).toBe(`${name}: true`)
        // In the words the board has for it, and it is not said to wait for the person where it does not.
        const alt = String(creature(drawn)!.props!.alt)
        expect(`${name}: ${alt.includes(t(result === ASKS ? 'organism.agent.decide' : 'organism.agent.pm'))}`).toBe(`${name}: true`)
      }
    })

test('an agent that ends with something for the PM leaves the row where it is, drawn by the engine (T-309)', ZH, async ($, on) => {
  const files: Files = new Map()
  const clock = mock.clock(on, { now: NOW })
  agentWorld(on, files, settlingGit(new Set(), {}))
  await $.session.start(START)
  await clock.advance(400)
  setLang('zh-TW')
  for (const reply of ['[blocked] 缺測試帳號', '[waiting_user] 要一起改匯入嗎？']) {
    await $.tool.call({ tool: 'Agent', tool_use_id: reply, description: 'T-11 x', prompt: 'x', subagent_type: 'general-purpose' } as never)
    const id = `a${reply.startsWith('[blocked') ? 1 : 2}`
    await $.prompt.submit({ text: notice(id, reply), isMeta: true } as never)
    const ui = await band($)
    expect(await hasCreature(ui)).toBe(true)
    await ui.unmount()
  }
})

test('every state the creature draws has its words, in both languages', () => {
  const was = getLang()
  const states = ['running', 'verify', 'pm', 'decide', 'failed', 'lost']
  const chats = ['running', 'waiting', 'asking', 'failed', 'ci', 'unreleased', 'open', 'limit', 'done', 'stale', 'handoff']
  for (const lang of LANGS) {
    setLang(lang as Lang)
    const missing = [...states.map(one => `organism.agent.${one}`), ...chats.map(one => `organism.word.${one}`)].filter(key => !(MESSAGES[lang] as Record<string, string>)[key])
    expect(missing).toEqual([])
  }
  setLang(was)
})

// ── A large project, beside another plugin's row ──

const MANY = 1000
const UNDER_WAY = 14
/** A project of 1000 items, 14 under way, 60 releases and 340 agents, as of `now`. */
function large(now: number) {
  const closed = (i: number) => now - (MANY - i) * 60 * MINUTE
  const title = (i: number) => `進行中的工作 with a long Acme title number ${i}，還要再長一點點才像真的`
  const ledger = Array.from({ length: MANY }, (_, i) =>
    i < MANY - UNDER_WAY
      ? item(i + 1, `做完的工作 Acme ${i}`, `agent:d${i}`, { status: 'done', closedAt: closed(i), qa: { result: 'pass', by: 'agent:q', at: closed(i), note: '' } })
      : item(i + 1, title(i), i % 3 ? `agent:b${i}` : 's_tax'),
  )
  const atWork = Array.from({ length: 40 }, (_, i) => agent(`b${MANY - 1 - i}`, `T-${MANY - i} Acme`, MANY - i, i % 4 === 0 ? {} : { state: (['verify', 'decide', 'failed'] as const)[i % 4 - 1]!, endedAt: now - MINUTE, result: '[blocked] 缺測試帳號' }))
  const ended = Array.from({ length: 300 }, (_, i) => agent(`d${i}`, `T-${i + 1} Acme`, i + 1, { state: 'done', endedAt: closed(i) }))

  return { ledger, releases: Array.from({ length: 60 }, (_, i) => ({ tag: `v0.${i}.0`, at: now - (100 - i) * 24 * 60 * MINUTE })), agents: [...atWork, ...ended] }
}

for (const lang of LANGS)
  for (const isBandOpen of [false, true])
    test(`a project of ${MANY} items stays far from what the app takes (T-309, ${lang}, ${isBandOpen ? 'opened' : 'closed'})`, { timeoutMs: TEST_MS * 2 }, async () => {
      setLang(lang)
      const { ledger, releases, agents } = large(ACME_NOW)
      const state = acmeState()
      Object.assign(state.projects[KEY]!, { ledger, releases })
      const drawn = await pretend({ ...state, agents, isBandOpen }).band()
      const pictures = drawn.all.filter(one => one.type === 'Svg').map(one => String(one.props!.source).length)
      const words = drawn.all.reduce((sum, one) => sum + String(one.props?.alt ?? '').length + String(one.props?.label ?? '').length, textOf(drawn.tree).length)
      expect(creature(drawn)).toBeTruthy()
      // Three quarters of the most one picture may have, and a third of what all rows together may.
      expect(Math.max(...pictures)).toBeLessThan(SVG_MOST * 0.75)
      expect(words).toBeLessThan(WORDS_MOST / 3)
      // The board's pictures are bars, whatever the project's size.
      const board = await pretend({ ...state, agents }).pane()
      expect(Math.max(0, ...board.all.filter(one => one.type === 'Svg').map(one => String(one.props!.source).length))).toBeLessThan(5_000)
    })

test('the engine draws a large project\'s row and another plugin\'s, one over the other (T-309)', { ...ZH, timeoutMs: TEST_MS * 2 }, async ($, on) => {
  const { ledger, releases } = large(NOW)
  const files: Files = new Map([[PROJECT_FILE, mine(ledger, { releases })]])
  const clock = mock.clock(on, { now: NOW })
  world(on, 'local_pm', files)
  await $.session.start(START)
  await clock.advance(400)
  const ui = await band($)
  const row = await ui.drawn()
  expect(await hasCreature(ui)).toBe(true)
  const other = { type: 'Text', props: {}, children: ['Acme usage 14%'] }
  // The row as it was handed over, without what only the app can press.
  const still = (one: any): unknown => {
    if (Array.isArray(one)) return one.map(still)
    if (!one || typeof one !== 'object') return one
    const { type, props = {}, children } = one

    return type === 'Svg' ? { type, props } : type === 'Button' ? { type: 'Text', props: {}, children: [props.label ?? ''] } : { type, props, children: still(children ?? []) }
  }
  const both = await $.ui.mount({ plugin: 'project-pm', surface: 'desktop', component: 'AbovePromptList', props: { ...BAND_PROPS, rows: [{ plugin: 'project-pm', tree: still(row) }, { plugin: 'acme-usage', tree: other }] } } as never)
  expect(await hasCreature(both)).toBe(true)
  expect(await wordsOf(both)).toContain('Acme usage 14%')
})

// ── A record with characters no text may hold ──

test('a control character in a title, an item or a question costs that character, not the row (T-309)', ZH, async ($, on) => {
  const odd = 'Acme\u001b[31m 結帳\u0007'
  const files: Files = new Map([
    [PROJECT_FILE, mine([{ ...A_ITEM, text: odd, owner: 'local_ask' }], { name: odd })],
    [`${DIR}/sessions/local_ask.json`, JSON.stringify(track('local_ask', { title: odd, ask: `要刪掉${odd}嗎？` }))],
  ])
  const clock = mock.clock(on, { now: NOW })
  const counts: Counts = { reads: 0, calls: [], sessions: SESSIONS.map(one => (one.sessionId === 'local_ask' ? { ...one, title: odd } : one)) }
  world(on, 'local_pm', files, [], () => null, [], [], counts)
  await $.session.start(START)
  await clock.advance(400)
  const ui = await band($)
  expect(await hasCreature(ui)).toBe(true)
  const picture = (await ui.findAll({ type: 'Svg' }))[0]!
  expect(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/.test(`${picture.props.source}${picture.props.alt}`)).toBe(false)
})

// ── Whatever else goes wrong ──

test('a picture that cannot be drawn leaves all the words of the row, and the reason on the disk (T-309)', async () => {
  setLang('zh-TW')
  const p = pretend({ ...acmeState(), agents: [agent('a11', 'T-11 alt text', 11, { id: null as never })] })
  const drawn = await p.band()
  expect(creature(drawn)).toBe(undefined)
  expect(drawn.has('band:lines')).toBe(true)
  expect(drawn.has('band:toggle')).toBe(true)
  const fault = JSON.parse([...p.w.files].find(([path]) => path.endsWith('/band-fault.json'))![1]) as { part: string; reason: string }
  expect(fault.part).toBe('creature')
  expect(fault.reason.length).toBeGreaterThan(5)
})

test('two faults that take turns are each written once, not at every drawing (T-309)', async () => {
  setLang('zh-TW')
  const broken = [5, undefined].map(id => pretend({ ...acmeState(), agents: [agent('a11', 'T-11 alt text', 11, { id: id as never })] }))
  const written: string[] = []
  for (let i = 0; i < 20; i += 1) {
    const p = broken[i % 2]!
    await p.band()
    for (const [path, text] of p.w.files)
      if (path.endsWith('/band-fault.json')) {
        written.push((JSON.parse(text) as { reason: string }).reason)
        p.w.files.delete(path)
      }
  }
  expect([written.length, new Set(written).size]).toEqual([2, 2])
})

for (const lang of LANGS)
  test(`a row that cannot be drawn at all is words and a button, the board too, and says why on the disk (T-309, ${lang})`, { options: { language: lang } }, async ($, on) => {
    // An owner that is no text: nothing that goes by owners can read this project.
    const files: Files = new Map([[PROJECT_FILE, mine([{ ...A_ITEM, owner: 5 }])]])
    const clock = mock.clock(on, { now: NOW })
    world(on, 'local_pm', files)
    await $.session.start(START)
    await clock.advance(400)
    setLang(lang)
    const ui = await band($)
    expect(await wordsOf(ui)).toContain(t('band.plain'))
    expect(await ui.find({ key: 'band:board' })).toBeTruthy()
    const pane = await $.ui.mount({ plugin: 'project-pm', surface: 'desktop', component: 'Pane', requestId: 'project-pm', props: PANE_PROPS } as never)
    expect(await wordsOf(pane)).toContain(t('pane.plain'))
    expect(JSON.parse(files.get(`${DIR}/band-fault.json`)!).reason).toContain('is not a function')
    // Another chat of the project, or a survey, has no such row.
    expect(await wordsOf(await band($, { hasSurvey: true }))).not.toContain(t('band.plain'))
  })

// ── The states a PM's chat goes through (criterion 4) ──

test('with a question to answer, and with none (T-309)', async () => {
  setLang('zh-TW')
  const asks = await pretend().band()
  expect(!!creature(asks) && asks.has('band:waiting')).toBe(true)
  const state = acmeState()
  state.tracks.s_ask = { ...state.tracks.s_banner, id: 's_ask', title: '優惠券欄位' }
  const none = await pretend(state).band()
  expect(!!creature(none) && !none.has('band:waiting')).toBe(true)
})

test('before the chats were read there are words, and after a reload the creature stands on what was kept (T-309)', async () => {
  setLang('zh-TW')
  const state = acmeState()
  const unread = await pretend({ ...state, sessions: { list: [], fetchedAt: 0, error: null } }).band()
  expect(unread.words()).toContain(t('band.reading'))
  const failed = await pretend({ ...state, sessions: { list: [], fetchedAt: 0, error: 'not connected' } }).band()
  expect(failed.words()).toContain(t('band.unread'))
  expect(failed.has('band:board')).toBe(true)
  const noFile = await pretend({ ...state, projects: {} }).band()
  expect(noFile.words()).toContain(t('band.reading'))
  const kept = await pretend({ ...state, sessions: { ...state.sessions, isOld: true } }).band()
  expect(!!creature(kept)).toBe(true)
})

test('in a dark and a light theme: words in the theme\'s colors, the picture on a ground of its own (T-309)', async () => {
  setLang('zh-TW')
  for (const isBandOpen of [false, true]) {
    const drawn = await pretend({ ...acmeState(), isBandOpen }).band()
    const raw = drawn.all.filter(one => ['Text', 'Button'].includes(String(one.type)) && /^#/.test(String(one.props?.color ?? '')))
    expect(raw.length).toBe(0)
    expect(String(creature(drawn)!.props!.source)).toMatch(/<path d="M14 \.5H[^"]*" fill="#/)
  }
})
