/**
 * Layer 1, git and CI facts (docs/design/v1-core.md 7.1), ported from the mod's hooks/actions.ts (askRun to
 * checkPush) with the engine's process runner swapped for the core's. Answers are kept in memory: the MCP server
 * lives as long as its session and asks again only when an answer is too old to stand.
 */
import { betterCi, ciTargets, ciVerdict, isCiPending, isPushedContent, ownCommitOf, undeliveredOf, withOrigin } from '../../hooks/sessions'
import type { CiRun, Git } from '../../hooks/sessions'
import { isOnRemote, newerTips, notPushed } from '../../hooks/trybranch'
import type { CiCheck, PushCheck } from '../../types'
import type { Run } from './host'
import { GH_TIMEOUT_MS, GIT_TIMEOUT_MS } from './host'
import type { RepoState } from './releases'
import { repoState } from './releases'

/** How soon an answer is asked again: a pass stands, a failure may be re-run, a running CI moves on. */
const CI_RECHECK_MS: Record<CiCheck['state'], number> = { success: Infinity, failure: 5 * 60_000, pending: 60_000, unknown: 10 * 60_000 }
const CI_CANDIDATES = 3
const CI_TIPS = 2

export type Facts = {
  run: Run
  now: () => number
  ci: Map<string, CiCheck>
  push: Map<string, PushCheck>
  board: BoardMemory
}

/**
 * What the board's refreshes keep between them (T-236): each program's answer with the state of the repository it was
 * given in, the programs on their way, and what was last found, which stands while the rest is caught up.
 */
type BoardMemory = {
  kept: Map<string, { out: string | null; stamp: string; until: number; isUnknown: boolean }>
  flights: Map<string, Promise<string | null>>
  push: Map<string, PushCheck>
  last: Map<string, unknown>
  running: number
  waiting: (() => void)[]
}

export function newFacts(run: Run, now: () => number = Date.now): Facts {
  return { run, now, ci: new Map(), push: new Map(), board: { kept: new Map(), flights: new Map(), push: new Map(), last: new Map(), running: 0, waiting: [] } }
}

async function askRun(f: Facts, cwd: string, id: string): Promise<{ state: CiCheck['state']; sha: string | null }> {
  const out = await f.run(['gh', 'run', 'view', id, '--json', 'status,conclusion,workflowName,headSha'], cwd, GH_TIMEOUT_MS)
  try {
    const one = out === null ? null : (JSON.parse(out) as CiRun & { headSha?: string })
    const runs = one && (await withOrigin([one], `/${id}`, argv => f.run(argv, cwd, GH_TIMEOUT_MS)))

    return one ? { state: ciVerdict(runs ?? []), sha: typeof one.headSha === 'string' ? one.headSha : null } : { state: 'unknown', sha: null }
  } catch {
    return { state: 'unknown', sha: null }
  }
}

async function askCommit(f: Facts, cwd: string, sha: string): Promise<CiCheck['state']> {
  const out = await f.run(['gh', 'run', 'list', '--commit', sha, '--limit', '20', '--json', 'status,conclusion,workflowName'], cwd, GH_TIMEOUT_MS)
  try {
    const runs: unknown = out === null ? null : JSON.parse(out)

    return Array.isArray(runs) ? ciVerdict((await withOrigin(runs as CiRun[], `?head_sha=${sha}&per_page=100`, argv => f.run(argv, cwd, GH_TIMEOUT_MS))) ?? []) : 'unknown'
  } catch {
    return 'unknown'
  }
}

async function askCommitOrNewer(f: Facts, cwd: string, sha: string): Promise<{ target: string; state: CiCheck['state'] }> {
  let best = { target: `commit ${sha.slice(0, 7)}`, state: await askCommit(f, cwd, sha) }
  if (best.state === 'success') return best
  const tips = await newerTips(args => f.run(['git', ...args], cwd, GIT_TIMEOUT_MS), sha)
  for (const tip of tips.slice(0, CI_TIPS)) {
    const state = await askCommit(f, cwd, tip)
    if (betterCi(state, best.state) === state && state !== best.state) best = { target: `commit ${tip.slice(0, 7)}`, state }
  }

  return best
}

/** What GitHub says about the CI `text` left running in `cwd` (the mod's askCi, unchanged in what it asks). */
export async function askCi(f: Facts, cwd: string, text: string, saidAt: number): Promise<Omit<CiCheck, 'words' | 'checkedAt'>> {
  if (!cwd) return { target: '', state: 'unknown' }
  const named = ciTargets(text)
  let first = ''
  const handed: string[] = []
  for (const id of named.runs.slice(0, CI_CANDIDATES)) {
    const { state, sha } = await askRun(f, cwd, id)
    if (state === 'success' || state === 'pending') return { target: `run ${id}`, state }
    if (sha) handed.push(sha)
    else if (state !== 'unknown') return { target: `run ${id}`, state }
    first ||= `run ${id}`
  }
  const commits: string[] = []
  for (const short of [...handed, ...named.shas.slice(0, CI_CANDIDATES)]) {
    const sha = await f.run(['git', 'rev-parse', '--verify', '--quiet', `${short}^{commit}`], cwd, GIT_TIMEOUT_MS)
    if (sha && !commits.includes(sha)) commits.push(sha)
  }
  const isHeldBy = async (older: string, newer: string) => (await f.run(['git', 'merge-base', '--is-ancestor', older, newer], cwd, GIT_TIMEOUT_MS)) !== null
  const latest: string[] = []
  for (const sha of commits) {
    let isOlder = false
    for (const other of commits) if (other !== sha && (await isHeldBy(sha, other))) isOlder = true
    if (!isOlder) latest.push(sha)
  }
  let failed: { target: string; state: CiCheck['state'] } | null = null
  for (const sha of latest) {
    const answer = await askCommitOrNewer(f, cwd, sha)
    if (answer.state === 'success' || answer.state === 'pending') return answer
    if (answer.state === 'failure') failed ??= answer
    first ||= answer.target
  }
  if (failed) return failed
  const head = await f.run(['git', 'log', '-1', '--format=%H %ct'], cwd, GIT_TIMEOUT_MS)
  const [full, at] = head?.split(' ') ?? []
  if (full && Number(at) * 1000 <= saidAt) {
    const state = await askCommit(f, cwd, full)
    if (state !== 'unknown') return { target: `commit ${full.slice(0, 7)}`, state }
    first ||= `commit ${full.slice(0, 7)}`
  }

  return { target: first, state: 'unknown' }
}

/** The CI answer standing for these words, held while it is fresh. */
export function heldCi(f: Facts, id: string, text: string): CiCheck | undefined {
  const held = f.ci.get(id)

  return held && held.words === text && f.now() - held.checkedAt < CI_RECHECK_MS[held.state] ? held : undefined
}

export async function checkCi(f: Facts, id: string, cwd: string, text: string, saidAt: number): Promise<CiCheck> {
  const held = heldCi(f, id, text)
  if (held) return held
  const check: CiCheck = { ...(await askCi(f, cwd, text, saidAt)), words: text, checkedAt: f.now() }
  f.ci.set(id, check)

  return check
}

/** What git says of the commit and push the words leave (the mod's checkPush): read only, no fetch. */
export async function checkPush(f: Facts, id: string, cwd: string, text: string): Promise<PushCheck | undefined> {
  const left = undeliveredOf(text)
  const own = ownCommitOf(text)
  if (!cwd || (!own && !left?.kinds.some(kind => kind === 'commit' || kind === 'push'))) return undefined
  const now = f.now()
  const held = f.push.get(id)
  if (held && held.words === text && ((held.isPushed && held.isClean) || now - held.checkedAt < 60_000)) return held
  const git = (args: string[]) => f.run(['git', ...args], cwd, GIT_TIMEOUT_MS)
  const isClean = (await git(['--no-optional-locks', 'status', '--porcelain'])) === ''
  const sha = own ?? left?.sha ?? null
  const isHere = !!sha && !!(await git(['rev-parse', '--verify', '--quiet', `${sha}^{commit}`]))
  const isPushed = isHere ? await isPushedContent(git, sha) : !sha && isClean && (await isOnRemote(git, 'HEAD'))
  const check: PushCheck = { words: text, sha: sha ?? '', isPushed, isClean, isOwn: isHere && sha === own, checkedAt: now }
  f.push.set(id, check)

  return check
}

// ── The board's look at git and GitHub (T-236) ──
//
// The board is drawn again every five seconds while it is open. What git said is kept with the state of the refs it was
// said in (repoState), so a refresh with nothing changed starts no program. With something changed it starts so many at
// most, however many sessions and work items there are; what is left over is caught up at the next refreshes, which find
// the answers of the earlier ones kept.

/** The programs one refresh of the board may start, and how long it waits on them. */
export const REFRESH = { programs: 10, waitMs: 3_500 }
/** The same for a board a person or the model asks for once: no later refresh would catch the rest up. */
export const ASKED_ONCE = { programs: 40, waitMs: 6_000 }
const AT_ONCE = 3
const MINUTE = 60_000
/** `git status` cannot be told from the refs: asked again within the minute the board promises. */
const STATUS_HOLD_MS = 50_000
/**
 * A git that failed is asked again within the minute, though nothing changed: it may not have started at all. Where
 * failing is an answer (mayFail) and it failed twice so, it stands for longer.
 */
const FAILED_HOLD_MS = 50_000
const NONE_HOLD_MS = 10 * MINUTE
const KEPT_MAX = 20_000
/** Commits named in one command (Windows allows 32,767 characters). */
const NAMED_AT_ONCE = 300

/** One refresh: the programs it may still start, and whether something was left for the next. */
export type Look = { facts: Facts; left: number; isOver: boolean; isLeft: boolean; over: Promise<void>; states: Map<string, Promise<RepoState | null>>; branches: Map<string, Promise<string>> }

/** Thrown for an answer this refresh does not get any more: the next one asks on. */
class Later extends Error {}

export function newLook(facts: Facts, { programs, waitMs } = REFRESH): Look {
  const look: Look = { facts, left: programs, isOver: false, isLeft: false, over: Promise.resolve(), states: new Map(), branches: new Map() }
  look.over = new Promise(resolve => {
    setTimeout(() => {
      look.isOver = true
      resolve()
    }, waitMs).unref?.()
  })

  return look
}

function stateOf(look: Look, cwd: string): Promise<RepoState | null> {
  let state = look.states.get(cwd)
  if (!state) look.states.set(cwd, (state = repoState(cwd, look.branches)))

  return state
}

/**
 * Whether failing is how the program says no: no such setting, no upstream, no such commit, no common commit, no commit yet for HEAD's
 * tags, GitHub not to be asked. Any other that fails has said nothing.
 */
function mayFail(argv: string[]): boolean {
  if (argv[0] !== 'git') return true
  if (argv.includes('--git-path')) return false

  return ['config', 'rev-parse', 'symbolic-ref', 'cat-file', 'merge-base'].includes(argv[1]!) || argv.includes('--merged')
}

type Asking = { argv: string[]; cwd: string; timeoutMs?: number; scope: string; stamp: string; holdMs?: number | ((out: string) => number) }

/**
 * A program's answer: the one kept, while `stamp` is what it was; one on its way; else asked, while this refresh may.
 * Throws Later for one that failed and said nothing: what the board last found stands until it is asked again.
 */
async function ask(look: Look, one: Asking): Promise<string | null> {
  const { now, board } = look.facts
  const key = [one.scope, ...one.argv].join('\0')
  const held = board.kept.get(key)
  if (held && held.stamp === one.stamp && now() < held.until) {
    if (!held.isUnknown) return held.out
    look.isLeft = true
    throw new Later()
  }
  const flight = `${one.stamp}\0${key}`
  let answer = board.flights.get(flight)
  if (!answer) {
    if (look.isOver || look.left <= 0) {
      look.isLeft = true
      throw new Later()
    }
    look.left -= 1
    answer = start(look, one, key).finally(() => board.flights.delete(flight))
    board.flights.set(flight, answer)
  }
  try {
    return await Promise.race([
      answer,
      look.over.then(() => {
        throw new Later()
      }),
    ])
  } catch (err) {
    look.isLeft = true
    throw err
  }
}

/** Starts it once fewer than AT_ONCE run; what it says is kept, also when the board stopped waiting for it. */
async function start(look: Look, { argv, cwd, timeoutMs = GIT_TIMEOUT_MS, stamp, holdMs = Infinity }: Asking, key: string): Promise<string | null> {
  const { run, now, board } = look.facts
  if (board.running >= AT_ONCE) await new Promise<void>(resolve => board.waiting.push(resolve))
  else board.running += 1
  try {
    if (look.isOver) throw new Later()
    const began = performance.now()
    const out = await run(argv, cwd, timeoutMs)
    const hold = typeof holdMs === 'number' ? holdMs : holdMs(out ?? '')
    const isUnknown = out === null && !mayFail(argv)
    const before = board.kept.get(key)
    const isNone = out === null && !isUnknown && before?.out === null && before.stamp === stamp && performance.now() - began < timeoutMs * 0.9
    board.kept.delete(key)
    board.kept.set(key, { out, stamp, until: now() + (out === null ? Math.min(hold, isNone ? NONE_HOLD_MS : FAILED_HOLD_MS) : hold), isUnknown })
    if (board.kept.size > KEPT_MAX) board.kept.delete(board.kept.keys().next().value!)
    if (isUnknown) throw new Later()

    return out
  } finally {
    // The place goes to the next one waiting, else is free.
    const next = board.waiting.shift()
    if (next) next()
    else board.running -= 1
  }
}

/** A run for one refresh: what depends on the checkout (HEAD, tags, settings) or on GitHub. Throws Later. */
export function lookRun(look: Look): Run {
  return async (argv, cwd, timeoutMs) => {
    const state = await stateOf(look, cwd)
    if (!state) return null
    if (argv[0] !== 'git') return ask(look, { argv, cwd, timeoutMs, scope: state.common, stamp: '', holdMs: MINUTE })
    // Where the remotes' branches are kept is one setting for all of the repository's worktrees; one that changed tells
    // only once a fetch has moved them.
    if (argv[1] === 'config') return askShared(look, state, argv.slice(1))
    // Where git's hooks are may also be set in files not looked at here (the system's settings).
    const holdMs = state.local === null ? MINUTE : argv.includes('--git-path') ? NONE_HOLD_MS : Infinity

    return ask(look, { argv, cwd, timeoutMs, scope: cwd, stamp: state.local ?? '', holdMs })
  }
}

/** The same, with null (git did not answer) for what is left for the next refresh. */
export function quietRun(look: Look): Run {
  const run = lookRun(look)

  return (argv, cwd, timeoutMs) => run(argv, cwd, timeoutMs).catch(err => (err instanceof Later ? null : Promise.reject(err)))
}

/** `find`'s answer, or, when this refresh does not get it, the last one for `key` (null before any). */
export async function orLast<T>(look: Look, key: string, find: () => Promise<T>): Promise<T | null> {
  const { last } = look.facts.board
  try {
    const found = await find()
    last.set(key, found)

    return found
  } catch (err) {
    if (!(err instanceof Later)) throw err

    return (last.get(key) as T | undefined) ?? null
  }
}

/** A question about the repository as a whole, the same from each of its worktrees. */
const askShared = (look: Look, state: RepoState, args: string[], holdMs: Asking['holdMs'] = Infinity) =>
  ask(look, { argv: ['git', ...args], cwd: state.top, scope: state.common, stamp: state.shared ?? '', holdMs: state.shared === null ? MINUTE : holdMs })

/** The commits `names` (hashes, short or full) stand for, those the repository lacks left out; null outside git. */
export async function commitsOf(look: Look, cwd: string, names: string[]): Promise<Map<string, string> | null> {
  const state = await stateOf(look, cwd)
  if (!state) return null
  const all = [...new Set(names)].sort()
  const hashes = all.filter(name => /^[0-9a-f]{4,64}$/i.test(name))
  const found = new Map<string, string>()
  for (let i = 0; i < hashes.length; i += NAMED_AT_ONCE) {
    const some = hashes.slice(i, i + NAMED_AT_ONCE)
    const fulls = (out: string) => out.split('\n').filter(Boolean)
    const fullOf = (out: string[], name: string) => out.find(full => full.startsWith(name.toLowerCase()))
    // One it lacks may still come without any branch moving: asked again after a minute.
    const hold = (out: string) => (some.every(name => fullOf(fulls(out), name)) ? Infinity : MINUTE)
    const out = await askShared(look, state, ['rev-list', '--no-walk', '--ignore-missing', ...some.map(name => `${name}^{commit}`)], hold)
    for (const name of some) {
      const full = fullOf(fulls(out ?? ''), name)
      if (full) found.set(name, full)
    }
  }
  // A name that is no hash (a tag somebody recorded): as the check before a push reads it.
  for (const name of all.filter(one => !hashes.includes(one))) {
    const full = await askShared(look, state, ['rev-parse', '--verify', '--quiet', `${name}^{commit}`])
    if (full) found.set(name, full)
  }

  return found
}

/** Commands whose answer is about the commits they name alone, which never change. */
const ABOUT_COMMITS = ['merge-base', 'cherry', 'log', 'ls-tree', 'diff', 'diff-tree', 'rev-list']
const FULL = /^[0-9a-f]{40,64}\^?$/

/**
 * isPushedContent's git, for a commit on no remote branch: each remote branch it names is read as the commit it is at
 * (`tips`), so what was found of that commit stands until that branch moves, whatever other branches do.
 */
function contentGit(look: Look, state: RepoState, tips: Map<string, string>): Git {
  return async args => {
    if (args[0] === 'branch') return ''
    const end = args.includes('--') ? args.indexOf('--') : args.length
    const said = args.map((arg, i) => {
      const [from, to] = arg.split('..')

      return i >= end || arg.startsWith('-') ? arg : to && tips.has(to) ? `${from}..${tips.get(to)}` : (tips.get(arg) ?? arg)
    })
    const [command, ...rest] = said[0] === '-c' ? said.slice(2, end) : said.slice(0, end)
    const isFixed = ABOUT_COMMITS.includes(command!) && rest.every(arg => arg.startsWith('-') || arg.split('..').every(sha => FULL.test(sha)))
    if (!isFixed) return askShared(look, state, said)

    return ask(look, { argv: ['git', ...said], cwd: state.top, scope: state.common, stamp: state.shallow })
  }
}

/** Which of `shas` are on no remote branch (those for testing, try/…, are none), with where each remote branch is. */
async function notOnRemote(look: Look, state: RepoState, shas: string[]): Promise<{ missing: Set<string>; tips: Map<string, string> }> {
  const refs = await askShared(look, state, ['for-each-ref', '--format=%(objectname)%09%(refname:short)', 'refs/remotes'])
  const tips = new Map((refs ?? '').split('\n').filter(Boolean).map(line => [line.slice(line.indexOf('\t') + 1), line.slice(0, line.indexOf('\t'))]))
  const missing = new Set<string>()
  const all = [...new Set(shas)].sort()
  // No remote branch: on none of them (asked, git would list the whole history).
  if (!tips.size) return { missing: new Set(all), tips }
  const not = await notPushed(args => askShared(look, state, args), [...tips.keys()])
  for (let i = 0; i < all.length; i += NAMED_AT_ONCE) {
    const some = all.slice(i, i + NAMED_AT_ONCE)
    const out = await askShared(look, state, ['rev-list', ...some, ...not])
    const left = new Set((out ?? '').split('\n'))
    for (const sha of some) if (left.has(sha)) missing.add(sha)
  }

  return { missing, tips }
}

/** A session whose words the board asks git and GitHub about. */
export type Asked = { id: string; cwd: string; text: string; saidAt: number }

/**
 * Commit, push and CI for every session of the board at once (what checkPush and checkCi say of one): the sessions of
 * a repository share its questions, those on a remote branch are told first, and only then is the content of the others
 * compared, one after another, once `first` is through. What this refresh does not get stands as it was last found.
 */
export async function boardFacts(look: Look, asks: Asked[], first: Promise<unknown>): Promise<Map<string, { ci?: CiCheck; push?: PushCheck }>> {
  const { facts } = look
  const found = new Map<string, { ci?: CiCheck; push?: PushCheck }>(asks.map(one => [one.id, {}]))
  const later: (() => Promise<void>)[] = []
  /** `find`'s answer, or `or` when this refresh does not get it. */
  const unless = <T, U>(find: Promise<T>, or: U): Promise<T | U> => find.catch(err => (err instanceof Later ? or : Promise.reject(err)))
  type Want = { one: Asked; own: string | null; sha: string | null; isCommitLeft: boolean; prev?: PushCheck; isClean: boolean }
  const byRepo = new Map<string, { state: RepoState; wants: Want[] }>()
  for (const one of asks) {
    const left = undeliveredOf(one.text)
    const own = ownCommitOf(one.text)
    if (!one.cwd || (!own && !left?.kinds.some(kind => kind === 'commit' || kind === 'push'))) continue
    const state = await stateOf(look, one.cwd)
    if (!state) {
      // Its folder is gone, or in no repository: git has nothing to say there.
      found.get(one.id)!.push = { words: one.text, sha: own ?? left?.sha ?? '', isPushed: false, isClean: false, isOwn: false, checkedAt: facts.now() }
      continue
    }
    const held = facts.board.push.get(one.id)
    const group = byRepo.get(state.common) ?? { state, wants: [] }
    group.wants.push({ one, own, sha: own ?? left?.sha ?? null, isCommitLeft: !!left?.kinds.includes('commit'), prev: held?.words === one.text ? held : undefined, isClean: false })
    byRepo.set(state.common, group)
  }
  const repos = [...byRepo.values()].map(async ({ state, wants }) => {
    const commits = await unless(commitsOf(look, state.top, wants.flatMap(w => w.sha ?? [])), undefined)
    // Whether the folder is clean counts only where the words leave a commit, or name none (leftOf): not asked otherwise.
    await Promise.all(
      wants
        .filter(w => w.isCommitLeft || !w.sha)
        .map(async w => {
          const own = (await stateOf(look, w.one.cwd))!
          const status = ask(look, { argv: ['git', '--no-optional-locks', 'status', '--porcelain'], cwd: own.top, scope: own.top, stamp: own.local ?? '', holdMs: STATUS_HOLD_MS })
          w.isClean = await unless(status.then(out => out === ''), w.prev?.isClean ?? false)
        }),
    )
    const heads = new Map<Want, string>()
    for (const w of wants) {
      if (w.sha || !w.isClean) continue
      const head = (await stateOf(look, w.one.cwd))!.head ?? (await unless(lookRun(look)(['git', 'rev-parse', 'HEAD'], w.one.cwd), undefined))
      if (head) heads.set(w, head)
    }
    const shas = [...(commits?.values() ?? []), ...heads.values()]
    const remote = shas.length ? await unless(notOnRemote(look, state, shas), undefined) : null
    for (const w of wants) {
      const full = w.sha ? commits?.get(w.sha) : heads.get(w)
      const say = (isPushed: boolean, isWhole: boolean) => {
        const push: PushCheck = { words: w.one.text, sha: w.sha ?? '', isPushed, isClean: w.isClean, isOwn: !!full && w.sha === w.own && !!w.own, checkedAt: facts.now() }
        found.get(w.one.id)!.push = push
        if (isWhole) facts.board.push.set(w.one.id, push)
      }
      if ((w.sha && commits === undefined) || (full && remote === undefined)) {
        // Not even that was asked yet: as last found, with what is known of the folder now.
        if (w.prev) found.get(w.one.id)!.push = { ...w.prev, isClean: w.isClean }
      } else if (!full || !remote) say(false, true)
      else if (!remote.missing.has(full)) say(true, true)
      else if (!w.sha || !remote.tips.size) say(false, true)
      else {
        // On no remote branch itself; whether its change is, picked over or squashed, takes many questions.
        say(w.prev?.isPushed ?? false, false)
        later.push(async () => {
          const isPushed = await unless(isPushedContent(contentGit(look, state, remote.tips), full), null)
          if (isPushed !== null) say(isPushed, true)
        })
      }
    }
  })
  await Promise.all(repos)
  for (const one of asks) {
    if (!isCiPending(one.text)) continue
    const held = facts.ci.get(one.id)
    if (held?.words === one.text) found.get(one.id)!.ci = held
    later.push(async () => {
      const ci = await unless(checkCi({ ...facts, run: lookRun(look) }, one.id, one.cwd, one.text, one.saidAt), null)
      if (ci) found.get(one.id)!.ci = ci
    })
  }
  if (later.length) await first
  // As many at a time as programs may run, so the first ones are done with before the last begin.
  const next = later.values()
  await Promise.all(
    Array.from({ length: AT_ONCE }, async () => {
      for (const one of next) await one()
    }),
  )

  return found
}
