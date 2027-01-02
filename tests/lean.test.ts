// The PM's agents start lean (T-312): which call runs as which type, and the ways back. Made-up Acme data only.
import { expect, mock } from 'claude-code/testing'

import { setLang, t } from '../hooks/messages'
import { projectKey } from '../hooks/sessions'
import { NOW, PROJECT, PROJECT_FILE, START, test, world } from './pm.shared'
import type { Files } from './pm.shared'

const EN = { options: { language: 'en' } } as const
type Spec = { name: string; prompt: string; description: string; tools: string[]; omitClaudeMd?: true; model?: string }
type Sent = { type?: string; description?: string; own?: boolean; input?: Record<string, unknown> }
const ENGINE = { plugin: 'engine', tier: 'core' }

/**
 * The mod in the PM's chat (or another's) and an engine with the Agent tool: it starts an agent of the type the hooks
 * leave, and refuses one it does not offer by the words of the real one.
 */
async function made($: any, on: any, { self = 'local_pm', registers = true, refuses = [] as string[] } = {}) {
  setLang('en')
  const files: Files = new Map([[PROJECT_FILE, JSON.stringify({ key: projectKey(PROJECT), name: 'Acme', path: PROJECT, pmId: 'local_pm', isDismissed: false, ledger: [], nextId: 1 })]])
  world(on, self, files, [], (argv: readonly string[]) => (argv[0] === 'git' ? { exitCode: 0, stdout: 'true' } : null))
  mock.clock(on, { now: NOW })
  on('ui.log', () => ({ value: undefined }))
  const specs: Spec[] = []
  const started: { type: string; prompt: string; model?: string }[] = []
  const tried: string[] = []
  const state = { isOffered: null as boolean | null }
  on('agent.register', (_$: unknown, e: Spec) => {
    if (!registers) return { deny: 'not on this version' }
    specs.push(e)

    return { value: { agent: `project-pm:${e.name}` } }
  })
  on('agent.offer', () => ({ isOffered: true }))
  on('agent.spawn', async (_$: unknown, e: any) => {
    tried.push(e.subagentType)
    const isMods = e.subagentType.startsWith('project-pm:')
    if (isMods) state.isOffered = (await $.agent.offer({ agent: e.subagentType, description: '', source: 'plugin', provider: { plugin: 'project-pm', tier: 'user' } })).isOffered
    if (refuses.includes(e.subagentType)) return { deny: `a hook's subagentType '${e.subagentType}' names no agent this call can dispatch` }
    started.push({ type: e.subagentType, prompt: e.prompt, model: e.model })

    return { model: 'claude-opus-5-6', agentId: `a${started.length}` }
  })
  let provider = ENGINE
  on('tool.call', { tool: 'Agent' }, async (_$: unknown, e: any) => {
    const ran = await $.agent.spawn({ tool_use_id: e.tool_use_id, prompt: e.prompt, description: e.description, subagentType: e.subagent_type ?? 'general-purpose', provider, parentModel: 'claude-opus-5-6', background: true, fork: false, ...(e.model ? { model: e.model } : {}) })
    if (ran.deny) return { result: `Error: Subagent spawn denied by a plugin: ${ran.deny}`, isError: true }

    return { result: { agentId: ran.agentId, isAsync: true, status: 'async_launched', resolvedModel: ran.model } }
  })
  await $.session.start(START)
  let n = 0
  const send = async ({ type, description = 'T-12 Coupon field', own = false, input = {} }: Sent = {}) => {
    provider = own ? { plugin: 'projectSettings', tier: 'user' } : ENGINE
    n += 1
    const before = started.length
    const answer = (await $.tool.call({ tool: 'Agent', tool_use_id: `call-${n}`, description, prompt: 'Do it', ...(type ? { subagent_type: type } : {}), ...input })) as { context?: string[]; isError?: boolean; deny?: string }

    return { answer, context: (answer.context ?? []).join('\n'), agent: started.length > before ? started.at(-1)! : null }
  }
  const records = () => (JSON.parse([...files].find(([path]) => path.includes('/sessions/') && path.includes('local_pm'))?.[1] ?? '{}').agents ?? []) as { id: string; type: string; isolated: boolean }[]

  return { specs, started, tried, send, records, state }
}

test('the PM\'s ordinary agent runs as the lean type, with its brief, and the PM hears the way back', EN, async ($, on) => {
  const { send, records, state } = await made($, on)
  for (const type of [undefined, 'general-purpose']) {
    const { agent, context } = await send({ type })
    expect(agent!.type).toBe('project-pm:worker')
    expect(agent!.prompt).toContain('T-12')
    expect(agent!.prompt).toContain(t('agent.briefWorktree'))
    expect(context).toBe(t('lean.sent'))
  }
  expect((await send()).context).toContain('"claude"')
  expect(state.isOffered).toBe(true)
  expect(records().every(one => one.type === 'project-pm:worker' && one.isolated)).toBe(true)
})

test('QA that was to run as Explore runs as the lean type that only reads, in the PM\'s folder', EN, async ($, on) => {
  const { send, records } = await made($, on)
  const { agent, context } = await send({ type: 'Explore', description: 'T-12 QA (second)' })
  expect(agent!.type).toBe('project-pm:qa')
  expect(agent!.prompt).toContain(t('agent.briefReadOnly'))
  expect(agent!.prompt).toContain(t('agent.briefQaReply'))
  expect(context).toBe(t('lean.sentQa'))
  expect(records()[0]).toMatchObject({ type: 'project-pm:qa', isolated: false })
  // The PM that writes the name it read on its board gets the same, not a worktree for an agent that cannot write.
  expect((await send({ type: 'project-pm:qa', description: 'T-13 QA' })).agent!.type).toBe('project-pm:qa')
  expect(records()[1]).toMatchObject({ type: 'project-pm:qa', isolated: false })
})

test('every other type starts as the PM wrote it, whatever the task says', EN, async ($, on) => {
  const { send } = await made($, on)
  const cases: Sent[] = [
    { type: 'claude' },
    { type: 'Explore' },
    { type: 'Explore', description: 'T-13 QA-free lookup' },
    { type: 'Plan', description: 'T-12 QA' },
    { type: 'web-fetch' },
    { type: 'acme-writer' },
    // A type of the person's own that takes the ordinary one's name.
    { type: 'general-purpose', own: true },
    { type: 'Explore', description: 'T-12 QA', own: true },
    { type: 'general-purpose', input: { isolation: 'remote' } },
  ]
  for (const one of cases) {
    const { agent, context } = await send(one)
    expect(agent!.type).toBe(one.type!)
    expect(context).toBe('')
  }
})

test('a lean type that the person turned off, or that is not there yet, never stops a dispatch', EN, async ($, on) => {
  const { send, tried, records } = await made($, on, { refuses: ['project-pm:worker'] })
  const { agent, context } = await send()
  expect(tried).toEqual(['project-pm:worker', 'general-purpose'])
  expect(agent!.type).toBe('general-purpose')
  expect(agent!.prompt).toContain(t('agent.briefWorktree'))
  expect(context).toBe('')
  expect(records()).toHaveLength(1)
  expect(records()[0].type).toBe('general-purpose')
})

test('an ordinary type that is refused is not sent a second time', EN, async ($, on) => {
  const { send, tried } = await made($, on, { refuses: ['claude'] })
  expect((await send({ type: 'claude' })).answer.isError).toBe(true)
  expect(tried).toEqual(['claude'])
})

test('where the types cannot be registered, the agents start as they always did', EN, async ($, on) => {
  const { send, tried } = await made($, on, { registers: false })
  expect((await send()).agent!.type).toBe('general-purpose')
  expect((await send({ type: 'Explore', description: 'T-12 QA' })).agent!.type).toBe('Explore')
  expect(tried).toEqual(['general-purpose', 'Explore'])
})

test('a chat that is not the PM keeps its agents, and no chat\'s model is shown the types', EN, async ($, on) => {
  const { send, specs } = await made($, on, { self: 'local_open' })
  const { agent, context } = await send()
  expect(agent!.type).toBe('general-purpose')
  expect(agent!.prompt).toBe('Do it')
  expect(context).toBe('')
  expect(specs).toHaveLength(2)
  for (const { name } of specs) {
    const offer = { agent: `project-pm:${name}`, description: '', source: 'plugin', provider: { plugin: 'project-pm', tier: 'user' } }
    expect((await $.agent.offer(offer as never)).isOffered).toBe(false)
    // One of their agents that is sent a message runs on.
    expect((await $.agent.offer({ ...offer, agentId: 'a1' } as never)).isOffered).toBe(true)
  }
  expect((await $.agent.offer({ agent: 'Explore', description: '', source: 'built-in', provider: ENGINE } as never)).isOffered).toBe(true)
})

test('what the two types carry: both shells, the project\'s rules for the worker, and nothing that edits for QA', EN, async ($, on) => {
  const { specs } = await made($, on)
  const [worker, qa] = specs
  expect(worker.tools.toSorted()).toEqual(['Bash', 'Edit', 'Glob', 'Grep', 'PowerShell', 'Read', 'Write'])
  expect(worker.omitClaudeMd).toBe(undefined)
  expect(qa.tools.toSorted()).toEqual(['Bash', 'Glob', 'Grep', 'PowerShell', 'Read'])
  // The model is never the mod's to choose here.
  expect([worker.model, qa.model]).toEqual([undefined, undefined])
  for (const lang of ['en', 'zh-TW'] as const) {
    setLang(lang)
    expect(t('lean.workerPrompt')).toContain('[blocked]')
    expect(t('lean.workerPrompt')).toContain('"claude"')
    for (const words of ['/tmp', '>>', 'heredoc', 'git add', 'git commit', '[blocked]', '"Plan"']) expect(t('lean.qaPrompt')).toContain(words)
  }
  setLang('en')
})
