import { expect, mock, test as kitTest } from 'claude-code/testing'
import type { TestBody, TestOptions } from 'claude-code/testing'
import type { On } from 'claude-code'

import { hasAlikeHandoffs, isHandoffSettled, keyFile, projectKey, startedAlikeText, withPendingHandoff, withoutStartedHandoff } from '../hooks/sessions'
import type { BoardInput } from '../hooks/sessions'
import type { PendingHandoff } from '../types'
import { setLang, t } from '../hooks/messages'
import { resetWords } from '../hooks/view'

// T-159: the board's usage and power as the PM's session reads and draws it, and power-saving mode at the PM's
// dispatches. The disk, the computer's answers and the clock are made up (Acme Storefront).
const NOW = Date.UTC(2026, 11, 1, 12)
const HOUR = 3_600_000
const PROJECT = '/work/acme-storefront'
const HOME = '/home/dev'
const DIR = `${HOME}/.claude/project-pm`
const RECORDS = `${HOME}/.claude/projects`
const OWN = `${RECORDS}/-work-acme-storefront`
const STATS = `${DIR}/usage/${keyFile(projectKey(PROJECT))}.json`
const POLL = 30_000
const ROW = 'project-pm.powerSaving'

const test = (name: string, options: TestOptions, body: TestBody) => kitTest(name, { timeoutMs: 15_000, ...options }, body)
const ZH = { options: { language: 'zh-TW' } } as const
const SAVING = { options: { language: 'zh-TW', powerSaving: true } } as const
/** Turned off by the person: with a battery the mode is on by itself where nobody chose (T-181). */
const OFF_CHOSEN = { options: { language: 'zh-TW', powerSaving: false } } as const

type World = {
  files: Map<string, string>
  /** What the computer answers each look, or null for a command that fails. */
  power: string | null
  looks: number
  reads: { path: string; offset: number; length: number }[]
  /** What reached the engine: the agents and sessions really started. */
  started: string[]
  toasts: string[]
  config: Record<string, unknown>
  /** The account's quota windows; null where the engine fails to say. */
  limits: { kind: string; percentUsed: number; resetsAt?: string }[] | null
  /** The desktop app's sessions beside the PM's: an id, a title, and when each last did something. */
  sessions?: { id: string; title: string; at?: number }[]
  isOpen: boolean
  startFails?: boolean
  /** What the app answers a start_session, where it is no start. */
  answer?: { result: string; isError?: true }
  /** What happens while a dispatch is on its way to start: it may throw. */
  during?: () => unknown
  /** The /config row as every window sees it; undefined, for an engine that does not list it. */
  row?: boolean
  /** What the mod's store holds: at the start, and as the mod leaves it. */
  store?: Record<string, unknown>
}

/** ps on Linux: one Claude process with `cpu` seconds used, on 8 cores. */
const computer = (percent: number | null, status: string, cpu = '00:01:00') =>
  `${percent === null ? '' : `supply|Battery|||${percent}|${status}\n`}cores 8\n  4312 Tue Dec  1 09:12:44 2026 ${cpu} claude\n`
const line = (id: string, usage: object, hoursAgo = 1) => `${JSON.stringify({ type: 'assistant', timestamp: new Date(NOW - hoursAgo * HOUR).toISOString(), message: { id, model: 'claude-opus-5-6', usage } })}\n`
const item = (id: number, text: string, extra: object = {}) => ({ id, text, owner: null, status: 'open', note: '', createdAt: NOW - 50 * HOUR, updatedAt: NOW - 50 * HOUR, ...extra })

function world(on: On, w: Partial<World> = {}): World {
  const made: World = { files: new Map(), power: computer(90, 'Discharging'), looks: 0, reads: [], started: [], toasts: [], config: {}, limits: [], isOpen: true, ...w }
  const ledger = [item(6, 'Fix the checkout tax rounding'), item(11, 'Festive banner on the home page', { owner: 'local_s11' })]
  made.files.set(`${DIR}/projects/${keyFile(projectKey(PROJECT))}.json`, JSON.stringify({ key: projectKey(PROJECT), name: 'Acme Storefront', path: PROJECT, pmId: 'local_pm', isDismissed: false, ledger, nextId: 12 }))
  made.files.set(`${DIR}/transcripts.json`, JSON.stringify({ rec11: 'local_s11' }))
  // The test host spells paths its own way: from the drive or the root on.
  const norm = (path: string) => path.replace(/\\/g, '/').replace(/^.*?(?=\/(?:home\/dev|work)\/)/, '')
  const bytes = (text: string) => new TextEncoder().encode(text)
  let panes = made.isOpen ? [{ id: 'project-pm', title: 'PM', isShown: true, isFocused: false, isPlaced: true }] : []
  mock.env(on, { HOME })
  // The mod's store: the test reads what is left in `store`.
  const store = made.store
  if (store) {
    on('store.get', ($, e) => ({ value: store[e.key] }) as never)
    on('store.set', ($, e) => {
      store[e.key] = e.value

      return { value: undefined } as never
    })
    on('store.delete', ($, e) => {
      delete store[e.key]

      return { value: undefined } as never
    })
  } else mock.store(on)
  on('session.start', ($, e) => ({ cwd: e.cwd }))
  on('session.cwd', () => ({ value: PROJECT }))
  on('session.id', () => ({ value: 'recpm' }))
  on('session.info', () => ({ value: { transcriptPath: `${OWN}/recpm.jsonl`, platform: 'linux' } }) as never)
  on('session.usage', () => {
    if (!made.limits) throw new Error('no usage now')

    return { value: { startedAt: NOW, context: {}, rateLimits: made.limits } } as never
  })
  on('command.register', ($, e) => ({ value: { command: e.name } }))
  on('tool.register', ($, e) => ({ value: { tool: `mcp__project-pm__${e.name}` } }))
  on('tool.list', () => ({ value: [] }))
  on('ui.open', ($, e) => {
    if (made.isOpen) panes = [{ id: e.id, title: e.title ?? e.id, isShown: true, isFocused: false, isPlaced: true }]

    return { value: { isPlaced: made.isOpen } } as never
  })
  on('ui.panes', () => ({ value: [...panes] }))
  on('ui.toast', ($, e) => {
    made.toasts.push(String((e as unknown as { text: string }).text))

    return { value: undefined } as never
  })
  on('config.set', ($, e) => {
    made.config[e.key] = e.value
    if (made.row !== undefined) made.row = e.value === true

    return { value: e.value } as never
  })
  on('config.list', () => ({ value: made.row === undefined ? [] : [{ key: ROW, label: 'Power-saving mode', kind: 'boolean', value: made.row, provider: { kind: 'plugin', name: 'project-pm' }, isLocked: false }] }) as never)
  on('process.run', ($, e) => {
    if (!e.argv.join(' ').includes('power_supply')) throw new Error('command not found')
    made.looks += 1
    if (made.power === null) throw new Error('timed out')

    return { value: { exitCode: 0, stdout: made.power, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  on('fs.exists', ($, e) => ({ value: made.files.has(norm(e.path)) || [...made.files.keys()].some(k => k.startsWith(`${norm(e.path)}/`)) }))
  on('fs.stat', ($, e) => {
    const text = made.files.get(norm(e.path))
    if (text === undefined) throw new Error(`${e.path} failed: ENOENT`)

    return { value: { kind: 'file' as const, size: bytes(text).length, mtimeMs: NOW, isLink: false, version: 1 } } as never
  })
  on('fs.read', ($, e) => {
    const path = norm(e.path)
    const text = made.files.get(path)
    if (text === undefined) throw new Error(`ENOENT ${e.path}`)
    if (e.offset === undefined && e.length === undefined) return { value: text }
    const offset = e.offset ?? 0
    const piece = bytes(text).slice(offset, offset + (e.length ?? Infinity))
    made.reads.push({ path: path.slice(RECORDS.length + 1), offset, length: piece.length })

    return { value: new TextDecoder().decode(piece) }
  })
  on('fs.write', ($, e) => {
    made.files.set(norm(e.path), e.text)

    return { value: undefined }
  })
  on('fs.list', ($, e) => {
    const dir = `${norm(e.path)}/`
    const inside = [...made.files.keys()].filter(k => k.startsWith(dir)).map(k => k.slice(dir.length))
    if (!inside.length) throw new Error(`ENOENT ${e.path}`)
    const names = [...new Set(inside.map(k => k.split('/')[0]!))]

    return {
      value: names.map(name => {
        const text = made.files.get(dir + name)

        return text === undefined ? { name, kind: 'dir' as const, size: 0, mtimeMs: 0, isLink: false } : { name, kind: 'file' as const, size: bytes(text).length, mtimeMs: NOW, isLink: false }
      }),
    }
  })
  on('mcp.call', ($, e) => {
    const text = (value: unknown) => ({ value: { content: [{ type: 'text' as const, text: JSON.stringify(value) }], isError: false } })
    if (e.tool === 'get_session') return text({ sessionId: 'local_pm', title: 'PM', cwd: PROJECT })
    if (e.tool === 'list_sessions') return text((made.sessions ?? []).map(one => ({ sessionId: one.id, title: one.title, cwd: PROJECT, isArchived: false, isRunning: false, lastActivityAt: new Date(one.at ?? (one.id.startsWith('local_new') ? NOW + HOUR : NOW - HOUR)).toISOString() })))

    return { value: { content: [{ type: 'text' as const, text: 'unknown' }], isError: true } }
  })
  on('tool.call', { tool: 'Agent' }, async ($, e) => {
    await made.during?.()
    if (made.startFails) return { deny: 'no such agent type' }
    made.started.push(String((e as unknown as { description: string }).description))

    return { result: { status: 'async_launched', isAsync: true, agentId: `a${made.started.length}` } } as never
  })
  on('tool.call', { tool: 'mcp__ccd_session__start_session' }, async ($, e) => {
    await made.during?.()
    if (made.answer) return made.answer as never
    made.started.push(String((e as unknown as { title: string }).title))

    return { result: `Started local_new${made.started.length - 1}` } as never
  })

  return made
}

const START = { cwd: PROJECT, surface: 'desktop', isInteractive: true } as const
type Engine = Parameters<TestBody>[0]
/** A read-only agent: it needs no worktree, which this disk has none of. */
const dispatch = async ($: Engine, description: string) =>
  (await $.tool.call({ tool: 'Agent', tool_use_id: `call-${description}`, description, prompt: 'Look', subagent_type: 'Explore' } as never)) as { deny?: string }
const session = async ($: Engine, title: string, prompt = 'Go') => (await $.tool.call({ tool: 'mcp__ccd_session__start_session', title, prompt } as never)) as { deny?: string }
const pane = ($: Engine, surface: 'desktop' | 'terminal' = 'desktop') =>
  $.ui.mount({ plugin: 'project-pm', surface, component: 'Pane', requestId: 'project-pm', props: { title: 'PM', isFocused: false, bodyColumns: 60, placement: 'dock', scroll: { offset: 0, bodyRows: 40 } } } as never)
type Pane = Awaited<ReturnType<typeof pane>>
/** The board on its usage page (T-179): the quota, this computer, and where the last 7 days went. */
const usagePage = async ($: Engine, surface: 'desktop' | 'terminal' = 'desktop') => {
  const ui = await pane($, surface)
  await ui.press({ key: 'tab:usage' })

  return ui
}
/** How the mode stands, by its switch on the settings page (T-179); the page that was open is shown again. */
const switchOf = async (ui: Pane, back: 'work' | 'usage' = 'usage') => {
  await ui.press({ key: 'tab:settings' })
  const label = String((await ui.find({ key: 'power:switch' }))?.props.label ?? '')
  await ui.press({ key: `tab:${back}` })

  return label
}
const [ON, OFF] = [() => t('settings.switch', { name: t('settings.power'), now: t('settings.on') }), () => t('settings.switch', { name: t('settings.power'), now: t('settings.off') })]
const words = async (ui: Pane) => (await ui.findAll({ type: 'Text' })).map(one => String(one.text)).join('\n')

/** A record for the PM, for local_s11's session, and for two agents of the PM's, one of them a QA of both items. */
function records(files: Map<string, string>) {
  files.set(`${OWN}/recpm.jsonl`, line('msg_pm', { input_tokens: 1_900 }))
  files.set(`${OWN}/recpm/subagents/agent-a1.jsonl`, line('msg_a1', { cache_read_input_tokens: 60_000, input_tokens: 1_400 }).repeat(3))
  files.set(`${OWN}/recpm/subagents/agent-a1.meta.json`, JSON.stringify({ agentType: 'general-purpose', description: 'T-06 Fix the checkout tax rounding' }))
  files.set(`${OWN}/recpm/subagents/agent-q1.jsonl`, line('msg_q1', { input_tokens: 2_000 }))
  files.set(`${OWN}/recpm/subagents/agent-q1.meta.json`, JSON.stringify({ agentType: 'general-purpose', description: 'T-06 T-11 QA' }))
  // In a worktree of the project's.
  files.set(`${RECORDS}/-work-acme-storefront--claude-worktrees-banner/rec11.jsonl`, line('msg_s11', { input_tokens: 700 }))
  // Another project's, whose name begins alike.
  files.set(`${RECORDS}/-work-acme-storefront-old/recx.jsonl`, line('msg_x', { input_tokens: 9_000_000 }))
}

for (const language of ['zh-TW', 'en'] as const) {
  test(`the PM's board shows the quota, this computer and where the last 7 days went (T-159, ${language})`, { options: { language, powerSaving: false } }, async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    const five = NOW + 2.5 * HOUR
    const seven = NOW + 50 * HOUR
    const w = world(on, {
      power: computer(47, 'Discharging'),
      limits: [{ kind: 'five_hour', percentUsed: 61.6, resetsAt: new Date(five).toISOString() }, { kind: 'seven_day', percentUsed: 38, resetsAt: new Date(seven).toISOString() }, { kind: 'spend_limit', percentUsed: 5 }],
    })
    records(w.files)
    await $.session.start(START)
    await clock.advance(2_000)
    // The second look, 29.2 s after the first: 27 s more of processor time, on 8 cores.
    w.power = computer(47, 'Discharging', '00:01:27')
    await clock.advance(POLL)
    const ui = await usagePage($)
    setLang(language)
    const text = await words(ui)
    for (const said of [t('usage.now'), t('usage.five_hour'), t('usage.seven_day'), t('usage.battery'), t('usage.cpu'), '62%', resetWords(five, NOW), '38%', resetWords(seven, NOW), '47%', t('usage.onBattery'), '12%', t('usage.byClaude'), t('usage.where'), t('usage.estimate')]) expect(text).toContain(said)
    expect(await switchOf(ui)).toBe(OFF())
    expect(text).not.toContain(t('power.heldTitle'))
    // Of 9,000 tokens' worth: T-06 its agent's 4,400 and half the QA, T-11 its session's 700 and the other half, the PM's 1,900.
    const share = async (key: string) => (await ui.findAll({ key: `share:${key}` })).map(one => String(one.text)).join(' ')
    expect(await share('item:6')).toContain('60%')
    expect(await share('item:11')).toContain('19%')
    expect(await share('pm:')).toContain('21%')
    expect(await share('other:')).toBe('')
    // Reading its context again: 3,000 of T-06's 5,400.
    expect(text).toContain(t('usage.why', { name: 'Fix the checkout tax rounding' }))
    expect(text).toContain(t('usage.whyReread', { percent: 56 }))
    // The statistics hold figures and ids alone.
    expect(w.files.get(STATS)).not.toContain('tax')
    await ui.unmount()
  })
}

test('what cannot be read is left out, never shown as 0 (T-159)', ZH, async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  const w = world(on, { power: null })
  await $.session.start(START)
  await clock.advance(2_000 + 10 * 60_000)
  // A computer that answers nothing is not asked every time.
  expect(w.looks).toBe(1)
  let ui = await usagePage($)
  setLang('zh-TW')
  // Nothing read: said, with no figure at all.
  expect(await words(ui)).toContain(t('usage.none'))
  for (const key of ['five_hour', 'seven_day', 'battery', 'cpu']) expect(await ui.find({ key: `usage:${key}` })).toBeUndefined()
  expect(await ui.find({ key: 'shares' })).toBeUndefined()
  await ui.unmount()
  // A desktop computer has no battery: the processor alone. A quota window that started over since says nothing of now.
  w.limits = [{ kind: 'five_hour', percentUsed: 80, resetsAt: new Date(NOW).toISOString() }, { kind: 'seven_day', percentUsed: 0 }]
  w.power = computer(null, '')
  await clock.advance(20 * 60_000 + POLL)
  w.power = computer(null, '', '00:01:10')
  await clock.advance(2 * 60_000 + POLL)
  ui = await usagePage($)
  const text = await words(ui)
  expect(text).toContain(t('usage.cpu'))
  expect(text).toContain(t('usage.seven_day'))
  expect(text).not.toContain('80%')
  expect(text).not.toContain(t('usage.battery'))
  await ui.unmount()
})

test('a surface that draws no picture gets its bars as text (T-159)', ZH, async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  world(on, { power: computer(50, 'Discharging') })
  await $.session.start(START)
  await clock.advance(2_000)
  const ui = await usagePage($, 'terminal')
  // Half of it full, at whatever length the page has.
  const bar = /(━+)(─+)/.exec(String((await ui.find({ key: 'usage:battery' }))?.text))
  expect(bar?.[1]?.length).toBeGreaterThan(4)
  expect(bar?.[1]?.length).toBe(bar?.[2]?.length)
  await ui.unmount()
})

test('records are read on from where they were left, and what a shorter one repeats does not count again (T-159)', ZH, async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  const w = world(on)
  records(w.files)
  const path = `${OWN}/recpm.jsonl`
  const stats = () => JSON.parse(w.files.get(STATS)!) as { read: Record<string, number>; sources: Record<string, { hours: Record<string, [number, number]> }> }
  const spent = () => Object.values(stats().sources.recpm!.hours).reduce((n, [total]) => n + total, 0)
  await $.session.start(START)
  await clock.advance(2_000)
  const size = w.files.get(path)!.length
  expect(spent()).toBe(1_900 * 4)
  expect(stats().read['-work-acme-storefront/recpm.jsonl']).toBe(size)
  // Nothing written since: nothing is read, however many rounds go by.
  w.reads.length = 0
  await clock.advance(5 * 60_000 + POLL)
  expect(w.reads).toEqual([])
  // It grows by a line and a half: only what is new is read, and the half waits for its end.
  const whole = line('msg_pm2', { input_tokens: 100 })
  const next = line('msg_首頁', { input_tokens: 10 })
  w.files.set(path, w.files.get(path)! + whole + next.slice(0, 60))
  await clock.advance(5 * 60_000 + POLL)
  expect(w.reads).toEqual([{ path: '-work-acme-storefront/recpm.jsonl', offset: size, length: whole.length + 60 }])
  expect(spent()).toBe(2_000 * 4)
  w.files.set(path, w.files.get(path)! + next.slice(60))
  await clock.advance(5 * 60_000 + POLL)
  expect(spent()).toBe(2_010 * 4)
  // Cut short and written anew, with a message it had before: from its start again.
  w.files.set(path, line('msg_pm', { input_tokens: 1_900 }) + line('msg_3', { input_tokens: 1 }))
  await clock.advance(5 * 60_000 + POLL)
  expect(spent()).toBe(2_011 * 4)
  // A resumed session's record that begins with a copy of this one's.
  w.files.set(`${OWN}/recnew.jsonl`, w.files.get(path)! + line('msg_4', { input_tokens: 5 }))
  await clock.advance(5 * 60_000 + POLL)
  expect(spent()).toBe(2_011 * 4)
  expect(Object.values(stats().sources.recnew!.hours)).toEqual([[20, 0]])
})

test('a long record is read from where the last 7 days begin, a piece at a time (T-159)', ZH, async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  const w = world(on)
  // 24 MB of an old conversation, then today's; and a line longer than one piece between two of today's.
  const old = `${JSON.stringify({ type: 'user', timestamp: new Date(NOW - 400 * HOUR).toISOString(), text: 'x'.repeat(60_000) })}\n`
  const picture = `${JSON.stringify({ type: 'user', timestamp: new Date(NOW).toISOString(), text: 'p'.repeat(9_000_000) })}\n`
  w.files.set(`${OWN}/recpm.jsonl`, old.repeat(400) + line('msg_1', { input_tokens: 100 }) + picture + line('msg_2', { input_tokens: 10 }))
  await $.session.start(START)
  await clock.advance(2_000)
  const stats = JSON.parse(w.files.get(STATS)!) as { sources: Record<string, { hours: Record<string, [number, number]> }> }
  expect(Object.values(stats.sources.recpm!.hours)).toEqual([[440, 0]])
  const pieces = w.reads.filter(one => one.length > 256 * 1024)
  expect(Math.min(...pieces.map(one => one.offset))).toBeGreaterThan(12_000_000)
  expect(Math.max(...pieces.map(one => one.length))).toBe(4 * 1024 * 1024)
})

test('with the board closed nothing is looked at or read (T-159)', OFF_CHOSEN, async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  const w = world(on, { isOpen: false, power: computer(10, 'Discharging') })
  records(w.files)
  await $.session.start(START)
  await clock.advance(20 * 60_000)
  expect(w.looks).toBe(0)
  expect(w.reads).toEqual([])
  expect(w.files.has(STATS)).toBe(false)
  // Off, the mode asks nothing at a dispatch either, and holds nothing at 10%.
  expect((await dispatch($, 'T-06 Look')).deny).toBeUndefined()
  expect((await session($, 'T-11 Banner')).deny).toBeUndefined()
  expect(w.looks).toBe(0)
  expect(w.started).toEqual(['T-06 Look', 'T-11 Banner'])
})

test('power-saving mode holds the PM\'s new agents and sessions below 50% off mains, until 75% (T-159)', SAVING, async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  const w = world(on, { isOpen: false, power: computer(50, 'Discharging') })
  await $.session.start(START)
  await clock.advance(2_000)
  setLang('zh-TW')
  const at = async (percent: number | null, status: string) => {
    w.power = percent === null ? null : computer(percent, status)
    await clock.advance(60_000)

    return (await dispatch($, `T-06 ${percent}`)).deny
  }
  expect(await at(50, 'Discharging')).toBeUndefined()
  expect(await at(49, 'Discharging')).toBe(t('power.held', { percent: 49 }))
  expect((await session($, 'T-11 Banner')).deny).toBe(t('power.held', { percent: 49 }))
  // Plugged in, it goes on being held until 75.
  expect(await at(74, 'Charging')).toBe(t('power.held', { percent: 74 }))
  expect(await at(75, 'Charging')).toBeUndefined()
  expect(w.toasts).toContain(t('power.resumed', { percent: 75 }))
  // Never held since: any charge will do, plugged in; and off mains down to 50.
  expect(await at(60, 'Discharging')).toBeUndefined()
  expect(await at(30, 'Charging')).toBeUndefined()
  expect(await at(30, 'Discharging')).toBe(t('power.held', { percent: 30 }))
  // The battery cannot be read, or there is none: never held.
  expect(await at(null, '')).toBeUndefined()
  w.power = computer(null, '')
  await clock.advance(60_000)
  expect((await dispatch($, 'T-06 no battery')).deny).toBeUndefined()
  expect(w.started).not.toContain('T-11 Banner')
  // The PM's hand-over of itself is no new work.
  expect(await at(30, 'Discharging')).toBeDefined()
  expect((await session($, 'PM', '[project-pm:handover-from local_pm] go on')).deny).toBeUndefined()
})

test('the person lets one dispatch through, and one alone; a dispatch that did not start gives the pass back (T-159)', SAVING, async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  const w = world(on, { power: computer(47, 'Discharging') })
  await $.session.start(START)
  await clock.advance(2_000)
  setLang('zh-TW')
  const ui = await pane($)
  let text = await words(ui)
  for (const key of ['power.heldTitle', 'power.heldText'] as const) expect(text).toContain(t(key))
  expect(await switchOf(ui, 'work')).toBe(ON())
  expect((await dispatch($, 'T-06 before')).deny).toBeDefined()
  await ui.press({ key: 'power:pass' })
  expect(await words(ui)).toContain(t('power.passing'))
  w.startFails = true
  expect((await dispatch($, 'T-06 fails')).deny).toBe('no such agent type')
  w.startFails = false
  // Two at once: one of them takes it.
  const both = await Promise.all([dispatch($, 'T-06 one'), dispatch($, 'T-06 two')])
  expect(both.filter(one => one.deny === undefined).length).toBe(1)
  expect(w.started.length).toBe(1)
  expect((await dispatch($, 'T-06 after')).deny).toBeDefined()
  // Above 50 again but not yet at 75: the card says so, and does not say it is below 50.
  w.power = computer(60, 'Charging')
  await clock.advance(2 * 60_000 + POLL)
  text = await words(ui)
  expect(text).toContain(t('power.heldStill'))
  expect(text).not.toContain(t('power.heldTitle'))
  // Turned off from the board: nothing is held any more.
  await ui.press({ key: 'tab:settings' })
  await ui.press({ key: 'power:switch' })
  expect(w.config).toEqual({ 'project-pm.powerSaving': false })
  expect(await switchOf(ui, 'work')).toBe(OFF())
  expect(await words(ui)).not.toContain(t('power.heldStill'))
  expect((await dispatch($, 'T-06 off')).deny).toBeUndefined()
  await ui.unmount()
})

test('/pm power turns the mode on and off, lets one through, and says how it stands (T-159)', OFF_CHOSEN, async ($, on) => {
  mock.clock(on, { now: NOW })
  const w = world(on, { isOpen: false, power: computer(20, 'Discharging') })
  await $.session.start(START)
  setLang('zh-TW')
  const say = async (args: string) => (await $.command.run({ command: 'pm', args } as never)) as { text?: string }
  expect((await say('power')).text).toBe(t('power.usage', { now: t('auto.nowOff') }))
  expect((await say('power once')).text).toBe(t('power.onceOff'))
  expect((await say('power on')).text).toBe(t('power.turnedOn'))
  expect(w.config).toEqual({ 'project-pm.powerSaving': true })
  expect((await dispatch($, 'T-06 held')).deny).toBeDefined()
  expect((await say('power once')).text).toBe(t('power.passing'))
  expect((await dispatch($, 'T-06 passes')).deny).toBeUndefined()
  expect((await say('power off')).text).toBe(t('power.turnedOff'))
  expect((await dispatch($, 'T-06 free')).deny).toBeUndefined()
})

// ── What ends a hold, and what does not use up the pass ──

/** The person's own change in the /config menu. */
const turn = ($: Engine, value: boolean) => $.config.set({ key: ROW, value, previous: !value, provider: { plugin: 'project-pm', tier: 'user' }, origin: { kind: 'composer' } } as never)
const held = async ($: Engine, description: string) => (await dispatch($, description)).deny !== undefined

test('a hold no look confirmed for more than 30 minutes is forgotten: the charge now decides (T-159)', SAVING, async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  const w = world(on, { isOpen: false, power: computer(45, 'Discharging') })
  await $.session.start(START)
  setLang('zh-TW')
  expect(await held($, 'T-06 at 45')).toBe(true)
  // Looked at again within 30 minutes, it goes on; each look counts anew.
  w.power = computer(60, 'Discharging')
  await clock.advance(30 * 60_000)
  expect(await held($, 'T-06 after 30')).toBe(true)
  await clock.advance(30 * 60_000)
  expect(await held($, 'T-06 after 30 more')).toBe(true)
  const ui = await pane($)
  expect(await words(ui)).toContain(t('power.heldStill'))
  // Charged and used again while nobody looked: 60% off mains is no reason to hold, on the board neither.
  await clock.advance(30 * 60_000 + 1)
  await ui.unmount()
  const later = await pane($)
  expect(await words(later)).not.toContain(t('power.heldStill'))
  await later.unmount()
  expect(await held($, 'T-06 after more')).toBe(false)
  // Below 50 off mains, it holds as at first; plugged in, it does not.
  w.power = computer(45, 'Discharging')
  await clock.advance(60_000)
  expect(await held($, 'T-06 at 45 again')).toBe(true)
  w.power = computer(45, 'Charging')
  await clock.advance(31 * 60_000)
  expect(await held($, 'T-06 plugged in')).toBe(false)
})

test('a hold kept by a process long gone, or without a time, holds nothing (T-159)', SAVING, async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  world(on, { isOpen: false, power: computer(60, 'Discharging'), store: { powerHold: true } })
  await $.session.start(START)
  await clock.advance(1_000)
  expect(await held($, 'T-06')).toBe(false)
})

test('turned off and on again in /config, the mode begins without the old hold (T-159)', SAVING, async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  const w = world(on, { isOpen: false, row: true, power: computer(45, 'Discharging') })
  await $.session.start(START)
  expect(await held($, 'T-06 at 45')).toBe(true)
  w.power = computer(60, 'Discharging')
  await clock.advance(60_000)
  expect(await held($, 'T-06 at 60')).toBe(true)
  await turn($, false)
  expect(await held($, 'T-06 off')).toBe(false)
  await turn($, true)
  await clock.advance(60_000)
  expect(await held($, 'T-06 on again')).toBe(false)
  // And it is on.
  w.power = computer(45, 'Discharging')
  await clock.advance(60_000)
  expect(await held($, 'T-06 at 45 again')).toBe(true)
})

for (const row of [false, undefined, true]) {
  test(`a copy of the mod loaded with the mode off clears a hold left behind, unless the row says it is on (${row}) (T-159)`, ZH, async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    const store: Record<string, unknown> = { powerHold: { at: NOW } }
    world(on, { isOpen: false, row, store })
    await $.session.start(START)
    await clock.advance(1_000)
    expect('powerHold' in store).toBe(row === true)
  })
}

test('turned off in another window, the mode holds nothing in this one, and its board says so (T-159)', SAVING, async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  const w = world(on, { row: true, power: computer(45, 'Discharging') })
  await $.session.start(START)
  await clock.advance(2_000)
  setLang('zh-TW')
  expect(await held($, 'T-06 on')).toBe(true)
  // The other window's change reaches this one by the row alone.
  w.row = false
  expect(await held($, 'T-06 off')).toBe(false)
  let ui = await pane($)
  let text = await words(ui)
  expect(await switchOf(ui)).toBe(OFF())
  expect(text).not.toContain(t('power.heldTitle'))
  await ui.unmount()
  // On again there: on here too, and without the hold there was.
  w.row = true
  w.power = computer(60, 'Discharging')
  await clock.advance(60_000)
  expect(await held($, 'T-06 on again')).toBe(false)
  // The board alone finds it out as well.
  w.row = false
  await clock.advance(POLL)
  ui = await pane($)
  expect(await switchOf(ui)).toBe(OFF())
  text = await words(ui)
  expect(text).not.toContain(t('power.heldTitle'))
  await ui.unmount()
})

test('a start_session that started nothing gives the pass back: a proposal, an error; a start uses it up (T-159)', SAVING, async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  const w = world(on, { power: computer(45, 'Discharging') })
  await $.session.start(START)
  await clock.advance(2_000)
  await $.command.run({ command: 'pm', args: 'power once' } as never)
  for (const answer of [{ result: 'Proposed as task_ab12cd34: it starts once the user starts it.' }, { result: 'Not started: only a proposal is possible.' }, { result: 'No such folder.', isError: true as const }]) {
    w.answer = answer
    expect((await session($, 'T-11 Banner')).deny).toBeUndefined()
  }
  w.answer = undefined
  expect((await session($, 'T-11 Banner')).deny).toBeUndefined()
  expect(w.started).toEqual(['T-11 Banner'])
  expect((await session($, 'T-11 once more')).deny).toBeDefined()
})

test('a battery that cannot be read once does not take the pass away; one read at 75 does (T-159)', SAVING, async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  const w = world(on, { power: computer(45, 'Discharging') })
  await $.session.start(START)
  await clock.advance(2_000 + POLL)
  await $.command.run({ command: 'pm', args: 'power once' } as never)
  const looks = w.looks
  w.power = null
  await clock.advance(2 * 60_000)
  expect(w.looks).toBe(looks + 1)
  // The next look comes as usual, and the pass is still there.
  w.power = computer(45, 'Discharging')
  await clock.advance(2 * 60_000)
  expect(await held($, 'T-06 passes')).toBe(false)
  expect(w.looks).toBe(looks + 2)
  expect(await held($, 'T-06 again')).toBe(true)
  // The hold ends by a battery that was read: the pass for it goes with it.
  await $.command.run({ command: 'pm', args: 'power once' } as never)
  w.power = computer(75, 'Charging')
  await clock.advance(2 * 60_000 + POLL)
  w.power = computer(45, 'Discharging')
  await clock.advance(2 * 60_000 + POLL)
  expect(await held($, 'T-06 new hold')).toBe(true)
})

test('another session\'s hand-over that is held stays on the board as one to start, until it is started (T-159)', SAVING, async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  const w = world(on, { isOpen: false, power: computer(45, 'Discharging') })
  await $.session.start(START)
  await clock.advance(2_000)
  setLang('zh-TW')
  const title = 'T-11 首頁節慶橫幅'
  const start = () => session($, title, '交接：先讀 /notes/t11-handover.md，再做剩下的橫幅。')
  const board = async () => String(((await $.tool.call({ tool: 'mcp__project-pm__board' } as never)) as { result?: unknown }).result)
  const { deny } = await start()
  expect(deny).toBeDefined()
  expect(await board()).toContain(t('board.attention.handoffPending', { title }))
  expect(deny).toBe(t('power.held', { percent: 45 }) + t('power.heldHandover'))
  // Any other new session is not one to start again by itself.
  expect((await session($, 'T-06 稅額')).deny).toBe(t('power.held', { percent: 45 }))
  expect(await board()).not.toContain(t('board.attention.handoffPending', { title: 'T-06 稅額' }))
  // The battery is back: it is still there for the PM, and leaves once it started.
  w.power = computer(80, 'Charging')
  await clock.advance(60_000)
  expect(await board()).toContain(t('board.attention.handoffPending', { title }))
  expect((await start()).deny).toBeUndefined()
  expect(w.started).toEqual([title])
  expect(await board()).not.toContain(t('board.attention.handoffPending', { title }))
})

// ── What a second look at it found: the clock, the pass, and the hand-overs to start ──

/** A clock the test can also set back, as a computer's may be: `shift` ms are added to what it says. */
function shiftedClock(on: On) {
  const state = { shift: 0 }
  const wrapped = ((name: string, hook: (...args: unknown[]) => unknown, ...rest: unknown[]) =>
    (on as unknown as (...args: unknown[]) => unknown)(
      name,
      name === 'clock.now'
        ? async (...args: unknown[]) => {
            const said = (await hook(...args)) as { value: number }

            return { ...said, value: said.value + state.shift }
          }
        : hook,
      ...rest,
    )) as unknown as On

  return { clock: mock.clock(wrapped, { now: NOW }), state }
}

for (const back of [10 * 60_000, 3 * HOUR]) {
  test(`the clock set back ${back / 60_000} minutes: the battery is read anew at a dispatch, and by the board (T-159)`, SAVING, async ($, on) => {
    const { clock, state } = shiftedClock(on)
    const w = world(on, { power: computer(45, 'Discharging') })
    await $.session.start(START)
    await clock.advance(2_000)
    expect(await held($, 'T-06 at 45')).toBe(true)
    const looks = w.looks
    state.shift = -back
    w.power = computer(100, 'Charging')
    // The board's next round looks, and goes on from there.
    await clock.advance(POLL)
    expect(w.looks).toBe(looks + 1)
    const ui = await usagePage($)
    expect(await words(ui)).toContain('100%')
    await ui.unmount()
    await clock.advance(5 * 60_000)
    expect(w.looks).toBeGreaterThan(looks + 2)
    expect(await held($, 'T-06 at 100')).toBe(false)
  })

  test(`the clock set back ${back / 60_000} minutes with the board closed: no dispatch goes by the old charge (T-159)`, SAVING, async ($, on) => {
    const { clock, state } = shiftedClock(on)
    const w = world(on, { isOpen: false, power: computer(45, 'Discharging') })
    await $.session.start(START)
    expect(await held($, 'T-06 at 45')).toBe(true)
    state.shift = -back
    w.power = computer(100, 'Charging')
    await clock.advance(60_000)
    expect(await held($, 'T-06 at 100')).toBe(false)
    // Read a moment ago by the clock as it is now, it is not read again.
    const looks = w.looks
    expect(await held($, 'T-06 at once')).toBe(false)
    expect(w.looks).toBe(looks)
    // A hold from a time that has not come yet says nothing of now.
    w.power = computer(45, 'Discharging')
    await clock.advance(60_000)
    expect(await held($, 'T-06 at 45 again')).toBe(true)
    state.shift -= back
    w.power = computer(60, 'Discharging')
    await clock.advance(60_000)
    expect(await held($, 'T-06 at 60')).toBe(false)
  })
}

test('the clock set back, the records are read on as well (T-159)', ZH, async ($, on) => {
  const { clock, state } = shiftedClock(on)
  const w = world(on)
  records(w.files)
  await $.session.start(START)
  await clock.advance(2_000)
  state.shift = -3 * HOUR
  w.reads.length = 0
  w.files.set(`${OWN}/recpm.jsonl`, w.files.get(`${OWN}/recpm.jsonl`)! + line('msg_pm2', { input_tokens: 100 }))
  await clock.advance(POLL)
  expect(w.reads.length).toBe(1)
})

test('a pass goes with the hold it was given for: a new hold hours later is held (T-159)', SAVING, async ($, on) => {
  const { clock, state } = shiftedClock(on)
  const w = world(on, { isOpen: false, power: computer(45, 'Discharging') })
  await $.session.start(START)
  expect(await held($, 'T-06 at 45')).toBe(true)
  await $.command.run({ command: 'pm', args: 'power once' } as never)
  state.shift += 20 * HOUR
  expect(await held($, 'T-06 the next day')).toBe(true)
  // Given for this hold, it passes, also where the PM takes a while and the hold goes on.
  await $.command.run({ command: 'pm', args: 'power once' } as never)
  w.power = computer(60, 'Charging')
  await clock.advance(20 * 60_000)
  expect(await held($, 'T-06 passes')).toBe(false)
  expect(await held($, 'T-06 again')).toBe(true)
  // Given before anything was held, it does not wait for a hold for ever either.
  w.power = null
  await $.command.run({ command: 'pm', args: 'power off' } as never)
  await $.command.run({ command: 'pm', args: 'power on' } as never)
  await $.command.run({ command: 'pm', args: 'power once' } as never)
  w.power = computer(45, 'Discharging')
  state.shift += 20 * HOUR
  expect(await held($, 'T-06 much later')).toBe(true)
})

test('a pass is good for 30 minutes from when it was given, also where its hold was forgotten meanwhile (T-159)', SAVING, async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  const w = world(on, { isOpen: false, power: computer(45, 'Discharging') })
  const once = () => $.command.run({ command: 'pm', args: 'power once' } as never)
  await $.session.start(START)
  expect(await held($, 'T-06 at 0')).toBe(true)
  await clock.advance(20 * 60_000)
  await once()
  await clock.advance(11 * 60_000)
  expect(await held($, 'T-06 at 31')).toBe(false)
  // One dispatch alone, as ever.
  expect(await held($, 'T-06 again at 31')).toBe(true)
  // Nobody looked for longer than that after it was given: it is over.
  await clock.advance(20 * 60_000)
  await once()
  await clock.advance(30 * 60_000 + 1)
  expect(await held($, 'T-06 too late')).toBe(true)
  // The battery was back at 75% within the 30 minutes: that hold is over, and its pass with it.
  await once()
  w.power = computer(75, 'Charging')
  await clock.advance(5 * 60_000)
  expect(await held($, 'T-06 at 75%')).toBe(false)
  w.power = computer(45, 'Discharging')
  await clock.advance(5 * 60_000)
  expect(await held($, 'T-06 low again')).toBe(true)
  // So does turning the mode off.
  await once()
  await $.command.run({ command: 'pm', args: 'power off' } as never)
  await $.command.run({ command: 'pm', args: 'power on' } as never)
  expect(await held($, 'T-06 on again')).toBe(true)
})

test('a pass is not given back once the mode was turned off, or the hold is over (T-159)', SAVING, async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  const w = world(on, { isOpen: false, row: true, power: computer(45, 'Discharging') })
  await $.session.start(START)
  const refused = { result: 'Not started: only a proposal is possible.' }
  expect(await held($, 'T-06 at 45')).toBe(true)
  // Turned off in another window while it was starting, and on again later.
  await $.command.run({ command: 'pm', args: 'power once' } as never)
  w.answer = refused
  w.during = () => {
    w.row = false
  }
  expect((await session($, 'T-11 Banner')).deny).toBeUndefined()
  w.during = undefined
  w.row = true
  expect((await session($, 'T-11 on again')).deny).toBeDefined()
  // The battery came back while it was starting, and is low again a while later.
  await $.command.run({ command: 'pm', args: 'power once' } as never)
  w.during = async () => {
    w.power = computer(80, 'Charging')
    await clock.advance(60_000)
    w.during = undefined
    await dispatch($, 'T-06 at 80')
  }
  expect((await session($, 'T-11 Banner')).deny).toBeUndefined()
  w.power = computer(45, 'Discharging')
  await clock.advance(60_000)
  expect((await session($, 'T-11 low again')).deny).toBeDefined()
})

for (const tool of ['Agent', 'start_session'] as const) {
  test(`a dispatch that throws gives the pass back, and throws on (${tool}) (T-159)`, SAVING, async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    const w = world(on, { isOpen: false, power: computer(45, 'Discharging') })
    const start = async (name: string) => (tool === 'Agent' ? await dispatch($, name) : await session($, name))
    await $.session.start(START)
    await clock.advance(1_000)
    expect((await start('T-06 held')).deny).toBeDefined()
    await $.command.run({ command: 'pm', args: 'power once' } as never)
    w.during = () => {
      throw new Error('the app went away')
    }
    let thrown: unknown = null
    await start('T-06 throws').catch(err => {
      thrown = err
    })
    expect(thrown).not.toBeNull()
    w.during = undefined
    expect((await start('T-06 passes')).deny).toBeUndefined()
    expect(w.started).toEqual(['T-06 passes'])
    expect((await start('T-06 again')).deny).toBeDefined()
  })
}

test('the battery is said to be back only where it is (T-159)', SAVING, async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  const w = world(on, { isOpen: false, power: computer(45, 'Discharging') })
  await $.session.start(START)
  setLang('zh-TW')
  expect(await held($, 'T-06 at 45')).toBe(true)
  // The hold was forgotten: 60% is no return to 75.
  w.power = computer(60, 'Discharging')
  await clock.advance(31 * 60_000)
  expect(await held($, 'T-06 at 60')).toBe(false)
  expect(w.toasts.filter(text => text.includes('60%'))).toEqual([])
  w.power = computer(80, 'Charging')
  await clock.advance(60_000)
  expect(await held($, 'T-06 at 80')).toBe(false)
  expect(w.toasts.filter(text => text.includes('80%'))).toEqual([])
})

test('the quota that cannot be read does not keep the board from seeing the mode turned off (T-159)', SAVING, async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  const w = world(on, { row: true, power: computer(45, 'Discharging') })
  await $.session.start(START)
  await clock.advance(2_000 + POLL)
  setLang('zh-TW')
  w.limits = null
  w.row = false
  await clock.advance(POLL)
  const ui = await pane($)
  const text = await words(ui)
  expect(await switchOf(ui)).toBe(OFF())
  expect(text).not.toContain(t('power.heldTitle'))
  await ui.unmount()
})

test('a hand-over started in its very words is its own, wherever it now seems to come from; where only that tells two apart, both are listed (T-159)', ZH, () => {
  const brief = { title: '第二輪', prompt: '交接：先讀 HANDOFF.md 再繼續。' }
  const [a, b] = [{ ...brief, at: 1, from: 'local_a' }, { ...brief, at: 2, from: 'local_b' }]
  expect(withoutStartedHandoff([a], { ...brief, from: 'local_b' }, 'local_new0')).toEqual([])
  const both = withPendingHandoff([a], b)
  expect(both).toEqual([a, b])
  // The new session, and the one it takes over from, are not taken for the other's (isHandoffSettled).
  expect(withoutStartedHandoff(both, { ...brief, from: 'local_b' }, 'local_new0')).toEqual([{ ...a, others: ['local_new0'], sources: ['local_b'] }])
  // One that may be either of two, and says more than they do, is listed too: neither gives way to it.
  const more = { title: '第二輪', prompt: '交接：先讀 HANDOFF.md，再把手機版的倒數和關閉按鈕做完。', at: 3 }
  expect(withPendingHandoff(both, more)).toEqual([a, b, more])
  expect(withPendingHandoff(withPendingHandoff(both, more), { ...more, at: 4 })).toEqual([a, b, { ...more, at: 4 }])
})

type Kept = PendingHandoff
const pendingOf = (w: World) => ((JSON.parse(w.files.get(`${DIR}/sessions/local_pm.json`) ?? '{}') as { pendingHandoffs?: Kept[] }).pendingHandoffs ?? [])
const [FROM_A, FROM_B] = ['[project-pm:handover-from local_a]', '[project-pm:handover-from local_b]']
const REST = '再做剩下的橫幅：手機版的倒數、關閉按鈕、和活動結束後自動下架。'.repeat(30)
const BRIEF = { title: 'T-11 首頁節慶橫幅', prompt: `交接：先讀 C:/acme/notes/t11-handover.md，${REST}` }

// Held by the battery; refused by the app because a turn another session's message started asked for it (T-60); or
// refused because the account's quota is used up.
for (const why of ['the battery', 'the app', 'the quota'] as const) {
  const refuse = (w: World) => {
    if (why === 'the battery') w.power = computer(45, 'Discharging')
    else if (why === 'the quota') w.answer = { result: "You've hit your session limit · resets 3pm", isError: true }
    else w.answer = { result: 'Not started: only a proposal is possible.', isError: true }
  }
  const allow = async (w: World, clock: { advance: (ms: number) => Promise<void> }) => {
    w.power = computer(90, 'Charging')
    w.answer = undefined
    await clock.advance(60_000)
  }

  test(`a hand-over tried again in the same words, or cut short, is listed once; in other words, it is listed too (refused by ${why}) (T-159)`, SAVING, async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    const w = world(on, { isOpen: false })
    await $.session.start(START)
    await clock.advance(1_000)
    refuse(w)
    // As it was, on other lines, and as the PM is shown it: cut at 600 characters.
    for (const prompt of [`${BRIEF.prompt.slice(0, 599)}…`, BRIEF.prompt, ` ${BRIEF.prompt.replace(' ', '\n\n ')}\n`, `${BRIEF.prompt.slice(0, 599)}...`]) {
      await session($, BRIEF.title, prompt)
      expect(pendingOf(w).length).toBe(1)
    }
    expect(pendingOf(w)[0]!.prompt).toBe(BRIEF.prompt)
    const other = '交接：讀 notes/t11-handover.md 後繼續。'
    await session($, BRIEF.title, other)
    expect(pendingOf(w).map(one => one.prompt)).toEqual([BRIEF.prompt, other])
    // Started in its words, it goes; the other stays, and notes the session.
    await allow(w, clock)
    await session($, BRIEF.title, BRIEF.prompt)
    expect(w.started).toEqual([BRIEF.title])
    expect(pendingOf(w).map(one => [one.prompt, one.others])).toEqual([[other, ['local_new0']]])
  })

  test(`hand-overs of other notes or another session stay apart, though named alike, until each is started (refused by ${why}) (T-159)`, SAVING, async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    const w = world(on, { isOpen: false, sessions: [{ id: 'local_a', title: '橫幅 A' }, { id: 'local_b', title: '橫幅 B' }] })
    await $.session.start(START)
    await clock.advance(1_000)
    refuse(w)
    const title = '橫幅第二輪'
    const briefs: [title: string, prompt: string][] = [
      // Other notes, of the same title.
      [title, '交接：先讀 C:/acme/notes/banner-1.md 再繼續。'],
      [title, '交接：先讀 C:/acme/notes/banner-2.md 再繼續。'],
      // Another session's, of the same title, each named in its brief.
      ['結帳第二輪', '交接自 local_a：把剩下的做完。'],
      ['結帳第二輪', '交接自 local_b：把剩下的做完。'],
      // The same words and the same project rules, of another title.
      ['T-06 稅額', '交接：先讀 CLAUDE.md，再把剩下的做完。'],
      ['T-07 優惠券', '交接：先讀 CLAUDE.md，再把剩下的做完。'],
      // One set of notes for two work items.
      ['T-08 發票', '交接：先讀 C:/acme/notes/split.md。'],
      ['T-09 報表', '交接：先讀 C:/acme/notes/split.md。'],
    ]
    const prompts = () => pendingOf(w).map(one => `${one.title}|${one.prompt}`).sort()
    const all = briefs.map(one => one.join('|')).sort()
    for (const [name, prompt] of briefs) await session($, name, prompt)
    expect(prompts()).toEqual(all)
    // Tried again, there are no more of them, and no fewer.
    for (const [name, prompt] of briefs) await session($, name, prompt)
    expect(prompts()).toEqual(all)
    // One that may be either of two takes the place of neither, and goes as it came.
    await session($, title, '交接：讀 banner-1.md 和 banner-2.md。')
    expect(prompts()).toEqual([...all, `${title}|交接：讀 banner-1.md 和 banner-2.md。`].sort())
    await allow(w, clock)
    await session($, title, '交接：讀 banner-1.md 和 banner-2.md。')
    expect(prompts()).toEqual(all)
    // Each start takes its own off the list alone; the new session, listed and at work since, does not settle the other.
    for (const [i, [name, prompt]] of briefs.entries()) {
      await session($, name, prompt)
      w.sessions = [...w.sessions!, { id: `local_new${i + 1}`, title: name }]
      await clock.advance(POLL + 1_000)
      const left = briefs.slice(i + 1)
      expect(prompts()).toEqual(left.map(one => one.join('|')).sort())
      const board = String(((await $.tool.call({ tool: 'mcp__project-pm__board' } as never)) as { result?: unknown }).result)
      for (const [other] of left) expect(board).toContain(t('board.attention.handoffPending', { title: other }))
    }
  })

  /** The hand-overs left to start after `refused` could not be and `started` then was, each a title and a brief. */
  const leftAfter = async ($: Engine, on: On, refused: [string, string][], started: [string, string][], sessions: World['sessions'] = []) => {
    const clock = mock.clock(on, { now: NOW })
    const w = world(on, { isOpen: false, sessions })
    const list = () => pendingOf(w).map(one => `${one.title}|${one.prompt}`)
    await $.session.start(START)
    await clock.advance(1_000)
    refuse(w)
    for (const [title, prompt] of refused) await session($, title, prompt)
    const held = list()
    await allow(w, clock)
    for (const [title, prompt] of started) await session($, title, prompt)
    expect(w.started).toEqual(started.map(one => one[0]))

    return { held, left: list(), rows: pendingOf(w) }
  }
  const lines = (briefs: [string, string][]) => briefs.map(one => one.join('|'))

  const two: Record<string, [string, string][]> = {
    'one item in two sessions': [['T-20 前端', '交接：讀 C:/n/t20.md，做前端。'], ['T-20 後端', '交接：讀 C:/n/t20.md，做後端。']],
    'notes of one name': [['搜尋接手', '交接：先讀 HANDOFF.md，把搜尋的篩選做完。'], ['結帳接手', '交接：先讀 HANDOFF.md，把結帳的稅額做完。']],
    'the same words, of two items': [['T-06 稅額', '交接：先讀 HANDOFF.md 再繼續。'], ['T-07 優惠券', '交接：先讀 HANDOFF.md 再繼續。']],
  }
  for (const [what, briefs] of Object.entries(two)) {
    test(`hand-overs of two titles are two, and starting one leaves the other: ${what} (refused by ${why}) (T-159)`, SAVING, async ($, on) => {
      const { held, left } = await leftAfter($, on, briefs, [briefs[1]!])
      expect(held).toEqual(lines(briefs))
      expect(left).toEqual(lines([briefs[0]!]))
    })
  }

  const shared: Record<string, [string, string][]> = {
    zh: [['第二輪', '交接：讀 notes/a.md，規格 docs/spec.md，做前端。'], ['第二輪', '交接：讀 notes/b.md，規格 docs/spec.md，做後端。']],
    en: [['Round 2', 'Hand-over: follow docs/plan.md, notes in notes/checkout.md.'], ['Round 2', 'Hand-over: follow docs/plan.md, notes in notes/search.md.']],
    'items in common': [['第二輪', '交接 T-01，之後接 T-90。'], ['第二輪', '交接 T-02，之後接 T-90。']],
    // Nothing but the words tells them apart, the first shorter.
    'no file, zh': [['第二輪', '交接：做前端'], ['第二輪', '交接：做後端的匯出和報表']],
    'no file, en': [['Round 2', 'Hand-over: do the front end'], ['Round 2', 'Hand-over: do the exports and the reports of the back end']],
    'no file, one item, zh': [['T-11 第二輪', '交接：做前端'], ['T-11 第二輪', '交接：做 T-11 後端的匯出和報表']],
    'no file, one item, en': [['T-11 round 2', 'Hand-over: do the front end'], ['T-11 round 2', 'Hand-over: do the exports and the reports of T-11']],
    'a file in the longer one alone': [['第二輪', '交接：做前端'], ['第二輪', '交接：讀 notes/b.md，做後端的匯出和報表']],
    // Two files that differ in a folder's name alone.
    'folders in Chinese': [['第二輪', '交接：讀 前端/notes/handoff.md，做購物車。'], ['第二輪', '交接：讀 後端/notes/handoff.md，做匯出和報表。']],
    'folders in Chinese, no space before': [['第二輪', '交接：先讀第1輪/notes/h.md，做購物車。'], ['第二輪', '交接：先讀第2輪/notes/h.md，做匯出和報表。']],
    'file names that begin in Chinese': [['第二輪', '交接：讀 前端handoff.md，做購物車。'], ['第二輪', '交接：讀 後端handoff.md，做匯出和報表。']],
    'folders with a space': [['第二輪', '交接：讀 `/Users/dev/Front End/handoff.md`，做購物車。'], ['第二輪', '交接：讀 `/Users/dev/Back End/handoff.md`，做匯出和報表。']],
    'folders in brackets': [['第二輪', '交接：讀 app/(shop)/notes/a.md，做購物車。'], ['第二輪', '交接：讀 app/(admin)/notes/a.md，做匯出和報表。']],
    'one file, more said of it': [['第二輪', '交接：讀 notes/a.md，做前端。'], ['第二輪', '交接：讀 notes/a.md，做後端的匯出和報表。']],
  }
  for (const [what, briefs] of Object.entries(shared)) {
    test(`hand-overs of one title in two briefs are two (${what}, refused by ${why}) (T-159)`, SAVING, async ($, on) => {
      const { held, left } = await leftAfter($, on, briefs, [briefs[1]!])
      expect(held).toEqual(lines(briefs))
      expect(left).toEqual(lines([briefs[0]!]))
    })

    test(`one of them started without having been held leaves the other (${what}, refused by ${why}) (T-159)`, SAVING, async ($, on) => {
      expect((await leftAfter($, on, [briefs[0]!], [briefs[1]!])).left).toEqual(lines([briefs[0]!]))
    })
  }

  test(`a list of the work left is not lost to a retry that names a file, nor the file to the list (refused by ${why}) (T-159)`, SAVING, async ($, on) => {
    const briefs: [string, string][] = [['首頁橫幅', `交接：${REST}`], ['首頁橫幅', '交接：規格見 docs/spec.md，繼續做完。'], ['結帳', '交接：規格見 docs/tax.md，繼續做完。'], ['結帳', `交接：把稅額做完。${REST}`]]
    expect((await leftAfter($, on, briefs, [])).held).toEqual(lines(briefs))
  })

  const reworded: Record<string, [was: string, now: string]> = {
    'other documents beside the notes': [`${FROM_A} 交接：讀 C:/n/t11.md，規格 docs/a.md。`, `${FROM_A} 交接：讀 C:/n/t11.md，驗收 docs/b.md。`],
    'no notes named': [`${FROM_A} 交接：先讀 notes/t11.md 再繼續。`, `交接：把橫幅做完。${FROM_A}`],
  }
  for (const [what, [was, now]] of Object.entries(reworded)) {
    test(`a hand-over started in other words, both marked as from one session, is not left to start again: ${what} (refused by ${why}) (T-159)`, SAVING, async ($, on) => {
      const { held, left } = await leftAfter($, on, [['首頁橫幅', was], ['首頁橫幅', was]], [['首頁橫幅', now]], [{ id: 'local_a', title: '橫幅 A' }])
      expect(held).toEqual([`首頁橫幅|${was}`])
      expect(left).toEqual([])
    })
  }

  test(`started in other words, with nothing to say where they come from, hand-overs stay and note the session (refused by ${why}) (T-159)`, SAVING, async ($, on) => {
    const briefs: [string, string][] = [['第二輪', '交接：讀 notes/a.md。'], ['第二輪', '交接：讀 notes/b.md。'], ['首頁橫幅', '交接：讀 C:/n/t11.md 再繼續。']]
    const { held, left, rows } = await leftAfter($, on, briefs, [['第二輪', '交接：接著把 notes/b.md 的做完。'], ['首頁橫幅', '交接：讀 C:/n/t11.md，驗收 docs/b.md。']])
    expect(held).toEqual(lines(briefs))
    expect(left).toEqual(lines(briefs))
    expect(rows.map(one => one.others)).toEqual([['local_new0'], ['local_new0'], ['local_new1']])
  })

  test(`of two hand-overs of one title and one session, one started in other words takes neither (refused by ${why}) (T-159)`, SAVING, async ($, on) => {
    const briefs: [string, string][] = [['第二輪', `${FROM_A} 交接：做前端`], ['第二輪', `${FROM_A} 交接：做後端的匯出和報表`]]
    const { held, left, rows } = await leftAfter($, on, briefs, [['第二輪', `${FROM_A} 交接：做後端的匯出和報表，然後回報`]], [{ id: 'local_a', title: '橫幅 A' }])
    expect(held).toEqual(lines(briefs))
    expect(left).toEqual(lines(briefs))
    expect(rows.map(one => one.others)).toEqual([['local_new0'], ['local_new0']])
  })

  test(`started under another title, a hand-over from the same session stays and notes the session (refused by ${why}) (T-159)`, SAVING, async ($, on) => {
    const was: [string, string] = ['T-11 橫幅', '交接自 local_a：讀 C:/n/t11.md。']
    const { left, rows } = await leftAfter($, on, [was], [['T-11 橫幅第二輪', '交接自 local_a：讀 C:/n/t11.md，接著做。']], [{ id: 'local_a', title: '橫幅 A' }])
    expect(left).toEqual(lines([was]))
    expect(rows[0]!.others).toEqual(['local_new0'])
  })

  test(`a brief in other words takes the place of none, fuller or not (refused by ${why}) (T-159)`, SAVING, async ($, on) => {
    const briefs: [string, string][] = [['首頁橫幅', `交接：讀 C:/n/t11.md，${REST}`], ['首頁橫幅', '交接：讀 C:/n/t11.md 後繼續。'], ['匯出', '交接：把 export.md 做完。'], ['匯出', '交接：讀 C:/n/export.md，再把剩下的格式做完。']]
    expect((await leftAfter($, on, briefs, [])).held).toEqual(lines(briefs))
  })

  test(`of two hand-overs of one title from two sessions, the one started leaves alone (refused by ${why}) (T-159)`, SAVING, async ($, on) => {
    const briefs: [string, string][] = [['第二輪', `${FROM_A} 交接：把剩下的做完。`], ['第二輪', `${FROM_B} 交接：把剩下的做完。`]]
    const { held, left } = await leftAfter($, on, briefs, [['第二輪', `${FROM_B} 請接著做這份交接。`]], [{ id: 'local_a', title: '橫幅 A' }, { id: 'local_b', title: '橫幅 B' }])
    expect(held).toEqual(lines(briefs))
    expect(left).toEqual(lines([briefs[0]!]))
  })

  test(`starting a hand-over that was never held leaves one of its title with other notes (refused by ${why}) (T-159)`, SAVING, async ($, on) => {
    const held: [string, string] = ['第二輪', '交接：讀 notes/a.md。']
    expect((await leftAfter($, on, [held], [['第二輪', '交接：讀 notes/b.md。']])).left).toEqual(lines([held]))
  })

  test(`the session a hand-over comes from wrote new notes: started with those, it goes only where both briefs are marked as from it (refused by ${why}) (T-159)`, SAVING, async ($, on) => {
    const briefs: [string, string][] = [['第二輪', `${FROM_A} 交接：讀 notes/a.md。`], ['結帳', '交接自 local_a：讀 notes/a.md。'], ['匯出', `${FROM_A} 交接：讀 notes/export.md。`]]
    const now: [string, string][] = [['第二輪', `${FROM_A} 交接：讀 notes/a-new.md。`], ['結帳', '交接自 local_a：讀 notes/a-new.md。'], ['匯出', '交接自 local_a：讀 notes/export-new.md。']]
    expect((await leftAfter($, on, briefs, now, [{ id: 'local_a', title: '橫幅 A' }])).left).toEqual(lines(briefs.slice(1)))
  })
}

for (const language of ['zh-TW', 'en'] as const) {
  test(`the PM is told which hand-overs to start may be one, or started already (T-159, ${language})`, { options: { language, powerSaving: true } }, async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    const w = world(on, { isOpen: false, power: computer(45, 'Discharging') })
    on('prompt.compose', () => ({ sections: [] }))
    on('prompt.submit', ($, e) => ({ text: e.text }))
    await $.session.start(START)
    await clock.advance(1_000)
    await $.prompt.submit({ text: 'Go on' } as never)
    setLang(language)
    const told = async () =>
      (await $.prompt.compose({ model: 'claude-opus-5-5', promptModel: 'claude-opus-5-5', surfaces: ['desktop'], tools: [], outputStyle: null, traits: [] } as never)).sections.find(one => one.id === 'project-pm:pending-handoffs')?.text ?? ''
    const board = async () => String(((await $.tool.call({ tool: 'mcp__project-pm__board' } as never)) as { result?: unknown }).result)
    const brief = (name: string) => `交接 (hand-over): notes/${name}.md, docs/spec.md`
    await session($, '第二輪', brief('a'))
    await session($, 'T-09', brief('c'))
    expect(await told()).not.toContain(t('context.pendingAlike'))
    await session($, '第二輪', brief('b'))
    // Two of one title: compare first. Nothing was started yet.
    expect(await told()).toContain(t('context.pendingAlike'))
    expect(await told()).not.toContain('local_new')
    w.power = computer(90, 'Charging')
    await clock.advance(60_000)
    await session($, '第二輪', brief('b'))
    // One is left, and the PM is told what was started under its title; the other hand-over has nothing to say.
    const started = t('context.pendingStarted', { ids: 'local_new0' })
    const rows = (await told()).split('\n').filter(one => one.startsWith('- '))
    expect(rows.length).toBe(2)
    expect(rows.find(one => one.includes('notes/a.md'))).toContain(started)
    expect(rows.find(one => one.includes('notes/c.md'))).not.toContain(started)
    expect(await told()).not.toContain(t('context.pendingAlike'))
    expect((await board()).split('\n').find(one => one.includes(t('board.attention.handoffPending', { title: '第二輪' })))).toContain(started)
  })
}

/** A PM's session on the board, as isHandoffSettled is asked of it. */
const boardOf = (held: Kept[], list: { id: string; title: string; at: number }[]): BoardInput => ({
  project: { name: 'Acme Storefront', path: PROJECT },
  sessions: list.map(one => ({ id: one.id, title: one.title, cwd: PROJECT, isRunning: false, lastActivityAt: new Date(one.at).toISOString(), isPinned: false, hasOpenPr: false })),
  tracks: { local_pm: { id: 'local_pm', title: 'PM', pendingHandoffs: held } as never },
  words: {},
  ledger: [],
  now: NOW,
  isIncludingDone: false,
  pmId: 'local_pm',
})

test('a session of its title there before a hand-over was held does not settle it, whether the app lists it yet or not (T-159)', ZH, async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  const w = world(on, { isOpen: false, sessions: [{ id: 'local_new_old', title: '結帳' }] })
  await $.session.start(START)
  await clock.advance(1_000)
  // Started a moment ago: the app's list, read every so often, does not have it.
  await session($, '第二輪', '交接：做前端')
  w.answer = { result: 'Not started: only a proposal is possible.', isError: true }
  await session($, '第二輪', '交接自 local_b：做後端')
  await session($, '結帳', '交接：把稅額做完')
  w.sessions = [...w.sessions!, { id: 'local_new0', title: '第二輪' }]
  await clock.advance(POLL + 1_000)
  expect(pendingOf(w).map(one => one.title)).toEqual(['第二輪', '結帳'])
  // Their own, started from the proposal by the person: settled.
  w.sessions = [...w.sessions!, { id: 'local_new7', title: '第二輪' }, { id: 'local_new8', title: '結帳' }]
  await clock.advance(POLL + 1_000)
  expect(pendingOf(w)).toEqual([])
})

test('with two hand-overs of one title held, a session the person started of it settles neither, and both note it (T-159)', ZH, async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  const w = world(on, { isOpen: false, sessions: [], answer: { result: 'Not started: only a proposal is possible.', isError: true } })
  await $.session.start(START)
  await clock.advance(1_000)
  const [a, b] = ['交接：做前端', '交接：做後端']
  for (const prompt of [a, b]) await session($, '第二輪', prompt)
  w.sessions = [{ id: 'local_new9', title: '第二輪' }]
  await clock.advance(POLL + 1_000)
  expect(pendingOf(w).map(one => [one.prompt, one.others])).toEqual([[a, ['local_new9']], [b, ['local_new9']]])
  setLang('zh-TW')
  const board = String(((await $.tool.call({ tool: 'mcp__project-pm__board' } as never)) as { result?: unknown }).result)
  expect(board.split(t('context.pendingStarted', { ids: 'local_new9' })).length).toBe(3)
  // The other started by the PM: the one left is still not taken for the session it notes.
  w.answer = undefined
  await session($, '第二輪', b)
  await clock.advance(POLL + 1_000)
  expect(pendingOf(w).map(one => [one.prompt, one.others])).toEqual([[a, ['local_new9', 'local_new0']]])
})

/** A PM's session at work, the app refusing to start anything until told otherwise. */
const NOT_STARTED = { result: 'Not started: only a proposal is possible.', isError: true } as const
const atWork = async ($: Engine, on: On, w: Partial<World>) => {
  const clock = mock.clock(on, { now: NOW })
  const made = world(on, { isOpen: false, ...w })
  await $.session.start(START)
  await clock.advance(1_000)

  return { clock, w: made, rows: () => pendingOf(made).map(one => [one.prompt, one.others]) }
}
/** What an app that names no session says of one it started. */
const NO_ID = { result: 'Started in the cloud.' } as const

test('a source guessed from the title takes no other hand-over off the list: the first one\'s session is listed (T-159)', ZH, async ($, on) => {
  const { clock, w, rows } = await atWork($, on, { sessions: [] })
  await session($, '第二輪', '交接：做前端')
  w.sessions = [{ id: 'local_new0', title: '第二輪' }]
  await clock.advance(POLL + 1_000)
  w.answer = NOT_STARTED
  await session($, '第二輪', '交接：做後端')
  w.answer = undefined
  // Never held.
  await session($, '第二輪', '交接：做報表')
  expect(rows()).toEqual([['交接：做後端', ['local_new1']]])
  w.sessions = [...w.sessions, { id: 'local_new1', title: '第二輪' }]
  await clock.advance(POLL + 1_000)
  expect(rows()).toEqual([['交接：做後端', ['local_new1']]])
})

test('a source guessed from the title takes no other hand-over off the list: an idle session has it (T-159)', ZH, async ($, on) => {
  const { w, rows } = await atWork($, on, { sessions: [{ id: 'local_old', title: '第二輪' }], answer: NOT_STARTED })
  await session($, '第二輪', '交接：讀 notes/a.md')
  w.answer = undefined
  await session($, '第二輪', '交接：讀 notes/b.md')
  expect(rows()).toEqual([['交接：讀 notes/a.md', ['local_new0']]])
})

test('a session started whose id nobody said does not settle a hand-over of its title held later (T-159)', ZH, async ($, on) => {
  const { clock, w, rows } = await atWork($, on, { sessions: [], answer: NO_ID })
  await session($, '第二輪', '交接：做前端')
  w.answer = NOT_STARTED
  await session($, '第二輪', '交接：做後端')
  w.sessions = [{ id: 'local_x', title: '第二輪', at: NOW + 10_000 }]
  await clock.advance(POLL + 1_000)
  expect(rows()).toEqual([['交接：做後端', ['local_x']]])
})

test('a session started whose id nobody said does not settle a hand-over of its title held already (T-159)', ZH, async ($, on) => {
  const { clock, w, rows } = await atWork($, on, { sessions: [], answer: NOT_STARTED })
  for (const prompt of ['交接：做前端', '交接：做後端']) await session($, '第二輪', prompt)
  w.answer = NO_ID
  await session($, '第二輪', '交接：做前端')
  expect(rows()).toEqual([['交接：做後端', ['?']]])
  w.sessions = [{ id: 'local_x', title: '第二輪', at: NOW + 10_000 }]
  await clock.advance(POLL + 1_000)
  expect(rows()).toEqual([['交接：做後端', ['?', 'local_x']]])
  // Its work items closed settle it still.
  const [one] = [{ title: 'T-11 第二輪', prompt: '交接', at: 1, sources: ['?'] }]
  const done = [{ ...item(11, 'Banner'), status: 'done', closedAt: 5 }] as never
  expect(isHandoffSettled(one!, boardOf([one!], [{ id: 'local_x', title: one!.title, at: 9 }]))).toBe(false)
  expect(isHandoffSettled(one!, { ...boardOf([one!], []), ledger: done })).toBe(true)
})

test('a hand-over an earlier version kept notes, as it is tried again, the sessions of its title there are (T-159)', ZH, async ($, on) => {
  const old = { title: '第二輪', prompt: '交接：做前端', at: NOW - HOUR }
  const files = new Map([[`${DIR}/sessions/local_pm.json`, JSON.stringify({ id: 'local_pm', title: 'PM', cwd: PROJECT, plan: [], planAt: 0, turnAt: 0, pendingHandoffs: [old] })]])
  const idle = [{ id: 'local_old1', title: '第二輪', at: NOW - 2 * HOUR }, { id: 'local_old2', title: '第二輪', at: NOW - 2 * HOUR }]
  const { clock, w, rows } = await atWork($, on, { files, sessions: idle, answer: NOT_STARTED })
  expect(rows()).toEqual([[old.prompt, undefined]])
  await session($, old.title, old.prompt)
  w.sessions = [idle[0]!, { ...idle[1]!, at: NOW + 10_000 }]
  await clock.advance(POLL + 1_000)
  expect(rows()).toEqual([[old.prompt, undefined]])
})

test('a session there before a hand-over was held does not settle it once it is given its title (T-159)', ZH, async ($, on) => {
  const { clock, w, rows } = await atWork($, on, { sessions: [{ id: 'local_old', title: '舊名', at: NOW - HOUR }], answer: NOT_STARTED })
  await session($, '第二輪', '交接：做前端')
  w.sessions = [{ id: 'local_old', title: '第二輪', at: NOW + 10_000 }]
  await clock.advance(POLL + 1_000)
  expect(rows()).toEqual([['交接：做前端', undefined]])
})

for (const seed0 of [1, 2, 3]) {
  test(`through starts, refusals and rounds, no hand-over that nobody started is gone (T-159, ${seed0})`, { ...ZH, timeoutMs: 120_000 }, async ($, on) => {
    let seed = seed0 * 7_919
    const below = (n: number) => {
      seed = (Math.imul(seed, 1_103_515_245) + 12_345) >>> 0

      return Math.floor((seed / 2 ** 32) * n)
    }
    const pick = <T,>(from: readonly T[]): T => from[below(from.length)]!
    type Job = { title: string; prompt: string; marker: string | null; held: string[]; isStarted: boolean }
    let list: { id: string; title: string; at: number }[] = [{ id: 'local_s11', title: '橫幅 A', at: NOW - HOUR }]
    // In one of the runs a session is handing over: every brief that names no other seems to come from it.
    const files = new Map<string, string>()
    if (seed0 === 2) files.set(`${DIR}/sessions/local_s11.json`, JSON.stringify({ id: 'local_s11', title: '橫幅 A', cwd: PROJECT, plan: [], planAt: 0, turnAt: NOW - HOUR, report: { status: 'in_progress', summary: '[交接, abc1234] 筆記在 notes/t11.md。' }, reportAt: NOW - HOUR }))
    const { clock, w } = await atWork($, on, { files, sessions: list })
    let time = NOW + 1_000
    let n = 0
    const plain = (text: string) => text.trim().replace(/\s+/g, ' ')
    const isIn = (text: string, row: string) => {
      const [a, b] = [plain(text), plain(row)]

      return a === b || (a.endsWith('…') && b.startsWith(a.slice(0, -1))) || (b.endsWith('…') && a.startsWith(b.slice(0, -1)))
    }
    const seen = { guessed: 0, noId: 0, taken: 0, settled: 0, noted: 0 }
    for (let round = 0; round < 25; round++) {
      const titles = [`第 ${round} 輪`, `T-11 橫幅 ${round}`]
      const jobs: Job[] = []
      const made = (): Job => {
        n += 1
        const marker = below(5) === 0 ? pick(['local_a', 'local_b']) : null
        const job = { title: pick(titles), prompt: `${marker ? `[project-pm:handover-from ${marker}] ` : ''}交接 ${n}：讀 ${pick(['前端', '後端', 'app/(shop)'])}/notes/h.md，把第 ${n} 件剩下的清單照筆記一項一項做完，再跑一次測試。`, marker, held: [], isStarted: false }
        jobs.push(job)

        return job
      }
      const open = (isHeld: boolean) => jobs.filter(one => !one.isStarted && (!isHeld || one.held.length > 0))
      const worded = (job: Job) => pick([job.prompt, job.prompt, ` ${job.prompt.replace(' ', '\n ')}\n`, `${job.prompt.slice(0, -10)}…`])
      // A session of the title, or one that takes it later, there before any of them.
      if (below(2)) list.push({ id: `local_old${round}`, title: titles[0]!, at: time - HOUR })
      const other = { id: `local_other${round}`, title: `舊名 ${round}`, at: time - HOUR }
      list.push(other)
      let late: typeof list = []
      const next = async () => {
        w.sessions = list.map(one => ({ ...one }))
        await clock.advance(POLL + 1_000)
        time += POLL + 1_000
        list.push(...late)
        late = []
      }
      await next()
      for (let step = 0; step < 7; step++) {
        const did: string[] = []
        const before = pendingOf(w)
        const kind = below(10)
        if (kind < 4) {
          const job = (below(3) === 0 ? pick(open(false)) : undefined) ?? made()
          const text = worded(job)
          w.answer = NOT_STARTED
          await session($, job.title, text)
          job.held.push(text)
          did.push('refused', text)
          if (pendingOf(w).some(one => isIn(text, one.prompt) && one.from && !job.marker)) seen.guessed += 1
        } else if (kind < 7) {
          const job = (below(3) ? pick(open(true)) : undefined) ?? made()
          const text = below(4) ? worded(job) : `${job.prompt}然後回報。`
          const hasNoId = below(3) === 0
          w.answer = hasNoId ? NO_ID : undefined
          await session($, job.title, text)
          job.isStarted = true
          did.push('started', text)
          if (hasNoId) seen.noId += 1
          const id = hasNoId ? `local_x${n}_${step}` : `local_new${w.started.length - 1}`
          ;(below(2) ? list : late).push({ id, title: job.title, at: time + 10 })
          const left = pendingOf(w)
          seen.taken += before.length - left.length
          // Any other of its title says that one was started.
          for (const row of left.filter(one => one.title === job.title)) {
            if (!row.others?.includes(hasNoId ? '?' : id)) throw new Error(`not told: ${JSON.stringify({ row, text })}`)
            seen.noted += 1
          }
        } else if (kind === 7 && open(true).length) {
          // The person starts one from its proposal.
          const job = pick(open(true))
          list.push({ id: `local_mine${n}_${step}`, title: job.title, at: time + 10 })
          job.isStarted = true
          did.push('started by the person', job.prompt)
        } else if (kind === 8) {
          other.title = titles[1]!
          other.at = time + 10
        } else for (const one of list) if (below(2)) one.at = time + 10
        const rows = pendingOf(w)
        await next()
        const left = pendingOf(w)
        seen.settled += rows.length - left.length
        for (const job of jobs) {
          if (job.isStarted) continue
          // Taken for one of the same marker, its title too: said to be of one session, in words.
          if (job.marker && jobs.some(one => one.isStarted && one.marker === job.marker && one.title === job.title)) continue
          for (const text of job.held) if (!left.some(one => isIn(text, one.prompt))) throw new Error(`lost: ${JSON.stringify({ round, step, text, did, before, rows, left })}`)
        }
      }
      // The next round has titles of its own; those left are started.
      w.answer = undefined
      for (const one of pendingOf(w)) await session($, one.title, one.prompt)
      expect(pendingOf(w)).toEqual([])
      list = list.slice(-20)
    }
    // Each of them came up.
    for (const times of Object.values(seen)) expect(times).toBeGreaterThan(2)
  })
}

test('a hand-over held later is not settled by what was started for another of its title before (T-159)', ZH, () => {
  const [b, c] = [{ title: '第二輪', prompt: '交接：做 B', at: 2, others: ['local_new1'] }, { title: '第二輪', prompt: '交接：做 C', at: 3 }]
  const left = withoutStartedHandoff(withPendingHandoff([b], c), { title: b.title, prompt: b.prompt }, 'local_new2')
  expect(left.map(one => one.prompt)).toEqual([c.prompt])
  const list = (id: string) => [{ id, title: '第二輪', at: 9 }]
  for (const id of ['local_new1', 'local_new2']) expect(isHandoffSettled(left[0]!, boardOf(left, list(id)))).toBe(false)
  expect(isHandoffSettled(left[0]!, boardOf(left, list('local_new3')))).toBe(true)
})

test('a brief is one held already by its words alone, and nothing known tells the two apart (T-159)', ZH, () => {
  const long = `交接：先讀 notes/a.md，${REST}`
  const short = `${long.slice(0, 100)}…`
  const add = (...briefs: Omit<Kept, 'at'>[]) => briefs.reduce<Kept[]>((held, one, i) => withPendingHandoff(held, { ...one, at: i + 1 }), [])
  // One, whichever comes first; the whole one is kept, and where it comes from.
  expect(add({ title: 'A', prompt: short, from: 'local_a' }, { title: ' a', prompt: long })).toEqual([{ title: 'A', prompt: long, from: 'local_a', at: 2 }])
  expect(add({ title: 'A', prompt: long }, { title: 'A', prompt: short })).toEqual([{ title: 'A', prompt: long, at: 2 }])
  expect(add({ title: '橫幅', prompt: long }, { title: '橫幅第二輪', prompt: long }).length).toBe(1)
  // Two: another title for one cut short, other sources, and other work items, one more among them.
  expect(add({ title: 'A', prompt: long }, { title: 'B', prompt: short }).length).toBe(2)
  for (const prompt of [long, short]) expect(add({ title: 'A', prompt: long, from: 'local_a' }, { title: 'A', prompt, from: 'local_b' }).length).toBe(2)
  for (const title of ['T-07', 'T-06 T-07']) expect(add({ title: 'T-06', prompt: long }, { title, prompt: long }).length).toBe(2)
  // One that may be either of two: in the list as it is, and beside them where neither has all of it.
  const two = add({ title: 'A', prompt: `${long}甲` }, { title: 'A', prompt: `${long}乙` })
  expect(withPendingHandoff(two, { title: 'A', prompt: short, at: 3 })).toEqual(two)
  const cuts = add({ title: 'A', prompt: short, from: 'local_a' }, { title: 'A', prompt: short, from: 'local_b' })
  expect(withPendingHandoff(cuts, { title: 'A', prompt: long, at: 3 }).map(one => one.at)).toEqual([1, 2, 3])
  // Started, it takes neither off, and both note it.
  expect(withoutStartedHandoff(two, { title: 'A', prompt: short }, 'local_new0').map(one => one.others)).toEqual([['local_new0'], ['local_new0']])
})

test('hand-overs an earlier version kept are read as they are (T-159)', ZH, () => {
  const old: Kept = { title: '第二輪', prompt: '交接：做前端', at: 1 }
  // `others` once held the sources too.
  const mixed: Kept = { title: '結帳', prompt: '交接：做稅額', at: 1, others: ['local_a', 'local_new1'] }
  const held = withPendingHandoff([old, mixed], { title: '匯出', prompt: '交接：做匯出', at: 2 })
  expect(held.slice(0, 2)).toEqual([old, mixed])
  expect(withoutStartedHandoff(held, { title: '第二輪', prompt: old.prompt }, 'local_new2')).toEqual(held.slice(1))
  const started = (title: string, id: string) => [{ id, title, at: 9 }]
  expect(isHandoffSettled(old, boardOf(held, started('第二輪', 'local_new3')))).toBe(true)
  expect(isHandoffSettled(mixed, boardOf(held, started('結帳', 'local_new1')))).toBe(false)
  expect(isHandoffSettled(mixed, boardOf(held, started('結帳', 'local_new3')))).toBe(true)
})

for (const language of ['zh-TW', 'en'] as const) {
  test(`a session started whose id nobody said is told of in words, and hand-overs of one session are to be compared (T-159, ${language})`, { options: { language } }, () => {
    setLang(language)
    const one: Kept = { title: '第二輪', prompt: '交接：做前端', at: 1, from: 'local_a' }
    const [left] = withoutStartedHandoff([one], { title: '第二輪', prompt: '交接：做後端' }, null)
    expect(startedAlikeText(left!)).toBe(t('context.pendingStarted', { ids: t('context.pendingNoId') }))
    expect(startedAlikeText(left!)).not.toContain('?')
    expect(hasAlikeHandoffs([one, { ...one, title: '第三輪' }])).toBe(true)
    expect(hasAlikeHandoffs([one, { title: ' 第二輪', prompt: '交接', at: 2 }])).toBe(true)
    expect(hasAlikeHandoffs([one, { title: '第三輪', prompt: '交接', at: 2 }, { title: '第四輪', prompt: '交接', at: 2 }])).toBe(false)
  })
}

test('long hand-overs are compared at once (T-159)', ZH, () => {
  const many = (one: (i: number) => string) => Array.from({ length: 4_000 }, (_, i) => one(i)).join(' ').slice(0, 40_000)
  const runs = ['接'.repeat(20_000), 'QUJD'.repeat(10_000), `C:/${'a '.repeat(15_000)}`, '/'.repeat(40_000), '…'.repeat(40_000), '.'.repeat(40_000), ' \n'.repeat(20_000), many(i => `n${i}.md`), many(i => `T-${i}`), `${'接a'.repeat(128)}).md`.repeat(155)]
  for (const run of runs) {
    const brief = (name: string) => ({ title: '第二輪', prompt: `交接：先讀notes/${name}.md。${run}。`, at: 1 })
    const held = [brief('a'), { ...brief('b'), at: 2 }]
    const began = performance.now()
    expect(withPendingHandoff([held[0]!], held[1]!).length).toBe(2)
    expect(withoutStartedHandoff(held, { ...brief('b'), prompt: `${run}…` }, null).length).toBe(2)
    // Within 50 ms on a computer at rest; 200, for one that is busy (CI).
    expect(performance.now() - began).toBeLessThan(200)
  }
})

test('whatever hand-overs come, none is lost, and a start takes one at most, a sure one (T-159)', ZH, () => {
  let seed = 159
  const below = (n: number) => {
    seed = (Math.imul(seed, 1_103_515_245) + 12_345) >>> 0

    return Math.floor((seed / 2 ** 32) * n)
  }
  const pick = <T,>(from: readonly T[]): T => from[below(from.length)]!
  const some = (from: readonly string[]) => from.filter(() => below(3) === 0)
  const paths = ['notes/a.md', 'C:/n/b.md', 'docs/spec.md', '前端/notes/h.md', '後端/notes/h.md', '第1輪/notes/h.md', '`/Users/dev/Front End/h.md`', '`/Users/dev/Back End/h.md`', 'app/(shop)/a.md', 'app/(admin)/a.md', '前端h.md', '後端h.md']
  const items = ['T-01', 'T-02', 'T-90']
  const plain = (text: string) => text.trim().replace(/\s+/g, ' ')
  const isTitled = (a: Brief, b: Brief) => a.title.trim() === b.title.trim()
  const isSourced = (a: Brief, b: Brief) => !!a.from && a.from === b.from
  // `from` alone may be a guess; what a brief itself is marked with is not.
  const isMarked = (a: Brief, b: Brief) => [FROM_A, FROM_B].some(one => a.prompt.includes(one) && b.prompt.includes(one))
  const isApart = (a: Brief, b: Brief) => !!a.from && !!b.from && a.from !== b.from
  const isCut = (a: Brief, b: Brief) => isTitled(a, b) && plain(a.prompt).endsWith('…') && plain(a.prompt).length > 40 && plain(b.prompt).startsWith(plain(a.prompt).slice(0, -1))
  type Brief = Omit<Kept, 'at'>
  const made = (at: number, before: Kept[]): Kept => {
    const old = before.length && below(3) === 0 ? pick(before) : null
    const mark = old ? '' : pick(['', '', '', FROM_A, FROM_B])
    // Now and then one tried before: as it was, on other lines, cut short, or under another title.
    const prompt = old ? pick([old.prompt, `${old.prompt}\n`, `${old.prompt.slice(0, 45)}…`]) : `${mark}交接：${pick(['先讀', '讀 '])}${some(paths).join(pick(['、', ' 和 ']))}，做 ${some(items).join(' 和 ')} 。${pick(['', '前端。', '後端。'])}${'剩下的清單，'.repeat(below(12))}`
    const from = prompt.includes(FROM_A) ? 'local_a' : prompt.includes(FROM_B) ? 'local_b' : pick([undefined, undefined, 'local_a', 'local_b'])

    return { title: old && below(3) ? old.title : pick(['第二輪', '第二輪 ', 'T-01 第二輪', 'T-01 T-02 第二輪', '結帳']), prompt, at, ...(from ? { from } : {}) }
  }
  const lost = (what: string, facts: object): never => {
    throw new Error(`${what}: ${JSON.stringify(facts)}`)
  }
  const taken = [0, 0, 0]
  for (let round = 0; round < 1_500; round++) {
    let held: Kept[] = []
    const tried: Kept[] = []
    for (let at = 1; at <= 5; at++) {
      const entry = made(at, tried)
      tried.push(entry)
      held = withPendingHandoff(held, entry)
      // Every brief in other words is in a row of its own; one cut short may be in the one it was cut from.
      for (const one of tried) if (!held.some(row => !isApart(one, row) && (plain(row.prompt) === plain(one.prompt) || isCut(one, row)))) lost('lost', { one, tried, held })
    }
    for (let at = 6; at <= 8; at++) {
      const started = made(at, tried)
      const left = withoutStartedHandoff(held, started, `local_new${at}`)
      const gone = held.filter(one => !left.some(row => row.at === one.at))
      if (gone.length > 1 || left.length + gone.length !== held.length) lost('more than one', { gone, held, started })
      const [one] = gone
      if (one) {
        const isWords = plain(one.prompt) === plain(started.prompt)
        const by = isTitled(one, started) && isWords ? 0 : !isApart(one, started) && (isWords || isCut(one, started) || isCut(started, one)) ? 1 : isTitled(one, started) && isMarked(one, started) && held.filter(row => isTitled(row, started) && isMarked(row, started)).length === 1 ? 2 : lost('lost at a start', { one, held, started })
        taken[by]! += 1
      }
      for (const row of left) {
        const was = held.find(other => other.at === row.at)!
        if (row.prompt !== was.prompt || row.title !== was.title) lost('changed', { row, was })
        if ((isTitled(row, started) || isSourced(row, started)) && !row.others?.includes(`local_new${at}`)) lost('not told', { row, started })
      }
      held = left
    }
  }
  // Each of the three ways came up.
  for (const times of taken) expect(times).toBeGreaterThan(20)
})
