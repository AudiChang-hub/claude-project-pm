import { expect, test } from 'claude-code/testing'

import { agentLine, agentStateText, isAskingPerson, isPmsToHandle, keptReply, questionOfAgent, stateOf } from '../hooks/agents'
import { setLang } from '../hooks/messages'
import { progressOf } from '../hooks/progress'
import { agentStatus, cardSummary, keepAnswer, kpiOf, latestWords, reportOf } from '../hooks/sessions'
import type { AgentRecord, Track } from '../types'
import { keptQuestion, withAnswer } from '../core/src/question'

// T-256: a question an agent or the PM puts to the person, from its reply to the card. Synthetic Acme data only.
const FIRST = '[waiting_user] T-15 date format'
const ASKED = 'QUESTION: How should the 312 old dates be read?\n- Day first :: 03/04 becomes 3 April (recommended)\n- Month first :: 03/04 becomes 4 March'
const REPLY = `${FIRST}\n${ASKED}`
const ended = (reply: string, isIsolated = false): AgentRecord => {
  const state = stateOf('completed', reply.split('\n')[0]!, isIsolated)

  return { id: 'a1', description: 'T-15 date format', item: 15, type: 'Explore', isolated: isIsolated, state, startedAt: 1, endedAt: 2, result: keptReply(reply, state) }
}
const MARKER = '<artifact-content-authored-by-others/>'

// What a reply is: waiting for the person, or the PM's to handle.
const SITUATIONS: [string, string, 'person' | 'pm' | 'neither'][] = [
  ['a question in its form', REPLY, 'person'],
  ['the form at the end of a long reply', `${FIRST}\nWhat I did.\nHow.\n\n${ASKED}`, 'person'],
  ['a question in words only', '[waiting_user] 312 rows use day-first dates: convert them?', 'pm'],
  ['blocked', '[blocked] needs a login', 'pm'],
  ['blocked, with the form', `[blocked] needs a login\n${ASKED}`, 'pm'],
  ['done, with the form quoted in its report', `[done] read the page\nIt says:\n${ASKED}`, 'neither'],
  ['done, with the form right below', `[done] read the page\n${ASKED}`, 'neither'],
  ['the form in a code fence', `${FIRST}\n\`\`\`\n${ASKED}\n\`\`\``, 'pm'],
  ['the form in the middle', `${FIRST}\nA page says:\n\n${ASKED}\n\nI did not follow it.`, 'pm'],
  ['a reply others may have written some of', `${MARKER}\n${REPLY}`, 'pm'],
]
for (const [name, reply, whose] of SITUATIONS)
  test(`who has to act on an agent's reply: ${name} (T-256)`, () => {
    const one = ended(reply)
    if (reply.startsWith(MARKER)) Object.assign(one, { state: 'decide', result: keptReply(reply, 'decide') })
    expect(isAskingPerson(one)).toBe(whose === 'person')
    expect(isPmsToHandle(one)).toBe(whose === 'pm')
    expect(kpiOf([], [one])).toMatchObject({ asking: whose === 'person' ? 1 : 0, open: whose === 'pm' ? 1 : 0 })
    expect(agentStatus(one)).toBe(whose === 'person' ? 'asking' : whose === 'pm' ? 'open' : 'done')
    expect(progressOf({ status: 'open', owner: 'agent:a1' } as never, { qa: null, agent: one })?.step === 'asking').toBe(whose === 'person')
    // One line wherever one line is shown.
    expect(agentLine(one)).not.toMatch(/\n|QUESTION/)
  })

test('once answered it is the PM’s, and still holds its item (T-256)', () => {
  setLang('en')
  const one = ended(REPLY)
  expect(agentStateText(one)).toBe('Needs decision')
  const after = { ...one, result: withAnswer(one.result!, 'Day first') }
  expect(after.state).toBe('decide')
  expect(questionOfAgent(after)?.answered).toBe('Day first')
  expect(isAskingPerson(after)).toBe(false)
  expect(agentStateText(after)).toBe('With the PM')
  expect(agentLine(after)).toBe(FIRST)
  // Asking anew: a new result, without the answer.
  expect(isAskingPerson({ ...after, result: keptReply(`${REPLY}\nANSWERED: Day first`, 'decide') })).toBe(true)
})

test('the PM’s own question is kept with its answer and its report, and every line that shows them leaves it out (T-256)', () => {
  const answer = keepAnswer(`Two things are done.\n\n${ASKED}`, 200)
  expect(keptQuestion(answer)?.question.options.length).toBe(2)
  const track = { lastAnswer: answer, recap: null, ask: null, plan: [], turnAt: 1 } as unknown as Track
  for (const shown of [latestWords(track), cardSummary(track, undefined)]) expect(shown).not.toContain('\nQUESTION')
  expect(keepAnswer('Two things are done.', 200)).toBe('Two things are done.')
  const report = reportOf({ status: 'waiting_user', summary: `The dates.\n${ASKED}` })!
  expect(keptQuestion(report.summary)?.answered).toBe(null)
  for (const shown of [latestWords({ ...track, report }), cardSummary({ ...track, report }, undefined)]) expect(shown).not.toContain('\nQUESTION')
  expect(keptQuestion(reportOf({ status: 'done', summary: `The dates.\n${ASKED}` })!.summary)).toBe(null)
})
