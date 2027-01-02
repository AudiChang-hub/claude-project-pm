/**
 * The hard gate in git (docs/design/v1-core.md 6.2): `project-pm check pre-push` blocks a push whose commits no QA
 * record covers, `project-pm skip "<reason>"` (typed as `git pm skip`) lets one through on the record, and the board
 * names commits that reached the remote without the check (`git push --no-verify`).
 *
 * A QA record covers its commit and every commit before it: `git rev-list <pushed> --not <remote> <QA commits>`
 * lists exactly the commits nobody checked. A push to a branch for testing only (try/…) needs no record, and what such a
 * branch holds counts as pushed nowhere here (hooks/trybranch.ts, T-267).
 */
import { readFile, stat } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'

import type { HookRecord } from '../../hooks/pushhook'
import { HOOK_MARKER, hookRecords, isTakenOut, lostCheckIn } from '../../hooks/pushhook'
import { itemCode } from '../../hooks/sessions'
import { isTryBranch, notPushed, remoteRefs } from '../../hooks/trybranch'
import type { Git } from '../../hooks/sessions'
import type { LostCheck } from '../../types'
import type { NoAnswer } from './asked'
import { surely } from './asked'
import type { Run } from './host'
import { GIT_TIMEOUT_MS } from './host'
import { localRealpath } from './localpath'
import { ct } from './messages'
import type { ProjectRef } from './project'
import { gitFolder } from './project'
import { NoAnswerError, changeProject, listIn, loadProject, paths, readJsonFile, readToAdd, withLock, writeAtomic } from './store'
import type { NoteUnread } from './store'
import type { CoreItem, CoreProject } from './types'
import { uuidv7 } from './identity'

const ZERO = /^0+$/

export { HOOK_MARKER, hookRecords }

/** The commits as the verdicts that let work out name them: a pass, or a skip with its reason. */
const qaNames = (project: CoreProject): string[] => [...new Set(project.ledger.filter(i => i.qa && i.qa.commit && (i.qa.result === 'pass' || (i.qa.result === 'skipped' && i.qa.note.trim()))).map(i => i.qa!.commit!))]

/** Those of them this repository holds. */
export async function qaCommits(project: CoreProject, cwd: string, run: Run): Promise<string[]> {
  const held: string[] = []
  for (const sha of qaNames(project)) {
    const full = await run(['git', 'rev-parse', '--verify', '--quiet', `${sha}^{commit}`], cwd, GIT_TIMEOUT_MS)
    if (full) held.push(full)
  }

  return held
}

/** The commits in `range` (rev-list arguments) that no QA record covers, newest first. `held`: the QA records' commits, where they were looked up already. */
export async function uncovered(project: CoreProject, cwd: string, run: Run, range: string[], held?: string[]): Promise<string[] | null> {
  const covers = held ?? (await qaCommits(project, cwd, run))
  // `^sha` first: a --not in `range` flips every argument after it, the ^ of these too.
  const out = await run(['git', 'rev-list', ...covers.map(sha => `^${sha}`), ...range], cwd, GIT_TIMEOUT_MS * 3)
  if (out === null) return null

  return out.split('\n').filter(Boolean)
}

/** The work item a commit belongs to, from the commits recorded on items. */
export function itemOfCommit(items: CoreItem[], sha: string): CoreItem | undefined {
  return items.find(item => (item.commits ?? []).some(c => c.startsWith(sha) || sha.startsWith(c)))
}

export type PushCheck = { ok: true; problems?: string[] } | { ok: false; message: string; commits: string[]; problems?: string[] }

/** Checks git's pre-push input (`<local ref> <local sha> <remote ref> <remote sha>` per line) against the ledger. Throws NoAnswerError where git does not answer. */
export async function checkPrePush(ref: ProjectRef, stdin: string, run: Run, env: NodeJS.ProcessEnv = process.env): Promise<PushCheck> {
  // One whose setup was removed, while the hook stays for the others that share it (T-140), is not stopped. A record that
  // cannot be read says nothing of that.
  if (isTakenOut(await readJsonFile<unknown>(paths(env).installLog).catch(() => null), ref.key)) return { ok: true }
  const project = await loadProject(ref, env)
  // A project that does not use the PM is not stopped.
  if (project.ledger.length === 0) return { ok: true }
  const left: string[] = []
  const problems: string[] = []
  const sure = surely(run)
  const git: Git = args => sure(['git', ...args], ref.cwd, GIT_TIMEOUT_MS)
  for (const line of stdin.split('\n')) {
    // From its end: git writes what was pushed as it was typed (HEAD^{/Add the coupon}), spaces and all.
    const words = line.trim().split(/\s+/)
    const [local, remoteRef = '', remote] = words.length > 4 ? words.slice(-3) : words.slice(1)
    if (!local || ZERO.test(local) || isTryBranch(remoteRef)) continue
    const localRef = words.length > 4 ? words.slice(0, -3).join(' ') : words[0]!
    // The remote's tip, when this repository holds it (someone else may have pushed since the last fetch). One that came
    // there from a branch for testing hides nothing: the work on top of it needs a record, which covers it too.
    const isKnown = !!remote && !ZERO.test(remote) && (await sure(['git', 'cat-file', '-e', `${remote}^{commit}`], ref.cwd, GIT_TIMEOUT_MS)) !== null
    const range = isKnown ? [local, `^${remote}`] : [local, ...(await notPushed(git))]
    const commits = await uncovered(project, ref.cwd, sure, range)
    // git cannot answer (a shallow clone, a missing object): no guess blocks the push, but it is said and kept.
    if (commits === null) {
      problems.push(ct('push.gitFailed', { ref: localRef }))
      continue
    }
    for (const sha of commits) if (!left.includes(sha)) left.push(sha)
  }
  const said = problems.length ? { problems } : {}
  if (!left.length) return { ok: true, ...said }

  return { ok: false, message: blockMessage(project.ledger, left), commits: left, ...said }
}

/** How long a push the check could not check stays on the board. */
export const PROBLEM_SHOWN_MS = 7 * 24 * 60 * 60 * 1000

export type PushProblem = { at: number; reason: string }

function problemsFile(ref: ProjectRef, env: NodeJS.ProcessEnv): string {
  // Beside the project's file, not in it: the problem may be that the project's file cannot be read.
  return join(paths(env).home, 'push-checks', `${ref.file}.json`)
}

/** Keeps a push the check could not check (the last ten). Throws, with the list as it was, where that cannot be opened (T-120). */
export async function recordPushProblem(ref: ProjectRef, reason: string, env: NodeJS.ProcessEnv = process.env, now = Date.now()): Promise<void> {
  const file = problemsFile(ref, env)
  await withLock(file, async () => {
    const held = (await readToAdd<{ problems?: PushProblem[] }>(file, 'problems'))?.problems ?? []
    await writeAtomic(file, `${JSON.stringify({ problems: [...held, { at: now, reason }].slice(-10) }, null, 2)}\n`)
  })
}

/** The pushes the check could not check in the last week, oldest first. `note` is told where their list cannot be read (T-122). */
export async function pushProblems(ref: ProjectRef, env: NodeJS.ProcessEnv = process.env, now = Date.now(), note?: NoteUnread): Promise<PushProblem[]> {
  const held = await listIn<PushProblem>(problemsFile(ref, env), 'problems', note)

  return held.filter(p => typeof p.at === 'number' && typeof p.reason === 'string' && now - p.at < PROBLEM_SHOWN_MS)
}

/**
 * `project-pm check pre-push`: the exit code for git and what to tell the person. A push the check cannot check goes
 * through (a broken PM must not stop work) but is said here and kept for the board; one it holds gets the reasons. One git gave no
 * answer about is held, in seconds: the next try may well get one (T-287).
 */
export async function prePushHook(ref: ProjectRef, stdin: string, run: Run, env: NodeJS.ProcessEnv = process.env, now = Date.now()): Promise<{ code: number; stderr: string }> {
  try {
    const checked = await checkPrePush(ref, stdin, run, env)
    const said: string[] = checked.ok ? [] : [`\n${checked.message}\n`]
    for (const reason of checked.problems ?? []) {
      const isListed = await recordPushProblem(ref, reason, env, now).then(() => true, () => false)
      said.push(ct('push.notChecked', { reason }) + ct(isListed ? 'push.listed' : 'push.unlisted'))
    }

    return { code: checked.ok ? 0 : 1, stderr: said.join('\n') }
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err)
    if (err instanceof NoAnswerError) return { code: 1, stderr: ct('push.held', { reason }) }
    await recordPushProblem(ref, reason, env, now).catch(() => {})

    return { code: 0, stderr: ct('push.checkFailed', { reason }) }
  }
}

function blockMessage(items: CoreItem[], commits: string[]): string {
  const groups = new Map<string, { item?: CoreItem; shas: string[] }>()
  for (const sha of commits) {
    const item = itemOfCommit(items, sha)
    const key = item ? String(item.id) : ''
    const group = groups.get(key) ?? { item, shas: [] }
    group.shas.push(sha)
    groups.set(key, group)
  }
  const lines = [...groups.values()].map(g =>
    g.item
      ? ct('push.lineItem', { code: itemCode(g.item.id), text: g.item.text, n: g.shas.length, sha: g.shas[0]!.slice(0, 7) })
      : ct('push.lineNone', { n: g.shas.length, sha: g.shas[0]!.slice(0, 7) }),
  )
  const first = [...groups.values()].find(g => g.item)?.item

  return ct('push.blocked', { lines: lines.join('\n'), ask: first ? ct('push.askItem', { code: itemCode(first.id) }) : ct('push.askNone') })
}

/** `skip "<reason>"`: records a skipped QA at HEAD on the item the unpushed commits belong to, or on a new item. Throws NoAnswerError, with nothing recorded, where git does not answer. */
export async function skipPush(ref: ProjectRef, reason: string, host: Run, env: NodeJS.ProcessEnv = process.env, now = Date.now()): Promise<{ code: string; sha: string; isNew: boolean }> {
  const run = surely(host)
  const head = await run(['git', 'rev-parse', 'HEAD'], ref.cwd, GIT_TIMEOUT_MS)
  if (!head) throw new Error('git rev-parse HEAD failed')
  const branch = (await run(['git', 'rev-parse', '--abbrev-ref', 'HEAD'], ref.cwd, GIT_TIMEOUT_MS)) || 'HEAD'
  const pending = ((await run(['git', 'rev-list', 'HEAD', ...(await notPushed(args => run(['git', ...args], ref.cwd, GIT_TIMEOUT_MS)))], ref.cwd, GIT_TIMEOUT_MS * 3)) ?? '').split('\n').filter(Boolean)
  const done = await changeProject(
    ref,
    project => {
      const qa = { result: 'skipped' as const, by: 'user', at: now, note: reason, commit: head }
      const target = [head, ...pending].map(sha => itemOfCommit(project.ledger, sha)).find(Boolean)
      if (target) {
        const changed: CoreItem = { ...target, qa, updatedAt: now, updatedBy: { actor: 'user' }, rev: (target.rev ?? 0) + 1 }

        return { project: { ...project, ledger: project.ledger.map(i => (i.id === target.id ? changed : i)) }, result: { id: target.id, isNew: false } }
      }
      const item: CoreItem = {
        id: project.nextId,
        text: ct('push.unregistered', { branch, sha: head.slice(0, 7) }),
        owner: null,
        status: 'open',
        note: '',
        createdAt: now,
        updatedAt: now,
        qa,
        commits: [head],
        uid: uuidv7(now),
        createdBy: { actor: 'user' },
        updatedBy: { actor: 'user' },
        rev: 1,
      }

      return { project: { ...project, ledger: [...project.ledger, item], nextId: project.nextId + 1 }, result: { id: item.id, isNew: true } }
    },
    env,
  )

  return { code: itemCode(done!.result.id), sha: head, isNew: done!.result.isNew }
}

/**
 * Commits on the current branch's remote that no QA record covers: pushed past the check (`git push --no-verify`).
 * Only commits the remote got after init put the hook in (`baseline`, the remote branches then) and after the
 * ledger's first item (before it the project did not use the PM, and the check let everything through).
 * Null when there is no remote branch to ask about, or only one for testing (try/…). `commitsOf` looks many commits up at once (each name to the full hash,
 * those the repository lacks left out; null when git did not answer): the board's, which asks again every few seconds
 * (T-236). Only the board's: the check before a push looks each one up itself.
 */
export async function pushedUnchecked(project: CoreProject, cwd: string, run: Run, baseline: string[], commitsOf?: (names: string[]) => Promise<Map<string, string> | null>): Promise<{ branch: string; commits: string[] } | null> {
  if (!project.ledger.length) return null
  let remote = await run(['git', 'rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}'], cwd, GIT_TIMEOUT_MS)
  const git: Git = args => run(['git', ...args], cwd, GIT_TIMEOUT_MS)
  if (remote && (await remoteRefs(git)).isLeftOut(remote)) remote = null
  if (!remote) {
    const branch = await run(['git', 'symbolic-ref', '--short', '-q', 'HEAD'], cwd, GIT_TIMEOUT_MS)
    const guess = branch ? `origin/${branch}` : null
    if (guess && (await run(['git', 'rev-parse', '--verify', '--quiet', `refs/remotes/${guess}`], cwd, GIT_TIMEOUT_MS)) && !(await remoteRefs(git)).isLeftOut(guess)) remote = guess
  }
  if (!remote) return null
  const names = qaNames(project)
  const found = commitsOf ? await commitsOf([...names, ...baseline]) : undefined
  if (found === null) return null
  const covers = found && names.flatMap(name => found.get(name) ?? [])
  const known: string[] = found ? baseline.flatMap(sha => (found.has(sha) ? [`^${sha}`] : [])) : []
  if (!found) for (const sha of baseline) if ((await run(['git', 'cat-file', '-e', `${sha}^{commit}`], cwd, GIT_TIMEOUT_MS)) !== null) known.push(`^${sha}`)
  const from = Math.min(...project.ledger.map(i => i.createdAt))
  const commits = await uncovered(project, cwd, run, [`--since=${Math.floor(from / 1000) - 1}`, ...known, remote], covers)
  if (commits === null) return null

  return { branch: remote, commits }
}

/** The remote branches' tips now, without those for testing: the pre-push hook's baseline (what was pushed before it is not its business). Throws NoAnswerError where git does not say. */
export async function remoteTips(cwd: string, host: Run): Promise<string[]> {
  const run = surely(host)
  const lines = ((await run(['git', 'for-each-ref', '--format=%(objectname) %(refname)', 'refs/remotes'], cwd, GIT_TIMEOUT_MS)) ?? '').split('\n').filter(Boolean)
  const { isLeftOut } = await remoteRefs(args => run(['git', ...args], cwd, GIT_TIMEOUT_MS))

  return lines.map(line => line.split(' ')).filter(([, name]) => !isLeftOut(name!)).map(([tip]) => tip!)
}

/**
 * When init put this project's pre-push hook in, where, and the remote branches then (install-log.json); null without
 * one. `note` is told where that log cannot be read (T-122).
 */
export async function prePushInstalled(ref: ProjectRef, env: NodeJS.ProcessEnv = process.env, note?: NoteUnread): Promise<{ at: number; baseline: string[]; file: string | null } | null> {
  const { installLog } = paths(env)
  const entry = hookRecords(await listIn<HookRecord>(installLog, 'entries', note), await listIn<HookRecord>(installLog, 'projectHooks')).find(e => e.project === ref.key)

  return typeof entry?.at === 'number' ? { at: entry.at, baseline: Array.isArray(entry.baseline) ? entry.baseline : [], file: typeof entry.file === 'string' ? entry.file : null } : null
}

/** A hook's text when git would run it; null when there is none, or it may not be executed (git then skips it). Throws when it cannot be read. */
async function hookText(file: string): Promise<string | null> {
  // core.hooksPath may lead anywhere: a path off this machine's disks is not looked up (localpath.ts).
  const real = await localRealpath(file)
  if (!real) return null
  const found = await stat(real).catch((err: NodeJS.ErrnoException) => {
    if (err.code === 'ENOENT' || err.code === 'ENOTDIR') return null
    throw err
  })
  if (!found?.isFile() || (process.platform !== 'win32' && !(found.mode & 0o111))) return null

  return readFile(real, 'utf8')
}

/**
 * Whether git still runs the push check init put in (T-107): null when it does; no answer when git does not say where its
 * hooks are (T-287); `missing` when the folder git takes its hooks from (core.hooksPath may have been set since) has no
 * pre-push hook it would run; `unsure` when the hook there is another program's and nothing shows it runs ours. One git
 * call, in the repository's main folder, so a linked worktree reads as the repository does. `installed`: where init
 * wrote the hook.
 */
export async function pushCheckGone(ref: ProjectRef, run: Run, installed: string | null): Promise<LostCheck | NoAnswer | null> {
  const said = await gitFolder(run, ['--git-path', 'hooks'], ref.path, GIT_TIMEOUT_MS)
  if (!said) return { is: 'unknown', said: '', code: null }
  const folder = resolve(said)
  const above = basename(folder) === '_' ? join(dirname(folder), 'pre-push') : null

  return lostCheckIn({ folder, file: join(folder, 'pre-push'), above, installed }, hookText)
}

/** The board's text with one more line in its attention section (in place of its "none"). */
export function withAttention(text: string, line: string, heading: string, none: string): string {
  const lines = text.split('\n')
  const at = lines.indexOf(heading)
  if (at < 0) return `${text}\n\n${heading}\n${line}`
  if (lines[at + 1] === none) lines[at + 1] = line
  else lines.splice(at + 1, 0, line)

  return lines.join('\n')
}
