// The commands a PM's agent sends in one message must not together outlast its cache (T-304). Made-up Acme data only.
import { expect, mock } from 'claude-code/testing'

import { projectKey } from '../hooks/sessions'
import { setLang, t } from '../hooks/messages'
import { NOW, PROJECT, PROJECT_FILE, START, ZH, test, world } from './pm.shared'
import type { Files } from './pm.shared'

const SECOND = 1000
const SHORT = { ephemeral_5m_input_tokens: 4000, ephemeral_1h_input_tokens: 0 }
const RULES = 'C:/rules/dev.md'
const LONG = { ephemeral_5m_input_tokens: 0, ephemeral_1h_input_tokens: 4000 }

type Call = { tool?: string; command?: string; timeout?: number; run_in_background?: boolean; takes?: number; [key: string]: unknown }

/** The mod in the PM's chat (or another's), and an engine whose calls take as long as the test says. */
async function made($: any, on: any, { self = 'local_pm' } = {}) {
  setLang('zh-TW')
  const files: Files = new Map([[PROJECT_FILE, JSON.stringify({ key: projectKey(PROJECT), name: 'Acme', path: PROJECT, pmId: 'local_pm', isDismissed: false, ledger: [], nextId: 1 })]])
  world(on, self, files)
  const ran: string[] = []
  let takes = 0
  let usage: object | null = SHORT
  /** What fails: the mod's own reading of the clock or of whose chat this is, or the layer beneath a request. */
  const broken = { clock: false, me: false, beneath: null as 'at once' | 'after a piece' | 'once' | null }
  let asked = 0
  // The kit's clock, but for the moments it is broken: a second hook on `clock.now` would not load.
  const clock = mock.clock(((name: string, ...rest: any[]) => on(name, ...rest.slice(0, -1), name === 'clock.now' ? (...given: any[]) => (broken.clock ? { deny: 'no clock' } : rest.at(-1)(...given)) : rest.at(-1))) as never, { now: NOW })
  on('state.get', (_$: unknown, e: any, next: any) => {
    return broken.me && e.key === 'me' ? { deny: 'no state' } : next(e)
  })
  const run = async (_$: unknown, e: any) => {
    ran.push(e.command ?? e.file_path ?? e.tool)
    await clock.advance(takes * SECOND)

    return { result: { stdout: 'Acme 12 passed', stderr: '', interrupted: false } } as never
  }
  for (const tool of ['Bash', 'PowerShell', 'Read', 'Write', 'Monitor']) on('tool.call', { tool } as never, run)
  on('turn.complete', () => ({ text: '' }))
  on('turn.step', async function* (_$: unknown, e: any) {
    asked += 1
    const fails = broken.beneath
    if (fails === 'once') broken.beneath = null
    if (fails === 'at once') throw new Error('Acme API 529')
    yield { kind: 'text', index: 0, text: 'one ' } as never
    if (fails) throw new Error('Acme API 529')
    yield { kind: 'text', index: 0, text: 'two' } as never

    return { turnId: e.turnId, index: e.index, answer: 'one two', toolUses: [], stopReason: 'tool_use', usage: usage && { input_tokens: 2, output_tokens: 90, model: e.model, ...usage } } as never
  } as never)
  await $.session.start(START)
  let index = 0
  /** One request, read to its end or for so many pieces: what came, how it ended, and how often the model was asked. */
  const request = async (agentId: string | null = 'a1', pieces = Infinity) => {
    asked = 0
    const got: string[] = []
    const stream = $.turn.step({ turnId: 't1', index: index++, model: 'claude-opus-5-6', messageCount: 3, ...(agentId === null ? {} : { agentId }) })
    try {
      for (;;) {
        const one = await stream.next()
        if (one.done) return { asked, got, answer: one.value?.answer }
        got.push(one.value.text)
        if (got.length < pieces) continue
        await stream.return(undefined)

        return { asked, got, answer: 'stopped' }
      }
    } catch (error) {
      return { asked, got, error: String(error) }
    }
  }
  /** One message of an agent (`null`: the chat itself): its request, then its calls in order. What each was answered. */
  const message = async (calls: Call[], { agentId = 'a1' as string | null, usage: said = SHORT as object | null, thinks = 0 } = {}) => {
    usage = said
    const who = agentId === null ? {} : { agentId }
    const stream = $.turn.step({ turnId: 't1', index: index++, model: 'claude-opus-5-6', messageCount: 3, ...who })
    for await (const _ of stream) void _
    await clock.advance(thinks * SECOND)
    const answers: string[] = []
    for (const { takes: seconds = 0, tool = 'Bash', ...input } of calls) {
      takes = seconds
      const got = (await $.tool.call({ tool, ...input, ...who } as never)) as { deny?: string; isError?: boolean }
      answers.push(got.deny === undefined ? 'ran' : /^沒有執行：這則訊息/.test(got.deny) ? 'late' : got.deny === t('waits.after') ? 'after' : got.deny)
    }

    return answers
  }

  return { ran, message, clock, request, broken }
}
/** A command that takes so long, and may take `timeout` seconds (none: its call says nothing). */
const command = (takes: number, timeout?: number, more: Call = {}): Call => ({ command: 'npm test', takes, ...(timeout === undefined ? {} : { timeout: timeout * SECOND }), ...more })
const long = (takes = 170) => command(takes, 178)

test('two long commands in one message: the second is not started, and runs when it is sent by itself', ZH, async ($, on) => {
  const { ran, message } = await made($, on)
  expect(await message([long(), long()])).toEqual(['ran', 'late'])
  expect(ran.length).toBe(1)
  expect(await message([long()])).toEqual(['ran'])
  expect(await message([long(175), long(3)])).toEqual(['ran', 'late'])
  expect(await message([long(3)])).toEqual(['ran'])
})

test('what came behind a command that was not started does not run before it, a read neither', ZH, async ($, on) => {
  const { ran, message } = await made($, on)
  expect(await message([long(), long(), long(), { command: 'git commit -m "Acme cart"' }, { tool: 'Write', file_path: 'acme.md', content: 'x' }, { tool: 'Read', file_path: 'acme.log' }])).toEqual(['ran', 'late', 'after', 'after', 'after', 'after'])
  expect(ran.length).toBe(1)
  expect(await message([{ command: 'git commit -m "Acme cart"' }])).toEqual(['ran'])
})

test('only the time counts, to the very second: what is gone, and what the command may still take', ZH, async ($, on) => {
  const { message } = await made($, on)
  expect(await message([command(140, 178), command(1, 145)])).toEqual(['ran', 'ran'])
  expect(await message([command(140, 178), command(1, 146)])).toEqual(['ran', 'late'])
  // The engine holds an agent 3 minutes at most, whatever the call says.
  expect(await message([command(105, 178), command(1, 600)])).toEqual(['ran', 'ran'])
  expect(await message([command(106, 178), command(1, 600)])).toEqual(['ran', 'late'])
  // A call that says no time is counted as a minute, and so is one whose time is no time.
  expect(await message([command(170, 178), command(55), command(1)])).toEqual(['ran', 'ran', 'ran'])
  expect(await message([command(170, 178), command(56), command(1)])).toEqual(['ran', 'ran', 'late'])
  for (const timeout of [0, -5, NaN, '170000']) expect(await message([command(170, 178), command(55), command(1, undefined, { timeout: timeout as number })])).toEqual(['ran', 'ran', 'ran'])
  // What the command says is not read.
  for (const text of ['sleep 170', 'echo "sleep 170"', 'git status']) expect(await message([command(140, 178), command(1, 146, { command: text })])).toEqual(['ran', 'late'])
  expect(await message([command(140, 178), command(1, 146, { tool: 'PowerShell' })])).toEqual(['ran', 'late'])
})

test('what runs in the background, a Monitor and a read hold nobody: they run however late they come', ZH, async ($, on) => {
  const { message } = await made($, on)
  expect(await message([long(), command(110), { command: 'npm run build', timeout: 600_000, run_in_background: true }, { tool: 'Monitor', command: 'tail -f acme.log' }, { tool: 'Read', file_path: 'acme.log' }, { tool: 'Write', file_path: 'acme.md', content: 'x' }])).toEqual(['ran', 'ran', 'ran', 'ran', 'ran', 'ran'])
})

test('a command alone is never refused, and none once the cache is gone', ZH, async ($, on) => {
  const { message } = await made($, on)
  expect(await message([long()], { thinks: 200 })).toEqual(['ran'])
  expect(await message([command(180, 178), command(125), long()])).toEqual(['ran', 'ran', 'ran'])
})

test('only an agent of the PM whose cache lives 5 minutes', ZH, async ($, on) => {
  const { message } = await made($, on)
  expect(await message([long(), long()], { agentId: null })).toEqual(['ran', 'ran'])
  expect(await message([long(), long()], { usage: LONG })).toEqual(['ran', 'ran'])
  // Never heard what its cache is (an older Claude Code, a request that failed): not guessed.
  expect(await message([long(), long()], { agentId: 'a2', usage: null })).toEqual(['ran', 'ran'])
  expect(await message([long(), long()], { agentId: 'a2', usage: { ephemeral_5m_input_tokens: 0, ephemeral_1h_input_tokens: 0 } })).toEqual(['ran', 'ran'])
  // Once heard, a step that wrote nothing changes nothing.
  expect(await message([long(), long()], { agentId: 'a3' })).toEqual(['ran', 'late'])
  expect(await message([long(), long()], { agentId: 'a3', usage: null })).toEqual(['ran', 'late'])
})

test('two agents at once do not count each other\'s commands, and one called back begins anew', ZH, async ($, on) => {
  const { message } = await made($, on)
  expect(await message([long()], { agentId: 'a1' })).toEqual(['ran'])
  expect(await message([command(60, 178), long()], { agentId: 'a2' })).toEqual(['ran', 'ran'])
  expect(await message([long(), long()], { agentId: 'a1' })).toEqual(['ran', 'late'])
  await $.turn.complete({ answer: 'Acme', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer', agentId: 'a1' } as never)
  expect(await message([command(30, 178), command(30, 178)], { agentId: 'a1' })).toEqual(['ran', 'ran'])
})

test('another session\'s agents are not touched', ZH, async ($, on) => {
  const { message } = await made($, on, { self: 'local_open' })
  expect(await message([long(), long()])).toEqual(['ran', 'ran'])
})

// Without the mod the same failures end the same way: one request, what came of it, and this error.
const LOST = /no implementation for turn\.step/
for (const agentId of ['a1', null]) {
  const who = agentId ? 'an agent' : 'the chat itself'
  for (const [beneath, got] of [['at once', []], ['after a piece', ['one ']], ['once', ['one ']]] as const) {
    test(`a request of ${who} that fails ${beneath} is not sent again, and nothing it said comes twice`, ZH, async ($, on) => {
      const { request, broken } = await made($, on)
      broken.beneath = beneath
      const { error, ...rest } = await request(agentId)
      expect(rest).toEqual({ asked: 1, got: [...got] })
      expect(error).toMatch(LOST)
      broken.beneath = null
      expect(await request(agentId)).toEqual({ asked: 1, got: ['one ', 'two'], answer: 'one two' })
    })
  }

  test(`who stops reading a request of ${who} early ends it`, ZH, async ($, on) => {
    const { request } = await made($, on)
    expect(await request(agentId, 1)).toEqual({ asked: 1, got: ['one '], answer: 'stopped' })
  })
}

test('the mod cannot tell the time as a request goes out: the request is whole, and no command is refused by an old time', ZH, async ($, on) => {
  const { request, broken, message } = await made($, on)
  expect(await message([long(), long()])).toEqual(['ran', 'late'])
  broken.clock = true
  expect(await request()).toEqual({ asked: 1, got: ['one ', 'two'], answer: 'one two' })
  const call = async () => ((await $.tool.call({ tool: 'Bash', command: 'npm test', timeout: 178_000, agentId: 'a1' } as never)) as { deny?: string }).deny
  expect([await call(), await call()]).toEqual([undefined, undefined])
  broken.clock = false
  expect([await call(), await call()]).toEqual([undefined, undefined])
  expect(await message([long(), long()])).toEqual(['ran', 'late'])
})

/** Plain data that throws where it is compared with a number. */
const NO_NUMBER = { valueOf: 1, toString: 1 }
test('the mod cannot read what an answer cost: the answer is whole, and no command is refused on what it does not know', ZH, async ($, on) => {
  const { request, message } = await made($, on)
  expect(await message([long(), long()])).toEqual(['ran', 'late'])
  expect(await message([long(), long()], { usage: { ephemeral_5m_input_tokens: NO_NUMBER } })).toEqual(['ran', 'ran'])
  expect(await request()).toEqual({ asked: 1, got: ['one ', 'two'], answer: 'one two' })
})

test('whose chat this is cannot be read: the guidelines stay locked for an agent', { options: { language: 'zh-TW', guidelines: RULES } }, async ($, on) => {
  const { ran, broken, message } = await made($, on)
  const write = { tool: 'Write', file_path: RULES, content: 'x' }
  const locked = [t('guidelines.locked', { file: RULES })]
  expect(await message([write])).toEqual(locked)
  broken.me = true
  expect(await message([write])).toEqual(locked)
  expect(ran).toEqual([])
  expect(await message([long()])).toEqual(['ran'])
})
