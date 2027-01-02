// The board in three pages (T-179): work, usage, settings; and what a press came to, said once and gone once it stands
// otherwise (T-178). Drawn from its own code over a pretended engine (acme.ts). Made-up Acme data only.
import { expect, test } from 'claude-code/testing'

import { setSwitches } from '../docs/demo/acme'
import type { AutoUpdate, Meter, NewVersion, Notice, Setup } from '../types'
import { setAutoUpdate } from '../hooks/autoupdate'
import { MESSAGES, setLang, t } from '../hooks/messages'
import { setPowerSaving } from '../hooks/meter'
import { openChat } from '../hooks/actions'
import { closeNotice, say, unsay } from '../hooks/notice'
import { needRank } from '../hooks/progress'
import { NO_SETUP } from '../hooks/setup'
import { KEY, MINUTE, NOW, PATH, acmeState, agent, every, item, pretend, report, textOf, track } from './acme'
import type { Drawn } from './acme'

const LANGS = ['zh-TW', 'en'] as const
const SURFACES = ['desktop', 'terminal'] as const
const setupAt = (more: Partial<Setup>): Setup => ({ ...NO_SETUP, project: KEY, ...more })
type State = ReturnType<typeof acmeState>
const projectOf = (state: State) => (state.projects as Record<string, { ledger: ReturnType<typeof item>[]; pmId: string | null }>)[KEY]!

// ── The three pages ──

for (const surface of SURFACES)
  test(`each page has its own, and every page the project, its progress and the way to the others (T-179, ${surface})`, async () => {
    setLang('zh-TW')
    const p = pretend()
    const parts = { work: ['asks', `item:${KEY}:10`, 'fold:waiting', 'fold:others'], usage: ['usage', 'usage:five_hour', 'usage:battery', 'shares'], settings: ['settings', 'setup:auto', 'power:switch', 'version:switch', 'web:open', 'setup:remove'] }
    for (const tab of ['work', 'usage', 'settings'] as const) {
      await (await p.pane({ surface })).press(`tab:${tab}`)
      const pane = await p.pane({ surface })
      for (const [page, keys] of Object.entries(parts)) for (const key of keys) expect(`${tab} ${key} ${pane.has(key)}`).toBe(`${tab} ${key} ${page === tab}`)
      expect(pane.words()).toContain('Acme Storefront')
      expect(pane.words('kpi')).toBe('46%完成 6 / 13 項')
      for (const key of ['scope:all', 'tab:work', 'tab:usage', 'tab:settings', 'refresh']) expect(pane.has(key)).toBe(true)
      expect(pane.words('footer')).toContain('剛剛')
    }
  })

test('a page that is not known, and folds that are not a list, are read as at first (T-179)', async () => {
  for (const [paneTab, openFolds] of [[undefined, undefined], ['agents', null], [3, 'waiting'], [null, { waiting: true }]]) {
    const p = pretend({ ...acmeState(), paneTab, openFolds, openRow: 7, isBandOpen: 'yes' })
    const pane = await p.pane()
    expect([pane.has('asks'), pane.has('fold:waiting'), pane.has(`item:${KEY}:12`)]).toEqual([true, true, false])
    await pane.press('fold:waiting')
    expect((await p.pane()).has(`item:${KEY}:12`)).toBe(true)
    expect((await p.band()).words('band:toggle') + String((await p.band()).find('band:toggle')?.props?.label)).toContain(t('band.open'))
  }
})

test('each open item is one row; those not started, and the other chats, stay folded with their count (T-179)', async () => {
  setLang('zh-TW')
  const p = pretend()
  const pane = await p.pane()
  expect(pane.keys('item:')).toEqual([7, 10, 9, 8, 11].map(id => `item:${KEY}:${id}`))
  expect(pane.words(`item:${KEY}:10`)).toBe('修正結帳稅額四捨五入50%驗收沒過・6 分鐘前▸')
  expect(pane.words('fold:waiting')).toContain('還沒開始')
  expect(pane.words('fold:waiting')).toContain('2')
  expect(pane.words('fold:others')).toContain('2 個已結束')
  // What it owes to its row alone is not on the page while the row is closed.
  for (const words of ['補上兩件商品的測試', '4.1', '兩件商品時少一元', 'archive']) expect(pane.words()).not.toContain(words)
  await pane.press('fold:waiting')
  const open = await p.pane()
  expect(open.keys('item:').slice(5)).toEqual([12, 13].map(id => `item:${KEY}:${id}`))
  // One not started has no percent and no bar.
  expect(open.words(`item:${KEY}:12`)).toBe('商品頁的尺寸表還沒開始▸')
  await open.press('fold:others')
  const all = await p.pane()
  for (const id of ['s_old', 's_older']) expect([all.has(`ended:${id}`), all.has(`archive:${id}`)]).toEqual([true, true])
  // No item and no chat is on the page twice.
  const keys = [...all.keys('item:'), ...all.keys('ended:'), ...all.keys('other:')]
  expect(new Set(keys).size).toBe(keys.length)
  expect(all.keys('ended:').some(key => ['s_ask', 's_tax'].some(id => key.endsWith(id)))).toBe(false)
})

test('a row opens to its owner, step, QA, usage and files, and closes the one before it (T-179)', async () => {
  setLang('zh-TW')
  const p = pretend()
  await (await p.pane()).press(`ledger:${KEY}:10`)
  const first = await p.pane()
  const opened = first.words(`open:${KEY}:10`)
  for (const words of ['T-10', '結帳稅額', '▸ 補上兩件商品的測試', '步驟', '兩件商品時少一元']) expect(opened).toContain(words)
  expect(first.has('archive:s_tax')).toBe(true)
  await first.press(`ledger:${KEY}:11`)
  const second = await p.pane()
  expect([second.has(`open:${KEY}:10`), second.has(`open:${KEY}:11`)]).toEqual([false, true])
  expect(second.words(`open:${KEY}:11`)).toContain('41k')
  await second.press(`ledger:${KEY}:11`)
  expect((await p.pane()).has(`open:${KEY}:11`)).toBe(false)
})

for (const [what, text, isSaid] of [
  ['wide capitals', 'WWW MIGRATE THE CHECKOUT TO NEW API', true],
  ['wide small letters', 'mmmmmmmmmm wwwwwwwwww mmmmmmmmmm', true],
  ['ordinary words of the same length', 'migrate the checkout to its new api', false],
] as const)
  test(`a title that may be cut on the desktop for its ${what} is ${isSaid ? 'there in full' : 'not said twice'} once opened (T-183)`, async () => {
    setLang('en')
    const state = acmeState()
    projectOf(state).ledger.find(one => one.id === 10)!.text = text
    state.openRow = `${KEY}:10`
    // It is no wider than the row by its characters, so the row's own words are whole: only the app may cut them, by their pixels.
    const pane = await pretend(state).pane()
    expect(pane.words(`ledger:${KEY}:10`)).toBe(text)
    expect(pane.words(`open:${KEY}:10`).includes(text)).toBe(isSaid)
    // In a terminal each character takes its cells, no more.
    expect((await pretend(state).pane({ surface: 'terminal' })).words(`open:${KEY}:10`)).not.toContain(text)
  })

for (const lang of LANGS)
  test(`the arrow of each row says which work it opens or closes (T-183, ${lang})`, async () => {
    setLang(lang)
    const pane = await pretend({ ...acmeState(), openRow: `${KEY}:10`, openFolds: [`waiting:${KEY}`] }).pane()
    const labels = pane.keys('mark:').map(key => String(pane.find(key)!.props!.label))
    expect(labels.length).toBeGreaterThan(4)
    expect(new Set(labels).size).toBe(labels.length)
    expect(pane.find(`mark:${KEY}:10`)!.props!.label).toBe(lang === 'en' ? 'Hide details of 修正結帳稅額四捨五入' : '收起「修正結帳稅額四捨五入」的詳細')
    expect(pane.find(`mark:${KEY}:11`)!.props!.label).toBe(lang === 'en' ? 'Details of 為商品圖片補上替代文字' : '看「為商品圖片補上替代文字」的詳細')
  })

test('the others that run, wait, failed or have something left are said beside their count (T-179)', async () => {
  setLang('zh-TW')
  const state = acmeState()
  state.agents = [agent('x1', '看退貨規則', null), agent('x2', '問運費', null, { state: 'decide', result: '[waiting_user] 運費\nQUESTION: 運費要含稅嗎？\n- 含稅 :: 數字大一點\n- 不含稅 :: 結帳時再加' }), agent('x3', '找舊圖', null, { state: 'failed' })]
  const pane = await pretend(state).pane()
  // The one that runs is in the list itself (T-286).
  expect(pane.words('work:agent:x1')).toContain(`看退貨規則${t('work.step.started')}`)
  const words = pane.words('fold:others')
  for (const said of [t('work.asking', { n: 1 }), t('work.failed', { n: 1 })]) expect(words).toContain(said)
})

test('all projects: one part for each, set out alike, and no part of setup (T-179)', async () => {
  setLang('zh-TW')
  const state = acmeState()
  const other = '/work/Acme Warehouse'
  const sessions = state.sessions as { list: object[] }
  sessions.list.push({ id: 's_wh', title: '盤點', cwd: other, isRunning: false, lastActivityAt: new Date(NOW - 9 * MINUTE).toISOString(), isPinned: false, hasOpenPr: false })
  const p = pretend(state)
  await (await p.pane()).press('scope:all')
  const pane = await p.pane()
  expect(pane.keys('project:').length).toBe(2)
  expect(pane.keys('section:').length).toBe(2)
  expect(pane.has('scope:project')).toBe(true)
  await pane.press('tab:settings')
  const settings = await p.pane()
  expect([settings.has('setup:remove'), settings.has('setup:auto'), settings.words().includes(t('settings.onlyProject'))]).toEqual([false, true, true])
  await settings.press('tab:usage')
  expect((await p.pane()).words()).toContain(t('usage.onlyProject'))
})

// ── Buttons, as the oldest Claude Code the README names draws them ──

/** The board in a chat of a project that has no PM (T-183). */
const NO_PM = (): State => {
  const state = acmeState()
  projectOf(state).pmId = null

  return { ...state, me: { ...(state.me as object), id: 's_letter', isPm: false } }
}

/** What a Button holds that Claude Code 2.1.328 refuses, with the whole page: anything but words and Text, at any depth. */
const strays = (all: Drawn[]) =>
  all.filter(one => one.type === 'Button').flatMap(button => every(button.children).filter(one => one.type !== 'Text').map(one => `${button.props?.key} holds <${one.type}>`))

for (const surface of ['desktop', 'terminal'] as const)
  test(`no button of the board or the band holds anything but words, whatever is open (T-179, ${surface})`, async () => {
    const set = (more: object) => ({ setup: { ...NO_SETUP, project: KEY, ...more } })
    const cases: [string, State][] = [
      ['work', {}],
      ['work, all open', { openRow: `${KEY}:10`, openFolds: [`waiting:${KEY}`, `others:${KEY}`], confirm: 's_tax' }],
      ['an agent’s work', { openRow: `${KEY}:11` }],
      ['all projects', { scope: 'all' }],
      ['new version', { newVersion: { latest: '1.12.0', current: '1.11.0' }, updateSteps: { copied: 'ask', isCopied: true } }],
      ['usage', { paneTab: 'usage' }],
      ['settings', { paneTab: 'settings', webHelp: true, notice: { tone: 'good', text: 'Acme' } }],
      ['settings, updates asked', { paneTab: 'settings', confirm: 'setup:auto' }],
      ['settings, removal asked', { paneTab: 'settings', confirm: 'setup:remove' }],
      ['first setup', { paneTab: 'settings', ...set({ phase: 'ready', changes: ['CLAUDE.md'] }) }],
      ['failed setup', { paneTab: 'settings', ...set({ phase: 'failed', error: 'offline' }) }],
      ['not a PM', { me: { ...(acmeState().me as object), id: 's_letter', isPm: false } }],
      ['band open', { isBandOpen: true }],
      ['no PM at all', NO_PM()],
    ]
    for (const [name, more] of cases) {
      const p = pretend({ ...acmeState(), ...more })
      const all = [...(await p.pane({ surface })).all, ...(await p.band({ surface })).all]
      expect(all.filter(one => one.type === 'Button').length).toBeGreaterThan(3)
      expect([name, ...strays(all)]).toEqual([name])
      // What is offered only where there is no PM: on the board, and in the band.
      const offers = all.filter(one => one.type === 'Button').map(one => one.props?.key).filter(key => key === 'claim' || key === 'pm:start')
      expect([name, ...offers]).toEqual(name === 'no PM at all' ? [name, 'claim', 'pm:start'] : [name])
    }
  })

// ── What needs the person ──

test('with nothing that needs the person there is no box for it (T-179)', async () => {
  const state = acmeState()
  projectOf(state).ledger = [item(1, '訂單匯出', 'agent:a11')]
  ;(state.sessions as { list: { id: string }[] }).list = (state.sessions as { list: { id: string }[] }).list.filter(one => one.id !== 's_ask')
  const pane = await pretend(state).pane()
  expect(pane.has('asks')).toBe(false)
  expect(pane.words()).not.toContain(t('ask.title'))
})

test('a waiting chat is there with its question, its work and the way to answer (T-179)', async () => {
  setLang('zh-TW')
  const p = pretend()
  const pane = await p.pane()
  expect(pane.words('ask:s_ask')).toBe('舊的優惠券欄位，這次就刪掉，還是先保留？T-07 停用 v1 優惠券欄位')
  await pane.press('reply:s_ask')
  expect(p.w.calls).toEqual([{ server: 'ccd_window', tool: 'open_session_in', args: { session_id: 's_ask', target: 'split' } }])
  expect(p.get('notice') ?? null).toBe(null)
  // Where the app does not open it, where to find it is said; and once it does, that goes.
  p.w.isAppWilling = false
  await (await p.pane()).press('reply:s_ask')
  expect((await p.pane()).words('notice')).toContain('優惠券欄位')
  p.w.isAppWilling = true
  await (await p.pane()).press('reply:s_ask')
  expect((await p.pane()).has('notice')).toBe(false)
})

test('an agent that waits is answered through the PM: its first words are put in the message box (T-179)', async () => {
  setLang('zh-TW')
  const state = acmeState()
  state.agents = [agent('a11', 'T-11 補上圖片替代文字', 11, { state: 'decide', result: '[waiting_user] 圖片\nQUESTION: 裝飾用的圖片也要寫嗎？\n- 要 :: 每張都寫\n- 不用 :: 留空白' })]
  const p = pretend(state)
  const pane = await p.pane()
  expect(pane.words('ask:agent:a11')).toContain('裝飾用的圖片也要寫嗎？')
  await pane.press('reply:agent:a11')
  expect(p.w.fills.length).toBe(1)
  expect(p.w.fills[0]).toContain('補上圖片替代文字')
})

const SETUPS: [string, Partial<Setup>, string][] = [
  ['not set up', { phase: 'ready', changes: ['Acme change'] }, 'ask.setup'],
  ['setup failed', { phase: 'failed', error: 'offline' }, 'ask.setupFailed'],
  ['an update to agree to', { phase: 'ready', upgrade: { from: '1.10.0', to: '1.11.0' }, asks: ['Acme: a file of yours'] }, 'ask.updateAsk'],
  ['an update failed', { phase: 'failed', error: 'init', upgrade: { from: '1.10.0', to: '1.11.0' } }, 'ask.updateFailed'],
]
for (const [name, setup, title] of SETUPS)
  test(`setup, ${name}: one row that leads to the settings page and changes nothing by itself (T-179)`, async () => {
    setLang('zh-TW')
    const p = pretend({ ...acmeState(), setup: setupAt(setup) })
    const pane = await p.pane()
    expect(pane.words('ask:setup')).toContain(t(title as 'ask.setup', { to: '1.11.0' }))
    expect(pane.has('setup:apply')).toBe(false)
    await pane.press('ask:setup-open')
    expect(p.get('setup')).toEqual(setupAt(setup))
    expect((await p.pane()).has('setup')).toBe(true)
  })

test('no 設定 without the list of what would be changed above it, on any page (T-179)', async () => {
  setLang('zh-TW')
  const changes = ['Acme change 1', 'Acme change 2']
  const p = pretend({ ...acmeState(), setup: setupAt({ phase: 'ready', changes }) })
  for (const tab of ['work', 'usage', 'settings']) {
    p.put('paneTab', tab)
    const pane = await p.pane()
    const at = pane.all.findIndex(one => one.props?.key === 'setup:apply')
    expect(`${tab} ${at >= 0}`).toBe(`${tab} ${tab === 'settings'}`)
    if (at >= 0) for (const change of changes) expect(pane.all.slice(0, at).some(one => textOf(one.children).includes(change))).toBe(true)
  }
  // Put off, it can be looked at again from the same page, list and all.
  p.put('setup', setupAt({ phase: 'ready', changes, isHidden: true }))
  const hidden = await p.pane()
  expect([hidden.has('setup:apply'), hidden.has('setup:show')]).toEqual([false, true])
  await hidden.press('setup:show')
  expect((await p.pane()).words('setup')).toContain('Acme change 2')
})

test('held power, a lost push check, a damaged file and a newer version each have their row (T-179)', async () => {
  setLang('zh-TW')
  const state = acmeState()
  const held: Meter = { ...(state.meter as Meter), battery: { percent: 42, isPluggedIn: false }, isSaving: true, isHeld: true }
  Object.assign(state, { meter: held, lostChecks: { [KEY]: { state: 'missing', folder: '.husky' } }, troubles: { [KEY]: { blocked: null, damaged: [{ file: 'acme.json', used: 'acme.json.bak', kept: 'acme.json.damaged', isMods: true }] } }, newVersion: { latest: '1.12.0', current: '1.11.0' } satisfies NewVersion })
  const p = pretend(state)
  const pane = await p.pane()
  for (const key of ['ask:s_ask', 'power:held', 'power:pass', `trouble:${KEY}:push-check`, 'trouble:acme.json.damaged', 'new-version', 'version:hide']) expect(`${key} ${pane.has(key)}`).toBe(`${key} true`)
  // Held power and the damaged file are notices under it, not counted (T-237).
  expect(pane.words('h:asks')).toContain('3')
  expect(pane.words('asks')).not.toContain(t('power.heldTitle'))
  // The steps are read only once asked for.
  expect(pane.has('version:copy-ask')).toBe(false)
  await pane.press('version:how')
  const steps = await p.pane()
  expect([steps.has('version:copy-ask'), steps.has('version:copy-commands')]).toEqual([true, true])
  // The other pages say how many there are, and the usage page why work is held.
  await steps.press('tab:usage')
  const usage = await p.pane()
  expect(usage.words('tab:work')).toContain('3')
  expect(usage.words('usage:held')).toContain(t('power.heldTitle'))
})

for (const lang of LANGS)
  for (const surface of SURFACES)
    test(`while the program is got for the first time, the Work page says so, and that there is nothing to do; it is none of what needs the person (T-183, ${lang}, ${surface})`, async () => {
      setLang(lang)
      const empty = acmeState()
      projectOf(empty).ledger = []
      empty.agents = []
      ;(empty.sessions as { list: { id: string }[] }).list = (empty.sessions as { list: { id: string }[] }).list.filter(one => one.id === 'local_pm')
      const at = async (setup: Partial<Setup>, more: object = {}) => pretend({ ...empty, setup: setupAt(setup), ...more }).pane({ surface })
      const pane = await at({ phase: 'fetching' })
      expect(t('work.preparing')).toMatch(lang === 'en' ? /100 MB.*nothing for you to do/ : /100 MB.*你不用做什麼/)
      expect(pane.words()).toContain(t('work.preparing'))
      expect([pane.has('asks'), pane.words('tab:work')]).toEqual([false, (await at({ phase: 'set' })).words('tab:work')])
      expect(pane.words()).toContain(t('work.empty'))
      const shown = async (setup: Partial<Setup>, more?: object) => (await at(setup, more)).words().includes(t('work.preparing'))
      expect(await shown({ phase: 'fetching', download: { version: '1.11.0', bytes: null } })).toBe(true)
      for (const phase of ['unknown', 'ready', 'applying', 'done', 'set', 'failed', 'removed'] as const) expect([phase, await shown({ phase })]).toEqual([phase, false])
      // An update, another project's, a card the person hid, and the other pages.
      expect([await shown({ phase: 'fetching', upgrade: { from: '1.10.0', to: '1.11.0' } }), await shown({ phase: 'fetching', project: 'acme-other' }), await shown({ phase: 'fetching', isHidden: true }), await shown({ phase: 'fetching' }, { scope: 'all' }), await shown({ phase: 'fetching' }, { paneTab: 'usage' })]).toEqual([false, false, false, false, false])
    })

test('with no PM, being it is offered at the very top (T-179)', async () => {
  const state = acmeState()
  projectOf(state).pmId = null
  state.me = { ...(state.me as object), id: 's_letter', isPm: false }
  const pane = await pretend(state).pane()
  const at = (key: string) => pane.all.findIndex(one => one.props?.key === key)
  expect(at('claim')).toBeGreaterThan(at('tab:settings'))
  expect(at('claim')).toBeLessThan(at('asks'))
  expect((await pretend().pane()).has('claim')).toBe(false)
})

// ── What cannot be read, and what is not there yet ──

for (const surface of SURFACES)
  test(`data that cannot be read is said in red above the pages, on each of them (T-179, ${surface})`, async () => {
    for (const tab of ['work', 'usage', 'settings', 'unknown']) {
      const p = pretend({ ...acmeState(), paneTab: tab, troubles: { [KEY]: { blocked: { why: 'closed', file: 'acme.json', reason: 'EBUSY' }, damaged: [] } } })
      const pane = await p.pane({ surface })
      const box = pane.find(`trouble:${KEY}:blocked`)
      expect(box?.props?.borderColor).toBe('error')
      expect(textOf(box)).toContain('acme.json')
      expect(pane.all.indexOf(box!)).toBeLessThan(pane.all.indexOf(pane.find('tabs')!))
    }
  })

test('a project whose work cannot be read is not said to have none (T-113, T-179)', async () => {
  setLang('zh-TW')
  const p = pretend({ ...acmeState(), projects: {}, troubles: { [KEY]: { blocked: { why: 'damaged', files: ['acme.json'] }, damaged: [] } } })
  const pane = await p.pane()
  const words = pane.words()
  for (const none of ['work.empty', 'work.none', 'pane.noItems'] as const) expect(words).not.toContain(t(none))
  expect(words).toContain(t('work.unread'))
  // Nor is it counted as 0.
  expect(pane.words(`h:doing:${KEY}`)).toBe(t('work.doing'))
  // Nor how much of it is done: no percent, though the chats' own steps would give one.
  const header = pane.words('header')
  expect(header).toContain('—')
  expect(header).not.toMatch(/\d+%/)
})

test('before the chats are read, and where they cannot be, no item is drawn, and the other pages still work (T-179)', async () => {
  setLang('zh-TW')
  for (const sessions of [{ list: [], fetchedAt: 0, error: null }, { list: [], fetchedAt: 0, error: 'the app did not answer' }]) {
    const p = pretend({ ...acmeState(), sessions })
    const pane = await p.pane()
    expect(pane.keys('item:')).toEqual([])
    expect(pane.words()).toContain(sessions.error ?? t('pane.syncing'))
    await pane.press('tab:settings')
    const settings = await p.pane()
    expect(settings.has('power:switch')).toBe(true)
    if (sessions.error) expect(settings.words('unread')).toContain(sessions.error)
  }
})

test('an empty project says so in words (T-179)', async () => {
  setLang('zh-TW')
  const state = acmeState()
  projectOf(state).ledger = []
  Object.assign(state, { agents: [], sessions: { list: [], fetchedAt: NOW, error: null }, tracks: {} })
  const pane = await pretend(state).pane()
  expect(pane.words()).toContain(t('work.empty'))
  expect(pane.words('kpi')).toBe(`—${t('pane.noItems')}`)
  expect([pane.has('asks'), pane.has('fold:waiting')]).toEqual([false, false])
})

// ── Confirming ──

test('automatic updates are turned on only after what they do was read, and off with one press (T-179)', async () => {
  setLang('zh-TW')
  setAutoUpdate(false)
  const p = pretend({ ...acmeState(), paneTab: 'settings' })
  await (await p.pane()).press('setup:auto')
  const asked = await p.pane()
  expect(asked.words('setup-auto-ask')).toContain(t('auto.ask'))
  expect(p.w.store.size).toBe(0)
  await asked.press('setup:auto-no')
  expect((await p.pane()).has('setup-auto-ask')).toBe(false)
  await (await p.pane()).press('setup:auto')
  await (await p.pane()).press('setup:auto-yes')
  const on = await p.pane()
  expect(on.words('notice')).toContain(t('auto.turnedOn'))
  expect(String(on.find('setup:auto')?.props?.label)).toContain(t('settings.on'))
  await on.press('setup:auto')
  const off = await p.pane()
  expect(String(off.find('setup:auto')?.props?.label)).toContain(t('settings.off'))
  expect(off.words('notice')).toContain(t('auto.turnedOff'))
})

test('taking it out of the project is asked once more, at the bottom of the page (T-179)', async () => {
  setLang('zh-TW')
  const p = pretend({ ...acmeState(), paneTab: 'settings' })
  const pane = await p.pane()
  const at = (key: string) => pane.all.findIndex(one => one.props?.key === key)
  for (const key of ['setup:auto', 'power:switch', 'version:switch', 'web:open']) expect(at('setup:remove')).toBeGreaterThan(at(key))
  expect(pane.words()).toContain('v1.11.0')
  await pane.press('setup:remove')
  const asked = await p.pane()
  expect(asked.words()).toContain(t('setup.removeAsk'))
  expect(asked.has('setup:remove-yes')).toBe(true)
  expect((p.get('setup') as Setup).phase).toBe('set')
  await asked.press('setup:remove-no')
  expect((await p.pane()).has('setup:remove-yes')).toBe(false)
})

// ── What a press came to (T-178) ──

const SWITCHES = [
  { key: 'setup:auto', on: ['setup:auto', 'setup:auto-yes'], topic: 'option:autoUpdate' },
  { key: 'power:switch', on: ['power:switch'], topic: 'option:powerSaving' },
  { key: 'version:switch', on: ['version:switch'], topic: 'option:newVersionNotice' },
]
for (const one of SWITCHES)
  test(`${one.key}: that it was not saved goes once it is, whichever way it was saved (T-178)`, async () => {
    setLang('zh-TW')
    const p = pretend({ ...acmeState(), paneTab: 'settings' })
    const label = async () => String((await p.pane()).find(one.key)?.props?.label)
    // Off first, from wherever the test before left it.
    if ((await label()).includes(t('settings.on'))) await (await p.pane()).press(one.key)
    await closeNotice(p.$)
    p.w.isStoreOpen = false
    for (const key of one.on) await (await p.pane()).press(key)
    const failed = await p.pane()
    expect(failed.find('notice')?.props?.borderColor).toBe('error')
    expect((p.get('notice') as Notice).topic).toBe(one.topic)
    expect(await label()).toContain(t('settings.off'))
    p.w.isStoreOpen = true
    for (const key of one.on) await (await p.pane()).press(key)
    const saved = await p.pane()
    expect(await label()).toContain(t('settings.on'))
    expect(saved.find('notice')?.props?.borderColor).toBe('success')
    // Saved by the command instead: options.test.ts, where the engine runs it.
  })

test('what is not resolved stays red whatever else works; one box, the latest first, the others counted (T-178)', async () => {
  setLang('zh-TW')
  const p = pretend()
  const box = async () => (await p.pane()).find('notice')?.props?.borderColor
  const words = async () => (await p.pane()).words('notice')
  await say(p.$, 'option:autoUpdate', 'bad', 'Acme A')
  await say(p.$, 'option:powerSaving', 'good', 'Acme B')
  expect(await box()).toBe('error')
  expect(await words()).toContain('Acme A')
  expect(await words()).toContain('Acme B')
  await say(p.$, 'web', 'bad', 'Acme C')
  expect(await words()).toContain('Acme C')
  expect(await words()).toContain(t('notice.others', { n: 1 }))
  for (const gone of ['Acme A', 'Acme B']) expect(await words()).not.toContain(gone)
  // The same thing failing again is there once.
  await say(p.$, 'web', 'bad', 'Acme D')
  expect(await words()).not.toContain('Acme C')
  expect((p.get('notice') as Notice).others?.length).toBe(1)
  // Closed, the one it only counted is shown; that one resolved, nothing is left.
  await (await p.pane()).press('notice:close')
  expect(await words()).toContain('Acme A')
  await unsay(p.$, 'option:autoUpdate')
  expect((await p.pane()).has('notice')).toBe(false)
})

test('one chat that opens leaves that another did not (T-178)', async () => {
  const p = pretend()
  p.w.isAppWilling = false
  await openChat(p.$, 's_ask', 'Acme one')
  p.w.isAppWilling = true
  await openChat(p.$, 's_other', 'Acme two')
  expect((await p.pane()).words('notice')).toContain('Acme one')
  await openChat(p.$, 's_ask', 'Acme one')
  expect((await p.pane()).has('notice')).toBe(false)
})

test('a success of one thing leaves what another failed at; a notice can be closed on every page (T-178)', async () => {
  const p = pretend()
  await say(p.$, 'web', 'bad', 'Acme: the browser did not open')
  await unsay(p.$, 'option:powerSaving')
  for (const tab of ['work', 'usage', 'settings']) {
    p.put('paneTab', tab)
    const pane = await p.pane()
    expect(pane.words('notice')).toContain('did not open')
    expect(pane.all.indexOf(pane.find('notice')!)).toBeGreaterThan(pane.all.indexOf(pane.find('tabs')!))
    expect(pane.has('notice:close')).toBe(true)
  }
  await (await p.pane()).press('notice:close')
  expect((await p.pane()).has('notice')).toBe(false)
  // One an older mod left has no topic: closed like any other.
  p.put('notice', { tone: 'bad', text: 'old' })
  await (await p.pane()).press('notice:close')
  expect(p.get('notice')).toBe(null)
})

// ── Words ──

for (const lang of LANGS)
  test(`what needs the person comes first, in words, on both surfaces; every step has its word (T-179, ${lang})`, async () => {
    setLang(lang)
    const steps = Object.keys(MESSAGES['zh-TW']).filter(key => key.startsWith('work.step.')).map(key => key.slice('work.step.'.length))
    for (const step of steps) expect([typeof t(`work.step.${step}` as 'work.step.asking'), typeof needRank(step as 'asking')]).toEqual(['string', 'number'])
    expect(steps.length).toBe(16)
    for (const surface of SURFACES) {
      const pane = await pretend().pane({ surface })
      expect(pane.all.indexOf(pane.find('asks')!)).toBeLessThan(pane.all.indexOf(pane.find(`item:${KEY}:7`)!))
      expect(every(pane.tree).some(one => one.type === 'Svg')).toBe(surface === 'desktop')
      // A picture's words are said beside it: nothing is in a picture alone.
      for (const one of pane.all.filter(each => each.type === 'Button')) expect(`${one.props?.key} ${!!(one.props?.label || textOf(one.children))}`).toBe(`${one.props?.key} true`)
    }
  })

test('a chat of its own, asking, has no button to open itself (T-179)', async () => {
  setLang('zh-TW')
  const state = acmeState()
  ;(state.tracks as Record<string, unknown>).local_pm = track('local_pm', 'PM', 1, { ...report('waiting_user', '要發布嗎', 1), ask: '要發布 1.2.0 嗎？' })
  const pane = await pretend(state).pane()
  expect(pane.words('ask:local_pm')).toContain('要發布 1.2.0 嗎？')
  expect(pane.has('reply:local_pm')).toBe(false)
  expect(PATH).toContain('Acme')
})

test('an automatic update at work needs no one; stopped, it does (T-179)', async () => {
  setLang('zh-TW')
  setAutoUpdate(true)
  const base: AutoUpdate = { project: KEY, from: '1.10.0', to: '1.11.0', state: 'waiting', at: NOW, error: null, lines: [], tries: 0, nextAt: 0, bytes: null }
  const upgrade = { from: '1.10.0', to: '1.11.0' }
  for (const [state, doesAsk] of [['waiting', false], ['ask', true], ['failed', true]] as const) {
    const pane = await pretend({ ...acmeState(), setup: setupAt({ phase: 'ready', upgrade }), autoUpdate: { ...base, state } }).pane()
    expect(`${state} ${pane.has('ask:setup')}`).toBe(`${state} ${doesAsk}`)
  }
  setAutoUpdate(false)
})

// ── How a new version is taken up (T-177) ──

for (const lang of LANGS)
  test(`after a setup or an update, the steps: no hurry, quit all of Claude and where, open it again, the same chat (T-177, ${lang})`, async () => {
    const [soon, quit, closing, tray, menu, again, kept] =
      lang === 'en'
        ? [/no hurry.+finished/is, /quit Claude completely/i, /closing the window is not enough/i, /Windows.+system tray.+bottom right/s, /Mac.+menu/s, /open (Claude|it) again.+same chat/is, /still there/]
        : [/不用急.+做完/s, /完全結束 Claude/, /只關視窗不算/, /Windows.+右下角系統匣/s, /Mac.+選單/s, /再打開.+同一個對話/s, /紀錄都還在/]
    const words = MESSAGES[lang]
    for (const key of ['setup.done', 'version.after'] as const) {
      for (const step of [soon, quit, closing, tray, menu, again, kept]) expect(words[key]).toMatch(step!)
      // In their order, each on a line of its own.
      expect(words[key].split('\n').filter(line => /^\d\. /.test(line)).map(line => line[0])).toEqual(['1', '2'])
    }
    // An update that is done asks for nothing, on its card or in its toast (T-285).
    for (const key of ['setup.upgradedText', 'auto.toastDone', 'auto.toastDoneNotes'] as const) for (const step of [quit, closing, again]) expect(words[key]).not.toMatch(step!)
    // What sounded as if closing a window or a new session would do is gone, and so is the place setup had before.
    for (const key of ['setup.done', 'setup.upgraded', 'setup.upgradedText', 'auto.toastDone', 'auto.toastDoneNotes', 'version.after', 'setup.first', 'pane.webHelp', 'auto.toastFailed', 'auto.toastAsk'] as const)
      expect(words[key]).not.toMatch(/reload-plugins|重新開啟才會|新的 Session|new session|reopen them|面板上方|top of (the|this) pane/i)
  })

test('the README’s made-up Settings page has power saving on by itself, as its battery is there (T-181)', async () => {
  await setSwitches()
  for (const lang of LANGS) {
    setLang(lang)
    const words = (await pretend({ ...acmeState(), paneTab: 'settings' }).pane()).words()
    expect([words.includes(t('power.why.auto')), words.includes(t('power.why.none'))]).toEqual([true, false])
  }
  setPowerSaving(undefined)
})
