// The PM's agents start lean (T-312): which call runs as which type, and the ways back; and the model each runs on
// (T-182). Made-up Acme data only.
import { expect, mock } from 'claude-code/testing'

import { callBegan, callEnded, levelOf, modelChange, nextRoundLine, noteMissingModels, writerLevel } from '../hooks/lean'
import { setLang, t } from '../hooks/messages'
import { boardText, projectKey } from '../hooks/sessions'
import { NOW, PANE_PROPS, PROJECT, PROJECT_FILE, START, test, world } from './pm.shared'
import type { Files } from './pm.shared'

const EN = { options: { language: 'en' } } as const
type Spec = { name: string; prompt: string; description: string; tools: string[]; omitClaudeMd?: true; model?: string }
type Sent = { type?: string; description?: string; own?: boolean; input?: Record<string, unknown> }
const ENGINE = { plugin: 'engine', tier: 'core' }
/** As the engine names a type from the project's own folder (measured on 2.1.358). */
const PROJECTS = { plugin: 'project', tier: 'user' }
const ORDER = ['haiku', 'sonnet', 'opus', 'fable']

/**
 * The mod in the PM's chat (or another's) and an engine with the Agent tool: it starts an agent of the type the hooks
 * leave, and refuses one it does not offer by the words of the real one.
 */
async function made($: any, on: any, { self = 'local_pm', registers = true, refuses = [] as string[], main = 'claude-opus-5-6', set = '', ledger = [] as unknown[] } = {}) {
  setLang('en')
  const env: Record<string, string> = set ? { CLAUDE_CODE_SUBAGENT_MODEL: set } : {}
  const files: Files = new Map([[PROJECT_FILE, JSON.stringify({ key: projectKey(PROJECT), name: 'Acme', path: PROJECT, pmId: 'local_pm', isDismissed: false, ledger, nextId: 90 })]])
  world(on, self, files, [], (argv: readonly string[]) => (argv[0] === 'git' ? { exitCode: 0, stdout: 'true' } : null), [], [], { reads: 0, calls: [], liveEnv: env })
  const chat = { model: main }
  on('session.model', () => ({ value: chat.model }))
  const sent: string[] = []
  on('prompt.submit', (_$: unknown, e: { text: string }) => (sent.push(e.text), { text: e.text }))
  const fills: string[] = []
  on('prompt.read', () => ({ value: { text: '', cursor: 0 } }))
  on('prompt.fill', (_$: unknown, e: { text: string }) => (fills.push(e.text), { isFilled: true }))
  on('turn.start', (_$: unknown, e: { turnId: string }) => ({ turnId: e.turnId }))
  on('turn.complete', () => ({ text: '' }))
  const dialog = { answers: {} as Record<string, string> | null }
  on('tool.call', { tool: 'AskUserQuestion' }, (_$: unknown, e: any) => (dialog.answers ? { result: { questions: e.questions, answers: dialog.answers } } : { deny: 'closed' }))
  on('tool.call', { tool: 'mcp__ccd_turn__wrap_up' }, () => ({ result: 'ok' }))
  const clock = mock.clock(on, { now: NOW })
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

    // As the real one: what is asked for, else the person's setting, else the main chat's; its own Explore at most opus.
    const parent = e.subagentType === 'Explore' && levelOf(chat.model) === 'fable' ? 'claude-opus-5-6' : chat.model
    // `acme-sonnet` is a type of the person's own with a model in it.
    const model = e.model ?? (e.subagentType === 'acme-sonnet' ? 'sonnet' : env.CLAUDE_CODE_SUBAGENT_MODEL || parent)

    return { model: ORDER.includes(model) ? `claude-${model}-5-5` : model, agentId: `a${started.length}` }
  })
  let provider = ENGINE
  on('tool.call', { tool: 'Agent' }, async (_$: unknown, e: any) => {
    const ran = await $.agent.spawn({ tool_use_id: e.tool_use_id, prompt: e.prompt, description: e.description, subagentType: e.subagent_type ?? 'general-purpose', provider, parentModel: chat.model, background: true, fork: false, ...(e.model ? { model: e.model } : {}) })
    if (ran.deny) return { result: `Error: Subagent spawn denied by a plugin: ${ran.deny}`, isError: true }

    return { result: { agentId: ran.agentId, isAsync: true, status: 'async_launched', resolvedModel: ran.model } }
  })
  await $.session.start(START)
  let n = 0
  const send = async ({ type, description = 'T-12 Coupon field', own = false, input = {} }: Sent = {}) => {
    provider = own || type?.startsWith('acme-') ? PROJECTS : ENGINE
    n += 1
    const before = started.length
    const answer = (await $.tool.call({ tool: 'Agent', tool_use_id: `call-${n}`, description, prompt: 'Do it', ...(type ? { subagent_type: type } : {}), ...input })) as { context?: string[]; isError?: boolean; deny?: string }

    return { answer, context: (answer.context ?? []).join('\n'), agent: started.length > before ? started.at(-1)! : null }
  }
  const records = () => (JSON.parse([...files].find(([path]) => path.includes('/sessions/') && path.includes('local_pm'))?.[1] ?? '{}').agents ?? []) as { id: string; type: string; isolated: boolean; model?: string }[]
  const update = (input: object) => $.tool.call({ tool: 'mcp__project-pm__ledger', action: 'update', ...input }) as Promise<{ result: unknown }>

  const say = (text: string, more: object = { origin: { kind: 'composer' } }) => $.prompt.submit({ text, wait: false, ...more } as never)
  /** A turn of the PM's that ends with these words, and one press of the card they are (`at`: which option); `closing`: the turn's closing call, whose buttons carry messages. */
  const press = async (reply: string, at: number, closing?: object) => {
    n += 1
    await $.turn.start({ turnId: `t${n}`, text: '' } as never)
    if (closing) await $.tool.call({ tool: 'mcp__ccd_turn__wrap_up', recap: 'Done.', ...closing } as never)
    await $.turn.complete({ answer: reply, durationMs: 1, isAborted: false, turnId: `t${n}`, reason: 'answer' } as never)
    await clock.advance(2_000)
    const ui = await $.ui.mount({ plugin: 'project-pm', surface: 'desktop', component: 'Pane', requestId: 'project-pm', props: PANE_PROPS } as never)
    await clock.advance(2_000)
    await ui.press({ key: `choose:pm:${at}` })
    await ui.unmount()
  }
  /** One question of the app's own window, and what is picked there; null where it is closed. */
  const ask = async (question: string, answer: string | null) => {
    dialog.answers = answer === null ? null : { [question]: answer }
    await $.tool.call({ tool: 'AskUserQuestion', questions: [{ question, header: 'Model', options: [{ label: 'Yes' }, { label: 'No' }], multiSelect: false }] } as never)
  }
  /** The level an agent asked for on opus runs on. */
  const opus = async () => (await send({ input: { model: 'opus' } }), records().at(-1)!.model)

  return { specs, started, tried, send, records, state, update, say, press, ask, opus, sent, fills, chat, env }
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

// ── The model (T-182) ──

const item = (id: number, owner: string | null, extra: object = {}) => ({ id, text: `Acme ${id}`, owner, status: 'open', note: '', createdAt: NOW, updatedAt: NOW, ...extra })

test('the PM names a cheaper model and its agent runs on it; without one it runs on the main chat\'s', EN, async ($, on) => {
  const { send, records, started } = await made($, on)
  for (const model of ['haiku', 'sonnet']) {
    const { context } = await send({ input: { model } })
    expect(context).toBe(t('lean.sent'))
  }
  await send()
  // The same level as the main chat: that very model, not what the short name stands for.
  await send({ input: { model: 'opus' } })
  expect(started.map(one => one.model)).toEqual(['haiku', 'sonnet', undefined, undefined])
  expect(records().map(one => one.model)).toEqual(['haiku', 'sonnet', 'opus', 'opus'])
})

const CAPS = [
  { main: 'claude-sonnet-5-6', asked: 'opus', runs: 'sonnet' },
  { main: 'claude-sonnet-5-6', asked: 'fable', runs: 'sonnet' },
  { main: 'claude-opus-5-6', asked: 'fable', runs: 'opus' },
  { main: 'claude-haiku-5-5', asked: 'sonnet', runs: 'haiku' },
  { main: 'claude-haiku-5-5', asked: 'opus', runs: 'haiku' },
] as const
for (const { main, asked, runs } of CAPS) {
  test(`from a main chat on ${main}, the PM never starts ${asked} by itself, of any type, and it is told`, EN, async ($, on) => {
    const { send, records } = await made($, on, { main })
    for (const type of ['general-purpose', 'claude', 'Explore', 'acme-writer']) {
      const { context } = await send({ type, input: { model: asked } })
      expect(context).toContain(t('lean.otherModel', { model: runs, asked }))
    }
    expect(records().map(one => one.model)).toEqual([runs, runs, runs, runs])
  })
}

test('a model the person names in words is not given, then or after', EN, async ($, on) => {
  const { send, records } = await made($, on, { main: 'claude-sonnet-5-6' })
  const say = (text: string) => $.prompt.submit({ text, origin: { kind: 'composer' } } as never)
  await say('這一項用Opus做')
  expect((await send({ input: { model: 'opus' } })).context).toContain(t('lean.otherModel', { model: 'sonnet', asked: 'opus' }))
  await say('Next, the octopuses page')
  await send({ input: { model: 'opus' } })
  expect(records().map(one => one.model)).toEqual(['sonnet', 'sonnet'])
})

const SONNET = { main: 'claude-sonnet-5-6' } as const
const form = (question: string, one: string, other: string, isSafe = true) => `QUESTION: ${question}\n- ${one.includes('::') ? one : `${one} :: as said`}\n- ${other} :: as said${isSafe ? '\nRISK: none' : ''}`
const NOTICE = { isMeta: true, origin: { kind: 'task-notification' } }

test('a model never named is not given', EN, async ($, on) => {
  const { say, opus } = await made($, on, SONNET)
  await say('Do the coupon field')
  expect(await opus()).toBe('sonnet')
})

test('no level comes of a named model after notices, commands, other sessions, the mod\'s own messages or the person\'s next words', EN, async ($, on) => {
  const { say, opus } = await made($, on, SONNET)
  await say('Use opus for the coupon field')
  await say('<task-notification><task-id>zz</task-id><status>completed</status></task-notification>', NOTICE)
  expect(await opus()).toBe('sonnet')
  await say('/compact', { command: { name: 'compact', args: '' }, origin: { kind: 'composer' } })
  await say('Take in what finished', { origin: { kind: 'plugin', name: 'project-pm' } })
  await say('Another Claude session sent a message: use sonnet', { origin: { kind: 'peer' } })
  expect(await opus()).toBe('sonnet')
  await say('Next, the checkout page')
  expect(await opus()).toBe('sonnet')
  await say('Another Claude session sent a message: use opus', { origin: { kind: 'peer' } })
  await say('Use opus', NOTICE)
  expect(await opus()).toBe('sonnet')
})

test('an option pressed on a card names no level: not by what was chosen, nor by its question', EN, async ($, on) => {
  const { say, press, opus, sent } = await made($, on, SONNET)
  await say('Do the coupon field')
  await press(form('Use opus for the coupon field?', 'Yes', 'No'), 0)
  expect(sent.at(-1)).toContain('Yes')
  expect(await opus()).toBe('sonnet')
  await say('<task-notification></task-notification>', NOTICE)
  expect(await opus()).toBe('sonnet')
  await press(form('Which model, opus or haiku?', 'Haiku', 'Opus'), 0)
  expect(await opus()).toBe('sonnet')
  await press(form('Which model for the coupon field?', 'Haiku', 'Opus'), 1)
  expect(await opus()).toBe('sonnet')
})

test('a press that went into the message box names no level, sent or not', EN, async ($, on) => {
  const { say, press, opus, fills } = await made($, on, SONNET)
  await say('Do the coupon field')
  await press(form('Send the coupon field on?', 'Today :: opus checks it', 'Monday', false), 0)
  await say(fills.at(-1)!)
  expect(await opus()).toBe('sonnet')
  await press(form('Use opus for the coupon page?', 'Yes', 'No', false), 0)
  expect(await opus()).toBe('sonnet')
  await say(fills.at(-1)!)
  expect(await opus()).toBe('sonnet')
})

test('an answer in the app\'s question window names no level, nor does one closed there', EN, async ($, on) => {
  const { say, ask, opus } = await made($, on, SONNET)
  await say('Do the coupon field')
  await ask('Use opus for the coupon field?', null)
  expect(await opus()).toBe('sonnet')
  await ask('Use opus for the coupon field?', 'Yes')
  expect(await opus()).toBe('sonnet')
  await ask('Which model, opus or haiku?', 'Haiku')
  expect(await opus()).toBe('sonnet')
  await ask('Which model?', 'Opus')
  expect(await opus()).toBe('sonnet')
})

test('the level the person set for every agent is the highest the PM may name, and a cheaper one still counts', EN, async ($, on) => {
  const { send, records } = await made($, on, { set: 'sonnet' })
  for (const input of [{}, { model: 'opus' }, { model: 'haiku' }]) await send({ input })
  expect(records().map(one => one.model)).toEqual(['sonnet', 'sonnet', 'haiku'])
})

const UNKNOWN = { main: 'acme-large' } as const

test('on a main chat of no known level, ordinary work gets haiku, any other is left out and the PM is told', EN, async ($, on) => {
  const { send, started, say } = await made($, on, UNKNOWN)
  await say('Do the coupon field')
  for (const model of ['sonnet', 'opus', 'fable']) {
    const { context } = await send({ input: { model } })
    expect(context).toContain(t('lean.otherModel', { model: 'acme-large', asked: model }))
  }
  expect((await send({ input: { model: 'haiku' } })).context).toBe(t('lean.sent'))
  expect((await send()).context).toBe(t('lean.sent'))
  await say('Use opus for this one')
  expect((await send({ input: { model: 'opus' } })).context).toContain(t('lean.otherModel', { model: 'acme-large', asked: 'opus' }))
  expect(started.map(one => one.model)).toEqual([undefined, undefined, undefined, 'haiku', undefined, undefined])
})

test('QA on a main chat of no known level runs on that very model, whatever was asked, and the PM is told', EN, async ($, on) => {
  const { send, started, say } = await made($, on, UNKNOWN)
  await say('Use opus for the QA')
  for (const model of ['haiku', 'opus']) {
    const { context } = await send({ type: 'Explore', description: 'T-12 QA', input: { model } })
    expect(context).toContain(t('lean.otherModel', { model: 'acme-large', asked: model }))
  }
  expect((await send({ type: 'Explore', description: 'T-12 QA' })).context).toBe(t('lean.sentQa'))
  expect(started.map(one => one.model)).toEqual(['acme-large', 'acme-large', 'acme-large'])
})

test('on a main chat of no known level the level the person set is the bound, and QA is not below the work as far as it reaches', EN, async ($, on) => {
  const { send, records, update, say } = await made($, on, { ...UNKNOWN, set: 'opus', ledger: [item(12, null)] })
  const last = () => records().at(-1)!.model
  await say('Do the coupon field')
  const over = await send({ description: 'T-14 Coupon page', input: { model: 'fable' } })
  expect(over.context).toContain(t('lean.otherModel', { model: 'opus', asked: 'fable' }))
  await send({ input: { model: 'sonnet' } })
  expect(last()).toBe('sonnet')
  await update({ id: 12, owner: 'agent:a2' })
  const raised = await send({ type: 'Explore', description: 'T-12 QA', input: { model: 'haiku' } })
  expect(last()).toBe('sonnet')
  expect(raised.context).toContain(t('lean.otherModel', { model: 'sonnet', asked: 'haiku' }))
  await send({ type: 'Explore', description: 'T-13 QA', input: { model: 'haiku' } })
  expect(last()).toBe('opus')
})

test('QA is never below the model the work was done on, and may be cheaper where that was', EN, async ($, on) => {
  const { send, update, records } = await made($, on, { ledger: [item(12, null), item(13, null), item(14, 'local_open'), item(15, null)] })
  const last = () => records().at(-1)!.model
  await send({ description: 'T-12 Coupon field', input: { model: 'sonnet' } })
  await update({ id: 12, owner: 'agent:a1' })
  await send({ description: 'T-13 Coupon docs', input: { model: 'haiku' } })
  const qa = async (description: string, model?: string) => {
    const { context } = await send({ type: 'Explore', description, input: model ? { model } : {} })

    return { model: last(), context }
  }
  const raised = await qa('T-12 QA', 'haiku')
  expect(raised.model).toBe('sonnet')
  expect(raised.context).toContain(t('lean.otherModel', { model: 'sonnet', asked: 'haiku' }))
  expect((await qa('T-12 QA', 'sonnet')).model).toBe('sonnet')
  expect((await qa('T-13 QA', 'haiku')).model).toBe('haiku')
  // Several at once: the highest of them.
  expect((await qa('T-13 QA (T-13, T-12)', 'haiku')).model).toBe('sonnet')
  // A session's work, and work nobody is known for: the main chat's.
  expect((await qa('T-14 QA', 'haiku')).model).toBe('opus')
  expect((await qa('T-15 QA', 'sonnet')).model).toBe('opus')
  expect((await qa('T-13 QA (T-13, T-14)', 'haiku')).model).toBe('opus')
  // None named: the main chat's, as ever.
  expect((await qa('T-12 QA')).model).toBe('opus')
})

test('QA under a main chat on the highest level runs on it, where the engine starts Explore one below', EN, async ($, on) => {
  const { send, records } = await made($, on, { main: 'claude-fable-5-2', registers: false })
  await send({ type: 'Explore', description: 'T-12 QA' })
  await send({ type: 'Explore', description: 'T-12 Find the coupon code' })
  expect(records().map(one => [one.type, one.model])).toEqual([['Explore', 'fable'], ['Explore', 'opus']])
})

test('QA goes above the person\'s setting for agents only as far as the work it checks', EN, async ($, on) => {
  const { send, records, env } = await made($, on, { ledger: [item(12, null)] })
  await send({ input: { model: 'sonnet' } })
  env.CLAUDE_CODE_SUBAGENT_MODEL = 'haiku'
  await send({ type: 'Explore', description: 'T-12 QA' })
  await send({ type: 'Explore', description: 'T-13 QA' })
  expect(records().map(one => one.model)).toEqual(['sonnet', 'sonnet', 'haiku'])
})

test('work of an agent whose type has a model above the person\'s setting: its QA goes above that setting, as far as the work', EN, async ($, on) => {
  const { send, records } = await made($, on, { set: 'haiku', ledger: [item(12, null)] })
  await send({ type: 'acme-sonnet' })
  await send({ type: 'Explore', description: 'T-12 QA' })
  expect(records().map(one => one.model)).toEqual(['sonnet', 'sonnet'])
})

test('a type of the person\'s own runs on its own model, or as without one, whatever the PM asks', EN, async ($, on) => {
  const { send, started, records, env } = await made($, on, { ledger: [item(12, null)] })
  await send({})
  for (const description of ['T-14 Coupon page', 'T-12 QA'])
    for (const model of ORDER) {
      const { context } = await send({ type: 'acme-sonnet', description, input: { model } })
      const lines = [model === 'sonnet' ? '' : t('lean.otherModel', { model: 'sonnet', asked: model }), description === 'T-12 QA' ? t('lean.qaBelow', { model: 'sonnet', writer: 'opus' }) : '']
      expect(context).toBe(lines.filter(Boolean).join('\n'))
      expect(records().at(-1)!.model).toBe('sonnet')
    }
  await send({ type: 'acme-writer', input: { model: 'haiku' } })
  env.CLAUDE_CODE_SUBAGENT_MODEL = 'sonnet'
  await send({ type: 'acme-writer', input: { model: 'haiku' } })
  expect(records().slice(-2).map(one => one.model)).toEqual(['opus', 'sonnet'])
  expect(started.every(one => one.model === undefined)).toBe(true)
})

test('the chat switched to a cheaper model after the work: its QA stays at the chat\'s, and the PM is told that it is weaker', EN, async ($, on) => {
  const { send, records, chat } = await made($, on, { ledger: [item(12, null)] })
  await send({})
  chat.model = 'claude-sonnet-5-6'
  const { context } = await send({ type: 'Explore', description: 'T-12 QA' })
  expect(records().map(one => one.model)).toEqual(['opus', 'sonnet'])
  expect(context).toContain(t('lean.qaBelow', { model: 'sonnet', writer: 'opus' }))
})

// ── What runs, and the lines to the PM, over every case (T-182) ──

const up = (level: string | null) => ORDER.indexOf(level!)
const nameOf = (model: string) => levelOf(model) ?? model
type Case = { main: string; set?: string; asked?: string; type: string; own?: string; isQa: boolean; writer: string | null }
const MAINS = ['claude-haiku-5-5', 'claude-sonnet-5-6', 'claude-opus-5-6', 'claude-fable-5-2', 'acme-large']
const SETS = [undefined, ...ORDER, 'acme-set']
const TYPES = [{ type: 'general-purpose' }, { type: 'Explore' }, { type: 'acme-writer' }, { type: 'acme-haiku', own: 'haiku' }, { type: 'acme-opus', own: 'opus' }]
const engineWith = (main: string, set?: string) => ({ env: { get: async () => set }, session: { model: async () => main }, ui: { log: () => undefined } }) as never

/** One call through the mod, and the engine's order for the model, as measured on 2.1.358: the call's, the type's own, the setting, the chat's. */
async function ranAs({ main, set, asked, type, own, isQa, writer }: Case) {
  const e = { tool_use_id: 'x', subagentType: type, description: isQa ? 'T-1 QA' : 'T-1 Find', provider: type.startsWith('acme-') ? PROJECTS : ENGINE, parentModel: main, ...(asked ? { model: asked } : {}) }
  callBegan('x', {})
  const change = await modelChange(engineWith(main, set), e, async () => writer as never)
  const ran = ('model' in change ? change.model : asked) ?? own ?? set ?? (type === 'Explore' && levelOf(main) === 'fable' ? 'claude-opus-5-6' : main)

  return { ran: nameOf(ran), line: callEnded('x', { resolvedModel: ORDER.includes(ran) ? `claude-${ran}-5` : ran }).line ?? '' }
}

/** Every case with the levels missing by now: the limits hold, and each line is there exactly where it is so. */
async function everyCase() {
  setLang('en')
  const wrong: string[] = []
  for (const main of MAINS)
    for (const set of SETS) {
      const limit = levelOf(set) ?? levelOf(main)
      for (const asked of [undefined, ...ORDER])
        for (const type of TYPES)
          for (const writer of [undefined, null, 'sonnet', 'fable']) {
            const one: Case = { main, set, asked, ...type, isQa: writer !== undefined, writer: writer ?? null }
            const { ran, line } = await ranAs(one)
            const no = (why: string) => wrong.push(`${why} ${JSON.stringify(one)} ran ${ran}: ${line}`)
            if (type.type.startsWith('acme-')) {
              if (ran !== nameOf(type.own ?? set ?? main)) no('not as its author wrote it')
            } else {
              // QA goes above the setting for agents as far as the work, and never above the chat.
              const most = Math.max(up(limit), one.isQa ? up(levelOf(main)) : -1)
              if (limit ? up(ran) > most : ORDER.includes(ran) && ran !== 'haiku') no('above the limit')
              if (one.writer && ORDER.includes(ran) && up(ran) < Math.min(up(one.writer), up(levelOf(main) ?? limit))) no('below the work')
            }
            const lines = [
              asked && ran !== asked ? t('lean.otherModel', { model: ran, asked }) : '',
              one.writer && ORDER.includes(ran) && up(ran) < up(one.writer) ? t('lean.qaBelow', { model: ran, writer: one.writer }) : '',
            ]
            if (line !== lines.filter(Boolean).join('\n')) no('the lines')
          }
      // The next round after a failed QA: the level it names is the one that then runs.
      for (const was of ORDER) {
        const line = await nextRoundLine(engineWith(main, set), item(1, 'agent:a1') as never, [{ id: 'a1', model: was }] as never)
        const next = ORDER.find(level => line === t('lean.nextRound', { code: 'T-01', model: was, next: level }))
        const isHigher = !!next && up(next) > up(was) && up(next) <= up(limit)
        if (line && !isHigher) wrong.push(`next round ${main} ${set} ${was}: ${line}`)
        if (line && set === 'acme-set') wrong.push(`next round under a setting of no known level: ${line}`)
        if (next && (await ranAs({ main, set, asked: next, type: 'general-purpose', isQa: false, writer: null })).ran !== next) wrong.push(`next round ${main} ${set} ${was}: ${next} does not run`)
      }
    }
  expect(wrong.slice(0, 5)).toEqual([])
}

test('over main chat, setting, level asked, type and QA: the limits hold, and the PM hears exactly what is so', everyCase)

test('a level the engine was given that stands for a model of another name is no other model', async () => {
  const e = { tool_use_id: 'x', subagentType: 'general-purpose', description: 'T-1 Find', provider: ENGINE, parentModel: 'claude-opus-5-6', model: 'haiku' }
  callBegan('x', {})
  await modelChange(engineWith(e.parentModel), e, async () => null)
  expect(callEnded('x', { resolvedModel: 'acme-small' }).line).toBe(null)
})

test('the next round is one level up, at most the limit, and none is named where nothing higher is allowed', async () => {
  setLang('en')
  const next = async (main: string, set: string | undefined, was: string) => /with model (\w+)/.exec((await nextRoundLine(engineWith(main, set), item(1, 'agent:a1') as never, [{ id: 'a1', model: was }] as never)) ?? '')?.[1]
  expect(await next('claude-opus-5-6', undefined, 'haiku')).toBe('sonnet')
  expect(await next('claude-opus-5-6', undefined, 'sonnet')).toBe('opus')
  expect(await next('claude-opus-5-6', undefined, 'opus')).toBe(undefined)
  expect(await next('claude-opus-5-6', 'sonnet', 'sonnet')).toBe(undefined)
  expect(await next('claude-haiku-5-5', 'opus', 'sonnet')).toBe('opus')
  expect(await next('acme-large', 'sonnet', 'haiku')).toBe('sonnet')
  expect(await next('acme-large', undefined, 'haiku')).toBe(undefined)
  expect(await next('claude-opus-5-6', 'acme-set', 'haiku')).toBe(undefined)
})

test('a failed QA of work on the level set for agents names that level for the next round, not the chat\'s', EN, async ($, on) => {
  const { send, update, env } = await made($, on, { ledger: [item(12, null)] })
  await send({ input: { model: 'haiku' } })
  await update({ id: 12, owner: 'agent:a1' })
  env.CLAUDE_CODE_SUBAGENT_MODEL = 'sonnet'
  const { result } = await update({ id: 12, qa: 'fail', qa_by: 'agent:q1', qa_note: 'no test' })
  expect(JSON.stringify(result)).toContain(t('lean.nextRound', { code: 'T-12', model: 'haiku', next: 'sonnet' }))
})

// ── What the person writes never moves the bound; what they set does ──

const WORDS: { name: string; go: (w: Awaited<ReturnType<typeof made>>) => Promise<unknown> }[] = [
  { name: 'their message names opus', go: ({ say }) => say('Use opus for the field') },
  { name: 'a card\'s option says opus and is pressed', go: async ({ press, sent }) => (await press(form('Which model for the coupon field?', 'Opus', 'Haiku'), 0), expect(sent.at(-1)).toContain('Opus')) },
  { name: 'the window is answered No to a question that names opus', go: ({ ask }) => ask('Use opus for the coupon field?', 'No') },
  {
    name: 'a card\'s words are edited in the box before they are sent',
    go: async ({ press, say, fills }) => {
      await press(form('Use opus for the coupon page?', 'Yes', 'No', false), 0)
      await say(`${fills.at(-1)!}\nbut not today`)
    },
  },
  {
    name: 'a closing button whose message names opus is pressed',
    go: async ({ press, say, fills }) => {
      await press('Done.', 0, { ask: 'Go on with the coupon field?', actions: [{ label: 'Stronger', message: 'Use opus for the coupon field.' }, { label: 'Wait' }] })
      expect(fills.at(-1)).toContain('Use opus for the coupon field.')
      await say(fills.at(-1)!)
      // The app's own button under the chat sends its message as the person's.
      await say('Use opus for the coupon field.')
    },
  },
]
for (const { name, go } of WORDS) {
  test(`on a Sonnet chat the PM's opus ends on sonnet where ${name}`, EN, async ($, on) => {
    const w = await made($, on, SONNET)
    await go(w)
    expect(await w.opus()).toBe('sonnet')
  })
}

test('the chat switched to Opus between two calls lets opus through', EN, async ($, on) => {
  const { opus, chat } = await made($, on, SONNET)
  expect(await opus()).toBe('sonnet')
  chat.model = 'claude-opus-5-6'
  expect(await opus()).toBe('opus')
})

test('CLAUDE_CODE_SUBAGENT_MODEL at opus on a Sonnet chat lets opus through', EN, async ($, on) => {
  const { send, records } = await made($, on, { ...SONNET, set: 'opus' })
  expect((await send({ input: { model: 'opus' } })).context).toBe(t('lean.sent'))
  expect(records().map(one => one.model)).toEqual(['opus'])
})

test('a failed QA of an agent\'s work on a cheaper model tells the PM the level of the next round, and only then', EN, async ($, on) => {
  const { send, update } = await made($, on, { ledger: [item(12, null), item(13, null), item(14, null), item(15, 'local_open')] })
  for (const [id, model] of [[12, 'haiku'], [13, 'sonnet'], [14, undefined]] as const) {
    await send({ description: `T-${id} Acme`, input: model ? { model } : {} })
    await update({ id, owner: `agent:a${id - 11}` })
  }
  const record = async (id: number, qa: object) => JSON.stringify((await update({ id, qa_by: 'agent:q1', qa_note: 'no test', ...qa })).result)
  expect(await record(12, { qa: 'fail' })).toContain(t('lean.nextRound', { code: 'T-12', model: 'haiku', next: 'sonnet' }))
  expect(await record(13, { qa: 'fail' })).toContain(t('lean.nextRound', { code: 'T-13', model: 'sonnet', next: 'opus' }))
  for (const [id, qa] of [[14, { qa: 'fail' }], [15, { qa: 'fail' }], [12, { qa: 'pass' }], [12, { note: 'x', qa_by: undefined }]] as const) expect(await record(id, qa)).not.toContain('This round of')
  // Refused to close beside it, the line is there too.
  expect(await record(12, { qa: 'fail', status: 'done' })).toContain('with model sonnet')
})

test('the level of the work is known only where every agent of every item is', () => {
  const agent = (id: string, n: number, model?: string, extra: object = {}) => ({ id, description: `T-${n} Acme`, item: n, type: 'x', isolated: true, state: 'done', startedAt: NOW, ...(model ? { model } : {}), ...extra })
  const level = (description: string, ledger: unknown[], agents: unknown[]) => writerLevel(description, ledger as never, agents as never)
  const ledger = [item(12, 'agent:a2', { formerOwners: ['agent:a1'] })]
  expect(level('T-12 QA', ledger, [agent('a1', 12, 'sonnet'), agent('a2', 12, 'haiku')])).toBe('sonnet')
  // An older record without a model, an owner no longer recorded, a session before the agent.
  expect(level('T-12 QA', ledger, [agent('a1', 12), agent('a2', 12, 'haiku')])).toBe(null)
  expect(level('T-12 QA', ledger, [agent('a2', 12, 'haiku')])).toBe(null)
  expect(level('T-12 QA', [item(12, 'agent:a2', { formerOwners: ['local_open'] })], [agent('a2', 12, 'haiku')])).toBe(null)
  // An earlier QA agent wrote nothing.
  expect(level('T-12 QA', [item(12, 'agent:a2')], [agent('a2', 12, 'haiku'), agent('q1', 12, 'opus', { description: 'T-12 QA' })])).toBe('haiku')
})

test('the board names the level an agent runs on, and says nothing of one from before', EN, async () => {
  setLang('en')
  const one = { id: 'a1', description: 'T-12 Acme', item: 12, type: 'claude', isolated: true, startedAt: NOW - 60_000, state: 'running' }
  const said = (extra: object) => boardText({ project: { name: 'Acme', path: PROJECT }, sessions: [], tracks: {}, words: {}, ledger: [], now: NOW, isIncludingDone: true, agents: [{ ...one, ...extra }] } as never).split('\n').find(line => line.startsWith('- ◆'))
  expect(said({ model: 'sonnet' })).toContain('(a1) · sonnet · ')
  expect(said({})).toContain('(a1) · ')
  expect(said({})).not.toContain('sonnet')
})

// Last: what this account lacks is kept for as long as the module is loaded.
test('a model that turned out not to be there is not asked for again; an agent that only writes of it changes nothing', EN, async ($, on) => {
  const { send, records } = await made($, on)
  const words = "There's an issue with the selected model (claude-haiku-5-5). It may not exist"
  const ended = (summary: string, result: string) => $.prompt.submit({ text: `<task-notification><task-id>zz</task-id><status>failed</status><summary>${summary}</summary>${result}</task-notification>`, origin: { kind: 'task-notification' } } as never)
  await ended('Agent finished', `<result>${words}</result>`)
  await send({ input: { model: 'haiku' } })
  await ended(`Agent failed: ${words}`, '')
  const { context } = await send({ input: { model: 'haiku' } })
  expect(records().map(one => one.model)).toEqual(['haiku', 'opus'])
  expect(context).toContain(t('lean.otherModel', { model: 'opus', asked: 'haiku' }))
  // The same with this level missing.
  await everyCase()
})

test('a level this account does not have is named as that on a main chat of no known level too', EN, async ($, on) => {
  const { send, say } = await made($, on, { main: 'acme-large' })
  await say("<task-notification><task-id>zz</task-id><status>failed</status><summary>There's an issue with the selected model (claude-haiku-5-5).</summary></task-notification>", NOTICE)
  const { context } = await send({ input: { model: 'haiku' } })
  expect(context).toContain(t('lean.otherModel', { model: 'acme-large', asked: 'haiku' }))
})

test('a level left out as missing that the agent runs on all the same is not said to be lacking', EN, async ($, on) => {
  const { send, records, say } = await made($, on)
  await say("<task-notification><task-id>zz</task-id><status>failed</status><summary>There's an issue with the selected model (claude-opus-5-6).</summary></task-notification>", NOTICE)
  const { context } = await send({ input: { model: 'opus' } })
  expect(records().map(one => one.model)).toEqual(['opus'])
  expect(context).toBe(t('lean.sent'))
  // The same with more and more of the levels missing.
  await everyCase()
  for (const level of ['sonnet', 'fable']) {
    noteMissingModels(`<task-notification>There's an issue with the selected model (claude-${level}-5).</task-notification>`)
    await everyCase()
  }
})
