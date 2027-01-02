/** The commands beyond the MCP server, the board and the hooks: serve and open (the web board), init and uninstall, and the git checks. */
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, resolve } from 'node:path'
import { createInterface } from 'node:readline'

import type { Answer, NoAnswer } from './asked'
import { askGit, gitSays, isNoGit, repoAbove, whyNoAnswer } from './asked'
import { COMMANDS, DOUBLE_CLICK } from './cli'
import type { Run } from './host'
import { run, systemProgram } from './host'
import { boardAddress, runningServer, serve } from './http'
import { isSessionShell } from './identity'
import type { InitResult, InstallEnv } from './install'
import { BusyInstallError, UnreadFileError, describe, init, isSetUp, readLog, underInstallLock, uninstall } from './install'
import { ct } from './messages'
import { prePushHook, skipPush } from './prepush'
import type { ProjectRef } from './project'
import { askProject, configAbove, likelyProject } from './project'
import { NoAnswerError, loadProject, paths } from './store'
import type { UpdateResult } from './update'
import { update } from './update'
import { VERSION } from './version'

/** How this program starts itself again: the single executable alone, or Node with its loader and the script. */
export function selfCommand(...args: string[]): { command: string; args: string[] } {
  if (isSea()) return { command: process.execPath, args }

  return { command: process.execPath, args: [...process.execArgv, process.argv[1]!, ...args] }
}

/** Opens a URL in the person's browser; false when no opener ran. */
export async function openBrowser(url: string): Promise<boolean> {
  const argv =
    process.platform === 'win32' ? [systemProgram('rundll32.exe'), 'url.dll,FileProtocolHandler', url] : process.platform === 'darwin' ? ['open', url] : ['xdg-open', url]

  return (await run(argv, process.cwd(), 10_000)) !== null
}

COMMANDS.serve = async args => {
  const port = args.includes('--port') ? Number(args[args.indexOf('--port') + 1]) : undefined
  const served = await serve({ port, onIdle: () => process.exit(0) })
  const ref = await likelyProject(process.cwd())
  process.stdout.write(`${boardAddress(served.info, ref?.key)}\n`)
  const stop = () => void served.close().then(() => process.exit(0))
  process.on('SIGINT', stop)
  process.on('SIGTERM', stop)
  await new Promise(() => {})

  return 0
}

COMMANDS.open = async () => {
  let info = await runningServer()
  if (!info) {
    const self = selfCommand('serve')
    const child = spawn(self.command, self.args, { detached: true, stdio: 'ignore', windowsHide: true, cwd: process.cwd() })
    child.unref()
    for (let i = 0; i < 50 && !info; i++) {
      await new Promise(resolve => setTimeout(resolve, 100))
      info = await runningServer()
    }
  }
  if (!info) {
    process.stderr.write('project-pm: the board server did not start.\n')

    return 1
  }
  const ref = await likelyProject(process.cwd())
  const url = boardAddress(info, ref?.key)
  process.stdout.write(`${url}\n`)
  await openBrowser(url)

  return 0
}

// ── init, uninstall, and the git checks (docs/design/v1-core.md 5, 6.2) ──

/** Whether this program runs as the single executable (node:sea, from Node 20). */
export function isSea(): boolean {
  try {
    return (process as unknown as { getBuiltinModule?: (id: string) => { isSea?: () => boolean } | undefined }).getBuiltinModule?.('node:sea')?.isSea?.() ?? false
  } catch {
    return false
  }
}

/**
 * How Claude Code's settings and git's hooks start this program: the single executable (init copies it into
 * ~/.project-pm/bin first); else Node, with its loader when it runs from the source, and the script's full path,
 * from node_modules too. Never `npx project-pm@…` (T-113): that name on npm is not ours, so whoever registered it
 * would have their code run by every setting.
 */
export function installSelf(): { self: string[]; exe: string | null } {
  if (isSea()) return { self: [process.execPath], exe: process.execPath }
  const self = selfCommand()

  return { self: [self.command, ...self.args], exe: null }
}

/** Whether a script is in npx's cache, which can be cleared at any time: init sets up nothing that would start it. */
export function isNpxCache(script: string): boolean {
  return /[\\/]_npx[\\/]/.test(script)
}

function installEnv(): InstallEnv {
  const { self, exe } = installSelf()

  return { env: process.env, run, home: homedir(), self, exe, isPassing: !exe && isNpxCache(process.argv[1] ?? ''), now: Date.now() }
}

const say = (text: string) => process.stdout.write(`${text}\n`)

/** init --yes, alone on this computer while it runs (T-125): refused in words when another init, update or uninstall goes on too long. */
async function initAlone(ref: ProjectRef, ie: InstallEnv, options: { ci: boolean }, tell: (text: string) => void): Promise<InitResult> {
  try {
    return await underInstallLock(ie.env, () => init(ref, ie, { yes: true, ...options }, tell))
  } catch (err) {
    if (!(err instanceof BusyInstallError)) throw err
    tell(err.message)

    return { applied: [], notes: [err.message], failed: [err.message], changes: [] }
  }
}

/** One JSON line, for a program that runs init or uninstall for the person (the desktop mod's one-click setup, T-51). */
const sayJson = (value: Record<string, unknown>) => process.stdout.write(`${JSON.stringify(value)}\n`)

/** Why there is no project at `path`, in words: this computer has no git that works (T-168), git gave no answer, or the folder is in no repository. */
const whyNoProject = async (run: Run, path: string, asked?: Answer) => {
  const git = asked ?? (await askGit(run))
  if (git.is === 'unknown') return ct('error.gitNoAnswer', { reason: await whyNoAnswer(git, null), path })

  return git.is === 'none' ? ct('error.noGit') : ct('error.notGit', { path })
}

/** Why git could not say which project `cwd` is in, in words (T-278); null where it said, or said that there is none, or there is no git that works. */
const whyUnknown = async (asked: Answer<ProjectRef>, cwd: string): Promise<string | null> => (asked.is === 'unknown' && !isNoGit(asked) ? gitSays(asked, await configAbove(cwd)) : null)

/** whyUnknown for what goes on in a folder of no project: where `cwd` is in a repository, no git that works is a reason too, as it is in one then and nobody can say which (T-291). */
const whyStopped = async (asked: Answer<ProjectRef>, cwd: string): Promise<string | null> => (asked.is === 'unknown' && isNoGit(asked) && (await repoAbove(cwd)) ? ct('error.noGit') : whyUnknown(asked, cwd))

/** That there is no project here, for the desktop mod, in the line it reads; why, in words, beside it. */
async function sayNoProject() {
  sayJson({ error: 'notGit' })
  process.stderr.write(`${await whyNoProject(run, process.cwd())}\n`)
}

COMMANDS.init = async args => {
  const isJson = args.includes('--json')
  const asked = await askProject(process.cwd())
  const why = await whyUnknown(asked, process.cwd())
  if (why !== null) {
    if (isJson) sayJson({ project: process.cwd(), changes: [], notes: [why], applied: 0, failed: [why] })
    else process.stderr.write(`${why}\n`)

    return 1
  }
  const ref = asked.is === 'value' ? asked.value : null
  if (!ref) {
    if (isJson) await sayNoProject()
    else process.stderr.write(`${await whyNoProject(run, process.cwd())}\n`)

    return 1
  }
  const isYes = args.includes('--yes') || args.includes('-y')
  const ci = args.includes('--ci')
  const tell = isJson ? () => undefined : say
  const out = isYes ? await initAlone(ref, installEnv(), { ci }, tell) : await init(ref, installEnv(), { yes: false, ci }, tell)
  // --json: the list of changes (each as init words it), its notes, what of the person's own it writes over (T-141), and what failed, in one line; else the words.
  if (isJson) sayJson({ project: ref.path, changes: out.changes, notes: out.notes, ...(out.asks ? { asks: out.asks } : {}), applied: out.applied.length, failed: out.failed })

  return out.failed.length ? 1 : 0
}

/** The desktop mod's automatic update (T-125), and what a press of Update runs first (T-137): one JSON line, UpdateResult. Exit code 1 only for one that failed. */
COMMANDS.update = async () => {
  const asked = await askProject(process.cwd())
  const why = await whyStopped(asked, process.cwd())
  if (why !== null) {
    sayJson({ state: 'failed', from: null, version: VERSION, lines: [why], notes: [] } satisfies UpdateResult)

    return 1
  }
  const ref = asked.is === 'value' ? asked.value : null
  if (!ref) {
    await sayNoProject()

    return 1
  }
  const out = await update(ref, installEnv())
  sayJson(out)

  return out.state === 'failed' ? 1 : 0
}

/** Whether two paths name the same file (Windows: in any case). */
function isSameFile(a: string, b: string): boolean {
  const norm = (path: string) => (process.platform === 'win32' ? resolve(path).toLowerCase() : resolve(path))

  return norm(a) === norm(b)
}

/** The console window a double-click opens: a line written, and Enter pressed (true) or stdin ended (false). */
export type ClickConsole = { write: (text: string) => void; enter: () => Promise<boolean> }

/**
 * A double-click on the program (T-52): Windows closes its console window as soon as the program ends, so it waits.
 * Not set up: what init would change (init's own list), then Enter to set up (init --yes) or the window closed to
 * cancel. Set up already (this project, or outside a project any): the board (open). Outside a git project with
 * nothing set up: init's own words for that, and how to go on. Set up from a downloaded program: it is copied to
 * ~/.project-pm/bin, so the download can be deleted. Each ends waiting for Enter, so the words stay.
 */
export async function doubleClick(cwd: string, ie: InstallEnv, console: ClickConsole, open: () => Promise<number> = () => COMMANDS.open!([])): Promise<number> {
  let code: number | null
  try {
    code = await clickRun(cwd, ie, console, open)
  } catch (err) {
    // init can throw (a committed link off this computer's disks, a log it cannot write): plain words, never a stack
    // trace in a window that closes at once.
    console.write(ct('click.failed', { reason: err instanceof Error ? err.message : String(err) }))
    code = 1
  }
  // null: the window was closed instead of Enter, so nobody is there to read more.
  if (code === null) return 1
  console.write(ct('click.close'))
  await console.enter()

  return code
}

/** What a double-click does, up to the wait before the window closes: its exit code, or null when the window was closed. */
async function clickRun(cwd: string, ie: InstallEnv, console: ClickConsole, open: () => Promise<number>): Promise<number | null> {
  const asked = await askProject(cwd, ie.run)
  const unknown = await whyStopped(asked, cwd)
  if (unknown !== null) {
    console.write(unknown)

    return 1
  }
  const ref = asked.is === 'value' ? asked.value : null
  const log = await readLog(ie.env)
  if (ref ? isSetUp(log, ref) : log.entries.length > 0) {
    console.write(ct('click.setUp'))

    return await open()
  }
  if (!ref) {
    const why = await whyNoProject(ie.run, cwd)
    console.write(why)
    // How to set up is said where git is there and has answered.
    if (why === ct('error.notGit', { path: cwd })) console.write(ct('click.notGit'))

    return 1
  }
  // init's list as a dry run prints it, but its last line (run init --yes): Enter stands for that here.
  const dryRun = ct('init.dryRun')
  const listed = await init(ref, ie, { yes: false, ci: false }, text => text !== dryRun && console.write(text))
  // Refused (a broken link, npx's cache, T-113): init has said so, and there is nothing to press Enter for.
  if (listed.failed.length) return 1
  console.write(ct('click.ask'))
  if (!(await console.enter())) return null
  // The list is on screen already: of the run, only its last words (done, or what did not work).
  const said: string[] = []
  const out = await initAlone(ref, ie, { ci: false }, text => said.push(text))
  console.write(said.at(-1) ?? '')
  const code = out.failed.length ? 1 : 0
  // The copy in ~/.project-pm/bin is the one that runs from now on: the downloaded file can go, and is not committed.
  const copy = out.applied.find(done => done.kind === 'copy')
  if (!code && copy && ie.exe && !isSameFile(copy.file, ie.exe)) console.write(ct('click.copied', { folder: dirname(copy.file) }))

  return code
}

DOUBLE_CLICK.run = async () => {
  const lines = createInterface({ input: process.stdin })
  const waiting: ((isPressed: boolean) => void)[] = []
  let isClosed = false
  lines.on('line', () => waiting.shift()?.(true))
  lines.on('close', () => {
    isClosed = true
    for (const done of waiting.splice(0)) done(false)
  })
  const console: ClickConsole = {
    write: say,
    enter: () => (isClosed ? Promise.resolve(false) : new Promise(done => waiting.push(done))),
  }
  try {
    return await doubleClick(process.cwd(), installEnv(), console)
  } finally {
    lines.close()
  }
}

COMMANDS.uninstall = async args => {
  const isJson = args.includes('--json')
  const isYes = args.includes('--yes') || args.includes('-y')
  const asked = await askProject(process.cwd())
  const ie = installEnv()
  // With nothing set up on this computer there is nothing to take out, whatever git says.
  const why = existsSync(paths(ie.env).installLog) ? await whyStopped(asked, process.cwd()) : null
  if (why !== null) {
    if (isJson) sayJson({ undone: 0, notes: [why], failed: [why] })
    else process.stderr.write(`${why}\n`)

    return 1
  }
  const ref = asked.is === 'value' ? asked.value : null
  const notes: string[] = []
  const collect = (text: string) => {
    if (text.startsWith('! ')) notes.push(text.slice(2))
  }
  let undone: number
  try {
    const undo = () => uninstall(ref, ie, { yes: isYes, hooksOnly: args.includes('--hooks') }, isJson ? collect : say)
    // Alone while it changes anything (T-125); with nothing set up there is nothing to keep apart, and no file is made.
    undone = isYes && existsSync(paths(ie.env).installLog) ? await underInstallLock(ie.env, undo) : await undo()
  } catch (err) {
    // Without --json, the program's entry says it (main.ts).
    if (!isJson || !(err instanceof UnreadFileError || err instanceof BusyInstallError || err instanceof NoAnswerError)) throw err
    sayJson({ undone: 0, notes: [err.message], failed: [err.message] })

    return 1
  }
  if (!isJson) return 0
  // --json: what is still in the log for this project could not be undone; nor, once no other project is set up, what
  // is there for the whole computer (T-126). With --hooks only the git hook and the alias were to go.
  // Without --yes nothing was to go: it only showed what would, and nothing of that failed.
  const { entries } = ref && isYes ? await readLog(ie.env) : { entries: [] }
  const isAsked = (e: (typeof entries)[number]) => !args.includes('--hooks') || e.kind === 'prepush' || e.kind === 'alias'
  const isForAll = !args.includes('--hooks') && !entries.some(e => e.project && e.project !== ref?.key)
  const left = entries.filter(e => isAsked(e) && (e.project ? e.project === ref?.key : isForAll)).map(e => describe(e).split('\n')[0]!)
  sayJson({ undone, notes, failed: left })

  return left.length ? 1 : 0
}

async function readStdin(): Promise<string> {
  const chunks: Buffer[] = []
  for await (const chunk of process.stdin) chunks.push(chunk as Buffer)

  return Buffer.concat(chunks).toString('utf8')
}

/** What `check pre-push` does with git's `input` in `cwd`: the exit code for git, and what to tell the person. */
export async function checkPush(cwd: string, input: string, host: Run = run, env: NodeJS.ProcessEnv = process.env): Promise<{ code: number; stderr: string }> {
  const asked = await askProject(cwd, host)
  if (asked.is === 'value') return prePushHook(asked.value, input, host, env)
  // git gave no answer, which the next try may well get: the push waits for that (T-287). No git that works is none then either: waiting would stop every push.
  if (asked.is === 'unknown' && !isNoGit(asked)) return { code: 1, stderr: ct('push.held', { reason: await whyNoAnswer(asked, await configAbove(cwd)) }) }

  // Nowhere to keep it for the board, but never in silence.
  return { code: 0, stderr: ct('push.noProject') }
}

COMMANDS.check = async args => {
  if (args[0] !== 'pre-push') {
    process.stderr.write(`${ct('cli.unknown', { command: `check ${args[0] ?? ''}`.trim() })}\n`)

    return 2
  }
  // A push the PM cannot check goes through, said here and kept for the board (prePushHook).
  const out = await checkPush(process.cwd(), await readStdin())
  if (out.stderr) process.stderr.write(`${out.stderr}\n`)

  return out.code
}

/** What `skip` does with `reason` in `cwd`: the exit code, and what to tell the person. */
export async function skipAt(cwd: string, reason: string, host: Run = run, env: NodeJS.ProcessEnv = process.env): Promise<{ code: number; said: string }> {
  const asked = await askProject(cwd, host)
  const noAnswer = async (why: NoAnswer) => ({ code: 1, said: ct('skip.noAnswer', { reason: await whyNoAnswer(why, await configAbove(cwd)) }) })
  if (asked.is === 'unknown' && !isNoGit(asked)) return noAnswer(asked)
  if (asked.is !== 'value') {
    const git = await askGit(host)

    return git.is === 'unknown' ? noAnswer(git) : { code: 1, said: await whyNoProject(host, cwd, git) }
  }
  try {
    const done = await skipPush(asked.value, reason, host, env)

    return { code: 0, said: ct(done.isNew ? 'skip.recordedNew' : 'skip.recorded', { code: done.code, sha: done.sha.slice(0, 7), reason }) }
  } catch (err) {
    if (!(err instanceof NoAnswerError)) throw err

    return { code: 1, said: ct('skip.noAnswer', { reason: err.message }) }
  }
}

COMMANDS.skip = async args => {
  // It is recorded as the person's own word, so a session may not give it (T-108).
  if (isSessionShell()) {
    const where = await likelyProject(process.cwd())
    const project = where && (await loadProject(where).catch(() => null))
    process.stderr.write(`${ct(project && !project.pmId ? 'cli.skipInSessionNoPm' : 'cli.skipInSession')}\n`)

    return 1
  }
  const reason = args.join(' ').trim()
  if (!reason) {
    process.stderr.write(`${ct('cli.skipNeedsReason')}\n`)

    return 2
  }
  const { code, said } = await skipAt(process.cwd(), reason)
  if (code) process.stderr.write(`${said}\n`)
  else say(said)

  return code
}
