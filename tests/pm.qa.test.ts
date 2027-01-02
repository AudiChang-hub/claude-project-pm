// The mod's tests on QA, and on sessions that a usage limit or an error stopped. The others are in the other pm*.test.ts.
import { expect, mock } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'
import type { On } from 'claude-code'

import { HELD_MS, boardText, heldStatusOf, isDeliveredAgent, isDeliveredStatus, isErrorReply, kpiOf, parseLastWord, projectKey, limitOf, statusOf, usageLimitOf } from '../hooks/sessions'
import type { Status } from '../hooks/sessions'
import { WORDS_PER_ROUND, forgetReads } from '../hooks/actions'
import { isQaDescription, qaAttention, qaBlocker, qaBrief, qaShown, qaUpdate } from '../hooks/qa'
import { stateOf } from '../hooks/agents'
import { MESSAGES, getLang, setLang, t } from '../hooks/messages'
import { NOW, PROJECT_FILE, PROJECT, DIR, track, world, START, howMany, wholeBoard, test, ZH, agentWorld, notice, limitItem, worktreeOf, during, HOUR } from './pm.shared'
import type { Files, Host, Counts } from './pm.shared'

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
    briefFailed: /- \[QA 不通過\] T-01「清單批次修改」：沒有重現測試（agent:q1）.*｜負責：商品列表頁（[^）]+）｜QA 不通過（agent:q1，於 3fa1c2e）/,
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
    briefFailed: /- \[QA failed\] T-01 "Batch edit": 沒有重現測試 \(agent:q1\).* \| owner: 商品列表頁 \([^)]+\) \| QA failed \(agent:q1 at 3fa1c2e\)/,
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
  // `full`: a line per item under the items too. The summary says the same of it once, under what needs attention.
  const board = async (isFull = true) => String(((await $.tool.call({ tool: 'mcp__project-pm__board', include_done: true, full: isFull } as never)) as { result?: unknown }).result)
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
  expect(await board(false)).toMatch(w.awaiting)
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
  expect(await board(false)).toMatch(w.briefFailed)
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
    briefFailed: /- \[QA 不通過\] T-06「匯出欄位」：缺測試（agent:q3）.*｜負責：商品列表頁（[^）]+）｜QA 不通過（agent:q3，於 3fa1c2e）/,
    itemFailed: /- T-06 \(id 6\) \[open\] 匯出欄位｜負責：商品列表頁（[^）]+）｜QA 不通過（agent:q3，於 3fa1c2e）/,
    gone: /- \[待 QA\] T-03「舊報表」：local_gone（已不在清單中）已交付，還沒有驗收紀錄。/,
    paneAwaiting: '待 QA',
  },
  en: {
    byOwner: /^Whoever checks an item may not be its owner \([^)]+\); nothing was changed\./,
    byOwnerClose: /^Cannot mark T-04 done: it was checked by Local_Open, its owner\./,
    none: /^Cannot mark T-01 done: it has no QA record\./,
    kept: /^QA recorded, but closing was refused: Cannot mark T-06 done: it failed QA \(缺測試\)\./,
    briefFailed: /- \[QA failed\] T-06 "匯出欄位": 缺測試 \(agent:q3\).* \| owner: 商品列表頁 \([^)]+\) \| QA failed \(agent:q3 at 3fa1c2e\)/,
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
  const board = async (isFull = false) => String(((await $.tool.call({ tool: 'mcp__project-pm__board', full: isFull } as never)) as { result?: unknown }).result)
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
  expect(await board(true)).toMatch(w.itemFailed)
  // The summary says it once, under what needs attention: the same owner and verdict.
  expect(await board()).toMatch(w.briefFailed)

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
