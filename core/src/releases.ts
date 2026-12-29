/**
 * The project's releases (T-80): its git tags of the form vX.Y.Z, annotated or lightweight, reachable from HEAD, each
 * with its date (an annotated tag's own, a lightweight one's commit's: git's creatordate). The cosmic timeline counts
 * them (hooks/cosmic.ts). They are kept in the project file, so the pane, which does not run git for it, and the web
 * board read the same list; a git that cannot answer leaves the list kept as it was (none at first: R = 0), quietly.
 */
import { readFile, readdir, stat } from 'node:fs/promises'
import { join, resolve } from 'node:path'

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

/** The state of a repository's HEAD and tags, from its files; null when it cannot be read so. */
export async function refsKey(repo: string): Promise<string | null> {
  try {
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
    if (await stat(join(common, 'reftable')).then(() => true, () => false)) return null
    const head = (await readFile(join(gitDir, 'HEAD'), 'utf8')).trim()
    const branch = /^ref:\s*(\S+)$/.exec(head)?.[1]
    const tip = branch ? await readFile(join(gitDir, branch), 'utf8').catch(() => readFile(join(common, branch), 'utf8')).catch(() => '-') : ''
    const files = async (dir: string): Promise<string[]> => {
      const out: string[] = []
      for (const entry of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
        const path = join(dir, entry.name)
        if (entry.isDirectory()) out.push(...(await files(path)))
        else {
          const one = await stat(path).catch(() => null)
          out.push(`${path}:${one?.mtimeMs ?? '-'}:${one?.size ?? '-'}`)
        }
      }
      return out.sort()
    }
    const packed = await stat(join(common, 'packed-refs')).then(
      one => `${one.mtimeMs}:${one.size}`,
      () => '-',
    )

    return [head, tip.trim(), packed, ...(await files(join(common, 'refs', 'tags')))].join('\n')
  } catch {
    return null
  }
}

/** The tags, from git, or as git last said them while the refs stand as they did. */
async function cachedReleases(ctx: Ctx, ref: ProjectRef): Promise<Release[] | null> {
  const key = await refsKey(ref.path)
  let memo = asked.get(ctx.run)
  if (!memo) asked.set(ctx.run, (memo = new Map()))
  const held = memo.get(ref.path)
  if (key !== null && held?.key === key) return held.found
  const found = await gitReleases(ctx, ref)
  if (found && key !== null) memo.set(ref.path, { key, found })

  return found
}

const same = (a: readonly Release[], b: readonly Release[]) => a.length === b.length && a.every((r, i) => r.tag === b[i]!.tag && r.at === b[i]!.at)

/**
 * The project's releases now: what git says, written into the project file when it changed (upkeep: no new revision,
 * the galaxy's phase untouched); what the file holds when git cannot say.
 */
export async function keptReleases(ctx: Ctx, ref: ProjectRef, project: CoreProject): Promise<Release[]> {
  const kept = releasesOf(project.releases)
  const found = await cachedReleases(ctx, ref)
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
