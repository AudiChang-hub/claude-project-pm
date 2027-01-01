// Automatic updates of the core (T-125, hooks/autoupdate.ts): off by default and then nothing runs; on, an older core's
// project is updated in the background as this chat's turn ends, once, and the person is told or asked. The desktop app, the
// disk, GitHub and the core's program are stood in for from memory; what the program itself does is core/test/update.spec.ts.
import { expect, mock, test as kitTest } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'
import type { EngineInterface, On } from 'claude-code'

import { isAutoUpdateOn, setAutoUpdate } from '../hooks/autoupdate'
import { keyFile, projectKey } from '../hooks/sessions'
import { sumsByHost } from '../hooks/setup'
import { Sha256 } from '../hooks/sha256'

const NOW = Date.parse('2026-10-17T12:00:00.000Z')
const MINUTE = 60_000
const HOUR = 60 * MINUTE
const POLL = 30_000
const PROJECT = 'C:\\Users\\dev\\Projects\\Acme Shop'
const KEY = projectKey(PROJECT)
const DIR = 'C:/home/.claude/project-pm'
const LOG = 'C:/home/.project-pm/install-log.json'
const CURL = 'C:\\Windows\\System32\\curl.exe'
const OWN = 'C:/home/.claude/plugins/data/project-pm/core/auto-local_pm-project-pm-1.2.0.exe'
const SUMS_URL = 'https://github.com/AudiChang-hub/claude-project-pm/releases/download/v1.2.0/SHA256SUMS'
const PROGRAM = 'MZ acme demo program, not a real one'
const START = { cwd: PROJECT, surface: 'desktop', isInteractive: true } as const
const PANE_PROPS = { title: 'PM', isFocused: false, bodyColumns: 44, placement: 'dock', scroll: { offset: 0, bodyRows: 40 } }

const olderLog = {
  version: '1.1.0',
  entries: [
    { kind: 'mcp', command: ['C:\\home\\.project-pm\\bin\\project-pm-1.1.0.exe', 'mcp'] },
    { kind: 'prepush', project: KEY, command: '"C:/home/.project-pm/bin/project-pm-1.1.0.exe"' },
  ],
}
const newerLog = JSON.parse(JSON.stringify(olderLog).replaceAll('1.1.0', '1.2.0'))

type Row = { sessionId: string; title: string; cwd: string; isArchived: boolean; isRunning: boolean; lastActivityAt: string }
const row = (id: string, extra: Partial<Row> = {}): Row => ({ sessionId: id, title: 'Checkout page', cwd: PROJECT, isArchived: false, isRunning: false, lastActivityAt: new Date(NOW - HOUR).toISOString(), ...extra })
const track = (id: string, extra: object = {}) => JSON.stringify({ id, title: id, cwd: PROJECT, plan: [], recap: null, ask: null, lastPrompt: '', lastAnswer: '', turnAt: NOW - HOUR, planAt: 0, ...extra })
const norm = (path: string) => path.replace(/\\/g, '/').replace(/^.*\/\.claude\/project-pm/, DIR).replace(/^.+\/(?=[a-z]:\/)/i, '')
const asBytes = (text: string) => new Uint8Array([...text].map(c => c.charCodeAt(0)))

type Answer = { state: string; lines?: string[]; notes?: string[] } | null
/** What a test sets and reads: `answers` are what `project-pm update` says, in turn, the last one again and again. */
type World = {
  files: Map<string, string>
  store: Map<string, unknown>
  sessions: Row[]
  isAppAway: boolean
  isPaneAway: boolean
  net: 'fine' | 'offline' | 'blocked' | 'down' | 'notOut' | 'noAsset' | 'tampered'
  answers: Answer[]
  curls: string[]
  fetched: string[]
  heads: number
  runs: string[][]
  toasts: string[]
  saved: { key: string; value: unknown }[]
  isConfigShut: boolean
  /** Answers for the core's program in place of `answers` (T-135): its arguments, and how long it may take. */
  core?: (argv: readonly string[], limit: number) => { exitCode: number; stdout: string } | Promise<{ exitCode: number; stdout: string }>
  /** Says what curl prints for one hop, in place of `200 ` (T-135). */
  curl?: (url: string) => Promise<string>
  /** The `autoUpdate` row of `/config` as another window left it; undefined: the engine does not list it. */
  option?: boolean
  /** Done each time the list of chats is asked for. */
  onList?: () => void
  /** How many times a program was read, to be checked (T-138): in the tests it is one piece. */
  reads: number
  /** The hooks folder git says it uses (T-143); null or left out: git gives no answer. What it was asked is in `gits`. */
  hooksDir?: string | null
  gits: string[][]
  /** CLAUDE_CONFIG_DIR, where it is set (T-143). */
  config?: string
  /** When a file last changed, where that matters (T-135). */
  mtimes: Map<string, number>
  /** Every file or folder that was looked up, and those that are links (T-150). */
  looks: string[]
  links: string[]
  /** Off Windows: whether a file may be executed, as the shell says it (T-150). */
  isExecutable?: boolean
}

const OWN_TRACK = `${DIR}/sessions/local_pm.json`
/** This chat in a turn that goes on for as long as the list has it so: what an update waits for (T-257). */
const inTurn = () => [row('local_pm', { isRunning: true })]
const GOES_ON = NOW + 365 * 24 * HOUR
/** This chat's own record, with such a turn in it or taken out again; one the mod noted itself stays. */
function ownTrack(w: World): string | undefined {
  const text = w.files.get(OWN_TRACK)
  const isOn = w.sessions.some(one => one.sessionId === 'local_pm' && one.isRunning)
  if (isOn) return JSON.stringify({ ...JSON.parse(text ?? track('local_pm')), turnStartedAt: GOES_ON })
  if (!text?.includes(String(GOES_ON))) return text
  const { turnStartedAt: _, ...rest } = JSON.parse(text)

  return JSON.stringify(rest)
}

function world(on: On, given: Partial<World> = {}): World {
  const w: World = { files: new Map(), store: new Map(), sessions: [row('local_a')], isAppAway: false, isPaneAway: false, net: 'fine', answers: [{ state: 'updated' }], curls: [], fetched: [], heads: 0, runs: [], toasts: [], saved: [], isConfigShut: false, reads: 0, gits: [], mtimes: new Map(), looks: [], links: [], ...given }
  const { files, store } = w
  files.set(`${DIR}/projects/${keyFile(KEY)}.json`, JSON.stringify({ key: KEY, name: 'Acme Shop', path: PROJECT, pmId: 'local_pm', isDismissed: false, ledger: [], nextId: 1 }))
  files.set('C:/Windows/System32/curl.exe', 'MZ')
  if (!files.has(LOG)) files.set(LOG, JSON.stringify(olderLog))
  mock.env(on, { USERPROFILE: 'C:\\home', SystemRoot: 'C:\\Windows', ...(w.config ? { CLAUDE_CONFIG_DIR: w.config } : {}) })
  on('session.start', ($, e) => ({ cwd: e.cwd }))
  on('turn.start', ($, e) => ({ text: e.text, turnId: e.turnId }) as never)
  on('turn.complete', () => ({ text: '' }))
  on('session.cwd', () => ({ value: PROJECT }))
  on('session.id', () => ({ value: 'transcript-local_pm' }))
  on('session.info', () => ({ value: { platform: 'windows' as const, isHosted: false, transcriptPath: '' } }))
  on('process.hookEnv', () => ({ value: { CLAUDE_PLUGIN_DATA: 'C:\\home\\.claude\\plugins\\data\\project-pm' } }))
  on('command.register', ($, e) => ({ value: { command: e.name } }))
  on('tool.register', ($, e) => ({ value: { tool: `mcp__project-pm__${e.name}` } }))
  on('tool.list', () => ({ value: [] }))
  on('ui.toast', ($, e) => {
    w.toasts.push(String((e as { text?: unknown }).text ?? JSON.stringify(e)))

    return { value: undefined }
  })
  on('ui.log', () => ({ value: undefined }))
  let isPane = false
  on('ui.open', () => {
    isPane = !w.isPaneAway

    return { value: { isPlaced: true } }
  })
  on('ui.panes', () => ({ value: isPane ? [{ id: 'project-pm', title: 'PM', isShown: true, isFocused: false, isPlaced: true }] : [] }))
  on('config.set', ($, e) => {
    if (w.isConfigShut) return { deny: 'the settings file is read only' }
    w.saved.push({ key: e.key, value: e.value })

    return { value: e.value } as never
  })
  on('config.list', () => ({ value: w.option === undefined ? [] : [{ key: 'project-pm.autoUpdate', label: 'Automatic updates', kind: 'boolean', value: w.option, provider: { kind: 'plugin', name: 'project-pm' }, isLocked: false }] }) as never)
  on('store.get', ($, e) => ({ value: store.get(e.key) }))
  on('store.set', ($, e) => {
    store.set(e.key, JSON.parse(JSON.stringify(e.value)))

    return { value: undefined }
  })
  on('store.delete', ($, e) => {
    store.delete(e.key)

    return { value: undefined }
  })
  on('fs.exists', ($, e) => {
    w.looks.push(e.path)

    return { value: files.has(norm(e.path)) || [...files.keys()].some(k => k.startsWith(`${norm(e.path)}/`)) }
  })
  on('fs.read', ($, e) => {
    w.looks.push(e.path)
    if (/\.claude-plugin\/plugin\.json$/.test(e.path.replace(/\\/g, '/'))) return { value: '{"name":"project-pm","version":"1.2.0"}' }
    const text = norm(e.path) === OWN_TRACK ? ownTrack(w) : files.get(norm(e.path))
    if (text === undefined) throw new Error(`ENOENT ${e.path}`)
    const { as, offset = 0, length = text.length } = e as { as?: string; offset?: number; length?: number }
    if (as === 'bytes') w.reads++

    return { value: (as === 'bytes' ? { base64: btoa(text.slice(offset, offset + length)) } : text) as string }
  })
  on('fs.write', ($, e) => {
    files.set(norm(e.path), e.text)

    return { value: undefined }
  })
  on('fs.stat', ($, e) => {
    w.looks.push(e.path)
    const text = files.get(norm(e.path))
    if (text === undefined) throw new Error(`ENOENT ${e.path}`)

    return { value: { kind: 'file' as const, size: text.length, mtimeMs: w.mtimes.get(norm(e.path)) ?? 1, isLink: false } }
  })
  on('fs.list', ($, e) => {
    w.looks.push(e.path)
    const dir = `${norm(e.path)}/`
    const links = w.links.filter(k => k.startsWith(dir) && !k.slice(dir.length).includes('/')).map(k => ({ name: k.slice(dir.length), kind: 'other' as const, size: 0, mtimeMs: 0, isLink: true }))

    return { value: [...links, ...[...files.keys()].filter(k => k.startsWith(dir) && !k.slice(dir.length).includes('/')).map(k => ({ name: k.slice(dir.length), kind: 'file' as const, size: files.get(k)!.length, mtimeMs: w.mtimes.get(k) ?? files.get(k)!.length, isLink: false }))] }
  })
  on('http.fetch', ($, e) => {
    w.fetched.push(e.url)
    if (w.net === 'offline') return { deny: 'getaddrinfo ENOTFOUND github.com' }
    if (w.net === 'blocked') return { deny: 'refused by the network policy' }
    if (w.net === 'down') return { value: { status: 500, ok: false, headers: {}, text: '' } }
    const text = e.url === SUMS_URL && w.net !== 'notOut' ? `${new Sha256().update(asBytes(PROGRAM)).hex()}  project-pm-windows-x64.exe\n` : ''

    return { value: { status: text ? 200 : 404, ok: !!text, headers: {}, text } }
  })
  on('process.run', async ($, e) => {
    const answer = (exitCode: number, stdout: string) => ({ value: { exitCode, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } })
    if (e.argv[0] === CURL) {
      // Asking whether the program's file is there, without getting it (T-206).
      if (e.argv.includes('--head')) {
        w.heads++

        return answer(0, w.net === 'noAsset' ? '404' : '302')
      }
      const out = norm(e.argv[e.argv.indexOf('--output') + 1]!)
      w.curls.push(out)
      if (w.net === 'noAsset') return answer(0, '404 ')
      files.set(out, w.net === 'tampered' ? `${PROGRAM}!` : PROGRAM)

      return answer(0, w.curl ? await w.curl(e.argv.at(-1)!) : '200 ')
    }
    if (/project-pm-1\.2\.0\.exe$/.test(e.argv[0]!)) {
      // Only what the release's SHA256SUMS lists is ever started.
      expect(files.get(norm(e.argv[0]!))).toBe(PROGRAM)
      w.runs.push([...e.argv])
      if (w.core) {
        const { exitCode, stdout } = await w.core(e.argv.slice(1), e.init?.timeoutMs ?? 0)

        return answer(exitCode, stdout)
      }
      const said = w.answers.length > 1 ? w.answers.shift()! : w.answers[0]!
      if (!said) return answer(1, '')
      if (said.state === 'updated') files.set(LOG, JSON.stringify(newerLog))

      return answer(said.state === 'failed' ? 1 : 0, JSON.stringify({ from: '1.1.0', version: '1.2.0', lines: [], notes: [], failed: [], ...said }))
    }
    if (e.argv[0] === '/bin/sh') return answer(w.isExecutable ? 0 : 1, '')
    if (e.argv[0] === 'git' && e.argv.includes('--git-path')) {
      w.gits.push([e.init?.cwd ?? '', e.argv.slice(1).join(' ')])

      return answer(w.hooksDir ? 0 : 128, w.hooksDir ? `${w.hooksDir}\n` : '')
    }
    throw new Error(`${e.argv[0]}: command not found`)
  })
  on('mcp.connect', () => ({ value: { isConnected: false as const, reason: 'failed' as never, message: 'not listed' } }))
  on('mcp.call', ($, e) => {
    const text = (said: string, isError = false) => ({ value: { content: [{ type: 'text' as const, text: said }], isError } })
    if (e.server === 'project-pm') return text('not connected', true)
    if (e.tool === 'get_session') return text(JSON.stringify({ sessionId: 'local_pm', title: 'PM', cwd: PROJECT }))
    if (e.tool === 'list_sessions') w.onList?.()
    if (e.tool === 'list_sessions') return w.isAppAway ? text('not connected', true) : text(JSON.stringify(w.sessions))
    if (e.tool === 'list_events') return text('[assistant] Done.\n[result] done (success), 1 turns')

    return text('unknown', true)
  })

  return w
}

type Clock = ReturnType<typeof mock.clock>
/** Lets `ms` go by, a poll at a time. */
const pass = async (clock: Clock, ms: number) => {
  for (let gone = 0; gone < ms; gone += POLL) await clock.advance(POLL)
}
/** The next try is due in `ms`, as the record kept for every window has it: that time is over at once, without its thousands of polls. */
const afterWait = async (w: World, clock: Clock, ms: number) => {
  const record = w.store.get(`autoUpdate:${KEY}`) as { nextAt: number; at: number }
  // Once given up on, no try writes it any more.
  if (record.nextAt) expect(record.nextAt - record.at).toBe(ms)
  w.store.set(`autoUpdate:${KEY}`, { ...record, nextAt: 0 })
  await pass(clock, 6 * MINUTE)
}
/** The board, on its settings page (T-179): the setup card, its updates and the switches are there. */
const paneOf = async ($: Parameters<TestBody>[0]) => {
  const ui = await $.ui.mount({ plugin: 'project-pm', surface: 'desktop', component: 'Pane', requestId: 'project-pm', props: PANE_PROPS } as never)
  await ui.press({ key: 'tab:settings' })

  return ui
}
const updates = (w: World) => w.runs.filter(argv => argv[1] === 'update').length

for (const lang of ['zh-TW', 'en'] as const) {
  const isEn = lang === 'en'
  // These count the automatic update's own connections: the notice of new versions (T-169), one more a day, is off.
  const test = (name: string, isOn: boolean | undefined, body: TestBody) => kitTest(`T-125 (${lang}): ${name}`, { timeoutMs: 30_000, options: { language: lang, newVersionNotice: false, ...(isOn === undefined ? {} : { autoUpdate: isOn }) } }, body)
  const words = isEn
    ? {
        upgraded: 'Updated by itself to v1.2.0. No hurry. Once the work under way is finished, switch to it:\n1. Quit Claude completely. Closing the window is not enough: on Windows quit from the Claude icon in the system tray, at the bottom right; on a Mac quit from the menu.\n2. Open Claude again and click back into the same chat. Everything in it is still there.',
        done: 'Project PM in Acme Shop updated itself to v1.2.0. No hurry: once the work is finished, quit Claude completely (closing the window is not enough), open it again and click back into the same chat. Everything is still there.',
        failed: 'The automatic update to v1.2.0 didn’t work, for the reason below.',
        checksum: /^The downloaded file doesn’t match the published one/,
        offline: /^Can’t reach GitHub/,
        download: /^The download didn’t finish/,
        waiting: /^The new version is downloaded and checked\. It is applied by itself as soon as this chat ends its turn, with nothing to press/,
        held: /^The new version is downloaded and checked, but it cannot be applied yet, for the reason below/,
        unsure: /^A chat’s record cannot be read \(.+\), so nothing is updated yet$/,
        ask: /^This update stopped to ask you first/,
        stopped: 'This version is not tried again by itself. Press Update below to try once more.',
        again: /^It is tried again in about \d+ h/,
        toastAsk: /needs your OK to update to v1\.2\.0/,
        // The switch says how it stands (T-179), no longer what a press does: off where it can be turned on.
        on: 'Automatic updates: Off',
        off: 'Automatic updates: On',
        what: /every project already set up on this computer.+about 100 MB.+SHA256.+never set up are not touched.+asked first/,
        usage: /^Automatic updates: off\./,
        set: 'Project PM is set up. The core is v1.2.0, and automatic updates are on.',
      }
    : {
        upgraded: '已自動更新到 v1.2.0。不用急，等進行中的工作做完再換成新版：\n1. 完全結束 Claude。只關視窗不算：Windows 從右下角系統匣的 Claude 圖示結束，Mac 從選單結束。\n2. 再打開 Claude，點回同一個對話，紀錄都還在。',
        done: 'Acme Shop 的 Project PM 已自動更新到 v1.2.0。不用急：等工作做完，完全結束 Claude（只關視窗不算）再打開，點回同一個對話就好，紀錄都還在。',
        failed: '自動更新到 v1.2.0 沒有成功，原因如下。',
        checksum: /^下載的檔案和發布時的不一樣/,
        offline: /^連不上 GitHub/,
        download: /^下載沒有完成/,
        waiting: /^新版已下載並核對好。等這個對話做完這一輪，就會自動更新，不用按任何東西/,
        held: /^新版已下載並核對好，但是現在還不能更新，原因寫在下面/,
        unsure: /^有一份對話紀錄讀不到（.+），所以先不更新$/,
        ask: /^這次更新先停下來問你/,
        stopped: '這一版不會再自動嘗試。要再試一次的話，請按下面的「更新」。',
        again: /^大約 \d+ 小時後會自動再試/,
        toastAsk: /要更新到 v1\.2\.0，需要你先同意/,
        on: '自動更新：關',
        off: '自動更新：開',
        what: /每個已經設定好的專案.+約 100 MB.+SHA256.+沒有設定過的專案不會動到.+先問你/,
        usage: /^自動更新：關閉。/,
        set: 'Project PM 已經設定好，核心是 v1.2.0，自動更新已開啟。',
      }

  for (const isOn of [undefined, false]) {
    test(`off (${isOn === undefined ? 'by default' : 'as set'}), nothing is downloaded or run: the card offers Update, as before`, isOn, async ($, on) => {
      const clock = mock.clock(on, { now: NOW })
      const w = world(on)
      await $.session.start(START)
      const ui = await paneOf($)
      await pass(clock, 12 * MINUTE)
      expect([w.curls, w.fetched, w.runs, w.toasts]).toEqual([[], [], [], []])
      expect(await ui.find({ key: 'setup:apply' })).toBeDefined()
      expect(await ui.find({ key: 'setup-auto:0' })).toBeUndefined()
      expect((await ui.find({ key: 'setup:auto' }))?.props.label).toBe(words.on)
      await ui.unmount()
    })
  }

  test('on, an idle project is updated once: downloaded, checked, applied, and the card says the version and to reopen what is open', true, async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    const w = world(on)
    await $.session.start(START)
    const ui = await paneOf($)
    await pass(clock, 12 * MINUTE)
    expect(w.fetched[0]).toBe(SUMS_URL)
    expect(w.curls).toEqual([OWN])
    expect(w.runs).toEqual([[OWN, 'update']])
    expect(w.toasts).toEqual([words.done])
    expect(await ui.find({ type: 'Text', text: words.upgraded })).toBeDefined()
    // The download is let go of, and nothing is left to try again.
    expect(w.files.get(OWN)).toBe('')
    expect([...w.store.keys()].filter(key => key.startsWith('autoUpdate'))).toEqual([])
    await ui.unmount()
  })

  test('on, a project already on this version says so and does nothing', true, async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    const w = world(on, { files: new Map([[LOG, JSON.stringify(newerLog)]]) })
    await $.session.start(START)
    const ui = await paneOf($)
    await pass(clock, 6 * MINUTE)
    expect([w.curls, w.runs, w.toasts]).toEqual([[], [], []])
    expect(await ui.find({ type: 'Text', text: words.set })).toBeDefined()
    expect((await ui.find({ key: 'setup:auto' }))?.props.label).toBe(words.off)
    await ui.unmount()
  })

  test('on, a file that does not match SHA256SUMS is never run; it is said once, tried again a day later, and given up after three', true, async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    const w = world(on, { net: 'tampered' })
    await $.session.start(START)
    const ui = await paneOf($)
    await pass(clock, 6 * MINUTE)
    expect([w.curls.length, w.runs.length, w.toasts.length]).toEqual([1, 0, 1])
    expect(w.files.get(OWN)).toBe('')
    for (const text of [words.failed, words.checksum, words.again]) expect(await ui.find({ type: 'Text', text })).toBeDefined()
    await pass(clock, 12 * MINUTE)
    expect(w.curls.length).toBe(1)
    for (let day = 0; day < 4; day++) await afterWait(w, clock, 24 * HOUR)
    expect([w.curls.length, w.runs.length, w.toasts.length]).toEqual([3, 0, 1])
    expect(await ui.find({ type: 'Text', text: words.stopped })).toBeDefined()
    expect(await ui.find({ key: 'setup:apply' })).toBeDefined()
    await ui.unmount()
  })

  test('on, offline it stays quiet and tries again an hour later', true, async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    const w = world(on, { net: 'offline' })
    await $.session.start(START)
    const ui = await paneOf($)
    await pass(clock, 6 * MINUTE)
    expect([w.fetched.length, w.curls.length, w.toasts.length]).toEqual([1, 0, 0])
    expect(await ui.find({ type: 'Text', text: words.offline })).toBeDefined()
    expect((w.store.get(`autoUpdate:${KEY}`) as { tries: number }).tries).toBe(0)
    w.net = 'fine'
    await pass(clock, 6 * MINUTE)
    expect(updates(w)).toBe(0)
    await afterWait(w, clock, HOUR)
    expect(updates(w)).toBe(1)
    await ui.unmount()
  })

  const ended = { answer: 'ok', durationMs: 1, isAborted: false, turnId: 't', reason: 'answer' } as never

  test('on, a day of agents, other chats and turns with seconds between them: it is applied as the first turn since ends', true, async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    const agents = [{ id: 'a1', description: 'Acme', item: null, type: 'x', isolated: false, state: 'running', startedAt: NOW }]
    const w = world(on, { sessions: [row('local_a', { isRunning: true }), row('local_b', { isRunning: true })] })
    w.files.set(OWN_TRACK, track('local_pm', { agents, background: [{ id: 'b1', label: 'Acme tests', at: NOW }] }))
    w.files.set(`${DIR}/sessions/local_a.json`, track('local_a', { agents }))
    await $.session.start(START)
    await $.turn.start({ turnId: 'turn-0' } as never)
    const ui = await paneOf($)
    // Downloaded meanwhile, once; in the turn nothing is run, and the card says what it waits for.
    await pass(clock, 4 * MINUTE)
    expect([w.curls.length, w.runs.length]).toEqual([1, 0])
    expect(await ui.find({ type: 'Text', text: words.waiting })).toBeDefined()
    await $.turn.complete(ended)
    // The next one begins at once, before anything could be looked at.
    await $.turn.start({ turnId: 'turn-1' } as never)
    await clock.advance(1_000)
    expect([w.curls.length, updates(w), w.toasts]).toEqual([1, 1, [words.done]])
    // The rest of the day: once.
    for (let turn = 2; turn < 6; turn++) {
      await pass(clock, 2 * MINUTE)
      await $.turn.complete(ended)
      await clock.advance(2_000)
      await $.turn.start({ turnId: `turn-${turn}` } as never)
    }
    expect(updates(w)).toBe(1)
    await ui.unmount()
  })

  test('on, a turn that ended while it was still downloaded does not count: it is applied as the one that goes on by then ends', true, async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    let isThere = () => {}
    const w = world(on, { curl: () => new Promise(done => (isThere = () => done('200 '))) })
    await $.session.start(START)
    await $.turn.start({ turnId: 'turn-0' } as never)
    const ui = await paneOf($)
    await pass(clock, 2 * MINUTE)
    await $.turn.complete(ended)
    await $.turn.start({ turnId: 'turn-1' } as never)
    isThere()
    await pass(clock, 6 * MINUTE)
    expect([w.curls.length, updates(w)]).toEqual([1, 0])
    await $.turn.complete(ended)
    await clock.advance(1_000)
    expect(updates(w)).toBe(1)
    await ui.unmount()
  })

  const stands: [string, (w: World) => void, string | RegExp][] = [
    ['a session\'s record cannot be read', w => w.files.set(`${DIR}/sessions/local_a.json`, '{"id":"local_a","ba'), words.unsure],
    ['a record of the core\'s cannot be read', w => w.files.set('C:/home/.project-pm/actors/claude-code%3Aacme2.json', '{ cut off'), words.unsure],
  ]
  for (const [what, make, line] of stands) {
    test(`on, it does not apply where ${what}`, true, async ($, on) => {
      const clock = mock.clock(on, { now: NOW })
      const w = world(on)
      await $.session.start(START)
      // Once the board has its list: a list that never came draws no card.
      const ui = await paneOf($)
      await clock.advance(400)
      make(w)
      await pass(clock, 6 * MINUTE)
      expect(w.runs).toEqual([])
      for (const text of [line, words.held]) expect(await ui.find({ type: 'Text', text })).toBeDefined()
      await ui.unmount()
    })
  }

  for (const [what, make] of [
    ['the app does not say who is at work', w => void (w.isAppAway = true)],
    ['a session\'s last activity is not known', w => void (w.sessions = [row('local_a', { lastActivityAt: '' })])],
  ] as [string, (w: World) => void][]) {
    test(`on, it is applied all the same where ${what}: nobody else is waited for`, true, async ($, on) => {
      const clock = mock.clock(on, { now: NOW })
      const w = world(on)
      await $.session.start(START)
      await clock.advance(400)
      make(w)
      await pass(clock, 6 * MINUTE)
      expect(updates(w)).toBe(1)
    })
  }

  // Once, no words are in it. `seen`: that the call was made at all, so that a name the mod no longer uses shows.
  for (const kind of isEn ? (['fs.exists', 'fs.read', 'fs.write', 'fs.stat', 'fs.list', 'process.run', 'mcp.call', 'store.get', 'store.set', 'session.info', 'ui.toast'] as const) : []) {
    test(`on, ${kind} failing once as the turn ends never leaves it stuck: it is applied, then or at the next try, and once`, true, async ($, on) => {
      const clock = mock.clock(on, { now: NOW })
      let isArmed = false
      let seen = false
      const shaky = ((name: string, ...rest: unknown[]) => {
        const answer = rest.pop() as (...given: unknown[]) => unknown
        const once = (...given: unknown[]) => {
          if (!isArmed) return answer(...given)
          isArmed = false
          seen = true
          throw new Error('EIO: acme')
        }
        return (on as unknown as (...given: unknown[]) => unknown)(name, ...rest, name === kind ? once : answer)
      }) as unknown as On
      const w = world(shaky)
      await $.session.start(START)
      await $.turn.start({ turnId: 'turn-0' } as never)
      await pass(clock, 4 * MINUTE)
      expect(updates(w)).toBe(0)
      isArmed = true
      await $.turn.complete(ended)
      await $.turn.start({ turnId: 'turn-1' } as never)
      await pass(clock, 6 * MINUTE)
      const record = w.store.get(`autoUpdate:${KEY}`) as { nextAt?: number } | undefined
      if (!updates(w)) {
        // Put off, as the card says: its time comes, and a turn ends.
        expect(record?.nextAt).toBeGreaterThan(NOW)
        w.store.set(`autoUpdate:${KEY}`, { ...record, nextAt: 0 })
        await pass(clock, 4 * MINUTE)
        await $.turn.complete(ended)
        await pass(clock, 2 * MINUTE)
      }
      expect([seen, updates(w)]).toEqual([true, 1])
    })
  }

  test('on, this session\'s own turn counts as work', true, async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    const w = world(on)
    await $.session.start(START)
    const ui = await paneOf($)
    await $.turn.start({ turnId: 'turn-1' } as never)
    await pass(clock, 6 * MINUTE)
    expect(w.runs).toEqual([])
    expect(await ui.find({ type: 'Text', text: words.waiting })).toBeDefined()
    await ui.unmount()
  })

  test('on, a project that was never set up is not set up, nor anything downloaded for it', true, async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    // Without the pane, whose setup card gets the program to list what 設定 would change, as before.
    const w = world(on, { files: new Map([[LOG, JSON.stringify({ version: '1.1.0', entries: [olderLog.entries[0], { ...olderLog.entries[1], project: 'c:/users/dev/projects/acme blog' }] })]]), isPaneAway: true })
    await $.session.start(START)
    await pass(clock, 12 * MINUTE)
    expect([w.curls, w.runs, w.toasts]).toEqual([[], [], []])
  })

  test('on, an update that fails says why once, leaves the older version, and is tried three times in all, a day apart', true, async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    const w = world(on, { answers: [{ state: 'failed', lines: ['claude mcp list does not show project-pm', 'Every change of this run was put back'] }] })
    await $.session.start(START)
    const ui = await paneOf($)
    await pass(clock, 12 * MINUTE)
    expect([updates(w), w.toasts.length]).toEqual([1, 1])
    for (const text of [words.failed, 'claude mcp list does not show project-pm', 'Every change of this run was put back', words.again]) expect(await ui.find({ type: 'Text', text })).toBeDefined()
    expect(JSON.parse(w.files.get(LOG)!)).toEqual(olderLog)
    for (let day = 0; day < 5; day++) await afterWait(w, clock, 24 * HOUR)
    expect([updates(w), w.toasts.length, w.curls.length]).toEqual([3, 1, 1])
    expect(await ui.find({ type: 'Text', text: words.stopped })).toBeDefined()
    // The person's own press still works.
    expect(await ui.find({ key: 'setup:apply' })).toBeDefined()
    await ui.unmount()
  })

  test('on, one cut off midway is not started again right after', true, async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    const record = { project: KEY, from: '1.1.0', to: '1.2.0', state: 'applying', at: NOW - 20 * MINUTE, error: null, lines: [], tries: 1, nextAt: NOW + 23 * HOUR, bytes: null }
    const w = world(on, { store: new Map([[`autoUpdate:${KEY}`, record]]) })
    await $.session.start(START)
    const ui = await paneOf($)
    await pass(clock, 12 * MINUTE)
    expect([w.curls, w.runs]).toEqual([[], []])
    expect(await ui.find({ type: 'Text', text: words.failed })).toBeDefined()
    await ui.unmount()
  })

  test('on, where the person has to agree first it asks on the card, by name, and changes nothing until Update is pressed', true, async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    const w = world(on, { answers: [{ state: 'ask', lines: ['Add hooks to settings.json (not agreed to)'] }] })
    await $.session.start(START)
    const ui = await paneOf($)
    await pass(clock, 12 * MINUTE)
    expect([updates(w), w.toasts.length]).toEqual([1, 1])
    expect(w.toasts[0]).toMatch(words.toastAsk)
    expect(await ui.find({ type: 'Text', text: words.ask })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: 'Add hooks to settings.json (not agreed to)' })).toBeDefined()
    // The same answer a day later is no news.
    await afterWait(w, clock, 24 * HOUR)
    expect([updates(w), w.toasts.length]).toEqual([2, 1])
    w.answers = [{ state: 'ask', lines: ['Add hooks to settings.json (not agreed to)'] }, { state: 'updated' }]
    await ui.press({ key: 'setup:apply' })
    expect(w.runs.at(-1)!.slice(1)).toEqual(['init', '--yes', '--json'])
    await ui.unmount()
  })

  test('on, a core that says it cannot be done now holds it up without counting as a try', true, async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    const w = world(on, { answers: [{ state: 'busy', lines: ['Acme terminal is at work'] }, { state: 'busy', lines: ['Acme terminal is at work'] }, { state: 'updated' }] })
    await $.session.start(START)
    const ui = await paneOf($)
    await pass(clock, MINUTE)
    expect(await ui.find({ type: 'Text', text: 'Acme terminal is at work' })).toBeDefined()
    expect(w.store.has(`autoUpdate:${KEY}`)).toBe(false)
    await pass(clock, 6 * MINUTE)
    expect([updates(w), w.toasts]).toEqual([3, [words.done]])
    await ui.unmount()
  })

  test('on, another window that did it, or is at it, leaves nothing to do here: the card follows', true, async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    const w = world(on, { store: new Map([['autoUpdateLease', { by: 'local_other', until: NOW + 10 * MINUTE }]]) })
    await $.session.start(START)
    const ui = await paneOf($)
    await pass(clock, 6 * MINUTE)
    expect([w.curls, w.runs]).toEqual([[], []])
    expect(await ui.find({ key: 'setup:apply' })).toBeDefined()
    w.files.set(LOG, JSON.stringify(newerLog))
    await pass(clock, 6 * MINUTE)
    expect([w.curls, w.runs, w.toasts]).toEqual([[], [], []])
    expect(await ui.find({ type: 'Text', text: words.upgraded })).toBeDefined()
    await ui.unmount()
  })

  // ── What acceptance found (T-125) ──

  const shown = async (ui: Awaited<ReturnType<typeof paneOf>>, text: string | RegExp) => !!(await ui.find({ type: 'Text', text }))

  for (const answer of [{ state: 'ask', lines: ['Acme: the MCP server was changed'] }, { state: 'failed', lines: ['Acme: put back'] }]) {
    test(`on, a card the person hid is there again when a toast points to it (${answer.state})`, true, async ($, on) => {
      const clock = mock.clock(on, { now: NOW })
      const w = world(on, { answers: [answer], sessions: inTurn() })
      await $.session.start(START)
      const ui = await paneOf($)
      await pass(clock, MINUTE)
      await ui.press({ key: 'setup:hide' })
      await pass(clock, MINUTE)
      // Hidden, it stays so while there is nothing to say.
      expect([await ui.find({ key: 'setup:apply' }), w.toasts]).toEqual([undefined, []])
      w.sessions = [row('local_a')]
      await pass(clock, MINUTE)
      expect(w.toasts.length).toBe(1)
      expect(await shown(ui, answer.lines[0]!)).toBe(true)
      expect(await ui.find({ key: 'setup:apply' })).toBeDefined()
      // Hidden again, the same answer a day later is no news and leaves it so.
      await ui.press({ key: 'setup:hide' })
      await afterWait(w, clock, 24 * HOUR)
      expect([updates(w), w.toasts.length, await ui.find({ key: 'setup:apply' })]).toEqual([2, 1, undefined])
      await ui.unmount()
    })
  }

  test('on, setup removed while an update was under way is not said to be a failed update', true, async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    const w = world(on, {
      core: () => {
        w.files.set(LOG, JSON.stringify({ ...olderLog, entries: [] }))

        return { exitCode: 0, stdout: JSON.stringify({ state: 'notSetUp', from: null, version: '1.2.0', lines: [], notes: [] }) }
      },
    })
    await $.session.start(START)
    const ui = await paneOf($)
    await pass(clock, 12 * MINUTE)
    expect([updates(w), w.toasts, w.files.get(OWN)]).toEqual([1, [], ''])
    expect([await shown(ui, words.failed), [...w.store.keys()].filter(key => key.startsWith('autoUpdate'))]).toEqual([false, []])
    await ui.unmount()
  })

  const NOTE = 'Acme: the check line of pre-push was changed, so it was not touched'
  test('on, what the core has to say beside the update is on the card, and the toast says to look', true, async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    const w = world(on, { answers: [{ state: 'updated', notes: [NOTE] }] })
    await $.session.start(START)
    const ui = await paneOf($)
    await pass(clock, 6 * MINUTE)
    expect(w.toasts.length).toBe(1)
    expect(w.toasts[0]).toMatch(isEn ? /to v1\.2\.0, and there is something to look at on the board’s Settings page/ : /到 v1\.2\.0，有些地方要你看一下，寫在看板的「設定」頁/)
    expect(await shown(ui, words.upgraded)).toBe(true)
    expect(await shown(ui, `${isEn ? 'Good to know:' : '要注意：'}\n${NOTE}`)).toBe(true)
    await ui.unmount()
  })

  for (const state of ['ask', 'failed']) {
    test(`on, what the core has to say beside it is on the card too where it is not applied (${state})`, true, async ($, on) => {
      const clock = mock.clock(on, { now: NOW })
      world(on, { answers: [{ state, lines: ['Acme: why'], notes: [NOTE] }] })
      await $.session.start(START)
      const ui = await paneOf($)
      await pass(clock, 6 * MINUTE)
      for (const text of ['Acme: why', isEn ? 'Good to know:' : '要注意：', NOTE]) expect(await shown(ui, text)).toBe(true)
      await ui.unmount()
    })
  }

  const downloadBy = (id: string, version = '1.2.0') => OWN.replace('local_pm', id).replace('1.2.0', version)
  const checkedAs = (file: string) => ({ [file]: { size: PROGRAM.length, mtimeMs: 1, sha: new Sha256().update(asBytes(PROGRAM)).hex() } })

  test('on, a download another window left after a question or a failure is used again, not made anew', true, async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    const theirs = downloadBy('local_gone')
    const w = world(on, { files: new Map([[theirs, PROGRAM]]), store: new Map([['coreChecked', checkedAs(theirs)]]), answers: [{ state: 'ask', lines: ['Acme'] }, { state: 'updated' }] })
    await $.session.start(START)
    const ui = await paneOf($)
    await pass(clock, 6 * MINUTE)
    expect([w.curls, w.runs]).toEqual([[], [[theirs, 'update']]])
    expect(w.files.get(theirs)).toBe(PROGRAM)
    await afterWait(w, clock, 24 * HOUR)
    expect([w.curls, updates(w)]).toEqual([[], 2])
    // Of no more use then: the window that made it is gone.
    await pass(clock, 6 * MINUTE)
    expect(w.files.get(theirs)).toBe('')
    await ui.unmount()
  })

  test('on, a download is emptied once it is of no use: used up, given up on, or left behind; never one that is still coming', true, async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    const [older, coming] = [downloadBy('local_gone', '1.1.0'), downloadBy('local_other')]
    const w = world(on, { files: new Map([[older, PROGRAM], [coming, 'MZ half of it']]), answers: [{ state: 'failed', lines: ['Acme'] }] })
    w.mtimes.set(coming, NOW)
    await $.session.start(START)
    const ui = await paneOf($)
    await pass(clock, 6 * MINUTE)
    expect([w.files.get(older), w.files.get(coming), w.files.get(OWN)]).toEqual(['', 'MZ half of it', PROGRAM])
    for (let day = 0; day < 3; day++) await afterWait(w, clock, 24 * HOUR)
    expect([updates(w), w.curls, w.files.get(OWN), w.files.get(coming)]).toEqual([3, [OWN], '', 'MZ half of it'])
    await ui.unmount()
  })

  for (const [what, text] of [['names no session', '{}'], ['has no list of steps', '{"id":"local_a"}']] as const) {
    test(`on, a session whose record ${what} counts as at work`, true, async ($, on) => {
      const clock = mock.clock(on, { now: NOW })
      const w = world(on)
      w.files.set(`${DIR}/sessions/local_a.json`, text)
      await $.session.start(START)
      const ui = await paneOf($)
      await pass(clock, 6 * MINUTE)
      expect(w.runs).toEqual([])
      expect(await shown(ui, words.unsure)).toBe(true)
      await ui.unmount()
    })
  }

  for (const when of ['before the download', 'during the download', 'while it waits'] as const) {
    test(`turned off in another window ${when}, this one starts nothing more, and its card says it is off`, true, async ($, on) => {
      const clock = mock.clock(on, { now: NOW })
      const w = world(on, {
        option: when !== 'before the download',
        sessions: inTurn(),
        curl: async () => {
          if (when === 'during the download' && w.curls.length === 1) w.option = false

          return '200 '
        },
      })
      await $.session.start(START)
      const ui = await paneOf($)
      await pass(clock, MINUTE)
      w.option = false
      w.sessions = [row('local_a')]
      await pass(clock, 6 * MINUTE)
      expect([w.curls.length, w.runs, w.toasts]).toEqual([when === 'before the download' ? 0 : 1, [], []])
      expect(w.files.get(OWN) ?? '').toBe('')
      expect((await ui.find({ key: 'setup:auto' }))?.props.label).toBe(words.on)
      expect(await ui.find({ key: 'setup-auto:0' })).toBeUndefined()
      // On again there: it goes on here too.
      w.option = true
      await pass(clock, 6 * MINUTE)
      expect(updates(w)).toBe(1)
      await ui.unmount()
    })
  }

  // ── What the acceptance of T-257 found ──

  const passing = isEn ? /^The new version is downloaded and checked, but .+ Once that is over, it is applied by itself, with nothing to press\.$/ : /^新版已下載並核對好，但是.+等它結束後就會自動更新，不用按任何東西。$/
  const seenTo = isEn ? /Once that is seen to/ : /處理好之後/
  const otherWindow = isEn ? /^Another window is setting up, updating or removing Project PM right now, so nothing was touched\.$/ : /^另一個視窗正在設定、更新或移除 Project PM，這次先不動任何東西。$/
  const isOnCard = async (ui: Awaited<ReturnType<typeof paneOf>>, text: string | RegExp) => !!(await ui.find({ type: 'Text', text }))
  /** The core says that it cannot do it now, by what ends by itself. */
  const isLater = (lines: string[], notes: string[]) => (argv: string[]) => ({ exitCode: 0, stdout: argv[0] === 'update' ? JSON.stringify({ state: 'busy', lines, notes, isLocked: true }) : '' })

  for (const how of ['in another window', 'here']) {
    test(`T-257: off ${how} and on again in a later turn, it waits for that turn to end, as its card says`, true, async ($, on) => {
      const clock = mock.clock(on, { now: NOW })
      const w = world(on, { option: true, sessions: inTurn() })
      await $.session.start(START)
      const ui = await paneOf($)
      const turn = async (isOn: boolean) => (how === 'here' ? void (await $.command.run({ command: 'pm', args: `auto-update ${isOn ? 'on' : 'off'}` } as never)) : void (w.option = isOn))
      await pass(clock, MINUTE)
      await turn(false)
      await $.turn.complete(ended)
      await pass(clock, MINUTE)
      await turn(true)
      await pass(clock, 12 * MINUTE)
      expect([updates(w), await isOnCard(ui, words.waiting)]).toEqual([0, true])
      w.sessions = [row('local_a')]
      await $.turn.complete(ended)
      await pass(clock, MINUTE)
      expect(updates(w)).toBe(1)
      await ui.unmount()
    })
  }

  test('T-257: a push that holds the core up is no try and no news: every few minutes for an hour, then once an hour', true, async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    const w = world(on, { option: true, core: isLater(['Acme: a push is running'], ['Acme: wait for it']) })
    await $.session.start(START)
    const ui = await paneOf($)
    await pass(clock, 4 * MINUTE)
    expect(updates(w)).toBe(2)
    expect([await isOnCard(ui, passing), await isOnCard(ui, 'Acme: a push is running'), await isOnCard(ui, 'Acme: wait for it'), await isOnCard(ui, seenTo), w.toasts]).toEqual([true, true, true, false, []])
    await pass(clock, HOUR)
    const inFirstHour = updates(w)
    await pass(clock, 6 * HOUR)
    const later = updates(w) - inFirstHour
    expect([inFirstHour >= 10 && inFirstHour <= 15, later >= 4 && later <= 6, w.toasts]).toEqual([true, true, []])
    w.core = undefined
    await pass(clock, HOUR + 6 * MINUTE)
    expect([updates(w) - inFirstHour - later, w.toasts.length]).toEqual([1, 1])
    await ui.unmount()
  })

  test('T-257: another window at the setup is waited for, and nobody is told to press or to see to it', true, async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    const w = world(on, { option: true, core: isLater(['Acme: wait, then try again'], []) })
    await $.session.start(START)
    const ui = await paneOf($)
    await pass(clock, 2 * MINUTE)
    expect([await isOnCard(ui, passing), await isOnCard(ui, otherWindow), await isOnCard(ui, 'Acme: wait, then try again'), await isOnCard(ui, seenTo)]).toEqual([true, true, false, false])
    await ui.unmount()
  })

  test('T-257: a program changed while the last look before it runs goes on is not run', true, async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    const w = world(on, { option: true, sessions: inTurn() })
    await $.session.start(START)
    await pass(clock, MINUTE)
    expect(w.files.get(OWN)).toBe(PROGRAM)
    // Changed as the list of chats is asked for, which is after the program was looked for and before it is run.
    w.onList = () => void w.files.set(OWN, `X${PROGRAM.slice(1)}`)
    w.sessions = [row('local_a')]
    await $.turn.complete(ended)
    await pass(clock, MINUTE)
    expect([updates(w), w.files.get(OWN) === PROGRAM]).toEqual([0, false])
  })

  test('T-174: turned off in another window as the download begins: it is not gone on with', true, async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    const w: World = world(on, {
      option: true,
      curl: async url => {
        if (url.includes('githubusercontent')) return '200 '
        if (w.curls.length === 1) w.option = false

        return '302 https://release-assets.githubusercontent.com/acme?sig=demo'
      },
    })
    await $.session.start(START)
    const ui = await paneOf($)
    await pass(clock, 6 * MINUTE)
    expect([w.curls.length, w.runs, w.toasts]).toEqual([1, [], []])
    expect(await ui.find({ key: 'setup-auto:0' })).toBeUndefined()
    // On again there: it gets it after all.
    w.option = true
    await pass(clock, 6 * MINUTE)
    expect([w.curls.length, updates(w)]).toEqual([3, 1])
    await ui.unmount()
  })

  test('turned off here, the download goes, but not while the core is at an update that may be running it', true, async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    const w = world(on, { answers: [{ state: 'ask', lines: ['Acme'] }] })
    await $.session.start(START)
    const ui = await paneOf($)
    await pass(clock, MINUTE)
    w.files.set(`${LOG}.lock`, '4242 0a1b2c')
    await ui.press({ key: 'setup:auto' })
    expect(w.files.get(OWN)).toBe(PROGRAM)
    w.files.delete(`${LOG}.lock`)
    await $.command.run({ command: 'pm', args: 'auto-update off' } as never)
    expect(w.files.get(OWN)).toBe('')
    await ui.unmount()
  })

  test('the card turns it on after saying what it does, and off again with one press; /pm auto-update does the same', undefined, async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    const w = world(on)
    await $.session.start(START)
    const ui = await paneOf($)
    await clock.advance(1000)
    await ui.press({ key: 'setup:auto' })
    expect(w.saved).toEqual([])
    expect(await ui.find({ type: 'Text', text: words.what })).toBeDefined()
    await ui.press({ key: 'setup:auto-no' })
    expect(w.saved).toEqual([])
    await ui.press({ key: 'setup:auto' })
    await ui.press({ key: 'setup:auto-yes' })
    expect(w.saved).toEqual([{ key: 'project-pm.autoUpdate', value: true }])
    expect((await ui.find({ key: 'setup:auto' }))?.props.label).toBe(words.off)
    await ui.press({ key: 'setup:auto' })
    expect(w.saved.at(-1)).toEqual({ key: 'project-pm.autoUpdate', value: false })
    const pm = async (args: string) => String(((await $.command.run({ command: 'pm', args } as never)) as { text?: unknown }).text)
    expect(await pm('auto-update')).toMatch(words.usage)
    await pm('auto-update on')
    expect(w.saved.at(-1)).toEqual({ key: 'project-pm.autoUpdate', value: true })
    await pm('auto-update off')
    expect(w.saved.at(-1)).toEqual({ key: 'project-pm.autoUpdate', value: false })
    w.isConfigShut = true
    expect(await pm('auto-update on')).toMatch(/the settings file is read only/)
    await pass(clock, 6 * MINUTE)
    expect([w.curls, w.runs]).toEqual([[], []])
    await ui.unmount()
  })
}

for (const [where, to, isTaken] of [['GitHub’s own file host', 'https://release-assets.githubusercontent.com/acme-sums?sig=demo', true], ['anywhere else', 'https://downloads.acme.example/SHA256SUMS', false], ['GitHub without https', 'http://github.com/acme/SHA256SUMS', false]] as const)
  kitTest(`T-174: the list of checksums redirected to ${where} is ${isTaken ? 'taken' : 'not asked for there'}`, async () => {
    const asked: string[] = []
    // As the engine does it: followed by itself, wherever to, unless it is asked not to. Claude Code 2.1.328 cannot be asked, so the engine itself is not used here.
    const fetch = async (url: string, init?: { redirect?: string }) => {
      asked.push(url)
      if (url === SUMS_URL && init?.redirect === 'manual') return { status: 302, ok: false, headers: { location: to }, text: '' }

      return { status: 200, ok: true, headers: {}, text: 'acme sums' }
    }
    expect(await sumsByHost({ http: { fetch } } as unknown as EngineInterface, SUMS_URL)).toBe(isTaken ? 'acme sums' : 'download')
    expect(asked).toEqual(isTaken ? [SUMS_URL, to] : [SUMS_URL])
  })

kitTest('T-125: anything but true is off', () => {
  for (const value of [undefined, null, 'true', 1, false]) {
    setAutoUpdate(value)
    expect(isAutoUpdateOn()).toBe(false)
  }
  setAutoUpdate(true)
  expect(isAutoUpdateOn()).toBe(true)
  setAutoUpdate(false)
})

// ── T-135: an update that takes long, and one the mod was loaded anew in the middle of ──

for (const lang of ['zh-TW', 'en'] as const) {
  for (const how of ['press', 'auto'] as const) {
    kitTest(`T-135 (${lang}): init has the time to put everything back, however it was started (${how})`, { timeoutMs: 30_000, options: { language: lang, autoUpdate: how === 'auto' } }, async ($, on) => {
      const clock = mock.clock(on, { now: NOW })
      const limits: number[] = []
      const putBack = 'Every change of this run was put back'
      world(on, {
        core: (_argv, limit) => {
          limits.push(limit)
          // Each command init asks Claude Code for runs into its own limit: some five minutes, the way back included.
          if (limit < 5 * MINUTE) throw new Error('timed out')

          return { exitCode: 1, stdout: JSON.stringify({ state: 'failed', lines: [putBack], failed: [putBack], notes: [] }) }
        },
      })
      await $.session.start(START)
      const ui = await paneOf($)
      await pass(clock, how === 'auto' ? 6 * MINUTE : MINUTE)
      if (how === 'press') await ui.press({ key: 'setup:apply' })
      expect(limits).toEqual([10 * MINUTE])
      expect(await ui.find({ type: 'Text', text: putBack })).toBeDefined()
      await ui.unmount()
    })
  }

  /**
   * The mod loaded anew while a press of 更新 was under way, whose own copy of the module is gone: the card's value
   * outlives that, and is `held` until this copy writes it.
   */
  const reloaded = (on: On, held: object) => {
    let isWritten = false
    on('state.get', { plugin: 'project-pm', key: 'setup' }, async ($, e, next) => {
      const got = (await next(e)) as { value: object }

      return (isWritten ? got : { ...got, value: { ...got.value, value: held } }) as never
    })
    on('state.set', { plugin: 'project-pm', key: 'setup' }, ($, e, next) => {
      isWritten = true

      return next(e)
    })
  }
  const LOCK = `${LOG}.lock`
  const [updating, offered, upgraded] = lang === 'en' ? ['Updating…', 'Update', /^Updated to v1\.2\.0\./] : ['更新中…', '更新', /^已更新到 v1\.2\.0。/]
  const applying = (run?: object) => ({ phase: 'applying', project: KEY, changes: [], notes: [], error: null, failed: [], upgrade: { from: '1.1.0', to: '1.2.0' }, ...(run ? { run } : {}) })
  type Ui = Awaited<ReturnType<typeof paneOf>>
  const cardOf = async (ui: Ui) => ({ isUpdating: !!(await ui.find({ type: 'Text', text: updating })), button: (await ui.find({ key: 'setup:apply' }))?.props.label })
  const AT_WORK = { isUpdating: true, button: undefined }

  for (const [name, run, waits] of [
    ['init had begun and gives no sign of itself', { id: NOW, at: NOW, isInit: true }, MINUTE],
    ['the program was still on its way', { id: NOW, at: NOW }, 10 * MINUTE],
    ['an older copy of the mod began it, and did not say when', undefined, 10 * MINUTE],
  ] as const) {
    kitTest(`T-135 (${lang}): an update the mod was loaded anew in the middle of ends by itself, and is offered again: ${name}`, { timeoutMs: 30_000, options: { language: lang } }, async ($, on) => {
      const clock = mock.clock(on, { now: NOW })
      reloaded(on, applying(run))
      const w = world(on)
      await $.session.start(START)
      const ui = await paneOf($)
      await pass(clock, waits - POLL)
      expect(await cardOf(ui)).toEqual(AT_WORK)
      await pass(clock, 3 * POLL)
      expect(await cardOf(ui)).toEqual({ isUpdating: false, button: offered })
      expect(w.runs).toEqual([])
      await ui.press({ key: 'setup:apply' })
      expect(w.runs.map(argv => argv.slice(1))).toEqual([['update']])
      expect(await ui.find({ type: 'Text', text: upgraded })).toBeDefined()
      await ui.unmount()
    })
  }

  for (const [name, end] of [['put back', olderLog], ['done', newerLog]] as const) {
    kitTest(`T-135 (${lang}): while init still runs after the mod was loaded anew, the card says so and starts no other; it then shows what is on disk (${name})`, { timeoutMs: 30_000, options: { language: lang } }, async ($, on) => {
      const clock = mock.clock(on, { now: NOW })
      reloaded(on, applying({ id: NOW, at: NOW, isInit: true }))
      const w = world(on)
      w.files.set(LOCK, '4242 0a1b2c')
      await $.session.start(START)
      const ui = await paneOf($)
      for (let gone = 0; gone < 8 * MINUTE; gone += POLL) {
        // init gives a sign every 2 s, and writes its log before it has looked whether all of it works.
        w.mtimes.set(LOCK, NOW + gone + POLL - 2_000)
        if (gone === 4 * MINUTE) w.files.set(LOG, JSON.stringify(newerLog))
        await clock.advance(POLL)
        expect(await cardOf(ui)).toEqual(AT_WORK)
      }
      w.files.set(LOG, JSON.stringify(end))
      w.files.delete(LOCK)
      await pass(clock, MINUTE)
      expect(await cardOf(ui)).toEqual({ isUpdating: false, button: name === 'done' ? undefined : offered })
      expect(!!(await ui.find({ type: 'Text', text: upgraded }))).toBe(name === 'done')
      expect(w.runs).toEqual([])
      await ui.unmount()
    })
  }

  kitTest(`T-135 (${lang}): an update under way in this copy of the mod is left to it, however long`, { timeoutMs: 30_000, options: { language: lang } }, async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    let finish = () => {}
    const begun: string[] = []
    const w = world(on, {
      core: async argv => {
        begun.push(argv.join(' '))
        await new Promise<void>(resolve => (finish = resolve))
        w.files.set(LOG, JSON.stringify(newerLog))

        return { exitCode: 0, stdout: JSON.stringify({ state: 'updated', from: '1.1.0', version: '1.2.0', lines: [], notes: [] }) }
      },
    })
    await $.session.start(START)
    const ui = await paneOf($)
    await pass(clock, MINUTE)
    const press = ui.press({ key: 'setup:apply' })
    await pass(clock, 9 * MINUTE)
    expect(await cardOf(ui)).toEqual(AT_WORK)
    expect(begun).toEqual(['update'])
    finish()
    await press
    expect(await ui.find({ type: 'Text', text: upgraded })).toBeDefined()
    await ui.unmount()
  })

  kitTest(`T-135 (${lang}): an update that a copy of the mod loaded since has given up starts no init, and leaves the card alone`, { timeoutMs: 30_000, options: { language: lang } }, async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    // From the download on, the card is as that other copy left it: offered again.
    const { phase: _, ...card } = applying()
    let isGivenUp = false
    on('state.get', { plugin: 'project-pm', key: 'setup' }, async ($, e, next) => {
      const got = (await next(e)) as { value: object }

      return (isGivenUp ? { ...got, value: { ...got.value, value: { ...card, phase: 'ready' } } } : got) as never
    })
    const curls = Object.defineProperty([] as string[], 'push', { value: () => (isGivenUp = true) })
    const w = world(on, { curls })
    await $.session.start(START)
    const ui = await paneOf($)
    await pass(clock, MINUTE)
    await ui.press({ key: 'setup:apply' })
    expect(isGivenUp).toBe(true)
    expect(w.runs).toEqual([])
    expect(await cardOf(ui)).toEqual({ isUpdating: false, button: offered })
    await ui.unmount()
  })

  // The same for a first download and for Remove setup, which the card also only shows under way.
  const removing = lang === 'en' ? 'Removing…' : '移除中…'
  const NOTHING_SET_UP = { ...olderLog, entries: [] }
  const under = (phase: 'fetching' | 'removing', run?: object) => ({ phase, project: KEY, changes: [], notes: [], error: null, failed: [], ...(run ? { run } : {}) })
  const stateOf = async (ui: Ui) => ({
    isFetching: !!(await ui.find({ type: 'Text', text: /100 MB/ })),
    isRemoving: !!(await ui.find({ type: 'Text', text: removing })),
    canSetUp: !!(await ui.find({ key: 'setup:apply' })),
    canRemove: !!(await ui.find({ key: 'setup:remove' })),
  })
  const [FETCHING, REMOVING, SET_UP, NOT_SET_UP] = [{ isFetching: true }, { isRemoving: true }, { canRemove: true }, { canSetUp: true }].map(one => ({ isFetching: false, isRemoving: false, canSetUp: false, canRemove: false, ...one }))
  const listed = { exitCode: 0, stdout: JSON.stringify({ changes: ['SKILL.md'], notes: [] }) }

  for (const [name, run] of [['', { id: NOW, at: NOW }], [' (begun by an older copy of the mod)', undefined]] as const) {
    for (const isSetUpSince of [false, true]) {
      kitTest(`T-135 (${lang}): a first download the mod was loaded anew in the middle of ends by itself, ${isSetUpSince ? 'and is not made again where the project was set up since' : 'and is made again only once the first can no longer run'}${name}`, { timeoutMs: 30_000, options: { language: lang } }, async ($, on) => {
        const clock = mock.clock(on, { now: NOW })
        reloaded(on, under('fetching', run))
        const w = world(on, { files: new Map([[LOG, JSON.stringify(isSetUpSince ? newerLog : NOTHING_SET_UP)]]), core: () => listed })
        await $.session.start(START)
        const ui = await paneOf($)
        await pass(clock, 10 * MINUTE - POLL)
        expect([await stateOf(ui), w.curls, w.runs]).toEqual([FETCHING, [], []])
        await pass(clock, 3 * POLL)
        expect(await stateOf(ui)).toEqual(isSetUpSince ? SET_UP : NOT_SET_UP)
        expect([w.curls.length, w.runs.map(argv => argv.slice(1))]).toEqual(isSetUpSince ? [0, []] : [1, [['init', '--json']]])
        await ui.unmount()
      })
    }
  }

  for (const isGone of [true, false]) {
    kitTest(`T-135 (${lang}): while uninstall still runs after the mod was loaded anew, the card says so and starts nothing; it then shows what is on disk (${isGone ? 'removed' : 'still set up'})`, { timeoutMs: 30_000, options: { language: lang } }, async ($, on) => {
      const clock = mock.clock(on, { now: NOW })
      reloaded(on, under('removing', { id: NOW, at: NOW, isInit: true }))
      const w = world(on, { files: new Map([[LOG, JSON.stringify(newerLog)], [LOCK, '4242 0a1b2c']]), core: () => listed })
      await $.session.start(START)
      const ui = await paneOf($)
      for (let gone = 0; gone < 8 * MINUTE; gone += POLL) {
        w.mtimes.set(LOCK, NOW + gone + POLL - 2_000)
        await clock.advance(POLL)
        expect([await stateOf(ui), w.curls, w.runs]).toEqual([REMOVING, [], []])
      }
      if (isGone) w.files.set(LOG, JSON.stringify(NOTHING_SET_UP))
      w.files.delete(LOCK)
      await pass(clock, MINUTE)
      expect(await stateOf(ui)).toEqual(isGone ? NOT_SET_UP : SET_UP)
      // Its setup was removed: nothing is got ready by itself, and the card says why (T-167).
      expect([w.curls, w.runs]).toEqual([[], []])
      expect(!!(await ui.find({ type: 'Text', text: lang === 'en' ? /or its setup was removed\./ : /或設定已經移除。/ }))).toBe(isGone)
      // Nobody set anything up just now.
      expect(!!(await ui.find({ type: 'Text', text: lang === 'en' ? 'Project PM is set up.' : 'Project PM 已經設定好。' }))).toBe(!isGone)
      await ui.unmount()
    })
  }

  for (const [name, run] of [['', { id: NOW, at: NOW }], [' (begun by an older copy of the mod)', undefined]] as const) {
    kitTest(`T-135 (${lang}): Remove setup that was still getting its program as the mod was loaded anew ends by itself, still set up${name}`, { timeoutMs: 30_000, options: { language: lang } }, async ($, on) => {
      const clock = mock.clock(on, { now: NOW })
      reloaded(on, under('removing', run))
      const w = world(on, { files: new Map([[LOG, JSON.stringify(newerLog)]]) })
      await $.session.start(START)
      const ui = await paneOf($)
      await pass(clock, 10 * MINUTE - POLL)
      expect(await stateOf(ui)).toEqual(REMOVING)
      await pass(clock, 3 * POLL)
      expect([await stateOf(ui), w.curls, w.runs]).toEqual([SET_UP, [], []])
      await ui.unmount()
    })
  }

  kitTest(`T-135 (${lang}): Remove setup under way in this copy of the mod is left to it, however long`, { timeoutMs: 30_000, options: { language: lang } }, async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    let finish = () => {}
    const w = world(on, {
      files: new Map([[LOG, JSON.stringify(newerLog)]]),
      core: async argv => {
        if (argv[0] !== 'uninstall') return listed
        await new Promise<void>(resolve => (finish = resolve))
        w.files.set(LOG, JSON.stringify(NOTHING_SET_UP))

        return { exitCode: 0, stdout: JSON.stringify({ undone: 6, notes: [], failed: [] }) }
      },
    })
    await $.session.start(START)
    const ui = await paneOf($)
    await pass(clock, MINUTE)
    await ui.press({ key: 'setup:remove' })
    const press = ui.press({ key: 'setup:remove-yes' })
    await pass(clock, 9 * MINUTE)
    expect(await stateOf(ui)).toEqual(REMOVING)
    expect(w.runs.map(argv => argv.slice(1))).toEqual([['uninstall', '--yes', '--json']])
    finish()
    await press
    expect(await stateOf(ui)).toEqual(NOT_SET_UP)
    await ui.unmount()
  })

  // What a copy of the mod still does once one loaded since has given its work up, the card then being that one's.
  const givenUp = (on: On, held: object) => {
    const now = { isSo: false }
    on('state.get', { plugin: 'project-pm', key: 'setup' }, async ($, e, next) => {
      const got = (await next(e)) as { value: object }

      return (now.isSo ? { ...got, value: { ...got.value, value: held } } : got) as never
    })

    return now
  }

  kitTest(`T-135 (${lang}): Remove setup that a copy of the mod loaded since has given up starts no uninstall`, { timeoutMs: 30_000, options: { language: lang } }, async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    const now = givenUp(on, { ...under('fetching'), phase: 'set' })
    const w = world(on, {
      files: new Map([[LOG, JSON.stringify(newerLog)]]),
      curl: async () => {
        now.isSo = true

        return '200 '
      },
    })
    await $.session.start(START)
    const ui = await paneOf($)
    await pass(clock, MINUTE)
    await ui.press({ key: 'setup:remove' })
    await ui.press({ key: 'setup:remove-yes' })
    expect([w.curls.length, w.runs]).toEqual([1, []])
    expect(await stateOf(ui)).toEqual(SET_UP)
    await ui.unmount()
  })

  const CDN = 'https://release-assets.githubusercontent.com/acme/demo.exe'
  kitTest(`T-135 (${lang}): a download that a copy of the mod loaded since has given up goes no further, and leaves the file to that copy's own`, { timeoutMs: 30_000, options: { language: lang } }, async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    const now = givenUp(on, under('fetching', { id: NOW + 1, at: NOW + 1 }))
    const w = world(on, {
      files: new Map([[LOG, JSON.stringify(NOTHING_SET_UP)]]),
      core: () => listed,
      curl: async () => {
        now.isSo = true
        w.files.set(w.curls[0]!, 'the other copy is at it')

        return `302 ${CDN}`
      },
    })
    await $.session.start(START)
    const ui = await paneOf($)
    await pass(clock, MINUTE)
    expect([w.curls.length, w.runs]).toEqual([1, []])
    expect(w.files.get(w.curls[0]!)).toBe('the other copy is at it')
    await ui.unmount()
  })

  kitTest(`T-135 (${lang}): each hop of a download counts anew, so that none is still running when the card is given up`, { timeoutMs: 30_000, options: { language: lang } }, async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    let card: { phase?: string; run?: { at: number } } = {}
    on('state.set', { plugin: 'project-pm', key: 'setup' }, ($, e, next) => {
      card = e.value as typeof card

      return next(e)
    })
    let hopOn = () => {}
    const begun: (number | undefined)[] = []
    const w = world(on, {
      files: new Map([[LOG, JSON.stringify(NOTHING_SET_UP)]]),
      core: () => listed,
      curl: async url => {
        begun.push(card.run?.at)
        if (url === CDN) return '200 '
        await new Promise<void>(resolve => (hopOn = resolve))

        return `302 ${CDN}`
      },
    })
    await $.session.start(START)
    const ui = await paneOf($)
    await pass(clock, 9 * MINUTE)
    hopOn()
    await pass(clock, MINUTE)
    expect(begun.length).toBe(2)
    expect(begun[1]! - begun[0]!).toBeGreaterThanOrEqual(8 * MINUTE)
    expect(w.curls.length).toBe(2)
    expect(await stateOf(ui)).toEqual(NOT_SET_UP)
    await ui.unmount()
  })

  // ── What the second acceptance found (T-125) ──

  const isEn = lang === 'en'
  // The automatic update's own connections alone, as above: without the notice of new versions (T-169).
  const again = (name: string, autoUpdate: boolean, body: TestBody) => kitTest(`T-125 (${lang}): ${name}`, { timeoutMs: 30_000, options: { language: lang, newVersionNotice: false, autoUpdate } }, body)
  const texts = isEn
    ? { ask: /^This update stopped to ask you first/, failed: /^The automatic update to v1\.2\.0 didn’t work/, soon: /^Automatic updates are on: it is downloaded/, done: /^Updated by itself to v1\.2\.0\. No hurry/, notes: 'Good to know:' }
    : { ask: /^這次更新先停下來問你/, failed: /^自動更新到 v1\.2\.0 沒有成功/, soon: /^自動更新已開啟：會在背景下載/, done: /^已自動更新到 v1\.2\.0。不用急/, notes: '要注意：' }
  const isShown = async (ui: Ui, text: string | RegExp) => !!(await ui.find({ type: 'Text', text }))
  const base = { project: KEY, changes: [], notes: [], error: null, failed: [] }
  /** What the card may still say when the mod is loaded anew, by a newer version of itself. */
  const HELD = [
    ['that all is set up', { ...base, phase: 'set', version: '1.1.0' }],
    ['that an earlier update is done', { ...base, phase: 'done', upgrade: { from: '1.0.0', to: '1.1.0' }, isAuto: true }],
    ['an older update to press for', { ...base, phase: 'ready', upgrade: { from: '1.0.0', to: '1.1.0' }, isHidden: true }],
    ['that a press did not work', { ...base, phase: 'failed', error: 'offline', upgrade: { from: '1.1.0', to: '1.2.0' } }],
  ] as const
  for (const [what, held] of HELD) {
    for (const state of ['ask', 'failed'] as const) {
      again(`a card that outlived a reload and says ${what} shows what a toast points to (${state})`, true, async ($, on) => {
        const clock = mock.clock(on, { now: NOW })
        reloaded(on, held)
        const w = world(on, { answers: [{ state, lines: ['Acme: why'], notes: ['Acme: a note'] }] })
        await $.session.start(START)
        const ui = await paneOf($)
        await pass(clock, 6 * MINUTE)
        expect(w.toasts.length).toBe(1)
        for (const text of [texts[state], 'Acme: why', texts.notes, 'Acme: a note']) expect(await isShown(ui, text)).toBe(true)
        expect((await ui.find({ key: 'setup:apply' }))?.props.label).toBe(offered)
        await ui.unmount()
      })
    }
    again(`one that says ${what} says the new version and the core's notes once it is updated`, true, async ($, on) => {
      const clock = mock.clock(on, { now: NOW })
      reloaded(on, held)
      world(on, { answers: [{ state: 'updated', notes: ['Acme: a note'] }] })
      await $.session.start(START)
      const ui = await paneOf($)
      await pass(clock, 6 * MINUTE)
      expect([await isShown(ui, texts.done), await isShown(ui, `${texts.notes}\n${'Acme: a note'}`)]).toEqual([true, true])
      await ui.unmount()
    })
  }

  again('where another window asked already, a card that outlived a reload shows the question too, without a toast', true, async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    reloaded(on, HELD[0][1])
    const record = { project: KEY, from: '1.1.0', to: '1.2.0', state: 'ask', at: NOW, error: null, lines: ['Acme: why'], tries: 0, nextAt: NOW + 24 * HOUR, bytes: null }
    const w = world(on, { store: new Map([[`autoUpdate:${KEY}`, record]]) })
    await $.session.start(START)
    const ui = await paneOf($)
    await pass(clock, 6 * MINUTE)
    expect([w.toasts, w.runs, await isShown(ui, texts.ask), await isShown(ui, 'Acme: why')]).toEqual([[], [], true, true])
    expect((await ui.find({ key: 'setup:apply' }))?.props.label).toBe(offered)
    await ui.unmount()
  })

  again('where another window updated it, a card that outlived a reload says the new version', true, async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    reloaded(on, HELD[0][1])
    const w = world(on, { files: new Map([[LOG, JSON.stringify(newerLog)]]) })
    await $.session.start(START)
    const ui = await paneOf($)
    await pass(clock, 6 * MINUTE)
    expect([w.runs, await isShown(ui, texts.done)]).toEqual([[], true])
    await ui.unmount()
  })

  for (const when of ['by the core, in mid-update', 'before it is looked at again'] as const) {
    again(`setup removed (${when}) leaves no line that an update is coming`, true, async ($, on) => {
      const clock = mock.clock(on, { now: NOW })
      const removed = JSON.stringify({ ...olderLog, entries: [] })
      const w = world(on, {
        sessions: inTurn(),
        core: argv => {
          if (argv[0] !== 'update') return { exitCode: 0, stdout: JSON.stringify({ changes: ['Acme change'], notes: [] }) }
          w.files.set(LOG, removed)

          return { exitCode: 0, stdout: JSON.stringify({ state: 'notSetUp', from: null, version: '1.2.0', lines: [], notes: [] }) }
        },
      })
      await $.session.start(START)
      const ui = await paneOf($)
      await pass(clock, MINUTE)
      expect((await ui.find({ key: 'setup:apply' }))?.props.label).toBe(offered)
      if (when === 'before it is looked at again') w.files.set(LOG, removed)
      w.sessions = [row('local_a')]
      await pass(clock, 6 * MINUTE)
      expect([w.toasts, await isShown(ui, texts.soon), await isShown(ui, texts.failed)]).toEqual([[], false, false])
      // As for any project that is not set up: what setup would change, and its button.
      expect((await ui.find({ key: 'setup:apply' }))?.props.label).toBe(isEn ? 'Set up' : '設定')
      await ui.unmount()
    })
  }

  const KEPT = OWN.replace('local_pm', 'local_gone')
  again('off as the mod is loaded, as /config does it: a download kept is emptied, and nothing is downloaded or started', false, async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    const w = world(on, { files: new Map([[KEPT, PROGRAM], [OWN, PROGRAM]]) })
    await $.session.start(START)
    await pass(clock, MINUTE)
    expect([w.files.get(KEPT), w.files.get(OWN)]).toEqual(['', ''])
    expect([w.curls, w.fetched, w.runs, w.toasts]).toEqual([[], [], [], []])
  })

  const LEASE = { by: 'local_other', until: NOW + 10 * MINUTE }
  const APPLYING = { project: 'c:/users/dev/projects/acme blog', state: 'applying', at: NOW }
  for (const [what, extra, sign] of [
    ['another window is at a download', new Map<string, unknown>([['autoUpdateLease', LEASE]]), false],
    ['another window has just had the core start on an update', new Map<string, unknown>([['autoUpdate:acme-blog', APPLYING]]), false],
    ['the core is at an update', new Map<string, unknown>(), true],
  ] as const) {
    again(`off as the mod is loaded, a download is left while ${what}, and emptied after`, false, async ($, on) => {
      const clock = mock.clock(on, { now: NOW })
      const w = world(on, { files: new Map([[KEPT, PROGRAM]]), store: new Map(extra) })
      on('store.keys', () => ({ value: [...w.store.keys()] }))
      if (sign) w.files.set(LOCK, '4242 0a1b2c')
      // The core gives a sign on its lock every 2 s.
      for (let gone = 0; gone < 9 * MINUTE; gone += POLL) {
        if (sign) w.mtimes.set(LOCK, NOW + gone)
        await clock.advance(POLL)
      }
      await $.session.start(START)
      for (let gone = 0; gone < 6 * MINUTE; gone += POLL) {
        if (sign) w.mtimes.set(LOCK, NOW + HOUR + gone)
        await clock.advance(POLL)
        if (gone === 0) expect(w.files.get(KEPT)).toBe(PROGRAM)
      }
      if (sign) expect(w.files.get(KEPT)).toBe(PROGRAM)
      // The lock is still there: what held it has ended without taking it away.
      await pass(clock, 11 * MINUTE)
      expect([w.files.get(KEPT), w.curls, w.runs]).toEqual(['', [], []])
    })
  }

  again('a session record of the core\'s that stays unreadable: what to do is on the card, and the core is asked once an hour', true, async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    const stuck = { state: 'busy', lines: ['Acme: record.json cannot be read'], notes: ['Acme: what to do'] }
    const w = world(on, { answers: [stuck] })
    await $.session.start(START)
    const ui = await paneOf($)
    await pass(clock, 40 * MINUTE)
    expect([updates(w), w.toasts]).toEqual([2, []])
    for (const text of [...stuck.lines, ...stuck.notes]) expect(await isShown(ui, text)).toBe(true)
    // It counts as at work all the while; once it is seen to, the update goes on.
    w.answers = [{ state: 'updated' }]
    await pass(clock, 35 * MINUTE)
    expect([updates(w), await isShown(ui, texts.done)]).toEqual([3, true])
    await ui.unmount()
  })

  // ── What the third acceptance found (T-125) ──

  const third = isEn
    ? {
        still: /^The update to v1\.2\.0 ran, but by the install record some of this project’s settings still use v1\.1\.0/,
        stopped: /^This version is not tried again by itself/,
        intro: /^Project PM isn’t set up for this project yet/,
        allPutBack: /Every change it made was put back/,
        left: 'The update didn’t finish. Here is why, and how things stand now; you can try again.',
        noAnswer: /^The update never said how it went/,
        how: /^What to do: if that session is still in use.+move the file to another folder/,
        before: 'What this card said before:',
        set: /^Project PM is set up\. The core is v1\.2\.0/,
      }
    : {
        still: /^更新到 v1\.2\.0 已經執行過，但是安裝紀錄裡，這個專案還有設定用的是 v1\.1\.0/,
        stopped: /^這一版不會再自動嘗試/,
        intro: /^這個專案還沒設定 Project PM/,
        allPutBack: /這次的改動都已還原/,
        left: '更新沒有完成。原因和現在的狀況如下；可以再試一次。',
        noAnswer: /^更新程式沒有回報結果/,
        how: /^怎麼處理：那個 Session 如果還在用.+移到別的資料夾/,
        before: '這張卡片之前寫的是：',
        set: /^Project PM 已經設定好，核心是 v1\.2\.0/,
      }
  const hookOf = olderLog.entries[1]!
  const [newMcp, newHook] = newerLog.entries as [object, object]
  /** An install log as init writes it: each entry with its time. */
  const logAt = (...entries: [object, number][]) => JSON.stringify({ version: '1.2.0', entries: entries.map(([one, at]) => ({ ...one, at })) })
  const [WHY, SAVED] = ['Acme: claude mcp list does not show project-pm', 'Acme: not put back; what it held is in backups/abc']
  const said = (value: object, exitCode = 0) => ({ exitCode, stdout: JSON.stringify(value) })

  for (const state of ['updated', 'current', 'notSetUp']) {
    again(`where the core says "${state}" and the project is older by the log all the same, that is the only run: one toast, and the card says how it is`, true, async ($, on) => {
      const clock = mock.clock(on, { now: NOW })
      const w = world(on, {
        core: () => {
          w.files.set(LOG, logAt([newMcp, NOW], [hookOf, NOW]))

          return said({ state, from: '1.1.0', version: '1.2.0', lines: [], notes: [] })
        },
      })
      await $.session.start(START)
      const ui = await paneOf($)
      await pass(clock, 30 * MINUTE)
      expect([updates(w), w.toasts.length]).toEqual([1, 1])
      const card = async () => [await isShown(ui, third.still), await isShown(ui, third.stopped), await isShown(ui, texts.done), !!(await ui.find({ key: 'setup:apply' }))]
      expect(await card()).toEqual([true, true, false, true])
      await afterWait(w, clock, 24 * HOUR)
      expect([updates(w), w.toasts.length, await card()]).toEqual([1, 1, [true, true, false, true]])
      await ui.unmount()
    })
  }

  again('where a press of Update worked and the project is older by the log all the same, no automatic one is begun', true, async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    const w = world(on, { sessions: inTurn(), core: () => said({ state: 'updated', from: '1.1.0', version: '1.2.0', lines: [], notes: [] }) })
    await $.session.start(START)
    const ui = await paneOf($)
    await pass(clock, 6 * MINUTE)
    await ui.press({ key: 'setup:apply' })
    w.sessions = [row('local_a')]
    await pass(clock, 20 * MINUTE)
    expect([w.runs.map(argv => argv[1]), w.toasts.length]).toEqual([['update'], 1])
    expect(await isShown(ui, third.still)).toBe(true)
    await ui.unmount()
  })

  again('a git hooks folder left since the setup keeps its older entry in the log: the project is not older for it', true, async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    const w = world(on, { files: new Map([[LOG, logAt([{ ...hookOf, file: 'C:/acme/.git/hooks/pre-push' }, NOW - 48 * HOUR], [newMcp, NOW - HOUR], [{ ...newHook, file: 'C:/acme/.husky/pre-push' }, NOW - HOUR])]]) })
    await $.session.start(START)
    const ui = await paneOf($)
    await pass(clock, 12 * MINUTE)
    expect([w.curls, w.runs, w.toasts, await isShown(ui, third.set)]).toEqual([[], [], [], true])
    await ui.unmount()
  })

  for (const [how, first] of [['it is set up', newerLog], ['it was updated', olderLog]] as const) {
    again(`setup removed in another window: a card that said ${how} is that of a project not set up`, true, async ($, on) => {
      const clock = mock.clock(on, { now: NOW })
      const w = world(on, { files: new Map([[LOG, JSON.stringify(first)]]), core: argv => {
        if (argv[0] !== 'update') return listed
        w.files.set(LOG, JSON.stringify(newerLog))

        return said({ state: 'updated', from: '1.1.0', version: '1.2.0', lines: [], notes: [] })
      } })
      await $.session.start(START)
      const ui = await paneOf($)
      await pass(clock, 6 * MINUTE)
      expect((await stateOf(ui)).canRemove).toBe(true)
      w.files.set(LOG, JSON.stringify(NOTHING_SET_UP))
      await pass(clock, 6 * MINUTE)
      expect([await stateOf(ui), await isShown(ui, third.intro)]).toEqual([NOT_SET_UP, true])
      expect(w.runs.filter(argv => argv.includes('--yes'))).toEqual([])
      await ui.unmount()
    })
  }

  again('setup removed, then done again by the person: nothing is left that calls it an automatic update', true, async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    const record = { project: KEY, from: '1.1.0', to: '1.2.0', state: 'applying', at: NOW - HOUR, error: null, lines: [], tries: 1, nextAt: NOW + 23 * HOUR, bytes: null }
    const w = world(on, { store: new Map([[`autoUpdate:${KEY}`, record]]), files: new Map([[LOG, JSON.stringify(NOTHING_SET_UP)]]), core: () => listed })
    await $.session.start(START)
    const ui = await paneOf($)
    await pass(clock, 6 * MINUTE)
    expect(w.store.has(`autoUpdate:${KEY}`)).toBe(false)
    w.files.set(LOG, JSON.stringify(newerLog))
    await pass(clock, 6 * MINUTE)
    expect([await isShown(ui, texts.done), await isShown(ui, third.set), w.toasts]).toEqual([false, true, []])
    await ui.unmount()
  })

  for (const state of ['ask', 'failed'] as const) {
    again(`what a press said of its failure stays, with where the original is kept, as an automatic update ${state === 'ask' ? 'asks' : 'fails'}; that is told once, below it`, true, async ($, on) => {
      const clock = mock.clock(on, { now: NOW })
      let answer: { exitCode: number; stdout: string } = said({ state, lines: ['Acme news'], notes: [] }, state === 'ask' ? 0 : 1)
      // The press finds nothing to ask, and someone at work: init is run, and fails.
      const w = world(on, { sessions: inTurn(), core: argv => (argv[0] === 'init' ? said({ changes: [], notes: [], failed: [WHY, SAVED] }, 1) : w.sessions[0]!.isRunning ? said({ state: 'busy', lines: ['Acme terminal'], notes: [] }) : answer) })
      await $.session.start(START)
      const ui = await paneOf($)
      await pass(clock, 6 * MINUTE)
      await ui.press({ key: 'setup:apply' })
      expect(await isShown(ui, SAVED)).toBe(true)
      w.sessions = [row('local_a')]
      await pass(clock, 20 * MINUTE)
      expect([updates(w), w.toasts.length]).toEqual([2, 1])
      for (const text of [WHY, SAVED, 'Acme news', state === 'ask' ? texts.ask : texts.failed]) expect(await isShown(ui, text)).toBe(true)
      expect((await ui.find({ key: 'setup:apply' }))?.props.label).toBe(offered)
      // The next one works: where the original is kept is still said.
      answer = said({ state: 'updated', from: '1.1.0', version: '1.2.0', lines: [], notes: [] })
      w.core = () => {
        w.files.set(LOG, JSON.stringify(newerLog))

        return answer
      }
      await afterWait(w, clock, 24 * HOUR)
      for (const text of [texts.done, new RegExp(third.before), /what it held is in backups\/abc/]) expect(await isShown(ui, text)).toBe(true)
      await ui.unmount()
    })
  }

  again('a session record of the mod\'s that stays unreadable: what to do is on the card', true, async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    const w = world(on, { files: new Map([[`${DIR}/sessions/local_a.json`, '{"id": "local_a", "pl']]) })
    await $.session.start(START)
    const ui = await paneOf($)
    await pass(clock, 6 * MINUTE)
    expect([updates(w), await isShown(ui, third.how)]).toEqual([0, true])
    w.files.delete(`${DIR}/sessions/local_a.json`)
    await pass(clock, 6 * MINUTE)
    expect([updates(w), await isShown(ui, third.how)]).toEqual([1, false])
    await ui.unmount()
  })

  for (const [name, failed, shown] of [
    ['says so where something was not put back', [WHY, SAVED], [WHY, SAVED]],
    ['says that there was no answer', [], [third.noAnswer]],
  ] as const) {
    again(`a press of Update that did not finish does not say that all was put back, but ${name}`, false, async ($, on) => {
      const clock = mock.clock(on, { now: NOW })
      world(on, { core: () => (failed.length ? said({ state: 'failed', lines: failed, notes: [] }, 1) : { exitCode: 1, stdout: '' }) })
      await $.session.start(START)
      const ui = await paneOf($)
      await pass(clock, MINUTE)
      await ui.press({ key: 'setup:apply' })
      expect([await isShown(ui, third.allPutBack), await isShown(ui, third.left)]).toEqual([false, true])
      for (const text of shown) expect(await isShown(ui, text)).toBe(true)
      await ui.unmount()
    })
  }

  for (const isBySelf of [false, true]) {
    again(`another window's update is said to be automatic only where it was: ${isBySelf ? 'it was' : 'a press there, or init in a terminal'}`, true, async ($, on) => {
      const clock = mock.clock(on, { now: NOW })
      const w = world(on, { sessions: inTurn() })
      await $.session.start(START)
      const ui = await paneOf($)
      await pass(clock, 6 * MINUTE)
      const at = NOW + 6 * MINUTE
      if (isBySelf) w.store.set(`appliedByItself:${KEY}`, { to: '1.2.0', at: at - 5_000 })
      w.files.set(LOG, logAt([newMcp, at], [newHook, at]))
      await pass(clock, 6 * MINUTE)
      expect([await isShown(ui, texts.done), await isShown(ui, upgraded), updates(w)]).toEqual([isBySelf, !isBySelf, 0])
      await ui.unmount()
    })
  }

  // ── After v1.8.0 (T-138) ──

  const after = (name: string, body: TestBody) => kitTest(`T-138 (${lang}): ${name}`, { timeoutMs: 60_000, options: { language: lang, autoUpdate: true } }, body)
  const ACTORS = 'C:/home/.project-pm/actors'
  /** The core's record of a session in a terminal, written at `at`. */
  const terminal = (w: World, at: number, extra: object, id = 'claude-code:acme1') => {
    const file = `${ACTORS}/${encodeURIComponent(id)}.json`
    w.files.set(file, JSON.stringify({ id, tool: 'claude-code', title: 'Acme terminal', cwd: PROJECT, projectKey: KEY, lastSeenAt: at, ...extra }))
    w.mtimes.set(file, at)
  }
  const busy = { state: 'busy', lines: ['Acme terminal is at work'] }

  after('a session at work in a terminal, or one that left an agent or a command running there, holds nothing up', async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    const w = world(on)
    terminal(w, NOW, { state: 'running', promptAt: NOW })
    terminal(w, NOW, { state: 'idle', turnAt: NOW, agents: [{ id: 'a1', state: 'running', startedAt: NOW }], background: [{ id: 'b1', label: 'Acme tests', at: NOW }] }, 'claude-code:acme2')
    await $.session.start(START)
    await pass(clock, 2 * MINUTE)
    expect([updates(w), w.toasts.length]).toEqual([1, 1])
  })

  after('an hour of a turn that goes on starts the core not once, and reads its program not once more', async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    const w = world(on, { sessions: inTurn() })
    await $.session.start(START)
    const ui = await paneOf($)
    await pass(clock, 2 * MINUTE)
    const { reads } = w
    await pass(clock, HOUR)
    expect([updates(w), w.reads - reads, w.curls.length]).toEqual([0, 0, 1])
    w.sessions = [row('local_a')]
    await pass(clock, MINUTE)
    expect([updates(w), w.reads - reads, w.toasts.length]).toEqual([1, 1, 1])
    await ui.unmount()
  })

  after('where the core says that it cannot be done now, it is asked again after a minute, then every five; once it can the update is applied within minutes', async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    const w = world(on, { answers: [busy] })
    await $.session.start(START)
    const ui = await paneOf($)
    await pass(clock, HOUR)
    expect(updates(w)).toBeGreaterThan(9)
    expect(updates(w)).toBeLessThanOrEqual(14)
    // Never started unchecked: once as it was downloaded, and once before each start.
    expect(w.reads).toBe(updates(w) + 1)
    const before = updates(w)
    w.answers = [{ state: 'updated' }]
    await pass(clock, 6 * MINUTE)
    expect([updates(w) - before, w.toasts.length]).toEqual([1, 1])
    await ui.unmount()
  })

  after('someone at work in a terminal beside a record of the core\'s that cannot be read: the record is on the card, and what to do', async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    const w = world(on)
    terminal(w, NOW, { state: 'running', promptAt: NOW })
    w.files.set(`${ACTORS}/claude-code%3Aacme2.json`, '{ cut off')
    await $.session.start(START)
    const ui = await paneOf($)
    await pass(clock, 3 * MINUTE)
    expect(updates(w)).toBe(0)
    for (const text of [/actors\/claude-code%3Aacme2\.json/, third.how]) expect(await isShown(ui, text)).toBe(true)
    await ui.unmount()
  })

  // Where something of the person's is kept, as a failed update says it, stays on the card until it is updated and after.
  const PUT_BACK = 'Every change of this run was put back'
  const saysOnce = async (ui: Ui, text: string) => (await ui.findAll({ type: 'Text' })).map(one => one.text).join('\n').split(text).length - 1

  after('what a first failure could not put back is still said once the second one put all of its own back, and once the third one works', async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    const w = world(on, { answers: [{ state: 'failed', lines: [WHY, SAVED] }, { state: 'failed', lines: ['Acme: a second reason', PUT_BACK] }, { state: 'updated' }] })
    await $.session.start(START)
    const ui = await paneOf($)
    await pass(clock, 6 * MINUTE)
    expect([updates(w), await isShown(ui, SAVED)]).toEqual([1, true])
    await afterWait(w, clock, 24 * HOUR)
    for (const text of ['Acme: a second reason', third.before, SAVED]) expect(await isShown(ui, text)).toBe(true)
    await afterWait(w, clock, 24 * HOUR)
    expect([updates(w), await isShown(ui, texts.done)]).toEqual([3, true])
    expect([await saysOnce(ui, SAVED), await saysOnce(ui, third.before), await saysOnce(ui, 'Acme: a second reason')]).toEqual([1, 1, 0])
    await ui.unmount()
  })

  for (const [name, lines, isKept] of [['could not put all back', [WHY, SAVED], true], ['put all back', [WHY, PUT_BACK], false]] as const) {
    after(`after an automatic update that ${name}, a press of Update that works ${isKept ? 'still says where the original is kept' : 'has nothing of it left to say'}`, async ($, on) => {
      const clock = mock.clock(on, { now: NOW })
      const w = world(on, {
        core: () => {
          if (w.runs.length === 1) return said({ state: 'failed', lines, notes: [] }, 1)
          w.files.set(LOG, logAt([newMcp, NOW + 7 * MINUTE], [newHook, NOW + 7 * MINUTE]))

          return said({ state: 'updated', from: '1.1.0', version: '1.2.0', lines: [], notes: [] })
        },
      })
      await $.session.start(START)
      const ui = await paneOf($)
      await pass(clock, 6 * MINUTE)
      await ui.press({ key: 'setup:apply' })
      const card = async () => [await isShown(ui, upgraded), await saysOnce(ui, SAVED), await saysOnce(ui, third.before), await isShown(ui, texts.failed)]
      expect(await card()).toEqual([true, isKept ? 1 : 0, isKept ? 1 : 0, false])
      // As it is looked at again, and the record of the failure goes.
      await pass(clock, 6 * MINUTE)
      expect([await card(), w.store.has(`autoUpdate:${KEY}`)]).toEqual([[true, isKept ? 1 : 0, isKept ? 1 : 0, false], false])
      await ui.unmount()
    })
  }

  const olderSince = isEn
    ? { maybe: /Someone may have set the project up with the older core since: press Update to bring it to the new one\./, noUse: /would change nothing/ }
    : { maybe: /可能是之後有人用舊版核心設定過這個專案，按「更新」就會換成新版/, noUse: /再跑一次也不會不同/ }
  for (const how of ['by itself', 'by a press'] as const) {
    after(`an older core that set the project up again after an update ${how}: the card does not say that another run is of no use, and a press of Update brings it back`, async ($, on) => {
      const clock = mock.clock(on, { now: NOW })
      const [oldMcp, oldHook] = olderLog.entries as [object, object]
      let at = NOW
      const w = world(on, {
        sessions: how === 'by a press' ? inTurn() : [row('local_a')],
        core: argv => {
          w.files.set(LOG, logAt([newMcp, at], [newHook, at]))

          return said(argv[0] === 'update' ? { state: 'updated', from: '1.1.0', version: '1.2.0', lines: [], notes: [] } : { changes: [], notes: [], failed: [] })
        },
      })
      await $.session.start(START)
      const ui = await paneOf($)
      await pass(clock, 6 * MINUTE)
      if (how === 'by a press') await ui.press({ key: 'setup:apply' })
      expect([w.runs.length, await isShown(ui, how === 'by a press' ? upgraded : texts.done)]).toEqual([1, true])
      w.sessions = [row('local_a')]
      at = NOW + 7 * MINUTE
      w.files.set(LOG, logAt([oldMcp, at], [oldHook, at]))
      await pass(clock, 6 * MINUTE)
      // No other one by itself, as before.
      expect([w.runs.length, await isShown(ui, third.still), await isShown(ui, olderSince.maybe), await isShown(ui, olderSince.noUse)]).toEqual([1, true, true, false])
      at = NOW + 13 * MINUTE
      await ui.press({ key: 'setup:apply' })
      await pass(clock, 6 * MINUTE)
      expect([w.runs.length, await isShown(ui, upgraded), await isShown(ui, third.still)]).toEqual([2, true, false])
      await ui.unmount()
    })
  }

  // Whether a question or a failure kept in the store is over (isOver): only once the project was set up again after it.
  const heldAt = NOW - HOUR
  const WAITS = NOW + 23 * HOUR
  const [olderMcp, olderHook] = olderLog.entries as [object, object]
  const setUpAgain = (at: number) => logAt([olderMcp, at], [olderHook, at])
  const since = setUpAgain(heldAt + 1)
  for (const [what, held, log, isOver] of [
    ['a question, and the project was set up again since', { state: 'ask' }, since, true],
    ['a question, and the project was last set up before it', { state: 'ask' }, setUpAgain(heldAt - 1), false],
    ['a question, and the project was last set up at that very moment', { state: 'ask' }, setUpAgain(heldAt), false],
    ['a question, and the log says no time', { state: 'ask' }, JSON.stringify(olderLog), false],
    ['a question, and only another project was set up since', { state: 'ask' }, logAt([olderMcp, heldAt - 1], [olderHook, heldAt - 1], [{ ...olderHook, project: 'c:/projects/acme-blog' }, heldAt + 1]), false],
    ['a failure, and the project was set up again since', { state: 'failed', error: 'init', tries: 1 }, since, true],
    ['a third failure, and the project was set up again since', { state: 'failed', error: 'init', tries: 3 }, since, true],
    ['a failure, and the project was last set up before it', { state: 'failed', error: 'init', tries: 1 }, setUpAgain(heldAt - 1), false],
    ['one that ran and left the project older, and the project was set up again since', { state: 'failed', error: null, tries: 3 }, since, false],
    ['one that was cut off, and the project was set up again since', { state: 'applying', tries: 1 }, since, false],
  ] as const) {
    after(`what is kept is ${what}: ${isOver ? 'it is over, and the update is made at once' : 'it stands, and nothing is run before its time'}`, async ($, on) => {
      const clock = mock.clock(on, { now: NOW })
      const record = { project: KEY, from: '1.1.0', to: '1.2.0', at: heldAt, error: null, lines: ['Acme: what it said'], tries: 0, nextAt: WAITS, bytes: null, ...held }
      const w = world(on, { files: new Map([[LOG, log]]), store: new Map([[`autoUpdate:${KEY}`, record]]) })
      await $.session.start(START)
      const ui = await paneOf($)
      await pass(clock, 6 * MINUTE)
      expect([updates(w), w.store.has(`autoUpdate:${KEY}`), await isShown(ui, 'Acme: what it said')]).toEqual(isOver ? [1, false, false] : [0, true, true])
      await ui.unmount()
    })
  }

  // ── What a press of Update asks before it writes over anything (T-137) ──

  const asking = (name: string, isOn: boolean, body: TestBody) => kitTest(`T-137 (${lang}): ${name}`, { timeoutMs: 60_000, options: { language: lang, autoUpdate: isOn } }, body)
  const MCP_CHANGED = isEn ? 'claude mcp add … (it was changed since, and the update would write over this: env ACME_KEEP)' : 'claude mcp add …（後來被改過，更新會蓋掉這些改動：env ACME_KEEP）'
  const HOOK_CHANGED = 'settings.json (Stop: timeout / PreToolUse: matcher)'
  const KEPT_FIRST = 'Acme: a copy goes to backups first'
  const question = { state: 'ask', lines: [MCP_CHANGED, HOOK_CHANGED], notes: [KEPT_FIRST] }
  const asks = isEn ? { nothingYet: /^Nothing has been updated yet.+Updating to v1\.2\.0 would touch what is below/, anyway: 'Update anyway', hide: 'Not now', offers: /older than this mod/, checksum: /^The downloaded file doesn’t match/ } : { nothingYet: /^還沒有更新.+更新到 v1\.2\.0 會動到下面這些/, anyway: '仍要更新', hide: '先不要', offers: /比這個 mod（v1\.2\.0）舊/, checksum: /^下載的檔案和發布時的不一樣/ }
  const label = async (ui: Ui, key = 'setup:apply') => (await ui.find({ key }))?.props.label
  const verbs = (w: World) => w.runs.map(argv => argv.slice(1).join(' '))
  const [CHECK, INIT] = ['update', 'init --yes --json']
  /** init, or the update itself, went through at `at`. */
  const done = (w: World, at = NOW + 7 * MINUTE) => {
    w.files.set(LOG, logAt([newMcp, at], [newHook, at]))

    return said({ changes: [], notes: [], failed: [] })
  }
  /** All that is on the disk but the mod's own download. */
  const disk = (w: World) => [...w.files].filter(([file]) => !/plugins\/data\//.test(file))
  /** The question is on the card, with what is changed and what is kept, and nothing was run but the look. */
  const isAsking = async (ui: Ui, lines: readonly string[] = question.lines) => {
    for (const text of [asks.nothingYet, ...lines]) expect(await isShown(ui, text)).toBe(true)
    expect([await label(ui), await label(ui, 'setup:hide'), await isShown(ui, asks.offers)]).toEqual([asks.anyway, asks.hide, false])
  }

  asking('nothing the person changed: one press makes the update, and nothing is asked', false, async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    const w = world(on)
    await $.session.start(START)
    const ui = await paneOf($)
    await pass(clock, MINUTE)
    expect(w.runs).toEqual([])
    await ui.press({ key: 'setup:apply' })
    expect([verbs(w), w.curls.length, await isShown(ui, upgraded), await label(ui)]).toEqual([[CHECK], 1, true, undefined])
    await ui.unmount()
  })

  asking('what the person changed is listed, and no file is touched until Update anyway is pressed', false, async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    const w = world(on, { core: argv => (argv[0] === 'update' ? said(question) : done(w)) })
    await $.session.start(START)
    const ui = await paneOf($)
    await pass(clock, MINUTE)
    const before = disk(w)
    await ui.press({ key: 'setup:apply' })
    await isAsking(ui)
    expect(await isShown(ui, new RegExp(KEPT_FIRST))).toBe(true)
    await pass(clock, 20 * MINUTE)
    await isAsking(ui)
    expect([verbs(w), disk(w)]).toEqual([[CHECK], before])
    await ui.press({ key: 'setup:apply' })
    expect([verbs(w), w.curls.length, await isShown(ui, upgraded)]).toEqual([[CHECK, CHECK, INIT], 1, true])
    for (const text of [MCP_CHANGED, asks.nothingYet, new RegExp(KEPT_FIRST)]) expect(await isShown(ui, text)).toBe(false)
    await ui.unmount()
  })

  asking('Not now leaves everything as it was, and puts the card away', false, async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    const w = world(on, { core: argv => (argv[0] === 'update' ? said(question) : done(w)) })
    await $.session.start(START)
    const ui = await paneOf($)
    await pass(clock, MINUTE)
    const before = disk(w)
    await ui.press({ key: 'setup:apply' })
    await ui.press({ key: 'setup:hide' })
    await pass(clock, 20 * MINUTE)
    expect([verbs(w), disk(w), await ui.find({ key: 'setup' })]).toEqual([[CHECK], before, undefined])
    await ui.unmount()
  })

  asking('something else changed once the list was on the card: it is listed too before anything is written', false, async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    let lines = [MCP_CHANGED]
    const w = world(on, { core: argv => (argv[0] === 'update' ? said({ ...question, lines }) : done(w)) })
    await $.session.start(START)
    const ui = await paneOf($)
    await pass(clock, MINUTE)
    await ui.press({ key: 'setup:apply' })
    lines = [MCP_CHANGED, HOOK_CHANGED]
    await ui.press({ key: 'setup:apply' })
    await isAsking(ui)
    expect(verbs(w)).toEqual([CHECK, CHECK])
    // Less of it than was agreed to is no new question.
    lines = [HOOK_CHANGED]
    await ui.press({ key: 'setup:apply' })
    expect([verbs(w), await isShown(ui, upgraded)]).toEqual([[CHECK, CHECK, CHECK, INIT], true])
    await ui.unmount()
  })

  for (const isSame of [true, false]) {
    asking(`the automatic update asked before: ${isSame ? 'one press is enough' : 'only what is on its list was agreed to, and something new is asked about'}`, true, async ($, on) => {
      const clock = mock.clock(on, { now: NOW })
      let lines = [MCP_CHANGED]
      const w = world(on, { core: argv => (argv[0] === 'update' ? said({ ...question, lines }) : done(w)) })
      await $.session.start(START)
      const ui = await paneOf($)
      await pass(clock, 6 * MINUTE)
      expect([verbs(w), await isShown(ui, texts.ask), await isShown(ui, MCP_CHANGED), await label(ui)]).toEqual([[CHECK], true, true, offered])
      if (!isSame) lines = question.lines
      await ui.press({ key: 'setup:apply' })
      expect(verbs(w)).toEqual(isSame ? [CHECK, CHECK, INIT] : [CHECK, CHECK])
      if (isSame) expect(await isShown(ui, upgraded)).toBe(true)
      else await isAsking(ui)
      await ui.unmount()
    })
  }

  asking('a press asked first: the automatic update that finds the same asks nothing twice; what it finds besides is told, in its place', true, async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    let lines = [MCP_CHANGED]
    const w = world(on, { sessions: inTurn(), core: argv => (argv[0] === 'update' ? said({ ...question, lines }) : done(w)) })
    await $.session.start(START)
    const ui = await paneOf($)
    await pass(clock, 6 * MINUTE)
    await ui.press({ key: 'setup:apply' })
    await isAsking(ui, lines)
    w.sessions = [row('local_a')]
    await pass(clock, 6 * MINUTE)
    await isAsking(ui, lines)
    expect([updates(w), w.toasts, await isShown(ui, texts.ask)]).toEqual([2, [], false])
    lines = question.lines
    await afterWait(w, clock, 24 * HOUR)
    expect([updates(w), w.toasts.length, await isShown(ui, texts.ask), await isShown(ui, HOOK_CHANGED), await label(ui)]).toEqual([3, 1, true, true, offered])
    expect(verbs(w)).not.toContain(INIT)
    await ui.unmount()
  })

  asking('someone at work does not hold up what the person pressed: with nothing to ask, it is made at once', false, async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    const w = world(on, { sessions: inTurn(), core: argv => (argv[0] === 'update' ? said(busy) : done(w)) })
    await $.session.start(START)
    const ui = await paneOf($)
    await pass(clock, MINUTE)
    await ui.press({ key: 'setup:apply' })
    expect([verbs(w), await isShown(ui, upgraded)]).toEqual([[CHECK, INIT], true])
    await ui.unmount()
  })

  asking('another window at the settings: nothing was looked at, so nothing is written, and the card says why', false, async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    const w = world(on, { core: argv => (argv[0] === 'update' ? said({ state: 'busy', lines: ['Acme: another window is updating'], notes: [], isLocked: true }) : done(w)) })
    await $.session.start(START)
    const ui = await paneOf($)
    await pass(clock, MINUTE)
    await ui.press({ key: 'setup:apply' })
    expect([verbs(w), await isShown(ui, 'Acme: another window is updating'), await isShown(ui, third.left), !!(await ui.find({ key: 'setup:retry' }))]).toEqual([[CHECK], true, true, true])
    await ui.unmount()
  })

  asking('T-257: a push that holds the core up at a press: nothing is written, and the card says why and what to do', false, async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    const w = world(on, { core: argv => (argv[0] === 'update' ? said({ state: 'busy', lines: ['Acme: a push is running'], notes: ['Acme: press again after it'], isLocked: true }) : done(w)) })
    await $.session.start(START)
    const ui = await paneOf($)
    await pass(clock, MINUTE)
    await ui.press({ key: 'setup:apply' })
    expect([verbs(w), await isShown(ui, 'Acme: a push is running'), await isShown(ui, 'Acme: press again after it'), !!(await ui.find({ key: 'setup:retry' }))]).toEqual([[CHECK], true, true, true])
    await ui.unmount()
  })

  asking('an answer that is none of the known ones is no leave to write anything', false, async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    const w = world(on, { core: argv => (argv[0] === 'update' ? said({ error: 'notGit' }, 1) : done(w)) })
    await $.session.start(START)
    const ui = await paneOf($)
    await pass(clock, MINUTE)
    await ui.press({ key: 'setup:apply' })
    expect([verbs(w), await isShown(ui, third.left)]).toEqual([[CHECK], true])
    await ui.unmount()
  })

  for (const failed of [[WHY, PUT_BACK], [WHY, SAVED]]) {
    asking(`an update agreed to that fails says so (${failed[1] === SAVED ? 'not all was put back' : 'all was put back'}), and is asked about again`, false, async ($, on) => {
      const clock = mock.clock(on, { now: NOW })
      const w = world(on, { core: argv => (argv[0] === 'update' ? said(question) : said({ changes: [], notes: [], failed }, 1)) })
      await $.session.start(START)
      const ui = await paneOf($)
      await pass(clock, MINUTE)
      const before = disk(w)
      await ui.press({ key: 'setup:apply' })
      await ui.press({ key: 'setup:apply' })
      expect([verbs(w), disk(w)]).toEqual([[CHECK, CHECK, INIT], before])
      expect([await isShown(ui, third.allPutBack), await isShown(ui, third.left), await isShown(ui, failed[1]!), await isShown(ui, MCP_CHANGED)]).toEqual([failed[1] === PUT_BACK, failed[1] === SAVED, true, false])
      await ui.press({ key: 'setup:retry' })
      await ui.press({ key: 'setup:apply' })
      await isAsking(ui)
      expect(verbs(w)).toEqual([CHECK, CHECK, INIT, CHECK])
      await ui.unmount()
    })
  }

  asking('where an earlier failure left something of the person\'s is still said beside the question, and once it is updated', true, async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    const w = world(on, { core: argv => (argv[0] !== 'update' ? done(w) : w.runs.length === 1 ? said({ state: 'failed', lines: [WHY, SAVED], notes: [] }, 1) : said(question)) })
    await $.session.start(START)
    const ui = await paneOf($)
    await pass(clock, 6 * MINUTE)
    expect(await saysOnce(ui, SAVED)).toBe(1)
    await ui.press({ key: 'setup:apply' })
    await isAsking(ui)
    expect([await saysOnce(ui, SAVED), await saysOnce(ui, third.before)]).toEqual([1, 1])
    await ui.press({ key: 'setup:apply' })
    expect([verbs(w).at(-1), await isShown(ui, upgraded), await saysOnce(ui, SAVED), await saysOnce(ui, third.before)]).toEqual([INIT, true, 1, 1])
    await ui.unmount()
  })

  asking('what an earlier press said of its failure is still said beside a new question, and once it is updated', true, async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    let lines = [MCP_CHANGED]
    let isFailing = true
    const w = world(on, {
      sessions: inTurn(),
      core: argv => (argv[0] !== 'update' ? (isFailing ? said({ changes: [], notes: [], failed: [WHY, SAVED] }, 1) : done(w, NOW + 13 * MINUTE)) : w.sessions[0]!.isRunning ? said(busy) : said({ ...question, lines })),
    })
    await $.session.start(START)
    const ui = await paneOf($)
    await pass(clock, 6 * MINUTE)
    await ui.press({ key: 'setup:apply' })
    w.sessions = [row('local_a')]
    await pass(clock, 6 * MINUTE)
    expect([await saysOnce(ui, SAVED), await isShown(ui, MCP_CHANGED), await label(ui)]).toEqual([1, true, offered])
    isFailing = false
    lines = question.lines
    await ui.press({ key: 'setup:apply' })
    await isAsking(ui)
    expect([await saysOnce(ui, SAVED), await saysOnce(ui, third.before)]).toEqual([1, 1])
    await ui.press({ key: 'setup:apply' })
    expect([await isShown(ui, upgraded), await saysOnce(ui, SAVED), await saysOnce(ui, third.before)]).toEqual([true, 1, 1])
    await ui.unmount()
  })

  asking('setup removed in another window meanwhile is not made again by a press of Update', false, async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    const w = world(on, {
      core: argv => {
        if (argv[0] !== 'update') return listed
        w.files.set(LOG, JSON.stringify(NOTHING_SET_UP))

        return said({ state: 'notSetUp', lines: [], notes: [] })
      },
    })
    await $.session.start(START)
    const ui = await paneOf($)
    await pass(clock, MINUTE)
    await ui.press({ key: 'setup:apply' })
    await pass(clock, 2 * MINUTE)
    expect([verbs(w), await isShown(ui, third.intro)]).toEqual([[CHECK, 'init --json'], true])
    await ui.unmount()
  })

  asking('a program changed between the look and the update is never run', false, async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    const w = world(on, {
      core: argv => {
        if (argv[0] !== 'update') return done(w)
        // The same size and time, other bytes.
        w.files.set(w.curls[0]!, `X${PROGRAM.slice(1)}`)

        return said(busy)
      },
    })
    await $.session.start(START)
    const ui = await paneOf($)
    await pass(clock, MINUTE)
    await ui.press({ key: 'setup:apply' })
    expect([verbs(w), await isShown(ui, asks.checksum)]).toEqual([[CHECK], true])
    await ui.unmount()
  })

  // ── What the acceptance of that found (T-137) ──

  /** A value of the state that outlives the mod being loaded anew, until this copy writes it. */
  const outlives = (on: On, key: 'setup' | 'autoUpdate', held: object) => {
    let isWritten = false
    on('state.get', { plugin: 'project-pm', key: key as 'setup' }, async ($, e, next) => {
      const got = (await next(e)) as { value: object }

      return (isWritten ? got : { ...got, value: { ...got.value, value: held } }) as never
    })
    on('state.set', { plugin: 'project-pm', key: key as 'setup' }, ($, e, next) => {
      isWritten = true

      return next(e)
    })
  }
  const keptAsk = { project: KEY, from: '1.1.0', to: '1.2.0', state: 'ask', at: NOW - HOUR, error: null, lines: [MCP_CHANGED], tries: 0, nextAt: NOW + 23 * HOUR, bytes: null }
  const asksOne = { ...question, lines: [MCP_CHANGED] }
  /** The question is nowhere on the card, a press puts it there and writes nothing, and only the next one makes the update. */
  const isListedFirst = async (w: World, ui: Ui, ran: string[]) => {
    expect([await isShown(ui, MCP_CHANGED), await isShown(ui, texts.ask), await label(ui)]).toEqual([false, false, offered])
    const before = disk(w)
    await ui.press({ key: 'setup:apply' })
    await isAsking(ui, asksOne.lines)
    expect([verbs(w), disk(w)]).toEqual([[...ran, CHECK], before])
    await ui.press({ key: 'setup:apply' })
    expect([verbs(w), await isShown(ui, upgraded)]).toEqual([[...ran, CHECK, CHECK, INIT], true])
  }

  for (const [when, ms] of [['at once', 1000], ['some minutes on', 6 * MINUTE]] as const) {
    asking(`automatic updates turned off in /config after one had asked: the card does not list it, so a press (${when}) lists it first`, false, async ($, on) => {
      const clock = mock.clock(on, { now: NOW })
      outlives(on, 'autoUpdate', keptAsk)
      const w = world(on, { core: argv => (argv[0] === 'update' ? said(asksOne) : done(w)) })
      await $.session.start(START)
      const ui = await paneOf($)
      await clock.advance(1000)
      if (ms > 1000) await pass(clock, ms)
      await isListedFirst(w, ui, [])
      await ui.unmount()
    })
  }

  asking('automatic updates turned off on the card while the core looks: what it then asks is not on the card, so a press lists it first', true, async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    let answer = () => {}
    const w = world(on, {
      core: async argv => {
        if (argv[0] !== 'update') return done(w)
        if (w.runs.length === 1) await new Promise<void>(resolve => (answer = resolve))

        return said(asksOne)
      },
    })
    await $.session.start(START)
    const ui = await paneOf($)
    await pass(clock, 2 * MINUTE)
    expect(verbs(w)).toEqual([CHECK])
    await ui.press({ key: 'setup:auto' })
    answer()
    await pass(clock, MINUTE)
    await isListedFirst(w, ui, [CHECK])
    await ui.unmount()
  })

  asking('automatic updates turned off in another window after this one had asked: the list is gone from the card, so a press lists it first', true, async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    const w = world(on, { option: true, core: argv => (argv[0] === 'update' ? said(asksOne) : done(w, NOW + 13 * MINUTE)) })
    await $.session.start(START)
    const ui = await paneOf($)
    await pass(clock, 6 * MINUTE)
    expect(await isShown(ui, MCP_CHANGED)).toBe(true)
    w.option = false
    await pass(clock, 6 * MINUTE)
    await isListedFirst(w, ui, [CHECK])
    await ui.unmount()
  })

  for (const [since, log] of [['an older core', olderLog], ['this version', newerLog]] as const) {
    asking(`the project was set up by ${since} since the card listed what a first setup would change: a press of Set up writes nothing, and the card is looked at anew`, false, async ($, on) => {
      const clock = mock.clock(on, { now: NOW })
      const w = world(on, { files: new Map([[LOG, JSON.stringify(NOTHING_SET_UP)]]), core: argv => (argv[0] === 'update' ? said(asksOne) : argv.includes('--yes') ? done(w) : listed) })
      await $.session.start(START)
      const ui = await paneOf($)
      await pass(clock, MINUTE)
      expect(verbs(w)).toEqual(['init --json'])
      w.files.set(LOG, JSON.stringify(log))
      await ui.press({ key: 'setup:apply' })
      expect(verbs(w)).toEqual(['init --json'])
      if (log === olderLog) await isListedFirst(w, ui, ['init --json'])
      else expect([await label(ui), await isShown(ui, isEn ? 'Project PM is set up.' : 'Project PM 已經設定好。')]).toEqual([undefined, true])
      await ui.unmount()
    })
  }

  asking('what a press listed for another version of the mod is not agreed to for this one: it is listed again, under this one\'s number', false, async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    outlives(on, 'setup', { ...base, phase: 'ready', upgrade: { from: '1.1.0', to: '1.1.5' }, asks: asksOne.lines, notes: [KEPT_FIRST] })
    const w = world(on, { core: argv => (argv[0] === 'update' ? said(asksOne) : done(w)) })
    await $.session.start(START)
    const ui = await paneOf($)
    await clock.advance(1000)
    expect(await isShown(ui, MCP_CHANGED)).toBe(true)
    await ui.press({ key: 'setup:apply' })
    await isAsking(ui, asksOne.lines)
    expect(verbs(w)).toEqual([CHECK])
    await ui.press({ key: 'setup:apply' })
    expect([verbs(w), await isShown(ui, upgraded)]).toEqual([[CHECK, CHECK, INIT], true])
    await ui.unmount()
  })

  for (const how of ['in /config', 'on the card'] as const) {
    asking(`automatic updates turned off ${how} after one had failed: where the original is kept is still on the card, and once it is updated`, how === 'on the card', async ($, on) => {
      const clock = mock.clock(on, { now: NOW })
      const failure = [WHY, SAVED]
      if (how === 'in /config') outlives(on, 'autoUpdate', { ...keptAsk, state: 'failed', error: 'init', lines: failure, tries: 1 })
      const w = world(on, { core: () => (w.runs.length === 1 && how === 'on the card' ? said({ state: 'failed', lines: failure, notes: [] }, 1) : (done(w), said({ state: 'updated', lines: [], notes: [] }))) })
      await $.session.start(START)
      const ui = await paneOf($)
      await pass(clock, 6 * MINUTE)
      if (how === 'on the card') await ui.press({ key: 'setup:auto' })
      expect([await saysOnce(ui, SAVED), await saysOnce(ui, third.before), await isShown(ui, texts.failed)]).toEqual([1, 1, false])
      await ui.press({ key: 'setup:apply' })
      expect([await isShown(ui, upgraded), await saysOnce(ui, SAVED), await saysOnce(ui, third.before)]).toEqual([true, 1, 1])
      await ui.unmount()
    })
  }

  const HOOK_LEFT = 'Acme: the check line of pre-push is not known, so it was left alone'
  const MOD_IS_HERE = isEn ? 'Project PM\'s desktop mod (1.1 or later) is installed here: it uses the core\'s tools' : '這台電腦裝了 Project PM 的桌面版 mod（1.1 以上）：它會改用這裡加入的核心工具'
  for (const [how, first] of [
    ['made by the look itself', { state: 'updated', lines: [], notes: [HOOK_LEFT] }],
    ['with someone at work', { ...busy, notes: ['Acme: of the look alone'] }],
    ['agreed to', question],
  ] as const) {
    asking(`an update that worked (${how}) says what the core left alone, as the automatic one does`, false, async ($, on) => {
      const clock = mock.clock(on, { now: NOW })
      const w = world(on, { core: argv => (done(w), argv[0] === 'update' ? (w.files.set(LOG, JSON.stringify(first.state === 'updated' ? newerLog : olderLog)), said(first)) : said({ changes: [], notes: [MOD_IS_HERE, HOOK_LEFT], failed: [] })) })
      await $.session.start(START)
      const ui = await paneOf($)
      await pass(clock, MINUTE)
      await ui.press({ key: 'setup:apply' })
      if (how === 'agreed to') await ui.press({ key: 'setup:apply' })
      // Nothing but that: not what was asked, nor that the mod is there, which is no news.
      expect([await isShown(ui, upgraded), await isShown(ui, `${texts.notes}\n${HOOK_LEFT}`)]).toEqual([true, true])
      await ui.unmount()
    })
  }

  asking('where the original is kept, as a failed press says it, is still said after Try again, after another failure, and once it is updated', false, async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    const answers = [said({ state: 'failed', lines: [WHY, SAVED], notes: [] }, 1), said({ state: 'failed', lines: ['Acme: a second reason', PUT_BACK], notes: [] }, 1)]
    const w = world(on, { core: () => answers.shift() ?? (done(w), said({ state: 'updated', lines: [], notes: [] })) })
    await $.session.start(START)
    const ui = await paneOf($)
    await pass(clock, MINUTE)
    const says = async () => [await saysOnce(ui, SAVED), await saysOnce(ui, third.before)]
    await ui.press({ key: 'setup:apply' })
    expect(await says()).toEqual([1, 0])
    await ui.press({ key: 'setup:retry' })
    expect([await label(ui), await says()]).toEqual([offered, [1, 1]])
    await ui.press({ key: 'setup:apply' })
    expect([await isShown(ui, third.allPutBack), await isShown(ui, 'Acme: a second reason'), await says()]).toEqual([true, true, [1, 1]])
    await ui.press({ key: 'setup:retry' })
    expect([await label(ui), await says(), await isShown(ui, new RegExp(PUT_BACK))]).toEqual([offered, [1, 1], false])
    await ui.press({ key: 'setup:apply' })
    expect([await isShown(ui, upgraded), await says()]).toEqual([true, [1, 1]])
    await ui.unmount()
  })

  asking('a failed press whose every change was put back leaves nothing to say after Try again', false, async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    world(on, { core: () => said({ state: 'failed', lines: [WHY, PUT_BACK], notes: [] }, 1) })
    await $.session.start(START)
    const ui = await paneOf($)
    await pass(clock, MINUTE)
    await ui.press({ key: 'setup:apply' })
    await ui.press({ key: 'setup:retry' })
    expect([await label(ui), await saysOnce(ui, WHY), await saysOnce(ui, third.before)]).toEqual([offered, 0, 0])
    await ui.unmount()
  })

  asking('a press takes the old download off the card: Update anyway, which downloads nothing, does not say that it does', false, async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    let finish = () => {}
    const downloading = isEn ? /^Downloading the core v1\.2\.0/ : /^正在從 GitHub 下載核心 v1\.2\.0/
    const seen: boolean[] = []
    const w = world(on, {
      curl: async () => {
        seen.push(await isShown(ui, downloading))

        return '200 '
      },
      core: async argv => {
        if (argv[0] === 'update') return said(question)
        await new Promise<void>(resolve => (finish = resolve))

        return done(w)
      },
    })
    await $.session.start(START)
    const ui = await paneOf($)
    await pass(clock, MINUTE)
    await ui.press({ key: 'setup:apply' })
    expect(seen).toEqual([true])
    const press = ui.press({ key: 'setup:apply' })
    await pass(clock, MINUTE)
    expect([verbs(w), await cardOf(ui), await isShown(ui, downloading)]).toEqual([[CHECK, CHECK, INIT], AT_WORK, false])
    finish()
    await press
    expect([w.curls.length, await isShown(ui, upgraded)]).toEqual([1, true])
    await ui.unmount()
  })

  asking('a press takes the old list off the card: once it failed, the same question of an automatic update is news, and told', true, async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    const w = world(on, { sessions: inTurn(), core: argv => (argv[0] === 'update' ? said(question) : said({ changes: [], notes: [], failed: [WHY, SAVED] }, 1)) })
    await $.session.start(START)
    const ui = await paneOf($)
    await pass(clock, 6 * MINUTE)
    await ui.press({ key: 'setup:apply' })
    await isAsking(ui)
    await ui.press({ key: 'setup:apply' })
    expect([verbs(w), await isShown(ui, SAVED), await isShown(ui, MCP_CHANGED), w.toasts]).toEqual([[CHECK, CHECK, INIT], true, false, []])
    w.sessions = [row('local_a')]
    await pass(clock, 6 * MINUTE)
    expect([updates(w), w.toasts.length, await isShown(ui, texts.ask), await isShown(ui, MCP_CHANGED)]).toEqual([3, 1, true, true])
    await ui.unmount()
  })

  for (const how of ['by a press', 'by itself'] as const) {
    asking(`an update that fails ${how} with a value of the person's in the MCP entry: neither the card nor anything the mod keeps holds it`, how === 'by itself', async ($, on) => {
      const clock = mock.clock(on, { now: NOW })
      const SECRET = 'acme-value-of-mine'
      const kept = 'C:/home/.project-pm/backups/1/a1b2c3-project-pm-mcp.json'
      const where = isEn ? `What it held before is in ${kept}` : `原本的內容在 ${kept}`
      const written: string[] = []
      for (const key of ['setup', 'autoUpdate', 'notice'] as const) {
        on('state.set', { plugin: 'project-pm', key: key as 'setup' }, ($, e, next) => {
          written.push(JSON.stringify(e.value))

          return next(e)
        })
      }
      const w = world(on, { files: new Map([[LOG, JSON.stringify(olderLog)], ['C:/home/.claude.json', JSON.stringify({ mcpServers: { 'project-pm': { command: 'project-pm', args: ['mcp', '--acme-key', SECRET] } } })]]), core: () => said({ state: 'failed', lines: [WHY, where], notes: [] }, 1) })
      await $.session.start(START)
      const ui = await paneOf($)
      await pass(clock, how === 'by itself' ? 6 * MINUTE : MINUTE)
      if (how === 'by a press') await ui.press({ key: 'setup:apply' })
      expect(await isShown(ui, where)).toBe(true)
      expect(written.join('\n')).toContain(kept)
      const card = (await ui.findAll({ type: 'Text' })).map(one => one.text).join('\n')
      expect([card, ...written, JSON.stringify([...w.store]), w.files.get(LOG)!, ...w.toasts].filter(text => text.includes(SECRET))).toEqual([])
      await ui.unmount()
    })
  }

  // ── Folders switched away and back (T-143): the same judgement as the core's, core/test/switched-folders.spec.ts ──

  const [ownHook, husky] = ['C:\\acme\\.git\\hooks\\pre-push', 'C:\\acme\\.husky\\pre-push']
  const hooksIn = (file: string, version: string) => ({ kind: 'hooks', file, command: `"C:/home/.project-pm/bin/project-pm-${version}.exe"` })
  const switched = (name: string, isOn: boolean, body: TestBody) => kitTest(`T-143 (${lang}): ${name}`, { timeoutMs: 30_000, options: { language: lang, autoUpdate: isOn } }, body)
  /** Set up by v1.1.0, then by v1.2.0 with other folders in use: the log names both. */
  const switchedLog = logAt([{ ...hookOf, file: ownHook }, NOW - 48 * HOUR], [hooksIn('C:\\home\\.claude\\settings.json', '1.1.0'), NOW - 48 * HOUR], [newMcp, NOW - HOUR], [{ ...newHook, file: husky }, NOW - HOUR], [hooksIn('C:\\acme-claude\\settings.json', '1.2.0'), NOW - HOUR])

  for (const [what, hooksDir, config, isOlder] of [
    ['git is back in the hooks folder an older core wrote', 'C:/acme/.git/hooks', 'C:\\acme-claude', true],
    ['Claude Code is back in the settings folder an older core wrote', 'C:/acme/.husky', undefined, true],
    ['both are still the ones this version was set up in', 'C:/acme/.husky', 'C:\\acme-claude', false],
    ['git does not say', null, 'C:\\acme-claude', false],
  ] as const) {
    switched(`${what}: the card ${isOlder ? 'offers Update' : 'says that it is set up'}`, false, async ($, on) => {
      const clock = mock.clock(on, { now: NOW })
      const w = world(on, { files: new Map([[LOG, switchedLog]]), hooksDir, config })
      await $.session.start(START)
      const ui = await paneOf($)
      await pass(clock, MINUTE)
      expect([await label(ui), await isShown(ui, isEn ? 'Project PM is set up.' : 'Project PM 已經設定好。')]).toEqual(isOlder ? [offered, false] : [undefined, true])
      expect(w.gits).toEqual([[PROJECT, 'rev-parse --path-format=absolute --git-path hooks']])
      await ui.unmount()
    })
  }

  switched('with automatic updates on, the older hook git is back at is updated once, and nothing more is done', true, async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    const w = world(on, {
      files: new Map([[LOG, switchedLog]]),
      hooksDir: 'C:/acme/.git/hooks',
      config: 'C:\\acme-claude',
      core: () => {
        w.files.set(LOG, logAt([newMcp, NOW], [{ ...newHook, file: ownHook }, NOW], [{ ...newHook, file: husky }, NOW - HOUR]))

        return said({ state: 'updated', lines: [], notes: [] })
      },
    })
    await $.session.start(START)
    const ui = await paneOf($)
    await pass(clock, 20 * MINUTE)
    expect([verbs(w), w.toasts.length]).toEqual([[CHECK], 1])
    await ui.unmount()
  })

  switched('where the log names one version alone, git is not asked at all', true, async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    const w = world(on, { files: new Map([[LOG, JSON.stringify(newerLog)]]), hooksDir: 'C:/acme/.husky' })
    await $.session.start(START)
    const ui = await paneOf($)
    await pass(clock, 6 * MINUTE)
    expect([w.gits, w.runs]).toEqual([[], []])
    await ui.unmount()
  })

  // ── What a first setup would write over of the person's (T-141) ──

  const first = (name: string, body: TestBody) => kitTest(`T-141 (${lang}): ${name}`, { timeoutMs: 60_000, options: { language: lang, autoUpdate: false } }, body)
  const LOOK = 'init --json'
  const [SET_UP_FIRST, SET_UP_ANYWAY, SET_UP_DONE] = isEn ? ['Set up', 'Set up anyway', /^All set\./] : ['設定', '仍要設定', /^設定好了。/]
  const NOTHING_WRITTEN = isEn ? /nothing has been changed\. Setting it up would write over something you changed/ : /現在什麼都還沒動。設定會蓋掉你改過的東西/
  const TO_CHANGE = 'Acme: SKILL.md'
  /** The project is not set up, and init's list has `lines()` as what it asks about. */
  const notYet = (on: On, lines: () => string[], given: Partial<World> = {}) => {
    const w: World = world(on, { files: new Map([[LOG, JSON.stringify(NOTHING_SET_UP)]]), core: argv => (argv.includes('--yes') ? done(w) : said({ changes: [TO_CHANGE], notes: lines().length ? [KEPT_FIRST] : [], failed: [], asks: lines() })), ...given })

    return w
  }
  const isAskingFirst = async (ui: Ui, lines: readonly string[]) => {
    for (const text of [NOTHING_WRITTEN, ...lines, new RegExp(TO_CHANGE), new RegExp(KEPT_FIRST)]) expect(await isShown(ui, text)).toBe(true)
    expect([await label(ui), await label(ui, 'setup:hide')]).toEqual([SET_UP_ANYWAY, asks.hide])
  }

  first('what the person changed is on the card before the first press; nothing is written until Set up anyway, and that one press makes it', async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    const w = notYet(on, () => question.lines)
    await $.session.start(START)
    const ui = await paneOf($)
    await pass(clock, 2 * MINUTE)
    const before = [...w.files]
    await isAskingFirst(ui, question.lines)
    await pass(clock, 10 * MINUTE)
    expect([verbs(w), [...w.files]]).toEqual([[LOOK], before])
    await ui.press({ key: 'setup:apply' })
    expect([verbs(w), await isShown(ui, SET_UP_DONE), await isShown(ui, MCP_CHANGED)]).toEqual([[LOOK, LOOK, INIT], true, false])
    await ui.unmount()
  })

  first('nothing the person changed: the card is as before, and one press sets up', async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    const w = notYet(on, () => [])
    await $.session.start(START)
    const ui = await paneOf($)
    await pass(clock, 2 * MINUTE)
    expect([await label(ui), await isShown(ui, NOTHING_WRITTEN), await isShown(ui, new RegExp(TO_CHANGE)), await ui.find({ key: 'setup-ask:0' })]).toEqual([SET_UP_FIRST, false, true, undefined])
    await ui.press({ key: 'setup:apply' })
    expect([verbs(w).filter(verb => verb !== LOOK), await isShown(ui, SET_UP_DONE)]).toEqual([[INIT], true])
    await ui.unmount()
  })

  first('something changed once the list was on the card: a press lists it and writes nothing, and only the next one sets up', async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    let lines: string[] = []
    const w = notYet(on, () => lines)
    await $.session.start(START)
    const ui = await paneOf($)
    await pass(clock, 2 * MINUTE)
    for (const more of [[MCP_CHANGED], question.lines]) {
      lines = more
      const before = disk(w)
      await ui.press({ key: 'setup:apply' })
      await isAskingFirst(ui, more)
      expect([verbs(w).includes(INIT), disk(w)]).toEqual([false, before])
    }
    // Less of it than was agreed to is no new question.
    lines = [HOOK_CHANGED]
    await ui.press({ key: 'setup:apply' })
    expect([verbs(w).filter(verb => verb !== LOOK), await isShown(ui, SET_UP_DONE)]).toEqual([[INIT], true])
    await ui.unmount()
  })

  first('Not now leaves everything as it was, and puts the card away', async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    const w = notYet(on, () => question.lines)
    await $.session.start(START)
    const ui = await paneOf($)
    await pass(clock, 2 * MINUTE)
    const before = disk(w)
    await ui.press({ key: 'setup:hide' })
    await pass(clock, 10 * MINUTE)
    expect([verbs(w), disk(w), await ui.find({ key: 'setup' })]).toEqual([[LOOK], before, undefined])
    await ui.unmount()
  })

  first('a list drawn by another version of the mod is not agreed to for this one: it is listed again, once', async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    outlives(on, 'setup', { ...base, phase: 'ready', changes: [TO_CHANGE], notes: [KEPT_FIRST], asks: question.lines, checked: { version: '1.1.5', bytes: 1 } })
    const w = notYet(on, () => question.lines)
    await $.session.start(START)
    const ui = await paneOf($)
    await clock.advance(1000)
    await isAskingFirst(ui, question.lines)
    await ui.press({ key: 'setup:apply' })
    await isAskingFirst(ui, question.lines)
    expect(verbs(w)).toEqual([LOOK])
    await ui.press({ key: 'setup:apply' })
    expect([verbs(w), await isShown(ui, SET_UP_DONE)]).toEqual([[LOOK, LOOK, INIT], true])
    await ui.unmount()
  })

  first('where the look a press makes gives no answer, or says why not, nothing is written and the card says so', async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    let answer: ReturnType<typeof said> | null = null
    const w = notYet(on, () => [], { core: argv => answer ?? (argv.includes('--yes') ? done(w) : said({ changes: [TO_CHANGE], notes: [], failed: [], asks: [] })) })
    await $.session.start(START)
    const ui = await paneOf($)
    await pass(clock, 2 * MINUTE)
    answer = said({ changes: [], notes: ['Acme: cannot be read'], failed: ['Acme: cannot be read'], asks: [] }, 1)
    await ui.press({ key: 'setup:apply' })
    expect([verbs(w), await isShown(ui, 'Acme: cannot be read'), await label(ui, 'setup:retry') !== undefined]).toEqual([[LOOK, LOOK], true, true])
    await ui.unmount()
  })

  // ── Where the person's original is kept stays on the card, once (T-144, T-151) ──

  const kept = (name: string, isOn: boolean, body: TestBody) => kitTest(`T-144 (${lang}): ${name}`, { timeoutMs: 60_000, options: { language: lang, autoUpdate: isOn } }, body)
  const LEFT = [WHY, SAVED]
  /** An automatic update that failed and left something of the person's in the backups, as the mod's store keeps it. */
  const leftBy = (to: string, extra: object = {}) => new Map<string, unknown>([[`autoUpdate:${KEY}`, { project: KEY, from: '1.1.0', to, state: 'failed', at: NOW - HOUR, error: 'init', lines: LEFT, tries: 3, nextAt: NOW + 23 * HOUR, bytes: null, ...extra }]])
  const busyWords = isEn
    ? 'The new version is downloaded and checked. It is applied by itself as soon as this chat ends its turn, with nothing to press and without waiting for other chats or agents.'
    : '新版已下載並核對好。等這個對話做完這一輪，就會自動更新，不用按任何東西，也不會等其他對話或 Agent。'
  const says = async (ui: Ui) => [await saysOnce(ui, SAVED), await saysOnce(ui, WHY)]

  for (const how of ['by itself', 'by a press as another window downloads it'] as const) {
    kept(`an update to an earlier version could not put all back, then the mod went up a version: it is said while this one is offered, and once it is made ${how}`, true, async ($, on) => {
      const clock = mock.clock(on, { now: NOW })
      const w = world(on, { sessions: inTurn(), store: leftBy('1.1.5'), core: argv => (done(w), said(argv[0] === 'update' ? { state: 'updated', lines: [], notes: [] } : { changes: [], notes: [], failed: [] })) })
      await $.session.start(START)
      const ui = await paneOf($)
      if (how === 'by itself') {
        await pass(clock, 6 * MINUTE)
        expect([await label(ui), await says(ui), w.runs]).toEqual([offered, [1, 1], []])
        w.sessions = [row('local_a')]
      } else {
        // Another window is at the download: this one offers the update meanwhile.
        w.store.set('autoUpdateLease', { by: 'local_other', until: NOW + 10 * MINUTE })
        await pass(clock, MINUTE)
        expect([await label(ui), await says(ui)]).toEqual([offered, [1, 1]])
        await ui.press({ key: 'setup:apply' })
        expect([await isShown(ui, upgraded), await says(ui)]).toEqual([true, [1, 1]])
      }
      await pass(clock, 6 * MINUTE)
      expect([await isShown(ui, how === 'by itself' ? texts.done : upgraded), await says(ui), w.store.has(`autoUpdate:${KEY}`)]).toEqual([true, [1, 1], false])
      await ui.unmount()
    })
  }

  kept('a first Set up that failed, and was not all put back: it is said after Try again, and once it is set up', false, async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    let isFailing = true
    const w = notYet(on, () => [], { core: argv => (!argv.includes('--yes') ? said({ changes: [TO_CHANGE], notes: [], failed: [], asks: [] }) : isFailing ? said({ changes: [], notes: [], failed: LEFT }, 1) : done(w)) })
    await $.session.start(START)
    const ui = await paneOf($)
    await pass(clock, 2 * MINUTE)
    await ui.press({ key: 'setup:apply' })
    expect(await says(ui)).toEqual([1, 1])
    await ui.press({ key: 'setup:retry' })
    expect([await label(ui), await says(ui), await saysOnce(ui, third.before)]).toEqual([SET_UP_FIRST, [1, 1], 1])
    isFailing = false
    await ui.press({ key: 'setup:apply' })
    expect([await isShown(ui, SET_UP_DONE), await says(ui)]).toEqual([true, [1, 1]])
    await ui.unmount()
  })

  kept('a first Set up whose every change was put back leaves nothing to say after Try again', false, async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    notYet(on, () => [], { core: argv => (argv.includes('--yes') ? said({ changes: [], notes: [], failed: [WHY, PUT_BACK] }, 1) : said({ changes: [TO_CHANGE], notes: [], failed: [], asks: [] })) })
    await $.session.start(START)
    const ui = await paneOf($)
    await pass(clock, 2 * MINUTE)
    await ui.press({ key: 'setup:apply' })
    await ui.press({ key: 'setup:retry' })
    expect([await label(ui), await says(ui), await saysOnce(ui, third.before)]).toEqual([SET_UP_FIRST, [0, 0], 0])
    await ui.unmount()
  })

  kept('a Remove setup that did not finish: what it said is still said after Try again, and once setup is removed', false, async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    let isFailing = true
    const w = world(on, {
      files: new Map([[LOG, JSON.stringify(newerLog)]]),
      core: argv => {
        if (argv[0] !== 'uninstall') return listed
        if (isFailing) return said({ undone: 1, notes: LEFT, failed: ['Acme: one left'] }, 1)
        w.files.set(LOG, JSON.stringify(NOTHING_SET_UP))

        return said({ undone: 1, notes: [], failed: [] })
      },
    })
    await $.session.start(START)
    const ui = await paneOf($)
    await pass(clock, MINUTE)
    const remove = async () => {
      await ui.press({ key: 'setup:remove' })
      await ui.press({ key: 'setup:remove-yes' })
    }
    await remove()
    expect(await says(ui)).toEqual([1, 1])
    await ui.press({ key: 'setup:retry' })
    expect([await says(ui), !!(await ui.find({ key: 'setup:remove' }))]).toEqual([[1, 1], true])
    isFailing = false
    await remove()
    expect([await label(ui), await says(ui)]).toEqual([SET_UP_FIRST, [1, 1]])
    await ui.unmount()
  })

  for (const isOn of [true, false]) {
    kept(`a first Set up that failed, then the project was set up in another window or a terminal: it is still said (automatic updates ${isOn ? 'on' : 'off'})`, isOn, async ($, on) => {
      const clock = mock.clock(on, { now: NOW })
      const w = notYet(on, () => [], { core: argv => (argv.includes('--yes') ? said({ changes: [], notes: [], failed: LEFT }, 1) : said({ changes: [TO_CHANGE], notes: [], failed: [], asks: [] })) })
      await $.session.start(START)
      const ui = await paneOf($)
      await pass(clock, 2 * MINUTE)
      await ui.press({ key: 'setup:apply' })
      await ui.press({ key: 'setup:retry' })
      w.files.set(LOG, logAt([newMcp, NOW + 3 * MINUTE], [newHook, NOW + 3 * MINUTE]))
      if (isOn) await pass(clock, 6 * MINUTE)
      else await ui.press({ key: 'setup:apply' })
      expect([await label(ui), !!(await ui.find({ key: 'setup:remove' })), await says(ui), await saysOnce(ui, third.before)]).toEqual([undefined, true, [1, 1], 1])
      await ui.unmount()
    })
  }

  kept('an automatic update left something, then the project was updated in a terminal: a window opened after says it, once', true, async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    const w = world(on, { store: leftBy('1.2.0'), files: new Map([[LOG, logAt([newMcp, NOW - MINUTE], [newHook, NOW - MINUTE])]]) })
    await $.session.start(START)
    const ui = await paneOf($)
    await pass(clock, 12 * MINUTE)
    expect([w.runs, w.store.has(`autoUpdate:${KEY}`), await says(ui), await saysOnce(ui, third.before)]).toEqual([[], false, [1, 1], 1])
    await ui.unmount()
  })

  /** A card that says an earlier update is done, and where something is kept. */
  const doneBefore = () => ({ ...base, phase: 'done', upgrade: { from: '1.0.0', to: '1.1.0' }, isAuto: true, notes: [third.before, ...LEFT] })
  kept('the card says an update is done and where something is kept, then a newer version is offered, and made: it is still said', true, async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    outlives(on, 'setup', doneBefore())
    const w = world(on, { sessions: inTurn() })
    await $.session.start(START)
    const ui = await paneOf($)
    await pass(clock, 6 * MINUTE)
    expect([await label(ui), await says(ui), await saysOnce(ui, third.before)]).toEqual([offered, [1, 1], 1])
    w.sessions = [row('local_a')]
    await pass(clock, 6 * MINUTE)
    expect([await isShown(ui, texts.done), await says(ui), await saysOnce(ui, third.before)]).toEqual([true, [1, 1], 1])
    await ui.unmount()
  })

  kept('the card says an update is done and where something is kept, then setup is removed in a terminal: it is still said', true, async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    outlives(on, 'setup', { ...doneBefore(), upgrade: { from: '1.1.0', to: '1.2.0' } })
    const w = world(on, { files: new Map([[LOG, JSON.stringify(newerLog)]]), core: () => listed })
    await $.session.start(START)
    const ui = await paneOf($)
    await pass(clock, 6 * MINUTE)
    expect(await says(ui)).toEqual([1, 1])
    w.files.set(LOG, JSON.stringify(NOTHING_SET_UP))
    await pass(clock, 6 * MINUTE)
    expect([await label(ui), await says(ui)]).toEqual([SET_UP_FIRST, [1, 1]])
    await ui.unmount()
  })

  kept('a press of Update failed, an automatic one asks below it, and the person says Not now: once the card is back, it is still said', true, async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    let question = { ...asksOne }
    const w = world(on, { sessions: inTurn(), core: argv => (argv[0] === 'init' ? said({ changes: [], notes: [], failed: LEFT }, 1) : w.sessions[0]!.isRunning ? said(busy) : said(question)) })
    await $.session.start(START)
    const ui = await paneOf($)
    await pass(clock, 6 * MINUTE)
    await ui.press({ key: 'setup:apply' })
    w.sessions = [row('local_a')]
    await pass(clock, 6 * MINUTE)
    expect([await isShown(ui, texts.ask), await says(ui)]).toEqual([true, [1, 1]])
    await ui.press({ key: 'setup:hide' })
    expect(await ui.find({ key: 'setup' })).toBe(undefined)
    question = { ...asksOne, lines: [MCP_CHANGED, HOOK_CHANGED] }
    await afterWait(w, clock, 24 * HOUR)
    expect([await isShown(ui, texts.ask), await isShown(ui, HOOK_CHANGED), await says(ui), await saysOnce(ui, third.before)]).toEqual([true, true, [1, 1], 1])
    await ui.unmount()
  })

  kept('an automatic update left something, and a press after it did not get the program: after Try again it is said once, not by both', true, async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    const w = world(on, { answers: [{ state: 'failed', lines: LEFT }] })
    await $.session.start(START)
    const ui = await paneOf($)
    await pass(clock, 6 * MINUTE)
    expect(await says(ui)).toEqual([1, 1])
    // What was downloaded is no longer what was checked.
    for (const file of w.curls) w.files.set(file, 'X')
    w.net = 'offline'
    await ui.press({ key: 'setup:apply' })
    expect(await says(ui)).toEqual([1, 1])
    // The next automatic one waits for someone at work: it says so below what the press said.
    w.net = 'fine'
    w.sessions = inTurn()
    await afterWait(w, clock, 24 * HOUR)
    expect([await isShown(ui, busyWords), await says(ui)]).toEqual([true, [1, 1]])
    await ui.press({ key: 'setup:retry' })
    expect([await label(ui), await isShown(ui, busyWords), await says(ui), await saysOnce(ui, third.before)]).toEqual([offered, true, [1, 1], 1])
    await ui.unmount()
  })

  // ── Two windows of one project, once an older core set it up again (T-144) ──

  /** The state as a window opened now has it: nothing, until this copy writes to it. */
  const reopens = (on: On) => {
    const isNew = { setup: false, autoUpdate: false }
    for (const key of ['setup', 'autoUpdate'] as const) {
      on('state.get', { plugin: 'project-pm', key: key as 'setup' }, async ($, e, next) => {
        const got = (await next(e)) as { value: object }
        const none = key === 'setup' ? { phase: 'unknown', project: '', changes: [], notes: [], error: null, failed: [] } : null

        return (isNew[key] ? { ...got, value: { ...got.value, value: none } } : got) as never
      })
      on('state.set', { plugin: 'project-pm', key: key as 'setup' }, ($, e, next) => {
        isNew[key] = false

        return next(e)
      })
    }

    return () => Object.assign(isNew, { setup: true, autoUpdate: true })
  }
  for (const how of ['by itself', 'by a press', 'in a terminal'] as const) {
    for (const isReopened of [false, true]) {
      kept(`updated ${how}, then set up again by an older core: ${isReopened ? 'a window opened after' : 'the window that says it was updated'} makes no update by itself, and offers it`, true, async ($, on) => {
        const clock = mock.clock(on, { now: NOW })
        const reopen = reopens(on)
        const [oldMcp, oldHook] = olderLog.entries as [object, object]
        let at = NOW
        const w = world(on, {
          sessions: how === 'by itself' ? [row('local_a')] : inTurn(),
          core: () => {
            w.files.set(LOG, logAt([newMcp, at], [newHook, at]))

            return said({ state: 'updated', from: '1.1.0', version: '1.2.0', lines: [], notes: [] })
          },
        })
        await $.session.start(START)
        const ui = await paneOf($)
        await pass(clock, 6 * MINUTE)
        if (how === 'by a press') await ui.press({ key: 'setup:apply' })
        if (how === 'in a terminal') w.files.set(LOG, logAt([newMcp, NOW + 6 * MINUTE], [newHook, NOW + 6 * MINUTE]))
        await pass(clock, 6 * MINUTE)
        const ran = how === 'in a terminal' ? 0 : 1
        expect([w.runs.length, await isShown(ui, how === 'by itself' ? texts.done : upgraded)]).toEqual([ran, true])
        w.sessions = [row('local_a')]
        at = NOW + 13 * MINUTE
        w.files.set(LOG, logAt([oldMcp, at], [oldHook, at]))
        if (isReopened) reopen()
        await pass(clock, 6 * MINUTE)
        const card = async () => [w.runs.length, await isShown(ui, third.still), await label(ui)]
        expect(await card()).toEqual([ran, true, offered])
        // Nor later on, nor in the next window.
        reopen()
        await afterWait(w, clock, 24 * HOUR)
        expect([await card(), w.toasts.length]).toEqual([[ran, true, offered], how === 'by itself' ? 2 : 1])
        at = NOW + 40 * MINUTE
        await ui.press({ key: 'setup:apply' })
        expect([w.runs.length, await isShown(ui, upgraded)]).toEqual([ran + 1, true])
        await ui.unmount()
      })
    }
  }

  // ── Switched off and on again, an old question is not brought back (T-151) ──

  const offOn = (name: string, isOn: boolean, body: TestBody) => kitTest(`T-151 (${lang}): ${name}`, { timeoutMs: 60_000, options: { language: lang, autoUpdate: isOn } }, body)
  const pm = ($: Parameters<TestBody>[0], args: string) => $.command.run({ command: 'pm', args: `auto-update ${args}` } as never)
  const askedOf = (project: string, lines: string[] = [HOOK_CHANGED]) => ({ project, from: '1.1.0', to: '1.2.0', state: 'ask', at: NOW - HOUR, error: null, lines, tries: 1, nextAt: NOW + 23 * HOUR, bytes: null })

  for (const where of ['here', 'in another window'] as const) {
    for (const isTrue of [false, true]) {
      offOn(`automatic updates switched off and on again ${where}: ${isTrue ? 'what the core still asks is asked' : 'a question that no longer holds does not come back'}`, true, async ($, on) => {
        const clock = mock.clock(on, { now: NOW })
        const w = world(on, { option: true, answers: [{ state: 'ask', lines: [HOOK_CHANGED] }, isTrue ? { state: 'ask', lines: [HOOK_CHANGED] } : { state: 'updated' }] })
        await $.session.start(START)
        const ui = await paneOf($)
        await pass(clock, 6 * MINUTE)
        expect([updates(w), await isShown(ui, texts.ask), await saysOnce(ui, HOOK_CHANGED)]).toEqual([1, true, 1])
        const set = async (isOn: boolean) => {
          if (where === 'here') await pm($, isOn ? 'on' : 'off')
          w.option = isOn
          await pass(clock, 6 * MINUTE)
        }
        await set(false)
        expect([await isShown(ui, texts.ask), await isShown(ui, HOOK_CHANGED)]).toEqual([false, false])
        await set(true)
        expect([updates(w), await isShown(ui, texts.ask), await saysOnce(ui, HOOK_CHANGED), await isShown(ui, texts.done)]).toEqual([2, isTrue, isTrue ? 1 : 0, !isTrue])
        await ui.unmount()
      })
    }
  }

  offOn('off as the mod is loaded, the questions kept of every project go, but not where something is kept, nor a failure', false, async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    const others = { shop: askedOf('acme-shop-2'), kept: askedOf('acme-kept', [HOOK_CHANGED, third.before, ...LEFT]), failed: { ...askedOf('acme-failed'), state: 'failed', error: 'checksum', lines: [] } }
    const w = world(on, { option: false, store: new Map<string, unknown>([askedOf(KEY), ...Object.values(others)].map(one => [`autoUpdate:${one.project}`, one])) })
    on('store.keys', () => ({ value: [...w.store.keys()] }))
    await $.session.start(START)
    const ui = await paneOf($)
    await pass(clock, 6 * MINUTE)
    expect([w.store.has(`autoUpdate:${KEY}`), w.store.has('autoUpdate:acme-shop-2')]).toEqual([false, false])
    expect(w.store.get('autoUpdate:acme-failed')).toEqual(others.failed)
    expect((w.store.get('autoUpdate:acme-kept') as { state: string; lines: string[] }).lines).toEqual([third.before, ...LEFT])
    w.option = true
    await pm($, 'on')
    await pass(clock, 6 * MINUTE)
    expect([updates(w), await isShown(ui, HOOK_CHANGED), await isShown(ui, texts.done)]).toEqual([1, false, true])
    await ui.unmount()
  })

  offOn('a window that was loaded while they were off leaves a question that was asked since they are on again', false, async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    const asked = askedOf('acme-shop-2')
    const w = world(on, { option: true, store: new Map<string, unknown>([['autoUpdate:acme-shop-2', asked]]) })
    on('store.keys', () => ({ value: [...w.store.keys()] }))
    await $.session.start(START)
    await pass(clock, 6 * MINUTE)
    expect(w.store.get('autoUpdate:acme-shop-2')).toEqual(asked)
  })

  offOn('a first Set up that works says what was noticed only while it was made, below that it is set up; not what the card had before', false, async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    const MOD_NOTE = isEn ? 'Project PM\'s desktop mod (1.1 or later) is installed here, Acme.' : '這台電腦裝了 Project PM 的桌面版 mod（1.1 以上），Acme。'
    const w = notYet(on, () => [], { core: argv => (argv.includes('--yes') ? (done(w), said({ changes: [], notes: [KEPT_FIRST, 'Acme: noticed only now', MOD_NOTE], failed: [] })) : said({ changes: [TO_CHANGE], notes: [KEPT_FIRST], failed: [], asks: [] })) })
    await $.session.start(START)
    const ui = await paneOf($)
    await pass(clock, 2 * MINUTE)
    expect([await saysOnce(ui, KEPT_FIRST), await saysOnce(ui, 'Acme: noticed only now')]).toEqual([1, 0])
    await ui.press({ key: 'setup:apply' })
    expect([await isShown(ui, SET_UP_DONE), await isShown(ui, `${texts.notes}\nAcme: noticed only now`), await saysOnce(ui, KEPT_FIRST), await saysOnce(ui, MOD_NOTE)]).toEqual([true, true, 0, 0])
    await ui.unmount()
  })

  // ── A project whose push check was taken out, while the hook stays for others that share it (T-140) ──

  for (const isOlder of [false, true]) {
    kitTest(`T-140 (${lang}): a project whose hook alone was taken out (set up by ${isOlder ? 'an older core' : 'this version'}) is offered Set up, is not updated by itself, and is set up by one press`, { timeoutMs: 60_000, options: { language: lang, autoUpdate: true } }, async ($, on) => {
      const clock = mock.clock(on, { now: NOW })
      const log = JSON.parse(logAt([isOlder ? olderLog.entries[0]! : newMcp, NOW - HOUR], [{ kind: 'text', project: KEY }, NOW - HOUR])) as object
      const w = notYet(on, () => [], { files: new Map([[LOG, JSON.stringify({ ...log, removedProjects: [{ project: KEY, at: NOW - MINUTE, left: [NOW - HOUR] }] })]]) })
      await $.session.start(START)
      const ui = await paneOf($)
      await pass(clock, 10 * MINUTE)
      expect([await label(ui), verbs(w)]).toEqual([SET_UP_FIRST, [LOOK]])
      await ui.press({ key: 'setup:apply' })
      expect([verbs(w), await isShown(ui, SET_UP_DONE)]).toEqual([[LOOK, LOOK, INIT], true])
      await ui.unmount()
    })
  }

  // ── The card's list says all init says of a change (T-150) ──

  kitTest(`T-150 (${lang}): what init says below a change is on the card too, but not the text it adds to a file`, { timeoutMs: 60_000, options: { language: lang, autoUpdate: false } }, async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    const HOOK = '• pre-push: C:/shared/hooks/pre-push'
    const [WHERE, LINK] = ['core.hooksPath is set: C:/shared/hooks', 'C:/shared/hooks/pre-push is a link']
    const changes = [`${HOOK}\n    ${WHERE}\n    ${LINK}`, `• CLAUDE.md:\n    + <!-- acme:start -->\n    + \n    + Acme section\n    ${LINK}`]
    notYet(on, () => [], { core: () => said({ changes, notes: [], failed: [], asks: [] }) })
    await $.session.start(START)
    const ui = await paneOf($)
    await pass(clock, 2 * MINUTE)
    expect([await isShown(ui, `${HOOK}\n${WHERE}\n${LINK}`), await isShown(ui, `• CLAUDE.md:\n${LINK}`), await saysOnce(ui, 'Acme section')]).toEqual([true, true, 0])
    await ui.unmount()
  })

  // ── The push check git no longer runs, on the desktop board (T-150): the same rules as the core's, core/test/prepush.spec.ts ──

  /** The board on its first page: what needs the person, a lost push check too, is there (T-179). */
  const workOf = async ($: Parameters<TestBody>[0]) => {
    const ui = await paneOf($)
    await ui.press({ key: 'tab:work' })

    return ui
  }
  const pushCheck = (name: string, body: TestBody) => kitTest(`T-150 (${lang}): ${name}`, { timeoutMs: 60_000, options: { language: lang, autoUpdate: false } }, body)
  const HOOKS_DIR = 'C:/acme-hooks'
  const [HOOK_FILE, FOLDER] = [`${HOOKS_DIR}/pre-push`, 'C:\\acme-hooks']
  const OURS = '#!/bin/sh\n# project-pm:start v1\n'
  const THEIRS = '#!/bin/sh\nacme-lint\n'
  const missing = isEn ? '[push check not in place] The folder git takes its hooks from now (C:\\acme-hooks) has no' : '[push 的檢查沒有裝好] git 現在用的 hook 資料夾（C:\\acme-hooks）裡沒有'
  const unsure = (file: string) => (isEn ? `[push check may not be in place] git's pre-push hook (${file}) is not` : `[push 的檢查可能沒有裝好] git 的 pre-push hook（${file}）不是`)
  const HEADING = isEn ? '## Needs attention' : '## 需要處理'
  const checkedLog = (project = KEY, extra: object = {}) => JSON.stringify({ version: '1.2.0', entries: [{ ...newMcp, at: NOW }, { ...newHook, project, file: `${FOLDER}\\pre-push`, at: NOW }], ...extra })
  const boardOf = async ($: Parameters<TestBody>[0]) => String(((await $.tool.call({ tool: 'mcp__project-pm__board' } as never)) as { result?: unknown }).result)
  /** The warning on the pane, and right below the heading on the board the PM reads. */
  const warns = async ($: Parameters<TestBody>[0], ui: Ui, text: string) => [await saysOnce(ui, text), (await boardOf($)).split(HEADING)[1]?.trimStart().startsWith(`- ${text}`) || (await boardOf($)).split(HEADING)[1]?.trimStart().startsWith(text)]
  const says0 = async ($: Parameters<TestBody>[0], ui: Ui) => [await saysOnce(ui, isEn ? '[push check' : '[push 的檢查'), (await boardOf($)).includes(isEn ? '[push check' : '[push 的檢查')]

  pushCheck('no hook where git takes them from: the desktop board says it first, and no more once it is back; git is asked every five minutes', async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    const w = world(on, { files: new Map([[LOG, checkedLog()]]), hooksDir: HOOKS_DIR })
    await $.session.start(START)
    const ui = await workOf($)
    await pass(clock, MINUTE)
    expect(await warns($, ui, missing)).toEqual([1, true])
    await pass(clock, 9 * MINUTE)
    expect(w.gits.length).toBe(2)
    w.files.set(HOOK_FILE, OURS)
    await pass(clock, 5 * MINUTE)
    expect(await says0($, ui)).toEqual([0, false])
    // Set up anew: looked at as soon as the record says so.
    w.files.delete(HOOK_FILE)
    w.mtimes.set(LOG, 2)
    await pass(clock, MINUTE)
    expect(await warns($, ui, missing)).toEqual([1, true])
    await ui.unmount()
  })

  for (const [what, text, isSaid] of [
    ['another program\'s that does not run the check', THEIRS, true],
    ['another program\'s that runs the check', `${THEIRS}git pm check pre-push "$@"\n`, false],
    ['init\'s', OURS, false],
  ] as const) {
    pushCheck(`the hook there is ${what}: ${isSaid ? 'it is said that this cannot be told' : 'nothing is said'}`, async ($, on) => {
      const clock = mock.clock(on, { now: NOW })
      world(on, { files: new Map([[LOG, checkedLog()], [HOOK_FILE, text]]), hooksDir: HOOKS_DIR })
      await $.session.start(START)
      const ui = await workOf($)
      await pass(clock, MINUTE)
      expect(isSaid ? await warns($, ui, unsure(`${FOLDER}\\pre-push`)) : await says0($, ui)).toEqual(isSaid ? [1, true] : [0, false])
      await ui.unmount()
    })
  }

  for (const isExecutable of [false, true]) {
    pushCheck(`off Windows, init's hook that ${isExecutable ? 'may be executed says nothing' : 'may not be executed is one git skips'}`, async ($, on) => {
      const clock = mock.clock(on, { now: NOW })
      // Where this test itself runs on Windows, the engine reads the path from the drive it is on.
      world(on, { files: new Map([[LOG, checkedLog()], ['/acme-hooks/pre-push', OURS], [HOOK_FILE, OURS]]), hooksDir: '/acme-hooks', isExecutable })
      await $.session.start(START)
      const ui = await workOf($)
      await pass(clock, MINUTE)
      expect(isExecutable ? await says0($, ui) : await warns($, ui, missing.replaceAll('C:\\acme-hooks', '/acme-hooks'))).toEqual(isExecutable ? [0, false] : [1, true])
      await ui.unmount()
    })
  }

  for (const isOwn of [true, false]) {
    pushCheck(`several projects share the hooks folder, and another was set up last: ${isOwn ? 'this one goes by its own record' : 'one that was never set up says nothing'}`, async ($, on) => {
      const clock = mock.clock(on, { now: NOW })
      const other = 'c:/users/dev/projects/acme blog'
      const log = JSON.parse(checkedLog(other)) as { entries: object[] }
      const own = { ...newHook, project: KEY, file: `${FOLDER}\\pre-push`, at: NOW }
      const full = isOwn ? { ...log, entries: [...log.entries, { kind: 'alias', project: KEY, at: NOW }], projectHooks: [own] } : log
      world(on, { files: new Map([[LOG, JSON.stringify(full)]]), hooksDir: HOOKS_DIR, core: () => listed })
      await $.session.start(START)
      const ui = await workOf($)
      await pass(clock, MINUTE)
      expect(isOwn ? await warns($, ui, missing) : await says0($, ui)).toEqual(isOwn ? [1, true] : [0, false])
      await ui.unmount()
    })
  }

  for (const [what, hooksDir] of [
    ['on another computer', '//acme-host/hooks'],
  ] as const) {
    pushCheck(`a hook ${what} is never looked up: it is said that this cannot be told`, async ($, on) => {
      const clock = mock.clock(on, { now: NOW })
      const w = world(on, { files: new Map([[LOG, checkedLog()], [`${hooksDir}/pre-push`, OURS]]), hooksDir, links: [hooksDir] })
      await $.session.start(START)
      const ui = await workOf($)
      await pass(clock, MINUTE)
      expect([await warns($, ui, unsure(`${hooksDir.replace(/\//g, '\\')}\\pre-push`)), w.looks.filter(path => path.replace(/\\/g, '/').startsWith(hooksDir))]).toEqual([[1, true], []])
      await ui.unmount()
    })
  }

  // `folders`: those on the way that are none, so that the list of the folder above has them.
  for (const [what, folder, link, folders, hook] of [
    ['.git/hooks is a link', '.git/hooks', '.git/hooks', ['.git'], null],
    ['the hook itself is a link', '.git/hooks', '.git/hooks/pre-push', ['.git', '.git/hooks'], null],
    ['.husky is a link', '.husky/_', '.husky', [], null],
    ['only the hook that husky\'s own goes on to is a link', '.husky/_', '.husky/pre-push', ['.husky', '.husky/_'], '#!/bin/sh\n. "$(dirname "$0")/h"\n'],
  ] as const) {
    pushCheck(`${what}: it is not followed, and as nothing is known of the hook then, nothing is said`, async ($, on) => {
      const clock = mock.clock(on, { now: NOW })
      const project = PROJECT.replace(/\\/g, '/')
      const [hooksDir, led] = [`${project}/${folder}`, `${project}/${link}`]
      const files: [string, string][] = [[LOG, checkedLog()], ...folders.map((name): [string, string] => [`${project}/${name}`, '']), ...(hook ? [[`${hooksDir}/pre-push`, hook] as [string, string]] : [])]
      const w = world(on, { files: new Map(files), hooksDir, links: [led] })
      await $.session.start(START)
      const ui = await workOf($)
      await pass(clock, MINUTE)
      expect([await says0($, ui), w.gits.length, w.looks.filter(path => path.replace(/\\/g, '/').startsWith(led))]).toEqual([[0, false], 1, []])
      await ui.unmount()
    })
  }
}

// ── T-206: main names a version whose files GitHub does not have yet ──
for (const lang of ['zh-TW', 'en'] as const) {
  const words =
    lang === 'en'
      ? {
          auto: 'The files for v1.2.0 are still being prepared. The current version keeps working, and it updates by itself once they are ready. There is nothing to do.',
          press: 'The files for v1.2.0 are still being prepared. The current version keeps working. The Update button comes back here once they are ready.',
          first: 'The files for v1.2.0 are still being prepared. The Set up button appears here once they are ready.',
          givenUp: 'v1.2.0 is not available yet. The current version keeps working.',
          givenUpFirst: 'v1.2.0 is not available yet. You can check again later.',
          remove: 'The files for v1.2.0 are still being prepared, so setup can’t be removed just yet. Nothing was changed, and the current version keeps working.',
          check: 'Check again',
        }
      : {
          auto: 'v1.2.0 的檔案還在準備中。目前的版本照常可以用；準備好之後會自己更新，什麼都不用做。',
          press: 'v1.2.0 的檔案還在準備中。目前的版本照常可以用；準備好之後，這裡會再出現「更新」按鈕。',
          first: 'v1.2.0 的檔案還在準備中。準備好之後，這裡會出現「設定」按鈕。',
          givenUp: 'v1.2.0 目前還沒辦法取得。目前的版本照常可以用。',
          givenUpFirst: 'v1.2.0 目前還沒辦法取得，可以晚一點再檢查。',
          remove: 'v1.2.0 的檔案還在準備中，所以現在還不能移除設定。什麼都沒有改，目前的版本照常可以用。',
          check: '再檢查一次',
        }
  const test = (name: string, isOn: boolean, body: TestBody) => kitTest(`T-206 (${lang}): ${name}`, { timeoutMs: 30_000, options: { language: lang, newVersionNotice: false, autoUpdate: isOn } }, body)
  type Ui = Awaited<ReturnType<typeof paneOf>>
  const says = async (ui: Ui, text: string) => !!(await ui.find({ type: 'Text', text }))
  const has = async (ui: Ui, key: string) => !!(await ui.find({ key }))
  /** Nothing of an alarm, and nothing to press: no red, no 重試, no 更新. */
  const isPlain = async (ui: Ui) => {
    expect((await ui.find({ key: 'setup' }))?.props.borderColor).toBeUndefined()
    expect([await has(ui, 'setup:retry'), await has(ui, 'setup:apply'), await has(ui, 'setup-auto:0')]).toEqual([false, false, false])
  }
  const start = async ($: Parameters<TestBody>[0], on: On, given: Partial<World>) => {
    const clock = mock.clock(on, { now: NOW })
    const w = world(on, given)
    await $.session.start(START)
    const ui = await paneOf($)

    return { clock, w, ui }
  }
  const held = (checks: number, nextAt: number) => new Map<string, unknown>([['coreNotReady', { version: '1.2.0', checks, nextAt }]])

  for (const net of ['notOut', 'noAsset'] as const) {
    test(`on, ${net === 'notOut' ? 'SHA256SUMS' : 'the program'} not found is no failed try: a plain card, asked again in about 10 minutes, then it updates by itself`, true, async ($, on) => {
      const { clock, w, ui } = await start($, on, { net })
      await pass(clock, 6 * MINUTE)
      expect(await says(ui, words.auto)).toBe(true)
      await isPlain(ui)
      expect([w.fetched.filter(url => url === SUMS_URL).length, w.runs, w.toasts]).toEqual([1, [], []])
      expect((w.store.get(`autoUpdate:${KEY}`) as { tries?: number } | undefined)?.tries).toBeUndefined()
      await pass(clock, 4 * MINUTE)
      expect(w.fetched.filter(url => url === SUMS_URL).length).toBe(1)
      await pass(clock, 3 * MINUTE)
      expect(w.fetched.filter(url => url === SUMS_URL).length).toBe(2)
      w.net = 'fine'
      await pass(clock, 12 * MINUTE)
      expect([updates(w), await says(ui, words.auto), w.toasts.length, w.store.has('coreNotReady')]).toEqual([1, false, 1, false])
      await ui.unmount()
    })
  }

  test('on, files that never come are asked for 18 times in all and no more, then said once, plainly; a press asks once more', true, async ($, on) => {
    // 16 asked for already: the two left, then none.
    const { clock, w, ui } = await start($, on, { net: 'notOut', store: held(16, 0) })
    await pass(clock, 30 * MINUTE)
    expect([w.fetched.length, w.curls, w.toasts]).toEqual([2, [], []])
    expect((w.store.get('coreNotReady') as { checks: number }).checks).toBe(18)
    expect(await says(ui, words.givenUp)).toBe(true)
    expect(await says(ui, words.auto)).toBe(false)
    await isPlain(ui)
    await pass(clock, 30 * MINUTE)
    expect(w.fetched.length).toBe(2)
    expect((await ui.find({ key: 'setup:check' }))?.props.label).toBe(words.check)
    await ui.press({ key: 'setup:check' })
    expect([w.fetched.length, await says(ui, words.givenUp)]).toEqual([3, true])
    w.net = 'fine'
    await ui.press({ key: 'setup:check' })
    await pass(clock, 6 * MINUTE)
    expect(updates(w)).toBe(1)
    await ui.unmount()
  })

  for (const isOn of [true, false]) {
    test(`${isOn ? 'on' : 'off'}, Claude Code opened again after it was given up on asks nothing by itself`, isOn, async ($, on) => {
      const { clock, w, ui } = await start($, on, { net: 'notOut', store: held(18, 0) })
      await pass(clock, HOUR)
      expect([w.fetched, w.curls, w.heads]).toEqual([[], [], 0])
      expect(await says(ui, words.givenUp)).toBe(true)
      await isPlain(ui)
      await ui.unmount()
    })
  }

  test('off, opened again while waiting: no Update until the files are there, and nothing is installed without it', false, async ($, on) => {
    const { clock, w, ui } = await start($, on, { net: 'notOut', store: held(3, NOW + 10 * MINUTE) })
    await pass(clock, 8 * MINUTE)
    expect([w.fetched.length, await says(ui, words.press)]).toEqual([0, true])
    await isPlain(ui)
    await pass(clock, 3 * MINUTE)
    expect(w.fetched.length).toBe(1)
    w.net = 'fine'
    await pass(clock, 11 * MINUTE)
    expect([await says(ui, words.press), await has(ui, 'setup:apply'), w.curls, w.runs]).toEqual([false, true, [], []])
    await ui.unmount()
  })

  for (const net of ['notOut', 'noAsset'] as const) {
    test(`off, Update pressed before ${net === 'notOut' ? 'SHA256SUMS' : 'the program'} is there: a plain card, and Update again once it is`, false, async ($, on) => {
      const { clock, w, ui } = await start($, on, { net })
      await pass(clock, MINUTE)
      await ui.press({ key: 'setup:apply' })
      expect(await says(ui, words.press)).toBe(true)
      await isPlain(ui)
      const curls = w.curls.length
      await pass(clock, 12 * MINUTE)
      expect([await says(ui, words.press), w.curls.length, w.runs]).toEqual([true, curls, []])
      w.net = 'fine'
      await pass(clock, 11 * MINUTE)
      expect([await says(ui, words.press), w.curls.length, w.runs]).toEqual([false, curls, []])
      await ui.press({ key: 'setup:apply' })
      expect(updates(w)).toBe(1)
      await ui.unmount()
    })
  }

  test('a first setup waits the same way, and lists its changes once the files are there', false, async ($, on) => {
    const { clock, w, ui } = await start($, on, { net: 'notOut', files: new Map([[LOG, JSON.stringify({ entries: [] })]]) })
    await pass(clock, MINUTE)
    expect(await says(ui, words.first)).toBe(true)
    await isPlain(ui)
    await pass(clock, 7 * MINUTE)
    expect(w.fetched.length).toBe(1)
    w.net = 'fine'
    await pass(clock, 4 * MINUTE)
    expect([await says(ui, words.first), await has(ui, 'setup:apply')]).toEqual([false, true])
    expect(w.runs.map(argv => argv.slice(1))).toEqual([['init', '--json']])
    await ui.unmount()
  })

  test('a first setup given up on says so, with no word of a current version', false, async ($, on) => {
    const { clock, w, ui } = await start($, on, { net: 'notOut', files: new Map([[LOG, JSON.stringify({ entries: [] })]]), store: held(18, 0) })
    await pass(clock, HOUR)
    expect([w.fetched, await says(ui, words.givenUpFirst)]).toEqual([[], true])
    await ui.unmount()
  })

  test('Remove setup that needs the program not there yet says so, and asks for no other try', false, async ($, on) => {
    const { clock, w, ui } = await start($, on, { net: 'notOut', files: new Map([[LOG, JSON.stringify(newerLog)]]) })
    await pass(clock, MINUTE)
    await ui.press({ key: 'setup:remove' })
    await ui.press({ key: 'setup:remove-yes' })
    expect([await says(ui, words.remove), w.runs]).toEqual([true, []])
    expect((await ui.find({ key: 'setup' }))?.props.borderColor).toBeUndefined()
    await ui.unmount()
  })
}

// ── T-206: something else comes up while the files are waited for ──
for (const lang of ['zh-TW', 'en'] as const) {
  const words =
    lang === 'en'
      ? {
          waiting: /^The files for v1\.2\.0 are still being prepared/,
          givenUp: 'v1.2.0 is not available yet. The current version keeps working.',
          remove: /so setup can’t be removed just yet/,
          tampered: /^The downloaded file doesn’t match the published one/,
          offline: /^Can’t reach GitHub/,
          down: /^The download didn’t finish/,
          blocked: /^This computer’s network rules don’t allow/,
        }
      : {
          waiting: /^v1\.2\.0 的檔案還在準備中/,
          givenUp: 'v1.2.0 目前還沒辦法取得。目前的版本照常可以用。',
          remove: /所以現在還不能移除設定/,
          tampered: /^下載的檔案和發布時的不一樣/,
          offline: /^連不上 GitHub/,
          down: /^下載沒有完成/,
          blocked: /^這台電腦的網路規定不允許/,
        }
  const test = (name: string, isOn: boolean, body: TestBody) => kitTest(`T-206 (${lang}): ${name}`, { timeoutMs: 240_000, options: { language: lang, newVersionNotice: false, autoUpdate: isOn } }, body)
  type Ui = Awaited<ReturnType<typeof paneOf>>
  const says = async (ui: Ui, text: string | RegExp) => !!(await ui.find({ type: 'Text', text }))
  const has = async (ui: Ui, key: string) => !!(await ui.find({ key }))
  const start = async ($: Parameters<TestBody>[0], on: On, given: Partial<World>) => {
    const clock = mock.clock(on, { now: NOW })
    const w = world(on, given)
    await $.session.start(START)
    const ui = await paneOf($)

    return { clock, w, ui }
  }
  const held = (checks: number, nextAt: number) => new Map<string, unknown>([['coreNotReady', { version: '1.2.0', checks, nextAt }]])
  /** Every time GitHub was asked for anything of the release. */
  const asked = (w: World) => w.fetched.length + w.curls.length + w.heads
  const checksOf = (w: World) => (w.store.get('coreNotReady') as { checks: number }).checks
  const NAMES = { tampered: 'a file that does not match', offline: 'offline', down: 'GitHub answering 500', blocked: 'the network refusing it' }

  for (const net of ['tampered', 'offline', 'down', 'blocked'] as const) {
    const wait = net === 'offline' || net === 'down' ? HOUR : 24 * HOUR
    test(`on, waiting and then ${NAMES[net]}: its own message and spacing, and it updates once that is over`, true, async ($, on) => {
      const { clock, w, ui } = await start($, on, { net: 'notOut' })
      await pass(clock, 6 * MINUTE)
      expect(await says(ui, words.waiting)).toBe(true)
      w.net = net
      await pass(clock, 12 * MINUTE)
      expect([await says(ui, words.waiting), await says(ui, words[net])]).toEqual([false, true])
      const count = asked(w)
      await pass(clock, 40 * MINUTE)
      expect(asked(w)).toBe(count)
      w.net = 'fine'
      await afterWait(w, clock, wait)
      expect([updates(w), await says(ui, words[net]), w.store.has('coreNotReady')]).toEqual([1, false, false])
      await ui.unmount()
    })

    test(`off, waiting and then ${NAMES[net === 'tampered' ? 'down' : net]}${net === 'tampered' ? ' (seen by another window as a file that does not match)' : ''}: that is said at once, and nothing more is asked by itself`, false, async ($, on) => {
      const { clock, w, ui } = await start($, on, { net: 'notOut', store: held(3, NOW + 10 * MINUTE) })
      await pass(clock, MINUTE)
      expect(await says(ui, words.waiting)).toBe(true)
      if (net === 'tampered') w.store.set('coreNotReady', { version: '1.2.0', checks: 3, nextAt: NOW + 10 * MINUTE, trouble: 'checksum' })
      else w.net = net
      await pass(clock, 11 * MINUTE)
      expect([await says(ui, words.waiting), await says(ui, words[net]), await has(ui, 'setup:retry')]).toEqual([false, true, true])
      const count = asked(w)
      await pass(clock, HOUR)
      expect(asked(w)).toBe(count)
      await ui.press({ key: 'setup:retry' })
      expect([await has(ui, 'setup:apply'), asked(w)]).toEqual([true, count])
      await ui.unmount()
    })
  }

  test('on, files missing again after being offline go on with the count, and it stops at 18', true, async ($, on) => {
    const { clock, w, ui } = await start($, on, { net: 'notOut', store: held(16, 0) })
    await pass(clock, MINUTE)
    expect(checksOf(w)).toBe(17)
    w.net = 'offline'
    await pass(clock, 11 * MINUTE)
    expect([checksOf(w), await says(ui, words.offline)]).toEqual([17, true])
    w.net = 'notOut'
    await afterWait(w, clock, HOUR)
    expect([checksOf(w), await says(ui, words.givenUp)]).toEqual([18, true])
    const count = asked(w)
    await pass(clock, 2 * HOUR)
    expect(asked(w)).toBe(count)
    await ui.unmount()
  })

  for (const after of ['notOut', 'fine'] as const) {
    test(`off, given up, then refused by the network: one press of Try again asks once (${after === 'fine' ? 'the files are there' : 'still not there'})`, false, async ($, on) => {
      const { clock, w, ui } = await start($, on, { net: 'blocked', store: held(18, 0) })
      await pass(clock, MINUTE)
      await ui.press({ key: 'setup:check' })
      expect([await says(ui, words.blocked), w.fetched.length]).toEqual([true, 1])
      w.net = after
      await ui.press({ key: 'setup:retry' })
      expect(w.fetched.length).toBe(2)
      expect([await says(ui, words.givenUp), await has(ui, 'setup:apply'), w.curls, w.runs]).toEqual([after === 'notOut', after === 'fine', [], []])
      await ui.unmount()
    })
  }

  test('Try again on a removal that found no files tries the removal again', false, async ($, on) => {
    const { clock, w, ui } = await start($, on, { net: 'notOut', files: new Map([[LOG, JSON.stringify(newerLog)]]) })
    await pass(clock, MINUTE)
    await ui.press({ key: 'setup:remove' })
    await ui.press({ key: 'setup:remove-yes' })
    await ui.press({ key: 'setup:retry' })
    expect([await says(ui, words.remove), w.fetched.length, w.runs]).toEqual([true, 2, []])
    w.net = 'fine'
    await ui.press({ key: 'setup:retry' })
    expect(w.runs.map(argv => argv[1])).toEqual(['uninstall'])
    expect(await says(ui, words.remove)).toBe(false)
    await ui.unmount()
  })
}
