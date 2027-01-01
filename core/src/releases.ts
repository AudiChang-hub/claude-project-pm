/**
 * The project's releases (T-80): its git tags of the form vX.Y.Z, annotated or lightweight, reachable from HEAD, each
 * with its date (an annotated tag's own, a lightweight one's commit's: git's creatordate). The cosmic timeline counts
 * them (hooks/cosmic.ts). They are kept in the project file, so the pane, which does not run git for it, and the web
 * board read the same list; a git that cannot answer leaves the list kept as it was (none at first: R = 0), quietly.
 */
import { readFile, readdir, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'

import { releasesOf } from '../../hooks/cosmic'
import type { Release } from '../../hooks/cosmic'
import type { Ctx } from './context'
import { GIT_TIMEOUT_MS } from './host'
import type { Run } from './host'
import type { ProjectRef } from './project'
import { changeProject } from './store'
import type { CoreProject } from './types'

/** The tags git holds for the project, or null when git did not answer. */
export async function gitReleases(ctx: Ctx, ref: ProjectRef): Promise<Release[] | null> {
  const out = await ctx.run(['git', 'for-each-ref', '--merged', 'HEAD', '--format=%(refname:strip=2)%09%(creatordate:unix)', 'refs/tags'], ref.path, GIT_TIMEOUT_MS)
  if (out === null) return null

  return releasesOf(
    out
      .split(/\r?\n/)
      .map(line => line.trim().split('\t'))
      .filter(([tag, at]) => !!tag && /^\d{1,12}$/.test(at ?? ''))
      .map(([tag, at]) => ({ tag: tag!, at: Number(at) * 1000 })),
  )
}

/**
 * What git last said of each repository, by the git that said it (a test's stand-in is another git), with the state of
 * the refs it was asked in: HEAD, the branch it names, packed-refs and every tag's file. The board is drawn every 5 s
 * while it is open (T-80 QA): with nothing of that changed, git is not asked again; a new tag, a new commit or another
 * branch checked out is read at once. A repository whose refs cannot be read so (a reftable, say) is asked every time.
 */
const asked = new WeakMap<Run, Map<string, { key: string; found: Release[] }>>()

/** Git questions on their way, by the git asked, the repository and its state: two boards drawn at once ask once (T-236). */
const asking = new WeakMap<Run, Map<string, Promise<Release[] | null>>>()

/** A checkout's own git folder and the one its repository's worktrees share; null when `.git` names none. */
export async function gitDirsOf(repo: string): Promise<{ gitDir: string; common: string } | null> {
  let gitDir = join(repo, '.git')
  if ((await stat(gitDir)).isFile()) {
    const to = /^gitdir:\s*(.+)$/m.exec(await readFile(gitDir, 'utf8'))?.[1]?.trim()
    if (!to) return null
    gitDir = resolve(repo, to)
  }
  const common = await readFile(join(gitDir, 'commondir'), 'utf8').then(
    dir => resolve(gitDir, dir.trim()),
    () => gitDir,
  )

  return { gitDir, common }
}

/** When a file was last written and its size; '-' without one. */
const stampOf = (file: string) =>
  stat(file).then(
    one => `${one.mtimeMs}:${one.size}`,
    () => '-',
  )

/** Every file under `dir`, each with its stamp. */
async function filesIn(dir: string): Promise<string[]> {
  const out: string[] = []
  for (const entry of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) out.push(...(await filesIn(path)))
    else out.push(`${path}:${await stampOf(path)}`)
  }

  return out.sort()
}

/** The state of a repository's HEAD and tags, from its files; null when it cannot be read so. */
export async function refsKey(repo: string): Promise<string | null> {
  try {
    const dirs = await gitDirsOf(repo)
    if (!dirs) return null
    const { gitDir, common } = dirs
    if (await stat(join(common, 'reftable')).then(() => true, () => false)) return null
    const head = (await readFile(join(gitDir, 'HEAD'), 'utf8')).trim()
    const branch = /^ref:\s*(\S+)$/.exec(head)?.[1]
    const tip = branch ? await readFile(join(gitDir, branch), 'utf8').catch(() => readFile(join(common, branch), 'utf8')).catch(() => '-') : ''

    return [head, tip.trim(), await stampOf(join(common, 'packed-refs')), ...(await filesIn(join(common, 'refs', 'tags')))].join('\n')
  } catch {
    return null
  }
}

/**
 * Where a session's folder stands in git, read from files alone (T-236), so the board knows whether an answer of git's
 * still stands. `shared`: every local and remote branch (what is pushed depends on nothing else but the commits, which
 * never change); `local`: that, with the checkout's HEAD, the tags and git's settings. Both null where the branches
 * cannot be read so (a reftable, a bare repository): an answer then stands for a minute.
 */
export type RepoState = { top: string; common: string; shared: string | null; local: string | null; shallow: string; head: string | null }

/**
 * The state of the repository `cwd` is in; null when there is none, or no such folder (a worktree removed since). `read`: the
 * branches read so far, by repository, so many worktrees of one read them once.
 */
export async function repoState(cwd: string, read = new Map<string, Promise<string>>()): Promise<RepoState | null> {
  if (!(await stat(cwd).catch(() => null))?.isDirectory()) return null
  const unread = (top: string): RepoState => ({ top, common: top, shared: null, local: null, shallow: '', head: null })
  let top = resolve(cwd)
  while ((await stampOf(join(top, '.git'))) === '-') {
    const above = dirname(top)
    // None above it: no repository, but for a bare one, whose folder holds HEAD itself.
    if (above === top) return (await stampOf(join(cwd, 'HEAD'))) === '-' ? null : unread(cwd)
    top = above
  }
  const key = await refsKey(top)
  const dirs = key === null ? null : await gitDirsOf(top).catch(() => null)
  if (key === null || !dirs) return unread(top)
  const { gitDir, common } = dirs
  const shallow = await stampOf(join(common, 'shallow'))
  const branches = async () => [await stampOf(join(common, 'packed-refs')), ...(await filesIn(join(common, 'refs', 'heads'))), ...(await filesIn(join(common, 'refs', 'remotes')))].join('\n')
  if (!read.has(common)) read.set(common, branches())
  const shared = `${shallow}\n${await read.get(common)!}`
  const home = process.env.HOME || homedir()
  const settings = await Promise.all([join(common, 'config'), join(gitDir, 'config.worktree'), join(home, '.gitconfig'), join(home, '.config', 'git', 'config')].map(stampOf))
  const head = key.split('\n').slice(0, 2).find(line => /^[0-9a-f]{40,64}$/.test(line)) ?? null

  return { top, common, shared, local: [key, ...settings, shared].join('\n'), shallow, head }
}

/** The tags, from git (`run`), or as git last said them while the refs stand as they did. */
async function cachedReleases(ctx: Ctx, ref: ProjectRef, run: Run): Promise<Release[] | null> {
  const key = await refsKey(ref.path)
  let memo = asked.get(ctx.run)
  if (!memo) asked.set(ctx.run, (memo = new Map()))
  const held = memo.get(ref.path)
  if (key !== null && held?.key === key) return held.found
  let flights = asking.get(ctx.run)
  if (!flights) asking.set(ctx.run, (flights = new Map()))
  const flight = `${ref.path}\n${key}`
  let answer = flights.get(flight)
  if (!answer) flights.set(flight, (answer = gitReleases({ ...ctx, run }, ref).finally(() => flights.delete(flight))))
  const found = await answer
  if (found && key !== null) memo.set(ref.path, { key, found })

  return found
}

const same = (a: readonly Release[], b: readonly Release[]) => a.length === b.length && a.every((r, i) => r.tag === b[i]!.tag && r.at === b[i]!.at)

/**
 * The project's releases now: what git says, written into the project file when it changed (upkeep: no new revision,
 * the galaxy's phase untouched); what the file holds when git cannot say. `run`: the git the board asks, which it counts.
 */
export async function keptReleases(ctx: Ctx, ref: ProjectRef, project: CoreProject, run: Run = ctx.run): Promise<Release[]> {
  const kept = releasesOf(project.releases)
  const found = await cachedReleases(ctx, ref, run)
  if (!found || same(found, kept)) return kept
  // A project nobody has taken up (no PM, no work item) gets no file for it: it is shown, not kept.
  if (ctx.isReadOnly || (!project.pmId && !project.ledger.length)) return found
  try {
    await changeProject(ref, current => (same(releasesOf(current.releases), found) ? null : { project: { ...current, releases: found }, result: null }), ctx.env, { isUpkeep: true })
  } catch {
    // Not written this time (the file is held or read-only): the board still shows what git said; the next one writes it.
  }

  return found
}
