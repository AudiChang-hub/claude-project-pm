/** Which project a folder belongs to: its git repository, a worktree counting as the repository it was made from. */
import { lstat, readFile } from 'node:fs/promises'
import { basename, dirname, join, posix, resolve, win32 } from 'node:path'

import { keyFile, projectKey } from '../../hooks/sessions'
import type { Run } from './host'
import { run as hostRun } from './host'
import { localRealpath, plainLocalPath } from './localpath'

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

/**
 * The project `cwd` is in as its folders tell it, where git did not answer (T-280): a slow git is not a folder without
 * one. The nearest folder up with a .git in it, and where a worktree's .git file leads, as git reads them; null where
 * there is none, or what is there cannot be read.
 */
export async function projectByFolders(cwd: string): Promise<ProjectRef | null> {
  let top = await localRealpath(cwd).catch(() => null)
  for (; top; top = dirname(top) === top ? null : dirname(top)) {
    const dot = join(top, '.git')
    const found = await lstat(dot).catch(() => null)
    if (!found) continue
    if (found.isDirectory()) return projectRefOf(top, cwd)
    // A worktree's or a submodule's: `gitdir: <folder>`, and in a worktree's folder `commondir` names the shared one.
    const named = /^gitdir: (.+?)\s*$/.exec(await readFile(dot, 'utf8').catch(() => ''))?.[1]
    const folder = named && plainLocalPath(named, top)
    if (!folder) return null
    const shared = await readFile(join(folder, 'commondir'), 'utf8').catch(() => null)
    const common = shared === null ? folder : plainLocalPath(shared.trim(), folder)
    if (!common) return null

    return projectRefOf(basename(common) === '.git' ? dirname(common) : top, cwd)
  }

  return null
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
