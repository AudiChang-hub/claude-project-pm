// The six options (T-170, hooks/options.ts): saved where `/config` has no row for a plugin's option, as in the desktop
// app, there on the next start and in every open window, and as before where there is a row. What downloads or asks the
// network stays off where that cannot be told. The plugin runs on the test host; the computer is made up (Acme Shop).
import type { On } from 'claude-code'
import { expect, mock, test as kitTest } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'

import { keyFile, projectKey } from '../hooks/sessions'

const NOW = Date.parse('2026-10-17T12:00:00.000Z')
const POLL = 30_000
const MINUTE = 60_000
const PROJECT = 'C:\\Users\\dev\\Projects\\Acme Shop'
const KEY = projectKey(PROJECT)
const PROJECT_FILE = `C:/home/.claude/project-pm/projects/${keyFile(KEY)}.json`
const START = { cwd: PROJECT, surface: 'desktop', isInteractive: true } as const
const RULES = 'C:/rules/dev.md'
const norm = (path: string) => path.replace(/\\/g, '/').replace(/^.+\/(?=[a-z]:\/)/i, '')

type Name = 'language' | 'guidelines' | 'context' | 'autoUpdate' | 'powerSaving' | 'newVersionNotice'
type World = {
  store: Map<string, unknown>
  /** The `/config` rows; null: it lists none of the plugin's, and setting one is refused as the desktop app does it. */
  rows: Map<string, unknown> | null
  /** The list of rows, or the change of one, fails for a reason of its own. */
  isListBroken?: boolean
  isSetBroken?: boolean
  /** Another plugin's word against any change. */
  deny: string | null
  /** The battery is read as Linux gives it; a download is made for Windows. */
  platform: 'windows' | 'linux'
  /** What the store answers for a key it does not hold: undefined, or null. */
  nothing?: null
  isStoreShut: { read?: boolean; write?: boolean }
  /** Holds the store's answers back until it resolves. */
  until?: Promise<void>
  fetched: string[]
  logs: string[]
  toasts: string[]
  started: string[]
}

function world(on: On, given: Partial<World> = {}): World {
  const w: World = { store: new Map(), rows: null, deny: null, platform: 'windows', isStoreShut: {}, fetched: [], logs: [], toasts: [], started: [], ...given }
  const files = new Map<string, string>([
    [PROJECT_FILE, JSON.stringify({ key: KEY, name: 'Acme Shop', path: PROJECT, pmId: 'local_pm', isDismissed: false, ledger: [], nextId: 1 })],
    // Set up by an older core: with automatic updates on, there is something to download.
    ['C:/home/.project-pm/install-log.json', JSON.stringify({ version: '1.1.0', entries: [{ kind: 'text', project: KEY, at: NOW - 60 * MINUTE }] })],
    ['C:/Windows/System32/curl.exe', 'MZ'],
    [RULES, '- one thing a commit'],
  ])
  const textOf = (path: string) => {
    if (/\.claude-plugin\/plugin\.json$/.test(path.replace(/\\/g, '/'))) return '{"name":"project-pm","version":"1.2.0"}'
    const text = files.get(norm(path))
    if (text === undefined) throw new Error(`ENOENT ${path}`)

    return text
  }
  mock.env(on, { USERPROFILE: 'C:\\home', SystemRoot: 'C:\\Windows' })
  on('session.start', ($, e) => ({ cwd: e.cwd }))
  on('session.cwd', () => ({ value: PROJECT }))
  on('session.id', () => ({ value: 'transcript-local_pm' }))
  on('session.info', () => ({ value: { platform: w.platform, isHosted: false, transcriptPath: '' } }))
  on('session.usage', () => ({ value: { startedAt: NOW, context: {}, rateLimits: [] } }) as never)
  on('process.hookEnv', () => ({ value: { CLAUDE_PLUGIN_DATA: 'C:\\home\\.claude\\plugins\\data\\project-pm' } }))
  on('command.register', ($, e) => ({ value: { command: e.name } }))
  on('tool.register', ($, e) => ({ value: { tool: `mcp__project-pm__${e.name}` } }))
  on('tool.list', () => ({ value: [] }))
  on('ui.log', ($, e) => {
    w.logs.push(JSON.stringify(e))

    return { value: undefined }
  })
  on('ui.toast', ($, e) => {
    w.toasts.push(JSON.stringify(e))

    return { value: undefined }
  })
  let isPane = false
  on('ui.open', () => {
    isPane = true

    return { value: { isPlaced: true } }
  })
  on('ui.panes', () => ({ value: isPane ? [{ id: 'project-pm', title: 'PM', isShown: true, isFocused: false, isPlaced: true }] : [] }))
  on('config.list', () => {
    if (w.isListBroken) throw new Error('the menu is not there')

    return { value: [...(w.rows ?? [])].map(([key, value]) => ({ key, label: key, kind: typeof value === 'boolean' ? 'boolean' : 'text', value, provider: { kind: 'plugin', name: 'project-pm' }, isLocked: false })) } as never
  })
  on('config.set', ($, e) => {
    if (w.deny) return { deny: w.deny }
    if (w.isSetBroken) throw new Error('EIO')
    if (!w.rows?.has(e.key)) throw new Error(`project-pm: $.config.set: no /config row with key ${e.key} ($.config.list names them)`)
    w.rows.set(e.key, e.value)

    return { value: e.value } as never
  })
  on('store.get', async ($, e) => {
    await w.until
    if (w.isStoreShut.read) throw new Error('EBUSY')

    return { value: w.store.has(e.key) ? w.store.get(e.key) : w.nothing }
  })
  on('store.set', ($, e) => {
    if (w.isStoreShut.write) throw new Error('EBUSY')
    w.store.set(e.key, JSON.parse(JSON.stringify(e.value)))

    return { value: undefined }
  })
  on('store.delete', ($, e) => {
    if (w.isStoreShut.write) throw new Error('EBUSY')
    w.store.delete(e.key)

    return { value: undefined }
  })
  on('store.keys', () => ({ value: [...w.store.keys()] }))
  on('fs.exists', ($, e) => ({ value: files.has(norm(e.path)) }))
  on('fs.read', ($, e) => ({ value: textOf(e.path) }))
  on('fs.write', ($, e) => {
    files.set(norm(e.path), e.text)

    return { value: undefined }
  })
  on('fs.stat', ($, e) => ({ value: { kind: 'file' as const, size: textOf(e.path).length, mtimeMs: 1, isLink: false } }))
  on('fs.list', () => ({ value: [] }))
  on('http.fetch', ($, e) => {
    w.fetched.push(e.url)

    return { deny: 'getaddrinfo ENOTFOUND github.com' }
  })
  on('process.run', ($, e) => {
    const isBattery = e.argv.join(' ').includes('power_supply')

    return { value: { exitCode: isBattery ? 0 : 1, stdout: isBattery ? 'supply|Battery|||20|Discharging\ncores 8\n' : '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  on('mcp.connect', () => ({ value: { isConnected: false as const, reason: 'failed' as never, message: 'not listed' } }))
  on('mcp.call', ($, e) => {
    const text = (said: string, isError = false) => ({ value: { content: [{ type: 'text' as const, text: said }], isError } })
    if (e.tool === 'get_session') return text(JSON.stringify({ sessionId: 'local_pm', title: 'PM', cwd: PROJECT }))
    if (e.tool === 'list_sessions') return text('[]')

    return text('unknown', true)
  })
  on('tool.call', { tool: 'Agent' }, ($, e) => {
    w.started.push(String((e as unknown as { description: string }).description))

    return { result: { status: 'async_launched', isAsync: true, agentId: `a${w.started.length}` } } as never
  })

  return w
}

type Engine = Parameters<TestBody>[0]
const pm = async ($: Engine, args: string) => String(((await $.command.run({ command: 'pm', args } as never)) as { text?: unknown }).text)
const dispatch = async ($: Engine, description: string) => (await $.tool.call({ tool: 'Agent', tool_use_id: `call-${description}`, description, prompt: 'Look', subagent_type: 'Explore' } as never)) as { deny?: string }
const pass = async (clock: ReturnType<typeof mock.clock>, ms: number) => {
  for (let gone = 0; gone < ms; gone += POLL) await clock.advance(POLL)
}
const paneOf = ($: Engine) =>
  $.ui.mount({ plugin: 'project-pm', surface: 'desktop', component: 'Pane', requestId: 'project-pm', props: { title: 'PM', isFocused: false, bodyColumns: 44, placement: 'dock', scroll: { offset: 0, bodyRows: 60 } } } as never)
/** The core's own files were asked for: the first step of an automatic update. */
const updates = (w: World) => w.fetched.filter(url => /SHA256SUMS|\/download\/|releases\/tags/.test(url)).length
const questions = (w: World) => w.fetched.filter(url => url.endsWith('/releases/latest')).length

/** Each option: what is typed, the value that saves, what is said, and how `/pm` alone says it stands with it and without. */
const cases: { name: Name; type: string; value: string | boolean; other: string | boolean; done: RegExp; ask: string; on: RegExp; off: RegExp }[] = [
  { name: 'language', type: 'lang zh-TW', value: 'zh-TW', other: 'en', done: /zh-TW/, ask: 'lang', on: /目前：zh-TW。/, off: /Now: en\./ },
  { name: 'guidelines', type: `guidelines ${RULES}`, value: RULES, other: '', done: /C:\/rules\/dev\.md/, ask: 'guidelines', on: /C:\/rules\/dev\.md \(/, off: /none set/ },
  { name: 'context', type: 'context 150k 250k', value: '150k 250k', other: '', done: /150k.*250k/, ask: 'context', on: /150k 250k/, off: /200k 300k/ },
  { name: 'autoUpdate', type: 'auto-update on', value: true, other: false, done: /on/i, ask: 'auto-update', on: /^Automatic updates: on\./, off: /^Automatic updates: off\./ },
  { name: 'autoUpdate', type: 'auto-update off', value: false, other: true, done: /off/i, ask: 'auto-update', on: /^Automatic updates: off\./, off: /^Automatic updates: on\./ },
  { name: 'powerSaving', type: 'power on', value: true, other: false, done: /on/i, ask: 'power', on: /mode: on\./i, off: /mode: off\./i },
  { name: 'powerSaving', type: 'power off', value: false, other: true, done: /off/i, ask: 'power', on: /mode: off\./i, off: /mode: on\./i },
  { name: 'newVersionNotice', type: 'new-version off', value: false, other: true, done: /off/i, ask: 'new-version', on: /^Notice of new versions: off\./, off: /^Notice of new versions: on\./ },
  { name: 'newVersionNotice', type: 'new-version on', value: true, other: false, done: /on/i, ask: 'new-version', on: /^Notice of new versions: on\./, off: /^Notice of new versions: off\./ },
]
const REFUSAL = /not saved|could not be saved|沒有存|無法存/
const ENGINE = /no \/config row|\$\.config/

for (const one of cases) {
  const row = `project-pm.${one.name}`
  const key = `option.${one.name}`
  const test = (name: string, body: TestBody, value: string | boolean = one.other) => kitTest(`T-170 (/pm ${one.type}): ${name}`, { timeoutMs: 30_000, options: { language: 'en', [one.name]: value } }, body)

  test('where /config has no row for it, as in the desktop app, it is saved all the same, and holds at once', async ($, on) => {
    mock.clock(on, { now: NOW })
    const w = world(on)
    await $.session.start(START)
    expect(await pm($, one.ask)).toMatch(one.off)
    const said = await pm($, one.type)
    expect(said).toMatch(one.done)
    expect(said).not.toMatch(REFUSAL)
    expect(said).not.toMatch(ENGINE)
    expect(w.store.get(key)).toBe(one.value)
    expect(await pm($, one.ask)).toMatch(one.on)
  })

  test('what was saved so holds on the next start, over what the mod was loaded with', async ($, on) => {
    mock.clock(on, { now: NOW })
    world(on, { store: new Map([[key, one.value]]) })
    await $.session.start(START)
    expect(await pm($, one.ask)).toMatch(one.on)
  })

  test('saved so in another window, this one goes by it without a reload', async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    const w = world(on)
    await $.session.start(START)
    expect(await pm($, one.ask)).toMatch(one.off)
    w.store.set(key, one.value)
    await pass(clock, MINUTE)
    expect(await pm($, one.ask)).toMatch(one.on)
  })

  test('where there is a row, the row is what is saved, and an older value of the store’s is gone', async ($, on) => {
    mock.clock(on, { now: NOW })
    const w = world(on, { rows: new Map([[row, one.other]]), store: new Map([[key, one.other]]) })
    await $.session.start(START)
    expect(await pm($, one.type)).not.toMatch(REFUSAL)
    expect([w.rows!.get(row), w.store.has(key)]).toEqual([one.value, false])
    expect(await pm($, one.ask)).toMatch(one.on)
  })

  for (const isListed of [true, false]) {
    test(`another plugin’s refusal is not got round (${isListed ? 'a row' : 'no row'}): it is said, and nothing is saved anywhere`, async ($, on) => {
      mock.clock(on, { now: NOW })
      const w = world(on, { deny: 'Acme rules keep this setting', rows: isListed ? new Map([[row, one.other]]) : null, store: new Map([[key, one.other]]) })
      await $.session.start(START)
      const said = await pm($, one.type)
      expect(said).toMatch(REFUSAL)
      expect(said).toContain('Acme rules keep this setting')
      expect([w.rows?.get(row) ?? one.other, w.store.get(key)]).toEqual([one.other, one.other])
    })
  }

  test('saved in /config with nothing in the store, the store is not written to: that it cannot be is no failure', async ($, on) => {
    mock.clock(on, { now: NOW })
    const w = world(on, { rows: new Map([[row, one.other]]), isStoreShut: { write: true }, nothing: null })
    await $.session.start(START)
    expect(await pm($, one.type)).toMatch(one.done)
    expect(w.rows!.get(row)).toBe(one.value)
    expect(await pm($, one.ask)).toMatch(one.on)
  })

  test('saved in /config while the store can be neither read nor written: a switch says that it was not, the others are saved as ever', async ($, on) => {
    mock.clock(on, { now: NOW })
    const w = world(on, { rows: new Map([[row, one.other]]), isStoreShut: { read: true, write: true } })
    await $.session.start(START)
    const isSwitch = typeof one.value === 'boolean'
    if (isSwitch) expect(await pm($, one.type)).toMatch(REFUSAL)
    else expect(await pm($, one.type)).toMatch(one.done)
    expect(w.rows!.get(row)).toBe(isSwitch ? one.other : one.value)
  })

  test('changed in the /config menu, the last change counts: the store’s value is gone; refused there, it stays', async ($, on) => {
    mock.clock(on, { now: NOW })
    const w = world(on, { rows: new Map([[row, one.value]]), store: new Map([[key, one.value]]), deny: 'Acme rules keep this setting' })
    await $.session.start(START)
    const menu = () => $.config.set({ key: row, value: one.other, previous: one.value, provider: { plugin: 'project-pm', tier: 'user' }, origin: { kind: 'composer' } } as never)
    await menu()
    expect(w.store.get(key)).toBe(one.value)
    w.deny = null
    await menu()
    expect([w.rows!.get(row), w.store.has(key)]).toEqual([one.other, false])
    // At once, with no reload, also where the engine does not say what the row holds.
    w.rows = null
    expect(await pm($, one.ask)).toMatch(one.off)
  })

  for (const [what, given] of [
    ['the row is there and cannot be saved', { rows: new Map([[row, one.other]]), isSetBroken: true }],
    ['the rows cannot be told', { isListBroken: true }],
  ] as const) {
    test(`${what}: it is said, and the store is not used instead`, async ($, on) => {
      mock.clock(on, { now: NOW })
      const w = world(on, { ...given, store: new Map([[key, one.other]]) })
      await $.session.start(START)
      const said = await pm($, one.type)
      expect(said).toMatch(REFUSAL)
      expect(said).toMatch(/try again|請再試一次/)
      expect([w.rows?.get(row) ?? one.other, w.store.get(key)]).toEqual([one.other, one.other])
    })
  }

  test('an older value of the store’s that cannot be taken away would go on counting: neither /pm nor the menu says that it changed', async ($, on) => {
    mock.clock(on, { now: NOW })
    const w = world(on, { rows: new Map([[row, one.other]]), store: new Map([[key, one.other]]), isStoreShut: { write: true } })
    await $.session.start(START)
    expect(await pm($, one.type)).toMatch(REFUSAL)
    const { deny } = (await $.config.set({ key: row, value: one.value, previous: one.other, provider: { plugin: 'project-pm', tier: 'user' }, origin: { kind: 'composer' } } as never)) as { deny?: string }
    expect(deny).toMatch(/try again|請再試一次/)
    expect(w.rows!.get(row)).toBe(one.other)
  })

  test('where neither can be written, it says so and what to do in plain words; the engine’s own words go to the log', async ($, on) => {
    mock.clock(on, { now: NOW })
    const w = world(on, { isStoreShut: { write: true } })
    await $.session.start(START)
    const said = await pm($, one.type)
    expect(said).toMatch(REFUSAL)
    expect(said).toMatch(/try again|請再試一次/)
    expect(said).not.toMatch(ENGINE)
    expect(said).not.toMatch(/EBUSY/)
    expect(w.logs.join('\n')).toContain(`project-pm: option ${one.name}: `)
    expect(w.store.has(key)).toBe(false)
  })
}

const test = (name: string, options: Record<string, string | boolean>, body: TestBody) => kitTest(`T-170: ${name}`, { timeoutMs: 60_000, options: { language: 'en', ...options } }, body)

for (const language of ['zh-TW', 'en'] as const) {
  test(`the setup card’s button turns automatic updates on and off where /config has no row (${language})`, { language }, async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    const w = world(on)
    await $.session.start(START)
    const ui = await paneOf($)
    await pass(clock, MINUTE)
    const label = async () => String((await ui.find({ key: 'setup:auto' }))?.props.label)
    const wasOff = await label()
    await ui.press({ key: 'setup:auto' })
    await ui.press({ key: 'setup:auto-yes' })
    expect([w.store.get('option.autoUpdate'), (await label()) !== wasOff]).toEqual([true, true])
    expect(JSON.stringify(await ui.drawn())).not.toMatch(REFUSAL)
    await pass(clock, MINUTE)
    expect(updates(w)).toBeGreaterThan(0)
    await ui.press({ key: 'setup:auto' })
    expect([w.store.get('option.autoUpdate'), await label()]).toEqual([false, wasOff])
    await ui.unmount()
  })
}

test('automatic updates on in settings.json and turned off in the desktop app: nothing is downloaded after a start', { autoUpdate: true }, async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  const w = world(on, { store: new Map([['option.autoUpdate', false]]) })
  await $.session.start(START)
  await pass(clock, 20 * MINUTE)
  expect(updates(w)).toBe(0)
})

test('automatic updates on, the control: the same project does get a download', { autoUpdate: true }, async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  const w = world(on)
  await $.session.start(START)
  await pass(clock, 5 * MINUTE)
  expect(updates(w)).toBeGreaterThan(0)
})

test('automatic updates turned off in another window: this one, open all along, starts none from then on', { autoUpdate: true }, async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  const w = world(on)
  await $.session.start(START)
  // Right after the start, before the first look: no poll has told this window.
  w.store.set('option.autoUpdate', false)
  await pass(clock, 20 * MINUTE)
  expect(updates(w)).toBe(0)
})

test('automatic updates turned off in a terminal’s /config, after the desktop app had turned them on: the window without rows stops too', {}, async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  const w = world(on, { store: new Map([['option.autoUpdate', true]]) })
  await $.session.start(START)
  // The terminal’s change takes the store’s value away; this window sees no row.
  w.store.delete('option.autoUpdate')
  await pass(clock, 20 * MINUTE)
  expect(updates(w)).toBe(0)
})

for (const [option, count] of [['autoUpdate', updates], ['newVersionNotice', questions]] as const) {
  test(`the store cannot be read: ${option} counts as off, and is itself again once it can be`, { [option]: true }, async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    const w = world(on, { isStoreShut: { read: true } })
    await $.session.start(START)
    await pass(clock, 10 * MINUTE)
    expect(count(w)).toBe(0)
    w.isStoreShut.read = false
    await pass(clock, 10 * MINUTE)
    expect(count(w)).toBeGreaterThan(0)
  })

  test(`the store answers late: until then ${option} asks and downloads nothing`, { [option]: true }, async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    let answer = () => {}
    const w = world(on, { store: new Map([[`option.${option}`, false]]), until: new Promise(resolve => (answer = resolve)) })
    const starting = $.session.start(START)
    await pass(clock, 5 * MINUTE)
    expect(count(w)).toBe(0)
    answer()
    await starting
    await pass(clock, 10 * MINUTE)
    expect(count(w)).toBe(0)
  })
}

test('power saving kept on by the store alone holds the very first dispatch; kept off, none, whatever the mod was loaded with', {}, async ($, on) => {
  mock.clock(on, { now: NOW })
  const w = world(on, { platform: 'linux', store: new Map([['option.powerSaving', true]]) })
  // Asked while the start still goes on.
  const starting = $.session.start(START)
  await starting
  expect((await dispatch($, 'T-01 held')).deny).toBeDefined()
  // Turned off in another window: at once, with no poll between.
  w.store.set('option.powerSaving', false)
  expect((await dispatch($, 'T-01 free')).deny).toBeUndefined()
  w.store.set('option.powerSaving', true)
  expect((await dispatch($, 'T-01 held again')).deny).toBeDefined()
  expect(w.started).toEqual(['T-01 free'])
})

test('power saving loaded on and kept off by the store: no dispatch is held', { powerSaving: true }, async ($, on) => {
  mock.clock(on, { now: NOW })
  const w = world(on, { platform: 'linux', store: new Map([['option.powerSaving', false]]) })
  await $.session.start(START)
  expect((await dispatch($, 'T-01 free')).deny).toBeUndefined()
  // A store that fails later leaves it at what it was.
  w.isStoreShut.read = true
  expect((await dispatch($, 'T-01 still free')).deny).toBeUndefined()
})

test('the guidelines kept by the store alone are locked from the first turn on', {}, async ($, on) => {
  mock.clock(on, { now: NOW })
  world(on, { store: new Map([['option.guidelines', RULES]]) })
  on('tool.call', { tool: 'Edit' }, () => ({ result: 'ok' }) as never)
  // A reload: the first thing this copy of the mod hears of is the edit itself.
  const edit = async (path: string) => JSON.stringify(await $.tool.call({ tool: 'Edit', file_path: path, old_string: 'a', new_string: 'b' } as never))
  expect(await edit(RULES)).toMatch(/guidelines/)
  expect(await edit('C:/rules/other.md')).not.toMatch(/guidelines/)
})

test('a value of the wrong kind in the store turns nothing on', { newVersionNotice: false }, async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  const w = world(on, { platform: 'linux', store: new Map<string, unknown>([['option.autoUpdate', 'yes'], ['option.newVersionNotice', 1], ['option.powerSaving', {}], ['option.context', 7], ['option.guidelines', false]]) })
  await $.session.start(START)
  await pass(clock, 10 * MINUTE)
  expect(w.fetched).toEqual([])
  expect((await dispatch($, 'T-01 free')).deny).toBeUndefined()
  expect(await pm($, 'context')).toMatch(/200k 300k/)
})

kitTest('T-170: with the options as they come, nothing is kept in the store for them, and the board downloads nothing', { timeoutMs: 60_000 }, async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  const w = world(on)
  await $.session.start(START)
  await pass(clock, 20 * MINUTE)
  expect([...w.store.keys()].filter(key => key.startsWith('option.'))).toEqual([])
  expect([updates(w), questions(w)]).toEqual([0, 1])
  expect(w.toasts).toEqual([])
})
