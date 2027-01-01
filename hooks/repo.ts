// Which repository this chat's folder is in, for what the mod shows and keeps: a subfolder and a worktree kept anywhere are
// their repository's project, as they are for the core (T-252). Whose PM a claim is about is never decided here: the core
// says so itself (hooks/actions.ts seatOf). Without the core nothing is asked, and each folder stands for itself.
import type { EngineInterface } from 'claude-code'

import { hasCore } from './core'
import { isScratch, mainFolderIs, ownFolder } from './sessions'
import { gitFolder } from './setup'

/** This chat's folder as it was last asked about: whether its repository's main folder is known. */
let asked: { folder: string; isKnown: boolean } | null = null

const FULL = /^(?:[a-z]:)?[\\/]/i

/** A path as the mod writes them: with backslashes where it starts with a drive. */
function spelled(path: string): string {
  return /^[a-z]:/i.test(path) ? path.replace(/\//g, '\\') : path
}

/** The main folder by what lies in the folders themselves, where git gives no answer: null where they name one that cannot be told. */
async function mainByFolders($: EngineInterface, folder: string): Promise<string | null> {
  for (let at = folder.replace(/\\/g, '/').replace(/\/+$/, ''); at; at = at.slice(0, Math.max(0, at.lastIndexOf('/')))) {
    if (await $.fs.exists(`${at}/.git/HEAD`).catch(() => false)) return at
    if (!(await $.fs.exists(`${at}/.git`).catch(() => false))) continue
    // A worktree's is a file that names its place in the repository's own.
    const said = await $.fs.read(`${at}/.git`).catch(() => '')

    return /^gitdir:\s*(.+?)[\\/]\.git[\\/]worktrees[\\/][^\\/\r\n]+\s*$/.exec(said)?.[1] ?? null
  }

  return folder
}

/** The main folder of the repository `folder` is in, or `folder` itself outside one; null where it cannot be told right now. */
async function mainFolder($: EngineInterface, folder: string): Promise<string | null> {
  const git = async (...args: string[]) => {
    const ran = await $.process.run(['git', ...args], { cwd: folder, timeoutMs: 10_000 }).catch(() => null)

    return ran?.exitCode === 0 ? ran.stdout : null
  }
  const common = (await gitFolder(git, folder, '--git-common-dir'))?.replace(/[\\/]+$/, '')
  if (!common) return mainByFolders($, folder)
  // An answer that is no path names no other folder.
  if (!FULL.test(common)) return folder
  if (/[\\/]\.git$/.test(common)) return common.slice(0, -'/.git'.length) || '/'
  // A bare repository or a submodule: the top of the folder asked about stands for it, as for the core.
  const top = await gitFolder(git, folder, '--show-toplevel')

  return top && FULL.test(top) ? top : common
}

/**
 * Asks, where the core is there, which repository this chat's folder is in, and keeps it (sessions.ts mainFolderIs).
 * Once is enough, so that no turn waits for git; a claim asks again (`isFresh`), as a folder may have got Git since.
 */
export async function findRepo($: EngineInterface, cwd: string, isFresh = false) {
  if (isScratch(cwd)) return
  if (!isFresh && asked?.folder === cwd) return
  if (!(await hasCore($, ownFolder(cwd)))) return
  // The folder as it is: a worktree may lie in another folder's .worktrees (T-252).
  const main = await mainFolder($, cwd)
  if (main) repoIs(cwd, main)
  else asked = { folder: cwd, isKnown: false }
}

/** Keeps the main folder of the repository `cwd` is in, as git or the core said it. */
export function repoIs(cwd: string, main: string) {
  mainFolderIs(cwd, spelled(main))
  asked = { folder: cwd, isKnown: true }
}

/** Whether the core would take this chat's folder for the project the mod takes it for. */
export function isRepoKnown(): boolean {
  return asked?.isKnown === true
}
