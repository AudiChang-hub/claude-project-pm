/** Which project a folder belongs to: its git repository, a worktree counting as the repository it was made from. */
import { basename, dirname, posix, resolve, win32 } from 'node:path'

import { keyFile, projectKey } from '../../hooks/sessions'
import type { Run } from './host'
import { run as hostRun } from './host'

export type ProjectRef = {
  /** The repository's main folder, in the platform's own spelling. */
  path: string
  name: string
  /** The same key the desktop mod uses (projectKey), so both find one file. */
  key: string
  /** The file name the key maps to (keyFile), the same in the core's folder and the mod's. */
  file: string
  /** The folder asked about (a worktree, a subfolder), as given. */
  cwd: string
}

/**
 * The full path of a folder of git's own (`which`, as rev-parse takes it); null where git does not say. Git before 2.31
 * does not know --path-format: it prints that word back, as every one it does not know, above a path as seen from `cwd` (T-168).
 */
export async function gitFolder(run: Run, which: string[], cwd: string, timeoutMs?: number): Promise<string | null> {
  const option = '--path-format=absolute'
  const said = await run(['git', 'rev-parse', option, ...which], cwd, timeoutMs)
  if (!said?.startsWith(option)) return said
  const path = said.slice(option.length).trim()

  return path ? resolve(cwd, path) : null
}

/**
 * The project `cwd` is in, or null outside a git repository (a folder without git has no ledger). Any worktree maps
 * to the repository's main folder through the common git directory.
 */
export async function resolveProject(cwd: string, run: Run = hostRun): Promise<ProjectRef | null> {
  const common = await gitFolder(run, ['--git-common-dir'], cwd)
  if (!common) return null
  let path: string
  if (basename(common) === '.git') path = dirname(common)
  else {
    // A bare repository or an unusual layout: the top of the folder asked about stands for it.
    const top = await run(['git', 'rev-parse', '--show-toplevel'], cwd)
    path = top || common
  }
  path = resolve(path)

  return projectRefOf(path, cwd)
}

/** The project for a repository's main folder. */
export function projectRefOf(path: string, cwd = path): ProjectRef {
  const key = projectKey(path)

  return { path, name: basename(path) || path, key, file: keyFile(key), cwd }
}

/**
 * `file`'s path inside `repo` as git names it: with forward slashes. A backslash is turned into one only on Windows,
 * where it is a separator; on Linux and macOS it is part of a name, so docs\rules.md stays itself and is never taken
 * for the docs/rules.md git tracks (T-39 QA6).
 */
export function gitPath(repo: string, file: string, platform: NodeJS.Platform = process.platform): string {
  if (platform !== 'win32') return posix.relative(posix.resolve(repo), posix.resolve(file))

  return win32.relative(win32.resolve(repo), win32.resolve(file)).split(win32.sep).join('/')
}
