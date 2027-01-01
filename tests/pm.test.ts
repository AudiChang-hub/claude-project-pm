import { expect, mock, test as kitTest } from 'claude-code/testing'
import type { TestBody, TestOptions } from 'claude-code/testing'
import type { On } from 'claude-code'

import { ago, HELD_MS, QUOTE, applyPlan, betterCi, boardText, cardSummary, caveatOf, closeTimeOf, closedAt, finishedTasks, ledgerRow, ledgerText, ciTarget, ciTargets, ciVerdict, declaredOf, heldStatusOf, isCiPending, isDeliveredAgent, isDeliveredStatus, isErrorReply, isPushedContent, keyFile, keyStateOf, kpiOf, leftOf, ownCommitOf, parseLastWord, projectKey, reportOf, reportWords, limitOf, statusOf, statusText, undeliveredOf, usageLimitOf } from '../hooks/sessions'
import type { Status } from '../hooks/sessions'
import { WORDS_PER_ROUND, closesBoard, forgetReads } from '../hooks/actions'
import { promptAfter } from '../hooks/guidelines'
import { isQaDescription, openBreakdown, qaAttention, qaBlocker, qaBrief, qaShown, qaUpdate } from '../hooks/qa'
import { READ_ONLY_TYPES, agentToMark, commitOfLine, firstLine, isSettledAgent, itemOf, markedAgents, markersOf, noticesOf, settledAgentState, settledAgents, stateOf, withMark } from '../hooks/agents'
import { MESSAGES, getLang, placeholders, resolveLang, setLang, t } from '../hooks/messages'
import type { Lang, MessageKey } from '../hooks/messages'
import { installOf, isReplaced } from '../hooks/update'
import { stepWord } from '../hooks/progress'
import { boardAddressOf, coreProgramOf, isPlainProgram } from '../hooks/webboard'
import { MAX_PROGRAM_BYTES, assetFor, curlFailure, installedCoreVersion, isGithubUrl, isOlderVersion, isProjectSetUp, jsonOf, sumFor } from '../hooks/setup'
import { Sha256, fromBase64 } from '../hooks/sha256'
import { contextLine, contextOf, effectiveTokens, handoverMarker, idleText, parseThresholds, shouldCompact, thresholdsOf, tokensText, wakeCost, withAutoCompact, withoutAutoCompact } from '../hooks/context'
import { agentBody, bodyKey } from '../hooks/galaxy'

const NOW = Date.parse('2026-10-17T12:00:00.000Z')
/** The tests that read the mod's words read them in Traditional Chinese, whatever the machine's language. */
const ZH = { options: { language: 'zh-TW' } } as const

/**
 * How long a test here may run unless it says otherwise (T-89): 15 s, not the kit's 5 s. Not a hang: the engine
 * loads the whole hooks module again for each test (about 0.25 s on a quiet machine, up to 2.3 s on a busy one),
 * and a PM polls every 30 s, so a test that moves the clock half an hour runs some fifty full rounds. Both are CPU
 * work that a machine running other checks beside these slows down several times over.
 */
const TEST_MS = 15_000
const test = (name: string, ...rest: readonly [TestBody] | readonly [TestOptions, TestBody]) =>
  rest.length === 1 ? kitTest(name, { timeoutMs: TEST_MS }, rest[0]) : kitTest(name, { timeoutMs: TEST_MS, ...rest[0] }, rest[1])
const PROJECT = 'C:\\Users\\dev\\Projects\\Acme 商店後台'
const DIR = 'C:/home/.claude/project-pm'
const PROJECT_FILE = `${DIR}/projects/${keyFile(projectKey(PROJECT))}.json`

const SESSIONS = [
  { sessionId: 'local_open', title: '商品列表頁', cwd: PROJECT, isArchived: false, isRunning: false, lastActivityAt: '2026-10-17T11:50:00.000Z' },
  { sessionId: 'local_ask', title: '移除舊版優惠欄位', cwd: `${PROJECT}\\.claude\\worktrees\\x`, isArchived: false, isRunning: false, lastActivityAt: '2026-10-17T11:40:00.000Z' },
  { sessionId: 'local_run', title: '金流對帳', cwd: PROJECT, isArchived: false, isRunning: true, lastActivityAt: '2026-10-17T11:59:00.000Z' },
  { sessionId: 'local_other', title: '別的專案', cwd: 'C:\\Users\\dev\\Projects\\Weather app', isArchived: false, isRunning: false, lastActivityAt: '2026-10-17T10:00:00.000Z' },
]

const track = (id: string, extra: object) => ({
  id,
  title: id,
  cwd: PROJECT,
  plan: [],
  recap: null,
  ask: null,
  lastPrompt: '',
  lastAnswer: '',
  turnAt: NOW - 600000,
  planAt: NOW - 600000,
  ...extra,
})

type Files = Map<string, string>
type Pane = { id: string; title: string; isShown: boolean; isFocused: boolean; isPlaced: boolean }
/** What the mod asked of the disk and the app: files read and written, the app's tools called; `isAppAway` while a resumed session has no app tools yet. */
type Counts = { reads: number; calls: string[]; writes?: string[]; isAppAway?: boolean; env?: Record<string, string>; core?: (tool: string, args: Record<string, unknown>) => { text: string; isError: boolean }; sessions?: typeof SESSIONS; read?: (e: { path: string; as?: string; offset?: number; length?: number }) => unknown }

/** The test host spells paths its own way: compare them by what follows the data folder. */
// On Linux a Windows path is not absolute, so the host puts the working folder before it: the drive starts the path.
const norm = (path: string) => path.replace(/\\/g, '/').replace(/^.*\/\.claude\/project-pm/, DIR).replace(/^.+\/(?=[a-z]:\/)/i, '')

/** What a host command answers: null for a command that is not there (no gh, no repository). */
type Host = (argv: readonly string[], cwd: string | undefined) => { exitCode: number; stdout: string } | null

/** The desktop app, the disk and the host's commands, from memory: `self` is this session's id. */
function world(on: On, self: string, files: Files, archived: string[] = [], host: Host = () => null, tools: string[] = [], panes: Pane[] = [], counts: Counts = { reads: 0, calls: [] }) {
  let list = [...(counts.sessions ?? SESSIONS)]
  on('process.run', ($, e) => {
    const out = host(e.argv, e.init?.cwd)
    if (!out) throw new Error(`${e.argv[0]}: command not found`)

    return { value: { ...out, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  mock.env(on, { USERPROFILE: 'C:\\home', ...counts.env })
  on('session.start', ($, e) => ({ cwd: e.cwd }))
  on('session.cwd', () => ({ value: PROJECT }))
  on('session.id', () => ({ value: `transcript-${self}` }))
  on('command.register', ($, e) => ({ value: { command: e.name } }))
  // `tools` holds what the engine has registered now: a test empties it where the engine drops them.
  on('tool.register', ($, e) => {
    tools.push(e.name)

    return { value: { tool: `mcp__project-pm__${e.name}` } }
  })
  on('tool.list', () => ({ value: tools.map(name => ({ name: `mcp__project-pm__${name}`, description: name, mcp: true })) }))
  // The engine's panes: a test empties `panes` where the engine drops them (a new process, an unload).
  on('ui.open', ($, e) => {
    const open = panes.find(pane => pane.id === e.id)
    if (open) open.isPlaced = true
    else panes.push({ id: e.id, title: e.title ?? e.id, isShown: true, isFocused: false, isPlaced: true })

    return { value: { isPlaced: true } }
  })
  on('ui.panes', () => ({ value: [...panes] }))
  on('ui.close', ($, e) => {
    const at = panes.findIndex(pane => pane.id === e.id)
    if (at >= 0) panes.splice(at, 1)

    return { value: undefined }
  })
  on('fs.exists', ($, e) => ({ value: files.has(norm(e.path)) || [...files.keys()].some(k => k.startsWith(`${norm(e.path)}/`)) }))
  on('fs.read', ($, e) => {
    // A test's own answer first (a file's bytes, the mod's manifest): undefined leaves it to the files.
    const own = counts.read?.(e)
    if (own !== undefined) return { value: own as string }
    counts.reads += 1
    const text = files.get(norm(e.path))
    if (text === undefined) throw new Error(`ENOENT ${e.path}`)

    return { value: text }
  })
  on('fs.write', ($, e) => {
    counts.writes?.push(norm(e.path))
    files.set(norm(e.path), e.text)

    return { value: undefined }
  })
  on('fs.list', ($, e) => {
    const dir = norm(e.path)

    return {
      value: [...files.keys()]
        .filter(k => k.startsWith(`${dir}/`) && !k.slice(dir.length + 1).includes('/'))
        .map(k => ({ name: k.slice(dir.length + 1), kind: 'file' as const, size: 1, mtimeMs: files.get(k)!.length, isLink: false })),
    }
  })
  on('mcp.call', ($, e) => {
    // The core's own MCP server (E2): there only when a test stands one in.
    if (e.server === 'project-pm') {
      const answer = counts.core?.(e.tool, e.args ?? {}) ?? { text: 'not connected', isError: true }

      return { value: { content: [{ type: 'text' as const, text: answer.text }], isError: answer.isError } }
    }
    counts.calls.push(e.tool)
    if (counts.isAppAway) return { value: { content: [{ type: 'text' as const, text: 'not connected' }], isError: true } }
    const text = (t: string) => ({ value: { content: [{ type: 'text' as const, text: t }], isError: false } })
    if (e.tool === 'get_session') return text(JSON.stringify({ sessionId: self, title: '我', cwd: PROJECT }))
    if (e.tool === 'list_sessions') return text(JSON.stringify(list))
    if (e.tool === 'list_events') return text('[assistant] 已修好。\n[result] done (success), 1 turns')
    if (e.tool === 'archive_session') {
      archived.push(String(e.args?.session_id))
      list = list.filter(s => s.sessionId !== e.args?.session_id)

      return text('Archived.')
    }

    return { value: { content: [{ type: 'text' as const, text: 'unknown' }], isError: true } }
  })
}

const START = { cwd: PROJECT, surface: 'desktop', isInteractive: true } as const
/** The band above the prompt as the desktop app asks for it, in a conversation column of 118 cells (T-88). */
const BAND_PROPS = { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 12, bodyColumns: 118, scroll: { offset: 0, bodyRows: 11 } }

type Mounted = Awaited<ReturnType<Parameters<TestBody>[0]['ui']['mount']>>
const textsOf = async (ui: Mounted) => (await ui.findAll({ type: 'Text' })).map(one => String(one.text ?? ''))
/** Every key drawn, in order. */
const keysOf = (one: unknown): string[] => {
  if (Array.isArray(one)) return one.flatMap(keysOf)
  if (!one || typeof one !== 'object') return []
  const { props, children } = one as { props?: { key?: unknown }; children?: unknown }

  return [...(typeof props?.key === 'string' ? [props.key] : []), ...keysOf(children)]
}
/**
 * All that the board says (T-179), which was one long page before: the texts of its three pages with the folded lists
 * open and each row opened in turn; and what each work item's row says once open. It is left on its first page, closed.
 */
async function wholeBoard(ui: Mounted): Promise<{ texts: string[]; all: string; rows: string[] }> {
  const texts: string[] = []
  const rows: string[] = []
  for (const tab of ['settings', 'usage', 'work']) {
    await ui.press({ key: `tab:${tab}` })
    texts.push(...(await textsOf(ui)))
  }
  const folds = keysOf(await ui.drawn()).filter(key => key.startsWith('fold:'))
  for (const key of folds) await ui.press({ key })
  texts.push(...(await textsOf(ui)))
  for (const key of keysOf(await ui.drawn()).filter(one => /^(ledger|row):/.test(one))) {
    await ui.press({ key })
    texts.push(...(await textsOf(ui)))
    if (key.startsWith('ledger:')) rows.push(String((await ui.find({ key: key.replace('ledger:', 'item:') }))?.text ?? ''))
    await ui.press({ key })
  }
  for (const key of folds) await ui.press({ key })

  return { texts, all: texts.join('\n'), rows }
}
/** How many of the open work items' rows say this. */
const howMany = (rows: string[], what: string) => rows.filter(row => row.includes(what)).length

test('a session keeps its own task list and recap on disk', ZH, async ($, on) => {
  const files: Files = new Map()
  mock.clock(on, { now: NOW })
  world(on, 'local_me', files)
  on('tool.call', { tool: 'mcp__ccd_turn__update_plan' }, () => ({ result: 'ok' }))
  on('tool.call', { tool: 'mcp__ccd_turn__wrap_up' }, () => ({ result: 'ok' }))
  await $.session.start(START)

  await $.tool.call({ tool: 'mcp__ccd_turn__update_plan', items: [{ content: '讀程式', status: 'in_progress' }, { content: '改欄位', status: 'pending' }, { content: '測試', status: 'pending' }] } as never)
  await $.tool.call({ tool: 'mcp__ccd_turn__update_plan', advance: true } as never)
  const mid = JSON.parse(files.get(`${DIR}/sessions/local_me.json`)!)
  expect(mid.plan.map((s: { status: string }) => s.status)).toEqual(['completed', 'in_progress', 'pending'])

  await $.tool.call({ tool: 'mcp__ccd_turn__wrap_up', recap: '欄位已移除，還沒部署。', ask: '要部署嗎？' } as never)
  const end = JSON.parse(files.get(`${DIR}/sessions/local_me.json`)!)
  expect(end.recap).toBe('欄位已移除，還沒部署。')
  expect(end.ask).toBe('要部署嗎？')
  expect(end.plan.every((s: { status: string }) => s.status === 'completed')).toBe(true)
})

test('the PM board puts what is left first, and the ledger tracks what was asked', ZH, async ($, on) => {
  const files: Files = new Map()
  files.set(PROJECT_FILE, JSON.stringify({ key: projectKey(PROJECT), name: 'Acme 商店後台', path: PROJECT, pmId: 'local_pm', isDismissed: false, ledger: [], nextId: 1 }))
  files.set(`${DIR}/sessions/local_open.json`, JSON.stringify(track('local_open', { plan: [{ content: '畫表格', status: 'completed' }, { content: '加篩選', status: 'pending' }] })))
  files.set(`${DIR}/sessions/local_ask.json`, JSON.stringify(track('local_ask', { ask: '要一起發 2.3.1 嗎？' })))
  mock.clock(on, { now: NOW })
  world(on, 'local_pm', files)
  await $.session.start(START)

  const shown = await $.tool.call({ tool: 'mcp__project-pm__board' } as never)
  const text = String((shown as { result?: unknown }).result)
  expect(text).toMatch(/## 需要處理/)
  expect(text).toMatch(/\[中斷・未完成\] 「商品列表頁」\(local_open\) 已停止，任務清單仍有 1 項未完成：加篩選/)
  expect(text).toMatch(/\[待回覆\] 「移除舊版優惠欄位」\(local_ask\) 等待使用者決策：要一起發 2.3.1 嗎？/)
  // Another project's session stays off this project's board.
  expect(text).not.toMatch(/別的專案/)

  await $.tool.call({ tool: 'mcp__project-pm__ledger', action: 'add', text: '列表頁加匯出 CSV' } as never)
  const after = String(((await $.tool.call({ tool: 'mcp__project-pm__board' } as never)) as { result?: unknown }).result)
  expect(after).toMatch(/工作項目 T-01「列表頁加匯出 CSV」尚未指派負責 Session/)

  await $.tool.call({ tool: 'mcp__project-pm__ledger', action: 'update', id: 1, owner: 'local_open' } as never)
  const assigned = String(((await $.tool.call({ tool: 'mcp__project-pm__board' } as never)) as { result?: unknown }).result)
  expect(assigned).toMatch(/T-01 \(id 1\) \[open\] 列表頁加匯出 CSV｜負責：商品列表頁/)
  expect(assigned).not.toMatch(/尚未指派負責/)
})

test('the pane shows the project, and archives after a confirm', ZH, async ($, on) => {
  const files: Files = new Map()
  const archived: string[] = []
  const item = (id: number, status: string) => ({ id, text: `項目 ${id}`, owner: 'local_open', status, note: '', createdAt: NOW, updatedAt: NOW })
  const ledger = [item(1, 'done'), item(2, 'open'), item(3, 'dropped')]
  files.set(PROJECT_FILE, JSON.stringify({ key: projectKey(PROJECT), name: 'Acme 商店後台', path: PROJECT, pmId: 'local_pm', isDismissed: false, ledger, nextId: 4 }))
  files.set(`${DIR}/sessions/local_open.json`, JSON.stringify(track('local_open', { plan: [{ content: '畫表格', status: 'completed' }, { content: '加篩選', status: 'pending' }] })))
  const clock = mock.clock(on, { now: NOW })
  world(on, 'local_pm', files, archived)
  await $.session.start(START)
  await clock.advance(400)

  const ui = await $.ui.mount({
    plugin: 'project-pm',
    surface: 'desktop',
    component: 'Pane',
    requestId: 'project-pm',
    props: { title: 'PM', isFocused: false, bodyColumns: 44, placement: 'dock', scroll: { offset: 0, bodyRows: 40 } },
  } as never)
  expect(await ui.find({ type: 'Text', text: 'Acme 商店後台' })).toBeDefined()
  // The other chats are folded away, and one at work has nothing to archive it with (T-179).
  expect(await ui.find({ key: 'row:local_run' })).toBeUndefined()
  await ui.press({ key: 'fold:others' })
  expect(await ui.find({ key: 'row:local_run' })).toBeDefined()
  expect(await ui.find({ key: 'archive:local_run' })).toBeUndefined()
  // Its row says what is left once it is open.
  await ui.press({ key: `ledger:${projectKey(PROJECT)}:2` })
  expect(await ui.find({ type: 'Text', text: /▸ 加篩選/ })).toBeDefined()

  // Progress counts the ledger, not the sessions' own checklists.
  expect(await ui.find({ type: 'Text', text: '50%' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: '完成 1 / 2 項' })).toBeDefined()

  await ui.press({ key: 'archive:local_open' })
  expect(await ui.find({ type: 'Text', text: /尚有 1 項步驟未完成/ })).toBeDefined()
  await ui.press({ key: 'yes:local_open' })
  expect(archived).toEqual(['local_open'])

  await ui.press({ key: 'scope:all' })
  expect(await ui.find({ type: 'Text', text: 'Weather app' })).toBeDefined()
  await ui.unmount()
})

for (const language of ['zh-TW', 'en'] as const) {
  test(`the band's creature grows an organ for every session the list keeps in sight, a done one that owns open work too (T-58 QA, T-88, T-92, ${language})`, { options: { language } }, async ($, on) => {
    const files: Files = new Map()
    const item = (id: number, status: string, owner: string) => ({ id, text: `項目 ${id}`, owner, status, note: '', createdAt: NOW - 3_600_000, updatedAt: NOW - 3_600_000 })
    files.set(
      PROJECT_FILE,
      JSON.stringify({ key: projectKey(PROJECT), name: 'Acme 商店後台', path: PROJECT, pmId: 'local_pm', isDismissed: false, ledger: [item(1, 'open', 'local_owner'), item(2, 'done', 'local_free')], nextId: 3 }),
    )
    // Both done and released; only the first still owns an open item.
    const done = { report: { status: 'done', summary: '完成', delivery: 'released' }, reportAt: NOW - 600000 }
    files.set(`${DIR}/sessions/local_owner.json`, JSON.stringify(track('local_owner', done)))
    files.set(`${DIR}/sessions/local_free.json`, JSON.stringify(track('local_free', done)))
    const at = new Date(NOW - 600000).toISOString()
    const sessions = [
      { sessionId: 'local_owner', title: '商品列表頁', cwd: PROJECT, isArchived: false, isRunning: false, lastActivityAt: at },
      { sessionId: 'local_free', title: '金流對帳', cwd: PROJECT, isArchived: false, isRunning: false, lastActivityAt: at },
    ]
    const clock = mock.clock(on, { now: NOW })
    world(on, 'local_pm', files, [], () => null, [], [], { reads: 0, calls: [], sessions })
    await $.session.start(START)
    await clock.advance(400)

    // The creature is in the PM's band above the prompt since T-92 (the galaxy since T-88 before it).
    const ui = await $.ui.mount({ plugin: 'project-pm', surface: 'desktop', component: 'AbovePrompt', props: BAND_PROPS } as never)
    // The band keeps in sight what the list does: one organ, the owner's, named in its tooltip; the other done session is none.
    const creature = (await ui.findAll({ type: 'Svg' })).find(one => String(one.props.source).includes('class="og'))
    expect(creature).toBeDefined()
    const source = String(creature!.props.source)
    const organs = [...source.matchAll(/data-form="(running|mitosis|background|distress|lesion|cocoon|pod|dormant)"><title>([^<]*)<\/title>/g)].map(m => m[2]!)
    expect(organs.length).toBe(1)
    expect(organs[0]).toContain('商品列表頁')
    expect(source).not.toContain('金流對帳')
    await ui.unmount()
  })
}

for (const language of ['zh-TW', 'en'] as const) {
  test(`the pane shows each item's status in words and by its colour, its steps in its opened row, and nothing that moves (T-63, T-179, ${language})`, { options: { language } }, async ($, on) => {
    const files: Files = new Map()
    const item = (id: number, owner: string) => ({ id, text: `項目 ${id}`, owner, status: 'open', note: '', createdAt: NOW - 3_600_000, updatedAt: NOW - 3_600_000 })
    files.set(PROJECT_FILE, JSON.stringify({ key: projectKey(PROJECT), name: 'Acme 商店後台', path: PROJECT, pmId: 'local_pm', isDismissed: false, ledger: [item(1, 'local_ask'), item(2, 'local_run')], nextId: 3 }))
    // One waits on the person; one runs through a task list of three, one step done.
    files.set(`${DIR}/sessions/local_ask.json`, JSON.stringify(track('local_ask', { report: { status: 'waiting_user', summary: '要不要刪掉舊的優惠券欄位？' }, reportAt: NOW - 600000 })))
    const plan = [
      { content: '寫測試', status: 'completed' },
      { content: '改排序', status: 'in_progress' },
      { content: '跑 CI', status: 'pending' },
    ]
    files.set(`${DIR}/sessions/local_run.json`, JSON.stringify(track('local_run', { plan, planAt: NOW - 60000 })))
    const at = new Date(NOW - 60000).toISOString()
    const sessions = [
      { sessionId: 'local_ask', title: '優惠券欄位', cwd: PROJECT, isArchived: false, isRunning: false, lastActivityAt: new Date(NOW - 600000).toISOString() },
      { sessionId: 'local_run', title: '搜尋排序', cwd: PROJECT, isArchived: false, isRunning: true, lastActivityAt: at },
    ]
    const clock = mock.clock(on, { now: NOW })
    world(on, 'local_pm', files, [], () => null, [], [], { reads: 0, calls: [], sessions })
    await $.session.start(START)
    await clock.advance(400)

    const ui = await $.ui.mount({
      plugin: 'project-pm',
      surface: 'desktop',
      component: 'Pane',
      requestId: 'project-pm',
      props: { title: 'PM', isFocused: false, bodyColumns: 44, placement: 'dock', scroll: { offset: 0, bodyRows: 40 } },
    } as never)
    // The words to look for, in this test's language.
    setLang(language)
    const rowOf = async (id: number) => String((await ui.find({ key: `item:${projectKey(PROJECT)}:${id}` }))?.text)
    const colorOf = async (text: string) => (await ui.findAll({ type: 'Text', text })).filter(one => one.text === text).map(one => one.props.color).find(Boolean)
    // Each status said in this language, in its own colour, and the one that waits on the person above the work.
    expect(await rowOf(1)).toContain(t('work.step.asking'))
    expect(await rowOf(2)).toContain(t('work.step.started'))
    expect([await colorOf(t('work.step.asking')), await colorOf(t('work.step.started'))]).toEqual(['warning', 'success'])
    expect(String((await ui.find({ key: 'ask:local_ask' }))?.text)).toContain('要不要刪掉舊的優惠券欄位？')
    // The running one's steps, 1/3 of them done, and the step it is at: once its row is open.
    expect(await rowOf(2)).not.toContain(t('pane.steps', { done: 1, total: 3 }))
    await ui.press({ key: `ledger:${projectKey(PROJECT)}:2` })
    expect(await rowOf(2)).toContain(t('pane.steps', { done: 1, total: 3 }))
    expect(await rowOf(2)).toContain('改排序')
    // The one that asks has no plan: no steps are made up for it.
    await ui.press({ key: `ledger:${projectKey(PROJECT)}:1` })
    expect(await rowOf(1)).not.toContain(t('pane.steps', { done: 0, total: 0 }))
    // Bars alone are drawn: no galaxy (T-73), and nothing that moves.
    const svgs = (await ui.findAll({ type: 'Svg' })).map(one => String(one.props.source))
    expect(svgs.length).toBeGreaterThan(0)
    expect(svgs.some(source => /class="gx-svg|animation|<animate/.test(source))).toBe(false)
    await ui.unmount()
  })
}

for (const language of ['zh-TW', 'en'] as const) {
  test(`the band's creature names each organ in its alt, the one waiting on you first; the pane lists no button per body (T-73, T-88, T-92, ${language})`, { options: { language } }, async ($, on) => {
    const files: Files = new Map()
    const item = (id: number, owner: string | null) => ({ id, text: `項目 ${id}`, owner, status: 'open', note: '', createdAt: NOW - 3_600_000, updatedAt: NOW - 3_600_000 })
    files.set(PROJECT_FILE, JSON.stringify({ key: projectKey(PROJECT), name: 'Acme 商店後台', path: PROJECT, pmId: 'local_pm', isDismissed: false, ledger: [item(1, 'local_ask'), item(2, 'local_run'), item(3, null)], nextId: 4 }))
    files.set(`${DIR}/sessions/local_ask.json`, JSON.stringify(track('local_ask', { report: { status: 'waiting_user', summary: '要不要刪掉舊的優惠券欄位？', next: '等你決定' }, reportAt: NOW - 600000 })))
    files.set(`${DIR}/sessions/local_run.json`, JSON.stringify(track('local_run', { plan: [{ content: '改排序', status: 'in_progress' }], planAt: NOW - 60000 })))
    const sessions = [
      { sessionId: 'local_ask', title: '優惠券欄位', cwd: PROJECT, isArchived: false, isRunning: false, lastActivityAt: new Date(NOW - 600000).toISOString() },
      { sessionId: 'local_run', title: '搜尋排序', cwd: PROJECT, isArchived: false, isRunning: true, lastActivityAt: new Date(NOW - 60000).toISOString() },
    ]
    const clock = mock.clock(on, { now: NOW })
    world(on, 'local_pm', files, [], () => null, [], [], { reads: 0, calls: [], sessions })
    await $.session.start(START)
    await clock.advance(400)

    // The creature is in the PM's band above the prompt since T-92: one live Svg, its alt naming each organ by name and
    // word, the one waiting on you first, and the unassigned items.
    const band = await $.ui.mount({ plugin: 'project-pm', surface: 'desktop', component: 'AbovePrompt', props: BAND_PROPS } as never)
    setLang(language)
    const creature = (await band.findAll({ type: 'Svg' })).find(one => String(one.props.source).includes('class="og'))
    expect(creature).toBeDefined()
    expect(creature!.props.isInteractive).toBe(true)
    const alt = String(creature!.props.alt)
    expect(alt).toContain(t('organism.word.asking'))
    expect(alt).toContain('優惠券欄位')
    expect(alt).toContain('搜尋排序')
    expect(alt.indexOf('優惠券欄位')).toBeLessThan(alt.indexOf('搜尋排序'))
    expect(alt.indexOf(t('organism.word.asking'))).toBeLessThan(alt.indexOf(t('organism.word.running')))
    expect(alt).toContain(t('organism.unassigned', { n: 1 }))
    // No id in it (T-43).
    expect(alt).not.toContain('local_ask')
    await band.unmount()
    // The pane lists no button per body and opens no body's card; what waits on you, and the share done, are its own Text (T-179).
    const ui = await $.ui.mount({ plugin: 'project-pm', surface: 'desktop', component: 'Pane', requestId: 'project-pm', props: { title: 'PM', isFocused: false, bodyColumns: 44, placement: 'dock', scroll: { offset: 0, bodyRows: 40 } } } as never)
    expect(await ui.find({ key: `gx:${bodyKey('s', 'local_ask')}` })).toBeUndefined()
    expect(await ui.find({ key: 'gx:picks' })).toBeUndefined()
    for (const key of ['kpi', 'ask:local_ask']) expect(await ui.find({ key })).toBeDefined()
    await ui.unmount()
  })
}

test('the band plays the creature\'s evolution once, when its stage rose since it last showed it, and keeps on disk what it showed, so a reload does not play it again (T-92)', ZH, async ($, on) => {
  const files: Files = new Map()
  const day = 86_400_000
  // Eight releases and two done items (X ≈ 52): an organism. The band last showed it a colony, and its last item done.
  const item = (id: number, status: string) => ({ id, text: `項目 ${id}`, owner: null, status, note: '', createdAt: NOW - 30 * day, updatedAt: NOW - (10 - id) * day, ...(status === 'done' ? { closedAt: NOW - (10 - id) * day } : {}) })
  const releases = Array.from({ length: 8 }, (_, i) => ({ tag: `v0.${i + 1}.0`, at: NOW - (20 - i) * day }))
  files.set(PROJECT_FILE, JSON.stringify({ key: projectKey(PROJECT), name: 'Acme 商店後台', path: PROJECT, pmId: 'local_pm', isDismissed: false, ledger: [item(1, 'done'), item(2, 'done'), item(3, 'open')], nextId: 4, releases }))
  const SEEN = `${DIR}/organisms/${keyFile(projectKey(PROJECT))}.json`
  files.set(SEEN, JSON.stringify({ stage: 1, pulsed: NOW - 8 * day }))
  setLang('zh-TW')
  const clock = mock.clock(on, { now: NOW })
  world(on, 'local_pm', files, [], () => null, [], [], { reads: 0, calls: [], sessions: [] })
  await $.session.start(START)
  await clock.advance(400)
  const mount = () => $.ui.mount({ plugin: 'project-pm', surface: 'desktop', component: 'AbovePrompt', props: BAND_PROPS } as never)
  const source = async (ui: Awaited<ReturnType<typeof mount>>) => String((await ui.find({ type: 'Svg' }))?.props.source)
  // The small picture has no words in it (T-179): its stage is said to those who hear it.
  const alt = async (ui: Awaited<ReturnType<typeof mount>>) => String((await ui.find({ type: 'Svg' }))?.props.alt)
  let ui = await mount()
  const first = await source(ui)
  expect(first).toContain('class="og og-evolve"')
  expect(await alt(ui)).toContain(t('organism.stage.2'))
  // What it showed is on disk at once: a reload reads the organism and plays nothing.
  expect(JSON.parse(files.get(SEEN)!)).toEqual({ stage: 2, pulsed: NOW - 8 * day })
  await ui.unmount()
  // A moment later the same picture: the frame is not reloaded, the moment carries on.
  await clock.advance(500)
  ui = await mount()
  expect(await source(ui)).toBe(first)
  await ui.unmount()
  // Past it, the creature alone; never played again.
  await clock.advance(5000)
  ui = await mount()
  const after = await source(ui)
  expect(after).not.toContain('class="og og-evolve"')
  expect(await alt(ui)).toContain(t('organism.stage.2'))
  await ui.unmount()
})

test('a band that never showed the project plays nothing, and starts its record at the stage now (T-92)', ZH, async ($, on) => {
  const files: Files = new Map()
  const day = 86_400_000
  const item = (id: number, status: string) => ({ id, text: `項目 ${id}`, owner: null, status, note: '', createdAt: NOW - 30 * day, updatedAt: NOW - (10 - id) * day, ...(status === 'done' ? { closedAt: NOW - (10 - id) * day } : {}) })
  files.set(PROJECT_FILE, JSON.stringify({ key: projectKey(PROJECT), name: 'Acme 商店後台', path: PROJECT, pmId: 'local_pm', isDismissed: false, ledger: [item(1, 'done'), item(2, 'open')], nextId: 3, releases: [] }))
  const clock = mock.clock(on, { now: NOW })
  world(on, 'local_pm', files, [], () => null, [], [], { reads: 0, calls: [], sessions: [] })
  await $.session.start(START)
  await clock.advance(400)
  const ui = await $.ui.mount({ plugin: 'project-pm', surface: 'desktop', component: 'AbovePrompt', props: BAND_PROPS } as never)
  const source = String((await ui.find({ type: 'Svg' }))?.props.source)
  expect(source).toContain('class="og"')
  expect(source).not.toContain('class="og og-evolve"')
  expect(source).not.toContain('class="og-pulse"')
  expect(JSON.parse(files.get(`${DIR}/organisms/${keyFile(projectKey(PROJECT))}.json`)!)).toEqual({ stage: 0, pulsed: NOW - 9 * day })
  await ui.unmount()
})

test('task list updates replay as the desktop app sends them', () => {
  const plan = applyPlan([], { items: [{ content: 'a', status: 'in_progress' }, { content: 'b', status: 'pending' }, { content: 'c', status: 'pending' }] })
  const advanced = applyPlan(plan, { advance: true })
  expect(advanced.map(s => s.status)).toEqual(['completed', 'in_progress', 'pending'])
  const jumped = applyPlan(advanced, { done: [2], start: 3 })
  expect(jumped.map(s => s.status)).toEqual(['completed', 'completed', 'in_progress'])

  const session = { id: 'x', title: 't', cwd: '', isRunning: false, lastActivityAt: new Date(NOW - 5 * 60000).toISOString(), isPinned: false, hasOpenPr: false }
  expect(statusOf(session, track('x', { plan: advanced }) as never, undefined, NOW)).toBe('open')
  expect(statusOf(session, track('x', { plan: jumped.map(s => ({ ...s, status: 'completed' })) }) as never, undefined, NOW)).toBe('done')
})

test('work whose CI is still running is never done', () => {
  const twoDaysAgo = { id: 'x', title: 't', cwd: '', isRunning: false, lastActivityAt: new Date(NOW - 2 * 24 * 3600000).toISOString(), isPinned: false, hasOpenPr: false }
  const said = (lastAnswer: string, recap: string | null = null) => statusOf(twoDaysAgo, track('x', { lastAnswer, recap }) as never, undefined, NOW)

  expect(said('已推上 main（3fa1c2e），CI 還在跑，通過後才會打標籤和部署。')).toBe('ci')
  expect(said('已回覆對方。', '2.4.0 已推上 main，等 CI 通過後我會部署。')).toBe('ci')
  expect(said('Pushed to main; waiting for CI before tagging.')).toBe('ci')
  expect(said('CI 已通過，已打標籤並部署 2.3.1。')).toBe('done')
  expect(said('CI 跑完了，已部署 2.3.1。')).toBe('done')
  expect(said('先前 CI 還在跑，現在 CI 已通過並完成部署。')).toBe('done')
  expect(said('已修好返回鍵。')).toBe('done')
})

test('the ledger will not close an item while its session waits on CI', ZH, async ($, on) => {
  const files: Files = new Map()
  const item = { id: 1, text: '列表頁加匯出 CSV', owner: 'local_open', status: 'open', note: '', createdAt: NOW, updatedAt: NOW }
  files.set(PROJECT_FILE, JSON.stringify({ key: projectKey(PROJECT), name: 'Acme 商店後台', path: PROJECT, pmId: 'local_pm', isDismissed: false, ledger: [item], nextId: 2 }))
  files.set(`${DIR}/sessions/local_open.json`, JSON.stringify(track('local_open', { recap: '已推上 main，CI 還在跑，還沒部署。' })))
  mock.clock(on, { now: NOW })
  world(on, 'local_pm', files)
  await $.session.start(START)

  const board = String(((await $.tool.call({ tool: 'mcp__project-pm__board' } as never)) as { result?: unknown }).result)
  expect(board).toMatch(/\[等待 CI・未完成\] 「商品列表頁」\(local_open\) 最後回報 CI 尚未跑完/)

  const refused = String(((await $.tool.call({ tool: 'mcp__project-pm__ledger', action: 'update', id: 1, status: 'done', qa: 'pass', qa_by: 'user' } as never)) as { result?: unknown }).result)
  // The verdict is kept; only the close is refused, and the answer says both.
  expect(refused).toMatch(/^QA 已記錄，但結案被擋：無法將 T-01 標記為完成：負責的 Session「商品列表頁」CI 尚未跑完/)
  expect(JSON.parse(files.get(PROJECT_FILE)!).ledger[0]).toMatchObject({ status: 'open', qa: { result: 'pass', by: 'user' } })

  // Only the person's explicit word, written down, closes it anyway.
  await $.tool.call({ tool: 'mcp__project-pm__ledger', action: 'update', id: 1, status: 'done', force: true, note: '使用者確認 CI 已在 GitHub 上通過' } as never)
  expect(JSON.parse(files.get(PROJECT_FILE)!).ledger[0].status).toBe('done')
})

test('a session the app did not know at its start is tracked once it is known', ZH, async ($, on) => {
  const files: Files = new Map()
  const clock = mock.clock(on, { now: NOW })
  let isKnown = false
  // Registered ahead of the world's own mcp.call hook: get_session fails until the app has registered the session.
  on('mcp.call', { tool: 'get_session' }, ($, e, next) =>
    isKnown ? next(e) : { value: { content: [{ type: 'text' as const, text: 'session not found' }], isError: true } },
  )
  world(on, 'local_late', files)
  on('tool.call', { tool: 'mcp__ccd_turn__update_plan' }, () => ({ result: 'ok' }))
  await $.session.start(START)
  expect(files.has(`${DIR}/sessions/local_late.json`)).toBe(false)

  isKnown = true
  await clock.advance(31_000)
  await $.tool.call({ tool: 'mcp__ccd_turn__update_plan', items: [{ content: '合併欄位', status: 'in_progress' }] } as never)
  const kept = JSON.parse(files.get(`${DIR}/sessions/local_late.json`)!)
  expect(kept.plan).toEqual([{ content: '合併欄位', status: 'in_progress' }])
})

test('an empty track does not hide a transcript that says CI is still running', ZH, async ($, on) => {
  const files: Files = new Map()
  const item = { id: 1, text: '合併重複的出貨日期欄位', owner: 'local_open', status: 'open', note: '', createdAt: NOW, updatedAt: NOW }
  files.set(PROJECT_FILE, JSON.stringify({ key: projectKey(PROJECT), name: 'Acme 商店後台', path: PROJECT, pmId: 'local_pm', isDismissed: false, ledger: [item], nextId: 2 }))
  // What a session writes when its module reloads, before its next turn ends: nothing yet.
  files.set(`${DIR}/sessions/local_open.json`, JSON.stringify(track('local_open', {})))
  const clock = mock.clock(on, { now: NOW })
  on('mcp.call', { tool: 'list_events' }, ($, e, next) =>
    e.args?.session_id === 'local_open'
      ? { value: { content: [{ type: 'text' as const, text: '[assistant] 2.3.2 已推上 main，CI 正在跑，大約要 22 分鐘，我在背景等結果。\n[result] done (success), 8 turns' }], isError: false } }
      : next(e),
  )
  world(on, 'local_pm', files)
  await $.session.start(START)
  await clock.advance(400)

  const board = String(((await $.tool.call({ tool: 'mcp__project-pm__board' } as never)) as { result?: unknown }).result)
  expect(board).toMatch(/\[等待 CI・未完成\] 「商品列表頁」\(local_open\)/)

  const ui = await $.ui.mount({
    plugin: 'project-pm',
    surface: 'desktop',
    component: 'Pane',
    requestId: 'project-pm',
    props: { title: 'PM', isFocused: false, bodyColumns: 44, placement: 'dock', scroll: { offset: 0, bodyRows: 40 } },
  } as never)
  // It owns open work and waits on CI: in its item's row, not among the ended.
  await ui.press({ key: `ledger:${projectKey(PROJECT)}:1` })
  expect(await ui.find({ key: 'card:local_open' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: '等待 CI' })).toBeDefined()
  await ui.unmount()
})

test('a recap stands only for the turn that wrote it', ZH, async ($, on) => {
  const files: Files = new Map()
  const clock = mock.clock(on, { now: NOW })
  world(on, 'local_me', files)
  on('tool.call', { tool: 'mcp__ccd_turn__wrap_up' }, () => ({ result: 'ok' }))
  on('turn.complete', () => ({ text: '' }))
  await $.session.start(START)
  const turn = (answer: string) => $.turn.complete({ answer, durationMs: 1, isAborted: false, turnId: 't', reason: 'answer' })

  await $.tool.call({ tool: 'mcp__ccd_turn__wrap_up', recap: '2.4.0 已推上 main，CI 還在跑，通過後才會打標籤和部署。' } as never)
  await turn('已推上 main，我在背景等 CI。')
  expect(JSON.parse(files.get(`${DIR}/sessions/local_me.json`)!).recap).toMatch(/CI 還在跑/)

  // Woken later by a notification, the session answers without a wrap_up of its own (and no prompt.submit).
  await clock.advance(30 * 60000)
  await turn('已打標籤 v2.4.0 並部署到正式站。')
  const kept = JSON.parse(files.get(`${DIR}/sessions/local_me.json`)!)
  expect(kept.recap).toBe(null)
  const idle = { id: 'local_me', title: '我', cwd: PROJECT, isRunning: false, lastActivityAt: new Date(NOW + 30 * 60000).toISOString(), isPinned: false, hasOpenPr: false }
  expect(statusOf(idle, kept, undefined, NOW + 31 * 60000)).toBe('done')
})

test('a track that missed later turns gives way to the transcript', ZH, async ($, on) => {
  const files: Files = new Map()
  const item = { id: 1, text: '商品總覽頁面', owner: 'local_open', status: 'open', note: '', createdAt: NOW, updatedAt: NOW }
  files.set(PROJECT_FILE, JSON.stringify({ key: projectKey(PROJECT), name: 'Acme 商店後台', path: PROJECT, pmId: 'local_pm', isDismissed: false, ledger: [item], nextId: 2 }))
  // Written when it pushed; the turns that saw CI pass and deployed never reached the file. The app saw them (11:50).
  const pushedAt = Date.parse('2026-10-17T11:31:00.000Z')
  files.set(
    `${DIR}/sessions/local_open.json`,
    JSON.stringify(
      track('local_open', {
        plan: [{ content: '等 CI 通過後打標籤', status: 'completed' }],
        recap: '2.4.0 已推上 main（3fa1c2e）。CI 還在跑，通過後才會打標籤和部署；目前還沒部署。',
        lastAnswer: '還沒完成：CI 還在跑，大約 25 分鐘，我在背景等結果。',
        turnAt: pushedAt,
        planAt: pushedAt,
      }),
    ),
  )
  const clock = mock.clock(on, { now: NOW })
  const transcript = '[assistant] 「商品總覽」已經上線，正式站現在是 2.4.0。\n[assistant] (called mcp__ccd_turn__wrap_up)\n[assistant] 已部署 2.4.0，正式站驗證通過。\n[result] done (success), 14 turns'
  on('mcp.call', { tool: 'list_events' }, ($, e, next) =>
    e.args?.session_id === 'local_open' ? { value: { content: [{ type: 'text' as const, text: transcript }], isError: false } } : next(e),
  )
  world(on, 'local_pm', files)
  await $.session.start(START)
  await clock.advance(400)

  const board = String(((await $.tool.call({ tool: 'mcp__project-pm__board' } as never)) as { result?: unknown }).result)
  expect(board).toMatch(/### \[已結束\] 商品列表頁 \(local_open\)/)
  expect(board).not.toMatch(/等待 CI・未完成\] 「商品列表頁」/)
  expect(board).not.toMatch(/\[需追蹤\] 「商品列表頁」/)
  expect(board).toMatch(/最後回報：已部署 2.4.0，正式站驗證通過。/)

  const closed = String(((await $.tool.call({ tool: 'mcp__project-pm__ledger', action: 'update', id: 1, status: 'done', qa: 'pass', qa_by: 'user' } as never)) as { result?: unknown }).result)
  expect(closed).toMatch(/已更新工作項目 T-01/)
})

test('GitHub decides whether CI the words left running is still running', ZH, async ($, on) => {
  const files: Files = new Map()
  const item = { id: 1, text: '商品總覽頁面', owner: 'local_open', status: 'open', note: '', createdAt: NOW, updatedAt: NOW }
  files.set(PROJECT_FILE, JSON.stringify({ key: projectKey(PROJECT), name: 'Acme 商店後台', path: PROJECT, pmId: 'local_pm', isDismissed: false, ledger: [item], nextId: 2 }))
  const at = Date.parse('2026-10-17T11:50:00.000Z')
  files.set(
    `${DIR}/sessions/local_open.json`,
    JSON.stringify(track('local_open', { lastAnswer: '已推上 main（`3fa1c2e`），CI 還在跑，通過後才會打標籤和部署。', turnAt: at, planAt: at })),
  )
  const FULL = '3fa1c2e9d84b07a6c5e1f2039b8d7c6a5e4f3d21'
  let runs: object[] | null = [{ status: 'in_progress', conclusion: null }]
  const asked: string[] = []
  const clock = mock.clock(on, { now: NOW })
  world(on, 'local_pm', files, [], (argv, cwd) => {
    asked.push(`${argv.join(' ')} @ ${cwd}`)
    if (argv[0] === 'git' && argv[1] === 'rev-parse') return { exitCode: 0, stdout: `${FULL}\n` }
    if (argv[0] === 'gh' && runs) return { exitCode: 0, stdout: JSON.stringify(runs) }

    return null
  })
  await $.session.start(START)
  await clock.advance(400)
  const board = async () => String(((await $.tool.call({ tool: 'mcp__project-pm__board' } as never)) as { result?: unknown }).result)
  const close = async () =>
    String(((await $.tool.call({ tool: 'mcp__project-pm__ledger', action: 'update', id: 1, status: 'done', qa: 'pass', qa_by: 'user' } as never)) as { result?: unknown }).result)

  // Still running on GitHub: the old guard stands.
  expect(await board()).toMatch(/\[等待 CI・未完成\] 「商品列表頁」/)
  expect(asked).toContain(`gh run list --commit ${FULL} --limit 20 --json status,conclusion,workflowName @ ${PROJECT}`)
  expect(await close()).toMatch(/無法將 T-01 標記為完成：負責的 Session「商品列表頁」CI 尚未跑完/)

  // GitHub can't be asked: the words alone decide, as before.
  runs = null
  await clock.advance(61_000)
  expect(await board()).toMatch(/\[等待 CI・未完成\] 「商品列表頁」/)

  // Failed: something to handle, not something to wait on. An unknown answer is asked again after ten minutes.
  runs = [{ status: 'completed', conclusion: 'success' }, { status: 'completed', conclusion: 'failure' }]
  await clock.advance(61_000)
  expect(await board()).toMatch(/\[等待 CI・未完成\] 「商品列表頁」/)
  await clock.advance(9 * 60_000)
  const failed = await board()
  expect(failed).toMatch(/\[CI 失敗・需處理\] 「商品列表頁」\(local_open\) GitHub 上的 CI（commit 3fa1c2e）失敗/)
  expect(failed).not.toMatch(/等待 CI・未完成\] 「商品列表頁」/)
  expect(await close()).toMatch(/無法將 T-01 標記為完成：負責的 Session「商品列表頁」GitHub 上的 CI 失敗/)

  // Re-run and passed: no longer waiting on CI, and not asked again after that. But the words said tagging and
  // deploying come after CI, and nothing since says they happened: not released, not ended.
  runs = [{ status: 'completed', conclusion: 'success' }]
  await clock.advance(5 * 60_000 + 1000)
  const passed = await board()
  expect(passed).not.toMatch(/「商品列表頁」\(local_open\) (最後回報 CI|GitHub)/)
  expect(passed).toMatch(/### \[待發布・未完成\] 商品列表頁/)
  const before = asked.length
  await clock.advance(10 * 60_000)
  await board()
  expect(asked.length).toBe(before)
  expect(await close()).toMatch(/無法將 T-01 標記為完成：負責的 Session「商品列表頁」最後回報尚未交付/)
})

test('a recap that says nothing is left is not a caveat', () => {
  const recap = (text: string) => caveatOf(track('x', { recap: text }) as never)
  expect(recap('之後版號和發布接力都由 PM 管，我這邊沒有任何未提交的修改。')).toBe(null)
  expect(recap('交接完成，沒有未推送的 commit。')).toBe(null)
  expect(recap('欄位已移除，還沒部署。')).not.toBe(null)
  expect(recap('改好了，但還沒提交。')).not.toBe(null)
  // Not done this time is no work left: only tests changed, the project's rules ask no tag.
  expect(recap('只改了測試，沒有打標籤也沒有部署。')).toBe(null)
})

test('the CI a session names: a run id, else a commit', () => {
  expect(ciTarget('CI 還在跑：https://github.com/o/r/actions/runs/41022337760')).toEqual({ run: '41022337760' })
  expect(ciTarget('2.4.0 已推上 main（`3fa1c2e`），CI 還在跑，1204 項全過')).toEqual({ sha: '3fa1c2e' })
  expect(ciTarget('2.4.0 已推上 main，CI 還在跑')).toBe(null)
})

test('T-238: the board and the ledger answer the model in short; full gives the criteria and notes, and an id one item whole', ZH, async ($, on) => {
  const files: Files = new Map()
  const criteria = `匯出的金額和畫面一致。${'逐欄核對，'.repeat(30)}最後一句`
  const item = (id: number, owner: string | null) => ({ id, text: `項目 ${id}`, owner, status: 'open', note: `備註 ${id}`, criteria, createdAt: NOW, updatedAt: NOW })
  files.set(
    PROJECT_FILE,
    JSON.stringify({ key: projectKey(PROJECT), name: 'Acme 商店後台', path: PROJECT, pmId: 'local_pm', isDismissed: false, ledger: [item(1, 'local_run'), item(2, null), item(3, null)], nextId: 4 }),
  )
  mock.clock(on, { now: NOW })
  world(on, 'local_pm', files)
  await $.session.start(START)
  const call = async (tool: string, input: object) => String(((await $.tool.call({ tool: `mcp__project-pm__${tool}`, ...input } as never)) as { result?: unknown }).result)

  const board = await call('board', {})
  expect(board).toContain(`${t('board.attention.unassignedMany', { n: 2, progress: t('progress.at', { pct: 0, step: stepWord('unassigned') }) })}\n  T-02 項目 2｜備註：備註 2\n  T-03 項目 3｜備註：備註 3`)
  for (const id of [1, 2, 3]) expect(board.split(`項目 ${id}`).length - 1).toBe(1)
  const list = await call('ledger', { action: 'list' })
  for (const text of [board, list]) {
    expect(text).not.toMatch(/匯出的金額/)
    for (const id of [1, 2, 3]) expect(text).toContain(`備註：備註 ${id}`)
  }
  for (const text of [await call('board', { full: true }), await call('ledger', { action: 'list', full: true })]) {
    for (const id of [1, 2, 3]) expect(text).toMatch(new RegExp(`T-0${id}.*項目 ${id}.*匯出的金額.*備註 ${id}`))
  }
  const one = await call('ledger', { action: 'list', id: 2 })
  for (const text of ['項目 2', criteria, '備註 2']) expect(one).toContain(text)
})

test('an owner working from another project is not lost; only one gone from the list is', ZH, async ($, on) => {
  const files: Files = new Map()
  const item = (id: number, owner: string) => ({ id, text: `項目 ${id}`, owner, status: 'open', note: '', createdAt: NOW, updatedAt: NOW })
  files.set(
    PROJECT_FILE,
    JSON.stringify({ key: projectKey(PROJECT), name: 'Acme 商店後台', path: PROJECT, pmId: 'local_pm', isDismissed: false, ledger: [item(1, 'local_other'), item(2, 'local_gone')], nextId: 3 }),
  )
  mock.clock(on, { now: NOW })
  world(on, 'local_pm', files)
  await $.session.start(START)

  const board = String(((await $.tool.call({ tool: 'mcp__project-pm__board', full: true } as never)) as { result?: unknown }).result)
  expect(board).not.toMatch(/T-01「項目 1」的負責 Session/)
  expect(board).toMatch(/T-01 \(id 1\) \[open\] 項目 1｜負責：別的專案（已結束・其他專案的 Session）/)
  expect(board).toMatch(/\[負責人失聯\] 工作項目 T-02「項目 2」的負責 Session local_gone 已不在清單中/)
  expect(board).toMatch(/T-02 \(id 2\) \[open\] 項目 2｜負責：local_gone（已不在清單中）/)

  const ui = await $.ui.mount({
    plugin: 'project-pm',
    surface: 'desktop',
    component: 'Pane',
    requestId: 'project-pm',
    props: { title: 'PM', isFocused: false, bodyColumns: 44, placement: 'dock', scroll: { offset: 0, bodyRows: 40 } },
  } as never)
  const { rows } = await wholeBoard(ui)
  expect([howMany(rows, 'T-01　負責　別的專案・已結束・其他專案'), howMany(rows, 'T-02　負責 Session 已不在清單中')]).toEqual([1, 1])
  await ui.unmount()
})

test('after /reload-plugins the PM gets its tools back on its next turn', ZH, async ($, on) => {
  const files: Files = new Map()
  files.set(PROJECT_FILE, JSON.stringify({ key: projectKey(PROJECT), name: 'Acme 商店後台', path: PROJECT, pmId: 'local_pm', isDismissed: false, ledger: [], nextId: 1 }))
  mock.clock(on, { now: NOW })
  const registered: string[] = []
  world(on, 'local_pm', files, [], undefined, registered)
  on('prompt.compose', () => ({ sections: [] }))

  // A reloaded copy of the module: no session.start, so nothing was registered yet.
  expect(registered).toEqual([])
  const COMPOSE = { model: 'claude-opus-5-5', promptModel: 'claude-opus-5-5', surfaces: ['desktop'] as const, tools: [], outputStyle: null, traits: [] }
  const composed = await $.prompt.compose(COMPOSE)
  expect(registered).toEqual(['board', 'ledger'])
  expect(composed.sections.map(s => s.id)).toContain('project-pm:role')

  // Once per copy: later turns register nothing again.
  await $.prompt.compose(COMPOSE)
  expect(registered).toEqual(['board', 'ledger'])
})

test('a session waiting on its own background commands is running in the background, not stopped', ZH, async ($, on) => {
  const files: Files = new Map()
  const clock = mock.clock(on, { now: NOW })
  world(on, 'local_me', files)
  on('tool.call', { tool: 'mcp__ccd_turn__update_plan' }, () => ({ result: 'ok' }))
  on('tool.call', { tool: 'Bash' }, () => ({ result: { stdout: '', stderr: '', interrupted: false, backgroundTaskId: 'b7k2m9x1q' } }))
  on('turn.complete', () => ({ text: '' }))
  on('prompt.submit', ($, e) => ({ text: e.text }))
  await $.session.start(START)
  const file = () => JSON.parse(files.get(`${DIR}/sessions/local_me.json`)!)

  await $.tool.call({
    tool: 'mcp__ccd_turn__update_plan',
    items: [
      { content: '在乾淨 worktree 跑完整後端與前端測試', status: 'in_progress' },
      { content: 'push 並等 CI 全部 success', status: 'pending' },
    ],
  } as never)
  await $.tool.call({ tool: 'Bash', command: 'python -m unittest discover', description: 'Run full backend test suite', run_in_background: true } as never)
  await $.turn.complete({
    answer: '完整後端測試、前端測試與整合測試正在乾淨 worktree 裡背景執行，完成後依結果修正或推送。',
    durationMs: 1,
    isAborted: false,
    turnId: 't',
    reason: 'answer',
  })
  expect(file().background).toEqual([{ id: 'b7k2m9x1q', label: 'Run full backend test suite', at: NOW }])

  // Two hours on, the suite still running: past the words' 45 minutes, and still not "stopped midway".
  const at = (minutes: number) => ({ id: 'local_me', title: '我', cwd: PROJECT, isRunning: false, lastActivityAt: new Date(NOW).toISOString(), isPinned: false, hasOpenPr: false, at: NOW + minutes * 60000 })
  const later = at(120)
  expect(statusOf(later, file(), undefined, later.at)).toBe('waiting')

  // Its notification comes in: it is over, and the open steps speak again.
  await clock.advance(120 * 60000)
  await $.prompt.submit({
    text: '<task-notification> <task-id>b7k2m9x1q</task-id> <status>completed</status> <summary>Background command "Run full backend test suite" completed (exit code 0)</summary> </task-notification>',
  } as never)
  expect(file().background).toEqual([])
  expect(statusOf(later, file(), undefined, later.at + 60000)).toBe('open')
})

test('words of background work keep a session with open steps off the stopped list', ZH, async ($, on) => {
  const files: Files = new Map()
  files.set(PROJECT_FILE, JSON.stringify({ key: projectKey(PROJECT), name: 'Acme 商店後台', path: PROJECT, pmId: 'local_pm', isDismissed: false, ledger: [], nextId: 1 }))
  const at = Date.parse('2026-10-17T11:50:00.000Z')
  files.set(
    `${DIR}/sessions/local_open.json`,
    JSON.stringify(
      track('local_open', {
        plan: [{ content: '跑完整測試', status: 'in_progress' }, { content: 'push', status: 'pending' }],
        lastAnswer: '完整後端測試、前端測試與整合測試正在乾淨 worktree 裡背景執行，完成後依結果修正或推送。',
        turnAt: at,
        planAt: at,
      }),
    ),
  )
  mock.clock(on, { now: NOW })
  world(on, 'local_pm', files)
  await $.session.start(START)

  const board = String(((await $.tool.call({ tool: 'mcp__project-pm__board' } as never)) as { result?: unknown }).result)
  expect(board).toMatch(/### \[背景執行\] 商品列表頁 \(local_open\)/)
  expect(board).not.toMatch(/\[中斷・未完成\] 「商品列表頁」/)
})

test('the PM gets its tools back whenever the engine has dropped them', ZH, async ($, on) => {
  const files: Files = new Map()
  files.set(PROJECT_FILE, JSON.stringify({ key: projectKey(PROJECT), name: 'Acme 商店後台', path: PROJECT, pmId: 'local_pm', isDismissed: false, ledger: [], nextId: 1 }))
  const clock = mock.clock(on, { now: NOW })
  const registered: string[] = []
  world(on, 'local_pm', files, [], undefined, registered)
  on('prompt.submit', ($, e) => ({ text: e.text }))
  await $.session.start(START)
  expect(registered).toEqual(['board', 'ledger'])

  // /board right after the mod's folder changed: the engine reloads the module and drops its tools.
  registered.length = 0
  await $.prompt.submit({ text: '看板怎麼樣了？' } as never)
  expect(registered).toEqual(['board', 'ledger'])

  // Dropped again between turns: the poll puts them back too.
  registered.length = 0
  await clock.advance(31_000)
  expect(registered).toEqual(['board', 'ledger'])

  // Present: nothing registered again.
  await $.prompt.submit({ text: '還有別的嗎？' } as never)
  expect(registered).toEqual(['board', 'ledger'])
})

test('only words of work still going on read as waiting, not words that name it', () => {
  const waits = (text: string) => parseLastWord(`[assistant] ${text}\n[result] done (success), 1 turns`, '').isWaiting
  const going = [
    // A real session's own words while its suite ran.
    '完整後端測試、前端測試與整合測試正在乾淨 worktree 裡背景執行，完成後依結果修正或推送。',
    '還在背景跑，大約 20 分鐘。',
    '我在背景等結果。',
    '已丟到背景跑，跑完會通知 PM。',
    '完整測試背景執行中。',
    '2.4.0 已推上 main，等 CI 通過後我會部署。',
    '等測試跑完再打標籤。',
    "Waiting for CI to finish (~21 minutes); I'll tag and deploy once it's green.",
    'The full suite is still running in the background.',
    "I'll tag the release once the checks pass.",
  ]
  const named = [
    // Sentences of a report about the background fix itself, its tasks all done and nothing running.
    '「背景」這個說法其實有抓到，45 分鐘的時間門檻也不是原因。',
    '判斷順序改成先看 CI、再看背景工作、最後才看任務清單。',
    'Session 會記下自己丟到背景跑的指令，直到收到「已結束」的通知才移除。',
    '它在 14:10 把完整測試丟到背景跑，14:10:15 結束那一輪，當時任務清單還有 4 步沒完成。',
    '背景偵測只對重新載入之後才開始跑的指令有效。',
    '子代理和監看類的背景工作還沒有追蹤。',
    '修正了背景判斷的誤判，任務 5/5 全部完成。',
    // Another session's state, its own clause.
    '那個 Session 之後已經繼續工作，目前在背景跑測試。',
    // The status's name, quoted.
    '**「商品總覽頁面」一直卡在「等待 CI」的原因**',
    'CI 已通過就不算「等待 CI」。',
    '不用等測試跑完，已經全部通過。',
    '| Waiting on CI (等待 CI) | Its last words say CI has not finished. |',
    'A command it started in the background has not reported back yet, for up to 6 hours.',
  ]
  expect(going.filter(t => !waits(t))).toEqual([])
  expect(named.filter(waits)).toEqual([])
})

test('words that leave work undelivered, and words that only name it', () => {
  const kinds = (text: string) => undeliveredOf(text)?.kinds ?? []
  // A real session's own words: done its part, waiting on the PM to release.
  expect(kinds('尚未 commit，等 PM 通知 2.4.1 上線後才發布 2.4.2。')).toEqual(['commit', 'release'])
  expect(kinds('功能修改仍未 commit 或 push，繼續等 PM 放行 2.4.2。')).toEqual(['commit', 'push', 'release'])
  // 也沒有 commit 或 push only says it was not done: git answers for commit and push (leftOf). The release waits.
  expect(kinds('這次只改了清單，程式沒有動，也沒有 commit 或 push。等 PM 放行 2.4.2 後我再發布。')).toEqual(['release'])
  expect(kinds('已推上 main（3fa1c2e），CI 通過，但還沒部署到正式站。')).toEqual(['release'])
  expect(kinds('2.4.2 還沒上線。')).toEqual(['release'])
  expect(kinds('Committed locally as 3fa1c2e; not pushed yet, waiting for your go-ahead.')).toEqual(['push', 'release'])
  // Committed here, pushed only once the PM confirms: the words name their commit, and git says whether it is pushed.
  const kept = 'commit 是 `9638755`，在本機 main，沒有 push，照 PM 的確認流程走。'
  expect(ownCommitOf(kept)).toBe('9638755')
  expect(leftOf(kept, { words: kept, sha: '9638755', isPushed: false, isOwn: true, checkedAt: NOW })).toEqual(['push'])
  expect(leftOf(kept, { words: kept, sha: '9638755', isPushed: true, isOwn: true, checkedAt: NOW })).toEqual([])
  expect(ownCommitOf('commit 是 `532590d`，在本機 main，沒有 push。已回報 PM local_0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d。')).toBe('532590d')

  const named = [
    // Double negatives and work done.
    '我這邊沒有任何未提交的修改，交接已完成。',
    '沒有未推送的 commit。',
    '已 commit 並推上 main，CI 通過，已部署 v2.4.1。',
    '原本還沒部署，現在已部署到正式站並驗證通過。',
    'The fix is committed, pushed and deployed.',
    // A rule, a status or a phrase named, not the work.
    '收尾摘要提到「尚未部署」這類字眼時，看板會列為『待發布』。',
    '還沒上線就不能顯示已結束。',
    '回報說還沒交付時，看板會判成待發布，不再顯示已結束。',
    '任務清單全勾，不能蓋過摘要裡寫明還沒做的內容。',
    '回報寫明工作還沒交付時就不會再顯示「已結束」。',
    // Someone else's work, in a folder shared with other sessions.
    '共用資料夾裡其他 Session 還沒提交的修改，以及別人暫存的刪除，都原樣留著。',
    // Not about delivering.
    '還要等 PM 下一輪確認。',
    '沒動到部署設定。',
    // A delivery word as a noun.
    '這只動本機、還沒公開的 commit。',
  ]
  expect(named.filter(t => undeliveredOf(t))).toEqual([])
})

test("someone else's undone work, or work a session disowns, is not its own to deliver", () => {
  const kinds = (text: string) => undeliveredOf(text)?.kinds ?? []
  // A real session's report: its own release done, then an aside about another session's uncommitted changes.
  const aside =
    '2.4.1 已上線，CI 全綠，正式站唯讀驗證通過。另外補充：發版前的檢查在共用資料夾被另一個 Session（版本 2.4.2）未提交的修改擋下，我改在乾淨的 worktree 重跑才通過；那些未提交的修改我都沒有動。'
  expect(kinds(aside)).toEqual([])
  const idle = { id: 'x', title: 't', cwd: '', isRunning: false, lastActivityAt: new Date(NOW - 5 * 60000).toISOString(), isPinned: false, hasOpenPr: false }
  expect(statusOf(idle, track('x', { lastAnswer: aside }) as never, undefined, NOW)).toBe('done')

  const others = [
    '其他 Session 還沒 commit 的修改都留著。',
    '另個 Session 還沒 push。',
    '版本 2.4.2 的未提交修改還在共用資料夾裡。',
    '那些未提交的修改，我都沒有動。',
    '共用資料夾裡有還沒 commit 的檔案，不是我的。',
    "Another session's changes are not committed yet; I didn't touch them.",
    'Those files are not committed, but they are not mine.',
  ]
  expect(others.filter(t => undeliveredOf(t))).toEqual([])

  // Its own work still counts, before or after an aside, and a later word of the same kind still stands.
  expect(kinds('我已部署 2.4.1，2.4.2 還沒 commit。')).toEqual(['commit'])
  expect(kinds('已部署 2.4.1，但 2.4.2 還沒部署。')).toEqual(['release'])
  expect(kinds('我還沒 push，別人的修改我沒碰。')).toEqual(['push'])
  expect(kinds('我還沒 push，那些暫存檔我都沒動。')).toEqual(['push'])
  expect(kinds('另一個 Session 的修改我沒動；我這次的修改還沒 commit。')).toEqual(['commit'])
  expect(kinds('還有未提交的修改，等測試跑完再 commit。')).toEqual(['commit'])
  expect(kinds('部署腳本還沒動手改，2.4.2 還沒部署。')).toEqual(['release'])
})

test('its own delivery said as what comes next is still to deliver; offers, rules and others are not', () => {
  const kinds = (text: string) => (undeliveredOf(text)?.kinds ?? []).join(',') || 'none'
  const ahead: [string, string][] = [
    ['之後再 push。', 'push'],
    ['接下來部署到正式站。', 'release'],
    ['明天發布 2.4.2。', 'release'],
    ['PM 確認後我再推。', 'push'],
    ['測試完成後再部署。', 'release'],
    ['測試都過了，稍後 commit。', 'commit'],
    ['已 commit 為 3fa1c2e，PM 放行後我會 push 並部署。', 'push,release'],
    ["I'll push after review.", 'push'],
    ['Next: deploy to production.', 'release'],
    ["The full suite takes about 10 minutes. I'll push once every exit code is 0.", 'push'],
  ]
  expect(ahead.filter(([text, want]) => kinds(text) !== want)).toEqual([])

  const notOwnToDo = [
    // Settled later in the same report.
    '之後再 push。……剛剛已 push。',
    // Rules and processes.
    '之後再 push 的情況會被判成待發布。',
    '流程是先 commit 再 push。',
    '發布規範是先打標籤、跑核對，通過後才推標籤。',
    // Someone else's.
    '另一個 Session 之後會部署 2.4.2。',
    '另一個工作階段準備推 2.4.2。',
    '我已經請子 Session 在 T-05 之後另外 commit。',
    '接下來它會推送，CI 通過後部署。',
    '我這邊不用再改任何檔案，接下來的推版和部署都由它負責。',
    '交接完成：之後版號和發布接力都由 PM 管，我這邊沒有任何未提交的修改。',
    '之後其他工作要 push、發 release，我照樣會先問你。',
    // Offers to the person, conditionals and questions: theirs to decide.
    '你可以之後再 push。',
    '如果要，下一步可以部署。',
    'You can deploy it later if you like.',
    '要不要接下來部署到正式站？',
    '接下來部署到正式站嗎？我先等你的意見。',
    // A future that will not come, a guess, a past told in order.
    '之後不會再部署舊版。',
    '今晚可能還會推送幾則，明天起就會安靜。',
    '之後它完成部署，卻沒有再更新摘要。',
    '之後補了一個修正提交，CI 就通過並部署了。',
    '之後另外提交 3fa1c2e，把現況文件的版本改成 2.4.1。',
    // A verb used as a noun or a consequence.
    'main 上我的 3fa1c2e 之後多了兩個 commit。',
    '讓合併後的提交也能被認出來。',
    '之後部署會改成讓腳本自己更新。',
    '之後改版在那裡 commit 再 push 就會更新。',
    '之後推送、SSH 就不會再詢問。',
    '主機上已經是新腳本，下次部署會直接用到。',
    // Done, with harmless words of what comes next.
    '2.4.1 已部署並驗證通過，接下來會繼續觀察錯誤率。',
  ]
  expect(notOwnToDo.filter(text => kinds(text) !== 'none')).toEqual([])

  // A push left for later, its commit named: git clears it once that commit is on a remote branch.
  const later = 'commit 是 3fa1c2e，PM 確認後我再推。'
  expect(undeliveredOf(later)).toEqual({ kinds: ['push'], sha: '3fa1c2e' })
  const idle = { id: 'x', title: 't', cwd: '', isRunning: false, lastActivityAt: new Date(NOW - 5 * 60000).toISOString(), isPinned: false, hasOpenPr: false }
  const said = track('x', { lastAnswer: later }) as never
  expect(statusOf(idle, said, undefined, NOW)).toBe('unreleased')
  expect(statusOf(idle, said, undefined, NOW, undefined, { words: later, sha: '3fa1c2e', isPushed: true, checkedAt: NOW })).toBe('done')
})

test("a release handed on to the next version, or the person's own plan, is not this session's to deliver", () => {
  const kinds = (text: string) => (undeliveredOf(text)?.kinds ?? []).join(',') || 'none'
  // A real session's report: its release done and checked, the next version cleared to go, an aside on the person's plan.
  const handedOn =
    '2.4.1 已上正式站並驗證通過：標籤 v2.4.1、commit 3fa1c2e。結果已回報 PM，2.4.2 可以放行。這兩件商品我都沒碰，你原本打算上線後自己在商品頁調整，可以先看一下它們現在的狀態。'
  expect(kinds(handedOn)).toBe('none')
  const idle = { id: 'x', title: 't', cwd: '', isRunning: false, lastActivityAt: new Date(NOW - 5 * 60000).toISOString(), isPinned: false, hasOpenPr: false }
  expect(statusOf(idle, track('x', { lastAnswer: handedOn }) as never, undefined, NOW)).toBe('done')

  const notOwn = [
    '結果已回報 PM，下一個版本可以放行。',
    '下一版可以接著推。',
    '可以通知下一位部署。',
    '下個版本可以開始。',
    'The next release can go ahead.',
    '你原本打算上線後自己在商品頁調整。',
    "You'll deploy it yourself after review.",
    // The no-code statement and the bare negation in one clause, joined by 、.
    '沒有改程式、沒有 push，所以不需要版號。',
    '沒有改程式、也沒有 push。',
  ]
  expect(notOwn.filter(text => kinds(text) !== 'none')).toEqual([])

  const own: [string, string][] = [
    ['我之後會幫你部署到正式站。', 'release'],
    ['測試通過後我再通知你，然後部署。', 'release'],
    ['Next: deploy to production.', 'release'],
    ['沒有改程式、但設定檔還沒 commit。', 'commit'],
  ]
  expect(own.filter(([text, want]) => kinds(text) !== want)).toEqual([])
})

test('how a commit was made is not a commit left; a commit named by its hash is made', () => {
  // Git says the words' own commit is in the repository and on no remote branch, the folder not clean.
  const read = (text: string) => {
    const own = ownCommitOf(text)
    const kinds = leftOf(text, own ? { words: text, sha: own, isPushed: false, isOwn: true, checkedAt: NOW } : undefined)
    return kinds.length ? `${kinds.join(',')}${own ? `@${own}` : ''}` : 'none'
  }
  const cases: [string, string][] = [
    // A real session's report: amended rather than a new commit, then named the commit; only the push is left.
    ['已照 PM 的要求直接 amend，沒有另開 commit：新的 commit 是 `3fa1c2e`，取代原本的 `9b8c7d6`，在本機 main，沒有 push、沒有打 tag。', 'push@3fa1c2e'],
    ['沒有另外 commit，改動併進 3fa1c2e，沒有 push。', 'push@3fa1c2e'],
    ['沒有新增 commit，直接 amend 成 3fa1c2e。沒有 push。', 'push@3fa1c2e'],
    ['沒有拆成兩個 commit，commit 是 3fa1c2e，沒有 push。', 'push@3fa1c2e'],
    ['Not a separate commit: amended into 3fa1c2e. Not pushed.', 'push@3fa1c2e'],
    ['已 commit 為 3fa1c2e，沒有 push。', 'push@3fa1c2e'],
    ['剛才還沒 commit，現在新的 commit 是 3fa1c2e，沒有 push。', 'push@3fa1c2e'],
    ['The first attempt was not committed; committed as 3fa1c2e now. Not pushed.', 'push@3fa1c2e'],
    ['沒有用 force push，已正常 push 上去。', 'none'],
    // Left on purpose, and no delivery.
    ['沒有打 tag，也沒有另外寫 CHANGELOG。', 'none'],
    ['這句沒有交付動詞，不會擋。', 'none'],
    // Still not committed.
    ['還沒 commit。', 'commit'],
    // Not done this time: git answers, and here it has no commit of the words' own to ask about.
    ['沒有 commit，也沒有 push。', 'none'],
    ['修改還沒 commit，新的 commit 之後再開。', 'commit'],
    ['上一個 commit 是 3fa1c2e，這次的修改還沒 commit。', 'commit,push@3fa1c2e'],
    // Pushing is not all: the release waits on the PM's word, however long what stands between.
    ['2.4.3 已在 worktree 本機 commit 9b8c7d6（未 push）。等 PM 通知 2.4.1／2.4.2 上線後再 cherry-pick 發布。', 'push,release@9b8c7d6'],
  ]
  expect(cases.filter(([text, want]) => read(text) !== want)).toEqual([])
})

test('"follow up" reads a recap the way the board does, and goes once git shows the push done', () => {
  const recap = 'Committed 3fa1c2e locally (not pushed, no tag).'
  const one = track('x', { recap }) as never
  expect(caveatOf(one)).toBe(recap)
  const pushed = { words: recap, sha: '3fa1c2e', isPushed: true, checkedAt: NOW }
  expect(caveatOf(one, pushed)).toBe(null)
  // Work left other than delivering still shows, pushed or not; words about a rule or someone else's do not.
  const unverified = track('x', { recap: '已部署到正式站，但還沒驗證結帳流程。' }) as never
  expect(caveatOf(unverified)).not.toBe(null)
  expect(caveatOf(track('x', { recap: '收尾摘要提到「尚未驗證」這類字眼時會列為需追蹤。' }) as never)).toBe(null)
  expect(caveatOf(track('x', { recap: '另一個 Session 還沒測試它的修改，我這邊已部署並驗證。' }) as never)).toBe(null)
})

test('a commit kept here shows no "follow up" once git finds it pushed', ZH, async ($, on) => {
  const files: Files = new Map()
  files.set(PROJECT_FILE, JSON.stringify({ key: projectKey(PROJECT), name: 'Acme 商店後台', path: PROJECT, pmId: 'local_pm', isDismissed: false, ledger: [], nextId: 1 }))
  const at = Date.parse('2026-10-17T11:50:00.000Z')
  files.set(`${DIR}/sessions/local_open.json`, JSON.stringify(track('local_open', { recap: 'Committed 3fa1c2e locally (not pushed, no tag).', recapAt: at - 1000, lastAnswer: 'Done.', turnAt: at, planAt: at })))
  let remotes = ''
  const clock = mock.clock(on, { now: NOW })
  world(on, 'local_pm', files, [], argv => {
    if (argv[0] === 'git' && argv[1] === 'branch') return { exitCode: 0, stdout: remotes }
    // The commit is in this repository.
    return argv[0] === 'git' && argv[1] === 'rev-parse' ? { exitCode: 0, stdout: '3fa1c2e' } : null
  })
  await $.session.start(START)
  const board = async () => String(((await $.tool.call({ tool: 'mcp__project-pm__board' } as never)) as { result?: unknown }).result)

  const before = await board()
  expect(before).toMatch(/\[待發布・未完成\] 「商品列表頁」\(local_open\) 最後回報尚未交付（push）/)
  expect(before).not.toMatch(/\[需追蹤\] 「商品列表頁」/)

  remotes = '  origin/main\n'
  await clock.advance(61_000)
  const after = await board()
  expect(after).not.toMatch(/\[需追蹤\] 「商品列表頁」/)
  expect(after).not.toMatch(/待發布・未完成\] 「商品列表頁」/)
})

test("a sentence that tells how something is judged is about the judging, not this session's work", () => {
  const kinds = (text: string) => (undeliveredOf(text)?.kinds ?? []).join(',') || 'none'
  const judging = [
    // A real session's report on a fix to this very board.
    '結果是 commit 一出現在遠端，看板就會誤判成「已結束」，但發布其實還在等 PM。',
    '看板把它判成待發布，但它其實還沒 push 的只是別的分支。',
    '這句會被列為待發布，而且 commit 還沒 push 的情況也一樣。',
    '舊規則漏判了，結果還沒部署的 Session 顯示成已結束。',
    'The board flags it as not released, yet nothing was left to push.',
    '沒有待發布的工作，這是看板誤判。',
    '這句會被列為『待發布』，而且 commit 還沒 push 的情況也一樣。',
    // Another session described by what it waits on.
    '現有紀錄有三筆判斷改變，以及一個正在等 PM 通知才發布的 Acme Session。',
    '還沒 push 的 Session 有兩個。',
  ]
  expect(judging.filter(text => kinds(text) !== 'none')).toEqual([])

  const own: [string, string][] = [
    // Its own state in the same sentence: the clause says I.
    ['看板會判成待發布，因為我還沒 push。', 'push'],
    ['這次還沒 commit，看板顯示待發布是對的。', 'commit'],
    ['我還沒部署，所以看板列為待發布。', 'release'],
    // A board or a status named alone does not make a sentence a description.
    ['業績看板還沒部署。', 'release'],
    ['2.4.3 待發布，還沒 push。', 'push'],
    ['還沒 push。', 'push'],
    // A misjudgment fixed is work done; 列為 alone is a listing.
    ['看板誤判已修好，commit 是 3fa1c2e，只在本機，還沒 push。', 'push'],
    ['又修了一個小誤判，所以 amend 進同一個還沒推送的 commit。', 'push'],
    ['2.4.3 已經在 main 上但還沒發布，我已在現況文件列為待確認事項。', 'release'],
  ]
  expect(own.filter(([text, want]) => kinds(text) !== want)).toEqual([])
})

test('a release told step by step after it went out is done; how and in what order is not work left', () => {
  const kinds = (text: string) => (undeliveredOf(text)?.kinds ?? []).join(',') || 'none'
  // A real session's recap: released, then each step in the past, in order.
  const told = [
    '2.4.1 已上線，兩次 CI 都 success，正式站驗證通過，暫存目錄和分支都清掉了，已回報 PM。',
    '- 以 3fa1c2e 為基準 cherry-pick。',
    '- CI success 之後才推標籤，推之前檢查通過。',
    '- 部署前有備份。',
    '- 部署：腳本執行成功，沒有先手動 merge。',
    '- 對齊時沒有用 reset。',
  ].join('\n')
  expect(kinds(told)).toBe('none')
  const idle = { id: 'x', title: 't', cwd: '', isRunning: false, lastActivityAt: new Date(NOW - 5 * 60000).toISOString(), isPinned: false, hasOpenPr: false }
  expect(statusOf(idle, track('x', { recap: told, recapAt: NOW - 600000 - 1, lastAnswer: '已回報 PM。' }) as never, undefined, NOW)).toBe('done')

  const notWorkLeft = [
    '部署：腳本執行成功，沒有先手動 merge。',
    // In a sentence that waits, where a plain "not done" counts: how it was done still is no work left.
    '沒有先手動 merge，等 CI 結果出來。',
    '沒有直接 push 到 main，等 PM 審核。',
    '沒有直接 push 到 main，走 PR 合併。',
    '沒有手動部署，用腳本部署完成。',
    'CI success 之後才推標籤，推之前檢查通過。',
    '部署前有備份。',
    // A step for whoever does the next version.
    '2.4.1 已完成；2.4.2 推送前要先 rebase 到 3fa1c2e 上，這點已經告訴 PM。',
  ]
  expect(notWorkLeft.filter(text => kinds(text) !== 'none')).toEqual([])

  const left: [string, string][] = [
    ['我部署了 2.4.1，2.4.2 部署前還要等 PM。', 'release'],
    ['2.4.1 已上線；2.4.2 還沒部署。', 'release'],
    ['還沒 merge。', 'release'],
    ['推送前要等 CI 跑完。', 'push'],
    ['CI 通過後我再推標籤。', 'push'],
    ['通過後才會打標籤和部署。', 'release'],
    // 才 in a sentence still looking ahead is the plan.
    ['我還在等 2.4.0 部署完成，之後才推 2.4.1。', 'push'],
    ['我會先申請放行，放行後才 push。', 'push'],
    ['CI 通過後才由我推標籤。', 'push'],
    ['審核後才能部署。', 'release'],
  ]
  expect(left.filter(([text, want]) => kinds(text) !== want)).toEqual([])
})

test('a bare "not done" is no work left; work said to be left, or waited on, is', () => {
  const kinds = (text: string) => (undeliveredOf(text)?.kinds ?? []).join(',') || 'none'
  // A real session's report on a data fix: nothing was ever going to be pushed.
  const dataFix = '已寫入並複查通過，沒有改程式，也沒有 push。'
  expect(kinds(dataFix)).toBe('none')
  const idle = { id: 'x', title: 't', cwd: '', isRunning: false, lastActivityAt: new Date(NOW - 5 * 60000).toISOString(), isPinned: false, hasOpenPr: false }
  expect(statusOf(idle, track('x', { lastAnswer: dataFix }) as never, undefined, NOW)).toBe('done')
  // Only tests changed, and the project's rules ask no tag or deploy for that: pushed, CI passed, nothing left.
  const testsOnly = '只改了測試檔，已推上 main，CI success。沒有打標籤也沒有部署。'
  expect(kinds(testsOnly)).toBe('none')
  expect(statusOf(idle, track('x', { lastAnswer: testsOnly }) as never, undefined, NOW)).toBe('done')

  const notLeft = [
    '這次是純資料修正。已寫入並複查通過。沒有 push。',
    '沒有改程式，也沒有部署。',
    'No code changes. Also, we did not push.',
    '不需要 push，也不需要升版號。',
    '無需發布，資料已修正。',
    'No need to push; the data fix is applied and verified.',
    // Not done this time, with no word that it is left: git answers for commit and push, a declaration for a release.
    '沒有 push。',
    '沒有 push、也沒有打 tag。',
    '沒有改程式，但設定檔沒有 commit。',
    '並未部署。',
    "We didn't deploy.",
  ]
  expect(notLeft.filter(t => kinds(t) !== 'none')).toEqual([])

  const left: [string, string][] = [
    // Said to be left, whatever else the report says.
    ['還沒 push。', 'push'],
    ['Not pushed yet.', 'push'],
    ['沒有改程式，但設定檔還沒 commit。', 'commit'],
    ['No code changes; the migration file is not committed.', 'commit'],
    ['沒有改程式。2.4.2 還沒上線。', 'release'],
    ['2.4.2 尚未部署。', 'release'],
    ['2.4.2 未部署。', 'release'],
    ["The fix hasn't been deployed.", 'release'],
    ['不需要 commit，但還沒 push。', 'push'],
    // Still to come.
    ['之後再部署。', 'release'],
    ['等 PM 放行後部署。', 'release'],
    // Waiting on a word before it goes out.
    ['沒有 push，等 PM 確認。', 'push'],
    ['沒有改程式，也沒有 push，等 PM 確認後再推。', 'push'],
    // Still sitting here: as good as said to be left.
    ['修正只在本機，沒有 push。', 'push'],
    ['在那之前，修正放在本機，沒有 commit。', 'commit'],
    ['改動只存在本機 repo，沒有推送到任何地方。', 'push'],
    // Tagging is a release's.
    ['2.4.2 還沒打標籤。', 'release'],
    ['CI 通過後我會接著打標籤和部署。', 'release'],
  ]
  expect(left.filter(([text, want]) => kinds(text) !== want)).toEqual([])
})

test('a declared delivery decides the release; git decides commit and push', () => {
  const idle = { id: 'x', title: 't', cwd: '', isRunning: false, lastActivityAt: new Date(NOW - 5 * 60000).toISOString(), isPinned: false, hasOpenPr: false }
  const status = (text: string) => statusOf(idle, track('x', { lastAnswer: text }) as never, undefined, NOW)
  const forms: [string, ReturnType<typeof declaredOf>][] = [
    ['交付：不需要部署（只改測試檔）', 'none'],
    ['**交付**：已部署 2.4.1', 'done'],
    ['- 交付：待部署（等 PM 放行）', 'pending'],
    ['交付：已部署 2.4.1；2.4.2 待部署', 'pending'],
    ['Delivery: not needed', 'none'],
    ['Delivery: deployed to production', 'done'],
    ['Delivery: pending (waiting on the PM)', 'pending'],
    ['交付：PR #12', null],
    ['這次的交付很順利。', null],
  ]
  expect(forms.filter(([text, want]) => declaredOf(text) !== want)).toEqual([])

  // The declaration stands over the words, either way; the last line stands.
  expect(status('程式已推上 main。還沒部署到正式站。\n交付：不需要部署（只改測試檔）')).toBe('done')
  expect(status('已推上 main，CI 通過。\n交付：待部署（等 PM 放行）')).toBe('unreleased')
  expect(status('交付：待部署（等 PM 放行）\n…\n交付：已部署 2.4.1')).toBe('done')
  // Done speaks of the work alone (T-106): the release its words leave still shows.
  expect(status('2.4.2 還沒部署到正式站。\nDelivery: done')).toBe('unreleased')
  // Where the words alone would say otherwise.
  expect(status('All merged and tested.\nDelivery: pending (waiting on the PM)')).toBe('unreleased')
  // A release only: commit and push are still git's.
  const kept = 'commit 是 3fa1c2e，在本機。\n交付：不需要部署'
  expect(leftOf(kept, { words: kept, sha: '3fa1c2e', isPushed: false, isOwn: true, checkedAt: NOW })).toEqual(['push'])

  // Git settles commit and push however the words put it: a clean folder whose HEAD is on a remote branch.
  const said = '還沒 commit，也還沒 push。'
  expect(leftOf(said, undefined)).toEqual(['commit', 'push'])
  expect(leftOf(said, { words: said, sha: '', isPushed: true, isClean: true, checkedAt: NOW })).toEqual([])
  // A dirty folder settles nothing, and adds nothing the words did not say (a shared folder holds others' changes).
  expect(leftOf(said, { words: said, sha: '', isPushed: false, isClean: false, checkedAt: NOW })).toEqual(['commit', 'push'])
  expect(leftOf('已完成。', { words: '已完成。', sha: '', isPushed: false, isClean: false, checkedAt: NOW })).toEqual([])
  // A hash named otherwise is not the words' own commit.
  expect(ownCommitOf('以 3fa1c2e 為基準 cherry-pick，取代原本的 9b8c7d6。')).toBe(null)
  expect(ownCommitOf('沒有另外 commit，改動併進 3fa1c2e。')).toBe('3fa1c2e')
  expect(ownCommitOf('已在本機 main 提交為 **9b8c7d6**，沒有 push。')).toBe('9b8c7d6')
  expect(ownCommitOf('2.4.2 已做好，只在本機提交（4028240），沒有推送。')).toBe('4028240')
  expect(ownCommitOf('已在本機 main commit **3fa1c2e**。')).toBe('3fa1c2e')
})

test('a session whose words leave its work undelivered is not ended, however ticked its list', ZH, async ($, on) => {
  const files: Files = new Map()
  const item = { id: 1, text: '商品圖片可貼連結上傳', owner: 'local_open', status: 'open', note: '', createdAt: NOW, updatedAt: NOW }
  files.set(PROJECT_FILE, JSON.stringify({ key: projectKey(PROJECT), name: 'Acme 商店後台', path: PROJECT, pmId: 'local_pm', isDismissed: false, ledger: [item], nextId: 2 }))
  const at = Date.parse('2026-10-17T11:50:00.000Z')
  const steps = ['定位商品圖片儲存流程', '實作伺服器端安全下載圖片', '補測試並跑相關測試', '等 PM 放行後升版 2.4.2 發布', '正式站唯讀驗證並回報 PM']
  files.set(
    `${DIR}/sessions/local_open.json`,
    JSON.stringify(
      track('local_open', {
        // wrap_up ticked every step, the two it had put back to pending included.
        plan: steps.map(content => ({ content, status: 'completed' })),
        recap: '已依 PM 要求修正任務清單：前 5 步維持完成，「升版 2.4.2 發布」和「正式站唯讀驗證並回報 PM」改回待辦。功能修改仍未 commit 或 push，繼續等 PM 放行 2.4.2。',
        recapAt: at - 5000,
        lastAnswer: '這次只改了清單，程式沒有動，也沒有 commit 或 push。等 PM 放行 2.4.2 後我再發布，到正式站唯讀驗證，最後回報 PM。',
        turnAt: at,
        planAt: at,
      }),
    ),
  )
  mock.clock(on, { now: NOW })
  world(on, 'local_pm', files)
  await $.session.start(START)

  const board = String(((await $.tool.call({ tool: 'mcp__project-pm__board' } as never)) as { result?: unknown }).result)
  expect(board).toMatch(/- \[待發布・未完成\] 「商品列表頁」\(local_open\) 最後回報尚未交付（commit、push、發布／部署／上線）/)
  expect(board).toMatch(/### \[待發布・未完成\] 商品列表頁/)
  expect(board).not.toMatch(/\[已結束\] 商品列表頁/)

  const close = async (extra: object = {}) =>
    String(((await $.tool.call({ tool: 'mcp__project-pm__ledger', action: 'update', id: 1, status: 'done', qa: 'pass', qa_by: 'user', ...extra } as never)) as { result?: unknown }).result)
  expect(await close()).toMatch(/無法將 T-01 標記為完成：負責的 Session「商品列表頁」最後回報尚未交付/)
  expect(await close({ force: true, note: '使用者確認 2.4.2 已上線' })).toMatch(/已更新工作項目 T-01/)
})

/**
 * T-106 (B): a session without the report tool ends with the line the CLAUDE.md section and the skill teach. In
 * progress or stuck, every step ticked: unfinished on the board, with its words, and its work item does not close.
 * Done: the commit it names is still not pushed, so neither is it over.
 */
for (const [lang, opts] of [['zh', ZH], ['en', { options: { language: 'en' } }]] as const) {
  const lines = lang === 'zh' ? ['交付狀態：進行中', '交付狀態：卡住', '交付狀態：完成'] : ['Delivery: in progress', 'Delivery: stuck', 'Delivery: done']
  for (const [i, line] of lines.entries()) {
    test(`T-106: the board reads the delivery line the CLAUDE.md section teaches: ${line}`, opts, async ($, on) => {
      const files: Files = new Map()
      const item = { id: 1, text: '商品列表頁加匯出 CSV', owner: 'local_open', status: 'open', note: '', createdAt: NOW, updatedAt: NOW }
      files.set(PROJECT_FILE, JSON.stringify({ key: projectKey(PROJECT), name: 'Acme 商店後台', path: PROJECT, pmId: 'local_pm', isDismissed: false, ledger: [item], nextId: 2 }))
      const said = `${lang === 'zh' ? '匯出改好了，commit 是 3fa1c2e。' : 'The export is written, committed as 3fa1c2e.'}\n${line}`
      const at = Date.parse('2026-10-17T11:50:00.000Z')
      files.set(`${DIR}/sessions/local_open.json`, JSON.stringify(track('local_open', { plan: [{ content: '匯出 CSV', status: 'completed' }], lastAnswer: said, turnAt: at, planAt: at })))
      mock.clock(on, { now: NOW })
      // The commit is in the repository and on no remote branch.
      world(on, 'local_pm', files, [], argv => (argv.includes('rev-parse') ? { exitCode: 0, stdout: '3fa1c2e' } : null))
      await $.session.start(START)
      const board = String(((await $.tool.call({ tool: 'mcp__project-pm__board' } as never)) as { result?: unknown }).result)
      const tag = i === 2 ? (lang === 'zh' ? '待發布・未完成' : 'Not released · unfinished') : lang === 'zh' ? '中斷・未完成' : 'Stopped · unfinished'
      expect(board).toContain(`### [${tag}] 商品列表頁`)
      const attention = board.split('\n').find(one => one.startsWith(`- [${tag}]`) && one.includes('local_open')) ?? ''
      expect(attention).toContain(line)
      if (i < 2) expect(attention).toMatch(lang === 'zh' ? /已停止，回報工作還沒做完：/ : /stopped; it reported its work is not finished: /)
      const closed = String(((await $.tool.call({ tool: 'mcp__project-pm__ledger', action: 'update', id: 1, status: 'done', qa: 'pass', qa_by: 'agent:q1' } as never)) as { result?: unknown }).result)
      expect(closed).toMatch(lang === 'zh' ? /^QA 已記錄，但結案被擋：/ : /^QA recorded, but closing was refused: /)
      expect(JSON.parse(files.get(PROJECT_FILE)!).ledger[0].status).toBe('open')
    })
  }
}

/** T-106 (B): the same line through the turn's own end, which is where the app's answer becomes the track's. */
for (const [lang, opts] of [['zh', ZH], ['en', { options: { language: 'en' } }]] as const) {
  test(`T-106: the delivery line an answer ends with is read off what the turn's end keeps, in a long answer too (${lang})`, opts, async ($, on) => {
    const files: Files = new Map()
    mock.clock(on, { now: NOW })
    world(on, 'local_me', files)
    on('turn.complete', () => ({ text: '' }))
    await $.session.start(START)
    const isZh = lang === 'zh'
    const body = `${isZh ? '匯出改好了，commit 是 3fa1c2e。' : 'The export is written, committed as 3fa1c2e.'}\n\n- ${isZh ? '匯出' : 'export'}`
    const long = `${body}\n${(isZh ? '匯出的欄位和列表頁一致。' : 'The columns match the list page. ').repeat(120)}`
    const [progress, stuck, done] = isZh ? ['交付狀態：進行中', '交付狀態：卡住', '交付狀態：完成'] : ['Delivery: in progress', 'Delivery: stuck', 'Delivery: done']
    const idle = { id: 'local_me', title: 'x', cwd: PROJECT, isRunning: false, lastActivityAt: new Date(NOW).toISOString(), isPinned: false, hasOpenPr: false }
    const end = async (answer: string) => {
      await $.turn.complete({ answer, durationMs: 1, isAborted: false, turnId: 't', reason: 'answer' })
      const kept = JSON.parse(files.get(`${DIR}/sessions/local_me.json`)!)
      const push = { words: kept.lastAnswer, sha: '3fa1c2e', isPushed: false, isOwn: true, isClean: true, checkedAt: NOW }

      return { kept, status: statusOf(idle, kept, undefined, NOW + 60_000, undefined, push) }
    }
    for (const answer of [body, long]) {
      expect((await end(`${answer}\n${progress}`)).status).toBe('open')
      expect((await end(`${answer}\n\n**${stuck}**`)).status).toBe('open')
      const { kept, status } = await end(`${answer}\n${done}`)
      expect(status).toBe('unreleased')
      expect(kept.lastAnswer.endsWith(`\n${done}`)).toBe(true)
      expect(kept.lastAnswer.length).toBeLessThan(8006)
      // The card shows it on one line, as before.
      expect(cardSummary(kept, undefined)).not.toContain('\n')
      expect(cardSummary(kept, undefined).length).toBeLessThan(801)
    }
    // What stands right before the line, after a long text; a question at the end of one after it.
    const text = (isZh ? '匯出的欄位和列表頁一致。' : 'The columns match the list page. ').repeat(120)
    for (const [left, status] of isZh ? [['commit 是 3fa1c2e。', 'unreleased'], ['還沒 push。', 'unreleased'], ['CI 還在跑。', 'ci']] : [['Committed as 3fa1c2e.', 'unreleased'], ['Not pushed yet.', 'unreleased'], ['CI is still running.', 'ci']]) {
      expect((await end(`${text}\n\n${left}\n${done}`)).status).toBe(status)
      expect((await end(`${text}\n\n${left}\n${done}`)).kept.lastAnswer).toContain(left)
      // In the middle of an ordinary answer.
      expect((await end(`${text.slice(0, 600)}\n${left}\n${text.slice(0, 600)}\n${done}`)).status).toBe(status)
    }
    for (const after of [text.slice(0, 570), text]) expect((await end(`${done}\n\n${after}\n${isZh ? '要用哪一個？' : 'Which one do you want?'}`)).status).toBe('asking')
    // An answer without the line is kept whole too, on one line (T-112).
    expect((await end(long)).kept.lastAnswer).toBe(long.replace(/\s+/g, ' ').trim())
  })

  test(`T-112: what a long answer says is left at its end is read off what the turn's end keeps, without a delivery line (${lang})`, opts, async ($, on) => {
    const files: Files = new Map()
    mock.clock(on, { now: NOW })
    world(on, 'local_me', files)
    on('turn.complete', () => ({ text: '' }))
    await $.session.start(START)
    const isZh = lang === 'zh'
    const idle = { id: 'local_me', title: 'x', cwd: PROJECT, isRunning: false, lastActivityAt: new Date(NOW).toISOString(), isPinned: false, hasOpenPr: false }
    const text = (isZh ? '匯出的欄位和列表頁一致。' : 'The columns match the list page. ').repeat(isZh ? 300 : 120)
    const rows = isZh ? [['還沒 push。', 'unreleased'], ['已推上 main，CI 還在跑，通過後再部署。', 'ci']] : [['Not pushed yet.', 'unreleased'], ["Pushed; CI is still running, I'll deploy once it passes.", 'ci']]
    for (const [left, status] of rows) {
      await $.turn.complete({ answer: `${text}\n\n${left}`, durationMs: 1, isAborted: false, turnId: 't', reason: 'answer' })
      const kept = JSON.parse(files.get(`${DIR}/sessions/local_me.json`)!)
      expect(statusOf(idle, kept, undefined, NOW + 60_000)).toBe(status)
      // The card shows as much of it as before.
      expect(cardSummary(kept, undefined)).toBe(`${text.slice(0, 799)}…`)
    }
  })
}

test('a commit kept here until the PM confirms is undelivered until git shows it pushed', ZH, async ($, on) => {
  const files: Files = new Map()
  const item = { id: 1, text: '收緊背景判斷', owner: 'local_open', status: 'open', note: '', createdAt: NOW, updatedAt: NOW }
  files.set(PROJECT_FILE, JSON.stringify({ key: projectKey(PROJECT), name: 'Acme 商店後台', path: PROJECT, pmId: 'local_pm', isDismissed: false, ledger: [item], nextId: 2 }))
  const at = Date.parse('2026-10-17T11:50:00.000Z')
  files.set(
    `${DIR}/sessions/local_open.json`,
    JSON.stringify(track('local_open', { lastAnswer: 'T-04 修好了：commit 是 `9638755`，在本機 main 上，沒有 push、也沒有打 tag。19 項測試全部通過。', turnAt: at, planAt: at })),
  )
  let remotes = ''
  const asked: string[] = []
  const clock = mock.clock(on, { now: NOW })
  world(on, 'local_pm', files, [], (argv, cwd) => {
    asked.push(`${argv.join(' ')} @ ${cwd}`)
    if (argv[0] === 'git' && argv[1] === 'rev-parse') return { exitCode: 0, stdout: '9638755' }

    return argv[0] === 'git' && argv[1] === 'branch' ? { exitCode: 0, stdout: remotes } : null
  })
  await $.session.start(START)
  const board = async () => String(((await $.tool.call({ tool: 'mcp__project-pm__board' } as never)) as { result?: unknown }).result)
  const close = async () =>
    String(((await $.tool.call({ tool: 'mcp__project-pm__ledger', action: 'update', id: 1, status: 'done', qa: 'pass', qa_by: 'user' } as never)) as { result?: unknown }).result)

  expect(await board()).toMatch(/\[待發布・未完成\] 「商品列表頁」\(local_open\) 最後回報尚未交付（push）/)
  expect(asked).toContain(`git branch -r --contains 9638755 @ ${PROJECT}`)
  expect(await close()).toMatch(/無法將 T-01 標記為完成/)

  // The PM pushes it from this machine: origin/main holds it now.
  remotes = '  origin/HEAD -> origin/main\n  origin/main\n'
  await clock.advance(61_000)
  expect(await board()).toMatch(/### \[已結束\] 商品列表頁|另有 \d+ 個已結束/)
  expect(await board()).not.toMatch(/待發布・未完成\] 「商品列表頁」/)
  expect(await close()).toMatch(/已更新工作項目 T-01/)
})

test('CI named in quotes or in a rule is not CI still running', () => {
  const running = [
    '已推上 main（3fa1c2e），CI 還在跑，通過後才會打標籤和部署。',
    'CI 還要跑 1 小時，跑完再部署。',
    '同時 CI 還在跑。',
    '已推上 main（CI 還在跑）。',
    'Pushed to main; waiting for CI before tagging.',
    'The checks are still running.',
    '修正已推上 9f8e7d6，正在等 9f8e7d6 的 CI。',
    '接下來：推送、等 CI 通過後部署。',
    '等待 CI 通過後再部署。',
    'CI 重跑中，大約 10 分鐘。',
    'CI 還要跑 20 分鐘。',
  ]
  // A real session's report about this very board, its own CI long passed.
  const report = `T-04 修好了：看板現在只有在回報說工作「還在進行」時，才會判成「背景執行」。commit 是 \`9638755\`，在本機 main 上，沒有 push、也沒有打 tag。19 項測試全部通過，validate 也通過。

**問題出在哪**
- 只要回報裡出現「背景」兩個字就會命中，所以我上一輪那份講背景判斷修正的回報被當成還在背景跑。
- 同一類的誤判還有一種：回報引用狀態名稱「等待 CI」時，也會被當成在等 CI。我更早的回報就有這種句子。

**現在的判斷規則**
- **中文：** 例如「正在…背景執行」「我在背景等」「背景執行中」「背景…完成後」「等 CI 通過後」。
- 「等」前面是引號、括號，或「不用、不必、別」的也不算。
- **英文：** 例如 "still running in the background"、句首的 "Waiting for CI to finish"、"I'll … once the checks pass"。表格裡的 "Waiting on CI" 這種狀態名稱不算。`
  const named = [
    report,
    '**「商品列表頁」一直卡在「等待 CI」的原因**',
    '- **用 GitHub 確認 CI：** 文字看起來像「CI 還在跑」時，會在該 Session 的資料夾用 `gh` 查實際狀態。',
    '- 查不到時照原本的文字判斷，CI 真的還在跑時一樣會擋結案。',
    '- 如果一則已經完成的回報寫成「CI 通過後才打標籤並部署」，單看文字仍可能被當成還在跑。',
    '- **修正：** PM 每一輪、以及每 30 秒的定時更新，都會檢查兩個工具還在不在，不在就重新註冊。',
    'CI 已通過就不算「等待 CI」(等待 CI)。',
    // The status named without quotes.
    '其他 PM 那句仍然判成等待 CI。',
    '看板查到自己的 commit 結果 success，不再標等待 CI。',
    '- HEAD 比回報晚時維持等待 CI。',
    // A name in code.
    'WAITING 和 CI_PENDING 都一樣。',
    // Another session's CI.
    '另一個 Session 的 CI 還在跑。',
    // The status in a list or a chain of statuses.
    '- 優先順序：待回覆 → CI 失敗／等待 CI → 背景執行 → 未完成 → 待發布 → 已結束。CI 通過後如果回報還說沒部署，會從等待 CI 轉成待發布。',
    '- 第三個指標改名「尚未完成」，把未完成、等待 CI、CI 失敗、待發布都算進去。',
    // Re-runs told of in a rule.
    '同一個 commit 上，同一個 workflow 還有別的 run（重跑，或取消後又跑一次），被取消的那個就略過。',
  ]
  expect(running.filter(t => !isCiPending(t))).toEqual([])
  expect(named.filter(isCiPending)).toEqual([])
  // Nor do they read as work going on in the background.
  const waits = (text: string) => parseLastWord(`[assistant] ${text}\n[result] done (success), 1 turns`, '').isWaiting
  expect(named.filter(waits)).toEqual([])
})

test('the CI a report names: nearest its own CI words first, never part of an id', () => {
  expect(ciTargets('另外參考了別的專案 b8e41f0 的寫法。本次 commit `3fa1c2e` 已推上 main，CI 還在跑。').shas).toEqual(['3fa1c2e', 'b8e41f0'])
  expect(ciTargets('commit 是 `532590d`，CI 還在跑，已回報 PM local_0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d。').shas).toEqual(['532590d'])
  expect(ciTargets('CI 還在跑：https://github.com/o/r/actions/runs/41022337760，前一次是 run 39030000001。').runs[0]).toBe('41022337760')
})

test('GitHub is asked about a commit of this repository, else about its HEAD', ZH, async ($, on) => {
  const files: Files = new Map()
  const at = Date.parse('2026-10-17T11:50:00.000Z')
  files.set(PROJECT_FILE, JSON.stringify({ key: projectKey(PROJECT), name: 'Acme 商店後台', path: PROJECT, pmId: 'local_pm', isDismissed: false, ledger: [], nextId: 1 }))
  // Hashes quoted from an example and another project come before its own, nearer its CI words.
  const words = 'CI 還在跑，寫法照 demo 的 8c41d2e 和另一個專案的 b8e41f0；這次推上去的是 3fa1c2e。'
  files.set(`${DIR}/sessions/local_open.json`, JSON.stringify(track('local_open', { lastAnswer: words, turnAt: at, planAt: at })))
  const FULL = '3fa1c2e9d84b07a6c5e1f2039b8d7c6a5e4f3d21'
  const HEAD = '7d2e4b1c0a9f8e7d6c5b4a3928170f6e5d4c3b2a'
  let headAt = Math.floor(at / 1000) - 60
  let isOwnNamed = true
  const asked: string[] = []
  const clock = mock.clock(on, { now: NOW })
  world(on, 'local_pm', files, [], argv => {
    asked.push(argv.join(' '))
    if (argv[1] === 'rev-parse') return isOwnNamed && argv[4] === '3fa1c2e^{commit}' ? { exitCode: 0, stdout: FULL } : { exitCode: 1, stdout: '' }
    if (argv[1] === 'log') return { exitCode: 0, stdout: `${HEAD} ${headAt}` }
    if (argv[0] === 'gh') return { exitCode: 0, stdout: JSON.stringify([{ status: 'completed', conclusion: 'success' }]) }

    return null
  })
  await $.session.start(START)
  const board = async () => String(((await $.tool.call({ tool: 'mcp__project-pm__board' } as never)) as { result?: unknown }).result)

  // The two quoted hashes are not commits here: the session's own one answers.
  expect(await board()).not.toMatch(/等待 CI・未完成\] 「商品列表頁」/)
  expect(asked.filter(a => a.startsWith('git rev-parse')).map(a => a.split(' ')[4])).toEqual(['8c41d2e^{commit}', 'b8e41f0^{commit}', '3fa1c2e^{commit}'])
  expect(asked).toContain(`gh run list --commit ${FULL} --limit 20 --json status,conclusion,workflowName`)

  // None of the named hashes is here: the folder's HEAD, committed before the words, answers instead.
  isOwnNamed = false
  files.set(`${DIR}/sessions/local_open.json`, JSON.stringify(track('local_open', { lastAnswer: `${words} `, turnAt: at, planAt: at })))
  await clock.advance(31_000)
  expect(await board()).not.toMatch(/等待 CI・未完成\] 「商品列表頁」/)
  expect(asked).toContain(`gh run list --commit ${HEAD} --limit 20 --json status,conclusion,workflowName`)

  // A HEAD committed after the words is not what they waited on: the words decide.
  headAt = Math.floor(at / 1000) + 60
  files.set(`${DIR}/sessions/local_open.json`, JSON.stringify(track('local_open', { lastAnswer: `${words}  `, turnAt: at, planAt: at })))
  await clock.advance(31_000)
  expect(await board()).toMatch(/\[等待 CI・未完成\] 「商品列表頁」/)
})

/**
 * A repository from memory: each commit's parent and files (path to blob), its local and remote branch tips. A commit
 * may also have a title, the lines it adds by file (`git diff-tree -p`) and a patch id (`git cherry`).
 */
type FakeCommit = { parent: string | null; files: Record<string, string>; title?: string; added?: Record<string, string[]>; patch?: string }
function fakeGit(commits: Record<string, FakeCommit>, heads: Record<string, string>, remotes: Record<string, string>) {
  const chain = (id: string) => {
    const ids: string[] = []
    for (let at: string | null = id; at; at = commits[at]!.parent) ids.push(at)

    return ids
  }
  const holds = (tip: string, id: string) => chain(tip).includes(id)
  const differs = (a: string, b: string) => {
    const fa = commits[a]!.files
    const fb = commits[b]!.files
    return [...new Set([...Object.keys(fa), ...Object.keys(fb)])].filter(p => fa[p] !== fb[p]).sort()
  }
  const paths = (args: string[]) => args.slice(args.indexOf('--') + 1)

  return async (args: string[]): Promise<string | null> => {
    const [cmd] = args
    if (cmd === '-c' && args[2] === 'diff-tree') {
      const added = commits[args.at(-1)!]!.added ?? {}
      return Object.entries(added).map(([file, lines]) => [`--- a/${file}`, `+++ b/${file}`, '@@ -1 +1 @@', ...lines.map(line => `+${line}`)].join('\n')).join('\n')
    }
    if (cmd === 'cherry') {
      // Equivalent when a commit on the remote since the base has the same patch.
      const base = chain(args[2]!).find(id => holds(remotes[args[1]!]!, id))!
      const same = chain(remotes[args[1]!]!).filter(id => !holds(base, id)).some(id => commits[id]!.patch && commits[id]!.patch === commits[args[2]!]!.patch)
      return `${same ? '-' : '+'} ${args[2]}`
    }
    if (cmd === 'log' && args[1] === '-1') return commits[args[3]!]!.title ?? ''
    if (cmd === 'log' && args.some(a => a.startsWith('--grep='))) {
      const title = args.find(a => a.startsWith('--grep='))!.slice('--grep='.length)
      const [from, to] = args.at(-1)!.split('..') as [string, string]
      return chain(remotes[to] ?? to).filter(id => !holds(from, id) && commits[id]!.title === title).map(id => `${id}\t${title}`).join('\n')
    }
    if (cmd === 'branch') return Object.keys(remotes).filter(r => holds(remotes[r]!, args[3]!)).join('\n')
    if (cmd === 'for-each-ref' && args.includes('refs/remotes')) return Object.keys(remotes).join('\n')
    if (cmd === 'for-each-ref') return Object.values(heads).filter(h => holds(h, args[2]!)).join('\n')
    if (cmd === 'merge-base') return chain(args[1]!).find(id => holds(remotes[args[2]!] ?? args[2]!, id)) ?? null
    if (cmd === '-c') return differs(args[5]!, args[6]!).join('\0')
    if (cmd === 'ls-tree') {
      const files = commits[remotes[args[3]!] ?? args[3]!]!.files
      return paths(args).filter(p => files[p]).map(p => `100644 blob ${files[p]}\t${p}`).join('\0')
    }
    if (cmd === 'log') {
      const [from, to] = args[3]!.split('..') as [string, string]
      const wanted = paths(args)
      return chain(remotes[to] ?? to)
        .filter(id => !holds(from, id) && commits[id]!.parent && differs(commits[id]!.parent!, id).some(p => wanted.includes(p)))
        .join('\n')
    }
    if (cmd === 'rev-list') {
      const [from, to] = args[3]!.split('..') as [string, string]
      return holds(to, from) ? chain(to).slice(0, chain(to).indexOf(from)).slice(0, 5).join('\n') : ''
    }

    return null
  }
}

test('a commit counts as pushed once its content is on a remote branch: rebased, squashed or edited after', async () => {
  const commits = {
    base: { parent: null, files: { 'a.ts': 'a0', 'b.ts': 'b0' } },
    // Two local commits, kept on a backup branch, pushed as one squash.
    l1: { parent: 'base', files: { 'a.ts': 'a1', 'b.ts': 'b0' } },
    l2: { parent: 'l1', files: { 'a.ts': 'a2', 'b.ts': 'b1' } },
    squash: { parent: 'base', files: { 'a.ts': 'a2', 'b.ts': 'b1' } },
    // Then the remote edited a.ts again.
    later: { parent: 'squash', files: { 'a.ts': 'a3', 'b.ts': 'b1' } },
    // Never pushed: a new file on top of the remote.
    mine: { parent: 'later', files: { 'a.ts': 'a3', 'b.ts': 'b1', 'c.ts': 'c1' } },
    // Half of it on the remote: a.ts as pushed, b.ts not.
    half: { parent: 'base', files: { 'a.ts': 'a2', 'b.ts': 'bX' } },
  }
  const git = fakeGit(commits, { backup: 'l2', main: 'mine', other: 'half' }, { 'origin/main': 'later' })

  expect(await isPushedContent(git, 'squash')).toBe(true)
  // Its content is the squash's, though a.ts moved on since.
  expect(await isPushedContent(git, 'l2')).toBe(true)
  // An earlier commit of the squash: its a.ts was edited by l2, so only its descendant l2 matches.
  expect(await isPushedContent(git, 'l1')).toBe(true)
  expect(await isPushedContent(git, 'mine')).toBe(false)
  expect(await isPushedContent(git, 'half')).toBe(false)

  // The backup branch gone, nothing ties l1 to what was pushed: the safe answer is not pushed.
  const bare = fakeGit(commits, { main: 'mine' }, { 'origin/main': 'later' })
  expect(await isPushedContent(bare, 'l1')).toBe(false)
  expect(await isPushedContent(bare, 'l2')).toBe(true)
})

test('a cancelled run is no failure: left out when its workflow ran again, else the commit has not passed', () => {
  const run = (conclusion: string, workflowName = 'CI') => ({ status: 'completed', conclusion, workflowName })
  expect(ciVerdict([run('cancelled'), run('success')])).toBe('success')
  expect(ciVerdict([run('cancelled'), run('failure')])).toBe('failure')
  expect(ciVerdict([run('cancelled')])).toBe('unknown')
  expect(ciVerdict([run('cancelled'), run('success', 'Lint')])).toBe('unknown')
  expect(ciVerdict([run('skipped', 'Docs'), run('success')])).toBe('success')
  expect(ciVerdict([run('cancelled'), { status: 'in_progress', conclusion: null, workflowName: 'CI' }])).toBe('pending')

  expect(betterCi('failure', 'success')).toBe('success')
  expect(betterCi('failure', 'pending')).toBe('pending')
  expect(betterCi('unknown', 'failure')).toBe('failure')
})

test('a fix pushed after a cancelled or failed commit is what CI waits on', ZH, async ($, on) => {
  const files: Files = new Map()
  const item = { id: 1, text: '商品列表頁加匯出 CSV', owner: 'local_open', status: 'open', note: '', createdAt: NOW, updatedAt: NOW }
  files.set(PROJECT_FILE, JSON.stringify({ key: projectKey(PROJECT), name: 'Acme 商店後台', path: PROJECT, pmId: 'local_pm', isDismissed: false, ledger: [item], nextId: 2 }))
  const at = Date.parse('2026-10-17T11:50:00.000Z')
  const A = 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678'
  const B = '9f8e7d6c5b4a39281706f5e4d3c2b1a098765432'
  // A first, then its fix B on top; the remote branch's tip is B (or A, before B is pushed).
  let tip = B
  // The folder's HEAD: committed after the words unless a scenario says otherwise (others keep committing).
  let headAt = Math.floor(at / 1000) + 600
  const runs: Record<string, object[]> = {}
  let saying = 0
  const say = (lastAnswer: string) => {
    saying += 1
    files.set(`${DIR}/sessions/local_open.json`, JSON.stringify(track('local_open', { lastAnswer: `${lastAnswer}${' '.repeat(saying)}`, turnAt: at, planAt: at })))
  }
  const clock = mock.clock(on, { now: NOW })
  world(on, 'local_pm', files, [], argv => {
    const full = (short: string) => [A, B].find(c => c.startsWith(short.replace('^{commit}', '')))
    if (argv[1] === 'rev-parse') return full(argv[4]!) ? { exitCode: 0, stdout: full(argv[4]!)! } : { exitCode: 1, stdout: '' }
    if (argv[1] === 'merge-base') return { exitCode: argv[3] === A && argv[4] === B ? 0 : 1, stdout: '' }
    if (argv[1] === 'for-each-ref') return { exitCode: 0, stdout: argv[3] === A || argv[3] === tip ? `${tip}\n${tip}` : '' }
    if (argv[1] === 'log') return { exitCode: 0, stdout: `${tip} ${headAt}` }
    if (argv[0] === 'gh' && argv[1] === 'run' && argv[2] === 'list') return { exitCode: 0, stdout: JSON.stringify(runs[argv[4]!] ?? []) }
    if (argv[0] === 'gh' && argv[2] === 'view') return { exitCode: 0, stdout: JSON.stringify({ status: 'completed', conclusion: 'cancelled', workflowName: 'CI', headSha: A }) }

    return null
  })
  await $.session.start(START)
  const board = async () => {
    await clock.advance(61_000)
    return String(((await $.tool.call({ tool: 'mcp__project-pm__board' } as never)) as { result?: unknown }).result)
  }
  const cancelled = [{ status: 'completed', conclusion: 'cancelled', workflowName: 'CI' }]
  const failed = [{ status: 'completed', conclusion: 'failure', workflowName: 'CI' }]
  const passed = [{ status: 'completed', conclusion: 'success', workflowName: 'CI' }]
  const running = [{ status: 'in_progress', conclusion: null, workflowName: 'CI' }]

  // A called off, its fix B passed: done, and the ledger closes.
  runs[A] = cancelled
  runs[B] = passed
  say('a1b2c3d 不符合專案的命名規則，所以取消了它的 CI；修正已推上 9f8e7d6，正在等 9f8e7d6 的 CI。')
  let shown = await board()
  expect(shown).not.toMatch(/「商品列表頁」\(local_open\) (最後回報 CI|GitHub)/)
  expect(shown).not.toMatch(/CI 失敗・需處理\] 「商品列表頁」/)

  // B still running: waiting on CI, not failed.
  runs[B] = running
  say('a1b2c3d 不符合專案的命名規則，所以取消了它的 CI；修正已推上 9f8e7d6，正在等 9f8e7d6 的 CI。')
  shown = await board()
  expect(shown).toMatch(/\[等待 CI・未完成\] 「商品列表頁」/)
  expect(shown).not.toMatch(/CI 失敗・需處理\] 「商品列表頁」/)

  // A failed rather than called off, B passed: the fix is the newer word.
  runs[A] = failed
  runs[B] = passed
  say('a1b2c3d 的 CI 失敗了，修正已推上 9f8e7d6，正在等 9f8e7d6 的 CI。')
  expect(await board()).not.toMatch(/CI 失敗・需處理\] 「商品列表頁」/)

  // Only A named, called off; the branch's tip B holds it and passed.
  runs[A] = cancelled
  say('已推上 a1b2c3d，CI 還在跑。')
  expect(await board()).not.toMatch(/「商品列表頁」\(local_open\) (最後回報 CI|GitHub)/)

  // A's old run still going, its fix B failed: B is the newer word, and it failed.
  runs[A] = running
  runs[B] = failed
  say('a1b2c3d 的 CI 還在跑，但修正已推上 9f8e7d6，正在等 9f8e7d6 的 CI。')
  shown = await board()
  expect(shown).toMatch(/\[CI 失敗・需處理\] 「商品列表頁」\(local_open\) GitHub 上的 CI（commit 9f8e7d6）失敗/)
  runs[B] = passed

  // A cancelled run named by its id: its commit A is handed over, and B, named after it, answers.
  say('run 41022337761 被我取消了；修正 9f8e7d6 已推上，正在等它的 CI。')
  expect(await board()).not.toMatch(/「商品列表頁」\(local_open\) (最後回報 CI|GitHub)/)

  // Called off, and nothing after it: not passed, not failed. The words decide: waiting on CI.
  tip = A
  headAt = Math.floor(at / 1000) - 60
  runs[A] = cancelled
  delete runs[B]
  say('已推上 a1b2c3d，取消了它的 CI，等一下再重跑 CI。')
  shown = await board()
  expect(shown).toMatch(/\[等待 CI・未完成\] 「商品列表頁」/)
  expect(shown).not.toMatch(/CI 失敗・需處理\] 「商品列表頁」/)
  const refused = String(((await $.tool.call({ tool: 'mcp__project-pm__ledger', action: 'update', id: 1, status: 'done', qa: 'pass', qa_by: 'user' } as never)) as { result?: unknown }).result)
  expect(refused).toMatch(/無法將 T-01 標記為完成：負責的 Session「商品列表頁」CI 尚未跑完/)
})

test('both languages say every message, with the same values to fill in', () => {
  const keys = (lang: Lang) => Object.keys(MESSAGES[lang]).sort()
  expect(keys('en')).toEqual(keys('zh-TW'))
  const mismatched = keys('en').filter(key => {
    const k = key as MessageKey
    return placeholders(MESSAGES.en[k]).join() !== placeholders(MESSAGES['zh-TW'][k]).join()
  })
  expect(mismatched).toEqual([])
  expect(keys('en').filter(key => !MESSAGES.en[key as MessageKey].trim() || !MESSAGES['zh-TW'][key as MessageKey].trim())).toEqual([])
})

test('the language: the option when it names one, else the system, any Chinese reading Traditional', () => {
  expect(resolveLang('auto', 'zh-TW')).toBe('zh-TW')
  expect(resolveLang(undefined, 'zh-Hant-HK')).toBe('zh-TW')
  expect(resolveLang('auto', 'zh-HK')).toBe('zh-TW')
  // Simplified Chinese reads Traditional rather than English.
  expect(resolveLang('auto', 'zh-CN')).toBe('zh-TW')
  expect(resolveLang('auto', 'zh-Hans-SG')).toBe('zh-TW')
  expect(resolveLang('auto', 'en-US')).toBe('en')
  expect(resolveLang('auto', 'ja-JP')).toBe('en')
  expect(resolveLang('auto', '')).toBe('en')
  expect(resolveLang('en', 'zh-TW')).toBe('en')
  expect(resolveLang('zh-TW', 'en-US')).toBe('zh-TW')
  expect(resolveLang('fr', 'fr-FR')).toBe('en')

  const was = getLang()
  setLang('en')
  expect(t('time.hours', { n: 1 })).toBe('1 hour ago')
  expect(t('time.days', { n: 3 })).toBe('3 days ago')
  expect(t('board.hidden', { n: 1 })).toMatch(/^1 more ended session with nothing left is not listed/)
  setLang('zh-TW')
  expect(t('time.hours', { n: 1 })).toBe('1 小時前')
  setLang(was)
})

test('in English: the board, the ledger and the pane', { options: { language: 'en' } }, async ($, on) => {
  const files: Files = new Map()
  // Item 1 was closed before its owner worked on: the steps it left since still show.
  const item = (id: number, status: string, owner: string | null, at = NOW) => ({ id, text: `Item ${id}`, owner, status, note: '', createdAt: at, updatedAt: at })
  files.set(
    PROJECT_FILE,
    JSON.stringify({ key: projectKey(PROJECT), name: 'Acme shop admin', path: PROJECT, pmId: 'local_pm', isDismissed: false, ledger: [item(1, 'done', 'local_open', NOW - 3_600_000), item(2, 'open', 'local_ask'), item(3, 'open', null)], nextId: 4 }),
  )
  files.set(`${DIR}/sessions/local_open.json`, JSON.stringify(track('local_open', { plan: [{ content: 'Draw the table', status: 'completed' }, { content: 'Add filters', status: 'pending' }] })))
  files.set(`${DIR}/sessions/local_ask.json`, JSON.stringify(track('local_ask', { lastAnswer: 'Pushed to main; CI is still running.' })))
  const clock = mock.clock(on, { now: NOW })
  world(on, 'local_pm', files)
  await $.session.start(START)
  await clock.advance(400)

  const board = String(((await $.tool.call({ tool: 'mcp__project-pm__board' } as never)) as { result?: unknown }).result)
  expect(board).toMatch(/^# Project status: /)
  expect(board).toMatch(/## Needs attention/)
  expect(board).toMatch(/- \[Stopped · unfinished\] "商品列表頁" \(local_open\) stopped with 1 step left on its task list: Add filters/)
  expect(board).toMatch(/- \[Waiting on CI · unfinished\] "移除舊版優惠欄位" \(local_ask\) last said CI has not finished/)
  expect(board).toMatch(/- \[Unassigned\] Work item T-03 "Item 3" has no owning session yet/)
  expect(board).toMatch(/Last active 10 min ago/)
  // Only the data stays as it was written: the sessions' titles, the project's folder, a transcript's words.
  expect(board.replace(/商品列表頁|移除舊版優惠欄位|金流對帳|Acme 商店後台|已修好。/g, '')).not.toMatch(/[一-鿿]/)

  const refused = String(((await $.tool.call({ tool: 'mcp__project-pm__ledger', action: 'update', id: 2, status: 'done', qa: 'pass', qa_by: 'user' } as never)) as { result?: unknown }).result)
  // The verdict is kept; only the close is refused, and the answer says both.
  expect(refused).toMatch(/^QA recorded, but closing was refused: Cannot mark T-02 done: The owning session "移除舊版優惠欄位" is waiting on CI \(last report: /)
  expect(refused).toMatch(/pass force: true/)
  expect(JSON.parse(files.get(PROJECT_FILE)!).ledger[1]).toMatchObject({ status: 'open', qa: { result: 'pass', by: 'user' } })

  const ui = await $.ui.mount({
    plugin: 'project-pm',
    surface: 'desktop',
    component: 'Pane',
    requestId: 'project-pm',
    props: { title: 'PM', isFocused: false, bodyColumns: 44, placement: 'dock', scroll: { offset: 0, bodyRows: 40 } },
  } as never)
  expect(await ui.find({ type: 'Text', text: '1 of 3 done' })).toBeDefined()
  const said = await wholeBoard(ui)
  for (const words of ['Waiting on CI', 'Waiting for automatic checks', 'Unfinished', 'In progress', 'Not started']) expect(said.all).toContain(words)
  // Only the data stays as it was written (T-179: the new words are translated too).
  expect(said.all.replace(/商品列表頁|移除舊版優惠欄位|金流對帳|Acme 商店後台|已修好。/g, '')).not.toMatch(/[一-鿿]/)
  await ui.press({ key: 'fold:others' })
  await ui.press({ key: 'archive:local_open' })
  expect(await ui.find({ type: 'Text', text: 'Archive it? 1 step left' })).toBeDefined()
  await ui.unmount()
})

test('/pm lang switches the language and saves it as the option', { options: { language: 'zh-TW' } }, async ($, on) => {
  const files: Files = new Map()
  files.set(PROJECT_FILE, JSON.stringify({ key: projectKey(PROJECT), name: 'Acme 商店後台', path: PROJECT, pmId: 'local_pm', isDismissed: false, ledger: [], nextId: 1 }))
  mock.clock(on, { now: NOW })
  const saved: { key: string; value: unknown }[] = []
  let refusal: string | null = null
  on('config.set', ($, e) => {
    if (refusal) return { deny: refusal }
    saved.push({ key: e.key, value: e.value })

    return { value: e.value }
  })
  world(on, 'local_pm', files)
  await $.session.start(START)
  const pm = async (args: string) => String(((await $.command.run({ command: 'pm', args } as never)) as { text?: unknown }).text)
  const board = async () => String(((await $.tool.call({ tool: 'mcp__project-pm__board' } as never)) as { result?: unknown }).result)

  expect(await board()).toMatch(/^# 專案狀態報告：/)
  expect(await pm('lang en')).toBe('The board now speaks en.')
  expect(saved).toEqual([{ key: 'project-pm.language', value: 'en' }])
  expect(await board()).toMatch(/^# Project status: /)

  expect(await pm('lang')).toBe('Usage: /pm lang en, /pm lang zh-TW or /pm lang auto (follow the system). Now: en.')

  refusal = 'locked by policy'
  expect(await pm('lang zh-TW')).toBe('看板語言已在這個 Session 改為 zh-TW，但無法存進設定（locked by policy）；下次啟動會恢復原設定。')
  expect(await board()).toMatch(/^# 專案狀態報告：/)
})

test('the board stays open until the person closes it: after a restart, an unload, or a window too narrow', ZH, async ($, on) => {
  const files: Files = new Map()
  const clock = mock.clock(on, { now: NOW })
  const panes: Pane[] = []
  world(on, 'local_me', files, [], undefined, [], panes)
  on('prompt.submit', ($, e) => ({ text: e.text }))
  const board = async () => String(((await $.command.run({ command: 'board', args: '' } as never)) as { text?: unknown }).text)
  const isUp = () => panes.some(pane => pane.id === 'project-pm')
  const kept = () => JSON.parse(files.get(`${DIR}/sessions/local_me.json`)!).isBoardOpen
  await $.session.start(START)
  // Not the PM, nothing said yet: no board.
  expect(isUp()).toBe(false)

  expect(await board()).toBe('已開啟專案看板。')
  expect(isUp()).toBe(true)
  expect(kept()).toBe(true)

  // The process restarts (the app resumes a session it stopped): a new process has no panes.
  panes.length = 0
  await $.session.start(START)
  expect(isUp()).toBe(true)

  // The engine drops it: the person's next prompt brings it back, and so does the poll.
  panes.length = 0
  await $.prompt.submit({ text: '看板呢？' } as never)
  expect(isUp()).toBe(true)
  panes.length = 0
  await clock.advance(31_000)
  expect(isUp()).toBe(true)
  // Gone again at once: the poll waits five minutes before it tries again.
  panes.length = 0
  await clock.advance(31_000)
  expect(isUp()).toBe(false)
  await clock.advance(5 * 60_000)
  expect(isUp()).toBe(true)

  // Opened unasked on a narrow window, it waits undrawn: /board places it rather than closing it.
  panes[0]!.isPlaced = false
  expect(await board()).toBe('已開啟專案看板。')
  expect(panes[0]!.isPlaced).toBe(true)
  // So does the person's next prompt.
  panes[0]!.isPlaced = false
  await $.prompt.submit({ text: '再看一次。' } as never)
  expect(panes[0]!.isPlaced).toBe(true)

  // /board turns it off: it stays closed, through prompts, the poll and a restart.
  expect(await board()).toBe('已收合專案看板，再次執行 /board 可重新開啟。')
  expect(isUp()).toBe(false)
  expect(kept()).toBe(false)
  await $.prompt.submit({ text: '繼續。' } as never)
  await clock.advance(6 * 60_000)
  await $.session.start(START)
  expect(isUp()).toBe(false)

  // And on again.
  expect(await board()).toBe('已開啟專案看板。')
  expect(isUp()).toBe(true)
  expect(kept()).toBe(true)
})

test("the person's close keeps the board closed; the engine's unload does not", () => {
  const close = (kind: string, id = 'project-pm') => closesBoard({ id, origin: { kind } })
  expect(close('person')).toBe(true)
  expect(close('plugin')).toBe(true)
  expect(close('unload')).toBe(false)
  // Another pane of the mod's, were there one, is not the board.
  expect(close('person', 'something-else')).toBe(false)
})

test('a new process opens the board as the person left it', ZH, async ($, on) => {
  const files: Files = new Map()
  files.set(`${DIR}/sessions/local_me.json`, JSON.stringify(track('local_me', { isBoardOpen: true })))
  mock.clock(on, { now: NOW })
  const panes: Pane[] = []
  world(on, 'local_me', files, [], undefined, [], panes)
  await $.session.start(START)
  expect(panes.map(pane => pane.id)).toEqual(['project-pm'])
})

test('the PM gets its board at the start unless the person closed it', ZH, async ($, on) => {
  const files: Files = new Map()
  files.set(PROJECT_FILE, JSON.stringify({ key: projectKey(PROJECT), name: 'Acme 商店後台', path: PROJECT, pmId: 'local_pm', isDismissed: false, ledger: [], nextId: 1 }))
  files.set(`${DIR}/sessions/local_pm.json`, JSON.stringify(track('local_pm', { isBoardOpen: false })))
  const clock = mock.clock(on, { now: NOW })
  const panes: Pane[] = []
  world(on, 'local_pm', files, [], undefined, [], panes)
  on('prompt.submit', ($, e) => ({ text: e.text }))
  await $.session.start(START)
  await $.prompt.submit({ text: '看一下。' } as never)
  await clock.advance(6 * 60_000)
  expect(panes).toEqual([])

  // /pm opens it again, and it is kept open.
  await $.command.run({ command: 'pm', args: '' } as never)
  expect(panes.map(pane => pane.id)).toEqual(['project-pm'])
  expect(JSON.parse(files.get(`${DIR}/sessions/local_pm.json`)!).isBoardOpen).toBe(true)
})

test('the PM with nothing said gets its board at the start', ZH, async ($, on) => {
  const files: Files = new Map()
  files.set(PROJECT_FILE, JSON.stringify({ key: projectKey(PROJECT), name: 'Acme 商店後台', path: PROJECT, pmId: 'local_pm', isDismissed: false, ledger: [], nextId: 1 }))
  mock.clock(on, { now: NOW })
  const panes: Pane[] = []
  world(on, 'local_pm', files, [], undefined, [], panes)
  await $.session.start(START)
  expect(panes.map(pane => [pane.id, pane.title])).toEqual([['project-pm', 'Acme 商店後台 · PM']])
})

test('a quiet PM asks again only what can have changed', ZH, async ($, on) => {
  const files: Files = new Map()
  files.set(PROJECT_FILE, JSON.stringify({ key: projectKey(PROJECT), name: 'Acme 商店後台', path: PROJECT, pmId: 'local_pm', isDismissed: false, ledger: [], nextId: 1 }))
  // A session of this project waiting on CI GitHub knows nothing about, and one of another project with a push left.
  files.set(`${DIR}/sessions/local_open.json`, JSON.stringify(track('local_open', { lastAnswer: '已 push 3fa1c2e，CI 還在跑。' })))
  files.set(`${DIR}/sessions/local_other.json`, JSON.stringify(track('local_other', { cwd: 'C:\Users\dev\Projects\Weather app', lastAnswer: '已 commit 9b8c7d6，還沒 push。' })))
  const clock = mock.clock(on, { now: NOW })
  const asked: string[] = []
  const host: Host = argv => {
    asked.push(argv[0] === 'gh' ? `gh ${argv[1]} ${argv[2]}` : `git ${argv[1]}`)
    if (argv[0] === 'gh') return { exitCode: 0, stdout: '[]' }
    if (argv[1] === 'rev-parse') return { exitCode: 0, stdout: '3fa1c2e0000000000000000000000000000000ab' }
    return { exitCode: 1, stdout: '' }
  }
  const counts: Counts = { reads: 0, calls: [], writes: [] }
  world(on, 'local_pm', files, [], host, [], [], counts)
  await $.session.start(START)
  await clock.advance(1000)
  // The first round asks GitHub about this project's CI; the other project's push is the other project's PM's.
  expect(asked.filter(a => a.startsWith('gh'))).toEqual(['gh run list'])
  // Its transcript is kept under its desktop id, for its next process.
  expect(JSON.parse(files.get(`${DIR}/transcripts.json`)!)).toEqual({ 'transcript-local_pm': 'local_pm' })
  const at = { asked: asked.length, reads: counts.reads, calls: counts.calls.length, writes: counts.writes!.length }

  // Ten quiet minutes: the app's list each round, and nothing else read, run or written.
  for (let i = 0; i < 20; i++) await clock.advance(30_000)
  expect(asked.slice(at.asked)).toEqual([])
  expect(counts.reads - at.reads).toBe(0)
  expect(counts.writes!.slice(at.writes)).toEqual([])
  expect(counts.calls.slice(at.calls).filter(c => c !== 'list_sessions')).toEqual([])
  expect(counts.calls.slice(at.calls).length).toBe(20)

  // An unknown answer is asked again after ten minutes.
  await clock.advance(30_000)
  expect(asked.slice(at.asked).filter(a => a.startsWith('gh'))).toEqual(['gh run list'])

  // The board tool over every project asks about the other project's push too.
  const before = asked.length
  await $.tool.call({ tool: 'mcp__project-pm__board', scope: 'all' } as never)
  expect(asked.slice(before).filter(a => a.startsWith('git')).length).toBeGreaterThan(0)
})

test("a resumed session draws its board at once, before the app's tools reach it", ZH, async ($, on) => {
  const files: Files = new Map()
  files.set(PROJECT_FILE, JSON.stringify({ key: projectKey(PROJECT), name: 'Acme 商店後台', path: PROJECT, pmId: 'local_pm', isDismissed: false, ledger: [], nextId: 1 }))
  files.set(`${DIR}/sessions/local_pm.json`, JSON.stringify(track('local_pm', {})))
  // What the session's last process kept: its transcript's desktop id, and its last round.
  files.set(`${DIR}/transcripts.json`, JSON.stringify({ 'transcript-local_pm': 'local_pm' }))
  const kept = { list: [{ id: 'local_open', title: '商品列表頁', cwd: PROJECT, isRunning: false, lastActivityAt: '2026-10-17T11:50:00.000Z', isPinned: false, hasOpenPr: false }], fetchedAt: NOW - 60_000, error: null }
  files.set(`${DIR}/rounds/local_pm.json`, JSON.stringify({ sessions: kept, lastWords: {}, ciChecks: {}, pushChecks: {} }))
  const clock = mock.clock(on, { now: NOW })
  const panes: Pane[] = []
  const counts: Counts = { reads: 0, calls: [], isAppAway: true }
  world(on, 'local_pm', files, [], undefined, [], panes, counts)
  await $.session.start(START)
  // The PM's board is up at the start, drawn from the last round.
  expect(panes.map(pane => [pane.id, pane.title])).toEqual([['project-pm', 'Acme 商店後台 · PM']])
  const board = async () => String(((await $.tool.call({ tool: 'mcp__project-pm__board', include_done: true } as never)) as { result?: unknown }).result)
  expect(await board()).toMatch(/商品列表頁 \(local_open\)/)

  // The first round finds no app yet.
  await clock.advance(1_000)
  // The person looks at it and the app's tools arrive: a round follows within seconds, not at the next poll.
  counts.isAppAway = false
  const asked = counts.calls.length
  await clock.advance(3_000)
  expect(counts.calls.slice(asked)).toContain('list_sessions')
  // And it knows its transcript from now on.
  expect(JSON.parse(files.get(`${DIR}/transcripts.json`)!)).toEqual({ 'transcript-local_pm': 'local_pm' })
})

test('sessions of a project with a PM are asked to declare their delivery; other projects hear nothing', ZH, async ($, on) => {
  const COMPOSE = { model: 'claude-opus-5-5', promptModel: 'claude-opus-5-5', surfaces: ['desktop'] as const, tools: [], outputStyle: null, traits: [] }
  const files: Files = new Map()
  const clock = mock.clock(on, { now: NOW })
  world(on, 'local_open', files)
  on('prompt.compose', () => ({ sections: [] }))
  // No PM for this project yet: nothing is added.
  expect((await $.prompt.compose(COMPOSE)).sections).toEqual([])

  // Once the project has a PM, its other sessions are asked for one fixed line at their end.
  files.set(PROJECT_FILE, JSON.stringify({ key: projectKey(PROJECT), name: 'Acme 商店後台', path: PROJECT, pmId: 'local_pm', isDismissed: false, ledger: [], nextId: 1 }))
  await $.command.run({ command: 'board', args: '' } as never)
  await clock.advance(31_000)
  const sections = (await $.prompt.compose(COMPOSE)).sections
  expect(sections.map(one => one.id)).toEqual(['project-pm:delivery'])
  expect(sections[0]!.text).toMatch(/交付：不需要部署\n交付：已部署（版本或位置）\n交付：待部署（等什麼）/)
})

// ── T-111: a session learns that its project got a PM, or another one, after it started ──

/**
 * A session (local_open) of a project no session is the PM of yet, and then `claimBy(id)`: another session becomes its
 * PM, in the mod's copy of the project or in the core's (`where`). `reads` counts the reads of the project's files.
 */
async function lateWorld($: Parameters<TestBody>[0], on: On, where: 'mod' | 'core' = 'mod') {
  const files: Files = new Map()
  const file = where === 'mod' ? PROJECT_FILE : `C:/home/.project-pm/projects/${keyFile(projectKey(PROJECT))}.json`
  const tools: string[] = []
  const sent: string[] = []
  const toasts: string[] = []
  const reads = { n: 0 }
  const clock = mock.clock(on, { now: NOW })
  on('session.send', ($, e) => {
    sent.push(e.to)

    return { isDelivered: false, reason: 'did not accept it' }
  })
  on('ui.toast', ($, e) => {
    toasts.push(e.text)

    return { value: undefined } as never
  })
  on('prompt.compose', () => ({ sections: [] }))
  on('prompt.submit', ($, e) => ({ text: e.text }) as never)
  // The files' mtimes as the folder's listing gives them (world, fs.list).
  on('fs.stat', ($, e) => {
    const text = files.get(norm(e.path))
    if (text === undefined) throw new Error(`ENOENT ${e.path}`)

    return { value: { kind: 'file' as const, size: text.length, mtimeMs: text.length, isLink: false } }
  })
  const counts: Counts = {
    reads: 0,
    calls: [],
    read: e => {
      if (norm(e.path) === file) reads.n += 1

      return undefined
    },
  }
  world(on, 'local_open', files, [], () => null, tools, [], counts)
  // Each write is longer than the last: a file's length stands in for its mtime, which never comes back.
  let writes = 0
  const claimBy = (id: string | null) => {
    writes += 1
    files.set(file, JSON.stringify({ key: projectKey(PROJECT), name: 'Acme 商店後台', path: PROJECT, pmId: id, isDismissed: false, ledger: [], nextId: 1 }) + ' '.repeat(20 * writes))
    if (id) files.set(`${DIR}/sessions/${id}.json`, JSON.stringify(track(id, { inbox: 1 })))
  }
  const say = (text: string) => $.prompt.submit({ text } as never)
  const sections = async () => (await $.prompt.compose({ model: 'claude-opus-5-5', promptModel: 'claude-opus-5-5', surfaces: ['desktop'] as const, tools: [], outputStyle: null, traits: [] })).sections.map(one => one.id)
  const pmOf = () => JSON.parse(files.get(file)!).pmId as string | null

  return { files, tools, sent, toasts, reads, counts, clock, claimBy, say, sections, pmOf }
}

for (const where of ['mod', 'core'] as const) {
  test(`T-111: a session opened before its project got a PM learns of it on its next prompt, and reads the project only when it changed (${where})`, ZH, async ($, on) => {
    const { tools, sent, reads, claimBy, say, sections } = await lateWorld($, on, where)
    await $.session.start(START)
    await say('列表頁加匯出 CSV')
    expect(await sections()).toEqual([])
    expect(tools).toEqual([])

    claimBy('local_pm')
    await say('繼續')
    expect(tools).toEqual(['report'])
    expect(await sections()).toEqual(['project-pm:delivery'])
    await $.tool.call({ tool: 'mcp__project-pm__report', status: 'done', summary: '匯出 CSV 完成', delivery: 'not_needed' } as never)
    expect(sent).toEqual(['local_pm'])

    // Nothing changed since: the project is not read again.
    const before = reads.n
    await say('再看一次')
    await say('謝謝')
    expect(reads.n).toBe(before)
  })
}

test('T-111: after the PM handed over, an older session tells the new PM from its next prompt on', ZH, async ($, on) => {
  const { sent, claimBy, say } = await lateWorld($, on)
  claimBy('local_pm')
  await $.session.start(START)
  await say('列表頁加匯出 CSV')
  claimBy('local_pm_next')
  await say('繼續')
  await $.tool.call({ tool: 'mcp__project-pm__report', status: 'done', summary: '匯出 CSV 完成', delivery: 'not_needed' } as never)
  expect(sent).toEqual(['local_pm_next'])
})

for (const [lang, opts] of [['zh', ZH], ['en', { options: { language: 'en' } }]] as const) {
  test(`T-111: the band's buttons take the role from no PM: one that came since is left in place, and said (${lang})`, opts, async ($, on) => {
    const { toasts, counts, claimBy, pmOf } = await lateWorld($, on)
    await $.session.start(START)
    // The one that takes the role asks first, and nobody answers here; the one that starts a new chat only says so (T-230).
    const taken = {
      'pm:here': lang === 'zh' ? '什麼都沒有改：「Acme 商店後台」的 PM 還是另一個 Claude Code 對話。之後想換成這個對話，再說一次「當 PM」。' : 'Nothing was changed: the PM of "Acme 商店後台" is still another Claude Code chat. To make it this chat later, say "Be the PM" again.',
      'pm:start': lang === 'zh' ? '「Acme 商店後台」已有 PM，沒有變更。要換成這個對話，請說「當 PM」。' : '"Acme 商店後台" already has a PM; nothing changed. To make this chat the PM instead, say "Be the PM".',
    }
    for (const key of ['pm:here', 'pm:start'] as const) {
      const ui = await $.ui.mount({ plugin: 'project-pm', surface: 'desktop', component: 'AbovePrompt', props: BAND_PROPS } as never)
      expect(await ui.find({ key })).toBeDefined()
      claimBy('local_pm')
      await ui.press({ key })
      expect(pmOf()).toBe('local_pm')
      expect(counts.calls).not.toContain('start_session')
      expect(toasts.splice(0)).toEqual([taken[key]])
      // The offer is gone with it.
      expect(await ui.find({ key })).toBeUndefined()
      await ui.unmount()
      // The PM steps down: the band offers the role again.
      claimBy(null)
      await $.prompt.submit({ text: '繼續' } as never)
    }

    // No PM: the button makes this session the PM, as before.
    const ui = await $.ui.mount({ plugin: 'project-pm', surface: 'desktop', component: 'AbovePrompt', props: BAND_PROPS } as never)
    await ui.press({ key: 'pm:here' })
    expect(pmOf()).toBe('local_open')
    await ui.unmount()
  })
}

test('T-111: the band stops offering the role within a poll of another session taking it, with no prompt', ZH, async ($, on) => {
  const { clock, claimBy } = await lateWorld($, on)
  await $.session.start(START)
  const ui = await $.ui.mount({ plugin: 'project-pm', surface: 'desktop', component: 'AbovePrompt', props: BAND_PROPS } as never)
  expect(await ui.find({ key: 'pm:here' })).toBeDefined()
  claimBy('local_pm')
  await clock.advance(31_000)
  expect(await ui.find({ key: 'pm:here' })).toBeUndefined()
  await ui.unmount()
})

test('T-111: /pm still takes the role over from another PM, once the person agreed (T-230)', ZH, async ($, on) => {
  const { claimBy, pmOf } = await lateWorld($, on)
  on('tool.call', { tool: 'AskUserQuestion' }, ($, e) => ({ result: { questions: [], answers: { [(e as unknown as { questions: { question: string }[] }).questions[0]!.question]: '由這個對話接手' } } }) as never)
  await $.session.start(START)
  claimBy('local_pm')
  const said = String(((await $.command.run({ command: 'pm', args: '' } as never)) as { text?: unknown }).text)
  expect(said).toContain('這個對話接手當「Acme 商店後台」的 PM 了')
  // Whom it was taken from is said in words, never by its id.
  expect(said).not.toContain('local_pm')
  expect(pmOf()).toBe('local_open')
})

test('a session running an older copy than the installed one reloads, and only then', () => {
  const root = String.raw`C:\Users\dev\.claude\plugins\cache\acme-mods\project-pm\0.5.1`
  const listing = (path: string) => ({
    version: 2,
    plugins: {
      'project-pm@acme-mods': [{ scope: 'user', installPath: path, version: path.split(/[\\/]/).at(-1) }],
      'project-pm@other-market': [{ scope: 'user', installPath: String.raw`C:\elsewhere\project-pm\9.9.9`, version: '9.9.9' }],
    },
  })

  // The same copy: nothing to do.
  expect(isReplaced(installOf(listing(root), 'project-pm', root), root)).toBe(false)
  // A newer copy of the same marketplace's plugin: reload.
  const newer = installOf(listing(String.raw`C:\Users\dev\.claude\plugins\cache\acme-mods\project-pm\0.6.0`), 'project-pm', root)
  expect(isReplaced(newer, root)).toBe(true)
  expect(newer?.version).toBe('0.6.0')
  // A copy run from a mods folder or --plugin-dir is never replaced by an install.
  expect(installOf(listing(root), 'project-pm', String.raw`C:\Users\dev\.claude\local-mods\project-pm`)).toBe(null)
  // The same version installed again into the same folder: reload once it was updated since this copy saw it.
  const again = { plugins: { 'project-pm@acme-mods': [{ scope: 'user', installPath: root, lastUpdated: '2026-11-06T09:00:00.000Z' }] } }
  expect(isReplaced(installOf(again, 'project-pm', root), root, '2026-11-06T09:00:00.000Z')).toBe(false)
  expect(isReplaced(installOf(again, 'project-pm', root), root, '2026-10-20T02:27:00.000Z')).toBe(true)
  // Uninstalled: nothing to reload into.
  expect(isReplaced(installOf({ plugins: {} }, 'project-pm', root), root)).toBe(false)
})

test('a report sets the status by its fields; its free text never reads as something it did not report', () => {
  const session = { id: 'local_open', title: '商品列表頁', cwd: PROJECT, isRunning: false, lastActivityAt: new Date(NOW - 5 * 60000).toISOString(), isPinned: false, hasOpenPr: false }
  const reported = (input: Record<string, unknown>, extra: object = {}) =>
    statusOf(session, track('local_open', { report: reportOf(input), reportAt: NOW, ...extra }) as never, undefined, NOW)

  expect(reported({ status: 'waiting_ci', summary: '匯出 CSV 已推上 main', ci: 'https://github.com/acme/shop/actions/runs/12345678901' })).toBe('ci')
  expect(reported({ status: 'waiting_user', summary: '要一起發 2.3.1 嗎' })).toBe('asking')
  expect(reported({ status: 'blocked', summary: '等設計稿' })).toBe('open')
  expect(reported({ status: 'in_progress', summary: '做了一半' })).toBe('open')
  expect(reported({ status: 'waiting_release', summary: '改好了，還沒部署' })).toBe('unreleased')
  expect(reported({ status: 'done', summary: '完成', delivery: 'pending' })).toBe('unreleased')
  expect(reported({ status: 'done', summary: '完成', delivery: 'released' })).toBe('done')
  // What the summary says is not read: "CI 還在跑" in a done report is no CI running.
  expect(reported({ status: 'done', summary: '修好「CI 還在跑」被誤判的問題', delivery: 'not_needed' })).toBe('done')
  // The report outranks the words of the same turn.
  expect(reported({ status: 'done', summary: '完成', delivery: 'not_needed' }, { lastAnswer: '已推上 main，CI 還在跑，通過後才會部署。' })).toBe('done')

  expect(reportOf({ status: 'finished', summary: 'x' })).toBe(null)
  expect(reportOf({ status: 'done', summary: '  完成  ', commit: 'commit 3FA1C2E', delivery: 'maybe' })).toEqual({ status: 'done', summary: '完成', commit: '3fa1c2e' })
  expect(reportWords({ status: 'waiting_ci', summary: '', ci: 'run 12345678901', commit: '3fa1c2e' })).toBe('CI is still running (run 12345678901) for commit 3fa1c2e.\nCommitted as 3fa1c2e.')
})

test('a session of a project with a PM gets the report tool, keeps its report and tells the PM at once', ZH, async ($, on) => {
  const files: Files = new Map()
  const tools: string[] = []
  const sent: { to: string; text: string }[] = []
  files.set(PROJECT_FILE, JSON.stringify({ key: projectKey(PROJECT), name: 'Acme 商店後台', path: PROJECT, pmId: 'local_pm', isDismissed: false, ledger: [], nextId: 1 }))
  // The PM's mod takes update messages in.
  files.set(`${DIR}/sessions/local_pm.json`, JSON.stringify(track('local_pm', { inbox: 1 })))
  mock.clock(on, { now: NOW })
  on('session.send', ($, e) => {
    sent.push({ to: e.to, text: e.text })

    return { isDelivered: true }
  })
  world(on, 'local_open', files, [], () => null, tools)
  await $.session.start(START)
  expect(tools).toContain('report')

  const answer = await $.tool.call({ tool: 'mcp__project-pm__report', status: 'waiting_ci', summary: '匯出 CSV 已推上 main', commit: '3fa1c2e' } as never)
  expect(String((answer as { result?: unknown }).result)).toBe('已回報給 PM：waiting_ci。')
  const kept = JSON.parse(files.get(`${DIR}/sessions/local_open.json`)!)
  expect(kept.report).toEqual({ status: 'waiting_ci', summary: '匯出 CSV 已推上 main', commit: '3fa1c2e' })
  expect(kept.inbox).toBe(1)
  // Waiting on CI is no key state (T-57): the PM's board reads it at its next round, and the PM is not sent a thing.
  expect(sent).toEqual([])
  // Done is: the PM is told now, by id only: its board reads the track from disk.
  await $.tool.call({ tool: 'mcp__project-pm__report', status: 'done', summary: '匯出 CSV 完成', commit: '3fa1c2e', delivery: 'not_needed' } as never)
  expect(sent).toEqual([{ to: 'local_pm', text: '[project-pm:update] {"id":"local_open"}' }])

  const refused = await $.tool.call({ tool: 'mcp__project-pm__report', status: 'finished', summary: 'x' } as never)
  expect(String((refused as { result?: unknown }).result)).toMatch(/status 要是 done/)
})

test('a PM whose mod cannot take updates in is not sent them, and the PM itself never reports', ZH, async ($, on) => {
  const files: Files = new Map()
  const tools: string[] = []
  const sent: string[] = []
  files.set(PROJECT_FILE, JSON.stringify({ key: projectKey(PROJECT), name: 'Acme 商店後台', path: PROJECT, pmId: 'local_oldpm', isDismissed: false, ledger: [], nextId: 1 }))
  // An older PM: its track has no inbox, so a message would start a turn there.
  files.set(`${DIR}/sessions/local_oldpm.json`, JSON.stringify(track('local_oldpm', {})))
  mock.clock(on, { now: NOW })
  on('session.send', ($, e) => {
    sent.push(e.to)

    return { isDelivered: true }
  })
  world(on, 'local_open', files, [], () => null, tools)
  await $.session.start(START)
  await $.tool.call({ tool: 'mcp__project-pm__report', status: 'done', summary: '完成', delivery: 'not_needed' } as never)
  expect(JSON.parse(files.get(`${DIR}/sessions/local_open.json`)!).report.status).toBe('done')
  expect(sent).toEqual([])
})

test('the PM takes an update in without a turn and its board reads the session at once', ZH, async ($, on) => {
  const files: Files = new Map()
  const counts: Counts = { reads: 0, calls: [] }
  files.set(PROJECT_FILE, JSON.stringify({ key: projectKey(PROJECT), name: 'Acme 商店後台', path: PROJECT, pmId: 'local_pm', isDismissed: false, ledger: [], nextId: 1 }))
  const clock = mock.clock(on, { now: NOW })
  on('session.receive', ($, e) => ({ text: e.text }))
  world(on, 'local_pm', files, [], () => null, [], [], counts)
  await $.session.start(START)
  await clock.advance(1_000)

  // The session wrote its report, then told the PM.
  files.set(`${DIR}/sessions/local_open.json`, JSON.stringify(track('local_open', { report: { status: 'waiting_user', summary: '要一起發 2.3.1 嗎？' }, reportAt: NOW })))
  const calls = counts.calls.length
  const taken = await $.session.receive({
    origin: { kind: 'peer', plugin: 'project-pm' },
    text: '<cross-session-message from="local_open" name="商品列表頁">\n[project-pm:update] {"id":"local_open"}\n</cross-session-message>',
  } as never)
  expect(taken).toEqual({ consumed: 'project-pm: update from local_open' })
  await clock.advance(200)
  // A round ran at once, not at the next 30-second poll.
  expect(counts.calls.slice(calls)).toContain('list_sessions')
  const board = String(((await $.tool.call({ tool: 'mcp__project-pm__board' } as never)) as { result?: unknown }).result)
  expect(board).toMatch(/\[待回覆\] 「商品列表頁」\(local_open\) 等待使用者決策：要一起發 2\.3\.1 嗎？/)
  expect(board).toMatch(/回報：\[waiting_user\] 要一起發 2\.3\.1 嗎？/)

  // Anything else a peer sends goes on to the model as before.
  const other = await $.session.receive({ origin: { kind: 'peer' }, text: '幫我看一下 PR' } as never)
  expect(other).toEqual({ text: '幫我看一下 PR' })
})

// ── T-57: a session sends its PM an update only on entering 待驗收, 卡住 or 交接 ──

test('the key states a PM hears of at once: done for QA, stuck or waiting on the user, a hand-over', () => {
  expect(keyStateOf({ status: 'done', summary: '匯出 CSV 做完了' })).toBe('verify')
  expect(keyStateOf({ status: 'blocked', summary: '缺測試帳號' })).toBe('blocked')
  // Waiting on the user's decision stops the work until the PM brings it to the user (PM rule 7): stuck as well.
  expect(keyStateOf({ status: 'waiting_user', summary: '要一起發 2.3.1 嗎？' })).toBe('blocked')
  for (const status of ['in_progress', 'waiting_ci', 'waiting_release'] as const) expect(keyStateOf({ status, summary: 'x' })).toBe(null)
  expect(keyStateOf(null)).toBe(null)
  expect(keyStateOf(undefined, '改好了，等 CI。')).toBe(null)
  // The hand-over line, in either language, in the report's summary or as the first line of the answer.
  expect(keyStateOf({ status: 'in_progress', summary: '[交接, 3fa1c2e] 筆記在 notes.md' })).toBe('handover')
  expect(keyStateOf({ status: 'done', summary: '[handover, 3fa1c2e] notes in notes.md' })).toBe('handover')
  expect(keyStateOf(null, '[交接，3fa1c2e] 筆記寫好了\n分支 feature/x')).toBe('handover')
  expect(keyStateOf(null, '[Hand-over] notes written')).toBe('handover')
  // As Markdown wraps it: the role text shows the line in backticks, so a model may copy them; bold; a quote.
  expect(keyStateOf(null, '`[交接, 3fa1c2e]` 筆記寫好了')).toBe('handover')
  expect(keyStateOf(null, '**[handover, 3fa1c2e]** notes written')).toBe('handover')
  expect(keyStateOf({ status: 'in_progress', summary: '> [交接, 3fa1c2e] 筆記在 notes.md' })).toBe('handover')
  // Not a hand-over: a Markdown link that opens with the word, the words elsewhere than the first line's start, or a
  // word that only begins the same.
  expect(keyStateOf(null, '[Handover](notes.md) is ready for review')).toBe(null)
  expect(keyStateOf(null, '[交接](C:\\Users\\dev\\notes.md) 的格式說明')).toBe(null)
  expect(keyStateOf(null, '下一步是交接給 [交接, sha] 的 Session')).toBe(null)
  expect(keyStateOf(null, '[handovers, 3fa1c2e]')).toBe(null)
})

/** A child session of a project whose PM takes updates in; `answer` is what the PM's mod answers a send. */
function childWorld($: Parameters<TestBody>[0], on: On, answer: { isDelivered: true } | { isDelivered: false; reason: string }, extra: { files?: Files; tools?: string[]; counts?: Counts } = {}) {
  const files = extra.files ?? new Map()
  const sent: string[] = []
  const logs: string[] = []
  files.set(PROJECT_FILE, JSON.stringify({ key: projectKey(PROJECT), name: 'Acme 商店後台', path: PROJECT, pmId: 'local_pm', isDismissed: false, ledger: [], nextId: 1 }))
  if (!files.has(`${DIR}/sessions/local_pm.json`)) files.set(`${DIR}/sessions/local_pm.json`, JSON.stringify(track('local_pm', { inbox: 1 })))
  const clock = mock.clock(on, { now: NOW })
  on('session.send', ($, e) => {
    sent.push(`${e.to} ${e.text}`)

    return answer
  })
  on('ui.log', ($, e) => {
    logs.push(JSON.stringify(e))

    return { value: undefined }
  })
  on('tool.call', { tool: 'mcp__ccd_turn__update_plan' }, () => ({ result: 'ok' }))
  on('turn.start', ($, e) => ({ turnId: e.turnId }))
  on('turn.complete', () => ({ text: '' }))
  world(on, 'local_open', files, [], () => null, extra.tools ?? [], [], extra.counts)
  const report = (status: string, summary: string) => $.tool.call({ tool: 'mcp__project-pm__report', status, summary } as never)
  let n = 0
  /** One whole turn of the main conversation: its start, the reports made in it, its end with `answer`. */
  const turn = async (answer: string, ...reports: [string, string][]) => {
    const turnId = `t${++n}`
    await $.turn.start({ text: '', turnId } as never)
    for (const [status, summary] of reports) await report(status, summary)
    await clock.advance(1_000)
    await $.turn.complete({ answer, durationMs: 1, isAborted: false, turnId, reason: 'answer' } as never)
  }

  return { files, sent, logs, clock, report, turn }
}

const CONSUMED = { isDelivered: false, reason: 'The recipient did not accept the message.' } as const
const UPDATE = 'local_pm [project-pm:update] {"id":"local_open"}'

for (const [lang, handover] of [['zh-TW', '[交接, 3fa1c2e] 筆記在 C:\\Users\\dev\\notes.md'], ['en', '[handover, 3fa1c2e] notes at C:\\Users\\dev\\notes.md']] as const) {
  test(`a session sends its PM an update only on entering a key state, once each time (${lang})`, { options: { language: lang } }, async ($, on) => {
    const { files, sent, turn } = childWorld($, on, CONSUMED)
    await $.session.start(START)

    // Work in progress, a task list, CI, a release: the board shows them at its next round; the PM is not sent a thing.
    await $.tool.call({ tool: 'mcp__ccd_turn__update_plan', items: [{ content: 'export', status: 'in_progress' }] } as never)
    await turn('Half way.', ['in_progress', 'half way'])
    await turn('CI is running.', ['waiting_ci', 'pushed, CI running'])
    await turn('Not released yet.', ['waiting_release', 'done, not released'])
    expect(sent).toEqual([])

    // Done, waiting for QA: the PM hears of it once, not again at the end of the same turn.
    await turn('Done.', ['done', 'export done'])
    expect(sent).toEqual([UPDATE])
    // Asked again, reported done again without leaving it: nothing new to hear.
    await turn('Still done.', ['done', 'export done, re-checked'])
    expect(sent).toEqual([UPDATE])

    // A turn without a report leaves it; stuck enters another key state.
    await turn('Looking at the next item.')
    await turn('Blocked.', ['blocked', 'no test account'])
    expect(sent).toEqual([UPDATE, UPDATE])
    // Waiting on the user's decision is stuck as well: no second update while it stays stuck.
    await turn('Ship 2.3.1 too?', ['waiting_user', 'ship 2.3.1 too?'])
    expect(sent).toEqual([UPDATE, UPDATE])

    // The hand-over line as the first line of the answer, with no report: the PM hears of it.
    await turn(`${handover}\nbranch feature/export`)
    expect(sent).toEqual([UPDATE, UPDATE, UPDATE])
    expect(JSON.parse(files.get(`${DIR}/sessions/local_open.json`)!).keyState).toEqual({ state: 'handover' })
  })

  test(`a PM whose mod let an update through to its conversation is sent no more until its mod runs again (${lang})`, { options: { language: lang } }, async ($, on) => {
    // Delivered: the update was queued for the PM's model, so it started a turn there instead of being taken in.
    const { files, sent, logs, clock, turn } = childWorld($, on, { isDelivered: true })
    await $.session.start(START)
    const said = () => logs.filter(l => (lang === 'en' ? /did not take the update in/ : /沒有攔下更新訊息/).test(l))

    await turn('Done.', ['done', 'export done'])
    expect(sent).toEqual([UPDATE])
    expect(said().length).toBe(1)
    // The next key states wake that PM no more, past the recheck too, while its mod writes nothing.
    await turn('Next item.')
    await turn('Blocked.', ['blocked', 'no test account'])
    await clock.advance(6 * 60_000)
    await turn('Next item.')
    await turn('Done.', ['done', 'second export done'])
    expect(sent).toEqual([UPDATE])
    expect(said().length).toBe(1)

    // Its mod runs again (a turn's end wrote its track): at the next recheck it is sent updates again.
    files.set(`${DIR}/sessions/local_pm.json`, JSON.stringify(track('local_pm', { inbox: 1, turnAt: NOW + 7 * 60_000 })))
    await clock.advance(6 * 60_000)
    await turn('Next item.')
    await turn('Blocked.', ['blocked', 'no test account'])
    expect(sent).toEqual([UPDATE, UPDATE])
  })
}

test('a report made before the process ended mid-turn holds no key state on: the next turn without one leaves it', ZH, async ($, on) => {
  const files: Files = new Map()
  // What a process that ended before its turn did leaves on disk: a done report and its key state (either mod's form).
  files.set(`${DIR}/sessions/local_open.json`, JSON.stringify(track('local_open', { report: { status: 'done', summary: '完成' }, reportAt: NOW - 1_000, keyState: { state: 'verify', isReported: true, turnId: 't-gone' } })))
  const { sent, turn } = childWorld($, on, CONSUMED, { files })
  await $.session.start(START)

  await turn('接著做下一項。')
  await turn('做完了。', ['done', '第二項也做完了'])
  expect(sent).toEqual([UPDATE])
})

test("with the core's report tool too, a session tells its PM only on entering a key state", ZH, async ($, on) => {
  const files: Files = new Map()
  const { sent, report, turn } = childWorld($, on, CONSUMED, { files, tools: ['pm'], counts: coreServer(files, []) })
  on('tool.call', { tool: 'mcp__project-pm__report' }, () => ({ result: 'the core report' }))
  await $.session.start(START)

  expect(String(((await report('waiting_ci', '已推上 main，CI 在跑')) as { result?: unknown }).result)).toBe('the core report')
  await turn('CI 在跑。')
  expect(sent).toEqual([])
  await turn('做完了。', ['done', '做完了，等驗收'])
  expect(sent).toEqual([UPDATE])
})

test('a report the core refuses tells the PM nothing', ZH, async ($, on) => {
  const files: Files = new Map()
  const { sent, turn } = childWorld($, on, CONSUMED, { files, tools: ['pm'], counts: coreServer(files, []) })
  on('tool.call', { tool: 'mcp__project-pm__report' }, () => ({ result: '這個資料夾不是 git 專案', isError: true }))
  await $.session.start(START)

  await turn('做完了。', ['done', '做完了，等驗收'])
  expect(sent).toEqual([])
})

test('the development guidelines reach the PM and the sessions of its project, read fresh each turn', { options: { language: 'zh-TW', guidelines: '~/Documents/rules.md' } }, async ($, on) => {
  const COMPOSE = { model: 'claude-opus-5-5', promptModel: 'claude-opus-5-5', surfaces: ['desktop'] as const, tools: [], outputStyle: null, traits: [] }
  const files: Files = new Map()
  files.set(PROJECT_FILE, JSON.stringify({ key: projectKey(PROJECT), name: 'Acme 商店後台', path: PROJECT, pmId: 'local_pm', isDismissed: false, ledger: [], nextId: 1 }))
  const RULES = 'C:/home/Documents/rules.md'
  files.set(RULES, '\uFEFF# 準則\n\n- 只改要改的標的\n')
  mock.clock(on, { now: NOW })
  const logs: string[] = []
  on('ui.log', ($, e) => {
    logs.push(JSON.stringify(e))

    return { value: undefined }
  })
  world(on, 'local_pm', files)
  on('prompt.compose', () => ({ sections: [] }))
  await $.session.start(START)

  const rules = async () => (await $.prompt.compose(COMPOSE)).sections.find(one => one.id === 'project-pm:guidelines')?.text
  const first = await rules()
  expect(first).toMatch(/^# 開發準則/)
  expect(first).toMatch(/你是 PM/)
  // A request against the guidelines is asked about, as a one-time exception, and the file is not theirs to change.
  expect(first).toMatch(/問使用者這次是否要例外執行/)
  expect(first).toMatch(/例外只算這一次/)
  expect(first).toMatch(/只有使用者明確要求修改準則時才改/)
  expect(first).toMatch(/記在對應工作項目的備註/)
  expect(first).toMatch(/# 準則\n\n- 只改要改的標的$/)

  // An edit to the file reaches the next turn.
  files.set(RULES, '# 準則\n\n- 先寫重現測試')
  expect(await rules()).toMatch(/先寫重現測試$/)

  // A file that cannot be read adds nothing and is logged once.
  files.delete(RULES)
  expect(await rules()).toBeUndefined()
  expect(await rules()).toBeUndefined()
  expect(logs.filter(line => /讀不到開發準則/.test(line))).toHaveLength(1)
})

test('a session of a project with a PM gets the guidelines without the PM part; other projects get nothing', { options: { language: 'zh-TW', guidelines: 'docs/RULES.md' } }, async ($, on) => {
  const COMPOSE = { model: 'claude-opus-5-5', promptModel: 'claude-opus-5-5', surfaces: ['desktop'] as const, tools: [], outputStyle: null, traits: [] }
  const files: Files = new Map()
  const clock = mock.clock(on, { now: NOW })
  // A relative path is the project's own file.
  files.set(`${PROJECT.replace(/\\/g, '/')}/docs/RULES.md`, '- 一個 commit 只做一件事')
  world(on, 'local_open', files)
  on('prompt.compose', () => ({ sections: [] }))
  expect((await $.prompt.compose(COMPOSE)).sections).toEqual([])

  files.set(PROJECT_FILE, JSON.stringify({ key: projectKey(PROJECT), name: 'Acme 商店後台', path: PROJECT, pmId: 'local_pm', isDismissed: false, ledger: [], nextId: 1 }))
  await $.command.run({ command: 'board', args: '' } as never)
  await clock.advance(31_000)
  const sections = (await $.prompt.compose(COMPOSE)).sections
  expect(sections.map(one => one.id)).toEqual(['project-pm:delivery', 'project-pm:guidelines'])
  expect(sections[1]!.text).toMatch(/「Acme 商店後台」/)
  expect(sections[1]!.text).not.toMatch(/你是 PM/)
  expect(sections[1]!.text).toMatch(/一個 commit 只做一件事$/)
})

test('/pm guidelines sets, shows and clears the guidelines option', ZH, async ($, on) => {
  const files: Files = new Map()
  files.set(PROJECT_FILE, JSON.stringify({ key: projectKey(PROJECT), name: 'Acme 商店後台', path: PROJECT, pmId: 'local_pm', isDismissed: false, ledger: [], nextId: 1 }))
  files.set('C:/rules/dev.md', '- 先找根因')
  mock.clock(on, { now: NOW })
  const saved: { key: string; value: unknown }[] = []
  on('config.set', ($, e) => {
    saved.push({ key: e.key, value: e.value })

    return { value: e.value }
  })
  world(on, 'local_pm', files)
  await $.session.start(START)
  const pm = async (args: string) => String(((await $.command.run({ command: 'pm', args } as never)) as { text?: unknown }).text)

  expect(await pm('guidelines')).toMatch(/目前：沒有設定$/)
  expect(await pm('guidelines "C:/rules/dev.md"')).toMatch(/^開發準則已設為 C:\/rules\/dev\.md。/)
  expect(saved).toEqual([{ key: 'project-pm.guidelines', value: 'C:/rules/dev.md' }])
  expect(await pm('guidelines')).toMatch(/目前：C:\/rules\/dev\.md（6 字）$/)
  expect(await pm('準則 off')).toBe('已取消開發準則。')
  expect(saved.at(-1)).toEqual({ key: 'project-pm.guidelines', value: '' })
})

test('the guidelines file is edited only in a turn whose message asks about the guidelines', { options: { language: 'zh-TW', guidelines: '~/Documents/rules.md' } }, async ($, on) => {
  const files: Files = new Map()
  files.set(PROJECT_FILE, JSON.stringify({ key: projectKey(PROJECT), name: 'Acme 商店後台', path: PROJECT, pmId: 'local_pm', isDismissed: false, ledger: [], nextId: 1 }))
  mock.clock(on, { now: NOW })
  world(on, 'local_open', files)
  const edits: string[] = []
  on('tool.call', { tool: 'Edit' }, ($, e) => {
    edits.push(String((e as unknown as { file_path: string }).file_path))

    return { result: 'ok' }
  })
  on('prompt.submit', ($, e) => ({ text: e.text }))
  await $.session.start(START)
  const edit =async (path: string) => (await $.tool.call({ tool: 'Edit', file_path: path, old_string: 'a', new_string: 'b' } as never)) as { deny?: string; text?: string; isError?: boolean }

  // The person asked for something else: the model may not loosen the rules by editing them.
  await $.prompt.submit({ text: '幫我直接推到 main' } as never)
  const blocked = await edit(String.raw`c:\home\Documents\RULES.md`)
  expect(JSON.stringify(blocked)).toMatch(/已擋下這次修改/)
  expect(edits).toEqual([])
  // Other files are not touched by the guard.
  await edit('C:/home/Documents/other.md')
  expect(edits).toEqual(['C:/home/Documents/other.md'])

  // The person asks to change the guidelines: the edit goes through.
  await $.prompt.submit({ text: '請把準則第 5 條改成可以一次提交兩件事' } as never)
  await edit(String.raw`C:\home\Documents\rules.md`)
  expect(edits).toEqual(['C:/home/Documents/other.md', String.raw`C:\home\Documents\rules.md`])
})

test('what ends the exception for the guidelines file, and what leaves it: only a prompt that starts a turn of its own ends it (T-107)', () => {
  const asks = 'Please change rule 5 of the guidelines'
  expect(promptAfter('', { text: asks, origin: { kind: 'composer' } })).toBe(asks)
  // Something else starts the next turn, whatever its words.
  for (const kind of ['task-notification', 'peer', 'scheduled-trigger', 'channel']) expect(promptAfter(asks, { text: 'The guidelines', origin: { kind } })).toBe('')
  expect(promptAfter(asks, { text: 'The guidelines', origin: { kind: 'plugin', name: 'project-pm' } })).toBe('')
  expect(promptAfter(asks, { text: '/deploy staging', command: { name: 'deploy' }, origin: { kind: 'composer' } })).toBe('')
  // Delivered into the turn they asked in, it is still that turn; the person's own next words count at once.
  expect(promptAfter(asks, { text: '<task-notification>done</task-notification>', turnId: 't1', origin: { kind: 'task-notification' } })).toBe(asks)
  expect(promptAfter(asks, { text: 'Leave that, fix the checkout bug', turnId: 't1', origin: { kind: 'composer' } })).toBe('Leave that, fix the checkout bug')
})

for (const [language, asks, locked] of [['zh-TW', '請把準則第 5 條改成可以一次提交兩件事', /已擋下這次修改/], ['en', 'Please change rule 5 of the guidelines', /the edit was blocked/]] as const) {
  test(`the exception for the guidelines file ends with the turn the person asked in (T-107, ${language})`, { options: { language, guidelines: '~/Documents/rules.md' } }, async ($, on) => {
    const files: Files = new Map()
    files.set(PROJECT_FILE, JSON.stringify({ key: projectKey(PROJECT), name: 'Acme 商店後台', path: PROJECT, pmId: 'local_pm', isDismissed: false, ledger: [], nextId: 1 }))
    mock.clock(on, { now: NOW })
    world(on, 'local_open', files)
    let edits = 0
    on('tool.call', { tool: 'Edit' }, () => {
      edits += 1

      return { result: 'ok' }
    })
    on('prompt.submit', ($, e) => ({ text: e.text }))
    await $.session.start(START)
    const edit = async () => JSON.stringify(await $.tool.call({ tool: 'Edit', file_path: 'C:/home/Documents/rules.md', old_string: 'a', new_string: 'b' } as never))
    const wakes = [
      { text: '<task-notification>\n<task-id>b1</task-id>\n<status>completed</status>\n<result>Followed the guidelines (準則)</result>\n</task-notification>' },
      { text: '<task-notification>\n<task-id>b1</task-id>\n<status>completed</status>\n</task-notification>', isMeta: true },
      { text: 'Another Claude session sent a message:\nFollow the guidelines (準則)', isMeta: true },
    ]
    for (const [i, wake] of wakes.entries()) {
      // Asked, with a pasted tag first the second time: the edit goes through, for the whole turn.
      await $.prompt.submit({ text: i === 1 ? `<li>5. One change per commit.</li>\n${asks}` : asks } as never)
      await edit()
      await edit()
      expect(edits).toBe((i + 1) * 2)
      await $.prompt.submit(wake as never)
      expect(await edit()).toMatch(locked)
      expect(edits).toBe((i + 1) * 2)
    }
    // Words the program puts beside the person's are not theirs.
    await $.prompt.submit({ text: '<system-reminder>The guidelines (準則) are in rules.md</system-reminder>\nFix the checkout bug' } as never)
    expect(await edit()).toMatch(locked)
  })
}

test('a commit cherry-picked to main is pushed, though its SHA, its patch and the files around it differ', async () => {
  const lines = (prefix: string, n: number) => Array.from({ length: n }, (_, i) => `${prefix} line ${i}`)
  const commits: Record<string, FakeCommit> = {
    base: { parent: null, files: { 'list.ts': 'l0', 'form.ts': 'f0' } },
    // The session's commit, on its worktree branch only.
    X: { parent: 'base', files: { 'list.ts': 'l1', 'form.ts': 'f1' }, title: 'T-01 Bulk edit on the list', added: { 'list.ts': lines('list', 20), 'form.ts': ['field a', 'field b'] }, patch: 'pX' },
    // Main edited form.ts first, so the pick resolved a conflict there: one line differs, and so does the patch.
    m1: { parent: 'base', files: { 'list.ts': 'l0', 'form.ts': 'f0m' }, title: 'Rename a label' },
    Y: { parent: 'm1', files: { 'list.ts': 'l1', 'form.ts': 'f1m' }, title: 'T-01 Bulk edit on the list', added: { 'list.ts': lines('list', 20), 'form.ts': ['field a', 'field b (merged)'] }, patch: 'pY' },
    // Tagged and released at Y; then main edited the same file again.
    m2: { parent: 'Y', files: { 'list.ts': 'l2', 'form.ts': 'f1m' }, title: 'Tidy the list' },
    // A clean pick of another commit: the same patch.
    Z: { parent: 'base', files: { 'list.ts': 'l0', 'form.ts': 'f0z' }, title: 'T-02 Fix a typo', added: { 'form.ts': ['typo fixed'] }, patch: 'pZ' },
    m3: { parent: 'm2', files: { 'list.ts': 'l2', 'form.ts': 'f1mz' }, title: 'T-02 Fix a typo (picked)', added: { 'form.ts': ['typo fixed'] }, patch: 'pZ' },
    // The same title as X, but another change: not the same work.
    W: { parent: 'base', files: { 'list.ts': 'lw', 'form.ts': 'f0' }, title: 'T-01 Bulk edit on the list', added: { 'list.ts': lines('other', 20) }, patch: 'pW' },
  }
  const git = fakeGit(commits, { worktree: 'X', fix: 'Z', other: 'W' }, { 'origin/main': 'm3' })

  // Neither its SHA nor its blobs are on main, and its patch differs: its title and its lines are.
  expect(await isPushedContent(git, 'X')).toBe(true)
  // A clean pick: git cherry finds it by its patch.
  expect(await isPushedContent(git, 'Z')).toBe(true)
  expect(await isPushedContent(git, 'W')).toBe(false)
})

test('a released report is delivered, and the ledger closes it without force', ZH, async ($, on) => {
  const files: Files = new Map()
  const item = { id: 1, text: '清單批次修改', owner: 'local_open', status: 'open', note: '', createdAt: NOW - 7_200_000, updatedAt: NOW - 7_200_000 }
  files.set(PROJECT_FILE, JSON.stringify({ key: projectKey(PROJECT), name: 'Acme 商店後台', path: PROJECT, pmId: 'local_pm', isDismissed: false, ledger: [item], nextId: 2 }))
  // Its commit is on a worktree branch only; main holds a cherry-pick git cannot tie back to it here.
  const report = { status: 'done', summary: 'T-01 已隨 2.4.1 上線', delivery: 'released', commit: '3fa1c2e' }
  const plan = Array.from({ length: 6 }, (_, i) => ({ content: `步驟 ${i + 1}`, status: 'completed' }))
  files.set(`${DIR}/sessions/local_open.json`, JSON.stringify(track('local_open', { plan, report, reportAt: NOW - 600_000 - 1, lastAnswer: 'T-01 已隨 2.4.1 上線。' })))
  const clock = mock.clock(on, { now: NOW })
  world(on, 'local_pm', files, [], argv => (argv[0] === 'git' && argv[1] === 'rev-parse' ? { exitCode: 0, stdout: '3fa1c2e' } : null))
  await $.session.start(START)
  await clock.advance(61_000)
  const board = String(((await $.tool.call({ tool: 'mcp__project-pm__board' } as never)) as { result?: unknown }).result)
  expect(board).not.toMatch(/待發布・未完成\] 「商品列表頁」/)
  expect(board).not.toMatch(/Committed as|Delivery: deployed/)
  const close = String(((await $.tool.call({ tool: 'mcp__project-pm__ledger', action: 'update', id: 1, status: 'done', qa: 'pass', qa_by: 'user' } as never)) as { result?: unknown }).result)
  expect(close).toMatch(/已更新工作項目 T-01/)
})

test('work the person closed in the ledger leaves the attention list until the session reports again', ZH, async ($, on) => {
  const files: Files = new Map()
  const closed = { id: 1, text: '清單批次修改', owner: 'local_open', status: 'done', note: '使用者確認結案', createdAt: NOW - 7_200_000, updatedAt: NOW - 60_000 }
  files.set(PROJECT_FILE, JSON.stringify({ key: projectKey(PROJECT), name: 'Acme 商店後台', path: PROJECT, pmId: 'local_pm', isDismissed: false, ledger: [closed], nextId: 2 }))
  // Its words still leave a push: the person judged it and closed the item after them.
  const said = (turnAt: number, lastAnswer = '2.4.1 還沒 push，等 PM 確認。') => track('local_open', { lastAnswer, turnAt, planAt: turnAt })
  files.set(`${DIR}/sessions/local_open.json`, JSON.stringify(said(NOW - 600_000)))
  const clock = mock.clock(on, { now: NOW })
  world(on, 'local_pm', files)
  await $.session.start(START)
  await clock.advance(400)
  const board = async () => String(((await $.tool.call({ tool: 'mcp__project-pm__board' } as never)) as { result?: unknown }).result)
  const before = await board()
  expect(before).not.toMatch(/待發布・未完成\] 「商品列表頁」/)
  expect(before).toMatch(/待發布 0/)

  // It speaks again after the close: its words count again.
  files.set(`${DIR}/sessions/local_open.json`, JSON.stringify(said(NOW + 30_000, '2.4.1 還是沒 push，還在等 PM 確認。')))
  await clock.advance(61_000)
  expect(await board()).toMatch(/\[待發布・未完成\] 「商品列表頁」\(local_open\) 最後回報尚未交付（push）/)
})

test('the board quotes the report itself beside its verdict, never the words its checks read', () => {
  const one = { id: 'local_open', title: '商品列表頁', cwd: PROJECT, isRunning: false, lastActivityAt: new Date(NOW - 5 * 60_000).toISOString(), isPinned: false, hasOpenPr: false }
  const report = { status: 'done', summary: 'T-01 完成，等 PM 放行後部署', delivery: 'pending', commit: '3fa1c2e' }
  // Called directly, boardText speaks the language set here, not the plugin's option: each language in turn.
  const board = (lang: Lang) => {
    const was = getLang()
    setLang(lang)
    try {
      return boardText({
        project: { name: 'Acme 商店後台', path: PROJECT },
        sessions: [one],
        tracks: { local_open: track('local_open', { report, reportAt: NOW - 600_000 - 1 }) as never },
        words: {},
        ledger: [],
        now: NOW,
      } as never)
    } finally {
      setLang(was)
    }
  }
  const zh = board('zh-TW')
  expect(zh).toMatch(/\[待發布・未完成\] 「商品列表頁」\(local_open\) 最後回報尚未交付（發布／部署／上線），不能視為完成：\[done, pending, 3fa1c2e\] T-01 完成，等 PM 放行後部署/)
  const en = board('en')
  expect(en).toMatch(/\[Not released · unfinished\] "商品列表頁" \(local_open\) .*: \[done, pending, 3fa1c2e\] T-01 完成，等 PM 放行後部署/)
  for (const text of [zh, en]) expect(text).not.toMatch(/Committed as|Delivery: pending/)
})

test('the ledger answers with what changed, lists open items by default, and shows one item whole by id', ZH, async ($, on) => {
  const files: Files = new Map()
  const long = '驗收：'.padEnd(400, '過')
  // A ledger that has grown: 25 items done with long notes, 5 open.
  const items = Array.from({ length: 30 }, (_, i) => ({
    id: i + 1,
    text: `工作項目 ${i + 1}`,
    owner: i === 29 ? 'local_open' : null,
    status: i < 25 ? 'done' : 'open',
    note: i < 25 ? long : '',
    createdAt: NOW - 86_400_000,
    updatedAt: NOW - 86_400_000,
  }))
  files.set(PROJECT_FILE, JSON.stringify({ key: projectKey(PROJECT), name: 'Acme 商店後台', path: PROJECT, pmId: 'local_pm', isDismissed: false, ledger: items, nextId: 31 }))
  files.set(`${DIR}/sessions/local_open.json`, JSON.stringify(track('local_open', { lastAnswer: '2.4.1 還沒 push，等 PM 確認。' })))
  mock.clock(on, { now: NOW })
  world(on, 'local_pm', files)
  await $.session.start(START)
  const ledger = async (input: object) => String(((await $.tool.call({ tool: 'mcp__project-pm__ledger', ...input } as never)) as { result?: unknown }).result)

  // Add and update answer with the one item.
  const added = await ledger({ action: 'add', text: '匯出 CSV' })
  expect(added.split('\n')).toEqual(['已新增工作項目 T-31（id 31）。', 'T-31 (id 31) [open] 匯出 CSV｜負責：未指派'])
  const updated = await ledger({ action: 'update', id: 26, note: '進行中' })
  // An update answers in one line, with the fields it changed (T-48); the item itself is the list's to show.
  expect(updated).toBe('已更新工作項目 T-26（note）。')
  expect(await ledger({ action: 'list', id: 26 })).toMatch(/^T-26 \(id 26\) \[open\] 工作項目 26｜負責：未指派｜備註：進行中$/m)
  expect(await ledger({ action: 'update', id: 99 })).toBe('找不到工作項目 id 99。')
  // A refusal: the reason and the item, nothing else.
  const refused = await ledger({ action: 'update', id: 30, status: 'done' })
  expect(refused).toMatch(/^無法將 T-30 標記為完成：/)
  expect(refused).toMatch(/\nT-30 \(id 30\) \[open\] 工作項目 30｜負責：local_open$/)
  expect(refused).not.toMatch(/T-01|T-26/)

  // A list: the open items, and a line for the rest.
  const open = await ledger({ action: 'list' })
  expect(open.split('\n').filter(line => line.startsWith('T-')).map(line => line.split(' ')[0])).toEqual(['T-26', 'T-27', 'T-28', 'T-29', 'T-30', 'T-31'])
  expect(open).toMatch(/另有 25 項已結案或放棄/)
  // Every item on request, each note cut to a line; one item by id, whole.
  const all = await ledger({ action: 'list', include_done: true })
  expect(all.split('\n').filter(line => line.startsWith('T-')).length).toBe(31)
  expect(all).not.toMatch(/另有/)
  expect(all.length).toBeLessThan(31 * 160)
  expect(await ledger({ action: 'list', id: 1 })).toBe(`T-01 (id 1) [done] 工作項目 1｜負責：未指派｜備註：${long}`)
})

test('ledger rows read in both languages, clipped in a list and whole on their own', () => {
  const item = { id: 3, text: '匯出 CSV'.padEnd(150, '。'), owner: null, status: 'open' as const, note: 'n'.repeat(200), createdAt: NOW, updatedAt: NOW }
  const rows = (lang: Lang) => {
    const was = getLang()
    setLang(lang)
    try {
      return { list: ledgerText([item, { ...item, id: 4, status: 'done' as const }]), whole: ledgerRow(item, true) }
    } finally {
      setLang(was)
    }
  }
  const zh = rows('zh-TW')
  expect(zh.list).toMatch(/^T-03 \(id 3\) \[open\] 匯出 CSV。+…｜負責：未指派｜備註：n+…\n（另有 1 項已結案或放棄/)
  expect(zh.whole).toContain('n'.repeat(200))
  const en = rows('en')
  expect(en.list).toMatch(/^T-03 \(id 3\) \[open\] .+… \| owner: unassigned \| note: n+…\n\(1 more done or dropped/)
  expect(en.whole).toContain('n'.repeat(200))
})

test('a report keeps its long telling in a file the board points to; the PM reads one line', ZH, async ($, on) => {
  const files: Files = new Map()
  files.set(PROJECT_FILE, JSON.stringify({ key: projectKey(PROJECT), name: 'Acme 商店後台', path: PROJECT, pmId: 'local_pm', isDismissed: false, ledger: [], nextId: 1 }))
  mock.clock(on, { now: NOW })
  world(on, 'local_open', files)
  on('prompt.compose', () => ({ sections: [] }))
  await $.session.start(START)
  const detail = `## 做法\n${'說明。'.repeat(800)}`
  const answer = String(((await $.tool.call({ tool: 'mcp__project-pm__report', status: 'done', summary: '匯出 CSV 完成', commit: '3fa1c2e', delivery: 'not_needed', detail } as never)) as { result?: unknown }).result)
  const path = `${DIR}/reports/local_open/2026-10-17T12-00-00-000Z.md`
  expect(answer).toBe(`已回報給 PM：done。詳細內容已存到 ${path}，給 PM 的訊息附上這個路徑即可。`)
  expect(files.get(path)).toBe(`${detail}\n`)
  const kept = JSON.parse(files.get(`${DIR}/sessions/local_open.json`)!)
  expect(kept.report).toEqual({ status: 'done', summary: '匯出 CSV 完成', commit: '3fa1c2e', delivery: 'not_needed', detail: path })

  // The instruction asks for the short form, in messages to the PM too.
  const COMPOSE = { model: 'claude-opus-5-5', promptModel: 'claude-opus-5-5', surfaces: ['desktop'] as const, tools: [], outputStyle: null, traits: [] }
  const asked = (await $.prompt.compose(COMPOSE)).sections.find(one => one.id === 'project-pm:delivery')?.text ?? ''
  expect(asked).toMatch(/寫進 detail/)
  expect(asked).toMatch(/SendMessage、wrap_up 摘要、最後的回答）也用同樣的短格式，總長約 300 字以內/)
})

test('the board points to the detail file and quotes one short line', ZH, () => {
  const one = { id: 'local_open', title: '商品列表頁', cwd: PROJECT, isRunning: false, lastActivityAt: new Date(NOW - 5 * 60_000).toISOString(), isPinned: false, hasOpenPr: false }
  const report = { status: 'waiting_release', summary: `匯出 CSV 完成，等 PM 放行。${'細節'.repeat(200)}`, delivery: 'pending', detail: `${DIR}/reports/local_open/x.md` }
  const board = (lang: Lang) => {
    const was = getLang()
    setLang(lang)
    try {
      return boardText({ project: { name: 'Acme 商店後台', path: PROJECT }, sessions: [one], tracks: { local_open: track('local_open', { report, reportAt: NOW - 600_000 - 1, recap: '很長的收尾摘要。'.repeat(50), recapAt: NOW - 600_000 - 2, lastAnswer: '很長的最後回答。'.repeat(100), lastPrompt: '<task-notification> 背景作業完成 </task-notification>', plan: [{ content: '畫表格', status: 'completed' }, { content: '加匯出', status: 'completed' }] }) as never }, words: {}, ledger: [], now: NOW } as never)
    } finally {
      setLang(was)
    }
  }
  for (const [lang, attention, detailLine] of [['zh-TW', '- [待發布・未完成]', `詳細：${DIR}/reports/local_open/x.md`], ['en', '- [Not released · unfinished]', `Detail: ${DIR}/reports/local_open/x.md`]] as const) {
    const text = board(lang)
    const line = text.split('\n').find(l => l.startsWith(attention))!
    // The quote is one line, cut at 120 characters (QUOTE).
    expect(QUOTE).toBe(120)
    expect(line.slice(line.lastIndexOf('[waiting_release')).length).toBeLessThanOrEqual(120)
    expect(text).toContain(detailLine)
    // The report stands for the turn: the long answer beside it is not repeated.
    expect(text).not.toContain('很長的最後回答')
    expect(text).not.toContain('很長的收尾摘要')
    // A list all ticked is its count; a notification is no instruction.
    expect(text).toContain(lang === 'en' ? 'Tasks 2/2\n' : '任務 2/2\n')
    expect(text).not.toContain('畫表格')
    expect(text).not.toContain('task-notification')
  }
})

/** The PM with agents: the engine's Agent tool, spawn, list and notifications, from memory. */
function agentWorld(on: On, files: Files, git: (argv: readonly string[]) => { exitCode: number; stdout: string } | null) {
  files.set(PROJECT_FILE, JSON.stringify({ key: projectKey(PROJECT), name: 'Acme 商店後台', path: PROJECT, pmId: 'local_pm', isDismissed: false, ledger: [], nextId: 1 }))
  const calls: Record<string, unknown>[] = []
  const spawned: { prompt: string }[] = []
  const seen: string[] = []
  const live: { id: string }[] = []
  world(on, 'local_pm', files, [], argv => (argv[0] === 'git' ? git(argv) : null))
  on('tool.call', { tool: 'Agent' }, ($, e) => {
    const input = e as unknown as Record<string, unknown>
    calls.push(input)
    const agentId = `a${calls.length}`
    live.push({ id: agentId })

    return { result: { agentId, isAsync: true, status: 'async_launched' } } as never
  })
  on('agent.spawn', ($, e) => {
    spawned.push({ prompt: e.prompt })

    return { model: 'claude-opus-5-5' } as never
  })
  on('agent.list', () => ({ value: live.map(one => ({ id: one.id, description: '', type: 'general-purpose', status: 'running' })) }) as never)
  on('prompt.submit', ($, e) => {
    seen.push(e.text)

    return { text: e.text } as never
  })

  return { calls, spawned, seen, live }
}

const notice = (id: string, result: string, extra = '') =>
  `<task-notification>\n<task-id>${id}</task-id>\n<status>completed</status>\n<summary>Agent finished</summary>\n<result>${result}</result>\n<usage><subagent_tokens>58000</subagent_tokens><tool_uses>12</tool_uses><duration_ms>140000</duration_ms></usage>${extra}\n</task-notification>`
const worktreeOf = (id: string) => `\n<worktree><worktreePath>C:/w/.claude/worktrees/agent-${id}</worktreePath><worktreeBranch>worktree-agent-${id}</worktreeBranch></worktree>`

test("the PM's agents: in the background, in a worktree unless they only read, followed to the end", ZH, async ($, on) => {
  const files: Files = new Map()
  let merged = false
  const clock = mock.clock(on, { now: NOW })
  const w = agentWorld(on, files, argv => {
    if (argv[1] === 'rev-parse') return { exitCode: 0, stdout: 'true' }
    if (argv[1] === 'merge-base') return merged ? { exitCode: 0, stdout: '' } : { exitCode: 1, stdout: '' }
    return null
  })
  await $.session.start(START)
  const agents = () => JSON.parse(files.get(`${DIR}/sessions/local_pm.json`)!).agents as { id: string; state: string; [k: string]: unknown }[]
  const ledger = async (input: object) => {
    const out = (await $.tool.call({ tool: 'mcp__project-pm__ledger', ...input } as never)) as { result?: unknown; deny?: string }
    return String(out.result ?? out.deny)
  }
  const board = async () => String(((await $.tool.call({ tool: 'mcp__project-pm__board', include_done: true } as never)) as { result?: unknown }).result)

  // The spawn: the brief, its detail file, and the work item it does.
  await $.agent.spawn({ tool_use_id: 'call-1', prompt: '依範本排序匯出欄位', description: 'T-12 修正匯出欄位順序', subagentType: 'general-purpose', provider: { plugin: 'engine', tier: 'core' }, parentModel: 'claude-opus-5-5', background: true, fork: false } as never)
  const brief = w.spawned[0]!.prompt
  expect(brief).toMatch(/^依範本排序匯出欄位\n\n---\n這是 PM 派給你的背景工作（工作項目 T-12）/)
  expect(brief).toMatch(/不要 push、不要發布，也不要改 PM 的 ledger/)
  expect(brief).toMatch(/你在自己的 git worktree 裡工作/)
  const detail = /寫進這個檔案：(\S+\.md)。/.exec(brief)?.[1]
  expect(detail).toMatch(/^C:\/home\/\.claude\/project-pm\/reports\/agents\/.+\.md$/)

  // The call: in the background and in a worktree; recorded as running.
  await $.tool.call({ tool: 'Agent', tool_use_id: 'call-1', description: 'T-12 修正匯出欄位順序', prompt: '依範本排序匯出欄位', subagent_type: 'general-purpose' } as never)
  expect([w.calls[0]!.run_in_background, w.calls[0]!.isolation]).toEqual([true, 'worktree'])
  expect(agents()).toEqual([{ id: 'a1', description: 'T-12 修正匯出欄位順序', item: 12, type: 'general-purpose', isolated: true, state: 'running', startedAt: NOW, detail }])
  // A type that only reads stays in the folder.
  await $.tool.call({ tool: 'Agent', tool_use_id: 'call-2', description: 'T-13 查詢舊日期格式', prompt: '查一下', subagent_type: 'Explore' } as never)
  expect([w.calls[1]!.run_in_background, w.calls[1]!.isolation]).toEqual([true, undefined])
  expect(agents()[1]).toMatchObject({ id: 'a2', isolated: false, state: 'running', item: 13 })

  // An agent owns a work item: it is not closed while the agent runs, and an agent cannot change the ledger.
  await ledger({ action: 'add', text: '修正匯出欄位順序', owner: 'agent:a1' })
  expect(await ledger({ action: 'update', id: 1, status: 'done', qa: 'pass', qa_by: 'agent:q1' })).toMatch(/^QA 已記錄，但結案被擋：無法將 T-01 標記為完成：負責的 Agent「T-12 修正匯出欄位順序」執行中/)
  expect(await ledger({ action: 'update', id: 1, status: 'done', agentId: 'a1' })).toBe('Agent 只能讀 ledger（list），新增和修改工作項目是 PM 的事。把要改的內容寫在你的回覆裡，交給 PM。')
  expect(await ledger({ action: 'add', text: '另一件事', agentId: 'a1' })).toMatch(/^Agent 只能讀 ledger/)
  expect(await ledger({ action: 'list', agentId: 'a1' })).toMatch(/^T-01 \(id 1\) \[open\] 修正匯出欄位順序｜負責：agent:a1/)

  // It finishes: its long reply goes to a file, the PM reads the first line and the path; it waits to be verified.
  const reply = '[done, 3fa1c2e] 欄位依範本排序，新增 6 項測試\n做法：…\n驗證：…'
  await $.prompt.submit({ text: notice('a1', reply, worktreeOf('a1')), isMeta: true } as never)
  const kept = `${DIR}/reports/agents/a1.md`
  expect(files.get(kept)).toBe(`${reply}\n`)
  expect(w.seen.at(-1)).toContain(`<result>[done, 3fa1c2e] 欄位依範本排序，新增 6 項測試\n詳細：${kept}</result>`)
  expect(w.seen.at(-1)).not.toContain('做法')
  expect(agents()[0]).toMatchObject({ state: 'verify', commit: '3fa1c2e', tokens: 58000, tools: 12, durationMs: 140000, detail: kept, worktree: { branch: 'worktree-agent-a1' } })
  expect(await ledger({ action: 'update', id: 1, status: 'done', qa: 'pass', qa_by: 'agent:q1' })).toMatch(/負責的 Agent「T-12 修正匯出欄位順序」待驗收/)
  const text = await board()
  expect(text).toMatch(/- \[Agent 待驗收\] T-12 修正匯出欄位順序：commit 3fa1c2e 在分支 worktree-agent-a1，尚未合併進專案分支/)
  expect(text).toMatch(/負責：Agent「T-12 修正匯出欄位順序」（待驗收）/)
  expect(text).toMatch(/## Agents\n- ◆ \[待驗收\] T-12 修正匯出欄位順序（a1）・耗時 2 分 20 秒：\[done, 3fa1c2e\] 欄位依範本排序，新增 6 項測試/)
  expect(text).not.toMatch(/負責人失聯/)
  // The pane: the work item's agent owner and the detail file, and the agent without an item among the other chats.
  const ui = await $.ui.mount({
    plugin: 'project-pm',
    surface: 'desktop',
    component: 'Pane',
    requestId: 'project-pm',
    props: { title: 'PM', isFocused: false, bodyColumns: 44, placement: 'dock', scroll: { offset: 0, bodyRows: 60 } },
  } as never)
  // The one at work without an item is counted, with the session that is, where the other chats are folded, and listed there.
  expect(String((await ui.find({ key: 'fold:others' }))?.text)).toContain('4 個・2 個執行中')
  expect(await ui.find({ key: 'agent:a1' })).toBeUndefined()
  await ui.press({ key: `ledger:${projectKey(PROJECT)}:1` })
  // An item's agent is in the item's row, opened: its owner, its state, what it used and its detail file.
  for (const text of ['T-01　負責　Agent・修正匯出欄位順序・待驗收', '待驗收', '58k tokens　·　工具 12 次']) expect(String((await ui.find({ key: `item:${projectKey(PROJECT)}:1` }))?.text)).toContain(text)
  expect(await ui.find({ key: 'agentDetail:a1' })).toBeDefined()
  await ui.press({ key: 'fold:others' })
  expect(await ui.find({ key: 'row:agent:a2' })).toBeDefined()

  // A second notice of the same agent (it was sent a message and ran again) updates its record, not a new one.
  await $.prompt.submit({ text: notice('a1', '[done, 3fa1c2e] 補上一項測試', worktreeOf('a1')), isMeta: true } as never)
  expect(agents().filter(a => a.id === 'a1').length).toBe(1)
  expect(agents()[0]).toMatchObject({ state: 'verify', result: '[done, 3fa1c2e] 補上一項測試' })
  // A command's notification is none of the agents' business: it passes as it came.
  const command = '<task-notification>\n<task-id>bxyz</task-id>\n<status>completed</status>\n<result>output</result>\n</task-notification>'
  await $.prompt.submit({ text: command, isMeta: true } as never)
  expect(w.seen.at(-1)).toBe(command)

  // The read-only agent is no longer running anywhere: the PM's process before this one ended with it.
  w.live.splice(1, 1)
  await clock.advance(31_000)
  expect(agents()[1]).toMatchObject({ id: 'a2', state: 'lost' })
  expect(await board()).toMatch(/- \[Agent 已中斷\] T-13 查詢舊日期格式：PM 的程序結束時它還在執行，需要重新派工/)

  // The PM merges the commit: done, and the work item closes.
  merged = true
  expect(await ledger({ action: 'update', id: 1, status: 'done', qa: 'pass', qa_by: 'agent:q1' })).toMatch(/^已更新工作項目 T-01/)
  expect(agents()[0]).toMatchObject({ state: 'done' })
})

test('T-96: an agent the PM sends its answer to runs again, and its next reply replaces the last round\'s file', ZH, async ($, on) => {
  const files: Files = new Map()
  const clock = mock.clock(on, { now: NOW })
  const w = agentWorld(on, files, argv => (argv[1] === 'rev-parse' ? { exitCode: 0, stdout: 'true' } : null))
  const sent: string[] = []
  on('tool.call', { tool: 'SendMessage' }, ($, e) => {
    sent.push(String((e as unknown as Record<string, unknown>).to))

    return { result: 'sent' }
  })
  await $.session.start(START)
  const agents = () => JSON.parse(files.get(`${DIR}/sessions/local_pm.json`)!).agents as { id: string; state: string; [k: string]: unknown }[]
  const board = async () => String(((await $.tool.call({ tool: 'mcp__project-pm__board' } as never)) as { result?: unknown }).result)
  const send = (to: string) => $.tool.call({ tool: 'SendMessage', to, message: '選 A' } as never)

  // One that only reads (the mod keeps its reply) and one in a worktree (asked to write a file of its own).
  await $.tool.call({ tool: 'Agent', tool_use_id: 'call-1', description: 'T-20 比較兩種匯出做法', prompt: '比較', subagent_type: 'Explore' } as never)
  await $.agent.spawn({ tool_use_id: 'call-2', prompt: '改匯出', description: 'T-21 改匯出格式', subagentType: 'general-purpose', provider: { plugin: 'engine', tier: 'core' }, parentModel: 'claude-opus-5-5', background: true, fork: false } as never)
  const asked = /寫進這個檔案：(\S+\.md)。/.exec(w.spawned[0]!.prompt)![1]!
  await $.tool.call({ tool: 'Agent', tool_use_id: 'call-2', description: 'T-21 改匯出格式', prompt: '改匯出', subagent_type: 'general-purpose' } as never)

  // Both stop for a decision: waiting on the person, and their full replies on file.
  const ask = '[waiting_user] 兩種做法待選：A 改欄位、B 加新表\n細節：A 較快，B 較乾淨'
  await $.prompt.submit({ text: notice('a1', ask), isMeta: true } as never)
  files.set(asked, `${ask}\n`)
  await $.prompt.submit({ text: notice('a2', ask, worktreeOf('a2')), isMeta: true } as never)
  const kept = `${DIR}/reports/agents/a1.md`
  expect(files.get(kept)).toBe(`${ask}\n`)
  expect(agents().map(a => a.state)).toEqual(['decide', 'decide'])
  const asking = await board()
  expect(asking).toMatch(/- \[Agent 待決定\] T-20 比較兩種匯出做法/)
  // The pane's "waiting on you" counts them; the galaxy and the band draw each as a beacon.
  expect(kpiOf([], agents() as never)).toMatchObject({ asking: 2, runningAgents: 0 })
  expect(agents().map(a => agentBody(a.state as never))).toEqual(['beacon', 'beacon'])

  // The PM passes the person's choice on: both run again, and nothing waits on the person.
  await clock.advance(60_000)
  await send('a1')
  await send('agent:a2')
  expect(sent).toEqual(['a1', 'agent:a2'])
  expect(agents().map(a => a.state)).toEqual(['running', 'running'])
  expect(agents()[0]).not.toHaveProperty('endedAt')
  expect(agents()[0]!.resumedAt).toBe(NOW + 60_000)
  const resumed = await board()
  expect(resumed).not.toMatch(/待決定/)
  expect(kpiOf([], agents() as never)).toMatchObject({ asking: 0, runningAgents: 2 })
  expect(agents().map(a => agentBody(a.state as never))).toEqual(['comet', 'comet'])
  expect(resumed).toMatch(/- ◆ \[執行中\] T-20 比較兩種匯出做法（a1）・已執行 0 分鐘\n/)
  // Still alive by the engine's list: not taken for lost.
  await clock.advance(31_000)
  expect(agents().map(a => a.state)).toEqual(['running', 'running'])

  // They finish this round: where they stand now, and the file the PM is pointed to holds this round's reply.
  const done = '[done] 依 A 改好欄位\n做法：改欄位順序，補 2 項測試'
  await $.prompt.submit({ text: notice('a1', done), isMeta: true } as never)
  await $.prompt.submit({ text: notice('a2', done, worktreeOf('a2')), isMeta: true } as never)
  expect(agents().map(a => a.state)).toEqual(['done', 'done'])
  expect(files.get(kept)).toBe(`${done}\n`)
  // The worktree agent did not write its file again this round: the mod keeps the reply, and points there.
  expect(agents()[1]!.detail).toBe(`${DIR}/reports/agents/a2.md`)
  expect(files.get(`${DIR}/reports/agents/a2.md`)).toBe(`${done}\n`)
  expect(w.seen.at(-1)).toContain(`詳細：${DIR}/reports/agents/a2.md`)
  // A message to a session, or to an agent that is not the PM's, changes no agent.
  await send('local_open')
  await send('zzz')
  expect(agents().map(a => a.state)).toEqual(['done', 'done'])
})

test('an agent that may write is refused outside git; one that only reads goes ahead', ZH, async ($, on) => {
  const files: Files = new Map()
  mock.clock(on, { now: NOW })
  const w = agentWorld(on, files, () => null)
  await $.session.start(START)
  const write = (await $.tool.call({ tool: 'Agent', tool_use_id: 'c1', description: '改檔案', prompt: 'x', subagent_type: 'general-purpose' } as never)) as { deny?: string }
  expect(write.deny).toMatch(/^這個專案的資料夾不是 git repo/)
  expect(w.calls).toEqual([])
  await $.tool.call({ tool: 'Agent', tool_use_id: 'c2', description: '只查詢', prompt: 'x', subagent_type: 'Explore' } as never)
  expect(w.calls.length).toBe(1)
})

test('a session that is not the PM starts agents as it likes', ZH, async ($, on) => {
  const files: Files = new Map()
  mock.clock(on, { now: NOW })
  files.set(PROJECT_FILE, JSON.stringify({ key: projectKey(PROJECT), name: 'Acme 商店後台', path: PROJECT, pmId: 'local_pm', isDismissed: false, ledger: [], nextId: 1 }))
  const calls: Record<string, unknown>[] = []
  world(on, 'local_open', files)
  on('tool.call', { tool: 'Agent' }, ($, e) => {
    calls.push(e as unknown as Record<string, unknown>)
    return { result: { agentId: 'z1' } } as never
  })
  await $.session.start(START)
  await $.tool.call({ tool: 'Agent', tool_use_id: 'c1', description: 'x', prompt: 'x', subagent_type: 'general-purpose' } as never)
  expect([calls[0]!.run_in_background, calls[0]!.isolation]).toEqual([undefined, undefined])
  expect(JSON.parse(files.get(`${DIR}/sessions/local_open.json`)!).agents).toBe(undefined)
})

test("the PM's agents in English: the brief, the notice and the board", { options: { language: 'en' } }, async ($, on) => {
  const files: Files = new Map()
  mock.clock(on, { now: NOW })
  const w = agentWorld(on, files, argv => (argv[1] === 'rev-parse' ? { exitCode: 0, stdout: 'true' } : null))
  await $.session.start(START)
  await $.agent.spawn({ tool_use_id: 'call-1', prompt: 'Sort the export columns', description: 'T-12 Fix CSV column order', subagentType: 'general-purpose', provider: { plugin: 'engine', tier: 'core' }, parentModel: 'claude-opus-5-5', background: true, fork: false } as never)
  expect(w.spawned[0]!.prompt).toMatch(/\n---\nThis is background work the PM has given you \(work item T-12\)/)
  expect(w.spawned[0]!.prompt).toMatch(/You work in a git worktree of your own/)
  await $.tool.call({ tool: 'Agent', tool_use_id: 'call-1', description: 'T-12 Fix CSV column order', prompt: 'x', subagent_type: 'general-purpose' } as never)
  await $.tool.call({ tool: 'Agent', tool_use_id: 'call-2', description: 'T-15 Check old date format', prompt: 'x', subagent_type: 'Explore' } as never)
  await $.prompt.submit({ text: notice('a1', '[done, 3fa1c2e] Columns follow the template\nHow: …', worktreeOf('a1')), isMeta: true } as never)
  expect(w.seen.at(-1)).toContain(`<result>[done, 3fa1c2e] Columns follow the template\nDetail: ${DIR}/reports/agents/a1.md</result>`)
  await $.prompt.submit({ text: notice('a2', '[waiting_user] 312 old orders use day-first dates: convert them?'), isMeta: true } as never)
  const ledger = (await $.tool.call({ tool: 'mcp__project-pm__ledger', action: 'add', text: 'x', agentId: 'a2' } as never)) as { deny?: string }
  expect(ledger.deny).toMatch(/^An agent may only read the ledger/)
  const text = String(((await $.tool.call({ tool: 'mcp__project-pm__board' } as never)) as { result?: unknown }).result)
  expect(text).toMatch(/- \[Agent to verify\] T-12 Fix CSV column order: commit 3fa1c2e on branch worktree-agent-a1/)
  expect(text).toMatch(/- \[Agent needs decision\] T-15 Check old date format: \[waiting_user\] 312 old orders/)
  expect(text).toMatch(/## Agents\n- ◆ \[To verify\] T-12 Fix CSV column order \(a1\) · took 2 m 20 s: /)
})

for (const [lang, opts] of [['zh', ZH], ['en', { options: { language: 'en' } }]] as const) {
  test(`T-135 (${lang}): an agent that can only read web pages stays in the folder and is asked for no file; one of an unknown type is taken for one that writes`, opts, async ($, on) => {
    const files: Files = new Map()
    mock.clock(on, { now: NOW })
    const w = agentWorld(on, files, argv => (argv[1] === 'rev-parse' ? { exitCode: 0, stdout: 'true' } : null))
    await $.session.start(START)
    const start = async (type: string) => {
      const [id, description] = [`call-${type}`, 'T-12 Read the Acme terms']
      await $.agent.spawn({ tool_use_id: id, prompt: 'x', description, subagentType: type, provider: { plugin: 'engine', tier: 'core' }, parentModel: 'claude-opus-5-5', background: true, fork: false } as never)
      await $.tool.call({ tool: 'Agent', tool_use_id: id, description, prompt: 'x', subagent_type: type } as never)

      return { brief: w.spawned.at(-1)!.prompt, isolation: w.calls.at(-1)!.isolation, record: JSON.parse(files.get(`${DIR}/sessions/local_pm.json`)!).agents.at(-1) }
    }
    const inReply = lang === 'zh' ? '你不能寫檔：' : 'You cannot write files:'
    const web = await start('web-fetch')
    expect([web.isolation, web.record.isolated, web.record.detail]).toEqual([undefined, false, undefined])
    expect(web.brief).toContain(inReply)
    expect(web.brief).not.toContain('/reports/agents/')
    expect(web.brief).not.toContain('git worktree')
    for (const type of ['acme-web-fetch', 'general-purpose']) {
      const other = await start(type)
      expect([other.isolation, other.record.isolated]).toEqual(['worktree', true])
      expect(other.brief).toContain(other.record.detail)
      expect(other.brief).toContain('git worktree')
      expect(other.brief).not.toContain(inReply)
    }
  })

  test(`T-135 (${lang}): an agent that can only read web pages goes ahead outside git`, opts, async ($, on) => {
    mock.clock(on, { now: NOW })
    const w = agentWorld(on, new Map(), () => null)
    await $.session.start(START)
    await $.tool.call({ tool: 'Agent', tool_use_id: 'c1', description: 'Read the Acme terms', prompt: 'x', subagent_type: 'web-fetch' } as never)
    expect(w.calls.length).toBe(1)
  })

  test(`T-135 (${lang}): the PM's rules name the types that stay in the folder as the mod sorts them`, () => {
    const said = lang === 'zh' ? /（([^（）]+) 留在原資料夾）/ : /\(([^()]+) stay in the folder\)/
    expect(said.exec(MESSAGES[lang === 'zh' ? 'zh-TW' : 'en']['role.text'])?.[1]?.split(/、|, | and /)).toEqual([...READ_ONLY_TYPES])
  })
}

test('a notice and a first line read as the agent wrote them', () => {
  const [one] = noticesOf(notice('a7', '[blocked] needs a login\nmore', worktreeOf('a7')))
  expect(one).toEqual({ id: 'a7', status: 'completed', result: '[blocked] needs a login\nmore', tokens: 58000, tools: 12, durationMs: 140000, worktree: { path: 'C:/w/.claude/worktrees/agent-a7', branch: 'worktree-agent-a7' } })
  expect(stateOf('completed', '[blocked] needs a login', true)).toBe('decide')
  expect(stateOf('completed', '[done, 3fa1c2e] x', true)).toBe('verify')
  expect(stateOf('completed', '[done, 3fa1c2e] x', false)).toBe('done')
  expect(stateOf('failed', '[done] x', false)).toBe('failed')
  expect(stateOf('killed', '', false)).toBe('failed')
  expect(itemOf('T-07 Fix it')).toBe(7)
  expect(itemOf('Fix it')).toBe(null)
  expect(commitOfLine('[done, 3FA1C2E] x')).toBe('3fa1c2e')
})

test('a turn that ended with wrap_up waits only on what it started, not on words that describe waiting', ZH, async ($, on) => {
  const one = { id: 'x', title: 't', cwd: PROJECT, isRunning: false, lastActivityAt: new Date(NOW - 5 * 60_000).toISOString(), isPinned: false, hasOpenPr: false }
  // A real session's closing words: how the board treats work items, not anything it waits on.
  const answer = 'T-24 完成。交給 Agent 的工作項目，要等它完成才能結案；有 commit 的，要等 PM 合併進專案分支才算完成。'
  const wrapped = track('x', { lastAnswer: answer, recap: 'T-24 完成，已 commit。', recapAt: NOW - 600_000 - 1 })
  expect(statusOf(one, wrapped as never, undefined, NOW)).toBe('done')
  // With no wrap_up, the words are all there is to go on, for a while.
  expect(statusOf(one, track('x', { lastAnswer: answer }) as never, undefined, NOW)).toBe('waiting')
  // A background command it started still counts, recap or not.
  expect(statusOf(one, { ...wrapped, background: [{ id: 'b1', label: 'tests', at: NOW - 60_000 }] } as never, undefined, NOW)).toBe('waiting')
})

test("a session's own background agent keeps it in the background until its notification", ZH, async ($, on) => {
  const files: Files = new Map()
  files.set(PROJECT_FILE, JSON.stringify({ key: projectKey(PROJECT), name: 'Acme 商店後台', path: PROJECT, pmId: 'local_pm', isDismissed: false, ledger: [], nextId: 1 }))
  mock.clock(on, { now: NOW })
  world(on, 'local_open', files)
  on('tool.call', { tool: 'Agent' }, () => ({ result: { agentId: 'ag1', isAsync: true, status: 'async_launched' } }) as never)
  on('prompt.submit', ($, e) => ({ text: e.text }) as never)
  await $.session.start(START)
  const file = () => JSON.parse(files.get(`${DIR}/sessions/local_open.json`)!)
  await $.tool.call({ tool: 'Agent', tool_use_id: 'c1', description: '跑整合測試', prompt: 'x', subagent_type: 'general-purpose', run_in_background: true } as never)
  expect(file().background).toEqual([{ id: 'ag1', label: '跑整合測試', at: NOW }])
  await $.prompt.submit({ text: '<task-notification>\n<task-id>ag1</task-id>\n<status>completed</status>\n<result>ok</result>\n</task-notification>', isMeta: true } as never)
  expect(file().background).toEqual([])
})

// ── T-133: an agent the PM's Agent call waited for ──

for (const [lang, opts] of [['zh', ZH], ['en', { options: { language: 'en' } }]] as const) {
  /** What the engine answers an Agent call it ran in the foreground, as Claude Code 2.1.354 does for a web-fetch agent. */
  const answered = (agentId: string, report: string, extra: object = {}) => ({
    status: 'completed', prompt: 'x', agentId, agentType: 'web-fetch', harnessNoteCount: 0, harnessTailCount: 1,
    content: [{ type: 'text', text: report }, { type: 'text', text: '[Harness note, not part of the agent\'s report: WebFetch saved no files during this run.]' }],
    totalDurationMs: 35_000, totalTokens: 86_228, totalToolUseCount: 8, usage: {}, ...extra,
  })

  /** The PM, whose engine runs web-fetch agents in the foreground for 35 s (`answer`: their result) and any other in the background. */
  function foreground($: Parameters<TestBody>[0], on: On, answer: object, ledger: object[] = []) {
    const files: Files = new Map([[PROJECT_FILE, JSON.stringify({ key: projectKey(PROJECT), name: 'Acme 商店後台', path: PROJECT, pmId: 'local_pm', isDismissed: false, ledger, nextId: ledger.length + 1 })]])
    const clock = mock.clock(on, { now: NOW })
    const live: { id: string; status: string }[] = []
    world(on, 'local_pm', files, [], settlingGit(new Set(), { '3fa1c2e': '+ worktree-agent-f1' }))
    on('tool.call', { tool: 'Agent' }, async ($, e) => {
      if ((e as unknown as { subagent_type?: string }).subagent_type === 'web-fetch') {
        await clock.advance(35_000)

        return { result: answer } as never
      }
      live.push({ id: 'b1', status: 'running' })

      return { result: { agentId: 'b1', isAsync: true, status: 'async_launched' } } as never
    })
    on('agent.list', () => ({ value: live.map(one => ({ ...one, description: '', type: 'general-purpose' })) }) as never)
    on('prompt.submit', ($, e) => ({ text: e.text }) as never)

    return {
      files,
      clock,
      live,
      agents: () => JSON.parse(files.get(`${DIR}/sessions/local_pm.json`)!).agents as { id: string; state: string; [k: string]: unknown }[],
      tool: async (tool: string, input: object = {}) => String(((await $.tool.call({ tool: `mcp__project-pm__${tool}`, ...input } as never)) as { result?: unknown }).result),
      agent: (type: string, description: string) => $.tool.call({ tool: 'Agent', tool_use_id: `call-${type}`, description, prompt: 'x', subagent_type: type } as never),
    }
  }

  test(`T-133 (${lang}): an agent that ran in the foreground and reported is done, not interrupted; one cut off with the PM's process still is`, opts, async ($, on) => {
    const report = '[done] Read the 3 pages of the Acme terms\n\nRefunds: 14 days'
    const w = foreground($, on, answered('f1', report), [{ ...A_ITEM, owner: 'agent:f1' }])
    await $.session.start(START)
    await w.agent('general-purpose', 'T-02 Acme export')
    const told = (await w.agent('web-fetch', 'T-01 Acme terms')) as { result?: { content?: unknown } }
    // The PM's model reads the call's own result as it came.
    expect(told.result).toEqual(answered('f1', report))
    const kept = `${DIR}/reports/agents/f1.md`
    const done = { id: 'f1', description: 'T-01 Acme terms', state: 'done', startedAt: NOW, endedAt: NOW + 35_000, durationMs: 35_000, tokens: 86_228, tools: 8, result: '[done] Read the 3 pages of the Acme terms', detail: kept }
    expect(w.agents()[1]).toMatchObject(done)
    expect(w.files.get(kept)).toBe(`${report}\n`)
    // The PM's process ends with the other one at work: the engine lists neither from here on.
    w.live.splice(0)
    await w.clock.advance(61_000)
    expect(w.agents().map(one => [one.id, one.state])).toEqual([['b1', 'lost'], ['f1', 'done']])
    expect(w.agents()[1]).toMatchObject(done)
    const board = await w.tool('board', { include_done: true })
    const lines = board.split('\n').filter(line => line.startsWith(lang === 'zh' ? '- [Agent ' : '- [Agent'))
    expect(lines).toEqual([lang === 'zh' ? '- [Agent 已中斷] T-02 Acme export：PM 的程序結束時它還在執行，需要重新派工' : "- [Agent interrupted] T-02 Acme export: it was still running when the PM's process ended; hand the work out again"])
    expect(board).toMatch(lang === 'zh' ? /- ◆ \[已完成\] T-01 Acme terms（f1）・耗時 35 秒/ : /- ◆ \[Done\] T-01 Acme terms \(f1\) · took 35 s/)
    // Its work item closes, as that of any agent that is done.
    await w.tool('ledger', { action: 'update', id: 1, status: 'done', qa: 'pass', qa_by: 'agent:q1' })
    expect(JSON.parse(w.files.get(PROJECT_FILE)!).ledger[0].status).toBe('done')
  })

  for (const [name, state, answer] of [
    ['waits on the person', 'decide', answered('f1', '[waiting_user] Which of the two Acme plans?')],
    ['committed in its worktree', 'verify', answered('f1', '[done, 3fa1c2e] Acme coupon field', { harnessTailCount: 0, worktreePath: 'C:/w/.claude/worktrees/agent-f1', worktreeBranch: 'worktree-agent-f1' })],
    ['stopped at its turn limit', 'failed', answered('f1', '[done] Read 1 of 3 pages', { turnLimit: { turns: 5, note: 'It stopped at its limit of 5 turns.' } })],
    ['gave no report', 'failed', answered('f1', '', { harnessNoteCount: 1, harnessTailCount: 0, noReportNote: 'It ended without a report.', content: [{ type: 'text', text: 'It ended without a report.' }] })],
    ['was ended by an error', 'failed', answered('f1', 'API Error: 500 Internal server error')],
  ] as const) {
    test(`T-133 (${lang}): an agent that ran in the foreground and ${name} still needs the PM`, opts, async ($, on) => {
      const w = foreground($, on, answer, [{ ...A_ITEM, owner: 'agent:f1' }])
      await $.session.start(START)
      await w.agent('web-fetch', 'T-01 Acme terms')
      await w.clock.advance(61_000)
      expect(w.agents()[0]).toMatchObject({ id: 'f1', state, startedAt: NOW, endedAt: NOW + 35_000, ...(name === 'gave no report' ? { result: 'It ended without a report.' } : {}) })
      await w.tool('ledger', { action: 'update', id: 1, status: 'done', qa: 'pass', qa_by: 'agent:q1' })
      expect(JSON.parse(w.files.get(PROJECT_FILE)!).ledger[0].status).toBe('open')
    })
  }

  test(`T-133 (${lang}): an agent that ran in the foreground runs on while the engine holds it for its own background work`, opts, async ($, on) => {
    const w = foreground($, on, answered('f1', '[done] Waiting for the Acme import'))
    await $.session.start(START)
    w.live.push({ id: 'f1', status: 'waiting' })
    await w.agent('web-fetch', 'T-01 Acme terms')
    await w.clock.advance(31_000)
    expect(w.agents()[0]).toMatchObject({ id: 'f1', state: 'running' })
    expect(w.agents()[0]).not.toHaveProperty('endedAt')
    await $.prompt.submit({ text: notice('f1', '[done] Acme import checked'), isMeta: true } as never)
    expect(w.agents()[0]).toMatchObject({ state: 'done', result: '[done] Acme import checked' })
  })
}

/** A git that knows which agent commits exist and which branches still hold them. */
function settlingGit(gone: Set<string>, holders: Record<string, string>) {
  return (argv: readonly string[]) => {
    if (argv[1] === 'rev-parse' && argv[2] === '--verify') return gone.has(String(argv[4]).replace('^{commit}', '')) ? { exitCode: 1, stdout: '' } : { exitCode: 0, stdout: 'x' }
    if (argv[1] === 'rev-parse') return { exitCode: 0, stdout: 'true' }
    if (argv[1] === 'merge-base') return { exitCode: 1, stdout: '' }
    if (argv[1] === 'branch') return { exitCode: 0, stdout: holders[String(argv.at(-1))] ?? '' }
    return null
  }
}
const failedNotice = (id: string, result: string) => notice(id, result).replace('<status>completed</status>', '<status>failed</status>')

/** Five agents the PM let go or settled in different ways, from the fake Acme shop's back office. */
async function settleAgents($: Parameters<TestBody>[0], on: On, lang: 'zh' | 'en') {
  const files: Files = new Map()
  const clock = mock.clock(on, { now: NOW })
  const gone = new Set(['2222222'])
  const holders: Record<string, string> = { '1111111': '  worktree-agent-a1' }
  agentWorld(on, files, settlingGit(gone, holders))
  await $.session.start(START)
  const agents = () => JSON.parse(files.get(`${DIR}/sessions/local_pm.json`)!).agents as { id: string; state: string }[]
  const stateOf = (id: string) => agents().find(a => a.id === id)?.state
  const ledger = async (input: object) => String(((await $.tool.call({ tool: 'mcp__project-pm__ledger', ...input } as never)) as { result?: unknown }).result)
  const call = (n: number, description: string, type = 'general-purpose') =>
    $.tool.call({ tool: 'Agent', tool_use_id: `call-${n}`, description, prompt: 'x', subagent_type: type } as never)
  await call(1, 'T-21 Bulk edit on the list')
  await call(2, 'T-22 Keep the filter on reload')
  await call(3, 'T-23 Check old date format', 'Explore')
  await call(4, 'T-24 Speed up the export', 'Explore')
  await call(5, 'T-25 Retry failed uploads', 'Explore')
  for (const n of [3, 4, 5]) await ledger({ action: 'add', text: `item ${n}`, owner: `agent:a${n}` })
  // Closed while its agent still ran: what the agent says when it ends counts.
  await ledger({ action: 'update', id: 3, status: 'dropped' })
  await clock.advance(1000)
  await $.prompt.submit({ text: notice('a1', '[done, 1111111] Bulk edit', worktreeOf('a1')), isMeta: true } as never)
  await $.prompt.submit({ text: notice('a2', '[done, 2222222] Filter kept', worktreeOf('a2')), isMeta: true } as never)
  await $.prompt.submit({ text: notice('a3', '[waiting_user] 312 rows use day-first dates: convert them?'), isMeta: true } as never)
  await $.prompt.submit({ text: failedNotice('a4', 'stopped'), isMeta: true } as never)
  await $.prompt.submit({ text: failedNotice('a5', 'stopped'), isMeta: true } as never)
  expect(agents().map(a => a.state)).toEqual(['verify', 'verify', 'decide', 'failed', 'failed'])

  // The person's word, after they ended: one item dropped, one done (forced, with a note).
  await clock.advance(1000)
  await ledger({ action: 'update', id: 1, status: 'dropped' })
  await ledger({ action: 'update', id: 2, status: 'done', force: true, note: 'done by hand' })
  await clock.advance(31_000)
  // A commit still on a branch waits; one git no longer has is let go; so are the closed items' agents.
  expect([stateOf('a1'), stateOf('a2'), stateOf('a3'), stateOf('a4'), stateOf('a5')]).toEqual(['verify', 'dropped', 'dropped', 'done', 'failed'])
  // Its worktree and branch deleted unmerged: no branch holds the commit any more.
  delete holders['1111111']
  await clock.advance(31_000)
  expect(stateOf('a1')).toBe('dropped')

  const board = async () => String(((await $.tool.call({ tool: 'mcp__project-pm__board' } as never)) as { result?: unknown }).result)
  const fresh = await board()
  const attention = fresh.split('## Agents')[0]!
  expect(attention).not.toMatch(/T-21|T-22|T-23|T-24/)
  expect(attention).toMatch(/T-25/)
  expect(fresh).toMatch(lang === 'en' ? /- ◆ \[Dropped\] T-21 Bulk edit on the list \(a1\)/ : /- ◆ \[已捨棄\] T-21 Bulk edit on the list（a1）/)
  // An hour on, the settled ones fold away like the done ones; the failed one stays.
  await clock.advance(61 * 60_000)
  const later = await board()
  expect(later).not.toMatch(/T-21|T-22|T-23|T-24/)
  expect(later).toMatch(/T-25/)
  expect(later).toContain(lang === 'en' ? '4 more agents done or dropped and not listed' : '另有 4 個已完成或已捨棄的 Agent 未列出')
}

test("an agent's card settles with its work items, and a commit no branch holds is let go", { ...ZH, timeoutMs: 20_000 }, async ($, on) => {
  await settleAgents($, on, 'zh')
})

test("an agent's card settles with its work items, in English", { options: { language: 'en' }, timeoutMs: 20_000 }, async ($, on) => {
  await settleAgents($, on, 'en')
})

test('a commit a branch still holds is not let go when git is too slow to answer, and its merge makes the agent done (T-68)', ZH, async ($, on) => {
  const files: Files = new Map()
  const clock = mock.clock(on, { now: NOW })
  const SHA = '0e60de3a53ab2f0d74e1bf86b7dcc8c76f5908c8'
  let isBusy = false
  let isMerged = false
  // The agent committed 0e60de3 on a branch of its own, checked out in its worktree (`+`); its harness branch stayed at
  // the base, so that one does not hold the commit.
  agentWorld(on, files, argv => {
    // A machine under load (another agent's CPU-bound test loops): git outlasts its time and the call rejects.
    if (isBusy) return null
    if (argv[1] === 'rev-parse' && argv[2] === '--verify') return { exitCode: 0, stdout: SHA }
    if (argv[1] === 'rev-parse' && argv[2] === 'HEAD') return { exitCode: 0, stdout: isMerged ? 'b'.repeat(40) : 'a'.repeat(40) }
    if (argv[1] === 'rev-parse') return { exitCode: 0, stdout: 'true' }
    if (argv[1] === 'merge-base') return { exitCode: isMerged ? 0 : 1, stdout: '' }
    if (argv[1] === 'cherry') return { exitCode: 0, stdout: '' }
    if (argv[1] === 'branch') return { exitCode: 0, stdout: '+ t65-polish' }
    return null
  })
  await $.session.start(START)
  const agents = () => JSON.parse(files.get(`${DIR}/sessions/local_pm.json`)!).agents as { id: string; state: string }[]
  await $.tool.call({ tool: 'Agent', tool_use_id: 'call-1', description: 'T-65 track contrast and tag runes', prompt: 'x', subagent_type: 'general-purpose' } as never)
  await $.prompt.submit({ text: notice('a1', '[done, 0e60de3] Stage track contrast is fixed', worktreeOf('a1')), isMeta: true } as never)
  expect(agents()[0]).toMatchObject({ state: 'verify', commit: '0e60de3' })

  // Rounds where git does not answer say nothing about the commit: it waits to be verified.
  isBusy = true
  await clock.advance(31_000)
  await clock.advance(31_000)
  expect(agents()[0]).toMatchObject({ state: 'verify' })
  // Git answers: a branch checked out in another worktree still holds the commit.
  isBusy = false
  await clock.advance(31_000)
  expect(agents()[0]).toMatchObject({ state: 'verify' })
  // The PM merges it: done.
  isMerged = true
  await clock.advance(31_000)
  expect(agents()[0]).toMatchObject({ state: 'done' })
})

test('an agent let go whose commit later lands in HEAD, as itself or picked over, is done; one whose commit did not stays dropped (T-68)', ZH, async ($, on) => {
  const files: Files = new Map()
  const clock = mock.clock(on, { now: NOW })
  const HEAD = 'c'.repeat(40)
  const asked: string[] = []
  agentWorld(on, files, argv => {
    asked.push(argv.slice(1).join(' '))
    if (argv[1] === 'rev-parse' && argv[2] === 'HEAD') return { exitCode: 0, stdout: HEAD }
    if (argv[1] === 'rev-parse') return { exitCode: 0, stdout: 'true' }
    // 0e60de3 merged as itself; 1111111 picked over (its patch is in HEAD under another sha); 2222222 never merged.
    if (argv[1] === 'merge-base') return { exitCode: argv[3] === '0e60de3' ? 0 : 1, stdout: '' }
    if (argv[1] === 'cherry') return { exitCode: 0, stdout: argv[3] === '1111111' ? `- ${'1'.repeat(40)}` : argv[3] === '2222222' ? `+ ${'2'.repeat(40)}` : '' }
    if (argv[1] === 'branch') return { exitCode: 0, stdout: '' }
    return null
  })
  // The record T-65's agent was left with: dropped while a branch held its commit.
  const record = (id: string, item: number, commit: string) => ({
    id,
    description: `T-${item} x`,
    item,
    type: 'general-purpose',
    isolated: true,
    state: 'dropped',
    startedAt: NOW - 3_600_000,
    endedAt: NOW - 3_000_000,
    result: `[done, ${commit}] x`,
    worktree: { path: `C:/w/.claude/worktrees/agent-${id}`, branch: `worktree-agent-${id}` },
    commit,
  })
  const seeded = [record('ae84891ac095543c1', 65, '0e60de3'), record('a2', 66, '1111111'), record('a3', 67, '2222222')]
  files.set(`${DIR}/sessions/local_pm.json`, JSON.stringify(track('local_pm', { agents: seeded })))
  await $.session.start(START)
  await clock.advance(31_000)
  const agents = () => JSON.parse(files.get(`${DIR}/sessions/local_pm.json`)!).agents as { id: string; state: string }[]
  expect(agents().map(a => [a.id, a.state])).toEqual([
    ['ae84891ac095543c1', 'done'],
    ['a2', 'done'],
    ['a3', 'dropped'],
  ])
  // With HEAD where it was, the one still dropped is not asked about again every round.
  const before = asked.filter(line => line.includes('2222222')).length
  await clock.advance(31_000)
  await clock.advance(31_000)
  expect(asked.filter(line => line.includes('2222222')).length).toBe(before)
  // Its work item closes: the agent no longer stands in the way.
  await $.tool.call({ tool: 'mcp__project-pm__ledger', action: 'add', text: 'track contrast', owner: 'agent:ae84891ac095543c1' } as never)
  const closed = (await $.tool.call({ tool: 'mcp__project-pm__ledger', action: 'update', id: 1, status: 'done', qa: 'pass', qa_by: 'agent:q1' } as never)) as { result?: unknown }
  expect(String(closed.result)).toMatch(/^已更新工作項目 T-01/)
})

/** The notice the engine sends when an agent stops with background work of its own still running: completed, yet interim. */
const interimNotice = (id: string, result: string, says: { summary?: boolean; note?: boolean; status?: string } = {}) =>
  `<task-notification>\n<task-id>${id}</task-id>\n<status>${says.status ?? 'completed'}</status>\n` +
  `<summary>Agent "T-65 track contrast and tag runes" ${says.summary === false ? 'finished' : 'is waiting on its own background work'}</summary>\n` +
  (says.note === false ? '' : '<note>This agent stopped with background work of its own still running. It may resume on its own when that work completes or reports, and the same task-id notifies again if it does; the result below may be interim.</note>\n') +
  `<result>${result}</result>\n<usage><subagent_tokens>31000</subagent_tokens><tool_uses>7</tool_uses><duration_ms>90000</duration_ms></usage>\n</task-notification>`

test('a notice that says the agent waits on its own background work is interim, by its note or its summary (T-69)', () => {
  expect(noticesOf(interimNotice('a1', 'Waiting for the test notifications.'))[0]).toMatchObject({ id: 'a1', status: 'completed', interim: true })
  expect(noticesOf(interimNotice('a1', 'x', { summary: false }))[0]).toMatchObject({ interim: true })
  expect(noticesOf(interimNotice('a1', 'x', { note: false }))[0]).toMatchObject({ interim: true })
  // The final one, and one that failed or was killed, are not.
  expect(noticesOf(notice('a1', '[done, 0e60de3] x'))[0]!.interim).toBe(undefined)
  expect(noticesOf(interimNotice('a1', 'x', { status: 'killed' }))[0]!.interim).toBe(undefined)
  expect(noticesOf(interimNotice('a1', 'x', { status: 'failed' }))[0]!.interim).toBe(undefined)
})

test('an agent waiting on its own background work stays running until its final notice (T-69)', ZH, async ($, on) => {
  const files: Files = new Map()
  const clock = mock.clock(on, { now: NOW })
  const w = agentWorld(on, files, settlingGit(new Set(), { '0e60de3': '+ t65-polish' }))
  await $.session.start(START)
  type AgentRow = { id: string; state: string; endedAt?: number; [k: string]: unknown }
  const agents = () => JSON.parse(files.get(`${DIR}/sessions/local_pm.json`)!).agents as AgentRow[]
  const board = async () => String(((await $.tool.call({ tool: 'mcp__project-pm__board' } as never)) as { result?: unknown }).result)
  await $.tool.call({ tool: 'Agent', tool_use_id: 'call-1', description: 'T-65 track contrast and tag runes', prompt: 'x', subagent_type: 'general-purpose' } as never)
  await $.tool.call({ tool: 'mcp__project-pm__ledger', action: 'add', text: 'track contrast', owner: 'agent:a1' } as never)

  // It stops while its tests still run: completed, yet interim. It runs on, with no end; its words are its progress.
  await clock.advance(60_000)
  await $.prompt.submit({ text: interimNotice('a1', 'Waiting for the test notifications.'), isMeta: true } as never)
  expect(agents()[0]).toMatchObject({ state: 'running', result: 'Waiting for the test notifications.' })
  expect(agents()[0]!.endedAt).toBe(undefined)
  expect(agents()[0]!.commit).toBe(undefined)
  expect(files.has(`${DIR}/reports/agents/a1.md`)).toBe(false)
  expect(w.seen.at(-1)).toContain('<result>Waiting for the test notifications.</result>')
  await clock.advance(31_000)
  expect(agents()[0]).toMatchObject({ state: 'running' })
  const text = await board()
  expect(text).toMatch(/## 需要處理\n（無）/)
  expect(text).toContain('負責：Agent「T-65 track contrast and tag runes」（執行中）')
  const blocked = (await $.tool.call({ tool: 'mcp__project-pm__ledger', action: 'update', id: 1, status: 'done', qa: 'pass', qa_by: 'agent:q1' } as never)) as { result?: unknown }
  expect(String(blocked.result)).toMatch(/負責的 Agent「T-65 track contrast and tag runes」執行中/)

  // The final notice of the same task-id: to verify, its commit, its reply kept, and it ends now.
  await clock.advance(120_000)
  const ended = NOW + 211_000
  const reply = '[done, 0e60de3] Stage track contrast is fixed\nHow: …'
  await $.prompt.submit({ text: notice('a1', reply, worktreeOf('a1')), isMeta: true } as never)
  expect(agents()[0]).toMatchObject({ state: 'verify', commit: '0e60de3', endedAt: ended, result: '[done, 0e60de3] Stage track contrast is fixed', tokens: 58000, detail: `${DIR}/reports/agents/a1.md` })
  expect(files.get(`${DIR}/reports/agents/a1.md`)).toBe(`${reply}\n`)
})

test("a session's own background agent stays in the background through an interim notice, until its final one (T-69)", ZH, async ($, on) => {
  const files: Files = new Map()
  files.set(PROJECT_FILE, JSON.stringify({ key: projectKey(PROJECT), name: 'Acme 商店後台', path: PROJECT, pmId: 'local_pm', isDismissed: false, ledger: [], nextId: 1 }))
  mock.clock(on, { now: NOW })
  world(on, 'local_open', files)
  on('tool.call', { tool: 'Agent' }, () => ({ result: { agentId: 'ag1', isAsync: true, status: 'async_launched' } }) as never)
  on('prompt.submit', ($, e) => ({ text: e.text }) as never)
  await $.session.start(START)
  const file = () => JSON.parse(files.get(`${DIR}/sessions/local_open.json`)!)
  await $.tool.call({ tool: 'Agent', tool_use_id: 'c1', description: '跑整合測試', prompt: 'x', subagent_type: 'general-purpose', run_in_background: true } as never)
  expect(file().background).toEqual([{ id: 'ag1', label: '跑整合測試', at: NOW }])
  // It stopped while its own tests still run: by the note or by the summary, the session still waits on it.
  await $.prompt.submit({ text: interimNotice('ag1', 'Waiting for the test notifications.'), isMeta: true } as never)
  expect(file().background).toEqual([{ id: 'ag1', label: '跑整合測試', at: NOW }])
  expect(finishedTasks(interimNotice('ag1', 'x', { note: false }))).toEqual([])
  expect(finishedTasks(interimNotice('ag1', 'x', { summary: false }))).toEqual([])
  // One killed with the same words has ended; so has the final notice.
  expect(finishedTasks(interimNotice('ag1', 'x', { status: 'killed' }))).toEqual(['ag1'])
  await $.prompt.submit({ text: notice('ag1', '[done] all tests pass'), isMeta: true } as never)
  expect(file().background).toEqual([])
})

/** A final notice whose reply quotes the engine's interim words (a report about T-69 itself), tags and all. */
const quotingNotice = (id: string) =>
  notice(
    id,
    '[done, 0e60de3] Interim notices are read apart\nThe engine sends <summary>Agent "x" is waiting on its own background work</summary> and ' +
      '<note>This agent stopped with background work of its own still running. It may resume on its own when that work completes or reports, and the same task-id notifies again if it does; the result below may be interim.</note>',
    worktreeOf(id),
  )

test("a final notice whose reply quotes the engine's interim note and summary ends the agent and releases the session's task (T-69)", ZH, async ($, on) => {
  expect(noticesOf(quotingNotice('a1'))[0]!.interim).toBe(undefined)
  expect(finishedTasks(quotingNotice('ag1'))).toEqual(['ag1'])
  const files: Files = new Map()
  const clock = mock.clock(on, { now: NOW })
  agentWorld(on, files, settlingGit(new Set(), { '0e60de3': '+ t69-interim' }))
  await $.session.start(START)
  const agents = () => JSON.parse(files.get(`${DIR}/sessions/local_pm.json`)!).agents as { id: string; state: string; endedAt?: number }[]
  await $.tool.call({ tool: 'Agent', tool_use_id: 'call-1', description: 'T-69 interim notices', prompt: 'x', subagent_type: 'general-purpose' } as never)
  await clock.advance(60_000)
  await $.prompt.submit({ text: quotingNotice('a1'), isMeta: true } as never)
  expect(agents()[0]).toMatchObject({ state: 'verify', commit: '0e60de3', endedAt: NOW + 60_000 })
})

test('an agent whose last notice was interim runs on while the engine lists it, and is lost once it no longer does (T-71)', ZH, async ($, on) => {
  const files: Files = new Map()
  const clock = mock.clock(on, { now: NOW })
  const w = agentWorld(on, files, settlingGit(new Set(), {}))
  await $.session.start(START)
  const agents = () => JSON.parse(files.get(`${DIR}/sessions/local_pm.json`)!).agents as { id: string; state: string; endedAt?: number }[]
  await $.tool.call({ tool: 'Agent', tool_use_id: 'call-1', description: 'T-65 track contrast and tag runes', prompt: 'x', subagent_type: 'general-purpose' } as never)
  await $.prompt.submit({ text: interimNotice('a1', 'Waiting for the test notifications.'), isMeta: true } as never)
  // The engine keeps it, listed as waiting, while its own background work runs.
  await clock.advance(31_000)
  await clock.advance(31_000)
  expect(agents()[0]).toMatchObject({ state: 'running' })
  // Gone from the list (its process ended with the PM's), it notifies no more: lost at the next round.
  w.live.splice(0, 1)
  await clock.advance(31_000)
  expect(agents()[0]).toMatchObject({ state: 'lost' })
  expect(agents()[0]!.endedAt).toBeGreaterThan(NOW + 62_000)
})

test('after an interim notice, the final one ends the agent with no waiting mark left, and a killed or failed one ends it failed (T-71)', ZH, async ($, on) => {
  const files: Files = new Map()
  const clock = mock.clock(on, { now: NOW })
  agentWorld(on, files, settlingGit(new Set(), { '0e60de3': '+ t65-polish' }))
  await $.session.start(START)
  const agents = () => JSON.parse(files.get(`${DIR}/sessions/local_pm.json`)!).agents as { id: string; state: string; endedAt?: number; [k: string]: unknown }[]
  const one = (id: string) => agents().find(a => a.id === id)!
  for (const n of [1, 2, 3]) await $.tool.call({ tool: 'Agent', tool_use_id: `call-${n}`, description: `T-6${n} x`, prompt: 'x', subagent_type: 'general-purpose' } as never)
  for (const id of ['a1', 'a2', 'a3']) await $.prompt.submit({ text: interimNotice(id, 'Waiting for the test notifications.'), isMeta: true } as never)
  expect(agents().map(a => a.state)).toEqual(['running', 'running', 'running'])
  await clock.advance(60_000)
  // The final notice: to verify, ended now, and nothing of its wait kept.
  await $.prompt.submit({ text: notice('a1', '[done, 0e60de3] Stage track contrast is fixed', worktreeOf('a1')), isMeta: true } as never)
  expect(one('a1')).toMatchObject({ state: 'verify', commit: '0e60de3', endedAt: NOW + 60_000 })
  expect(one('a1').waitingSince).toBe(undefined)
  // Killed, or failed, while it waited: it has ended, failed.
  const ending = (id: string, status: string) =>
    `<task-notification>\n<task-id>${id}</task-id>\n<status>${status}</status>\n<summary>Agent "x" was stopped</summary>\n<result>Waiting for the test notifications.</result>\n</task-notification>`
  await $.prompt.submit({ text: ending('a2', 'killed'), isMeta: true } as never)
  await $.prompt.submit({ text: ending('a3', 'failed'), isMeta: true } as never)
  for (const id of ['a2', 'a3']) {
    expect(one(id)).toMatchObject({ state: 'failed', endedAt: NOW + 60_000, result: 'Waiting for the test notifications.' })
    expect(one(id).waitingSince).toBe(undefined)
  }
})

test('an agent reply that writes </result> itself is read in full, to the last </result> (T-71)', ZH, async ($, on) => {
  const reply = '[done, 0e60de3] Notices read in full\nThe engine closes the reply with </result>, and this line still belongs to it.\nLast line.'
  expect(noticesOf(notice('a1', reply, worktreeOf('a1')))[0]).toMatchObject({ id: 'a1', status: 'completed', result: reply, tokens: 58000 })
  expect(noticesOf(interimNotice('a1', 'Waiting on </result> and more.'))[0]).toMatchObject({ result: 'Waiting on </result> and more.', interim: true })
  // The PM's record of it: its full reply saved.
  const files: Files = new Map()
  mock.clock(on, { now: NOW })
  agentWorld(on, files, settlingGit(new Set(), { '0e60de3': '+ t71-notices' }))
  await $.session.start(START)
  await $.tool.call({ tool: 'Agent', tool_use_id: 'call-1', description: 'T-71 notices', prompt: 'x', subagent_type: 'general-purpose' } as never)
  await $.prompt.submit({ text: notice('a1', reply, worktreeOf('a1')), isMeta: true } as never)
  expect(files.get(`${DIR}/reports/agents/a1.md`)).toBe(`${reply}\n`)
})

test('a notice whose summary says the agent waits on agents it started is interim too (T-71)', () => {
  const started = interimNotice('a1', 'x', { note: false }).replace('is waiting on its own background work', 'is waiting on agents it started')
  expect(started).toContain('<summary>Agent "T-65 track contrast and tag runes" is waiting on agents it started</summary>')
  expect(noticesOf(started)[0]).toMatchObject({ interim: true })
  expect(finishedTasks(started)).toEqual([])
  // Killed, it has ended all the same.
  const killed = started.replace('<status>completed</status>', '<status>killed</status>')
  expect(noticesOf(killed)[0]!.interim).toBe(undefined)
  expect(finishedTasks(killed)).toEqual(['a1'])
})

test("the person's closing settles an ended agent only when it came after the end", () => {
  const one = { id: 'a9', description: 'T-09 x', item: 9, type: 'general-purpose', isolated: true, state: 'verify', startedAt: 100, endedAt: 200 } as const
  const item = (status: string, updatedAt: number, owner = 'agent:a9') => ({ id: 1, text: 'x', owner, status, createdAt: 50, updatedAt }) as never
  expect(settledAgentState(one, [item('dropped', 300)])).toBe('dropped')
  expect(settledAgentState(one, [item('dropped', 300), item('done', 250)])).toBe('done')
  expect(settledAgentState(one, [item('dropped', 300), item('open', 250)])).toBe(null)
  expect(settledAgentState(one, [item('dropped', 150)])).toBe(null)
  expect(settledAgentState(one, [item('dropped', 300, 'agent:a8')])).toBe(null)
  expect(settledAgentState({ ...one, state: 'running', endedAt: undefined }, [item('dropped', 300)])).toBe(null)
  expect([isSettledAgent('done'), isSettledAgent('dropped'), isSettledAgent('verify'), isSettledAgent('failed')]).toEqual([true, true, false, false])
})

test('an ended agent that owns nothing (a QA agent) settles by its own work item, closed after it ended (T-49)', () => {
  // "T-37 QA (7th)": failed, never an owner (qa_by may not be the owner); T-37 closed after it.
  const qa = { id: 'q7', description: 'T-37 QA（第七次）', item: 37, type: 'Explore', isolated: false, state: 'failed', startedAt: 100, endedAt: 200 } as const
  const item = (status: string, updatedAt: number, id = 37) => ({ id, text: 'x', owner: 'local_dev', status, createdAt: 50, updatedAt }) as never
  expect(settledAgentState(qa, [item('done', 300)])).toBe('done')
  expect(settledAgentState(qa, [item('dropped', 300)])).toBe('dropped')
  for (const state of ['lost', 'decide', 'verify'] as const) expect(settledAgentState({ ...qa, state }, [item('done', 300)])).toBe('done')
  // Still open: still listed.
  expect(settledAgentState(qa, [item('open', 300)])).toBe(null)
  // Closed before it ended: its own end says more.
  expect(settledAgentState(qa, [item('done', 150)])).toBe(null)
  // Another item, or none named.
  expect(settledAgentState(qa, [item('done', 300, 36)])).toBe(null)
  expect(settledAgentState({ ...qa, item: null }, [item('done', 300)])).toBe(null)
  expect(settledAgentState({ ...qa, state: 'running', endedAt: undefined }, [item('done', 300)])).toBe(null)
  // Its item is the PM's own project's: another project's T-37 says nothing of it.
  expect(settledAgentState(qa, [item('done', 300)], [item('open', 300)])).toBe(null)
  expect(settledAgentState(qa, [item('open', 300)], [item('done', 300)])).toBe('done')
})

test('an agent waiting on a decision is let go once the PM starts another agent on its work item after it ended (T-74)', () => {
  // "T-15 date format": asked whether to convert old dates; the PM took the answer to "T-15 convert dates", still open.
  const asked = { id: 'd1', description: 'T-15 date format', item: 15, type: 'Explore', isolated: false, state: 'decide', result: '[waiting_user] convert them, or leave them?', startedAt: 100, endedAt: 200 } as const
  const next = { id: 'd2', description: 'T-15 convert dates', item: 15, type: 'general-purpose', isolated: true, state: 'running', startedAt: 250 } as const
  const open = [{ id: 15, text: 'x', owner: 'agent:d2', status: 'open', createdAt: 50, updatedAt: 260 }] as never
  expect(settledAgentState(asked, open, open, [asked, next])).toBe('dropped')
  expect(settledAgents([asked, next], open).map(a => a.state)).toEqual(['dropped', 'running'])
  // Started before it ended (alongside it), or on another item, or with no item: its question still stands.
  expect(settledAgentState(asked, open, open, [asked, { ...next, startedAt: 150 }])).toBe(null)
  expect(settledAgentState(asked, open, open, [asked, { ...next, item: 16 }])).toBe(null)
  expect(settledAgentState({ ...asked, item: null }, open, open, [{ ...asked, item: null }, { ...next, item: null }])).toBe(null)
  // Only a decision is answered so: a failed or interrupted one still shows until its item closes.
  for (const state of ['failed', 'lost'] as const) expect(settledAgentState({ ...asked, state }, open, open, [{ ...asked, state }, next])).toBe(null)
})

test("the PM's marks of its ended agents: the latest since it ended stands; an id is found however written (T-74)", () => {
  const ended = { id: 'd1', description: 'T-15 date format', item: 15, type: 'Explore', isolated: false, state: 'decide', startedAt: 100, endedAt: 200 } as const
  const running = { id: 'r2', description: 'T-16 export', item: 16, type: 'Explore', isolated: false, state: 'running', startedAt: 150 } as const
  expect(markedAgents([ended, running], [{ id: 'd1', state: 'done', at: 300 }]).map(a => a.state)).toEqual(['done', 'running'])
  expect(markedAgents([ended], [{ id: 'd1', state: 'done', at: 300 }, { id: 'd1', state: 'dropped', at: 400 }])[0]!.state).toBe('dropped')
  // Made before it ended (it ran again since, and ended later): its own end says more. A running one is never marked.
  expect(markedAgents([ended], [{ id: 'd1', state: 'done', at: 150 }])[0]!.state).toBe('decide')
  expect(markedAgents([running], [{ id: 'r2', state: 'done', at: 300 }])[0]!.state).toBe('running')
  expect(agentToMark([ended, running], ' agent:D1 ')).toEqual({ one: ended })
  expect(agentToMark([ended, running], 'd1')).toEqual({ one: ended })
  expect(agentToMark([ended, running], 'r2')).toEqual({ error: 'running' })
  expect(agentToMark([ended, running], 'd9')).toEqual({ error: 'notFound' })
  expect(agentToMark([ended], '')).toEqual({ error: 'notFound' })
  expect(withMark([{ id: 'd1', state: 'done', at: 300 }, { id: 'x', state: 'done', at: 1 }], { id: 'd1', state: 'dropped', at: 400 })).toEqual([{ id: 'x', state: 'done', at: 1 }, { id: 'd1', state: 'dropped', at: 400 }])
})

for (const lang of ['zh', 'en'] as const) {
  test(`T-74 (${lang}): the PM marks an agent that waited on a decision as handled with agent_done; a wrong or running id is refused in plain words`, lang === 'zh' ? ZH : { options: { language: 'en' } }, async ($, on) => {
    const files: Files = new Map()
    const clock = mock.clock(on, { now: NOW })
    agentWorld(on, files, () => null)
    await $.session.start(START)
    // The words below in the test's language, as the mod speaks it.
    setLang(lang === 'zh' ? 'zh-TW' : 'en')
    const ledger = async (input: object) => String(((await $.tool.call({ tool: 'mcp__project-pm__ledger', ...input } as never)) as { result?: unknown }).result)
    const board = async () => String(((await $.tool.call({ tool: 'mcp__project-pm__board' } as never)) as { result?: unknown }).result)
    const agents = () => JSON.parse(files.get(`${DIR}/sessions/local_pm.json`)!).agents as { id: string; state: string }[]
    await $.tool.call({ tool: 'Agent', tool_use_id: 'call-1', description: 'Check old date format', prompt: 'x', subagent_type: 'Explore' } as never)
    await $.tool.call({ tool: 'Agent', tool_use_id: 'call-2', description: 'Speed up the export', prompt: 'x', subagent_type: 'Explore' } as never)
    await clock.advance(1000)
    await $.prompt.submit({ text: notice('a1', '[waiting_user] 312 rows use day-first dates: convert them?'), isMeta: true } as never)
    const decide = t('board.attention.agentDecide', { name: 'Check old date format', line: '[waiting_user] 312 rows use day-first dates: convert them?' })
    // No work item: nothing settles it on its own.
    await clock.advance(31_000)
    expect(await board()).toContain(decide)
    // A wrong id names the PM's ended agents; a running one waits for its end. Nothing is marked.
    expect(await ledger({ action: 'agent_done', agent: 'a9' })).toBe(t('ledger.agentNotFound', { id: 'a9', known: 'a1 (Check old date format)' }))
    expect(await ledger({ action: 'agent_done', agent: 'a2' })).toBe(t('ledger.agentRunning', { id: 'a2' }))
    expect(await ledger({ action: 'agent_done', agent: 'a1', status: 'open' })).toBe(t('ledger.agentBadState'))
    expect(agents().map(a => a.state)).toEqual(['decide', 'running'])
    await clock.advance(1000)
    expect(await ledger({ action: 'agent_done', agent: 'agent:a1' })).toBe(t('ledger.agentMarked', { name: 'Check old date format', state: t('agent.state.done') }))
    expect(agents().map(a => a.state)).toEqual(['done', 'running'])
    expect(JSON.parse(files.get(PROJECT_FILE)!).agentMarks).toEqual([{ id: 'a1', state: 'done', at: NOW + 33_000 }])
    expect(await board()).not.toContain(decide)
    // The next check keeps it so.
    await clock.advance(31_000)
    expect(agents().map(a => a.state)).toEqual(['done', 'running'])
  })
}

// ── QA: the verdict a work item needs before it closes (docs/design/qa.md) ──

/** What the QA tests read, in each language. */
const QA_WORDS = {
  zh: {
    row: 'T-01 (id 1) [open] 清單批次修改｜負責：local_open',
    awaiting: /- \[待 QA\] T-01「清單批次修改」：商品列表頁（[^）]+）已交付，還沒有驗收紀錄。派一個「T-01 QA」Agent 驗收/,
    itemAwaiting: /- T-01 \(id 1\) \[open\] 清單批次修改｜負責：商品列表頁（[^）]+）｜待 QA/,
    none: /^無法將 T-01 標記為完成：還沒有驗收紀錄。派一個獨立的驗收 Agent/,
    bad: /^qa 只能是 pass、fail 或 skip，這次沒有修改。/,
    needsBy: /^qa 為 pass 或 fail 時要填 qa_by/,
    needsNote: /^qa 為 skip 時要在 qa_note 寫理由/,
    byOwner: /^驗收者不能是負責人（local_open），這次沒有修改。派一個獨立的「T-01 QA」Agent 驗收。/,
    updated: /^已更新工作項目 T-01（qa）。$/,
    updatedRow: /^T-01 \(id 1\) \[open\] 清單批次修改｜負責：local_open｜QA 不通過（agent:q1，於 3fa1c2e）$/m,
    failed: /- \[QA 不通過\] T-01「清單批次修改」：沒有重現測試（agent:q1）/,
    refusedFail: /^無法將 T-01 標記為完成：驗收不通過（沒有重現測試）。交回負責人修正/,
    closed: /^已更新工作項目 T-01（status、criteria、qa）。$/,
    closedRow: /^T-01 \(id 1\) \[done\] 清單批次修改｜負責：local_open｜QA 通過（agent:q2，於 3fa1c2e）｜驗收條件：批次改價後列表即時更新$/m,
    skipped: /\[done\] 文件錯字｜負責：未指派｜QA 略過：只改文件/,
    paneItemAwaiting: '待 QA',
    paneItemFailed: 'QA 不通過（agent q1，於 3fa1c2e）',
  },
  en: {
    row: 'T-01 (id 1) [open] Batch edit | owner: local_open',
    awaiting: /- \[Awaiting QA\] T-01 "Batch edit": its owner 商品列表頁 \([^)]+\) has delivered and there is no QA record. Start a "T-01 QA" agent/,
    itemAwaiting: /- T-01 \(id 1\) \[open\] Batch edit \| owner: 商品列表頁 \([^)]+\) \| awaiting QA/,
    none: /^Cannot mark T-01 done: it has no QA record. Start an independent QA agent/,
    bad: /^qa is pass, fail or skip; nothing was changed\./,
    needsBy: /^qa pass or fail needs qa_by/,
    needsNote: /^qa skip needs its reason in qa_note/,
    byOwner: /^Whoever checks an item may not be its owner \(local_open\); nothing was changed\. Start an independent "T-01 QA" agent\./,
    updated: /^Updated work item T-01 \(qa\)\.$/,
    updatedRow: /^T-01 \(id 1\) \[open\] Batch edit \| owner: local_open \| QA failed \(agent:q1 at 3fa1c2e\)$/m,
    failed: /- \[QA failed\] T-01 "Batch edit": 沒有重現測試 \(agent:q1\)/,
    refusedFail: /^Cannot mark T-01 done: it failed QA \(沒有重現測試\)\. Hand it back to its owner/,
    closed: /^Updated work item T-01 \(status, criteria, qa\)\.$/,
    closedRow: /^T-01 \(id 1\) \[done\] Batch edit \| owner: local_open \| QA passed \(agent:q2 at 3fa1c2e\) \| criteria: 批次改價後列表即時更新$/m,
    skipped: /\[done\] Typo in docs \| owner: unassigned \| QA skipped: 只改文件/,
    paneItemAwaiting: 'awaiting QA',
    paneItemFailed: 'QA failed (agent q1 at 3fa1c2e)',
  },
} as const

async function qaGate($: Parameters<TestBody>[0], on: On, lang: 'zh' | 'en') {
  const w = QA_WORDS[lang]
  const files: Files = new Map()
  // Items written before QA: no criteria, no qa. The owner has released its work (as in the release test above).
  const old = (id: number, text: string, owner: string | null) => ({ id, text, owner, status: 'open', note: '', createdAt: NOW - 7_200_000, updatedAt: NOW - 7_200_000 })
  const ledgerItems = [old(1, lang === 'zh' ? '清單批次修改' : 'Batch edit', 'local_open'), old(2, lang === 'zh' ? '文件錯字' : 'Typo in docs', null), old(3, lang === 'zh' ? '舊報表' : 'Old report', null)]
  files.set(PROJECT_FILE, JSON.stringify({ key: projectKey(PROJECT), name: 'Acme 商店後台', path: PROJECT, pmId: 'local_pm', isDismissed: false, ledger: ledgerItems, nextId: 4 }))
  const report = { status: 'done', summary: 'T-01 已隨 2.4.1 上線', delivery: 'released', commit: '3fa1c2e' }
  const plan = [{ content: '步驟 1', status: 'completed' }]
  files.set(`${DIR}/sessions/local_open.json`, JSON.stringify(track('local_open', { plan, report, reportAt: NOW - 600_000 - 1, lastAnswer: 'T-01 已隨 2.4.1 上線。' })))
  const clock = mock.clock(on, { now: NOW })
  world(on, 'local_pm', files, [], argv => (argv[0] === 'git' && argv[1] === 'rev-parse' ? { exitCode: 0, stdout: '3fa1c2e' } : null))
  await $.session.start(START)
  await clock.advance(61_000)
  const ledger = async (input: object) => String(((await $.tool.call({ tool: 'mcp__project-pm__ledger', ...input } as never)) as { result?: unknown }).result)
  const board = async () => String(((await $.tool.call({ tool: 'mcp__project-pm__board', include_done: true } as never)) as { result?: unknown }).result)
  const saved = () => JSON.parse(files.get(PROJECT_FILE)!).ledger as Record<string, unknown>[]
  const pane = async () =>
    $.ui.mount({
      plugin: 'project-pm',
      surface: 'desktop',
      component: 'Pane',
      requestId: 'project-pm',
      props: { title: 'PM', isFocused: false, bodyColumns: 44, placement: 'dock', scroll: { offset: 0, bodyRows: 80 } },
    } as never)

  // Old data reads as before; its owner has delivered, so the board and the pane ask for QA.
  expect(await ledger({ action: 'list', id: 1 })).toBe(w.row)
  let text = await board()
  expect(text).toMatch(w.awaiting)
  expect(text).toMatch(w.itemAwaiting)
  let ui = await pane()
  expect(howMany((await wholeBoard(ui)).rows, w.paneItemAwaiting)).toBe(1)

  // No verdict: it does not close, and nothing is written.
  expect(await ledger({ action: 'update', id: 1, status: 'done' })).toMatch(w.none)
  expect(saved()[0]).toEqual(ledgerItems[0])
  // A verdict that cannot be recorded changes nothing, a status beside it included.
  expect(await ledger({ action: 'update', id: 1, qa: 'maybe', qa_by: 'agent:q1', status: 'done' })).toMatch(w.bad)
  expect(await ledger({ action: 'update', id: 1, qa: 'pass', status: 'done' })).toMatch(w.needsBy)
  expect(await ledger({ action: 'update', id: 2, qa: 'skip', status: 'done' })).toMatch(w.needsNote)
  expect(await ledger({ action: 'update', id: 2, qa: 'skip', qa_note: '   ', status: 'done' })).toMatch(w.needsNote)
  expect(await ledger({ action: 'update', id: 2, qa: 'skip' })).toMatch(w.needsNote)
  expect(await ledger({ action: 'update', id: 1, qa: 'pass', qa_by: 'local_open', status: 'done' })).toMatch(w.byOwner)
  expect(saved()).toEqual(ledgerItems)
  // An update without QA writes the old item back without the new fields.
  await ledger({ action: 'update', id: 3, note: 'x' })
  expect(Object.keys(saved()[2]!).sort()).toEqual(Object.keys(ledgerItems[2]!).sort())

  // A failed verdict is kept and shown; the item stays open.
  expect(await ledger({ action: 'update', id: 1, qa: 'fail', qa_by: 'agent:q1', qa_note: '沒有重現測試' })).toMatch(w.updated)
  // The reply is one line (T-48); the whole row is the list's to show.
  expect(await ledger({ action: 'list', id: 1 })).toMatch(w.updatedRow)
  expect(saved()[0]!.qa).toEqual({ result: 'fail', by: 'agent:q1', at: NOW + 61_000, note: '沒有重現測試', commit: '3fa1c2e' })
  text = await board()
  expect(text).toMatch(w.failed)
  expect(text).not.toMatch(w.awaiting)
  await ui.unmount()
  ui = await pane()
  const { rows } = await wholeBoard(ui)
  expect([howMany(rows, w.paneItemFailed), howMany(rows, w.paneItemAwaiting)]).toEqual([1, 0])
  expect(await ledger({ action: 'update', id: 1, status: 'done' })).toMatch(w.refusedFail)
  // Its checker made its owner: the verdict was for another owner, so it goes, and the item does not close.
  await ledger({ action: 'update', id: 1, qa: 'pass', qa_by: 'agent:q1' })
  expect(await ledger({ action: 'update', id: 1, owner: 'agent:q1', status: 'done' })).toMatch(w.none)
  expect(saved()[0]!.owner).toBe('local_open')

  // Passed by someone else, criteria written, and closed in one call.
  expect(await ledger({ action: 'update', id: 1, qa: 'pass', qa_by: 'agent:q2', criteria: '批次改價後列表即時更新', status: 'done' })).toMatch(w.closed)
  expect(await ledger({ action: 'list', id: 1 })).toMatch(w.closedRow)
  expect(saved()[0]).toMatchObject({ status: 'done', criteria: '批次改價後列表即時更新', qa: { result: 'pass', by: 'agent:q2' } })
  // Skipped for a reason: the PM's own word closes it.
  await ledger({ action: 'update', id: 2, qa: 'skip', qa_note: '只改文件', status: 'done' })
  expect(saved()[1]).toMatchObject({ status: 'done', qa: { result: 'skipped', by: 'local_pm', note: '只改文件' } })
  expect(await ledger({ action: 'list', id: 2 })).toMatch(w.skipped)
  // Force still closes without QA, and only with a note.
  expect(await ledger({ action: 'update', id: 3, status: 'done', force: true })).toMatch(lang === 'zh' ? /^無法將 T-03 標記為完成：還沒有驗收紀錄/ : /^Cannot mark T-03 done: it has no QA record/)
  await ledger({ action: 'update', id: 3, status: 'done', force: true, note: '使用者確認不需要驗收' })
  expect(saved()[2]).toMatchObject({ status: 'done' })
  expect(saved()[2]!.qa).toBe(undefined)
  // A new item takes its criteria.
  await ledger({ action: 'add', text: 'x', criteria: '  匯出含表頭  ' })
  expect(saved()[3]).toMatchObject({ criteria: '匯出含表頭' })
}

test('the ledger closes an item only once it passed QA, checked by someone not its owner', ZH, async ($, on) => {
  await qaGate($, on, 'zh')
})

test('the ledger closes an item only once it passed QA, in English', { options: { language: 'en' } }, async ($, on) => {
  await qaGate($, on, 'en')
})

for (const lang of ['zh', 'en'] as const) {
  test(`T-108 (${lang}): with a PM only the PM records QA in the mod's own ledger; without one, any session does`, lang === 'zh' ? ZH : { options: { language: 'en' } }, async ($, on) => {
    const files: Files = new Map()
    const item = { id: 1, text: 'Acme coupon field', owner: 'local_open', status: 'open', note: '', createdAt: NOW, updatedAt: NOW }
    const write = (pmId: string | null) => files.set(PROJECT_FILE, JSON.stringify({ key: projectKey(PROJECT), name: 'Acme', path: PROJECT, pmId, isDismissed: false, ledger: [item], nextId: 2 }))
    write('local_pm')
    mock.clock(on, { now: NOW })
    // `lands` happens while the mod asks git for HEAD: after it read the project, before it writes.
    let lands: (() => void) | null = null
    world(on, 'local_pm', files, [], argv => {
      if (argv[0] !== 'git' || argv[1] !== 'rev-parse') return null
      lands?.()

      return { exitCode: 0, stdout: '3fa1c2e' }
    })
    await $.session.start(START)
    const ledger = async (input: object) => String(((await $.tool.call({ tool: 'mcp__project-pm__ledger', action: 'update', id: 1, ...input } as never)) as { result?: unknown }).result)
    const saved = () => JSON.parse(files.get(PROJECT_FILE)!) as { pmId: string | null; ledger: Record<string, unknown>[] }
    const onlyPm = lang === 'zh' ? /^只有這個專案的 PM 能記錄驗收結果/ : /^Only this project's PM records QA/
    const verdicts = [
      { qa: 'pass', qa_by: 'agent:q1' },
      { qa: 'fail', qa_by: 'agent:q1', qa_note: 'x' },
      { qa: 'skip', qa_note: 'x' },
    ]

    // Another session took the PM over: this one, whose tools are still there, records no verdict, nor the rest of that call.
    write('local_new')
    for (const verdict of verdicts) {
      expect(await ledger({ note: 'Checked', status: 'done', ...verdict })).toMatch(onlyPm)
      expect(saved()).toMatchObject({ pmId: 'local_new', ledger: [item] })
      expect(saved().ledger[0]!.qa).toBe(undefined)
    }
    // The rest of an item is still its to change.
    await ledger({ note: 'Started' })
    expect(saved().ledger[0]!.note).toBe('Started')

    // Handed over while the verdict was under way.
    write('local_pm')
    lands = () => write('local_new')
    expect(await ledger({ note: 'Checked', qa: 'pass', qa_by: 'agent:q1' })).toMatch(onlyPm)
    expect(saved()).toMatchObject({ pmId: 'local_new', ledger: [item] })
    lands = null

    // The PM, and any session while there is none, as before.
    for (const pmId of ['local_pm', null]) {
      for (const verdict of verdicts) {
        write(pmId)
        expect(await ledger(verdict)).toMatch(lang === 'zh' ? /^已更新工作項目 T-01/ : /^Updated work item T-01/)
        expect(saved().ledger[0]!.qa).toMatchObject({ result: verdict.qa === 'skip' ? 'skipped' : verdict.qa })
      }
    }
  })
}

test('QA is due once the owner has delivered: a session ended, to release or on CI; an agent done or to verify', () => {
  const delivered: Status[] = ['done', 'unreleased', 'ci']
  for (const status of ['running', 'asking', 'failed', 'open', 'unreleased', 'ci', 'waiting', 'done', 'stale'] as Status[]) expect(isDeliveredStatus(status)).toBe(delivered.includes(status))
  for (const state of ['running', 'done', 'verify', 'decide', 'failed', 'lost', 'dropped'] as const) expect(isDeliveredAgent(state)).toBe(state === 'done' || state === 'verify')
  const item = { id: 1, text: 'x', owner: 'local_a', status: 'open' as const, note: '', createdAt: NOW, updatedAt: NOW }
  expect([qaShown(item, false), qaShown(item, true), qaShown({ ...item, status: 'done' }, true)]).toEqual([null, 'awaiting', null])
  expect(qaShown({ ...item, qa: { result: 'fail', by: 'user', at: NOW, note: '' } }, false)).toBe('fail')
  // The gate on its own: a verdict by the owner, a failed one, or a skip without its reason never closes.
  const qa = (result: 'pass' | 'fail' | 'skipped', by = 'agent:q', note = 'n') => ({ result, by, at: NOW, note })
  expect([qaBlocker(qa('pass'), 'local_a', 'T-01'), qaBlocker(qa('skipped'), 'local_a', 'T-01'), qaBlocker(qa('pass'), null, 'T-01')]).toEqual([null, null, null])
  for (const blocked of [undefined, qa('fail'), qa('pass', 'local_a'), qa('skipped', 'agent:q', ' ')]) expect(qaBlocker(blocked, 'local_a', 'T-01')).not.toBe(null)
})

async function qaBriefs($: Parameters<TestBody>[0], on: On, lang: 'zh' | 'en') {
  const files: Files = new Map()
  mock.clock(on, { now: NOW })
  const w = agentWorld(on, files, argv => (argv[1] === 'rev-parse' ? { exitCode: 0, stdout: 'true' } : null))
  await $.session.start(START)
  const spawn = (id: string, description: string, subagentType: string) =>
    $.agent.spawn({ tool_use_id: id, prompt: 'x', description, subagentType, provider: { plugin: 'engine', tier: 'core' }, parentModel: 'claude-opus-5-5', background: true, fork: false } as never)
  const words =
    lang === 'zh'
      ? { qa: '這是 T-12 的獨立驗收（QA）', checks: ['只包含這個工作項目的標的', '修正之前會失敗', 'git show', 'git log -p', '讀程式推斷', '看 exit code', 'CHANGELOG', 'secret', '實際畫面'], qaReply: '[pass] 或 [fail]', reply: '[狀態, commit]', file: '寫進這個檔案：', inReply: '你不能寫檔：完整說明', readOnly: '這是唯讀工作：不要修改任何檔案。' }
      : { qa: 'This is the independent QA of T-12.', checks: ['only what this work item is about', 'fails before the fix', 'git show', 'git log -p', 'inferred from reading the code', 'read the exit code', 'CHANGELOG', 'secret', 'on screen'], qaReply: '[pass] or [fail]', reply: '[status, commit]', file: 'to this file: ', inReply: 'You cannot write files: put the full account', readOnly: 'This work only reads: change no file.' }

  // A QA agent: the checklist, pass or fail for its first line, and the rest in its reply (it only reads).
  await spawn('c1', lang === 'zh' ? 'T-12 QA（第二次）' : 'T-12 QA (second)', 'Explore')
  const qa = w.spawned[0]!.prompt
  expect(qa).toContain(words.qa)
  for (const check of words.checks) expect(qa).toContain(check)
  // A QA agent only reads: nothing it is asked to do may write, not even outside the project's folder.
  expect(qa).not.toContain('git archive')
  expect([qa.includes(words.qaReply), qa.includes(words.inReply), qa.includes(words.readOnly)]).toEqual([true, true, true])
  expect([qa.includes(words.reply), qa.includes(words.file)]).toEqual([false, false])
  // Another agent that only reads: the usual first line, its account in its reply, no checklist.
  await spawn('c2', 'T-13 QA-free lookup', 'Explore')
  const lookup = w.spawned[1]!.prompt
  expect([lookup.includes(words.reply), lookup.includes(words.inReply), lookup.includes(words.qa), lookup.includes(words.file)]).toEqual([true, true, false, false])
  // One that writes: the detail file, as before, and no checklist.
  await spawn('c3', 'T-14 Fix', 'general-purpose')
  const writer = w.spawned[2]!.prompt
  expect([writer.includes(words.reply), writer.includes(words.file), writer.includes(words.inReply), writer.includes(words.qa)]).toEqual([true, true, false, false])

  // The QA agent's verdict and account: its first line for the PM, the rest kept in a file.
  await $.tool.call({ tool: 'Agent', tool_use_id: 'c1', description: 'T-12 QA', prompt: 'x', subagent_type: 'Explore' } as never)
  await $.prompt.submit({ text: notice('a1', '[fail] no repro test\n1. diff ok\n2. missing', ''), isMeta: true } as never)
  const one = JSON.parse(files.get(`${DIR}/sessions/local_pm.json`)!).agents[0]
  expect(one).toMatchObject({ id: 'a1', state: 'done', result: '[fail] no repro test', detail: `${DIR}/reports/agents/a1.md` })
  expect(files.get(`${DIR}/reports/agents/a1.md`)).toBe('[fail] no repro test\n1. diff ok\n2. missing\n')
}

test('a QA agent gets the checklist; an agent that only reads keeps its account in its reply', ZH, async ($, on) => {
  await qaBriefs($, on, 'zh')
})

test('a QA agent gets the checklist, in English', { options: { language: 'en' } }, async ($, on) => {
  await qaBriefs($, on, 'en')
})

test('a QA description leads with the item and QA', () => {
  expect(['T-12 QA', ' t-3 qa of export', 'T-12 QA: diff abc', 'T-31 QA（第二次）', 'T-31 QA(2nd)', 'T-31 QA (2nd)', 'T-31 QA-2', 'T-31 QA、複驗'].map(isQaDescription)).toEqual([true, true, true, true, true, true, true, true])
  expect(['T-12 QAX', 'T-12 QAfix', 'T-13 QA-free', 'T-13 QA-free lookup', 'T-12 QA-less', 'QA T-12', 'T-12 fix QA', 'T-12'].map(isQaDescription)).toEqual([false, false, false, false, false, false, false, false])
})

test('the QA core decides on plain data, with no engine: an update, a close and the attention lines, in both languages', () => {
  const was = getLang()
  try {
    for (const lang of ['zh-TW', 'en'] as const) {
      setLang(lang)
      const item = { id: 7, text: 'Export', owner: 'local_dev', status: 'open' as const, note: '', createdAt: NOW, updatedAt: NOW }
      // Recording only: the verdict it keeps; a bad one is refused; closing without one is refused.
      expect(qaUpdate(item, { qa: 'fail', qa_by: 'agent:q', qa_note: 'no test' }, 'local_dev', 'pm', NOW, false, 'abc1234')).toEqual({ qa: { result: 'fail', by: 'agent:q', at: NOW, note: 'no test', commit: 'abc1234' }, isRecorded: true, refusal: null })
      expect(qaUpdate(item, {}, 'local_dev', 'pm', NOW, false)).toEqual({ qa: undefined, isRecorded: false, refusal: null })
      expect('error' in qaUpdate(item, { qa: 'pass', qa_by: 'LOCAL_DEV ' }, 'local_dev', 'pm', NOW, false)).toBe(true)
      const unchecked = qaUpdate(item, {}, 'local_dev', 'pm', NOW, true)
      expect('refusal' in unchecked && unchecked.refusal !== null).toBe(true)
      // A failed verdict recorded with a close: kept, and the close refused.
      const failedClose = qaUpdate(item, { qa: 'fail', qa_by: 'agent:q' }, 'local_dev', 'pm', NOW, true)
      expect('qa' in failedClose && failedClose.isRecorded && failedClose.qa?.result === 'fail' && failedClose.refusal !== null).toBe(true)
      // Closing: a pass by someone else goes through; the verdict it had counts too, unless its checker is now the owner.
      const passed = { ...item, qa: { result: 'pass' as const, by: 'agent:q', at: NOW, note: '' } }
      expect(qaUpdate(passed, {}, 'local_dev', 'pm', NOW, true)).toEqual({ qa: passed.qa, isRecorded: false, refusal: null })
      expect(qaUpdate(passed, {}, ' LOCAL_DEV', 'pm', NOW, true)).toEqual({ qa: passed.qa, isRecorded: false, refusal: null })
      // Another owner, or a reopen: the verdict goes.
      expect(qaUpdate(passed, {}, 'local_other', 'pm', NOW, false)).toEqual({ qa: undefined, isRecorded: false, refusal: null })
      expect(qaUpdate({ ...passed, status: 'done' }, { status: 'open' }, 'local_dev', 'pm', NOW, false)).toEqual({ qa: undefined, isRecorded: false, refusal: null })
      // A skip is the caller's own word.
      expect(qaUpdate(item, { qa: 'skip', qa_note: 'docs' }, 'local_dev', 'pm', NOW, true)).toEqual({ qa: { result: 'skipped', by: 'pm', at: NOW, note: 'docs' }, isRecorded: true, refusal: null })
      // Attention: awaiting once the host says the owner delivered, failed whatever it says; closed items never.
      const failed = { ...item, id: 8, qa: { result: 'fail' as const, by: 'agent:q', at: NOW, note: 'no test' } }
      const lines = qaAttention([item, failed, { ...item, id: 9, status: 'done' as const }], owner => owner === 'local_dev', owner => `<${owner}>`)
      expect(lines.length).toBe(2)
      expect(lines[0]).toContain('T-07')
      expect(lines[0]).toContain('<local_dev>')
      expect(lines[1]).toContain('T-08')
      expect(lines[1]).toContain('no test')
      expect(qaAttention([item], () => false, String)).toEqual([])
    }
  } finally {
    setLang(was)
  }
})

// ── The T-31 QA review's findings B, C, D, F, G: each reproduced first, in both languages ──

const FINDING_WORDS = {
  zh: {
    byOwner: /^驗收者不能是負責人（[^）]+），這次沒有修改。/,
    byOwnerClose: /^無法將 T-04 標記為完成：驗收者 Local_Open 就是負責人。/,
    none: /^無法將 T-01 標記為完成：還沒有驗收紀錄。/,
    kept: /^QA 已記錄，但結案被擋：無法將 T-06 標記為完成：驗收不通過（缺測試）。/,
    itemFailed: /- T-06 \(id 6\) \[open\] 匯出欄位｜負責：商品列表頁（[^）]+）｜QA 不通過（agent:q3，於 3fa1c2e）/,
    gone: /- \[待 QA\] T-03「舊報表」：local_gone（已不在清單中）已交付，還沒有驗收紀錄。/,
    paneAwaiting: '待 QA',
  },
  en: {
    byOwner: /^Whoever checks an item may not be its owner \([^)]+\); nothing was changed\./,
    byOwnerClose: /^Cannot mark T-04 done: it was checked by Local_Open, its owner\./,
    none: /^Cannot mark T-01 done: it has no QA record\./,
    kept: /^QA recorded, but closing was refused: Cannot mark T-06 done: it failed QA \(缺測試\)\./,
    itemFailed: /- T-06 \(id 6\) \[open\] 匯出欄位 \| owner: 商品列表頁 \([^)]+\) \| QA failed \(agent:q3 at 3fa1c2e\)/,
    gone: /- \[Awaiting QA\] T-03 "舊報表": its owner local_gone \(no longer listed\) has delivered and there is no QA record\./,
    paneAwaiting: 'awaiting QA',
  },
} as const

async function qaFindings($: Parameters<TestBody>[0], on: On, lang: 'zh' | 'en') {
  const w = FINDING_WORDS[lang]
  const files: Files = new Map()
  const at = NOW - 7_200_000
  const item = (id: number, text: string, owner: string | null, extra: object = {}) => ({ id, text, owner, status: 'open', note: '', createdAt: at, updatedAt: at, ...extra })
  const items = [
    item(1, '商品匯入', 'local_open'),
    item(2, '已結案的頁面', 'local_open', { status: 'done', qa: { result: 'pass', by: 'agent:q1', at, note: '' } }),
    item(3, '舊報表', 'local_gone'),
    item(4, '舊紀錄', 'local_open', { qa: { result: 'pass', by: 'Local_Open ', at, note: '' } }),
    item(5, '文件', null, { criteria: '保留這條' }),
    item(6, '匯出欄位', 'local_open'),
  ]
  files.set(PROJECT_FILE, JSON.stringify({ key: projectKey(PROJECT), name: 'Acme 商店後台', path: PROJECT, pmId: 'local_pm', isDismissed: false, ledger: items, nextId: 7 }))
  const report = { status: 'done', summary: 'T-01 已隨 2.4.1 上線', delivery: 'released', commit: '3fa1c2e' }
  files.set(`${DIR}/sessions/local_open.json`, JSON.stringify(track('local_open', { plan: [{ content: '步驟 1', status: 'completed' }], report, reportAt: NOW - 600_000 - 1, lastAnswer: 'T-01 已隨 2.4.1 上線。' })))
  const clock = mock.clock(on, { now: NOW })
  world(on, 'local_pm', files, [], argv => (argv[0] === 'git' && argv[1] === 'rev-parse' ? { exitCode: 0, stdout: '3fa1c2e9b0d4c6a8e2f1b3d5c7a9e0f2b4d6c8a1' } : null))
  await $.session.start(START)
  await clock.advance(61_000)
  const ledger = async (input: object) => String(((await $.tool.call({ tool: 'mcp__project-pm__ledger', ...input } as never)) as { result?: unknown }).result)
  const board = async () => String(((await $.tool.call({ tool: 'mcp__project-pm__board' } as never)) as { result?: unknown }).result)
  const saved = (id: number) => (JSON.parse(files.get(PROJECT_FILE)!).ledger as Record<string, unknown>[]).find(i => i.id === id)!

  // F: an owner no longer listed (archived, or gone) has nothing left to do: its open items await QA, on the board and the pane.
  expect(await board()).toMatch(w.gone)
  const ui = await $.ui.mount({
    plugin: 'project-pm',
    surface: 'desktop',
    component: 'Pane',
    requestId: 'project-pm',
    props: { title: 'PM', isFocused: false, bodyColumns: 44, placement: 'dock', scroll: { offset: 0, bodyRows: 80 } },
  } as never)
  expect(howMany((await wholeBoard(ui)).rows, w.paneAwaiting)).toBe(3)
  await ui.unmount()

  // B: the owner checking its own work is caught whatever its case or spaces, on either side.
  expect(await ledger({ action: 'update', id: 1, qa: 'pass', qa_by: 'LOCAL_OPEN' })).toMatch(w.byOwner)
  expect(await ledger({ action: 'update', id: 1, qa: 'pass', qa_by: ' local_open ' })).toMatch(w.byOwner)
  await ledger({ action: 'update', id: 1, owner: ' agent:a1 ' })
  expect(await ledger({ action: 'update', id: 1, qa: 'pass', qa_by: 'agent:A1' })).toMatch(w.byOwner)
  expect(saved(1).owner).toBe('agent:a1')
  expect(saved(1).qa).toBe(undefined)
  // …and a verdict already kept by the owner under another spelling does not close the item.
  expect(await ledger({ action: 'update', id: 4, status: 'done' })).toMatch(w.byOwnerClose)

  // C: a verdict is for the owner it checked, and records the project's HEAD it checked.
  await ledger({ action: 'update', id: 1, owner: 'local_open' })
  await ledger({ action: 'update', id: 1, qa: 'pass', qa_by: 'agent:q1' })
  expect(saved(1).qa).toEqual({ result: 'pass', by: 'agent:q1', at: NOW + 61_000, note: '', commit: '3fa1c2e' })
  await ledger({ action: 'update', id: 1, owner: 'LOCAL_OPEN' })
  expect(saved(1).qa).toMatchObject({ result: 'pass' })
  await ledger({ action: 'update', id: 1, owner: 'local_ask' })
  expect(saved(1).qa).toBe(undefined)
  expect(await ledger({ action: 'update', id: 1, status: 'done' })).toMatch(w.none)
  // Reopened after it closed: its verdict goes too.
  await ledger({ action: 'update', id: 2, status: 'open' })
  expect(saved(2)).toMatchObject({ status: 'open' })
  expect(saved(2).qa).toBe(undefined)

  // D: a verdict recorded beside a refused close is kept; the answer says so and why it did not close.
  expect(await ledger({ action: 'update', id: 6, qa: 'fail', qa_by: 'agent:q3', qa_note: '缺測試', status: 'done' })).toMatch(w.kept)
  expect(saved(6)).toMatchObject({ status: 'open', qa: { result: 'fail', by: 'agent:q3', note: '缺測試', commit: '3fa1c2e' } })
  expect(await board()).toMatch(w.itemFailed)

  // G: criteria that are not text leave the criteria as they were; an empty string clears them.
  await ledger({ action: 'update', id: 5, criteria: 5 })
  await ledger({ action: 'update', id: 5, criteria: null })
  expect(saved(5).criteria).toBe('保留這條')
  await ledger({ action: 'update', id: 5, criteria: '' })
  expect(saved(5).criteria).toBe(undefined)
}

test('QA review findings: owner spelling, a new owner or a reopen voids the verdict, a refused close keeps it, a gone owner awaits QA', ZH, async ($, on) => {
  await qaFindings($, on, 'zh')
})

test('QA review findings, in English', { options: { language: 'en' } }, async ($, on) => {
  await qaFindings($, on, 'en')
})

// ── Owner ids written with spaces or another case: every check finds the owner (QA review, follow-up 1) ──

async function ownerSpelling($: Parameters<TestBody>[0], on: On) {
  const files: Files = new Map()
  mock.clock(on, { now: NOW })
  agentWorld(on, files, argv => (argv[1] === 'rev-parse' ? { exitCode: 0, stdout: 'true' } : null))
  // Old items, their owners written before ids were trimmed: a running agent, and a session waiting on CI.
  const at = NOW - 3_600_000
  const items = [
    { id: 1, text: 'Export', owner: ' agent:a1 ', status: 'open', note: '', createdAt: at, updatedAt: at },
    { id: 2, text: 'Import', owner: 'LOCAL_OPEN', status: 'open', note: '', createdAt: at, updatedAt: at },
  ]
  files.set(PROJECT_FILE, JSON.stringify({ key: projectKey(PROJECT), name: 'Acme 商店後台', path: PROJECT, pmId: 'local_pm', isDismissed: false, ledger: items, nextId: 3 }))
  files.set(`${DIR}/sessions/local_open.json`, JSON.stringify(track('local_open', { recap: 'Pushed to main; CI is still running. 已推上 main，CI 還在跑。' })))
  await $.session.start(START)
  await $.tool.call({ tool: 'Agent', tool_use_id: 'c1', description: 'T-01 Export', prompt: 'x', subagent_type: 'general-purpose' } as never)
  const ledger = async (input: object) => String(((await $.tool.call({ tool: 'mcp__project-pm__ledger', ...input } as never)) as { result?: unknown }).result)
  const saved = (id: number) => (JSON.parse(files.get(PROJECT_FILE)!).ledger as Record<string, unknown>[]).find(i => i.id === id)!

  // The running agent has not delivered: its item does not await QA. The session waiting on CI has (QA is due before
  // the release), and it is named, not taken for a session gone from the list.
  const board = String(((await $.tool.call({ tool: 'mcp__project-pm__board' } as never)) as { result?: unknown }).result)
  expect(board).not.toMatch(/\[(待 QA|Awaiting QA)\] T-01/)
  expect(board).toMatch(/\[(待 QA|Awaiting QA)\] T-02\D.*商品列表頁/)
  expect(board).not.toMatch(/LOCAL_OPEN/)
  // A pass does not close either: the owner gate finds the running agent and the session waiting on CI.
  await ledger({ action: 'update', id: 1, qa: 'pass', qa_by: 'agent:q1', status: 'done' })
  await ledger({ action: 'update', id: 2, qa: 'pass', qa_by: 'agent:q1', status: 'done' })
  expect([saved(1).status, saved(2).status]).toEqual(['open', 'open'])
  // New owners are written trimmed.
  await ledger({ action: 'add', text: 'x', owner: ' local_open ' })
  await ledger({ action: 'update', id: 2, owner: '  agent:a1 ' })
  expect([saved(3).owner, saved(2).owner]).toEqual(['local_open', 'agent:a1'])
}

test('an owner written with spaces or in another case is still found by every check', ZH, async ($, on) => {
  await ownerSpelling($, on)
})

test('an owner written with spaces or in another case is still found, in English', { options: { language: 'en' } }, async ($, on) => {
  await ownerSpelling($, on)
})

// ── A verdict recorded with a change of owner: neither the old owner nor the new one may be its checker (follow-up 2) ──

async function verdictWithNewOwner($: Parameters<TestBody>[0], on: On, lang: 'zh' | 'en') {
  const files: Files = new Map()
  const at = NOW - 3_600_000
  files.set(PROJECT_FILE, JSON.stringify({ key: projectKey(PROJECT), name: 'Acme 商店後台', path: PROJECT, pmId: 'local_pm', isDismissed: false, ledger: [{ id: 1, text: 'Export', owner: 'local_open', status: 'open', note: '', createdAt: at, updatedAt: at }], nextId: 2 }))
  mock.clock(on, { now: NOW })
  world(on, 'local_pm', files)
  await $.session.start(START)
  const ledger = async (input: object) => String(((await $.tool.call({ tool: 'mcp__project-pm__ledger', ...input } as never)) as { result?: unknown }).result)
  const saved = () => JSON.parse(files.get(PROJECT_FILE)!).ledger[0] as Record<string, unknown>
  const refused = lang === 'zh' ? /^驗收者不能是負責人（local_open），這次沒有修改。/ : /^Whoever checks an item may not be its owner \(local_open\); nothing was changed\./

  // The old owner hands the item on and passes its own work in the same update: refused, nothing changes.
  expect(await ledger({ action: 'update', id: 1, owner: 'local_ask', qa: 'pass', qa_by: 'LOCAL_OPEN ' })).toMatch(refused)
  expect(saved()).toMatchObject({ owner: 'local_open' })
  expect(saved().qa).toBe(undefined)
  // The new owner may not either; someone else may.
  expect(await ledger({ action: 'update', id: 1, owner: 'local_ask', qa: 'pass', qa_by: 'local_ask' })).toMatch(lang === 'zh' ? /^驗收者不能是負責人（local_ask）/ : /^Whoever checks an item may not be its owner \(local_ask\)/)
  await ledger({ action: 'update', id: 1, owner: 'local_ask', qa: 'pass', qa_by: 'agent:q1' })
  expect(saved()).toMatchObject({ owner: 'local_ask', qa: { result: 'pass', by: 'agent:q1' } })
}

test('a verdict recorded with a change of owner is checked against both owners', ZH, async ($, on) => {
  await verdictWithNewOwner($, on, 'zh')
})

test('a verdict recorded with a change of owner is checked against both owners, in English', { options: { language: 'en' } }, async ($, on) => {
  await verdictWithNewOwner($, on, 'en')
})

// ── An agent owner whose record is gone (pruned past AGENTS_KEPT) has delivered: its item awaits QA (follow-up 3) ──

async function prunedAgentOwner($: Parameters<TestBody>[0], on: On, lang: 'zh' | 'en') {
  const files: Files = new Map()
  mock.clock(on, { now: NOW })
  agentWorld(on, files, () => null)
  const at = NOW - 3_600_000
  files.set(PROJECT_FILE, JSON.stringify({ key: projectKey(PROJECT), name: 'Acme 商店後台', path: PROJECT, pmId: 'local_pm', isDismissed: false, ledger: [{ id: 1, text: 'Export', owner: 'agent:pruned1', status: 'open', note: '', createdAt: at, updatedAt: at }], nextId: 2 }))
  await $.session.start(START)
  const board = String(((await $.tool.call({ tool: 'mcp__project-pm__board' } as never)) as { result?: unknown }).result)
  expect(board).toMatch(lang === 'zh' ? /- \[待 QA\] T-01「Export」：Agent agent:pruned1（找不到紀錄）已交付/ : /- \[Awaiting QA\] T-01 "Export": its owner agent agent:pruned1 \(no record\) has delivered/)
  const ui = await $.ui.mount({
    plugin: 'project-pm',
    surface: 'desktop',
    component: 'Pane',
    requestId: 'project-pm',
    props: { title: 'PM', isFocused: false, bodyColumns: 44, placement: 'dock', scroll: { offset: 0, bodyRows: 80 } },
  } as never)
  expect(howMany((await wholeBoard(ui)).rows, lang === 'zh' ? '待 QA' : 'awaiting QA')).toBe(1)
  await ui.unmount()
  // Delivered for the close as well: once it passes QA it closes, with no force needed.
  const closed = String(((await $.tool.call({ tool: 'mcp__project-pm__ledger', action: 'update', id: 1, qa: 'pass', qa_by: 'agent:q1', status: 'done' } as never)) as { result?: unknown }).result)
  expect(closed).toBe(lang === 'zh' ? '已更新工作項目 T-01（status、qa）。' : 'Updated work item T-01 (status, qa).')
  expect(JSON.parse(files.get(PROJECT_FILE)!).ledger[0]).toMatchObject({ status: 'done', qa: { result: 'pass' } })
}

test("an agent owner whose record was pruned has delivered: its item awaits QA", ZH, async ($, on) => {
  await prunedAgentOwner($, on, 'zh')
})

test("an agent owner whose record was pruned has delivered, in English", { options: { language: 'en' } }, async ($, on) => {
  await prunedAgentOwner($, on, 'en')
})

test('a board that holds no agent records takes no agent owner for delivered', () => {
  const was = getLang()
  try {
    for (const lang of ['zh-TW', 'en'] as const) {
      setLang(lang)
      const item = { id: 1, text: 'Export', owner: 'agent:a9', status: 'open' as const, note: '', createdAt: NOW, updatedAt: NOW }
      const input = { project: { name: 'Acme', path: PROJECT }, sessions: [], tracks: {}, words: {}, ledger: [item], now: NOW, isIncludingDone: false }
      // The PM's own board, which holds its agents: one it no longer has a record of has delivered.
      expect(boardText({ ...input, agents: [] })).toMatch(/\[(待 QA|Awaiting QA)\] T-01/)
      // A board without the PM's agents (another project, a session that is not the PM) cannot tell.
      expect(boardText(input)).not.toMatch(/\[(待 QA|Awaiting QA)\] T-01/)
    }
  } finally {
    setLang(was)
  }
})

// ── Tests are not weakened to pass (T-36): the PM's rule and the QA checklist, in both languages ──

const NO_WEAKER_TESTS = {
  'zh-TW': {
    rule: ['測試失敗就改程式，不改測試', '派工時把這句寫進 brief', '逐項說明理由，經你同意才算數', '就退回'],
    check: ['git diff <範圍> -- <測試檔>', 'git log -p', '被刪除的測試案例或斷言', '改掉的預期值', '反例或邊界案例被換成比較容易通過的值', 'skip、only、todo', '放寬的門檻或容許誤差', '檔案和行號', '一律判 fail', '「被修改或刪除的測試」', '「無」'],
    swapped: '反例或邊界案例被換成比較容易通過的值',
  },
  en: {
    rule: ['When a test fails, fix the code, not the test', 'Say so in every brief', 'gives the reason for each one in its report and you agree', 'send the work back'],
    check: ['git diff <range> -- <test files>', 'git log -p', 'deleted test case or assertion', 'changed expected value', 'counter-example or edge case swapped for one easier to pass', 'skip, only or todo', 'loosened threshold or tolerance', 'file and line', 'is a fail', '"Tests changed or deleted"', '"None"'],
    swapped: 'counter-example or edge case swapped for one easier to pass',
  },
} as const

test('the PM is told, and the QA agent checks, that a failing test is fixed in the code, not weakened', () => {
  const was = getLang()
  try {
    for (const lang of ['zh-TW', 'en'] as const) {
      setLang(lang)
      const words = NO_WEAKER_TESTS[lang]
      const role = t('role.text', { project: 'Acme', path: PROJECT, board: 'board', ledger: 'ledger' })
      for (const phrase of words.rule) expect(role).toContain(phrase)
      const { checklist } = qaBrief('T-12')
      for (const phrase of words.check) expect(checklist).toContain(phrase)
    }
  } finally {
    setLang(was)
  }
})

test('the QA checklist covers a counter-example swapped for one that passes, as in c7f5078', () => {
  // c7f5078 replaced the counter-example 'T-13 QA-free lookup' (which the code wrongly took for QA) with 'T-12 QAfix'
  // (which it did not), so the test passed without the code being fixed.
  const diff = [
    "-  expect(['T-12 QAX', 'T-13 QA-free lookup', 'QA T-12'].map(isQaDescription)).toEqual([false, false, false])",
    "+  expect(['T-12 QAX', 'T-12 QAfix', 'QA T-12'].map(isQaDescription)).toEqual([false, false, false])",
  ]
  const removed = diff.filter(line => line.startsWith('-')).join('\n')
  const added = diff.filter(line => line.startsWith('+')).join('\n')
  // The change is the kind the checklist names: a counter-example gone, another in its place, the expectation unchanged.
  expect([removed.includes("'T-13 QA-free lookup'"), added.includes("'T-13 QA-free lookup'"), added.includes("'T-12 QAfix'")]).toEqual([true, false, true])
  const was = getLang()
  try {
    for (const lang of ['zh-TW', 'en'] as const) {
      setLang(lang)
      const { checklist } = qaBrief('T-31')
      expect(checklist).toContain(NO_WEAKER_TESTS[lang].swapped)
      // …and finding it without a reason is a fail.
      expect(checklist).toContain(lang === 'zh-TW' ? '沒有說明理由或理由不成立的，一律判 fail' : 'one with no reason given, or a reason that does not hold, is a fail')
    }
  } finally {
    setLang(was)
  }
})

// ── A session a usage limit stopped (T-38) ──

/** A turn a usage limit ended, as the app writes it into the transcript: the limit's words, then the turn's error. */
const limitTranscript = (said: string) => `[user] 繼續\n[assistant] ${said}\n[result] error (success), 2 turns`
const HIT_LIMIT = "You've hit your 5-hour limit · resets 3pm (Asia/Taipei)"
/**
 * The track the session's mod (0.9.0) left when a usage limit ended its turn, as in a usage-limit stop met in real
 * use: every step ticked, no answer and no recap, the turn's end at its last activity.
 */
const limitTrack = () =>
  track('local_open', {
    plan: [{ content: '寫設計文件', status: 'completed' }, { content: '記錄決定', status: 'completed' }],
    lastPrompt: '<task-notification> 背景作業結束 </task-notification>',
  })

const LIMIT_WORDS = {
  zh: {
    attention: /- \[額度用完・3pm \(Asia\/Taipei\) 後可續\] 「商品列表頁」\(local_open\) .*You've hit your 5-hour limit/,
    heading: /### \[額度用完・3pm \(Asia\/Taipei\) 後可續\] 商品列表頁 \(local_open\)/,
    count: /額度用完 1/,
    label: '額度用完・3pm (Asia/Taipei) 後可續',
    bare: /- \[額度用完\] 「商品列表頁」\(local_open\)/,
    any: /\[額度用完/,
    ended: /### \[已結束\] 商品列表頁 \(local_open\)/,
    interrupted: /### \[中斷・未完成\] 商品列表頁 \(local_open\)/,
  },
  en: {
    attention: /- \[Usage limit · resumes after 3pm \(Asia\/Taipei\)\] "商品列表頁" \(local_open\) .*You've hit your 5-hour limit/,
    heading: /### \[Usage limit · resumes after 3pm \(Asia\/Taipei\)\] 商品列表頁 \(local_open\)/,
    count: /Usage limit 1/,
    label: 'Usage limit · resumes after 3pm (Asia/Taipei)',
    bare: /- \[Usage limit\] "商品列表頁" \(local_open\)/,
    any: /\[Usage limit/,
    ended: /### \[Ended\] 商品列表頁 \(local_open\)/,
    interrupted: /### \[Stopped · unfinished\] 商品列表頁 \(local_open\)/,
  },
} as const

/**
 * The PM's board with local_open stopped as above, its transcript `transcript`, and the ledger `ledger`: `board()`
 * reads it again, `ledger()` calls the ledger tool.
 */
async function limitBoard($: Parameters<TestBody>[0], on: On, transcript: string, ledger: object[]) {
  const files: Files = new Map()
  files.set(PROJECT_FILE, JSON.stringify({ key: projectKey(PROJECT), name: 'Acme 商店後台', path: PROJECT, pmId: 'local_pm', isDismissed: false, ledger, nextId: ledger.length + 1 }))
  files.set(`${DIR}/sessions/local_open.json`, JSON.stringify(limitTrack()))
  const clock = mock.clock(on, { now: NOW })
  on('mcp.call', { tool: 'list_events' }, ($, e, next) =>
    e.args?.session_id === 'local_open' ? { value: { content: [{ type: 'text' as const, text: transcript }], isError: false } } : next(e),
  )
  world(on, 'local_pm', files)
  await $.session.start(START)
  await clock.advance(400)
  const board = async () => String(((await $.tool.call({ tool: 'mcp__project-pm__board' } as never)) as { result?: unknown }).result)
  const ledgerCall = async (input: object) => String(((await $.tool.call({ tool: 'mcp__project-pm__ledger', ...input } as never)) as { result?: unknown }).result)

  return { files, clock, board, ledger: ledgerCall }
}

const limitItem = (id: number, owner: string, status = 'open') => ({ id, text: `v1 設計定案 ${id}`, owner, status, note: '', createdAt: NOW - 7_200_000, updatedAt: NOW - 7_200_000 })

async function usageLimitStop($: Parameters<TestBody>[0], on: On, lang: 'zh' | 'en') {
  const words = LIMIT_WORDS[lang]
  const { board } = await limitBoard($, on, limitTranscript(HIT_LIMIT), [limitItem(1, 'local_open')])
  const shown = await board()
  // Needs attention, with the time it can go on; its own heading and the counts say the same.
  expect(shown).toMatch(words.attention)
  expect(shown).toMatch(words.heading)
  expect(shown).toMatch(words.count)
  expect(shown).not.toMatch(words.ended)

  const ui = await $.ui.mount({
    plugin: 'project-pm',
    surface: 'desktop',
    component: 'Pane',
    requestId: 'project-pm',
    props: { title: 'PM', isFocused: false, bodyColumns: 44, placement: 'dock', scroll: { offset: 0, bodyRows: 40 } },
  } as never)
  // Said in its item's row as it is, and once that is open, of the session itself.
  expect(await ui.find({ type: 'Text', text: words.label })).toBeDefined()
  await ui.press({ key: `ledger:${projectKey(PROJECT)}:1` })
  expect(await ui.find({ key: 'card:local_open' })).toBeDefined()
  await ui.unmount()
}

test('a session a usage limit stopped needs attention, with the time it can go on (T-38)', ZH, async ($, on) => {
  await usageLimitStop($, on, 'zh')
})

test('a session a usage limit stopped needs attention, in English (T-38)', { options: { language: 'en' } }, async ($, on) => {
  await usageLimitStop($, on, 'en')
})

async function usageLimitOthers($: Parameters<TestBody>[0], on: On, lang: 'zh' | 'en', which: 'noTime' | 'otherError' | 'saidOnly') {
  const words = LIMIT_WORDS[lang]
  const transcript = {
    // The limit with no time to read: the status alone.
    noTime: limitTranscript("You've hit your weekly limit"),
    // An ordinary error ended the turn: not a usage limit.
    otherError: limitTranscript('API Error: 500 {"type":"error","error":{"type":"api_error","message":"Internal server error"}}'),
    // The words of a limit, in a turn that ended well: someone talking about one, not stopped by it.
    saidOnly: `[assistant] ${HIT_LIMIT}\n[result] done (success), 2 turns`,
  }[which]
  const shown = await (await limitBoard($, on, transcript, [limitItem(1, 'local_open')])).board()
  if (which === 'noTime') expect(shown).toMatch(words.bare)
  else {
    expect(shown).not.toMatch(words.any)
    expect(shown).toMatch(which === 'otherError' ? words.interrupted : words.ended)
  }
}

for (const [lang, opts] of [['zh', ZH], ['en', { options: { language: 'en' } }]] as const) {
  test(`a usage limit with no time to read shows as the limit alone (${lang})`, opts, async ($, on) => {
    await usageLimitOthers($, on, lang, 'noTime')
  })
  test(`an ordinary error is no usage limit (${lang})`, opts, async ($, on) => {
    await usageLimitOthers($, on, lang, 'otherError')
  })
  test(`the words of a limit in a turn that ended well are no usage limit (${lang})`, opts, async ($, on) => {
    await usageLimitOthers($, on, lang, 'saidOnly')
  })
  test(`a session stopped by a usage limit leaves the board once its work has a new owner (${lang})`, opts, async ($, on) => {
    const words = LIMIT_WORDS[lang]
    const { board, ledger } = await limitBoard($, on, limitTranscript(HIT_LIMIT), [limitItem(1, 'local_open'), limitItem(2, 'local_open')])
    expect(await board()).toMatch(words.attention)
    // T-01 handed over to a new session: T-02 is still its own, so it still needs attention.
    await ledger({ action: 'update', id: 1, owner: 'local_ask' })
    expect(await board()).toMatch(words.attention)
    // T-02 handed over too: nothing of the PM's is left with it.
    await ledger({ action: 'update', id: 2, owner: 'local_ask' })
    const handed = await board()
    expect(handed).not.toMatch(words.any)
    // Ended with nothing of its own left: folded away with the other ended sessions, named nowhere on the board.
    expect(handed).not.toMatch(/\(local_open\)/)
  })
  test(`a session stopped by a usage limit whose work is closed is not listed (${lang})`, opts, async ($, on) => {
    const words = LIMIT_WORDS[lang]
    const { board } = await limitBoard($, on, limitTranscript(HIT_LIMIT), [limitItem(1, 'local_open', 'done')])
    expect(await board()).not.toMatch(words.any)
  })
}

/**
 * T-106 (A): a work item whose owner a usage limit stopped midway does not close, and the refusal says so, with when
 * the limit resets where it is known. It closes as before once another session owns it, or its owner has gone on and
 * ended normally; and by force with a note, as ever.
 */
const LIMIT_CLOSE_WORDS = {
  zh: {
    refused: /^QA 已記錄，但結案被擋：無法將 T-01 標記為完成：負責的 Session「商品列表頁」被用量上限打斷，工作停在半途，3pm \(Asia\/Taipei\) 後可續/,
    noTime: /^QA 已記錄，但結案被擋：無法將 T-01 標記為完成：負責的 Session「商品列表頁」被用量上限打斷，工作停在半途。/,
    updated: /^已更新工作項目 T-01/,
  },
  en: {
    refused: /^QA recorded, but closing was refused: Cannot mark T-01 done: The owning session "商品列表頁" was stopped midway by a usage limit; it resumes after 3pm \(Asia\/Taipei\)/,
    noTime: /^QA recorded, but closing was refused: Cannot mark T-01 done: The owning session "商品列表頁" was stopped midway by a usage limit\./,
    updated: /^Updated work item T-01/,
  },
} as const

for (const [lang, opts] of [['zh', ZH], ['en', { options: { language: 'en' } }]] as const) {
  const words = LIMIT_CLOSE_WORDS[lang]
  const close = { action: 'update', id: 1, status: 'done', qa: 'pass', qa_by: 'agent:q1' }
  const itemStatus = (files: Files) => JSON.parse(files.get(PROJECT_FILE)!).ledger[0].status as string

  test(`T-106: a work item does not close while a usage limit has its owner stopped midway; it does once the owner went on and ended (${lang})`, opts, async ($, on) => {
    const { files, ledger } = await limitBoard($, on, limitTranscript(HIT_LIMIT), [limitItem(1, 'local_open')])
    expect(await ledger(close)).toMatch(words.refused)
    expect(itemStatus(files)).toBe('open')
    // Its open steps change nothing: the limit is what stopped it.
    files.set(`${DIR}/sessions/local_open.json`, JSON.stringify(track('local_open', { plan: [{ content: '改第二個檔案', status: 'pending' }], endedInError: true })))
    expect(await ledger(close)).toMatch(words.refused)
    expect(itemStatus(files)).toBe('open')
    // It went on, and its turn ended normally.
    files.set(`${DIR}/sessions/local_open.json`, JSON.stringify(track('local_open', { plan: [{ content: '改第二個檔案', status: 'completed' }], lastAnswer: 'OK', endedInError: false })))
    expect(await ledger(close)).toMatch(words.updated)
    expect(itemStatus(files)).toBe('done')
  })
  test(`T-106: a usage limit with no time to read refuses the close too; force with a note still closes (${lang})`, opts, async ($, on) => {
    const { files, ledger } = await limitBoard($, on, limitTranscript("You've hit your weekly limit"), [limitItem(1, 'local_open')])
    expect(await ledger(close)).toMatch(words.noTime)
    expect(itemStatus(files)).toBe('open')
    expect(await ledger({ ...close, force: true, note: 'Checked by hand' })).toMatch(words.updated)
    expect(itemStatus(files)).toBe('done')
  })
  test(`T-106: a work item a usage limit's session gave to another owner closes as before (${lang})`, opts, async ($, on) => {
    const { files, ledger } = await limitBoard($, on, limitTranscript(HIT_LIMIT), [limitItem(1, 'local_open')])
    expect(await ledger(close)).toMatch(words.refused)
    // An owner no list or record holds any more stands in nobody's way (ownerBlocker).
    await ledger({ action: 'update', id: 1, owner: 'local_next' })
    expect(await ledger(close)).toMatch(words.updated)
    expect(itemStatus(files)).toBe('done')
  })
}

/** T-112: a refused close names what its unfinished owner is held for, not always steps left on its task list. */
const OPEN_CLOSE_WORDS = {
  zh: {
    error: '「商品列表頁」因錯誤中斷，工作停在半途（API Error: 529 Overloaded）。',
    inProgress: '「商品列表頁」回報工作還在進行中（最後回報：[in_progress] 先改完第一個檔案）。',
    blocked: '「商品列表頁」回報工作卡住了（最後回報：[blocked] 缺匯出權限）。',
    saysInProgress: '「商品列表頁」最後的交付狀態寫著進行中（最後回報：改了一半。 交付狀態：進行中）。',
    saysStuck: '「商品列表頁」最後的交付狀態寫著卡住（最後回報：缺權限。 交付狀態：卡住）。',
    steps: '「商品列表頁」任務清單仍有未完成步驟（最後回報：先改完第一個檔案。）。',
  },
  en: {
    error: '"商品列表頁" was stopped midway by an error (API Error: 529 Overloaded).',
    inProgress: '"商品列表頁" reported its work is still in progress (last report: [in_progress] 先改完第一個檔案).',
    blocked: '"商品列表頁" reported its work is blocked (last report: [blocked] 缺匯出權限).',
    saysInProgress: '"商品列表頁" ended with a delivery line that says in progress (last report: Half done. Delivery: in progress).',
    saysStuck: '"商品列表頁" ended with a delivery line that says stuck (last report: No access. Delivery: stuck).',
    steps: '"商品列表頁" has steps left on its task list (last report: 先改完第一個檔案。).',
  },
} as const

for (const [lang, opts] of [['zh', ZH], ['en', { options: { language: 'en' } }]] as const) {
  test(`T-112: a refused close says why its owner is unfinished: an error, its report, its delivery line or its steps (${lang})`, opts, async ($, on) => {
    const words = OPEN_CLOSE_WORDS[lang]
    const { files, ledger } = await limitBoard($, on, limitTranscript('API Error: 529 Overloaded'), [limitItem(1, 'local_open')])
    const close = () => ledger({ action: 'update', id: 1, status: 'done', qa: 'pass', qa_by: 'agent:q1' })
    expect(await close()).toContain(words.error)
    const left = [{ content: '改第二個檔案', status: 'pending' }]
    const says = lang === 'zh' ? ['改了一半。\n交付狀態：進行中', '缺權限。\n交付狀態：卡住'] : ['Half done.\nDelivery: in progress', 'No access.\nDelivery: stuck']
    const rows: [string, object][] = [
      // A report or a delivery line that says so is what holds it, steps left or not, as the board's status reads it.
      [words.inProgress, { plan: left, report: { status: 'in_progress', summary: '先改完第一個檔案' }, reportAt: NOW - 600_000 }],
      [words.blocked, { report: { status: 'blocked', summary: '缺匯出權限' }, reportAt: NOW - 600_000 }],
      [words.saysInProgress, { plan: left, lastAnswer: says[0] }],
      [words.saysStuck, { lastAnswer: says[1] }],
      [words.steps, { plan: left, lastAnswer: '先改完第一個檔案。' }],
    ]
    for (const [i, [want, extra]] of rows.entries()) {
      // A file's time is its length here: each track longer than the last, to be read again.
      files.set(`${DIR}/sessions/local_open.json`, JSON.stringify(track('local_open', { plan: [], endedInError: false, ...extra, lastPrompt: 'x'.repeat(500 * (i + 1)) })))
      expect(await close()).toContain(want)
      expect(JSON.parse(files.get(PROJECT_FILE)!).ledger[0].status).toBe('open')
    }
  })
}

/**
 * T-96: a session that reported "in progress" and ticked every step stops: met by a usage limit (`limit`), whose
 * transcript the PM's first look at the stop cannot read yet, or ending its turn as it meant to (`reported`). The
 * PM's notice waits for the transcript, then says the usage limit and when it resets; a stop its report calls
 * unfinished says so. Never "0 steps left".
 */
async function stopToast($: Parameters<TestBody>[0], on: On, lang: 'zh' | 'en', kind: 'limit' | 'reported') {
  const files: Files = new Map()
  files.set(PROJECT_FILE, JSON.stringify({ key: projectKey(PROJECT), name: 'Acme 商店後台', path: PROJECT, pmId: 'local_pm', isDismissed: false, ledger: [limitItem(1, 'local_open')], nextId: 2 }))
  const plan = [{ content: '改第一個檔案', status: 'completed' }, { content: '改第二個檔案', status: 'completed' }]
  const report = { status: 'in_progress', summary: '先改完第一個檔案，接著改第二個' }
  files.set(`${DIR}/sessions/local_open.json`, JSON.stringify(track('local_open', { plan, report, reportAt: NOW - 120_000 })))
  const stopAt = NOW + 60_000
  const row = (isRunning: boolean, at: number) => ({ sessionId: 'local_open', title: '商品列表頁', cwd: PROJECT, isArchived: false, isRunning, lastActivityAt: new Date(at).toISOString() })
  let list = [row(true, NOW)]
  let isReadable = false
  const toasts: string[] = []
  const clock = mock.clock(on, { now: NOW })
  on('ui.toast', ($, e) => {
    toasts.push(e.text)

    return { value: undefined } as never
  })
  const text = (body: string, isError = false) => ({ value: { content: [{ type: 'text' as const, text: body }], isError } })
  on('mcp.call', { tool: 'list_sessions' }, () => text(JSON.stringify(list)))
  on('mcp.call', { tool: 'list_events' }, ($, e, next) => {
    if (e.args?.session_id !== 'local_open') return next(e)
    if (kind === 'reported') return text(`[assistant] 先改完第一個檔案。\n[result] done (success), 3 turns`)

    return isReadable ? text(limitTranscript(HIT_LIMIT)) : text('not connected', true)
  })
  world(on, 'local_pm', files)
  await $.session.start(START)
  await clock.advance(400)

  // Its turn ends: every step ticked, its report "in progress", the turn ended in error when a usage limit ended it.
  await clock.advance(stopAt - NOW - 400)
  files.set(`${DIR}/sessions/local_open.json`, JSON.stringify(track('local_open', { plan, report, reportAt: NOW - 120_000, turnAt: stopAt, planAt: stopAt, endedInError: kind === 'limit' })))
  list = [row(false, stopAt)]
  await clock.advance(31_000)
  if (kind === 'reported') {
    expect(toasts).toEqual([lang === 'zh' ? '「商品列表頁」已停止，回報工作還沒做完' : '"商品列表頁" stopped; it reported its work is not finished'])
    return
  }
  // Its transcript could not be read yet: nothing is said of it, least of all a count of steps.
  expect(toasts).toEqual([])

  // Read the next round: the usage limit, with when it resets.
  isReadable = true
  await clock.advance(31_000)
  expect(toasts).toEqual([
    lang === 'zh' ? '「商品列表頁」用完額度，停在半途，3pm (Asia/Taipei) 後可續' : '"商品列表頁" stopped midway at a usage limit; resumes after 3pm (Asia/Taipei)',
  ])
}

for (const [lang, opts] of [['zh', ZH], ['en', { options: { language: 'en' } }]] as const) {
  test(`T-96: a usage limit is told with when it resets, once its transcript says so, never as steps left (${lang})`, opts, async ($, on) => {
    await stopToast($, on, lang, 'limit')
  })
  test(`T-96: a stop its report calls unfinished, every step ticked, is told without a count of steps (${lang})`, opts, async ($, on) => {
    await stopToast($, on, lang, 'reported')
  })
}

/**
 * T-98: a session with no track of its own, so the board goes by its transcript, stops on a question whose turn ended
 * well. The PM's round fails to read it at that activity (list_events errs, or answers that the transcript cannot be
 * read). `first`: the read after it stops fails once. `again`: it was read and told before, does something more without
 * running long enough to be seen running, and that read fails once. Either way it is read again the next round, with no
 * new activity of its own, and told once: the question it waits on. `running`: it was told, then runs again and its
 * read fails while it runs: that holds back nothing once it stops on a new question, told again.
 */
async function failedReadToast($: Parameters<TestBody>[0], on: On, lang: 'zh' | 'en', kind: 'first' | 'again' | 'running') {
  const files: Files = new Map()
  files.set(PROJECT_FILE, JSON.stringify({ key: projectKey(PROJECT), name: 'Acme 商店後台', path: PROJECT, pmId: 'local_pm', isDismissed: false, ledger: [], nextId: 1 }))
  const row = (isRunning: boolean, at: number) => ({ sessionId: 'local_q', title: '商品列表頁', cwd: PROJECT, isArchived: false, isRunning, lastActivityAt: new Date(at).toISOString() })
  let list = [row(true, NOW)]
  let failing: 'no' | 'call' | 'transcript' = 'no'
  const toasts: string[] = []
  const clock = mock.clock(on, { now: NOW })
  on('ui.toast', ($, e) => {
    toasts.push(e.text)

    return { value: undefined } as never
  })
  const text = (body: string, isError = false) => ({ value: { content: [{ type: 'text' as const, text: body }], isError } })
  on('mcp.call', { tool: 'list_sessions' }, () => text(JSON.stringify(list)))
  on('mcp.call', { tool: 'list_events' }, ($, e, next) => {
    if (e.args?.session_id !== 'local_q') return next(e)
    if (failing === 'call') throw new Error('socket hang up')
    if (failing === 'transcript') return text('Transcript not available', true)

    return text('[user] 列表要分頁嗎？\n[assistant] 要用分頁還是無限捲動？\n[result] done (success), 1 turns')
  })
  world(on, 'local_pm', files)
  await $.session.start(START)
  await clock.advance(400)
  const asking = lang === 'zh' ? '「商品列表頁」待你回覆' : '"商品列表頁" is waiting on you'
  const onBoard = lang === 'zh' ? /- \[待回覆\] 「商品列表頁」\(local_q\)/ : /- \[Waiting on you\] "商品列表頁" \(local_q\)/
  const board = async () => String(((await $.tool.call({ tool: 'mcp__project-pm__board' } as never)) as { result?: unknown }).result)

  // It stops on its question.
  const stopAt = NOW + 60_000
  list = [row(false, stopAt)]
  if (kind === 'running') {
    await clock.advance(31_000)
    expect(toasts).toEqual([asking])
    // It runs again, and the read made while it runs fails.
    list = [row(true, stopAt + 60_000)]
    failing = 'call'
    await clock.advance(31_000)
    // It stops on a new question, read well: told again, as any question after a run is.
    list = [row(false, stopAt + 120_000)]
    failing = 'no'
    await clock.advance(31_000)
    expect(toasts).toEqual([asking, asking])
    expect(await board()).toMatch(onBoard)
    return
  }
  if (kind === 'again') {
    await clock.advance(31_000)
    expect(toasts).toEqual([asking])
    // It does something more, not seen running, and that read fails (list_events itself).
    list = [row(false, stopAt + 120_000)]
    failing = 'call'
  } else {
    // The read fails: the app answers that the transcript cannot be read.
    failing = 'transcript'
  }
  await clock.advance(31_000)
  // Nothing is told on a read that failed.
  expect(toasts).toEqual(kind === 'again' ? [asking] : [])

  // The next round reads it again, though it did nothing since: it waits on the person, told once.
  failing = 'no'
  await clock.advance(31_000)
  expect(toasts).toEqual([asking])
  expect(await board()).toMatch(onBoard)
  // And no more after that.
  await clock.advance(5 * 31_000)
  expect(toasts).toEqual([asking])
}

for (const [lang, opts] of [['zh', ZH], ['en', { options: { language: 'en' } }]] as const) {
  test(`T-98: a read that failed is tried again without new activity, then its question is told once (${lang})`, opts, async ($, on) => {
    await failedReadToast($, on, lang, 'first')
  })
  test(`T-98: a read that failed after a notice is tried again, the board follows it, and the notice is not repeated (${lang})`, opts, async ($, on) => {
    await failedReadToast($, on, lang, 'again')
  })
  test(`T-98: a read that failed while the session runs holds back no notice once it stops (${lang})`, opts, async ($, on) => {
    await failedReadToast($, on, lang, 'running')
  })
}

/**
 * T-98: a session whose last turn an error other than a usage limit ended (an API error, an overload) stopped midway,
 * whatever its task list says: every step ticked here, no report. The board shows it interrupted and unfinished, with
 * the error's words, never ended; the PM is told so once its transcript is read (`read`), or once the reads T-96 allows
 * have all failed (`unread`): an error ended it either way.
 */
const API_529 = 'API Error: 529 {"type":"error","error":{"type":"overloaded_error","message":"Overloaded"}}'
const INTERRUPTED_WORDS = {
  zh: {
    heading: /### \[中斷・未完成\] 商品列表頁 \(local_open\)/,
    attention: /- \[中斷・未完成\] 「商品列表頁」\(local_open\) 因錯誤中斷，工作停在半途，不算完成：API Error: 529/,
    ended: /\[已結束\] 商品列表頁/,
    toast: '「商品列表頁」因錯誤中斷，工作未完成：API Error: 529',
    toastUnread: '「商品列表頁」因錯誤中斷，工作未完成',
  },
  en: {
    heading: /### \[Stopped · unfinished\] 商品列表頁 \(local_open\)/,
    attention: /- \[Stopped · unfinished\] "商品列表頁" \(local_open\) was interrupted by an error midway; its work is not done: API Error: 529/,
    ended: /\[Ended\] 商品列表頁/,
    toast: '"商品列表頁" was interrupted by an error; its work is not finished: API Error: 529',
    toastUnread: '"商品列表頁" was interrupted by an error; its work is not finished',
  },
} as const

async function errorStop($: Parameters<TestBody>[0], on: On, lang: 'zh' | 'en', kind: 'board' | 'read' | 'unread') {
  const words = INTERRUPTED_WORDS[lang]
  if (kind === 'board') {
    const shown = await (await limitBoard($, on, limitTranscript(API_529), [limitItem(1, 'local_open')])).board()
    expect(shown).toMatch(words.heading)
    expect(shown).toMatch(words.attention)
    expect(shown).not.toMatch(words.ended)
    expect(shown).not.toMatch(LIMIT_WORDS[lang].any)

    return
  }
  const files: Files = new Map()
  files.set(PROJECT_FILE, JSON.stringify({ key: projectKey(PROJECT), name: 'Acme 商店後台', path: PROJECT, pmId: 'local_pm', isDismissed: false, ledger: [limitItem(1, 'local_open')], nextId: 2 }))
  const plan = [{ content: '改第一個檔案', status: 'completed' }, { content: '改第二個檔案', status: 'completed' }]
  files.set(`${DIR}/sessions/local_open.json`, JSON.stringify(track('local_open', { plan, lastAnswer: '先改完第一個檔案。' })))
  const stopAt = NOW + 60_000
  const row = (isRunning: boolean, at: number) => ({ sessionId: 'local_open', title: '商品列表頁', cwd: PROJECT, isArchived: false, isRunning, lastActivityAt: new Date(at).toISOString() })
  let list = [row(true, NOW)]
  const toasts: string[] = []
  const clock = mock.clock(on, { now: NOW })
  on('ui.toast', ($, e) => {
    toasts.push(e.text)

    return { value: undefined } as never
  })
  const text = (body: string, isError = false) => ({ value: { content: [{ type: 'text' as const, text: body }], isError } })
  on('mcp.call', { tool: 'list_sessions' }, () => text(JSON.stringify(list)))
  on('mcp.call', { tool: 'list_events' }, ($, e, next) => {
    if (e.args?.session_id !== 'local_open') return next(e)

    return kind === 'read' ? text(`[user] 繼續\n[assistant] 先改完第一個檔案。\n[assistant] ${API_529}\n[result] error (success), 3 turns`) : text('not connected', true)
  })
  world(on, 'local_pm', files)
  await $.session.start(START)
  await clock.advance(400)

  // Its turn ends in the error, every step ticked.
  await clock.advance(stopAt - NOW - 400)
  files.set(`${DIR}/sessions/local_open.json`, JSON.stringify(track('local_open', { plan, lastAnswer: '先改完第一個檔案。', turnAt: stopAt, planAt: stopAt, endedInError: true })))
  list = [row(false, stopAt)]
  await clock.advance(5 * 31_000)
  // Told once: with the error's first words when they were read (the rest is clipped), else that an error ended it.
  expect(toasts.map(one => (kind === 'read' ? one.slice(0, words.toast.length) : one))).toEqual([kind === 'read' ? words.toast : words.toastUnread])
  expect(String(((await $.tool.call({ tool: 'mcp__project-pm__board' } as never)) as { result?: unknown }).result)).toMatch(words.heading)
}

for (const [lang, opts] of [['zh', ZH], ['en', { options: { language: 'en' } }]] as const) {
  test(`T-98: a turn another error ended shows as interrupted and unfinished, never ended (${lang})`, opts, async ($, on) => {
    await errorStop($, on, lang, 'board')
  })
  test(`T-98: the PM is told a turn another error ended was interrupted, with the error (${lang})`, opts, async ($, on) => {
    await errorStop($, on, lang, 'read')
  })
  test(`T-98: the PM is told a turn an error ended was interrupted, also when its transcript cannot be read (${lang})`, opts, async ($, on) => {
    await errorStop($, on, lang, 'unread')
  })
}

test('T-98: a read that keeps failing is tried a bounded number of times per activity, and a bounded number per round', ZH, async ($, on) => {
  const files: Files = new Map()
  files.set(PROJECT_FILE, JSON.stringify({ key: projectKey(PROJECT), name: 'Acme 商店後台', path: PROJECT, pmId: 'local_pm', isDismissed: false, ledger: [], nextId: 1 }))
  // Ten sessions with no track, stopped, that no round can read: more than one round reads.
  const ids = Array.from({ length: 10 }, (_, i) => `local_r${i}`)
  const stopAt = NOW + 60_000
  const list = ids.map(id => ({ sessionId: id, title: id, cwd: PROJECT, isArchived: false, isRunning: false, lastActivityAt: new Date(stopAt).toISOString() }))
  const clock = mock.clock(on, { now: NOW })
  const text = (body: string, isError = false) => ({ value: { content: [{ type: 'text' as const, text: body }], isError } })
  let round: string[] = []
  const rounds: string[][] = []
  on('mcp.call', { tool: 'list_sessions' }, () => {
    if (round.length) rounds.push(round)
    round = []

    return text(JSON.stringify(list))
  })
  on('mcp.call', { tool: 'list_events' }, ($, e) => {
    round.push(String(e.args?.session_id))

    return text('Transcript not available', true)
  })
  world(on, 'local_pm', files)
  await $.session.start(START)
  await clock.advance(400)
  await clock.advance(20 * 31_000)
  if (round.length) rounds.push(round)

  // No round reads more than its share.
  expect(rounds.every(one => one.length <= 8)).toBe(true)
  // Each is read again after its read failed, up to three reads for the same activity; after those it is read only
  // seldom (T-100: a quarter of an hour after its last read at the earliest, past the ten minutes this test runs).
  const reads = rounds.flat()
  expect(ids.map(id => reads.filter(r => r === id).length)).toEqual(ids.map(() => 3))
})

/**
 * T-100 (A): a stopped session its own report holds unfinished (in progress, blocked), every step ticked, as met on a
 * real board: 3 of 3 steps and a report `[in_progress, pending, <commit>]`. The board's attention line says its report
 * calls the work unfinished, as the PM's notice does (T-96), with its summary and no count of steps: never "0 left".
 */
const REPORTED_OPEN_WORDS = {
  zh: {
    line: /- \[中斷・未完成\] 「商品列表頁」\(local_open\) 已停止，回報工作還沒做完：先改完第一個檔案，接著改第二個\n/,
    counted: /- \[中斷・未完成\] 「商品列表頁」\(local_open\) 已停止，任務清單仍有 1 項未完成：改第三個檔案\n/,
    zero: /仍有 0 項/,
  },
  en: {
    line: /- \[Stopped · unfinished\] "商品列表頁" \(local_open\) stopped; it reported its work is not finished: 先改完第一個檔案，接著改第二個\n/,
    counted: /- \[Stopped · unfinished\] "商品列表頁" \(local_open\) stopped with 1 step left on its task list: 改第三個檔案\n/,
    zero: /\b0 steps? left/,
  },
} as const

async function reportedOpenBoard($: Parameters<TestBody>[0], on: On, lang: 'zh' | 'en', status: 'in_progress' | 'blocked', last: 'completed' | 'pending' = 'completed') {
  const words = REPORTED_OPEN_WORDS[lang]
  const files: Files = new Map()
  files.set(PROJECT_FILE, JSON.stringify({ key: projectKey(PROJECT), name: 'Acme 商店後台', path: PROJECT, pmId: 'local_pm', isDismissed: false, ledger: [limitItem(1, 'local_open')], nextId: 2 }))
  const plan = [{ content: '改第一個檔案', status: 'completed' }, { content: '改第二個檔案', status: 'completed' }, { content: '改第三個檔案', status: last }]
  const report = { status, delivery: 'pending', commit: '3fa1c2e', summary: '先改完第一個檔案，接著改第二個' }
  files.set(`${DIR}/sessions/local_open.json`, JSON.stringify(track('local_open', { plan, report, reportAt: NOW - 600_000 })))
  const clock = mock.clock(on, { now: NOW })
  world(on, 'local_pm', files)
  await $.session.start(START)
  await clock.advance(400)
  const shown = String(((await $.tool.call({ tool: 'mcp__project-pm__board' } as never)) as { result?: unknown }).result)
  expect(shown).toMatch(lang === 'zh' ? /### \[中斷・未完成\] 商品列表頁 \(local_open\)/ : /### \[Stopped · unfinished\] 商品列表頁 \(local_open\)/)
  // A step still open is counted and named, as before.
  expect(shown).toMatch(last === 'completed' ? words.line : words.counted)
  expect(shown).not.toMatch(words.zero)
}

for (const [lang, opts] of [['zh', ZH], ['en', { options: { language: 'en' } }]] as const) {
  for (const status of ['in_progress', 'blocked'] as const) {
    test(`T-100: the board says a stop its report calls unfinished (${status}), every step ticked, without a count of steps (${lang})`, opts, async ($, on) => {
      await reportedOpenBoard($, on, lang, status)
    })
  }
  test(`T-100: a stop its report calls unfinished with a step left still names the steps on the board (${lang})`, opts, async ($, on) => {
    await reportedOpenBoard($, on, lang, 'in_progress', 'pending')
  })
}

/**
 * T-100 (E): a session whose work items have all left it (handed over to another session) and whose last turn an error
 * other than a usage limit ended, a step of its task list still open. statusOf does not go by the error once its work
 * is handed over: it is unfinished by the step it left, and the board's line (`board`) and the PM's notice (`toast`)
 * say that, with the step, not "interrupted by an error". `unread`: the same when its transcript cannot be read.
 */
const HANDED_ERROR_WORDS = {
  zh: {
    heading: /### \[中斷・未完成\] 商品列表頁 \(local_open\)/,
    line: /- \[中斷・未完成\] 「商品列表頁」\(local_open\) 已停止，任務清單仍有 1 項未完成：改第二個檔案\n/,
    interrupted: /因錯誤中斷/,
    toast: '「商品列表頁」已停止，仍有 1 項步驟未完成',
  },
  en: {
    heading: /### \[Stopped · unfinished\] 商品列表頁 \(local_open\)/,
    line: /- \[Stopped · unfinished\] "商品列表頁" \(local_open\) stopped with 1 step left on its task list: 改第二個檔案\n/,
    interrupted: /interrupted by an error/,
    toast: '"商品列表頁" stopped with 1 step left',
  },
} as const

async function handedOverErrorStop($: Parameters<TestBody>[0], on: On, lang: 'zh' | 'en', kind: 'board' | 'unread' | 'toast') {
  const words = HANDED_ERROR_WORDS[lang]
  const files: Files = new Map()
  // Its one work item is local_ask's now: handed over from it.
  const handed = { ...limitItem(1, 'local_ask'), formerOwners: ['local_open'] }
  files.set(PROJECT_FILE, JSON.stringify({ key: projectKey(PROJECT), name: 'Acme 商店後台', path: PROJECT, pmId: 'local_pm', isDismissed: false, ledger: [handed], nextId: 2 }))
  const plan = [{ content: '改第一個檔案', status: 'completed' }, { content: '改第二個檔案', status: 'pending' }]
  const stopAt = NOW + 60_000
  const row = (isRunning: boolean, at: number) => ({ sessionId: 'local_open', title: '商品列表頁', cwd: PROJECT, isArchived: false, isRunning, lastActivityAt: new Date(at).toISOString() })
  const stopped = track('local_open', { plan, lastAnswer: '先改完第一個檔案。', turnAt: stopAt, planAt: stopAt, endedInError: true })
  let list = [row(true, NOW)]
  const toasts: string[] = []
  const clock = mock.clock(on, { now: NOW })
  on('ui.toast', ($, e) => {
    toasts.push(e.text)

    return { value: undefined } as never
  })
  const text = (body: string, isError = false) => ({ value: { content: [{ type: 'text' as const, text: body }], isError } })
  on('mcp.call', { tool: 'list_sessions' }, () => text(JSON.stringify(list)))
  on('mcp.call', { tool: 'list_events' }, ($, e, next) => {
    if (e.args?.session_id !== 'local_open') return next(e)

    return kind === 'unread' ? text('not connected', true) : text(`[user] 繼續\n[assistant] 先改完第一個檔案。\n[assistant] ${API_529}\n[result] error (success), 3 turns`)
  })
  const board = async () => String(((await $.tool.call({ tool: 'mcp__project-pm__board' } as never)) as { result?: unknown }).result)
  if (kind !== 'toast') {
    // Stopped in the error before the PM's first round.
    list = [row(false, stopAt)]
    files.set(`${DIR}/sessions/local_open.json`, JSON.stringify(stopped))
  } else files.set(`${DIR}/sessions/local_open.json`, JSON.stringify(track('local_open', { plan, lastAnswer: '先改完第一個檔案。' })))
  world(on, 'local_pm', files)
  await $.session.start(START)
  await clock.advance(400)
  if (kind === 'toast') {
    // Its turn ends in the error, a step still open.
    await clock.advance(stopAt - NOW - 400)
    files.set(`${DIR}/sessions/local_open.json`, JSON.stringify(stopped))
    list = [row(false, stopAt)]
  }
  // Long enough for every read T-96 allows a transcript that cannot be read.
  await clock.advance(5 * 31_000)
  if (kind === 'toast') expect(toasts).toEqual([words.toast])
  const shown = await board()
  expect(shown).toMatch(words.heading)
  expect(shown).toMatch(words.line)
  expect(shown).not.toMatch(words.interrupted)
}

for (const [lang, opts] of [['zh', ZH], ['en', { options: { language: 'en' } }]] as const) {
  test(`T-100: a handed-over session an error ended is unfinished by the steps it left, on the board (${lang})`, opts, async ($, on) => {
    await handedOverErrorStop($, on, lang, 'board')
  })
  test(`T-100: a handed-over session an error ended, its transcript unread, is unfinished by the steps it left (${lang})`, opts, async ($, on) => {
    await handedOverErrorStop($, on, lang, 'unread')
  })
  test(`T-100: the PM is told a handed-over session an error ended stopped with steps left (${lang})`, opts, async ($, on) => {
    await handedOverErrorStop($, on, lang, 'toast')
  })
}

/**
 * T-100 (D): one of the PM's agents is cut off by an API error, or by a usage limit, and its notification still says
 * `completed`: its reply is the error's own words (the app's "API Error: 529 …", the limit's message), not a report.
 * It needs attention as failed, on the board and in the pane's figures, never done; an agent owner so cut off does not
 * let its work item close. A reply that only speaks of such an error, after its `[status]`, is the report it is.
 */
test('T-100: an agent an API error or a usage limit cut off, its notification saying completed, shows as failed, never done', ZH, async ($, on) => {
  const files: Files = new Map()
  mock.clock(on, { now: NOW })
  agentWorld(on, files, argv => (argv[1] === 'rev-parse' ? { exitCode: 0, stdout: 'true' } : null))
  await $.session.start(START)
  const agents = () => JSON.parse(files.get(`${DIR}/sessions/local_pm.json`)!).agents as { id: string; state: string; [k: string]: unknown }[]
  const board = async () => String(((await $.tool.call({ tool: 'mcp__project-pm__board' } as never)) as { result?: unknown }).result)

  // One that only reads and one in a worktree, both running.
  await $.tool.call({ tool: 'Agent', tool_use_id: 'call-1', description: 'T-20 比較兩種匯出做法', prompt: '比較', subagent_type: 'Explore' } as never)
  await $.tool.call({ tool: 'Agent', tool_use_id: 'call-2', description: 'T-21 改匯出格式', prompt: '改匯出', subagent_type: 'general-purpose' } as never)
  expect(agents().map(a => a.state)).toEqual(['running', 'running'])

  // Each is cut off: the notification says completed, and the reply is the error's words alone.
  await $.prompt.submit({ text: notice('a1', API_529), isMeta: true } as never)
  await $.prompt.submit({ text: notice('a2', HIT_LIMIT, worktreeOf('a2')), isMeta: true } as never)
  expect(agents().map(a => a.state)).toEqual(['failed', 'failed'])
  const shown = await board()
  expect(shown).toMatch(/- \[Agent 失敗\] T-20 比較兩種匯出做法：API Error: 529/)
  expect(shown).toMatch(/- \[Agent 失敗\] T-21 改匯出格式：You've hit your 5-hour limit/)
  expect(shown).not.toMatch(/\[已完成\] T-2[01]/)
  // Counted as not finished, with nothing waiting on the person.
  expect(kpiOf([], agents() as never)).toMatchObject({ open: 2, asking: 0, runningAgents: 0 })

  // By the reply's first line, whatever the status says; a report that speaks of the error is a report.
  const stands = (line: string, isIsolated: boolean) => stateOf('completed', line, isIsolated, isErrorReply(line))
  expect(stands(API_529, false)).toBe('failed')
  expect(stands('API Error: Connection error.', true)).toBe('failed')
  expect(stands(HIT_LIMIT, true)).toBe('failed')
  expect(stands('[done] 補上 API Error: 529 的重試', false)).toBe('done')
  expect(stands('[done, 3fa1c2e] 用量上限的通知附上重置時間', true)).toBe('verify')
  expect(stands('[waiting_user] API Error: 529 要不要重試？', false)).toBe('decide')
  expect(stands('通知改好了：已達到用量上限時附上重置時間', false)).toBe('done')
})

/**
 * T-100 (C): a session whose transcript could not be read in any of the reads T-96 and T-98 allow (three for the same
 * activity) is read again later, with no new activity of its own: first a quarter of an hour after its last read, the
 * wait doubling each time that read fails too. `failed`: a session with no track stopped on a question (T-98's reads).
 * `error`: a turn that ended in an error, a usage limit in fact (T-96's reads). Once the transcript can be read, the
 * next slow read finds what it says and the PM is told then.
 */
async function slowReread($: Parameters<TestBody>[0], on: On, lang: 'zh' | 'en', kind: 'failed' | 'error') {
  const id = kind === 'failed' ? 'local_q' : 'local_open'
  const files: Files = new Map()
  files.set(PROJECT_FILE, JSON.stringify({ key: projectKey(PROJECT), name: 'Acme 商店後台', path: PROJECT, pmId: 'local_pm', isDismissed: false, ledger: kind === 'error' ? [limitItem(1, 'local_open')] : [], nextId: 2 }))
  const plan = [{ content: '改第一個檔案', status: 'completed' }, { content: '改第二個檔案', status: 'completed' }]
  if (kind === 'error') files.set(`${DIR}/sessions/local_open.json`, JSON.stringify(track('local_open', { plan, lastAnswer: '先改完第一個檔案。' })))
  const stopAt = NOW + 60_000
  const row = (isRunning: boolean, at: number) => ({ sessionId: id, title: '商品列表頁', cwd: PROJECT, isArchived: false, isRunning, lastActivityAt: new Date(at).toISOString() })
  let list = [row(true, NOW)]
  let isReadable = false
  let reads = 0
  const toasts: string[] = []
  const clock = mock.clock(on, { now: NOW })
  on('ui.toast', ($, e) => {
    toasts.push(e.text)

    return { value: undefined } as never
  })
  const text = (body: string, isError = false) => ({ value: { content: [{ type: 'text' as const, text: body }], isError } })
  on('mcp.call', { tool: 'list_sessions' }, () => text(JSON.stringify(list)))
  on('mcp.call', { tool: 'list_events' }, ($, e, next) => {
    if (e.args?.session_id !== id) return next(e)
    if (!list[0]!.isRunning) reads += 1
    if (!isReadable) return text('Transcript not available', true)

    return text(kind === 'failed' ? '[user] 列表要分頁嗎？\n[assistant] 要用分頁還是無限捲動？\n[result] done (success), 1 turns' : limitTranscript(HIT_LIMIT))
  })
  world(on, 'local_pm', files)
  await $.session.start(START)
  await clock.advance(400)
  const board = async () => String(((await $.tool.call({ tool: 'mcp__project-pm__board' } as never)) as { result?: unknown }).result)
  const unread = kind === 'failed' ? [] : [INTERRUPTED_WORDS[lang].toastUnread]
  const told =
    kind === 'failed'
      ? lang === 'zh' ? '「商品列表頁」待你回覆' : '"商品列表頁" is waiting on you'
      : lang === 'zh' ? '「商品列表頁」用完額度，停在半途，3pm (Asia/Taipei) 後可續' : '"商品列表頁" stopped midway at a usage limit; resumes after 3pm (Asia/Taipei)'
  const onBoard = kind === 'failed' ? (lang === 'zh' ? /- \[待回覆\] 「商品列表頁」\(local_q\)/ : /- \[Waiting on you\] "商品列表頁" \(local_q\)/) : LIMIT_WORDS[lang].heading

  // It stops, and none of the three reads of that activity can read its transcript.
  await clock.advance(stopAt - NOW - 400)
  if (kind === 'error') files.set(`${DIR}/sessions/local_open.json`, JSON.stringify(track('local_open', { plan, lastAnswer: '先改完第一個檔案。', turnAt: stopAt, planAt: stopAt, endedInError: true })))
  list = [row(false, stopAt)]
  await clock.advance(5 * 31_000)
  expect(reads).toBe(3)
  expect(toasts).toEqual(unread)

  // The transcript can be read again, but the three reads are used up: it is not read every round any more.
  isReadable = true
  await clock.advance(5 * 31_000)
  expect(reads).toBe(3)
  expect(toasts).toEqual(unread)

  // A quarter of an hour after its last read it is read once more, though it did nothing since, and the PM is told.
  await clock.advance(15 * 60_000)
  expect(reads).toBe(4)
  expect(toasts).toEqual([...unread, told])
  expect(await board()).toMatch(onBoard)
  // Read and settled: no more reads, nothing more told.
  await clock.advance(20 * 60_000)
  expect(reads).toBe(4)
  expect(toasts).toEqual([...unread, told])
}

for (const [lang, opts] of [['zh', ZH], ['en', { options: { language: 'en' } }]] as const) {
  test(`T-100: a session whose reads all failed is read again later without new activity, and its question is told (${lang})`, { ...opts, timeoutMs: 30_000 }, async ($, on) => {
    await slowReread($, on, lang, 'failed')
  })
  test(`T-100: a turn an error ended whose reads all failed is read again later, and its usage limit is told (${lang})`, { ...opts, timeoutMs: 30_000 }, async ($, on) => {
    await slowReread($, on, lang, 'error')
  })
}

test('T-100: reads that keep failing go on at a slower and slower pace, never more than a round\'s share at once', { ...ZH, timeoutMs: 30_000 }, async ($, on) => {
  const files: Files = new Map()
  files.set(PROJECT_FILE, JSON.stringify({ key: projectKey(PROJECT), name: 'Acme 商店後台', path: PROJECT, pmId: 'local_pm', isDismissed: false, ledger: [], nextId: 1 }))
  // Ten sessions with no track, stopped, that no round can read: more than one round reads.
  const ids = Array.from({ length: 10 }, (_, i) => `local_r${i}`)
  const stopAt = NOW + 60_000
  const list = ids.map(id => ({ sessionId: id, title: id, cwd: PROJECT, isArchived: false, isRunning: false, lastActivityAt: new Date(stopAt).toISOString() }))
  const clock = mock.clock(on, { now: NOW })
  const text = (body: string, isError = false) => ({ value: { content: [{ type: 'text' as const, text: body }], isError } })
  let round: string[] = []
  const rounds: string[][] = []
  on('mcp.call', { tool: 'list_sessions' }, () => {
    if (round.length) rounds.push(round)
    round = []

    return text(JSON.stringify(list))
  })
  on('mcp.call', { tool: 'list_events' }, ($, e) => {
    round.push(String(e.args?.session_id))

    return text('Transcript not available', true)
  })
  world(on, 'local_pm', files)
  await $.session.start(START)
  await clock.advance(400)
  const readsOf = () => ids.map(id => [...rounds, round].flat().filter(r => r === id).length)

  // The three reads of the activity (T-98), all failed, then nothing for a while.
  await clock.advance(10 * 60_000)
  expect(readsOf()).toEqual(ids.map(() => 3))
  // A quarter of an hour after each one's last read: one more read each.
  await clock.advance(10 * 60_000)
  expect(readsOf()).toEqual(ids.map(() => 4))
  // That failed too: the next comes half an hour later, not a quarter.
  await clock.advance(20 * 60_000)
  expect(readsOf()).toEqual(ids.map(() => 4))
  await clock.advance(15 * 60_000)
  expect(readsOf()).toEqual(ids.map(() => 5))
  // Ten came due together: no round read more than its share.
  if (round.length) rounds.push(round)
  expect(rounds.every(one => one.length <= WORDS_PER_ROUND)).toBe(true)
  expect(WORDS_PER_ROUND).toBe(8)
})

/**
 * T-100 (B): while a session's transcript is read again (T-96's reads of a turn that ended in error, T-98's of a read
 * that failed), the board keeps the status it last showed, as the PM's notice waits: it claims nothing the transcript
 * has not said yet. `limit`: a running session a usage limit stops, its transcript unreadable at first (`unreadable`)
 * or read before the error's end was in it (`early`): never "interrupted … (which error could not be read)" while the
 * reads last. `question`: a session with no track, waiting on the person, does a little more and that read fails: still
 * waiting on the person, not ended.
 */
async function heldBoard($: Parameters<TestBody>[0], on: On, lang: 'zh' | 'en', kind: 'unreadable' | 'early' | 'question') {
  const id = kind === 'question' ? 'local_q' : 'local_open'
  const files: Files = new Map()
  files.set(PROJECT_FILE, JSON.stringify({ key: projectKey(PROJECT), name: 'Acme 商店後台', path: PROJECT, pmId: 'local_pm', isDismissed: false, ledger: kind === 'question' ? [] : [limitItem(1, 'local_open')], nextId: 2 }))
  const plan = [{ content: '改第一個檔案', status: 'completed' }, { content: '改第二個檔案', status: 'completed' }]
  const report = { status: 'in_progress', summary: '先改完第一個檔案，接著改第二個' }
  if (kind !== 'question') files.set(`${DIR}/sessions/local_open.json`, JSON.stringify(track('local_open', { plan, report, reportAt: NOW - 120_000 })))
  const stopAt = NOW + 60_000
  const row = (isRunning: boolean, at: number) => ({ sessionId: id, title: '商品列表頁', cwd: PROJECT, isArchived: false, isRunning, lastActivityAt: new Date(at).toISOString() })
  let list = [row(true, NOW)]
  let isReadable = kind === 'question'
  const toasts: string[] = []
  const clock = mock.clock(on, { now: NOW })
  on('ui.toast', ($, e) => {
    toasts.push(e.text)

    return { value: undefined } as never
  })
  const text = (body: string, isError = false) => ({ value: { content: [{ type: 'text' as const, text: body }], isError } })
  on('mcp.call', { tool: 'list_sessions' }, () => text(JSON.stringify(list)))
  on('mcp.call', { tool: 'list_events' }, ($, e, next) => {
    if (e.args?.session_id !== id) return next(e)
    if (kind === 'question') return isReadable ? text('[user] 列表要分頁嗎？\n[assistant] 要用分頁還是無限捲動？\n[result] done (success), 1 turns') : text('Transcript not available', true)
    if (isReadable) return text(limitTranscript(HIT_LIMIT))

    // The app cannot read it, or answers before the turn's error is in the transcript.
    return kind === 'unreadable' ? text('not connected', true) : text('[user] 繼續\n[assistant] 先改完第一個檔案。')
  })
  world(on, 'local_pm', files)
  await $.session.start(START)
  await clock.advance(400)
  const board = async () => String(((await $.tool.call({ tool: 'mcp__project-pm__board' } as never)) as { result?: unknown }).result)
  const unread = lang === 'zh' ? /讀不到是哪個錯誤/ : /which error could not be read/
  const interrupted = lang === 'zh' ? /因錯誤中斷/ : /interrupted by an error/

  if (kind === 'question') {
    const asking = lang === 'zh' ? '「商品列表頁」待你回覆' : '"商品列表頁" is waiting on you'
    const onBoard = lang === 'zh' ? /- \[待回覆\] 「商品列表頁」\(local_q\)/ : /- \[Waiting on you\] "商品列表頁" \(local_q\)/
    const ended = lang === 'zh' ? /### \[已結束\] 商品列表頁 \(local_q\)/ : /### \[Ended\] 商品列表頁 \(local_q\)/
    // It stops on its question: told, and on the board.
    list = [row(false, stopAt)]
    await clock.advance(31_000)
    expect(toasts).toEqual([asking])
    expect(await board()).toMatch(onBoard)
    // It does something more, not seen running, and that read fails: the board keeps it waiting on the person.
    list = [row(false, stopAt + 120_000)]
    isReadable = false
    await clock.advance(31_000)
    const held = await board()
    expect(held).toMatch(onBoard)
    expect(held).not.toMatch(ended)
    // Read again: still its question, told once in all.
    isReadable = true
    await clock.advance(31_000)
    expect(await board()).toMatch(onBoard)
    expect(toasts).toEqual([asking])
    return
  }

  // Seen running; then its turn ends at the usage limit, every step ticked, its report "in progress".
  const running = lang === 'zh' ? /### \[執行中\] 商品列表頁 \(local_open\)/ : /### \[Running\] 商品列表頁 \(local_open\)/
  expect(await board()).toMatch(running)
  await clock.advance(stopAt - NOW - 400)
  files.set(`${DIR}/sessions/local_open.json`, JSON.stringify(track('local_open', { plan, report, reportAt: NOW - 120_000, turnAt: stopAt, planAt: stopAt, endedInError: true })))
  list = [row(false, stopAt)]
  await clock.advance(31_000)
  // Its transcript does not say which error yet, and is read again: the board keeps what it last showed, and claims
  // neither an interruption by an unreadable error nor a count of steps. Nothing is told.
  const held = await board()
  expect(held).toMatch(running)
  expect(held).not.toMatch(unread)
  expect(held).not.toMatch(interrupted)
  expect(held).not.toMatch(LIMIT_WORDS[lang].interrupted)
  expect(toasts).toEqual([])

  // The next read says it: the usage limit, on the board and told, with when it resets.
  isReadable = true
  await clock.advance(31_000)
  const shown = await board()
  expect(shown).toMatch(LIMIT_WORDS[lang].heading)
  expect(shown).not.toMatch(unread)
  expect(toasts).toEqual([lang === 'zh' ? '「商品列表頁」用完額度，停在半途，3pm (Asia/Taipei) 後可續' : '"商品列表頁" stopped midway at a usage limit; resumes after 3pm (Asia/Taipei)'])
}

for (const [lang, opts] of [['zh', ZH], ['en', { options: { language: 'en' } }]] as const) {
  test(`T-100: the board keeps what it showed while a turn an error ended is read again, its transcript unreadable (${lang})`, opts, async ($, on) => {
    await heldBoard($, on, lang, 'unreadable')
  })
  test(`T-100: the board keeps what it showed while a turn an error ended is read again, its transcript read too early (${lang})`, opts, async ($, on) => {
    await heldBoard($, on, lang, 'early')
  })
  test(`T-100: the board keeps a session waiting on the person while its failed read is tried again (${lang})`, opts, async ($, on) => {
    await heldBoard($, on, lang, 'question')
  })
}

test('T-100: a status held while a transcript is read again stands only for that activity, while it is idle and the hold is recent', () => {
  const at = '2026-10-17T11:50:00.000Z'
  const one = { id: 'local_open', title: '商品列表頁', cwd: PROJECT, isArchived: false, isRunning: false, lastActivityAt: at, hasOpenPr: false, isPinned: false }
  const stopped = track('local_open', { plan: [{ content: '改第一個檔案', status: 'completed' }], endedInError: true }) as never
  const word = (held?: object) => ({ said: '', isAsking: false, isWaiting: false, activity: at, error: 'not connected', ...(held ? { held } : {}) })
  // Not held: an error ended its turn, which one unread.
  expect(statusOf(one as never, stopped, word() as never, NOW)).toBe('open')
  // Held as it was last shown, by the round that holds it.
  expect(statusOf(one as never, stopped, word({ status: 'running', activity: at, at: NOW }) as never, NOW)).toBe('running')
  expect(heldStatusOf(one as never, word({ status: 'asking', activity: at, at: NOW }) as never, NOW)).toBe('asking')
  // Not once no round has held it for HELD_MS (the PM's mod is gone), for another activity, or for a status unknown.
  expect(statusOf(one as never, stopped, word({ status: 'running', activity: at, at: NOW - HELD_MS }) as never, NOW)).toBe('open')
  expect(statusOf(one as never, stopped, word({ status: 'running', activity: '2026-10-17T11:40:00.000Z', at: NOW }) as never, NOW)).toBe('open')
  expect(statusOf(one as never, stopped, word({ status: 'paused', activity: at, at: NOW }) as never, NOW)).toBe('open')
  // Running again is running, whatever was held.
  expect(statusOf({ ...one, isRunning: true } as never, stopped, word({ status: 'asking', activity: at, at: NOW }) as never, NOW)).toBe('running')
})

/**
 * T-100 (QA round): closing a work item never goes by a status that is only held while its owner's transcript is read
 * again. `ended`: an owner last shown as ended gets a follow-up that dies on an API error between two rounds (never
 * seen running), and its transcript cannot be read (`unreadable`) or is read before the error is in it (`early`): the
 * held "ended" must not let the item close, nor make it read as awaiting QA. `running`: an owner last shown running.
 * The close is refused with what is true: its transcript is being read again. Once the reads are used up the close
 * is refused as before (an error ended its turn).
 */
const HELD_GATE_WORDS = {
  zh: {
    refused: /^QA 已記錄，但結案被擋：.*負責的 Session「商品列表頁」的對話紀錄正在重新讀取，目前的狀態還沒確認，請稍後再試。/,
    still: /^QA 已記錄，但結案被擋：/,
    updated: /已更新工作項目/,
    awaiting: /\[待 QA\] T-01/,
    ended: /### \[已結束\] 商品列表頁 \(local_open\)/,
  },
  en: {
    refused: /^QA recorded, but closing was refused: .*The owning session "商品列表頁" is having its transcript read again, so its status is not confirmed yet; try again in a moment\./,
    still: /^QA recorded, but closing was refused: /,
    updated: /Updated work item/,
    awaiting: /\[Awaiting QA\] T-01/,
    ended: /### \[Ended\] 商品列表頁 \(local_open\)/,
  },
} as const

async function heldGate($: Parameters<TestBody>[0], on: On, lang: 'zh' | 'en', was: 'ended' | 'running', read: 'unreadable' | 'early', check: 'close' | 'awaiting' | 'pane' = 'close') {
  const words = HELD_GATE_WORDS[lang]
  const files: Files = new Map()
  files.set(PROJECT_FILE, JSON.stringify({ key: projectKey(PROJECT), name: 'Acme 商店後台', path: PROJECT, pmId: 'local_pm', isDismissed: false, ledger: [limitItem(1, 'local_open')], nextId: 2 }))
  const plan = [{ content: '改第一個檔案', status: 'completed' }, { content: '改第二個檔案', status: 'completed' }]
  const report = { status: 'done', summary: '兩個檔案都改好了' }
  const endedAt = NOW - 600_000
  files.set(`${DIR}/sessions/local_open.json`, JSON.stringify(track('local_open', { plan, report, reportAt: endedAt })))
  const stopAt = NOW + 60_000
  const row = (isRunning: boolean, at: number) => ({ sessionId: 'local_open', title: '商品列表頁', cwd: PROJECT, isArchived: false, isRunning, lastActivityAt: new Date(at).toISOString() })
  let list = [was === 'running' ? row(true, NOW) : row(false, endedAt)]
  const clock = mock.clock(on, { now: NOW })
  const text = (body: string, isError = false) => ({ value: { content: [{ type: 'text' as const, text: body }], isError } })
  on('mcp.call', { tool: 'list_sessions' }, () => text(JSON.stringify(list)))
  on('mcp.call', { tool: 'list_events' }, ($, e, next) => {
    if (e.args?.session_id !== 'local_open') return next(e)

    return read === 'unreadable' ? text('not connected', true) : text('[user] 再補一個欄位\n[assistant] 好，我來補。')
  })
  world(on, 'local_pm', files)
  await $.session.start(START)
  await clock.advance(400)
  const board = async () => String(((await $.tool.call({ tool: 'mcp__project-pm__board' } as never)) as { result?: unknown }).result)
  const close = async () => {
    const out = (await $.tool.call({ tool: 'mcp__project-pm__ledger', action: 'update', id: 1, status: 'done', qa: 'pass', qa_by: 'agent:q1' } as never)) as { result?: unknown; deny?: string }

    return String(out.result ?? out.deny)
  }
  const itemStatus = () => JSON.parse(files.get(PROJECT_FILE)!).ledger[0].status as string
  if (was === 'ended') expect(await board()).toMatch(words.ended)

  // Its follow-up turn dies on an error between two rounds: never seen running, its transcript not yet saying so.
  await clock.advance(stopAt - NOW - 400)
  files.set(`${DIR}/sessions/local_open.json`, JSON.stringify(track('local_open', { plan, report, reportAt: endedAt, turnAt: stopAt, planAt: stopAt, endedInError: true })))
  list = [row(false, stopAt)]
  await clock.advance(31_000)

  if (check === 'pane') {
    // The pane likewise: held as ended, its work item is not counted as awaiting QA.
    const ui = await $.ui.mount({ plugin: 'project-pm', surface: 'desktop', component: 'Pane', requestId: 'project-pm', props: { title: 'PM', isFocused: false, bodyColumns: 44, placement: 'dock', scroll: { offset: 0, bodyRows: 80 } } } as never)
    const { all, rows } = await wholeBoard(ui)
    expect(all).toContain(lang === 'zh' ? '已結束' : 'Ended')
    expect([rows.length, howMany(rows, lang === 'zh' ? '待 QA' : 'awaiting QA'), all.includes(lang === 'zh' ? '等待驗收' : 'Waiting for QA')]).toEqual([1, 0, false])
    return
  }
  if (check === 'awaiting') {
    // Held as ended on the board, but not delivered: its work item does not read as awaiting QA.
    const held = await board()
    expect(held).toMatch(words.ended)
    expect(held).not.toMatch(words.awaiting)
    return
  }
  // The close is refused while the transcript is read again, and says so.
  const first = await close()
  expect(first).toMatch(words.refused)
  expect(first).not.toMatch(words.updated)
  expect(itemStatus()).toBe('open')
  // The reads used up, it is refused as an error-ended turn was before: never closed.
  expect(await close()).toMatch(words.still)
  expect(await close()).toMatch(words.still)
  expect(itemStatus()).toBe('open')
}

for (const [lang, opts] of [['zh', ZH], ['en', { options: { language: 'en' } }]] as const) {
  for (const read of ['unreadable', 'early'] as const) {
    test(`T-100: a held "ended" does not let its owner's work item close while its transcript is read again, ${read} (${lang})`, opts, async ($, on) => {
      await heldGate($, on, lang, 'ended', read)
    })
    test(`T-100: a close is refused, and says why, while a running owner's error end is read again, ${read} (${lang})`, opts, async ($, on) => {
      await heldGate($, on, lang, 'running', read)
    })
  }
  test(`T-100: a held "ended" does not make its owner's work item read as awaiting QA (${lang})`, opts, async ($, on) => {
    await heldGate($, on, lang, 'ended', 'unreadable', 'awaiting')
  })
  test(`T-100: a held "ended" does not make its owner's work item count as awaiting QA in the pane (${lang})`, opts, async ($, on) => {
    await heldGate($, on, lang, 'ended', 'unreadable', 'pane')
  })
}

/**
 * T-100 (QA round): what the board says of a status "unfinished" that is only held. A session an API error interrupted
 * (shown unfinished) is told to continue and errors again at once, between two rounds; that transcript cannot be read
 * yet, so "unfinished" is held. Every step is ticked, and its report is an older one that says done (`done`), or there
 * is none (`none`): the line must not say it reported its work unfinished, nor quote that report or nothing. It says
 * what is certain: it stopped, and its transcript is being read again. `reported`: its report does say in progress,
 * so the reported line is true and stands.
 */
async function heldOpenLine($: Parameters<TestBody>[0], on: On, lang: 'zh' | 'en', kind: 'done' | 'none' | 'reported') {
  const files: Files = new Map()
  files.set(PROJECT_FILE, JSON.stringify({ key: projectKey(PROJECT), name: 'Acme 商店後台', path: PROJECT, pmId: 'local_pm', isDismissed: false, ledger: [limitItem(1, 'local_open')], nextId: 2 }))
  const plan = [{ content: '改第一個檔案', status: 'completed' }, { content: '改第二個檔案', status: 'completed' }]
  const report = kind === 'none' ? {} : { report: { status: kind === 'done' ? 'done' : 'in_progress', summary: kind === 'done' ? '兩個檔案都改好了，也推送了' : '先改完第一個檔案，接著改第二個' }, reportAt: NOW - 120_000 }
  const base = { plan, lastAnswer: '先改完第一個檔案。', ...report }
  files.set(`${DIR}/sessions/local_open.json`, JSON.stringify(track('local_open', base)))
  const row = (isRunning: boolean, at: number) => ({ sessionId: 'local_open', title: '商品列表頁', cwd: PROJECT, isArchived: false, isRunning, lastActivityAt: new Date(at).toISOString() })
  let list = [row(true, NOW)]
  let isReadable = true
  const clock = mock.clock(on, { now: NOW })
  on('ui.toast', () => ({ value: undefined }) as never)
  const text = (body: string, isError = false) => ({ value: { content: [{ type: 'text' as const, text: body }], isError } })
  on('mcp.call', { tool: 'list_sessions' }, () => text(JSON.stringify(list)))
  on('mcp.call', { tool: 'list_events' }, ($, e, next) => {
    if (e.args?.session_id !== 'local_open') return next(e)

    return isReadable ? text(`[user] 繼續\n[assistant] 先改完第一個檔案。\n[assistant] ${API_529}\n[result] error (success), 3 turns`) : text('not connected', true)
  })
  world(on, 'local_pm', files)
  await $.session.start(START)
  await clock.advance(400)
  const attention = async () => {
    const shown = String(((await $.tool.call({ tool: 'mcp__project-pm__board' } as never)) as { result?: unknown }).result)

    return shown.split('\n').filter(line => line.includes('(local_open)') && line.startsWith('- ['))
  }

  // Interrupted by the error, its transcript read: unfinished, with the error's words.
  const first = NOW + 60_000
  await clock.advance(first - NOW - 400)
  files.set(`${DIR}/sessions/local_open.json`, JSON.stringify(track('local_open', { ...base, turnAt: first, planAt: first, endedInError: true })))
  list = [row(false, first)]
  await clock.advance(31_000)
  expect((await attention()).join('\n')).toMatch(INTERRUPTED_WORDS[lang].attention)

  // Told to continue, it errors again at once, never seen running; this transcript cannot be read yet.
  const second = first + 120_000
  files.set(`${DIR}/sessions/local_open.json`, JSON.stringify(track('local_open', { ...base, turnAt: second, planAt: second, endedInError: true })))
  list = [row(false, second)]
  isReadable = false
  await clock.advance(31_000)
  const held = await attention()
  const name = lang === 'zh' ? '「商品列表頁」(local_open)' : '"商品列表頁" (local_open)'
  if (kind === 'reported') {
    expect(held).toEqual([lang === 'zh' ? `- [中斷・未完成] ${name} 已停止，回報工作還沒做完：先改完第一個檔案，接著改第二個` : `- [Stopped · unfinished] ${name} stopped; it reported its work is not finished: 先改完第一個檔案，接著改第二個`])
    return
  }
  expect(held).toEqual([
    lang === 'zh'
      ? `- [中斷・未完成] ${name} 已停止；對話紀錄正在重新讀取，讀到之前維持上一次顯示的狀態`
      : `- [Stopped · unfinished] ${name} stopped; its transcript is being read again, and until it is read the board keeps the status it last showed`,
  ])
}

for (const [lang, opts] of [['zh', ZH], ['en', { options: { language: 'en' } }]] as const) {
  test(`T-100: a held "unfinished" does not say an old report that says done called the work unfinished (${lang})`, opts, async ($, on) => {
    await heldOpenLine($, on, lang, 'done')
  })
  test(`T-100: a held "unfinished" with no report quotes nothing, and says its transcript is being read again (${lang})`, opts, async ($, on) => {
    await heldOpenLine($, on, lang, 'none')
  })
  test(`T-100: a held "unfinished" whose report says in progress keeps the reported line (${lang})`, opts, async ($, on) => {
    await heldOpenLine($, on, lang, 'reported')
  })
}

test('T-100: a stop its report calls unfinished without a summary quotes the report\'s status, not nothing', () => {
  const was = getLang()
  try {
    const one = { id: 'local_open', title: '商品列表頁', cwd: PROJECT, isArchived: false, isRunning: false, lastActivityAt: '2026-10-17T11:50:00.000Z', hasOpenPr: false, isPinned: false }
    const kept = track('local_open', { plan: [{ content: '改第一個檔案', status: 'completed' }], report: { status: 'blocked', summary: '' }, reportAt: NOW - 600_000 })
    const input = { project: { name: 'Acme 商店後台', path: PROJECT }, sessions: [one], tracks: { local_open: kept }, words: {}, ledger: [], now: NOW, isIncludingDone: false }
    setLang('zh-TW')
    expect(boardText(input as never)).toContain('- [中斷・未完成] 「商品列表頁」(local_open) 已停止，回報工作還沒做完：[blocked]\n')
    setLang('en')
    expect(boardText(input as never)).toContain('- [Stopped · unfinished] "商品列表頁" (local_open) stopped; it reported its work is not finished: [blocked]\n')
  } finally {
    setLang(was)
  }
})

/**
 * T-100 (QA round): the board asked for while the round's first read of a stopped session is still under way. The round
 * has written the new session list by then, so the board already sees the session stopped, its turn ended in error and
 * its transcript unread. It keeps the status it last showed all the same (held before the list is written): never
 * "which error could not be read" for what the read, a moment later, finds to be a usage limit. `seen`: last shown
 * running. `unseen`: last shown unfinished, then told to continue and stopped again between two rounds.
 */
async function boardMidRead($: Parameters<TestBody>[0], on: On, lang: 'zh' | 'en', kind: 'seen' | 'unseen') {
  const files: Files = new Map()
  files.set(PROJECT_FILE, JSON.stringify({ key: projectKey(PROJECT), name: 'Acme 商店後台', path: PROJECT, pmId: 'local_pm', isDismissed: false, ledger: [limitItem(1, 'local_open')], nextId: 2 }))
  const plan = [{ content: '改第一個檔案', status: 'completed' }, { content: '改第二個檔案', status: 'pending' }]
  const row = (isRunning: boolean, at: number) => ({ sessionId: 'local_open', title: '商品列表頁', cwd: PROJECT, isArchived: false, isRunning, lastActivityAt: new Date(at).toISOString() })
  const before = NOW - 600_000
  files.set(`${DIR}/sessions/local_open.json`, JSON.stringify(track('local_open', { plan, lastAnswer: '先改完第一個檔案。' })))
  let list = [kind === 'seen' ? row(true, NOW) : row(false, before)]
  let during: string | null = null
  const stopAt = NOW + 60_000
  let isWatching = false
  const clock = mock.clock(on, { now: NOW })
  on('ui.toast', () => ({ value: undefined }) as never)
  const text = (body: string, isError = false) => ({ value: { content: [{ type: 'text' as const, text: body }], isError } })
  const board = async () => String(((await $.tool.call({ tool: 'mcp__project-pm__board' } as never)) as { result?: unknown }).result)
  setLang(lang === 'zh' ? 'zh-TW' : 'en')
  // The mod's state as it was last written.
  const state = new Map<string, unknown>()
  on('state.set', async ($, e, next) => {
    const done = await next(e)
    state.set(e.key, e.value)

    return done
  })
  const standing = () => {
    const { list: listed } = state.get('sessions') as { list: never[] }

    return boardText({ project: { name: 'Acme 商店後台', path: PROJECT }, sessions: listed, tracks: (state.get('tracks') ?? {}) as never, words: (state.get('lastWords') ?? {}) as never, ledger: [limitItem(1, 'local_open')] as never, now: stopAt + 31_000, isIncludingDone: false, pmId: 'local_pm' })
  }
  on('mcp.call', { tool: 'list_sessions' }, () => text(JSON.stringify(list)))
  on('mcp.call', { tool: 'list_events' }, async ($, e, next) => {
    if (e.args?.session_id !== 'local_open') return next(e)
    // The board as it stands while this read is under way: what the pane draws from then. The board tool itself waits
    // for the round at work since T-111, so it cannot answer from inside it.
    if (isWatching && during === null) {
      during = ''
      during = standing()
    }

    return isWatching ? text(limitTranscript(HIT_LIMIT)) : text('[user] 改兩個檔案\n[assistant] 先改完第一個檔案。\n[result] done (success), 2 turns')
  })
  world(on, 'local_pm', files)
  await $.session.start(START)
  await clock.advance(400)
  const was = kind === 'seen' ? (lang === 'zh' ? /### \[執行中\] 商品列表頁 \(local_open\)/ : /### \[Running\] 商品列表頁 \(local_open\)/) : LIMIT_WORDS[lang].interrupted
  expect(await board()).toMatch(was)

  // Its turn ends at the usage limit; the next round lists it stopped and starts to read its transcript.
  await clock.advance(stopAt - NOW - 400)
  files.set(`${DIR}/sessions/local_open.json`, JSON.stringify(track('local_open', { plan, lastAnswer: '先改完第一個檔案。', turnAt: stopAt, planAt: stopAt, endedInError: true })))
  list = [row(false, stopAt)]
  isWatching = true
  await clock.advance(31_000)

  // Asked for during that read: what it last showed, and nothing of an error that could not be read.
  expect(during).toMatch(was)
  expect(during).not.toMatch(lang === 'zh' ? /讀不到是哪個錯誤/ : /which error could not be read/)
  expect(during).not.toMatch(lang === 'zh' ? /因錯誤中斷/ : /interrupted by an error/)
  // The read done: the usage limit.
  expect(await board()).toMatch(LIMIT_WORDS[lang].heading)
}

for (const [lang, opts] of [['zh', ZH], ['en', { options: { language: 'en' } }]] as const) {
  test(`T-100: a board asked for during the first read of a session seen running keeps it running (${lang})`, opts, async ($, on) => {
    await boardMidRead($, on, lang, 'seen')
  })
  test(`T-100: a board asked for during the first read of a session that acted unseen keeps what it showed (${lang})`, opts, async ($, on) => {
    await boardMidRead($, on, lang, 'unseen')
  })
}

// ── T-111: whoever needs a fresh round waits for one ──

/**
 * A PM whose app answers when told to: each list_sessions and list_events call, once `hold` names its tool, waits in
 * `waiting` until it is let go (`answer`, the oldest first). `lists` counts the lists asked for, `most` how many rounds
 * asked for one at the same time; `list` is what the app lists as each call comes in.
 */
async function heldApp($: Parameters<TestBody>[0], on: On, extra: { sessions?: object[]; host?: Host } = {}) {
  const files: Files = new Map()
  files.set(PROJECT_FILE, JSON.stringify({ key: projectKey(PROJECT), name: 'Acme 商店後台', path: PROJECT, pmId: 'local_pm', isDismissed: false, ledger: [limitItem(1, 'local_a')], nextId: 2 }))
  const row = (id: string, title: string, more: object = {}) => ({ sessionId: id, title, cwd: PROJECT, isArchived: false, isRunning: false, lastActivityAt: new Date(NOW - 600_000).toISOString(), ...more })
  const app = { list: extra.sessions ?? [row('local_a', '商品列表頁')], hold: '' as '' | 'list_sessions' | 'list_events', lists: 0, open: 0, most: 0, events: [] as string[] }
  const waiting: { tool: string; go: () => void }[] = []
  const clock = mock.clock(on, { now: NOW })
  on('ui.toast', () => ({ value: undefined }) as never)
  const text = (body: string) => ({ value: { content: [{ type: 'text' as const, text: body }], isError: false } })
  const held = (tool: string) => (app.hold === tool ? new Promise<void>(go => void waiting.push({ tool, go })) : Promise.resolve())
  on('mcp.call', { tool: 'list_sessions' }, async () => {
    app.lists += 1
    app.open += 1
    app.most = Math.max(app.most, app.open)
    const listed = JSON.stringify(app.list)
    await held('list_sessions')
    app.open -= 1

    return text(listed)
  })
  on('mcp.call', { tool: 'list_events' }, async ($, e) => {
    const id = String(e.args?.session_id)
    app.events.push(id)
    await held('list_events')

    return text(`[assistant] ${id} 要用哪個顏色？\n[result] done (success), 1 turns`)
  })
  const counts: Counts = { reads: 0, calls: [] }
  world(on, 'local_pm', files, [], extra.host, [], [], counts)
  await $.session.start(START)
  await clock.advance(400)
  /** Until `is` holds, however slow the machine: the rounds' own work goes on while the clock stands still. */
  const until = async (is: () => boolean) => {
    for (let i = 0; i < 2_000 && !is(); i++) await clock.advance(0)
    expect(is()).toBe(true)
  }
  /** Answers the call that waits, once there is one. */
  const answer = async () => {
    await until(() => waiting.length > 0)
    waiting.shift()!.go()
  }
  /** A tool called and not waited for: `text` once it answered. */
  const call = (name: string, input: object = {}) => {
    const made = { text: null as string | null }
    void $.tool.call({ tool: `mcp__project-pm__${name}`, ...input } as never).then(out => {
      made.text = String((out as { result?: unknown }).result)
    })

    return made
  }

  return { files, app, waiting, clock, row, answer, until, call, calls: counts.calls }
}

test('T-111: a board asked for while a round is at work waits for it, and answers from a round begun after it was asked', ZH, async ($, on) => {
  const { app, waiting, clock, row, answer, until, call, calls } = await heldApp($, on)
  app.hold = 'list_sessions'
  // The poll's round has asked the app for its list; then a session opens, and the PM asks for the board.
  await clock.advance(30_000)
  await until(() => waiting.length === 1)
  const before = app.lists
  app.list = [...app.list, row('local_b', '金流對帳')]
  const board = call('board')
  await clock.advance(1)
  expect(board.text).toBeNull()
  // The round at work ends: it knows nothing of the new session, so it is not the one to answer from.
  await answer()
  await until(() => waiting.length === 1)
  expect(board.text).toBeNull()
  await answer()
  await until(() => board.text !== null)
  expect(board.text).toContain('金流對帳')
  // Its wait is the mod's own (PAUSE): no server was asked for one.
  expect(calls).not.toContain('wait')
  expect(app.lists - before).toBe(1)
  expect(app.most).toBe(1)
})

test('T-111: callers who ask while a round is at work share the next one, as wide as the widest asked', ZH, async ($, on) => {
  const asked: string[] = []
  const other = 'C:\\Users\\dev\\Projects\\Weather app'
  const host: Host = (argv, cwd) => {
    if (argv[0] === 'git') asked.push(String(cwd))

    return { exitCode: 1, stdout: '' }
  }
  const { files, app, waiting, clock, answer, until, call } = await heldApp($, on, { host })
  files.set(`${DIR}/sessions/local_w.json`, JSON.stringify(track('local_w', { cwd: other, lastAnswer: '已 commit 9b8c7d6，還沒 push。' })))
  app.list = [...app.list, { ...app.list[0], sessionId: 'local_w', title: '天氣圖示', cwd: other } as never]
  app.hold = 'list_sessions'
  await clock.advance(30_000)
  await until(() => waiting.length === 1)
  const before = app.lists
  const narrow = call('board')
  const wide = call('board', { scope: 'all' })
  const again = call('board')
  await clock.advance(1)
  await answer()
  await until(() => waiting.length === 1)
  // The round at work was the PM's own project's; no one has an answer yet.
  expect(asked.some(cwd => cwd.includes('Weather'))).toBe(false)
  expect([narrow.text, wide.text, again.text]).toEqual([null, null, null])
  await answer()
  await until(() => [narrow, wide, again].every(one => one.text !== null))
  expect(narrow.text).toContain('商品列表頁')
  expect(again.text).toContain('商品列表頁')
  expect(wide.text).toContain('天氣圖示')
  // One round for the three of them, and it asked git about the other project's work.
  expect(app.lists - before).toBe(1)
  expect(asked.some(cwd => cwd.includes('Weather'))).toBe(true)
  expect(app.most).toBe(1)
})

test('T-111: a close asked for while a round is at work is decided on a round begun after it', ZH, async ($, on) => {
  const { files, app, waiting, clock, row, answer, until, call } = await heldApp($, on)
  files.set(`${DIR}/sessions/local_a.json`, JSON.stringify(track('local_a', { lastAnswer: '匯出 CSV 完成。', endedInError: false })))
  app.hold = 'list_sessions'
  await clock.advance(30_000)
  await until(() => waiting.length === 1)
  // Its owner has just been set to work again.
  app.list = [row('local_a', '商品列表頁', { isRunning: true })]
  const close = call('ledger', { action: 'update', id: 1, status: 'done', qa: 'pass', qa_by: 'agent:q1' })
  await clock.advance(1)
  await answer()
  await answer()
  await until(() => close.text !== null)
  expect(close.text).toMatch(/結案被擋/)
  expect(JSON.parse(files.get(PROJECT_FILE)!).ledger[0].status).toBe('open')
})

test('T-111: an app that never answers holds a board no longer than two waits of 20 seconds', ZH, async ($, on) => {
  const { app, waiting, clock, until, call } = await heldApp($, on)
  app.hold = 'list_sessions'
  await clock.advance(30_000)
  await until(() => waiting.length === 1)
  const board = call('board')
  await clock.advance(19_000)
  expect(board.text).toBeNull()
  // Without an answer for 20 seconds the round at work is given up, and one of the board's own is tried as long.
  await clock.advance(1_000)
  await until(() => waiting.length === 2)
  expect(board.text).toBeNull()
  await clock.advance(20_000)
  await until(() => board.text !== null)
  expect(board.text).toContain('商品列表頁')
})

test('T-111: a round that takes long but goes on keeps its place: no second one starts beside it', { ...ZH, timeoutMs: 20_000 }, async ($, on) => {
  const { app, waiting, clock, row, answer, until, call } = await heldApp($, on)
  // Four sessions acted: the round reads four transcripts, 15 seconds each, past a poll and past 20 seconds in all.
  app.list = ['local_c', 'local_d', 'local_e', 'local_f'].map(id => row(id, id, { lastActivityAt: new Date(NOW).toISOString() }))
  app.hold = 'list_events'
  await clock.advance(30_000)
  const before = app.lists
  const board = call('board')
  for (let i = 0; i < 4; i++) {
    await until(() => waiting.length === 1)
    expect(board.text).toBeNull()
    await clock.advance(15_000)
    expect(app.lists).toBe(before)
    await answer()
  }
  await until(() => board.text !== null)
  expect(app.lists).toBe(before + 1)
  expect(board.text).toContain('local_f 要用哪個顏色？')
  // Each transcript was read once.
  expect(app.events.filter(id => id !== 'local_a').sort()).toEqual(['local_c', 'local_d', 'local_e', 'local_f'])
})

test('T-111: a round given up on that comes back keeps what it had read and stops there', ZH, async ($, on) => {
  const { app, waiting, clock, row, answer, until } = await heldApp($, on)
  app.list = ['local_c', 'local_d'].map(id => row(id, id, { lastActivityAt: new Date(NOW).toISOString() }))
  app.hold = 'list_events'
  await clock.advance(30_000)
  await until(() => waiting.length === 1)
  expect(app.events.slice(-1)).toEqual(['local_c'])
  // Its first read hangs: the next poll's round takes its place and asks for the same transcript.
  await clock.advance(30_000)
  await until(() => waiting.length === 2)
  expect(app.events.slice(-2)).toEqual(['local_c', 'local_c'])
  // The first read answers after all: the round it belongs to reads nothing more.
  await answer()
  for (let i = 0; i < 200; i++) await clock.advance(0)
  expect(app.events.filter(id => id === 'local_d')).toEqual([])
  expect(waiting.length).toBe(1)
  // The round in its place goes on.
  await answer()
  await until(() => waiting.length === 1)
  expect(app.events.filter(id => id === 'local_d')).toEqual(['local_d'])
  app.hold = ''
  await answer()
  const board = String(((await $.tool.call({ tool: 'mcp__project-pm__board' } as never)) as { result?: unknown }).result)
  expect(board).toContain('local_c 要用哪個顏色？')
  expect(board).toContain('local_d 要用哪個顏色？')
})

/**
 * T-100 (QA round): an agent's reply counts as an error's own words only in the app's own form: "API Error: …" with
 * its colon, or a usage limit's message whose first clause is the limit's words and nothing more. A report that only
 * begins with the same words (about error handling, a usage-limit banner) is its writer's, and stands as it did.
 */
test('T-100: a reply that only begins with words an error also uses is a report, not an agent cut off', () => {
  const stands = (line: string) => stateOf('completed', line, false, isErrorReply(line))
  for (const line of [
    'API Error handling added to the client',
    'Usage limit reached banner now shows the reset time',
    'Session limit exceeded errors are now retried',
    '額度用完的狀態已補上測試',
    '已達到用量上限的通知改好了，重置時間也附上',
    'API Errors are now retried twice',
  ]) {
    expect([line, isErrorReply(line)]).toEqual([line, false])
    expect([line, stands(line)]).toEqual([line, 'done'])
  }
  // The app's own words still count.
  for (const line of [
    API_529,
    'API Error: Connection error.',
    HIT_LIMIT,
    "You've hit your limit · resets 3pm (Asia/Taipei)",
    'Claude usage limit reached. Your limit will reset at 3pm (Asia/Taipei).',
    "You're out of extra usage · resets 3pm (Asia/Taipei)",
    'Session limit reached ∙ resets 9pm',
    '已達用量上限，將於 15:00 重置',
    '額度已用完。',
  ]) {
    expect([line, isErrorReply(line)]).toEqual([line, true])
    expect([line, stands(line)]).toEqual([line, 'failed'])
  }
})

/**
 * T-100 (QA round): what the slow re-reads keep of a session (when it was last read, how many slow reads it had) is
 * kept by its last activity, and let go once the session leaves the list or acts again, not kept for good. Seen from
 * outside: a session whose reads are used up waits a quarter of an hour for its next read; when it leaves the list
 * and comes back at the same activity, nothing is kept of that wait, and it is read once then.
 */
test('T-100: what the slow re-reads keep of a session goes when it leaves the list: back on it, it is read once then', { ...ZH, timeoutMs: 30_000 }, async ($, on) => {
  const files: Files = new Map()
  files.set(PROJECT_FILE, JSON.stringify({ key: projectKey(PROJECT), name: 'Acme 商店後台', path: PROJECT, pmId: 'local_pm', isDismissed: false, ledger: [], nextId: 1 }))
  const stopAt = NOW + 60_000
  const row = (isRunning: boolean, at: number) => ({ sessionId: 'local_q', title: '商品列表頁', cwd: PROJECT, isArchived: false, isRunning, lastActivityAt: new Date(at).toISOString() })
  let list = [row(true, NOW)]
  let reads = 0
  const clock = mock.clock(on, { now: NOW })
  on('ui.toast', () => ({ value: undefined }) as never)
  const text = (body: string, isError = false) => ({ value: { content: [{ type: 'text' as const, text: body }], isError } })
  on('mcp.call', { tool: 'list_sessions' }, () => text(JSON.stringify(list)))
  on('mcp.call', { tool: 'list_events' }, ($, e, next) => {
    if (e.args?.session_id !== 'local_q') return next(e)
    if (list.length > 0 && !list[0]!.isRunning) reads += 1

    return text('Transcript not available', true)
  })
  world(on, 'local_pm', files)
  await $.session.start(START)
  await clock.advance(400)

  // It stops; its three reads fail, and it waits for its slow read.
  await clock.advance(stopAt - NOW - 400)
  list = [row(false, stopAt)]
  await clock.advance(10 * 31_000)
  expect(reads).toBe(3)

  // It leaves the list for a round and comes back as it was: nothing was kept of when it was last read.
  list = []
  await clock.advance(31_000)
  list = [row(false, stopAt)]
  await clock.advance(2 * 31_000)
  expect(reads).toBe(4)
  // Read then, it waits again: not every round.
  await clock.advance(10 * 31_000)
  expect(reads).toBe(4)
})

test('T-100: what is kept by a session\'s activity goes once it acted again or left the list (forgetReads)', () => {
  const one = (id: string, lastActivityAt: string) => ({ id, title: id, cwd: PROJECT, isRunning: false, lastActivityAt, isPinned: false, hasOpenPr: false })
  const readAt = new Map<string, number>([['local_a@2026-10-17T11:50:00.000Z', 1], ['local_a@2026-10-17T11:55:00.000Z', 2], ['local_b@2026-10-17T11:50:00.000Z', 3], ['local_c@2026-10-17T11:50:00.000Z', 4]])
  const slow = new Map<string, number>([['local_a@2026-10-17T11:50:00.000Z', 2], ['local_c@2026-10-17T11:50:00.000Z', 1]])
  // local_a acted again (11:55), local_b left the list, local_c stands as it was.
  forgetReads([readAt, slow], [one('local_a', '2026-10-17T11:55:00.000Z'), one('local_c', '2026-10-17T11:50:00.000Z')])
  expect([...readAt]).toEqual([['local_a@2026-10-17T11:55:00.000Z', 2], ['local_c@2026-10-17T11:50:00.000Z', 4]])
  expect([...slow]).toEqual([['local_c@2026-10-17T11:50:00.000Z', 1]])
})

/**
 * T-111: a session with no task list ended a turn with a report of its work done, and its next turn, a minute on, was cut
 * off before it said a word: by a usage limit (`limit`), by another API error (`error`), or by the person (`aborted`). What
 * that turn's end wrote holds no answer and no report. It counts all the same: never the turn before it.
 */
async function cutOffAtOnce($: Parameters<TestBody>[0], on: On, lang: 'zh' | 'en', kind: 'limit' | 'error' | 'aborted') {
  const files: Files = new Map()
  files.set(PROJECT_FILE, JSON.stringify({ key: projectKey(PROJECT), name: 'Acme 商店後台', path: PROJECT, pmId: 'local_pm', isDismissed: false, ledger: [limitItem(1, 'local_open')], nextId: 2 }))
  const file = `${DIR}/sessions/local_open.json`
  files.set(file, JSON.stringify(track('local_open', { lastAnswer: '匯出 CSV 完成。', report: { status: 'done', summary: '匯出 CSV 完成', delivery: 'not_needed' }, reportAt: NOW, turnAt: NOW })))
  const stopAt = NOW + 60_000
  const row = (at: number) => ({ sessionId: 'local_open', title: '商品列表頁', cwd: PROJECT, isArchived: false, isRunning: false, lastActivityAt: new Date(at).toISOString() })
  let list = [row(NOW)]
  const toasts: string[] = []
  const clock = mock.clock(on, { now: NOW })
  on('ui.toast', ($, e) => {
    toasts.push(e.text)

    return { value: undefined } as never
  })
  const text = (body: string) => ({ value: { content: [{ type: 'text' as const, text: body }], isError: false } })
  on('mcp.call', { tool: 'list_sessions' }, () => text(JSON.stringify(list)))
  on('mcp.call', { tool: 'list_events' }, () => text(kind === 'aborted' ? '[user] 要連庫存一起匯出嗎\n[assistant] 要連庫存一起匯出嗎？\n[result] done (success), 1 turns' : limitTranscript(kind === 'limit' ? HIT_LIMIT : 'API Error: 529 Overloaded')))
  world(on, 'local_pm', files)
  const tool = async (name: string, input: object = {}) => String(((await $.tool.call({ tool: `mcp__project-pm__${name}`, ...input } as never)) as { result?: unknown }).result)
  await $.session.start(START)
  await clock.advance(400)
  expect(await tool('board')).toContain('匯出 CSV 完成')

  files.set(file, JSON.stringify(track('local_open', { lastPrompt: '繼續', turnAt: stopAt, endedInError: kind !== 'aborted' })))
  list = [row(stopAt)]
  await clock.advance(91_000)
  const board = await tool('board')
  // The turn before it is over: neither its report nor its answer speaks for the session.
  expect(board).not.toContain('匯出 CSV 完成')
  if (kind === 'aborted') {
    // Nothing was said in it: the transcript's last word stands, as for a session with no track.
    expect(board).toMatch(lang === 'zh' ? /\[待回覆\]/ : /\[Waiting on you\]/)

    return
  }
  expect(board).toMatch(kind === 'limit' ? LIMIT_WORDS[lang].heading : LIMIT_WORDS[lang].interrupted)
  expect(toasts).toEqual([
    kind === 'limit'
      ? lang === 'zh'
        ? '「商品列表頁」用完額度，停在半途，3pm (Asia/Taipei) 後可續'
        : '"商品列表頁" stopped midway at a usage limit; resumes after 3pm (Asia/Taipei)'
      : lang === 'zh'
        ? '「商品列表頁」因錯誤中斷，工作未完成：API Error: 529 Overloaded'
        : '"商品列表頁" was interrupted by an error; its work is not finished: API Error: 529 Overloaded',
  ])
  // A QA pass does not close its work item: its owner stopped midway.
  await tool('ledger', { action: 'update', id: 1, status: 'done', qa: 'pass', qa_by: 'agent:q1' })
  expect(JSON.parse(files.get(PROJECT_FILE)!).ledger[0].status).toBe('open')
}

for (const [lang, opts] of [['zh', ZH], ['en', { options: { language: 'en' } }]] as const) {
  test(`T-111: a turn a usage limit cut off before it said a word counts over the turn before it (${lang})`, opts, async ($, on) => {
    await cutOffAtOnce($, on, lang, 'limit')
  })
  test(`T-111: a turn another error cut off before it said a word counts over the turn before it (${lang})`, opts, async ($, on) => {
    await cutOffAtOnce($, on, lang, 'error')
  })
  test(`T-111: a turn that ended with nothing said leaves nothing of the turn before it (${lang})`, opts, async ($, on) => {
    await cutOffAtOnce($, on, lang, 'aborted')
  })
}

async function usageLimitTurns($: Parameters<TestBody>[0], on: On) {
  const files: Files = new Map()
  const clock = mock.clock(on, { now: NOW })
  world(on, 'local_me', files)
  on('turn.complete', () => ({ text: '' }))
  await $.session.start(START)
  const kept = () => JSON.parse(files.get(`${DIR}/sessions/local_me.json`)!)
  const idle = (at: number) => ({ id: 'local_me', title: '我', cwd: PROJECT, isRunning: false, lastActivityAt: new Date(at).toISOString(), isPinned: false, hasOpenPr: false })

  // The limit ends the turn: no answer of the model's, the limit's words in the transcript alone.
  await $.turn.complete({ answer: '', durationMs: 1, isAborted: false, turnId: 't1', reason: 'error' } as never)
  const word = parseLastWord(limitTranscript(HIT_LIMIT), new Date(NOW).toISOString())
  expect(statusOf(idle(NOW), kept(), word, NOW + 60_000)).toBe('limit')
  // The same turn, ended by an ordinary error: not a usage limit.
  const other = parseLastWord(limitTranscript('API Error: 529 Overloaded'), new Date(NOW).toISOString())
  expect(statusOf(idle(NOW), kept(), other, NOW + 60_000)).toBe('open')
  // Running again: running, whatever its last turn was.
  expect(statusOf({ ...idle(NOW), isRunning: true }, kept(), word, NOW + 60_000)).toBe('running')

  // The person resumes it after the reset and its turn ends well: the limit is over, though the transcript was last read at the stop.
  await clock.advance(3 * 3_600_000)
  await $.turn.complete({ answer: '已修好。', durationMs: 1, isAborted: false, turnId: 't2', reason: 'answer' } as never)
  const later = NOW + 3 * 3_600_000
  expect(statusOf(idle(later), kept(), word, later + 60_000)).toBe('done')

  // The model said something of its own before the limit hit: the error's message after it decides, not the model's words.
  await clock.advance(60_000)
  await $.turn.complete({ answer: '先改完第一個檔案。', durationMs: 1, isAborted: false, turnId: 't3', reason: 'error' } as never)
  const third = `[user] 繼續\n[assistant] 先改完第一個檔案。\n[assistant] You've hit your weekly limit · resets Nov 21, 9am (Asia/Taipei)\n[result] error (success), 2 turns`
  const weekly = parseLastWord(third, new Date(later + 60_000).toISOString())
  expect(limitOf(idle(later + 60_000), kept(), weekly)?.resets).toBe('Nov 21, 9am (Asia/Taipei)')
  expect(statusOf(idle(later + 60_000), kept(), weekly, later + 120_000)).toBe('limit')
}

test('a turn a usage limit ended is kept as such, and a later turn ends it (T-38)', ZH, async ($, on) => {
  await usageLimitTurns($, on)
})

test('a usage limit is read however it is worded, and with when it resets; other errors are not one (T-38)', () => {
  const resets = (text: string) => usageLimitOf(text)?.resets
  // A limit, with the time it resets as its words give it.
  expect(resets("You've hit your 5-hour limit · resets 3pm (Asia/Taipei)")).toBe('3pm (Asia/Taipei)')
  expect(resets("You've hit your weekly limit · resets Nov 21, 9am (Asia/Taipei)")).toBe('Nov 21, 9am (Asia/Taipei)')
  expect(resets('5-hour limit reached ∙ resets 1am')).toBe('1am')
  expect(resets('Claude usage limit reached. Your limit will reset at 3pm (Asia/Taipei).')).toBe('3pm (Asia/Taipei)')
  expect(resets("You're out of extra usage · resets 4pm")).toBe('4pm')
  expect(resets("You've hit your limit · resets 11pm")).toBe('11pm')
  expect(resets('已達用量上限，將於 15:00 重置。')).toBe('15:00')
  // A limit that does not say when: the limit alone.
  for (const text of ["You've hit your usage limit", 'Opus weekly limit reached', "You've hit your weekly limit"]) {
    expect(usageLimitOf(text)).toEqual({ said: text, resets: null })
  }
  // Errors that are not a usage limit: an API that failed or is overloaded, a rate limit retried, the context or output limit.
  const others = [
    'API Error: 500 {"type":"error","error":{"type":"api_error","message":"Internal server error"}}',
    'API Error: 529 Overloaded',
    'API Error: Request rejected (429) · rate limit exceeded, retry in 30s',
    'Prompt is too long',
    'Context limit reached · /compact or /clear to continue',
    "You've hit the context limit",
    "Claude's response exceeded the 32000 output token maximum",
    'Credit balance is too low',
    'Request timed out',
  ]
  expect(others.filter(text => usageLimitOf(text) !== null)).toEqual([])
})

test('the PM is told to pick up a session the usage limit stopped once it resets, by the quota rules (T-38)', () => {
  const was = getLang()
  const phrases = {
    'zh-TW': ['15. 看板列為「額度用完」的 Session', '重置之後主動接手', '依第 10 條的額度規則', '小而熱的', '用 SendMessage 喚醒它繼續', '上下文大或閒置超過 1 小時的，開新 Session', '交接筆記', '把工作項目的 owner 改成新的 Session'],
    en: ['15. A session the board shows as "Usage limit"', 'Once it has reset, pick the work up', 'the quota rules of item 10', 'small, warm one', 'with SendMessage so it goes on', 'a large context or idle for over an hour, start a new session', 'hand-over notes', "set the work item's owner to the new session"],
  } as const
  try {
    for (const lang of ['zh-TW', 'en'] as const) {
      setLang(lang)
      const role = t('role.text', { project: 'Acme', path: PROJECT, board: 'board', ledger: 'ledger' })
      for (const phrase of phrases[lang]) expect(role).toContain(phrase)
    }
  } finally {
    setLang(was)
  }
})

test('the PM\'s rules stay within the length they had before T-124, for they are in its system prompt on every turn', () => {
  expect(MESSAGES['zh-TW']['role.text'].length).toBeLessThanOrEqual(3_108)
  expect(MESSAGES.en['role.text'].length).toBeLessThanOrEqual(7_596)
})

test('the QA checklist names no rule of one guidelines file by its number: another project numbers its own (T-124)', () => {
  expect(MESSAGES['zh-TW']['agent.briefQa']).not.toMatch(/準則第|鐵律/)
  expect(MESSAGES.en['agent.briefQa']).not.toMatch(/guideline \d|iron rule/)
})

test('the PM may hand new work to an agent as well, and the ledger tool says how to name one (T-124)', () => {
  const said = { 'zh-TW': /\n2\. .*新 Session（start_session）或 Agent/, en: /\n2\. .*a new one \(start_session\) or an agent/ } as const
  for (const lang of ['zh-TW', 'en'] as const) {
    expect(MESSAGES[lang]['role.text']).toMatch(said[lang])
    expect(MESSAGES[lang]['tool.ledger.owner']).toContain('agent:<agentId>')
  }
})

test('the PM\'s rules say how to report, what to ask the user first, what QA checks, and to look back after a release (T-124)', () => {
  const rules = {
    'zh-TW': {
      1: ['先呼叫 {board} 看最新看板', '用白話回報：先說結果和要使用者決定的事', '看板上的百分比和階段，不要自己估'],
      7: ['用白話說明它的問題、選項和你的建議，附上原文', '用 SendMessage 轉達回去'],
      13: ['由你看 diff 和測試結果', '「小修正：測試通過、已看 diff（<sha>）」', '先把這一版的 commit 都合併進專案的分支，再派一個獨立的驗收 Agent', '有 qa_sha 欄位時填驗收的 commit'],
      17: ['派工、順序、額度、驗收、重試和交接由你決定，不用問', '要先問使用者的：需求取捨、重大修改（資料格式、權限、架構，給 A／B）、花錢、刪除資料、對外公開或發布（已授權的除外）、準則的例外', '同一組檔案一次只交給一個負責人', '合併有衝突就交回負責人'],
      18: ['每次發布並驗證後回顧一次', '登記成工作項目（「回顧 vX.Y.Z：坑、原因、怎麼防」）', '沒有就不登記', '不為回顧開 Agent 或重讀對話', '只提建議，由使用者決定'],
    },
    en: {
      1: ['call {board} for the latest board', 'Report in plain words: the result and what the user must decide first', "the board's percent and step, not your own estimate"],
      7: ['put its question, the choices and your advice in plain words, with the original', "relay the user's answer back with SendMessage"],
      13: ['from its diff and test results', '"small fix: tests passed, diff read (<sha>)"', "merge the release's commits into the project's branch, then always start one independent QA agent", 'qa_sha (if the tool has it) the commit checked'],
      17: ['Handing out work, order, quota, QA, retries and hand-overs are yours to decide', 'Ask the user first about trade-offs in scope, major changes (data formats, permissions, architecture: offer A/B), spending, deleting data, publishing or releasing (unless authorized) and guideline exceptions', 'One set of files has one owner at a time', 'a merge conflict goes back to its owner'],
      18: ['After each release is verified, look back once', 'as a work item ("Retro vX.Y.Z: pitfall, cause, prevention")', 'with none, record nothing', 'Start no agent and reread no conversation', 'Only propose changes to rules or guidelines; the user decides'],
    },
  } as const
  for (const lang of ['zh-TW', 'en'] as const) {
    const lines = MESSAGES[lang]['role.text'].split('\n')
    for (const [n, phrases] of Object.entries(rules[lang])) {
      const rule = lines.find(line => line.startsWith(`${n}. `)) ?? ''
      for (const phrase of phrases) expect(rule).toContain(phrase)
    }
  }
})

test('the board tells the PM to check a release\'s items together, as rule 13 does (T-124)', () => {
  expect(MESSAGES['zh-TW']['board.attention.qaAwaiting']).toMatch(/Agent 驗收（同一版的一起驗）$/)
  expect(MESSAGES.en['board.attention.qaAwaiting']).toMatch(/agent for the whole release$/)
})

test('the board says each work item\'s percent and step, and none for an agent it has no record of (T-124)', () => {
  const was = getLang()
  const HOUR = 3_600_000
  const one = { id: 'local_open', title: '商品列表頁', cwd: PROJECT, isRunning: true, lastActivityAt: new Date(NOW).toISOString(), isPinned: false, hasOpenPr: false }
  const item = (id: number, extra: object) => ({ id, text: `Acme ${id}`, owner: 'local_open', status: 'open', note: '', createdAt: NOW - HOUR, updatedAt: NOW, ...extra })
  const ledger = [
    item(1, { owner: null }),
    item(2, {}),
    item(3, { qa: { result: 'pass', by: 'agent:q1', at: NOW, note: '' } }),
    item(4, { qa: { result: 'fail', by: 'agent:q1', at: NOW, note: 'no test' } }),
    item(5, { owner: 'agent:a1' }),
    item(6, { status: 'done' }),
    item(7, { status: 'dropped' }),
  ]
  const input = { project: { name: 'Acme', path: PROJECT }, sessions: [one], tracks: {}, words: {}, ledger, now: NOW, isIncludingDone: true }
  const running = { id: 'a1', description: 'T-05 Acme', item: 5, type: 'general-purpose', isolated: true, startedAt: NOW - 60_000, state: 'running' }
  try {
    for (const lang of ['zh-TW', 'en'] as const) {
      setLang(lang)
      /** What each item's row says of its progress, by its number. */
      const said = (more: object) =>
        Object.fromEntries(
          boardText({ ...input, ...more } as never)
            .split('\n')
            .filter(line => /^- T-0\d /.test(line))
            .map(line => [line.slice(2, 6), /[｜|] ?(\d+%.*?)(?:$|｜| \|)/.exec(line)?.[1] ?? null]),
        )
      const rows = lang === 'zh-TW'
        ? { 'T-01': '0%・未指派', 'T-02': '25%・進行中', 'T-03': '85%・QA 已通過', 'T-04': '50%・QA 不通過', 'T-05': '25%・進行中', 'T-06': '100%・已結案', 'T-07': null }
        : { 'T-01': '0% · unassigned', 'T-02': '25% · in progress', 'T-03': '85% · QA passed', 'T-04': '50% · QA failed', 'T-05': '25% · in progress', 'T-06': '100% · closed', 'T-07': null }
      expect(said({ agents: [running] })).toEqual(rows)
      // A board without the PM's agents cannot tell how far one is: nothing, not the 10% of an owner that has not begun.
      expect(said({})).toEqual({ ...rows, 'T-05': null })
    }
  } finally {
    setLang(was)
  }
})

// ── The model's own words about a limit, in a turn another error ended (T-38 QA follow-up) ──

/** What the model itself said last, naming the weekly and the usage limit in passing. */
const MODEL_ON_LIMITS = {
  zh: '我把修改拆小，免得撞到 weekly limit；usage limit 目前還很充足。',
  en: 'I kept the edits small so we stay under the weekly limit; the usage limit is fine for now.',
} as const
const API_500 = 'API Error: 500 {"type":"error","error":{"type":"api_error","message":"Internal server error"}}'

async function limitOnlySaid($: Parameters<TestBody>[0], on: On, lang: 'zh' | 'en', which: 'answer' | 'transcript') {
  const words = LIMIT_WORDS[lang]
  const said = MODEL_ON_LIMITS[lang]
  if (which === 'answer') {
    // The session's own mod: the turn ends in error with the model's last words as its answer, and the error itself,
    // a failing API, is what the app wrote into the transcript after them.
    const files: Files = new Map()
    mock.clock(on, { now: NOW })
    world(on, 'local_me', files)
    on('turn.complete', () => ({ text: '' }))
    await $.session.start(START)
    await $.turn.complete({ answer: said, durationMs: 1, isAborted: false, turnId: 't1', reason: 'error' } as never)
    const kept = JSON.parse(files.get(`${DIR}/sessions/local_me.json`)!)
    const at = new Date(NOW).toISOString()
    const idle = { id: 'local_me', title: '我', cwd: PROJECT, isRunning: false, lastActivityAt: at, isPinned: false, hasOpenPr: false }
    const transcript = `[user] 繼續\n[assistant] ${said}\n[assistant] ${API_500}\n[result] error (success), 3 turns`
    // Read or not yet read, the transcript leaves it no usage limit.
    expect(statusOf(idle, kept, undefined, NOW + 60_000)).not.toBe('limit')
    expect(statusOf(idle, kept, parseLastWord(transcript, at), NOW + 60_000)).not.toBe('limit')

    return
  }
  // The board: the model's words are the transcript's last before an error the app wrote no words for.
  const transcript = `[user] 繼續\n[assistant] ${said}\n[result] error (success), 3 turns`
  const { board } = await limitBoard($, on, transcript, [limitItem(1, 'local_open')])
  const shown = await board()
  expect(shown).not.toMatch(words.any)
  expect(shown).toMatch(words.interrupted)
}

for (const [lang, opts] of [['zh', ZH], ['en', { options: { language: 'en' } }]] as const) {
  test(`the model naming a weekly or usage limit, in a turn another error ended, is no usage limit: its answer (${lang})`, opts, async ($, on) => {
    await limitOnlySaid($, on, lang, 'answer')
  })
  test(`the model naming a weekly or usage limit, in a turn another error ended, is no usage limit: the transcript (${lang})`, opts, async ($, on) => {
    await limitOnlySaid($, on, lang, 'transcript')
  })
}

// ── Chinese words that only name a limit, or another limit, are no usage limit (T-38 second QA) ──

/**
 * Last words before `[result] error` that are not a usage limit's message: the model's own words with a limit in
 * them, in Chinese or with an English limit phrase inside a Chinese sentence, and Chinese errors of another limit.
 */
const NOT_USAGE_LIMIT_ZH = [
  // The model's words: an English limit phrase after a Chinese lead.
  '為了避免 usage limit exceeded，我把修改拆小',
  '如果 you have hit your weekly limit 就等重置',
  // The context limit and a rate limit, in Chinese.
  '已達到上下文長度上限，請 /compact',
  '超過速率上限，30 秒後重試',
  // The model's words: a limit of something else.
  '已達到上限的檔案我先跳過',
] as const

test('Chinese words that only name a limit, or another limit, are no usage limit; the usage limit itself still is (T-38)', () => {
  expect(NOT_USAGE_LIMIT_ZH.filter(text => usageLimitOf(text) !== null)).toEqual([])
  // An English limit of something else, in the form a usage limit's message takes.
  expect(usageLimitOf('You have reached the maximum file limit')).toBe(null)
  // The usage limit's own messages, Chinese and English, still are.
  expect(usageLimitOf('已達用量上限，將於 15:00 重置。')?.resets).toBe('15:00')
  expect(usageLimitOf('額度已用完，將於 15:00 恢復')?.resets).toBe('15:00')
  expect(usageLimitOf('已達到使用量上限')).toEqual({ said: '已達到使用量上限', resets: null })
  expect(usageLimitOf(HIT_LIMIT)?.resets).toBe('3pm (Asia/Taipei)')
})

for (const [lang, opts] of [['zh', ZH], ['en', { options: { language: 'en' } }]] as const) {
  for (const said of NOT_USAGE_LIMIT_ZH) {
    test(`"${said}" before an error is no usage limit on the board (${lang})`, opts, async ($, on) => {
      const words = LIMIT_WORDS[lang]
      const transcript = `[user] 繼續\n[assistant] ${said}\n[result] error (success), 3 turns`
      const shown = await (await limitBoard($, on, transcript, [limitItem(1, 'local_open')])).board()
      expect(shown).not.toMatch(words.any)
      expect(shown).toMatch(words.interrupted)
    })
  }
}

test('a mark in a transcript is read right after any line end, CR, U+2028 and U+2029 too, and nowhere else (T-127)', () => {
  for (const said of ['Coupon field added.', '折扣碼欄位加好了。']) {
    for (const end of ['\n', '\r', '\r\n', '\u2028', '\u2029']) {
      const word = parseLastWord(`[user] go on${end}[assistant] An older answer.${end}[user] and the rest?${end}[assistant] ${said}${end}[result] error (success), 2 turns`, '')
      expect([JSON.stringify(end), word.said, word.isError]).toEqual([JSON.stringify(end), said, true])
    }
    // Not at the start of a line, it is part of what was said.
    for (const mid of [' ', '\t', '\u0085', '\u00a0', '\u3000', 'x']) {
      const word = parseLastWord(`[assistant] ${said}${mid}[assistant] is how a line begins.`, '')
      expect(word.said).toContain('[assistant] is how a line begins.')
      expect(word.said.startsWith(said)).toBe(true)
    }
  }
})

test('a turn that ran out of turns is no usage limit, whatever its last words (T-38)', () => {
  const at = new Date(NOW).toISOString()
  const word = parseLastWord(`[user] 繼續\n[assistant] ${HIT_LIMIT}\n[result] error_max_turns (success), 30 turns`, at)
  expect(word.isError).toBeUndefined()
  const idle = { id: 'local_open', title: '商品列表頁', cwd: PROJECT, isRunning: false, lastActivityAt: at, isPinned: false, hasOpenPr: false }
  expect(statusOf(idle, undefined, word, NOW + 60_000)).not.toBe('limit')
})

test('a work item keeps the owners it was handed over from, each once (T-38)', ZH, async ($, on) => {
  const { files, ledger } = await limitBoard($, on, limitTranscript(HIT_LIMIT), [limitItem(1, 'local_open')])
  const former = () => JSON.parse(files.get(PROJECT_FILE)!).ledger[0].formerOwners
  // An update that keeps the owner records none.
  await ledger({ action: 'update', id: 1, note: '進行中' })
  expect(former()).toBeUndefined()
  // A → B: A is recorded.
  await ledger({ action: 'update', id: 1, owner: 'local_ask' })
  expect(former()).toEqual(['local_open'])
  // B → A: B is added, A is not recorded again.
  await ledger({ action: 'update', id: 1, owner: 'local_open' })
  expect(former()).toEqual(['local_open', 'local_ask'])
  // A → B again: A moves to the end, still once.
  await ledger({ action: 'update', id: 1, owner: 'local_ask' })
  expect(former()).toEqual(['local_ask', 'local_open'])
})

// ── E2 (v1.1): with the core (core/), the mod draws the pane and keeps the session list; the core serves the tools ──

const CORE_DIR = 'C:/home/.project-pm'
const CORE_PROJECT_FILE = `${CORE_DIR}/projects/${keyFile(projectKey(PROJECT))}.json`

/** The core's MCP server, as the engine reaches it ($.mcp.call 'project-pm'): `pm claim` and `release` write both copies. */
function coreServer(files: Files, called: string[]): Counts {
  return {
    reads: 0,
    calls: [],
    core: (tool, args) => {
      called.push(`${tool} ${String(args.action ?? '')}`)
      const file = files.get(CORE_PROJECT_FILE) ?? files.get(PROJECT_FILE)
      const project = file ? JSON.parse(file) : { key: projectKey(PROJECT), name: 'Acme 商店後台', path: PROJECT, pmId: null, isDismissed: false, ledger: [], nextId: 1 }
      if (tool === 'pm' && args.action === 'claim') project.pmId = 'local_pm'
      if (tool === 'pm' && args.action === 'release') project.pmId = null
      // As every version of the core says it: who the PM is, which the mod asks before it claims (T-252).
      if (tool === 'pm' && args.action === 'status') return { text: `專案「${PROJECT.split('/').at(-1)}」（${PROJECT}）\nPM：${project.pmId ?? '（沒有）'}\n工作項目：0`, isError: false }
      const text = JSON.stringify({ ...project, schema: 2, revision: (project.revision ?? 0) + 1 })
      files.set(CORE_PROJECT_FILE, text)
      files.set(PROJECT_FILE, text)

      return { text: 'ok', isError: false }
    },
  }
}

test('with the core, the mod registers none of its tools, the core answers them, and /pm claims through it', ZH, async ($, on) => {
  const files: Files = new Map()
  // The core is connected: its `pm` tool is in the session's tool list.
  const tools: string[] = ['pm']
  const called: string[] = []
  mock.clock(on, { now: NOW })
  world(on, 'local_pm', files, [], () => null, tools, [], coreServer(files, called))
  on('tool.call', { tool: 'mcp__project-pm__board' }, () => ({ result: 'the core board' }))
  on('tool.call', { tool: 'mcp__project-pm__ledger' }, () => ({ result: 'the core ledger' }))
  on('tool.call', { tool: 'mcp__project-pm__report' }, () => ({ result: 'the core report' }))
  await $.session.start(START)

  const said = String(((await $.command.run({ command: 'pm', args: '' } as never)) as { text?: unknown }).text)
  expect(said).toBe('這個對話已擔任「Acme 商店後台」的 PM。')
  expect(called).toEqual(['pm status', 'pm claim'])
  expect(JSON.parse(files.get(CORE_PROJECT_FILE)!).pmId).toBe('local_pm')
  // No board, ledger or report of the mod's own beside the core's (3.7).
  expect(tools).toEqual(['pm'])

  // The core answers; the board first gets a fresh round of the desktop app's sessions to read.
  expect(String(((await $.tool.call({ tool: 'mcp__project-pm__board' } as never)) as { result?: unknown }).result)).toBe('the core board')
  expect(files.has(`${DIR}/rounds/local_pm.json`)).toBe(true)
  // A round brings no tools of the mod's back either (ensureTools).
  expect(tools).toEqual(['pm'])
  expect(String(((await $.tool.call({ tool: 'mcp__project-pm__ledger', action: 'list' } as never)) as { result?: unknown }).result)).toBe('the core ledger')
  // The PM's agents still only read the ledger.
  const denied = (await $.tool.call({ tool: 'mcp__project-pm__ledger', action: 'add', text: 'x', agentId: 'a1' } as never)) as { deny?: string }
  expect(denied.deny).toMatch(/^Agent 只能讀 ledger/)

  expect(String(((await $.command.run({ command: 'pm', args: 'off' } as never)) as { text?: unknown }).text)).toMatch(/卸任/)
  expect(called).toEqual(['pm status', 'pm claim', 'pm release'])
  expect(JSON.parse(files.get(CORE_PROJECT_FILE)!).pmId).toBe(null)
})

test("the PM's round, damaged, is written anew by the mod itself for the core to read: by a new process, and by one that has nothing new to write (T-126)", ZH, async ($, on) => {
  const ROUND = `${DIR}/rounds/local_pm.json`
  const files: Files = new Map([[PROJECT_FILE, JSON.stringify({ key: projectKey(PROJECT), name: 'Acme 商店後台', path: PROJECT, pmId: 'local_pm', isDismissed: false, ledger: [], nextId: 1 })], [ROUND, '{"sessions":{"list":[{"id":"local_o']])
  const listed = () => {
    try {
      return (JSON.parse(files.get(ROUND)!) as { sessions: { list: { id: string }[] } }).sessions.list.map(one => one.id)
    } catch {
      return null
    }
  }
  const clock = mock.clock(on, { now: NOW })
  world(on, 'local_pm', files, [], () => null, ['pm'], [], coreServer(files, []))
  await $.session.start(START)
  await clock.advance(2_000)
  const whole = listed()
  expect(whole).toContain('local_open')
  files.set(ROUND, files.get(ROUND)!.slice(0, 40))
  expect(listed()).toBe(null)
  for (let i = 0; i < 10; i++) await clock.advance(31_000)
  expect(listed()).toEqual(whole)
})

test("with the core set up in Claude Code's settings but not connected yet, the mod still registers nothing", ZH, async ($, on) => {
  const files: Files = new Map()
  const tools: string[] = []
  files.set(PROJECT_FILE, JSON.stringify({ key: projectKey(PROJECT), name: 'Acme 商店後台', path: PROJECT, pmId: 'local_pm', isDismissed: false, ledger: [], nextId: 1 }))
  files.set('C:/home/.claude.json', JSON.stringify({ numStartups: 3, mcpServers: { 'project-pm': { command: 'C:\\Users\\dev\\.project-pm\\bin\\project-pm-1.1.0.exe', args: ['mcp'] } } }))
  mock.clock(on, { now: NOW })
  world(on, 'local_pm', files, [], () => null, tools)
  await $.session.start(START)
  await $.prompt.submit({ text: '進度如何？' } as never).catch(() => undefined)
  expect(tools).toEqual([])
})

test('a core that cannot be reached: /pm writes the mod\'s own copy, which the core reads (E1)', ZH, async ($, on) => {
  const files: Files = new Map()
  const tools: string[] = ['pm']
  mock.clock(on, { now: NOW })
  // The core is listed, but its server answers nothing (the world's stand-in without `core`).
  world(on, 'local_pm', files, [], () => null, tools)
  await $.session.start(START)
  const said = String(((await $.command.run({ command: 'pm', args: '' } as never)) as { text?: unknown }).text)
  expect(said).toBe('這個對話已擔任「Acme 商店後台」的 PM。')
  expect(JSON.parse(files.get(PROJECT_FILE)!).pmId).toBe('local_pm')
  expect(files.has(CORE_PROJECT_FILE)).toBe(false)
})

// ── A project file that cannot be read (T-113): never taken for an empty project, never written over ──

/** The call `work`, with the clock moved on until it answers: a file that does not read is looked at again after a wait. */
async function during<T>(clock: { advance: (ms: number) => Promise<unknown> }, work: Promise<T>): Promise<T> {
  let isDone = false
  const end = work.finally(() => {
    isDone = true
  })
  for (let i = 0; i < 100 && !isDone; i++) await clock.advance(50)

  return end
}

const SOUND = JSON.stringify({ key: projectKey(PROJECT), name: 'Acme 商店後台', path: PROJECT, pmId: 'local_ask', isDismissed: false, ledger: [{ id: 1, text: 'Acme coupon field', owner: null, status: 'open', note: '', createdAt: NOW - 600_000, updatedAt: NOW - 600_000 }], nextId: 2 })

/** A world whose project files are `files`, as session local_pm sees it, and what it wrote among them and said. */
function damagedWorld($: any, on: On, files: Files, more: Partial<Counts> = {}, tools: string[] = []) {
  const clock = mock.clock(on, { now: NOW })
  const counts: Counts = { reads: 0, calls: [], writes: [], ...more }
  const toasts: string[] = []
  on('ui.toast', (_$: unknown, e: { text: string }) => {
    toasts.push(e.text)

    return { value: undefined }
  })
  world(on, 'local_pm', files, [], () => null, tools, [], counts)
  const text = (out: unknown) => String((out as { text?: unknown; result?: unknown }).text ?? (out as { result?: unknown }).result ?? '')

  return {
    clock,
    toasts,
    start: () => during(clock, $.session.start(START)),
    pm: async (args = '') => text(await during(clock, $.command.run({ command: 'pm', args } as never))),
    tool: async (name: string, args: object = {}) => text(await during(clock, $.tool.call({ tool: `mcp__project-pm__${name}`, ...args } as never))),
    band: () => $.ui.mount({ plugin: 'project-pm', surface: 'desktop', component: 'AbovePrompt', props: BAND_PROPS } as never),
    pane: () => $.ui.mount({ plugin: 'project-pm', surface: 'desktop', component: 'Pane', requestId: 'project-pm', props: { title: 'PM', isFocused: false, bodyColumns: 44, placement: 'dock', scroll: { offset: 0, bodyRows: 40 } } } as never),
    /** The project files written, of either copy. */
    written: () => counts.writes!.filter(path => path.includes('/projects/')),
    kept: () => [...files.keys()].filter(path => path.includes('.damaged-')),
  }
}

for (const [lang, opts] of [['zh', ZH], ['en', { options: { language: 'en' } }]] as const) {
  for (const [name, bytes] of [['empty', ''], ['cut off', SOUND.slice(0, 120)], ['no project', '[]']] as const) {
    test(`T-113 (${lang}): the only copy ${name}: no button, command or tool writes over it, and each says which file and what to do`, opts, async ($, on) => {
      const files: Files = new Map([[PROJECT_FILE, bytes]])
      const { clock, toasts, start, pm, tool, band, pane, written } = damagedWorld($, on, files)
      await start()
      await clock.advance(2_000)
      const words = lang === 'zh' ? /讀不到「Acme 商店後台」的工作清單：資料檔 (\S+) 壞掉了.*備份/ : /The work list of "Acme 商店後台" cannot be read: its data file (.+?) is damaged.*backup/
      const ui = await band()
      const said = async (where: { findAll: (q: object) => Promise<{ props: unknown; text?: string }[]> }) => JSON.stringify(await where.findAll({ type: 'Text' }))
      expect(await said(ui)).toContain(keyFile(projectKey(PROJECT)))
      for (const key of ['pm:start', 'pm:here', 'pm:no']) expect(await ui.find({ key })).toBeUndefined()
      expect(await pm()).toMatch(words)
      for (const args of [{ action: 'add', text: 'x' }, { action: 'list' }, { action: 'update', id: 1, status: 'done' }]) expect(await tool('ledger', args)).toMatch(words)
      expect(await tool('board')).toMatch(words)
      const open = await pane()
      expect(await said(open)).toContain(keyFile(projectKey(PROJECT)))
      expect(await open.find({ key: 'claim' })).toBeUndefined()
      await open.unmount()
      expect(await tool('report', { status: 'done', summary: 'x' })).toMatch(words)
      await ui.press({ key: 'pm:hide' })
      expect(await ui.find({ key: 'pm:hide' })).toBeUndefined()
      expect(written()).toEqual([])
      expect(files.get(PROJECT_FILE)).toBe(bytes)
      expect(toasts).toEqual([])
      await ui.unmount()

      // The backup is back in its place: read within a poll, with nothing to press.
      files.set(PROJECT_FILE, SOUND)
      await clock.advance(31_000)
      expect(await tool('board')).toContain('Acme coupon field')
      const after = await band()
      expect(await after.find({ key: 'pm:hide' })).toBeUndefined()
      await after.unmount()
    })
  }

  test(`T-113 (${lang}): a damaged copy of the mod's beside a sound one of the core's is kept before it is written over, and the board and the pane say so`, opts, async ($, on) => {
    const bytes = SOUND.slice(0, 90)
    const files: Files = new Map([[PROJECT_FILE, bytes], [CORE_PROJECT_FILE, SOUND.replace('local_ask', 'local_pm')]])
    const { clock, start, tool, pane, kept } = damagedWorld($, on, files)
    await start()
    await clock.advance(2_000)
    expect(await tool('board')).toMatch(lang === 'zh' ? /\[資料檔壞過\] 桌面版的那一份資料檔 .*還在原位/ : /\[data file was damaged\] The desktop app's copy .*still in its place/)
    expect(kept()).toEqual([])
    expect(await tool('ledger', { action: 'add', text: 'Acme order emails' })).toContain('Acme order emails')
    expect(kept().length).toBe(1)
    expect(kept()[0]!.startsWith(`${PROJECT_FILE}.damaged-`)).toBe(true)
    expect(kept()[0]!).toMatch(/\.json\.damaged-\d+-[0-9a-f]{6}$/)
    expect(files.get(kept()[0]!)).toBe(bytes)
    expect(JSON.parse(files.get(PROJECT_FILE)!).ledger.map((i: { text: string }) => i.text)).toEqual(['Acme coupon field', 'Acme order emails'])
    const board = await tool('board')
    expect(board).toMatch(lang === 'zh' ? /壞掉的檔案沒有刪除，保留在 / : /The damaged file was not deleted: it is kept at /)
    expect(board).toContain(kept()[0]!.split('/').pop()!)
    const open = await pane()
    expect(JSON.stringify(await open.findAll({ type: 'Text' }))).toContain(kept()[0]!.split('/').pop()!)
    await open.unmount()
  })

  test(`T-113 (${lang}): a project file that cannot be opened right now stops every write, and is read once it can be`, opts, async ($, on) => {
    const files: Files = new Map([[PROJECT_FILE, SOUND]])
    let isShut = true
    const { clock, toasts, start, pm, tool, band, written } = damagedWorld($, on, files, {
      read: e => {
        if (isShut && norm(e.path) === PROJECT_FILE) throw new Error('EBUSY: resource busy')

        return undefined
      },
    })
    await start()
    await clock.advance(2_000)
    const words = lang === 'zh' ? /現在打不開「Acme 商店後台」的資料檔 .*這次什麼都沒有改/ : /The data file of "Acme 商店後台", .*cannot be opened right now \(.*nothing was changed/
    expect(await pm()).toMatch(words)
    expect(await tool('ledger', { action: 'add', text: 'x' })).toMatch(words)
    const ui = await band()
    expect(await ui.find({ key: 'pm:here' })).toBeUndefined()
    expect(await ui.find({ key: 'pm:hide' })).toBeDefined()
    isShut = false
    await during(clock, clock.advance(31_000))
    // It has a PM: nothing is left to say or to offer.
    expect(await ui.find({ key: 'pm:hide' })).toBeUndefined()
    expect(await ui.find({ key: 'pm:here' })).toBeUndefined()
    expect(written()).toEqual([])
    expect(toasts).toEqual([])
    expect(files.get(PROJECT_FILE)).toBe(SOUND)
    await ui.unmount()
  })
}

for (const key of ['pm:no', 'pm:here', 'pm:start']) {
  test(`T-113: a button pressed before the damage was seen writes nothing and says why (${key})`, ZH, async ($, on) => {
    const files: Files = new Map([[PROJECT_FILE, SOUND.replace('"local_ask"', 'null')]])
    const { clock, toasts, start, band, written } = damagedWorld($, on, files)
    await start()
    const ui = await band()
    expect(await ui.find({ key })).toBeDefined()
    files.set(PROJECT_FILE, '')
    await during(clock, ui.press({ key }))
    expect(toasts.length).toBe(1)
    expect(toasts[0]).toMatch(/讀不到「Acme 商店後台」的工作清單/)
    expect(files.get(PROJECT_FILE)).toBe('')
    expect(written()).toEqual([])
    expect(await ui.find({ key: 'pm:hide' })).toBeDefined()
    await ui.unmount()
  })
}

test('T-113: a core that refuses the claim is answered with its own words, and the mod writes no copy of its own', ZH, async ($, on) => {
  const files: Files = new Map()
  const refusal = '讀不到「Acme 商店後台」的工作清單：核心說的原因。'
  const { start, pm, band, toasts } = damagedWorld($, on, files, { core: () => ({ text: refusal, isError: true }) }, ['pm'])
  await start()
  expect(await pm()).toBe(refusal)
  expect([...files.keys()].filter(path => path.includes('/projects/'))).toEqual([])
  const ui = await band()
  if (await ui.find({ key: 'pm:here' })) {
    await ui.press({ key: 'pm:here' })
    expect(toasts).toEqual([refusal])
  }
  expect([...files.keys()].filter(path => path.includes('/projects/'))).toEqual([])
  await ui.unmount()
})

test('T-113: a file read in the middle of a write is looked at again, and raises no alarm', ZH, async ($, on) => {
  const whole = SOUND.replace('local_ask', 'local_pm')
  const files: Files = new Map([[PROJECT_FILE, whole]])
  const { clock, start, tool, band, kept } = damagedWorld($, on, files)
  /** What `work` answers when the file is empty as it starts, cut off a moment later, and whole after 150 ms. */
  const midWrite = async <T>(work: () => Promise<T>): Promise<T> => {
    files.set(PROJECT_FILE, '')
    const end = work()
    await clock.advance(60)
    files.set(PROJECT_FILE, whole.slice(0, 60))
    await clock.advance(90)
    files.set(PROJECT_FILE, whole)

    return during(clock, end)
  }
  await start()
  await clock.advance(2_000)
  const alarm = /資料檔壞過|讀不到|打不開/
  expect(await midWrite(() => tool('board'))).not.toMatch(alarm)
  const ui = await band()
  expect(await ui.find({ key: 'pm:hide' })).toBeUndefined()
  expect(await ui.find({ key: 'pm:here' })).toBeUndefined()
  await ui.unmount()
  expect(await midWrite(() => tool('ledger', { action: 'add', text: 'Acme order emails' }))).toContain('Acme order emails')
  expect(JSON.parse(files.get(PROJECT_FILE)!).ledger.length).toBe(2)
  expect(kept()).toEqual([])
  expect(await tool('board')).not.toMatch(alarm)
})

test('the ledger as both copies hold it, merged as the core merges them; a report made through the core shows', ZH, async ($, on) => {
  const files: Files = new Map()
  const item = (id: number, text: string, updatedAt: number, extra: object = {}) => ({ id, text, owner: null, status: 'open', note: '', createdAt: NOW - 7_200_000, updatedAt, ...extra })
  // The mod's copy (v1.0 wrote it), and the core's: item 1 changed later by the core, item 2 added there alone.
  files.set(PROJECT_FILE, JSON.stringify({ key: projectKey(PROJECT), name: 'Acme 商店後台', path: PROJECT, pmId: 'local_pm', isDismissed: false, ledger: [item(1, '舊的說法', NOW - 3_600_000)], nextId: 2 }))
  files.set(CORE_PROJECT_FILE, JSON.stringify({ key: projectKey(PROJECT), name: 'Acme 商店後台', path: PROJECT, pmId: 'local_pm', isDismissed: false, schema: 2, revision: 4, nextId: 3, ledger: [item(1, '列表頁加匯出 CSV', NOW - 600_000, { uid: 'u-1', rev: 2 }), item(2, '修正稅金進位', NOW - 300_000, { uid: 'u-2', rev: 1 })] }))
  files.set(`${DIR}/sessions/local_ask.json`, JSON.stringify(track('local_ask', { lastAnswer: '在想要不要一起發。', reportAt: NOW - 900_000 })))
  files.set(`${CORE_DIR}/actors/local_ask.json`, JSON.stringify({ id: 'local_ask', tool: 'claude-code', title: '', cwd: PROJECT, lastSeenAt: NOW - 60_000, report: { status: 'waiting_user', summary: '要一起發 2.3.1 嗎？' }, reportAt: NOW - 60_000 }))
  mock.clock(on, { now: NOW })
  world(on, 'local_pm', files)
  await $.session.start(START)
  const text = String(((await $.tool.call({ tool: 'mcp__project-pm__board', full: true } as never)) as { result?: unknown }).result)
  expect(text).toMatch(/T-01 \(id 1\) \[open\] 列表頁加匯出 CSV/)
  expect(text).toMatch(/T-02 \(id 2\) \[open\] 修正稅金進位/)
  expect(text).not.toMatch(/舊的說法/)
  expect(text).toMatch(/\[待回覆\] 「移除舊版優惠欄位」\(local_ask\)[^\n]*要一起發 2\.3\.1 嗎？/)
})

// ── T-42: the open items at a glance add up, each under the one kind it most needs ──

const T42_ITEM = (id: number, owner: string | null, qa?: 'pass' | 'fail' | 'skipped') => ({
  id,
  text: `項目 ${id}`,
  owner,
  status: 'open' as const,
  note: '',
  createdAt: NOW - 7_200_000,
  updatedAt: NOW - 7_200_000,
  ...(qa ? { qa: { result: qa, by: 'agent:q1', at: NOW - 3_600_000, note: 'x', commit: '3fa1c2e' } } : {}),
})

test('the open items by kind: one kind each, so the counts add up to the open ones', () => {
  setLang('zh-TW')
  const of = (item: ReturnType<typeof T42_ITEM>, isDelivered: boolean) => ({ item, qa: qaShown(item, isDelivered) })
  // Two things at once (no owner, and a failed verdict): counted once, under the failed QA.
  const mixed = openBreakdown([of(T42_ITEM(1, 'local_a', 'fail'), true), of(T42_ITEM(2, 'local_b'), true), of(T42_ITEM(3, null), false), of(T42_ITEM(4, null, 'fail'), false), of(T42_ITEM(5, 'local_c'), false)])
  expect(mixed.text).toBe('5 項進行中：2 項 QA 不通過・1 項待 QA・1 項未指派・1 項正常')
  expect(mixed.parts.reduce((n, p) => n + p.n, 0)).toBe(mixed.total)
  // All on track.
  expect(openBreakdown([of(T42_ITEM(1, 'local_a'), false), of(T42_ITEM(2, 'local_b', 'pass'), true)]).text).toBe('2 項進行中：2 項正常')
  // None on track.
  const bad = openBreakdown([of(T42_ITEM(1, 'local_a', 'fail'), true), of(T42_ITEM(2, 'local_b'), true), of(T42_ITEM(3, null), false)])
  expect(bad.text).toBe('3 項進行中：1 項 QA 不通過・1 項待 QA・1 項未指派')
  expect(bad.parts.map(p => p.kind)).toEqual(['qaFailed', 'qaAwaiting', 'unassigned'])
  // Closed and dropped items are not open.
  expect(openBreakdown([of({ ...T42_ITEM(1, null), status: 'done' } as never, false)]).total).toBe(0)
  setLang('en')
  expect(mixed.parts.length).toBe(4)
  expect(openBreakdown([of(T42_ITEM(1, 'local_a', 'fail'), true), of(T42_ITEM(2, 'local_b'), true), of(T42_ITEM(3, null), false), of(T42_ITEM(5, 'local_c'), false)]).text).toBe('4 open: 1 failed QA · 1 awaiting QA · 1 unassigned · 1 on track')
})

for (const lang of ['zh-TW', 'en'] as const) {
  test(`the pane and the board say the same of the open items, and it adds up (${lang})`, { options: { language: lang } }, async ($, on) => {
    const files: Files = new Map()
    // Owned by a session no longer listed (it has delivered), or by one running now, or by nobody.
    const ledger = [T42_ITEM(1, 'local_gone', 'fail'), T42_ITEM(2, 'local_gone'), T42_ITEM(3, null), T42_ITEM(4, null, 'fail'), T42_ITEM(5, 'local_run')]
    files.set(PROJECT_FILE, JSON.stringify({ key: projectKey(PROJECT), name: 'Acme 商店後台', path: PROJECT, pmId: 'local_pm', isDismissed: false, ledger, nextId: 6 }))
    const clock = mock.clock(on, { now: NOW })
    world(on, 'local_pm', files)
    await $.session.start(START)
    await clock.advance(1000)
    const expected = lang === 'zh-TW' ? '5 項進行中：2 項 QA 不通過・1 項待 QA・1 項未指派・1 項正常' : '5 open: 2 failed QA · 1 awaiting QA · 1 unassigned · 1 on track'
    const text = String(((await $.tool.call({ tool: 'mcp__project-pm__board' } as never)) as { result?: unknown }).result)
    expect(text).toContain(`\n${expected}\n`)
    const ui = await $.ui.mount({
      plugin: 'project-pm',
      surface: 'desktop',
      component: 'Pane',
      requestId: 'project-pm',
      props: { title: 'PM', isFocused: false, bodyColumns: 44, placement: 'dock', scroll: { offset: 0, bodyRows: 80 } },
    } as never)
    // Each item is there once, and its row says what the board counts it as (T-179: the counts themselves are gone).
    const { rows } = await wholeBoard(ui)
    const [failed, awaiting, nobody] = lang === 'zh-TW' ? ['QA 不通過', '待 QA', '尚未指派'] : ['QA failed', 'awaiting QA', 'Unassigned']
    expect([1, 2, 3, 4, 5].map(id => howMany(rows, `T-0${id}　`))).toEqual([1, 1, 1, 1, 1])
    const kindOf = (row: string) => (row.includes(failed!) ? 'failed' : row.includes(awaiting!) ? 'awaiting' : row.includes(nobody!) ? 'unassigned' : 'on track')
    expect(rows.map(kindOf).sort()).toEqual(['awaiting', 'failed', 'failed', 'on track', 'unassigned'])
    await ui.unmount()
  })
}

// ── T-59: work already closed is not waiting on you, on the pane and the board alike ──

test('when a session counts as closed: by close times, never by edits, and never on a hand-over alone (T-59 QA)', () => {
  const item = (id: number, extra: object) => ({ id, text: `項目 ${id}`, owner: 'local_a', status: 'done', note: '', createdAt: NOW - 9_000_000, updatedAt: NOW - 60_000, closedAt: NOW - 600_000, ...extra })
  const asked = (summary: string) => track('local_a', { report: { status: 'waiting_user', summary }, reportAt: NOW - 1_200_000 }) as never
  // The close's own time, not the latest edit.
  expect(closedAt('local_a', asked('要保留嗎？'), [item(1, {})] as never)).toBe(NOW - 600_000)
  // Closed before closings kept their time: unknown.
  expect(closedAt('local_a', asked('要保留嗎？'), [item(1, { closedAt: undefined })] as never)).toBeUndefined()
  // A code its own project's ledger lacks: unknown.
  expect(closedAt('local_a', asked('T-01 好了，接著做 T-61 嗎？'), [item(1, {})] as never)).toBeUndefined()
  // Handed over from it, closed since, and nothing else ties to it: unknown.
  expect(closedAt('local_a', asked('要保留嗎？'), [item(2, { owner: 'agent:z8', formerOwners: ['local_a'] })] as never)).toBeUndefined()
  // Named by its report too: closed.
  expect(closedAt('local_a', asked('T-02 要保留嗎？'), [item(2, { owner: 'agent:z8', formerOwners: ['local_a'] })] as never)).toBe(NOW - 600_000)
  // Reopened, or closed again: the close time follows.
  const was = { status: 'done' as const, closedAt: NOW - 600_000 }
  expect(closeTimeOf(was, 'done', NOW)).toBe(NOW - 600_000)
  expect(closeTimeOf(was, 'dropped', NOW)).toBe(NOW)
  expect(closeTimeOf(was, 'open', NOW)).toBeUndefined()
  expect(closeTimeOf({ status: 'open' }, 'done', NOW)).toBe(NOW)
})

for (const lang of ['zh-TW', 'en'] as const) {
  test(`a session whose work items were closed after its last report leaves the figures, on the pane and the board alike (${lang})`, { options: { language: lang } }, async ($, on) => {
    const files: Files = new Map()
    const item = (id: number, owner: string, status: string, updatedAt: number) => ({ id, text: `項目 ${id}`, owner, status, note: '', createdAt: NOW - 7_200_000, updatedAt, ...(status === 'open' ? {} : { closedAt: updatedAt }) })
    // local_ask asked, then its item was closed (by another session, an agent or the person); local_open still asks about an open one.
    const ledger = [item(1, 'local_ask', 'done', NOW - 60_000), item(2, 'local_open', 'open', NOW - 3_600_000)]
    files.set(PROJECT_FILE, JSON.stringify({ key: projectKey(PROJECT), name: 'Acme 商店後台', path: PROJECT, pmId: 'local_pm', isDismissed: false, ledger, nextId: 3 }))
    files.set(`${DIR}/sessions/local_ask.json`, JSON.stringify(track('local_ask', { report: { status: 'waiting_user', summary: 'T-01：舊欄位要保留唯讀還是刪掉？' }, reportAt: NOW - 600_000 })))
    files.set(`${DIR}/sessions/local_open.json`, JSON.stringify(track('local_open', { ask: '列表頁要不要加匯出？' })))
    const clock = mock.clock(on, { now: NOW })
    world(on, 'local_pm', files)
    await $.session.start(START)
    await clock.advance(1000)
    const text = String(((await $.tool.call({ tool: 'mcp__project-pm__board' } as never)) as { result?: unknown }).result)
    const asking = lang === 'zh-TW' ? /｜待回覆 1｜/ : /\| Waiting on you 1 \|/
    expect(text).toMatch(asking)
    // The board's own words: t() here speaks the test module's language, not the plugin's option.
    const [from, to] = lang === 'zh-TW' ? ['## 需要處理', '## 工作項目'] : ['## Needs attention', '## Work items']
    const attention = text.slice(text.indexOf(from), text.indexOf(to))
    expect(attention).not.toContain('移除舊版優惠欄位')
    expect(attention).toContain('商品列表頁')
    const ui = await $.ui.mount({
      plugin: 'project-pm',
      surface: 'desktop',
      component: 'Pane',
      requestId: 'project-pm',
      props: { title: 'PM', isFocused: false, bodyColumns: 44, placement: 'dock', scroll: { offset: 0, bodyRows: 80 } },
    } as never)
    // Folded with the ended sessions on the pane, as the board leaves it out of its figures; the other is what needs you.
    expect(await ui.find({ key: 'ask:local_ask' })).toBeUndefined()
    expect(await ui.find({ key: 'ask:local_open' })).toBeDefined()
    await ui.press({ key: 'fold:others' })
    expect(await ui.find({ key: 'ended:local_ask' })).toBeDefined()
    await ui.unmount()
  })

  test(`a session that owns open work in another project still waits on you, on the pane and the board alike (T-59 QA, ${lang})`, { options: { language: lang } }, async ($, on) => {
    const files: Files = new Map()
    // Its item here was closed after it asked; it still owns an open one in the weather app's project.
    const here = { id: 1, text: '項目 1', owner: 'local_ask', status: 'done', note: '', createdAt: NOW - 7_200_000, updatedAt: NOW - 60_000, closedAt: NOW - 60_000 }
    files.set(PROJECT_FILE, JSON.stringify({ key: projectKey(PROJECT), name: 'Acme 商店後台', path: PROJECT, pmId: 'local_pm', isDismissed: false, ledger: [here], nextId: 2 }))
    const weather = SESSIONS.find(one => one.sessionId === 'local_other')!.cwd
    const there = { id: 3, text: '共用價格函式', owner: 'local_ask', status: 'open', note: '', createdAt: NOW - 7_200_000, updatedAt: NOW - 3_600_000 }
    files.set(`${DIR}/projects/${keyFile(projectKey(weather))}.json`, JSON.stringify({ key: projectKey(weather), name: 'Weather app', path: weather, pmId: null, isDismissed: false, ledger: [there], nextId: 4 }))
    files.set(`${DIR}/sessions/local_ask.json`, JSON.stringify(track('local_ask', { report: { status: 'waiting_user', summary: '共用價格函式要無條件進位還是捨去？' }, reportAt: NOW - 600_000 })))
    const clock = mock.clock(on, { now: NOW })
    world(on, 'local_pm', files)
    await $.session.start(START)
    await clock.advance(1000)
    const text = String(((await $.tool.call({ tool: 'mcp__project-pm__board' } as never)) as { result?: unknown }).result)
    expect(text).toMatch(lang === 'zh-TW' ? /｜待回覆 1｜/ : /\| Waiting on you 1 \|/)
    const ui = await $.ui.mount({
      plugin: 'project-pm',
      surface: 'desktop',
      component: 'Pane',
      requestId: 'project-pm',
      props: { title: 'PM', isFocused: false, bodyColumns: 44, placement: 'dock', scroll: { offset: 0, bodyRows: 80 } },
    } as never)
    expect(await ui.find({ key: 'ask:local_ask' })).toBeDefined()
    await ui.unmount()
  })

  test(`the ledger keeps when an item was closed: set on done or dropped, kept through edits, gone on reopening (T-59 QA, ${lang})`, { options: { language: lang } }, async ($, on) => {
    const files: Files = new Map()
    files.set(PROJECT_FILE, JSON.stringify({ key: projectKey(PROJECT), name: 'Acme 商店後台', path: PROJECT, pmId: 'local_pm', isDismissed: false, ledger: [], nextId: 1 }))
    const clock = mock.clock(on, { now: NOW })
    world(on, 'local_pm', files)
    await $.session.start(START)
    await clock.advance(1000)
    const ledger = (input: object) => $.tool.call({ tool: 'mcp__project-pm__ledger', ...input } as never)
    const closedAt = () => (JSON.parse(files.get(PROJECT_FILE)!) as { ledger: { id: number; closedAt?: number }[] }).ledger.find(i => i.id === 1)?.closedAt
    await ledger({ action: 'add', text: '列表頁加匯出 CSV' })
    expect(closedAt()).toBeUndefined()
    await ledger({ action: 'update', id: 1, status: 'done', qa: 'pass', qa_by: 'user' })
    const first = closedAt()
    expect(typeof first).toBe('number')
    await clock.advance(60_000)
    await ledger({ action: 'update', id: 1, note: '之後補的備註' })
    expect(closedAt()).toBe(first)
    await ledger({ action: 'update', id: 1, status: 'dropped' })
    expect(closedAt()).toBeGreaterThan(first!)
    await ledger({ action: 'update', id: 1, status: 'open' })
    expect(closedAt()).toBeUndefined()
  })

  test(`a hand-over whose new session was started, or whose work items are done, is not one to start (${lang})`, () => {
    const was = getLang()
    setLang(lang)
    try {
      const handoff = (title: string) => ({ title, prompt: `交接：筆記在 C:/notes/${title}.md，照筆記繼續。`, at: NOW - 7_200_000 })
      const pm = { ...track('local_pm', { title: 'PM' }), pendingHandoffs: [handoff('優惠清理第二輪'), handoff('T-08 搜尋篩選第二輪'), handoff('T-09 發票第二輪'), handoff('價格規則第二輪')] }
      const session = (id: string, title: string, minutesAgo: number) => ({ id, title, cwd: PROJECT, isRunning: false, lastActivityAt: new Date(NOW - minutesAgo * 60_000).toISOString(), isPinned: false, hasOpenPr: false })
      // Started since (an hour ago, after the hand-over); one of the same title that has done nothing since does not count.
      const started = session('local_coupon2', '優惠清理第二輪', 60)
      const before = session('local_rules_old', '價格規則第二輪', 300)
      const item = (id: number, status: string, updatedAt: number) => ({ id, text: `項目 ${id}`, owner: 'agent:z8', status, note: '', createdAt: NOW - 9_000_000, updatedAt, ...(status === 'open' ? {} : { closedAt: updatedAt }) })
      const text = boardText({
        project: { name: 'Acme 商店後台', path: PROJECT },
        sessions: [started, before],
        tracks: { local_pm: pm as never },
        words: {},
        ledger: [item(8, 'done', NOW - 3_600_000), item(9, 'open', NOW - 3_600_000)] as never,
        now: NOW,
        isIncludingDone: false,
        pmId: 'local_pm',
      })
      const pending = (title: string) => t('board.attention.handoffPending', { title })
      expect(text).not.toContain(pending('優惠清理第二輪'))
      expect(text).not.toContain(pending('T-08 搜尋篩選第二輪'))
      expect(text).toContain(pending('T-09 發票第二輪'))
      expect(text).toContain(pending('價格規則第二輪'))
    } finally {
      setLang(was)
    }
  })

  test(`a hand-over is not started by the session it comes from, nor done by an item closed before it and edited since (T-59 QA, ${lang})`, () => {
    const was = getLang()
    setLang(lang)
    try {
      const at = NOW - 7_200_000
      // The brief names the session it comes from, which kept working on its notes after the hand-over was held.
      const own = { title: '報表搬家第二輪', prompt: `${handoverMarker('local_reports')} 交接：筆記在 C:/notes/reports.md。`, at }
      // T-10 was closed before the hand-over, its note edited after it.
      const edited = { title: 'T-10 匯出格式第二輪', prompt: '交接：筆記在 C:/notes/export.md。', at }
      const pm = { ...track('local_pm', { title: 'PM' }), pendingHandoffs: [own, edited] }
      const from = { id: 'local_reports', title: '報表搬家第二輪', cwd: PROJECT, isRunning: false, lastActivityAt: new Date(NOW - 30 * 60_000).toISOString(), isPinned: false, hasOpenPr: false }
      const item = { id: 10, text: '項目 10', owner: 'agent:z8', status: 'done', note: '後來補的備註', createdAt: NOW - 9_000_000, updatedAt: NOW - 60_000, closedAt: at - 60_000 }
      const text = boardText({ project: { name: 'Acme 商店後台', path: PROJECT }, sessions: [from], tracks: { local_pm: pm as never }, words: {}, ledger: [item] as never, now: NOW, isIncludingDone: false, pmId: 'local_pm' })
      expect(text).toContain(t('board.attention.handoffPending', { title: '報表搬家第二輪' }))
      expect(text).toContain(t('board.attention.handoffPending', { title: 'T-10 匯出格式第二輪' }))
    } finally {
      setLang(was)
    }
  })
}

// ── T-43: a session people read by name; its id only on the model's board ──

test('an untitled session is named by its instruction on the pane and the board, the board keeping its id for the model', ZH, async ($, on) => {
  const files: Files = new Map()
  files.set(PROJECT_FILE, JSON.stringify({ key: projectKey(PROJECT), name: 'Acme 商店後台', path: PROJECT, pmId: 'local_pm', isDismissed: false, ledger: [], nextId: 1 }))
  // A session the desktop app has not named yet (it names one after its first turn), stopped with a step left.
  const sessions = [...SESSIONS, { sessionId: 'local_new', title: '', cwd: PROJECT, isArchived: false, isRunning: false, lastActivityAt: '2026-10-17T11:55:00.000Z' }]
  files.set(`${DIR}/sessions/local_new.json`, JSON.stringify(track('local_new', { title: '', lastPrompt: '列表頁加匯出 CSV，欄位照報表順序', plan: [{ content: '加按鈕', status: 'pending' }] })))
  mock.clock(on, { now: NOW })
  world(on, 'local_pm', files, [], () => null, [], [], { reads: 0, calls: [], sessions })
  await $.session.start(START)
  const text = String(((await $.tool.call({ tool: 'mcp__project-pm__board' } as never)) as { result?: unknown }).result)
  expect(text).toMatch(/「列表頁加匯出 CSV，欄位照報表順序」\(local_new\)/)
  expect(text).not.toMatch(/（未命名）/)
  const ui = await $.ui.mount({
    plugin: 'project-pm',
    surface: 'desktop',
    component: 'Pane',
    requestId: 'project-pm',
    props: { title: 'PM', isFocused: false, bodyColumns: 44, placement: 'dock', scroll: { offset: 0, bodyRows: 80 } },
  } as never)
  const { texts, all } = await wholeBoard(ui)
  expect(texts).toContain('列表頁加匯出 CSV，欄位照報表順序')
  expect(all).not.toContain('（未命名）')
  await ui.unmount()
})

// ── T-45: the pane's "Open in browser" button ──

const CORE_EXE = 'C:\\home\\.project-pm\\bin\\project-pm-1.1.0.exe'
const TOKEN = 'acmeDemoKey_0123456789abcdefABCDEF'
const MCP_TOKEN = 'acmeProgramsKey_0123456789abcdefABCDEF'
const PANE_PROPS = { title: 'PM', isFocused: false, bodyColumns: 44, placement: 'dock', scroll: { offset: 0, bodyRows: 60 } }

/** The pane with the core in one of the button's three cases: what ran, what was fetched, and what was logged. */
async function webButton($: Parameters<TestBody>[0], on: On, kind: 'running' | 'older' | 'stopped' | 'none', server: 'answers' | 'gone' = 'answers', broken?: { alias: string | null }) {
  const files: Files = new Map()
  files.set(PROJECT_FILE, JSON.stringify({ key: projectKey(PROJECT), name: 'Acme', path: PROJECT, pmId: 'local_pm', isDismissed: false, ledger: [], nextId: 1 }))
  if (kind !== 'none') {
    files.set('C:/home/.claude.json', JSON.stringify({ mcpServers: { 'project-pm': { type: 'stdio', command: CORE_EXE, args: ['mcp'] } } }))
    files.set(CORE_EXE.replace(/\\/g, '/'), 'MZ')
  }
  // A server of this version keeps the programs' own key beside the page's (T-114); an older one has one key for all.
  if (kind === 'running' || kind === 'older') files.set('C:/home/.project-pm/server.json', JSON.stringify({ port: 47130, token: TOKEN, pid: 4242, ...(kind === 'running' ? { mcpToken: MCP_TOKEN } : {}) }))
  const ran: { argv: readonly string[]; cwd: string | undefined }[] = []
  const fetched: { url: string; auth: string | undefined }[] = []
  const logs: string[] = []
  const toasts: string[] = []
  on('ui.toast', ($, e) => {
    toasts.push(e.text)

    return { value: undefined }
  })
  on('http.fetch', ($, e) => {
    fetched.push({ url: e.url, auth: e.init?.headers?.Authorization })
    if (server === 'gone') throw new Error('ECONNREFUSED')

    return { value: { status: 200, ok: true, headers: {}, text: '{"projects":[]}' } }
  })
  on('ui.log', ($, e) => {
    logs.push(JSON.stringify(e))

    return { value: undefined }
  })
  const clock = mock.clock(on, { now: NOW })
  const host: Host = (argv, cwd) => {
    ran.push({ argv, cwd })

    if (broken && argv[0] === 'git' && argv.at(-1) === 'alias.pm') return broken.alias === null ? { exitCode: 1, stdout: '' } : { exitCode: 0, stdout: `${broken.alias}\n` }

    return argv[0] === 'git' || argv[0] === 'gh' ? null : broken ? { exitCode: 1, stdout: '' } : { exitCode: 0, stdout: `http://127.0.0.1:47130/#t=${TOKEN}` }
  }
  world(on, 'local_pm', files, [], host, [], [], { reads: 0, calls: [], env: { SystemRoot: 'C:\\Windows' } })
  await $.session.start(START)
  await clock.advance(400)
  const ui = await $.ui.mount({ plugin: 'project-pm', surface: 'desktop', component: 'Pane', requestId: 'project-pm', props: PANE_PROPS } as never)
  await ui.press({ key: 'tab:settings' })
  expect(await ui.find({ key: 'web:open' })).toBeDefined()
  await ui.press({ key: 'web:open' })
  const opened = ran.filter(r => r.argv[0] !== 'git' && r.argv[0] !== 'gh')

  return { ui, opened, fetched, logs, toasts }
}

for (const lang of ['zh-TW', 'en'] as const) {
  const words =
    lang === 'en'
      ? { opened: 'Opened the web board in your browser.', started: 'Started the web board and opened it in your browser.', help: 'The web board needs Project PM set up first', first: 'Set up Project PM first: press Set up on the board’s Settings page.' }
      : { opened: '已在瀏覽器打開網頁看板。', started: '已啟動網頁看板，並在瀏覽器打開。', help: '網頁看板要先設定 Project PM', first: '要先設定 Project PM：到看板的「設定」頁按「設定」。' }
  const options = { options: { language: lang } } as const

  test(`T-45 (${lang}): installed and running, the button opens the board at the address server.json keeps`, options, async ($, on) => {
    const { ui, opened, fetched, logs } = await webButton($, on, 'running')
    // The server was asked with its key, in the header, before the address was used.
    expect(fetched).toEqual([{ url: 'http://127.0.0.1:47130/api/projects', auth: `Bearer ${TOKEN}` }])
    expect(opened).toEqual([
      { argv: ['C:\\Windows\\System32\\rundll32.exe', 'url.dll,FileProtocolHandler', `http://127.0.0.1:47130/#t=${TOKEN}&p=${encodeURIComponent(projectKey(PROJECT))}`], cwd: PROJECT },
    ])
    expect(await ui.find({ type: 'Text', text: words.opened })).toBeDefined()
    // The key goes to the browser alone: never into the pane or a log.
    expect(await ui.find({ type: 'Text', text: new RegExp(TOKEN) })).toBeUndefined()
    expect(logs.join('\n')).not.toContain(TOKEN)
    await ui.unmount()
  })

  test(`T-114 C (${lang}): the button never gives the programs' key away; a server an earlier version left running is replaced by the core's own open`, options, async ($, on) => {
    const { ui, opened, fetched, logs } = await webButton($, on, 'older')
    expect(fetched).toEqual([])
    expect(opened).toEqual([{ argv: [CORE_EXE, 'open'], cwd: PROJECT }])
    expect(await ui.find({ type: 'Text', text: words.started })).toBeDefined()
    expect(logs.join('\n')).not.toContain(TOKEN)
    await ui.unmount()
    // This version's: only the page's key is ever read out of the file.
    expect(boardAddressOf({ port: 47130, token: TOKEN, mcpToken: MCP_TOKEN }, null)?.url).toBe(`http://127.0.0.1:47130/#t=${TOKEN}`)
    expect(JSON.stringify(boardAddressOf({ port: 47130, token: TOKEN, mcpToken: MCP_TOKEN }, null))).not.toContain(MCP_TOKEN)
  })

  test(`T-45 (${lang}): installed but not running, the button starts the core's own open by its full path`, options, async ($, on) => {
    const { ui, opened, fetched, logs } = await webButton($, on, 'stopped')
    expect(fetched).toEqual([])
    expect(opened).toEqual([{ argv: [CORE_EXE, 'open'], cwd: PROJECT }])
    expect(await ui.find({ type: 'Text', text: words.started })).toBeDefined()
    // What the core printed (the address with its key) is never read into the pane.
    expect(await ui.find({ type: 'Text', text: new RegExp(TOKEN) })).toBeUndefined()
    expect(logs.join('\n')).not.toContain(TOKEN)
    await ui.unmount()
  })

  test(`T-45 (${lang}): a server.json left by a server that stopped is the not-running case`, options, async ($, on) => {
    const { ui, opened, fetched } = await webButton($, on, 'running', 'gone')
    expect(fetched.length).toBe(1)
    expect(opened).toEqual([{ argv: [CORE_EXE, 'open'], cwd: PROJECT }])
    expect(await ui.find({ type: 'Text', text: words.started })).toBeDefined()
    await ui.unmount()
  })

  for (const [what, alias] of [['Project PM’s own', '!"C:/home/.project-pm/bin/project-pm-1.1.0.exe"'], ['the person’s own', '!acme-tool'], ['not there', null]] as const)
    test(`T-174 (${lang}): the board does not open, and the git alias pm is ${what}: ${alias?.includes('project-pm') ? 'git pm open is named' : 'only the PM is, as git pm open would not open it'}`, options, async ($, on) => {
      const { ui } = await webButton($, on, 'stopped', 'answers', { alias })
      const said = String((await ui.find({ type: 'Text', text: lang === 'en' ? /^Could not open the web board/ : /^打不開網頁看板/ }))?.text ?? '')
      expect(said).toContain(lang === 'en' ? 'ask the PM for "the board link"' : '問 PM「看板網址」')
      expect(said.includes('git pm open')).toBe(!!alias?.includes('project-pm'))
      await ui.unmount()
    })

  test(`T-45 (${lang}): not installed, the button points to Set up and starts nothing`, options, async ($, on) => {
    const { ui, opened, toasts } = await webButton($, on, 'none')
    expect(opened).toEqual([])
    expect(await ui.find({ type: 'Text', text: words.help })).toBeDefined()
    // T-51: the press never looks like nothing happened.
    expect(toasts).toEqual([words.first])
    // T-51: no download page to go to and no command to type: the pane's own Set up does it.
    expect(await ui.find({ type: 'Link' })).toBeUndefined()
    await ui.press({ key: 'web-help:close' })
    expect(await ui.find({ type: 'Text', text: words.help })).toBeUndefined()
    await ui.unmount()
  })
}

test('T-45: the button starts only a program at a plain full path', () => {
  expect(isPlainProgram('C:\\home\\.project-pm\\bin\\project-pm-1.1.0.exe')).toBe(true)
  expect(isPlainProgram('/home/acme/.project-pm/bin/project-pm-1.1.0')).toBe(true)
  for (const bad of ['project-pm', 'npx', '.\\project-pm.exe', '\\\\host\\share\\pm.exe', '//host/share/pm', 'C:pm.exe', 'C:\\a\\..\\pm.exe', '\\\\?\\C:\\pm.exe', 'C:\\a:b\\pm.exe', '']) {
    expect(isPlainProgram(bad)).toBe(false)
  }
  const config = (command: string) => ({ mcpServers: { 'project-pm': { command, args: ['mcp'] } } })
  expect(coreProgramOf(config('C:\\x\\project-pm.exe'), PROJECT)).toBe('C:\\x\\project-pm.exe')
  expect(coreProgramOf(config('cmd'), PROJECT)).toBeNull()
  expect(coreProgramOf({ projects: { [PROJECT.replace(/\\/g, '/')]: config('C:\\local\\pm.exe') } }, PROJECT)).toBe('C:\\local\\pm.exe')
  expect(coreProgramOf(null, PROJECT)).toBeNull()
  expect(boardAddressOf({ port: 47130, token: TOKEN }, null)?.url).toBe(`http://127.0.0.1:47130/#t=${TOKEN}`)
  expect(boardAddressOf({ port: 'x', token: TOKEN }, null)).toBeNull()
  expect(boardAddressOf({ port: 47130, token: 'a b' }, null)).toBeNull()
})

// ── T-48 (M8): context and quota, managed without the person ──

/** The listed sessions with the PM's own among them, as the desktop app lists it. */
const WITH_PM = [...SESSIONS, { sessionId: 'local_pm', title: 'Acme 商店後台 · PM', cwd: PROJECT, isArchived: false, isRunning: true, lastActivityAt: '2026-10-17T11:59:30.000Z' }]
const SUMMARY = [{ role: 'user' as const, text: '摘要：進行中的工作項目與負責的 Session。', toolUses: [] }]
const M8_COMPOSE = { model: 'claude-opus-5-5', promptModel: 'claude-opus-5-5', surfaces: ['desktop'] as const, tools: [], outputStyle: null, traits: [] }
const HOUR = 3_600_000

test('T-48: token counts, idle times and the wake cost read in both languages', () => {
  setLang('zh-TW')
  expect(tokensText(213_456)).toBe('21.3 萬')
  expect([idleText(5 * 60_000), idleText(2 * HOUR), idleText(3 * 24 * HOUR)]).toEqual(['5 分鐘', '2 小時', '3 天'])
  setLang('en')
  expect(tokensText(213_456)).toBe('213k')
  expect([idleText(5 * 60_000), idleText(2 * HOUR), idleText(3 * 24 * HOUR)]).toEqual(['5m', '2h', '3d'])
  // Past the hour the cache holds, the whole context is written again (× 1.3); within it, read from the cache (× 0.1).
  expect(wakeCost(100_000, 61 * 60_000)).toBe(130_000)
  expect(wakeCost(100_000, 59 * 60_000)).toBe(10_000)
  // A compaction after the figure stands for it; one before says nothing of a context grown since.
  const mark = { tokens: 250_000, at: NOW }
  expect(effectiveTokens(mark, { compactedTo: 30_000, compactedAt: NOW + 1 } as never)).toBe(30_000)
  expect(effectiveTokens(mark, { compactedTo: 30_000, compactedAt: NOW - 1 } as never)).toBe(250_000)
  // The app's live figure when newer than the track's own, else the track's, else nothing.
  const own = { context: { tokens: 120_000, at: NOW } } as never
  expect(contextOf(own, { tokens: 140_000, at: NOW + 1 })).toEqual({ tokens: 140_000, at: NOW + 1 })
  expect(contextOf(own, { tokens: 140_000, at: NOW - 1 })).toEqual({ tokens: 120_000, at: NOW })
  expect(contextOf(undefined, undefined)).toBeNull()
  const idle = { isRunning: false, lastActivityAt: new Date(NOW - 2 * HOUR).toISOString() }
  expect(contextLine(idle, { context: { tokens: 213_000, at: NOW - 2 * HOUR }, turnAt: 0 } as never, undefined, NOW)).toBe('context 213k · idle 2h · wake ≈277k')
  expect(contextLine({ ...idle, isRunning: true }, undefined, { tokens: 213_000, at: NOW }, NOW)).toBe('context 213k · running')
  expect(contextLine(idle, undefined, undefined, NOW)).toBeNull()
  setLang('zh-TW')
  expect(contextLine(idle, { context: { tokens: 213_000, at: NOW - 2 * HOUR }, turnAt: 0 } as never, undefined, NOW)).toBe('上下文 21.3 萬・閒置 2 小時・喚醒約 27.7 萬')
  expect(contextLine({ ...idle, isRunning: true }, undefined, { tokens: 213_000, at: NOW }, NOW)).toBe('上下文 21.3 萬・執行中')
})

test('T-48: thresholds, the send hold and the settings edit decide on plain data', () => {
  expect(parseThresholds('')).toEqual({ show: true })
  expect(parseThresholds('default')).toEqual({ reset: true })
  expect(parseThresholds('200k 300k')).toEqual({ set: { handoff: 200_000, compact: 300_000 } })
  expect(parseThresholds('20萬 0.3m')).toEqual({ set: { handoff: 200_000, compact: 300_000 } })
  expect(parseThresholds('50k 300k')).toEqual({ error: true })
  expect(thresholdsOf('garbage')).toEqual({ handoff: 200_000, compact: 300_000 })
  expect(shouldCompact(299_999, 300_000, undefined)).toBe(false)
  expect(shouldCompact(300_000, 300_000, undefined)).toBe(true)
  // A failed try is not repeated until the context has grown by 100k.
  expect(shouldCompact(350_000, 300_000, 300_000)).toBe(false)
  expect(shouldCompact(400_000, 300_000, 300_000)).toBe(true)
  // The settings file: only autoCompactWindow changes, and the undo gives every byte back.
  const before = '{\n  "permissions": {\n    "allow": ["Bash(npm test)"]\n  },\n  "model": "opus"\n}\n'
  const set = withAutoCompact(before, 300_000)!
  expect(JSON.parse(set)).toEqual({ ...JSON.parse(before), autoCompactWindow: 300_000 })
  expect(withoutAutoCompact(set, null)).toBe(before)
  const had = '{\n  "autoCompactWindow": "auto"\n}\n'
  expect(withoutAutoCompact(withAutoCompact(had, 300_000)!, 'auto')).toBe(had)
  expect(withAutoCompact('{ not json', 300_000)).toBeNull()
  expect(withAutoCompact(null, 300_000)).toBe('{\n  "autoCompactWindow": 300000\n}\n')
})

/** A PM (local_pm) of the Acme project, with the app's live context figure set by `usage`. */
function quotaWorld($: Parameters<TestBody>[0], on: On, self: string, files: Files, opts: { usage?: () => number; sessions?: typeof SESSIONS; counts?: Counts } = {}) {
  if (!files.has(PROJECT_FILE)) files.set(PROJECT_FILE, JSON.stringify({ key: projectKey(PROJECT), name: 'Acme 商店後台', path: PROJECT, pmId: 'local_pm', isDismissed: false, ledger: [], nextId: 1 }))
  const clock = mock.clock(on, { now: NOW })
  const counts: Counts = opts.counts ?? { reads: 0, calls: [], sessions: opts.sessions }
  world(on, self, files, [], () => null, [], [], counts)
  on('session.usage', () => ({ value: { startedAt: NOW, context: { tokens: opts.usage?.(), window: 1_000_000 }, rateLimits: [] } }) as never)
  on('turn.complete', () => ({ text: '' }))
  on('prompt.compose', () => ({ sections: [] }))
  const submitted: string[] = []
  on('prompt.submit', ($, e) => {
    submitted.push(e.text)

    return { text: e.text }
  })
  const turn = (agentId?: string) => $.turn.complete({ answer: '好。', durationMs: 1, isAborted: false, turnId: 't', reason: 'answer', ...(agentId ? { agentId } : {}) })
  const mine = () => JSON.parse(files.get(`${DIR}/sessions/${self}.json`) ?? '{}')
  const sections = async () => (await $.prompt.compose(M8_COMPOSE)).sections

  return { clock, turn, mine, sections, submitted }
}

test('T-48: the PM compacts itself at the threshold, once, between turns; a subagent turn records nothing', ZH, async ($, on) => {
  const files: Files = new Map()
  let usage = 299_999
  const { clock, turn, mine } = quotaWorld($, on, 'local_pm', files, { usage: () => usage, sessions: WITH_PM })
  const compacts: (string | undefined)[] = []
  on('session.compact', ($, e) => {
    compacts.push(e.instructions)

    return { messages: SUMMARY, tokensBefore: usage, tokensAfter: 21_000 }
  })
  await $.session.start(START)
  await turn()
  await clock.advance(3_000)
  expect(compacts).toEqual([])
  expect(mine().context).toEqual({ tokens: 299_999, at: NOW })
  // A subagent's turn is not the session's context.
  usage = 900_000
  await turn('a1')
  expect(mine().context.tokens).toBe(299_999)

  usage = 300_000
  await turn()
  // Not inside the turn: a moment after it, between turns.
  expect(compacts).toEqual([])
  await clock.advance(2_000)
  expect(compacts).toEqual([t('context.compactInstructions')])
  expect(mine()).toMatchObject({ compactedTo: 21_000, compacted: { before: 300_000, after: 21_000, isMeasured: false } })
  // The next turn's figure is the "after" people see; the context is under the threshold, so no second compaction.
  usage = 45_000
  await turn()
  await clock.advance(5_000)
  expect(compacts.length).toBe(1)
  expect(mine().compacted).toMatchObject({ before: 300_000, after: 45_000, isMeasured: true })
  const board = String(((await $.tool.call({ tool: 'mcp__project-pm__board', include_done: true } as never)) as { result?: unknown }).result)
  expect(board).toMatch(/已自動整理對話：30\.0 萬 → 4\.5 萬/)
})

test('T-48: a session that is not the PM never compacts itself', ZH, async ($, on) => {
  const files: Files = new Map()
  const { clock, turn } = quotaWorld($, on, 'local_open', files, { usage: () => 900_000 })
  let compacts = 0
  on('session.compact', () => {
    compacts += 1

    return { messages: SUMMARY, tokensAfter: 1 }
  })
  on('command.run', { command: 'compact' }, () => {
    compacts += 1

    return { text: '' }
  })
  await $.session.start(START)
  await turn()
  await clock.advance(10_000)
  expect(compacts).toBe(0)
})

test('T-48: the SDK refuses $.session.compact, so the PM compacts through /compact; one that never comes counts as failed', ZH, async ($, on) => {
  const files: Files = new Map()
  const { clock, turn, mine } = quotaWorld($, on, 'local_pm', files, { usage: () => 310_000 })
  const commands: string[] = []
  on('session.compact', () => {
    throw new Error('not available in a headless (-p / SDK) session yet')
  })
  // The engine runs /compact once the session is idle; here it is queued and never runs.
  on('command.run', { command: 'compact' }, ($, e) => {
    commands.push(e.args)

    return { text: '' }
  })
  await $.session.start(START)
  await turn()
  await clock.advance(2_000)
  expect(commands).toEqual([t('context.compactInstructions')])
  expect(mine().selfHandoff).toBeUndefined()
  await clock.advance(61_000)
  expect(mine()).toMatchObject({ compactFailedAt: 310_000, selfHandoff: { tokens: 310_000 } })
})

test('T-48: both compactions failing, the PM hands itself over on the person\'s next turn, and only then the button', ZH, async ($, on) => {
  const files: Files = new Map()
  const { clock, turn, mine, sections } = quotaWorld($, on, 'local_pm', files, { usage: () => 320_000, sessions: WITH_PM })
  let tries = 0
  on('session.compact', () => {
    tries += 1
    throw new Error('not available in a headless (-p / SDK) session yet')
  })
  on('command.run', { command: 'compact' }, () => {
    tries += 1
    throw new Error('unknown command')
  })
  on('tool.call', { tool: 'mcp__ccd_session__start_session' }, () => ({ result: 'Not started: a turn another session\'s message started can only propose a session.', isError: true }))
  await $.session.start(START)
  await turn()
  await clock.advance(2_000)
  expect(tries).toBe(2)
  expect(mine()).toMatchObject({ compactFailedAt: 320_000, selfHandoff: { tokens: 320_000 } })
  // Not tried again at the same size.
  await turn()
  await clock.advance(5_000)
  expect(tries).toBe(2)

  // A turn the mod started is not the person's: no hand-over yet (start_session would be refused there).
  expect((await sections()).some(s => s.id === 'project-pm:self-handoff')).toBe(false)
  await $.prompt.submit({ text: '看板怎麼樣了？' } as never)
  const told = (await sections()).find(s => s.id === 'project-pm:self-handoff')?.text ?? ''
  expect(told).toMatch(/你的上下文已 32\.0 萬，超過壓縮門檻/)
  expect(told).toContain('[project-pm:handover-from local_pm]')
  expect(told).toMatch(/reports\/Acme 商店後台\/pm-handover-/)
  // Its start_session is refused: the hand-over failed too, and only now the pane offers the button.
  await $.tool.call({ tool: 'mcp__ccd_session__start_session', title: 'Acme 商店後台 · PM', prompt: `${handoverMarker('local_pm')} 你是「Acme 商店後台」的 PM，先讀交接筆記。` } as never)
  await turn()
  expect(mine().selfHandoff.failedAt).toBe(NOW + 7_000)
  await clock.advance(400)
  const ui = await $.ui.mount({
    plugin: 'project-pm',
    surface: 'desktop',
    component: 'Pane',
    requestId: 'project-pm',
    props: { title: 'PM', isFocused: false, bodyColumns: 60, placement: 'dock', scroll: { offset: 0, bodyRows: 120 } },
  } as never)
  expect(await ui.find({ type: 'Text', text: t('context.buttonScope', { project: 'Acme 商店後台' }) })).toBeDefined()
  // Pressed: only autoCompactWindow is written, every other byte kept; the undo gives the file back.
  const settings = `${PROJECT.replace(/\\/g, '/')}/.claude/settings.local.json`.replace(/^.+\/(?=[a-z]:\/)/i, '')
  const before = '{\n  "permissions": {\n    "allow": ["Bash(npm test)"]\n  }\n}\n'
  files.set(settings, before)
  await ui.press({ key: 'autocompact:set' })
  expect(JSON.parse(files.get(settings)!)).toEqual({ permissions: { allow: ['Bash(npm test)'] }, autoCompactWindow: 300_000 })
  expect(mine().autoCompactSet).toMatchObject({ before })
  await clock.advance(400)
  await ui.press({ key: 'autocompact:undo' })
  expect(files.get(settings)).toBe(before)
  expect(mine().autoCompactSet).toBeUndefined()
  await ui.unmount()
})

test('T-48: a session past the hand-over threshold with work left is asked to hand over; 199,999 is not', ZH, async ($, on) => {
  const files: Files = new Map()
  files.set(`${DIR}/sessions/local_open.json`, JSON.stringify(track('local_open', { plan: [{ content: '畫表格', status: 'completed' }, { content: '加篩選', status: 'pending' }] })))
  let usage = 199_999
  const { turn, sections } = quotaWorld($, on, 'local_open', files, { usage: () => usage })
  await $.session.start(START)
  await turn()
  expect((await sections()).some(s => s.id === 'project-pm:handoff')).toBe(false)
  usage = 200_000
  await turn()
  const ask = (await sections()).find(s => s.id === 'project-pm:handoff')?.text ?? ''
  expect(ask).toMatch(/^你的上下文已 20\.0 萬，超過交接門檻（20\.0 萬）：在下一個里程碑段落停下來/)
  expect(ask).toContain('[交接, sha]')
})

test('T-48: an idle session past the threshold wakes the PM once, and the board says it is handing over', ZH, async ($, on) => {
  const files: Files = new Map()
  files.set(
    `${DIR}/sessions/local_open.json`,
    JSON.stringify(track('local_open', { plan: [{ content: '加篩選', status: 'pending' }], context: { tokens: 250_000, at: NOW - 2 * HOUR }, turnAt: NOW - 2 * HOUR })),
  )
  const { clock, submitted } = quotaWorld($, on, 'local_pm', files)
  await $.session.start(START)
  for (let i = 0; i < 4; i++) await clock.advance(31_000)
  const wakes = submitted.filter(text => text.includes('local_open'))
  expect(wakes.length).toBe(1)
  expect(wakes[0]).toMatch(/^「商品列表頁」\(local_open\) 的上下文已 25\.0 萬，超過交接門檻/)
  const board = String(((await $.tool.call({ tool: 'mcp__project-pm__board' } as never)) as { result?: unknown }).result)
  expect(board).toMatch(/- \[交接中\] 「商品列表頁」\(local_open\) 上下文 25\.0 萬：等它寫好筆記/)
  expect(board).toMatch(/上下文 25\.0 萬・閒置 12 分鐘・喚醒約 2\.5 萬/)
})

test('T-48: a hand-over the app would not start is started at the person\'s next message', ZH, async ($, on) => {
  const files: Files = new Map()
  const { sections } = quotaWorld($, on, 'local_pm', files)
  let isRefused = true
  on('tool.call', { tool: 'mcp__ccd_session__start_session' }, () =>
    isRefused ? { result: 'Not started: this turn was started by another session\'s message; only a proposal is possible.', isError: true } : { result: 'Started local_new42 (T-12 接手).' },
  )
  await $.session.start(START)
  const brief = { title: 'T-12 接手', prompt: '交接：先讀 C:/notes/t12-handover.md，再做剩下的匯出。' }
  await $.tool.call({ tool: 'mcp__ccd_session__start_session', ...brief } as never)
  const board = String(((await $.tool.call({ tool: 'mcp__project-pm__board' } as never)) as { result?: unknown }).result)
  expect(board).toMatch(/- \[待開交接\] 「T-12 接手」的筆記好了，下一輪開新 Session/)
  await $.prompt.submit({ text: '進度如何？' } as never)
  const pending = (await sections()).find(s => s.id === 'project-pm:pending-handoffs')?.text ?? ''
  expect(pending).toMatch(/^下面這些交接上次沒能開新 Session/)
  expect(pending).toContain('- 「T-12 接手」：交接：先讀 C:/notes/t12-handover.md')
  isRefused = false
  await $.tool.call({ tool: 'mcp__ccd_session__start_session', ...brief } as never)
  expect((await sections()).some(s => s.id === 'project-pm:pending-handoffs')).toBe(false)
})

// ── T-60: a hand-over waiting to start knows where it comes from, and leaves once it is settled ──

for (const lang of ['zh-TW', 'en'] as const) {
  const words =
    lang === 'zh-TW'
      ? { title: 'T-12 匯出', prompt: '交接：先讀 C:/notes/t12-handover.md，再做剩下的匯出。', report: '[交接, abc1234] 筆記在 C:/notes/t12-handover.md。', coupon: '優惠清理第二輪', invoices: 'T-09 發票第二輪', old: '報表搬家第二輪' }
      : { title: 'T-12 export', prompt: 'Hand-over: read C:/notes/t12-handover.md first, then finish the export.', report: '[handover, abc1234] Notes at C:/notes/t12-handover.md.', coupon: 'Coupon cleanup, round 2', invoices: 'T-09 invoices, round 2', old: 'Old reports, round 2' }
  const pendingLine = (title: string) => {
    const was = getLang()
    setLang(lang)
    try {
      return t('board.attention.handoffPending', { title })
    } finally {
      setLang(was)
    }
  }
  const boardOf = async ($: Parameters<TestBody>[0]) => String(((await $.tool.call({ tool: 'mcp__project-pm__board' } as never)) as { result?: unknown }).result)

  test(`a hand-over that records the session it comes from is not started by that session's own activity; another of its title still starts it (T-60, ${lang})`, () => {
    const at = NOW - 2 * HOUR
    const session = (id: string, minutesAgo: number) => ({ id, title: words.title, cwd: PROJECT, isRunning: false, lastActivityAt: new Date(NOW - minutesAgo * 60_000).toISOString(), isPinned: false, hasOpenPr: false })
    const board = (list: ReturnType<typeof session>[]) => {
      const pm = { ...track('local_pm', { title: 'PM' }), pendingHandoffs: [{ title: words.title, prompt: words.prompt, at, from: 'local_t12' }] }
      const was = getLang()
      setLang(lang)
      try {
        return boardText({ project: { name: 'Acme 商店後台', path: PROJECT }, sessions: list, tracks: { local_pm: pm as never }, words: {}, ledger: [], now: NOW, isIncludingDone: false, pmId: 'local_pm' })
      } finally {
        setLang(was)
      }
    }
    // The source kept working on its notes after the hand-over was held: still to start.
    expect(board([session('local_t12', 30)])).toContain(pendingLine(words.title))
    // A new session of its title did something since: started.
    expect(board([session('local_t12', 30), session('local_t12b', 20)])).not.toContain(pendingLine(words.title))
  })

  test(`a refused start records the session the hand-over comes from, and that session's activity keeps it waiting (T-60, ${lang})`, { options: { language: lang } }, async ($, on) => {
    const files: Files = new Map()
    // The source shares the hand-over's title, reported its hand-over, and is active after the start was refused.
    const sessions = [...WITH_PM, { sessionId: 'local_t12', title: words.title, cwd: PROJECT, isArchived: false, isRunning: false, lastActivityAt: new Date(NOW + 10 * 60_000).toISOString() }]
    files.set(`${DIR}/sessions/local_t12.json`, JSON.stringify(track('local_t12', { title: words.title, report: { status: 'in_progress', summary: words.report }, reportAt: NOW - 60_000 })))
    const { clock, mine } = quotaWorld($, on, 'local_pm', files, { sessions })
    on('tool.call', { tool: 'mcp__ccd_session__start_session' }, () => ({ result: 'Not started: this turn was started by another session\'s message; only a proposal is possible.', isError: true }))
    await $.session.start(START)
    await clock.advance(1000)
    await $.tool.call({ tool: 'mcp__ccd_session__start_session', title: words.title, prompt: words.prompt } as never)
    expect(mine().pendingHandoffs).toEqual([expect.objectContaining({ title: words.title, from: 'local_t12' })])
    await clock.advance(31_000)
    expect(mine().pendingHandoffs?.length).toBe(1)
    expect(await boardOf($)).toContain(pendingLine(words.title))
  })

  test(`a hand-over already started some other way, or held past the limit, leaves the PM's track; a real one stays (T-60, ${lang})`, { options: { language: lang } }, async ($, on) => {
    const files: Files = new Map()
    const held = (title: string, at: number) => ({ title, prompt: `${words.prompt} (${title})`, at })
    // Entries written before T-60, without a source: judged as before.
    const pending = [held(words.coupon, NOW - 2 * HOUR), held(words.old, NOW - 8 * 24 * HOUR), held(words.invoices, NOW - 2 * HOUR)]
    files.set(`${DIR}/sessions/local_pm.json`, JSON.stringify({ ...track('local_pm', { title: 'Acme 商店後台 · PM' }), pendingHandoffs: pending }))
    const sessions = [...WITH_PM, { sessionId: 'local_coupon2', title: words.coupon, cwd: PROJECT, isArchived: false, isRunning: false, lastActivityAt: new Date(NOW - HOUR).toISOString() }]
    const { clock, mine, sections } = quotaWorld($, on, 'local_pm', files, { sessions })
    await $.session.start(START)
    await clock.advance(31_000)
    expect((mine().pendingHandoffs ?? []).map((one: { title: string }) => one.title)).toEqual([words.invoices])
    await $.prompt.submit({ text: lang === 'zh-TW' ? '進度如何？' : 'How is it going?' } as never)
    const told = (await sections()).find(s => s.id === 'project-pm:pending-handoffs')?.text ?? ''
    expect(told).toContain(words.invoices)
    expect(told).not.toContain(words.coupon)
    expect(told).not.toContain(words.old)
  })

  test(`a start that went through without a local id holds no hand-over, and clears the one it was; a proposal still waits (T-60, ${lang})`, { options: { language: lang } }, async ($, on) => {
    const files: Files = new Map()
    const { clock, mine } = quotaWorld($, on, 'local_pm', files, { sessions: WITH_PM })
    let answer: { result: string; isError: true } | { result: string } = { result: 'Not started: this turn was started by another session\'s message; only a proposal is possible.', isError: true }
    on('tool.call', { tool: 'mcp__ccd_session__start_session' }, () => answer)
    await $.session.start(START)
    await clock.advance(1000)
    const start = () => $.tool.call({ tool: 'mcp__ccd_session__start_session', title: words.title, prompt: words.prompt } as never)
    await start()
    expect(mine().pendingHandoffs?.length).toBe(1)
    // Started in the cloud: its id is not a local one, but it runs.
    answer = { result: `Started in the cloud: session_01AbCdEfGh (${words.title}).` }
    await start()
    expect(mine().pendingHandoffs).toBeUndefined()
    // Only proposed: nothing runs until someone starts it.
    answer = { result: 'Proposed as task_ab12cd34: it starts once the user starts it.' }
    await start()
    expect(mine().pendingHandoffs?.length).toBe(1)
  })
}

test('T-48: the PM\'s SendMessage to a costly idle session waits once', ZH, async ($, on) => {
  const files: Files = new Map()
  const old = new Date(NOW - 2 * HOUR).toISOString()
  const recent = new Date(NOW - 30 * 60_000).toISOString()
  const sessions = [
    { sessionId: 'local_open', title: '商品列表頁', cwd: PROJECT, isArchived: false, isRunning: false, lastActivityAt: old },
    { sessionId: 'local_ask', title: '移除舊版優惠欄位', cwd: PROJECT, isArchived: false, isRunning: false, lastActivityAt: recent },
    { sessionId: 'local_small', title: '小改動', cwd: PROJECT, isArchived: false, isRunning: false, lastActivityAt: old },
  ]
  files.set(`${DIR}/sessions/local_open.json`, JSON.stringify(track('local_open', { lastAnswer: '好了。', context: { tokens: 100_000, at: NOW - 2 * HOUR }, turnAt: NOW - 2 * HOUR })))
  files.set(`${DIR}/sessions/local_ask.json`, JSON.stringify(track('local_ask', { lastAnswer: '好了。', context: { tokens: 300_000, at: NOW - 30 * 60_000 }, turnAt: NOW - 30 * 60_000 })))
  files.set(`${DIR}/sessions/local_small.json`, JSON.stringify(track('local_small', { lastAnswer: '好了。', context: { tokens: 70_000, at: NOW - 2 * HOUR }, turnAt: NOW - 2 * HOUR })))
  const { clock } = quotaWorld($, on, 'local_pm', files, { sessions })
  on('tool.call', { tool: 'SendMessage' }, () => ({ result: 'sent' }))
  await $.session.start(START)
  await clock.advance(1_000)
  const send = async (to: string, message: string, agentId?: string) => {
    const out = (await $.tool.call({ tool: 'SendMessage', to, message, ...(agentId ? { agentId } : {}) } as never)) as { result?: unknown; deny?: string }

    return out.deny ?? String(out.result)
  }
  const held = await send('local_open', '請補上匯出的測試')
  expect(held).toMatch(/^喚醒「商品列表頁」約要 13\.0 萬（上下文 10\.0 萬、閒置 2 小時）/)
  // The same message again within ten minutes goes through; another message is weighed again.
  await clock.advance(60_000)
  expect(await send('local_open', '請補上匯出的測試')).toBe('sent')
  expect(await send('local_open', '另一件事')).toMatch(/^喚醒「商品列表頁」/)
  // Within the hour, a small one, and an agent's own send go through.
  expect(await send('local_ask', '繼續')).toBe('sent')
  expect(await send('local_small', '繼續')).toBe('sent')
  expect(await send('local_open', '第三件事', 'a1')).toBe('sent')
})

test('T-48: in English, the hold and the hand-over ask', { options: { language: 'en' } }, async ($, on) => {
  const files: Files = new Map()
  const old = new Date(NOW - 2 * HOUR).toISOString()
  files.set(`${DIR}/sessions/local_open.json`, JSON.stringify(track('local_open', { lastAnswer: 'Done.', context: { tokens: 100_000, at: NOW - 2 * HOUR }, turnAt: NOW - 2 * HOUR })))
  const { clock } = quotaWorld($, on, 'local_pm', files, { sessions: [{ sessionId: 'local_open', title: 'Product list', cwd: PROJECT, isArchived: false, isRunning: false, lastActivityAt: old }] })
  on('tool.call', { tool: 'SendMessage' }, () => ({ result: 'sent' }))
  await $.session.start(START)
  await clock.advance(1_000)
  const out = (await $.tool.call({ tool: 'SendMessage', to: 'local_open', message: 'Add the export test' } as never)) as { deny?: string }
  expect(out.deny).toMatch(/^Waking "Product list" costs about 130k \(context 100k, idle 2h\)/)
  setLang('en')
  expect(t('context.handoffAsk', { tokens: '213k', threshold: '200k', template: 'x' })).toMatch(/^Your context is 213k, past the hand-over threshold \(200k\)/)
})

test('T-48: a new PM claims on the hand-over marker only when the old PM started it', ZH, async ($, on) => {
  const files: Files = new Map()
  files.set(`${DIR}/sessions/local_pm.json`, JSON.stringify(track('local_pm', { lastAnswer: '交接中。', selfHandoff: { at: NOW, tokens: 320_000, to: 'local_other' } })))
  const { clock } = quotaWorld($, on, 'local_new', files)
  await $.session.start(START)
  const pmOf = () => JSON.parse(files.get(PROJECT_FILE)!).pmId
  await $.prompt.submit({ text: `${handoverMarker('local_pm')} 你是「Acme 商店後台」的 PM，先讀交接筆記。` } as never)
  expect(pmOf()).toBe('local_pm')
  // The old PM's answer names this session a moment later: the claim is tried again and goes through.
  files.set(`${DIR}/sessions/local_pm.json`, JSON.stringify(track('local_pm', { lastAnswer: '交接中。', selfHandoff: { at: NOW, tokens: 320_000, to: 'local_new' } })))
  await clock.advance(2_100)
  expect(pmOf()).toBe('local_new')
})

test('T-113: a hand-over writes nothing while the project cannot be read, and goes through once it can', ZH, async ($, on) => {
  const files: Files = new Map()
  files.set(`${DIR}/sessions/local_pm.json`, JSON.stringify(track('local_pm', { lastAnswer: '交接中。', selfHandoff: { at: NOW, tokens: 320_000, to: 'local_new' } })))
  const { clock } = quotaWorld($, on, 'local_new', files)
  const whole = files.get(PROJECT_FILE)!
  files.set(PROJECT_FILE, whole.slice(0, 50))
  await during(clock, $.session.start(START))
  await during(clock, $.prompt.submit({ text: `${handoverMarker('local_pm')} 你是「Acme 商店後台」的 PM，先讀交接筆記。` } as never) as Promise<unknown>)
  await clock.advance(1_000)
  expect(files.get(PROJECT_FILE)).toBe(whole.slice(0, 50))
  files.set(PROJECT_FILE, whole)
  await clock.advance(5_000)
  expect(JSON.parse(files.get(PROJECT_FILE)!).pmId).toBe('local_new')
  expect(JSON.parse(files.get(PROJECT_FILE)!).ledger).toEqual(JSON.parse(whole).ledger)
})

test('T-48: /pm context shows, sets and resets the thresholds', ZH, async ($, on) => {
  const files: Files = new Map()
  quotaWorld($, on, 'local_pm', files)
  const saved: unknown[] = []
  on('config.set', ($, e) => {
    saved.push(e.value)

    return { value: e.value }
  })
  await $.session.start(START)
  const pm = async (args: string) => String(((await $.command.run({ command: 'pm', args } as never)) as { text?: unknown }).text)
  expect(await pm('context')).toMatch(/^交接和壓縮的門檻：200k 300k/)
  expect(await pm('context 150k 250k')).toBe('已設定門檻：交接 150k、壓縮 250k。')
  expect(await pm('context')).toMatch(/^交接和壓縮的門檻：150k 250k/)
  expect(await pm('context default')).toBe('已恢復預設門檻：交接 200k、壓縮 300k。')
  expect(saved).toEqual(['150k 250k', ''])
})

// ── T-51: one-click setup ──

const SUMS_URL = 'https://github.com/AudiChang-hub/claude-project-pm/releases/download/v1.2.0/SHA256SUMS'
const ASSET_URL = 'https://github.com/AudiChang-hub/claude-project-pm/releases/download/v1.2.0/project-pm-windows-x64.exe'
const CDN_URL = 'https://release-assets.githubusercontent.com/github-production-release-asset/acme?sig=demo'
const RELEASE_API_URL = 'https://api.github.com/repos/AudiChang-hub/claude-project-pm/releases/tags/v1.2.0'
const CURL = 'C:\\Windows\\System32\\curl.exe'
const PLUGIN_DATA = 'C:\\home\\.claude\\plugins\\data\\project-pm'
const DOWNLOADED = 'C:/home/.claude/plugins/data/project-pm/core/project-pm-1.2.0.exe'
/** A made-up program: what matters is that its SHA-256 is the one SHA256SUMS lists, or not. */
const PROGRAM = 'MZ acme demo program, not a real one'
const asBytes = (text: string) => new Uint8Array([...text].map(c => c.charCodeAt(0)))

test('T-51: SHA-256 in plain code gives the standard answers', () => {
  expect(new Sha256().hex()).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855')
  expect(new Sha256().update(asBytes('abc')).hex()).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
  const long = 'abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq'
  expect(new Sha256().update(asBytes(long)).hex()).toBe('248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1')
  // In pieces of any size, as the file is read in ranges.
  const pieces = new Sha256()
  for (let i = 0; i < long.length; i += 5) pieces.update(asBytes(long.slice(i, i + 5)))
  expect(pieces.hex()).toBe('248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1')
  expect([...fromBase64('TVogYWNtZQ==')]).toEqual([...asBytes('MZ acme')])
})

test('T-51: a download reaches only https on the GitHub hosts', () => {
  for (const good of [SUMS_URL, ASSET_URL, CDN_URL, 'https://objects.githubusercontent.com/x/y']) expect(isGithubUrl(good)).toBe(true)
  for (const bad of ['http://github.com/a', 'https://github.com.acme.example/a', 'https://acme.example/github.com', 'https://user@github.com/a', 'https://github.com:8443/a', 'file:///C:/x', 'https://github.com/a b', 'https://evil-github.com/a', '']) {
    expect(isGithubUrl(bad)).toBe(false)
  }
})

test('T-51: the release file for each computer, SHA256SUMS lines, and what the curl failures mean', () => {
  expect(assetFor('windows', 'x86_64')).toBe('project-pm-windows-x64.exe')
  expect(assetFor('macos', 'arm64')).toBe('project-pm-macos-arm64')
  expect(assetFor('macos', 'x86_64')).toBe('project-pm-macos-x64')
  expect(assetFor('linux', 'aarch64')).toBe('project-pm-linux-arm64')
  expect(assetFor('wsl', 'x86_64')).toBe('project-pm-linux-x64')
  expect(assetFor('linux', 'riscv64')).toBeNull()
  expect(assetFor('unknown', 'x86_64')).toBeNull()
  const sums = `${'a'.repeat(64)}  project-pm-linux-x64\n${'b'.repeat(64)}  project-pm-windows-x64.exe\n`
  expect(sumFor(sums, 'project-pm-windows-x64.exe')).toBe('b'.repeat(64))
  expect(sumFor(sums, 'project-pm-macos-arm64')).toBeNull()
  expect(sumFor(`${'c'.repeat(63)}  project-pm-windows-x64.exe`, 'project-pm-windows-x64.exe')).toBeNull()
  expect(curlFailure(6)).toBe('offline')
  expect(curlFailure(7)).toBe('offline')
  expect(curlFailure(28)).toBe('offline')
  expect(curlFailure(22)).toBe('download')
  expect(jsonOf('noise\n{"changes":["• Create C:/x"]}\n')).toEqual({ changes: ['• Create C:/x'] })
  expect(jsonOf('not json')).toBeNull()
  expect(isProjectSetUp({ version: '1.2.0', entries: [{ kind: 'text', project: projectKey(PROJECT) }] }, projectKey(PROJECT))).toBe(true)
  expect(isProjectSetUp({ version: '1.2.0', entries: [{ kind: 'mcp' }] }, projectKey(PROJECT))).toBe(false)
  expect(isProjectSetUp(null, projectKey(PROJECT))).toBe(false)
})

type SetupWorld = { ran: (readonly string[])[]; files: Files; logs: string[]; fetched: string[] }

/**
 * The pane of a project not set up yet, on Windows, with GitHub and the core stood in for: `net` says how the
 * download goes (fine, offline, a file that does not match, a redirect off GitHub, the host's policy refusing GitHub
 * while curl gets through, a file over the size cap).
 */
async function setupPane($: Parameters<TestBody>[0], on: On, net: 'fine' | 'offline' | 'tampered' | 'elsewhere' | 'blocked' | 'huge' | 'initFails' | 'leftOver' | 'withNotes', sizeAnswered?: Promise<void>, installLog?: unknown) {
  const files: Files = new Map()
  files.set(PROJECT_FILE, JSON.stringify({ key: projectKey(PROJECT), name: 'Acme', path: PROJECT, pmId: 'local_pm', isDismissed: false, ledger: [], nextId: 1 }))
  // Set up before by an older core (T-74): its install log.
  if (installLog) files.set('C:/home/.project-pm/install-log.json', JSON.stringify(installLog))
  files.set('C:/Windows/System32/curl.exe', 'MZ')
  const sums = `${'a'.repeat(64)}  project-pm-linux-x64\n${new Sha256().update(asBytes(PROGRAM)).hex()}  project-pm-windows-x64.exe\n`
  const ran: (readonly string[])[] = []
  const logs: string[] = []
  on('ui.log', ($, e) => {
    logs.push(JSON.stringify(e))

    return { value: undefined }
  })
  const store = new Map<string, unknown>()
  on('store.get', ($, e) => ({ value: store.get(e.key) }))
  on('store.set', ($, e) => {
    store.set(e.key, e.value)

    return { value: undefined }
  })
  const fetched: string[] = []
  on('http.fetch', async ($, e) => {
    fetched.push(e.url)
    // A hook that throws is skipped, so the host's refusal and a network that is not there are each a deny.
    if (net === 'blocked') return { deny: 'refused by the web fetch policy' }
    if (net === 'offline') return { deny: 'getaddrinfo ENOTFOUND github.com' }
    if (e.url === SUMS_URL) return { value: { status: 200, ok: true, headers: {}, text: sums } }
    if (e.url === RELEASE_API_URL) {
      // GitHub takes a while to say the size: the card says "about 100 MB" meanwhile.
      await sizeAnswered

      return { value: { status: 200, ok: true, headers: {}, text: JSON.stringify({ tag_name: 'v1.2.0', assets: [{ name: 'project-pm-windows-x64.exe', size: 94 * 1024 * 1024 }] }) } }
    }

    return { value: { status: 404, ok: false, headers: {}, text: '' } }
  })
  on('session.info', () => ({ value: { platform: 'windows' as const, isHosted: false, transcriptPath: '' } }))
  on('process.hookEnv', () => ({ value: { CLAUDE_PLUGIN_DATA: PLUGIN_DATA } }))
  on('mcp.connect', () => ({ value: { isConnected: false as const, reason: 'failed' as never, message: 'not listed' } }))
  // The mod's own manifest, and a file's bytes, which the world's disk does not answer; and a file's size. Looked up by
  // `norm`, as the world's disk is: on Linux the host puts the working folder before these Windows paths.
  const read = (e: { path: string; as?: string; offset?: number; length?: number }) => {
    if (/\.claude-plugin\/plugin\.json$/.test(e.path.replace(/\\/g, '/'))) return '{"name":"project-pm","version":"1.2.0"}'
    if (e.as !== 'bytes') return undefined
    const text = files.get(norm(e.path))
    if (text === undefined) throw new Error(`ENOENT ${e.path}`)

    return { base64: btoa(text.slice(e.offset ?? 0, (e.offset ?? 0) + (e.length ?? text.length))) }
  }
  on('fs.stat', ($, e) => {
    const text = files.get(norm(e.path))
    if (text === undefined) throw new Error(`ENOENT ${e.path}`)

    return { value: { kind: 'file' as const, size: text.length, mtimeMs: 1, isLink: false } }
  })
  const host: Host = argv => {
    ran.push(argv)
    if (argv[0] === 'git' || argv[0] === 'gh') return null
    if (argv[0] === CURL) {
      if (net === 'offline') return { exitCode: 6, stdout: '' }
      const url = argv.at(-1)!
      const out = argv[argv.indexOf('--output') + 1]!.replace(/\\/g, '/')
      if (url === ASSET_URL) return { exitCode: 0, stdout: `302 ${net === 'elsewhere' ? 'https://downloads.acme.example/pm.exe' : CDN_URL}` }
      else if (url === CDN_URL && net === 'huge') {
        // curl stops past --max-filesize (exit 63), part of it written.
        files.set(out, PROGRAM.slice(0, 10))

        return { exitCode: 63, stdout: '' }
      } else if (url === CDN_URL) files.set(out, net === 'tampered' ? `${PROGRAM}!` : PROGRAM)
      else return { exitCode: 0, stdout: '404 ' }

      return { exitCode: 0, stdout: '200 ' }
    }
    if (argv[0] === DOWNLOADED) {
      if (argv[1] === 'update') {
        // Nothing the person changed (T-137): the core makes the update itself, or takes its changes back.
        const failed = net === 'initFails' ? ['claude mcp list does not show project-pm', 'Every change of this run was put back'] : []
        if (!failed.length) files.set('C:/home/.project-pm/install-log.json', JSON.stringify({ version: '1.2.0', entries: [{ kind: 'text', project: projectKey(PROJECT) }] }))

        return { exitCode: failed.length ? 1 : 0, stdout: JSON.stringify({ state: failed.length ? 'failed' : 'updated', from: '1.1.0', version: '1.2.0', lines: failed, notes: [] }) }
      }
      if (argv[1] === 'init' && argv.includes('--yes') && net === 'initFails') {
        // The core's init took its changes back (T-74): the log stays as it was.
        return { exitCode: 1, stdout: JSON.stringify({ changes: [], notes: [], applied: 0, failed: ['claude mcp list does not show project-pm', 'Every change of this run was put back'] }) }
      }
      if (argv[1] === 'init' && argv.includes('--yes')) {
        files.set('C:/home/.project-pm/install-log.json', JSON.stringify({ version: '1.2.0', entries: [{ kind: 'text', project: projectKey(PROJECT) }] }))

        return { exitCode: 0, stdout: JSON.stringify({ changes: [], notes: [], applied: 6, failed: [] }) }
      }
      if (argv[1] === 'init') {
        const changes = ['• Add this section to C:\\Users\\dev\\Projects\\Acme\\CLAUDE.md:\n<!-- project-pm:start v1 -->', '• Create C:\\home\\.claude\\skills\\project-pm\\SKILL.md']

        return { exitCode: 0, stdout: JSON.stringify({ changes, notes: [], applied: 0, failed: [] }) }
      }
      if (argv[1] === 'uninstall' && net === 'leftOver') {
        // One change that could not be undone, and why with what to do among the notes (T-126).
        return { exitCode: 1, stdout: JSON.stringify({ undone: 5, notes: ['Could not undo: SKILL.md (EBUSY). Close whatever is using it', 'The hook is gone'], failed: ['• Create SKILL.md'] }) }
      }
      if (argv[1] === 'uninstall' && net === 'withNotes') {
        files.set('C:/home/.project-pm/install-log.json', JSON.stringify({ version: '1.2.0', entries: [] }))

        return { exitCode: 0, stdout: JSON.stringify({ undone: 6, notes: ['The hook is gone', 'SKILL.md was kept'], failed: [] }) }
      }
      if (argv[1] === 'uninstall') {
        files.set('C:/home/.project-pm/install-log.json', JSON.stringify({ version: '1.2.0', entries: [] }))

        return { exitCode: 0, stdout: JSON.stringify({ undone: 6, notes: [], failed: [] }) }
      }
    }

    return { exitCode: 1, stdout: '' }
  }
  const clock = mock.clock(on, { now: NOW })
  world(on, 'local_pm', files, [], host, [], [], { reads: 0, calls: [], env: { SystemRoot: 'C:\\Windows' }, read })
  await $.session.start(START)
  await clock.advance(400)
  const ui = await $.ui.mount({ plugin: 'project-pm', surface: 'desktop', component: 'Pane', requestId: 'project-pm', props: PANE_PROPS } as never)
  // The setup card is on the settings page (T-179).
  await ui.press({ key: 'tab:settings' })
  // The check runs on its own beside the board's refresh: let it finish.
  for (let i = 0; i < 20 && !(await ui.find({ key: 'setup' })); i++) await clock.advance(100)
  for (let i = 0; i < 20 && (await ui.find({ type: 'Text', text: /^(Getting|正在準備)/ })); i++) await clock.advance(100)

  return { ui, clock, world: { ran, files, logs, fetched } as SetupWorld }
}

const curlRuns = (w: SetupWorld) => w.ran.filter(argv => argv[0] === CURL)

for (const lang of ['zh-TW', 'en'] as const) {
  const words =
    lang === 'en'
      ? { downloading: 'Downloading the core v1.2.0 from GitHub (about 100 MB, using the system’s curl)', checked: 'Downloaded and checked SHA256 (1 MB, v1.2.0, GitHub, system curl)', manual: 'Or download Project PM’s program from https://github.com/AudiChang-hub/claude-project-pm/releases, put it in your project’s folder and double-click it to set up.', intro: /^Project PM isn’t set up for this project yet/, button: 'Set up', done: /^All set\./, offline: /^Can’t reach GitHub/, checksum: /^The downloaded file doesn’t match/, download: /^The download didn’t finish/, blocked: /^This computer’s network rules don’t allow/, removed: /^Setup removed/, retry: 'Try again' }
      : { downloading: '正在從 GitHub 下載核心 v1.2.0（約 100 MB，使用系統 curl）', checked: '已下載並核對 SHA256（1 MB，v1.2.0，GitHub，系統 curl）', manual: '也可以到 https://github.com/AudiChang-hub/claude-project-pm/releases 下載 Project PM 的程式，放進專案資料夾後按兩下來設定。', intro: /^這個專案還沒設定 Project PM/, button: '設定', done: /^設定好了/, offline: /^連不上 GitHub/, checksum: /^下載的檔案和發布時的不一樣/, download: /^下載沒有完成/, blocked: /^這台電腦的網路規定不允許/, removed: /^已移除設定/, retry: '重試' }
  const options = { options: { language: lang } } as const

  test(`T-51 (${lang}): not set up, the pane gets the program, checks it, shows the init list and Set up; one press sets it up, and Remove setup undoes it`, options, async ($, on) => {
    const { ui, world: w } = await setupPane($, on, 'fine')
    expect(w.logs).toEqual([])
    expect(await ui.find({ type: 'Text', text: words.intro })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /CLAUDE\.md:$/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /SKILL\.md$/ })).toBeDefined()
    // Nothing changed yet: init ran only without --yes, and every curl hop was https on GitHub, redirects off.
    expect(w.ran.some(argv => argv.includes('--yes'))).toBe(false)
    expect(curlRuns(w).map(argv => argv.at(-1))).toEqual([ASSET_URL, CDN_URL])
    for (const argv of curlRuns(w)) expect(argv.slice(1, 9)).toEqual(['--proto', '=https', '--tlsv1.2', '--silent', '--show-error', '--max-redirs', '0', '--connect-timeout'])
    // A size cap on every hop: the program at most 200 MB.
    expect(MAX_PROGRAM_BYTES).toBe(200 * 1024 * 1024)
    expect(curlRuns(w).map(argv => argv[argv.indexOf('--max-filesize') + 1])).toEqual([String(MAX_PROGRAM_BYTES), String(MAX_PROGRAM_BYTES)])
    // The mod's data folder may not be there yet on a first run: curl makes it.
    for (const argv of curlRuns(w)) expect(argv).toContain('--create-dirs')
    // The host's own network rules were asked first: SHA256SUMS came through `$.http.fetch`, then the program's size.
    expect(w.fetched).toEqual([SUMS_URL, RELEASE_API_URL])
    // Above the list: what was downloaded and checked, from where and with what.
    expect(await ui.find({ type: 'Text', text: words.checked })).toBeDefined()
    expect((await ui.find({ key: 'setup:apply' }))?.props.label).toBe(words.button)

    await ui.press({ key: 'setup:apply' })
    expect(w.ran.filter(argv => argv[0] === DOWNLOADED && argv.includes('--yes'))).toEqual([[DOWNLOADED, 'init', '--yes', '--json']])
    expect(await ui.find({ type: 'Text', text: words.done })).toBeDefined()
    // Checked once: the program is not downloaded again for the next step.
    expect(curlRuns(w).length).toBe(2)

    await ui.press({ key: 'setup:remove' })
    await ui.press({ key: 'setup:remove-yes' })
    expect(w.ran.filter(argv => argv[1] === 'uninstall')).toEqual([[DOWNLOADED, 'uninstall', '--yes', '--json']])
    expect(await ui.find({ type: 'Text', text: words.removed })).toBeDefined()
    // Not set up any more: Set up is offered again.
    expect(await ui.find({ key: 'setup:apply' })).toBeDefined()
    await ui.unmount()
  })

  test(`T-126 (${lang}): what Remove setup did not undo is said, with why and what to do; what it only has to add is shown too`, options, async ($, on) => {
    const { ui } = await setupPane($, on, 'leftOver')
    await ui.press({ key: 'setup:apply' })
    await ui.press({ key: 'setup:remove' })
    await ui.press({ key: 'setup:remove-yes' })
    expect(await ui.find({ type: 'Text', text: words.removed })).toBeUndefined()
    expect(await ui.find({ type: 'Text', text: /^Could not undo: SKILL\.md \(EBUSY\)\. Close whatever is using it$/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /^The hook is gone$/ })).toBeDefined()
    await ui.unmount()
  })

  test(`T-126 (${lang}): Remove setup with something to add does not say that everything was undone`, options, async ($, on) => {
    const { ui } = await setupPane($, on, 'withNotes')
    await ui.press({ key: 'setup:apply' })
    await ui.press({ key: 'setup:remove' })
    await ui.press({ key: 'setup:remove-yes' })
    const said = String((await ui.find({ type: 'Text', text: words.removed }))?.text ?? '')
    expect(said).toMatch(lang === 'en' ? /^Setup removed\. A few things to look at:\n/ : /^已移除設定。還有幾件事請看一下：\n/)
    expect(said).toContain('The hook is gone\nSKILL.md was kept')
    await ui.unmount()
  })

  test(`T-51 (${lang}): offline, the pane says so in plain words and offers to try again`, options, async ($, on) => {
    const { ui, world: w } = await setupPane($, on, 'offline')
    expect(await ui.find({ type: 'Text', text: words.offline })).toBeDefined()
    expect(await ui.find({ key: 'setup:apply' })).toBeUndefined()
    expect((await ui.find({ key: 'setup:retry' }))?.props.label).toBe(words.retry)
    expect(w.ran.some(argv => argv[0] === DOWNLOADED)).toBe(false)
    // The host could not reach GitHub, so curl was never run; the Releases page is named as the way by hand.
    expect(curlRuns(w)).toEqual([])
    expect(await ui.find({ type: 'Text', text: words.manual })).toBeDefined()
    await ui.unmount()
  })

  test(`T-51 (${lang}): the host's network policy refusing GitHub stops it, though curl would get through`, options, async ($, on) => {
    const { ui, world: w } = await setupPane($, on, 'blocked')
    expect(await ui.find({ type: 'Text', text: words.blocked })).toBeDefined()
    expect(await ui.find({ key: 'setup:retry' })).toBeDefined()
    // The host refused SHA256SUMS, so no curl ran at all: the program was neither downloaded nor run.
    expect(curlRuns(w)).toEqual([])
    expect(w.ran.some(argv => argv[0] === DOWNLOADED)).toBe(false)
    expect(await ui.find({ type: 'Text', text: words.manual })).toBeDefined()
    await ui.unmount()
  })

  test(`T-51 (${lang}): a download over the size cap stops, is emptied and is never run`, options, async ($, on) => {
    const { ui, world: w } = await setupPane($, on, 'huge')
    expect(await ui.find({ type: 'Text', text: words.download })).toBeDefined()
    expect(w.files.get(DOWNLOADED)).toBe('')
    expect(w.ran.some(argv => argv[0] === DOWNLOADED)).toBe(false)
    expect(await ui.find({ key: 'setup:retry' })).toBeDefined()
    await ui.unmount()
  })

  test(`T-51 (${lang}): a program that does not match SHA256SUMS is never run, and is emptied`, options, async ($, on) => {
    const { ui, world: w } = await setupPane($, on, 'tampered')
    expect(await ui.find({ type: 'Text', text: words.checksum })).toBeDefined()
    expect(w.ran.some(argv => argv[0] === DOWNLOADED)).toBe(false)
    expect(w.files.get(DOWNLOADED)).toBe('')
    expect(await ui.find({ key: 'setup:retry' })).toBeDefined()
    await ui.unmount()
  })

  test(`T-51 (${lang}): a redirect off the GitHub hosts stops the download`, options, async ($, on) => {
    const { ui, world: w } = await setupPane($, on, 'elsewhere')
    expect(await ui.find({ type: 'Text', text: words.download })).toBeDefined()
    expect(curlRuns(w).map(argv => argv.at(-1))).toEqual([ASSET_URL])
    expect(w.ran.some(argv => argv[0] === DOWNLOADED)).toBe(false)
    await ui.unmount()
  })

  test(`T-51 (${lang}): while curl downloads, the card says from where, about how big and with what`, options, async ($, on) => {
    let answer = () => {}
    const { ui, clock, world: w } = await setupPane($, on, 'fine', new Promise<void>(done => (answer = done)))
    // GitHub has not said the size yet: about 100 MB, and nothing downloaded so far.
    expect(await ui.find({ type: 'Text', text: words.downloading })).toBeDefined()
    expect(curlRuns(w)).toEqual([])
    answer()
    for (let i = 0; i < 20 && !(await ui.find({ key: 'setup:apply' })); i++) await clock.advance(100)
    expect(await ui.find({ type: 'Text', text: words.downloading })).toBeUndefined()
    expect(await ui.find({ type: 'Text', text: words.checked })).toBeDefined()
    await ui.unmount()
  })

  test(`T-51 (${lang}): a program changed after its check is checked again before Set up runs it, and is never run`, options, async ($, on) => {
    const { ui, world: w } = await setupPane($, on, 'fine')
    expect(await ui.find({ key: 'setup:apply' })).toBeDefined()
    // The same size and time, other bytes: only reading it again tells.
    w.files.set(DOWNLOADED, `X${PROGRAM.slice(1)}`)
    await ui.press({ key: 'setup:apply' })
    expect(w.ran.some(argv => argv[0] === DOWNLOADED && argv.includes('--yes'))).toBe(false)
    expect(await ui.find({ type: 'Text', text: words.checksum })).toBeDefined()
    expect(w.files.get(DOWNLOADED)).toBe('')
    expect(await ui.find({ key: 'setup:retry' })).toBeDefined()
    await ui.unmount()
  })

  test(`T-51 (${lang}): a program changed after its check is checked again before Remove setup runs it, and is never run`, options, async ($, on) => {
    const { ui, world: w } = await setupPane($, on, 'fine')
    await ui.press({ key: 'setup:apply' })
    expect(await ui.find({ type: 'Text', text: words.done })).toBeDefined()
    // The same size and time, other bytes: only reading it again tells.
    w.files.set(DOWNLOADED, `X${PROGRAM.slice(1)}`)
    await ui.press({ key: 'setup:remove' })
    await ui.press({ key: 'setup:remove-yes' })
    expect(w.ran.some(argv => argv[0] === DOWNLOADED && argv[1] === 'uninstall')).toBe(false)
    expect(await ui.find({ type: 'Text', text: words.checksum })).toBeDefined()
    expect(w.files.get(DOWNLOADED)).toBe('')
    await ui.unmount()
  })

  test(`T-51 (${lang}): curl takes each address as it is, never expanding [] or {} in it`, options, async ($, on) => {
    const { ui, world: w } = await setupPane($, on, 'fine')
    expect(curlRuns(w).length).toBe(2)
    for (const argv of curlRuns(w)) expect(argv).toContain('--globoff')
    await ui.unmount()
  })

  test(`T-51 (${lang}): two checks at once start one download, not two to the same file`, options, async ($, on) => {
    const { ui, clock, world: w } = await setupPane($, on, 'elsewhere')
    expect(curlRuns(w).length).toBe(1)
    // Two at once, before either has said it is getting the program: only one goes on to curl.
    await Promise.all([ui.press({ key: 'setup:retry' }), ui.press({ key: 'setup:retry' })])
    for (let i = 0; i < 20 && !(await ui.find({ key: 'setup:retry' })); i++) await clock.advance(100)
    expect(curlRuns(w).length).toBe(2)
    expect(w.fetched.filter(url => url === SUMS_URL).length).toBe(2)
    await ui.unmount()
  })

  // ── T-74: set up by an older core than this mod (1.2.0 here) ──
  const olderLog = { version: '1.1.0', entries: [{ kind: 'mcp', command: ['C:\\home\\.project-pm\\bin\\project-pm-1.1.0.exe', 'mcp'] }, { kind: 'text', project: projectKey(PROJECT) }, { kind: 'prepush', project: projectKey(PROJECT), command: '"C:/home/.project-pm/bin/project-pm-1.1.0.exe"' }] }
  const upgradeWords =
    lang === 'en'
      ? { intro: /^This project’s Project PM core is v1\.1\.0, older than this mod \(v1\.2\.0\)/, button: 'Update', done: 'Updated to v1.2.0. No hurry. Once the work under way is finished, switch to it:\n1. Quit Claude completely. Closing the window is not enough: on Windows quit from the Claude icon in the system tray, at the bottom right; on a Mac quit from the menu.\n2. Open Claude again and click back into the same chat. Everything in it is still there.', failed: /^The update didn’t finish\. Every change it made was put back/ }
      : { intro: /^這個專案的 Project PM 核心是 v1\.1\.0，比這個 mod（v1\.2\.0）舊/, button: '更新', done: '已更新到 v1.2.0。不用急，等進行中的工作做完再換成新版：\n1. 完全結束 Claude。只關視窗不算：Windows 從右下角系統匣的 Claude 圖示結束，Mac 從選單結束。\n2. 再打開 Claude，點回同一個對話，紀錄都還在。', failed: /^更新沒有完成，這次的改動都已還原/ }

  test(`T-74 (${lang}): set up by an older core, the card offers Update and downloads nothing until it is pressed; one press gets, checks and runs this version's update`, options, async ($, on) => {
    const { ui, world: w } = await setupPane($, on, 'fine', undefined, olderLog)
    expect(await ui.find({ type: 'Text', text: upgradeWords.intro })).toBeDefined()
    expect((await ui.find({ key: 'setup:apply' }))?.props.label).toBe(upgradeWords.button)
    expect(curlRuns(w)).toEqual([])
    expect(w.fetched).toEqual([])
    expect(w.ran.some(argv => argv[0] === DOWNLOADED)).toBe(false)
    await ui.press({ key: 'setup:apply' })
    // The same download and check as a first setup, then the update with the checked program: no command typed.
    expect(w.fetched[0]).toBe(SUMS_URL)
    expect(curlRuns(w).map(argv => argv.at(-1))).toEqual([ASSET_URL, CDN_URL])
    expect(w.ran.filter(argv => argv[0] === DOWNLOADED)).toEqual([[DOWNLOADED, 'update']])
    expect(await ui.find({ type: 'Text', text: upgradeWords.done })).toBeDefined()
    await ui.unmount()
  })

  for (const net of ['offline', 'tampered', 'initFails'] as const) {
    test(`T-74 (${lang}): an update that fails (${net}) says why, leaves the older core's setup as it was, and can be tried again`, options, async ($, on) => {
      const { ui, world: w } = await setupPane($, on, net, undefined, olderLog)
      await ui.press({ key: 'setup:apply' })
      const why = net === 'offline' ? words.offline : net === 'tampered' ? words.checksum : upgradeWords.failed
      expect(await ui.find({ type: 'Text', text: why })).toBeDefined()
      // Only a checked program is run; the log stays the older core's.
      expect(w.ran.some(argv => argv[0] === DOWNLOADED)).toBe(net === 'initFails')
      expect(JSON.parse(w.files.get('C:/home/.project-pm/install-log.json')!)).toEqual(olderLog)
      if (net === 'initFails') expect(await ui.find({ type: 'Text', text: 'Every change of this run was put back' })).toBeDefined()
      expect(await ui.find({ key: 'setup:retry' })).toBeDefined()
      await ui.press({ key: 'setup:retry' })
      // Tried again: Update is offered again, still nothing downloaded for it.
      expect((await ui.find({ key: 'setup:apply' }))?.props.label).toBe(upgradeWords.button)
      await ui.unmount()
    })
  }
}

// ── T-164: what stops a first setup, and what to do about it ──

/** The engine's own words where a command does not start: as measured on Windows (Claude Code 2.1.354). */
const notStarted = (program: string, why: string) => ({ deny: `$.process.run(${program}) failed to start: ${why}` })
const NOT_FOUND = "ENOENT: Command 'git' not found or is in an unsafe location (current directory)"
const NOT_A_REPO = 'fatal: not a git repository (or any of the parent directories): .git\n'

type GitSays = { deny: string } | { exitCode: number; stdout?: string; stderr?: string }
/** What stands before the pane's world: what git says of the project's folder, what a start of the core comes to, and whether its program is taken away; each changes as the test goes. */
type Blocked = { git?: GitSays; core?: (argv: readonly string[]) => GitSays | undefined; isGone?: boolean; asked: { argv: readonly string[]; env?: Record<string, string> }[] }

/** `on` for the pane's world, with `blocked` asked before it: a test answers each call of the engine in one place only. */
function standBefore(on: On, blocked: Blocked): On {
  type Hook = ($: unknown, e: never) => unknown
  const answered = (said: GitSays) => ('deny' in said ? said : { value: { exitCode: said.exitCode, stdout: said.stdout ?? '', stderr: said.stderr ?? '', isStdoutTruncated: false, isStderrTruncated: false } })
  const said = (e: { argv: readonly string[]; init?: { env?: Record<string, string> } }): GitSays | undefined => {
    if (e.argv[0] === 'git' && e.argv.includes('--git-dir')) {
      blocked.asked.push({ argv: e.argv, env: e.init?.env })

      return blocked.git
    }

    return e.argv[0] === DOWNLOADED ? blocked.core?.(e.argv) : undefined
  }
  const before: Record<string, (hook: Hook) => Hook> = {
    'process.run': hook => ($, e) => {
      const own = said(e)

      return own ? answered(own) : hook($, e)
    },
    // The project's folder is there: without it, git would not start either.
    'fs.exists': hook => ($, e) => {
      const path = norm((e as { path: string }).path)

      return path === norm(PROJECT) ? { value: true } : blocked.isGone && path === DOWNLOADED ? { value: false } : hook($, e)
    },
  }

  return ((event: string, ...rest: unknown[]) => (on as (...args: unknown[]) => unknown)(event, ...rest.slice(0, -1), before[event]?.(rest.at(-1) as Hook) ?? rest.at(-1))) as unknown as On
}

for (const lang of ['zh-TW', 'en'] as const) {
  const options = { options: { language: lang } } as const
  const says =
    lang === 'en'
      ? {
          notGit: 'This folder isn’t a git project yet, and Project PM needs one (git keeps the history of your files). To use this folder, paste this to Claude in this session: “Make this folder a git project.” Then press Try again. If your project is in another folder, open a session there instead.',
          noGit: 'No working git was found on this computer, and Project PM needs it. If your Mac shows a window that offers to install it, just press Install; otherwise get it from https://git-scm.com and install it (the choices it suggests are fine). Once it is installed, quit Claude completely, open it again and press Try again here.',
          gitUnclear: 'Git didn’t say whether this folder is a git project, so nothing was set up or changed. Paste this to Claude in this session: “Run git status in this project’s folder and tell me in plain words what is wrong and how to fix it.” Once it is fixed, press Try again.',
          cannotRun: 'The program was downloaded and checked, but this computer won’t run it. The reason may be Windows’ Smart App Control, an antivirus or your company’s rules. Nothing was changed, and trying again usually won’t help. Please don’t turn a protection off for this; if someone manages this computer, ask them whether the program can be allowed. The board and the work list here still work.',
          init: 'Setup didn’t finish. Please try again.',
          remove: 'Removing setup didn’t finish. Please try again.',
          update: 'The update didn’t finish. Here is why, and how things stand now; you can try again.',
        }
      : {
          notGit: '這個資料夾還不是 git 專案（git 會保存檔案的修改紀錄），Project PM 只能設定在 git 專案裡。要用這個資料夾的話，把這句話貼給這個 Session 的 Claude：「請把這個資料夾變成 git 專案。」做好後按「重試」。專案在別的資料夾的話，請改在那裡開 Session。',
          noGit: '這台電腦找不到可以用的 git，而 Project PM 需要它。Mac 如果跳出安裝視窗，按「安裝」就好；沒有的話，請到 https://git-scm.com 下載並安裝（照它建議的選項就好）。裝完後，完全關閉 Claude 再重新開啟，回到這裡按「重試」。',
          gitUnclear: 'git 沒有說這個資料夾是不是 git 專案，所以還沒有設定，什麼都沒有改。把這句話貼給這個 Session 的 Claude：「請在這個專案的資料夾執行 git status，用白話告訴我哪裡有問題、該怎麼處理。」處理好後按「重試」。',
          cannotRun: '程式已經下載並核對無誤，但這台電腦不讓它執行，可能是 Windows 的「智慧型應用程式控制」、防毒軟體或公司的規定。什麼都沒有改，再試一次通常也一樣。請不要為了它關掉保護；電腦有專人管理的話，可以問他能不能允許這個程式。這裡的看板和交辦清單照樣可以用。',
          init: '設定沒有完成。請再試一次。',
          remove: '移除沒有完成。請再試一次。',
          update: '更新沒有完成。原因和現在的狀況如下；可以再試一次。',
        }
  const isSaid = async (ui: Awaited<ReturnType<typeof setupPane>>['ui'], text: string) => (await ui.find({ type: 'Text', text })) !== undefined
  const nothingGot = (w: SetupWorld) => [w.fetched, curlRuns(w), w.ran.filter(argv => argv[0] === DOWNLOADED), w.files.has(DOWNLOADED)]

  const missing: [string, GitSays, 'notGit' | 'noGit'][] = [
    ['a folder that is no git project', { exitCode: 128, stderr: NOT_A_REPO }, 'notGit'],
    ['a computer without git', notStarted('git', NOT_FOUND), 'noGit'],
    ['a Mac whose git is only a stand-in', { exitCode: 1, stderr: 'xcode-select: note: No developer tools were found, requesting install.\n' }, 'noGit'],
    ['a Mac whose developer tools are gone', { exitCode: 1, stderr: 'xcrun: error: invalid active developer path (/Library/Developer/CommandLineTools), missing xcrun at: /Library/Developer/CommandLineTools/usr/bin/xcrun\n' }, 'noGit'],
  ]
  for (const [name, git, key] of missing) {
    test(`T-164 (${lang}): ${name} is said before anything is downloaded, with what to do; once that is done, Try again goes on`, options, async ($, on) => {
      const blocked: Blocked = { git, asked: [] }
      const { ui, clock, world: w } = await setupPane($, standBefore(on, blocked), 'fine')
      expect(await isSaid(ui, says[key])).toBe(true)
      expect(nothingGot(w)).toEqual([[], [], [], false])
      // Git is only asked, in its own English words, and nothing is made of the folder for the person.
      expect(blocked.asked).toEqual([{ argv: ['git', 'rev-parse', '--git-dir'], env: { LC_ALL: 'C' } }])
      expect(w.ran.some(argv => argv.includes('init'))).toBe(false)
      expect(await ui.find({ key: 'setup:apply' })).toBeUndefined()
      // Pressed too early, it says the same, and still downloads nothing.
      await ui.press({ key: 'setup:retry' })
      expect(await isSaid(ui, says[key])).toBe(true)
      expect(nothingGot(w)).toEqual([[], [], [], false])
      blocked.git = { exitCode: 0, stdout: '.git\n' }
      await ui.press({ key: 'setup:retry' })
      for (let i = 0; i < 20 && !(await ui.find({ key: 'setup:apply' })); i++) await clock.advance(100)
      expect(await ui.find({ key: 'setup:apply' })).toBeDefined()
      expect(curlRuns(w).length).toBe(2)
      await ui.unmount()
    })
  }

  const unclear: [string, GitSays][] = [
    ['an owner git does not trust', { exitCode: 128, stderr: "fatal: detected dubious ownership in repository at 'C:/Users/dev/Projects/Acme'\n" }],
    ['a git that is too slow', { deny: '$.process.run(git) aborted: still running after 10000ms' }],
    ['a git that may not be started', notStarted('git', 'EPERM: operation not permitted')],
  ]
  for (const [name, git] of unclear) {
    test(`T-164 (${lang}): ${name} is not called a folder without git: setup goes on, and the core looks for itself`, options, async ($, on) => {
      const blocked: Blocked = { git, asked: [] }
      const { ui, world: w } = await setupPane($, standBefore(on, blocked), 'fine')
      expect(await ui.find({ key: 'setup:apply' })).toBeDefined()
      expect(curlRuns(w).length).toBe(2)
      await ui.unmount()
    })
  }

  test(`T-164 (${lang}): where git did not say and the core finds no project either, the card says that, not that the folder is no git project`, options, async ($, on) => {
    const blocked: Blocked = { git: unclear[0]![1], core: () => ({ exitCode: 1, stdout: '{"error":"notGit"}\n' }), asked: [] }
    const { ui } = await setupPane($, standBefore(on, blocked), 'fine')
    expect(await isSaid(ui, says.gitUnclear)).toBe(true)
    expect(await isSaid(ui, says.notGit)).toBe(false)
    expect(await ui.find({ key: 'setup:retry' })).toBeDefined()
    await ui.unmount()
  })

  for (const why of ['EPERM: operation not permitted', 'EACCES: permission denied', 'EUNKNOWN: unknown error', 'UNKNOWN: unknown error']) {
    test(`T-164 (${lang}): a checked program this computer does not let run has its own message (${why.split(':')[0]}), and can be tried again`, options, async ($, on) => {
      const blocked: Blocked = { core: () => notStarted(DOWNLOADED, why), asked: [] }
      const { ui } = await setupPane($, standBefore(on, blocked), 'fine')
      expect([await isSaid(ui, says.cannotRun), await isSaid(ui, says.init)]).toEqual([true, false])
      blocked.core = undefined
      await ui.press({ key: 'setup:retry' })
      expect(await ui.find({ key: 'setup:apply' })).toBeDefined()
      await ui.unmount()
    })
  }

  test(`T-164 (${lang}): a checked program that is taken away as it starts (an antivirus) has the same message`, options, async ($, on) => {
    const blocked: Blocked = { asked: [] }
    // What Windows answers for a program that is not there any more: exit code 1, and nothing the core said.
    blocked.core = () => {
      blocked.isGone = true

      return { exitCode: 1, stderr: 'is not recognized as an internal or external command' }
    }
    const { ui } = await setupPane($, standBefore(on, blocked), 'fine')
    expect([await isSaid(ui, says.cannotRun), await isSaid(ui, says.init)]).toEqual([true, false])
    await ui.unmount()
  })

  /** The core's program is taken away as it starts (`isBegun`: only once it was at work, which its install lock tells). */
  const takenAway = (blocked: Blocked, files: Files, isBegun: boolean) => () => {
    blocked.isGone = true
    if (isBegun) files.set('C:/home/.project-pm/install-log.json.lock', '1 acme')

    return { exitCode: 1 }
  }
  for (const isBegun of [false, true]) {
    const outcome = isBegun ? 'once it was at work keeps the message it had, as something may be changed' : 'as it starts has the same message'
    const expected = [!isBegun, isBegun]

    test(`T-164 (${lang}): a program taken away at Update ${outcome}`, options, async ($, on) => {
      const blocked: Blocked = { asked: [] }
      const log = { version: '1.1.0', entries: [{ kind: 'mcp', command: ['C:\\home\\.project-pm\\bin\\project-pm-1.1.0.exe', 'mcp'] }, { kind: 'text', project: projectKey(PROJECT) }] }
      const { ui, world: w } = await setupPane($, standBefore(on, blocked), 'fine', undefined, log)
      blocked.core = takenAway(blocked, w.files, isBegun)
      await ui.press({ key: 'setup:apply' })
      expect([await isSaid(ui, says.cannotRun), await isSaid(ui, says.update)]).toEqual(expected)
      expect(curlRuns(w).length).toBe(2)
      await ui.unmount()
    })

    test(`T-164 (${lang}): a program taken away at the first Set up ${outcome}`, options, async ($, on) => {
      const blocked: Blocked = { asked: [] }
      const { ui, world: w } = await setupPane($, standBefore(on, blocked), 'fine')
      const away = takenAway(blocked, w.files, isBegun)
      blocked.core = argv => (argv.includes('--yes') ? away() : undefined)
      await ui.press({ key: 'setup:apply' })
      expect([await isSaid(ui, says.cannotRun), await isSaid(ui, says.init)]).toEqual(expected)
      await ui.unmount()
    })

    test(`T-164 (${lang}): a program taken away at Remove setup ${outcome}`, options, async ($, on) => {
      const blocked: Blocked = { asked: [] }
      const { ui, world: w } = await setupPane($, standBefore(on, blocked), 'fine')
      await ui.press({ key: 'setup:apply' })
      blocked.core = takenAway(blocked, w.files, isBegun)
      await ui.press({ key: 'setup:remove' })
      await ui.press({ key: 'setup:remove-yes' })
      expect([await isSaid(ui, says.cannotRun), await isSaid(ui, says.remove)]).toEqual(expected)
      await ui.unmount()
    })
  }

  const ranAndFailed: [string, GitSays][] = [
    ['ran and failed', { exitCode: 1, stderr: 'Error: acme\n' }],
    ['took too long', { deny: `$.process.run(${DOWNLOADED}) aborted: still running after 600000ms` }],
    ['was in use for a moment', notStarted(DOWNLOADED, 'EBUSY: resource busy or locked')],
  ]
  for (const [name, core] of ranAndFailed) {
    test(`T-164 (${lang}): a program that ${name} keeps the message it had`, options, async ($, on) => {
      const blocked: Blocked = { core: () => core, asked: [] }
      const { ui } = await setupPane($, standBefore(on, blocked), 'fine')
      expect([await isSaid(ui, says.cannotRun), await isSaid(ui, says.init)]).toEqual([false, true])
      await ui.unmount()
    })
  }

  test(`T-164 (${lang}): a program that is no longer let run at Set up, or at Remove setup, says so, and nothing is changed`, options, async ($, on) => {
    const blocked: Blocked = { asked: [] }
    const { ui, world: w } = await setupPane($, standBefore(on, blocked), 'fine')
    const refused = () => notStarted(DOWNLOADED, 'EPERM: operation not permitted')
    blocked.core = refused
    await ui.press({ key: 'setup:apply' })
    expect([await isSaid(ui, says.cannotRun), await isSaid(ui, says.init)]).toEqual([true, false])
    blocked.core = undefined
    await ui.press({ key: 'setup:retry' })
    await ui.press({ key: 'setup:apply' })
    const log = w.files.get('C:/home/.project-pm/install-log.json')
    expect(log).toBeDefined()
    blocked.core = refused
    await ui.press({ key: 'setup:remove' })
    await ui.press({ key: 'setup:remove-yes' })
    expect([await isSaid(ui, says.cannotRun), await isSaid(ui, says.remove)]).toEqual([true, false])
    expect(w.files.get('C:/home/.project-pm/install-log.json')).toBe(log)
    await ui.unmount()
  })
}

test('T-74: the core version a project runs is the oldest program its settings start, else the log\'s', () => {
  const key = projectKey(PROJECT)
  const mcp = (v: string) => ({ kind: 'mcp', command: [`C:\\home\\.project-pm\\bin\\project-pm-${v}.exe`, 'mcp'] })
  expect(installedCoreVersion({ version: '1.2.0', entries: [mcp('1.3.3'), { kind: 'hooks', command: 'C:/home/.project-pm/bin/project-pm-1.3.3.exe' }] }, key)).toBe('1.3.3')
  // This project's git hook still starts the older one; another project's does not count.
  expect(installedCoreVersion({ version: '1.3.3', entries: [mcp('1.3.3'), { kind: 'prepush', project: key, command: '"C:/x/project-pm-1.2.0.exe"' }] }, key)).toBe('1.2.0')
  expect(installedCoreVersion({ version: '1.3.3', entries: [mcp('1.3.3'), { kind: 'prepush', project: 'elsewhere', command: '"C:/x/project-pm-1.2.0.exe"' }] }, key)).toBe('1.3.3')
  // An old program copy left in bin is not what runs.
  expect(installedCoreVersion({ version: '1.3.3', entries: [{ kind: 'copy', file: 'C:/x/project-pm-1.2.0.exe' }, mcp('1.3.3')] }, key)).toBe('1.3.3')
  expect(installedCoreVersion({ version: '1.2.0', entries: [{ kind: 'mcp', command: ['node', 'project-pm.cjs', 'mcp'] }] }, key)).toBe('1.2.0')
  expect(installedCoreVersion(null, key)).toBeNull()
  expect([isOlderVersion('1.2.0', '1.3.3'), isOlderVersion('1.10.0', '1.9.9'), isOlderVersion('1.3.3', '1.3.3'), isOlderVersion('x', '1.0.0')]).toEqual([true, false, false, false])
})

test('T-51: a project set up before shows Remove setup, and gets no program', ZH, async ($, on) => {
  const files: Files = new Map()
  files.set(PROJECT_FILE, JSON.stringify({ key: projectKey(PROJECT), name: 'Acme', path: PROJECT, pmId: 'local_pm', isDismissed: false, ledger: [], nextId: 1 }))
  files.set('C:/home/.project-pm/install-log.json', JSON.stringify({ version: '1.2.0', entries: [{ kind: 'text', project: projectKey(PROJECT) }] }))
  const ran: (readonly string[])[] = []
  const clock = mock.clock(on, { now: NOW })
  world(on, 'local_pm', files, [], argv => {
    ran.push(argv)

    return null
  })
  await $.session.start(START)
  await clock.advance(400)
  const ui = await $.ui.mount({ plugin: 'project-pm', surface: 'desktop', component: 'Pane', requestId: 'project-pm', props: PANE_PROPS } as never)
  await ui.press({ key: 'tab:settings' })
  for (let i = 0; i < 20 && !(await ui.find({ key: 'setup:remove' })); i++) await clock.advance(100)
  expect(await ui.find({ type: 'Text', text: 'Project PM 已經設定好。' })).toBeDefined()
  expect(await ui.find({ key: 'setup:remove' })).toBeDefined()
  expect(ran.some(argv => /curl/.test(argv[0] ?? ''))).toBe(false)
  await ui.unmount()
})

test('the PM session draws its creature in the band above the prompt, small, and large once opened; the pane draws neither it nor the galaxy and timeline (T-88, T-92)', ZH, async ($, on) => {
  const files: Files = new Map()
  const day = 86_400_000
  const item = (id: number, status: string) => ({ id, text: `項目 ${id}`, owner: null, status, note: '', createdAt: NOW - 30 * day, updatedAt: NOW - (10 - id) * day, ...(status === 'done' ? { closedAt: NOW - (10 - id) * day } : {}) })
  files.set(PROJECT_FILE, JSON.stringify({ key: projectKey(PROJECT), name: 'Acme 商店後台', path: PROJECT, pmId: 'local_pm', isDismissed: false, ledger: [item(1, 'done'), item(2, 'done'), item(3, 'open')], nextId: 4, releases: [{ tag: 'v0.1.0', at: NOW - 5 * day }] }))
  const clock = mock.clock(on, { now: NOW })
  world(on, 'local_pm', files, [], () => null, [], [], { reads: 0, calls: [], sessions: [] })
  await $.session.start(START)
  await clock.advance(400)

  const band = await $.ui.mount({
    plugin: 'project-pm',
    surface: 'desktop',
    component: 'AbovePrompt',
    props: { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 12, bodyColumns: 118, scroll: { offset: 0, bodyRows: 11 } },
  } as never)
  setLang('zh-TW')
  const sky = await band.find({ type: 'Svg' })
  expect(sky).toBeDefined()
  expect(sky!.props.isInteractive).toBe(true)
  // Small beside two lines of words (T-179), its one open item said to those who hear it: 項目 3, nobody's yet (T-116).
  expect([sky!.props.width, sky!.props.height]).toEqual([104, 84])
  expect(String(sky!.props.source)).toContain('class="og"')
  expect(String(sky!.props.alt)).toContain('工作項目進度：T-03 項目 3：0%・未指派。')
  expect(String(sky!.props.alt)).toContain('、1 次發布')
  expect(await band.find({ key: 'band:growth' })).toBeUndefined()
  // Two items done, one release, 30 days (X ≈ 10.1): a spore at K 0.04, a colony next; said in words once it is opened.
  await band.press({ key: 'band:toggle' })
  const large = await band.find({ type: 'Svg' })
  expect(Number(large!.props.width)).toBeGreaterThan(300)
  expect(String(large!.props.source)).toContain('class="og"')
  const growth = String((await band.find({ key: 'band:growth' }))?.text)
  for (const said of ['K 0.04', t('organism.stage.1')]) expect(growth).toContain(said)
  expect(String((await band.find({ key: 'band:age' }))?.text)).toContain('1 次發布')
  await band.unmount()

  const pane = await $.ui.mount({
    plugin: 'project-pm',
    surface: 'desktop',
    component: 'Pane',
    requestId: 'project-pm',
    props: { title: 'PM', isFocused: false, bodyColumns: 44, placement: 'dock', scroll: { offset: 0, bodyRows: 40 } },
  } as never)
  // The pane draws neither the galaxy nor the timeline, nor the legend or a button per body.
  const svgs = (await pane.findAll({ type: 'Svg' })).map(one => String(one.props.source))
  expect(svgs.some(source => source.includes('class="gx-svg') || source.includes('class="og') || source.includes(`>${t('cosmic.title')}</text>`))).toBe(false)
  expect(await pane.find({ key: 'gx:legend' })).toBeUndefined()
  expect(await pane.find({ type: 'Text', text: t('galaxy.legend') })).toBeUndefined()
  expect((await pane.findAll({ type: 'Button' })).some(one => String(one.props.key ?? '').startsWith('gx:'))).toBe(false)
  // The rest of the board stays: the share done, and the work.
  for (const key of ['kpi', `section:${projectKey(PROJECT)}`]) expect(await pane.find({ key })).toBeDefined()
  await pane.unmount()
})

// ── T-117: a reply the harness puts a marker line before ──

const MARKER = '<artifact-content-authored-by-others/>'
const ESCAPED_MARKER = '&lt;artifact-content-authored-by-others/&gt;'

test('a first line is the first real one after the marker lines the harness adds; ordinary replies read as before (T-117)', () => {
  expect(firstLine(`${MARKER}\n[done, 3fa1c2e] x\nmore`)).toBe('[done, 3fa1c2e] x')
  expect(firstLine(`\n${ESCAPED_MARKER}\n\n ${MARKER} \n[blocked] needs a login`)).toBe('[blocked] needs a login')
  expect(markersOf(`\n${ESCAPED_MARKER}\n\n ${MARKER} \n[done] x\n${MARKER}`)).toEqual([ESCAPED_MARKER, MARKER])
  // Nothing but a marker: it is all there is to show.
  expect(firstLine(MARKER)).toBe(MARKER)
  // Not a marker: words on its line, a tag that opens or closes a part, one of HTML's own, a marker further down.
  for (const line of [`${MARKER} [done] x`, '<details>', '</details>', '<br/>', '[done] a <b-c/> tag', '<b-c/> <d-e/>']) {
    expect(firstLine(`${line}\n${MARKER}\nmore`)).toBe(line)
    expect(markersOf(`${line}\n${MARKER}\nmore`)).toEqual([])
  }
})

for (const lang of ['zh', 'en'] as const) {
  for (const marker of [MARKER, ESCAPED_MARKER]) {
    test(`a marker line before an agent's reply hides neither its status, commit nor summary, and the PM still reads it (T-117, ${lang}, ${marker === MARKER ? 'plain' : 'escaped'})`, { options: { language: lang === 'zh' ? 'zh-TW' : 'en' } }, async ($, on) => {
      const files: Files = new Map()
      mock.clock(on, { now: NOW })
      const w = agentWorld(on, files, settlingGit(new Set(), { '3fa1c2e': '  worktree-agent-a1' }))
      await $.session.start(START)
      setLang(lang === 'zh' ? 'zh-TW' : 'en')
      const agents = () => JSON.parse(files.get(`${DIR}/sessions/local_pm.json`)!).agents as { state: string; commit?: string; result?: string; detail?: string }[]
      const summary = lang === 'zh' ? '匯出欄位依範本排序' : 'Export columns follow the template'
      const asks = lang === 'zh' ? '要一起改匯入嗎？' : 'Change the import too?'
      for (const n of [1, 2]) await $.tool.call({ tool: 'Agent', tool_use_id: `call-${n}`, description: `T-1${n} x`, prompt: 'x', subagent_type: 'general-purpose' } as never)
      const reply = `${marker}\n[done, 3fa1c2e] ${summary}\nHow: …`
      await $.prompt.submit({ text: notice('a1', reply, worktreeOf('a1')), isMeta: true } as never)
      expect(agents()[0]).toMatchObject({ state: 'verify', commit: '3fa1c2e', result: `[done, 3fa1c2e] ${summary}` })
      const kept = `${DIR}/reports/agents/a1.md`
      expect(files.get(kept)).toBe(`${reply}\n`)
      expect(w.seen.at(-1)).toContain(`<result>${marker}\n[done, 3fa1c2e] ${summary}\n${t('agent.detailLine', { path: kept })}</result>`)
      await $.prompt.submit({ text: notice('a2', `${marker}\n[waiting_user] ${asks}`), isMeta: true } as never)
      expect(agents()[1]).toMatchObject({ state: 'decide', result: `[waiting_user] ${asks}` })
      const board = String(((await $.tool.call({ tool: 'mcp__project-pm__board' } as never)) as { result?: unknown }).result)
      expect(board).toContain(`[done, 3fa1c2e] ${summary}`)
      expect(board).toContain(t('board.attention.agentDecide', { name: 'T-12 x', line: `[waiting_user] ${asks}` }))
    })
  }
}

// ── T-114 (A): an agent that changed code and whose report names no commit ──

const A_TIP = '7c1d2e3f4a5b6c7d8e9f0a1b2c3d4e5f6a7b8c9d'
const A_ITEM = { id: 1, text: 'Acme coupon field', owner: 'agent:a1', status: 'open', note: '', createdAt: NOW - 1000, updatedAt: NOW - 1000 }

/** What git finds of one agent's worktree: its branch's tip (null: no such branch), its commits not in HEAD, its changes. */
type LeftGit = {
  tip: string | null
  cherry: string
  status: string
  isSilent?: boolean
  isTypo?: boolean
  committedAt?: number
  /** `git cherry` asked of one commit alone (`<commit>^`), and of what came after a commit; absent, `cherry`. */
  cherryOfOne?: string
  cherryAfter?: string
}

/** The PM and one agent that ended with `reply`; `git` is what it left, and changes as the test goes. */
async function leftWorld($: Parameters<TestBody>[0], on: On, lang: 'zh' | 'en', git: LeftGit, reply: string, opts: { hasFolder?: boolean; extra?: string; type?: string } = {}) {
  const files: Files = new Map()
  const clock = mock.clock(on, { now: NOW })
  const w = agentWorld(on, files, argv => {
    if (argv[1] === 'rev-parse' && argv[2] === '--is-inside-work-tree') return { exitCode: 0, stdout: 'true' }
    if (git.isSilent) return null
    const ref = String(argv.at(-1))
    if (argv[1] === 'rev-parse' && /\^\{commit\}$/.test(ref)) return git.isTypo ? { exitCode: 1, stdout: '' } : { exitCode: 0, stdout: A_TIP }
    if (argv[1] === 'rev-parse') return git.tip ? { exitCode: 0, stdout: git.tip } : { exitCode: 1, stdout: '' }
    if (argv[1] === 'merge-base') return { exitCode: git.cherry.includes('+') ? 1 : 0, stdout: '' }
    if (argv[1] === 'cherry') return { exitCode: 0, stdout: (argv[4]?.endsWith('^') ? git.cherryOfOne : argv[4] ? git.cherryAfter : undefined) ?? git.cherry }
    if (argv[1] === 'branch') return { exitCode: 0, stdout: git.tip ? '  worktree-agent-a1' : '' }
    if (argv[1] === 'log' && argv[2] === '--no-walk') return { exitCode: 0, stdout: argv.slice(4).map(() => String(Math.floor((git.committedAt ?? NOW) / 1000))).join('\n') }
    if (argv.includes('status')) return { exitCode: 0, stdout: git.status }
    return null
  })
  files.set(PROJECT_FILE, JSON.stringify({ ...JSON.parse(files.get(PROJECT_FILE)!), ledger: [A_ITEM], nextId: 2 }))
  if (opts.hasFolder !== false) files.set('C:/w/.claude/worktrees/agent-a1/.git', 'gitdir: x')
  await $.session.start(START)
  setLang(lang === 'zh' ? 'zh-TW' : 'en')
  await $.tool.call({ tool: 'Agent', tool_use_id: 'call-1', description: 'T-01 Coupon field', prompt: 'x', subagent_type: opts.type ?? 'general-purpose' } as never)
  await clock.advance(1000)
  await $.prompt.submit({ text: notice('a1', reply, opts.extra ?? worktreeOf('a1')), isMeta: true } as never)
  const agent = () => JSON.parse(files.get(`${DIR}/sessions/local_pm.json`)!).agents[0] as { state: string; commit?: string; uncommitted?: number; [k: string]: unknown }
  const call = async (tool: string, input: object = {}) => String(((await $.tool.call({ tool: `mcp__project-pm__${tool}`, ...input } as never)) as { result?: unknown }).result)
  const close = () => call('ledger', { action: 'update', id: 1, status: 'done', qa: 'pass', qa_by: 'agent:q1' })
  const status = () => (JSON.parse(files.get(PROJECT_FILE)!).ledger as { status: string }[])[0]!.status
  const pane = async () => {
    const ui = await $.ui.mount({ plugin: 'project-pm', surface: 'desktop', component: 'Pane', requestId: 'project-pm', props: { title: 'PM', isFocused: false, bodyColumns: 44, placement: 'dock', scroll: { offset: 0, bodyRows: 60 } } } as never)
    const { all } = await wholeBoard(ui)
    await ui.unmount()

    return all
  }
  const drawn = async () => {
    const band = await $.ui.mount({ plugin: 'project-pm', surface: 'desktop', component: 'AbovePrompt', props: BAND_PROPS } as never)
    const alt = String((await band.find({ type: 'Svg' }))?.props.alt ?? '')
    await band.unmount()

    return alt
  }

  return { files, clock, seen: w.seen, agent, board: () => call('board'), ledger: (input: object) => call('ledger', input), close, status, pane, drawn }
}

for (const lang of ['zh', 'en'] as const) {
  const options = { options: { language: lang === 'zh' ? 'zh-TW' : 'en' } } as const
  const left = (commit: string) => t('agent.left.commit', { commit, branch: 'worktree-agent-a1' })
  const files2 = () => t('agent.left.files', { n: 2, path: 'C:/w/.claude/worktrees/agent-a1' })

  test(`T-114 A (${lang}): commits an agent's report does not name are found on its branch: the item awaits QA and closes once all of them are merged`, options, async ($, on) => {
    const git: LeftGit = { tip: A_TIP, cherry: `+ 1111111111111111111111111111111111111111\n+ ${A_TIP}`, status: '' }
    const w = await leftWorld($, on, lang, git, lang === 'zh' ? '[done] 改好了，測試通過' : '[done] fixed, tests pass')
    expect(w.agent()).toMatchObject({ state: 'verify', commit: '7c1d2e3' })
    // The PM is told with the notice itself, and on the board.
    expect(w.seen.at(-1)).toContain(left('7c1d2e3'))
    const board = await w.board()
    expect(board).toContain(t('board.attention.agentLeft', { state: t('agent.state.verify'), name: 'T-01 Coupon field', left: left('7c1d2e3') }))
    expect(board).toContain(lang === 'zh' ? '- [待 QA] T-01' : '- [Awaiting QA] T-01')
    const refused = await w.close()
    expect(refused).toContain(left('7c1d2e3'))
    expect(refused).toContain('agent_done')
    expect(w.status()).toBe('open')
    // Only the last commit was picked over: the other is still left out.
    git.cherry = `+ 1111111111111111111111111111111111111111\n- ${A_TIP}`
    await w.clock.advance(31_000)
    expect(w.agent().state).toBe('verify')
    expect(await w.close()).toContain(left('7c1d2e3'))
    git.cherry = ''
    await w.close()
    expect(w.agent().state).toBe('done')
    expect(w.status()).toBe('done')
  })

  test(`T-114 A (${lang}): found commits the PM explicitly drops no longer hold the close; a branch deleted without a word still does`, options, async ($, on) => {
    const git: LeftGit = { tip: A_TIP, cherry: `+ ${A_TIP}`, status: '' }
    const w = await leftWorld($, on, lang, git, '[done] x')
    // Its branch and folder deleted unmerged: let go on the board, but nobody said so.
    git.tip = null
    w.files.delete('C:/w/.claude/worktrees/agent-a1/.git')
    await w.clock.advance(31_000)
    expect(w.agent().state).toBe('dropped')
    await w.close()
    expect(w.status()).toBe('open')
    await w.ledger({ action: 'agent_done', agent: 'a1', status: 'dropped' })
    await w.close()
    expect(w.status()).toBe('done')
  })

  test(`T-114 A (${lang}): changes an agent left uncommitted are shown and hold the close, and are no delivery`, options, async ($, on) => {
    const git: LeftGit = { tip: A_TIP, cherry: '', status: ' M src/coupon.ts\n?? src/coupon.test.ts' }
    const w = await leftWorld($, on, lang, git, '[done] x')
    expect(w.agent()).toMatchObject({ state: 'verify', uncommitted: 2 })
    expect(w.agent().commit).toBe(undefined)
    expect(w.seen.at(-1)).toContain(files2())
    const board = await w.board()
    expect(board).toContain(t('board.attention.agentLeft', { state: t('agent.state.uncommitted'), name: 'T-01 Coupon field', left: files2() }))
    expect(board).not.toContain(lang === 'zh' ? '[待 QA]' : '[Awaiting QA]')
    expect(await w.pane()).toContain(t('agent.state.uncommitted'))
    // No later step than it is at: started, and stopped there.
    expect(await w.drawn()).toContain(t('progress.at', { pct: 25, step: t('progress.step.stopped') }))
    expect(await w.close()).toContain(files2())
    expect(w.status()).toBe('open')
    // It is asked to commit, and does: the commit is found at the next check.
    Object.assign(git, { cherry: `+ ${A_TIP}`, status: '' })
    await w.clock.advance(31_000)
    expect(w.agent()).toMatchObject({ state: 'verify', commit: '7c1d2e3' })
    expect(w.agent().uncommitted).toBe(undefined)
  })

  for (const [name, reply] of [['found on its branch', '[done] x'], ['named by its report', '[done, 7c1d2e3] x']] as const) {
    test(`T-116 (${lang}): a merged commit with changes left beside it: its item and its row say the same step (${name})`, options, async ($, on) => {
      const git: LeftGit = { tip: A_TIP, cherry: `+ ${A_TIP}`, status: ' M a.ts\n M b.ts' }
      const w = await leftWorld($, on, lang, git, reply)
      const awaiting = lang === 'zh' ? '[待 QA]' : '[Awaiting QA]'
      const [waiting, stopped] = [t('progress.at', { pct: 70, step: t('progress.step.waitingQa') }), t('progress.at', { pct: 50, step: t('progress.step.stopped') })]
      // Not merged yet: there is a commit to check.
      expect(await w.board()).toContain(awaiting)
      expect(await w.drawn()).toContain(waiting)
      git.cherry = ''
      await w.clock.advance(95_000)
      const board = await w.board()
      expect(board).toContain(t('agent.state.uncommitted'))
      expect(board).not.toContain(awaiting)
      const pane = await w.pane()
      expect(pane).toContain(t('agent.state.uncommitted'))
      expect(pane).toContain(t('work.step.stopped'))
      expect(pane).not.toContain(t('work.step.waitingQa'))
      const drawn = await w.drawn()
      expect(drawn).toContain(stopped)
      expect(drawn).not.toContain(waiting)
    })
  }

  test(`T-114 A (${lang}): while git gives no answer, what an agent left is not known, and that is no delivery`, options, async ($, on) => {
    const git: LeftGit = { tip: A_TIP, cherry: '', status: '', isSilent: true }
    const w = await leftWorld($, on, lang, git, '[done] x')
    const unread = t('agent.left.unread', { branch: 'worktree-agent-a1' })
    expect(w.agent().state).toBe('verify')
    expect(await w.board()).toContain(unread)
    expect(await w.board()).not.toContain(lang === 'zh' ? '[待 QA]' : '[Awaiting QA]')
    expect(await w.close()).toContain(unread)
    // It answers: nothing was changed, and the item closes as it always did.
    git.isSilent = false
    await w.close()
    expect([w.agent().state, w.status()]).toEqual(['done', 'done'])
  })

  test(`T-114 A (${lang}): a report whose commit git does not know (mistyped) goes by the branch it left`, options, async ($, on) => {
    const git: LeftGit = { tip: A_TIP, cherry: `+ ${A_TIP}`, status: '', isTypo: true }
    const w = await leftWorld($, on, lang, git, '[done, 3fa1c2e] x')
    await w.clock.advance(31_000)
    expect(w.agent()).toMatchObject({ state: 'verify', commit: '7c1d2e3' })
    expect(await w.close()).toContain(left('7c1d2e3'))
  })

  test(`T-114 A (${lang}): a commit the report names is followed as before, and changes left beside it are said`, options, async ($, on) => {
    const git: LeftGit = { tip: A_TIP, cherry: `+ ${A_TIP}`, status: ' M a.ts\n M b.ts' }
    const w = await leftWorld($, on, lang, git, '[done, 7c1d2e3] x')
    expect(w.agent()).toMatchObject({ state: 'verify', commit: '7c1d2e3', uncommitted: 2 })
    const board = await w.board()
    expect(board).toContain(t('board.attention.agentVerify', { name: 'T-01 Coupon field', commit: '7c1d2e3', branch: 'worktree-agent-a1' }))
    expect(board).toContain(files2())
    git.cherry = ''
    await w.close()
    expect([w.agent().state, w.status()]).toEqual(['verify', 'open'])
    git.status = ''
    await w.close()
    expect([w.agent().state, w.status()]).toEqual(['done', 'done'])
  })

  test(`T-114 A (${lang}): changes left beside a commit the report names hold the close after that commit is merged, and are said alone`, options, async ($, on) => {
    const git: LeftGit = { tip: A_TIP, cherry: `+ ${A_TIP}`, status: ' M a.ts\n M b.ts' }
    const w = await leftWorld($, on, lang, git, '[done, 7c1d2e3] x')
    // Merged with nobody asking for a close, and several checks since: still there, on the board and the pane.
    git.cherry = ''
    await w.clock.advance(95_000)
    const board = await w.board()
    expect(board).toContain(t('board.attention.agentLeft', { state: t('agent.state.uncommitted'), name: 'T-01 Coupon field', left: files2() }))
    expect(board).not.toContain(t('board.attention.agentVerify', { name: 'T-01 Coupon field', commit: '7c1d2e3', branch: 'worktree-agent-a1' }))
    expect(await w.pane()).toContain(t('agent.state.uncommitted'))
    const refused = await w.close()
    expect(refused).toContain(files2())
    expect(refused).not.toContain(left('7c1d2e3'))
    expect(refused).toContain('agent_done')
    expect(w.status()).toBe('open')
    // Git says nothing for a round: nothing is let go.
    git.isSilent = true
    await w.close()
    expect(w.status()).toBe('open')
    git.isSilent = false
    // They are committed on the branch: the new commit is to be merged too.
    Object.assign(git, { tip: '8d2e3f4a5b6c7d8e9f0a1b2c3d4e5f6a7b8c9d0e', cherry: '+ 8d2e3f4a5b6c7d8e9f0a1b2c3d4e5f6a7b8c9d0e', status: '' })
    expect(await w.close()).toContain(left('8d2e3f4'))
    expect(w.status()).toBe('open')
    git.cherry = ''
    await w.close()
    expect([w.agent().state, w.status()]).toEqual(['done', 'done'])
  })

  test(`T-114 A (${lang}): changes left beside a merged commit no longer hold the close once the PM drops them`, options, async ($, on) => {
    const git: LeftGit = { tip: A_TIP, cherry: '', status: ' M a.ts\n M b.ts' }
    const w = await leftWorld($, on, lang, git, '[done, 7c1d2e3] x')
    await w.close()
    expect(w.status()).toBe('open')
    await w.ledger({ action: 'agent_done', agent: 'a1', status: 'dropped' })
    await w.close()
    expect(w.status()).toBe('done')
  })

  test(`T-114 A (${lang}): once those changes are gone, a commit before the one picked over holds nothing, as before`, options, async ($, on) => {
    // The PM took the reported commit alone: the branch's first commit stays out, and says nothing here.
    const git: LeftGit = { tip: A_TIP, cherry: `+ 1111111111111111111111111111111111111111\n- ${A_TIP}`, cherryOfOne: `- ${A_TIP}`, cherryAfter: '', status: ' M a.ts\n M b.ts' }
    const w = await leftWorld($, on, lang, git, '[done, 7c1d2e3] x')
    const refused = await w.close()
    expect(refused).toContain(files2())
    expect(refused).not.toContain(left('7c1d2e3'))
    expect(w.status()).toBe('open')
    git.status = ''
    await w.close()
    expect([w.agent().state, w.status()]).toEqual(['done', 'done'])
  })

  for (const [name, git, opts] of [
    ['its worktree left as it was', { tip: A_TIP, cherry: '', status: '' }, {}],
    ['its worktree and branch cleaned up', { tip: null, cherry: '', status: '' }, { hasFolder: false }],
    // Commits the project's folder lacks, all made before the agent began: its worktree was cut from a branch ahead of it.
    ['its worktree cut from another branch, ahead of the project folder', { tip: A_TIP, cherry: `+ ${A_TIP}`, status: '', committedAt: NOW - 86_400_000 }, {}],
    ['no worktree in its notice', { tip: null, cherry: `+ ${A_TIP}`, status: ' M a.ts' }, { extra: '' }],
    ['one that only reads', { tip: null, cherry: `+ ${A_TIP}`, status: ' M a.ts' }, { extra: '', type: 'Explore' }],
  ] as [string, LeftGit, { hasFolder?: boolean; extra?: string; type?: string }][]) {
    test(`T-114 A (${lang}): an agent that changed nothing closes as before (${name})`, options, async ($, on) => {
      const w = await leftWorld($, on, lang, git, '[done] looked, nothing to change', opts)
      expect(w.agent().state).toBe('done')
      expect(w.seen.at(-1)).toContain('<result>[done] looked, nothing to change</result>')
      await w.close()
      expect(w.status()).toBe('done')
    })
  }
}

// ── T-114 (B): a report of done made after a background program was started ──

const BACK_AT = NOW - 1_200_000
const BACK = [{ id: 'b1', label: 'acme dev server', at: BACK_AT }]

test('T-114 B: a report of done counts over a background program started before it; no report, an older one or one that waits on CI or a release does not', ZH, async () => {
  const one = { id: 'x', title: 't', cwd: PROJECT, isRunning: false, lastActivityAt: new Date(NOW - 600_000).toISOString(), isPinned: false, hasOpenPr: false }
  const status = (report: object | undefined, extra: object = {}) => statusOf(one, track('x', { lastAnswer: 'ok', background: BACK, ...(report ? { report, reportAt: NOW - 600_000 } : {}), ...extra }) as never, undefined, NOW)
  const done = { status: 'done', summary: 'Coupon field added, tests pass' }
  for (const report of [done, { ...done, delivery: 'released' }, { ...done, delivery: 'not_needed' }]) expect(status(report)).toBe('done')
  // No report, or one made before the program was started (or in the same moment): it waits, as before.
  expect(status(undefined)).toBe('waiting')
  expect(status(done, { reportAt: BACK_AT - 1 })).toBe('waiting')
  expect(status(done, { reportAt: BACK_AT })).toBe('waiting')
  expect(status(done, { background: [...BACK, { id: 'b2', label: 'load test', at: NOW - 300_000 }] })).toBe('waiting')
  // It says CI or the release is still to come: in its delivery, its CI, or its own words.
  for (const extra of [{ delivery: 'pending' }, { ci: 'pending' }, { ci: 'CI is still running' }, { summary: '已推送，CI 還在跑' }, { summary: 'Pushed; waiting for CI' }, { summary: '改好了\n交付：待發布' }, { summary: 'Fixed\nDelivery: pending' }]) expect(status({ ...done, ...extra })).toBe('waiting')
  // Any other report is as before.
  expect(status({ status: 'in_progress', summary: 'x' })).toBe('waiting')
  expect(status({ status: 'waiting_user', summary: 'x' })).toBe('asking')
  // The other conditions still hold.
  expect(status(done, { plan: [{ content: 'Write the tests', status: 'pending' }] })).toBe('open')
})

for (const lang of ['zh', 'en'] as const) {
  const options = { options: { language: lang === 'zh' ? 'zh-TW' : 'en' } } as const
  for (const [when, reportAt] of [['before', BACK_AT - 60_000], ['after', NOW - 600_000]] as const) test(`T-114 B (${lang}): an item whose owner reported done ${when} its program was started, and the program on the board and the pane`, options, async ($, on) => {
    const files: Files = new Map()
    files.set(PROJECT_FILE, JSON.stringify({ key: projectKey(PROJECT), name: 'Acme 商店後台', path: PROJECT, pmId: 'local_pm', isDismissed: false, ledger: [limitItem(1, 'local_open')], nextId: 2 }))
    files.set(`${DIR}/sessions/local_open.json`, JSON.stringify(track('local_open', { report: { status: 'done', delivery: 'not_needed', summary: 'Coupon field added' }, reportAt, background: BACK })))
    const clock = mock.clock(on, { now: NOW })
    world(on, 'local_pm', files)
    await $.session.start(START)
    setLang(lang === 'zh' ? 'zh-TW' : 'en')
    await clock.advance(400)
    const call = async (tool: string, input: object = {}) => String(((await $.tool.call({ tool: `mcp__project-pm__${tool}`, ...input } as never)) as { result?: unknown }).result)
    const close = () => call('ledger', { action: 'update', id: 1, status: 'done', qa: 'pass', qa_by: 'agent:q1' })
    const status = () => JSON.parse(files.get(PROJECT_FILE)!).ledger[0].status
    const background = t('board.background', { n: 1, tasks: t('board.backgroundTask', { label: 'acme dev server', ago: ago(BACK_AT, NOW) }) })
    if (when === 'before') {
      expect(await call('board')).toContain(background)
      expect(await close()).toContain(t('blocker.why.waiting'))
      expect(status()).toBe('open')
      return
    }
    expect(await call('board')).not.toContain(`[${t('status.waiting.tag')}]`)
    await close()
    expect(status()).toBe('done')
    // Nothing keeps the session in sight now but its program.
    const shown = await call('board')
    expect(shown).toContain(`[${t('status.done.tag')}] 商品列表頁`)
    expect(shown).toContain(background)
    const ui = await $.ui.mount({ plugin: 'project-pm', surface: 'desktop', component: 'Pane', requestId: 'project-pm', props: { title: 'PM', isFocused: false, bodyColumns: 44, placement: 'dock', scroll: { offset: 0, bodyRows: 60 } } } as never)
    const { texts } = await wholeBoard(ui)
    await ui.unmount()
    expect(texts).toContain(background)
  })
}

test("T-114 D: a session's record says a turn is under way from its start to its end, and no longer", ZH, async ($, on) => {
  const files: Files = new Map()
  const clock = mock.clock(on, { now: NOW })
  world(on, 'local_open', files)
  on('turn.start', ($, e) => ({ turnId: e.turnId }))
  on('turn.complete', () => ({ text: '' }))
  await $.session.start(START)
  const kept = () => JSON.parse(files.get(`${DIR}/sessions/local_open.json`)!) as { turnStartedAt?: number; turnAt: number }
  await $.turn.start({ turnId: 'one' } as never)
  expect(kept().turnStartedAt).toBe(NOW)
  await clock.advance(1_000)
  // An agent's own turns are not the session's.
  await $.turn.start({ turnId: 'sub', agentId: 'a1' } as never)
  expect(kept().turnStartedAt).toBe(NOW)
  await $.turn.complete({ answer: 'Coupon field added.', durationMs: 1, isAborted: false, turnId: 'one', reason: 'answer' })
  expect('turnStartedAt' in kept()).toBe(false)
  expect(kept().turnAt).toBe(NOW + 1_000)
})

// ── T-114 (D): an owner the app no longer lists (archived), by the state it was in when last seen ──

/** Its last turn, 10 minutes ago, as the app's list gave its last activity. */
const GONE_AT = new Date(NOW - 600_000).toISOString()

const RESETS_3PM = { said: '', resets: '3pm (Asia/Taipei)' }

/** The PM and one open item owned by `local_gone`, a session of the kept record `kept` that the app's list no longer holds. */
async function goneWorld($: Parameters<TestBody>[0], on: On, lang: 'zh' | 'en', kept: { track?: object; word?: object; actor?: object }, host: Host = () => null) {
  const files: Files = new Map()
  files.set(PROJECT_FILE, JSON.stringify({ key: projectKey(PROJECT), name: 'Acme 商店後台', path: PROJECT, pmId: 'local_pm', isDismissed: false, ledger: [limitItem(1, 'local_gone')], nextId: 2 }))
  if (kept.track) files.set(`${DIR}/sessions/local_gone.json`, JSON.stringify(track('local_gone', { title: 'Acme coupons', lastAnswer: 'ok', ...kept.track })))
  if (kept.actor) files.set(`${CORE_DIR}/actors/local_gone.json`, JSON.stringify({ id: 'local_gone', tool: 'claude-code', title: 'Acme coupons', cwd: PROJECT, lastSeenAt: NOW - 300_000, reportAt: NOW - 300_000, ...kept.actor }))
  // What the PM's last round kept, from when the app still listed it.
  if (kept.word) files.set(`${DIR}/rounds/local_pm.json`, JSON.stringify({ sessions: { list: SESSIONS, fetchedAt: NOW - 60_000, error: null }, lastWords: { local_gone: { isAsking: false, isWaiting: false, activity: GONE_AT, error: null, ...kept.word } }, ciChecks: {}, pushChecks: {} }))
  const clock = mock.clock(on, { now: NOW })
  world(on, 'local_pm', files, [], host)
  await $.session.start(START)
  setLang(lang === 'zh' ? 'zh-TW' : 'en')
  await clock.advance(400)
  const call = async (tool: string, input: object = {}) => String(((await $.tool.call({ tool: `mcp__project-pm__${tool}`, ...input } as never)) as { result?: unknown }).result)
  const close = (extra: object = {}) => call('ledger', { action: 'update', id: 1, status: 'done', qa: 'pass', qa_by: 'agent:q1', ...extra })
  const status = () => JSON.parse(files.get(PROJECT_FILE)!).ledger[0].status as string
  const pane = async () => {
    const ui = await $.ui.mount({ plugin: 'project-pm', surface: 'desktop', component: 'Pane', requestId: 'project-pm', props: { title: 'PM', isFocused: false, bodyColumns: 44, placement: 'dock', scroll: { offset: 0, bodyRows: 60 } } } as never)
    const { all } = await wholeBoard(ui)
    await ui.unmount()

    return all
  }
  const drawn = async () => {
    const band = await $.ui.mount({ plugin: 'project-pm', surface: 'desktop', component: 'AbovePrompt', props: BAND_PROPS } as never)
    const alt = String((await band.find({ type: 'Svg' }))?.props.alt ?? '')
    await band.unmount()

    return alt
  }

  return { files, call, close, status, pane, drawn }
}

for (const lang of ['zh', 'en'] as const) {
  const options = { options: { language: lang === 'zh' ? 'zh-TW' : 'en' } } as const
  const awaits = lang === 'zh' ? '[待 QA]' : '[Awaiting QA]'
  const step = (name: 'stopped' | 'asking' | 'limit') => t('progress.at', { pct: 25, step: t(`progress.step.${name}`) })
  const UNFINISHED: [string, Parameters<typeof goneWorld>[3], () => { why: string; tag: string; label: string; at: string }][] = [
    ['steps left', { track: { plan: [{ content: 'Write the tests', status: 'in_progress' }] } }, () => ({ why: t('blocker.why.open'), tag: statusText('open', null, 'tag'), label: statusText('open', null, 'label'), at: step('stopped') })],
    ['interrupted', { track: { endedInError: true } }, () => ({ why: t('blocker.why.error'), tag: statusText('open', null, 'tag'), label: statusText('open', null, 'label'), at: step('stopped') })],
    ['reported in progress', { track: { report: { status: 'in_progress', summary: 'Half of it' }, reportAt: NOW - 600_000, background: BACK } }, () => ({ why: t('blocker.why.inProgress'), tag: statusText('open', null, 'tag'), label: statusText('open', null, 'label'), at: step('stopped') })],
    ['a usage limit', { track: { endedInError: true }, word: { said: "You've hit your session limit · resets 3pm (Asia/Taipei)", isError: true } }, () => ({ why: t('blocker.why.limitResumes', { time: '3pm (Asia/Taipei)' }), tag: statusText('limit', RESETS_3PM, 'tag'), label: statusText('limit', RESETS_3PM, 'label'), at: step('limit') })],
    ['waiting for the user', { track: { ask: 'Keep the v1 columns?' } }, () => ({ why: t('blocker.why.asking'), tag: statusText('asking', null, 'tag'), label: statusText('asking', null, 'label'), at: step('asking') })],
    ["waiting for the user, by the core's report", { track: {}, actor: { report: { status: 'waiting_user', summary: 'Keep the v1 columns?' } } }, () => ({ why: t('blocker.why.asking'), tag: statusText('asking', null, 'tag'), label: statusText('asking', null, 'label'), at: step('asking') })],
  ]
  // It waited on its own background work, or was in the middle of a turn: nothing of either goes on, and it never said it was done.
  const open = (why: () => string) => () => ({ why: why(), tag: statusText('open', null, 'tag'), label: statusText('open', null, 'label'), at: step('stopped') })
  const waited = open(() => t('blocker.why.goneWaiting', { tasks: 'acme dev server' }))
  const cut = open(() => t('blocker.why.goneInTurn'))
  const done = (reportAt: number) => ({ report: { status: 'done', delivery: 'not_needed', summary: 'Coupons work' }, reportAt })
  UNFINISHED.push(
    ['waiting on its own background work', { track: { background: BACK } }, waited],
    ['reported done before its background work began', { track: { ...done(BACK_AT - 1000), background: BACK } }, waited],
    ['in the middle of a turn', { track: { ...done(NOW - 700_000), turnAt: NOW - 650_000, planAt: NOW - 650_000, turnStartedAt: NOW - 600_000 } }, cut],
    ['in the middle of its first turn', { track: { lastAnswer: '', turnAt: 0, planAt: 0, lastPrompt: 'Add the coupon field', turnStartedAt: NOW - 600_000 } }, cut],
    ['in the middle of a turn, by a task list changed after the last one ended', { track: { plan: [{ content: 'Write the tests', status: 'completed' }], turnAt: NOW - 650_000, planAt: NOW - 600_000 } }, cut],
  )
  for (const [name, kept, words] of UNFINISHED) {
    test(`T-114 D (${lang}): an archived owner last seen unfinished holds the close, says which state and what to do (${name})`, options, async ($, on) => {
      const w = await goneWorld($, on, lang, kept)
      const { why, tag, label } = words()
      const refused = await w.close()
      expect(refused).toContain('Acme coupons')
      expect(refused).toContain(why)
      expect(refused).toContain(t('blocker.goneNext'))
      expect(refused).toContain('force: true')
      expect(w.status()).toBe('open')
      const shown = await w.call('board')
      expect(shown).toContain(t('board.attention.lostOpen', { code: 'T-01', text: 'v1 設計定案 1', owner: 'Acme coupons (local_gone)', tag }))
      expect(await w.pane()).toContain(t('pane.ownerGoneOpen', { title: 'Acme coupons', status: label }))
    })
    test(`T-114 D (${lang}): its item is at the step it stopped at, not awaiting QA (${name})`, options, async ($, on) => {
      const w = await goneWorld($, on, lang, kept)
      expect(await w.call('board')).not.toContain(awaits)
      expect(await w.drawn()).toContain(words().at)
    })
  }

  for (const [answer, run, why] of [
    ['still runs', { status: 'in_progress', conclusion: '' }, () => t('blocker.ciRunning')],
    ['failed', { status: 'completed', conclusion: 'failure' }, () => t('blocker.ciFailedOn', { target: 'run 7001234567' })],
    ['passed', { status: 'completed', conclusion: 'success' }, null],
  ] as const) test(`T-114 D (${lang}): an archived owner that waited on CI is judged by what GitHub says now (${answer})`, options, async ($, on) => {
    const host: Host = argv => (argv[0] === 'gh' ? { exitCode: 0, stdout: JSON.stringify(argv[2] === 'view' ? run : [run]) } : null)
    const w = await goneWorld($, on, lang, { track: { report: { status: 'waiting_ci', summary: 'Pushed', ci: 'https://github.com/acme/shop/actions/runs/7001234567' }, reportAt: NOW - 600_000 } }, host)
    const refused = await w.close()
    expect(w.status()).toBe(why ? 'open' : 'done')
    if (!why) return
    expect(refused).toContain(why())
    expect(refused).toContain(t('blocker.goneNext'))
  })

  test(`T-114 D (${lang}): another owner, or the user's word with force and a note, closes it`, options, async ($, on) => {
    const w = await goneWorld($, on, lang, { track: { ask: 'Keep the v1 columns?' } })
    await w.close()
    expect(w.status()).toBe('open')
    await w.call('ledger', { action: 'update', id: 1, status: 'done', force: true, note: 'The user confirmed it in chat' })
    expect(w.status()).toBe('done')
    await w.call('ledger', { action: 'update', id: 1, status: 'open', owner: 'local_open' })
    expect(w.status()).toBe('open')
    await w.close()
    expect(w.status()).toBe('done')
  })

  const FINISHED: [string, Parameters<typeof goneWorld>[3]][] = [
    ['reported done', { track: { report: { status: 'done', delivery: 'not_needed', summary: 'Coupons work' }, reportAt: NOW - 600_000 } }],
    ['its last words leave nothing', { track: { lastAnswer: 'Coupon field added, tests pass.' } }],
    ['reported done beside a background program', { track: { ...done(NOW - 600_000), background: BACK } }],
    ['reported done in the turn it was archived in', { track: { ...done(NOW - 600_000), turnAt: NOW - 700_000, planAt: NOW - 700_000, turnStartedAt: NOW - 650_000 } }],
    ['asked, then reported done through the core', { track: { report: { status: 'waiting_user', summary: 'Which?' }, reportAt: NOW - 600_000 }, actor: { report: { status: 'done', delivery: 'released', summary: 'Released' } } }],
    ['no record of it', {}],
  ]
  for (const [name, kept] of FINISHED) {
    test(`T-114 D (${lang}): an archived owner that had finished closes as before (${name})`, options, async ($, on) => {
      const w = await goneWorld($, on, lang, kept)
      const shown = await w.call('board')
      expect(shown).toContain(t('board.attention.lost', { code: 'T-01', text: 'v1 設計定案 1', owner: 'local_gone' }))
      expect(shown).toContain(awaits)
      await w.close()
      expect(w.status()).toBe('done')
    })
  }
}

// ── T-118: what the QA of 1.7.0 left to follow ──

for (const lang of ['zh', 'en'] as const) {
  const options = { options: { language: lang === 'zh' ? 'zh-TW' : 'en' } } as const
  // Its record ends 20 minutes ago; its transcript was read 10 minutes ago, turns the mod never saw later.
  const missed = { turnAt: BACK_AT, planAt: BACK_AT }
  const planned = { plan: [{ content: 'Write the tests', status: 'completed' }], turnAt: BACK_AT - 60_000, planAt: BACK_AT }
  /** The transcript as the app gives it, ending on `last`, and what is read of it. */
  const heard = (last: string, after = '') => parseLastWord(`[user] go on\n[assistant] ${last}\n${after}`, GONE_AT)
  const ended = '[result] done (success), 1 turns'
  const zh = lang === 'zh'
  const tasks = () => t('blocker.why.goneWaiting', { tasks: 'acme dev server' })
  const inTurn = () => t('blocker.why.goneInTurn')
  const byWork = { ...missed, background: BACK }

  for (const [said, words] of [
    ['done', zh ? '優惠欄位加好了，測試通過。\n交付狀態：完成' : 'Coupon field added, tests pass.\nDelivery: done'],
    ['released', zh ? '優惠欄位加好了。\n交付：已部署 2.4.1' : 'Coupon field added.\nDelivery: deployed 2.4.1'],
    ['released, with no version', zh ? '優惠欄位加好了。\n交付：已部署' : 'Coupon field added.\nDelivery: deployed'],
    ['released, its version in brackets', zh ? '優惠欄位加好了。\n交付：已部署（v2.4.1）' : 'Coupon field added.\nDelivery: deployed (v2.4.1)'],
    ['released, its version with a full stop', zh ? '優惠欄位加好了。\n交付：已發布 v2.4.1。' : 'Coupon field added.\nDelivery: released v2.4.1.'],
    ['released, a pre-release', zh ? '優惠欄位加好了。\n交付：已部署 (2.4.1-rc.1)' : 'Coupon field added.\nDelivery: deployed 2.4.1-rc.1'],
    ['done, set off in bold', zh ? '優惠欄位加好了，見 https://acme.example/?id=1 。\n\n**交付狀態：** ✅ 已完成。' : 'Coupon field added, see https://acme.example/?id=1 for it.\n\n**Delivery:** ✅ done.'],
    ['done, one line for each of two items', zh ? '交付狀態：T-12 完成\n交付狀態：T-13 完成' : 'Delivery: T-12 done\nDelivery: T-13 done'],
    // An accepted limit: a plain done line that closes the message outweighs free words above it.
    ['done, under free words that say otherwise', zh ? '壓測還沒結束，目前 40%，結束後我會回報數字。\n交付狀態：完成' : 'The load test is at 40%; I will report when it finishes.\nDelivery: done'],
  ] as const) for (const [name, record] of [['background work', byWork], ['a task list changed after its last recorded turn', planned]] as const) {
    test(`T-118 (${lang}): an archived owner whose last words declare the work ${said} is not held by what an older turn left (${name})`, options, async ($, on) => {
      const w = await goneWorld($, on, lang, { track: record, word: heard(words, ended) })
      expect(await w.call('board')).toContain(zh ? '[待 QA]' : '[Awaiting QA]')
      await w.close()
      expect(w.status()).toBe('done')
    })
  }

  const done = zh ? '優惠欄位加好了。\n交付狀態：完成' : 'Coupon field added.\nDelivery: done'
  const older = { report: { status: 'done', delivery: 'not_needed', summary: 'Coupons work' }, reportAt: BACK_AT - 60_000 }
  const HELD: [string, Parameters<typeof goneWorld>[3], () => string][] = [
    // Cut off in the middle of a turn: something stands after the words, whatever they say.
    ['waiting words, then a tool call', { track: byWork, word: heard(zh ? '壓測還在背景執行，等它跑完。' : 'The load test is still running in the background; waiting for it to finish.', '[assistant] (called BashOutput)') }, tasks],
    ['the next step, then a tool call', { track: byWork, word: heard(zh ? '接下來寫測試。' : 'Now I will write the tests.', '[assistant] (called Edit)') }, tasks],
    ['the next step, then a tool call, by a task list alone', { track: planned, word: heard(zh ? '接下來寫測試。' : 'Now I will write the tests.', '[assistant] (called Edit)') }, inTurn],
    ['a new prompt with no answer', { track: byWork, word: heard(zh ? '優惠欄位加好了。' : 'Coupon field added.', '[user] Add the tests too') }, tasks],
    ['declared done, then a tool call', { track: byWork, word: heard(done, '[assistant] (called Edit)') }, tasks],
    ['declared done, then a new prompt with no answer', { track: planned, word: heard(done, '[user] Add the tests too') }, inTurn],
    // Words that wait on it in ways no pattern knows, and words that declare nothing.
    ['at 40%', { track: byWork, word: heard(zh ? '壓測還沒結束，目前 40%。' : 'Still at 40%. I will report when it finishes.', ended) }, tasks],
    ['checking back later', { track: byWork, word: heard(zh ? '壓測還要 20 分鐘，結束後我會回報數字。' : 'The build is still running. I will check back in 10 minutes.', ended) }, tasks],
    ['no declaration', { track: byWork, word: heard(zh ? '優惠欄位加好了，測試通過。' : 'Coupon field added, tests pass.', ended) }, tasks],
    ['only that no release is needed', { track: byWork, word: heard(zh ? '目前 40%。\n交付：不需要部署' : 'At 40%.\nDelivery: not needed', ended) }, tasks],
    ['words read by an older version, which kept no word of how they stood', { track: byWork, word: { said: done } }, tasks],
    // A done line that is not plain, or does not close the message, or stands beside something open.
    ...(zh
      ? [
          ['a note on the done line', '優惠欄位加好了。\n交付狀態：完成（壓測還在跑）'],
          ['a note without brackets', '優惠欄位加好了。\n交付狀態：完成，壓測還在跑'],
          ['a note on the line under the label', '優惠欄位加好了。\n交付狀態：\n完成（壓測還在跑）'],
          ['a note on a released line', '優惠欄位加好了。\n交付：已部署（壓測還在跑）'],
          ['a place on a released line', '優惠欄位加好了。\n交付：已部署 正式環境'],
          ['a version and more on a released line', '優惠欄位加好了。\n交付：已部署 2.4.1，壓測還在跑'],
          ['a version and a place on a released line', '優惠欄位加好了。\n交付：已部署 2.4.1 到測試環境'],
          ['two versions on a released line', '優惠欄位加好了。\n交付：已部署 2.4.1、2.4.2'],
          ['a commit on a released line', '優惠欄位加好了。\n交付：已部署 3fa1c2e'],
          ['a version and a commit on a released line', '優惠欄位加好了。\n交付：已部署 2.4.1-3fa1c2e'],
          ['a percent on a released line', '優惠欄位加好了。\n交付：已部署 40.5%'],
          ['a version on a done line', '優惠欄位加好了。\n交付狀態：完成 2.4.1'],
          ['a note on the first of two done lines', '交付狀態：完成（壓測還在跑）\n\n交付狀態：完成'],
          ['a question before the line', '要刪掉 v1 欄位嗎？\n交付狀態：完成'],
          ['a question in the middle of a line', '要刪掉 v1 欄位嗎? 我先留著。\n交付狀態：完成'],
          ['another item in progress', 'T-13\n交付狀態：進行中\n\nT-12\n交付狀態：完成'],
          ['another item in progress, on an indented line', '- T-13\n    - 交付狀態：進行中\n\nT-12\n交付狀態：完成'],
          ['another item that needs no release', '交付：不需要部署\n\n交付狀態：完成'],
          ['another line that declares nothing known', '交付狀態：見下方\n\n交付狀態：完成'],
          ['text after the line', '交付狀態：完成\n接著開始第二部分，做了一半。'],
          ['a code block after the line', '交付狀態：完成\n\n```\nnpm run load\n```'],
          ['a question straight before a letter', '要用哪個方案?A 是刪掉 v1 欄位，B 是保留。\n交付狀態：完成'],
          ['a question straight before a version', '欄位要留嗎?v1 的資料還在。\n交付狀態：完成'],
          ['a question with no mark', '要刪掉 v1 欄位嗎\n交付狀態：完成'],
          ['a question with no mark, at the end of a clause', 'v1 欄位怎麼處理呢，我先留著。\n交付狀態：完成'],
          ['a question right after an address', '要照 https://acme.example/plan?保留 v1 欄位也可以。\n交付狀態：完成'],
          ['a question right after an address with a query', '要照 https://acme.example/plan?id=1？\n交付狀態：完成'],
          ['a question mark in code', '我把 `a ?? b` 改掉了。\n交付狀態：完成'],
          ['the question mark ﹖', '要刪掉 v1 欄位﹖ 我先留著。\n交付狀態：完成'],
          ['the question mark ⁇', '要刪掉 v1 欄位⁇ 我先留著。\n交付狀態：完成'],
          ['the question mark ⁈', '要刪掉 v1 欄位⁈ 我先留著。\n交付狀態：完成'],
          ['the question mark ⁉', '要刪掉 v1 欄位⁉ 我先留著。\n交付狀態：完成'],
          ['the question mark ❓', '要刪掉 v1 欄位❓ 我先留著。\n交付狀態：完成'],
          ['the question mark ❔', '要刪掉 v1 欄位❔ 我先留著。\n交付狀態：完成'],
          ['an icon before another label', '🔴 交付狀態：卡住\n\n交付狀態：完成'],
          ['an item before another label', 'T-13 交付狀態：進行中\n\n交付狀態：完成'],
          ['an item between another label and its colon', '交付狀態（T-13）：進行中\n\n交付狀態：完成'],
          ['a box before another label', '- [ ] 交付狀態：進行中\n\n交付狀態：完成'],
          ['another label in the middle of a line', '優惠欄位好了，訂單信的交付狀態：進行中\n\n交付狀態：完成'],
          ['an unticked box on the line', '交付狀態：[ ] 完成'],
          ['an unticked box before the line', '- [ ] 交付狀態：完成'],
          ['an unticked box of another form', '交付狀態：☐ 完成'],
          ['CI still running in the middle of a long message', `${'優惠欄位加好了。'.repeat(1200)}已推送 3fa1c2e，CI 還在跑。${'訂單信也改好了。'.repeat(1200)}\n交付狀態：完成`],
          ['a wait in the middle of a long message', `${'優惠欄位加好了。'.repeat(1200)}壓測還在背景執行，等它跑完。${'訂單信也改好了。'.repeat(1200)}\n交付狀態：完成`],
        ]
      : [
          ['a note on the done line', 'Coupon field added.\nDelivery: done (load test still running)'],
          ['a note without brackets', 'Coupon field added.\nDelivery: done, load test still running'],
          ['a note on the line under the label', 'Coupon field added.\nDelivery:\ndone (load test still running)'],
          ['a note on a released line', 'Coupon field added.\nDelivery: deployed (load test still running)'],
          ['a place on a released line', 'Coupon field added.\nDelivery: deployed to production'],
          ['a version and more on a released line', 'Coupon field added.\nDelivery: deployed 2.4.1, load test still running'],
          ['a version and a place on a released line', 'Coupon field added.\nDelivery: deployed 2.4.1 to staging'],
          ['two versions on a released line', 'Coupon field added.\nDelivery: deployed 2.4.1, 2.4.2'],
          ['a commit on a released line', 'Coupon field added.\nDelivery: deployed (3fa1c2e)'],
          ['a version and a commit on a released line', 'Coupon field added.\nDelivery: deployed 2.4.1-3fa1c2e'],
          ['a percent on a released line', 'Coupon field added.\nDelivery: deployed 40.5%'],
          ['a version on a done line', 'Coupon field added.\nDelivery: done 2.4.1'],
          ['a note on the first of two done lines', 'Delivery: done (load test still running)\n\nDelivery: done'],
          ['a question before the line', 'Should I drop the v1 columns?\nDelivery: done'],
          ['a question in the middle of a line', '_Should I drop the v1 columns?_ I kept them for now.\nDelivery: done'],
          ['another item in progress', 'T-13\nDelivery: in progress\n\nT-12\nDelivery: done'],
          ['another item in progress, on an indented line', '- T-13\n    - Delivery: in progress\n\nT-12\nDelivery: done'],
          ['another item that needs no release', 'Delivery: not needed\n\nDelivery: done'],
          ['another line that declares nothing known', 'Delivery: see below\n\nDelivery: done'],
          ['text after the line', 'Delivery: done\nThen I started the second part; half of it is in.'],
          ['a code block after the line', 'Delivery: done\n\n```\nnpm run load\n```'],
          ['a question straight before a letter', 'Which one?A drops the v1 columns, B keeps them.\nDelivery: done'],
          ['a question straight before a version', 'Keep the columns?v1 still has data.\nDelivery: done'],
          ['a question right after an address', 'Should I follow https://acme.example/plan?\nDelivery: done'],
          ['a question right after an address with a query', 'Should I follow https://acme.example/plan?id=1?\nDelivery: done'],
          ['a question mark in code', 'I changed `a ?? b`.\nDelivery: done'],
          ['the question mark ﹖', 'Drop the v1 columns﹖ I kept them.\nDelivery: done'],
          ['the question mark ⁇', 'Drop the v1 columns⁇ I kept them.\nDelivery: done'],
          ['the question mark ⁈', 'Drop the v1 columns⁈ I kept them.\nDelivery: done'],
          ['the question mark ⁉', 'Drop the v1 columns⁉ I kept them.\nDelivery: done'],
          ['the question mark ❓', 'Drop the v1 columns❓ I kept them.\nDelivery: done'],
          ['the question mark ❔', 'Drop the v1 columns❔ I kept them.\nDelivery: done'],
          ['an icon before another label', '🔴 Delivery: stuck\n\nDelivery: done'],
          ['an item before another label', 'T-13 Delivery: in progress\n\nDelivery: done'],
          ['an item between another label and its colon', 'Delivery (T-13): in progress\n\nDelivery: done'],
          ['a box before another label', '- [ ] Delivery: in progress\n\nDelivery: done'],
          ['another label in the middle of a line', 'The coupon field is in; order emails, delivery status: in progress\n\nDelivery: done'],
          ['an unticked box on the line', 'Delivery: [ ] done'],
          ['an unticked box before the line', '- [ ] Delivery: done'],
          ['an unticked box of another form', 'Delivery: ☐ done'],
          ['CI still running in the middle of a long message', `${'Coupon field added. '.repeat(500)}CI is still running for 3fa1c2e. ${'Order emails work. '.repeat(500)}\nDelivery: done`],
          ['a wait in the middle of a long message', `${'Coupon field added. '.repeat(500)}The load test is still running in the background; waiting for it to finish. ${'Order emails work. '.repeat(500)}\nDelivery: done`],
        ]
    ).map(([name, words]): (typeof HELD)[number] => [`declared done, with ${name}`, { track: byWork, word: heard(words!, ended) }, tasks]),
    // Behind a report of done from before that work began.
    ['CI still running, behind an older report', { track: { ...byWork, ...older }, word: heard(zh ? '已推送 3fa1c2e，CI 還在跑。' : 'CI is still running for 3fa1c2e.', ended) }, tasks],
    ['CI still running beside a line that says done', { track: { ...byWork, ...older }, word: heard(zh ? '已推送 3fa1c2e，CI 還在跑。\n交付狀態：完成' : 'CI is still running for 3fa1c2e.\nDelivery: done', ended) }, tasks],
    ['declared in progress, behind an older report', { track: { ...byWork, ...older }, word: heard(zh ? '交付狀態：進行中' : 'Delivery: in progress', ended) }, tasks],
    ['declared stuck, behind an older report', { track: { ...byWork, ...older }, word: heard(zh ? '交付狀態：卡住' : 'Delivery: stuck', ended) }, tasks],
    ["CI still running, behind an older report in the core's record", { track: byWork, actor: older, word: heard(zh ? '已推送 3fa1c2e，CI 還在跑。' : 'CI is still running for 3fa1c2e.', ended) }, tasks],
    // As before.
    ['waiting words standing last', { track: byWork, word: heard(zh ? '壓測還在背景執行，等它跑完。' : 'The load test is still running in the background; waiting for it to finish.', ended) }, tasks],
    ['work it started after those words', { track: { ...missed, background: [{ ...BACK[0]!, at: NOW - 590_000 }] }, word: heard(done, ended) }, tasks],
    ['a turn known to have started', { track: { ...missed, turnStartedAt: BACK_AT + 60_000 }, word: heard(done, ended) }, inTurn],
    ['its later turn ended in an error', { track: byWork, word: heard('API Error: 500', '[result] error (error_during_execution), 1 turns') }, () => t('blocker.why.error')],
  ]
  for (const [name, kept, why] of HELD) test(`T-118 (${lang}): an archived owner behind its transcript is still held (${name})`, options, async ($, on) => {
    const w = await goneWorld($, on, lang, kept)
    expect(await w.close()).toContain(why())
    expect(w.status()).toBe('open')
  })
}

for (const [lang, opts] of [['zh', ZH], ['en', { options: { language: 'en' } }]] as const) {
  for (const [whose, file] of [["the mod's", PROJECT_FILE], ["the core's", CORE_PROJECT_FILE]] as const) {
    test(`T-118 (${lang}): a damaged file put aside this week is said on the pane and the board, also where a prompt came before the first round (${whose})`, opts, async ($, on) => {
      const whole = SOUND.replace('local_ask', 'local_pm')
      const name = `${file}.damaged-${NOW - 86_400_000}-ab12cd`
      const old = `${file}.damaged-${NOW - 8 * 86_400_000}-ab12ce`
      const files: Files = new Map([[PROJECT_FILE, whole], [CORE_PROJECT_FILE, whole], [name, ''], [old, '']])
      const { clock, start, tool, pane } = damagedWorld($, on, files)
      on('prompt.submit', (_$, e) => ({ text: e.text }) as never)
      on('fs.stat', (_$, e) => {
        const text = files.get(norm(e.path))
        if (text === undefined) throw new Error(`ENOENT ${e.path}`)

        return { value: { kind: 'file', size: text.length, mtimeMs: text.length, isLink: false } } as never
      })
      await start()
      await $.prompt.submit({ text: 'Go on' } as never)
      await clock.advance(2_000)
      const open = await pane()
      const said = JSON.stringify(await open.findAll({ type: 'Text' }))
      await open.unmount()
      for (const text of [said, await tool('board')]) {
        expect(text).toContain(lang === 'zh' ? '壞掉的檔案沒有刪除，保留在 ' : 'The damaged file was not deleted: it is kept at ')
        expect(text).toContain(name.split('/').pop()!)
        expect(text).not.toContain(old.split('/').pop()!)
      }
    })
  }
}

test('T-118: a last message of 200,000 characters is judged at once, whatever fills it', () => {
  const judged = (fill: string) => {
    const text = `[user] go on\n[assistant] Coupon field added. ${fill.repeat(Math.ceil(200_000 / fill.length))}\nDelivery: done\n[result] done (success), 1 turns`
    const times: number[] = []
    let isDone: boolean | undefined
    // Measured again while it is over the limit, up to three times in all: a busy machine is slow once, a slow pattern always.
    do {
      const from = performance.now()
      isDone = parseLastWord(text, GONE_AT).isDone
      times.push(performance.now() - from)
    } while (times.at(-1)! >= 3_000 && times.length < 3)

    return { isDone, isQuick: times.at(-1)! < 3_000 }
  }
  for (const fill of ['Tests pass. ', '優惠欄位加好了，', 'a', '「', 'https://', 'https://a.b/c&', 'delivery ', '交付', '- ', 'CI ', '等', '\n']) expect({ fill, ...judged(fill) }).toEqual({ fill, isDone: true, isQuick: true })
  expect(judged('CI is still running for 3fa1c2e. ').isDone).toBeUndefined()
})

test('T-118: the time a usage limit resets is read also where its words name the reset before the time', () => {
  const resets = (text: string) => usageLimitOf(text)?.resets
  expect(resets('已達用量上限，將於 重置時間 15:00 恢復')).toBe('重置時間 15:00')
  expect(resets('已達用量上限，將於  重置時間 15:00 恢復。')).toBe('重置時間 15:00')
  expect(resets('已達用量上限，將於重置時間 15:00 恢復')).toBe('重置時間 15:00')
  expect(resets('已達用量上限，將在 恢復時間 下午 3 點 重置')).toBe('恢復時間 下午 3 點')
  // As before: a time alone, none at all, and English.
  expect(resets('已達用量上限，將於 15:00 重置')).toBe('15:00')
  expect(resets('已達用量上限，將於 重置')).toBe(null)
  expect(resets('已達用量上限，將於 重置後恢復')).toBe(null)
  expect(resets("You've hit your limit · resets 3pm (Asia/Taipei)")).toBe('3pm (Asia/Taipei)')
  expect(resets('Weekly limit reached, will reset at reset time 3pm')).toBe('reset time 3pm')
})

for (const lang of ['zh', 'en'] as const) {
  const options = { options: { language: lang === 'zh' ? 'zh-TW' : 'en' } } as const
  const untrue = lang === 'zh' ? '回報沒有寫 commit' : 'names no commit'
  const said = (commit: string) => (lang === 'zh' ? `分支 worktree-agent-a1 或它的 worktree 裡有回報沒寫到的 commit，還沒合併進專案的分支（最新是 ${commit}）` : `branch worktree-agent-a1 or its worktree holds commits its report does not name, not merged into the project's branch yet (the latest is ${commit})`)
  test(`T-118 (${lang}): commits made after the one the report names was merged are said without saying the report names none`, options, async ($, on) => {
    const git: LeftGit = { tip: A_TIP, cherry: '', status: ' M a.ts\n M b.ts' }
    const w = await leftWorld($, on, lang, git, '[done, 7c1d2e3] x')
    await w.close()
    Object.assign(git, { tip: '8d2e3f4a5b6c7d8e9f0a1b2c3d4e5f6a7b8c9d0e', cherry: '+ 8d2e3f4a5b6c7d8e9f0a1b2c3d4e5f6a7b8c9d0e', status: '' })
    const refused = await w.close()
    expect(refused).toContain(said('8d2e3f4'))
    for (const text of [refused, await w.board()]) expect(text).not.toContain(untrue)
    expect(w.status()).toBe('open')
  })
  for (const [name, reply, isTypo] of [['names one git does not know', '[done, 3fa1c2e] x', true], ['names none', '[done] x', false]] as const) {
    test(`T-118 (${lang}): commits found on an agent's branch are said in words true of a report that ${name}`, options, async ($, on) => {
      const w = await leftWorld($, on, lang, { tip: A_TIP, cherry: `+ ${A_TIP}`, status: '', isTypo }, reply)
      await w.clock.advance(31_000)
      const refused = await w.close()
      expect(refused).toContain(said('7c1d2e3'))
      expect(refused).not.toContain(untrue)
    })
  }
}

for (const [lang, opts] of [['zh', ZH], ['en', { options: { language: 'en' } }]] as const) {
  test(`T-118 (${lang}): the same damage again later is kept under a new name with its own time, and the board says that one`, opts, async ($, on) => {
    const files: Files = new Map([[PROJECT_FILE, ''], [CORE_PROJECT_FILE, SOUND.replace('local_ask', 'local_pm')]])
    const { clock, start, tool, kept } = damagedWorld($, on, files)
    await start()
    await clock.advance(2_000)
    await tool('ledger', { action: 'add', text: 'Acme order emails' })
    expect(kept().length).toBe(1)
    const first = kept()[0]!
    await clock.advance(60_000)
    files.set(PROJECT_FILE, '')
    await clock.advance(31_000)
    await tool('ledger', { action: 'add', text: 'Acme invoices' })
    expect(kept().length).toBe(2)
    const second = kept().find(path => path !== first)!
    expect(files.get(first)).toBe('')
    expect(files.get(second)).toBe('')
    const at = (path: string) => Number(/damaged-(\d+)-/.exec(path)![1])
    expect(at(second) - at(first) >= 60_000).toBe(true)
    expect(await tool('board')).toContain(second.split('/').pop()!)
  })

  const MINE = `${DIR}/sessions/local_pm.json`
  const own = JSON.stringify(track('local_pm', { agents: [{ id: 'a1', description: 'T-01 Acme coupon field', item: 1, type: 'general-purpose', isolated: true, state: 'done', startedAt: NOW - 600_000 }] }))
  for (const [name, bytes] of [['empty', ''], ['cut off', own.slice(0, 150)], ['no record', '[]']] as const) {
    test(`T-118 (${lang}): this session's own record ${name}: it is kept under another name first, the session says so and goes on`, opts, async ($, on) => {
      const files: Files = new Map([[PROJECT_FILE, SOUND], [MINE, bytes]])
      const { clock, toasts, start, tool, kept } = damagedWorld($, on, files)
      await start()
      await clock.advance(2_000)
      expect(kept().length).toBe(1)
      expect(kept()[0]!.startsWith(`${MINE}.damaged-`)).toBe(true)
      expect(files.get(kept()[0]!)).toBe(bytes)
      expect(toasts.length).toBe(1)
      expect(toasts[0]).toMatch(lang === 'zh' ? /這個 Session 的紀錄檔 .*壞掉了.*照常工作/ : /This session's record, .*is damaged.*goes on working/)
      expect(toasts[0]).toContain(kept()[0]!.split('/').pop()!)
      // It goes on: what it reports is kept, in a sound record, and the damaged one stays.
      await tool('report', { status: 'done', summary: 'Acme coupon field added' })
      expect(JSON.parse(files.get(MINE)!)).toMatchObject({ id: 'local_pm', report: { status: 'done', summary: 'Acme coupon field added' } })
      expect(kept().length).toBe(1)
    })
  }

  test(`T-118 (${lang}): a damaged record that cannot be kept under another name is not written over, and the session goes on`, opts, async ($, on) => {
    const bytes = own.slice(0, 150)
    const files: Files = new Map([[PROJECT_FILE, SOUND], [MINE, bytes]])
    let isFull = true
    let isLeaving = false
    const { clock, toasts, start, tool, kept } = damagedWorld($, on, files)
    const set = files.set.bind(files)
    Object.defineProperty(files, 'set', {
      value: (path: string, text: string) => {
        if (isFull && path.includes('.damaged-')) {
          if (isLeaving) set(path, '')
          throw new Error('ENOSPC: no space left')
        }

        return set(path, text)
      },
    })
    await start()
    await clock.advance(2_000)
    expect(await tool('report', { status: 'in_progress', summary: 'Half of it' })).not.toMatch(/ENOSPC/)
    expect(files.get(MINE)).toBe(bytes)
    expect(toasts).toEqual([])
    // Tries that leave something behind go to one name, not one each.
    isLeaving = true
    for (let i = 0; i < 5; i++) await tool('report', { status: 'in_progress', summary: `Part ${i}` })
    expect(kept().length).toBe(1)
    expect(files.get(MINE)).toBe(bytes)
    // There is room again: the next change keeps the damaged one, and what was reported meanwhile is not lost.
    isFull = false
    await tool('report', { status: 'done', summary: 'All of it' })
    expect(kept().length).toBe(1)
    expect(files.get(kept()[0]!)).toBe(bytes)
    expect(JSON.parse(files.get(MINE)!).report.summary).toBe('All of it')
  })

  test(`T-118 (${lang}): a record that cannot be opened right now is not taken for an empty one, and is taken in once it can be`, opts, async ($, on) => {
    const files: Files = new Map([[PROJECT_FILE, SOUND], [MINE, own]])
    let isShut = true
    const { clock, start, tool, kept } = damagedWorld($, on, files, {
      read: e => {
        if (isShut && norm(e.path) === MINE) throw new Error('EBUSY: resource busy')

        return undefined
      },
    })
    await start()
    await clock.advance(2_000)
    // Its report is not kept, and it is told so.
    expect(await tool('report', { status: 'in_progress', summary: 'Half of it' })).toMatch(lang === 'zh' ? /這次的回報沒有記下來.*local_pm\.json.*再回報一次/ : /This report was not kept.*local_pm\.json.*report again/)
    expect(files.get(MINE)).toBe(own)
    isShut = false
    await clock.advance(31_000)
    await tool('report', { status: 'done', summary: 'All of it' })
    const now = JSON.parse(files.get(MINE)!)
    expect(now.report.summary).toBe('All of it')
    expect(now.agents[0].id).toBe('a1')
    expect(kept()).toEqual([])
  })
}

for (const [lang, opts] of [['zh', ZH], ['en', { options: { language: 'en' } }]] as const) {
  const SETTINGS = `${PROJECT.replace(/\\/g, '/')}/.claude/settings.local.json`
  const whole = '{\n  "permissions": {\n    "allow": ["Bash(npm test)"]\n  }\n}\n'
  for (const [name, bytes, isShut, words] of [
    ['cannot be opened', whole, true, lang === 'zh' ? /沒有設定成功：現在打不開 (.+?)（.+?）.*沒有改它.*再按一次/ : /That did not work: (.+?) cannot be opened right now \(.+?\).*left as it is.*press the button again/],
    ['is cut off', whole.slice(0, 40), false, lang === 'zh' ? /沒有設定成功：讀不懂 (.+?) 的內容（.*沒有改它.*再按一次/ : /That did not work: (.+?) cannot be understood \(.*left as it is.*press the button again/],
  ] as const) {
    test(`T-118 (${lang}): the compaction button writes nothing over a settings.local.json that ${name}, and says which file and what to do`, opts, async ($, on) => {
      const files: Files = new Map([[SETTINGS, bytes]])
      files.set(`${DIR}/sessions/local_pm.json`, JSON.stringify(track('local_pm', { selfHandoff: { tokens: 320_000, askedAt: NOW - 60_000, failedAt: NOW - 30_000 } })))
      let isHeld: boolean = isShut
      const counts: Counts = {
        reads: 0,
        calls: [],
        writes: [],
        read: e => {
          if (isHeld && norm(e.path) === SETTINGS) throw new Error('EBUSY: resource busy')

          return undefined
        },
      }
      const { clock, mine } = quotaWorld($, on, 'local_pm', files, { counts })
      await $.session.start(START)
      await clock.advance(400)
      const ui = await $.ui.mount({ plugin: 'project-pm', surface: 'desktop', component: 'Pane', requestId: 'project-pm', props: { title: 'PM', isFocused: false, bodyColumns: 60, placement: 'dock', scroll: { offset: 0, bodyRows: 120 } } } as never)
      await ui.press({ key: 'autocompact:set' })
      const said = (await ui.findAll({ type: 'Text' })).map(one => String(one.text ?? '')).join('\n')
      expect(said).toMatch(words)
      expect(norm(words.exec(said)![1]!)).toBe(SETTINGS)
      expect(files.get(SETTINGS)).toBe(bytes)
      expect(counts.writes!.map(norm)).not.toContain(SETTINGS)
      expect(mine().autoCompactSet).toBeUndefined()
      // It can be read again: the button does what it says, every other byte as it was.
      isHeld = false
      files.set(SETTINGS, whole)
      await clock.advance(400)
      await ui.press({ key: 'autocompact:set' })
      expect(JSON.parse(files.get(SETTINGS)!)).toEqual({ ...JSON.parse(whole), autoCompactWindow: 300_000 })
      await ui.unmount()
    })
  }
  test(`T-118 (${lang}): the compaction button still makes a settings.local.json where there is none`, opts, async ($, on) => {
    const files: Files = new Map([[`${DIR}/sessions/local_pm.json`, JSON.stringify(track('local_pm', { selfHandoff: { tokens: 320_000, askedAt: NOW - 60_000, failedAt: NOW - 30_000 } }))]])
    const { clock } = quotaWorld($, on, 'local_pm', files)
    await $.session.start(START)
    await clock.advance(400)
    const ui = await $.ui.mount({ plugin: 'project-pm', surface: 'desktop', component: 'Pane', requestId: 'project-pm', props: { title: 'PM', isFocused: false, bodyColumns: 60, placement: 'dock', scroll: { offset: 0, bodyRows: 120 } } } as never)
    await ui.press({ key: 'autocompact:set' })
    expect(JSON.parse(files.get(SETTINGS)!)).toEqual({ autoCompactWindow: 300_000 })
    await ui.unmount()
  })
}

for (const lang of ['zh', 'en'] as const) {
  test(`T-118 (${lang}): commits an agent made on another branch of its worktree are not said to be on the branch it was given`, { options: { language: lang === 'zh' ? 'zh-TW' : 'en' } }, async ($, on) => {
    const files: Files = new Map()
    const clock = mock.clock(on, { now: NOW })
    const other = '8d2e3f4a5b6c7d8e9f0a1b2c3d4e5f6a7b8c9d0e'
    agentWorld(on, files, argv => {
      if (argv[1] === 'rev-parse' && argv[2] === '--is-inside-work-tree') return { exitCode: 0, stdout: 'true' }
      // Its own branch is where it began; the worktree's HEAD is on another, one commit on.
      if (argv[1] === 'rev-parse') return { exitCode: 0, stdout: argv.at(-1) === 'HEAD' ? other : A_TIP }
      if (argv[1] === 'cherry') return { exitCode: 0, stdout: argv[3] === other ? `+ ${other}` : '' }
      if (argv[1] === 'log' && argv[2] === '--no-walk') return { exitCode: 0, stdout: String(Math.floor(NOW / 1000)) }
      if (argv.includes('status')) return { exitCode: 0, stdout: '' }
      return null
    })
    files.set(PROJECT_FILE, JSON.stringify({ ...JSON.parse(files.get(PROJECT_FILE)!), ledger: [A_ITEM], nextId: 2 }))
    files.set('C:/w/.claude/worktrees/agent-a1/.git', 'gitdir: x')
    await $.session.start(START)
    await $.tool.call({ tool: 'Agent', tool_use_id: 'call-1', description: 'T-01 Coupon field', prompt: 'x', subagent_type: 'general-purpose' } as never)
    await clock.advance(1000)
    await $.prompt.submit({ text: notice('a1', '[done] x', worktreeOf('a1')), isMeta: true } as never)
    const refused = String(((await $.tool.call({ tool: 'mcp__project-pm__ledger', action: 'update', id: 1, status: 'done', qa: 'pass', qa_by: 'agent:q1' } as never)) as { result?: unknown }).result)
    expect(refused).toContain('8d2e3f4')
    expect(refused).toContain(lang === 'zh' ? '分支 worktree-agent-a1 或它的 worktree 裡有回報沒寫到的 commit' : 'branch worktree-agent-a1 or its worktree holds commits its report does not name')
  })
}

// ── T-126 (12): a settings.local.json that is not UTF-8 ──

for (const [lang, opts] of [['zh', ZH], ['en', { options: { language: 'en' } }]] as const) {
  const SETTINGS = `${PROJECT.replace(/\\/g, '/')}/.claude/settings.local.json`
  // "Acme 規則" in Big5 and in UTF-16, and as the engine's fs reads each as text: U+FFFD where the bytes are no UTF-8.
  const big5 = '{\n  "note": "Acme \xb3\x57\xab\x68"\n}\n'
  const utf16 = `\xff\xfe${[...'{\n  "note": "Acme"\n}\n'].map(c => `${c}\0`).join('')}`
  const asText = (bytes: string) => bytes.replace(/[\x80-\xff]/g, '\uFFFD')
  const words = lang === 'zh' ? /(.+?) 不是用 UTF-8 編碼存的.*沒有改它.*另存新檔.*再按一次/ : /(\S+) is not saved as UTF-8 .*left as it is.*"Save as".*press the button again/
  const pane = { plugin: 'project-pm', surface: 'desktop', component: 'Pane', requestId: 'project-pm', props: { title: 'PM', isFocused: false, bodyColumns: 60, placement: 'dock', scroll: { offset: 0, bodyRows: 120 } } }

  for (const [name, bytes] of [['Big5', big5], ['UTF-16', utf16]] as const) {
    for (const use of ['set', 'undo'] as const) {
      test(`T-126 (${lang}): the compaction button writes nothing (${use}) where settings.local.json is ${name}, and says what to do`, opts, async ($, on) => {
        const before = '{\n  "note": "Acme"\n}\n'
        const mineNow = use === 'set' ? { selfHandoff: { tokens: 320_000, askedAt: NOW - 60_000, failedAt: NOW - 30_000 } } : { autoCompactSet: { path: SETTINGS, before, at: NOW - 60_000 } }
        const files: Files = new Map([[SETTINGS, asText(bytes)], [`${DIR}/sessions/local_pm.json`, JSON.stringify(track('local_pm', mineNow))]])
        const counts: Counts = { reads: 0, calls: [], writes: [], read: e => (norm(e.path) === SETTINGS && (e as { as?: string }).as === 'bytes' ? { base64: btoa(bytes) } : undefined) }
        const { clock, mine } = quotaWorld($, on, 'local_pm', files, { counts })
        await $.session.start(START)
        await clock.advance(400)
        const ui = await $.ui.mount(pane as never)
        await ui.press({ key: `autocompact:${use}` })
        const said = (await ui.findAll({ type: 'Text' })).map(one => String(one.text ?? '')).join('\n')
        expect(said).toMatch(words)
        expect(said).toContain(SETTINGS)
        expect(counts.writes!.map(norm)).not.toContain(SETTINGS)
        expect(files.get(SETTINGS)).toBe(asText(bytes))
        expect(!!mine().autoCompactSet).toBe(use === 'undo')
        await ui.unmount()
      })
    }
  }

  test(`T-126 (${lang}): the sign U+FFFD itself, in a settings.local.json that is UTF-8, does not stop the button`, opts, async ($, on) => {
    const whole = '{\n  "note": "Acme \uFFFD 規則"\n}\n'
    const files: Files = new Map([[SETTINGS, whole], [`${DIR}/sessions/local_pm.json`, JSON.stringify(track('local_pm', { selfHandoff: { tokens: 320_000, askedAt: NOW - 60_000, failedAt: NOW - 30_000 } }))]])
    const utf8 = unescape(encodeURIComponent(whole))
    const { clock } = quotaWorld($, on, 'local_pm', files, { counts: { reads: 0, calls: [], read: e => (norm(e.path) === SETTINGS && (e as { as?: string }).as === 'bytes' ? { base64: btoa(utf8) } : undefined) } })
    await $.session.start(START)
    await clock.advance(400)
    const ui = await $.ui.mount(pane as never)
    await ui.press({ key: 'autocompact:set' })
    expect(JSON.parse(files.get(SETTINGS)!)).toEqual({ note: 'Acme \uFFFD 規則', autoCompactWindow: 300_000 })
    await ui.unmount()
  })
}

// ── T-120: what the QA of 1.7.1 left to follow ──

for (const [lang, opts] of [['zh', ZH], ['en', { options: { language: 'en' } }]] as const) {
  const SETTINGS = `${PROJECT.replace(/\\/g, '/')}/.claude/settings.local.json`
  const before = '{\n  "permissions": {\n    "allow": ["Bash(npm test)"]\n  }\n}\n'
  const set = withAutoCompact(before, 300_000)!
  for (const [name, bytes, words] of [
    ['cannot be opened', set, lang === 'zh' ? /沒有復原：現在打不開 (.+?)（.+?）.*沒有改它.*再按一次/ : /It was not undone: (.+?) cannot be opened right now \(.+?\).*left as it is.*press the button again/],
    ['is cut off', set.slice(0, 40), lang === 'zh' ? /沒有復原：讀不懂 (.+?) 的內容（.*沒有改它.*再按一次/ : /It was not undone: (.+?) cannot be understood \(.*left as it is.*press the button again/],
    ['cannot be written', set, lang === 'zh' ? /沒有復原：.*fs\.write/ : /It was not undone: .*fs\.write/],
  ] as const) {
    test(`T-120 (${lang}): the undo of the compaction button says it undid nothing where settings.local.json ${name}, and can be tried again`, opts, async ($, on) => {
      const files: Files = new Map([[SETTINGS, bytes]])
      files.set(`${DIR}/sessions/local_pm.json`, JSON.stringify(track('local_pm', { autoCompactSet: { path: SETTINGS, before, at: NOW - 60_000 } })))
      let isHeld = true
      const counts: Counts = {
        reads: 0,
        calls: [],
        writes: [],
        read: e => {
          if (isHeld && name === 'cannot be opened' && norm(e.path) === SETTINGS) throw new Error('EBUSY: resource busy')

          return undefined
        },
      }
      const put = files.set.bind(files)
      Object.defineProperty(files, 'set', {
        value: (path: string, text: string) => {
          if (isHeld && name === 'cannot be written' && path === SETTINGS) throw new Error('ENOSPC: no space left')

          return put(path, text)
        },
      })
      const { clock, mine } = quotaWorld($, on, 'local_pm', files, { counts })
      await $.session.start(START)
      await clock.advance(400)
      const ui = await $.ui.mount({ plugin: 'project-pm', surface: 'desktop', component: 'Pane', requestId: 'project-pm', props: { title: 'PM', isFocused: false, bodyColumns: 60, placement: 'dock', scroll: { offset: 0, bodyRows: 120 } } } as never)
      await ui.press({ key: 'autocompact:undo' })
      const said = (await ui.findAll({ type: 'Text' })).map(one => String(one.text ?? '')).join('\n')
      expect(said).toMatch(words)
      if (name !== 'cannot be written') expect(norm(words.exec(said)![1]!)).toBe(SETTINGS)
      // Said as what went wrong, in the pane's color for it.
      expect((await ui.find({ key: 'notice' }))!.props).toMatchObject({ borderColor: 'error' })
      expect(files.get(SETTINGS)).toBe(bytes)
      expect(mine().autoCompactSet).toMatchObject({ path: SETTINGS, before })
      // It can be read and written again: the file is back, byte for byte.
      isHeld = false
      files.set(SETTINGS, set)
      await clock.advance(400)
      await ui.press({ key: 'autocompact:undo' })
      expect(files.get(SETTINGS)).toBe(before)
      expect(mine().autoCompactSet).toBeUndefined()
      await ui.unmount()
    })
  }

  test(`T-120 (${lang}): the undo of the compaction button is done where settings.local.json is gone`, opts, async ($, on) => {
    const files: Files = new Map([[`${DIR}/sessions/local_pm.json`, JSON.stringify(track('local_pm', { autoCompactSet: { path: SETTINGS, before: null, at: NOW - 60_000 } }))]])
    const { clock, mine } = quotaWorld($, on, 'local_pm', files)
    await $.session.start(START)
    await clock.advance(400)
    const ui = await $.ui.mount({ plugin: 'project-pm', surface: 'desktop', component: 'Pane', requestId: 'project-pm', props: { title: 'PM', isFocused: false, bodyColumns: 60, placement: 'dock', scroll: { offset: 0, bodyRows: 120 } } } as never)
    await ui.press({ key: 'autocompact:undo' })
    expect((await ui.findAll({ type: 'Text' })).map(one => String(one.text ?? '')).join('\n')).toContain(lang === 'zh' ? '已復原' : 'Undone')
    expect(files.has(SETTINGS)).toBe(false)
    expect(mine().autoCompactSet).toBeUndefined()
    await ui.unmount()
  })
}

for (const [lang, opts] of [['zh', ZH], ['en', { options: { language: 'en' } }]] as const) {
  const MINE = `${DIR}/sessions/local_pm.json`
  const agent = (state: string) => ({ id: 'a1', description: 'T-01 Acme coupon field', item: 1, type: 'general-purpose', isolated: true, state, startedAt: NOW - 600_000 })
  const own = JSON.stringify(track('local_pm', { agents: [agent('running')] }))
  const PROJECT_WITH = JSON.stringify({ ...JSON.parse(SOUND), pmId: 'local_pm', nextId: 2, ledger: [{ ...A_ITEM, status: 'open' }] })
  const CLOSE = { action: 'update', id: 1, status: 'done', qa: 'pass', qa_by: 'agent:q1' }
  const statusNow = (files: Files) => JSON.parse(files.get(PROJECT_FILE)!).ledger[0].status

  test(`T-120 (${lang}): an agent's item is not closed while the PM's own record cannot be opened, and why is said`, opts, async ($, on) => {
    const files: Files = new Map([[PROJECT_FILE, PROJECT_WITH], [MINE, JSON.stringify(track('local_pm', { agents: [agent('done')] }))]])
    let isShut = true
    const { clock, start, tool } = damagedWorld($, on, files, {
      read: e => {
        if (isShut && norm(e.path) === MINE) throw new Error('EBUSY: resource busy')

        return undefined
      },
    })
    await start()
    await clock.advance(2_000)
    expect(await tool('ledger', CLOSE)).toMatch(lang === 'zh' ? /無法將 T-01 標記為完成：無法確認負責的 Agent（a1）交付了沒有：.*local_pm\.json 現在打不開（.*fs\.read）.*再試/ : /Cannot mark T-01 done: whether its agent \(a1\) has delivered cannot be told: .*local_pm\.json, cannot be opened right now \(.*fs\.read\).*Try again/)
    expect(statusNow(files)).toBe('open')
    // It opens again: the agent is found done, and the close goes through.
    isShut = false
    await tool('ledger', CLOSE)
    expect(statusNow(files)).toBe('done')
  })

  for (const [name, bytes] of [['empty', ''], ['cut off', own.slice(0, 150)]] as const) {
    test(`T-120 (${lang}): an agent's item is not closed where the PM's own record was damaged (${name}), unless the person has it forced`, opts, async ($, on) => {
      const files: Files = new Map([[PROJECT_FILE, PROJECT_WITH], [MINE, bytes]])
      const { clock, start, tool, kept } = damagedWorld($, on, files)
      await start()
      await clock.advance(2_000)
      expect(kept().length).toBe(1)
      const words = lang === 'zh' ? /無法將 T-01 標記為完成：無法確認負責的 Agent（a1）交付了沒有：.*壞掉過.*local_pm\.json\.damaged-/ : /Cannot mark T-01 done: whether its agent \(a1\) has delivered cannot be told: .*was damaged.*local_pm\.json\.damaged-/
      expect(await tool('ledger', CLOSE)).toMatch(words)
      expect(statusNow(files)).toBe('open')
      await tool('ledger', { ...CLOSE, force: true, note: 'Acme said it is merged' })
      expect(statusNow(files)).toBe('done')
    })
  }

  test(`T-136 (${lang}): a close refused over the PM's own damaged record says what to do once its work was looked at`, opts, async ($, on) => {
    const files: Files = new Map([[PROJECT_FILE, PROJECT_WITH], [MINE, own.slice(0, 150)]])
    const { clock, start, tool } = damagedWorld($, on, files)
    await start()
    await clock.advance(2_000)
    expect(await tool('ledger', CLOSE)).toContain(lang === 'zh' ? '看成果是不是已經合併進專案，再把負責人（owner）改成另一個 Session 或 Agent，或在使用者同意後強制結案。' : 'to see whether its work is merged into the project, then name another session or agent as its owner, or force the close once the user agrees.')
  })

  test(`T-120 (${lang}): an agent's item is not closed while the damaged record cannot be kept either`, opts, async ($, on) => {
    const files: Files = new Map([[PROJECT_FILE, PROJECT_WITH], [MINE, own.slice(0, 150)]])
    const set = files.set.bind(files)
    Object.defineProperty(files, 'set', {
      value: (path: string, text: string) => {
        if (path.includes('.damaged-')) throw new Error('ENOSPC: no space left')

        return set(path, text)
      },
    })
    const { clock, start, tool, kept } = damagedWorld($, on, files)
    await start()
    await clock.advance(2_000)
    expect(await tool('ledger', CLOSE)).toMatch(lang === 'zh' ? /壞掉過.*local_pm\.json/ : /was damaged.*local_pm\.json/)
    expect(kept()).toEqual([])
    expect(statusNow(files)).toBe('open')
  })

  test(`T-120 (${lang}): an agent's item is not closed where the PM's own record was damaged a month ago`, opts, async ($, on) => {
    const aside = `${MINE}.damaged-${NOW - 30 * 24 * HOUR}-0a1b2c`
    const files: Files = new Map([[PROJECT_FILE, PROJECT_WITH], [MINE, JSON.stringify(track('local_pm', {}))], [aside, own.slice(0, 150)]])
    const { clock, start, tool } = damagedWorld($, on, files)
    await start()
    await clock.advance(2_000)
    expect(await tool('ledger', CLOSE)).toContain(aside)
    expect(statusNow(files)).toBe('open')
  })

  test(`T-120 (${lang}): an agent let go of a sound record still does not hold the close`, opts, async ($, on) => {
    const files: Files = new Map([[PROJECT_FILE, PROJECT_WITH], [MINE, JSON.stringify(track('local_pm', {}))]])
    const { clock, start, tool } = damagedWorld($, on, files)
    await start()
    await clock.advance(2_000)
    await tool('ledger', CLOSE)
    expect(statusNow(files)).toBe('done')
  })

  for (const [name, bytes] of [['cannot be opened', JSON.stringify(track('local_pm', { selfHandoff: { at: NOW, tokens: 320_000, to: 'local_new' } }))], ['is damaged', own.slice(0, 150)]] as const) {
    test(`T-120 (${lang}): a hand-over says so where the old PM's record ${name}, and what to do`, opts, async ($, on) => {
      const files: Files = new Map([[MINE, bytes]])
      const toasts: string[] = []
      on('ui.toast', ($, e) => {
        toasts.push(e.text)

        return { value: undefined }
      })
      const { clock } = quotaWorld($, on, 'local_new', files, {
        counts: {
          reads: 0,
          calls: [],
          read: e => {
            if (name === 'cannot be opened' && norm(e.path) === MINE) throw new Error('EBUSY: resource busy')

            return undefined
          },
        },
      })
      await during(clock, $.session.start(START))
      await during(clock, $.prompt.submit({ text: `${handoverMarker('local_pm')} 你是「Acme 商店後台」的 PM，先讀交接筆記。` } as never) as Promise<unknown>)
      await clock.advance(20_000)
      expect(toasts).toEqual([])
      for (let i = 0; i < 6; i++) await clock.advance(10_000)
      expect(toasts.length).toBe(1)
      expect(toasts[0]).toContain('sessions/local_pm.json')
      expect(toasts[0]).toMatch(lang === 'zh' ? /交接沒有完成.*(現在打不開（.*fs\.read）|壞掉了).*\/pm/ : /The hand-over .*did not go through.*(cannot be opened right now \(.*fs\.read\)|is damaged).*\/pm/)
      expect(JSON.parse(files.get(PROJECT_FILE)!).pmId).toBe('local_pm')
      expect(files.get(MINE)).toBe(bytes)
    })
  }
}

// ── An agent's item closed by another session than the PM that started it (T-122) ──

for (const [lang, opts] of [['zh', ZH], ['en', { options: { language: 'en' } }]] as const) {
  const MINE = `${DIR}/sessions/local_pm.json`
  const HELD = `${DIR}/sessions/local_boss.json`
  const agent = (more: object) => ({ id: 'a1', description: 'T-01 Acme coupon field', item: 1, type: 'general-purpose', isolated: true, startedAt: NOW - 600_000, ...more })
  const heldBy = (...agents: object[]) => JSON.stringify(track('local_boss', { agents }))
  const RUNNING = heldBy(agent({ state: 'running' }))
  const DONE = heldBy(agent({ state: 'done', endedAt: NOW - 60_000 }))
  /** An item of the agent's that has passed its QA, in a project whose PM is `pmId`. */
  const projectOf = (pmId: string | null, more: object = {}) =>
    JSON.stringify({ ...JSON.parse(SOUND), pmId, nextId: 2, ledger: [{ ...A_ITEM, status: 'open', qa: { result: 'pass', by: 'agent:q1', at: NOW - 30_000, note: '' } }], ...more })
  const CLOSE = { action: 'update', id: 1, status: 'done' }
  const statusNow = (files: Files) => JSON.parse(files.get(PROJECT_FILE)!).ledger[0].status
  const isRunning = lang === 'zh' ? /無法將 T-01 標記為完成：負責的 Agent「T-01 Acme coupon field」執行中/ : /Cannot mark T-01 done: its agent "T-01 Acme coupon field" is Running/

  test(`T-122 (${lang}): a session that is not the PM does not close an agent's item the PM's record says is running`, opts, async ($, on) => {
    const files: Files = new Map([[PROJECT_FILE, projectOf('local_boss')], [HELD, RUNNING]])
    const { clock, start, tool } = damagedWorld($, on, files)
    await start()
    await clock.advance(2_000)
    expect(await tool('ledger', CLOSE)).toMatch(isRunning)
    expect(statusNow(files)).toBe('open')
    files.set(HELD, DONE)
    await tool('ledger', CLOSE)
    expect(statusNow(files)).toBe('done')
  })

  for (const [name, bytes, aside] of [['cannot be opened', RUNNING, null], ['is cut off', RUNNING.slice(0, 120), null], ['was damaged once', heldBy(), `${HELD}.damaged-${NOW - 30 * 24 * HOUR}-0a1b2c`]] as const) {
    test(`T-122 (${lang}): nor where the PM's record ${name}, and it says which file`, opts, async ($, on) => {
      const files: Files = new Map([[PROJECT_FILE, projectOf('local_boss')], [HELD, bytes]])
      if (aside) files.set(aside, RUNNING.slice(0, 120))
      const { clock, start, tool } = damagedWorld($, on, files, {
        read: e => {
          if (name === 'cannot be opened' && norm(e.path) === HELD) throw new Error('EBUSY: resource busy')

          return undefined
        },
      })
      await start()
      await clock.advance(2_000)
      const said = await tool('ledger', CLOSE)
      expect(said).toMatch(lang === 'zh' ? /無法將 T-01 標記為完成：無法確認負責的 Agent（a1）交付了沒有：/ : /Cannot mark T-01 done: whether its agent \(a1\) has delivered cannot be told: /)
      expect(said).toContain(aside ?? 'local_boss.json')
      expect(statusNow(files)).toBe('open')
      expect(files.get(HELD)).toBe(bytes)
    })
  }

  // Sound JSON that names no session holds nothing of the PM's either: what it held is lost.
  for (const bytes of ['{}', '{"title":"Acme PM"}']) {
    for (const pmId of ['local_pm', 'local_boss'] as const) {
      test(`T-127 (${lang}): an agent's item is not closed where the record of a desktop PM holds nothing of it, ${bytes}, and it says which file (PM: ${pmId})`, opts, async ($, on) => {
        const file = `${DIR}/sessions/${pmId}.json`
        const files: Files = new Map([[PROJECT_FILE, projectOf(pmId)], [file, bytes]])
        const { clock, start, tool, toasts, kept } = damagedWorld($, on, files)
        await start()
        await clock.advance(2_000)
        const said = await tool('ledger', CLOSE)
        expect(said).toMatch(lang === 'zh' ? /無法將 T-01 標記為完成：無法確認負責的 Agent（a1）交付了沒有：.*壞掉過/ : /Cannot mark T-01 done: whether its agent \(a1\) has delivered cannot be told: .*was damaged/)
        expect(said).toContain(file)
        expect(statusNow(files)).toBe('open')
        // Its own session keeps it under another name, says so and begins a new one; another's only reads it.
        expect(kept().map(path => files.get(path))).toEqual(pmId === 'local_pm' ? [bytes] : [])
        expect(toasts.filter(text => text.includes(file)).length).toBe(pmId === 'local_pm' ? 1 : 0)
        if (pmId === 'local_pm') expect(JSON.parse(files.get(file)!).id).toBe('local_pm')
        else expect(files.get(file)).toBe(bytes)
        expect([...files.keys()].filter(path => path.endsWith('/undefined.json'))).toEqual([])
      })
    }
  }

  // One of a desktop PM's with an id but no list of steps is no whole record: the agents it held are not known (T-135).
  for (const pmId of ['local_pm', 'local_boss'] as const) {
    test(`T-135 (${lang}): an agent's item is not closed where the record of a desktop PM holds an id alone, and it says which file (PM: ${pmId})`, opts, async ($, on) => {
      const file = `${DIR}/sessions/${pmId}.json`
      const files: Files = new Map([[PROJECT_FILE, projectOf(pmId)], [file, JSON.stringify({ id: pmId })]])
      const { clock, start, tool } = damagedWorld($, on, files)
      await start()
      await clock.advance(2_000)
      const said = await tool('ledger', CLOSE)
      expect(said).toMatch(lang === 'zh' ? /無法將 T-01 標記為完成：無法確認負責的 Agent（a1）交付了沒有：.*壞掉過/ : /Cannot mark T-01 done: whether its agent \(a1\) has delivered cannot be told: .*was damaged/)
      expect(said).toContain(file)
      expect(statusNow(files)).toBe('open')
    })
  }

  for (const pmId of ['local_boss', 'claude-code:acme', null]) {
    test(`T-122 (${lang}): an agent nobody has a record of holds nothing, whoever closes its item (PM: ${pmId})`, opts, async ($, on) => {
      const files: Files = new Map([[PROJECT_FILE, projectOf(pmId)], [HELD, heldBy(agent({ id: 'a2', state: 'running' }))]])
      const { clock, start, tool } = damagedWorld($, on, files)
      await start()
      await clock.advance(2_000)
      await tool('ledger', CLOSE)
      expect(statusNow(files)).toBe('done')
    })
  }

  // The PM works in a terminal: its record is the core's.
  const BOSS = `${CORE_DIR}/actors/${encodeURIComponent('claude-code:boss')}.json`
  const actorWith = (...agents: object[]) => JSON.stringify({ id: 'claude-code:boss', tool: 'claude-code', title: 'Acme PM', cwd: PROJECT, lastSeenAt: NOW, agents })
  const RUNS = actorWith(agent({ state: 'running' }))
  for (const [name, bytes] of [['cannot be opened', RUNS], ['is cut off', RUNS.slice(0, 80)], ['is empty', ''], ['holds nothing of it', '{}']] as const) {
    test(`T-126 (${lang}): an agent's item is not closed where the record of a PM in a terminal ${name}, and it says which file`, opts, async ($, on) => {
      const files: Files = new Map([[PROJECT_FILE, projectOf('claude-code:boss')], [BOSS, bytes]])
      let isShut = name === 'cannot be opened'
      const { clock, start, tool } = damagedWorld($, on, files, {
        read: e => {
          if (isShut && norm(e.path) === BOSS) throw new Error('EBUSY: resource busy')

          return undefined
        },
      })
      await start()
      await clock.advance(2_000)
      const said = await tool('ledger', CLOSE)
      expect(said).toMatch(lang === 'zh' ? /無法將 T-01 標記為完成：無法確認負責的 Agent（a1）交付了沒有：/ : /Cannot mark T-01 done: whether its agent \(a1\) has delivered cannot be told: /)
      expect(said).toContain(BOSS)
      expect(said).toMatch(isShut ? (lang === 'zh' ? /現在打不開（.*fs\.read/ : /cannot be opened right now \(.*fs\.read/) : lang === 'zh' ? /壞掉過.*worktree 或分支/ : /was damaged.*worktree or branch/)
      expect(statusNow(files)).toBe('open')
      expect(files.get(BOSS)).toBe(bytes)
      // It reads, and has the agent: the close goes by that.
      isShut = false
      files.set(BOSS, RUNS)
      expect(await tool('ledger', CLOSE)).toMatch(isRunning)
      expect(statusNow(files)).toBe('open')
      files.set(BOSS, actorWith(agent({ state: 'done', endedAt: NOW - 60_000 })))
      await tool('ledger', CLOSE)
      expect(statusNow(files)).toBe('done')
    })
  }

  test(`T-126 (${lang}): a damaged record of a PM in a terminal, kept beside one that reads, holds no agent's item`, opts, async ($, on) => {
    const files: Files = new Map([[PROJECT_FILE, projectOf('claude-code:boss')], [BOSS, actorWith()], [`${BOSS}.damaged-${NOW}-0a1b2c`, RUNS.slice(0, 80)]])
    const { clock, start, tool } = damagedWorld($, on, files)
    await start()
    await clock.advance(2_000)
    await tool('ledger', CLOSE)
    expect(statusNow(files)).toBe('done')
  })

  test(`T-126 (${lang}): another session's damaged record of the core's holds no agent's item of a PM in a terminal`, opts, async ($, on) => {
    const other = `${CORE_DIR}/actors/${encodeURIComponent('claude-code:boss2')}.json`
    const files: Files = new Map([[PROJECT_FILE, projectOf('claude-code:boss')], [BOSS, actorWith()], [other, RUNS.slice(0, 80)], [`${other}.damaged-${NOW}-0a1b2c`, '']])
    const { clock, start, tool } = damagedWorld($, on, files)
    await start()
    await clock.advance(2_000)
    await tool('ledger', CLOSE)
    expect(statusNow(files)).toBe('done')
  })

  test(`T-122 (${lang}): the PM after a hand-over does not close the item of an agent the PM before it left running, unless the person has it forced`, opts, async ($, on) => {
    const files: Files = new Map([[PROJECT_FILE, projectOf('local_pm')], [HELD, RUNNING]])
    const { clock, start, tool } = damagedWorld($, on, files)
    await start()
    await clock.advance(2_000)
    const said = await tool('ledger', CLOSE)
    expect(said).toMatch(isRunning)
    expect(said).toMatch(lang === 'zh' ? /前一位 PM 的紀錄.*worktree 或分支/ : /the record of the PM before this one.*worktree or branch/)
    expect(statusNow(files)).toBe('open')
    await tool('ledger', { ...CLOSE, force: true, note: 'Acme said it is merged' })
    expect(statusNow(files)).toBe('done')
  })

  test(`T-122 (${lang}): the PM after a hand-over closes the item of an agent that was done, and of one whose commit is merged since`, opts, async ($, on) => {
    const files: Files = new Map([[PROJECT_FILE, projectOf('local_pm')], [HELD, heldBy(agent({ state: 'verify', commit: '3fa1c2e', endedAt: NOW - 60_000 }))]])
    let isMerged = false
    const clock = mock.clock(on, { now: NOW })
    world(on, 'local_pm', files, [], argv => (argv[1] === 'merge-base' ? { exitCode: isMerged && argv.includes('3fa1c2e') ? 0 : 1, stdout: '' } : argv[1] === 'cherry' ? { exitCode: 0, stdout: '+ 3fa1c2e' } : null))
    await during(clock, $.session.start(START))
    const close = async () => String(((await during(clock, $.tool.call({ tool: 'mcp__project-pm__ledger', ...CLOSE } as never))) as { result?: unknown }).result)
    expect(await close()).toMatch(lang === 'zh' ? /負責的 Agent「T-01 Acme coupon field」待驗收。這是前一位 PM 的紀錄/ : /its agent "T-01 Acme coupon field" is To verify, by the record of the PM before this one/)
    expect(statusNow(files)).toBe('open')
    isMerged = true
    await close()
    expect(statusNow(files)).toBe('done')
    files.set(PROJECT_FILE, projectOf('local_pm'))
    files.set(HELD, DONE)
    isMerged = false
    await close()
    expect(statusNow(files)).toBe('done')
  })

  const SOUND_MINE = JSON.stringify(track('local_pm', {}))
  // [what is there, the PM's own record, the old PM's, is the item awaiting QA, what the board says of it]
  const CASES = [
    ["the PM's own record was damaged", RUNNING.slice(0, 120), null, false, /local_pm\.json\.damaged-/],
    ['the PM before it left the agent running', SOUND_MINE, RUNNING, false, lang === 'zh' ? /前一位 PM 的紀錄/ : /the PM before this one/],
    ['the PM before it left a commit to merge', SOUND_MINE, heldBy(agent({ state: 'verify', commit: '3fa1c2e', endedAt: NOW - 60_000 })), true, lang === 'zh' ? /前一位 PM 的紀錄/ : /the PM before this one/],
    ['the PM before it left the agent done', SOUND_MINE, DONE, true, null],
    ['nobody has a record of the agent', SOUND_MINE, null, true, null],
  ] as const
  for (const [name, mine, held, isAwaiting, says] of CASES) {
    test(`T-122 (${lang}): the board and the pane count an agent's item as ${isAwaiting ? 'awaiting QA' : 'not delivered'} where ${name}`, opts, async ($, on) => {
      const files: Files = new Map([[PROJECT_FILE, projectOf('local_pm', { ledger: [{ ...A_ITEM, status: 'open' }] })], [MINE, mine], ...(held ? [[HELD, held] as const] : [])])
      const { clock, start, tool } = damagedWorld($, on, files)
      await start()
      await clock.advance(2_000)
      const board = await tool('board', {})
      const lines = board.split('\n').filter(line => line.startsWith(lang === 'zh' ? '- [Agent 待確認] 工作項目 T-01「Acme coupon field」：' : '- [Agent to check] Work item T-01 "Acme coupon field": '))
      expect(lines.length).toBe(says ? 1 : 0)
      if (says) expect(lines[0]).toMatch(says)
      expect(board.includes(lang === 'zh' ? '- [待 QA] T-01' : '- [Awaiting QA] T-01')).toBe(isAwaiting)
      const ui = await $.ui.mount({ plugin: 'project-pm', surface: 'desktop', component: 'Pane', requestId: 'project-pm', props: { title: 'PM', isFocused: false, bodyColumns: 44, placement: 'dock', scroll: { offset: 0, bodyRows: 60 } } } as never)
      const { all: texts, rows } = await wholeBoard(ui)
      await ui.unmount()
      expect(texts).toContain('Acme coupon field')
      expect([howMany(rows, lang === 'zh' ? '待 QA' : 'awaiting QA'), texts.includes(lang === 'zh' ? '等待驗收' : 'Waiting for QA')]).toEqual([isAwaiting ? 1 : 0, isAwaiting])
    })
  }
}

// ── The undo of the compaction button where this session's own record is not loaded (T-122) ──

for (const [lang, opts] of [['zh', ZH], ['en', { options: { language: 'en' } }]] as const) {
  test(`T-122 (${lang}): the undo of the compaction button says it undid nothing while this session's own record cannot be opened, and can be tried again`, opts, async ($, on) => {
    const MINE = `${DIR}/sessions/local_pm.json`
    const SETTINGS = `${PROJECT.replace(/\\/g, '/')}/.claude/settings.local.json`
    const before = '{\n  "model": "opus"\n}\n'
    const set = withAutoCompact(before, 300_000)!
    const files: Files = new Map([[SETTINGS, set], [MINE, JSON.stringify(track('local_pm', { report: { status: 'done', summary: 'Acme' }, reportAt: NOW - 60_000, autoCompactSet: { path: SETTINGS, before, at: NOW - 60_000 } }))]])
    // Which reads of the record another program lets through.
    let isOpen = (_look: number) => false
    let looks = 0
    const counts: Counts = {
      reads: 0,
      calls: [],
      sessions: WITH_PM,
      read: e => {
        if (norm(e.path) === MINE && !isOpen(++looks)) throw new Error('EBUSY: resource busy')

        return undefined
      },
    }
    const { clock, mine } = quotaWorld($, on, 'local_pm', files, { counts })
    on('ui.log', () => ({ value: undefined }))
    // It is held as this session starts, and at the next poll through the session's own look at it (four reads); the
    // round after that look, which the pane is drawn from, reads it.
    await during(clock, $.session.start(START))
    looks = 0
    isOpen = look => look === 5
    await clock.advance(31_000)
    await clock.advance(2_000)
    const ui = await $.ui.mount({ plugin: 'project-pm', surface: 'desktop', component: 'Pane', requestId: 'project-pm', props: { title: 'PM', isFocused: false, bodyColumns: 60, placement: 'dock', scroll: { offset: 0, bodyRows: 120 } } } as never)
    isOpen = () => false
    await during(clock, ui.press({ key: 'autocompact:undo' }))
    const said = (await ui.findAll({ type: 'Text' })).map(one => String(one.text ?? '')).join('\n')
    expect(said).toMatch(lang === 'zh' ? /沒有復原：.*local_pm\.json.*打不開（.*fs\.read.*什麼都沒有改.*再按一次/ : /It was not undone: .*local_pm\.json, which cannot be opened right now \(.*fs\.read.*nothing was changed.*press the button again/)
    expect((await ui.find({ key: 'notice' }))!.props).toMatchObject({ borderColor: 'error' })
    expect(files.get(SETTINGS)).toBe(set)
    isOpen = () => true
    await during(clock, ui.press({ key: 'autocompact:undo' }))
    expect(files.get(SETTINGS)).toBe(before)
    expect(mine().autoCompactSet).toBeUndefined()
    await ui.unmount()
  })
}

// ── An item whose owning session's own record cannot be read (T-126), in the mod as in the core (T-122) ──

for (const [lang, opts] of [['zh', ZH], ['en', { options: { language: 'en' } }]] as const) {
  const MINE = `${DIR}/sessions/local_pm.json`
  const CLOSE = { action: 'update', id: 1, status: 'done' }
  const statusNow = (files: Files) => JSON.parse(files.get(PROJECT_FILE)!).ledger[0].status
  const cannotTell = lang === 'zh' ? /無法確認負責的 Session「.+」做完了沒有：它的紀錄檔/ : /whether the owning session ".+" has finished cannot be told: its record/
  const tag = lang === 'zh' ? '- [負責人待確認] 工作項目 T-01「Acme coupon field」：' : '- [Owner to check] Work item T-01 "Acme coupon field": '
  const projectOf = (pmId: string, owner: string, more: object = {}) => JSON.stringify({ ...JSON.parse(SOUND), pmId, nextId: 2, ledger: [{ ...A_ITEM, owner, ...more }] })
  const qa = { result: 'pass', by: 'agent:q1', at: NOW - 30_000, note: '' }

  for (const owner of ['local_open', 'local_gone'] as const) {
    const OWNERS = `${DIR}/sessions/${owner}.json`
    const whole = JSON.stringify(track(owner, { report: { status: 'done', summary: 'Acme coupons are in.' }, reportAt: NOW - 60_000 }))
    for (const [name, bytes] of [['cannot be opened', whole], ['is damaged', whole.slice(0, 120)]] as const) {
      for (const pmId of ['local_pm', 'local_boss'] as const) {
        test(`T-126 (${lang}): an item is not closed where the record of the session that owns it ${name}, and it says which file (${owner}, PM: ${pmId})`, opts, async ($, on) => {
          const files: Files = new Map([[PROJECT_FILE, projectOf(pmId, owner, { qa })], [MINE, JSON.stringify(track('local_pm', {}))], [OWNERS, whole]])
          let isShut = false
          const { clock, start, tool } = damagedWorld($, on, files, {
            read: e => {
              if (isShut && norm(e.path) === OWNERS) throw new Error('EBUSY: resource busy')

              return undefined
            },
          })
          // Read once while it was whole: what the mod still holds of it does not stand for the record either.
          await start()
          await clock.advance(2_000)
          files.set(OWNERS, bytes)
          isShut = name === 'cannot be opened'
          const said = await tool('ledger', CLOSE)
          expect(said).toMatch(cannotTell)
          expect(said).toContain(OWNERS)
          if (isShut) expect(said).toMatch(lang === 'zh' ? /現在打不開（.*fs\.read/ : /cannot be opened right now \(.*fs\.read/)
          expect(statusNow(files)).toBe('open')
          expect(files.get(OWNERS)).toBe(bytes)
          files.set(OWNERS, whole)
          isShut = false
          await tool('ledger', CLOSE)
          expect(statusNow(files)).toBe('done')
        })
      }
    }

    test(`T-126 (${lang}): the board and the pane say so, and do not count it as awaiting QA (${owner})`, opts, async ($, on) => {
      const files: Files = new Map([[PROJECT_FILE, projectOf('local_pm', owner)], [MINE, JSON.stringify(track('local_pm', {}))], [OWNERS, whole.slice(0, 120)]])
      const { clock, start, tool } = damagedWorld($, on, files)
      await start()
      const see = async () => {
        await clock.advance(31_000)
        await clock.advance(2_000)
        const board = await tool('board', {})
        const ui = await $.ui.mount({ plugin: 'project-pm', surface: 'desktop', component: 'Pane', requestId: 'project-pm', props: { title: 'PM', isFocused: false, bodyColumns: 44, placement: 'dock', scroll: { offset: 0, bodyRows: 60 } } } as never)
        const { rows } = await wholeBoard(ui)
        await ui.unmount()

        return { said: board.split('\n').filter(line => line.startsWith(tag)), isOnBoard: board.includes(lang === 'zh' ? '- [待 QA] T-01' : '- [Awaiting QA] T-01'), isInPane: howMany(rows, lang === 'zh' ? '待 QA' : 'awaiting QA') === 1 }
      }
      const held = await see()
      expect(held.said.length).toBe(1)
      expect(held.said[0]).toMatch(cannotTell)
      expect(held.said[0]).toContain(OWNERS)
      expect([held.isOnBoard, held.isInPane]).toEqual([false, false])
      files.set(OWNERS, whole)
      expect(await see()).toEqual({ said: [], isOnBoard: true, isInPane: true })
    })
  }

  // Sound JSON that names no session is no record of the owner's either: the round and the close went wrong on it.
  for (const owner of ['local_open', 'local_gone'] as const) {
    const OWNERS = `${DIR}/sessions/${owner}.json`
    for (const [name, bytes] of [['{}', '{}'], ['a title alone', '{"title":"Acme coupons"}']] as const) {
      test(`T-134 (${lang}): an item is not closed where the mod's record of the desktop session that owns it holds ${name}, and it says why and what to do (${owner})`, opts, async ($, on) => {
        const files: Files = new Map([[PROJECT_FILE, projectOf('local_pm', owner, { qa })], [MINE, JSON.stringify(track('local_pm', {}))], [OWNERS, bytes]])
        const { clock, start, tool } = damagedWorld($, on, files)
        await start()
        await clock.advance(33_000)
        const words = lang === 'zh' ? /無法確認負責的 Session「.+」做完了沒有：它的紀錄檔壞掉了.*請打開這個 Session/ : /whether the owning session ".+" has finished cannot be told: its record is damaged .*Open that session/
        const said = await tool('ledger', CLOSE)
        expect(said).toMatch(words)
        expect(said).toContain(OWNERS)
        expect(statusNow(files)).toBe('open')
        const board = await tool('board', {})
        expect(board.split('\n').filter(line => line.startsWith(tag)).join('\n')).toMatch(words)
        // Read alone: the session whose record it is keeps it aside, once it is opened.
        expect(files.get(OWNERS)).toBe(bytes)
        files.set(OWNERS, JSON.stringify(track(owner, { report: { status: 'done', summary: 'Acme coupons are in.' }, reportAt: NOW - 60_000, turnAt: NOW - 60_000, planAt: 0 })))
        await tool('ledger', CLOSE)
        expect(statusNow(files)).toBe('done')
      })
    }
  }

  // One with an id but no list of steps (T-135): what was left to do is not known, whatever else it says.
  for (const owner of ['local_open', 'local_gone'] as const) {
    const OWNERS = `${DIR}/sessions/${owner}.json`
    const said = { report: { status: 'done', summary: 'Acme coupons are in.' }, reportAt: NOW - 60_000, turnAt: NOW - 60_000 }
    for (const [name, record] of [['an id alone', { id: owner }], ['no list of steps beside its report', { ...track(owner, said), plan: undefined }], ['a list of steps that is none', { ...track(owner, said), plan: null }]] as const) {
      test(`T-135 (${lang}): the round and the board go on, and an item is not closed, where the mod's record of the session that owns it holds ${name} (${owner})`, opts, async ($, on) => {
        const bytes = JSON.stringify(record)
        const files: Files = new Map([[PROJECT_FILE, projectOf('local_pm', owner, { qa })], [MINE, JSON.stringify(track('local_pm', {}))], [OWNERS, bytes]])
        // Another session's work, which the same round reads.
        files.set(`${DIR}/sessions/local_ask.json`, JSON.stringify(track('local_ask', { ask: 'Which Acme banner goes first?', turnAt: NOW - 60_000 })))
        const { clock, start, tool } = damagedWorld($, on, files)
        await start()
        await clock.advance(33_000)
        const words = lang === 'zh' ? /無法確認負責的 Session「.+」做完了沒有：它的紀錄檔壞掉了.*請打開這個 Session/ : /whether the owning session ".+" has finished cannot be told: its record is damaged .*Open that session/
        const refused = await tool('ledger', CLOSE)
        expect(refused).toMatch(words)
        expect(refused).toContain(OWNERS)
        expect(statusNow(files)).toBe('open')
        const board = await tool('board', {})
        expect(board.split('\n').filter(line => line.startsWith(tag)).join('\n')).toMatch(words)
        expect(board).toContain('Which Acme banner goes first?')
        expect(files.get(OWNERS)).toBe(bytes)
        files.set(OWNERS, JSON.stringify(track(owner, { ...said, planAt: 0 })))
        await tool('ledger', CLOSE)
        expect(statusNow(files)).toBe('done')
      })
    }
  }

  test(`T-135 (${lang}): a session whose own record holds no list of steps keeps it aside and goes on, and its item is held until it reports`, opts, async ($, on) => {
    const bytes = '{"id":"local_pm","title":"Acme PM"}'
    const files: Files = new Map([[PROJECT_FILE, projectOf('local_pm', 'local_pm', { qa })], [MINE, bytes]])
    const { clock, start, tool, kept, toasts } = damagedWorld($, on, files)
    await start()
    await clock.advance(33_000)
    expect(kept().map(path => files.get(path))).toEqual([bytes])
    expect(toasts.filter(text => text.includes(MINE)).length).toBe(1)
    expect(JSON.parse(files.get(MINE)!)).toMatchObject({ id: 'local_pm', plan: [] })
    expect(await tool('ledger', CLOSE)).toContain(kept()[0]!)
    expect(statusNow(files)).toBe('open')
  })

  // What it reported through the core's report tool is in the core's own record of it: a session in a terminal, one of the
  // desktop app's, and one the app no longer lists, whose record of the mod's is older and says done.
  for (const owner of ['claude-code:abc', 'local_open', 'local_gone'] as const) {
    const ACTOR = `${CORE_DIR}/actors/${encodeURIComponent(owner)}.json`
    const actorOf = (status: string, at: number) => JSON.stringify({ id: owner, tool: 'claude-code', title: 'Acme coupons', cwd: PROJECT, lastSeenAt: at, report: { status, summary: 'The Acme coupon table is locked.' }, reportAt: at })
    const whole = actorOf('blocked', NOW - 60_000)
    const held = lang === 'zh' ? /無法確認負責的 Session「.+」做完了沒有：/ : /whether the owning session ".+" has finished cannot be told: /
    const filesOf = (more: object = {}): Files =>
      new Map([[PROJECT_FILE, projectOf('local_pm', owner, more)], [MINE, JSON.stringify(track('local_pm', {}))], ...(owner === 'claude-code:abc' ? [] : [[`${DIR}/sessions/${owner}.json`, JSON.stringify(track(owner, { report: { status: 'done', summary: 'Acme coupons are in.' }, reportAt: NOW - 3_600_000, turnAt: NOW - 3_600_000, planAt: 0 }))] as [string, string]])])

    for (const [name, bytes] of [['cannot be opened', whole], ['is cut off', whole.slice(0, 60)], ['is empty', ''], ['holds nothing of it', '{}']] as const) {
      test(`T-126 (${lang}): an item is not closed where the core's record of the session that owns it ${name}, and it says which file (${owner})`, opts, async ($, on) => {
        const files = filesOf({ qa })
        files.set(ACTOR, bytes)
        // Another session's, that nobody can read either, holds nothing.
        files.set(`${CORE_DIR}/actors/local_other.json`, '{"id": "local_o')
        let isShut = name === 'cannot be opened'
        const { clock, start, tool } = damagedWorld($, on, files, {
          read: e => {
            if (isShut && norm(e.path) === ACTOR) throw new Error('EBUSY: resource busy')

            return undefined
          },
        })
        await start()
        await clock.advance(2_000)
        const said = await tool('ledger', CLOSE)
        expect(said).toMatch(held)
        expect(said).toContain(ACTOR)
        if (isShut) expect(said).toMatch(lang === 'zh' ? /現在打不開（.*fs\.read/ : /cannot be opened right now \(.*fs\.read/)
        else expect(said).toMatch(lang === 'zh' ? /再回報一次.*改成另一個 Session 或 Agent/ : /report once more.*another session or agent as its owner/)
        expect(said).toContain('force: true')
        expect(statusNow(files)).toBe('open')
        expect(files.get(ACTOR)).toBe(bytes)
        // It reads again, the file itself as it was: it is that report the close goes by.
        files.set(ACTOR, whole)
        isShut = false
        expect(await tool('ledger', CLOSE)).toMatch(lang === 'zh' ? /回報工作卡住了/ : /reported its work is blocked/)
        expect(statusNow(files)).toBe('open')
        // The ways out while it stays damaged: another owner, or a new report of that session's, which starts a new record.
        files.set(ACTOR, whole.slice(0, 60))
        await tool('ledger', { ...CLOSE, owner: 'local_new', qa: 'pass', qa_by: 'agent:q1' })
        expect(statusNow(files)).toBe('done')
        await tool('ledger', { action: 'update', id: 1, status: 'open', owner })
        await tool('ledger', { ...CLOSE, qa: 'pass', qa_by: 'agent:q1' })
        expect(statusNow(files)).toBe('open')
        files.set(ACTOR, actorOf('done', NOW + 1_000))
        await tool('ledger', CLOSE)
        expect(statusNow(files)).toBe('done')
      })
    }

    test(`T-126 (${lang}): the board and the pane say so of the core's record too, and do not count it as awaiting QA (${owner})`, opts, async ($, on) => {
      const files = filesOf()
      files.set(ACTOR, whole.slice(0, 60))
      const { clock, start, tool } = damagedWorld($, on, files)
      await start()
      await clock.advance(33_000)
      const board = await tool('board', {})
      const ui = await $.ui.mount({ plugin: 'project-pm', surface: 'desktop', component: 'Pane', requestId: 'project-pm', props: { title: 'PM', isFocused: false, bodyColumns: 44, placement: 'dock', scroll: { offset: 0, bodyRows: 60 } } } as never)
      const { rows } = await wholeBoard(ui)
      await ui.unmount()
      const said = board.split('\n').filter(line => line.startsWith(tag))
      expect(said.length).toBe(1)
      expect(said[0]).toMatch(held)
      expect(said[0]).toContain(ACTOR)
      expect([board.includes(lang === 'zh' ? '- [待 QA] T-01' : '- [Awaiting QA] T-01'), howMany(rows, lang === 'zh' ? '待 QA' : 'awaiting QA')]).toEqual([false, 0])
    })
  }

  // A desktop session's steps are in the mod's record of it: damaged, that began anew without them. The PM is one too.
  for (const owner of ['local_open', 'local_gone', 'local_pm'] as const) {
    const OWNERS = `${DIR}/sessions/${owner}.json`
    const ACTOR = `${CORE_DIR}/actors/${owner}.json`
    const brokenAt = NOW - 3 * HOUR
    const KEPT = `${OWNERS}.damaged-${brokenAt}-0a1b2c`
    const anew = (more: object = {}) => JSON.stringify(track(owner, { turnAt: NOW - 60_000, planAt: 0, ...more }))
    const report = { status: 'done', summary: 'Acme coupons are in.' }
    const reportedToCore = (at: number) => JSON.stringify({ id: owner, tool: 'claude-code', title: 'Acme coupons', cwd: PROJECT, lastSeenAt: at, report, reportAt: at })
    const cannotTell = lang === 'zh' ? /無法確認負責的 Session「.+」做完了沒有：它的紀錄壞掉過，現在的是新開始的/ : /whether the owning session ".+" has finished cannot be told: its record was damaged and began anew/
    const mayMiss = lang === 'zh' ? '- [步驟可能有漏] 工作項目 T-01「Acme coupon field」：' : '- [Steps may be missing] Work item T-01 "Acme coupon field": '
    const filesOf = (record: string, more: [string, string][] = []): Files =>
      new Map([[PROJECT_FILE, projectOf('local_pm', owner, { qa })], [MINE, JSON.stringify(track('local_pm', {}))], [KEPT, '{"id": "local_'], [OWNERS, record], ...more])

    for (const [name, record, more] of [
      ['has said nothing yet', anew(), []],
      ['went on with a plan it no longer holds', anew({ planAt: NOW - 60_000 }), []],
      ['wrapped a turn up', anew({ planAt: NOW - 60_000, recapAt: NOW - 60_000, recap: 'The Acme tests are in.' }), []],
      ['had reported to the core before the damage', anew(), [[ACTOR, reportedToCore(brokenAt - HOUR)]]],
    ] as [string, string, [string, string][]][]) {
      test(`T-134 (${lang}): the steps lost with the mod's damaged record of a session hold its item until it says where it stands, where it ${name} (${owner})`, opts, async ($, on) => {
        const files = filesOf(record, more)
        const { clock, start, tool } = damagedWorld($, on, files)
        await start()
        await clock.advance(33_000)
        const said = await tool('ledger', CLOSE)
        expect(said).toMatch(cannotTell)
        expect(said).toContain(KEPT)
        expect(statusNow(files)).toBe('open')
        const board = await tool('board', {})
        expect(board.split('\n').filter(line => line.startsWith(tag)).join('\n')).toMatch(cannotTell)
        expect(board).not.toContain(mayMiss)
        // It reports, through the core here: the close goes by that, and the board says what it may leave out.
        files.set(ACTOR, reportedToCore(NOW + 1_000))
        const after = (await tool('board', {})).split('\n').filter(line => line.startsWith(tag) || line.startsWith(mayMiss))
        expect(after.length).toBe(1)
        expect(after[0]!.startsWith(mayMiss)).toBe(true)
        expect(after[0]).toContain(KEPT)
        await tool('ledger', CLOSE)
        expect(statusNow(files)).toBe('done')
        expect(files.get(KEPT)).toBe('{"id": "local_')
      })
    }

    for (const [name, record, isSaid] of [
      ['reported through the mod', anew({ report, reportAt: NOW - 60_000 }), true],
      ['wrote its whole list again, all done', anew({ plan: [{ content: 'Wire the field', status: 'completed' }], planAt: NOW - 60_000 }), false],
    ] as const) {
      test(`T-134 (${lang}): the mod's damaged record of a session holds nothing once it ${name} (${owner})`, opts, async ($, on) => {
        const files = filesOf(record)
        const { clock, start, tool } = damagedWorld($, on, files)
        await start()
        await clock.advance(33_000)
        const board = await tool('board', {})
        expect([board.includes(tag), board.includes(mayMiss)]).toEqual([false, isSaid])
        await tool('ledger', CLOSE)
        expect(statusNow(files)).toBe('done')
      })
    }
  }

  // Once it has reported after the damage, that damage holds its items no more, a turn without a report later either.
  for (const owner of ['local_open', 'local_gone', 'claude-code:abc'] as const) {
    const ACTOR = `${CORE_DIR}/actors/${encodeURIComponent(owner)}.json`
    const OWNERS = owner === 'claude-code:abc' ? ACTOR : `${DIR}/sessions/${owner}.json`
    const KEPT = `${OWNERS}.damaged-${NOW - 3 * HOUR}-0a1b2c`
    const mayMiss = lang === 'zh' ? '- [步驟可能有漏] 工作項目 T-01「Acme coupon field」：' : '- [Steps may be missing] Work item T-01 "Acme coupon field": '
    const own = (more: object) => JSON.stringify(track(owner, { turnAt: NOW - 60_000, planAt: 0, ...more }))
    const actor = (at: number) => JSON.stringify({ id: owner, tool: 'claude-code', title: 'Acme coupons', cwd: PROJECT, lastSeenAt: NOW - 60_000, turnAt: NOW - 60_000, state: 'idle', reportAt: at })
    const cases: [string, [string, string][], boolean, boolean][] =
      owner === 'claude-code:abc'
        ? [['reported, then had a turn without a report', [[ACTOR, actor(NOW - HOUR)]], false, true]]
        : [
            ['reported through the mod, then had a turn without a report', [[OWNERS, own({ reportAt: NOW - HOUR })]], false, true],
            ['reported through the core, then had a turn without a report', [[OWNERS, own({})], [ACTOR, actor(NOW - HOUR)]], false, true],
            ['reported through the core before the damage alone', [[OWNERS, own({})], [ACTOR, actor(NOW - 5 * HOUR)]], true, false],
            ['wrote its whole list, an empty one', [[OWNERS, own({ planAt: NOW - 60_000, isListWritten: true })]], false, false],
          ]
    for (const [name, records, isHeld, isNamed] of cases) {
      test(`T-134 (${lang}): a session's damaged record ${isHeld ? 'holds' : 'does not hold'} its item where it ${name} (${owner})`, opts, async ($, on) => {
        const files: Files = new Map([[PROJECT_FILE, projectOf('local_pm', owner, { qa })], [MINE, JSON.stringify(track('local_pm', {}))], [KEPT, '{"id": "'], ...records])
        const { clock, start, tool } = damagedWorld($, on, files)
        await start()
        await clock.advance(33_000)
        const board = await tool('board', {})
        expect([board.includes(tag), board.includes(mayMiss)]).toEqual([isHeld, isNamed])
        await tool('ledger', CLOSE)
        expect(statusNow(files)).toBe(isHeld ? 'open' : 'done')
      })
    }
  }

  // The same, by what the session does, one that works for a PM: its own record is found cut off at its start.
  for (const [name, isHeld, isNamed] of [
    ['reports, then has a turn without a report', false, true],
    ['writes an empty list with TodoWrite', false, false],
    ['writes an empty list with update_plan', false, false],
    ['goes on with a plan its record does not hold, and wraps up', true, false],
  ] as const) {
    test(`T-134 (${lang}): the steps lost with a session's own damaged record ${isHeld ? 'hold' : 'do not hold'} its item where it ${name}`, opts, async ($, on) => {
      const files: Files = new Map([[PROJECT_FILE, projectOf('local_boss', 'local_pm', { qa })], [MINE, JSON.stringify(track('local_pm', { plan: [{ content: 'Wire the Acme field', status: 'pending' }] })).slice(0, 90)]])
      on('tool.call', { tool: 'TodoWrite' }, () => ({ result: 'ok' }))
      on('tool.call', { tool: 'mcp__ccd_turn__update_plan' }, () => ({ result: 'ok' }))
      on('tool.call', { tool: 'mcp__ccd_turn__wrap_up' }, () => ({ result: 'ok' }))
      on('turn.start', (_$: unknown, e: { turnId: string }) => ({ turnId: e.turnId }))
      on('turn.complete', () => ({ text: '' }))
      const { clock, start, tool, kept } = damagedWorld($, on, files)
      await start()
      await clock.advance(33_000)
      expect(await tool('ledger', CLOSE)).toContain(kept()[0]!)
      let n = 0
      const turn = async (work?: () => Promise<unknown>) => {
        const turnId = `t${++n}`
        await during(clock, $.turn.start({ text: '', turnId } as never))
        await work?.()
        await clock.advance(1_000)
        await during(clock, $.turn.complete({ answer: 'You are welcome.', durationMs: 1, isAborted: false, turnId, reason: 'answer' } as never))
      }
      await turn(async () => {
        if (name.startsWith('reports')) await tool('report', { status: 'done', summary: 'Acme coupons are in.' })
        else if (name.includes('TodoWrite')) await during(clock, $.tool.call({ tool: 'TodoWrite', todos: [] } as never))
        else if (name.includes('update_plan')) await during(clock, $.tool.call({ tool: 'mcp__ccd_turn__update_plan', items: [] } as never))
        else {
          await during(clock, $.tool.call({ tool: 'mcp__ccd_turn__update_plan', advance: true } as never))
          await during(clock, $.tool.call({ tool: 'mcp__ccd_turn__wrap_up', recap: 'The Acme tests are in.' } as never))
        }
      })
      await turn()
      await turn()
      expect(JSON.parse(files.get(MINE)!).report).toBeUndefined()
      const board = await tool('board', {})
      expect([board.includes(tag), board.includes(lang === 'zh' ? '- [步驟可能有漏] 工作項目 T-01' : '- [Steps may be missing] Work item T-01')]).toEqual([isHeld, isNamed])
      await tool('ledger', CLOSE)
      expect(statusNow(files)).toBe(isHeld ? 'open' : 'done')
    })
  }

  test(`T-134 (${lang}): the board says how to go on where the record of the session that owns an item names no session`, opts, async ($, on) => {
    const files: Files = new Map([[PROJECT_FILE, projectOf('local_pm', 'local_open', { qa })], [MINE, JSON.stringify(track('local_pm', {}))], [`${DIR}/sessions/local_open.json`, '{}']])
    const { clock, start, tool } = damagedWorld($, on, files)
    await start()
    await clock.advance(33_000)
    const line = (await tool('board', {})).split('\n').find(one => one.startsWith(tag)) ?? ''
    expect(line).toMatch(lang === 'zh' ? /把負責人（owner）改成另一個 Session 或 Agent，或在使用者同意後強制結案/ : /name another session or agent as its owner, or force the close once the user agrees/)
  })

  test(`T-134 (${lang}): the steps lost with a record that is found damaged only now hold the item too`, opts, async ($, on) => {
    // The PM's own session: its record is cut off, and put aside at its start.
    const files: Files = new Map([[PROJECT_FILE, projectOf('local_pm', 'local_pm', { qa })], [MINE, JSON.stringify(track('local_pm', { plan: [{ content: 'Wire the Acme field', status: 'pending' }] })).slice(0, 90)]])
    const { clock, start, tool, kept } = damagedWorld($, on, files)
    await start()
    await clock.advance(33_000)
    expect(kept().length).toBe(1)
    expect(await tool('ledger', CLOSE)).toContain(kept()[0]!)
    expect(statusNow(files)).toBe('open')
  })

  // What a session still had to do was in the core's record of it: damaged, that began anew without its steps. With this mod,
  // a desktop session's are in the mod's own record of it.
  for (const owner of ['claude-code:abc', 'local_open', 'local_gone'] as const) {
    const ACTOR = `${CORE_DIR}/actors/${encodeURIComponent(owner)}.json`
    const KEPT = `${ACTOR}.damaged-${NOW - 40 * 24 * HOUR}-0a1b2c`
    const actorOf = (more: object = {}) => JSON.stringify({ id: owner, tool: 'claude-code', title: 'Acme coupons', cwd: PROJECT, lastSeenAt: NOW - 60_000, turnAt: NOW - 60_000, state: 'idle', ...more })
    const done = { report: { status: 'done', summary: 'Acme coupons are in.' }, reportAt: NOW - 60_000 }
    const cannotTell = lang === 'zh' ? /無法確認負責的 Session「.+」做完了沒有：它的紀錄壞掉過，現在的是新開始的/ : /whether the owning session ".+" has finished cannot be told: its record was damaged and began anew/
    const mayMiss = lang === 'zh' ? '- [步驟可能有漏] 工作項目 T-01「Acme coupon field」：' : '- [Steps may be missing] Work item T-01 "Acme coupon field": '
    const filesOf = (record: string | null, more: object = {}): Files => new Map([[PROJECT_FILE, projectOf('local_pm', owner, more)], [MINE, JSON.stringify(track('local_pm', {}))], [KEPT, '{"id": "'], ...(record === null ? [] : [[ACTOR, record] as [string, string]])])

    for (const [name, record] of [['began anew', actorOf()], ['is not there yet', null], ['holds a step added since', actorOf({ plan: [{ content: 'Say so', status: 'completed' }], planAt: NOW - 60_000, taskIds: ['7'] })]] as const) {
      test(`T-127 (${lang}): the steps lost with a session's damaged record hold its item until it says where it stands, where the new one ${name} (${owner})`, opts, async ($, on) => {
        const files = filesOf(record, { qa })
        const { clock, start, tool } = damagedWorld($, on, files)
        await start()
        await clock.advance(33_000)
        const said = await tool('ledger', CLOSE)
        expect(said).toMatch(cannotTell)
        expect(said).toContain(KEPT)
        expect(statusNow(files)).toBe('open')
        const board = await tool('board', {})
        expect(board.split('\n').filter(line => line.startsWith(tag)).join('\n')).toMatch(cannotTell)
        expect(board).not.toContain(mayMiss)
        files.set(ACTOR, actorOf(done))
        await tool('ledger', CLOSE)
        expect(statusNow(files)).toBe('done')
        expect(files.get(KEPT)).toBe('{"id": "')
      })
    }

    // The core's hooks: each id at its step's place, and '' for what TodoWrite wrote (after the ids where that list was empty).
    for (const taskIds of [['', '7'], ['7', '']]) {
      test(`T-135 (${lang}): a session's damaged record holds nothing once it wrote its whole list, also after a task was added to that (${taskIds.join()}, ${owner})`, opts, async ($, on) => {
        const plan = taskIds[0] ? [{ content: 'Say so', status: 'completed' }] : [{ content: 'Wire the field', status: 'completed' }, { content: 'Say so', status: 'completed' }]
        const files = filesOf(actorOf({ plan, planAt: NOW - 60_000, taskIds }), { qa })
        const { clock, start, tool } = damagedWorld($, on, files)
        await start()
        await clock.advance(33_000)
        const board = await tool('board', {})
        expect([board.includes(tag), board.includes(mayMiss)]).toEqual([false, false])
        await tool('ledger', CLOSE)
        expect(statusNow(files)).toBe('done')
      })
    }

    test(`T-127 (${lang}): once it reports, the board still says which steps that may leave out, until it writes its whole list again (${owner})`, opts, async ($, on) => {
      const files = filesOf(actorOf(done))
      const { clock, start, tool } = damagedWorld($, on, files)
      await start()
      await clock.advance(33_000)
      const see = async () => (await tool('board', {})).split('\n').filter(line => line.startsWith(mayMiss) || line.startsWith(tag))
      const [line, ...more] = await see()
      expect(more).toEqual([])
      expect(line!.startsWith(mayMiss)).toBe(true)
      expect(line).toContain(KEPT)
      files.set(ACTOR, actorOf({ ...done, plan: [{ content: 'Wire the field', status: 'completed' }], planAt: NOW }))
      expect(await see()).toEqual([])
    })

    if (owner !== 'claude-code:abc') {
      test(`T-127 (${lang}): a desktop session whose steps are in the mod's own record holds nothing for the core's (${owner})`, opts, async ($, on) => {
        const files = filesOf(actorOf(), { qa })
        files.set(`${DIR}/sessions/${owner}.json`, JSON.stringify(track(owner, { ...done, turnAt: NOW - 60_000, planAt: 0 })))
        const { clock, start, tool } = damagedWorld($, on, files)
        await start()
        await clock.advance(33_000)
        const board = await tool('board', {})
        expect([board.includes(tag), board.includes(mayMiss)]).toEqual([false, false])
        await tool('ledger', CLOSE)
        expect(statusNow(files)).toBe('done')
      })
    }
  }

  test(`T-126 (${lang}): a session that never had a record still holds nothing`, opts, async ($, on) => {
    const files: Files = new Map([[PROJECT_FILE, projectOf('local_pm', 'local_gone', { qa })], [MINE, JSON.stringify(track('local_pm', {}))]])
    const { clock, start, tool } = damagedWorld($, on, files)
    await start()
    await clock.advance(2_000)
    await tool('ledger', CLOSE)
    expect(statusNow(files)).toBe('done')
  })
}

// ── The compaction button where this session's own record is not loaded (T-126) ──

for (const [lang, opts] of [['zh', ZH], ['en', { options: { language: 'en' } }]] as const) {
  test(`T-126 (${lang}): the compaction button changes nothing while this session's own record cannot be opened, for it could not be undone, and can be pressed again`, opts, async ($, on) => {
    const MINE = `${DIR}/sessions/local_pm.json`
    const SETTINGS = `${PROJECT.replace(/\\/g, '/')}/.claude/settings.local.json`
    const before = '{\n  "model": "opus"\n}\n'
    const failed = { at: NOW - 120_000, tokens: 320_000, failedAt: NOW - 60_000 }
    const files: Files = new Map([[SETTINGS, before], [MINE, JSON.stringify(track('local_pm', { report: { status: 'done', summary: 'Acme' }, reportAt: NOW - 60_000, selfHandoff: failed }))]])
    // Which reads of the record another program lets through.
    let isOpen = (_look: number) => false
    let looks = 0
    const counts: Counts = {
      reads: 0,
      calls: [],
      sessions: WITH_PM,
      read: e => {
        if (norm(e.path) === MINE && !isOpen(++looks)) throw new Error('EBUSY: resource busy')

        return undefined
      },
    }
    const { clock, mine } = quotaWorld($, on, 'local_pm', files, { counts })
    on('ui.log', () => ({ value: undefined }))
    // As for the undo (T-122): the session's own look at it is refused, the round the pane is drawn from reads it.
    await during(clock, $.session.start(START))
    looks = 0
    isOpen = look => look === 5
    await clock.advance(31_000)
    await clock.advance(2_000)
    const ui = await $.ui.mount({ plugin: 'project-pm', surface: 'desktop', component: 'Pane', requestId: 'project-pm', props: { title: 'PM', isFocused: false, bodyColumns: 60, placement: 'dock', scroll: { offset: 0, bodyRows: 120 } } } as never)
    isOpen = () => false
    await during(clock, ui.press({ key: 'autocompact:set' }))
    expect(files.get(SETTINGS)).toBe(before)
    const said = (await ui.findAll({ type: 'Text' })).map(one => String(one.text ?? '')).join('\n')
    expect(said).toMatch(lang === 'zh' ? /沒有設定成功：.*才能復原.*local_pm\.json.*打不開（.*fs\.read.*什麼都沒有改.*再按一次/ : /That did not work: .*to undo it later.*local_pm\.json, which cannot be opened right now \(.*fs\.read.*nothing was changed.*press the button again/)
    expect((await ui.find({ key: 'notice' }))!.props).toMatchObject({ borderColor: 'error' })
    isOpen = () => true
    await during(clock, ui.press({ key: 'autocompact:set' }))
    expect(files.get(SETTINGS)).toBe(withAutoCompact(before, 300_000)!)
    expect(mine().autoCompactSet).toMatchObject({ path: SETTINGS, before })
    await during(clock, ui.press({ key: 'autocompact:undo' }))
    expect(files.get(SETTINGS)).toBe(before)
    await ui.unmount()
  })
}

// ── The setup card where the core's record of what init changed cannot be read (T-126) ──

for (const [lang, opts] of [['zh', ZH], ['en', { options: { language: 'en' } }]] as const) {
  const LOG = 'C:/home/.project-pm/install-log.json'
  const whole = JSON.stringify({ version: '1.2.0', entries: [{ kind: 'text', project: projectKey(PROJECT) }] })
  for (const [name, bytes] of [['cannot be opened', whole], ['is cut off', whole.slice(0, 40)], ['holds no list of changes', '{"version":"1.2.0"}']] as const) {
    test(`T-126 (${lang}): a project is not taken for one not set up, nor anything downloaded, where the install log ${name}; it is said, and Try again looks again`, opts, async ($, on) => {
      const files: Files = new Map([[LOG, bytes]])
      files.set(PROJECT_FILE, JSON.stringify({ key: projectKey(PROJECT), name: 'Acme', path: PROJECT, pmId: 'local_pm', isDismissed: false, ledger: [], nextId: 1 }))
      files.set('C:/Windows/System32/curl.exe', 'MZ')
      let isShut = name === 'cannot be opened'
      const fetched: string[] = []
      on('http.fetch', ($, e) => {
        fetched.push(e.url)

        return { deny: 'getaddrinfo ENOTFOUND github.com' }
      })
      on('session.info', () => ({ value: { platform: 'windows' as const, isHosted: false, transcriptPath: '' } }))
      const clock = mock.clock(on, { now: NOW })
      const read = (e: { path: string }) => {
        if (isShut && norm(e.path) === LOG) throw new Error('EBUSY: resource busy')

        return /\.claude-plugin\/plugin\.json$/.test(e.path.replace(/\\/g, '/')) ? '{"name":"project-pm","version":"1.2.0"}' : undefined
      }
      world(on, 'local_pm', files, [], () => null, [], [], { reads: 0, calls: [], env: { SystemRoot: 'C:\\Windows' }, read })
      await $.session.start(START)
      await clock.advance(400)
      const ui = await $.ui.mount({ plugin: 'project-pm', surface: 'desktop', component: 'Pane', requestId: 'project-pm', props: PANE_PROPS } as never)
      await ui.press({ key: 'tab:settings' })
      const settle = async () => {
        for (let i = 0; i < 30; i++) await clock.advance(100)
      }
      await settle()
      const said = (await ui.findAll({ type: 'Text' })).map(one => String(one.text ?? '')).join('\n')
      expect(said).toMatch(lang === 'zh' ? /不知道這個專案設定過沒有/ : /no telling whether this project is set up/)
      expect(said).toMatch(isShut ? (lang === 'zh' ? /install-log\.json 現在打不開（.*fs\.read/ : /install-log\.json, cannot be opened right now \(.*fs\.read/) : lang === 'zh' ? /install-log\.json 壞掉了.*備份.*\.old/ : /install-log\.json, is damaged.*backup.*\.old/)
      expect(await ui.find({ key: 'setup:apply' })).toBeUndefined()
      expect(fetched).toEqual([])
      expect(files.get(LOG)).toBe(bytes)
      isShut = false
      files.set(LOG, whole)
      await during(clock, ui.press({ key: 'setup:retry' }))
      await settle()
      expect(await ui.find({ key: 'setup:remove' })).toBeDefined()
      expect(fetched).toEqual([])
      await ui.unmount()
    })
  }
}
