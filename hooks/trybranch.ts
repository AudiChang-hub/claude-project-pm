/**
 * Branches for testing only (T-267). A push to `try/<something>` on the remote needs no QA record, so what the remote
 * holds of such a branch is not pushed: everything that reads the remote's branches and means "this was pushed" leaves
 * them out with what is here. Shared by the mod and the core, which both ask git.
 */
import type { Git } from './sessions'

/** Whether a push to this ref on the remote is for testing only: a branch, by git's full name of it. */
export const isTryBranch = (remoteRef: string): boolean => /^refs\/heads\/try\/./.test(remoteRef)

/**
 * What of the remote is no branch work was pushed to: try/, and the refs the platforms keep for pull requests (GitHub,
 * Bitbucket, GitLab, Gerrit), which some fetch beside the branches: one may come from try/.
 */
const NOT_PUSHED = ['refs/heads/try/', 'refs/pull/', 'refs/pull-requests/', 'refs/merge-requests/', 'refs/changes/']

/** In any spelling of its letters: on a disk that does not tell case apart, try/x is kept under a Try that is there. */
const anyCase = (text: string) => text.replace(/[a-z]/gi, c => `[${c.toLowerCase()}${c.toUpperCase()}]`)
const TRY = anyCase('try')

/** A pattern as git's --exclude reads one (of these: `*`, which also takes a `/`, and `[xX]`). */
function isLike(name: string, pattern: string): boolean {
  const source = pattern.split(/(\*|\[\w\w\])/).map((part, i) => (i % 2 ? (part === '*' ? '.*' : part) : part.replace(/[.+^$()|{}\]\\]/g, '\\$&')))

  return new RegExp(`^${source.join('')}$`).test(name)
}

/** The remote's refs as they are kept here, by their names below refs/remotes/. */
export type RemoteRefs = {
  /** Those that say nothing of being pushed, as patterns for git's --exclude. */
  patterns: string[]
  /** Whether this one (as git prints it, origin/try/x) says nothing of being pushed. */
  isLeftOut: (name: string) => boolean
}

/**
 * Which refs below refs/remotes/ say nothing of being pushed, by where each remote's fetch puts what it takes: the
 * remote may have any name, and its settings any shape. One that no remote's settings name goes by its own name. A
 * remote's HEAD only points at another of its refs, which is looked at itself.
 */
export async function remoteRefs(git: Git): Promise<RemoteRefs> {
  const patterns = ['*/HEAD']
  const known: string[] = []
  for (const line of ((await git(['config', '--get-regexp', '^remote\\..*\\.fetch$'])) ?? '').split('\n')) {
    const [, from, to] = /\.fetch \+?([^:^]+):refs\/remotes\/(.+)$/.exec(line.trim()) ?? []
    if (!from || !to) continue
    known.push(to)
    // A name without refs/ in front is a branch's.
    const source = from.startsWith('refs/') || from.startsWith('*') ? from : from.startsWith('heads/') ? `refs/${from}` : `refs/heads/${from}`
    const [start = '', end] = source.toLowerCase().split('*')
    for (const ref of NOT_PUSHED) {
      if (start.startsWith(ref)) patterns.push(to)
      else if (end !== undefined && ref.startsWith(start)) {
        const rest = ref.slice(start.length)
        patterns.push(to.replace('*', `${anyCase(rest)}*`))
        // What stands after the star may be the end of `rest` itself: of refs/heads/*/x, the star of try/x is `try` (T-271).
        for (let i = 0; i < rest.length; i++) if (end.startsWith(rest.slice(i))) patterns.push(to.replace('*', anyCase(rest.slice(0, i))))
      }
    }
  }
  const isAny = (name: string, all: string[]) => all.some(pattern => isLike(name, pattern))

  return {
    patterns,
    // `git for-each-ref` writes remotes/origin/x where a branch here is called origin/x.
    isLeftOut: name => [name, name.replace(/^(refs\/)?remotes\//, '')].some(one => isAny(one, patterns) || (/\/try\//i.test(one) && !isAny(one, known))),
  }
}

/** rev-list's arguments for "not on any branch of a remote that work was pushed to". `names`: the refs below refs/remotes/, where they are known already. */
export async function notPushed(git: Git, names?: string[]): Promise<string[]> {
  const refs = await remoteRefs(git)
  const all = names ?? (await git(['for-each-ref', '--format=%(refname:strip=2)', 'refs/remotes']))?.split('\n')
  // Those the patterns do not name, by what stands before /try/: git not saying which there are, all.
  const others = (all ?? ['*/try/']).filter(name => !all || (refs.isLeftOut(name) && !refs.patterns.some(pattern => isLike(name, pattern))))
  const own = others.map(name => `${name.replace(/^remotes\//, '').split(/\/try\//i)[0]}/${TRY}/*`)

  return ['--not', ...[...new Set([...refs.patterns, ...own])].map(pattern => `--exclude=${pattern}`), '--remotes']
}

/** Whether a branch of a remote that work was pushed to holds `commit`. */
export async function isOnRemote(git: Git, commit: string): Promise<boolean> {
  // `  origin/HEAD -> origin/main` is two of them; colours, where the settings ask for them always, are none of the name.
  // eslint-disable-next-line no-control-regex
  const names = ((await git(['branch', '-r', '--contains', commit])) ?? '').replace(/\x1b\[[\d;]*m/g, '').split(/\s+/).filter(name => name && name !== '->')
  if (!names.length) return false
  const { isLeftOut } = await remoteRefs(git)

  return names.some(name => !isLeftOut(name))
}

/** The tips of the remote's branches that hold `sha`, other than itself. */
export async function newerTips(git: Git, sha: string): Promise<string[]> {
  const lines = ((await git(['for-each-ref', '--contains', sha, '--format=%(objectname) %(refname)', 'refs/remotes'])) ?? '').split('\n').filter(Boolean)
  if (!lines.length) return []
  const { isLeftOut } = await remoteRefs(git)
  const tips = lines.map(line => line.split(' ')).filter(([, name]) => !name || !isLeftOut(name)).map(([tip]) => tip!)

  return [...new Set(tips)].filter(tip => tip !== sha)
}
