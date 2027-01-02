// Who is at work now, as the PM's band says it (T-286): someone at work is never "nothing being worked on", and work
// nobody does is said with a button that asks the PM to carry on. Made-up Acme data only.
import { expect, test } from 'claude-code/testing'

import { holdAgentsUnsure } from '../hooks/actions'
import { continuePm, forgetContinue } from '../hooks/continue'
import { forgetPmSeen } from '../hooks/band'
import { itemOf } from '../hooks/agents'
import { cellsOf } from '../hooks/bandwords'
import { setLang, t } from '../hooks/messages'
import { minutesText, readDescription } from '../hooks/whodoes'
import type { AgentRecord, LedgerItem, ProjectFile, Session, Track } from '../types'
import { DAY, HOUR, KEY, MINUTE, NOW, PATH, acmeState, agent, item, pretend, track } from './acme'

const LANGS = ['zh-TW', 'en'] as const
const chat = (id: string, minutes: number, isRunning = false): Session => ({ id, title: `Acme ${id}`, cwd: PATH, isRunning, lastActivityAt: new Date(NOW - minutes * MINUTE).toISOString(), isPinned: false, hasOpenPr: false })
type Scene = { ledger?: LedgerItem[]; agents?: AgentRecord[]; chats?: Session[]; tracks?: Record<string, Track>; pm?: Partial<Track>; meter?: object; more?: object }

/** The PM's project with nothing but what a case puts in it; the PM's last turn ended ten minutes ago. */
function scene({ ledger = [item(9, 'Acme shop', null)], agents = [], chats = [], tracks = {}, pm = {}, meter = {}, more = {} }: Scene = {}) {
  forgetContinue()
  forgetPmSeen()
  const state = acmeState()
  const project = (state.projects as Record<string, ProjectFile>)[KEY]!
  const p = pretend({
    ...state,
    projects: { [KEY]: { ...project, ledger } },
    sessions: { list: [chat('local_pm', 10), ...chats], fetchedAt: NOW, error: null },
    tracks: { local_pm: track('local_pm', 'PM', 10, { turnAt: NOW - 10 * MINUTE, ...pm }), ...tracks },
    agents,
    meter: { ...(state.meter as object), limits: [], ...meter },
    ...more,
  })
  const sent: string[] = []
  Object.assign((p.$ as unknown as { prompt: object }).prompt, { submit: async ({ text }: { text: string }) => (sent.push(text), { text }) })
  const draw = async (o: { bodyColumns?: number; isWorking?: boolean } = {}) => {
    const band = await p.band(o as never)

    return { band, lead: band.words('band:lead'), doing: band.words('band:doing'), what: band.words('band:what'), button: band.has('band:continue') }
  }

  return { ...p, sent, draw }
}
const OUT = { limits: [{ kind: 'five_hour', percent: 100, resetsAt: NOW + 2 * HOUR }], limitsAt: NOW }
const HELD = { battery: { percent: 42, isPluggedIn: false }, isSaving: true, isHeld: true }
const two = (n: number) => String(n).padStart(2, '0')

// ── Someone is at work ──

const failed = (id: number, owner: string | null = null) => item(id, `Acme ${id}`, owner, { qa: { result: 'fail', by: 'agent:q', at: NOW - HOUR, note: '' } })
const CASES: [string, Scene, number, string, string][] = [
  ['an owner that redoes what failed', { ledger: [failed(278, 'agent:b')], agents: [agent('b', 'T-278 redo', 278, { startedAt: NOW - 12 * MINUTE })] }, 1, '重修 T-278，做了 12 分鐘', 'Redoing T-278, for 12 minutes'],
  ['one that redoes it and owns nothing yet', { ledger: [failed(278, 'agent:old')], agents: [agent('b', 'T-278 redo', 278, { startedAt: NOW - 12 * MINUTE })] }, 1, '重修 T-278，做了 12 分鐘', 'Redoing T-278, for 12 minutes'],
  ['one QA of two items', { ledger: [item(12, 'a', 's1'), item(13, 'b', 's2')], agents: [agent('q', 'T-12 T-13 QA', 12)] }, 2, '驗收 T-12、T-13，做了 3 分鐘', 'Checking T-12, T-13, for 3 minutes'],
  ['one agent on one item', { agents: [agent('a', 'T-9 shop', 9, { startedAt: NOW - MINUTE })] }, 1, 'T-09，做了 1 分鐘', 'T-09, for 1 minute'],
  ['one without a code', { agents: [agent('a', 'Tidy the Acme pages', null)] }, 1, 'Tidy the Acme pages，做了 3 分鐘', 'Tidy the Acme pages, for 3 minutes'],
  ['one without a code or a name', { agents: [agent('a', '', null)] }, 1, '一件工作，做了 3 分鐘', 'A piece of work, for 3 minutes'],
  ['one without a code that owns an item', { ledger: [item(9, 'shop', 'agent:a')], agents: [agent('a', 'Tidy', null)] }, 1, 'T-09，做了 3 分鐘', 'T-09, for 3 minutes'],
  ['an agent though no item is open', { ledger: [], agents: [agent('a', 'T-9 shop', 9)] }, 1, 'T-09，做了 3 分鐘', 'T-09, for 3 minutes'],
  ['an owner chat that runs', { ledger: [item(9, 'shop', 's1')], chats: [chat('s1', 0, true)], tracks: { s1: track('s1', 'Acme', 30, { turnStartedAt: NOW - 5 * MINUTE }) } }, 1, 'T-09，做了 5 分鐘', 'T-09, for 5 minutes'],
  ['an owner chat that runs, since when is not known', { ledger: [item(9, 'shop', 's1')], chats: [chat('s1', 0, true)] }, 1, 'T-09', 'T-09'],
  ['owner and QA on one item', { ledger: [item(9, 'shop', 's1')], chats: [chat('s1', 0, true)], agents: [agent('q', 'T-9 QA', 9)] }, 1, '驗收 T-09，做了 3 分鐘', 'Checking T-09, for 3 minutes'],
  ['two agents, the newest said', { ledger: [item(9, 'shop'), item(12, 'x')], agents: [agent('a', 'T-12 x', 12, { startedAt: NOW - 2 * MINUTE }), agent('b', 'T-9 shop', 9, { startedAt: NOW - HOUR })] }, 2, 'T-12，做了 2 分鐘', 'T-12, for 2 minutes'],
  ['one set going again counts from then', { agents: [agent('a', 'T-9 shop', 9, { startedAt: NOW - 3 * HOUR, resumedAt: NOW - 4 * MINUTE })] }, 1, 'T-09，做了 4 分鐘', 'T-09, for 4 minutes'],
  ['a clock that went back', { agents: [agent('a', 'T-9 shop', 9, { startedAt: NOW + HOUR })] }, 1, 'T-09', 'T-09'],
  ['many items at once', { ledger: [1, 2, 3, 4, 5].map(i => item(i, 'x')), agents: [agent('q', 'T-1、T-2、T-3、T-4、T-5 QA', 1)] }, 5, '驗收 T-01、T-02、T-03 和另外 2 件，做了 3 分鐘', 'Checking T-01, T-02, T-03 and 2 more, for 3 minutes'],
]
for (const [name, of, n, zh, en] of CASES)
  test(`at work: ${name} (T-286)`, async () => {
    for (const lang of LANGS) {
      setLang(lang)
      const said = await scene(of).draw()
      expect([said.lead, said.doing, said.button]).toEqual([t('band.doing', { n }), lang === 'en' ? en : zh, false])
      // What needs nobody is not said under it.
      expect(said.what).not.toContain(t('band.nothing'))
    }
  })

test('how long it has gone on: under a minute, hours, and nothing where the clock does not say (T-286)', () => {
  setLang('zh-TW')
  expect([minutesText(NOW, NOW), minutesText(NOW - 59_000, NOW), minutesText(NOW - 60 * MINUTE, NOW), minutesText(NOW - 125 * MINUTE, NOW), minutesText(NOW + 1, NOW), minutesText(null, NOW), minutesText(Number.NaN, NOW)]).toEqual([
    '剛開始', '剛開始', '做了 1 小時', '做了 2 小時 5 分鐘', '', '', '',
  ])
})

test('every code a description leads with is read, and itemOf stays as it was (T-286)', () => {
  const of = (text: string) => readDescription(text)
  for (const text of ['T-12 T-13 QA', 'T-12、T-13 QA', 'T-12, T-13 QA', 'T-12/T-13 QA', 'T-12 and T-13 QA', 'T-12 和 T-13 QA', 't-12、 t-13 QA（第二次）', 'T-12、T-13 QA: again']) expect(`${text}: ${JSON.stringify(of(text))}`).toBe(`${text}: {"codes":[12,13],"isQa":true}`)
  expect(of('T-12 QA')).toEqual({ codes: [12], isQa: true })
  expect(of('T-12 T-12 QA')).toEqual({ codes: [12], isQa: true })
  expect(of('T-12 QAX')).toEqual({ codes: [12], isQa: false })
  expect(of('T-12 as T-9 did')).toEqual({ codes: [12], isQa: false })
  expect(of('T-12、T-13 shop')).toEqual({ codes: [12, 13], isQa: false })
  expect(of('Look at T-12')).toEqual({ codes: [], isQa: false })
  expect([itemOf('T-12 T-13 QA'), itemOf('Look at T-12')]).toEqual([12, null])
})

test('a check is read as one wherever its name says so, and work about checks is not (T-286)', () => {
  const kind = (text: string) => `${text}: ${JSON.stringify(readDescription(text))}`
  const is = (text: string, isQa: boolean, codes = [9]) => expect(kind(text)).toBe(`${text}: ${JSON.stringify({ codes, isQa })}`)
  for (const text of [
    'T-9 QA', 'T-9 QA: again', 'QA T-9', 'QA of T-9', 'Independent QA of T-9', 'independent qa for T-9', 'Second QA of T-9', 'A second, independent QA of T-9', 'Run QA on T-9', 'Independent QA: T-9', 'Independent QA (T-9)',
    'T-9 second QA', 'T-9 independent QA', 'T-9 second QA: the cart', 'T-9 2nd QA', 'T-9 final QA (en)', '[T-9] second QA', 'T-9: second QA',
    'T-9 驗收', 'T-9驗收', 'T-9 驗收（第二次）', 'T-9 驗收：購物車', 'T-9 第二次驗收', 'T-9 獨立驗收', 'T-9 驗收第二次', 'T-9 重新驗收', '【T-9】驗收', '驗收 T-9', '驗收T-9', '獨立驗收 T-9', '第二次驗收 T-9', '請驗收 T-9', '驗收：T-9', '驗收 T-9 修正後的畫面',
    // As they were: a QA word right at the code, or at the start, whatever follows it.
    'T-9 QA page', 'QA page for T-9',
  ]) is(text, true)
  for (const text of ['Independent QA of T-9 and T-10', 'T-9, T-10 second QA', '驗收 T-9、T-10', 'T-9 和 T-10 驗收']) is(text, true, [9, 10])
  for (const text of [
    'QA-tool for T-9', 'T-9 QA-tool', 'Independent QA-tool for T-9', 'T-9 second QA page', 'Build a QA page for T-9', 'Fix the QA of T-9', 'Fix what the second QA of T-9 found', 'T-9 fix after the second QA', 'T-9 redo after QA', 'Second QA of T-9 failed: fix', 'Write the second QA report of T-9',
    'T-9 驗收頁面', 'T-9 驗收工具', 'T-9 驗收沒過，重修', 'T-9 修正驗收', '修正驗收 T-9', '修正 T-9 驗收', '驗收工具 T-9', '驗收 T-9 沒過的地方重修', '驗收 T-9 工具', '重修 T-9',
  ]) is(text, false)
})

test('a code that is looked at to be fixed is worked on, one that is only compared with is not (T-286)', () => {
  const codes = (text: string) => `${text}: ${readDescription(text).codes.join()}`
  for (const text of ['Look at T-9 and fix it', 'Look at T-9, then fix it', 'Look at T-9 and correct the cart', 'Take a look at T-9 and repair it', 'look at T-9 & fix', 'Help with T-9']) expect(codes(text)).toBe(`${text}: 9`)
  for (const text of ['Look at T-9 and T-10 and fix both', 'Look at T-9, T-10, then fix them']) expect(codes(text)).toBe(`${text}: 9,10`)
  for (const text of ['Look at T-9', 'Look at T-9 and T-10', 'Look at T-9 to see how the cart was done', 'Look at T-9 and do the same for the cart', 'same as T-9', 'The same as T-9 and fix it', 'like T-9', 'Cart like T-9 and fix it', 'compare with T-9', 'Compare the cart with T-9', 'Compared to T-9', '跟 T-9 一樣']) expect(codes(text)).toBe(`${text}: `)
  // Behind a comma after a comparison stands what it is about; what is looked at is looked at together.
  for (const text of ['After T-9, T-10 cart', 'Since T-9, T-10 fix', 'after T-8 and T-9, T-10 fix', '比照 T-9、T-10 改', '依 T-9，T-10 改']) expect(codes(text)).toBe(`${text}: 10`)
  expect(codes('After T-9, T-10 and T-11 fix')).toBe('After T-9, T-10 and T-11 fix: 10,11')
  for (const text of ['Look at T-9, T-10', 'Look at T-9、T-10 and T-11', 'After T-9 and T-10']) expect(codes(text)).toBe(`${text}: `)
  for (const text of ['Look at T-9 and fix T-10', 'Look at T-9 and do T-10 the same way', 'Compare with T-9, then do T-10']) expect(codes(text)).toBe(`${text}: 10`)
})

test('what waits for the person stays said beside what goes on (T-286)', async () => {
  setLang('zh-TW')
  const said = await pretend().band()
  expect(said.words('band:lead')).toBe('1 件正在做，1 件等你')
  expect(said.words('band:doing')).toBe('T-11，做了 3 分鐘')
  expect(said.words('band:what')).toBe('停用 v1 優惠券欄位：等你回覆')
})

// ── The PM, GitHub, rest and quota ──

for (const lang of LANGS) {
  test(`the PM itself is at work (T-286, ${lang})`, async () => {
    setLang(lang)
    const s = scene()
    expect((await s.draw({ isWorking: true })).lead).toBe(t('band.pm'))
    expect((await s.draw({ isWorking: true })).button).toBe(false)
    // An agent at work says more.
    expect((await scene({ agents: [agent('a', 'T-9 shop', 9)] }).draw({ isWorking: true })).lead).toBe(t('band.doing', { n: 1 }))
    // Its own item is the PM at work too; an idle PM's is nobody's work.
    expect((await scene({ ledger: [item(9, 'shop', 'local_pm')] }).draw({ isWorking: true })).lead).toBe(t('band.pm'))
  })

  test(`GitHub is known to run the tests (T-286, ${lang})`, async () => {
    setLang(lang)
    const waits = { report: { status: 'waiting_ci', summary: 'pushed', commit: 'abc1234' } as never, reportAt: NOW - 5 * MINUTE }
    const s = scene({ ledger: [item(9, 'shop', 's1')], chats: [chat('s1', 5)], tracks: { s1: track('s1', 'Acme', 5, waits) } })
    const said = await s.draw()
    expect([said.lead, said.button]).toEqual([t('band.ci'), false])
  })

  test(`at rest and out of quota it says when it goes on, and has no button (T-286, ${lang})`, async () => {
    setLang(lang)
    const rest = await scene({ meter: HELD }).draw()
    expect([rest.lead, rest.what, rest.button]).toEqual([t('band.asleep'), t('band.asleepUntil', { percent: 42 }), false])
    expect(rest.what).toContain('75%')
    const at = new Date(NOW + 2 * HOUR)
    const out = await scene({ meter: OUT }).draw()
    expect([out.lead, out.button]).toEqual([t('band.idle'), false])
    expect(out.what).toBe(t('band.foodOutUntil', { time: `${two(at.getHours())}:${two(at.getMinutes())}` }))
    // When it resets is not known: not said.
    expect((await scene({ meter: { ...OUT, limits: [{ kind: 'five_hour', percent: 100, resetsAt: null }] } }).draw()).what).toBe(t('band.foodOut'))
    // The week's quota stops it as well.
    const week = await scene({ meter: { ...OUT, limits: [{ kind: 'seven_day', percent: 100, resetsAt: NOW + 2 * DAY }] } }).draw()
    expect([week.lead, week.button]).toEqual([t('band.idle'), false])
    expect(week.what).toContain(`${new Date(NOW + 2 * DAY).getMonth() + 1}/${new Date(NOW + 2 * DAY).getDate()}`)
    // Agents that still run while it rests are said.
    expect((await scene({ meter: HELD, agents: [agent('a', 'T-9 shop', 9)] }).draw()).doing).toContain('T-09')
  })

  // ── Nobody is ──

  test(`nobody does the open work: said, with one press to go on (T-286, ${lang})`, async () => {
    setLang(lang)
    const s = scene({ ledger: [item(9, 'shop'), item(10, 'cart')] })
    const said = await s.draw()
    expect([said.lead, said.what, said.button]).toEqual([t('band.stalled', { n: 2 }), '', true])
    expect(said.band.find('band:continue')!.props!.label).toBe(t('band.continue'))
    await Promise.all([said.band.press('band:continue'), said.band.press('band:continue')])
    await said.band.press('band:continue')
    expect(s.sent).toEqual([t('band.continueText')])
    const after = await s.draw()
    expect([after.button, after.what]).toEqual([false, t('band.continued')])
    // The PM runs, and once it has stopped again with work left, it may be asked again.
    expect((await s.draw({ isWorking: true })).lead).toBe(t('band.pm'))
    s.w.now = NOW + 5 * MINUTE
    s.put('tracks', { local_pm: track('local_pm', 'PM', 0, { turnAt: NOW + 2 * MINUTE }) })
    s.put('meter', { ...(s.get('meter') as object), lookedAt: s.w.now, limitsAt: s.w.now })
    expect((await s.draw()).button).toBe(true)
  })
}

test('a command the PM, or an owner chat, left running is its work, a server left on for hours is not (T-286)', async () => {
  setLang('zh-TW')
  const left = (minutes: number) => ({ background: [{ id: 'b1', label: 'npm test', at: NOW - minutes * MINUTE }] })
  expect((await scene({ pm: left(20) }).draw()).lead).toBe(t('band.pm'))
  expect((await scene({ pm: left(200) }).draw()).lead).toBe(t('band.stalled', { n: 1 }))
  const of = (minutes: number) => ({ ledger: [item(9, 'shop', 's1')], chats: [chat('s1', 10)], tracks: { s1: track('s1', 'Acme', 10, left(minutes)) } })
  expect((await scene(of(20)).draw()).lead).toBe(t('band.doing', { n: 1 }))
  expect((await scene(of(200)).draw()).lead).toBe(t('band.stalled', { n: 1 }))
})

test('the button comes back when the message did not go, and the person is told (T-286)', async () => {
  setLang('zh-TW')
  for (const submit of [async () => Promise.reject(new Error('closed')), async () => ({ drop: 'stopped' })]) {
    const s = scene()
    Object.assign((s.$ as unknown as { prompt: object }).prompt, { submit })
    await (await s.draw()).band.press('band:continue')
    expect((await s.draw()).button).toBe(true)
    expect(s.w.toasts).toEqual([t('band.continueFailed')])
  }
})

test('a button drawn before the PM started, rested or ran out of quota sends nothing (T-286)', async () => {
  setLang('zh-TW')
  for (const change of [
    (s: ReturnType<typeof scene>) => s.put('tracks', { local_pm: track('local_pm', 'PM', 10, { turnStartedAt: NOW - 1000 }) }),
    // … by what this process heard of its turns, before its record says it.
    (s: ReturnType<typeof scene>) => s.put('turnNow', { id: 'one', isOn: true }),
    (s: ReturnType<typeof scene>) => s.put('meter', { ...(s.get('meter') as object), ...HELD }),
    (s: ReturnType<typeof scene>) => s.put('meter', { ...(s.get('meter') as object), ...OUT }),
  ]) {
    const s = scene()
    const { band } = await s.draw()
    change(s)
    await band.press('band:continue')
    expect(s.sent).toEqual([])
  }
})

test('work that waits for the person, or none that is open, is as it was (T-286)', async () => {
  setLang('zh-TW')
  const none = await scene({ ledger: [] }).draw()
  expect([none.lead, none.what, none.button]).toEqual([t('band.idle'), t('band.nothing'), false])
  const asks = { ledger: [item(9, 'shop', 's1')], chats: [chat('s1', 5)], tracks: { s1: track('s1', 'Acme', 5, { ask: 'Acme?' }) } }
  const said = await scene(asks).draw()
  expect([said.lead, said.button]).toEqual([t('band.idle') + t('band.joiner') + t('band.waiting', { n: 1 }), false])
  // A new version waits too, yet it holds no work up.
  const newer = await scene({ more: { newVersion: { latest: '1.12.0', current: '1.11.0' } } }).draw()
  expect([newer.lead, newer.button]).toEqual([t('band.stalled', { n: 1 }) + t('band.joiner') + t('band.waiting', { n: 1 }), true])
  // What failed is still named.
  expect((await scene({ ledger: [failed(9, 'agent:x')] }).draw()).what).toContain(t('work.step.qaFailed'))
})

test('between one turn and the next it does not say that nobody is at work (T-286)', async () => {
  setLang('zh-TW')
  // By the PM's own record …
  for (const [ago, lead] of [[0, 'band.pm'], [59_000, 'band.pm'], [61_000, 'band.stalled']] as const) expect(`${ago} ${(await scene({ pm: { turnAt: NOW - ago } }).draw()).lead}`).toBe(`${ago} ${t(lead, { n: 1 })}`)
  // … by a turn the band saw while the record does not say it yet …
  const s = scene()
  await s.draw({ isWorking: true })
  s.w.now = NOW + 20_000
  expect((await s.draw()).lead).toBe(t('band.pm'))
  s.w.now = NOW + 61_000
  expect((await s.draw()).lead).toBe(t('band.stalled', { n: 1 }))
  // … and by an agent, or an owner chat, that has just ended.
  expect((await scene({ agents: [agent('a', 'T-9 shop', 9, { state: 'done', endedAt: NOW - 5_000 })] }).draw()).button).toBe(false)
  expect((await scene({ ledger: [item(9, 'shop', 's1')], chats: [chat('s1', 0)], tracks: { s1: track('s1', 'Acme', 0, { turnAt: NOW - 5_000 }) } }).draw()).button).toBe(false)
  // A clock that went back holds nothing.
  expect((await scene({ pm: { turnAt: NOW + HOUR } }).draw()).button).toBe(true)
  // A turn its process never ended is not one that runs, where the app says that none does.
  expect((await scene({ pm: { turnStartedAt: NOW - 2 * HOUR } }).draw()).lead).toBe(t('band.stalled', { n: 1 }))
})

test('after a restart an agent still written as running is not at work until that was looked at (T-286)', async () => {
  setLang('zh-TW')
  const s = scene({ ledger: [item(9, 'shop', 'agent:a')], agents: [agent('a', 'T-9 shop', 9)], more: { isAgentsUnsure: true } })
  const said = await s.draw()
  expect([said.lead, said.doing, said.button]).toEqual([t('band.unsure'), '', false])
  s.put('isAgentsUnsure', false)
  expect((await s.draw()).lead).toBe(t('band.doing', { n: 1 }))
  // Lost: nobody does it, and the PM may be asked.
  s.put('agents', [agent('a', 'T-9 shop', 9, { state: 'lost', endedAt: NOW - 2 * MINUTE })])
  const lost = await s.draw()
  expect([lost.lead, lost.button]).toEqual([t('band.stalled', { n: 1 }), true])
})

for (const lang of LANGS)
  test(`in a narrow band what matters is not cut (T-286, ${lang})`, async () => {
    setLang(lang)
    const long = 'Tidy every page of the Acme shop and the warehouse behind it 整理所有的頁面和後面的倉庫'
    const said = await scene({ agents: [agent('a', long, null)] }).draw({ bodyColumns: 42 })
    expect(said.doing).toContain('…')
    expect(said.doing.endsWith(t('band.for', { time: minutesText(NOW - 3 * MINUTE, NOW) }))).toBe(true)
    const stalled = await scene().draw({ bodyColumns: 42 })
    expect(stalled.lead).toBe(t('band.stalled', { n: 1 }))
    expect(stalled.button).toBe(true)
    expect(JSON.stringify(stalled.band.find('band:lines'))).not.toContain('truncate')
    // Wide, only the name may be cut; how long it has gone on never is.
    const wide = (await scene({ agents: [agent('a', long, null)] }).draw()).band
    expect(wide.find('band:doing:what')!.props!.flexShrink).toBe(0)
    expect(cellsOf(t('band.continue'))).toBeLessThanOrEqual(20)
  })

test('the terminal is as it was (T-286)', async () => {
  const band = await scene().band({ surface: 'terminal' })
  expect(band.has('band:continue')).toBe(false)
})

test('what is not known of the agents is not said of the chats, nor the other way round (T-286)', async () => {
  setLang('zh-TW')
  const ran = { list: [chat('local_pm', 10), chat('s1', 1, true)], fetchedAt: NOW, error: null, isOld: true }
  const of = (o: Scene) => scene(o).draw().then(said => [said.lead, said.button])
  const [nine, ten] = [item(9, 'shop', 's1'), item(10, 'cart', null)]
  // The agents are not known, a chat is at work; the chats are not known, an agent is.
  expect(await of({ ledger: [nine, ten], chats: [chat('s1', 0, true)], agents: [agent('a', 'T-10 cart', 10)], more: { isAgentsUnsure: true } })).toEqual([t('band.doing', { n: 1 }), false])
  expect(await of({ ledger: [nine, ten], agents: [agent('a', 'T-10 cart', 10)], more: { sessions: ran } })).toEqual([t('band.doing', { n: 1 }), false])
  // Nothing known to be at work, and either, or both, not known.
  for (const more of [{ isAgentsUnsure: true }, { sessions: ran }, { sessions: ran, isAgentsUnsure: true }]) expect(await of({ ledger: [nine, ten], more })).toEqual([t('band.unsure'), false])
  // An error is an answer: what is known is gone by.
  expect(await of({ ledger: [nine, ten], more: { sessions: { ...ran, error: 'Acme' } } })).toEqual([t('band.stalled', { n: 2 }), true])
})

test('only a process that starts anew holds the records for unsure, not a reload (T-286)', async () => {
  const fresh = scene()
  await holdAgentsUnsure(fresh.$, true)
  expect(fresh.get('isAgentsUnsure')).toBe(true)
  await holdAgentsUnsure(fresh.$, false)
  expect(fresh.get('isAgentsUnsure')).toBe(false)
  const reloaded = scene({ agents: [agent('a', 'T-9 shop', 9)] })
  await holdAgentsUnsure(reloaded.$, true)
  expect(reloaded.get('isAgentsUnsure') ?? false).toBe(false)
})

test('from another chat the message goes to the PM\'s (T-286)', async () => {
  setLang('zh-TW')
  const s = scene()
  const sent: unknown[] = []
  Object.assign((s.$ as unknown as { session: object }).session, { send: async (one: unknown) => (sent.push(one), { isDelivered: true }) })
  s.put('me', { ...(s.get('me') as object), id: 's_other', isPm: false })
  await continuePm(s.$)
  await continuePm(s.$)
  expect([sent, s.sent]).toEqual([[{ to: 'local_pm', text: t('band.continueText') }], []])
})

// ── The picture agrees with the words ──

const drawn = async (of: Scene, o: { isWorking?: boolean } = {}) => {
  const s = scene(of)
  const { band, lead } = await s.draw(o)
  const { source, alt } = band.all.find(one => String(one.props?.source).includes('class="og'))!.props as { source: string; alt: string }
  await band.press('band:toggle')
  const mood = (await s.draw(o)).band.words('band:mood')

  return { lead, alt, mood, hasZ: source.includes('class="og-zz"'), isResting: source.includes('data-part="asleep"') }
}
const CI_WAITS: Scene = { ledger: [item(9, 'shop', 's1')], chats: [chat('s1', 5)], tracks: { s1: track('s1', 'Acme', 5, { report: { status: 'waiting_ci', summary: 'pushed', commit: 'abc1234' } as never, reportAt: NOW - 5 * MINUTE }) } }
const AWAKE: [string, Scene, boolean?][] = [
  ['the PM is at work', {}, true],
  ['the PM stopped a moment ago', { pm: { turnAt: NOW - 5_000 } }],
  ['the tests on GitHub are waited for', CI_WAITS],
  ['a QA agent alone', { agents: [agent('q', 'T-9 QA', 9)] }],
  ['a redo agent alone', { ledger: [failed(278, 'agent:b')], agents: [agent('b', 'T-278 redo', 278)] }],
  ['a command left running', { pm: { background: [{ id: 'b1', label: 'npm test', at: NOW - MINUTE }] } }],
  ['the PM at work with the quota used up', { meter: OUT }, true],
]
for (const lang of LANGS) {
  test(`somebody at work: the creature does not sleep (T-286, ${lang})`, async () => {
    setLang(lang)
    for (const [name, of, isWorking] of AWAKE) {
      const said = await drawn(of, { isWorking })
      expect(`${name}: ${said.hasZ} ${said.mood.includes(t('band.mood.sleepy'))} ${said.alt.includes(t('organism.mood.sleepy'))}`).toBe(`${name}: false false false`)
    }
  })

  test(`nobody at work, or rest, or no quota: it sleeps as before (T-286, ${lang})`, async () => {
    setLang(lang)
    for (const [name, of] of [['nobody', {}], ['quota used up', { meter: OUT }], ['quota used up a moment ago', { meter: OUT, pm: { turnAt: NOW - 5_000 } }]] as [string, Scene][]) {
      const said = await drawn(of)
      expect(`${name}: ${said.hasZ} ${said.mood.includes(t('band.mood.sleepy'))}`).toBe(`${name}: true true`)
    }
    for (const isWorking of [false, true]) {
      const rest = await drawn({ meter: HELD }, { isWorking })
      expect([rest.isResting, rest.lead]).toEqual([true, t('band.asleep')])
    }
  })
}

// ── One waits for the person, others lie idle ──

const ASKS: Scene = { ledger: [item(9, 'Acme shop', 's1'), item(10, 'cart'), item(11, 'list')], chats: [chat('s1', 5)], tracks: { s1: track('s1', 'Acme', 5, { ask: 'Acme?' }) } }
const waiting = () => t('band.joiner') + t('band.waiting', { n: 1 })

for (const lang of LANGS)
  test(`one waits for the person and nobody does the rest: said, with the button (T-286, ${lang})`, async () => {
    setLang(lang)
    const s = scene(ASKS)
    const said = await s.draw()
    expect([said.lead, said.button]).toEqual([t('band.stalled', { n: 2 }) + waiting(), true])
    expect(said.what).toContain(t('work.step.asking'))
    await said.band.press('band:continue')
    expect(s.sent).toEqual([t('band.continueText')])
    const after = await s.draw()
    expect([after.button, after.doing, after.what]).toEqual([false, t('band.continued'), said.what])
    // A question from a chat that holds no item leaves every open item without anyone.
    const other = await scene({ ledger: [item(10, 'cart')], chats: [chat('s2', 5)], tracks: { s2: track('s2', 'Acme', 5, { ask: 'Acme?' }) } }).draw()
    expect([other.lead, other.button]).toEqual([t('band.stalled', { n: 1 }) + waiting(), true])
    // Between two turns it is the PM's; out of quota, or resting, as it was.
    expect((await scene({ ...ASKS, pm: { turnAt: NOW - 5_000 } }).draw()).lead).toBe(t('band.pm') + waiting())
    const out = await scene({ ...ASKS, meter: OUT }).draw()
    expect([out.lead, out.button]).toEqual([t('band.idle') + waiting(), false])
    const rest = await scene({ ...ASKS, meter: HELD }).draw()
    expect([rest.lead, rest.button]).toEqual([t('band.asleep') + waiting(), false])
  })
