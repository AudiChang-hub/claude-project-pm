// Which repository a folder is in, as the core tells it (core/src/project.ts resolveProject): with the core, a
// subfolder and a worktree kept anywhere are their repository's project, and so they are for the mod (T-252). Without
// the core nothing is asked, and each folder stands for itself, as it always did.
import type { EngineInterface } from 'claude-code'

import { hasCore } from './core'
import { isScratch, mainFolderIs, ownFolder } from './sessions'
import { fullPath, gitFolder } from './setup'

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
  const folder = ownFolder(cwd)
  if (!isFresh && asked?.folder === folder) return
  if (!(await hasCore($, folder))) return
  const main = await mainFolder($, folder)
  if (main) mainFolderIs(folder, spelled(main))
  asked = { folder, isKnown: main !== null }
}

/** Whether the core would take this chat's folder for the project the mod takes it for. */
export function isRepoKnown(): boolean {
  return asked?.isKnown === true
}

/**
 * The project's folder for a `project` the model gave the core's pm tool, from `cwd`: its repository's main folder, or
 * null where it cannot be told. `given`: the core is to say what is wrong with it (core/src/localpath.ts: a network
 * folder is never looked at; a folder that is not there).
 */
export async function projectGiven($: EngineInterface, given: string, cwd: string): Promise<{ main: string | null } | 'given'> {
  const isOdd = /^[\\/]{2}|[\u0000-\u001f<>"|?*]|^[a-z]:(?![\\/])/i.test(given) || (/^[\\/]/.test(given) && /^[a-z]:/i.test(cwd))
  if (isOdd) return 'given'
  const folder = spelled(fullPath(given, cwd))
  if (!(await $.fs.exists(folder).catch(() => false))) return 'given'
  const main = await mainFolder($, ownFolder(folder))

  return { main: main && spelled(main) }
}
