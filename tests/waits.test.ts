// A PM's agent that waits: several waits in one message must not outlast its cache (T-304). Made-up Acme data only.
import { expect, mock } from 'claude-code/testing'

import { projectKey } from '../hooks/sessions'
import { setLang, t } from '../hooks/messages'
import { waitMs } from '../hooks/waits'
import { NOW, PROJECT, PROJECT_FILE, START, ZH, test, world } from './pm.shared'
import type { Files } from './pm.shared'

const SECOND = 1000
const SHORT = { ephemeral_5m_input_tokens: 4000, ephemeral_1h_input_tokens: 0 }
const LONG = { ephemeral_5m_input_tokens: 0, ephemeral_1h_input_tokens: 4000 }

type Call = { tool?: string; command?: string; timeout?: number; run_in_background?: boolean; takes?: number; [key: string]: unknown }

/** The mod in the PM's chat (or another's), and an engine whose calls take as long as the test says. */
async function made($: any, on: any, { self = 'local_pm' } = {}) {
  setLang('zh-TW')
  const files: Files = new Map([[PROJECT_FILE, JSON.stringify({ key: projectKey(PROJECT), name: 'Acme', path: PROJECT, pmId: 'local_pm', isDismissed: false, ledger: [], nextId: 1 })]])
  const clock = mock.clock(on, { now: NOW })
  world(on, self, files)
  const ran: string[] = []
  let takes = 0
  let usage: object | null = SHORT
  const run = async (_$: unknown, e: any) => {
    ran.push(e.command ?? e.file_path ?? e.tool)
    await clock.advance(takes * SECOND)

    return { result: { stdout: 'Acme 12 passed', stderr: '', interrupted: false } } as never
  }
  for (const tool of ['Bash', 'PowerShell', 'Read', 'Write', 'Monitor']) on('tool.call', { tool } as never, run)
  on('turn.complete', () => ({ text: '' }))
  // eslint-disable-next-line require-yield
  on('turn.step', async function* (_$: unknown, e: any) {
    return { turnId: e.turnId, index: e.index, answer: '', toolUses: [], stopReason: 'tool_use', usage: usage && { input_tokens: 2, output_tokens: 90, model: e.model, ...usage } } as never
  } as never)
  await $.session.start(START)
  let index = 0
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
      answers.push(got.deny === undefined ? 'ran' : /沒有執行：這則訊息/.test(got.deny) ? 'wait' : got.deny === t('waits.after') ? 'after' : got.deny)
    }

    return answers
  }

  return { ran, message, clock }
}
const wait = (seconds: number, more: Call = {}): Call => ({ command: `sleep ${seconds}; tail -3 acme.log`, timeout: 178_000, takes: seconds, ...more })
const loop = (takes: number, more: Call = {}): Call => ({ command: 'until grep -q done acme.log; do sleep 5; done; tail -3 acme.log', timeout: 178_000, takes, ...more })

test('two full waits in one message: the second is not started, and runs when it is sent by itself', ZH, async ($, on) => {
  const { ran, message } = await made($, on)
  expect(await message([wait(170), wait(170)])).toEqual(['ran', 'wait'])
  expect(ran.length).toBe(1)
  expect(await message([wait(170)])).toEqual(['ran'])
  expect(await message([loop(175), loop(3)])).toEqual(['ran', 'wait'])
  expect(await message([loop(3)])).toEqual(['ran'])
})

test('what came behind a wait that was not started does not run before it', ZH, async ($, on) => {
  const { ran, message } = await made($, on)
  expect(await message([wait(170), wait(170), wait(170), { command: 'git commit -m "Acme cart"' }, { tool: 'Write', file_path: 'acme.md', content: 'x' }])).toEqual(['ran', 'wait', 'after', 'after', 'after'])
  expect(ran.length).toBe(1)
  expect(await message([{ command: 'git commit -m "Acme cart"' }])).toEqual(['ran'])
})

test('waits that fit together run together, to the very second', ZH, async ($, on) => {
  const { message } = await made($, on)
  expect(await message([wait(60), wait(60), wait(60), wait(60)])).toEqual(['ran', 'ran', 'ran', 'ran'])
  expect(await message([wait(140), wait(145)])).toEqual(['ran', 'ran'])
  expect(await message([wait(140), wait(146)])).toEqual(['ran', 'wait'])
  // The first loop was over at once: there is time for a whole other one.
  expect(await message([loop(2), loop(170)])).toEqual(['ran', 'ran'])
  // The agent's own, shorter time is what counts.
  expect(await message([loop(170), loop(90, { timeout: 100_000 })])).toEqual(['ran', 'ran'])
})

test('a command that is no wait is left alone, however late it comes', ZH, async ($, on) => {
  const { message } = await made($, on)
  expect(await message([wait(170), { command: 'npm test', timeout: 600_000, takes: 110 }, { command: 'git status' }, { command: 'sleep 2; curl -s localhost:3000/acme', takes: 2 }])).toEqual(['ran', 'ran', 'ran', 'ran'])
  expect(await message([{ command: 'npm test', takes: 180 }, { command: 'npm run lint', takes: 180 }])).toEqual(['ran', 'ran'])
  expect(await message([wait(170), { command: 'echo "sleep 170" >> notes.md' }, { command: 'sleep 170', run_in_background: true }, { tool: 'Monitor', command: 'tail -f acme.log' }, { tool: 'Read', file_path: 'acme.log' }])).toEqual(['ran', 'ran', 'ran', 'ran', 'ran'])
})

test('a wait behind a long command is refused too; one alone never is, and none once the cache is gone', ZH, async ($, on) => {
  const { message } = await made($, on)
  expect(await message([{ command: 'npm test', takes: 180 }, wait(170)])).toEqual(['ran', 'wait'])
  expect(await message([wait(170)], { thinks: 200 })).toEqual(['ran'])
  expect(await message([{ command: 'npm test', takes: 180 }, { command: 'npm run lint', takes: 125 }, wait(170)])).toEqual(['ran', 'ran', 'ran'])
})

test('only an agent of the PM whose cache lives 5 minutes', ZH, async ($, on) => {
  const { message } = await made($, on)
  expect(await message([wait(170), wait(170)], { agentId: null })).toEqual(['ran', 'ran'])
  expect(await message([wait(170), wait(170)], { usage: LONG })).toEqual(['ran', 'ran'])
  // Never heard what its cache is (an older Claude Code, a request that failed): not guessed.
  expect(await message([wait(170), wait(170)], { agentId: 'a2', usage: null })).toEqual(['ran', 'ran'])
  expect(await message([wait(170), wait(170)], { agentId: 'a2', usage: { ephemeral_5m_input_tokens: 0, ephemeral_1h_input_tokens: 0 } })).toEqual(['ran', 'ran'])
  // Once heard, a step that wrote nothing changes nothing.
  expect(await message([wait(170), wait(170)], { agentId: 'a3' })).toEqual(['ran', 'wait'])
  expect(await message([wait(170), wait(170)], { agentId: 'a3', usage: null })).toEqual(['ran', 'wait'])
})

test('two agents at once do not count each other\'s waits, and one called back begins anew', ZH, async ($, on) => {
  const { message } = await made($, on)
  expect(await message([wait(170)], { agentId: 'a1' })).toEqual(['ran'])
  expect(await message([wait(60), wait(170)], { agentId: 'a2' })).toEqual(['ran', 'ran'])
  expect(await message([wait(170), wait(170)], { agentId: 'a1' })).toEqual(['ran', 'wait'])
  await $.turn.complete({ answer: 'Acme', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer', agentId: 'a1' } as never)
  expect(await message([wait(30), wait(30)], { agentId: 'a1' })).toEqual(['ran', 'ran'])
})

test('another session\'s agents are not touched', ZH, async ($, on) => {
  const { message } = await made($, on, { self: 'local_open' })
  expect(await message([wait(170), wait(170)])).toEqual(['ran', 'ran'])
})

test('a wait, and how long it may be', () => {
  const of = (command: string, timeout?: number, tool = 'Bash') => waitMs({ tool, command, timeout })
  const ps = (command: string, timeout?: number) => of(command, timeout, 'PowerShell')
  for (const [command, ms] of [
    ['sleep 90', 90_000],
    ['sleep 1.5', 1500],
    ['sleep 2m; cat acme.log', 120_000],
    ['cd /acme && sleep 30 && sleep 20; tail -1 x', 50_000],
    ['echo waiting\nsleep 45\ntail x', 45_000],
    ['sleep 500', 120_000],
    ['sleep $N', 120_000],
    ['for i in 1 2 3; do sleep 5; done', 120_000],
    ['timeout 170 bash -c \'until grep -q ALLDONE "acme.log"; do sleep 3; done\'; tail -3 acme.log', 120_000],
    ['sh -c "sleep 40"; cat acme.log', 40_000],
    ['while ! [ -f done ]; do sleep 2; done', 120_000],
  ] as const) expect([command, of(command)]).toEqual([command, ms])
  expect(of('sleep 500', 600_000)).toBe(180_000)
  expect(of('sleep 500', 60_000)).toBe(60_000)
  for (const [command, ms] of [['Start-Sleep 40', 40_000], ['Start-Sleep -Seconds 40; gc x', 40_000], ['start-sleep -s 9', 9000], ['Start-Sleep -Milliseconds 500', 500], ['while (!(Test-Path x)) { Start-Sleep 5 }', 120_000]] as const) expect([command, ps(command)]).toEqual([command, ms])
  for (const command of ['npm test', 'echo "sleep 170"', "git commit -m 'wait: sleep 170'", 'cat > a.sh <<\'E\'\nsleep 170\nE', '# sleep 170\nls', 'grep -n sleep acme.ts', 'node sleep.js 170', 'for f in *.ts; do wc -l $f; done', 'ls ./sleep 30']) expect([command, of(command)]).toEqual([command, null])
  expect(waitMs({ tool: 'Bash', command: 'sleep 170', run_in_background: true })).toBe(null)
  expect(waitMs({ tool: 'Monitor', command: 'sleep 170' })).toBe(null)
})
