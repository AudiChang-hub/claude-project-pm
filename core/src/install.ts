/**
 * `project-pm init` and `project-pm uninstall` for Claude Code (docs/design/v1-core.md 5). init lists every file it
 * would change and changes nothing without --yes (D13). Each change is recorded in install-log.json with what it
 * replaced, so uninstall puts every file back as it was: a file nobody touched since init gets its very bytes back;
 * one edited since loses only what init put in (text between markers, hook entries found by their command). Nothing
 * outside these files is touched: no PATH, no registry, no Node install (5.4).
 */
import { chmod, copyFile, link, lstat, lutimes, mkdir, open, readFile, readdir, readlink, realpath, rename, rm, rmdir, stat, statfs, symlink, unlink, utimes, writeFile } from 'node:fs/promises'
import { spawn } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { constants, createReadStream, existsSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, isAbsolute, join, posix, relative, resolve, win32 } from 'node:path'
import { isDeepStrictEqual } from 'node:util'

import { hookMayTell, installedCoreVersion, isOlderVersion } from '../../hooks/coreversion'
import { LOOK_AGAIN_MS, projectIn } from '../../hooks/projectfile'
import type { RemovedProject } from '../../hooks/pushhook'
import { isTakenOut } from '../../hooks/pushhook'
import type { Answer, NoAnswer } from './asked'
import { ask, gitConfigFile, gitSays, isBusy, isGitHeld, isThere, untilAnswered } from './asked'
import type { Run } from './host'
import { childEnv, desktopClaude, noProgramsFromCurrentFolder, systemCmd } from './host'
import { localRealpath, plainLocalPath } from './localpath'
import { claudeDir, isModInstalled, isModOnCore } from './mod'
import { ct } from './messages'
import { HOOK_MARKER, hookRecords, remoteTips } from './prepush'
import type { ProjectRef } from './project'
import { askGitFolder } from './project'
import { NoAnswerError, STALE_LOCK_MS, StoreError, closedAtMissing, fillClosedAt, flush, paths, readJsonFile, renameOver, retryHeld, sleep, withLock, writeAtomic } from './store'
import { ciTemplate } from './templates'
import { REPORT_TOOL } from './tools'
import { VERSION } from './version'

export const START = '<!-- project-pm:start v1 -->'
export const END = '<!-- project-pm:end -->'
/** The marker of the files init writes whole in a language with # comments (the git hook, the CI workflow). */
export const SH_START = HOOK_MARKER
/** The last line of init's workflow. */
const SH_END = '# project-pm:end'
/** Claude Code's events the core's hooks answer, and the tools each one is about ('' is every tool). */
export const HOOK_EVENTS = { UserPromptSubmit: '', PreToolUse: 'Edit|MultiEdit|Write|NotebookEdit', PostToolUse: 'TodoWrite|TaskCreate|TaskUpdate|Bash|PowerShell|Edit|MultiEdit|Write|NotebookEdit', Stop: '' } as const
/** The section's own budget (5.3). */
export const SECTION_LIMIT = 2 * 1024

export type Change =
  | { kind: 'copy'; file: string; from: string }
  | { kind: 'mcp'; command: string[] }
  | { kind: 'text'; file: string; block: string; atTop?: boolean; link?: Link }
  /** `wrote` (not kept): what init may have written there before, to tell its part from what a person added (T-126). */
  | { kind: 'whole'; file: string; text: string; link?: Link; wrote?: string[] }
  | { kind: 'hooks'; file: string; command: string; link?: Link }
  /** `where` (for init's list alone, not kept): git's hooks folder is in the project's working tree, or outside the project. */
  | { kind: 'prepush'; file: string; command: string; where?: 'tree' | 'outside' }
  | { kind: 'alias'; repo: string; value: string }
  /** v1.0 wrote the section into AGENTS.md: taken out again as uninstall would (from v1.1 on it is in CLAUDE.md). */
  | { kind: 'retire'; file: string; link?: Link }

/** A file that is a link (T-113), for init's list alone, not kept: the file it leads to, which is the one changed. */
type Link = { to: string; isOutside: boolean }

/** What one applied change left behind for uninstall. */
export type Done = Change & {
  at: number
  /** The file was there before init (for the git hook: someone else's hook was, and became pre-push.local). */
  existed?: boolean
  /** A copy of the file as it was before init. */
  backup?: string
  /** The alias's value before init. */
  before?: string
  /** The file as init left it: still the same at uninstall, the backup goes back byte for byte. */
  after?: string
  /** What init put between the old text and its section, so taking the section out leaves the old text. */
  sep?: string
  /** The folder the file's empty parent folders are removed up to. */
  root?: string
  /** The git hook: the remote branches' tips when it was put in (the board names unchecked pushes after them). */
  baseline?: string[]
  /** The project (its key) a project change belongs to; machine-wide changes have none. */
  project?: string
}

type HookDone = Done & { kind: 'prepush' }

/** `projectHooks`: each project's own record of its pre-push hook, where `entries` has one of each file (hookRecords, T-140). `removedProjects`: those whose setup was removed while such a hook stayed for others (isTakenOut). An older log has neither. */
export type InstallLog = { version: string; entries: Done[]; projectHooks?: HookDone[]; removedProjects?: RemovedProject[] }

export type InstallEnv = {
  env: NodeJS.ProcessEnv
  run: Run
  /** The person's home folder. */
  home: string
  /** How Claude Code's settings and git's hooks start this program again, before the command's words. */
  self: string[]
  /** The single executable to copy into ~/.project-pm/bin, or null (npm, or the source). */
  exe: string | null
  /** The program runs from npx's cache, which can be cleared at any time: init refuses (T-113). */
  isPassing?: boolean
  now: number
}

export { claudeDir, isModInstalled }

/** A command line for sh (git's hooks and aliases, Claude Code's hooks on every platform): slashes forward, odd words quoted. */
export function shCommand(argv: string[]): string {
  return argv
    .map(word => {
      const forward = /^[A-Za-z]:\\/.test(word) || word.includes('\\') ? word.replace(/\\/g, '/') : word

      return /^[\w./:@=+-]+$/.test(forward) ? forward : `"${forward.replace(/(["$`\\])/g, '\\$1')}"`
    })
    .join(' ')
}

/** The CLAUDE.md section: what every Claude session in this project is asked to do. */
export function claudeSection(): string {
  return `${START}\n${ct('claude.section', { tool: REPORT_TOOL }).trim()}\n${END}`
}

export function skillText(): string {
  return `---\nname: project-pm\ndescription: ${ct('skill.description')}\n---\n\n${START}\n${ct('skill.body', { tool: REPORT_TOOL }).trim()}\n${END}\n`
}

/**
 * The pre-push hook: runs the hook that was there first (pre-push.local) as git would have, directly and only when it
 * may be executed (its own #! picks sh, node, python…), then the check, both with git's input.
 */
export function prePushScript(command: string): string {
  return ['#!/bin/sh', `${SH_START} (Project PM: docs/design/v1-core.md 6.2; undo with project-pm uninstall --hooks)`, 'input=$(cat)', 'here=$(dirname "$0")', RUN_LOCAL, runCheck(command), ''].join('\n')
}

/** The lines of init's hook that run the one moved aside. */
const RUN_LOCAL = ['if [ -x "$here/pre-push.local" ]; then', '  printf \'%s\\n\' "$input" | "$here/pre-push.local" "$@" || exit $?', 'fi'].join('\n')

/** The line of init's hook that runs the check: `command` starts this program (shCommand). */
const runCheck = (command: string) => `printf '%s\\n' "$input" | ${command} check pre-push "$@"`

/** runCheck's line as it stands in a hook, whichever program it starts (the first group), also with something after it. */
const CHECK_LINE = (() => {
  const word = String.raw`(?:[\w./:@=+-]+|"(?:[^"\\]|\\.)*")`

  return new RegExp(String.raw`printf '%s\\n' "\$input" \| (${word}(?: ${word})*) check pre-push "\$@"`)
})()
const CHECK_LINES = new RegExp(CHECK_LINE, 'g')

/** init's hook as its text stands, with the check started by `command`: what a person added stays (T-126). Null where that line cannot be told any more. */
function hookWith(text: string, command: string): string | null {
  return CHECK_LINE.test(text) ? text.replace(CHECK_LINES, () => runCheck(command)) : null
}

/** Whether the check in init's hook starts as one of `commands` has it, so that nothing a person set there goes with an update (T-125). */
export const isCheckOf = (text: string, commands: string[]) => commands.some(command => hookWith(text, command) === text)

/** The command init's hook starts, where a hook is init's to the letter: one a person wrote, or added to, is not told from it by its marker alone. */
function commandOfOwn(text: string): string | null {
  const command = CHECK_LINE.exec(text)?.[1]

  return command && text.replace(/\r\n/g, '\n') === prePushScript(command) ? command : null
}

/**
 * init's hook with only init's part taken out, for one a person added to (T-126); null where the check cannot be told.
 * In its place stands a command that does nothing, so that what is before and after it goes on as it did. The lines that
 * run a hook moved aside go too, unless there is one.
 */
function hookWithout(text: string, hasAside: boolean): string | null {
  if (!CHECK_LINE.test(text)) return null
  const rest = text.replace(CHECK_LINES, 'true').replace(new RegExp(`^${SH_START}.*\\n`, 'm'), '')

  return hasAside ? rest : rest.replace(`${RUN_LOCAL}\n`, '')
}

/** A file that is there and cannot be read: it is never written over or taken for one that is not there (T-122). */
export class UnreadFileError extends StoreError {}

/** The system's reason; for a file in use, in plain words (T-278). */
const whyUnread = (err: NodeJS.ErrnoException) => (err.code === 'EBUSY' ? ct('install.reasonBusy') : err.message)

/** One that is not UTF-8 (T-126): written back it would be garbled. `bytes` is what it holds. */
class NotUtf8Error extends UnreadFileError {
  constructor(
    message: string,
    readonly bytes: Buffer,
  ) {
    super(message)
  }
}

/** The text of a file's bytes, which written back gives the very same ones, or null: not UTF-8, or UTF-16 told by its zero bytes. */
function utf8In(bytes: Uint8Array): string | null {
  if (bytes.includes(0)) return null
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
  } catch {
    return null
  }
}

/**
 * A file's text, or null when there is none. A repository's CLAUDE.md (or v1.0's AGENTS.md) may be a committed link that leads
 * off this machine's disks: that is an error (NotPlainPathError) before anything is read, never "no file" (init would
 * then write one through it). So is one that is there and cannot be read (UnreadFileError, T-122), or is not UTF-8
 * (T-126), looked at once more a moment later: another program may only have had it open.
 */
export async function textOf(file: string): Promise<string | null> {
  const real = await localRealpath(file)
  for (let look = 0; ; look++) {
    let why: UnreadFileError
    try {
      const bytes = await readFile(real ?? file)
      const text = utf8In(bytes)
      if (text !== null) return text
      why = new NotUtf8Error(ct('install.notUtf8', { file }), bytes)
    } catch (err) {
      // No file there: nothing, a folder on the way that is none, or a folder of that name.
      if (['ENOENT', 'ENOTDIR', 'EISDIR'].includes((err as NodeJS.ErrnoException).code ?? '')) return null
      why = new UnreadFileError(ct('install.fileUnread', { file, reason: whyUnread(err as NodeJS.ErrnoException) }), { cause: err })
    }
    if (look) throw why
    await sleep(LOOK_AGAIN_MS[0]!)
  }
}

/**
 * textOf for a file that is only changed where it holds what init put in: one without, a person's own hook in Big5 say,
 * need not be UTF-8, and its bytes stand for its text then (T-126). That text is never written back.
 */
export async function lookedInto(file: string): Promise<string | null> {
  try {
    return await textOf(file)
  } catch (err) {
    if (!(err instanceof NotUtf8Error)) throw err
    const text = err.bytes.toString('latin1')
    if (text.includes(START) || text.includes(SH_START)) throw err

    return text
  }
}

/** textOf (or lookedInto), for a look before anything is changed: it throws UnreadFileError as that does; a link that leads to nothing is said where it is changed. */
async function checkReadable(file: string, look = textOf): Promise<string | null> {
  try {
    await linkedFile(file)
  } catch (err) {
    if (err instanceof UnreadFileError) throw err

    return null
  }

  return look(file)
}

/** What the system says of a link that leads to nothing: no such file, a file where a folder should be, a link that leads to itself. */
const NOT_THERE = ['ENOENT', 'ENOTDIR', 'ELOOP']

/** A link that leads to nothing that can be written: init changes nothing then, and uninstall leaves that file as it is. */
class BrokenLinkError extends Error {}

/** What a person has to undo by hand, and how (T-126): nothing that is let go of, or tried again, changes it. */
class ByHandError extends Error {}

/**
 * The file a link leads to, or null when `file` is no link (T-113). What init and uninstall write goes there, so the
 * link stays a link. Throws BrokenLinkError for one that leads to no file, UnreadFileError for one whose target may not
 * be looked at (T-126), and, as textOf, NotPlainPathError for one that leads off this machine's disks, before anything
 * is looked up there.
 */
async function linkedFile(file: string): Promise<string | null> {
  const real = await localRealpath(file)
  if (!(await lstat(file).catch(() => null))?.isSymbolicLink()) return null
  for (let look = 0; ; look++) {
    try {
      if (real && (await stat(real)).isFile()) return real
      // Where it leads could not be told: the system says why, when it is asked for the link itself.
      if (!real) await stat(file)
      break
    } catch (err) {
      if (NOT_THERE.includes((err as NodeJS.ErrnoException).code ?? '')) break
      if (look) throw new UnreadFileError(ct('link.unread', { file, target: await readlink(file), reason: (err as Error).message }), { cause: err })
      await sleep(LOOK_AGAIN_MS[0]!)
    }
  }
  throw new BrokenLinkError(ct('link.broken', { file, target: await readlink(file) }))
}

/** Writes a file of the project's or the person's; through a link, the file it leads to. */
async function writeThrough(file: string, text: string) {
  await writeAtomic((await linkedFile(file)) ?? file, text, { isPrivate: false })
}

/** The name a person's own pre-push hook is moved to for init's, which runs it from there. */
const asideOf = (hook: string) => join(dirname(hook), 'pre-push.local')

/** How long after a hook was moved aside init's own has been written at the latest. */
const MOVED_WITHIN_MS = 1_000

/**
 * How much earlier than its renaming a hook that was moved aside was last written, at the least. A file just written
 * has both times alike: cp -r and git clone left 0 ms between them, and a mode set right after the writing 1.5 ms at
 * the most (NTFS, 300 files); this leaves a slow disk plenty of room.
 */
const WRITTEN_BEFORE_MS = 100

/** Waits until a hook about to be moved aside is old enough for that, with room for a system's coarse clock. A hook is hardly ever so new. */
async function untilOldEnough(hook: string) {
  const needed = WRITTEN_BEFORE_MS + 50
  const age = Date.now() - (await lstat(hook)).mtimeMs
  if (age < needed) await sleep(Math.min(needed, needed - age))
}

/**
 * Whether the hook beside init's is one init moved aside, as far as the two files tell where its record is lost
 * (T-126): the system notes when a file was last renamed or changed, and init writes its hook right after it renames
 * a person's. One that was there already was last touched before that; one touched since may be either. So may one
 * written at the time it was last touched: a copy or a clone of the project writes both files at once.
 */
async function isMovedAside(hook: string): Promise<boolean> {
  const [ours, aside] = [await lstat(hook).catch(() => null), await lstat(asideOf(hook)).catch(() => null)]
  if (!ours || !aside) return false
  if (aside.ctimeMs - aside.mtimeMs < WRITTEN_BEFORE_MS) return false
  const later = ours.mtimeMs - aside.ctimeMs

  // Set again by an update (utimes), a time may lose its last fraction.
  return later > -10 && later < MOVED_WITHIN_MS
}

/**
 * Whether a hook that is not init's to the letter has the name `hook`: one that appeared since init moved a person's
 * aside. It throws where nobody may read it now: whose it is is not known then (T-273).
 */
async function isOtherHook(hook: string): Promise<boolean> {
  if (!(await isThere(hook))) return false
  const text = await hookText(hook).catch((err: unknown) => {
    if (!(err instanceof NotUtf8Error)) throw err

    return null
  })

  return text === null || commandOfOwn(text) === null
}

/** Another hook has the name init's, or a person's, was to have: it appeared meanwhile, and is not written over (T-127). */
class OtherHookError extends Error {
  constructor() {
    super(ct('init.otherHook'))
  }
}

/** Init's own hook was deleted while this run was at work (T-257): not that another one is there. */
class HookGoneError extends Error {}

/** Another program has init's hook open, and Windows does not let it be replaced meanwhile (T-257): that passes by itself, unlike a hook there is no right to change. */
export class HookHeldError extends Error {
  constructor(
    readonly file: string,
    cause: unknown,
  ) {
    super(ct('init.hookHeld', { file }), { cause })
  }
}

/**
 * What `look` finds in init's hook. Where another program lets nobody even read it, it is asked again for about a second,
 * as long as a rename is, and is a HookHeldError then (T-257): what it holds is not known, which is neither "gone" nor
 * "another's". Windows says EBUSY of that alone, and EPERM of a right that is missing; no other system keeps a reader out so.
 */
async function onceFree<T>(hook: string, look: () => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await look()
    } catch (err) {
      const cause = err instanceof UnreadFileError ? err.cause : err
      if (process.platform !== 'win32' || (cause as NodeJS.ErrnoException | undefined)?.code !== 'EBUSY') throw err
      if (attempt >= 12) throw new HookHeldError(hook, cause)
      await sleep(10 + attempt * 5)
    }
  }
}

/** The text of init's hook: lookedInto, onceFree. */
export const hookText = (hook: string) => onceFree(hook, () => lookedInto(hook))

/**
 * Whether this account may not rename `file` (Windows, T-257). A file in use and one that is forbidden are refused alike
 * (EPERM) where another is to take its place. Asked to give it the name it has, which changes nothing, Windows refuses
 * only the forbidden one so, and says of one nobody else may touch now that it is busy.
 */
const isForbidden = (file: string) => rename(file, file).then(() => false, (err: NodeJS.ErrnoException) => err.code === 'EPERM' || err.code === 'EACCES')

/** A HookHeldError for what failed while another program had `hook`, as long as it is still seen to; else the error itself. */
const heldOr = async (hook: string, err: NodeJS.ErrnoException): Promise<Error> => (['EPERM', 'EACCES', 'EBUSY'].includes(err.code ?? '') && (err.code === 'EBUSY' || (await isBusy(hook))) && process.platform === 'win32' ? new HookHeldError(hook, err) : err)

/** Why init's hook could not be replaced, in plain words: in use, or not to be changed by this account; anything else with the system's reason. */
async function whyNotReplaced(file: string, err: NodeJS.ErrnoException): Promise<Error> {
  if (err instanceof HookHeldError) return err
  if (err.code === 'ENOENT') return new HookGoneError(ct('init.hookGone', { file }), { cause: err })
  if (!['EPERM', 'EACCES', 'EBUSY', 'EROFS'].includes(err.code ?? '')) return new StoreError(ct('error.cannotWrite', { reason: err.message }), { cause: err })

  return process.platform === 'win32' && !(await isForbidden(file)) ? new HookHeldError(file, err) : new StoreError(ct('init.hookRights', { file }), { cause: err })
}

/**
 * Renames `temp` over `hook` while a push runs it (Windows, T-257): sh keeps the file open to its end, and Node's rename
 * is refused for as long. The `mv` that comes with Git, as the sh that runs the hook does, asks for the rename that
 * Windows allows all the same, in one step as well: the running hook goes on with the old text, and the next push finds
 * the new one. On NTFS on this computer alone: elsewhere that `mv` would take the old one away first. `own` is the hook's
 * second name: one that holds something else by now is not written over. Whether it was done.
 */
async function renameByGit(temp: string, hook: string, own: string, run: InstallEnv['run']): Promise<boolean> {
  if (process.platform !== 'win32' || (await realpath(hook).catch(() => '\\\\')).startsWith('\\\\')) return false
  const swap = '!f() { df --output=fstype -- "$2" | grep -qx ntfs && cmp -s -- "$3" "$2" && exec mv -f -- "$1" "$2"; }; f'
  const names = [temp, hook, own].map(name => name.replaceAll('\\', '/'))
  await run(['git', '-c', `alias.pm-rename=${swap}`, 'pm-rename', ...names], dirname(hook), 20_000)

  return !(await isThere(temp))
}

/** Init's hook could not be put in (`cause`), and a person's is still aside: `left` says where, and what to do. */
class HookLeftError extends Error {
  constructor(cause: Error, left: string) {
    super(cause instanceof OtherHookError ? left : `${cause.message}\n${left}`, { cause })
  }
}

/** What another program wrote into the hook as it was replaced could not be put back: it is in `copy` (T-273). The new hook is in place. */
class LateTextError extends Error {
  constructor(
    readonly file: string,
    readonly copy: string,
    cause: unknown,
  ) {
    super(ct('init.lateText', { file, copy }), { cause })
  }
}

/** How long a hook is tried for that another program opens and lets go again and again (T-273). */
const REPLACE_MS = 4_000

/** A name beside `hook` that nothing has, for a moment. */
const besideOf = (hook: string) => `${hook}.${process.pid}.${randomBytes(4).toString('hex')}`

/**
 * Gives a file the name `to` as well, unless anything has it: the system refuses that (EEXIST), whenever it came there,
 * where a rename would take its place (T-127). A copy with the same times where a file can have one name only.
 */
async function alsoNamed(from: string, to: string) {
  const found = await lstat(from)
  try {
    await link(from, to)
    // macOS names the file a link leads to, not the link.
    if (!found.isSymbolicLink() || (await lstat(to)).isSymbolicLink()) return
    await unlink(to)
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'EEXIST') throw err
  }
  if (found.isSymbolicLink()) await symlink(await readlink(from), to)
  else await onceFree(from, () => copyFile(from, to, constants.COPYFILE_EXCL))
  await lutimes(to, found.atime, found.mtime)
}

/** Whether two names hold the same: the same bytes, or links that lead to the same place. */
async function isSameHook(a: string, b: string): Promise<boolean> {
  const [to, other] = await Promise.all([a, b].map(file => readlink(file).catch(() => null)))

  return to !== null || other !== null ? to === other : isSameFile(a, b)
}

/** Whether a hook still holds what was given the name `aside` too, by what the system tells of a file nobody may read: one file, or a copy, which has its time and size. */
async function isStillThere(hook: string, aside: string): Promise<boolean> {
  try {
    if (await isOneFile(hook, aside)) return true
    const [one, copy] = [await stat(hook), await stat(aside)]
    if (await isBusy(hook)) return one.size === copy.size && Math.abs(one.mtimeMs - copy.mtimeMs) < 10
  } catch {
    // A link that leads to nothing, say.
  }

  return isSameHook(hook, aside).catch(() => false)
}

/** Takes what has the name `hook` away where `isIt` says that is what may go; anything else gets the name back, and it is false. */
async function takeAway(hook: string, isIt: (held: string) => Promise<boolean>): Promise<boolean> {
  const held = besideOf(hook)
  try {
    await renameOver(hook, held)
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return true
    throw err
  }
  const isGone = await isIt(held).catch(() => false)
  if (!isGone) await alsoNamed(held, hook)
  await unlink(held).catch(() => {})

  return isGone
}

/** Moves a person's hook aside, over nothing that has that name by now, nor with another hook that has taken its place (T-127). */
async function moveAside(hook: string) {
  const aside = asideOf(hook)
  await alsoNamed(hook, aside).catch(async (err: NodeJS.ErrnoException) => {
    throw err.code === 'EEXIST' ? new Error(ct('init.hookTaken', { file: hook, aside })) : await heldOr(hook, err)
  })
  try {
    if (await takeAway(hook, held => isSameHook(held, aside))) return
  } catch (err) {
    // Not to be moved: it has its own name still, and that one alone again, also where nobody may read it now (T-273).
    if (await isStillThere(hook, aside)) await retryHeld(() => unlink(aside))
    throw await heldOr(hook, err as NodeJS.ErrnoException)
  }
  throw new HookLeftError(new OtherHookError(), ct('uninstall.asideStays', { aside, file: hook }))
}

/** An empty file: what holds a hook's name for the one to come, and nothing of a person's. */
const isEmpty = async (file: string) => (await lstat(file)).isFile() && !(await stat(file)).size

/**
 * Renames `from` to `hook`, a name nothing has: OtherHookError where something has it, or takes it meanwhile (T-127).
 * An empty file takes the name first, which the system allows only where it is free. That file has a second name too:
 * what another program writes into it up to the last moment is still there under that one, and gets the name.
 *
 * The limit: a hook another program renames into place in the instant between the last look at the empty file and the
 * rename over it is lost, for Node has no rename that refuses a name that is taken (T-127). A link would refuse it, but
 * a file system may have none; there the empty file has no second name either, and a hook written into it in that same
 * instant is lost too.
 */
async function nameHook(from: string, hook: string) {
  const second = besideOf(hook)
  let isStuck = false
  await (await open(second, 'wx')).close()
  try {
    await alsoNamed(second, hook).catch((err: NodeJS.ErrnoException) => {
      throw err.code === 'EEXIST' ? new OtherHookError() : err
    })
    try {
      await renameOver(from, hook, async () => {
        if (!(await isEmpty(hook).catch(() => false))) throw new OtherHookError()
      })
    } catch (err) {
      await takeAway(hook, isEmpty).catch(() => (isStuck = true))
      throw err
    }
    if (await isEmpty(second)) return
    await alsoNamed(hook, from)
    await renameOver(second, hook)
    throw new OtherHookError()
  } finally {
    // An empty file another program keeps here: the second name is how the next setting up knows it for init's (T-273).
    if (!isStuck) await unlink(second).catch(() => {})
  }
}

/** The names besideOf gave, the file writeAtomic fills for one of them included: whose process, and whether it is that file. */
const LEFT = /^\.(\d+)\.[0-9a-f]{8}(\.\d+\.[0-9a-f]{8}\.tmp)?$/

/** The names beside `hook` that a run of init's gave (besideOf). */
async function namesBeside(hook: string): Promise<{ file: string; pid: number; isHalf: boolean }[]> {
  const names = await readdir(dirname(hook)).catch(() => [] as string[])

  return names.flatMap(name => {
    const found = name.startsWith(basename(hook)) ? LEFT.exec(name.slice(basename(hook).length)) : null

    return found ? [{ file: join(dirname(hook), name), pid: Number(found[1]), isHalf: !!found[2] }] : []
  })
}

/** The second name of the empty file that holds the hook's name for init's (nameHook), where another program kept that from being finished (T-273); null for any other hook, a person's empty one too. */
async function placeHeld(hook: string): Promise<string | null> {
  if (!(await isEmpty(hook).catch(() => false))) return null
  for (const { file } of await namesBeside(hook)) if ((await isEmpty(file).catch(() => false)) && (await isStillThere(hook, file))) return file

  return null
}

/** Takes such an empty file away, both names; it throws while another program still has it. */
async function clearPlace(hook: string) {
  const second = await placeHeld(hook)
  if (!second) return
  await takeAway(hook, isEmpty).catch(async (err: NodeJS.ErrnoException) => {
    throw await heldOr(hook, err)
  })
  await unlink(second).catch(() => {})
}

/** Whether the hook and the one moved aside are the one file, with both names: a setting up was stopped between the two (T-273). Nothing is lost with either name. */
async function isAsideToo(hook: string): Promise<boolean> {
  const aside = asideOf(hook)
  try {
    return [await lstat(hook), await lstat(aside)].every(one => one.isFile()) && (await isOneFile(hook, aside))
  } catch {
    return false
  }
}

/** Whether the process with this id runs, as far as the system says; one of another account's does. */
function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0)

    return true
  } catch (err) {
    return (err as NodeJS.ErrnoException).code !== 'ESRCH'
  }
}

/** How old a name of a run's must be before it is taken for a leftover, by whether its process runs: another may have its number by now. */
const LEFT_MS = { ended: 60_000, runs: 3_600_000 }

/**
 * Takes away the names an earlier run left beside init's hook as it was ended by force (T-271), or could not take away
 * itself; with `ownOnly`, those of this run alone. What another run may still be at work with is left, and so is what
 * holds anything that is not in the hook, or in the one moved aside: a person's words, say. The hook is not touched.
 */
async function clearLeft(file: string, now: number, ownOnly = false) {
  const hook = (await linkedFile(file).catch(() => null)) ?? file
  const second = await placeHeld(hook)
  const bare = (text: string | null) => (text?.includes(SH_START) ? hookWith(text, 'acme') : null)
  for (const { file: left, pid, isHalf } of await namesBeside(hook)) {
    // The next setting up knows the empty file in the hook's place by it.
    if (left === second) continue
    try {
      if (pid !== process.pid && (ownOnly || now - (await lstat(left)).ctimeMs < LEFT_MS[isRunning(pid) ? 'runs' : 'ended'])) continue
      const isInits = async () => {
        const text = await lookedInto(left)
        if (text !== null && commandOfOwn(text) !== null) return true

        return bare(text) !== null && bare(text) === bare(await lookedInto(hook))
      }
      const isOurs = isHalf || (await isEmpty(left)) || (await isOneFile(left, hook).catch(() => false)) || (await isInits().catch(() => false)) || (await isSameHook(left, asideOf(hook)).catch(() => false))
      if (isOurs) await retryHeld(() => unlink(left))
    } catch {
      // In use, or gone: the next run looks again.
    }
  }
}

/**
 * Puts right what an earlier setting up left at the hook as another program had it, or as it was ended by force, before
 * anything is planned (T-273): an empty file of init's in the hook's place, a person's hook still aside for it, or the
 * one file with both names.
 */
async function tidyHook(hook: string, now: number) {
  if (await placeHeld(hook)) {
    const isMoved = await isMovedAside(hook)
    await clearPlace(hook)
    if (isMoved) await nameHook(asideOf(hook), hook)
  }
  if (await isAsideToo(hook)) await unlink(asideOf(hook))
  await clearLeft(hook, now)
}

/** Puts init's hook where there is none now, whole at once as writeAtomic does, with its `mode` from the start: git passes over one it may not execute (T-125). */
async function putHook(hook: string, text: string, mode = 0o755) {
  const temp = besideOf(hook)
  try {
    await writeAtomic(temp, text, { isPrivate: false })
    if (process.platform !== 'win32') await chmod(temp, mode)
    await nameHook(temp, hook).catch(async (err: Error) => {
      const why = await heldOr(hook, err as NodeJS.ErrnoException)
      throw [OtherHookError, HookHeldError].some(kind => why instanceof kind) ? why : new StoreError(ct('error.cannotWrite', { reason: err.message }), { cause: err })
    })
  } finally {
    await unlink(temp).catch(() => {})
  }
}

/**
 * Puts `text` in the place of init's own hook, whose text was `was` when it was last read: OtherHookError, with
 * nothing written over, where another program has put its own there since (T-127). Through a link, the file it leads to.
 */
async function replaceHook(file: string, was: string, text: string, run: InstallEnv['run'], mode?: number) {
  const hook = (await linkedFile(file)) ?? file
  // One that cannot be read throws: only a text that was read is another's.
  const isOwn = (held: string) =>
    hookText(held).then(now => now === was, (err: unknown) => {
      if (err instanceof NotUtf8Error) return false
      throw err
    })
  // A second name of one that is forbidden could not be taken away again.
  if (process.platform === 'win32' && (await isForbidden(hook))) throw new StoreError(ct('init.hookRights', { file: hook }))
  // init's has a second name meanwhile: it is back if this fails, and what is written into it up to the last moment is seen.
  const own = besideOf(hook)
  await alsoNamed(hook, own).catch(async (err: NodeJS.ErrnoException) => {
    throw await whyNotReplaced(hook, err)
  })
  const temp = besideOf(hook)
  // Windows renames over no file marked read-only: unmarked for that moment, and marked again where it stays (T-257).
  const { mode: had, mtimeMs, size } = await stat(own)
  const isMarked = process.platform === 'win32' && !(had & 0o200)
  // Where a file has one name only, the second one is a copy, which does not show what is written into the hook: the open file does.
  const isOne = await isOneFile(hook, own)
  let opened: Awaited<ReturnType<typeof open>> | null = null
  let tries = 0
  let isKept = false
  const until = Date.now() + REPLACE_MS
  const check = async () => {
    if (Date.now() > until) throw new HookHeldError(hook, new Error('EBUSY'))
    if (!(await isOwn(hook))) throw (await isThere(hook)) ? new OtherHookError() : new HookGoneError(ct('init.hookGone', { file: hook }))
    // Windows may not rename over a file that is open, this one included: then without that last look.
    if (opened && ++tries > 5) {
      await opened.close()
      opened = null
    }
  }
  const put = (retries?: number) => retryHeld(() => rename(temp, hook), check, retries)
  try {
    if (!isOne) opened = await onceFree(hook, () => open(hook, 'r'))
    await writeAtomic(temp, text, { isPrivate: false })
    if (process.platform !== 'win32') await chmod(temp, mode ?? 0o755)
    // In one step, so that a push finds the one or the other at every moment (T-257): without a hook, or with an empty
    // one, git would push what nobody checked. The limit is nameHook's: one renamed into place since this last look is lost.
    if (isMarked)
      await chmod(hook, had | 0o200).catch((err: NodeJS.ErrnoException) => {
        throw ['EPERM', 'EACCES'].includes(err.code ?? '') ? new StoreError(ct('init.hookRights', { file: hook }), { cause: err }) : err
      })
    await put(process.platform === 'win32' ? 5 : undefined)
      .catch(async (err: NodeJS.ErrnoException) => {
        if (process.platform !== 'win32' || !['EPERM', 'EACCES', 'EBUSY'].includes(err.code ?? '')) throw err
        if (!(isOne && (await renameByGit(temp, hook, own, run)))) await put()
      })
      .catch(async (err: Error) => {
        throw [OtherHookError, HookGoneError, HookHeldError, UnreadFileError].some(kind => err instanceof kind) ? err : await whyNotReplaced(hook, err)
      })
    const late = await opened?.readFile()
    if (late && !late.equals(await readFile(own))) await writeFile(own, late)
    let why: unknown = new OtherHookError()
    try {
      if (await isOwn(own)) return
    } catch (err) {
      // Nobody may read the old one now, which no longer matters where its time and size say that nothing was written into it.
      const now = await stat(own)
      if (now.mtimeMs === mtimeMs && now.size === size) return
      why = err
    }
    await renameOver(own, hook).catch((err: unknown) => {
      isKept = true
      throw new LateTextError(hook, own, err)
    })
    throw why
  } finally {
    await opened?.close()
    // Held shut, it is known by its second name.
    const isBack = isMarked && (await isOwn(hook).catch(() => isOneFile(hook, own).catch(() => false)))
    for (const one of isKept ? [temp] : [temp, own]) await retryHeld(() => unlink(one)).catch(() => {})
    if (isBack) await chmod(hook, had).catch(() => {})
  }
}

/**
 * replaceHook, with the time and the read-only mark the hook had. The time init's hook first came there stays:
 * isMovedAside goes by it, should the record be lost later. The mark is the person's (T-257).
 */
async function rewriteHook(file: string, was: string, text: string, run: InstallEnv['run']) {
  const had = await stat(file)
  await replaceHook(file, was, text, run)
  await utimes(file, had.atime, had.mtime).catch(() => {})
  await chmod(file, had.mode & 0o200 ? 0o755 : 0o555)
}

/**
 * Why init's hook cannot be replaced now, or null (T-257): found out before anything else is changed, by putting the text
 * it has in its place. One that is not init's is for the run itself to tell. On Windows alone: nowhere else is a file that is
 * in use in the way.
 */
async function hookInTheWay(changes: Change[], ie: InstallEnv): Promise<Error | null> {
  for (const change of changes) {
    if (change.kind !== 'prepush') continue
    try {
      const text = await hookText(change.file)
      const next = text?.includes(SH_START) ? hookWith(text, change.command) : null
      if (text === null || next === null || next === text) continue
      await rewriteHook(change.file, text, text, ie.run)
    } catch (err) {
      // Deleted this very moment: the run puts one in.
      if (!(err instanceof HookGoneError)) return err instanceof OtherHookError ? new Error(ct('init.hookAppeared', { file: change.file })) : (err as Error)
    }
  }

  return null
}

/** Whether two names are of one file, and not of a copy. One that has no second name is not, whatever number a file system gives it. */
async function isOneFile(a: string, b: string): Promise<boolean> {
  const [one, other] = [await stat(a, { bigint: true }), await stat(b, { bigint: true })]

  return one.nlink > 1n && one.ino === other.ino && one.dev === other.dev
}

/** Gives a person's hook init moved aside its name again, over init's own at most: never over another one there now (T-126). */
async function nameBack(hook: string) {
  await clearPlace(hook)
  if (await isOtherHook(hook)) throw new OtherHookError()
  const own = besideOf(hook)
  const hasOwn = await isThere(hook)
  if (hasOwn) {
    await alsoNamed(hook, own)
    if (!(await takeAway(hook, async held => !(await isOtherHook(held))))) {
      await unlink(own)
      throw new OtherHookError()
    }
  }
  try {
    await nameHook(asideOf(hook), hook)
  } catch (err) {
    // As it was: without either, git would run none.
    if (hasOwn) await alsoNamed(own, hook).catch(() => {})
    throw err
  } finally {
    if (hasOwn) await unlink(own).catch(() => {})
  }
}

/** What to do about a person's hook that did not get its name back, for `reason`. */
async function howToNameBack(hook: string, reason: string): Promise<string> {
  const at = { aside: asideOf(hook), file: hook }

  return isOtherHook(hook).then(
    isOther => (isOther ? ct('uninstall.asideStays', at) : ct('init.asideStuck', { ...at, reason })),
    () => ct('init.asideHeld', at),
  )
}

/**
 * Why init may not put its hook where one is, or null (T-126): the name a person's would be moved to is taken, and what
 * has it would be written over; theirs runs a hook of that name, and would call itself; or it is init's, changed so that
 * the line to update cannot be told. `text` is the hook's.
 */
async function hookTaken(file: string, text: string | null, command: string): Promise<string | null> {
  if (text?.includes(SH_START)) return hookWith(text, command) === null ? ct('init.hookChanged', { file, line: runCheck(command) }) : null
  if (!(await isThere(file))) return null
  if ((await isThere(asideOf(file))) && !(await placeHeld(file)) && !(await isAsideToo(file))) return ct('init.hookTaken', { file, aside: asideOf(file) })
  const isRunningIt = text?.split('\n').some(line => !/^\s*#/.test(line) && line.includes('pre-push.local'))

  return isRunningIt ? ct('init.hookRunsLocal', { file }) : null
}

// ── git's alias for the check, in the project's own git settings ──

/**
 * Runs `git config --local` with `args` in `repo`, again where it fails (T-278, untilAnswered). `isSettled`: nothing is
 * left to do. What git printed; null where the value asked for is not set, or there is no such file; NoAnswerError where
 * git cannot say, or do it. Not set is only what git itself says so, with exit 1 and not a word.
 */
async function gitConfig(repo: string, args: string[], run: InstallEnv['run'], { isSettled = async () => false, isOnce = false }: { isSettled?: () => Promise<boolean>; isOnce?: boolean } = {}): Promise<string | null> {
  const isReading = args[0] === '--get'
  const isNotSet = async ({ said, code }: NoAnswer) => {
    if (!isReading) return false
    if (!said && code === 1) return true
    const file = await gitConfigFile(repo)

    return !!file && !(await isThere(file))
  }
  const once = async (): Promise<Answer> => {
    const said = await ask(run, ['git', 'config', '--local', ...args], repo, isNotSet)

    // A change that did not come about is never "nothing to do", with or without a word why.
    return said.is === 'none' && !isReading ? { is: 'unknown', said: '', code: 1 } : said
  }
  const answer = await untilAnswered(once, {
    isHeld: async () => isGitHeld(await gitConfigFile(repo)),
    isOnce,
    settled: async () => ((await isSettled()) ? { is: 'value', value: '' } : null),
  })
  if (answer.is === 'unknown') throw new NoAnswerError(await gitSays(answer, await gitConfigFile(repo)))

  return answer.is === 'value' ? answer.value : null
}

/** The project's git alias pm, or null where it has none; NoAnswerError where git cannot say, which is not the same. */
export const aliasOf = (repo: string, run: InstallEnv['run'], isOnce = false) => gitConfig(repo, ['--get', 'alias.pm'], run, { isOnce })

/** Another program set the alias while this run was at it: what it set stays (T-278). */
class AliasMeanwhileError extends Error {
  constructor() {
    super(ct('init.aliasMeanwhile'))
  }
}

/** Sets the project's git alias pm to `to`, or takes it out (null), where it is `from` still. */
async function setAlias(repo: string, from: string | null, to: string | null, run: InstallEnv['run']) {
  const isSettled = async () => {
    const now = await aliasOf(repo, run, true)
    if (now !== to && now !== from) throw new AliasMeanwhileError()

    return now === to
  }
  await gitConfig(repo, to === null ? ['--unset', 'alias.pm'] : ['alias.pm', to], run, { isSettled })
}

/** What goes between a file's own text and a section added after it: a blank line, and no more than needed. */
export function separatorFor(text: string): string {
  if (!text.length || text.endsWith('\n\n')) return ''

  return text.endsWith('\n') ? '\n' : '\n\n'
}

/** Where our section starts and its end mark stands, or null. A start mark whose end is gone does not take in what a person wrote up to the next section (T-126). */
function blockIn(text: string, [startMark, endMark] = [START, END]): { at: number; end: number } | null {
  const first = text.indexOf(startMark)
  const end = first < 0 ? -1 : text.indexOf(endMark, first)

  return end < 0 ? null : { at: text.lastIndexOf(startMark, end), end }
}

/** Our section as a text has it, marks and all, with \n line ends; null where there is none. */
export function blockText(text: string): string | null {
  const ours = blockIn(text)

  return ours && withLf(text.slice(ours.at, ours.end + END.length))
}

/** A text with our section put in: an older one of ours replaced in place, else added at the top or after a blank line. */
export function withBlock(text: string, block: string, atTop = false): string {
  const ours = blockIn(text)
  if (ours) return `${text.slice(0, ours.at)}${block}${text.slice(ours.end + END.length)}`
  if (atTop) return `${block}\n${text}`

  return `${text}${separatorFor(text)}${block}\n`
}

/** A text with our section taken out, and the separator init put before it (`sep`) when it is still there. */
export function withoutBlock(text: string, sep = ''): string {
  const ours = blockIn(text)
  if (!ours) return text
  const { at, end } = ours
  let from = at
  if (sep && text.slice(at - sep.length, at) === sep) from = at - sep.length
  let to = end + END.length
  if (text.slice(to, to + 2) === '\r\n') to += 2
  else if (text[to] === '\n') to += 1

  return text.slice(0, from) + text.slice(to)
}

// ── init's skill and workflow, where a person may have added to them (T-126) ──

/** The marks init's part of a file it writes whole stands between: the skill's, or the workflow's. */
const marksOf = (text: string): [string, string] => (text.includes(START) ? [START, END] : [SH_START, SH_END])
const withLf = (text: string) => text.replace(/\r\n/g, '\n')

/** Such a file in three: what stands above init's part (the skill's name and description), that part with its marks, and what is below. */
function partsOf(text: string, marks: [string, string]): { above: string; part: string; below: string } | null {
  const ours = blockIn(text, marks)

  return ours && { above: text.slice(0, ours.at), part: text.slice(ours.at, ours.end + marks[1].length), below: text.slice(ours.end + marks[1].length) }
}

/**
 * `now` with init's part as `next` has it, or taken out (`next` null), and every other byte as it is; null where init's
 * part is none of what it `wrote`, so that a person's words may be in it. A file with nothing added gives `next`, or ''.
 */
function whereOursIs(now: string, wrote: string[], next: string | null): string | null {
  if (wrote.some(one => withLf(one) === withLf(now))) return next ?? ''
  const marks = marksOf(wrote[0]!)
  const own = partsOf(now, marks)
  const from = own && wrote.map(one => partsOf(one, marks)).find(one => one && one.part === withLf(own.part))
  if (!own || !from) return null
  const as = (text: string) => (own.part.includes('\r\n') ? text.replace(/\n/g, '\r\n') : text)
  const to = next === null ? { above: '', part: '' } : partsOf(next, marks)!
  const above = own.above.startsWith(as(from.above)) ? as(to.above) + own.above.slice(as(from.above).length) : own.above
  if (next !== null) return above + as(to.part) + own.below
  const rest = above + (own.below.startsWith(as(from.below)) ? own.below.slice(as(from.below).length) : own.below)

  return rest.trim() ? rest : ''
}

const claudeOf = new WeakMap<InstallEnv, Promise<Answer>>()

/**
 * How long a run waits in all for a Claude Code that says nothing (T-291): up to `there` for what it came to do, and up to
 * `all` with its way back, which so has some time left whatever went before. An answer costs nothing, however slow.
 */
const SILENCE_MS = { there: 23_000, all: 30_000 }
const silenceOf = new WeakMap<InstallEnv, { spent: number; isWayBack: boolean }>()
const silenceIn = (ie: InstallEnv) => {
  const known = silenceOf.get(ie) ?? { spent: 0, isWayBack: false }
  silenceOf.set(ie, known)

  return known
}

/** ie.run for Claude Code: each question has the time it is given or what is left of SILENCE_MS; with none left it is not asked, which is no answer too. */
const runClaude = (ie: InstallEnv): Run => async (argv, cwd, ms = MCP_MS, onFail) => {
  const silence = silenceIn(ie)
  const left = (silence.isWayBack ? SILENCE_MS.all : SILENCE_MS.there) - silence.spent
  if (left < 1_000) {
    onFail?.('', null)

    return null
  }
  const began = Date.now()

  return ie.run(argv, cwd, Math.min(ms, left), (said, code, isMissing) => {
    if (code === null && !isMissing) silence.spent += Math.max(0, Date.now() - began)
    onFail?.(said, code, isMissing)
  })
}

/**
 * The Claude Code init and uninstall run: `claude` on PATH, else the one the desktop app bundles (desktopClaude: a
 * desktop user has no `claude` on PATH, T-50), by its full path; none where there is neither. One that is there and does
 * not answer `--version` is no answer (T-278). Asked once per InstallEnv, until there is an answer.
 */
function askClaude(ie: InstallEnv, cwd: string): Promise<Answer> {
  const known = claudeOf.get(ie)
  if (known) return known
  const version = (program: string, isOnce = false) => untilAnswered(() => ask(runClaude(ie), [program, '--version'], cwd, why => !!why.isMissing, 15_000), { isOnce })
  const found = (async (): Promise<Answer> => {
    // Where there is another to ask, one that says nothing does not take the time for it.
    const bundled = desktopClaude(ie.env)
    const named = await version('claude', !!bundled)
    if (named.is === 'value') return { is: 'value', value: 'claude' }
    const own: Answer = bundled ? await version(bundled) : { is: 'none' }
    if (own.is === 'value') return { is: 'value', value: bundled! }
    const unknown = named.is === 'unknown' ? named : own
    if (unknown.is === 'unknown') claudeOf.delete(ie)

    return unknown
  })()
  claudeOf.set(ie, found)

  return found
}

/** askClaude for what only runs it, and looks at what came of that: null where there is none, or it does not answer. */
export async function claudeProgram(ie: InstallEnv, cwd: string): Promise<string | null> {
  const found = await askClaude(ie, cwd)

  return found.is === 'value' ? found.value : null
}

/** What `claude mcp get project-pm` says; '' where it fails though the file it keeps its servers in has one: a server of the person's is never taken for none (T-278). */
function askMcp(ie: InstallEnv, claude: string, cwd: string): Promise<Answer> {
  return untilAnswered(async () => {
    const said = await ask(runClaude(ie), [claude, 'mcp', 'get', 'project-pm'], cwd, () => false, MCP_MS)
    if (said.is !== 'unknown') return said
    const inFile = await mcpInFile(ie)
    if (inFile.is !== 'none') return inFile.is === 'value' ? { is: 'value', value: '' } : said

    return said.code === null ? said : { is: 'none' }
  })
}

/** Why Claude Code gave no answer, and what to do. */
const claudeSays = ({ said }: NoAnswer) => ct(said ? 'init.claudeCannot' : 'init.claudeNoAnswer', { reason: said.replace(/\s*\n\s*/g, ' ') })

/**
 * How Claude Code starts the MCP server: as `self`, except npx on Windows, which is a .cmd file that Claude Code
 * starts only through `cmd /c` (git's sh, which runs the hooks and the alias, finds npx as it is).
 */
export function mcpLauncher(self: string[], platform: NodeJS.Platform = process.platform): string[] {
  return platform === 'win32' && self[0] === 'npx' ? ['cmd', '/c', ...self] : self
}

export function binPath(env: NodeJS.ProcessEnv): string {
  return join(paths(env).bin, `project-pm-${VERSION}${process.platform === 'win32' ? '.exe' : ''}`)
}

/** Every change init would make for this project, why some it would not, and how the settings start this program. */
export async function planInstall(ref: ProjectRef, ie: InstallEnv, options: { ci: boolean; isForReal?: boolean }): Promise<{ changes: Change[]; notes: string[]; command: string; hook: string | null; hookRead: string | null; left: string[] }> {
  const changes: Change[] = []
  const notes: string[] = []
  const log = await readLog(ie.env)
  /** What a first setup goes on without, as what it needs to know got no answer: it is said as not done (T-278). Over an older setup that stops the run, before anything is changed: the older part would stay. */
  const left: string[] = []
  const goWithout = (line: string, why: string) => {
    if (log.entries.some(e => e.project === ref.key)) throw new NoAnswerError(why)
    left.push(line)
  }
  const repo = (await localRealpath(ref.path)) ?? ref.path
  // Asked while nothing is changed yet: a broken link stops init here (T-113).
  const linkOf = async (file: string): Promise<{ link?: Link }> => {
    const to = await linkedFile(file)

    return to ? { link: { to, isOutside: !isInside(to, repo) } } : {}
  }
  const bin = binPath(ie.env)
  const self = ie.exe ? [bin] : ie.self
  if (ie.exe) changes.push({ kind: 'copy', file: bin, from: ie.exe })
  const command = shCommand(self)
  const claudeHome = claudeDir(ie)
  const found = await askClaude(ie, ref.path)
  const claude = found.is === 'value' ? found.value : null
  const hasClaude = claude !== null
  // A desktop mod from v1.1 on uses the core's tools (E2): the MCP server and the hooks go in beside it (the hooks
  // stand aside in its desktop sessions). An older mod serves its own tools under the same names (3.7).
  const settingsFile = join(claudeHome, 'settings.json')
  // Read first: settings that cannot be read, or understood, do not say that no mod is installed (T-126).
  const settings = settingsIn(settingsFile, await checkReadable(settingsFile))
  const isOldMod = isModInstalled(ie, settings) && !isModOnCore(ie, settings)
  if (found.is === 'none') notes.push(ct('init.noClaude'))
  else if (found.is === 'unknown') goWithout(ct('init.mcpLeft', { why: claudeSays(found) }), claudeSays(found))
  if (isOldMod) notes.push(ct('init.modInstalled'))
  else {
    // Without a claude command nothing is added for the mod to use: init.noClaude says how it goes on (T-164).
    if (hasClaude && isModInstalled(ie, settings)) notes.push(ct('init.modOnCore'))
    if (claude) {
      const existing = await askMcp(ie, claude, ref.path)
      if (existing.is === 'unknown') goWithout(ct('init.mcpLeft', { why: claudeSays(existing) }), claudeSays(existing))
      else if (existing.is === 'value' && !log.entries.some(e => e.kind === 'mcp')) notes.push(ct('init.mcpTaken'))
      else {
        // What is listed is what may be written over (T-291): what an earlier look of this run saw stands.
        // Where init has put none in, one that is there by the next look came meanwhile.
        await listFirst(ie, 'mcp', async () => (existing.is === 'none' && !log.entries.some(e => e.kind === 'mcp') ? existing : mcpNow(ie, ref.path, existing)))
        changes.push({ kind: 'mcp', command: [...mcpLauncher(self), 'mcp'] })
      }
    }
    changes.push({ kind: 'hooks', file: settingsFile, command, ...(await linkOf(settingsFile)) })
  }
  // 2.1: the PM keeps nothing in the project, but a .project-pm/ folder someone made there must not reach git.
  const kept = await localRealpath(join(ref.path, '.project-pm'))
  if (kept && existsSync(kept) && (await ask(ie.run, ['git', 'check-ignore', '-q', '.project-pm/'], ref.path, why => why.code === 1)).is === 'none') notes.push(ct('init.gitignoreHint'))
  // v1.0's section in AGENTS.md goes; CLAUDE.md gets the section itself, in place of v1.0's @AGENTS.md line when it has one.
  for (const old of retiredOf(log, ref)) {
    // Read now, as CLAUDE.md below: one that leads off this machine's disks, or cannot be read, stops init before anything is changed.
    const link = await linkOf(old.file)
    await textOf(old.file)
    changes.push({ kind: 'retire', file: old.file, ...link })
  }
  const claudeFile = join(ref.path, 'CLAUDE.md')
  // Read now: a committed CLAUDE.md that leads off this machine's disks (T-39), or one that cannot be read (T-122), stops
  // init before anything is changed. So does each file below.
  const claudeLink = await linkOf(claudeFile)
  await textOf(claudeFile)
  changes.push({ kind: 'text', file: claudeFile, block: claudeSection(), ...claudeLink })
  // Init's record of the skill or the workflow says what it wrote there; so does what it would write now.
  const wroteTo = (file: string, text: string) => log.entries.flatMap(e => (e.kind === 'whole' && e.file === file && typeof e.text === 'string' ? [e.text, text] : []))
  const skill = join(claudeHome, 'skills', 'project-pm', 'SKILL.md')
  const skillLink = await linkOf(skill)
  const skillNow = await lookedInto(skill)
  if (skillNow !== null && !skillNow.includes(START)) notes.push(ct('init.skillTaken', { file: skill }))
  else {
    const text = skillText()
    const wrote = wroteTo(skill, text)
    if (skillNow !== null && wrote.length && whereOursIs(skillNow, wrote, text) === null) notes.push(ct('init.partChanged', { file: skill, end: END }))
    else changes.push({ kind: 'whole', file: skill, text, ...skillLink, ...(wrote.length ? { wrote } : {}) })
  }
  const alias = await aliasOf(ref.path, ie.run)
  const folder = await hooksFolder(ie, ref.path)
  if (folder.is === 'none') goWithout(ct('init.checkLeft', { why: ct('init.gitRefused') }), ct('init.gitRefused'))
  else if (folder.is === 'unknown') {
    const why = await gitSays(folder, await gitConfigFile(ref.path))
    goWithout(ct('init.checkLeft', { why }), why)
  }
  const hooksDir = folder.is === 'value' ? folder.value : null
  const hook = hooksDir && join(hooksDir, 'pre-push')
  if (hook && options.isForReal) await tidyHook(hook, ie.now)
  const hookRead = hook && (await checkReadable(hook, log.entries.some(e => e.project === ref.key) ? hookText : lookedInto))
  if (hook) {
    const taken = await hookTaken(hook, hookRead, command)
    if (taken) notes.push(taken)
    else changes.push({ kind: 'prepush', file: hook, command, ...(await hooksWhere(hooksDir!, ref, ie)) })
  }
  const aliasValue = `!${command}`
  const isOurAlias = log.entries.some(e => e.kind === 'alias' && e.repo === ref.path)
  if (alias && alias !== aliasValue && !isOurAlias) notes.push(ct('init.aliasTaken', { command: `${command} skip "…"` }))
  else {
    await listFirst(ie, aliasIn(ref.path), async () => setTo(alias))
    changes.push({ kind: 'alias', repo: ref.path, value: aliasValue })
  }
  if (options.ci) {
    const workflow = join(ref.path, '.github', 'workflows', 'project-pm-qa.yml')
    const link = await linkOf(workflow)
    const now = await lookedInto(workflow)
    if (now !== null && !now.includes(SH_START)) notes.push(ct('init.ciTaken', { file: workflow }))
    else {
      const text = ciTemplate()
      const wrote = [...wroteTo(workflow, text), text]
      if (now !== null && whereOursIs(now, wrote, text) === null) notes.push(ct('init.partChanged', { file: workflow, end: SH_END }))
      else changes.push({ kind: 'whole', file: workflow, text, ...link, wrote })
    }
  }

  return { changes, notes, command, hook, hookRead, left }
}

/** The folder git takes the hooks of the repository at `cwd` from now. */
const hooksFolder = (ie: InstallEnv, cwd: string) => askGitFolder(ie.run, ['--git-path', 'hooks'], cwd)

/** hooksFolder where nothing can be told without it: null where there is none, NoAnswerError where git does not say. */
async function gitHooksDir(ie: InstallEnv, cwd: string): Promise<string | null> {
  const folder = await hooksFolder(ie, cwd)
  if (folder.is === 'unknown') throw new NoAnswerError(await gitSays(folder, await gitConfigFile(cwd)))

  return folder.is === 'value' ? folder.value : null
}

/** The core's version the project's settings start now (installedCoreVersion), by the hooks folder git uses and the settings folder Claude Code does (T-143). The desktop mod asks the same (hooks/setup.ts coreVersionNow). */
export async function installedVersion(ref: ProjectRef, ie: InstallEnv, log: InstallLog): Promise<string | null> {
  const hooksDir = hookMayTell(log, ref.key) ? await gitHooksDir(ie, ref.path) : null

  return installedCoreVersion(log, ref.key, { hook: hooksDir && join(hooksDir, 'pre-push'), settings: join(claudeDir(ie), 'settings.json') })
}

/** Where git's hooks folder lies when it is not the repository's own (core.hooksPath, T-107), for init to say; nothing when it is. */
async function hooksWhere(hooksDir: string, ref: ProjectRef, ie: InstallEnv): Promise<{ where?: 'tree' | 'outside' }> {
  const common = await askGitFolder(ie.run, ['--git-common-dir'], ref.path)
  if (common.is === 'unknown') throw new NoAnswerError(await gitSays(common, await gitConfigFile(ref.path)))
  const isIn = (folder: string) => {
    const rel = relative(resolve(folder), resolve(hooksDir))

    return !isAbsolute(rel) && !/^\.\.(?:[\\/]|$)/.test(rel)
  }
  if (common.is === 'none' || isIn(common.value)) return {}

  return { where: isIn(ref.path) ? 'tree' : 'outside' }
}

/** The AGENTS.md sections v1.0's init wrote for this project, as its log keeps them. */
export function retiredOf(log: InstallLog, ref: ProjectRef): (Done & { kind: 'text' })[] {
  return log.entries.filter((e): e is Done & { kind: 'text' } => e.kind === 'text' && e.project === ref.key && basename(e.file) === 'AGENTS.md')
}

/** How a change reads in init's list: the file and what goes in, and for a link the file it leads to. */
export function describe(change: Change): string {
  const link = 'link' in change ? change.link : undefined

  return describeOne(change) + (link && 'file' in change ? ct(link.isOutside ? 'init.linkOutside' : 'init.link', { file: change.file, target: link.to }) : '')
}

function describeOne(change: Change): string {
  switch (change.kind) {
    case 'copy':
      return ct('init.copy', { file: change.file })
    case 'mcp':
      return ct('init.mcp', { command: `claude mcp add --scope user project-pm -- ${shCommand(change.command)}` })
    case 'text':
      return ct('init.text', { file: change.file, lines: change.block.split('\n').map(line => `    + ${line}`).join('\n') })
    case 'whole':
      return ct('init.whole', { file: change.file })
    case 'hooks':
      return ct('init.hooks', { file: change.file, events: Object.keys(HOOK_EVENTS).join(', '), command: `${change.command} hook claude-code <event>` })
    case 'prepush':
      return ct('init.prepush', { file: change.file }) + (change.where ? ct(change.where === 'tree' ? 'init.prepushInTree' : 'init.prepushOutside', { folder: dirname(change.file) }) : '')
    case 'alias':
      return ct('init.alias', { value: change.value })
    case 'retire':
      return ct('init.retire', { file: change.file })
  }
}

/** Where a copy of a file goes, in the core's own backups folder. */
async function backupPath(ie: InstallEnv, file: string): Promise<string> {
  const backup = join(paths(ie.env).home, 'backups', String(ie.now), `${Math.random().toString(36).slice(2, 8)}-${basename(file)}`)
  await mkdir(dirname(backup), { recursive: true, mode: 0o700 })

  return backup
}

async function backupOf(ie: InstallEnv, file: string): Promise<string | undefined> {
  if (!existsSync(file)) return undefined
  const backup = await backupPath(ie, file)
  await copyFile(file, backup)

  return backup
}

async function sha256Of(file: string): Promise<string> {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(file)) hash.update(chunk as Buffer)

  return hash.digest('hex')
}

/** Whether two files hold the same bytes; false when `b` is not there. */
async function isSameFile(a: string, b: string): Promise<boolean> {
  const [one, other] = [await stat(a), await stat(b).catch(() => null)]

  return !!other?.isFile() && one.size === other.size && (await sha256Of(a)) === (await sha256Of(b))
}

/** What a program that was running when another took its place is called until it can be deleted. */
const MOVED_ASIDE = /^project-pm-.*\.old-[0-9a-f]{8}$/

/**
 * Whether another program is certainly using `file` now (T-167). Windows gives a program that runs, and one there is no
 * right to delete, the same refusal (EPERM); only of the first does it say, asked to open it for writing, that it is busy.
 */
async function isInUse(file: string): Promise<boolean> {
  if (process.platform !== 'win32') return false
  try {
    await (await open(file, 'r+')).close()

    return false
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'EBUSY'
  }
}

/** Moves the program `file`, which is in use and so cannot be deleted, aside: where it is now, or null. It runs on, and nothing starts it by that name. */
async function moveRunningAside(file: string): Promise<string | null> {
  const aside = `${file}.old-${randomBytes(4).toString('hex')}`

  return rename(file, aside).then(() => aside, () => null)
}

/**
 * Deletes the program `file`, or moves it aside where it is in use: where it is then, or null where it is deleted. One
 * held for a moment, as by a virus scanner, is tried again for about two seconds (T-195), but only while the file there
 * is the one first tried: a program put in its place meanwhile is not this one to delete. Whether it is in use is asked
 * once: a hold that comes up between the tries must not get a file moved that there is no right to delete. Throws why it
 * could not be.
 */
async function removeProgram(file: string): Promise<string | null> {
  const which = () => lstat(file, { bigint: true }).then(s => `${s.dev}:${s.ino}:${s.size}:${s.mtimeNs}`, (err: NodeJS.ErrnoException) => (err.code === 'ENOENT' ? null : undefined))
  const first = await which()
  let aside: string | null = null
  let failure: unknown
  let isRunning: boolean | undefined
  await retryHeld(
    async () => {
      try {
        await rm(file, { force: true })
      } catch (err) {
        failure = err
        isRunning ??= isThisProgram(file) || (await isInUse(file))
        aside = isRunning ? await moveRunningAside(file) : null
        if (!aside) throw err
      }
    },
    async () => {
      if (!failure) return
      const now = await which()
      if (now !== null && (now === undefined || now !== first)) throw failure
    },
    // 27 waits of 10 ms, each 5 ms longer than the one before: 2 s in all.
    27,
  )

  return aside
}

/** Deletes the programs moved aside that nothing runs any more; the rest wait for the next time. */
async function clearMovedAside(folder: string) {
  for (const name of await readdir(folder).catch(() => [])) if (MOVED_ASIDE.test(name)) await unlink(join(folder, name)).catch(() => {})
}

/**
 * Puts a copy of the program `from` at `to` (T-115). The copy is made whole beside it and renamed into place. Windows
 * lets nothing take the place of a program that is running, a session's MCP server say, but does let it be renamed:
 * it is moved aside and runs on. When that fails too, the program there stays, and the error says what to do.
 */
async function placeProgram(from: string, to: string) {
  const temp = `${to}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`
  let aside: string | null = null
  try {
    await copyFile(from, temp)
    if (process.platform !== 'win32') await chmod(temp, 0o700)
    const handle = await open(temp, 'r+')
    await flush(handle).finally(() => handle.close())
    const isThere = existsSync(to)
    try {
      await rename(temp, to).catch(async () => {
        if (isThere) {
          const name = `${to}.old-${randomBytes(4).toString('hex')}`
          await rename(to, name)
          aside = name
        }
        await renameOver(temp, to)
      })
    } catch (err) {
      if (aside) await renameOver(aside, to)
      throw isThere ? new Error(ct('init.programInUse', { file: to, reason: (err as Error).message })) : err
    }
  } finally {
    await unlink(temp).catch(() => {})
  }
}

/**
 * Why a text is no JSON object, without a word of what is in it: the parser's own reason may quote it, and a value there
 * may be a key of the person's (T-125). What it says of the syntax alone is kept, else the place, where it says one.
 */
function plainReason(reason: string): string {
  if (/^(?:JSON Parse error: )?(?:not a JSON object|Expected|Bad |Unterminated|Exponent part|No number|Unexpected (?:end|EOF|non-whitespace))[^"]*$/.test(reason)) return reason

  return ['not valid JSON', /\bat position \d+(?: \(line \d+ column \d+\))?$/.exec(reason)?.[0]].filter(Boolean).join(' ')
}

/** Claude Code's settings. A person writes them by hand: `hooks`, and whatever is in it, may be of any shape (T-126). */
type Settings = { hooks?: unknown; enabledPlugins?: Record<string, unknown> } & Record<string, unknown>

/**
 * The settings a text of Claude Code's holds, none for an empty one. Throws UnreadFileError for one that is no JSON
 * object: what is set in it cannot be told, nor kept (T-126).
 */
function settingsIn(file: string, text: string | null): Settings {
  if (!text?.trim()) return {}
  const found = projectIn(text)
  if ('value' in found) return found.value as Settings
  throw new UnreadFileError(ct('install.settingsDamaged', { file, reason: plainReason(found.reason) }))
}

const isRecord = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value)

/** The hooks of one group of an event's list; none where it is no group, or holds no list of them. */
const hooksIn = (group: unknown): unknown[] => (isRecord(group) && Array.isArray(group.hooks) ? group.hooks : [])

/** Whether a hook of a group's is one of ours: its command is this program or an older copy of it, on a Claude Code event. */
function isOurHook(hook: unknown, ours: string): boolean {
  const command = isRecord(hook) ? hook.command : undefined

  return typeof command === 'string' && (command.startsWith(`${ours} hook claude-code `) || /project-pm[^ ]* hook claude-code /.test(command))
}

/** Whether any event of the settings has a hook of ours. */
const hasOurHook = (settings: Settings, ours: string) => isRecord(settings.hooks) && Object.values(settings.hooks).some(groups => Array.isArray(groups) && groups.some(group => hooksIn(group).some(h => isOurHook(h, ours))))

/** The events a settings file's text has a hook of ours on. */
export function hookEventsIn(file: string, text: string | null, ours: string): string[] {
  const { hooks } = settingsIn(file, text)

  return isRecord(hooks) ? Object.keys(hooks).filter(event => hasOurHook({ hooks: { [event]: hooks[event] } }, ours)) : []
}

/**
 * What of our hooks in a settings file's text is not as init writes it (T-125), by event, each part by its name
 * (`Stop: command, timeout`); none for an unedited one, whichever of the commands `ours` starts it. Every version since
 * v1.0.0 has written the same: a group of its own for each of HOOK_EVENTS, with its matcher and `type` and `command`
 * alone. A person's own hook in a group of ours is no edit: it stays where it is.
 */
export function hookEdits(file: string, text: string | null, ours: string[]): string[] {
  const { hooks } = settingsIn(file, text)
  const edits: string[] = []
  for (const [event, groups] of Object.entries(isRecord(hooks) ? hooks : {})) {
    const found = new Set<string>()
    const wanted = Object.hasOwn(HOOK_EVENTS, event) ? HOOK_EVENTS[event as keyof typeof HOOK_EVENTS] : null
    for (const group of Array.isArray(groups) ? groups : []) {
      for (const hook of hooksIn(group).filter(h => ours.some(one => isOurHook(h, one)))) {
        const { matcher = '', hooks: _, ...ofGroup } = group as Record<string, unknown>
        const { type, command, ...ofHook } = hook as Record<string, unknown>
        if (wanted !== null && matcher !== wanted) found.add('matcher')
        if (type !== 'command') found.add('type')
        if (wanted === null || !ours.some(one => command === `${one} hook claude-code ${event}`)) found.add('command')
        for (const name of [...Object.keys(ofGroup), ...Object.keys(ofHook)]) found.add(name)
      }
    }
    if (found.size) edits.push(`${event}: ${[...found].join(', ')}`)
  }

  return edits
}

/**
 * Settings with our hook entries put in (replacing older ones of ours) or only taken out. What is no hook of ours stays
 * as it is, whatever its shape (T-126); a value that is no list where our entries go makes way for them.
 */
export function withHooks(settings: Settings, ours: string, put: boolean): Settings {
  if (!put && !isRecord(settings.hooks)) return { ...settings }
  const events: Record<string, unknown> = isRecord(settings.hooks) ? { ...settings.hooks } : {}
  for (const [event, groups] of Object.entries(events)) {
    if (!Array.isArray(groups)) continue
    const left = groups.flatMap((group: unknown) => {
      const kept = hooksIn(group).filter(h => !isOurHook(h, ours))
      if (kept.length === hooksIn(group).length) return [group]

      return kept.length ? [{ ...(group as object), hooks: kept }] : []
    })
    if (left.length || !groups.length) events[event] = left
    else delete events[event]
  }
  if (put) {
    for (const [event, matcher] of Object.entries(HOOK_EVENTS)) {
      const groups = events[event]
      events[event] = [...(Array.isArray(groups) ? groups : []), { matcher, hooks: [{ type: 'command', command: `${ours} hook claude-code ${event}` }] }]
    }
  }
  const next: Settings = { ...settings, hooks: events }
  if (!Object.keys(events).length) delete next.hooks

  return next
}

/** Settings our entries were taken out of, with what they took the place of put back: a value of a person's that was no list, as init's copy (`was`) has it (T-126). */
function withOddHooks(rest: Settings, was: Settings): Settings {
  if (!isRecord(was.hooks)) return rest.hooks === undefined && was.hooks !== undefined ? { ...rest, hooks: was.hooks } : rest
  const hooks = rest.hooks ?? {}
  if (!isRecord(hooks)) return rest
  const odd = Object.entries(was.hooks).filter(([event, value]) => event in HOOK_EVENTS && !Array.isArray(value) && !(event in hooks))

  return odd.length ? { ...rest, hooks: { ...hooks, ...Object.fromEntries(odd) } } : rest
}

// ── Claude Code's MCP entry, as it stands (T-125) ──

/** The person's own settings of Claude Code, which hold its user-scope MCP servers. */
const claudeJson = (ie: InstallEnv) => join(ie.env.CLAUDE_CONFIG_DIR?.trim() || ie.home, '.claude.json')

/** Whether what `claude mcp get` says of project-pm is about a setting of one folder, which is not init's. */
const isOfFolder = (said: string) => /Scope:\s*(Local|Project)\b/i.test(said)

/** How long Claude Code has to answer about its servers. */
const MCP_MS = 20_000

type McpEntry = Record<string, unknown>
/** No telling what the server is, and why: `isShut` where the file Claude Code keeps it in cannot be read, or understood; `said` is what Claude Code says of one that file does not show. */
type McpUnknown = { is: 'unknown'; why: string; isShut?: boolean; said?: string }
/** The project-pm server of the person's own scope: what is set in it, that there is none, or that it cannot be told, which is neither (T-291). */
export type McpNow = { is: 'value'; value: McpEntry } | { is: 'none' } | McpUnknown

/** The server as the file Claude Code keeps it in has it: with all that is set in it, which `claude mcp get` does not say. */
async function mcpInFile(ie: InstallEnv): Promise<McpNow> {
  const file = claudeJson(ie)
  try {
    const { mcpServers } = settingsIn(file, await textOf(file))
    const entry = isRecord(mcpServers) ? mcpServers['project-pm'] : undefined

    return isRecord(entry) ? { is: 'value', value: entry } : { is: 'none' }
  } catch (err) {
    return { is: 'unknown', why: err instanceof Error ? err.message : String(err), isShut: true }
  }
}

/** mcpInFile, and where that file shows none, what Claude Code says (`told`, where it has said it just now): it may keep it elsewhere. */
export async function mcpNow(ie: InstallEnv, cwd: string, told?: Answer): Promise<McpNow> {
  const inFile = await mcpInFile(ie)
  if (inFile.is !== 'none') return inFile
  const claude = await askClaude(ie, cwd)
  if (claude.is === 'unknown') return { is: 'unknown', why: claudeSays(claude) }
  const began = Date.now()
  const answer = told ?? (claude.is === 'value' ? await askMcp(ie, claude.value, cwd) : claude)
  if (answer.is === 'unknown') return { is: 'unknown', why: claudeSays(answer) }
  // No answer in time is not "there is none".
  if (claude.is === 'value' && answer.is === 'none' && Date.now() - began >= MCP_MS - 500) return { is: 'unknown', why: ct('install.mcpSlow', { seconds: MCP_MS / 1000 }) }

  return answer.is === 'value' && answer.value && !isOfFolder(answer.value) ? { is: 'unknown', why: ct('install.mcpUnseen', { file: claudeJson(ie) }), said: answer.value } : { is: 'none' }
}

/** What is set where init writes: the server, or the text of a git alias. */
type SetNow = McpNow | { is: 'value'; value: string }

/** The server ('mcp'), and the git alias of each project (aliasIn), as they were when a run first listed that it would replace them. */
const listedFirst = new WeakMap<InstallEnv, Map<string, SetNow>>()
const aliasIn = (repo: string) => `alias ${repo}`
const setTo = (alias: string | null): SetNow => (alias === null ? { is: 'none' } : { is: 'value', value: alias })

/** Keeps how `what` is as it is listed; what an earlier look of this run saw stands. */
async function listFirst(ie: InstallEnv, what: string, look: () => Promise<SetNow>) {
  const listed = listedFirst.get(ie) ?? new Map<string, SetNow>()
  listedFirst.set(ie, listed)
  if (!listed.has(what)) listed.set(what, await look())
}

/** Throws `meanwhile` where `what`, looked at just before it is written, is not as it was listed (T-291). Said once: what is listed next is what is there then. */
function sureAsListed(ie: InstallEnv, what: string, now: SetNow, meanwhile: Error) {
  const listed = listedFirst.get(ie)?.get(what)
  listedFirst.get(ie)?.delete(what)
  if (listed && !isAsListed(listed, now)) throw meanwhile
}

/** Whether it is still as it was listed. A server that could not be told then was listed as that. */
function isAsListed(listed: SetNow, now: SetNow): boolean {
  if (listed.is === 'unknown' && listed.said === undefined) return true
  // Whether it is connected now is no setting of it.
  const plain = (one: SetNow) => (one.is === 'value' ? (typeof one.value === 'string' ? one.value : inFull(one.value)) : one.is === 'unknown' ? (one.said ?? '').replace(/^\s*Status:.*$/m, '') : null)

  return listed.is === now.is && isDeepStrictEqual(plain(listed), plain(now))
}

/** The server is not as this run found it or left it: what another program, or the person, set meanwhile stays (T-291). */
class McpMeanwhileError extends Error {
  constructor() {
    super(ct('init.mcpMeanwhile'))
  }
}

/** An entry in full: what Claude Code leaves out, or writes out, where nothing is set. */
const inFull = (entry: Record<string, unknown>): Record<string, unknown> => ({ type: 'stdio', args: [], env: {}, ...entry })

/**
 * What of an MCP entry is not as init has Claude Code write it for `command` (T-125), each part by its name, never with
 * its value (`env` may hold a key of the person's); none for an unedited one. Every version since v1.0.0 has run the
 * same `claude mcp add`: a command, its arguments, and nothing else.
 */
export function mcpEdits(entry: Record<string, unknown>, [program, ...args]: string[]): string[] {
  const { type, command, args: now, env, ...more } = inFull(entry)
  const names = isRecord(env) ? Object.keys(env) : null

  return [
    ...(type === 'stdio' ? [] : ['type']),
    ...(command === program ? [] : ['command']),
    ...(isDeepStrictEqual(now, args) ? [] : ['args']),
    ...(names?.length === 0 ? [] : [names ? `env ${names.join(' ')}` : 'env']),
    ...Object.keys(more),
  ]
}

/**
 * What a person changed in the MCP entry since init wrote it with `command`, as mcpEdits names it. Init wrote the one of a
 * settings folder that is in use again for the program its hooks there start, which may be an older one (T-143).
 */
function mcpChanges(entry: Record<string, unknown>, ie: InstallEnv, log: InstallLog, command: string[]): string[] {
  const { command: program, args } = inFull(entry)
  const words = [program, ...(Array.isArray(args) ? args : [])]
  const settings = join(claudeDir(ie), 'settings.json')
  const hooks = log.entries.find((e): e is Done & { kind: 'hooks' } => e.kind === 'hooks' && relative(e.file, settings) === '')
  const isOfHooks = !!hooks && words.every(word => typeof word === 'string') && ['', 'cmd /c '].some(by => shCommand(words) === `${by}${hooks.command} mcp`)

  return mcpEdits(entry, isOfHooks ? words : command)
}

/**
 * Whether an MCP entry is one init put in, in any version (T-291), and nothing in it was changed since: as with the git
 * alias, one the person changed is theirs. It is what the log says of it (`command`), or the hooks (T-143), but for the
 * version's number, which an update that could not be put back leaves another of; or a program in the core's own folder.
 */
function isOurMcp(entry: McpEntry, ie: InstallEnv, log: InstallLog, command: string[]): boolean {
  const { command: program, args } = inFull(entry)
  const words: unknown[] = [program, ...(Array.isArray(args) ? args : [])]
  if (!words.every((word): word is string => typeof word === 'string') || mcpEdits(entry, words).length) return false
  const plain = (text: string) => text.replace(/\d+\.\d+\.\d+/g, '#')
  const hooks = log.entries.filter((e): e is Done & { kind: 'hooks' } => e.kind === 'hooks' && relative(e.file, join(claudeDir(ie), 'settings.json')) === '')
  if (plain(words.join('\0')) === plain(command.join('\0'))) return true
  if (hooks.some(e => ['', 'cmd /c '].some(by => plain(shCommand(words)) === plain(`${by}${e.command} mcp`)))) return true

  return words.length === 2 && words[1] === 'mcp' && /^project-pm-\d+\.\d+\.\d+(?:\.exe)?$/i.test(basename(words[0]!)) && isInside(words[0]!, paths(ie.env).bin)
}

/** The log's entry of `kind` for this project, or for the whole computer, that `isIt` says is the one: the person agreed to that setting. */
export const recorded = <K extends Done['kind']>(log: InstallLog, ref: ProjectRef, kind: K, isIt: (e: Done & { kind: K }) => boolean) =>
  log.entries.find((e): e is Done & { kind: K } => e.kind === kind && (!e.project || e.project === ref.key) && isIt(e as Done & { kind: K }))

/**
 * What a person changed of a setting init made, and this change of init's would write over (T-125, T-141), in words that
 * hold no value of it, and the name of the copy kept of it first; null where they changed nothing, or init has no record of
 * the setting. Changed is what is neither as the log says it was set up, nor as this version would write it. `hookRead`:
 * our pre-push, where the caller has read it already.
 */
export async function changedSince(change: Change, ref: ProjectRef, ie: InstallEnv, log: InstallLog, hookRead?: string | null): Promise<{ why: string; copy?: string } | null> {
  const isAt = (file: string) => (e: { file: string }) => relative(e.file, file) === ''
  switch (change.kind) {
    case 'mcp': {
      const old = recorded(log, ref, 'mcp', () => true)
      if (!old) return null
      const now = await mcpNow(ie, ref.path)
      // Init stops at a file it cannot read, so nothing of that is copied (T-149).
      if (now.is === 'unknown') return { why: ct('update.askUnread', { reason: now.why }), ...(now.isShut ? {} : { copy: MCP_SAID_COPY }) }
      const edits = now.is === 'value' && mcpEdits(now.value, change.command).length ? mcpChanges(now.value, ie, log, old.command) : []

      return edits.length ? { why: ct('update.askChanged', { what: edits.join(', ') }), copy: MCP_COPY } : null
    }
    case 'hooks': {
      const old = recorded(log, ref, 'hooks', isAt(change.file))
      const edits = old ? hookEdits(change.file, await textOf(change.file), [old.command, change.command]) : []

      return edits.length ? { why: ct('update.askChanged', { what: edits.join('; ') }), copy: basename(change.file) } : null
    }
    case 'text': {
      const old = recorded(log, ref, 'text', isAt(change.file))
      const now = old ? blockText((await textOf(change.file)) ?? '') : null

      return now === null || now === old!.block || now === change.block ? null : { why: ct('update.askEdited'), copy: basename(change.file) }
    }
    case 'prepush': {
      // Several projects may share a hooks folder (core.hooksPath), and `entries` has one record of the file: that of the
      // project set up last. Whichever it names, what is there was agreed to (T-137).
      const olds = log.entries.flatMap(e => (e.kind === 'prepush' && isAt(change.file)(e) ? [e.command] : []))
      const now = !olds.length ? null : hookRead === undefined ? await hookText(change.file) : hookRead

      return !now?.includes(SH_START) || isCheckOf(now, [...olds, change.command]) ? null : { why: ct('update.askChanged', { what: ct('update.checkLine') }), copy: basename(change.file) }
    }
    case 'alias': {
      const old = recorded(log, ref, 'alias', e => e.repo === change.repo)
      const now = old ? await aliasOf(change.repo, ie.run) : null

      return now === null || now === old!.value || now === change.value ? null : { why: ct('update.askEdited'), copy: ALIAS_COPY }
    }
    default:
      return null
  }
}

/** A change with why the person is asked about it first. */
export const askLine = (change: Change, why: string) => ct('update.ask', { what: describe(change).split('\n')[0]!.replace(/^• /, ''), why })

/** That what was changed is copied to the backups before it is written over, and where: `copies` are the names. */
export const keptFirst = (copies: string[], ie: InstallEnv) => ct('update.keptFirst', { what: copies.join(', '), backups: join(paths(ie.env).home, 'backups') })

/** `claude mcp add`'s arguments for an entry it can write whole; null for one that has more set in it, which takes add-json. */
function mcpAddOf(entry: Record<string, unknown>): string[] | null {
  const { type, command, args, env, ...more } = inFull(entry)
  const isText = (value: unknown): value is string => typeof value === 'string'
  if (type !== 'stdio' || !isText(command) || !Array.isArray(args) || !args.every(isText) || !isRecord(env) || !Object.values(env).every(isText) || Object.keys(more).length) return null

  return ['project-pm', ...Object.entries(env).flatMap(([name, value]) => ['-e', `${name}=${value}`]), '--', command, ...args]
}

/** Has Claude Code take the server out. Throws where it gives no answer and the server is there still; else what it was asked may well be done. */
async function takeMcpOut(ie: InstallEnv, claude: string, cwd: string) {
  const removed = await ask(runClaude(ie), [claude, 'mcp', 'remove', '--scope', 'user', 'project-pm'], cwd, () => false, MCP_MS)
  if (removed.is === 'unknown' && removed.code === null && (await mcpInFile(ie)).is === 'value') throw new NoAnswerError(claudeSays(removed))
}

/** Has Claude Code hold `entry` again as it was before this run, which put in one for `wrote`, and looks whether it does: it may keep less of it. */
async function putMcpBack(entry: McpEntry, ie: InstallEnv, cwd: string, wrote: string[]) {
  const now = await mcpInFile(ie)
  const isBack = (one: McpNow) => one.is === 'value' && isDeepStrictEqual(inFull(one.value), inFull(entry))
  if (isBack(now)) return
  if (now.is === 'unknown') throw new Error(now.why)
  if (now.is === 'value' && mcpEdits(now.value, wrote).length) throw new McpMeanwhileError()
  const claude = (await claudeProgram(ie, cwd)) ?? 'claude'
  const add = mcpAddOf(entry)
  if (now.is === 'value') await takeMcpOut(ie, claude, cwd)
  const added = await ask(runClaude(ie), [claude, 'mcp', ...(add ? ['add', '--scope', 'user', ...add] : ['add-json', '--scope', 'user', 'project-pm', JSON.stringify(entry)])], cwd, () => false, MCP_MS)
  if (isBack(await mcpInFile(ie))) return
  throw added.is === 'unknown' && added.code === null ? new NoAnswerError(claudeSays(added)) : new Error(ct('init.mcpNotBack'))
}

/** The names of copies in the core's own backups folder: of the MCP entry, of what Claude Code says of one its file does not show, and of the git alias. */
const MCP_COPY = 'project-pm-mcp.json'
const MCP_SAID_COPY = 'project-pm-mcp.txt'
const ALIAS_COPY = 'git-alias-pm.txt'

/** Keeps what is in no file of its own as the other backups are kept, for the person alone to read (it may hold a key), and says where. */
async function keepText(name: string, text: string, ie: InstallEnv): Promise<string> {
  const copy = await backupPath(ie, name)
  await writeAtomic(copy, `${text}\n`)

  return copy
}

/** How to set the git alias back to `value`, which is kept in a file and not said: it may hold a key (T-149). */
const howToSetAlias = (value: string, ie: InstallEnv) =>
  keepText(ALIAS_COPY, value, ie).then(
    copy => ct('init.howAlias', { copy }),
    () => ct('init.howNoCopy'),
  )

const keepMcp = (entry: Record<string, unknown>, ie: InstallEnv) => keepText(MCP_COPY, JSON.stringify(entry, null, 2), ie)

/**
 * What to do about an entry that could not be put back: the command that does it where it is just as init wrote it for
 * one of the commands in `wrote`; where a person had changed anything in it, an argument included, where it is kept (its
 * values are not said: any of them may be a key, T-137).
 */
async function howToPutMcpBack(entry: Record<string, unknown>, ie: InstallEnv, wrote: string[][]): Promise<string> {
  const own = wrote.find(command => !mcpEdits(entry, command).length)
  if (own) return ct('init.howRun', { command: `claude mcp add --scope user project-pm -- ${shCommand(own)}` })
  const file = claudeJson(ie)
  try {
    return ct('init.howMcp', { copy: await keepMcp(entry, ie), file })
  } catch {
    return ct('init.howNoCopy')
  }
}

/**
 * What a run did, for its way back. At the pre-push hook (T-127): moved a person's aside, where it is still, and put init's
 * own there. At the MCP server and the git alias: began to replace it (`isBegun`). At the server (T-149): where it kept
 * what Claude Code said of one it could not read. `isBack`: this is that way back.
 */
type Trace = { isMoved?: boolean; isPut?: boolean; isBegun?: boolean; mcpSaid?: string; isBack?: boolean; late?: LateTextError }

/** Applies one change and says what it left for uninstall; `prior` is the file's text just before, `isMoved` whether a person's hook was moved aside now, `isOurs` whether init's part was told in a file it writes whole, `note` what there is to say (none is logged). */
export async function apply(listed: Change, ie: InstallEnv, ref: ProjectRef, trace: Trace = {}): Promise<Done & { prior?: string | null; isMoved?: boolean; isOurs?: boolean; note?: string }> {
  const at = ie.now
  const { link: _link, ...change } = listed as Change & { link?: Link }
  switch (change.kind) {
    case 'copy': {
      await mkdir(dirname(change.file), { recursive: true, mode: 0o700 })
      await clearMovedAside(dirname(change.file))
      // The same program is there already, and may be running: another project was set up with it (T-115).
      if (change.from !== change.file && !(await isSameFile(change.from, change.file))) await placeProgram(change.from, change.file)
      if (process.platform !== 'win32') await chmod(change.file, 0o700)

      return { ...change, at, root: paths(ie.env).home }
    }
    case 'mcp': {
      const claude = (await claudeProgram(ie, ref.path)) ?? 'claude'
      const told = await askMcp(ie, claude, ref.path)
      const now = await mcpNow(ie, ref.path, told)
      if (now.is === 'unknown' && now.said === undefined) throw now.isShut ? new Error(now.why) : new NoAnswerError(now.why)
      if (!trace.isBack) {
        sureAsListed(ie, 'mcp', now, new McpMeanwhileError())
        // Taken out and added anew, it keeps nothing a person set in it: a copy is kept first (T-137). Of one its file does
        // not show, that is what Claude Code says of it; where the file cannot be read, it is left alone (T-149).
        if (now.is === 'unknown') trace.mcpSaid = await keepText(MCP_SAID_COPY, now.said!, ie)
        else if (now.is === 'value' && mcpEdits(now.value, change.command).length) await keepMcp(now.value, ie)
      }
      trace.isBegun = true
      if (now.is !== 'none') await takeMcpOut(ie, claude, ref.path)
      const added = await ask(runClaude(ie), [claude, 'mcp', 'add', '--scope', 'user', 'project-pm', '--', ...change.command], ref.path, () => false, MCP_MS)
      // Done, and only its answer not read: it is there, as written.
      const put = added.is === 'value' ? null : await mcpInFile(ie)
      if (put && !(put.is === 'value' && !mcpEdits(put.value, change.command).length)) throw added.is === 'unknown' && added.code === null ? new NoAnswerError(claudeSays(added)) : new Error(ct('init.mcpFailed'))

      return { ...change, at, existed: false }
    }
    case 'text': {
      const prior = await textOf(change.file)
      const backup = await backupOf(ie, change.file)
      const isReplacing = prior !== null && prior.includes(START)
      const after = withBlock(prior ?? '', change.block, change.atTop)
      await writeThrough(change.file, after)

      return { ...change, at, existed: prior !== null, backup, after, sep: change.atTop || isReplacing ? '' : separatorFor(prior ?? ''), root: ref.path, project: ref.key, prior }
    }
    case 'whole': {
      const { wrote, ...kept } = change
      const prior = await textOf(change.file)
      const isOurs = prior !== null && !!wrote
      const after = isOurs ? whereOursIs(prior, wrote, change.text) : change.text
      if (after === null) throw new Error(ct('init.partChanged', { file: change.file, end: marksOf(change.text)[1] }))
      const backup = await backupOf(ie, change.file)
      await writeThrough(change.file, after)
      const isProject = change.file.startsWith(ref.path)
      // Init's mark is in it, and no record of init's says which part is a person's.
      const note = backup && prior !== null && !isOurs && withLf(prior) !== change.text ? ct('init.skillRewritten', { file: change.file, backup, end: END }) : undefined

      return { ...kept, isOurs, note, at, existed: prior !== null, backup, after, root: isProject ? ref.path : ie.home, ...(isProject ? { project: ref.key } : {}), prior }
    }
    case 'hooks': {
      const prior = await textOf(change.file)
      const backup = await backupOf(ie, change.file)
      const after = `${JSON.stringify(withHooks(settingsIn(change.file, prior), change.command, true), null, 2)}\n`
      await writeThrough(change.file, after)

      return { ...change, at, existed: prior !== null, backup, after, root: ie.home, prior }
    }
    case 'prepush': {
      const prior = await hookText(change.file)
      const taken = await hookTaken(change.file, prior, change.command)
      if (taken) throw new Error(taken)
      // Asked before anything is changed: it may get no answer (T-287).
      const baseline = await remoteTips(ref.path, ie.run)
      const isOursAlready = prior !== null && prior.includes(SH_START)
      const isMoved = !isOursAlready && (await isThere(change.file))
      // Ours already, with the record of how it came there gone (init keeps an older record's word, T-122): one that
      // was moved aside for it goes back at uninstall.
      const hasAside = isOursAlready && (await isMovedAside(change.file))
      // The person may have changed the line init writes anew: a copy is kept first, as of the other files (T-149).
      if (isOursAlready && hookWith(prior, change.command) !== prior) await onceFree(change.file, () => backupOf(ie, change.file))
      if (isMoved) {
        await untilOldEnough(change.file)
        await moveAside(change.file).catch((err: Error) => {
          trace.isMoved = err instanceof HookLeftError
          throw err
        })
        trace.isMoved = true
      }
      try {
        if (isOursAlready) await rewriteHook(change.file, prior, hookWith(prior, change.command)!, ie.run)
        else await putHook(change.file, prePushScript(change.command))
        trace.isPut = true
        if (!isOursAlready && process.platform !== 'win32') await chmod(change.file, 0o755)
      } catch (err) {
        // Without init's hook, git would run none: the person's gets its name back (T-126).
        if (err instanceof LateTextError) [trace.isPut, trace.late] = [true, err]
        const left = isMoved ? await nameBack(change.file).then(() => null, (stuck: Error) => howToNameBack(change.file, stuck.message)) : null
        if (left !== null) throw new HookLeftError(err as Error, left)
        trace.isMoved = false
        throw err instanceof OtherHookError ? new Error(ct('init.hookAppeared', { file: change.file })) : err
      }

      const { where: _where, ...kept } = change

      return { ...kept, at, existed: isMoved || hasAside, baseline, project: ref.key, isMoved }
    }
    case 'alias': {
      const before = await aliasOf(change.repo, ie.run)
      sureAsListed(ie, aliasIn(change.repo), setTo(before), new AliasMeanwhileError())
      // As of the files: what it was is kept first (T-149).
      if (before !== null && before !== change.value) await keepText(ALIAS_COPY, before, ie)
      trace.isBegun = true
      await setAlias(change.repo, before, change.value, ie.run)
      trace.isPut = true

      return { ...change, at, existed: before !== null, ...(before !== null ? { before } : {}), project: ref.key }
    }
    case 'retire':
      // init undoes the old entry itself (it needs the log): nothing is applied here.
      throw new Error('retire is undone by init')
  }
}

/** Takes a file init made out again, and the folders it made for it that are now empty. */
async function removeMade(file: string, root: string | undefined) {
  await unlinkMade(file)
  if (root) await removeEmptyDirs(dirname(file), root)
}

/** init's skill and nothing else, in the words of any version. */
const OUR_SKILL = new RegExp(`^---\\nname: project-pm\\ndescription: .*\\n---\\n\\n${START}\\n(?:(?!${END})[^])*${END}\\s*$`)

/**
 * What the copy init made of a file held of a person's (T-126): the text without init's part, null where that is all
 * there was. With its record lost, init copies files that hold its part already, and that is not to be put back. The
 * same text for a copy without it, and for a skill or workflow that is not init's alone: that is put back as it was.
 */
function theirsIn(done: Done & { kind: 'text' | 'whole' | 'hooks' }, text: string): string | null {
  if (done.kind === 'whole') {
    const plain = text.replace(/\r\n/g, '\n')

    return OUR_SKILL.test(plain) || plain === ciTemplate() ? null : text
  }
  if (done.kind === 'hooks') {
    const settings = settingsIn(done.backup ?? done.file, text)
    if (!hasOurHook(settings, done.command)) return text
    const rest = withHooks(settings, done.command, false)

    return Object.keys(rest).length ? `${JSON.stringify(rest, null, 2)}\n` : null
  }
  if (!text.includes(START)) return text
  // A section that is the last thing in the file was put after a blank line of init's.
  const rest = withoutBlock(text, text.trimEnd().endsWith(END) ? '\n' : '')

  return rest.trim() ? rest : null
}

/** Takes init's part out of a skill or workflow it made: the file, unless a person added to it (T-126). */
async function undoWhole(done: Done & { kind: 'whole' }): Promise<string | void> {
  const now = await lookedInto(done.file)
  const marks = marksOf(done.text)
  if (now === null || !now.includes(marks[0])) return
  // An update that could not be put back may have left what this version writes.
  const rest = whereOursIs(now, [done.text, marks[0] === START ? skillText() : ciTemplate()], null)
  if (rest === null) throw new ByHandError(ct('uninstall.partLeft', { start: marks[0], end: marks[1] }))
  if (!rest) return removeMade(done.file, done.root)
  // What is added to a workflow needs init's `on` and `jobs`, unless it has its own: alone it would fail at every push.
  if (marks[0] === SH_START && !(/^["']?on["']?\s*:/m.test(rest) && /^jobs\s*:/m.test(rest))) throw new ByHandError(ct('uninstall.ciNeeded'))
  await writeThrough(done.file, rest)

  return ct('uninstall.addedKept', { file: done.file })
}

/** Undoes one change; a file nobody changed since init is left exactly as it was before init. `log`: what else init recorded, which may tell of an older server of its own. */
export async function undo(done: Done, ie: InstallEnv, log: InstallLog | null = null): Promise<string | void> {
  switch (done.kind) {
    case 'copy': {
      // Windows will not delete a program while it runs: this very one, when uninstall runs from the copy, or one that
      // another process runs, a session's MCP server say (T-167). Trying again would not help while that is open. Out of
      // the way it is in nobody's, a later setup's either, which deletes it (clearMovedAside).
      const aside = await removeProgram(done.file)
      if (aside) {
        const isSelf = isThisProgram(done.file)
        const said = { file: basename(done.file), folder: dirname(done.file) }
        // This very one ends in a moment, and is deleted then by its new name alone: a program that is set up meanwhile has
        // the old one. Where a session runs it too, it stays as above, which is no reason to open a note.
        const scheduled = isSelf ? deleteAfterExit(aside, ie.env, { show: false }) : null
        if (!scheduled) return ct(isSelf ? 'uninstall.deleteByHand' : 'uninstall.programInUse', said)
        discard(scheduled.note)

        return ct('uninstall.deleteLater', said)
      }
      await clearMovedAside(dirname(done.file))
      await removeEmptyDirs(dirname(done.file), done.root ?? dirname(done.file))
      return
    }
    case 'mcp': {
      const command = 'claude mcp remove --scope user project-pm'
      const now = await mcpNow(ie, ie.home)
      // Not there any more, or only as a setting of one folder, which is not init's (T-126).
      if (now.is === 'none') return
      // Whose it is cannot be told: it stays, and so does its record, for the next try (T-291).
      if (now.is === 'unknown') throw new ByHandError(`${ct('uninstall.mcpUnread', { reason: now.why })}${ct('uninstall.mcpLeft', { command })}`)
      if (!isOurMcp(now.value, ie, log ?? { version: VERSION, entries: [] }, done.command)) return ct('uninstall.mcpTheirs', { command })
      const claude = (await claudeProgram(ie, ie.home)) ?? 'claude'
      const removed = await runClaude(ie)([claude, 'mcp', 'remove', '--scope', 'user', 'project-pm'], ie.home, MCP_MS)
      if (removed === null && (await mcpInFile(ie)).is !== 'none') throw new ByHandError(ct('uninstall.mcpLeft', { command }))

      return
    }
    case 'text':
    case 'whole':
    case 'hooks': {
      const linked = await linkedFile(done.file)
      if (done.kind === 'whole' && !done.existed) return undoWhole(done)
      const now = await (done.kind === 'hooks' ? textOf : lookedInto)(done.file)
      if (now === null) return
      const copied = done.existed && done.backup ? await lookedInto(done.backup) : null
      const theirs = copied === null ? null : theirsIn(done, copied)
      const isMadeByInit = !done.existed || (copied !== null && theirs === null)
      const isCopyGone = done.existed && copied === null
      // A file init made that has become a link since is not removed: it loses what init put in, below.
      if (now === done.after && !isCopyGone && (done.existed || !linked)) {
        if (isMadeByInit && !linked) await removeMade(done.file, done.root)
        else if (isMadeByInit) await writeThrough(done.file, done.kind === 'hooks' ? '{}\n' : '')
        else if (theirs !== null && theirs !== copied) await writeThrough(done.file, theirs)
        else if (theirs !== null) {
          await copyFile(done.backup!, linked ?? done.file)
          if (done.kind !== 'hooks' && (theirs.includes(START) || theirs.includes(SH_START))) return ct('uninstall.putBackChanged', { file: done.file })
        }

        return
      }
      // Changed since init, or the copy to put back is gone: take out only what init put in.
      if (done.kind === 'whole') {
        if (!now.includes(START) && !now.includes(SH_START)) return
        if (now !== done.after || withLf(now) !== done.text) return [ct('uninstall.leftChanged', { file: done.file }), ...(theirs === null ? [] : [ct('uninstall.heldBefore', { backup: done.backup! })])].join(' ')
        if (linked) await writeThrough(done.file, '')
        else await removeMade(done.file, done.root)

        return ct('uninstall.backupGone', { file: done.file, backup: done.backup ?? '' })
      }
      if (done.kind === 'hooks') {
        const settings = settingsIn(done.file, now)
        const taken = withHooks(settings, done.command, false)
        const rest = copied !== null && hasOurHook(settings, done.command) ? withOddHooks(taken, settingsIn(done.backup!, copied)) : taken
        if (isMadeByInit && !linked && !Object.keys(rest).length) await removeMade(done.file, done.root)
        else await writeThrough(done.file, `${JSON.stringify(rest, null, 2)}\n`)

        return
      }
      const rest = withoutBlock(now, done.sep)
      if (rest.includes(START) || rest.includes(END)) throw new ByHandError(ct('uninstall.marksBroken', { file: done.file, start: START, end: END }))
      if (isMadeByInit && !linked && !rest.trim()) await removeMade(done.file, done.root)
      else if (rest !== now) await writeThrough(done.file, rest)

      return
    }
    case 'prepush': {
      const now = await lookedInto(done.file)
      const local = asideOf(done.file)
      if (now !== null && now.includes(SH_START)) {
        if (commandOfOwn(now) === null) {
          const rest = hookWithout(now, await isThere(local))
          if (rest === null) throw new ByHandError(ct('uninstall.hookChanged'))
          const { mode } = await stat(done.file)
          await writeThrough(done.file, rest)
          if (process.platform !== 'win32') await chmod(done.file, mode & 0o7777)

          return ct('uninstall.hookKept', { file: done.file })
        }
        await unlink(done.file)
      }
      const isAside = await isThere(local)
      // A person's from before init, or one that cannot be told from it with init's record lost: it is not made the hook.
      if (!done.existed) return isAside && !(await isThere(done.file)) ? ct('uninstall.asideLeft', { aside: local, file: done.file }) : undefined
      if (await isThere(done.file)) return isAside ? ct('uninstall.asideStays', { aside: local, file: done.file }) : undefined
      if (!isAside) return ct('uninstall.asideGone', { aside: local })
      await rename(local, done.file)

      return
    }
    case 'alias': {
      const now = await aliasOf(done.repo, ie.run)
      if (now !== done.value) return
      // One that is init's own was there because the record of it was lost (T-126).
      const before = done.before !== done.value ? done.before : undefined
      try {
        return await setAlias(done.repo, now, before ?? null, ie.run)
      } catch (err) {
        // Another program's own by now: as one that was there when this was asked.
        if (err instanceof AliasMeanwhileError) return
        const why = (err as Error).message
        if (before === undefined) throw new ByHandError(`${why} ${ct('uninstall.aliasLeft', { command: 'git config --local --unset alias.pm' })}`)
        // The value may hold a key: where it is kept is said, never the value (T-151).
        throw new ByHandError(`${why} ${ct('uninstall.aliasNotBack', { how: await howToSetAlias(before, ie) })}`)
      }
    }
    case 'retire':
      return
  }
}

/** Removes folders that are empty, from `dir` up to (not including) `stop`. */
async function removeEmptyDirs(dir: string, stop: string) {
  // One spelling for both (PROJECT_PM_HOME may be written with forward slashes on Windows).
  let at = resolve(dir)
  const end = resolve(stop)
  while (at.startsWith(end) && at.length > end.length) {
    try {
      if ((await readdir(at)).length) return
      await rmdir(at)
    } catch {
      return
    }
    at = dirname(at)
  }
}

/** The log of what init changed is there and cannot be read: nothing is set up or undone, for it alone says what was changed (T-120). */
export class UnreadLogError extends UnreadFileError {}

/** The log of what init changed; an empty one where there is none. Throws UnreadLogError for one that cannot be read, or holds no list of changes (T-122). */
export async function readLog(env: NodeJS.ProcessEnv): Promise<InstallLog> {
  const file = paths(env).installLog
  const log = await readJsonFile<InstallLog>(file).catch((err: Error) => {
    const reason = err.cause instanceof Error ? err.cause.message : ct('install.logDamaged')
    throw new UnreadLogError(ct('install.logUnread', { file, reason }), { cause: err })
  })
  if (log && !(Array.isArray(log.entries) && log.entries.every(e => !!e && typeof e === 'object'))) throw new UnreadLogError(ct('install.logUnread', { file, reason: ct('install.logDamaged') }))

  return log ?? { version: VERSION, entries: [] }
}

export async function writeLog(env: NodeJS.ProcessEnv, log: InstallLog) {
  if (!log.entries.length) {
    await rm(paths(env).installLog, { force: true })

    return
  }
  await writeAtomic(paths(env).installLog, `${JSON.stringify(log, null, 2)}\n`)
}

/** Another init, update or uninstall is changing this computer's settings: this one did not start (T-125). */
export class BusyInstallError extends StoreError {}

/**
 * Runs `fn`, which changes the settings and the log of it, while no other init, update or uninstall on this computer
 * does (T-125): the MCP server, Claude Code's hooks and the log belong to every project. It can take minutes, so the
 * lock is kept fresh meanwhile. Throws BusyInstallError when another holds it for longer than a wait is worth.
 */
export async function underInstallLock<T>(env: NodeJS.ProcessEnv, fn: () => Promise<T>): Promise<T> {
  const file = paths(env).installLog
  const lock = `${file}.lock`
  let hasStarted = false
  try {
    return await withLock(file, async () => {
      hasStarted = true
      const beat = setInterval(() => void utimes(lock, new Date(), new Date()).catch(() => {}), STALE_LOCK_MS / 5)
      try {
        return await fn()
      } finally {
        clearInterval(beat)
      }
    })
  } catch (err) {
    if (hasStarted || !existsSync(lock)) throw err
    throw new BusyInstallError(ct('install.busy'), { cause: err })
  }
}

/** `asks`: what the person changed and init writes over, by name (T-141); left out where init stopped before it looked. `isHeld`: it failed as another program uses the hook, a push say, and all is as it was (T-257). */
export type InitResult = { applied: Done[]; notes: string[]; failed: string[]; changes: string[]; asks?: string[]; isHeld?: true }

/** One step of the way back from an update that failed: `back` throws where it does not work, and `how` then says what a person can do (T-126). */
type WayBack = { what: string; back: () => Promise<unknown>; how: () => Promise<string> }

/** Deletes a file that may not be there. */
const unlinkMade = (file: string) =>
  unlink(file).catch((err: NodeJS.ErrnoException) => {
    if (err.code !== 'ENOENT') throw err
  })

/** What to do about a file that could not be put back: its text before, saved beside the backups, or that it is new. */
async function howToPutBack(ie: InstallEnv, file: string, before: string | null): Promise<string> {
  if (before === null) return ct('init.howMadeNow', { file })
  try {
    const copy = await backupPath(ie, file)
    await writeAtomic(copy, before)

    return ct('init.howCopy', { copy, file })
  } catch {
    return ct('init.howNoCopy')
  }
}

/**
 * How to put back what `change` is about to change (T-74), read before it runs: a file's text (or that it was not
 * there; a git hook someone else's file was moved aside for, moved back), a program not there yet removed, the MCP
 * server and the git alias as they were, with what a person had set in them (T-125). A v1.0 section taken out goes
 * back too: the log that is put back has it. `trace` is what this run does at the hook: one another program puts there
 * meanwhile is not this run's to take back (T-127).
 */
async function undoStepOf(change: Change, ie: InstallEnv, ref: ProjectRef, log: InstallLog, trace: Trace): Promise<WayBack> {
  const what = 'file' in change ? change.file : describe(change).replace(/^• /, '')
  switch (change.kind) {
    case 'copy': {
      const wasThere = existsSync(change.file)

      return { what, back: async () => (wasThere || change.from === change.file ? undefined : unlinkMade(change.file)), how: async () => ct('init.howMadeNow', { file: change.file }) }
    }
    case 'mcp': {
      const was = await mcpNow(ie, ref.path)
      /** One this run never began to replace is as it was (T-149). */
      const ifBegun = (back: () => Promise<unknown>) => async () => (trace.isBegun ? back() : undefined)
      /** What is there by now is this run's, or nothing: another's is not taken back (T-291). */
      const isOthers = async () => {
        const now = await mcpInFile(ie)

        return now.is === 'value' && mcpEdits(now.value, change.command).length > 0
      }
      if (was.is === 'unknown') {
        // What it held is not known: it starts the older program again, and that is not said to be all of it.
        const old = log.entries.find((e): e is Done & { kind: 'mcp' } => e.kind === 'mcp')
        let isSet = false
        const back = async () => {
          if (await isOthers()) throw new McpMeanwhileError()
          if (old) {
            await apply({ kind: 'mcp', command: old.command }, ie, ref, { isBack: true })
            isSet = true
          } else await undo({ ...change, at: ie.now }, ie)
          throw new Error(was.why)
        }

        const how = async () => `${old ? ct(isSet ? 'init.howMcpUnread' : 'init.howMcpUnset', { command: shCommand(old.command) }) : ''}${trace.mcpSaid ? ct('init.howMcpSaid', { copy: trace.mcpSaid }) : ''}`

        return { what, back: ifBegun(back), how }
      }
      if (was.is === 'value') return { what, back: ifBegun(() => putMcpBack(was.value, ie, ref.path, change.command)), how: () => howToPutMcpBack(was.value, ie, [...log.entries.flatMap(e => (e.kind === 'mcp' ? [e.command] : [])), change.command]) }

      // What it throws says what to run.
      const back = async () => {
        if (await isOthers()) throw new McpMeanwhileError()
        if ((await mcpInFile(ie)).is !== 'none') await undo({ ...change, at: ie.now }, ie)
      }

      return { what, back: ifBegun(back), how: async () => '' }
    }
    case 'alias': {
      const was = await aliasOf(change.repo, ie.run)

      const args = was === null ? ['--unset', 'alias.pm'] : ['alias.pm', was]
      // The command holds the value: said only where that is init's own, as one of the person's may hold a key (T-149).
      const isOwn = was === null || was === change.value || log.entries.some(e => e.kind === 'alias' && e.repo === change.repo && e.value === was)

      return {
        what,
        back: async () => {
          // One this run never began to write is as it was, or another program's, also where that set the same (T-291).
          if (!trace.isBegun) return
          const now = await aliasOf(change.repo, ie.run)
          if (now === was) return
          // What another program set, before this run got to it or after, stays (T-278).
          if (now !== change.value) {
            if (trace.isPut) throw new AliasMeanwhileError()

            return
          }
          await setAlias(change.repo, now, was, ie.run)
        },
        how: async () =>
          isOwn
            ? ct('init.howRun', { command: `git config --local ${args[0]} ${shCommand([args[1]!])}` })
            : howToSetAlias(was, ie),
      }
    }
    default: {
      const prior = await (change.kind === 'prepush' ? hookText : textOf)(change.file)
      // Its mode too (T-78): writeAtomic makes a new file, so a git hook would come back without its executable bits.
      const mode = prior === null ? null : (await stat(change.file)).mode & 0o7777
      const aside = asideOf(change.file)
      const wasThere = await isThere(change.file)

      const isMovedAside = async () => !!trace.isMoved && (await isThere(aside))

      return {
        what,
        back: async () => {
          if (await isMovedAside()) return nameBack(change.file)
          if (prior === null) {
            if (wasThere || change.kind === 'retire') return
            // One that appeared meanwhile is not this run's to take away (T-127).
            if (change.kind === 'prepush') await takeAway(change.file, async held => !(await isOtherHook(held)))
            else await unlinkMade(change.file)

            return
          }
          if (change.kind === 'prepush') {
            // A person's own hook is only ever moved aside: it is still there, as it was.
            if (!prior.includes(SH_START)) return
            let unread: unknown
            const now = await hookText(change.file).catch((err: unknown) => {
              if (!(err instanceof NotUtf8Error)) unread = err

              return null
            })
            const isGone = now === null && !(await isThere(change.file))
            // What stands there is as this run found it, or another program's: nothing of this run's is to be put back.
            if (!trace.isPut && !isGone) return
            const put = hookWith(prior, change.command)!
            if (isGone) await putHook(change.file, prior, mode ?? undefined)
            else if (unread) throw unread
            else if (now !== prior && now !== put) throw new OtherHookError()
            else if (now !== prior) await replaceHook(change.file, put, prior, ie.run, mode ?? undefined)
            if (mode !== null) await chmod(change.file, mode)
            // All but what was written into it meanwhile, which is beside it.
            if (trace.late) throw trace.late

            return
          }
          // One this run never got to change needs no writing, which may be what failed.
          if ((await textOf(change.file).catch(() => null)) !== prior) await writeThrough(change.file, prior)
          if (mode !== null && process.platform !== 'win32') await chmod(change.file, mode)
        },
        how: async () => {
          if (trace.late) return ct('init.howLateText', { copy: trace.late.copy, file: change.file })
          if (!(await isMovedAside())) return howToPutBack(ie, change.file, prior)

          return (await isOtherHook(change.file).catch(() => false)) ? ct('uninstall.asideStays', { aside, file: change.file }) : ct('init.howCopy', { copy: aside, file: change.file })
        },
      }
    }
  }
}

/** init: lists the changes, and what of the person's own they write over (T-141); with `yes`, applies them, records them, and checks Claude Code sees the server. */
export async function init(ref: ProjectRef, ie: InstallEnv, options: { yes: boolean; ci: boolean }, say: (text: string) => void): Promise<InitResult> {
  const refuse = (why: string): InitResult => {
    say(why)

    // A note too: the one-click setup shows a dry run's notes.
    return { applied: [], notes: [why], failed: [why], changes: [] }
  }
  if (ie.isPassing) return refuse(ct('init.npxCache'))
  // Run by the program in the core's own folder, there is no other to copy: another project's uninstall, which this one
  // waited for, may have taken it away (T-168). Every setting would start a program that is not there.
  if (ie.exe && !existsSync(ie.exe)) return refuse(ct('init.programGone', { file: ie.exe }))
  let plan: Awaited<ReturnType<typeof planInstall>>
  let log: InstallLog
  const asks: string[] = []
  const copies: string[] = []
  try {
    plan = await planInstall(ref, ie, { ci: options.ci, isForReal: options.yes })
    log = await readLog(ie.env)
    // As with each file above: where Claude Code keeps the MCP server cannot be read, what is set in it could be neither
    // told nor kept, so init stops here (T-149).
    if (plan.changes.some(change => change.kind === 'mcp')) settingsIn(claudeJson(ie), await textOf(claudeJson(ie)))
    for (const change of plan.changes) {
      const found = await changedSince(change, ref, ie, log, plan.hookRead)
      if (found) asks.push(askLine(change, found.why))
      if (found?.copy) copies.push(found.copy)
    }
  } catch (err) {
    if (err instanceof HookHeldError) return { ...refuse(ct('install.fileUnread', { file: err.file, reason: whyUnread(err.cause as NodeJS.ErrnoException) })), isHeld: true }
    if (err instanceof UnreadFileError || err instanceof NoAnswerError) return refuse(err.message)
    if (!(err instanceof BrokenLinkError)) throw err

    return refuse(ct('init.brokenLink', { reason: err.message }))
  }
  const { changes, notes } = plan
  if (!options.yes) notes.push(...plan.left)
  if (copies.length) notes.push(keptFirst(copies, ie))
  say(ct('init.heading', { project: ref.name, path: ref.path }))
  for (const change of changes) say(describe(change))
  for (const note of notes) say(`! ${note}`)
  const listed = changes.map(change => describe(change))
  // Items an older core closed without closedAt get their last update as it, once, in this project only (T-74):
  // another project the core keeps is filled when init runs there (its own Update).
  const missing = await closedAtMissing(ref, ie.env)
  if (missing) {
    const fill = ct('init.fillClosedAt', { items: missing, backups: join(paths(ie.env).home, 'backups') })
    say(fill)
    listed.push(fill)
  }
  if (asks.length) for (const line of [ct('init.asks'), ...asks.map(ask => `• ${ask}`)]) say(line)
  if (!options.yes) {
    say(ct('init.dryRun'))

    return { applied: [], notes, failed: [], changes: listed, asks }
  }
  // Set up already (an older core's update, T-74): what fails takes every change of this run back, so no half of it stays.
  const before: InstallLog = JSON.parse(JSON.stringify(log)) as InstallLog
  const isReinstall = log.entries.some(e => e.project === ref.key)
  /** What could not be taken away as the hook was replaced, by now perhaps (T-273). */
  const clearOwn = async () => {
    for (const change of changes) if (change.kind === 'prepush') await clearLeft(change.file, ie.now, true)
  }
  const inTheWay = isReinstall && process.platform === 'win32' ? await hookInTheWay(changes, ie) : null
  if (inTheWay) {
    await clearOwn()
    say(inTheWay.message)

    return { applied: [], notes, failed: [inTheWay.message, inTheWay instanceof LateTextError ? ct('init.howLateText', { copy: inTheWay.copy, file: inTheWay.file }) : ct('init.rolledBack')], changes: listed, asks, ...(inTheWay instanceof HookHeldError ? { isHeld: true } : {}) }
  }
  let isHeld = false
  const wayBack: WayBack[] = []
  const applied: Done[] = []
  const failed: string[] = [...plan.left]
  let retired = 0
  // What throws outside a single change (the log cannot be written, say) fails the run too, so an update is put back;
  // a first setup throws as before (its log keeps what was made, for uninstall).
  try {
    for (const change of changes) {
      const trace: Trace = {}
      if (isReinstall) wayBack.push(await undoStepOf(change, ie, ref, before, trace))
      try {
        if (change.kind === 'retire') {
          // v1.0's AGENTS.md section: undone as uninstall would, and no longer in the log.
          const old = retiredOf(log, ref).find(e => e.file === change.file)
          if (old)
            await undo(old, ie, log).catch(err => {
              // Its text cannot be told from the rest: no reason to stop, now or at every update (T-126).
              if (!(err instanceof ByHandError)) throw err
              notes.push(err.message)
              say(`! ${err.message}`)
            })
          log.entries = log.entries.filter(e => e !== old)
          retired += 1
          continue
        }
        const { prior, isMoved, isOurs, note, ...done } = await apply(change, ie, ref, trace)
        applied.push(done)
        if (note) {
          notes.push(note)
          say(`! ${note}`)
        }
        const hooks = hooksOf(log)
        const own = done.kind === 'prepush' ? hooks.find(e => e.project === ref.key && e.file === done.file) : undefined
        const older = log.entries.findIndex(e => sameTarget(e, done))
        if (older < 0) log.entries.push(done)
        else {
          // Made again: what was there before the first time still stands, unless the file was changed in between.
          const first = log.entries[older]!
          // So it does where a person added to a file init made, and init changed only its own part (T-126).
          const isUntouched = first.after === undefined || prior === first.after || (!!isOurs && !first.existed)
          // A hook moved aside only now goes back at uninstall too (T-126).
          log.entries[older] = isUntouched ? { ...done, existed: first.existed || isMoved, backup: first.backup, before: first.before, sep: first.sep ?? done.sep, baseline: own?.baseline ?? done.baseline } : done
        }
        // The entry just written may have been another project's (a hooks folder they share): each keeps its own (T-140).
        if (done.kind === 'prepush') log.projectHooks = [...hooks.filter(e => e !== own), log.entries.find((e): e is HookDone => sameTarget(e, done))!]
      } catch (err) {
        // Where a hook moved aside is by the end is said once this run is put back, which tries again (T-127).
        if (err instanceof HookHeldError) isHeld = true
        const why = isReinstall && err instanceof HookLeftError ? (err.cause as Error) : err
        failed.push(`${describe(change).split('\n')[0]}: ${why instanceof Error ? why.message : String(why)}`)
      }
    }
    // Set up again: its pushes are checked again (T-140).
    if (applied.length) markRemoved(log, ref.key, null)
    // A hook of a person's that stands where init's was is left there: none of init's is left to update (T-126).
    if (!changes.some(change => change.kind === 'prepush')) for (const e of log.entries) if (e.kind === 'prepush' && (e.project === ref.key || e.file === plan.hook)) e.command = plan.command
    await writeLog(ie.env, log)
    // Claude Code must now list the server (no model, no cost).
    if (applied.some(d => d.kind === 'mcp')) {
      const listed = await ask(runClaude(ie), [(await claudeProgram(ie, ref.path)) ?? 'claude', 'mcp', 'list'], ref.path, () => false, 60_000)
      // No answer is not that the server is not in the list: then the file Claude Code keeps it in tells (T-278).
      const now = listed.is === 'unknown' ? await mcpNow(ie, ref.path) : null
      if (now ? now.is !== 'value' : !(listed.is === 'value' && listed.value.includes('project-pm'))) {
        const entry = log.entries.find(e => e.kind === 'mcp')
        // One that cannot be taken out stays in the log, for uninstall (T-126).
        const left = entry ? await undo(entry, ie, log).then(note => (note && notes.push(note), null), (err: Error) => err.message) : null
        if (left === null) log.entries = log.entries.filter(e => e.kind !== 'mcp')
        await writeLog(ie.env, log)
        failed.push(left === null ? ct('init.mcpNotListed') : ct('init.mcpNotOut', { reason: left }))
      }
    }
    // The version whose program the settings now start (an update from an older core keeps its log, T-74).
    if (!failed.length) await writeLog(ie.env, { ...log, version: VERSION })
  } catch (err) {
    if (!isReinstall) throw err
    if (err instanceof HookHeldError) isHeld = true
    failed.push(err instanceof Error ? err.message : String(err))
  }
  if (failed.length && isReinstall) {
    // It has time of its own, also where Claude Code took all there was on the way there (T-291).
    silenceIn(ie).isWayBack = true
    // Each change back as it was before this run, the last first, and the log as it was.
    const { installLog } = paths(ie.env)
    const record: WayBack = { what: installLog, back: () => writeLog(ie.env, before), how: () => howToPutBack(ie, installLog, `${JSON.stringify(before, null, 2)}\n`) }
    const left: string[] = []
    for (const { what, back, how } of [...wayBack.reverse(), record]) {
      try {
        await back()
      } catch (err) {
        // The system's own reason, where the error holds one.
        const { message } = err instanceof Error ? (err.cause instanceof Error && !(err instanceof HookHeldError || err instanceof LateTextError) ? err.cause : err) : { message: String(err) }
        left.push(ct('init.notPutBack', { what, reason: message, how: await how() }))
      }
    }
    if (left.length || failed.length > 1) isHeld = false
    failed.push(left.length ? ct('init.rolledBackPartly', { left: left.join('\n') }) : ct('init.rolledBack'))
  } else if (!failed.length) {
    // Not part of the settings: one that fails leaves the projects as they were (each is written only after its backup).
    const filled = missing
      ? await fillClosedAt(ref, ie.env, ie.now).catch(err => {
          notes.push(ct('init.fillFailed', { reason: err instanceof Error ? err.message : String(err) }))
          say(`! ${notes.at(-1)}`)

          return 0
        })
      : 0
    if (filled) say(ct('init.filledClosedAt', { items: filled }))
  }
  await clearOwn()
  say(failed.length ? ct('init.partly', { n: isReinstall ? 0 : applied.length + retired, failed: failed.join('\n') }) : ct('init.done', { n: applied.length + retired }))

  return { applied, notes, failed, changes: listed, asks, ...(isHeld && isReinstall ? { isHeld } : {}) }
}

function sameTarget(a: Done | Change, b: Done | Change): boolean {
  if (a.kind !== b.kind) return false
  if (a.kind === 'mcp') return true
  if (a.kind === 'alias' && b.kind === 'alias') return a.repo === b.repo

  return 'file' in a && 'file' in b && a.file === b.file
}

/**
 * This project's pre-push hook where init's record of it is gone and another hook stands beside it (T-122), as init
 * would have recorded it: moved aside for it, or there before (T-126); else null. Only one that is init's to the letter
 * (commandOfOwn). Nor one in a folder outside the project, which others may use too.
 */
async function unrecordedHook(ref: ProjectRef, ie: InstallEnv, log: InstallLog): Promise<Done | null> {
  // With a record of its own it is not looked for: git need not say where, and a removal goes on (T-278).
  const folder = await hooksFolder(ie, ref.path)
  if (folder.is === 'unknown' && !hooksOf(log).some(own => own.project === ref.key)) throw new NoAnswerError(await gitSays(folder, await gitConfigFile(ref.path)))
  const hooksDir = folder.is === 'value' ? folder.value : null
  if (!hooksDir || (await hooksWhere(hooksDir, ref, ie)).where === 'outside') return null
  const file = join(hooksDir, 'pre-push')
  const isRecorded = (await inPlaceOf(file, hooksOf(log))).length > 0
  // A folder that leads off this machine's disks is not looked into.
  if (isRecorded || !(await localRealpath(file).catch(() => null)) || !existsSync(join(hooksDir, 'pre-push.local'))) return null
  // One that is not UTF-8 is not init's to the letter either: it is no reason to stop (T-126), as one that does not open is.
  const text = await textOf(file).catch(err => {
    if (err instanceof NotUtf8Error) return null
    throw err
  })
  const command = text === null ? null : commandOfOwn(text)

  return command ? { kind: 'prepush', file, command, at: ie.now, existed: await isMovedAside(file), project: ref.key } : null
}

/** The folder of a project, as init recorded it with the project's alias or its section; undefined where neither is, as text (T-152). */
function folderIn(entries: Done[], project: string): string | undefined {
  const said: unknown[] = [entries.find((e): e is Done & { kind: 'alias' } => e.kind === 'alias' && e.project === project)?.repo, entries.find(e => e.kind === 'text' && e.project === project)?.root]

  return said.find((folder): folder is string => typeof folder === 'string')
}

/**
 * What a project is called: its folder's name as recorded, else the last part of its key. The key itself is no path: it
 * has backslashes and small letters on every system (hooks/sessions.ts projectKey).
 */
export function nameIn(entries: Done[], project: string, platform: NodeJS.Platform = process.platform): string {
  const folder = folderIn(entries, project)

  // A key that is no text, in a damaged record, still stands for a project (T-152).
  return (folder && (platform === 'win32' ? win32 : posix).basename(folder)) || (String(project).split('\\').filter(Boolean).at(-1) ?? project)
}

/** What each of `projects` is called where they are listed: by its whole folder where another of them, or `own`, has the same name (T-152). */
function namesIn(entries: Done[], projects: string[], own: string): string[] {
  const names = [...projects, own].map(project => nameIn(entries, project))

  return projects.map((project, i) => (names.some((name, k) => k !== i && name === names[i]) ? (folderIn(entries, project) ?? project) : names[i]!))
}

/** Each project's own record of its pre-push hook. */
const hooksOf = (log: InstallLog): HookDone[] => hookRecords(log.entries as HookDone[], Array.isArray(log.projectHooks) ? log.projectHooks : [])

/** Whether the project is set up, as the log has it: one taken out of a hook that stays for others is not, until init runs there again (T-140). The desktop mod judges it alike (hooks/setup.ts isProjectSetUp). */
export const isSetUp = (log: InstallLog, ref: ProjectRef) => log.entries.some(e => e.project === ref.key) && !isTakenOut(log, ref.key)

/** Has the log say of `project` that its setup was removed while the hook stayed, or, with null, no more. */
function markRemoved(log: InstallLog, project: string, mark: RemovedProject | null) {
  const others = (Array.isArray(log.removedProjects) ? log.removedProjects : []).filter(one => one?.project !== project)
  log.removedProjects = mark ? [...others, mark] : others
  if (!log.removedProjects.length) delete log.removedProjects
}

/** The first core that lets a project's pushes through once its setup is removed (isTakenOut). */
const KNOWS_REMOVED = '1.9.1'

/** Whether the hook's check is run by a core that does, as far as its line says: this program, or one whose name has its version. */
function letsRemovedThrough(text: string | null, ie: InstallEnv): boolean {
  const command = CHECK_LINE.exec(text ?? '')?.[1]
  if (!command) return false
  if (command === shCommand(ie.exe ? [binPath(ie.env)] : ie.self)) return true
  const version = /project-pm-(\d+\.\d+\.\d+)/.exec(command)?.[1]

  return !!version && !isOlderVersion(version, KNOWS_REMOVED)
}

/**
 * This project's record of the hook git runs in it, where an older core wrote another project's over it (T-140): made
 * from that one, which is of the same hook. Null where the project has its own, has nothing else recorded, or was taken
 * out of the hook already.
 */
async function overwrittenHook(ref: ProjectRef, ie: InstallEnv, log: InstallLog): Promise<HookDone | null> {
  const records = hooksOf(log)
  if (!records.length || records.some(own => own.project === ref.key) || !log.entries.some(e => e.project === ref.key) || isTakenOut(log, ref.key)) return null
  const hooksDir = await gitHooksDir(ie, ref.path)
  if (!hooksDir) return null
  const file = join(hooksDir, 'pre-push')
  const [same] = await inPlaceOf(file, records)

  return same ? { ...same, file, project: ref.key } : null
}

/**
 * Where a hook really is: its folder may be reached by more than one path (a junction, say). One that leads off this
 * machine's disks is not looked into, and goes by its own spelling.
 */
async function placeOf(hook: string): Promise<string> {
  const folder = await localRealpath(dirname(hook)).catch(() => null)

  return folder ? join(folder, basename(hook)) : hook
}

/** The records among `hooks` that are of the hook `file`, however each spells its folder. */
async function inPlaceOf(file: string, hooks: HookDone[]): Promise<HookDone[]> {
  const place = await placeOf(file)
  const same = await Promise.all(hooks.map(async hook => relative(await placeOf(hook.file), place) === ''))

  return hooks.filter((_, i) => same[i])
}

/**
 * Where a drive is mounted on macOS and Linux: a folder missing below one of these may be on a drive that is not connected
 * now. One mounted anywhere else (in the home folder, or on Windows in a folder of another drive) is not known as such.
 */
const MOUNTS = ['/Volumes', '/media', '/mnt', '/run/media']

/** What Linux calls a folder of its automounter's, as a kind of disk (AUTOFS_SUPER_MAGIC). */
const AUTOFS = 0x0187

/**
 * Whether a project's folder is certainly gone (deleted, moved, renamed): nothing is there, while what it was on is, and
 * answers. Not certain, so false: a drive that is not there now, a path off this machine's disks, any other error.
 */
async function isGone(folder: string): Promise<boolean> {
  const isWindows = process.platform === 'win32'
  // Undefined where it is not looked into; null where nothing on the way to it is there to ask.
  const real = await localRealpath(folder).catch(() => undefined)
  const start = real === null && !isWindows ? plainLocalPath(folder, folder) : real
  if (!start) return false

  // A link that could not be followed says nothing of where it leads. Nor does a folder of Linux' automounter (autofs) of
  // what is missing in it: of a network drive it could not connect it says what is said of nothing (ENOENT, T-152).
  return isGoneFrom(start, path => lstat(path).then(
    async found => (found.isSymbolicLink() || (await statfs(path).then(({ type }) => type === AUTOFS, () => true)) ? 'unsure' as const : found),
    (err: NodeJS.ErrnoException) => (err.code === 'ENOENT' || err.code === 'ENOTDIR' ? null : 'unsure' as const),
  ))
}

/** What stands at a path: the disk it is on (its `dev`), null for nothing, or that this cannot be told. */
type Found = { dev: number } | 'unsure' | null

/**
 * isGone, by what `lookAt` finds at each path on the way up from `start`. Below one of MOUNTS the drive is there only
 * where what is left of the way is below it too, and on another disk than it: /run, say, is a disk of its own at all
 * times, and so may /mnt be, so that being on another one than `/` says nothing.
 */
export async function isGoneFrom(start: string, lookAt: (path: string) => Promise<Found>, platform: NodeJS.Platform = process.platform): Promise<boolean> {
  const { dirname: above } = platform === 'win32' ? win32 : posix
  if ((await lookAt(start)) !== null) return false
  let at = start
  let found: Found = null
  while (found === null) {
    if (above(at) === at) return false
    at = above(at)
    found = await lookAt(at)
  }
  if (found === 'unsure') return false
  const mounts = platform === 'win32' ? undefined : MOUNTS.find(mount => start.startsWith(`${mount}/`))
  if (!mounts) return true
  if (!at.startsWith(`${mounts}/`)) return false
  const holder = await lookAt(mounts)

  return holder !== null && holder !== 'unsure' && holder.dev !== found.dev
}

/**
 * The records of the other projects whose git still runs the hook `file` (T-140), as git says, asked in each; where it
 * does not say, a project's record stands, unless its folder is certainly gone: those are named in `gone`. One an older
 * core wrote over the record of has none: it counts while git runs that hook for it and it has the alias, which goes
 * with the hook (uninstall --hooks); where the person has a `pm` alias of their own, which init leaves alone and does not
 * record, that one and what else is recorded of the project. It is given a record, from now on.
 */
async function otherUsersOf(hook: HookDone, ie: InstallEnv, log: InstallLog, gone: Set<string>): Promise<HookDone[]> {
  const users: HookDone[] = []
  const records = await inPlaceOf(hook.file, hooksOf(log))
  const place = await placeOf(hook.file)
  const isUser = (project: string | undefined): project is string => !!project && project !== hook.project && !isTakenOut(log, project)
  for (const project of new Set(log.entries.flatMap(e => (isUser(e.project) ? [e.project] : [])))) {
    const own = records.find(e => e.project === project)
    const alias = log.entries.find((e): e is Done & { kind: 'alias' } => e.kind === 'alias' && e.project === project)
    const text = log.entries.find(e => e.kind === 'text' && e.project === project)
    const folder = folderIn(log.entries, project)
    if (folder && (await isGone(folder))) {
      gone.add(project)
      continue
    }
    // A folder that leads off this machine's disks is not looked into.
    const isLocal = !!folder && !!(await localRealpath(folder).catch(() => null))
    const where: Answer = isLocal ? await hooksFolder(ie, folder) : { is: 'none' }
    // One with no record of its own, of which git does not say, counts where it has the alias: its pushes are not to lose the check in silence (T-278).
    if (where.is === 'unknown' && !own && alias) {
      users.push({ ...hook, project, at: alias.at, baseline: [] })
      continue
    }
    const file = where.is === 'value' ? join(where.value, 'pre-push') : null
    if (file ? relative(await placeOf(file), place) !== '' : !own) continue
    if (own) users.push(own)
    else if (alias || (await aliasOf(folder!, ie.run).catch(() => '')) !== null) users.push({ ...hook, file: file!, project, at: (alias ?? text)!.at, baseline: await remoteTips(folder!, ie.run) })
  }

  return users
}

/**
 * uninstall: undoes what init recorded for this project, the newest first, and the machine-wide changes (the program,
 * the MCP server, Claude Code's hooks, the skill) once no other project still uses them. `hooksOnly` takes out the
 * git hook and the alias alone (6.3). A git hook other projects still run (a hooks folder they share) stays, and goes
 * with the last of them; this project's pushes are not checked from then on (T-140). Throws UnreadLogError, with nothing undone, while that record cannot be read, and
 * UnreadFileError while a file it would change cannot be (T-122): the program would go, and that file still start it.
 */
export async function uninstall(ref: ProjectRef | null, ie: InstallEnv, options: { yes: boolean; hooksOnly: boolean }, say: (text: string) => void): Promise<number> {
  const log = await readLog(ie.env)
  const lost = ref && ((await unrecordedHook(ref, ie, log)) ?? (await overwrittenHook(ref, ie, log)))
  if (lost) log.entries.push(lost)
  // Of a hooks folder several projects share, `entries` may have another project's record alone (T-140).
  const records = hooksOf(log)
  for (const own of records) if (own.project === ref?.key && !log.entries.some(e => e.kind === 'prepush' && e.project === own.project && e.file === own.file)) log.entries.push(own)
  const ofProject = (e: Done) => !!e.project && e.project === ref?.key
  const isHook = (e: Done) => e.kind === 'prepush' || e.kind === 'alias'
  const mine = log.entries.filter(e => ofProject(e) && (!options.hooksOnly || isHook(e)))
  const othersLeft = log.entries.some(e => e.project && !ofProject(e))
  const shared = options.hooksOnly || othersLeft ? [] : log.entries.filter(e => !e.project)
  /** This project's hooks that stay, for the other projects that run them. */
  const staying = new Map<Done, HookDone[]>()
  /** The projects whose folder is gone. */
  const gone = new Set<string>()
  /** All that is recorded of each hook of `mine`, whichever project's it is. */
  const inPlace = new Map<Done, HookDone[]>()
  for (const entry of mine) {
    if (entry.kind !== 'prepush') continue
    const all = [...records, ...log.entries.filter((e): e is HookDone => e.kind === 'prepush')]
    inPlace.set(entry, await inPlaceOf(entry.file, all))
    const users = await otherUsersOf(entry as HookDone, ie, log, gone)
    if (users.length) staying.set(entry, users)
    // A person's own hook that was moved aside for it goes back with the last of them, whoever moved it.
    entry.existed = inPlace.get(entry)!.some(own => own.existed) || entry.existed
  }
  const stays: string[] = []
  for (const [entry, users] of staying) {
    const { file } = entry as HookDone
    const isFree = letsRemovedThrough(await lookedInto(file).catch(() => null), ie)
    stays.push(ct(isFree ? 'uninstall.hookShared' : 'uninstall.hookSharedOlder', { file, projects: namesIn(log.entries, users.map(e => e.project!), entry.project!).join(', ') }))
  }
  const chosen = [...mine.filter(e => !staying.has(e)), ...shared]
  if (!chosen.length && !staying.size) {
    say(ct('uninstall.nothing'))

    return 0
  }
  for (const entry of chosen) {
    if (!('file' in entry) || entry.kind === 'copy') continue
    const text = await checkReadable(entry.file, entry.kind === 'hooks' ? textOf : lookedInto)
    if (entry.kind === 'hooks') settingsIn(entry.file, text)
  }
  for (const entry of chosen) say(ct('uninstall.item', { what: describe(entry).split('\n')[0]! }))
  if (!options.yes) {
    for (const line of stays) say(line)
    say(ct('uninstall.dryRun'))

    return 0
  }
  const order = log.entries.filter(e => chosen.includes(e)).reverse()
  // One change that cannot be undone stops none of the others, and the log is written either way: what failed stays
  // in it, so uninstall can be run again.
  const failed = new Set<Done>()
  const notes: string[] = [...stays]
  for (const entry of order) {
    try {
      const note = await undo(entry, ie, log)
      if (note) notes.push(note)
    } catch (err) {
      failed.add(entry)
      const what = describe(entry).split('\n')[0]!
      const reason = err instanceof Error ? err.message : String(err)
      if (err instanceof ByHandError) notes.push(ct('uninstall.failedHand', { what, reason }))
      else if (err instanceof BrokenLinkError || !('file' in entry)) notes.push(ct('uninstall.failed', { what, reason }))
      // Where a person has text of their own, they are not told to delete the file (T-126).
      else notes.push(ct(entry.kind === 'text' || entry.kind === 'hooks' ? 'uninstall.failedPart' : 'uninstall.failedFile', { what, reason, file: entry.file }))
    }
  }
  log.entries = log.entries.filter(e => !staying.has(e) && (!chosen.includes(e) || failed.has(e)))
  const isUndone = (own: HookDone) => own.project === ref?.key && !log.entries.some(e => sameTarget(e, own) && e.project === own.project)
  log.projectHooks = records.filter(own => !isUndone(own))
  for (const entry of mine) {
    if (entry.kind !== 'prepush' || failed.has(entry)) continue
    const isOf = (e: Done): e is HookDone => e.kind === 'prepush' && inPlace.get(entry)!.some(one => one.file === e.file)
    // The file's entry is not one of a project that is gone; its own record stays, for its board, should it be back.
    log.entries = log.entries.filter(e => !(isOf(e) && gone.has(e.project!)))
    const users = staying.get(entry)
    if (!users) {
      // The hook is away, and the person's own back: what is left of it in the record says so.
      const isBack = <T extends Done>(e: T): T => (isOf(e) ? { ...e, existed: false } : e)
      log.entries = log.entries.map(isBack)
      log.projectHooks = log.projectHooks.map(isBack)
      continue
    }
    // The hook starts what the last to be set up wrote there, which may be this project (T-140): theirs is that now. A
    // line none of them wrote is a person's, and stays unrecorded, so that the next update asks (T-125).
    const text = await lookedInto(entry.file).catch(() => null)
    const line = inPlace.get(entry)!.find(one => text !== null && isCheckOf(text, [one.command]))?.command
    const heirs = users.map(user => ({ ...user, command: line ?? user.command, existed: !!(user.existed || entry.existed) }))
    log.projectHooks = [...log.projectHooks.filter(own => !isOf(own) || !heirs.some(heir => heir.project === own.project)), ...heirs]
    // The file has its entry still: one of a project that uses it.
    if (!log.entries.some(isOf)) log.entries.push(heirs[0]!)
    else log.entries = log.entries.map(e => (isOf(e) ? (heirs.find(heir => heir.project === e.project) ?? e) : e))
  }
  if (!log.projectHooks.length) delete log.projectHooks
  if (ref && staying.size) markRemoved(log, ref.key, { project: ref.key, at: ie.now, left: log.entries.filter(ofProject).map(e => e.at) })
  await writeLog(ie.env, log)
  say(failed.size ? ct('uninstall.partly', { n: chosen.length - failed.size, left: failed.size }) : ct('uninstall.done', { n: chosen.length }))
  for (const note of notes) say(`! ${note}`)

  return chosen.length - failed.size
}

/** Whether `file` is the program running now. */
function isThisProgram(file: string): boolean {
  const norm = (path: string) => resolve(path).toLowerCase()

  return process.platform === 'win32' && norm(file) === norm(process.execPath)
}

/**
 * The script that deletes the program once it ends (Windows). Its paths come in as arguments, so no path is ever parsed
 * as part of the script: %1 the program, %2 its folder, %3 the note that says it failed, %4 how many tries, %5 whether
 * to open that note. One try a second; when the last fails the note is opened, so the user knows the file is still there.
 */
const DELETE_SCRIPT = [
  '@echo off',
  'setlocal',
  'set tried=0',
  ':again',
  'ping -n 2 127.0.0.1 >nul',
  'del /f /q "%~1" >nul 2>nul',
  'if not exist "%~1" goto gone',
  'set /a tried+=1',
  'if %tried% lss %4 goto again',
  'if "%5"=="1" start "" notepad.exe "%~3"',
  'goto end',
  ':gone',
  'rmdir "%~2" >nul 2>nul',
  'del /f /q "%~3" >nul 2>nul',
  ':end',
  '(goto) 2>nul & del /f /q "%~f0"',
  '',
].join('\r\n')

/** Whether `file` is inside `folder` (not the folder itself), however either is written. */
function isInside(file: string, folder: string): boolean {
  const norm = (path: string) => (process.platform === 'win32' ? resolve(path).toLowerCase() : resolve(path))
  const rel = relative(norm(folder), norm(file))

  return !!rel && !rel.startsWith('..') && !isAbsolute(rel)
}

/** Deletes a file of ours in the temp folder; one another program holds (an antivirus, say) is left there, which is no reason to fail (T-168). */
function discard(file: string) {
  try {
    rmSync(file, { force: true })
  } catch {
    // Left in the temp folder.
  }
}

/**
 * Windows: deletes `file` (and its folder, when empty) once this program ends, from a hidden cmd that outlives it: it
 * tries once a second, `tries` times, and if the file is still there then, opens a note that says so. Only ever a file
 * in the data folder's bin. Null when it is not, or the script cannot be started.
 */
export function deleteAfterExit(file: string, env: NodeJS.ProcessEnv, { tries = 60, show = true } = {}): { script: string; note: string } | null {
  if (!isInside(file, paths(env).bin)) return null
  const stamp = `project-pm-delete-${process.pid}-${Date.now()}`
  const script = join(tmpdir(), `${stamp}.cmd`)
  const note = join(tmpdir(), `${stamp}.txt`)
  try {
    writeFileSync(script, DELETE_SCRIPT)
    writeFileSync(note, ct('uninstall.deleteFailed', { file }))
    // cmd.exe puts a variable's value in the place of %its name% in this line, in a path too: a folder may be called that
    // (T-168). So each path is a variable's value itself, which it does not read again.
    const named = { PROJECT_PM_DELETE_SCRIPT: script, PROJECT_PM_DELETE_FILE: file, PROJECT_PM_DELETE_FOLDER: dirname(file), PROJECT_PM_DELETE_NOTE: note }
    const line = `"${Object.keys(named).map(name => `"%${name}%"`).join(' ')} ${Math.max(1, Math.floor(tries))} ${show ? 1 : 0}"`
    // ping and notepad.exe by name: never from the folder uninstall was run in (the repository), nor that folder kept
    // as the script's, nor a ".", relative or empty entry on PATH (T-39 QA8, QA9).
    noProgramsFromCurrentFolder()
    const child = spawn(systemCmd(), ['/d', '/s', '/c', line], { cwd: tmpdir(), env: { ...childEnv(), ...named }, detached: true, stdio: 'ignore', windowsHide: true, windowsVerbatimArguments: true })
    // Why it could not be started comes as an event, later, and one nobody listens for ends this program (T-168): that it
    // was not is known now, by its having no number.
    child.on('error', () => {})
    if (child.pid === undefined) throw new Error('cmd.exe did not start')
    child.unref()

    return { script, note }
  } catch {
    discard(script)
    discard(note)

    return null
  }
}
