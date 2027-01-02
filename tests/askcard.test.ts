import { expect, test } from 'claude-code/testing'

import { forgetPressing, openOfPm, pressText, waitingLine } from '../hooks/askcard'
import { keptReply, shortNotices } from '../hooks/agents'
import { MESSAGES, setLang, t } from '../hooks/messages'
import type { AgentRecord } from '../types'
import { acmeState, agent, pretend } from './acme'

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

test('the PM’s own question is a card until its next turn begins, and words in braces stay as they are (T-256)', () => {
  setLang('en')
  const track = { lastAnswer: `Two done.\n${DATES.replace('Day first', '{who} first')}`, turnAt: 5 } as never
  const open = openOfPm(track)!
  expect(pressText(open, '{who} first')).toContain(`${t('ask.pressedOption')}{who} first\n`)
  expect(openOfPm({ ...(track as object), turnStartedAt: 6 } as never)).toBe(null)
  for (const lang of ['zh-TW', 'en'] as const) expect(MESSAGES[lang]['agent.briefReply']).toContain('QUESTION:')
})
