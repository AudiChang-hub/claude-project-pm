// The mod's tests with the core: damaged project files, the web page, context and quota, one-click setup. The others are
// in the other pm*.test.ts.
import { expect, mock } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'
import type { On } from 'claude-code'

import { boardText, closeTimeOf, closedAt, keyFile, projectKey } from '../hooks/sessions'
import { openBreakdown, qaShown } from '../hooks/qa'
import { getLang, setLang, t } from '../hooks/messages'
import { boardAddressOf, coreProgramOf, isPlainProgram } from '../hooks/webboard'
import { MAX_PROGRAM_BYTES, assetFor, curlFailure, installedCoreVersion, isGithubUrl, isOlderVersion, isProjectSetUp, jsonOf, sumFor } from '../hooks/setup'
import { Sha256, fromBase64 } from '../hooks/sha256'
import { contextLine, contextOf, effectiveTokens, handoverMarker, idleText, parseThresholds, shouldCompact, thresholdsOf, tokensText, wakeCost, withAutoCompact, withoutAutoCompact } from '../hooks/context'
import { test, ZH, NOW, world, coreServer, START, CORE_PROJECT_FILE, DIR, PROJECT_FILE, PROJECT, SOUND, damagedWorld, norm, during, track, CORE_DIR, wholeBoard, howMany, SESSIONS, PANE_PROPS, HOUR, quotaWorld, WITH_PM } from './pm.shared'
import type { Files, Host } from './pm.shared'

// ── E2 (v1.1): with the core (core/), the mod draws the pane and keeps the session list; the core serves the tools ──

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
const SUMMARY = [{ role: 'user' as const, text: '摘要：進行中的工作項目與負責的 Session。', toolUses: [] }]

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

test('T-48: the PM compacts itself at the threshold, once, between turns; a subagent turn records nothing', ZH, async ($, on) => {
  const files: Files = new Map()
  let usage = 299_999
  const { clock, turn, mine } = quotaWorld($, on, 'local_pm', files, { usage: () => usage, counts: { reads: 0, calls: [], sessions: WITH_PM, isSelfListed: true } }) // The board tool's line on the PM's own chat is never there in the app (T-298).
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

test('T-266: what the PM keeps when it compacts says the same in both languages, and stays short', () => {
  const was = getLang()
  try {
    setLang('zh-TW')
    const zh = t('context.compactInstructions')
    for (const part of ['負責的 Session', '還沒回覆的問題', '決定和偏好', '准和不准做的事', '正在等誰', '試過不行', '查證過的和只是推測的', '最多一句', '先前摘要', '2,000 個詞']) expect(zh).toContain(part)
    expect(zh.length).toBeLessThan(240)
    setLang('en')
    const en = t('context.compactInstructions')
    for (const part of ['who owns each', 'unanswered questions', 'decisions and preferences', 'allowed or forbade', 'reports being waited on', 'did not work, and why', 'checked and what is only assumed', 'one line each at most', 'earlier summary', '2,000 words']) expect(en).toContain(part)
    expect(en.length).toBeLessThan(760)
  } finally {
    setLang(was)
  }
})

test('T-266: a compaction the PM did not start (Claude Code\'s own, /compact with no words) is told what to keep too; words of the person stand', ZH, async ($, on) => {
  const files: Files = new Map()
  quotaWorld($, on, 'local_pm', files)
  const told: (string | undefined)[] = []
  on('session.compact', ($, e) => {
    told.push(e.instructions)

    return { messages: SUMMARY, tokensBefore: 267_000, tokensAfter: 21_000 }
  })
  await $.session.start(START)
  await $.session.compact({ trigger: 'auto', messages: SUMMARY })
  await $.session.compact({ trigger: 'manual', messages: SUMMARY, instructions: '只留發票的部分' })
  expect(told).toEqual([t('context.compactInstructions'), '只留發票的部分'])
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
  // Counted with the other thing that waits here, a setup that is not done.
  await ui.press({ key: 'tab:settings' })
  expect((await ui.find({ key: 'tab:work' }))?.props.label).toBe(t('tab.asks', { name: t('tab.work'), n: 2 }))
  await ui.press({ key: 'tab:work' })
  // Pressed: only autoCompactWindow is written, every other byte kept; the undo gives the file back.
  const settings = `${PROJECT.replace(/\\/g, '/')}/.claude/settings.local.json`.replace(/^.+\/(?=[a-z]:\/)/i, '')
  const before = '{\n  "permissions": {\n    "allow": ["Bash(npm test)"]\n  }\n}\n'
  files.set(settings, before)
  await ui.press({ key: 'autocompact:set' })
  expect(JSON.parse(files.get(settings)!)).toEqual({ permissions: { allow: ['Bash(npm test)'] }, autoCompactWindow: 300_000 })
  expect(mine().autoCompactSet).toMatchObject({ before })
  await clock.advance(400)
  // What the press came to is said in the box every press has; closed, nothing is left for the person (T-285). The Work
  // page neither lists nor counts it; the button that takes it back is on the Settings page.
  expect(await ui.find({ type: 'Text', text: t('context.buttonDone') })).toBeDefined()
  await ui.press({ key: 'notice:close' })
  expect([!!(await ui.find({ type: 'Text', text: t('context.buttonDone') })), !!(await ui.find({ key: 'autocompact:undo' }))]).toEqual([false, false])
  await ui.press({ key: 'tab:settings' })
  expect((await ui.find({ key: 'tab:work' }))?.props.label).toBe(t('tab.asks', { name: t('tab.work'), n: 1 }))
  expect(await ui.find({ type: 'Text', text: t('context.buttonDone') })).toBeDefined()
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
    on('agent.register', (_$, e) => ({ value: { agent: `project-pm:${e.name}` } }))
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
      ? { intro: /^This project’s Project PM core is v1\.1\.0, older than this mod \(v1\.2\.0\)/, button: 'Update', done: 'Nothing to do. This window switches to the new version the next time Claude is opened; no hurry.', failed: /^The update didn’t finish\. Every change it made was put back/ }
      : { intro: /^這個專案的 Project PM 核心是 v1\.1\.0，比這個 mod（v1\.2\.0）舊/, button: '更新', done: '不用做任何事。這個視窗下次打開 Claude 時會換成新版，不急。', failed: /^更新沒有完成，這次的改動都已還原/ }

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
