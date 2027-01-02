// What autoupdate.test.ts and autoupdate.card.test.ts share: the stand-ins and their helpers (T-276).
import { expect, mock } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'
import type { On } from 'claude-code'

import { keyFile, projectKey } from '../hooks/sessions'
import { Sha256 } from '../hooks/sha256'

export const NOW = Date.parse('2026-10-17T12:00:00.000Z')
export const MINUTE = 60_000
export const HOUR = 60 * MINUTE
export const POLL = 30_000
export const PROJECT = 'C:\\Users\\dev\\Projects\\Acme Shop'
export const KEY = projectKey(PROJECT)
export const DIR = 'C:/home/.claude/project-pm'
export const LOG = 'C:/home/.project-pm/install-log.json'
export const CURL = 'C:\\Windows\\System32\\curl.exe'
export const OWN = 'C:/home/.claude/plugins/data/project-pm/core/auto-local_pm-project-pm-1.2.0.exe'
export const SUMS_URL = 'https://github.com/AudiChang-hub/claude-project-pm/releases/download/v1.2.0/SHA256SUMS'
export const PROGRAM = 'MZ acme demo program, not a real one'
export const START = { cwd: PROJECT, surface: 'desktop', isInteractive: true } as const
export const PANE_PROPS = { title: 'PM', isFocused: false, bodyColumns: 44, placement: 'dock', scroll: { offset: 0, bodyRows: 40 } }

export const olderLog = {
  version: '1.1.0',
  entries: [
    { kind: 'mcp', command: ['C:\\home\\.project-pm\\bin\\project-pm-1.1.0.exe', 'mcp'] },
    { kind: 'prepush', project: KEY, command: '"C:/home/.project-pm/bin/project-pm-1.1.0.exe"' },
  ],
}
export const newerLog = JSON.parse(JSON.stringify(olderLog).replaceAll('1.1.0', '1.2.0'))

export type Row = { sessionId: string; title: string; cwd: string; isArchived: boolean; isRunning: boolean; lastActivityAt: string }
export const row = (id: string, extra: Partial<Row> = {}): Row => ({ sessionId: id, title: 'Checkout page', cwd: PROJECT, isArchived: false, isRunning: false, lastActivityAt: new Date(NOW - HOUR).toISOString(), ...extra })
export const track = (id: string, extra: object = {}) => JSON.stringify({ id, title: id, cwd: PROJECT, plan: [], recap: null, ask: null, lastPrompt: '', lastAnswer: '', turnAt: NOW - HOUR, planAt: 0, ...extra })
export const norm = (path: string) => path.replace(/\\/g, '/').replace(/^.*\/\.claude\/project-pm/, DIR).replace(/^.+\/(?=[a-z]:\/)/i, '')
export const asBytes = (text: string) => new Uint8Array([...text].map(c => c.charCodeAt(0)))

export type Answer = { state: string; lines?: string[]; notes?: string[] } | null
/** What a test sets and reads: `answers` are what `project-pm update` says, in turn, the last one again and again. */
export type World = {
  files: Map<string, string>
  store: Map<string, unknown>
  /** The chats there are. One of `local_pm` says whether this chat is in a turn (inTurn); the app never lists it, as it is the one that asks (T-293). */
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

export const OWN_TRACK = `${DIR}/sessions/local_pm.json`
/** This chat in a turn that goes on for as long as `World.sessions` has it so, by its record alone: what an update waits for (T-257). */
export const inTurn = () => [row('local_pm', { isRunning: true })]
export const GOES_ON = NOW + 365 * 24 * HOUR
/** This chat's own record, with such a turn in it or taken out again; one the mod noted itself stays. */
export function ownTrack(w: World): string | undefined {
  const text = w.files.get(OWN_TRACK)
  const isOn = w.sessions.some(one => one.sessionId === 'local_pm' && one.isRunning)
  if (isOn) return JSON.stringify({ ...JSON.parse(text ?? track('local_pm')), turnStartedAt: GOES_ON })
  if (!text?.includes(String(GOES_ON))) return text
  const { turnStartedAt: _, ...rest } = JSON.parse(text)

  return JSON.stringify(rest)
}

export function world(on: On, given: Partial<World> = {}): World {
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
    if (e.tool === 'list_sessions') return w.isAppAway ? text('not connected', true) : text(JSON.stringify(w.sessions.filter(one => one.sessionId !== 'local_pm')))
    if (e.tool === 'list_events') return text('[assistant] Done.\n[result] done (success), 1 turns')

    return text('unknown', true)
  })

  return w
}

export type Clock = ReturnType<typeof mock.clock>
/** Lets `ms` go by, a poll at a time. */
export const pass = async (clock: Clock, ms: number) => {
  for (let gone = 0; gone < ms; gone += POLL) await clock.advance(POLL)
}
/** The next try is due in `ms`, as the record kept for every window has it: that time is over at once, without its thousands of polls. */
export const afterWait = async (w: World, clock: Clock, ms: number) => {
  const record = w.store.get(`autoUpdate:${KEY}`) as { nextAt: number; at: number }
  // Once given up on, no try writes it any more.
  if (record.nextAt) expect(record.nextAt - record.at).toBe(ms)
  w.store.set(`autoUpdate:${KEY}`, { ...record, nextAt: 0 })
  await pass(clock, 6 * MINUTE)
}
/** The board, on its settings page (T-179): the setup card, its updates and the switches are there. */
export const paneOf = async ($: Parameters<TestBody>[0]) => {
  const ui = await $.ui.mount({ plugin: 'project-pm', surface: 'desktop', component: 'Pane', requestId: 'project-pm', props: PANE_PROPS } as never)
  await ui.press({ key: 'tab:settings' })

  return ui
}
export const updates = (w: World) => w.runs.filter(argv => argv[1] === 'update').length
