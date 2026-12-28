// T-181: power saving by itself where the computer has a battery, by the PM's own session: on without being asked and
// off for good once the person says so; held by the charge and not by the plug; the PM told once to go slower; and one
// switch in every window. The engine, the computer and the clock are made up (Acme Shop).
import type { EngineInterface, On } from 'claude-code'
import { expect, mock, test as kitTest } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'

import { setLang, t } from '../hooks/messages'
import { menuSaves, saveOption } from '../hooks/options'
import { keyFile, projectKey } from '../hooks/sessions'

const NOW = Date.UTC(2026, 11, 1, 12)
const MINUTE = 60_000
const POLL = 30_000
const PROJECT = '/work/acme-shop'
const PROJECT_FILE = `/home/dev/.claude/project-pm/projects/${keyFile(projectKey(PROJECT))}.json`
const START = { cwd: PROJECT, surface: 'desktop', isInteractive: true } as const
const ROW = 'project-pm.powerSaving'
const KEY = 'option.powerSaving'

type System = 'windows' | 'macos' | 'linux'
/** What each system says of its battery; null: it has none. The first is plugged in and says that it charges. */
const SAYS: Record<System, (percent: number | null, isPluggedIn: boolean) => string> = {
  windows: (percent, isPluggedIn) => `${percent === null ? '' : `battery ${percent} ${isPluggedIn ? 6 : 1}\r\n`}cores 8\r\n`,
  macos: (percent, isPluggedIn) => `Now drawing from '${isPluggedIn ? 'AC' : 'Battery'} Power'\n${percent === null ? '' : ` -InternalBattery-0 (id=1)\t${percent}%; ${isPluggedIn ? 'charging' : 'discharging'}; 1:10 remaining present: true\n`}cores 8\n`,
  linux: (percent, isPluggedIn) => `${percent === null ? '' : `supply|Battery|||${percent}|${isPluggedIn ? 'Charging' : 'Discharging'}\n`}cores 8\n`,
}

type World = {
  system: System
  /** The charge; null: no battery. */
  percent: number | null
  isPluggedIn: boolean
  /** The computer does not answer at all. */
  isSilent: boolean
  /** The mod's store cannot be read. */
  isStoreShut: boolean
  looks: number
  isOpen: boolean
  /** The mod's store, one for every window of the computer. */
  store: Map<string, unknown>
  /** The /config rows a terminal lists; null: the desktop app lists none. */
  rows: Map<string, unknown> | null
  started: string[]
  toasts: string[]
  /** What the model read beside the prompts. */
  told: string[]
  /** The prompt is not taken by the engine. */
  isDropped: boolean
  /** This session, as the desktop app names it. */
  id: string
}

function world(on: On, given: Partial<World> = {}): World {
  const w: World = { system: 'windows', percent: 90, isPluggedIn: true, isSilent: false, isStoreShut: false, looks: 0, isOpen: false, store: new Map(), rows: null, started: [], toasts: [], told: [], isDropped: false, id: 'local_pm', ...given }
  const files = new Map([[PROJECT_FILE, JSON.stringify({ key: projectKey(PROJECT), name: 'Acme Shop', path: PROJECT, pmId: 'local_pm', isDismissed: false, ledger: [], nextId: 1 })]])
  const norm = (path: string) => path.replace(/\\/g, '/').replace(/^.*?(?=\/(?:home\/dev|work)\/)/, '')
  mock.env(on, { HOME: '/home/dev' })
  on('session.start', ($, e) => ({ cwd: e.cwd }))
  on('session.cwd', () => ({ value: PROJECT }))
  on('session.id', () => ({ value: 'recpm' }))
  on('session.info', () => ({ value: { platform: w.system, transcriptPath: '' } }) as never)
  on('session.usage', () => ({ value: { startedAt: NOW, context: {}, rateLimits: [] } }) as never)
  on('command.register', ($, e) => ({ value: { command: e.name } }))
  on('tool.register', ($, e) => ({ value: { tool: `mcp__project-pm__${e.name}` } }))
  on('tool.list', () => ({ value: [] }))
  on('ui.log', () => ({ value: undefined }))
  on('ui.toast', ($, e) => {
    w.toasts.push(String((e as unknown as { text: string }).text))

    return { value: undefined } as never
  })
  on('ui.open', () => ({ value: { isPlaced: w.isOpen } }) as never)
  on('ui.panes', () => ({ value: w.isOpen ? [{ id: 'project-pm', title: 'PM', isShown: true, isFocused: false, isPlaced: true }] : [] }))
  on('store.get', ($, e) => {
    if (w.isStoreShut) throw new Error('EBUSY')

    return { value: w.store.get(e.key) } as never
  })
  on('store.set', ($, e) => {
    w.store.set(e.key, JSON.parse(JSON.stringify(e.value)))

    return { value: undefined } as never
  })
  on('store.delete', ($, e) => {
    w.store.delete(e.key)

    return { value: undefined } as never
  })
  on('store.keys', () => ({ value: [...w.store.keys()] }))
  on('config.list', () => ({ value: [...(w.rows ?? [])].map(([key, value]) => ({ key, label: key, kind: 'boolean', value, provider: { kind: 'plugin', name: 'project-pm' }, isLocked: false })) }) as never)
  on('config.set', ($, e) => {
    if (!w.rows?.has(e.key)) throw new Error(`project-pm: $.config.set: no /config row with key ${e.key}`)
    w.rows.set(e.key, e.value)

    return { value: e.value } as never
  })
  on('process.run', ($, e) => {
    if (!/Win32_Battery|pmset|power_supply/.test(e.argv.join(' '))) throw new Error('command not found')
    w.looks += 1
    if (w.isSilent) throw new Error('timed out')

    return { value: { exitCode: 0, stdout: SAYS[w.system](w.percent, w.isPluggedIn), stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  on('fs.exists', ($, e) => ({ value: files.has(norm(e.path)) }))
  on('fs.read', ($, e) => {
    const text = files.get(norm(e.path))
    if (text === undefined) throw new Error(`ENOENT ${e.path}`)

    return { value: text }
  })
  on('fs.stat', () => {
    throw new Error('ENOENT')
  })
  on('fs.write', ($, e) => {
    files.set(norm(e.path), e.text)

    return { value: undefined }
  })
  on('fs.list', () => ({ value: [] }))
  on('mcp.call', ($, e) => {
    const text = e.tool === 'get_session' ? JSON.stringify({ sessionId: w.id, title: 'PM', cwd: PROJECT }) : '[]'

    return { value: { content: [{ type: 'text' as const, text }], isError: false } }
  })
  on('prompt.submit', ($, e) => {
    if (w.isDropped) return { drop: 'not now' }
    w.told.push(...(e.context ?? []))

    return { text: e.text, context: e.context } as never
  })
  on('turn.complete', () => ({ text: '' }))
  on('tool.call', { tool: 'Agent' }, ($, e) => {
    w.started.push(String((e as unknown as { description: string }).description))

    return { result: { status: 'async_launched', isAsync: true, agentId: `a${w.started.length}` } } as never
  })
  on('tool.call', { tool: 'mcp__ccd_session__start_session' }, ($, e) => {
    w.started.push(String((e as unknown as { title: string }).title))

    return { result: 'Started local_new' } as never
  })

  return w
}

type Engine = Parameters<TestBody>[0]
type Clock = ReturnType<typeof mock.clock>
/**
 * Never chosen, unless `chosen` says what settings.json holds. The limit only stops a test that hangs: the hours some of
 * these go through took 28 seconds on GitHub's computers, and over 30 on a slow day.
 */
const test = (name: string, body: TestBody, chosen?: boolean) =>
  kitTest(`${name} (T-181)`, { timeoutMs: 120_000, options: { language: 'en', ...(chosen === undefined ? {} : { powerSaving: chosen }) } }, async ($, on) => {
    setLang('en')
    await body($, on)
  })
const agent = async ($: Engine) => (await $.tool.call({ tool: 'Agent', tool_use_id: 'call', description: 'T-01 Look', prompt: 'Look', subagent_type: 'Explore' } as never)) as { deny?: string; context?: readonly string[] }
const session = async ($: Engine) => (await $.tool.call({ tool: 'mcp__ccd_session__start_session', title: 'T-02', prompt: 'Go' } as never)) as { deny?: string; context?: readonly string[] }
const isHeld = async ($: Engine) => (await agent($)).deny !== undefined
const pm = async ($: Engine, args: string) => String(((await $.command.run({ command: 'pm', args } as never)) as { text?: unknown }).text)
const prompt = ($: Engine, text = 'Go on') => $.prompt.submit({ text, wait: false, origin: { kind: 'composer' } } as never)
const endTurn = async ($: Engine, clock: Clock) => {
  await $.turn.complete({ answer: 'ok', durationMs: 1, isAborted: false, turnId: 't', reason: 'answer' } as never)
  await clock.advance(1_000)
}
/** The charge as time goes by, a step every ten minutes, each at the end of a turn of the PM's. */
const live = async ($: Engine, clock: Clock, w: World, charges: readonly (number | null)[]) => {
  for (const percent of charges) {
    w.percent = percent
    await clock.advance(10 * MINUTE)
    await endTurn($, clock)
  }
}
const paneOf = ($: Engine, surface: 'desktop' | 'terminal' = 'desktop') =>
  $.ui.mount({ plugin: 'project-pm', surface, component: 'Pane', requestId: 'project-pm', props: { title: 'PM', isFocused: false, bodyColumns: 60, placement: 'dock', scroll: { offset: 0, bodyRows: 60 } } } as never)
const pageOf = async ($: Engine, tab: 'work' | 'usage' | 'settings', surface: 'desktop' | 'terminal' = 'desktop') => {
  const ui = await paneOf($, surface)
  await ui.press({ key: `tab:${tab}` })
  const text = (await ui.findAll({ type: 'Text' })).map(one => String(one.text)).join('\n')
  const label = tab === 'settings' ? String((await ui.find({ key: 'power:switch' }))?.props.label) : ''
  await ui.unmount()

  return { text, label }
}

/**
 * Another window of the same computer, with the same store. `rows`: a terminal, whose /config lists the options and
 * writes them to settings.json, which all terminals read; without them, the desktop app.
 */
function windowOf(w: World, rows: Map<string, unknown> | null) {
  const state = new Map<string, { value: unknown; version: number }>()
  const set = async ({ key, value }: { key: string; value: unknown }) => {
    if (!rows?.has(key)) throw new Error(`$.config.set: no /config row with key ${key}`)
    rows.set(key, value)

    return { value }
  }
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
    store: { get: async (key: string) => w.store.get(key), set: async (key: string, value: unknown) => void w.store.set(key, value), delete: async (key: string) => void w.store.delete(key) },
  } as unknown as EngineInterface

  return {
    says: (value: boolean) => saveOption($, 'powerSaving', value),
    menu: (value: boolean) => menuSaves($, 'powerSaving', () => set({ key: ROW, value }) as Promise<{ deny?: string; value?: unknown }>, value),
  }
}

// ── On by itself ──

for (const system of ['windows', 'macos', 'linux'] as const) {
  test(`${system}: a computer with a battery holds new work below 50% without being asked to, and says why it is on`, async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    const w = world(on, { system, percent: 49, isPluggedIn: false })
    await $.session.start(START)
    // The very first dispatch, with the board closed and nothing known yet.
    expect((await agent($)).deny).toContain('49%')
    expect((await session($)).deny).toContain('49%')
    await clock.advance(MINUTE)
    w.percent = 74
    w.isPluggedIn = true
    expect(await isHeld($)).toBe(true)
    await clock.advance(MINUTE)
    w.percent = 75
    expect(await isHeld($)).toBe(false)
    expect(w.started).toEqual(['T-01 Look'])
    const page = await pageOf($, 'settings')
    expect(page.label).toBe('Power saving: On')
    expect(page.text).toContain('On by itself, because this computer has a battery.')
    expect(await pm($, 'power')).toMatch(/mode: on \(by itself, because this computer has a battery\)\./)
    // Nothing was saved for the person.
    expect(w.store.has(KEY)).toBe(false)
  })

  test(`${system}: without a battery nothing is held, said or asked again`, async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    const w = world(on, { system, percent: null })
    await $.session.start(START)
    for (let i = 0; i < 5; i++) {
      expect(await isHeld($)).toBe(false)
      await clock.advance(MINUTE)
    }
    // One look, to know; then none for it.
    expect(w.looks).toBe(1)
    await prompt($)
    expect(w.told).toEqual([])
    const page = await pageOf($, 'settings')
    expect(page.label).toBe('Power saving: Off')
    expect(page.text).toContain('Off, because no battery could be read on this computer.')
    expect([...w.store.keys()].filter(key => key.startsWith('power'))).toEqual([])
  })
}

test('a computer that does not answer: as ever, and it is not asked at each dispatch', async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  const w = world(on, { isSilent: true })
  await $.session.start(START)
  for (let i = 0; i < 5; i++) {
    expect(await isHeld($)).toBe(false)
    await clock.advance(MINUTE)
  }
  expect(w.looks).toBe(1)
  expect((await pageOf($, 'settings')).label).toBe('Power saving: Off')
})

for (const [lang, unknown, none] of [
  ['en', 'Not known yet: it has not been read whether this computer has a battery.', 'no battery could be read'],
  ['zh-TW', '還不知道：還沒讀到這台電腦有沒有電池。', '讀不到電池'],
] as const)
  for (const isSilent of [false, true])
    test(`${lang}: ${isSilent ? 'the computer does not answer' : 'nobody has looked yet'}: the page says that it is not known, not that there is no battery`, async ($, on) => {
      mock.clock(on, { now: NOW })
      const w = world(on, { isSilent, store: new Map([['option.language', lang]]) })
      await $.session.start(START)
      if (isSilent) expect(await isHeld($)).toBe(false)
      expect(w.looks).toBe(isSilent ? 1 : 0)
      const { text } = await pageOf($, 'settings')
      expect(text).toContain(unknown)
      expect(text).not.toContain(none)
    })

test('turned off by the person, and the store cannot be read as a session starts: nothing is held meanwhile, and off it is again', async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  const w = world(on, { percent: 40, isPluggedIn: false, store: new Map<string, unknown>([[KEY, false]]), isStoreShut: true })
  await $.session.start(START)
  for (let i = 0; i < 3; i++) {
    await endTurn($, clock)
    expect(await isHeld($)).toBe(false)
    await clock.advance(11 * MINUTE)
  }
  const page = await pageOf($, 'settings')
  expect(page.label).toBe('Power saving: Off')
  expect(page.text).toContain('Not known right now: your saved setting cannot be read.')
  expect(await pm($, 'power')).toMatch(/mode: not known right now/)
  w.isStoreShut = false
  expect(await isHeld($)).toBe(false)
  expect((await pageOf($, 'settings')).text).toContain('Off, because you turned it off.')
})

test('on by itself, and the store cannot be read for a while: nothing is held then, and the hold goes on after it', async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  const w = world(on, { percent: 45, isPluggedIn: false })
  await $.session.start(START)
  expect(await isHeld($)).toBe(true)
  const hold = w.store.get('powerHold')
  expect(hold).toBeDefined()
  w.isStoreShut = true
  await clock.advance(MINUTE)
  expect(await isHeld($)).toBe(false)
  expect(w.store.get('powerHold')).toEqual(hold)
  for (const tab of ['work', 'usage'] as const) expect((await pageOf($, tab)).text).not.toContain(t('power.heldText'))
  w.isStoreShut = false
  // Plugged in at 60% it would not begin anew: it is the same one that goes on.
  Object.assign(w, { percent: 60, isPluggedIn: true })
  await clock.advance(MINUTE)
  expect(await isHeld($)).toBe(true)
})

test('what this copy has read once it goes by while the store cannot be read: on stays on, off stays off', async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  const w = world(on, { percent: 45, isPluggedIn: false, store: new Map<string, unknown>([[KEY, true]]) })
  await $.session.start(START)
  expect(await isHeld($)).toBe(true)
  w.isStoreShut = true
  await clock.advance(MINUTE)
  expect(await isHeld($)).toBe(true)
  w.isStoreShut = false
  w.store.set(KEY, false)
  expect(await isHeld($)).toBe(false)
  w.isStoreShut = true
  await clock.advance(MINUTE)
  expect(await isHeld($)).toBe(false)
  expect((await pageOf($, 'settings')).text).toContain('Off, because you turned it off.')
})

test('switched off by the person, it stays off, on the battery and falling too; the page says who did it', async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  const w = world(on, { percent: 20, isPluggedIn: false })
  await $.session.start(START)
  expect(await isHeld($)).toBe(false)
  expect(w.looks).toBe(0)
  await live($, clock, w, [70, 65, 60, 55])
  await prompt($)
  expect(w.told).toEqual([])
  w.percent = 40
  await clock.advance(MINUTE)
  expect(await isHeld($)).toBe(false)
  const page = await pageOf($, 'settings')
  expect(page.label).toBe('Power saving: Off')
  expect(page.text).toContain('Off, because you turned it off.')
}, false)

test('switched on by the person, it is on, and the page says who did it', async ($, on) => {
  mock.clock(on, { now: NOW })
  world(on, { percent: 20, isPluggedIn: false })
  await $.session.start(START)
  expect(await isHeld($)).toBe(true)
  const page = await pageOf($, 'settings')
  expect(page.label).toBe('Power saving: On')
  expect(page.text).toContain('On, because you turned it on.')
}, true)

test('on by itself and switched off on the board: off at once, and after a start; the battery changes nothing of it', async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  const w = world(on, { percent: 45, isPluggedIn: false, isOpen: true })
  await $.session.start(START)
  await clock.advance(2_000)
  expect(await isHeld($)).toBe(true)
  const ui = await paneOf($)
  await ui.press({ key: 'tab:settings' })
  await ui.press({ key: 'power:switch' })
  expect(String((await ui.find({ key: 'power:switch' }))?.props.label)).toBe('Power saving: Off')
  await ui.unmount()
  expect(w.store.get(KEY)).toBe(false)
  expect(await isHeld($)).toBe(false)
  await clock.advance(5 * MINUTE)
  expect(await isHeld($)).toBe(false)
  expect((await pageOf($, 'settings')).text).toContain('Off, because you turned it off.')
})

test('what a look before a restart found is known at once: a battery there was is there', async ($, on) => {
  mock.clock(on, { now: NOW })
  const w = world(on, { store: new Map([['powerTrack', [{ at: NOW - 9 * 60 * MINUTE, percent: 80, isPluggedIn: true }]]]) })
  await $.session.start(START)
  expect(await pm($, 'power')).toMatch(/mode: on \(by itself/)
  expect(w.looks).toBe(0)
})

test('one reading without the battery does not turn it off; three in a row say there is none any more', async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  const w = world(on, { percent: 80 })
  await $.session.start(START)
  await live($, clock, w, [80, null])
  expect(await pm($, 'power')).toMatch(/mode: on/)
  await live($, clock, w, [80, null, null, null])
  expect(await pm($, 'power')).toMatch(/mode: off/)
  expect(w.store.has('powerTrack')).toBe(false)
})

// ── By the charge ──

for (const system of ['windows', 'macos', 'linux'] as const)
  test(`${system}: plugged in and falling, new work is held from below 50% until 75%, with the board closed; the pass lets one through`, async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    const w = world(on, { system, percent: 60 })
    await $.session.start(START)
    await live($, clock, w, [60, 56, 52])
    w.percent = 51
    await clock.advance(5 * MINUTE)
    expect(await isHeld($)).toBe(false)
    w.percent = 49
    await clock.advance(5 * MINUTE)
    expect((await agent($)).deny).toContain('49%')
    await pm($, 'power once')
    expect(await isHeld($)).toBe(false)
    expect(await isHeld($)).toBe(true)
    // It rises again: held until 75.
    await live($, clock, w, [55, 65, 74])
    expect(await isHeld($)).toBe(true)
    w.percent = 75
    await clock.advance(MINUTE)
    expect(await isHeld($)).toBe(false)
    expect(w.toasts.join()).toContain('75%')
  })

test('plugged in below 50%, rising or steady, nothing is held: the supply keeps up', async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  const w = world(on, { percent: 30 })
  await $.session.start(START)
  await live($, clock, w, [30, 34, 38, 42])
  expect(await isHeld($)).toBe(false)
  await live($, clock, w, [48, 48, 48, 48, 48])
  expect(await isHeld($)).toBe(false)
})

test('held, and then steady at 48% on mains: the board says that 75% may not come, and what to do', async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  const w = world(on, { percent: 60 })
  await $.session.start(START)
  await live($, clock, w, [58, 53, 48])
  expect(await isHeld($)).toBe(true)
  expect((await pageOf($, 'usage')).text).not.toContain('may not reach 75%')
  // Plugged in and held all the same: the work page says why, the usage page once.
  expect((await pageOf($, 'work')).text).toContain('Plugged in, but down 10% in 20 minutes. Work already running will finish.')
  expect((await pageOf($, 'usage')).text.split('Plugged in, but down 10% in 20 minutes').length).toBe(2)
  await live($, clock, w, [48, 48, 48, 48])
  expect(await isHeld($)).toBe(true)
  const words = t('power.stuck', { percent: 48 })
  expect(words).toContain('may not reach 75%')
  for (const tab of ['usage', 'work'] as const) for (const surface of ['desktop', 'terminal'] as const) expect((await pageOf($, tab, surface)).text).toContain(words)
})

test('plugged in and losing 3% an hour, from 48%: new work is held within some hour, and the board says that it falls, not that it hardly changed', async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  const w = world(on, { percent: 48 })
  await $.session.start(START)
  await live($, clock, w, [48, 48, 47, 47, 46, 46, 45, 45])
  expect(await isHeld($)).toBe(true)
  for (const tab of ['usage', 'work'] as const) {
    const { text } = await pageOf($, tab)
    expect(text).toMatch(/Plugged in, but down 3% in [567]0 minutes/)
    expect(text).not.toMatch(/hardly changed|may not reach/)
  }
  // Six hours on, it still does.
  await live($, clock, w, Array.from({ length: 28 }, (_, i) => 44 - Math.floor(i / 2)))
  expect(await isHeld($)).toBe(true)
  expect((await pageOf($, 'usage')).text).toMatch(/Plugged in, but down [34]% in \d+ minutes/)
})

test('the board says where the charge goes, and nothing where that is not known', async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  const w = world(on, { percent: 77 })
  await $.session.start(START)
  await live($, clock, w, [77])
  expect((await pageOf($, 'usage')).text).not.toMatch(/minutes/)
  await live($, clock, w, [74, 71, 68])
  for (const surface of ['desktop', 'terminal'] as const) expect((await pageOf($, 'usage', surface)).text).toContain('Plugged in, but down 9% in 30 minutes')
  // One reading that fails takes nothing away for good.
  w.isSilent = true
  await live($, clock, w, [65])
  expect((await pageOf($, 'usage')).text).not.toMatch(/minutes/)
  w.isSilent = false
  await live($, clock, w, [62])
  expect((await pageOf($, 'usage')).text).toMatch(/Plugged in, but down \d+% in \d+ minutes/)
  // The computer slept for a night.
  await clock.advance(9 * 60 * MINUTE)
  await live($, clock, w, [55])
  expect((await pageOf($, 'usage')).text).not.toMatch(/minutes/)
})

test('the trend outlives the window: the next process goes on from what is kept', async ($, on) => {
  mock.clock(on, { now: NOW })
  const list = [[30, 58], [20, 55], [10, 52]].map(([ago, percent]) => ({ at: NOW - ago! * MINUTE, percent, isPluggedIn: true }))
  world(on, { percent: 49, store: new Map([['powerTrack', list]]) })
  await $.session.start(START)
  expect(await isHeld($)).toBe(true)
})

test('what is kept is a few readings, however long the board is open', async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  const w = world(on, { percent: 90, isOpen: true })
  await $.session.start(START)
  for (let i = 0; i < 2 * 60 * 6; i++) await clock.advance(POLL)
  expect(w.looks).toBeGreaterThan(150)
  expect((w.store.get('powerTrack') as unknown[]).length).toBeLessThan(50)
})

// ── The PM is told once ──

test('between 50% and 75% and falling, the PM is told once to go slower, and anew only for another fall', async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  const w = world(on, { percent: 77 })
  await $.session.start(START)
  await live($, clock, w, [80, 77])
  await prompt($)
  await live($, clock, w, [74, 71])
  expect(w.told).toEqual([])
  // Refused by the engine, it is not used up.
  w.isDropped = true
  await prompt($)
  w.isDropped = false
  await prompt($)
  expect(w.told).toEqual([t('power.slow', { percent: 71 })])
  expect(w.told[0]!.length).toBeLessThan(260)
  await prompt($)
  await live($, clock, w, [68, 65])
  await prompt($)
  expect((await agent($)).context).toBeUndefined()
  expect(w.told.length).toBe(1)
  // Charged, and falling once more.
  await live($, clock, w, [72, 80, 90, 80, 76, 72])
  await prompt($)
  await prompt($)
  expect(w.told.length).toBe(2)
})

for (const start of ['an agent', 'a session'] as const)
  test(`falling while the PM is at work: it is told with the answer to ${start} it starts`, async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    const w = world(on, { percent: 77 })
    await $.session.start(START)
    await live($, clock, w, [77, 74])
    w.percent = 71
    await clock.advance(10 * MINUTE)
    const go = () => (start === 'an agent' ? agent($) : session($))
    expect((await go()).context).toEqual([t('power.slow', { percent: 71 })])
    expect((await go()).context).toBeUndefined()
    await prompt($)
    expect(w.told).toEqual([])
  })

test('nobody but the PM is told', async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  const list = [[30, 74], [20, 71], [10, 68]].map(([ago, percent]) => ({ at: NOW - ago! * MINUTE, percent, isPluggedIn: true }))
  const w = world(on, { percent: 65, id: 'local_other', store: new Map([['powerTrack', list]]) })
  await $.session.start(START)
  await endTurn($, clock)
  await prompt($)
  expect(w.told).toEqual([])
})

// ── One switch, every window: {desktop app, terminal} x {on, off} x {a window already open} ──

for (const open of ['desktop app', 'terminal'] as const)
  for (const where of ['desktop app', 'terminal'] as const)
    for (const to of [true, false])
      for (const by of where === 'terminal' ? (['/pm', 'the /config menu'] as const) : (['/pm'] as const))
        for (const chosen of [undefined, !to, to]) {
          const was = chosen === undefined ? 'never chosen' : chosen ? 'on in settings.json' : 'off in settings.json'
          test(`turned ${to ? 'on' : 'off'} in the ${where} by ${by}, the ${open} that is open goes along (${was})`, async ($, on) => {
            const clock = mock.clock(on, { now: NOW })
            const rows = new Map<string, unknown>([[ROW, chosen === true]])
            const w = world(on, { percent: 40, isPluggedIn: false, rows: open === 'terminal' ? rows : null })
            await $.session.start(START)
            expect(await isHeld($)).toBe(chosen ?? true)
            const other = windowOf(w, where === 'terminal' ? rows : null)
            const turn = (value: boolean) => (by === '/pm' ? other.says(value) : other.menu(value))
            const goesAlong = async (value: boolean) => {
              // At the next dispatch already, and it stays so: neither the poll nor a look brings an old value back.
              expect(await isHeld($)).toBe(value)
              for (let i = 0; i < 6; i++) await clock.advance(POLL)
              expect(await isHeld($)).toBe(value)
              expect((await pageOf($, 'settings')).text).toContain(value ? 'On, because you turned it on.' : 'Off, because you turned it off.')
            }
            await turn(to)
            await goesAlong(to)
            // There and back again, and once in this window in between.
            await turn(!to)
            await goesAlong(!to)
            await pm($, `power ${to ? 'on' : 'off'}`)
            await goesAlong(to)
            await turn(!to)
            await goesAlong(!to)
          }, chosen)
        }
