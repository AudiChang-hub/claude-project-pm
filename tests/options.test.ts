// The six options (T-170, hooks/options.ts): saved where `/config` has no row for a plugin's option, as in the desktop
// app, there on the next start and in every open window, and as before where there is a row. What downloads or asks the
// network stays off where that cannot be told. The plugin runs on the test host; the computer is made up (Acme Shop).
import type { EngineInterface, On } from 'claude-code'
import { expect, mock, test as kitTest } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'

import { MESSAGES } from '../hooks/messages'
import { menuSaves, saveOption, savedSwitch } from '../hooks/options'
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
/** The mod's store, shared by every window: each write of a key gives it a version of its own, as the engine does. */
class Shelf extends Map<string, unknown> {
  private last = 0
  private versions = new Map<string, number>()
  constructor(held: Iterable<readonly [string, unknown]> = []) {
    super()
    for (const [key, value] of held) this.set(key, value)
  }
  set(key: string, value: unknown) {
    // While the constructor of Map itself runs, there is nothing to count with yet.
    this.versions?.set(key, ++this.last)

    return super.set(key, value)
  }
  versionOf(key: string) {
    return this.has(key) ? this.versions.get(key)! : 0
  }
  /** A write that holds only while the key stands at `ifVersion`: what the engine answers to it. */
  change(key: string, ifVersion: number | undefined, write: () => unknown): { isDone: boolean; version: number } {
    const isDone = ifVersion === undefined || this.versionOf(key) === ifVersion
    if (isDone) write()

    return { isDone, version: this.versionOf(key) }
  }
}

type World = {
  store: Map<string, unknown>
  /** The `/config` rows; null: it lists none of the plugin's, and setting one is refused as the desktop app does it. */
  rows: Map<string, unknown> | null
  /** The rows an organization's rules hold: shown, and never changed. */
  locked?: Set<string>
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
  /** While `is`, neither the person's folder nor the session's can be told. */
  lost?: { is: boolean }
  /** The core's program, downloaded before: its name. */
  download?: string
  emptied: string[]
  fetched: string[]
  logs: string[]
  toasts: string[]
  started: string[]
}

function world(on: On, given: Partial<World> = {}): World {
  const w: World = { store: new Map(), rows: null, deny: null, platform: 'windows', isStoreShut: {}, emptied: [], fetched: [], logs: [], toasts: [], started: [], ...given }
  const store = new Shelf(w.store)
  w.store = store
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
  const env: Record<string, string> = { USERPROFILE: 'C:\\home', SystemRoot: 'C:\\Windows' }
  if (w.lost) {
    on('env.get', ($, e) => {
      if (w.lost!.is && /^(USERPROFILE|HOME)$/.test(e.name)) throw new Error('the environment cannot be read')

      return { value: env[e.name] }
    })
  } else mock.env(on, env)
  on('session.start', ($, e) => ({ cwd: e.cwd }))
  on('session.cwd', () => {
    if (w.lost?.is) throw new Error('no folder yet')

    return { value: PROJECT }
  })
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

    return { value: [...(w.rows ?? [])].map(([key, value]) => ({ key, label: key, kind: typeof value === 'boolean' ? 'boolean' : 'text', value, provider: { kind: 'plugin', name: 'project-pm' }, isLocked: !!w.locked?.has(key) })) } as never
  })
  on('config.set', ($, e) => {
    if (w.deny) return { deny: w.deny }
    if (w.isSetBroken) throw new Error('EIO')
    if (w.locked?.has(e.key)) return { deny: 'set by your organization' }
    if (!w.rows?.has(e.key)) throw new Error(`project-pm: $.config.set: no /config row with key ${e.key} ($.config.list names them)`)
    w.rows.set(e.key, e.value)

    return { value: e.value } as never
  })
  on('store.get', async ($, e) => {
    await w.until
    if (w.isStoreShut.read) throw new Error('EBUSY')

    const value = store.has(e.key) ? store.get(e.key) : w.nothing

    return (e.isVersioned ? { value, version: store.versionOf(e.key) } : { value }) as never
  })
  on('store.set', ($, e) => {
    if (w.isStoreShut.write) throw new Error('EBUSY')
    const { isDone, version } = store.change(e.key, e.ifVersion, () => store.set(e.key, JSON.parse(JSON.stringify(e.value))))

    return { value: e.ifVersion === undefined ? undefined : { isSet: isDone, version } } as never
  })
  on('store.delete', ($, e) => {
    if (w.isStoreShut.write) throw new Error('EBUSY')
    const { isDone, version } = store.change(e.key, e.ifVersion, () => store.delete(e.key))

    return { value: e.ifVersion === undefined ? undefined : { isDeleted: isDone, version } } as never
  })
  on('store.keys', () => ({ value: [...w.store.keys()] }))
  on('fs.exists', ($, e) => ({ value: files.has(norm(e.path)) }))
  on('fs.read', ($, e) => ({ value: textOf(e.path) }))
  on('fs.write', ($, e) => {
    files.set(norm(e.path), e.text)
    if (e.path.endsWith('.exe') && !e.text) w.emptied.push(norm(e.path))

    return { value: undefined }
  })
  on('fs.stat', ($, e) => ({ value: { kind: 'file' as const, size: textOf(e.path).length, mtimeMs: 1, isLink: false } }))
  on('fs.list', ($, e) => ({ value: w.download && norm(e.path).endsWith('/data/project-pm/core') ? [{ name: w.download, kind: 'file' as const, size: 9, mtimeMs: 1, isLink: false }] : [] }))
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

/**
 * A window of the same computer beside the plugin's: its own `/config`, the same store, and the mod's own saving there.
 * `isTerminal`: its `/config` lists the options. `isOld`: an engine that knows no versions of the store's keys.
 */
function windowOf(w: World, given: { rows?: Map<string, unknown>; deny?: string; whileAsked?: () => unknown; onceSaved?: () => unknown; isOld?: boolean } = {}) {
  const store = w.store as Shelf
  const { rows } = given
  const own = { ...given }
  const set = async ({ key, value }: { key: string; value: unknown }) => {
    if (!rows?.has(key)) throw new Error(`$.config.set: no /config row with key ${key}`)
    await own.whileAsked?.()
    if (own.deny) return { deny: own.deny }
    rows.set(key, value)
    await own.onceSaved?.()

    return { value }
  }
  type If = { ifVersion?: number; isVersioned?: true }
  // A window's board state is its own (T-178: saving takes back what that window's board said of the option).
  const state = new Map<string, { value: unknown; version: number }>()
  const $ = {
    state: {
      get: async ({ key }: { key: string }) => state.get(key) ?? { value: undefined, version: 0 },
      set: async ({ key }: { key: string }, value: unknown) => {
        const version = (state.get(key)?.version ?? 0) + 1
        state.set(key, { value, version })

        return { isSet: true, version }
      },
    },
    ui: { log: () => undefined },
    clock: { after: () => undefined },
    config: { list: async () => [...(rows ?? [])].map(([key, value]) => ({ key, value, isLocked: false })), set },
    store: {
      get: async (key: string, how?: If) => (how?.isVersioned && !own.isOld ? { value: store.get(key), version: store.versionOf(key) } : store.get(key)),
      set: async (key: string, value: unknown, how?: If) => {
        const { isDone, version } = store.change(key, how?.ifVersion, () => store.set(key, value))

        return how ? { isSet: isDone, version } : undefined
      },
      delete: async (key: string, how?: If) => {
        const { isDone, version } = store.change(key, how?.ifVersion, () => store.delete(key))

        return how ? { isDeleted: isDone, version } : undefined
      },
    },
  } as unknown as EngineInterface

  return {
    own,
    /** `/pm`, or the board's button. */
    says: (name: Name, value: string | boolean) => saveOption($, name, value),
    /** What it goes by, as it reads it now. */
    reads: (name: 'autoUpdate' | 'powerSaving' | 'newVersionNotice') => savedSwitch($, name),
    /** The menu itself. */
    menu: (name: Name, value: string | boolean) => menuSaves($, name, () => set({ key: `project-pm.${name}`, value }) as Promise<{ deny?: string; value?: unknown }>, value),
  }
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

  // A switch that is off stays in the store as well: the desktop app's windows see no row (the two windows below).
  test(`where there is a row, the row is what is saved, and an older value of the store’s is ${one.value === false ? 'off too' : 'gone'}`, async ($, on) => {
    mock.clock(on, { now: NOW })
    const w = world(on, { rows: new Map([[row, one.other]]), store: new Map([[key, one.other]]) })
    await $.session.start(START)
    expect(await pm($, one.type)).not.toMatch(REFUSAL)
    expect([w.rows!.get(row), w.store.get(key)]).toEqual([one.value, one.value === false ? false : undefined])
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

  test('changed in the /config menu, the last change counts, over the store’s value; refused there, it stays', async ($, on) => {
    mock.clock(on, { now: NOW })
    const w = world(on, { rows: new Map([[row, one.value]]), store: new Map([[key, one.value]]), deny: 'Acme rules keep this setting' })
    await $.session.start(START)
    const menu = () => $.config.set({ key: row, value: one.other, previous: one.value, provider: { plugin: 'project-pm', tier: 'user' }, origin: { kind: 'composer' } } as never)
    await menu()
    expect(w.store.get(key)).toBe(one.value)
    w.deny = null
    await menu()
    expect([w.rows!.get(row), w.store.get(key)]).toEqual([one.other, one.other === false ? false : undefined])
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
  test(`the settings page’s switch turns automatic updates on and off where /config has no row (${language})`, { language }, async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    const w = world(on)
    await $.session.start(START)
    const ui = await paneOf($)
    await ui.press({ key: 'tab:settings' })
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

for (const [name, option, held] of [['its home folder', '~/Documents/dev.md', 'D:\\home\\Documents\\dev.md'], ['its project', 'docs/RULES.md', 'C:/work/acme/docs/rules.md']] as const) {
  test(`guidelines named from ${name}, which cannot be told: the file that may be them is held, no other (T-280)`, {}, async ($, on) => {
    mock.clock(on, { now: NOW })
    const lost = { is: true }
    world(on, { store: new Map([['option.guidelines', option]]), lost })
    on('tool.call', { tool: 'Edit' }, () => ({ result: 'ok' }) as never)
    const edit = async (path: string) => JSON.stringify(await $.tool.call({ tool: 'Edit', file_path: path, old_string: 'a', new_string: 'b' } as never))
    expect(await edit(held)).toMatch(/it cannot be told right now which file/)
    for (const other of ['C:/work/acme/coupon.js', 'C:/work/acme/RULES-old.md', 'C:/work/acme/mydev.md']) expect(await edit(other)).toContain('ok')
    // It can be told again: another folder's file of that name is another file.
    lost.is = false
    expect(await edit(held.replace(/^[A-Z]:/, 'E:'))).toContain('ok')
  })
}

for (const isKnown of [false, true]) {
  test(`the store cannot be read, and the guidelines it names were ${isKnown ? 'read before: they stay locked' : 'never read: what looks like them is held, and nothing else'} (T-280)`, {}, async ($, on) => {
    mock.clock(on, { now: NOW })
    const w = world(on, { store: new Map([['option.guidelines', RULES]]), isStoreShut: { read: !isKnown } })
    on('tool.call', { tool: 'Edit' }, () => ({ result: 'ok' }) as never)
    const edit = async (path: string) => JSON.stringify(await $.tool.call({ tool: 'Edit', file_path: path, old_string: 'a', new_string: 'b' } as never))
    if (isKnown) expect(await edit(RULES)).toMatch(/development guidelines file/)
    w.isStoreShut.read = true
    expect(await edit(RULES)).toMatch(isKnown ? /development guidelines file/ : /cannot read its own guidelines setting/)
    for (const other of ['C:/work/acme/coupon.js', 'C:/work/acme/README.md', 'C:/work/acme/rules/coupon.ts']) expect(await edit(other)).toContain('ok')
    // The very next edit goes by the store again, with no poll in between.
    w.isStoreShut.read = false
    expect(await edit(RULES)).toMatch(/development guidelines file/)
    expect(await edit('C:/rules/other.md')).toContain('ok')
  })
}

test('no guidelines set: once that is known, an edit asks the store nothing, and what looks like guidelines goes through (T-280)', {}, async ($, on) => {
  mock.clock(on, { now: NOW })
  const w = world(on, { store: new Map([['option.language', 'en']]) })
  let asked = 0
  // The world looks at it at each question to the store.
  Object.defineProperty(w, 'until', { get: () => void asked++ })
  on('tool.call', { tool: 'Edit' }, () => ({ result: 'ok' }) as never)
  const costs: number[] = []
  for (const path of [RULES, 'C:/work/acme/coupon.js', RULES]) {
    const before = asked
    expect(JSON.stringify(await $.tool.call({ tool: 'Edit', file_path: path, old_string: 'a', new_string: 'b' } as never))).toContain('ok')
    costs.push(asked - before)
  }
  expect(costs[0]).toBeGreaterThan(0)
  expect(costs.slice(1)).toEqual([0, 0])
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

// ── Two windows: a terminal, whose /config lists the options, and the desktop app's, whose does not ──

for (const { name, ask, type, on: off, off: on } of cases.filter(one => one.value === false)) {
  const row = `project-pm.${name}`
  const key = `option.${name}`
  /** What a switch does while it is on, in the plugin's window: a request, or a dispatch held. */
  const isAtWork = async ($: Engine, w: World, clock: ReturnType<typeof mock.clock>) => {
    if (name === 'powerSaving') return (await dispatch($, `T-01 ${clock.now()}`)).deny !== undefined
    const count = name === 'autoUpdate' ? updates : questions
    const before = count(w)
    w.store.delete('newVersionAsked')
    await pass(clock, 70 * MINUTE)

    return count(w) > before
  }
  const two = (what: string, isLoadedOn: boolean, body: TestBody) => test(`${name}, a terminal and the desktop app: ${what}`, { [name]: isLoadedOn }, body)

  for (const how of ['says', 'menu'] as const) {
    const by = how === 'says' ? 'by /pm or on the board' : 'in the /config menu'
    two(`turned off in the terminal ${by}, the desktop window that is open stops`, true, async ($, on_) => {
      const clock = mock.clock(on_, { now: NOW })
      const w = world(on_, { platform: name === 'powerSaving' ? 'linux' : 'windows' })
      await $.session.start(START)
      expect(await isAtWork($, w, clock)).toBe(true)
      const rows = new Map<string, unknown>([[row, true]])
      expect((await windowOf(w, { rows })[how](name, false)) ?? {}).not.toHaveProperty('deny')
      expect([rows.get(row), w.store.get(key)]).toEqual([false, false])
      expect(await pm($, ask)).toMatch(off)
      expect(await isAtWork($, w, clock)).toBe(false)
    })

    two(`off in the desktop app already, the terminal still shows on: turned off there too ${by}, it stays off; on again there, it is on`, true, async ($, on_) => {
      const clock = mock.clock(on_, { now: NOW })
      const w = world(on_, { platform: name === 'powerSaving' ? 'linux' : 'windows' })
      await $.session.start(START)
      await pm($, type)
      const rows = new Map<string, unknown>([[row, true]])
      const terminal = windowOf(w, { rows })
      await terminal[how](name, false)
      expect([rows.get(row), w.store.get(key)]).toEqual([false, false])
      expect(await pm($, ask)).toMatch(off)
      expect(await isAtWork($, w, clock)).toBe(false)
      await terminal[how](name, true)
      expect([rows.get(row), w.store.has(key)]).toEqual([true, false])
    })

    two(`turned on in the desktop app and off in the terminal ${by}: the desktop window stops`, false, async ($, on_) => {
      const clock = mock.clock(on_, { now: NOW })
      const w = world(on_, { platform: name === 'powerSaving' ? 'linux' : 'windows' })
      await $.session.start(START)
      await pm($, type.replace('off', 'on'))
      const rows = new Map<string, unknown>([[row, true]])
      await windowOf(w, { rows })[how](name, false)
      expect(await pm($, ask)).toMatch(off)
      expect(await isAtWork($, w, clock)).toBe(false)
    })

    for (const isOld of [false, true]) {
      two(`refused in the terminal ${by} while the desktop app saves: the desktop app's word stays${isOld ? ' (an engine without versions)' : ''}`, true, async ($, on_) => {
        mock.clock(on_, { now: NOW })
        const w = world(on_)
        await $.session.start(START)
        const desk = windowOf(w)
        const rows = new Map<string, unknown>([[row, true]])
        const terminal = windowOf(w, { rows, deny: 'Acme rules keep this setting', isOld })
        // Turning it on takes the older "on" away meanwhile.
        w.store.set(key, true)
        terminal.own.whileAsked = () => desk.says(name, false)
        await terminal[how](name, true)
        expect(w.store.get(key)).toBe(false)
        w.store.set(key, false)
        terminal.own.whileAsked = () => desk.says(name, true)
        await terminal[how](name, false)
        expect(w.store.get(key)).toBe(true)
        if (isOld) return
        // Both turn it off: what the desktop app wrote looks the same, and is its own all the same.
        w.store.set(key, true)
        terminal.own.whileAsked = () => desk.says(name, false)
        await terminal[how](name, false)
        expect(w.store.get(key)).toBe(false)
      })

      two(`refused in the terminal ${by}, nothing is left of it${isOld ? ' (an engine without versions)' : ''}`, true, async ($, on_) => {
        mock.clock(on_, { now: NOW })
        const w = world(on_)
        await $.session.start(START)
        const terminal = windowOf(w, { rows: new Map([[row, true]]), deny: 'Acme rules keep this setting', isOld })
        await terminal[how](name, false)
        expect(w.store.has(key)).toBe(false)
        for (const kept of [true, false]) {
          w.store.set(key, kept)
          await terminal[how](name, !kept)
          expect(w.store.get(key)).toBe(kept)
        }
      })
    }
  }

  for (const isLoadedOn of [true, false]) {
    test(`${name}, two terminals: turned off and on again in the other, this one is on again (loaded ${isLoadedOn ? 'on' : 'off'})`, { [name]: isLoadedOn }, async ($, on_) => {
      mock.clock(on_, { now: NOW })
      const w = world(on_, { rows: new Map([[row, isLoadedOn]]) })
      await $.session.start(START)
      const other = windowOf(w, { rows: w.rows! })
      await other.menu(name, false)
      expect(await pm($, ask)).toMatch(off)
      await other.menu(name, true)
      expect(await pm($, ask)).toMatch(on)
    })
  }

  test(`${name}, two terminals at once: whoever is refused, or comes last, a switch that is off is off in the desktop app too`, { [name]: true }, async ($, on_) => {
    mock.clock(on_, { now: NOW })
    const w = world(on_)
    await $.session.start(START)
    const rows = new Map<string, unknown>([[row, true]])
    const [one, other] = [windowOf(w, { rows, deny: 'Acme rules keep this setting' }), windowOf(w, { rows })]
    // Both turn it off, and the first is refused: the other's word is its own, though it looks the same.
    one.own.whileAsked = () => other.says(name, false)
    await one.menu(name, false)
    expect([rows.get(row), w.store.get(key)]).toEqual([false, false])
    expect(await pm($, ask)).toMatch(off)
    // On in the other meanwhile, and off after all: the row is off, and the store says so.
    rows.set(row, true)
    delete one.own.deny
    one.own.whileAsked = () => other.says(name, true)
    await one.menu(name, false)
    expect([rows.get(row), w.store.get(key)]).toEqual([false, false])
  })

  test(`${name}: the engine may load the mod anew the moment the row has changed: off, the store has said so by then`, { [name]: true }, async ($, on_) => {
    mock.clock(on_, { now: NOW })
    const w = world(on_)
    await $.session.start(START)
    const rows = new Map<string, unknown>([[row, true]])
    const terminal = windowOf(w, { rows })
    let atChange: unknown
    terminal.own.whileAsked = () => (atChange = w.store.get(key))
    await terminal.menu(name, false)
    expect(atChange).toBe(false)
    terminal.own.whileAsked = () => (atChange = w.store.has(key))
    await terminal.menu(name, true)
    expect(atChange).toBe(false)
  })

  for (const how of ['says', 'menu'] as const) {
    kitTest(`T-174: ${name}, two terminals: turning it on is refused in one just as the other turns it on (${how}): the older "off" does not come back`, { timeoutMs: 30_000, options: { language: 'en', [name]: false } }, async ($, on_) => {
      mock.clock(on_, { now: NOW })
      const w = world(on_, { store: new Map<string, unknown>([[key, false], ['option.powerSaving.row', 'acme-before']]) })
      await $.session.start(START)
      const rows = new Map<string, unknown>([[row, false]])
      const [one, other] = [windowOf(w, { rows, deny: 'Acme rules keep this setting' }), windowOf(w, { rows })]
      let word: unknown
      one.own.whileAsked = async () => {
        await other[how](name, true)
        word = w.store.get('option.powerSaving.row')
      }
      await one[how](name, true)
      expect([rows.get(row), w.store.has(key), (await other.reads(name as 'autoUpdate'))?.isOn]).toEqual([true, false, true])
      // What tells the desktop app's windows of it is the other terminal's too.
      expect([w.store.get('option.powerSaving.row'), word === 'acme-before']).toEqual([word, name !== 'powerSaving'])
    })

    kitTest(`T-174: ${name}, two terminals: turned off in one, and on in the other the moment that was saved (${how}): it is on`, { timeoutMs: 30_000, options: { language: 'en', [name]: true } }, async ($, on_) => {
      mock.clock(on_, { now: NOW })
      const w = world(on_)
      await $.session.start(START)
      const rows = new Map<string, unknown>([[row, true]])
      const [one, other] = [windowOf(w, { rows }), windowOf(w, { rows })]
      one.own.onceSaved = () => other[how](name, true)
      await one[how](name, false)
      expect([rows.get(row), w.store.has(key), (await one.reads(name as 'autoUpdate'))?.isOn]).toEqual([true, false, true])
    })
  }

  for (const held of [true, false]) {
    test(`${name}: a row an organization holds ${held ? 'on' : 'off'} counts, whatever the store keeps, and a change is said not to be saved`, { [name]: held }, async ($, on_) => {
      const clock = mock.clock(on_, { now: NOW })
      const w = world(on_, { rows: new Map([[row, held]]), locked: new Set([row]), store: new Map([[key, !held]]), platform: name === 'powerSaving' ? 'linux' : 'windows' })
      await $.session.start(START)
      expect(await pm($, ask)).toMatch(held ? on : off)
      expect(await isAtWork($, w, clock)).toBe(held)
      const said = await pm($, held ? type : type.replace('off', 'on'))
      expect(said).toMatch(REFUSAL)
      expect(said).toContain('set by your organization')
      // The store is as it was: it says what the desktop app goes by.
      expect([w.rows!.get(row), w.store.get(key)]).toEqual([held, !held])
      expect(await pm($, ask)).toMatch(held ? on : off)
    })
  }
}

kitTest('T-174: the language refused in one terminal just as another saves one: the older one the store kept does not come back', { timeoutMs: 30_000 }, async ($, on) => {
  mock.clock(on, { now: NOW })
  const w = world(on, { store: new Map([['option.language', 'en']]) })
  await $.session.start(START)
  const rows = new Map<string, unknown>([['project-pm.language', 'auto']])
  const [one, other] = [windowOf(w, { rows, deny: 'Acme rules keep this setting' }), windowOf(w, { rows })]
  one.own.whileAsked = () => other.says('language', 'zh-TW')
  await one.says('language', 'auto')
  expect([rows.get('project-pm.language'), w.store.has('option.language')]).toEqual(['zh-TW', false])
})

/** Changed in a terminal while the store cannot be written (T-174): `isTold` says whether that would have reached the desktop app's open windows through it. */
for (const lang of ['zh-TW', 'en'] as const)
  for (const [name, value, isTold] of [['autoUpdate', false, true], ['newVersionNotice', false, true], ['powerSaving', false, true], ['powerSaving', true, true], ['autoUpdate', true, false], ['language', 'auto', false]] as const)
    for (const isShut of [true, false])
      kitTest(`T-174 (${lang}): ${name} set to ${value} in a terminal, the store ${isShut ? 'cannot be written' : 'as ever'}: ${isShut && isTold ? 'one sentence says that open desktop windows do not know of it' : 'nothing more is said'}`, { timeoutMs: 30_000, options: { language: lang, ...(name === 'language' ? {} : { [name]: !value }) } }, async ($, on) => {
        mock.clock(on, { now: NOW })
        const row = `project-pm.${name}`
        const w = world(on, { rows: new Map<string, unknown>([[row, typeof value === 'boolean' ? !value : 'en']]), isStoreShut: { write: isShut } })
        await $.session.start(START)
        const previous = w.rows!.get(row)
        await $.config.set({ key: row, value, previous, provider: { plugin: 'project-pm', tier: 'user' }, origin: { kind: 'composer' } } as never)
        expect(w.rows!.get(row)).toBe(value)
        const about = w.toasts.filter(text => (lang === 'en' ? /desktop app/ : /桌面版/).test(text))
        expect(about.length).toBe(isShut && isTold ? 1 : 0)
      })

test('a text an organization holds counts over the store’s', { context: '150k 250k' }, async ($, on) => {
  mock.clock(on, { now: NOW })
  world(on, { rows: new Map([['project-pm.context', '150k 250k']]), locked: new Set(['project-pm.context']), store: new Map([['option.context', '400k 500k']]) })
  await $.session.start(START)
  expect(await pm($, 'context')).toMatch(/150k 250k/)
  expect(await pm($, 'context 300k 400k')).toMatch(REFUSAL)
  expect(await pm($, 'context')).toMatch(/150k 250k/)
})

test('a row an organization holds and that cannot be set at all is said to be held, not to be tried again', { guidelines: RULES }, async ($, on) => {
  mock.clock(on, { now: NOW })
  const w = world(on, { rows: new Map([['project-pm.guidelines', RULES]]), locked: new Set(['project-pm.guidelines']), isSetBroken: true })
  await $.session.start(START)
  const said = await pm($, 'guidelines off')
  expect(said).toMatch(REFUSAL)
  expect(said).toMatch(/organization holds this setting/)
  expect(await pm($, 'guidelines')).toContain(RULES)
  expect(w.store.has('option.guidelines')).toBe(false)
})

test('the first thing after a reload is an agent of the PM’s: it is given the guidelines the store keeps', {}, async ($, on) => {
  mock.clock(on, { now: NOW })
  world(on, { store: new Map([['option.guidelines', RULES]]) })
  // Who the session is outlives the reload; what the store keeps is not read yet.
  on('state.get', { plugin: 'project-pm', key: 'me' }, async ($, e, next) => {
    const got = (await next(e)) as { value: object }

    return { ...got, value: { ...got.value, value: { id: 'local_pm', isPm: true, projectKey: KEY, projectName: 'Acme Shop', projectPath: PROJECT } } } as never
  })
  let prompt = ''
  on('agent.spawn', ($, e) => {
    prompt = e.prompt

    return { model: 'claude-opus-5-6' } as never
  })
  await $.agent.spawn({ tool_use_id: 'call-1', prompt: 'Look', description: 'T-01 Look', subagentType: 'Explore', provider: { plugin: 'engine', tier: 'core' }, parentModel: 'claude-opus-5-6', background: true, fork: false } as never)
  expect(prompt).toContain('one thing a commit')
})

for (const isLoadedOn of [false, true]) {
  test(`the store cannot be read, and the mod was loaded with automatic updates ${isLoadedOn ? 'on' : 'off'}: a download kept is left alone`, { autoUpdate: isLoadedOn }, async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    const w = world(on, { isStoreShut: { read: true }, store: new Map([['option.autoUpdate', true]]), download: 'auto-local_gone-project-pm-1.2.0.exe' })
    await $.session.start(START)
    await pass(clock, 20 * MINUTE)
    expect(w.emptied).toEqual([])
    // Read again, it goes by what is kept there: off now, it is emptied.
    w.store.set('option.autoUpdate', false)
    w.isStoreShut.read = false
    await pass(clock, 20 * MINUTE)
    expect(w.emptied.length).toBeGreaterThan(0)
  })
}

kitTest('T-170: with the options as they come, nothing is kept in the store for them, and the board downloads nothing', { timeoutMs: 60_000 }, async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  const w = world(on)
  await $.session.start(START)
  await pass(clock, 20 * MINUTE)
  expect([...w.store.keys()].filter(key => key.startsWith('option.'))).toEqual([])
  expect([updates(w), questions(w)]).toEqual([0, 1])
  expect(w.toasts).toEqual([])
})

// ── The settings page's switches (T-179): each saved in two places, on two surfaces, with another window open beside it ──

const SWITCHES = [
  { name: 'autoUpdate', key: 'setup:auto', on: ['setup:auto', 'setup:auto-yes'], ask: 'auto-update', says: /^Automatic updates: (on|off)\./ },
  { name: 'powerSaving', key: 'power:switch', on: ['power:switch'], ask: 'power', says: /mode: (on|off)\./i },
  { name: 'newVersionNotice', key: 'version:switch', on: ['version:switch'], ask: 'new-version', says: /^Notice of new versions: (on|off)\./ },
] as const
const settingsOf = async ($: Engine, surface: 'desktop' | 'terminal') => {
  const ui = await $.ui.mount({ plugin: 'project-pm', surface, component: 'Pane', requestId: 'project-pm', props: { title: 'PM', isFocused: false, bodyColumns: 44, placement: 'dock', scroll: { offset: 0, bodyRows: 60 } } } as never)
  await ui.press({ key: 'tab:settings' })

  return ui
}

for (const one of SWITCHES)
  for (const surface of ['desktop', 'terminal'] as const)
    for (const wanted of [true, false]) {
      const how = wanted ? 'on' : 'off'
      const row = `project-pm.${one.name}`
      const loaded = { language: 'en', [one.name]: !wanted }
      /** A desktop window's `/config` lists nothing of the plugin's; every terminal has the same rows. */
      const rowsOf = () => (surface === 'desktop' ? null : new Map<string, unknown>([[row, !wanted]]))
      const label = async (ui: Awaited<ReturnType<typeof settingsOf>>) => /\b(on|off)$/i.exec(String((await ui.find({ key: one.key }))?.props.label).trim())?.[1]?.toLowerCase()

      kitTest(`T-179 (${one.name}, ${surface}, ${how}): pressed on the settings page it is saved, shown, and so in another window`, { timeoutMs: 60_000, options: loaded }, async ($, on) => {
        const clock = mock.clock(on, { now: NOW })
        const w = world(on, { rows: rowsOf() })
        const other = windowOf(w, w.rows ? { rows: w.rows } : {})
        await $.session.start({ ...START, surface })
        await clock.advance(2_000)
        const ui = await settingsOf($, surface)
        expect(await label(ui)).toBe(wanted ? 'off' : 'on')
        for (const key of wanted ? one.on : [one.key]) await ui.press({ key })
        expect(await label(ui)).toBe(how)
        expect(one.says.exec(await pm($, one.ask))?.[1]?.toLowerCase()).toBe(how)
        expect((await ui.find({ key: 'notice' }))?.props.borderColor).toBe('success')
        // Where each surface keeps it, and what the window beside this one reads there.
        if (surface === 'desktop') expect(w.store.get(`option.${one.name}`)).toBe(wanted)
        else expect(w.rows!.get(row)).toBe(wanted)
        expect((await other.reads(one.name))?.isOn).toBe(wanted)
        await ui.unmount()
      })

      kitTest(`T-179 (${one.name}, ${surface}, ${how}): changed in another window, the page here follows, and what it said of it goes`, { timeoutMs: 60_000, options: loaded }, async ($, on) => {
        const clock = mock.clock(on, { now: NOW })
        const w = world(on, { rows: rowsOf() })
        await $.session.start({ ...START, surface })
        await clock.advance(2_000)
        const ui = await settingsOf($, surface)
        // Not saved here first: that is said, and the switch stays as it was.
        w.isStoreShut = { write: true }
        w.isSetBroken = true
        for (const key of wanted ? one.on : [one.key]) await ui.press({ key })
        expect((await ui.find({ key: 'notice' }))?.props.borderColor).toBe('error')
        expect(await label(ui)).toBe(wanted ? 'off' : 'on')
        w.isStoreShut = {}
        w.isSetBroken = false
        expect(await windowOf(w, w.rows ? { rows: w.rows } : {}).says(one.name, wanted)).toBe(null)
        await pass(clock, MINUTE)
        // A row turned on elsewhere holds once the engine loads the mod anew with it, as it does: until then nothing here is turned on.
        // Power saving holds at once in every open window (T-181).
        const isNow = surface === 'terminal' && wanted && one.name !== 'powerSaving' ? 'off' : how
        expect(await label(ui)).toBe(isNow)
        if (isNow === how) expect(await ui.find({ key: 'notice' })).toBeUndefined()
        await ui.unmount()
      })
    }

for (const one of SWITCHES)
  kitTest(`T-179 (${one.name}): turned off in a terminal, the desktop app's page beside it is off too; turned on in the desktop app, a terminal goes by it`, { timeoutMs: 60_000, options: { language: 'en', [one.name]: true } }, async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    const w = world(on)
    const rows = new Map<string, unknown>([[`project-pm.${one.name}`, true]])
    const terminal = windowOf(w, { rows })
    await $.session.start(START)
    await clock.advance(2_000)
    const ui = await settingsOf($, 'desktop')
    const label = async () => String((await ui.find({ key: one.key }))?.props.label)
    expect(await label()).toMatch(/on$/i)
    expect(await terminal.says(one.name, false)).toBe(null)
    await pass(clock, MINUTE)
    expect(await label()).toMatch(/off$/i)
    for (const key of one.on) await ui.press({ key })
    expect(await label()).toMatch(/on$/i)
    expect((await terminal.reads(one.name))?.isOn).toBe(true)
    await ui.unmount()
  })

// ── What the board says of a press that failed (T-178): until the same thing has worked, or the mod is loaded anew ──

type Said = { tone: string; text: string; topic?: string; others?: { text: string }[]; isKept?: boolean } | null
/** The board's box as the engine holds it; `held` is what the copy of the mod before this one left there. */
const boxOf = (on: On, held?: Said) => {
  const box: { now: Said } = { now: held ?? null }
  let isWritten = held === undefined
  on('state.get', { plugin: 'project-pm', key: 'notice' }, async ($, e, next) => {
    const got = (await next(e)) as { value: object }

    return (isWritten ? got : { ...got, value: { ...got.value, value: held } }) as never
  })
  on('state.set', { plugin: 'project-pm', key: 'notice' }, ($, e, next) => {
    isWritten = true
    box.now = (e as unknown as { value: Said }).value

    return next(e)
  })

  return box
}
const fromBefore = (name: string, held: Said, body: (at: { $: Engine; box: { now: Said }; seen: () => Promise<string | undefined> }) => Promise<void>) =>
  kitTest(`T-178: ${name}`, { timeoutMs: 60_000, options: { language: 'en' } }, async ($, on) => {
    mock.clock(on, { now: NOW })
    const box = boxOf(on, held)
    world(on)
    const seen = async () => {
      const ui = await paneOf($)
      const isShown = !!(await ui.find({ key: 'notice' }))
      const drawn = JSON.stringify(await ui.drawn())
      await ui.unmount()

      return isShown ? drawn : undefined
    }
    await body({ $, box, seen })
  })

for (const [what, held] of [
  ['by an older version, with no topic', { tone: 'bad', text: 'Acme: not saved' }],
  ['by this one', { tone: 'bad', text: 'Acme: not saved', topic: 'option:autoUpdate', others: [{ text: 'Acme: not opened' }] }],
] as const)
  fromBefore(`a failure said before an update or a reload ${what} is not shown after it, before the first prompt nor after the start`, held as unknown as Said, async ({ $, box, seen }) => {
    // Drawn before any hook of this copy has run: the board is what the person looks at first.
    expect(await seen()).toBeUndefined()
    await $.session.start(START)
    expect(await seen()).toBeUndefined()
    expect(box.now).toBe(null)
  })

fromBefore('a success said right before a reload, as by a switch saved in /config, is still shown after it', { tone: 'good', text: 'Acme: saved', topic: 'option:autoUpdate' }, async ({ $, seen }) => {
  await $.session.start(START)
  expect(await seen()).toContain('Acme: saved')
})

fromBefore('what is unresolved stays through the reload that the mod’s own saving brings, and goes at the next one', { tone: 'bad', text: 'Acme: not opened', topic: 'web', isKept: true }, async ({ $, box, seen }) => {
  expect(await seen()).toContain('Acme: not opened')
  await $.session.start(START)
  expect(await seen()).toContain('Acme: not opened')
  expect(box.now?.isKept).toBe(undefined)
})

for (const surface of ['desktop', 'terminal'] as const) {
  const rowsOf = () => (surface === 'desktop' ? null : new Map<string, unknown>(SWITCHES.map(one => [`project-pm.${one.name}`, false])))
  const off = { language: 'en', autoUpdate: false, powerSaving: false, newVersionNotice: false }
  const shut = (w: World, isShut: boolean) => Object.assign(w, { isStoreShut: isShut ? { write: true } : {}, isSetBroken: isShut })

  for (const one of SWITCHES)
    kitTest(`T-178 (${one.name}, ${surface}): not saved by its switch, then saved by the command itself: the failure goes`, { timeoutMs: 60_000, options: off }, async ($, on) => {
      const clock = mock.clock(on, { now: NOW })
      const w = world(on, { rows: rowsOf() })
      await $.session.start({ ...START, surface })
      await clock.advance(2_000)
      const ui = await settingsOf($, surface)
      shut(w, true)
      for (const key of one.on) await ui.press({ key })
      expect((await ui.find({ key: 'notice' }))?.props.borderColor).toBe('error')
      // Not saved by the command either: still there.
      expect(await pm($, `${one.ask} on`)).toMatch(REFUSAL)
      expect((await ui.find({ key: 'notice' }))?.props.borderColor).toBe('error')
      shut(w, false)
      expect(await pm($, `${one.ask} on`)).not.toMatch(REFUSAL)
      expect(await ui.find({ key: 'notice' })).toBeUndefined()
      await ui.unmount()
    })

  kitTest(`T-178 (${surface}): automatic updates not saved, then power saving turned on: the failure stays, until automatic updates are saved`, { timeoutMs: 60_000, options: off }, async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    const box = boxOf(on)
    const w = world(on, { rows: rowsOf() })
    await $.session.start({ ...START, surface })
    await clock.advance(2_000)
    const ui = await settingsOf($, surface)
    const color = async () => (await ui.find({ key: 'notice' }))?.props.borderColor
    shut(w, true)
    for (const key of SWITCHES[0].on) await ui.press({ key })
    const { text } = box.now!
    shut(w, false)
    await ui.press({ key: 'power:switch' })
    expect(await color()).toBe('error')
    expect(box.now).toMatchObject({ tone: 'bad', text, topic: 'option:autoUpdate' })
    // Saved as a /config row, the engine loads the mod anew: it is to stay through that.
    expect(!!box.now!.isKept).toBe(surface === 'terminal')
    for (const key of SWITCHES[0].on) await ui.press({ key })
    expect(await color()).toBe('success')
    expect(JSON.stringify(box.now)).not.toContain(text)
    await ui.unmount()
  })
}

// ── The mark that keeps what is unresolved through the reload of the mod's own saving (T-183) ──

for (const [what, begin] of [
  ['is refused', (w: World) => Object.assign(w, { deny: 'Acme rules keep this setting' })],
  ['fails', (w: World) => Object.assign(w, { isSetBroken: true })],
  ['changes nothing', (w: World) => w.rows!.set('project-pm.powerSaving', true)],
] as const)
  for (const how of ['/pm', 'the /config menu'] as const)
    kitTest(`T-183: a saving that ${what} (${how}) brings no reload: what is unresolved is not marked to stay through one`, { timeoutMs: 60_000, options: { language: 'en', autoUpdate: false, powerSaving: false } }, async ($, on) => {
      const clock = mock.clock(on, { now: NOW })
      const box = boxOf(on)
      const row = 'project-pm.powerSaving'
      const w = world(on, { rows: new Map<string, unknown>([['project-pm.autoUpdate', false], [row, false]]) })
      await $.session.start({ ...START, surface: 'terminal' })
      await clock.advance(2_000)
      const ui = await settingsOf($, 'terminal')
      w.isSetBroken = true
      for (const key of SWITCHES[0].on) await ui.press({ key })
      w.isSetBroken = false
      const { text } = box.now!
      expect(box.now).toMatchObject({ tone: 'bad', topic: 'option:autoUpdate' })
      begin(w)
      if (how === '/pm') await pm($, 'power on')
      else await $.config.set({ key: row, value: true, previous: w.rows!.get(row), provider: { plugin: 'project-pm', tier: 'user' }, origin: { kind: 'composer' } } as never).catch(() => undefined)
      expect(JSON.stringify(box.now)).toContain(text)
      expect(box.now!.isKept).toBe(undefined)
      await ui.unmount()
    })

kitTest('T-183: saved in a terminal, and no reload comes: a minute later what is unresolved is no longer marked, and is still there', { timeoutMs: 60_000, options: { language: 'en', autoUpdate: false, powerSaving: false } }, async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  const box = boxOf(on)
  const w = world(on, { rows: new Map<string, unknown>([['project-pm.autoUpdate', false], ['project-pm.powerSaving', false]]) })
  await $.session.start({ ...START, surface: 'terminal' })
  await clock.advance(2_000)
  const ui = await settingsOf($, 'terminal')
  w.isSetBroken = true
  for (const key of SWITCHES[0].on) await ui.press({ key })
  w.isSetBroken = false
  await ui.press({ key: 'power:switch' })
  expect(box.now).toMatchObject({ topic: 'option:autoUpdate', isKept: true })
  await pass(clock, 2 * MINUTE)
  expect(box.now).toMatchObject({ tone: 'bad', topic: 'option:autoUpdate' })
  expect(box.now!.isKept).toBe(undefined)
  await ui.unmount()
})

kitTest('T-183: one option saved, and another refused before the reload comes: what is unresolved is still marked to stay', { timeoutMs: 60_000, options: { language: 'en', autoUpdate: false, powerSaving: false } }, async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  const box = boxOf(on)
  const w = world(on, { rows: new Map<string, unknown>([['project-pm.autoUpdate', false], ['project-pm.powerSaving', false]]) })
  await $.session.start({ ...START, surface: 'terminal' })
  await clock.advance(2_000)
  const ui = await settingsOf($, 'terminal')
  // Nothing is said yet as the first is saved: the mark is not the box's alone.
  await ui.press({ key: 'power:switch' })
  await ui.press({ key: 'notice:close' })
  w.deny = 'Acme rules keep this setting'
  for (const key of SWITCHES[0].on) await ui.press({ key })
  expect(box.now).toMatchObject({ tone: 'bad', topic: 'option:autoUpdate', isKept: true })
  await ui.unmount()
})

for (const one of SWITCHES)
  kitTest(`T-183 (${one.name}): not saved by its switch, then saved in the /config menu of the same terminal: the failure goes`, { timeoutMs: 60_000, options: { language: 'en', [one.name]: false } }, async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    const box = boxOf(on)
    const row = `project-pm.${one.name}`
    const w = world(on, { rows: new Map<string, unknown>([[row, false]]) })
    await $.session.start({ ...START, surface: 'terminal' })
    await clock.advance(2_000)
    const ui = await settingsOf($, 'terminal')
    w.isSetBroken = true
    for (const key of one.on) await ui.press({ key })
    w.isSetBroken = false
    expect(box.now).toMatchObject({ tone: 'bad', topic: `option:${one.name}` })
    await $.config.set({ key: row, value: true, previous: false, provider: { plugin: 'project-pm', tier: 'user' }, origin: { kind: 'composer' } } as never)
    expect([w.rows!.get(row), box.now]).toEqual([true, null])
    await ui.unmount()
  })

// ── A switch, wherever it is changed and wherever it is looked at (T-174) ──

for (const one of SWITCHES)
  for (const where of ['desktop', 'terminal'] as const)
    for (const wanted of [true, false])
      for (const open of ['desktop', 'terminal'] as const) {
        // A row turned on in a terminal reaches this window with the reload it brings, and a desktop window with the next start.
        // Power saving reaches both at once (T-181).
        const doesFollow = !(where === 'terminal' && wanted && one.name !== 'powerSaving')
        kitTest(`T-174 (${one.name}): turned ${wanted ? 'on' : 'off'} in the ${where}, the ${open} window that is open ${doesFollow ? 'follows, and what it had said of it goes' : 'stays off until it is loaded anew'}; what is saved says ${wanted ? 'on' : 'off'}`, { timeoutMs: 60_000, options: { language: 'en', [one.name]: !wanted } }, async ($, on) => {
          const clock = mock.clock(on, { now: NOW })
          const box = boxOf(on)
          const row = `project-pm.${one.name}`
          const rows = new Map<string, unknown>([[row, !wanted]])
          const w = world(on, { rows: open === 'terminal' ? rows : null })
          await $.session.start({ ...START, surface: open })
          await clock.advance(2_000)
          const ui = await settingsOf($, open)
          const label = async () => /\b(on|off)$/i.exec(String((await ui.find({ key: one.key }))?.props.label).trim())?.[1]?.toLowerCase()
          Object.assign(w, { isStoreShut: { write: true }, isSetBroken: true })
          for (const key of wanted ? one.on : [one.key]) await ui.press({ key })
          expect(box.now).toMatchObject({ tone: 'bad', topic: `option:${one.name}` })
          Object.assign(w, { isStoreShut: {}, isSetBroken: false })
          expect(await windowOf(w, where === 'terminal' ? { rows } : {}).says(one.name, wanted)).toBe(null)
          await pass(clock, MINUTE)
          expect(await label()).toBe(doesFollow === wanted ? 'on' : 'off')
          if (doesFollow) expect(box.now).toBe(null)
          // A window opened from now on, of either kind.
          expect((await windowOf(w, { rows }).reads(one.name))?.isOn).toBe(wanted)
          if (where === 'desktop' || !wanted) expect((await windowOf(w).reads(one.name))?.isOn).toBe(wanted)
          await ui.unmount()
        })
      }

// Claude's desktop app takes a text of 24 characters or fewer without a blank for one word, and never breaks it, whatever
// `wrap` says (as read in its own code, 20.10192): in a narrow panel the end of a Chinese sentence is cut off. So what the
// setup card says is short enough for any panel, longer than that, or has a blank in it.
kitTest('T-257: no sentence of the setup card is one the desktop app would not wrap', async () => {
  const isOneWord = (text: string) => text.length > 14 && text.length <= 24 && !/\s/.test(text)
  const cut = Object.values(MESSAGES).flatMap(said => Object.entries(said).filter(([key, text]) => /^(?:auto|setup)\./.test(key) && !['auto.notSaved', 'setup.removedBut'].includes(key) && isOneWord(text)))
  expect(cut).toEqual([])
})
