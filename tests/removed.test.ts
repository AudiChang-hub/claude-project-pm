// After a person removes the setup of a project (T-167): nothing is downloaded before they press, no warning that the push
// check is gone, and the program Windows would not delete goes later. And where git takes its hooks from, asked through
// Claude Code, which runs git for a mod with core.hooksPath at the null device (as measured, Claude Code 2.1.354). The
// disk, GitHub, git and the core's program are stood in for from memory; the core's own part is core/test/install.spec.ts.
import { expect, mock, test as kitTest } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'
import type { On } from 'claude-code'

import { keyFile, projectKey } from '../hooks/sessions'
import { Sha256 } from '../hooks/sha256'

const NOW = Date.parse('2026-10-17T12:00:00.000Z')
const POLL = 30_000
const PROJECT = 'C:\\Users\\dev\\Projects\\Acme Shop'
const KEY = projectKey(PROJECT)
const DIR = 'C:/home/.claude/project-pm'
const LOG = 'C:/home/.project-pm/install-log.json'
const BIN = 'C:/home/.project-pm/bin'
const LEFT = 'project-pm-1.2.0.exe.old-0a1b2c3d'
const CURL = 'C:\\Windows\\System32\\curl.exe'
const CMD = 'C:\\Windows\\System32\\cmd.exe'
const PROGRAM = 'MZ acme demo program, not a real one'
const OURS = '#!/bin/sh\n# project-pm:start v1\n'
const OWN_HOOK = 'C:/Users/dev/Projects/Acme Shop/.git/hooks/pre-push'
const START = { cwd: PROJECT, surface: 'desktop', isInteractive: true } as const
const PANE_PROPS = { title: 'PM', isFocused: false, bodyColumns: 44, placement: 'dock', scroll: { offset: 0, bodyRows: 60 } }

const setUpLog = (file = OWN_HOOK.replace(/\//g, '\\')) =>
  JSON.stringify({
    version: '1.2.0',
    entries: [
      { kind: 'mcp', command: ['C:\\home\\.project-pm\\bin\\project-pm-1.2.0.exe', 'mcp'], at: NOW },
      { kind: 'prepush', project: KEY, file, command: '"C:/home/.project-pm/bin/project-pm-1.2.0.exe"', at: NOW },
    ],
  })
const NOTHING_SET_UP = JSON.stringify({ version: '1.2.0', entries: [] })
// On Linux a Windows path is not absolute, so the host puts the working folder before it: the drive starts the path.
// A path on a network drive may come back there with one slash.
const norm = (path: string) => path.replace(/\\/g, '/').replace(/^.+\/(?=[a-z]:(?:\/|$))/i, '').replace(/^\/+(?=nas\/)/, '//')
const asBytes = (text: string) => new Uint8Array([...text].map(c => c.charCodeAt(0)))

type World = {
  files: Map<string, string>
  store: Map<string, unknown>
  /** What each process was started with, and in which folder. */
  ran: { argv: string[]; cwd: string }[]
  /** The addresses the mod itself asked for. */
  fetched: string[]
  /** core.hooksPath as git's settings have it, scope and value in turn, before Claude Code's own. */
  hooksPath: [string, string][]
  /** What Claude Code gives git as the hooks folder: the null device, as git writes it on each system. */
  nullDevice: string
  /** A git from before 2.26: it knows neither `--path-format` (2.31), which rev-parse then prints as it is, nor `--show-scope` (T-174). */
  isOldGit: boolean
  /** The core's folder, where it is not in the person's own. */
  home?: string
  /** Notes of `uninstall --json`. */
  notes: string[]
  /** What uninstall leaves in the core's folder. */
  left: string[]
  /** Whether the program left there is still in use. */
  isInUse: boolean
  /** The drive this path begins with is not there: nothing below it can be read. */
  offline?: string
  /** This drive goes offline with the first thing cmd.exe is asked. */
  goesOffAt?: string
}

/**
 * What cmd.exe makes of the paths after `del /f /q`: Claude Code puts quotes round one with a space or a tab, and cmd.exe
 * cuts the others at each of these too (measured with the real one, over every character).
 */
const cutByCmd = (args: readonly string[]) => args.flatMap(one => (/[ \t]/.test(one) ? [one] : one.split(/[,;=\u0085\u00a0\u1680\u180e\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]+/)))

function world(on: On, given: Partial<World> = {}): World {
  const w: World = { files: new Map(), store: new Map(), ran: [], fetched: [], hooksPath: [], nullDevice: '//./NUL', isOldGit: false, notes: [], left: [], isInUse: true, ...given }
  const { files, store } = w
  files.set(`${DIR}/projects/${keyFile(KEY)}.json`, JSON.stringify({ key: KEY, name: 'Acme Shop', path: PROJECT, pmId: 'local_pm', isDismissed: false, ledger: [], nextId: 1 }))
  files.set('C:/Windows/System32/curl.exe', 'MZ')
  mock.env(on, { USERPROFILE: 'C:\\home', SystemRoot: 'C:\\Windows', ...(w.home ? { PROJECT_PM_HOME: w.home } : {}) })
  on('session.start', ($, e) => ({ cwd: e.cwd }))
  on('session.cwd', () => ({ value: PROJECT }))
  on('session.id', () => ({ value: 'transcript-local_pm' }))
  on('session.info', () => ({ value: { platform: 'windows' as const, isHosted: false, transcriptPath: '' } }))
  on('process.hookEnv', () => ({ value: { CLAUDE_PLUGIN_DATA: 'C:\\home\\.claude\\plugins\\data\\project-pm' } }))
  on('command.register', ($, e) => ({ value: { command: e.name } }))
  on('tool.register', ($, e) => ({ value: { tool: `mcp__project-pm__${e.name}` } }))
  on('tool.list', () => ({ value: [] }))
  on('ui.log', () => ({ value: undefined }))
  on('ui.toast', () => ({ value: undefined }))
  let isPane = false
  on('ui.open', () => {
    isPane = true

    return { value: { isPlaced: true } }
  })
  on('ui.panes', () => ({ value: isPane ? [{ id: 'project-pm', title: 'PM', isShown: true, isFocused: false, isPlaced: true }] : [] }))
  on('store.get', ($, e) => ({ value: store.get(e.key) }))
  on('store.set', ($, e) => {
    store.set(e.key, JSON.parse(JSON.stringify(e.value)))

    return { value: undefined }
  })
  on('store.delete', ($, e) => {
    store.delete(e.key)

    return { value: undefined }
  })
  const textOf = (path: string) => {
    const text = files.get(norm(path))
    if (text === undefined) throw new Error(`ENOENT ${path}`)

    return text
  }
  const isOff = (path: string) => !!w.offline && `${norm(path)}/`.toLowerCase().startsWith(w.offline.toLowerCase())
  on('fs.exists', ($, e) => ({ value: !isOff(e.path) && (files.has(norm(e.path)) || [...files.keys()].some(k => k.startsWith(`${norm(e.path).replace(/\/+$/, '')}/`))) }))
  on('fs.read', ($, e) => {
    if (/\.claude-plugin\/plugin\.json$/.test(e.path.replace(/\\/g, '/'))) return { value: '{"name":"project-pm","version":"1.2.0"}' }
    const text = textOf(e.path)
    const { as, offset = 0, length = text.length } = e as { as?: string; offset?: number; length?: number }

    return { value: (as === 'bytes' ? { base64: btoa(text.slice(offset, offset + length)) } : text) as string }
  })
  on('fs.write', ($, e) => {
    files.set(norm(e.path), e.text)

    return { value: undefined }
  })
  on('fs.stat', ($, e) => {
    const text = textOf(e.path)

    return { value: { kind: 'file' as const, size: text.length, mtimeMs: text.length, isLink: false } }
  })
  on('fs.list', ($, e) => {
    const dir = `${norm(e.path)}/`
    if (isOff(e.path) || (dir.includes('/.project-pm/') && ![...files.keys()].some(k => k.startsWith(dir)))) return { deny: `ENOENT ${e.path}` } as never
    const names = new Map([...files.keys()].filter(k => k.startsWith(dir)).map(k => [k.slice(dir.length).split('/')[0]!, k.slice(dir.length).includes('/')]))

    return { value: [...names].map(([name, isFolder]) => ({ name, kind: isFolder ? ('directory' as const) : ('file' as const), size: 1, mtimeMs: 1, isLink: false })) } as never
  })
  on('http.fetch', ($, e) => {
    w.fetched.push(e.url)
    const text = e.url.endsWith('/SHA256SUMS') ? `${new Sha256().update(asBytes(PROGRAM)).hex()}  project-pm-windows-x64.exe\n` : ''

    return { value: { status: text ? 200 : 404, ok: !!text, headers: {}, text } }
  })
  const oldGit = (args: readonly string[]): [number, string] => {
    if (args[0] === 'config') {
      if (args.includes('--show-scope')) return [129, '']
      const from = { local: 'file:.git/config', global: 'file:C:/Users/dev/.gitconfig', command: 'command line:' } as Record<string, string>

      return args.includes('--show-origin') && args.at(-1) === 'core.hooksPath' ? [0, [...w.hooksPath, ['command', w.nullDevice]].map(([scope, value]) => `${from[scope!]}\0${value}\0`).join('')] : [1, '']
    }
    const said = args.includes('--git-path') ? w.nullDevice : args.includes('--git-common-dir') || args.includes('--git-dir') ? '.git' : args.includes('--show-toplevel') ? 'C:/Users/dev/Projects/Acme Shop' : null
    if (said === null) return [1, '']

    return [0, [...args.filter(one => one.startsWith('--path-format')), said, ''].join('\n')]
  }
  const git = (args: readonly string[]): [number, string] => {
    if (w.isOldGit) return oldGit(args)
    if (args.includes('--git-path')) return [0, `${w.nullDevice}\n`]
    if (args[0] === 'config' && args.at(-1) === 'core.hooksPath') return [0, [...w.hooksPath, ['command', w.nullDevice]].flat().map(one => `${one}\0`).join('')]
    if (args.includes('--git-common-dir')) return [0, 'C:/Users/dev/Projects/Acme Shop/.git\n']
    if (args.includes('--show-toplevel')) return [0, 'C:/Users/dev/Projects/Acme Shop\n']
    if (args.includes('--git-dir')) return [0, '.git\n']

    return [1, '']
  }
  on('process.run', ($, e) => {
    const { argv } = e
    const cwd = norm(e.init?.cwd ?? '')
    const answer = (exitCode: number, stdout = '') => ({ value: { exitCode, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } })
    if (argv[0] === 'git') return answer(...git(argv.slice(1)))
    // The reading of the battery (T-159) is none of this.
    if (/powershell\.exe$/i.test(argv[0]!)) return answer(1)
    w.ran.push({ argv: [...argv], cwd })
    if (argv[0] === CURL) {
      files.set(norm(argv[argv.indexOf('--output') + 1]!), PROGRAM)

      return answer(0, '200 ')
    }
    if (argv[0] === CMD) {
      w.offline ??= w.goesOffAt
      if (argv[3] === 'del' && !w.isInUse)
        for (const name of cutByCmd(argv.slice(6))) {
          const path = name.startsWith('\\\\') ? norm(name) : `${cwd}/${name}`
          files.delete(path)
          // Of a folder it deletes the files in it.
          for (const file of [...files.keys()]) if (file.startsWith(`${path}/`) && !file.slice(path.length + 1).includes('/')) files.delete(file)
        }

      return answer(0)
    }
    if (!/project-pm-1\.2\.0\.exe$/.test(argv[0]!)) throw new Error(`${argv[0]}: command not found`)
    if (argv[1] === 'uninstall') {
      files.set(LOG, NOTHING_SET_UP)
      files.delete(OWN_HOOK)
      for (const name of w.left) files.set(`${BIN}/${name}`, PROGRAM)

      return answer(0, JSON.stringify({ undone: 6, notes: w.notes, failed: [] }))
    }
    if (argv.includes('--yes')) files.set(LOG, setUpLog())

    return answer(0, JSON.stringify({ changes: ['• Create SKILL.md'], notes: [], asks: [], applied: 6, failed: [] }))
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

const pass = async (clock: ReturnType<typeof mock.clock>, polls: number) => {
  for (let i = 0; i < polls; i++) await clock.advance(POLL)
}
/** The board, on its settings page (T-179): the setup card, its updates and the switches are there. */
const paneOf = async ($: Parameters<TestBody>[0]) => {
  const ui = await $.ui.mount({ plugin: 'project-pm', surface: 'desktop', component: 'Pane', requestId: 'project-pm', props: PANE_PROPS } as never)
  await ui.press({ key: 'tab:settings' })

  return ui
}
type Ui = Awaited<ReturnType<typeof paneOf>>
const verbs = (w: World) => w.ran.map(({ argv }) => (argv[0] === CURL ? 'curl' : argv[0] === CMD ? argv.slice(3).join(' ') : argv.slice(1).join(' ')))

/** The core's folder at `home`, with the program that was left in it and the mark that says so. */
const leftAt = (home: string, more: [string, string][] = []) => ({
  home,
  files: new Map([[`${home}/install-log.json`, NOTHING_SET_UP], [`${home}/bin/${LEFT}`, PROGRAM], ...more] as [string, string][]),
  store: new Map<string, unknown>([[`wasSetUp:${KEY}`, true], ['programLeft', true]]),
  isInUse: false,
})

// cmd.exe cuts a path at the first of these, and nothing puts quotes round it: the first half may be a folder of the
// person's. The others it may read in its own way. Nothing is run for either; the file stays, and the mark (T-174).
const CUTS = [',', ';', '=', ...[0x85, 0xa0, 0x1680, 0x180e, 0x2000, 0x2003, 0x200a, 0x2028, 0x2029, 0x202f, 0x205f, 0x3000].map(code => String.fromCodePoint(code)), ' (old) \u3000']
const UNSURE = ['(', ')', "'", '`', '!', '^', '%', '@', '~', '{', '\t', '\u0001', '\u200b', '\ufeff', '\uffe5']
for (const one of [...CUTS, ...UNSURE])
  kitTest(`T-174: on a network path with ${[...one].map(c => `U+${c.codePointAt(0)!.toString(16).padStart(4, '0')}`).join(' ')} in it cmd.exe is not run, and the files of a folder beside it stay`, { timeoutMs: 60_000 }, async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    const home = `//nas/share/acme${one}shop/.project-pm`
    const beside = '//nas/share/acme/plans.txt'
    const w = world(on, leftAt(home, [[beside, 'Acme plans']]))
    await $.session.start(START)
    await pass(clock, 3)
    expect([w.ran, w.files.has(beside), w.files.has(`${home}/bin/${LEFT}`), w.store.get('programLeft')]).toEqual([[], true, true, true])
  })

for (const lang of ['zh-TW', 'en'] as const) {
  const isEn = lang === 'en'
  const test = (name: string, body: TestBody) => kitTest(`T-167 (${lang}): ${name}`, { timeoutMs: 60_000, options: { language: lang, autoUpdate: false } }, body)
  const says = async (ui: Ui, text: RegExp) => !!(await ui.find({ type: 'Text', text }))
  const WARNING = isEn ? /\[push check/ : /\[push 的檢查/
  const missingIn = (folder: string) => (isEn ? `The folder git takes its hooks from now (${folder}) has no` : `git 現在用的 hook 資料夾（${folder}）裡沒有`)
  // It is one of the things that need the person, on the board's first page (T-179).
  const warning = async (ui: Ui) => {
    await ui.press({ key: 'tab:work' })
    const said = String((await ui.find({ type: 'Text', text: WARNING }))?.text ?? '')
    await ui.press({ key: 'tab:settings' })

    return said
  }
  const AGAIN = isEn ? /^Project PM isn’t set up for this project yet, or its setup was removed\./ : /^這個專案還沒設定 Project PM，或設定已經移除。/
  const FETCHING = /100 MB\)?…|100 MB，使用|100 MB, using/
  const remove = async (ui: Ui) => {
    await ui.press({ key: 'setup:remove' })
    await ui.press({ key: 'setup:remove-yes' })
  }

  for (const [what, hooksPath, hook] of [
    ['its own folder', [], OWN_HOOK],
    ['a folder of the project', [['local', '.husky']], 'C:/Users/dev/Projects/Acme Shop/.husky/pre-push'],
    ['a folder beside the project, over the one for every project', [['global', 'C:/Users/dev/hooks'], ['local', '../acme-hooks']], 'C:/Users/dev/Projects/acme-hooks/pre-push'],
    ['a folder for every project', [['global', 'C:\\Users\\dev\\hooks']], 'C:/Users/dev/hooks/pre-push'],
    // As git for Windows takes it: from the top of the drive the project is on (T-174).
    ['a folder without its drive', [['global', '/c/hooks']], 'C:/c/hooks/pre-push'],
  ] as [string, [string, string][], string][]) for (const isOldGit of [false, true]) {
    test(`${isOldGit ? 'with a git before 2.26, ' : ''}set up, with the hook where git takes it from, ${what}: no warning, though Claude Code runs git with its hooks off; without the hook there is one, which names that folder`, async ($, on) => {
      const clock = mock.clock(on, { now: NOW })
      const w = world(on, { files: new Map([[LOG, setUpLog(hook.replace(/\//g, '\\'))], [hook, OURS]]), hooksPath, isOldGit })
      await $.session.start(START)
      const ui = await paneOf($)
      await pass(clock, 3)
      expect(await warning(ui)).toBe('')
      w.files.delete(hook)
      await pass(clock, 11)
      expect(await warning(ui)).toContain(missingIn(hook.slice(0, -'/pre-push'.length).replace(/\//g, '\\')))
      await ui.unmount()
    })
  }

  test('off Windows it is the same with /dev/null; and where the person\'s own settings turn git\'s hooks off, that is said', async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    const w = world(on, { files: new Map([[LOG, setUpLog()], [OWN_HOOK, OURS]]), nullDevice: '/dev/null' })
    await $.session.start(START)
    const ui = await paneOf($)
    await pass(clock, 3)
    expect(await warning(ui)).toBe('')
    w.hooksPath = [['global', '/dev/null']]
    await pass(clock, 11)
    expect(await warning(ui)).toContain(missingIn('/dev/null'))
    await ui.unmount()
  })

  test('after Remove setup nothing is got ready or downloaded, now or in a later session, and no push check is missed; Set up lists the changes, and sets it up again', async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    // Set up from a terminal: the mod has no program of its own yet.
    const w = world(on, { files: new Map([[LOG, setUpLog()], [`${BIN}/project-pm-1.2.0.exe`, PROGRAM]]) })
    await $.session.start(START)
    const ui = await paneOf($)
    await pass(clock, 3)
    // The hook is gone: said as long as it is set up.
    expect(await warning(ui)).toContain(missingIn(OWN_HOOK.slice(0, -'/pre-push'.length).replace(/\//g, '\\')))
    w.files.delete(`${BIN}/project-pm-1.2.0.exe`)
    w.files.set('C:/home/.claude/plugins/data/project-pm/core/project-pm-1.2.0.exe', '')
    const before = verbs(w).length
    await remove(ui)
    // Getting the program to remove it with is the press's own doing; what comes after it is not.
    expect(verbs(w).slice(before)).toEqual(['curl', 'uninstall --yes --json'])
    expect([await warning(ui), await says(ui, isEn ? /^Setup removed: / : /^已移除設定，/), await says(ui, AGAIN), await says(ui, FETCHING)]).toEqual(['', true, true, false])
    // Whatever was downloaded is gone too, so that getting ready would mean a download.
    w.files.delete('C:/home/.claude/plugins/data/project-pm/core/project-pm-1.2.0.exe')
    await pass(clock, 25)
    expect(verbs(w).slice(before)).toEqual(['curl', 'uninstall --yes --json'])
    expect([await warning(ui), await says(ui, AGAIN)]).toEqual(['', true])

    await ui.press({ key: 'setup:apply' })
    expect(verbs(w).slice(before + 2)).toEqual(['curl', 'init --json'])
    expect(await says(ui, /SKILL\.md$/)).toBe(true)
    await ui.press({ key: 'setup:apply' })
    expect(verbs(w).slice(before + 4)).toEqual(['init --json', 'init --yes --json'])
    expect(!!(await ui.find({ key: 'setup:remove' }))).toBe(true)
    await ui.unmount()
  })

  for (const isRemoved of [true, false]) {
    test(`a new session ${isRemoved ? 'of a project whose setup was removed gets nothing ready before a press' : 'of a project that was never set up gets the program ready, and lists the changes'}`, async ($, on) => {
      const clock = mock.clock(on, { now: NOW })
      const w = world(on, { files: new Map([[LOG, NOTHING_SET_UP]]), store: new Map(isRemoved ? [[`wasSetUp:${KEY}`, true]] : []) })
      await $.session.start(START)
      const ui = await paneOf($)
      await pass(clock, 5)
      expect([verbs(w), await says(ui, AGAIN), await says(ui, /SKILL\.md$/)]).toEqual(isRemoved ? [[], true, false] : [['curl', 'init --json'], false, true])
      await ui.unmount()
    })
  }

  for (const [what, held] of [
    ['the card said so before the mod was loaded anew', { phase: 'set', project: KEY, changes: [], notes: [], error: null, failed: [], version: '1.2.0' }],
    ['the card listed what Set up would change, and it was set up in a terminal', null],
  ] as const) {
    test(`automatic updates off, nothing kept of it yet, and the setup removed in a terminal: a new session gets nothing ready before a press (${what})`, async ($, on) => {
      const clock = mock.clock(on, { now: NOW })
      /** The card as this copy of the mod finds it, until it writes one of its own. */
      let found: object | null = held
      on('state.get', { plugin: 'project-pm', key: 'setup' }, async ($, e, next) => {
        const got = (await next(e)) as { value: object }

        return (found ? { ...got, value: { ...got.value, value: found } } : got) as never
      })
      on('state.set', { plugin: 'project-pm', key: 'setup' }, ($, e, next) => {
        found = null

        return next(e)
      })
      const w = world(on, { files: new Map(held ? [[LOG, setUpLog()], [OWN_HOOK, OURS]] : [[LOG, NOTHING_SET_UP]]) })
      await $.session.start(START)
      const ui = await paneOf($)
      await pass(clock, 3)
      if (!held) {
        // Never set up: the program is got, and what it would change is listed, as before.
        expect([verbs(w), await says(ui, /SKILL\.md$/)]).toEqual([['curl', 'init --json'], true])
        w.files.set(LOG, setUpLog())
        w.files.set(OWN_HOOK, OURS)
      }
      await pass(clock, 2)
      w.files.set(LOG, NOTHING_SET_UP)
      w.files.delete(OWN_HOOK)
      // Whatever was downloaded is gone too, so that getting ready would mean a download.
      w.files.delete('C:/home/.claude/plugins/data/project-pm/core/project-pm-1.2.0.exe')
      await pass(clock, 1)
      const before = [w.ran.length, w.fetched.length]
      // A new session: its card is not known yet, and only the store and the disk are as they were.
      found = { phase: 'unknown', project: '', changes: [], notes: [], error: null, failed: [] }
      await pass(clock, 25)
      expect([verbs(w).slice(before[0]), w.fetched.slice(before[1]), await says(ui, AGAIN)]).toEqual([[], [], true])
      await ui.unmount()
    })
  }

  test('a program still in use as setup is removed: the card says that setup was removed and what becomes of the file, with nothing to try again', async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    const w = world(on, { files: new Map([[LOG, setUpLog()], [OWN_HOOK, OURS], [`${BIN}/project-pm-1.2.0.exe`, PROGRAM]]), notes: ['Acme: still in use'], left: [LEFT] })
    await $.session.start(START)
    const ui = await paneOf($)
    await pass(clock, 2)
    await remove(ui)
    const said = String((await ui.find({ type: 'Text', text: isEn ? /^Setup removed\. / : /^已移除設定。/ }))?.text ?? '')
    expect(said).toContain('Acme: still in use\n')
    expect(said).toContain(isEn ? 'You can leave the program file in C:\\home\\.project-pm\\bin alone: when a session is started later, Project PM tries again to delete it.' : '留在 C:\\home\\.project-pm\\bin 的程式檔可以不用管：之後開新的 Session 時，Project PM 會再試著刪除。')
    expect([await ui.find({ key: 'setup:retry' }), await says(ui, AGAIN), w.store.get('programLeft')]).toEqual([undefined, true, true])
    await ui.unmount()
  })

  for (const isInUse of [true, false]) {
    test(`the next session deletes the program that was left${isInUse ? ', and leaves that to a later one while it is still in use' : ' and its empty folder, once'}`, async ($, on) => {
      const clock = mock.clock(on, { now: NOW })
      const w = world(on, { files: new Map([[LOG, NOTHING_SET_UP], [`${BIN}/${LEFT}`, PROGRAM]]), store: new Map<string, unknown>([[`wasSetUp:${KEY}`, true], ['programLeft', true]]), isInUse })
      await $.session.start(START)
      await pass(clock, 3)
      const del = { argv: [CMD, '/d', '/c', 'del', '/f', '/q', LEFT], cwd: BIN }
      expect(w.ran).toEqual(isInUse ? [del] : [del, { argv: [CMD, '/d', '/c', 'rmdir', 'bin'], cwd: 'C:/home/.project-pm' }])
      expect([w.files.has(`${BIN}/${LEFT}`), w.store.get('programLeft')]).toEqual(isInUse ? [true, true] : [false, undefined])
    })
  }

  for (const isInUse of [true, false])
    test(`T-174: on a network path, where cmd.exe cannot be started in a folder, the program that was left is deleted by its full path${isInUse ? ', and stays for a later session while it is in use' : ', and its empty folder too'}`, async ($, on) => {
      const clock = mock.clock(on, { now: NOW })
      const home = '//nas/acme share/.project-pm'
      const w = world(on, { home: home.replace(/\//g, '\\'), files: new Map([[`${home}/install-log.json`, NOTHING_SET_UP], [`${home}/bin/${LEFT}`, PROGRAM]]), store: new Map<string, unknown>([[`wasSetUp:${KEY}`, true], ['programLeft', true]]), isInUse })
      await $.session.start(START)
      await pass(clock, 3)
      const del = { argv: [CMD, '/d', '/c', 'del', '/f', '/q', `\\\\nas\\acme share\\.project-pm\\bin\\${LEFT}`], cwd: 'C:/Windows' }
      expect(w.ran).toEqual(isInUse ? [del] : [del, { argv: [CMD, '/d', '/c', 'rmdir', '\\\\nas\\acme share\\.project-pm\\bin'], cwd: 'C:/Windows' }])
      expect([w.files.has(`${home}/bin/${LEFT}`), w.store.get('programLeft')]).toEqual(isInUse ? [true, true] : [false, undefined])
    })

  test('T-174: on a network path with a character that cmd.exe reads as its own, nothing is run', async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    const home = '//nas/acme&co/.project-pm'
    const w = world(on, { home, files: new Map([[`${home}/install-log.json`, NOTHING_SET_UP], [`${home}/bin/${LEFT}`, PROGRAM]]), store: new Map<string, unknown>([[`wasSetUp:${KEY}`, true], ['programLeft', true]]), isInUse: false })
    await $.session.start(START)
    await pass(clock, 3)
    expect([w.ran, w.store.get('programLeft')]).toEqual([[], true])
  })

  for (const home of ['//nas/共用資料/壓克力 商店/.project-pm', '//nas/share$/Zoë_ёж-𠮷2/.project-pm', '//nas/ショップ/.project-pm'])
    test(`T-174: a network path in any script is cleared as ever: ${home}`, async ($, on) => {
      const clock = mock.clock(on, { now: NOW })
      const w = world(on, leftAt(home))
      await $.session.start(START)
      await pass(clock, 3)
      expect(verbs(w)).toEqual([`del /f /q ${home.replace(/\//g, '\\')}\\bin\\${LEFT}`, `rmdir ${home.replace(/\//g, '\\')}\\bin`])
      expect(w.store.get('programLeft')).toBe(undefined)
    })

  for (const [home, drive] of [['//nas/acme/.project-pm', '//nas/'], ['Z:/acme/.project-pm', 'Z:/']] as const)
    test(`T-174: a drive that is not there as a session starts (${drive}): the mark stays, and the next start tries again`, async ($, on) => {
      const clock = mock.clock(on, { now: NOW })
      const w = world(on, { ...leftAt(home), offline: drive })
      await $.session.start(START)
      await pass(clock, 3)
      // The mark is what the next start goes by (above).
      expect([w.ran, w.files.has(`${home}/bin/${LEFT}`), w.store.get('programLeft')]).toEqual([[], true, true])
    })

  test('T-174: the drive goes as the program is deleted: whether it went is not known, and the next start looks again', async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    const w = world(on, { ...leftAt('//nas/acme/.project-pm'), goesOffAt: '//nas/' })
    await $.session.start(START)
    await pass(clock, 3)
    expect([verbs(w).length, w.store.get('programLeft')]).toEqual([1, true])
  })

  for (const [what, home, files] of [
    ['the folder is empty or gone', '//nas/acme/.project-pm', [['//nas/acme/.project-pm/install-log.json', NOTHING_SET_UP]]],
    ['the core folder is gone from a drive that is there', '//nas/acme/.project-pm', [['//nas/acme/plans.txt', 'Acme plans']]],
    ['the core folder is gone from this computer', 'C:/home/.project-pm', []],
  ] as [string, string, [string, string][]][])
    test(`T-174: ${what}: nothing is left to do, and no later start looks again`, async ($, on) => {
      const clock = mock.clock(on, { now: NOW })
      const w = world(on, { ...leftAt(home), files: new Map(files) })
      await $.session.start(START)
      await pass(clock, 3)
      expect([w.ran, w.store.get('programLeft')]).toEqual([[], undefined])
    })

  test('only a program moved aside is ever deleted, and nothing without a removal that left one', async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    const others = ['project-pm-1.2.0.exe', 'acme.exe.old-0a1b2c3d', `${LEFT} & acme.exe`]
    const w = world(on, { files: new Map([[LOG, NOTHING_SET_UP], ...[LEFT, ...others].map((name): [string, string] => [`${BIN}/${name}`, PROGRAM])]), store: new Map<string, unknown>([[`wasSetUp:${KEY}`, true], ['programLeft', true]]), isInUse: false })
    await $.session.start(START)
    await pass(clock, 3)
    expect(verbs(w)).toEqual([`del /f /q ${LEFT}`])
    expect(others.every(name => w.files.has(`${BIN}/${name}`))).toBe(true)
  })
}
