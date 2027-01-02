// T-308: what the board knows of the chat it stands in. The app's list of chats never holds the one that asks for it, so
// here it never does either (tests/pm.shared.ts world): all that is shown comes from the chat's own record. First the
// PM's questions, in every way it asks; then the rest the board learns of every other chat from that list. Acme data only.
import { expect, mock } from 'claude-code/testing'

import { forgetPressing } from '../hooks/askcard'
import { clockTime } from '../hooks/condition'
import { setLang, t } from '../hooks/messages'
import { projectKey, plainAsk } from '../hooks/sessions'
import type { LedgerItem } from '../types'
import { BAND_PROPS, DIR, NOW, PANE_PROPS, PROJECT, PROJECT_FILE, START, keysOf, settlingGit, test, textsOf, world } from './pm.shared'
import type { Files, Mounted } from './pm.shared'

const EN = { options: { language: 'en' } } as const
const MINUTE = 60_000
const PERSON = { origin: { kind: 'composer' } }
const NOTICE = { isMeta: true, origin: { kind: 'task-notification' } }
const WRAP_UP = 'mcp__ccd_turn__wrap_up'
const FORM = 'QUESTION: Ship version 2 of the shop today?\n- Today :: customers see it tonight (recommended)\n- Monday :: nothing changes until then'
const BUTTONS = [{ label: 'Ship it', message: 'Ship version 2 now.' }, { label: 'Wait' }]

type Dialog = { answer: (label?: string) => void }

/** A chat of the Acme project as the mod is started for real: its PM, or (`self`) another chat with the same board. */
function chat($: any, on: any, { self = 'local_pm', ledger = [], files = new Map() as Files, usage = [] as object[] }: { self?: string; ledger?: Partial<LedgerItem>[]; files?: Files; usage?: object[] } = {}) {
  forgetPressing()
  setLang('en')
  const items = ledger.map((one, i) => ({ id: i + 1, text: `Acme work ${i + 1}`, owner: null, status: 'open', note: '', createdAt: NOW - 60 * MINUTE, updatedAt: NOW - 60 * MINUTE, ...one }))
  if (!files.size) files.set(PROJECT_FILE, JSON.stringify({ key: projectKey(PROJECT), name: 'Acme', path: PROJECT, pmId: 'local_pm', isDismissed: false, ledger: items, nextId: items.length + 1 }))
  const clock = mock.clock(on, { now: NOW })
  const git = settlingGit(new Set(), {})
  const sessions = [{ sessionId: 'local_other', title: 'Acme shop', cwd: PROJECT, isArchived: false, isRunning: false, lastActivityAt: new Date(NOW - 60 * MINUTE).toISOString() }]
  world(on, self, files, [], argv => (argv[0] === 'git' ? git(argv) : null), [], [], { reads: 0, calls: [], sessions })
  const live: { id: string }[] = []
  on('tool.call', { tool: 'Agent' }, () => (live.push({ id: `a${live.length + 1}` }), { result: { agentId: live.at(-1)!.id, isAsync: true, status: 'async_launched' } }))
  on('agent.spawn', () => ({ model: 'claude-opus-5-5' }))
  on('agent.list', () => ({ value: live.map(one => ({ ...one, description: '', type: 'general-purpose', status: 'running' })) }))
  const fills: string[] = []
  const sent: string[] = []
  const dialog = {} as Dialog
  on('session.usage', () => ({ value: { rateLimits: usage } }))
  on('prompt.read', () => ({ value: { text: '', cursor: 0 } }))
  on('prompt.fill', (_$: unknown, e: { text: string }) => (fills.push(e.text), { isFilled: true }))
  on('prompt.submit', (_$: unknown, e: { text: string }) => (sent.push(e.text), { text: e.text }))
  on('turn.start', (_$: unknown, e: { turnId: string }) => ({ turnId: e.turnId }))
  on('turn.complete', () => ({ text: '' }))
  on('tool.call', { tool: WRAP_UP }, () => ({ result: 'ok' }))
  on('tool.call', { tool: 'AskUserQuestion' }, () => new Promise(done => (dialog.answer = (label = 'Blue') => done({ result: { questions: [], answers: { q: label } } }))))
  let turn = 0
  const begin = async () => (await clock.advance(MINUTE), await $.turn.start({ turnId: `t${(turn += 1)}`, text: '' } as never))
  const end = async (answer: string, reason = 'answer') => (await clock.advance(MINUTE), await $.turn.complete({ answer, durationMs: 1, isAborted: false, turnId: `t${turn}`, reason } as never), await clock.advance(2_000))
  const wrapUp = (input: object) => $.tool.call({ tool: WRAP_UP, recap: 'Two are done.', ...input } as never)
  const says = (text: string, more: object = PERSON) => $.prompt.submit({ text, wait: false, ...more } as never)
  const on_ = (component: string, props: object) => async <R,>(work: (ui: Mounted) => Promise<R>): Promise<R> => {
    const ui = await $.ui.mount({ plugin: 'project-pm', surface: 'desktop', component, ...(component === 'Pane' && { requestId: 'project-pm' }), props } as never)
    try {
      return await work(ui)
    } finally {
      await ui.unmount()
    }
  }
  // The board asks the app for the chats as it opens, where no round of the PM's has: its answer is there then.
  const pane = <R,>(work: (ui: Mounted) => Promise<R>) => on_('Pane', PANE_PROPS)(async ui => (await clock.advance(2_000), work(ui)))
  const band = on_('AbovePrompt', BAND_PROPS)
  /** The rows of "Needs you" that are this chat's own, and all that the page says; `press` opens a row or a fold first. */
  const board = (press: string[] = []) =>
    pane(async ui => {
      for (const key of press) if (await ui.find({ key })) await ui.press({ key })
      const keys = keysOf(await ui.drawn())
      const words = (await textsOf(ui)).join('\n')
      const labels = (await ui.findAll({ type: 'Button' })).filter((one: any) => /^choose:pm:/.test(String(one.key ?? one.props?.key ?? ''))).map((one: any) => String(one.props?.label ?? ''))

      // The number beside "Needs you": a setup that did not finish here may be one of them.
      const waits = Number(words.split('\n')[words.split('\n').indexOf(t('ask.title')) + 1]) || 0

      return { waits, rows: keys.filter(key => key === `ask:${self}`).length, labels, words, keys }
    })

  return {
    files, clock, fills, sent, dialog, begin, end, wrapUp, says, pane, band, board,
    press: (key: string) => pane(ui => ui.press({ key })),
    bandWords: () => band(async ui => (await textsOf(ui)).join('\n')),
    start: async () => {
      await $.session.start(START)
      await clock.advance(2_000)
      // Any other chat asks for the list as its board opens; the PM does on its own.
      if (self !== 'local_pm') await $.command.run({ command: 'board', args: '' } as never)
      await clock.advance(2_000)
    },
    turn: async (answer: string) => (await begin(), await end(answer)),
    call: (input: object) => $.tool.call(input as never),
  }
}
type Chat = ReturnType<typeof chat>

// ── Every way the PM asks ──

const WAYS: { name: string; ask: (w: Chat) => Promise<unknown>; text: string; labels?: string[] }[] = [
  { name: 'wrap_up with its question and buttons', text: 'Ship version 2?', labels: ['Ship it', 'Wait'], ask: async w => (await w.begin(), await w.wrapUp({ ask: 'Ship version 2?', actions: BUTTONS }), await w.end('Two are done.')) },
  { name: 'wrap_up with its question alone', text: 'Ship version 2?', ask: async w => (await w.begin(), await w.wrapUp({ ask: 'Ship version 2?' }), await w.end('Two are done.')) },
  { name: 'a wrap_up question without a question mark', text: 'Tell me the day to ship', ask: async w => (await w.begin(), await w.wrapUp({ ask: 'Tell me the day to ship' }), await w.end('Two are done.')) },
  { name: 'the last sentence of its answer', text: 'Shall I ship version 2 today?', ask: w => w.turn('Two are done.\n\nShall I ship version 2 today?') },
  { name: 'the last sentence, in Chinese', text: '要今天發布第 2 版嗎？', ask: w => w.turn('兩件做好了。\n\n要今天發布第 2 版嗎？') },
  { name: '「請回 A 或 B」', text: '請回 A 或 B', ask: w => w.turn('A 是今天發布，B 是星期一。\n\n請回 A 或 B。') },
  { name: '"reply A or B"', text: 'Please reply A or B', ask: w => w.turn('A ships today, B on Monday.\n\nPlease reply A or B.') },
  { name: 'the QUESTION form', text: 'Ship version 2 of the shop today?', labels: ['Today', 'Monday'], ask: w => w.turn(`Two are done.\n\n${FORM}`) },
]
for (const { name, ask, text, labels = [] } of WAYS)
  test(`the PM's own question is on its board, once: ${name} (T-308)`, EN, async ($, on) => {
    const w = chat($, on)
    await w.start()
    await ask(w)
    const shown = await w.board()
    expect([shown.rows, shown.words.includes(text), shown.labels]).toEqual([1, true, labels])
    expect(shown.words.split(text).length - 1).toBe(1)
    // The strip above the prompt counts the same.
    expect(await w.bandWords()).toContain(t('band.waiting', { n: shown.waits }))
  })

test('a question of the app’s own window is on the board while it is open, and no longer (T-308)', EN, async ($, on) => {
  const w = chat($, on)
  await w.start()
  await w.begin()
  const call = w.call({ tool: 'AskUserQuestion', questions: [{ question: 'Which color for the button?', header: 'Color', multiSelect: false, options: [{ label: 'Blue', description: 'as the logo' }, { label: 'Green', description: 'as the shop' }] }] })
  await w.clock.advance(1_000)
  const open = await w.board()
  expect([open.rows, open.words.includes('Which color for the button?')]).toEqual([1, true])
  // Its options are in the window itself: the message box behind it takes no answer.
  expect(open.labels).toEqual([])
  w.dialog.answer()
  await call
  expect((await w.board()).rows).toBe(0)
  await w.end('Blue it is.')
  expect((await w.board()).rows).toBe(0)
})

test('an agent’s own wrap_up or question window is no question of the PM’s (T-308)', EN, async ($, on) => {
  const w = chat($, on)
  await w.start()
  await w.begin()
  await w.wrapUp({ ask: 'Ship version 2?', actions: BUTTONS, agentId: 'a1' })
  const call = w.call({ tool: 'AskUserQuestion', agentId: 'a1', questions: [{ question: 'Which color?', header: 'Color', multiSelect: false, options: [] }] })
  await w.clock.advance(1_000)
  expect((await w.board()).rows).toBe(0)
  w.dialog.answer()
  await call
})

// ── What ends it, and what does not ──

const askShip = WAYS[0]!.ask
const TASK = '<task-notification><task-id>zz</task-id><result>[done] x</result></task-notification>'
const LATER: { name: string; go: (w: Chat) => Promise<unknown>; isLeft: boolean }[] = [
  { name: 'a background notification and the PM’s turn after it', isLeft: true, go: async w => (await w.says(TASK, NOTICE), await w.turn('Merged T-12.')) },
  { name: 'three of them', isLeft: true, go: async w => { for (const _ of [1, 2, 3]) await w.says(TASK, NOTICE), await w.turn('Merged T-12.') } },
  { name: 'a turn that wraps up with no question', isLeft: true, go: async w => (await w.says(TASK, NOTICE), await w.begin(), await w.wrapUp({}), await w.end('Merged T-12.')) },
  { name: 'a schedule', isLeft: true, go: async w => (await w.says('Look at the board.', { origin: { kind: 'scheduled-trigger' } }), await w.turn('All quiet.')) },
  { name: 'a command', isLeft: true, go: w => w.says('/compact', { ...PERSON, command: { name: 'compact', args: '' } }) },
  { name: 'the person’s answer', isLeft: false, go: async w => (await w.says('Ship it.'), await w.turn('It is out.')) },
  { name: 'the PM’s word', isLeft: false, go: w => w.call({ tool: 'mcp__project-pm__ledger', action: 'agent_done', agent: 'pm' }) },
]
for (const { name, go, isLeft } of LATER)
  test(`the PM's question ${isLeft ? 'stays after' : 'goes with'} ${name} (T-308)`, EN, async ($, on) => {
    const w = chat($, on)
    await w.start()
    await askShip(w)
    expect((await w.board()).rows).toBe(1)
    await go(w)
    const shown = await w.board()
    expect([shown.rows, shown.labels]).toEqual(isLeft ? [1, ['Ship it', 'Wait']] : [0, []])
  })

test('the PM’s question is there again after a reload, from its record (T-308)', EN, async ($, on) => {
  const w = chat($, on, { files: new Map([
    [PROJECT_FILE, JSON.stringify({ key: projectKey(PROJECT), name: 'Acme', path: PROJECT, pmId: 'local_pm', isDismissed: false, ledger: [], nextId: 1 })],
    [`${DIR}/sessions/local_pm.json`, JSON.stringify({ id: 'local_pm', title: 'PM', cwd: PROJECT, plan: [], recap: null, ask: null, asked: { text: 'Ship version 2?', options: BUTTONS, at: NOW - MINUTE }, lastPrompt: '', lastAnswer: 'Merged T-12.', turnAt: NOW - MINUTE, planAt: 0 })],
  ]) })
  await w.start()
  const shown = await w.board()
  expect([shown.rows, shown.labels]).toEqual([1, ['Ship it', 'Wait']])
})

test('a question window that closed with the app is not listed after the next start (T-308)', EN, async ($, on) => {
  const record = { id: 'local_pm', title: 'PM', cwd: PROJECT, plan: [], recap: null, ask: null, asked: { text: 'Which color?', options: [], at: NOW - MINUTE, isInWindow: true }, lastPrompt: '', lastAnswer: 'Two are done.', turnAt: NOW - 2 * MINUTE, planAt: 0, promptAt: 0 }
  const w = chat($, on, { files: new Map([
    [PROJECT_FILE, JSON.stringify({ key: projectKey(PROJECT), name: 'Acme', path: PROJECT, pmId: 'local_pm', isDismissed: false, ledger: [], nextId: 1 })],
    [`${DIR}/sessions/local_pm.json`, JSON.stringify(record)],
  ]) })
  await w.start()
  expect((await w.board()).rows).toBe(0)
})

test('a record of an older version shows the question it holds (T-308)', EN, async ($, on) => {
  const w = chat($, on, { files: new Map([
    [PROJECT_FILE, JSON.stringify({ key: projectKey(PROJECT), name: 'Acme', path: PROJECT, pmId: 'local_pm', isDismissed: false, ledger: [], nextId: 1 })],
    [`${DIR}/sessions/local_pm.json`, JSON.stringify({ id: 'local_pm', title: 'PM', cwd: PROJECT, plan: [], recap: 'Two are done.', ask: 'Ship version 2?', lastPrompt: '', lastAnswer: 'Two are done.', turnAt: NOW - MINUTE, planAt: 0 })],
  ]) })
  await w.start()
  expect((await w.board()).words).toContain('Ship version 2?')
})

test('the PM’s question is written down at once, so a reload in the very next moment keeps it (T-308)', EN, async ($, on) => {
  const w = chat($, on)
  await w.start()
  await askShip(w)
  expect(JSON.parse(w.files.get(`${DIR}/sessions/local_pm.json`)!).asked).toMatchObject({ text: 'Ship version 2?', options: BUTTONS })
})

test('something else the PM asks takes its place; the same in other words does not stand twice (T-308)', EN, async ($, on) => {
  const w = chat($, on)
  await w.start()
  await askShip(w)
  await w.begin()
  await w.wrapUp({ ask: 'Which color for the button?', actions: [{ label: 'Blue' }, { label: 'Green' }] })
  await w.end('Two are done.\n\nWhich color for the button?')
  const other = await w.board()
  expect([other.rows, other.labels, other.words.includes('Ship version 2?')]).toEqual([1, ['Blue', 'Green'], false])
  // The form's card stays where wrap_up, in the same turn or a later one, asks the same: it says what follows.
  await w.begin()
  await w.wrapUp({ ask: 'Ship version 2 of the shop today?', actions: BUTTONS })
  await w.end(`Two are done.\n\n${FORM}`)
  expect([(await w.board()).rows, (await w.board()).labels]).toEqual([1, ['Today', 'Monday']])
  await w.begin()
  await w.wrapUp({ ask: 'Ship version 2 of the shop today, then?', actions: BUTTONS })
  await w.end('Still waiting.')
  expect([(await w.board()).rows, (await w.board()).labels]).toEqual([1, ['Today', 'Monday']])
  // And gives way to another question.
  await w.turn('Which color for the button?')
  const last = await w.board()
  expect([last.rows, last.labels, last.words.includes('Which color for the button?')]).toEqual([1, [], true])
})

test('an answer to an agent’s card, or one being written for it, leaves the PM’s own question (T-308)', EN, async ($, on) => {
  const w = chat($, on)
  await w.start()
  const files = w.files
  await w.call({ tool: 'Agent', tool_use_id: 'x', description: 'T-11 old dates', prompt: 'x', subagent_type: 'general-purpose' })
  await w.says('<task-notification><task-id>a1</task-id><status>completed</status><result>[waiting_user] dates\nQUESTION: How should the old dates be read?\n- Day first :: 03/04 becomes 3 April\n- Month first :: 03/04 becomes 4 March</result></task-notification>', NOTICE)
  await askShip(w)
  await w.press('choose:a1:0')
  expect(w.fills.length).toBe(1)
  await w.says(w.fills[0]!)
  expect((await w.board()).rows).toBe(1)
  expect(files.size).toBeGreaterThan(0)
})

// ── What one press does ──

test('a button of wrap_up’s goes into the message box first, with its question, and sends nothing (T-308)', EN, async ($, on) => {
  const w = chat($, on)
  await w.start()
  await askShip(w)
  const before = w.sent.length
  expect((await w.board()).words).toContain('Ship version 2 now.')
  await w.press('choose:pm:0')
  expect(w.sent.length).toBe(before)
  expect(w.fills.length).toBe(1)
  for (const words of ['Ship version 2?', 'Ship it', 'Ship version 2 now.']) expect(w.fills[0]).toContain(words)
  expect(w.fills[0]).not.toContain('Wait')
  // It stands until the person sent it.
  expect((await w.board()).rows).toBe(1)
  await w.says(w.fills[0]!)
  expect((await w.board()).rows).toBe(0)
})

// ── What is no question, and how a line is read ──

const LINES: [string, string, string | null][] = [
  ['a question mark', 'Done.\nShall I ship it?', 'Shall I ship it?'],
  ['one in Chinese', '好了。\n要今天發布嗎？', '要今天發布嗎？'],
  ['behind a bold', '**Shall I ship it?**', 'Shall I ship it?'],
  ['with a remark behind it', 'Shall I ship it? (T-12)', 'Shall I ship it?'],
  ['only the last sentence of its line', 'Two are done. Shall I ship it?', 'Shall I ship it?'],
  ['over its options', '要哪一種？\n- A：今天\n- B：星期一', '要哪一種？'],
  ['請回', '請回 A 或 B。', '請回 A 或 B'],
  ['請選', '請選 1 或 2', '請選 1 或 2'],
  ['請告訴我', '請告訴我要哪一天發布。', '請告訴我要哪一天發布'],
  ['reply', 'Reply A or B.', 'Reply A or B'],
  ['let me know', 'Let me know which day suits you.', 'Let me know which day suits you'],
  ['a statement', 'It is out.', null],
  ['a statement in Chinese', '已發布。', null],
  ['nothing', '', null],
  ['a question that is answered below', 'Shall I ship it?\nYou said yes, so it is out.', null],
  ['a polite end', '都好了。還有什麼需要我幫忙的嗎？', null],
  ['another', '有其他問題嗎？', null],
  ['in English', 'All done. Anything else?', null],
  ['another in English', 'Is there anything else I can help with?', null],
  ['any questions', 'Do you have any questions?', null],
  ['quoted words', '使用者問「要今天發布嗎？」', null],
  ['quoted words in English', 'The page now says "Shall we ship it?"', null],
  ['what another asked', 'The reviewer asked: shall we ship it?', null],
  ['what another asked, in Chinese', 'QA 問：要今天發布嗎？', null],
  ['a quote', 'The old text was:\n> Shall I ship it?', null],
  ['code', 'The test prints:\n```\nShall I ship it?\n```', null],
  ['a request that is a statement', '請回報進度的規則已經改好。', null],
  ['a reply that is told of', 'You can reply to the mail later.', null],
]
for (const [name, answer, text] of LINES)
  test(`the end of an answer, ${name}: ${text === null ? 'no question' : 'a question'} (T-308)`, async () => {
    expect(plainAsk(answer)).toBe(text)
  })

test('no question of the PM’s: nothing of its own is listed (T-308)', EN, async ($, on) => {
  const w = chat($, on)
  await w.start()
  for (const answer of ['It is out.', 'All done. Anything else?', 'The page now says "Shall we ship it?"']) {
    await w.turn(answer)
    expect([answer, (await w.board()).rows]).toEqual([answer, 0])
  }
})

test('a control character in what the PM asks does not cost the board (T-308)', EN, async ($, on) => {
  const w = chat($, on)
  await w.start()
  await w.begin()
  await w.wrapUp({ ask: 'Ship \u001b[1mversion\u0007 2?', actions: [{ label: 'Ship\u0000 it' }, { label: 'Wait\u202e' }, { label: 'Wait' }, { label: '' }, {}] })
  await w.end('Two are done.')
  const shown = await w.board()
  expect([shown.rows, shown.labels]).toEqual([1, ['Ship it', 'Wait']])
})

// ── Work that waits for the answer ──

test('a work item the PM’s question names, or its own where it names none, waits for the person (T-308)', EN, async ($, on) => {
  const w = chat($, on, { ledger: [{ owner: 'local_pm' }, { owner: null }, { owner: 'local_other' }] })
  await w.start()
  await w.turn('Two are done.\n\nShall I ship T-02 today?')
  // T-02 has no owner: it stands among those that are under way, not in the closed fold of those nobody began.
  const waits = (words: string) => ['Acme work 1', 'Acme work 2', 'Acme work 3'].filter(title => words.split(title)[1]?.split('Acme work')[0]!.includes(t('work.step.asking')))
  // The PM's own waits as well: every item whose chat has stopped with a question does.
  expect(waits((await w.board()).words)).toEqual(['Acme work 1', 'Acme work 2'])
  // At work again by a notification: its own goes on, the one it asked about still waits.
  await w.says('<task-notification>x</task-notification>', NOTICE)
  await w.begin()
  expect(waits((await w.board()).words)).toEqual(['Acme work 2'])
  await w.end('Noted.')
  await w.turn('Two are done.\n\nWhich color for the button?')
  expect(waits((await w.board()).words)).toEqual(['Acme work 1'])
  // Answered: neither does.
  await w.says('Blue.')
  await w.turn('Blue it is.')
  expect((await w.board()).words).not.toContain(t('work.step.asking'))
})

// ── What else the board learns of a chat from the list only: nothing of this chat is lost ──

const STEPS = [{ content: 'Count the stock', status: 'completed', activeForm: 'x' }, { content: 'Write the letter', status: 'in_progress', activeForm: 'x' }]
const todo = async (w: Chat) => w.call({ tool: 'TodoWrite', todos: STEPS })
const OWN: { name: string; go: (w: Chat) => Promise<unknown>; says: () => string }[] = [
  { name: 'a step left', says: () => t('status.open.label'), go: async w => (await w.begin(), await todo(w), await w.end('I stop here.')) },
  { name: 'an error that ended its turn', says: () => t('status.open.label'), go: async w => (await w.begin(), await w.end('', 'error')) },
  { name: 'a command left running', says: () => 'npm run stock', go: async w => (await w.begin(), await w.call({ tool: 'Bash', command: 'npm run stock', run_in_background: true }), await w.end('It runs.')) },
]
for (const self of ['local_pm', 'local_me'])
  for (const { name, go, says } of OWN)
    test(`the board of ${self === 'local_pm' ? 'the PM' : 'a chat that is not the PM'} tells of ${name} of its own (T-308)`, EN, async ($, on) => {
      on('tool.call', { tool: 'TodoWrite' }, () => ({ result: 'ok' }) as never)
      on('tool.call', { tool: 'Bash' }, () => ({ result: { backgroundTaskId: 'b1' } }) as never)
      const w = chat($, on, { self })
      await w.start()
      await w.turn('Two are done.')
      expect((await w.board(['fold:others'])).words).not.toContain(says())
      await go(w)
      expect((await w.board([`row:${self}`])).words).toContain(says())
    })

for (const self of ['local_pm', 'local_me'])
  test(`a usage limit that stopped ${self === 'local_pm' ? 'the PM' : 'a chat that is not the PM'} is said on its own board, with when it goes on (T-308)`, EN, async ($, on) => {
    const resetsAt = NOW + 180 * MINUTE
    const w = chat($, on, { self, ledger: [{ owner: self }], usage: [{ kind: 'five_hour', percentUsed: 100, resetsAt: new Date(resetsAt).toISOString() }] })
    await w.start()
    await w.begin()
    await w.end('', 'error')
    await w.clock.advance(5_000)
    const shown = await w.board(['fold:others', `row:${self}`, 'ledger:1'])
    expect(shown.words).toContain(t('status.limit.resumes', { time: clockTime(resetsAt) }))
  })

test('a chat that is not the PM has its own question on its board, and its work is not one nobody does (T-308)', EN, async ($, on) => {
  const w = chat($, on, { self: 'local_me', ledger: [{ owner: 'local_me' }] })
  await w.start()
  await w.begin()
  expect((await w.board()).words).toContain(`Acme work 1\n25%\n${t('work.step.started')}`)
  await w.end('Shall I drop the old letter?')
  const shown = await w.board(['ledger:1'])
  expect([shown.rows, shown.words.includes('Shall I drop the old letter?'), shown.words.includes(t('pane.ownerGone'))]).toEqual([1, true, false])
  expect(shown.words).toContain(t('work.step.asking'))
})

test('a work item of the PM’s own names it, not an owner that is gone (T-308)', EN, async ($, on) => {
  const w = chat($, on, { ledger: [{ owner: 'local_pm' }] })
  await w.start()
  await w.turn('It is half done.')
  expect((await w.board(['ledger:1'])).words).not.toContain(t('pane.ownerGone'))
})

test('the PM that waits for its agents has not stopped midway, whatever its list still holds (T-308)', EN, async ($, on) => {
  on('tool.call', { tool: 'TodoWrite' }, () => ({ result: 'ok' }) as never)
  const w = chat($, on)
  await w.start()
  await w.begin()
  await w.call({ tool: 'Agent', tool_use_id: 'x', description: 'T-11 old dates', prompt: 'x', subagent_type: 'general-purpose' })
  await todo(w)
  await w.end('The agent is at it.')
  expect((await w.board(['fold:others'])).words).not.toContain(t('status.open.label'))
})
