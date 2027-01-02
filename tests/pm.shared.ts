// What the pm*.test.ts files share: the made-up project, its stand-ins and their helpers (moved out of pm.test.ts, T-276).
import { mock, test as kitTest } from 'claude-code/testing'
import type { TestBody, TestOptions } from 'claude-code/testing'
import type { On } from 'claude-code'

import { keyFile, projectKey } from '../hooks/sessions'
import { t } from '../hooks/messages'

export const NOW = Date.parse('2026-10-17T12:00:00.000Z')
/** The tests that read the mod's words read them in Traditional Chinese, whatever the machine's language. */
export const ZH = { options: { language: 'zh-TW' } } as const

/**
 * How long a test here may run unless it says otherwise (T-89): 15 s, not the kit's 5 s. Not a hang: the engine
 * loads the whole hooks module again for each test (about 0.25 s on a quiet machine, up to 2.3 s on a busy one),
 * and a PM polls every 30 s, so a test that moves the clock half an hour runs some fifty full rounds. Both are CPU
 * work that a machine running other checks beside these slows down several times over.
 */
export const TEST_MS = 15_000
export const test = (name: string, ...rest: readonly [TestBody] | readonly [TestOptions, TestBody]) =>
  rest.length === 1 ? kitTest(name, { timeoutMs: TEST_MS }, rest[0]) : kitTest(name, { timeoutMs: TEST_MS, ...rest[0] }, rest[1])
export const PROJECT = 'C:\\Users\\dev\\Projects\\Acme 商店後台'
export const DIR = 'C:/home/.claude/project-pm'
export const PROJECT_FILE = `${DIR}/projects/${keyFile(projectKey(PROJECT))}.json`

export const SESSIONS = [
  { sessionId: 'local_open', title: '商品列表頁', cwd: PROJECT, isArchived: false, isRunning: false, lastActivityAt: '2026-10-17T11:50:00.000Z' },
  { sessionId: 'local_ask', title: '移除舊版優惠欄位', cwd: `${PROJECT}\\.claude\\worktrees\\x`, isArchived: false, isRunning: false, lastActivityAt: '2026-10-17T11:40:00.000Z' },
  { sessionId: 'local_run', title: '金流對帳', cwd: PROJECT, isArchived: false, isRunning: true, lastActivityAt: '2026-10-17T11:59:00.000Z' },
  { sessionId: 'local_other', title: '別的專案', cwd: 'C:\\Users\\dev\\Projects\\Weather app', isArchived: false, isRunning: false, lastActivityAt: '2026-10-17T10:00:00.000Z' },
]

export const track = (id: string, extra: object) => ({
  id,
  title: id,
  cwd: PROJECT,
  plan: [],
  recap: null,
  ask: null,
  lastPrompt: '',
  lastAnswer: '',
  turnAt: NOW - 600000,
  planAt: NOW - 600000,
  ...extra,
})

export type Files = Map<string, string>
export type Pane = { id: string; title: string; isShown: boolean; isFocused: boolean; isPlaced: boolean }
/** What the mod asked of the disk and the app: files read and written, the app's tools called; `isAppAway` while a resumed session has no app tools yet. */
export type Counts = { reads: number; calls: string[]; writes?: string[]; isAppAway?: boolean; isSelfListed?: boolean; env?: Record<string, string>; liveEnv?: Record<string, string>; core?: (tool: string, args: Record<string, unknown>) => { text: string; isError: boolean }; sessions?: typeof SESSIONS; read?: (e: { path: string; as?: string; offset?: number; length?: number }) => unknown }

/** The test host spells paths its own way: compare them by what follows the data folder. */
// On Linux a Windows path is not absolute, so the host puts the working folder before it: the drive starts the path.
export const norm = (path: string) => path.replace(/\\/g, '/').replace(/^.*\/\.claude\/project-pm/, DIR).replace(/^.+\/(?=[a-z]:\/)/i, '')

/** What a host command answers: null for a command that is not there (no gh, no repository). */
export type Host = (argv: readonly string[], cwd: string | undefined) => { exitCode: number; stdout: string } | null

/**
 * The desktop app, the disk and the host's commands, from memory: `self` is this session's id. Its list of sessions never
 * holds the one that asks for it, as the app's does not: whatever a test lists, `self` is left out. Only
 * tests of what still looks for its own chat there, which T-298 is to mend, ask for it (`isSelfListed`); no other may.
 */
export function world(on: On, self: string, files: Files, archived: string[] = [], host: Host = () => null, tools: string[] = [], panes: Pane[] = [], counts: Counts = { reads: 0, calls: [] }) {
  let list = (counts.sessions ?? SESSIONS).filter(one => counts.isSelfListed || one.sessionId !== self)
  on('process.run', ($, e) => {
    const out = host(e.argv, e.init?.cwd)
    if (!out) throw new Error(`${e.argv[0]}: command not found`)

    return { value: { ...out, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  // `liveEnv`: read at each call, for a test that changes a variable while it runs.
  if (counts.liveEnv) on('env.get', (_$, e) => ({ value: ({ USERPROFILE: 'C:\\home', ...counts.liveEnv } as Record<string, string>)[e.name] }))
  else mock.env(on, { USERPROFILE: 'C:\\home', ...counts.env })
  on('session.start', ($, e) => ({ cwd: e.cwd }))
  on('session.cwd', () => ({ value: PROJECT }))
  on('session.id', () => ({ value: `transcript-${self}` }))
  on('command.register', ($, e) => ({ value: { command: e.name } }))
  // `tools` holds what the engine has registered now: a test empties it where the engine drops them.
  on('tool.register', ($, e) => {
    tools.push(e.name)

    return { value: { tool: `mcp__project-pm__${e.name}` } }
  })
  on('tool.list', () => ({ value: tools.map(name => ({ name: `mcp__project-pm__${name}`, description: name, mcp: true })) }))
  // The engine's panes: a test empties `panes` where the engine drops them (a new process, an unload).
  on('ui.open', ($, e) => {
    const open = panes.find(pane => pane.id === e.id)
    if (open) open.isPlaced = true
    else panes.push({ id: e.id, title: e.title ?? e.id, isShown: true, isFocused: false, isPlaced: true })

    return { value: { isPlaced: true } }
  })
  on('ui.panes', () => ({ value: [...panes] }))
  on('ui.close', ($, e) => {
    const at = panes.findIndex(pane => pane.id === e.id)
    if (at >= 0) panes.splice(at, 1)

    return { value: undefined }
  })
  on('fs.exists', ($, e) => ({ value: files.has(norm(e.path)) || [...files.keys()].some(k => k.startsWith(`${norm(e.path)}/`)) }))
  on('fs.read', ($, e) => {
    // A test's own answer first (a file's bytes, the mod's manifest): undefined leaves it to the files.
    const own = counts.read?.(e)
    if (own !== undefined) return { value: own as string }
    counts.reads += 1
    const text = files.get(norm(e.path))
    if (text === undefined) throw new Error(`ENOENT ${e.path}`)

    return { value: text }
  })
  on('fs.write', ($, e) => {
    counts.writes?.push(norm(e.path))
    files.set(norm(e.path), e.text)

    return { value: undefined }
  })
  on('fs.list', ($, e) => {
    const dir = norm(e.path)

    return {
      value: [...files.keys()]
        .filter(k => k.startsWith(`${dir}/`) && !k.slice(dir.length + 1).includes('/'))
        .map(k => ({ name: k.slice(dir.length + 1), kind: 'file' as const, size: 1, mtimeMs: files.get(k)!.length, isLink: false })),
    }
  })
  on('mcp.call', ($, e) => {
    // The core's own MCP server (E2): there only when a test stands one in.
    if (e.server === 'project-pm') {
      const answer = counts.core?.(e.tool, e.args ?? {}) ?? { text: 'not connected', isError: true }

      return { value: { content: [{ type: 'text' as const, text: answer.text }], isError: answer.isError } }
    }
    counts.calls.push(e.tool)
    if (counts.isAppAway) return { value: { content: [{ type: 'text' as const, text: 'not connected' }], isError: true } }
    const text = (t: string) => ({ value: { content: [{ type: 'text' as const, text: t }], isError: false } })
    if (e.tool === 'get_session') return text(JSON.stringify({ sessionId: self, title: '我', cwd: PROJECT }))
    if (e.tool === 'list_sessions') return text(JSON.stringify(list))
    if (e.tool === 'list_events') return text('[assistant] 已修好。\n[result] done (success), 1 turns')
    if (e.tool === 'archive_session') {
      archived.push(String(e.args?.session_id))
      list = list.filter(s => s.sessionId !== e.args?.session_id)

      return text('Archived.')
    }

    return { value: { content: [{ type: 'text' as const, text: 'unknown' }], isError: true } }
  })
}

export const START = { cwd: PROJECT, surface: 'desktop', isInteractive: true } as const
/** The band above the prompt as the desktop app asks for it, in a conversation column of 118 cells (T-88). */
export const BAND_PROPS = { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 12, bodyColumns: 118, scroll: { offset: 0, bodyRows: 11 } }

export type Mounted = Awaited<ReturnType<Parameters<TestBody>[0]['ui']['mount']>>
export const textsOf = async (ui: Mounted) => (await ui.findAll({ type: 'Text' })).map(one => String(one.text ?? ''))
/** Every key drawn, in order. */
export const keysOf = (one: unknown): string[] => {
  if (Array.isArray(one)) return one.flatMap(keysOf)
  if (!one || typeof one !== 'object') return []
  const { props, children } = one as { props?: { key?: unknown }; children?: unknown }

  return [...(typeof props?.key === 'string' ? [props.key] : []), ...keysOf(children)]
}
/**
 * All that the board says (T-179), which was one long page before: the texts of its three pages with the folded lists
 * open and each row opened in turn; and what each work item's row says once open. It is left on its first page, closed.
 */
export async function wholeBoard(ui: Mounted): Promise<{ texts: string[]; all: string; rows: string[] }> {
  const texts: string[] = []
  const rows: string[] = []
  for (const tab of ['settings', 'usage', 'work']) {
    await ui.press({ key: `tab:${tab}` })
    texts.push(...(await textsOf(ui)))
  }
  const folds = keysOf(await ui.drawn()).filter(key => key.startsWith('fold:'))
  for (const key of folds) await ui.press({ key })
  texts.push(...(await textsOf(ui)))
  for (const key of keysOf(await ui.drawn()).filter(one => /^(ledger|row):/.test(one))) {
    await ui.press({ key })
    texts.push(...(await textsOf(ui)))
    if (key.startsWith('ledger:')) rows.push(String((await ui.find({ key: key.replace('ledger:', 'item:') }))?.text ?? ''))
    await ui.press({ key })
  }
  for (const key of folds) await ui.press({ key })

  return { texts, all: texts.join('\n'), rows }
}
/** How many of the open work items' rows say this. */
export const howMany = (rows: string[], what: string) => rows.filter(row => row.includes(what)).length

/** The PM with agents: the engine's Agent tool, spawn, list and notifications, from memory. */
export function agentWorld(on: On, files: Files, git: (argv: readonly string[]) => { exitCode: number; stdout: string } | null) {
  files.set(PROJECT_FILE, JSON.stringify({ key: projectKey(PROJECT), name: 'Acme 商店後台', path: PROJECT, pmId: 'local_pm', isDismissed: false, ledger: [], nextId: 1 }))
  const calls: Record<string, unknown>[] = []
  const spawned: { prompt: string }[] = []
  const seen: string[] = []
  const live: { id: string }[] = []
  world(on, 'local_pm', files, [], argv => (argv[0] === 'git' ? git(argv) : null))
  on('tool.call', { tool: 'Agent' }, ($, e) => {
    const input = e as unknown as Record<string, unknown>
    calls.push(input)
    const agentId = `a${calls.length}`
    live.push({ id: agentId })

    return { result: { agentId, isAsync: true, status: 'async_launched' } } as never
  })
  on('agent.spawn', ($, e) => {
    spawned.push({ prompt: e.prompt })

    return { model: 'claude-opus-5-5' } as never
  })
  on('agent.list', () => ({ value: live.map(one => ({ id: one.id, description: '', type: 'general-purpose', status: 'running' })) }) as never)
  on('prompt.submit', ($, e) => {
    seen.push(e.text)

    return { text: e.text } as never
  })

  return { calls, spawned, seen, live }
}

export const notice = (id: string, result: string, extra = '') =>
  `<task-notification>\n<task-id>${id}</task-id>\n<status>completed</status>\n<summary>Agent finished</summary>\n<result>${result}</result>\n<usage><subagent_tokens>58000</subagent_tokens><tool_uses>12</tool_uses><duration_ms>140000</duration_ms></usage>${extra}\n</task-notification>`
export const worktreeOf = (id: string) => `\n<worktree><worktreePath>C:/w/.claude/worktrees/agent-${id}</worktreePath><worktreeBranch>worktree-agent-${id}</worktreeBranch></worktree>`

/** A git that knows which agent commits exist and which branches still hold them. */
export function settlingGit(gone: Set<string>, holders: Record<string, string>) {
  return (argv: readonly string[]) => {
    if (argv[1] === 'rev-parse' && argv[2] === '--verify') return gone.has(String(argv[4]).replace('^{commit}', '')) ? { exitCode: 1, stdout: '' } : { exitCode: 0, stdout: 'x' }
    if (argv[1] === 'rev-parse') return { exitCode: 0, stdout: 'true' }
    if (argv[1] === 'merge-base') return { exitCode: 1, stdout: '' }
    if (argv[1] === 'branch') return { exitCode: 0, stdout: holders[String(argv.at(-1))] ?? '' }
    return null
  }
}

export const limitItem = (id: number, owner: string, status = 'open') => ({ id, text: `v1 設計定案 ${id}`, owner, status, note: '', createdAt: NOW - 7_200_000, updatedAt: NOW - 7_200_000 })

// ── E2 (v1.1): with the core (core/), the mod draws the pane and keeps the session list; the core serves the tools ──

export const CORE_DIR = 'C:/home/.project-pm'
export const CORE_PROJECT_FILE = `${CORE_DIR}/projects/${keyFile(projectKey(PROJECT))}.json`

/** The core's MCP server, as the engine reaches it ($.mcp.call 'project-pm'): `pm claim` and `release` write both copies. */
export function coreServer(files: Files, called: string[]): Counts {
  return {
    reads: 0,
    calls: [],
    core: (tool, args) => {
      called.push(`${tool} ${String(args.action ?? '')}`)
      const file = files.get(CORE_PROJECT_FILE) ?? files.get(PROJECT_FILE)
      const project = file ? JSON.parse(file) : { key: projectKey(PROJECT), name: 'Acme 商店後台', path: PROJECT, pmId: null, isDismissed: false, ledger: [], nextId: 1 }
      if (tool === 'pm' && args.action === 'claim') project.pmId = 'local_pm'
      if (tool === 'pm' && args.action === 'release') project.pmId = null
      // As every version of the core says it: who the PM is, which the mod asks before it claims (T-252).
      if (tool === 'pm' && args.action === 'status') return { text: `專案「${PROJECT.split('/').at(-1)}」（${PROJECT}）\nPM：${project.pmId ?? '（沒有）'}\n工作項目：0`, isError: false }
      const text = JSON.stringify({ ...project, schema: 2, revision: (project.revision ?? 0) + 1 })
      files.set(CORE_PROJECT_FILE, text)
      files.set(PROJECT_FILE, text)

      return { text: 'ok', isError: false }
    },
  }
}

// ── A project file that cannot be read (T-113): never taken for an empty project, never written over ──

/** The call `work`, with the clock moved on until it answers: a file that does not read is looked at again after a wait. */
export async function during<T>(clock: { advance: (ms: number) => Promise<unknown> }, work: Promise<T>): Promise<T> {
  let isDone = false
  const end = work.finally(() => {
    isDone = true
  })
  for (let i = 0; i < 100 && !isDone; i++) await clock.advance(50)

  return end
}

export const SOUND = JSON.stringify({ key: projectKey(PROJECT), name: 'Acme 商店後台', path: PROJECT, pmId: 'local_ask', isDismissed: false, ledger: [{ id: 1, text: 'Acme coupon field', owner: null, status: 'open', note: '', createdAt: NOW - 600_000, updatedAt: NOW - 600_000 }], nextId: 2 })

/** A world whose project files are `files`, as session local_pm sees it, and what it wrote among them and said. */
export function damagedWorld($: any, on: On, files: Files, more: Partial<Counts> = {}, tools: string[] = []) {
  const clock = mock.clock(on, { now: NOW })
  const counts: Counts = { reads: 0, calls: [], writes: [], ...more }
  const toasts: string[] = []
  on('ui.toast', (_$: unknown, e: { text: string }) => {
    toasts.push(e.text)

    return { value: undefined }
  })
  world(on, 'local_pm', files, [], () => null, tools, [], counts)
  const text = (out: unknown) => String((out as { text?: unknown; result?: unknown }).text ?? (out as { result?: unknown }).result ?? '')

  return {
    clock,
    toasts,
    start: () => during(clock, $.session.start(START)),
    pm: async (args = '') => text(await during(clock, $.command.run({ command: 'pm', args } as never))),
    tool: async (name: string, args: object = {}) => text(await during(clock, $.tool.call({ tool: `mcp__project-pm__${name}`, ...args } as never))),
    band: () => $.ui.mount({ plugin: 'project-pm', surface: 'desktop', component: 'AbovePrompt', props: BAND_PROPS } as never),
    pane: () => $.ui.mount({ plugin: 'project-pm', surface: 'desktop', component: 'Pane', requestId: 'project-pm', props: { title: 'PM', isFocused: false, bodyColumns: 44, placement: 'dock', scroll: { offset: 0, bodyRows: 40 } } } as never),
    /** The project files written, of either copy. */
    written: () => counts.writes!.filter(path => path.includes('/projects/')),
    kept: () => [...files.keys()].filter(path => path.includes('.damaged-')),
  }
}
export const PANE_PROPS = { title: 'PM', isFocused: false, bodyColumns: 44, placement: 'dock', scroll: { offset: 0, bodyRows: 60 } }

// ── T-48 (M8): context and quota, managed without the person ──

/** The sessions with the PM's own among them, as another chat of the project is told of them. */
export const WITH_PM = [...SESSIONS, { sessionId: 'local_pm', title: 'Acme 商店後台 · PM', cwd: PROJECT, isArchived: false, isRunning: true, lastActivityAt: '2026-10-17T11:59:30.000Z' }]
export const M8_COMPOSE = { model: 'claude-opus-5-5', promptModel: 'claude-opus-5-5', surfaces: ['desktop'] as const, tools: [], outputStyle: null, traits: [] }
export const HOUR = 3_600_000

/** A PM (local_pm) of the Acme project, with the app's live context figure set by `usage`. */
export function quotaWorld($: Parameters<TestBody>[0], on: On, self: string, files: Files, opts: { usage?: () => number; sessions?: typeof SESSIONS; counts?: Counts } = {}) {
  if (!files.has(PROJECT_FILE)) files.set(PROJECT_FILE, JSON.stringify({ key: projectKey(PROJECT), name: 'Acme 商店後台', path: PROJECT, pmId: 'local_pm', isDismissed: false, ledger: [], nextId: 1 }))
  const clock = mock.clock(on, { now: NOW })
  const counts: Counts = opts.counts ?? { reads: 0, calls: [], sessions: opts.sessions }
  world(on, self, files, [], () => null, [], [], counts)
  on('session.usage', () => ({ value: { startedAt: NOW, context: { tokens: opts.usage?.(), window: 1_000_000 }, rateLimits: [] } }) as never)
  on('turn.complete', () => ({ text: '' }))
  on('prompt.compose', () => ({ sections: [] }))
  const submitted: string[] = []
  on('prompt.submit', ($, e) => {
    submitted.push(e.text)

    return { text: e.text }
  })
  const turn = (agentId?: string) => $.turn.complete({ answer: '好。', durationMs: 1, isAborted: false, turnId: 't', reason: 'answer', ...(agentId ? { agentId } : {}) })
  const mine = () => JSON.parse(files.get(`${DIR}/sessions/${self}.json`) ?? '{}')
  const sections = async () => (await $.prompt.compose(M8_COMPOSE)).sections

  return { clock, turn, mine, sections, submitted }
}
export const A_ITEM = { id: 1, text: 'Acme coupon field', owner: 'agent:a1', status: 'open', note: '', createdAt: NOW - 1000, updatedAt: NOW - 1000 }
