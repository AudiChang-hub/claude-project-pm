/**
 * The project's releases (T-80): its git tags of the form vX.Y.Z, annotated or lightweight, reachable from HEAD, each
 * with its date (an annotated tag's own, a lightweight one's commit's: git's creatordate). The cosmic timeline counts
 * them (hooks/cosmic.ts). They are kept in the project file, so the pane, which does not run git for it, and the web
 * board read the same list; a git that cannot answer leaves the list kept as it was (none at first: R = 0), quietly.
 */
import { releasesOf } from '../../hooks/cosmic'
import type { Release } from '../../hooks/cosmic'
import type { Ctx } from './context'
import { GIT_TIMEOUT_MS } from './host'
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

const same = (a: readonly Release[], b: readonly Release[]) => a.length === b.length && a.every((r, i) => r.tag === b[i]!.tag && r.at === b[i]!.at)

/**
 * The project's releases now: what git says, written into the project file when it changed (upkeep: no new revision,
 * the galaxy's phase untouched); what the file holds when git cannot say.
 */
export async function keptReleases(ctx: Ctx, ref: ProjectRef, project: CoreProject): Promise<Release[]> {
  const kept = releasesOf(project.releases)
  const found = await gitReleases(ctx, ref)
  if (!found || same(found, kept)) return kept
  // A project nobody has taken up (no PM, no work item) gets no file for it: it is shown, not kept.
  if (!project.pmId && !project.ledger.length) return found
  try {
    await changeProject(ref, current => (same(releasesOf(current.releases), found) ? null : { project: { ...current, releases: found }, result: null }), ctx.env, { isUpkeep: true })
  } catch {
    // Not written this time (the file is held or read-only): the board still shows what git said; the next one writes it.
  }

  return found
}
