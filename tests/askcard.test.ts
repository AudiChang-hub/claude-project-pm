import { expect, mock, test } from 'claude-code/testing'

import { forgetPressing, openOfPm, pressText, waitingLine } from '../hooks/askcard'
import { keptReply, shortNotices } from '../hooks/agents'
import { MESSAGES, setLang, t } from '../hooks/messages'
import { projectKey } from '../hooks/sessions'
import type { AgentRecord } from '../types'
import { acmeState, agent, pretend } from './acme'
import { BAND_PROPS, DIR, NOW, PANE_PROPS, PROJECT, PROJECT_FILE, START, test as engineTest, textsOf, world as app } from './pm.shared'
import type { Files, Mounted, Pane } from './pm.shared'

// T-256: a question on a card, answered with one press. Synthetic Acme data only.
const DATES = 'QUESTION: How should the old dates be read?\n- Day first :: 03/04 becomes 3 April (recommended)\n- Month first :: 03/04 becomes 4 March'
const CLEAR = 'QUESTION: Delete all the old rows?\n- Yes :: as agreed (recommended)\n- No :: nothing changes'
const asking = (id: string, block: string, item = 11) => agent(id, `T-${item} old dates`, item, { state: 'decide', endedAt: 5, result: keptReply(`[waiting_user] dates\n${block}`, 'decide') })
/** A board whose agents wait, and what its PM's chat was sent; `answer` says how a submit ends. */
const world = (list: AgentRecord[], answer: () => Promise<unknown> = async () => ({ text: '' })) => {
  forgetPressing()
  const state = acmeState()
  state.agents = list
  const p = pretend(state)
  const sent: string[] = []
  Object.assign((p.$ as unknown as { prompt: object }).prompt, { submit: async ({ text }: { text: string }) => (sent.push(text), answer()) })

  return { p, sent }
}
const never = () => new Promise<unknown>(() => undefined)

for (const lang of ['zh-TW', 'en'] as const)
  test(`a card shows the whole question and sends the pressed option once, word for word (${lang}) (T-256)`, async () => {
    setLang(lang)
    const { p, sent } = world([asking('a1', DATES)], never)
    const pane = await p.pane()
    for (const words of ['How should the old dates be read?', '03/04 becomes 3 April', '03/04 becomes 4 March', t('ask.recommended')]) expect(pane.words('ask:agent:a1')).toContain(words)
    expect(pane.words('ask:agent:a1')).not.toMatch(/waiting_user|QUESTION|::/)
    void pane.press('choose:a1:1')
    void pane.press('choose:a1:1')
    void pane.press('choose:a1:0')
    await new Promise(done => setTimeout(done, 20))
    expect(sent.length).toBe(1)
    for (const line of ['How should the old dates be read?', 'Month first', '03/04 becomes 4 March', 'T-11', 'a1']) expect(sent[0]).toContain(line)
    expect(sent[0]).not.toContain('Day first')
    const after = await p.pane()
    expect(after.words('ask:agent:a1')).toContain(`${t('ask.answered')}Month first`)
    expect(after.has('choose:a1:0')).toBe(false)
  })

test('not sent: the card says so and the options stay (T-256)', async () => {
  setLang('en')
  const { p, sent } = world([asking('a1', DATES)], async () => ({ drop: 'no' }))
  await (await p.pane()).press('choose:a1:0')
  const after = await p.pane()
  expect(after.words('ask:agent:a1')).toContain(t('ask.notSent'))
  await after.press('choose:a1:0')
  expect(sent.length).toBe(2)
})

test('one that deletes goes into the message box only, whichever option is pressed (T-256)', async () => {
  setLang('en')
  for (const i of [0, 1]) {
    const { p, sent } = world([asking('a1', CLEAR)])
    const pane = await p.pane()
    expect(pane.words('ask:agent:a1')).toContain(t('ask.careful'))
    await pane.press(`choose:a1:${i}`)
    expect(sent).toEqual([])
    expect(p.w.fills[0]).toContain('Delete all the old rows?')
    expect((await p.pane()).has('choose:a1:0')).toBe(true)
  }
})

test('with two cards the answer is of the right one, and the other stays (T-256)', async () => {
  setLang('en')
  const { p, sent } = world([asking('a1', DATES), asking('a2', DATES, 12)], never)
  void (await p.pane()).press('choose:a2:0')
  await new Promise(done => setTimeout(done, 20))
  expect(sent[0]).toContain('T-12')
  expect(sent[0]).toContain('(a2)')
  const after = await p.pane()
  expect([after.has('choose:a1:0'), after.has('choose:a2:0')]).toEqual([true, false])
})

test('a late press sends nothing: answered, asked anew, dropped or running again since it was drawn (T-256)', async () => {
  setLang('en')
  const one = asking('a1', DATES)
  for (const now of [{ ...one, result: `${one.result}\nANSWERED: Day first` }, { ...one, endedAt: 9 }, asking('a1', CLEAR), { ...one, state: 'dropped' as const }, { ...one, state: 'running' as const }, null]) {
    const { p, sent } = world([one])
    const pane = await p.pane()
    p.put('agents', now ? [now] : [])
    await pane.press('choose:a1:0')
    expect(sent).toEqual([])
  }
})

test('without a question a card can show, and blocked, there is no card and nothing is counted (T-256)', async () => {
  setLang('en')
  const before = (await world([]).p.pane()).words('h:asks')
  const { p } = world([agent('a1', 'T-11 x', 11, { state: 'decide', result: '[waiting_user] convert them?' }), agent('a2', 'T-12 x', 12, { state: 'decide', result: '[blocked] needs a login' })])
  const pane = await p.pane()
  expect([pane.has('ask:agent:a1'), pane.has('ask:agent:a2')]).toEqual([false, false])
  expect(pane.words('h:asks')).toBe(before)
})

test('the PM hears what to do with a question, and one line per turn only while an agent waits (T-256)', async () => {
  setLang('en')
  const told = (reply: string) => shortNotices(`<task-notification><task-id>a1</task-id><result>${reply}</result></task-notification>`, { a1: { ...agent('a1', 'x', null), state: reply.startsWith('[done') ? 'done' : 'decide', result: keptReply(reply, 'decide') } })
  expect(told(`[waiting_user] x\n${DATES}`)).toContain(t('agent.onCard'))
  expect(told('[waiting_user] convert them?')).toContain(t('agent.toWords'))
  for (const reply of ['[blocked] x', '[done] x']) expect(told(reply)).not.toMatch(/on a card|QUESTION/)
  expect(await waitingLine(world([asking('a1', DATES)]).p.$)).toBe(t('ask.waitingLine', { names: 'T-11 a1' }))
  for (const list of [[], [agent('a2', 'x', null, { state: 'decide', result: '[blocked] x' })]]) expect(await waitingLine(world(list).p.$)).toBe('')
})

test('the PM’s own question is a card while it works too, and words in braces stay as they are (T-256)', () => {
  setLang('en')
  const track = { lastAnswer: `Two done.\n${DATES.replace('Day first', '{who} first')}`, turnAt: 5 } as never
  const open = openOfPm(track)!
  expect(pressText(open, '{who} first')).toContain(`${t('ask.pressedOption')}{who} first\n`)
  // The same card in the turns after, one under way among them: a board drawn before them still counts.
  for (const later of [{ turnStartedAt: 6 }, { turnAt: 9 }]) expect(openOfPm({ ...(track as object), ...later } as never)).toEqual(open)
  for (const lang of ['zh-TW', 'en'] as const) expect(MESSAGES[lang]['agent.briefReply']).toContain('QUESTION:')
})

// ── In the real engine (T-256): the PM's own question over the turns of its chat ──

const MINUTE = 60_000
const PM_ASKS = `Two are done.\n\n${DATES}`
const FRAMED = { isMeta: true, origin: { kind: 'task-notification' } }

/** The PM's chat as the mod is started for real; `files` is what the process before it left. */
function chat($: any, on: any, files: Files = new Map(), lang: 'zh-TW' | 'en' = 'en') {
  forgetPressing()
  setLang(lang)
  if (!files.size) files.set(PROJECT_FILE, JSON.stringify({ key: projectKey(PROJECT), name: 'Acme', path: PROJECT, pmId: 'local_pm', isDismissed: false, ledger: [], nextId: 1 }))
  const clock = mock.clock(on, { now: NOW })
  const panes: Pane[] = []
  const sessions = [{ sessionId: 'local_pm', title: 'Acme PM', cwd: PROJECT, isArchived: false, isRunning: false, lastActivityAt: new Date(NOW).toISOString() }]
  app(on, 'local_pm', files, [], () => null, [], panes, { reads: 0, calls: [], sessions })
  const sent: string[] = []
  const toasts: string[] = []
  const gate = { wait: null as Promise<void> | null, drop: false }
  on('prompt.submit', async (_$: unknown, e: { text: string }) => {
    sent.push(e.text)
    await gate.wait

    return gate.drop ? { drop: 'no' } : { text: e.text }
  })
  on('ui.toast', (_$: unknown, e: { text?: string }) => (toasts.push(JSON.stringify(e)), { value: undefined }))
  on('turn.start', (_$: unknown, e: { turnId: string }) => ({ turnId: e.turnId }))
  on('turn.complete', () => ({ text: '' }))
  let turn = 0
  const begin = async () => (await clock.advance(MINUTE), await $.turn.start({ turnId: `t${(turn += 1)}`, text: '' } as never))
  const end = async (answer: string) => (await clock.advance(MINUTE), await $.turn.complete({ answer, durationMs: 1, isAborted: false, turnId: `t${turn}`, reason: 'answer' } as never), await clock.advance(2_000))
  const says = (text: string, more: object = { origin: { kind: 'composer' } }) => $.prompt.submit({ text, wait: false, ...more } as never)
  const pane = async <R,>(work: (ui: Mounted) => Promise<R>) => {
    const ui = await $.ui.mount({ plugin: 'project-pm', surface: 'desktop', component: 'Pane', requestId: 'project-pm', props: PANE_PROPS } as never)
    try {
      return await work(ui)
    } finally {
      await ui.unmount()
    }
  }
  /** What the board shows of the PM's question: its options (`open`), what was answered, or none of it. */
  const card = () => pane(async ui => ((await ui.find({ key: 'choose:pm:0' })) ? 'open' : ((await textsOf(ui)).find(one => one.startsWith(t('ask.answered'))) ?? 'none')))
  const press = (key: string) => pane(ui => ui.press({ key }))
  const track = () => JSON.parse(files.get(`${DIR}/sessions/local_pm.json`)!) as { lastAnswer: string }

  return { files, clock, panes, sent, toasts, gate, begin, end, says, card, press, pane, track, start: async () => (await $.session.start(START), await clock.advance(2_000)), turn: async (answer: string) => (await begin(), await end(answer)) }
}
const EN = { options: { language: 'en' } } as const
const pressed = (sent: string[]) => sent.filter(one => one.startsWith('I chose an option on a card'))

/** Each way a turn begins: whether the person wrote it, which alone ends the PM's question. */
const WAYS: [string, string, object, boolean][] = [
  ['typed', 'Use month first.', { origin: { kind: 'composer' } }, true],
  ['typed over a running turn', 'Use month first.', { origin: { kind: 'composer' }, turnId: 't1' }, true],
  ['typed on a phone', 'Use month first.', { origin: { kind: 'bridge' } }, true],
  ['sent by the desktop app for the person', 'Use month first.', { origin: { kind: 'sdk' } }, true],
  ['written in Slack by the owner', 'Use month first.', { origin: { kind: 'slack-ping' } }, true],
  ['sent by the desktop app itself', '<side-sessions-event>None of the sessions is working now.</side-sessions-event>', { origin: { kind: 'sdk' } }, false],
  ['an agent ended', '<task-notification><task-id>zz</task-id><result>[done] x</result></task-notification>', FRAMED, false],
  ['a schedule', 'Look at the board.', { origin: { kind: 'scheduled-trigger' } }, false],
  ['another session', 'Another Claude session sent a message: x', { origin: { kind: 'peer' }, isMeta: true }, false],
  ['another session’s SendMessage', 'x', { origin: { kind: 'peer-send-message' } }, false],
  ['a relay', 'x', { origin: { kind: 'projects-relay' } }, false],
  ['a channel', 'x', { origin: { kind: 'channel', server: 'chat' } }, false],
  ['a coordinator', 'x', { origin: { kind: 'coordinator' } }, false],
  ['an observer', 'x', { origin: { kind: 'observer' } }, false],
  ['an observer’s digest', 'x', { origin: { kind: 'observer-activity' } }, false],
  ['a follow-up of the app', 'x', { origin: { kind: 'auto-continuation' } }, false],
  ['not known', 'x', { origin: { kind: 'unclassified' } }, false],
  ['no origin', 'x', { origin: undefined }, false],
  ['a plugin', 'x', { origin: { kind: 'plugin', name: 'project-pm' } }, false],
  ['a row the person does not see', 'x', { origin: { kind: 'composer' }, isMeta: true }, false],
  ['a command', '/compact', { origin: { kind: 'composer' }, command: { name: 'compact', args: '' } }, false],
]
for (const [name, text, more, isPersons] of WAYS)
  engineTest(`the PM's question stays over every turn but one the person wrote: ${name} (T-256)`, EN, async ($, on) => {
    const w = chat($, on)
    await w.start()
    await w.turn(PM_ASKS)
    expect(await w.card()).toBe('open')
    await w.says(text, more)
    await w.begin()
    expect(await w.card()).toBe(isPersons ? 'none' : 'open')
    await w.end('Merged T-12.')
    expect(await w.card()).toBe(isPersons ? 'none' : 'open')
  })

engineTest('a message of the person that did not get in ends no question (T-256)', EN, async ($, on) => {
  const w = chat($, on)
  await w.start()
  await w.turn(PM_ASKS)
  w.gate.drop = true
  await w.says('Use month first.')
  expect(await w.card()).toBe('open')
})

engineTest('pressed while the PM works: sent once, still the same card after that turn, and gone once the PM took it (T-256)', EN, async ($, on) => {
  const w = chat($, on)
  await w.start()
  await w.turn(PM_ASKS)
  await w.pane(async old => {
    await w.says('<task-notification><task-id>zz</task-id></task-notification>', FRAMED)
    await w.begin()
    // The app holds the message until the PM is free.
    let free = () => undefined as void
    w.gate.wait = new Promise(done => (free = done))
    await w.end('Merged T-12.')
    await w.begin()
    // A board opened before those turns.
    const shown = async () => (await textsOf(old)).includes('Answered: Month first')
    void old.press({ key: 'choose:pm:1' }).catch(() => undefined)
    await w.clock.advance(1_000)
    expect(await shown()).toBe(true)
    await w.end('Merged T-13.')
    expect(await shown()).toBe(true)
    free()
    await w.clock.advance(1_000)
  })
  await w.begin()
  expect(await w.card()).toBe('Answered: Month first')
  expect(pressed(w.sent).length).toBe(1)
  await w.end('Done so.')
  expect(await w.card()).toBe('none')
})

engineTest('asked anew, in the same words or others, the options are there again (T-256)', EN, async ($, on) => {
  const w = chat($, on)
  await w.start()
  await w.turn(PM_ASKS)
  await w.press('choose:pm:0')
  expect(await w.card()).toBe('Answered: Day first')
  await w.turn(PM_ASKS)
  expect(await w.card()).toBe('open')
  await w.press('choose:pm:1')
  expect(pressed(w.sent).length).toBe(2)
  await w.turn(PM_ASKS.replace('old dates', 'new dates'))
  expect(await w.card()).toBe('open')
  expect(w.track().lastAnswer.match(/^QUESTION/gm)?.length).toBe(1)
})

engineTest('the PM’s question is told of once, however many turns it outlasts (T-256)', EN, async ($, on) => {
  const w = chat($, on)
  await w.start()
  await w.turn('Ready.')
  await w.turn(PM_ASKS)
  const told = () => w.toasts.filter(one => one.includes('Acme PM')).length
  const once = told()
  for (const answer of ['Merged T-12.', 'Merged T-13.']) await w.turn(answer)
  expect(told()).toBe(once)
})

engineTest('a chat that is the PM’s no longer keeps no question of it (T-256)', EN, async ($, on) => {
  const w = chat($, on)
  await w.start()
  await w.turn(PM_ASKS)
  const file = JSON.parse(w.files.get(PROJECT_FILE)!)
  await w.begin()
  w.files.set(PROJECT_FILE, JSON.stringify({ ...file, pmId: 'local_open' }))
  await w.clock.advance(MINUTE)
  await w.says('x', { origin: { kind: 'scheduled-trigger' } })
  await w.end('Handed over.')
  expect(w.track().lastAnswer).toBe('Handed over.')
})

/** What the process before left on the disk, from one test to the next: a fresh engine, as after a restart. */
let left: Files = new Map()
for (const [what, at] of [['the PM’s own', 'pm'], ['an agent’s', 'a1']] as const) {
  engineTest(`start, turn, press, end: ${what} question (T-256)`, EN, async ($, on) => {
    const files: Files = new Map()
    const w = chat($, on, files)
    await w.start()
    await w.turn('Ready.')
    if (at === 'a1') {
      const file = `${DIR}/sessions/local_pm.json`
      files.set(file, JSON.stringify({ ...w.track(), agents: [asking('a1', DATES)] }))
    } else {
      await w.turn(PM_ASKS)
      await w.press('choose:pm:1')
      expect(await w.card()).toBe('Answered: Month first')
    }
    left = files
  })
  engineTest(`… and start again: “Answered” is there (${what}) (T-256)`, EN, async ($, on) => {
    const w = chat($, on, left)
    await w.start()
    if (at === 'a1') {
      await w.press('choose:a1:1')
      expect(JSON.parse(w.files.get(`${DIR}/sessions/local_pm.json`)!).agents[0].result).toContain('ANSWERED: Month first')
    } else expect(await w.card()).toBe('Answered: Month first')
  })
  if (at === 'a1')
    engineTest('… and once more, after the press of an agent’s question (T-256)', EN, async ($, on) => {
      const w = chat($, on, left)
      await w.start()
      expect(await w.card()).toBe('Answered: Month first')
    })
}

engineTest('the strip says that something waits, and its button opens the board there (T-256)', EN, async ($, on) => {
  const w = chat($, on)
  await w.start()
  await w.turn(PM_ASKS)
  await w.turn('Merged T-12.')
  await w.press('tab:settings')
  expect(await w.card()).toBe('none')
  const ui = await $.ui.mount({ plugin: 'project-pm', surface: 'desktop', component: 'AbovePrompt', requestId: 'project-pm', props: BAND_PROPS } as never)
  expect((await textsOf(ui as never)).join('|')).toContain('How should the old dates be read?')
  await ui.press({ key: 'band:waiting' })
  await ui.unmount()
  expect(w.panes.map(one => one.id)).toEqual(['project-pm'])
  expect(await w.card()).toBe('open')
})
