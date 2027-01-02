/**
 * What a question put to git or Claude Code came to (T-278, T-280): a value, that there is none, or no answer. The third
 * is a kind of its own, so what reads an answer does not compile without saying what it does then: a git that took too
 * long, did not start, or could not read a file another program has, never told that nothing is set.
 */
import { lstat, rename } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

import type { Run } from './host'
import { localRealpath } from './localpath'
import { ct } from './messages'
import { gitDirsOf } from './releases'
import { NoAnswerError, sleep } from './store'

/** Why there is no answer: what the program said and its exit code, null for one that took too long or did not start; `isMissing` where there is no such program; `isHeld` where another program was seen to have the file. */
export type NoAnswer = { is: 'unknown'; said: string; code: number | null; isMissing?: boolean; isHeld?: boolean }
export type Answer<T = string> = { is: 'value'; value: T } | { is: 'none' } | NoAnswer

/** Asks once. `isNone` tells from what was said whether that is "there is none". A runner that never tells why (a test's) is taken at its word, as every null was before. */
export async function ask(run: Run, argv: string[], cwd: string, isNone: (why: NoAnswer) => boolean | Promise<boolean>, timeoutMs?: number): Promise<Answer> {
  const told: NoAnswer[] = []
  const value = await run(argv, cwd, timeoutMs, (said, code, isMissing) => told.push({ is: 'unknown', said, code, ...(isMissing ? { isMissing } : {}) }))
  if (value !== null) return { is: 'value', value }

  return told[0] && !(await isNone(told[0])) ? told[0] : { is: 'none' }
}

/** Mac's own git without its developer tools starts, and only says that they are not there. */
const MAC_STAND_IN = /^xcode-select: .*no developer tools|^xcrun: error: invalid active developer path/im

/** Whether a failure says that this computer has no git that works. `isMissing` alone says so only of a start in a folder that is there: one in a folder that is gone fails the same way. */
export const isNoGit = ({ said, isMissing }: NoAnswer) => !!isMissing || MAC_STAND_IN.test(said)

/** git's version; none where there is certainly no git that works; or no answer. Asked in the person's own folder, as the one a call is about may be gone. */
export const askGit = (run: Run) => ask(run, ['git', '--version'], homedir(), isNoGit)

/** How long a file of git's is waited for while another program is seen to have it. */
const HELD_MS = 3_000

const isSilent = ({ said, code }: NoAnswer) => !said && code === null

/**
 * Asks with `once` until there is an answer: for a few seconds while another program is seen to have the file (`isHeld`),
 * and three times more at most while none is, as one may have let go of it just now. So what is broken, or not allowed,
 * holds nothing up, nor does a program that is not there. Where nothing at all is said, which may take the whole time
 * limit, it is asked once more, and with `isOnce` not even that. `settled` is asked before each further try, and before
 * this gives up: an answer is enough then.
 */
export async function untilAnswered<T>(once: () => Promise<Answer<T>>, { isHeld = async () => false, isOnce = false, settled = async () => null }: { isHeld?: () => Promise<boolean>; isOnce?: boolean; settled?: () => Promise<Answer<T> | null> } = {}): Promise<Answer<T>> {
  const started = Date.now()
  let free = 0
  let silent = 0
  for (let attempt = 0; ; attempt++) {
    const answer = await once()
    if (answer.is !== 'unknown') return answer
    const held = await isHeld()
    if (!held) free++
    if (isSilent(answer)) silent++
    const isOver = isNoGit(answer) || silent > (isOnce ? 0 : 1) || free > 3 || (!isSilent(answer) && Date.now() - started > HELD_MS)
    if (!isOver) await sleep(Math.min(250, 50 * (attempt + 1)))
    const enough = await settled()
    if (enough) return enough
    if (isOver) return { ...answer, isHeld: held }
  }
}

/** Whether something is at `file`: also where it cannot be looked at. */
export async function isThere(file: string): Promise<boolean> {
  return lstat(file).then(
    () => true,
    (err: NodeJS.ErrnoException) => !['ENOENT', 'ENOTDIR'].includes(err.code ?? ''),
  )
}

/** Whether a program has `file` open so that it cannot be moved (Windows). */
export const isBusy = (file: string) => (process.platform === 'win32' ? rename(file, file).then(() => false, (err: NodeJS.ErrnoException) => err.code === 'EBUSY') : Promise.resolve(false))

/** git's settings file of the repository at `repo`, one without a working folder (bare) too; null where that is not to be told. */
export async function gitConfigFile(repo: string): Promise<string | null> {
  const dirs = await gitDirsOf(repo).catch(() => null)
  if (dirs) return join(dirs.common, 'config')

  return !(await isThere(join(repo, '.git'))) && (await isThere(join(repo, 'HEAD'))) ? join(repo, 'config') : null
}

/**
 * Whether another program has one of the files git reads first: another git, which puts its lock beside the settings, or
 * (Windows) one that lets nobody move them, or HEAD, without which git takes a folder for none of its own.
 */
export const isGitHeld = async (config: string | null) => !!config && ((await isThere(`${config}.lock`)) || (await isBusy(config)) || (await isBusy(join(dirname(config), 'HEAD'))))

/** The nearest folder at or above `cwd` that holds a repository, as its files tell it, or null where there certainly is none. */
export async function repoAbove(cwd: string): Promise<string | null> {
  let at = await localRealpath(cwd).catch(() => null)
  for (; at; at = dirname(at) === at ? null : dirname(at)) {
    const dot = join(at, '.git')
    const found = await lstat(dot).catch((err: NodeJS.ErrnoException) => (['ENOENT', 'ENOTDIR'].includes(err.code ?? '') ? null : 'unread' as const))
    // An empty .git folder is none to git either.
    if (found && (found === 'unread' || !found.isDirectory() || (await isThere(join(dot, 'HEAD'))))) return at
    if ((await isThere(join(at, 'HEAD'))) && (await isThere(join(at, 'objects'))) && (await isThere(join(at, 'refs')))) return at
  }

  return null
}

/** What git says of a file it could not read, as another program has it or nobody let it: not that there is no such thing. */
const UNREAD = /permission denied|access is denied|unable to (access|open)|could not (open|lock)|unable to read config|resource busy|being used by another|input\/output error/i

/**
 * `run` for git questions whose answer something hangs on (T-287): null is only git's own "no"; where it gives no answer
 * this throws NoAnswerError, so that it is never read as one. Without a word it is not asked again: that took the whole time limit.
 */
export const surely = (run: Run): Run => async (argv, cwd, timeoutMs) => {
  const config = async () => {
    const top = await repoAbove(cwd)

    return top && gitConfigFile(top)
  }
  const once = () => ask(run, argv, cwd, why => why.code !== null && !isNoGit(why) && !UNREAD.test(why.said), timeoutMs)
  const answer = await untilAnswered(once, { isHeld: async () => isGitHeld(await config()), isOnce: true })
  if (answer.is === 'unknown') throw new NoAnswerError(await whyNoAnswer(answer, await config()))

  return answer.is === 'value' ? answer.value : null
}

/** Why git gave no answer, where its settings file is not what was asked about: whole sentences, to put before what follows from it. */
export async function whyNoAnswer(why: NoAnswer, config: string | null): Promise<string> {
  if (isNoGit(why)) return ct('error.noGit')
  if (why.isHeld && why.said && config) return gitSays(why, config)

  return why.said ? ct('git.said', { reason: why.said.replace(/\s*\n\s*/g, ' ') }) : ct('git.silent')
}

/** Why git gave no answer about the repository whose settings file is `config`, and what to do about it. */
export async function gitSays(why: NoAnswer, config: string | null): Promise<string> {
  if (isNoGit(why)) return ct('error.noGit')
  if (config && isSilent(why)) return ct('init.gitNoAnswer', { file: config })
  if (!config || !why.said) return ct('init.gitRefused')
  const lock = `${config}.lock`
  const words = { file: config, reason: why.said.replace(/\s*\n\s*/g, ' ') }
  if (!why.isHeld) return ct('init.gitCannot', words)

  return ct('init.gitHeld', words) + ((await isThere(lock)) ? ct('init.gitLockLeft', { lock }) : '')
}
