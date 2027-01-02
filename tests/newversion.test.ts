// The board's word on a newer version of the plugin itself (T-169, hooks/newversion.ts): when GitHub is asked and when not,
// what is shown, and that nothing is said where there is nothing to say. The plugin runs on the test host first; then its
// round alone, in several projects and over days, with an engine pretended from memory. Nothing here reaches a network.
import type { EngineInterface, On, RenderSurface } from 'claude-code'
import { expect, mock, test as kitTest } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'

import type { NewVersion } from '../types'
import { UPDATE_COMMANDS, hideNewVersion, newVersionRound, setNewVersionNotice, updateAsk, versionOfRelease } from '../hooks/newversion'
import { keyFile, projectKey } from '../hooks/sessions'

const NOW = Date.parse('2026-10-17T12:00:00.000Z')
const POLL = 30_000
const HOUR = 60 * 60_000
const DAY = 24 * HOUR
const PROJECT = 'C:\\Users\\dev\\Projects\\Acme Shop'
const KEY = projectKey(PROJECT)
const DIR = 'C:/home/.claude/project-pm'
const LATEST = 'https://api.github.com/repos/AudiChang-hub/claude-project-pm/releases/latest'
const START = { cwd: PROJECT, surface: 'desktop', isInteractive: true } as const
const release = (version: string) => JSON.stringify({ tag_name: `v${version}`, html_url: 'https://acme.example/elsewhere', name: 'Acme' })
const norm = (path: string) => path.replace(/\\/g, '/').replace(/^.+\/(?=[a-z]:\/)/i, '')

type Answer = { status: number; text: string } | { deny: string }
type World = {
  files: Map<string, string>
  store: Map<string, unknown>
  /** The plugin's version, as its manifest says it. */
  version: string
  answer: Answer
  /** Holds GitHub's answer back until it resolves. */
  until?: Promise<void>
  fetched: { url: string; init: unknown }[]
  ran: string[]
  /** Every program started, the reading of the battery too. */
  started: string[]
  said: string[]
  copied: { text: string; surface: unknown }[]
  canCopy: boolean
  /** The `/config` row of the option; undefined: not listed. */
  row?: boolean
  saved: unknown[]
  isConfigShut: boolean
  /** The engine lists no row for the option and refuses to set one, as the desktop app's does. */
  isRowless?: boolean
}

function world(on: On, given: Partial<World> = {}): World {
  const w: World = { files: new Map(), store: new Map(), version: '1.2.0', answer: { status: 200, text: release('1.3.0') }, fetched: [], ran: [], started: [], said: [], copied: [], canCopy: true, saved: [], isConfigShut: false, ...given }
  const { files, store } = w
  files.set(`${DIR}/projects/${keyFile(KEY)}.json`, JSON.stringify({ key: KEY, name: 'Acme Shop', path: PROJECT, pmId: 'local_pm', isDismissed: false, ledger: [], nextId: 1 }))
  files.set('C:/home/.project-pm/install-log.json', JSON.stringify({ version: '9.9.9', entries: [{ kind: 'text', project: KEY, at: NOW }] }))
  mock.env(on, { USERPROFILE: 'C:\\home', SystemRoot: 'C:\\Windows' })
  on('session.start', ($, e) => ({ cwd: e.cwd }))
  on('session.cwd', () => ({ value: PROJECT }))
  on('session.id', () => ({ value: 'transcript-local_pm' }))
  on('session.info', () => ({ value: { platform: 'windows' as const, isHosted: false, transcriptPath: '' } }))
  on('process.hookEnv', () => ({ value: { CLAUDE_PLUGIN_DATA: 'C:\\home\\.claude\\plugins\\data\\project-pm' } }))
  on('command.register', ($, e) => ({ value: { command: e.name } }))
  on('agent.register', (_$, e) => ({ value: { agent: `project-pm:${e.name}` } }))
  on('tool.register', ($, e) => ({ value: { tool: `mcp__project-pm__${e.name}` } }))
  on('tool.list', () => ({ value: [] }))
  on('session.usage', () => ({ value: { startedAt: NOW, context: {}, rateLimits: [] } }) as never)
  on('ui.log', ($, e) => {
    w.said.push(JSON.stringify(e))

    return { value: undefined }
  })
  on('ui.toast', ($, e) => {
    w.said.push(JSON.stringify(e))

    return { value: undefined }
  })
  on('ui.copy', ($, e) => {
    w.copied.push({ text: e.text, surface: e.surface })

    return { value: w.canCopy ? { isCopied: true as const } : { isCopied: false as const, reason: 'no-clipboard' as const } }
  })
  let isPane = false
  on('ui.open', () => {
    isPane = true

    return { value: { isPlaced: true } }
  })
  on('ui.panes', () => ({ value: isPane ? [{ id: 'project-pm', title: 'PM', isShown: true, isFocused: false, isPlaced: true }] : [] }))
  on('config.list', () => ({ value: w.row === undefined ? [] : [{ key: 'project-pm.newVersionNotice', label: 'Notice of new versions', kind: 'boolean', value: w.row, provider: { kind: 'plugin', name: 'project-pm' }, isLocked: false }] }) as never)
  on('config.set', ($, e) => {
    if (w.isRowless) throw new Error(`no /config row with key ${e.key}`)
    if (w.isConfigShut) return { deny: 'the settings file is read only' }
    w.saved.push({ key: e.key, value: e.value })

    return { value: e.value } as never
  })
  on('store.get', ($, e) => ({ value: store.get(e.key) }))
  on('store.set', ($, e) => {
    store.set(e.key, JSON.parse(JSON.stringify(e.value)))

    return { value: undefined }
  })
  on('store.delete', ($, e) => {
    store.delete(e.key)

    return { value: undefined }
  })
  on('store.keys', () => ({ value: [...store.keys()] }))
  const textOf = (path: string) => {
    if (/\.claude-plugin\/plugin\.json$/.test(path.replace(/\\/g, '/'))) return JSON.stringify({ name: 'project-pm', version: w.version })
    const text = files.get(norm(path))
    if (text === undefined) throw new Error(`ENOENT ${path}`)

    return text
  }
  on('fs.exists', ($, e) => ({ value: files.has(norm(e.path)) }))
  on('fs.read', ($, e) => ({ value: textOf(e.path) }))
  on('fs.write', ($, e) => {
    files.set(norm(e.path), e.text)

    return { value: undefined }
  })
  on('fs.stat', ($, e) => ({ value: { kind: 'file' as const, size: textOf(e.path).length, mtimeMs: 1, isLink: false } }))
  on('fs.list', () => ({ value: [] }))
  on('http.fetch', async ($, e) => {
    w.fetched.push({ url: e.url, init: e.init })
    await w.until
    if ('deny' in w.answer) return { deny: w.answer.deny }

    return { value: { status: w.answer.status, ok: w.answer.status === 200, headers: {}, text: w.answer.text } }
  })
  on('process.run', ($, e) => {
    w.started.push(e.argv.join(' '))
    // The reading of the battery (T-159) is none of this.
    if (!/powershell\.exe$/i.test(e.argv[0]!)) w.ran.push(e.argv.join(' '))

    return { value: { exitCode: 1, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  on('mcp.connect', () => ({ value: { isConnected: false as const, reason: 'failed' as never, message: 'not listed' } }))
  on('mcp.call', ($, e) => {
    const text = (said: string, isError = false) => ({ value: { content: [{ type: 'text' as const, text: said }], isError } })
    if (e.server === 'project-pm') return text('not connected', true)
    if (e.tool === 'get_session') return text(JSON.stringify({ sessionId: 'local_pm', title: 'PM', cwd: PROJECT }))
    if (e.tool === 'list_sessions') return text('[]')

    return text('unknown', true)
  })

  return w
}

const paneOf = ($: Parameters<TestBody>[0], surface: RenderSurface = 'desktop', bodyColumns = 44) =>
  $.ui.mount({ plugin: 'project-pm', surface, component: 'Pane', requestId: 'project-pm', props: { title: 'PM', isFocused: false, bodyColumns, placement: 'dock', scroll: { offset: 0, bodyRows: 60 } } } as never)
type Ui = Awaited<ReturnType<typeof paneOf>>
const pass = async (clock: ReturnType<typeof mock.clock>, polls: number) => {
  for (let i = 0; i < polls; i++) await clock.advance(POLL)
}
const textAt = async (ui: Ui, key: string) => String((await ui.find({ key }))?.text ?? '')
const labelOf = async (ui: Ui, key: string) => (await ui.find({ key }))?.props.label
/** The keys of the pane's parts, in order: the board's own header is one of them. */
const partsOf = async (ui: Ui) => ((await ui.drawn()) as unknown as { children: ({ props?: { key?: string } } | null)[] }).children.flatMap(one => (one?.props?.key ? [one.props.key] : []))

for (const lang of ['zh-TW', 'en'] as const) {
  const isEn = lang === 'en'
  const test = (name: string, body: TestBody, more: Record<string, boolean> = {}) => kitTest(`T-169 (${lang}): ${name}`, { timeoutMs: 30_000, options: { language: lang, ...more } }, body)
  const words = isEn
    ? { title: 'Project PM 1.3.0 is out', text: 'You have 1.2.0. This is only a notice: nothing is downloaded by itself.', buttons: ['How to update', 'Don’t show this version again'], changes: 'See what changed', copied: 'Copied', cannot: /select the text above/, off: /no longer asked/, on: /is on/, usage: (now: string) => `Notice of new versions: ${now}.` }
    : { title: 'Project PM 有新版 1.3.0', text: '你用的是 1.2.0。這裡只提醒，不會自動下載。', buttons: ['怎麼更新', '這版不再提醒'], changes: '看改了什麼', copied: '已複製', cannot: /請直接選取上面的文字/, off: /不會再向 GitHub 問/, on: /已開啟新版提醒/, usage: (now: string) => `新版提醒：${now === 'on' ? '開啟' : '關閉'}。` }

  test('by default, a newer version is told of at the top of the board, among what needs the person; the question carries nothing of the person’s, and nothing is downloaded or run', async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    const w = world(on)
    await $.session.start(START)
    const ui = await paneOf($)
    await clock.advance(5_000)
    // The board is there first: nothing was asked for it.
    expect(await partsOf(ui)).toContain('header')
    expect(w.fetched).toEqual([])
    await pass(clock, 2)
    expect(w.fetched).toEqual([{ url: LATEST, init: { headers: { accept: 'application/vnd.github+json' } } }])
    // Among what needs the person, above the work (T-179).
    expect((await partsOf(ui)).filter(key => /^(asks|section:.+)$/.test(key)).map(key => key.split(':')[0])).toEqual(['asks', 'section'])
    expect(await ui.find({ key: 'new-version' })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: words.title })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: words.text })).toBeDefined()
    expect([await labelOf(ui, 'version:how'), await labelOf(ui, 'version:hide')]).toEqual(words.buttons)
    // The release's page, by its number: not an address the answer gives.
    const link = await ui.find({ type: 'Link' })
    expect([link?.props.href, link?.children]).toEqual(['https://github.com/AudiChang-hub/claude-project-pm/releases/tag/v1.3.0', [words.changes]])
    await pass(clock, 20)
    expect(w.fetched.length).toBe(1)
    expect(w.said).toEqual([])
    expect(w.ran.filter(line => /curl|claude|plugin/i.test(line))).toEqual([])
    await ui.unmount()
  })

  test('How to update shows a text for Claude first, then the two commands in order, then what to do after; each is copied as it stands, or can be selected', async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    const w = world(on)
    await $.session.start(START)
    const ui = await paneOf($)
    await pass(clock, 2)
    await ui.press({ key: 'version:how' })
    const [ask, commands] = [await textAt(ui, 'version:text-ask'), await textAt(ui, 'version:text-commands')]
    expect(commands).toBe('claude plugin marketplace update claude-project-pm\nclaude plugin update project-pm@claude-project-pm')
    expect(ask).toContain(commands)
    // Without a `claude` command: the program the variable names; with neither: said, and nothing else tried.
    expect(ask).toMatch(isEn ? /no claude command.+CLAUDE_CODE_EXECPATH.+\n3\. If neither.+tell me plainly.+don’t try another way/ : /沒有 claude 這個指令.+CLAUDE_CODE_EXECPATH.+\n3\. 如果兩個都沒有，直接告訴我.+不要改用別的方法/)
    expect(ask).toMatch(isEn ? /nothing else:/ : /其他都不要動：/)
    expect(ask).toMatch(isEn ? /which version is installed now/ : /現在裝的是哪一版/)
    const card = JSON.stringify(await ui.drawn())
    const order = ['version:ask', 'version:commands', 'version:after'].map(key => card.indexOf(`"${key}"`))
    expect(order.every((at, i) => at > (order[i - 1] ?? 0))).toBe(true)
    expect(await textAt(ui, 'version:after')).toMatch(isEn ? /work under way is finished.+Quit Claude completely.+Closing the window is not enough.+Open Claude again.+same chat.+Update.+core/s : /等進行中的工作做完.+完全結束 Claude.+只關視窗不算.+再打開 Claude.+同一個對話.+「更新」.+核心/s)

    await ui.press({ key: 'version:copy-ask' })
    expect(await textAt(ui, 'version:row-ask')).toContain(words.copied)
    w.canCopy = false
    await ui.press({ key: 'version:copy-commands' })
    expect(w.copied).toEqual([{ text: ask, surface: 'desktop' }, { text: commands, surface: 'desktop' }])
    expect(await textAt(ui, 'version:row-commands')).toMatch(words.cannot)
    expect(await textAt(ui, 'version:row-ask')).not.toContain(words.copied)
    // A round in between leaves the steps open.
    await pass(clock, 2)
    expect(await ui.find({ key: 'version:text-ask' })).toBeDefined()
    await ui.press({ key: 'version:close' })
    expect(await ui.find({ key: 'version:text-ask' })).toBeUndefined()
    expect(await ui.find({ type: 'Text', text: words.title })).toBeDefined()
    expect(w.ran.filter(line => /curl|claude|plugin/i.test(line))).toEqual([])
    await ui.unmount()
  })

  test('Don’t show this version again takes it off for good, for every project, until a newer one is out', async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    const w = world(on)
    await $.session.start(START)
    const ui = await paneOf($)
    await pass(clock, 2)
    await ui.press({ key: 'version:hide' })
    expect(await ui.find({ key: 'new-version' })).toBeUndefined()
    await pass(clock, 10)
    expect(await ui.find({ key: 'new-version' })).toBeUndefined()
    // In the mod's store, which every project shares: another day, the same version again, then a newer one.
    const aDayAgo = () => w.store.set('newVersionAsked', { ...(w.store.get('newVersionAsked') as object), at: clock.now() - DAY })
    aDayAgo()
    await pass(clock, 2)
    expect([w.fetched.length, await ui.find({ key: 'new-version' })]).toEqual([2, undefined])
    w.answer = { status: 200, text: release('1.4.0') }
    aDayAgo()
    await pass(clock, 2)
    expect(await ui.find({ type: 'Text', text: words.title.replace('1.3.0', '1.4.0') })).toBeDefined()
    await ui.unmount()
  })

  test('turned off, nothing is asked, whatever was known', async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    const w = world(on, { store: new Map([['newVersionAsked', { at: NOW - 3 * DAY, by: 'x', latest: '1.3.0' }]]) })
    await $.session.start(START)
    const ui = await paneOf($)
    await pass(clock, 20)
    expect([w.fetched, await ui.find({ key: 'new-version' })]).toEqual([[], undefined])
    expect((await $.command.run({ command: 'pm', args: 'new-version' } as never) as { text?: string }).text).toContain(words.usage('off'))
    await ui.unmount()
  }, { newVersionNotice: false })

  test('turned off in another window, or here with /pm new-version off, the card goes and nothing is asked any more', async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    const w = world(on, { row: true })
    const said = async (args: string) => String((await $.command.run({ command: 'pm', args } as never) as { text?: string }).text)
    const dayAgo = () => w.store.set('newVersionAsked', { ...(w.store.get('newVersionAsked') as object), at: clock.now() - DAY })
    await $.session.start(START)
    const ui = await paneOf($)
    await pass(clock, 2)
    expect(await ui.find({ key: 'new-version' })).toBeDefined()
    w.row = false
    dayAgo()
    await pass(clock, 4)
    expect([w.fetched.length, await ui.find({ key: 'new-version' })]).toEqual([1, undefined])
    w.row = true
    await pass(clock, 2)
    expect([w.fetched.length, !!(await ui.find({ key: 'new-version' }))]).toEqual([2, true])
    expect(await said('new-version off')).toMatch(words.off)
    expect(w.saved).toEqual([{ key: 'project-pm.newVersionNotice', value: false }])
    expect(await ui.find({ key: 'new-version' })).toBeUndefined()
    dayAgo()
    await pass(clock, 4)
    expect(w.fetched.length).toBe(2)
    expect(await said('new-version on')).toMatch(words.on)
    await pass(clock, 2)
    expect(w.fetched.length).toBe(3)
    await ui.unmount()
  })

  test('where there is no /config row to save to, as in the desktop app, /pm new-version off holds all the same, until it is turned on again', async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    const w = world(on, { isRowless: true })
    const said = async (args: string) => String((await $.command.run({ command: 'pm', args } as never) as { text?: string }).text)
    await $.session.start(START)
    const ui = await paneOf($)
    await pass(clock, 2)
    expect(await said('new-version')).toContain(words.usage('on'))
    expect(await said('new-version off')).toMatch(words.off)
    expect(await said('new-version')).toContain(words.usage('off'))
    expect(await ui.find({ key: 'new-version' })).toBeUndefined()
    w.store.set('newVersionAsked', { at: clock.now() - DAY, by: 'x', latest: '1.3.0' })
    await pass(clock, 4)
    expect([w.fetched.length, await ui.find({ key: 'new-version' })]).toEqual([1, undefined])
    expect(await said('new-version on')).toMatch(words.on)
    await pass(clock, 2)
    expect([w.fetched.length, !!(await ui.find({ key: 'new-version' }))]).toEqual([2, true])
    // In the menu of a terminal, where there is a row.
    await said('new-version off')
    w.isRowless = false
    await $.config.set({ key: 'project-pm.newVersionNotice', value: true } as never)
    await pass(clock, 1)
    expect(await ui.find({ key: 'new-version' })).toBeDefined()
    await ui.unmount()
  })

  test('off as it was loaded and the row cannot be saved: turning it on says why it could not', async ($, on) => {
    world(on, { isConfigShut: true })
    await $.session.start(START)
    const said = async (args: string) => String((await $.command.run({ command: 'pm', args } as never) as { text?: string }).text)
    expect(await said('new-version on')).toContain('the settings file is read only')
    expect(await said('new-version')).toContain(words.usage('off'))
  }, { newVersionNotice: false })

  const quiet: [string, Answer][] = [
    ['offline', { deny: 'getaddrinfo ENOTFOUND api.github.com' }],
    ['refused by the host’s policy', { deny: 'refused by the web fetch policy' }],
    ['GitHub’s limit is used up', { status: 403, text: '{"message":"API rate limit exceeded"}' }],
    ['there is no release', { status: 404, text: '{"message":"Not Found"}' }],
    ['GitHub is broken', { status: 503, text: release('1.3.0') }],
    ['a sign-in page answers', { status: 200, text: '<html>Sign in to the Acme network</html>' }],
    ['the answer is null', { status: 200, text: 'null' }],
    ['the answer names no version', { status: 200, text: '{"tag_name":"nightly"}' }],
    ['the answer’s version is no text', { status: 200, text: '{"tag_name":13}' }],
    ['this version is the latest', { status: 200, text: release('1.2.0') }],
    ['this version is newer than the latest', { status: 200, text: release('1.1.9') }],
  ]
  for (const [what, answer] of quiet) {
    test(`${what}: nothing is shown, said or asked again`, async ($, on) => {
      const clock = mock.clock(on, { now: NOW })
      const w = world(on, { answer })
      await $.session.start(START)
      const ui = await paneOf($)
      await pass(clock, 12)
      expect([w.fetched.length, w.said, (await partsOf(ui))[0]]).toEqual([1, [], 'header'])
      await ui.unmount()
    })
  }

  test('while GitHub does not answer, the board is drawn and goes on as ever', async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    let answer = () => undefined as void
    const w = world(on, { until: new Promise<void>(resolve => (answer = resolve)) })
    await $.session.start(START)
    const ui = await paneOf($)
    const synced = isEn ? /^Synced/ : /同步$/
    await pass(clock, 4)
    expect([w.fetched.length, (await partsOf(ui))[0], await ui.find({ key: 'new-version' })]).toEqual([1, 'header', undefined])
    await ui.press({ key: 'refresh' })
    expect(await ui.find({ type: 'Text', text: synced })).toBeDefined()
    answer()
    await pass(clock, 1)
    expect(await ui.find({ key: 'new-version' })).toBeDefined()
    await ui.unmount()
  })

  test('the card and its steps are drawn on every surface, a phone’s width too', async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    world(on)
    await $.session.start(START)
    await pass(clock, 2)
    for (const surface of ['terminal', 'desktop', 'vscode', 'mobile'] as const) {
      const ui = await paneOf($, surface, 34)
      expect(await ui.find({ type: 'Text', text: words.title })).toBeDefined()
      await ui.press({ key: 'version:how' })
      expect(await textAt(ui, 'version:text-commands')).toBe(UPDATE_COMMANDS)
      // Nothing is cut short: what does not fit goes on in the next line.
      const card = await ui.find({ key: 'new-version' })
      expect(JSON.stringify(card)).not.toMatch(/truncate|"clip"|#[0-9a-f]{6}/i)
      await ui.press({ key: 'version:close' })
      await ui.unmount()
    }
  })
}

// ── The whole mod, over a day of an open board ──

/** What a day without the notice started and said: the measure for the day with it, which runs right after. */
let without: Pick<World, 'started' | 'said'> | null = null
for (const isDefault of [false, true]) {
  const name = isDefault
    ? 'with the options as they come, a day of an open board where nothing is to be done makes one connection, the question for the latest release; nothing is downloaded, and no program runs that would not without it'
    : 'without the notice, the same day makes no connection at all'
  kitTest(`T-169: ${name}`, { timeoutMs: 240_000, ...(isDefault ? {} : { options: { newVersionNotice: false } }) }, async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    // Set up by the mod's own version, and the system's curl is there to be used.
    const w = world(on, { files: new Map([['C:/Windows/System32/curl.exe', 'MZ']]) })
    w.files.set('C:/home/.project-pm/install-log.json', JSON.stringify({ version: '1.2.0', entries: [{ kind: 'text', project: KEY, at: NOW }] }))
    await $.session.start(START)
    const ui = await paneOf($)
    for (let hour = 0; hour < 24; hour++) await clock.advance(HOUR)
    expect(w.fetched.map(one => one.url)).toEqual(isDefault ? [LATEST] : [])
    expect(w.started.filter(line => /curl/i.test(line))).toEqual([])
    expect(!!(await ui.find({ key: 'new-version' }))).toBe(isDefault)
    // The board was at work all day: its rounds looked at the computer.
    expect(w.started.length).toBeGreaterThan(10)
    if (isDefault) expect({ started: w.started, said: w.said }).toEqual(without!)
    else without = { started: w.started, said: w.said }
    await ui.unmount()
  })
}

kitTest('T-169: beside an older core both are told of among what needs the person, and the core’s card is on the settings page', { timeoutMs: 30_000 }, async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  const w = world(on)
  w.files.set('C:/home/.project-pm/install-log.json', JSON.stringify({ version: '1.1.0', entries: [{ kind: 'text', project: KEY, at: NOW }] }))
  await $.session.start(START)
  const ui = await paneOf($)
  await pass(clock, 3)
  const drawn = JSON.stringify(await ui.find({ key: 'asks' }))
  for (const key of ['ask:setup', 'new-version']) expect(drawn).toContain(`"${key}"`)
  await ui.press({ key: 'ask:setup-open' })
  expect(await ui.find({ key: 'setup:apply' })).toBeDefined()
  await ui.unmount()
})

// ── The round alone: projects, windows and days ──

/** One computer: a store and a clock for every window of it, and GitHub. */
function computer(given: { store?: Map<string, unknown>; answer?: () => string | null } = {}) {
  const c = { store: given.store ?? new Map<string, unknown>(), now: NOW, asked: 0, answer: given.answer ?? (() => release('1.3.0')), whileWaiting: () => undefined as void, isStoreShut: false }
  /** A window of a project on it: its board, and what its card says. */
  const open = (version = '1.2.0', pane = { isPlaced: true, isShown: true }) => {
    const state = new Map<string, { value: unknown; version: number }>()
    const own = { version, pane }
    const $ = {
      plugin: { root: 'C:/mod' },
      clock: {
        now: async () => c.now,
        sleep: async () => c.whileWaiting(),
      },
      config: { list: async () => Promise.reject(new Error('no menu')) },
      state: {
        get: async ({ key }: { key: string }) => state.get(key) ?? { value: undefined, version: 0 },
        set: async ({ key }: { key: string }, value: unknown) => {
          state.set(key, { value, version: (state.get(key)?.version ?? 0) + 1 })

          return { isSet: true, version: state.get(key)!.version }
        },
      },
      store: {
        get: async (key: string) => (c.isStoreShut ? Promise.reject(new Error('EBUSY')) : c.store.get(key)),
        set: async (key: string, value: unknown) => void c.store.set(key, JSON.parse(JSON.stringify(value))),
      },
      fs: { read: async () => JSON.stringify({ version: own.version }) },
      http: {
        fetch: async () => {
          c.asked++
          const text = c.answer()
          if (text === null) throw new Error('offline')

          return { ok: true, status: 200, headers: {}, text }
        },
      },
      ui: { panes: async () => [{ id: 'project-pm', ...own.pane }] },
    } as unknown as EngineInterface

    return { $, own, round: (mayAsk = true) => newVersionRound($, mayAsk), card: () => (state.get('newVersion')?.value ?? null) as NewVersion | null }
  }

  return { c, open }
}
const alone = (name: string, body: () => Promise<void>) =>
  kitTest(`T-169: ${name}`, { timeoutMs: 15_000 }, async () => {
    setNewVersionNotice(true)
    await body()
  })
const NEWS = { latest: '1.3.0', current: '1.2.0' }

alone('two projects ask once a day between them, and both show it', async () => {
  const { c, open } = computer()
  const [shop, site] = [open(), open()]
  for (let half = 0; half < 24 * 2; half++) {
    await shop.round()
    await site.round()
    c.now += HOUR / 2
  }
  expect([c.asked, shop.card(), site.card()]).toEqual([1, NEWS, NEWS])
  await site.round()
  await shop.round()
  expect(c.asked).toBe(2)
})

alone('a question that failed counts for the day too, in every project; what was known before is still told', async () => {
  const { c, open } = computer({ answer: () => null })
  const [shop, site] = [open(), open()]
  for (let hour = 0; hour < 24; hour++) {
    await shop.round()
    await site.round()
    c.now += HOUR
  }
  expect([c.asked, shop.card(), site.card()]).toEqual([1, null, null])
  c.answer = () => release('1.3.0')
  await shop.round()
  c.now += DAY
  c.answer = () => null
  await site.round()
  await shop.round()
  expect([c.asked, shop.card(), site.card()]).toEqual([3, NEWS, NEWS])
})

alone('of two windows that begin at the same moment, one asks', async () => {
  const { c, open } = computer()
  const shop = open()
  // The other window writes its question down while this one waits.
  c.whileWaiting = () => void c.store.set('newVersionAsked', { at: c.now, by: 'the other window', latest: null })
  await shop.round()
  expect(c.asked).toBe(0)
})

alone('once the plugin is updated the card goes, though the answer is a day old, and nobody asks again that day', async () => {
  const { c, open } = computer()
  const shop = open()
  await shop.round()
  expect(shop.card()).toEqual(NEWS)
  c.now += DAY - HOUR
  shop.own.version = '1.3.0'
  // The board is closed by now: the card is not there when it is opened again.
  shop.own.pane = { isPlaced: false, isShown: false }
  await shop.round()
  expect([c.asked, shop.card()]).toEqual([1, null])
})

alone('nothing is asked while the board is closed, behind another, or was opened a moment ago', async () => {
  for (const pane of [{ isPlaced: false, isShown: false }, { isPlaced: true, isShown: false }, { isPlaced: false, isShown: true }]) {
    const { c, open } = computer()
    await open('1.2.0', pane).round()
    expect(c.asked).toBe(0)
  }
  const { c, open } = computer({ store: new Map([['newVersionAsked', { at: NOW - 2 * DAY, by: 'x', latest: '1.3.0' }]]) })
  const shop = open()
  await shop.round(false)
  expect([c.asked, shop.card()]).toEqual([0, NEWS])
})

alone('a store that cannot be read asks nothing; what makes no sense in it counts as never asked; a clock set back holds it for a day at most', async () => {
  const shut = computer()
  shut.c.isStoreShut = true
  await shut.open().round().catch(() => undefined)
  expect(shut.c.asked).toBe(0)
  for (const kept of ['Acme', null, { at: 'yesterday', latest: 13 }, { at: NOW + 2 * DAY, latest: null }]) {
    const { c, open } = computer({ store: new Map([['newVersionAsked', kept]]) })
    const shop = open()
    await shop.round()
    expect([c.asked, shop.card()]).toEqual([1, NEWS])
  }
})

alone('off, the round asks nothing in any project', async () => {
  setNewVersionNotice(false)
  const { c, open } = computer()
  for (const one of [open(), open()]) for (let day = 0; day < 3; day++, c.now += DAY) await one.round()
  expect(c.asked).toBe(0)
  for (const value of [undefined, 'true', 1]) {
    setNewVersionNotice(value)
    await open().round()
  }
  expect(c.asked).toBe(0)
})

alone('turned off in one project where only the store can keep it, the others ask nothing', async () => {
  const { c, open } = computer({ store: new Map([['option.newVersionNotice', false]]) })
  await open().round()
  await open().round()
  expect(c.asked).toBe(0)
})

alone('a version hidden in one project is hidden in the others', async () => {
  const { open } = computer()
  const [shop, site] = [open(), open()]
  await shop.round()
  await site.round()
  await hideNewVersion(shop.$, '1.3.0')
  await site.round()
  expect([shop.card(), site.card()]).toEqual([null, null])
})

kitTest('T-169: a version is read from a release’s tag alone', {}, () => {
  expect([release('1.3.0'), '{"tag_name":"1.3.0"}', '{"tag_name":"v1.3.0-beta"}', '{"tag_name":"v1.3"}', '[]', '', '{"tag_name":"v1.3.0\\nx"}'].map(versionOfRelease)).toEqual(['1.3.0', '1.3.0', null, null, null, null, null])
  expect(updateAsk()).toContain(UPDATE_COMMANDS)
})
