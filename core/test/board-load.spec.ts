/**
 * What the board costs while it is open (T-236): it is drawn again every five seconds, and each refresh asked git anew
 * about every session and QA record, hundreds of programs at a time. Counted here: nothing changed starts none, a change
 * starts so many at most, and what changed is on the board within a minute all the same.
 */
import assert from 'node:assert/strict'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, test } from 'node:test'

import { boardData } from '../src/boarddata'
import type { Ctx } from '../src/context'
import type { Run } from '../src/host'
import { resolveProject } from '../src/project'
import type { ProjectRef } from '../src/project'
import { changeActor, changeProject, paths } from '../src/store'
import { boardOf, ledgerTool } from '../src/tools'
import { NOW, git, hostWith, world } from './helpers'
import type { World } from './helpers'

/** The most programs one refresh may start. */
const CAP = 10
type Board = { actors: { id: string; status: string }[]; noPush: { commits: string[] } | null; isCheckingCi: boolean; cosmos: { history: unknown } }

describe('the programs a board left open starts (T-236)', { timeout: 600_000 }, () => {
  let w: World
  let ref: ProjectRef
  let ctx: Ctx
  let started: string[][]
  let running = 0
  let most = 0
  let slow: (() => Promise<unknown>) | null
  /** Programs that fail at once, as one that cannot start under load does. */
  let fails: ((argv: string[]) => boolean) | null
  const host = hostWith()
  const run: Run = async (argv, cwd, ms) => {
    started.push(argv)
    most = Math.max(most, ++running)
    try {
      if (slow) await slow()
      if (fails?.(argv)) return null

      return await host(argv, cwd, ms)
    } finally {
      running--
    }
  }

  beforeEach(async () => {
    w = world('en')
    ref = (await resolveProject(w.repo))!
    started = []
    running = most = 0
    slow = fails = null
    ctx = w.ctx('web', { run })
    await ledgerTool(w.ctx(), { action: 'add', text: 'Acme coupon' })
  })
  afterEach(() => w.done())

  /** One refresh: the board, and the programs it started. */
  const refresh = async (): Promise<{ board: Board; n: number }> => {
    const before = started.length
    const data = await boardData(ctx, ref.key, false)
    assert.equal(data.status, 200)

    return { board: JSON.parse((data as { text: string }).text) as Board, n: started.length - before }
  }
  /** Refreshes every five seconds for a minute, each within the cap; the last board. */
  const minute = async (): Promise<Board> => {
    let last: Board | undefined
    for (let i = 0; i < 12; i++) {
      const { board, n } = await refresh()
      assert.ok(n <= CAP, `${n} programs in one refresh: ${started.slice(-n).map(a => a.slice(0, 4).join(' ')).join(' | ')}`)
      last = board
      w.advance(5_000)
    }

    return last!
  }
  /** Nothing changed: no program, now, after a minute and after ten. `most`: how many a minute the case truly needs. */
  const still = async (allowed = 0) => {
    for (const ms of [0, 5_000, 61_000]) {
      w.advance(ms)
      const from = started.length
      const { n } = await refresh()
      assert.ok(n <= allowed, `${n} programs after ${ms} ms with nothing changed: ${started.slice(from).map(a => a.join(' ')).join(' | ')}`)
    }
    // Ten minutes on, one failed answer or two are asked again.
    w.advance(600_000)
    assert.ok((await refresh()).n <= allowed + 2)
  }
  const report = (id: string, sha: string, cwd = w.repo) =>
    changeActor(`claude-code:${id}`, () => ({ id: `claude-code:${id}`, tool: 'claude-code', title: id, cwd, lastSeenAt: NOW, turnAt: NOW - 1000, report: { status: 'done', summary: 'Coupon done', commit: sha }, reportAt: NOW }), w.env)
  const statusOf = (board: Board, id: string) => board.actors.find(a => a.id === `claude-code:${id}`)?.status
  const remote = () => {
    git(w.root, 'init', '-q', '--bare', 'acme remote.git')
    git(w.repo, 'remote', 'add', 'origin', join(w.root, 'acme remote.git'))
    git(w.repo, 'push', '-q', '-u', 'origin', 'main')
  }
  const commits = (n: number, name = 'part') => Array.from({ length: n }, (_, i) => w.commit(`${name} ${i}.js`, `export const ${name}${i} = ${i}\n`, `Acme ${name} ${i}`))
  /** The push check's record, as init writes it. */
  const installed = () => {
    const file = paths(w.env).installLog
    mkdirSync(join(file, '..'), { recursive: true })
    writeFileSync(file, JSON.stringify({ entries: [{ kind: 'prepush', project: ref.key, at: NOW - 1000, baseline: [git(w.repo, 'rev-parse', 'HEAD')], file: join(w.repo, '.git', 'hooks', 'pre-push') }] }))
  }
  const passed = (shas: string[]) =>
    changeProject(
      ref,
      project => ({
        project: { ...project, nextId: 1000, ledger: [...project.ledger, ...shas.map((sha, i) => ({ ...project.ledger[0]!, id: project.ledger.length + i + 1, text: `Acme part ${sha}`, uid: `acme-${sha}`, status: 'done' as const, qa: { result: 'pass' as const, by: 'agent:qa1', at: NOW, note: '', commit: sha } }))] },
        result: null,
      }),
      w.env,
    )

  for (const isRemote of [true, false]) {
    test(`ten agents whose commits are not pushed, ${isRemote ? 'with' : 'without'} a remote`, async () => {
      if (isRemote) remote()
      for (const [i, sha] of commits(10).entries()) await report(`dev${i}`, sha)
      const board = await minute()
      for (let i = 0; i < 10; i++) assert.equal(statusOf(board, `dev${i}`), 'unreleased', `dev${i}`)
      assert.ok(most <= 3, `${most} at once`)
      assert.equal(board.isCheckingCi, false)
      await still()
      // A new commit: a few questions, and only a few.
      w.commit('more.js', 'export const more = 1\n', 'Acme more')
      await minute()
      await still()
    })
  }

  test('forty items with a QA pass, and the push check set up', async () => {
    remote()
    installed()
    const shas = commits(40)
    await passed(shas)
    git(w.repo, 'push', '-q')
    assert.equal((await minute()).noPush, null)
    await still()
    // Pushed past the check: named; its QA record: gone again.
    const sha = w.commit('sale.js', 'export const sale = 1\n', 'Acme sale')
    git(w.repo, 'push', '-q')
    assert.deepEqual((await minute()).noPush?.commits, [sha])
    await passed([sha.slice(0, 9)])
    assert.equal((await minute()).noPush, null)
    await still()
  })

  test('a push, a squash and another branch are seen within a minute', async () => {
    remote()
    const shas = commits(10)
    for (const [i, sha] of shas.entries()) await report(`dev${i}`, sha)
    assert.equal(statusOf(await minute(), 'dev0'), 'unreleased')
    // The first four pushed as they are.
    git(w.repo, 'push', '-q', 'origin', `${shas[3]}:refs/heads/main`)
    let board = (await refresh()).board
    assert.notEqual(statusOf(board, 'dev3'), 'unreleased')
    assert.equal(statusOf(board, 'dev4'), 'unreleased')
    await minute()
    // The next three squashed into one on the remote.
    git(w.repo, 'checkout', '-q', '-b', 'squash', shas[3]!)
    git(w.repo, 'merge', '-q', '--squash', shas[6]!)
    git(w.repo, 'commit', '-q', '-m', 'Acme parts together')
    git(w.repo, 'push', '-q', 'origin', 'squash:main')
    board = await minute()
    for (const i of [4, 5, 6]) assert.notEqual(statusOf(board, `dev${i}`), 'unreleased', `dev${i}`)
    assert.equal(statusOf(board, 'dev7'), 'unreleased')
    await still()
    // The remote branch put back: what was pushed is not any more.
    git(w.repo, 'push', '-q', '--force', 'origin', `${shas[0]}:refs/heads/main`)
    board = await minute()
    assert.notEqual(statusOf(board, 'dev0'), 'unreleased')
    assert.equal(statusOf(board, 'dev3'), 'unreleased')
  })

  test('changes not committed, and a branch switched, are seen within a minute', async () => {
    remote()
    await changeActor('claude-code:dev1', () => ({ id: 'claude-code:dev1', tool: 'claude-code', title: 'dev1', cwd: w.repo, lastSeenAt: NOW, turnAt: NOW - 1000, lastAnswer: 'The coupon is ready. Not committed and not pushed yet.' }), w.env)
    assert.notEqual(statusOf(await minute(), 'dev1'), 'unreleased')
    // One `git status` a minute: no file tells.
    await still(1)
    writeFileSync(join(w.repo, 'README.md'), '# Acme Shop, changed\n')
    assert.equal(statusOf(await minute(), 'dev1'), 'unreleased')
    git(w.repo, 'checkout', '-q', '--', 'README.md')
    assert.notEqual(statusOf(await minute(), 'dev1'), 'unreleased')
    git(w.repo, 'checkout', '-q', '-b', 'side')
    w.commit('side.js', 'export const side = 1\n', 'Acme side')
    assert.equal(statusOf(await minute(), 'dev1'), 'unreleased')
    git(w.repo, 'checkout', '-q', 'main')
    assert.notEqual(statusOf(await minute(), 'dev1'), 'unreleased')
  })

  test('a new tag is on the board at the next refresh, packed refs and worktrees too', async () => {
    remote()
    const tree = join(w.repo, '.claude', 'worktrees', 'acme tree')
    git(w.repo, 'worktree', 'add', '-q', '-b', 'tree', tree)
    writeFileSync(join(tree, 'tree.js'), 'export const tree = 1\n')
    git(tree, 'add', '.')
    git(tree, 'commit', '-q', '-m', 'Acme tree')
    await report('dev1', git(tree, 'rev-parse', 'HEAD'), tree)
    assert.equal(statusOf(await minute(), 'dev1'), 'unreleased')
    await still()
    git(w.repo, 'tag', 'v0.1.0')
    assert.ok(JSON.stringify((await refresh()).board.cosmos.history).includes('v0.1.0'))
    git(tree, 'push', '-q', 'origin', 'tree')
    git(w.repo, 'pack-refs', '--all')
    assert.notEqual(statusOf((await refresh()).board, 'dev1'), 'unreleased')
    // The worktree removed: git cannot start there, and nothing is started.
    git(w.repo, 'worktree', 'remove', '--force', tree)
    rmSync(tree, { recursive: true, force: true })
    await minute()
    await still()
  })

  test('two boards at once ask nothing twice, and few programs run at a time', async () => {
    remote()
    installed()
    for (const [i, sha] of commits(6).entries()) await report(`dev${i}`, sha)
    await Promise.all([refresh(), refresh(), refresh()].map(p => p.catch(assert.fail)))
    const asked = started.map(argv => argv.join(' '))
    assert.deepEqual(asked.filter((one, i) => asked.indexOf(one) !== i), [])
    assert.ok(most <= 3, `${most} at once`)
  })

  test('with every git taking a second, the board answers within five', async () => {
    remote()
    installed()
    const shas = commits(10)
    await passed(shas.slice(0, 5))
    for (const [i, sha] of shas.entries()) await report(`dev${i}`, sha)
    slow = () => new Promise(resolve => setTimeout(resolve, 1000))
    for (let i = 0; i < 3; i++) {
      const at = performance.now()
      const { n } = await refresh()
      assert.ok(performance.now() - at < 5_000, `${Math.round(performance.now() - at)} ms`)
      assert.ok(n <= CAP, String(n))
    }
    assert.ok(most <= 3, `${most} at once`)
    assert.equal(statusOf((await refresh()).board, 'dev9'), 'unreleased')
  })

  test('a board asked for once says it all at once', async () => {
    remote()
    const sha = w.commit('coupon.js', 'export const code = "ACME10"\n', 'Acme code')
    await report('dev1', sha)
    git(w.repo, 'checkout', '-q', '-b', 'picked', 'HEAD~1')
    w.commit('other.js', 'export const other = 1\n', 'Acme other')
    git(w.repo, 'cherry-pick', sha)
    git(w.repo, 'push', '-q', 'origin', 'picked:main')
    const { json } = await boardOf(ctx, ref, false, { programs: 40, waitMs: 6_000 })
    assert.equal(json.isCheckingCi, false)
    assert.notEqual(statusOf(json as unknown as Board, 'dev1'), 'unreleased')
  })

  /** Fails the first program `is` names, once. */
  const failOnce = (is: (argv: string[]) => boolean) => {
    let isDone = false
    fails = argv => !isDone && is(argv) && (isDone = true)
  }

  test('a list of remote branches that fails once is no answer: a pushed commit is not shown as not pushed', async () => {
    remote()
    const sha = w.commit('coupon.js', 'export const code = "ACME10"\n', 'Acme code')
    git(w.repo, 'push', '-q')
    await report('dev1', sha)
    failOnce(argv => argv.includes('for-each-ref') && argv.includes('refs/remotes'))
    let { board } = await refresh()
    assert.notEqual(statusOf(board, 'dev1'), 'unreleased')
    assert.equal(board.isCheckingCi, true)
    board = await minute()
    assert.notEqual(statusOf(board, 'dev1'), 'unreleased')
    assert.equal(board.isCheckingCi, false)
    // Failing once more, after a new commit: what was known stands.
    failOnce(argv => argv.includes('for-each-ref') && argv.includes('refs/remotes'))
    w.commit('more.js', 'export const more = 1\n', 'Acme more')
    board = (await refresh()).board
    assert.notEqual(statusOf(board, 'dev1'), 'unreleased')
    assert.equal(board.isCheckingCi, true)
    assert.equal((await minute()).isCheckingCi, false)
    await still()
  })

  test('a commit pushed past the check is named within a minute though git, or its upstream, failed once', async () => {
    remote()
    installed()
    for (const [i, word] of ['--since', '@{u}', '--no-walk'].entries()) {
      const sha = w.commit(`sale ${i}.js`, `export const sale = ${i}\n`, `Acme sale ${i}`)
      git(w.repo, 'push', '-q')
      failOnce(argv => argv.some(arg => arg.startsWith(word)))
      const { board } = await refresh()
      if (word === '--since') assert.equal(board.isCheckingCi, true)
      w.advance(60_000)
      assert.equal((await refresh()).board.noPush?.commits[0], sha, word)
    }
    await still()
  })

  test('a git that always fails is asked within the cap, each question about once a minute', async () => {
    remote()
    installed()
    const shas = commits(10)
    await passed(shas.slice(0, 5))
    for (const [i, sha] of shas.entries()) await report(`dev${i}`, sha)
    fails = argv => argv[0] === 'git'
    await minute()
    const from = started.length
    const board = await minute()
    assert.equal(board.isCheckingCi, true)
    assert.equal(statusOf(board, 'dev0'), 'done')
    const asked = started.slice(from).map(argv => argv.join(' '))
    for (const one of asked) assert.ok(asked.filter(other => other === one).length <= 2, one)
    // Back again: right within a minute.
    fails = null
    assert.equal(statusOf(await minute(), 'dev0'), 'unreleased')
  })
})
