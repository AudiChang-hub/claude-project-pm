/**
 * Branches for testing only (T-267): what goes to `try/<something>` on the remote needs no QA record, and what such a
 * branch holds is not pushed: it is held on its way to any other branch or tag, and the board does not take it for
 * delivered. A bare repository stands in for GitHub; git itself says what it would push (a hook that keeps what git
 * hands it), and every state the remote can be in is made with real pushes.
 */
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { chmodSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, test } from 'node:test'

import { setLang } from '../../hooks/messages'
import { isPushedContent } from '../../hooks/sessions'
import type { Run } from '../src/host'
import { ASKED_ONCE, askCi, boardFacts, checkPush, newFacts, newLook } from '../src/facts'
import { ct } from '../src/messages'
import { checkPrePush, pushedUnchecked, remoteTips, skipPush } from '../src/prepush'
import type { ProjectRef } from '../src/project'
import { resolveProject } from '../src/project'
import { changeProject, loadProject } from '../src/store'
import { ledgerTool } from '../src/tools'
import type { World } from './helpers'
import { LANGS, git, hostWith, serverCommand, world } from './helpers'

describe('branches for testing only (T-267)', { timeout: 600_000 }, () => {
  let w: World
  let ref: ProjectRef
  const run = hostWith()
  const real = () => Date.now() - 60_000
  const g = (...args: string[]) => git(w.repo, ...args)

  beforeEach(async () => {
    w = world('en')
    addRemote('origin')
    g('push', '-q', '-u', 'origin', 'main')
    const hooks = join(w.repo, '.git', 'hooks')
    mkdirSync(hooks, { recursive: true })
    writeFileSync(join(hooks, 'pre-push'), '#!/bin/sh\ncat > "$(git rev-parse --git-dir)/given.txt"\nexit 1\n')
    chmodSync(join(hooks, 'pre-push'), 0o755)
    ref = (await resolveProject(w.repo))!
    await ledgerTool(w.ctx('claude-code:pm1', { now: real }), { action: 'add', text: 'Acme coupon' })
  })
  afterEach(() => w.done())

  const addRemote = (name: string, file = name.replaceAll('/', '-')) => {
    git(w.root, 'init', '-q', '--bare', '-b', 'main', `${file}.git`)
    g('remote', 'add', name, join(w.root, `${file}.git`))
  }
  /** Puts it on the remote, whatever the check says. */
  const send = (...args: string[]) => g('push', '-q', '--no-verify', ...args)
  /** Changes the remote itself, as somebody on GitHub's page does. */
  const onRemote = (...args: string[]) => git(w.root, '--git-dir', join(w.root, 'origin.git'), ...args)
  /** What git hands the hook for this push. */
  const given = (...args: string[]) => {
    const file = join(w.repo, '.git', 'given.txt')
    rmSync(file, { force: true })
    spawnSync('git', ['push', ...args], { cwd: w.repo, windowsHide: true })

    return readFileSync(file, 'utf8')
  }
  /** The commits the check holds the push for; none when it lets it through. */
  const held = async (...args: string[]) => {
    const said = await checkPrePush(ref, given(...args), run, w.env)
    assert.equal(said.problems, undefined)

    return said.ok ? [] : said.commits
  }
  let n = 0
  const commit = () => w.commit('coupon.js', `export const ACME10 = ${++n}\n`, `Acme coupon ${n}`)
  const passed = (sha: string) =>
    changeProject(ref, project => ({ project: { ...project, ledger: project.ledger.map(i => ({ ...i, qa: { result: 'pass' as const, by: 'agent:qa1', at: real(), note: '', commit: sha } })) }, result: null }), w.env)

  test('a push to try/… needs no QA, whichever branch or commit it comes from, a forced one and a deletion too', async () => {
    const sha = commit()
    assert.deepEqual(await held('origin', 'main'), [sha])
    for (const to of ['main:try/x', `${sha}:refs/heads/try/x`, 'HEAD:refs/heads/try/acme/deep', '+main:try/x']) assert.deepEqual(await held('origin', to), [], to)
    send('origin', 'main:try/x')
    g('commit', '-q', '--amend', '-m', 'Acme coupon, again')
    assert.deepEqual(await held('--force', 'origin', 'main:try/x'), [])
    assert.deepEqual(await held('origin', ':try/x'), [])
    // The local name says nothing: it is the remote's that counts.
    g('checkout', '-q', '-b', 'try/y')
    assert.deepEqual(await held('origin', 'try/y:main'), [g('rev-parse', 'HEAD')])
    assert.deepEqual(await held('origin', 'try/y'), [])
  })

  test('every line of a push is judged by itself', async () => {
    const sha = commit()
    assert.deepEqual(await held('origin', 'main:try/x', 'main'), [sha])
    assert.deepEqual(await held('origin', 'main', 'main:try/x'), [sha])
    g('tag', '-a', 'v9.0.0', '-m', 'Acme 9')
    assert.deepEqual(await held('--follow-tags', 'origin', 'main:try/x'), [sha])
    // The branch of its own name beside it.
    g('branch', 'try/x')
    assert.deepEqual(await held('--all', 'origin'), [sha])
    assert.deepEqual(await held('origin', 'main:try/x', 'main:try/y'), [])
  })

  test('only a branch, and only that name: a tag try/x, tryout, my/try/x, Try/x and try alone need QA', async () => {
    const sha = commit()
    g('tag', 'try/x')
    for (const to of ['refs/tags/try/x', 'main:tryout', 'main:my/try/x', 'main:Try/x', 'main:TRY/x', 'main:try', 'main:refs/try/x', 'main:refs/heads/refs/heads/try/x']) assert.deepEqual(await held('origin', to), [sha], to)
    // git takes no branch named `try/`; handed one all the same, the check holds it.
    const zero = '0'.repeat(40)
    for (const to of ['refs/heads/try/', 'refs/heads/try', 'try/x']) assert.equal((await checkPrePush(ref, `refs/heads/main ${sha} ${to} ${zero}\n`, run, w.env)).ok, false, to)
  })

  test('words in what was pushed do not stand for the branch it goes to', async () => {
    const sha = w.commit('notes.md', 'x\n', 'Say what refs/heads/try/x is for')
    // git hands the hook the source as it was typed, spaces and all.
    assert.match(given('origin', 'HEAD^{/Say what}:refs/heads/main'), /^HEAD\^\{\/Say what\} /)
    assert.deepEqual(await held('origin', 'HEAD^{/Say what}:refs/heads/main'), [sha])
    assert.deepEqual(await held('origin', 'HEAD^{/what refs/heads/try/x}:refs/heads/main'), [sha])
    assert.deepEqual(await held('origin', 'HEAD^{/what refs/heads/try/x}:refs/heads/try/x'), [])
  })

  test('what is on try/ only is held on its way anywhere else, after a fetch and after try/ was deleted there', async () => {
    const sha = commit()
    send('origin', 'main:try/x')
    g('tag', 'v9.0.0')
    const all = async (when: string) => {
      for (const to of ['main', 'main:feature', 'main:release/1.2', 'v9.0.0']) assert.deepEqual(await held('origin', to), [sha], `${to} ${when}`)
      assert.deepEqual(await held('origin', 'main:try/z'), [], when)
    }
    await all('after the push')
    g('fetch', '-q')
    await all('after a fetch')
    onRemote('update-ref', '-d', 'refs/heads/try/x')
    assert.ok(g('for-each-ref', 'refs/remotes/origin/try/x'))
    await all('after it was deleted there')
    g('fetch', '-q', '--prune')
    await all('after a prune')
    // Later work on it, not on try/, is held with it.
    const later = commit()
    send('origin', `${sha}:refs/heads/try/x`)
    assert.deepEqual(await held('origin', 'main:feature'), [later, sha])
  })

  test('QA records, a branch already there and a project without work items count as they did', async () => {
    const sha = commit()
    send('origin', 'main:try/x')
    await passed(sha)
    for (const to of ['main', 'main:feature', 'main:try/x2']) assert.deepEqual(await held('origin', to), [], to)
    const later = commit()
    send('origin', 'main:try/x')
    assert.deepEqual(await held('origin', 'main:feature'), [later])
    // On another branch of the remote too: it is pushed.
    send('origin', 'main:other')
    assert.deepEqual(await held('origin', 'main:feature'), [])
    await changeProject(ref, project => ({ project: { ...project, ledger: [] }, result: null }), w.env)
    commit()
    assert.deepEqual(await held('origin', 'main'), [])
  })

  test('on top of what came from try/, the remote being there already: new work needs QA, and covers what is under it', async () => {
    const sha = commit()
    send('origin', 'main:try/x')
    // Somebody made a branch of it on GitHub's page, and merged it into main there.
    onRemote('update-ref', 'refs/heads/feature', sha)
    onRemote('update-ref', 'refs/heads/main', sha)
    const later = commit()
    for (const to of ['main:feature', 'main']) assert.deepEqual(await held('origin', to), [later], to)
    // Rewritten, it is new.
    g('commit', '-q', '--amend', '-m', 'Acme coupon, again')
    assert.deepEqual(await held('--force', 'origin', 'main:feature'), [g('rev-parse', 'HEAD')])
    await passed(g('rev-parse', 'HEAD'))
    for (const to of ['main:feature', 'main', 'main:release/1.2']) assert.deepEqual(await held('origin', to), [], to)
    // And the board names what reached main without QA that way.
    await passed(g('rev-parse', `${sha}^`))
    g('fetch', '-q')
    assert.deepEqual(await pushedUnchecked(await loadProject(ref, w.env), w.repo, run, []), { branch: 'origin/main', commits: [sha] })
  })

  for (const name of ['upstream', 'my/fork', 'try', 'my/try', 'remotes', 'acme.fetch'])
    test(`a remote called ${name}`, async () => {
      addRemote(name)
      const sha = commit()
      send(name, 'main:try/x')
      for (const to of ['main', 'main:feature']) assert.deepEqual([await held('origin', to), await held(name, to)], [[sha], [sha]], to)
      // What its own branches hold is pushed, also where the remote's name has try in it.
      send(name, 'main:main')
      assert.deepEqual(await held('origin', 'main:feature'), [])
    })

  test('two remotes: try/ of one says nothing of the other', async () => {
    addRemote('backup')
    const sha = commit()
    send('origin', 'main:try/x')
    send('backup', 'main:try/x')
    for (const to of ['origin', 'backup']) assert.deepEqual(await held(to, 'main:feature'), [sha], to)
    g('remote', 'rename', 'backup', 'mirror')
    assert.deepEqual(await held('origin', 'main:feature'), [sha])
    // The remote gone from the settings, its branches still here.
    g('config', '--remove-section', 'remote.mirror')
    g('push', '-q', '--no-verify', 'origin', ':try/x')
    assert.ok(g('for-each-ref', 'refs/remotes/mirror/try/x'))
    assert.deepEqual(await held('origin', 'main:feature'), [sha])
  })

  test('other ways a remote\'s try/ may be kept here: HEAD, pull requests, settings of the fetch, another spelling', async () => {
    const sha = commit()
    send('origin', 'main:try/x')
    // The remote's default branch.
    g('remote', 'set-head', 'origin', 'try/x')
    assert.deepEqual(await held('origin', 'main:feature'), [sha], 'HEAD')
    g('remote', 'set-head', 'origin', '--delete')
    // A pull request of it, fetched as many do; the branch gone.
    onRemote('update-ref', 'refs/pull/7/head', sha)
    g('config', '--add', 'remote.origin.fetch', '+refs/pull/*/head:refs/remotes/origin/pr/*')
    g('fetch', '-q')
    send('origin', ':try/x')
    assert.ok(g('for-each-ref', 'refs/remotes/origin/pr/7'))
    assert.deepEqual(await held('origin', 'main:feature'), [sha], 'pull request')
    g('config', '--unset-all', 'remote.origin.fetch')
    g('update-ref', '-d', 'refs/remotes/origin/pr/7')
    // Everything, and one branch under a name of its own.
    for (const spec of ['+refs/*:refs/remotes/origin/all/*', '+refs/heads/try/x:refs/remotes/origin/acme', '+refs/heads/try/*:refs/remotes/origin/tests/*', '+refs/heads/t*:refs/remotes/origin/t/*']) {
      g('config', 'remote.origin.fetch', spec)
      send('origin', 'main:try/x')
      g('fetch', '-q')
      assert.deepEqual(await held('origin', 'main:feature'), [sha], spec)
      for (const name of g('for-each-ref', '--format=%(refname)', 'refs/remotes').split('\n').filter(one => one !== 'refs/remotes/origin/main')) g('update-ref', '--no-deref', '-d', name)
    }
    // On a disk that does not tell case apart, try/x is kept under a Try that is there already.
    g('update-ref', 'refs/remotes/origin/Try/x', sha)
    assert.deepEqual(await held('origin', 'main:feature'), [sha], 'Try')
  })

  test('a fetch that takes only branches with one ending: its try/ is kept under a name that ends where the star does (T-271)', async () => {
    const sha = commit()
    const clear = () => g('for-each-ref', '--format=%(refname)', 'refs/remotes').split('\n').filter(one => one && one !== 'refs/remotes/origin/main').forEach(name => g('update-ref', '--no-deref', '-d', name))
    for (const [spec, branch, kept] of [
      ['+refs/heads/*/x:refs/remotes/origin/*/x', 'try/x', 'origin/try/x'],
      ['+refs/heads/*/x:refs/remotes/origin/*/x', 'try/acme/x', 'origin/try/acme/x'],
      ['+refs/*/x:refs/remotes/origin/*/x', 'try/x', 'origin/heads/try/x'],
      ['+refs/heads/*ry/x:refs/remotes/origin/*-tests', 'try/x', 'origin/t-tests'],
      ['+refs/heads/*try/x:refs/remotes/origin/acme*-tests', 'try/x', 'origin/acme-tests'],
    ] as const) {
      g('config', 'remote.origin.fetch', spec)
      send('origin', `main:${branch}`)
      g('fetch', '-q')
      // Git itself says where it put it.
      assert.equal(g('for-each-ref', '--format=%(refname:strip=2)', `refs/remotes/${kept}`), kept, spec)
      assert.deepEqual(await held('origin', 'main:feature'), [sha], `${spec} ${branch}`)
      send('origin', `:${branch}`)
      clear()
    }
    // Under the same settings, one that is no branch for testing is pushed work.
    for (const branch of ['acme/x', 'my/try/x']) {
      g('config', 'remote.origin.fetch', '+refs/heads/*/x:refs/remotes/origin/*/x')
      send('origin', `main:${branch}`)
      g('fetch', '-q')
      assert.equal(g('for-each-ref', '--format=%(refname:strip=2)', `refs/remotes/origin/${branch}`), `origin/${branch}`)
      assert.deepEqual(await held('origin', 'main:feature'), [], branch)
      send('origin', `:${branch}`)
      clear()
    }
  })

  test('many branches for testing are no command too long', async () => {
    const sha = commit()
    const refs = Array.from({ length: 1500 }, (_, i) => `create refs/remotes/origin/try/a-long-name-for-an-acme-test-${i} ${sha}`).join('\n')
    spawnSync('git', ['update-ref', '--stdin'], { cwd: w.repo, input: `${refs}\n`, windowsHide: true })
    assert.deepEqual(await held('origin', 'main:feature'), [sha])
  })

  test('git that cannot say holds nothing and is told, as before; without its settings the names decide', async () => {
    const sha = commit()
    send('origin', 'main:try/x')
    const stdin = given('origin', 'main:feature')
    const without = (word: string): Run => async (argv, cwd, ms) => (argv.includes(word) ? null : run(argv, cwd, ms))
    const none = await checkPrePush(ref, stdin, without('rev-list'), w.env)
    assert.deepEqual([none.ok, none.problems], [true, [ct('push.gitFailed', { ref: 'refs/heads/main' })]])
    for (const word of ['config', 'for-each-ref']) {
      const said = await checkPrePush(ref, stdin, without(word), w.env)
      assert.deepEqual(said.ok ? [] : said.commits, [sha], word)
    }
    // A push to try/ asks git nothing at all.
    assert.deepEqual(await checkPrePush(ref, given('origin', 'main:try/y'), async () => assert.fail('git was asked'), w.env), { ok: true })
  })

  test('git pm skip finds the work item of commits that are on try/ only', async () => {
    const sha = commit()
    await ledgerTool(w.ctx('claude-code:pm1', { now: real }), { action: 'update', id: 1, commit: sha })
    commit()
    send('origin', 'main:try/x')
    assert.deepEqual([(await skipPush(ref, 'docs only', run, w.env)).code, (await loadProject(ref, w.env)).ledger.length], ['T-01', 1])
    assert.deepEqual(await held('origin', 'main'), [])
  })

  test('the board: a branch for testing is not one pushed past the check, and its tip is no baseline', async () => {
    const sha = commit()
    g('checkout', '-q', '-b', 'try/x')
    send('-u', 'origin', 'try/x')
    const project = await loadProject(ref, w.env)
    assert.equal(await pushedUnchecked(project, w.repo, run, []), null)
    g('config', '--unset', 'branch.try/x.merge')
    assert.equal(await pushedUnchecked(project, w.repo, run, []), null)
    // A branch that follows try/x, and was pushed past the check under its own name.
    g('checkout', '-q', '-b', 'feature', '--track', 'origin/try/x')
    assert.equal(await pushedUnchecked(project, w.repo, run, []), null)
    send('origin', 'feature')
    assert.deepEqual(await pushedUnchecked(project, w.repo, run, await remoteTips(w.repo, run).then(tips => tips.filter(tip => tip !== sha))), { branch: 'origin/feature', commits: [sha] })
    send('origin', ':feature')
    assert.deepEqual(await remoteTips(w.repo, run), [g('rev-parse', 'origin/main')])
  })

  test('the board: a commit on try/ only is not delivered, itself, picked over or as HEAD', async () => {
    const sha = commit()
    const ask = (args: string[]) => run(['git', ...args], w.repo)
    const says = async (text: string) => (await checkPush(newFacts(run), 'a', w.repo, text))?.isPushed
    send('origin', 'main:try/x')
    assert.equal(await isPushedContent(ask, sha), false)
    assert.equal(await says(`Committed as ${sha.slice(0, 7)}, not pushed yet.`), false)
    assert.equal(await says('The commit is done, not pushed yet.'), false)
    // The same change as another commit on try/.
    g('checkout', '-q', '-b', 'elsewhere', 'main~1')
    w.commit('other.js', 'x\n', 'Acme other')
    g('cherry-pick', sha)
    send('origin', 'HEAD:try/picked')
    send('origin', ':try/x')
    assert.equal(await isPushedContent(ask, sha), false)
    send('origin', 'HEAD:picked')
    assert.equal(await isPushedContent(ask, sha), true)
    // With a local branch of the remote's own name beside it, git spells the remote's one in full.
    send('origin', ':picked')
    g('branch', 'origin/try/picked')
    assert.equal(await isPushedContent(ask, sha), false)
    // Colours and columns asked for always.
    g('config', 'color.branch', 'always')
    g('config', 'column.ui', 'always')
    assert.equal(await isPushedContent(ask, g('rev-parse', 'HEAD')), false)
  })

  test('the board open beside it says the same, with a pull request of it fetched too', async () => {
    const sha = commit()
    const facts = newFacts(run)
    const says = async () => {
      // As its next refreshes do, until nothing is left to ask.
      for (let i = 0; ; i++) {
        const look = newLook(facts, ASKED_ONCE)
        const found = await boardFacts(look, [{ id: 'a', cwd: w.repo, text: `Committed as ${sha.slice(0, 7)}, not pushed yet.`, saidAt: 0 }], Promise.resolve())
        if (!look.isLeft || i > 5) return found.get('a')?.push?.isPushed
      }
    }
    send('origin', 'main:try/x')
    assert.equal(await says(), false)
    onRemote('update-ref', 'refs/pull/7/head', sha)
    g('config', '--add', 'remote.origin.fetch', '+refs/pull/*/head:refs/remotes/origin/pr/*')
    g('fetch', '-q')
    assert.equal(await says(), false)
    send('origin', 'main:feature')
    assert.equal(await says(), true)
  })

  test('the program itself, as the hook runs it', () => {
    commit()
    const { command, args } = serverCommand('check', 'pre-push')
    const check = (...to: string[]) => spawnSync(command, args, { cwd: w.repo, env: { ...w.env, PROJECT_PM_LANG: 'en' }, input: given(...to), encoding: 'utf8', windowsHide: true })
    const out = check('origin', 'main:try/x')
    assert.deepEqual([out.status, out.stderr], [0, ''])
    const no = check('origin', 'main:try/x', 'main')
    assert.equal(no.status, 1)
    assert.match(no.stderr, /push to a branch named try\/…/)
  })

  test('the board: a newer commit on try/ does not answer for the CI of one on main', async () => {
    const sha = commit()
    send('origin', 'main')
    const later = commit()
    send('origin', 'main:try/x')
    const asked: string[] = []
    const facts = newFacts(hostWith(argv => {
      asked.push(argv[argv.indexOf('--commit') + 1]!)

      return '[]'
    }))
    // Its whole name: one of seven letters may be digits alone, which is not read as a commit.
    await askCi(facts, w.repo, `CI for commit ${sha} is still running.`, 0)
    assert.ok(asked.includes(sha))
    assert.ok(!asked.includes(later))
  })

  for (const lang of LANGS)
    test(`a held push says where to test, no longer than in v1.16.0 (${lang})`, () => {
      setLang(lang)
      const said = ct('push.blocked', { lines: '', ask: '' })
      assert.ok(said.includes('try/'))
      assert.ok([...said].length <= { 'zh-TW': 250, en: 509 }[lang], String([...said].length))
    })
})

describe('the chosen tests started by hand on try/… are no CI of their commit (T-271)', () => {
  const SHA = '3fa1c2e9d84b07a6c5e1f2039b8d7c6a5e4f3d21'
  const WORDS = '已推上 `3fa1c2e`，CI 還在跑。'
  type Row = { workflowName: string; status: string; conclusion: string | null; event: string; headBranch: string; path: string }
  const row = (workflowName: string, conclusion: string | null, more: Partial<Row> = {}): Row => ({ workflowName, status: conclusion ? 'completed' : 'in_progress', conclusion, event: 'push', headBranch: 'main', path: `.github/workflows/${workflowName.toLowerCase()}.yml`, ...more })
  const tried = (conclusion: string | null, more: Partial<Row> = {}) => row('Try', conclusion, { event: 'workflow_dispatch', headBranch: 'try/coupon', ...more })

  /** GitHub with these runs of the commit, by the commands that ask for them; `view`: the one a run's number names. */
  const github = (rows: Row[], { view, api = true }: { view?: Row; api?: boolean } = {}) => {
    const asked: string[] = []
    const pick = (one: Row, fields: string) => Object.fromEntries(fields.split(',').map(name => [name, name === 'headSha' ? SHA : (one as Record<string, unknown>)[name]]))
    const run: Run = async argv => {
      if (argv[0] === 'git') return argv[1] === 'rev-parse' ? SHA : argv[1] === 'log' ? `${SHA} 1` : null
      asked.push(argv.join(' '))
      const fields = argv[argv.indexOf('--json') + 1]!
      if (argv[1] === 'run') return JSON.stringify(argv[2] === 'view' ? pick(view!, fields) : rows.slice(0, 20).map(one => pick(one, fields)))
      if (!api) return null
      // gh api: the folder's own repository, and the words of its --jq as they are measured to come back.
      assert.match(argv[2]!, /^repos\/\{owner\}\/\{repo\}\/actions\/runs(\/123456789|\?head_sha=3fa1c2e9d84b07a6c5e1f2039b8d7c6a5e4f3d21&per_page=100)$/)

      return JSON.stringify(argv[2]!.includes('/123456789') ? [view] : rows)
    }

    return { asked, state: async (words = WORDS) => (await askCi(newFacts(run), '/acme', words, 2_000)).state }
  }

  test('alone it says nothing of the CI, passed, failed or still running; beside CI and Core, they decide', async () => {
    for (const conclusion of ['success', 'failure', 'cancelled', null]) assert.equal(await github([tried(conclusion)]).state(), 'unknown', String(conclusion))
    assert.equal(await github([tried('success'), tried('failure')]).state(), 'unknown')
    for (const conclusion of ['success', 'failure', 'cancelled', null]) {
      assert.equal(await github([tried(conclusion), row('CI', 'success'), row('Core', 'success')]).state(), 'success', String(conclusion))
      assert.equal(await github([row('CI', 'failure'), tried(conclusion), row('Core', 'success')]).state(), 'failure', String(conclusion))
      assert.equal(await github([row('CI', null), tried(conclusion)]).state(), 'pending', String(conclusion))
    }
    // More of them than one list holds: the CI behind them is found.
    assert.equal(await github([...Array.from({ length: 25 }, () => tried('success')), row('CI', 'failure')]).state(), 'failure')
  })

  test('a project\'s own check that is called Try counts as any other: no red light is hidden', async () => {
    for (const more of [{ event: 'push' }, { event: 'pull_request' }, { headBranch: 'main' }, { headBranch: 'my/try/coupon' }, { headBranch: 'try' }, { path: '.github/workflows/verify.yml' }, { path: '.github/workflows/sub-try.yml' }]) {
      assert.equal(await github([tried('failure', more), row('CI', 'success')]).state(), 'failure', JSON.stringify(more))
      assert.equal(await github([tried('success', more)]).state(), 'success', JSON.stringify(more))
    }
    // And one of another name from the same file.
    assert.equal(await github([tried('failure', { workflowName: 'Acme checks' }), row('CI', 'success')]).state(), 'failure')
  })

  test('a run named by its number: a Try says nothing, and its commit is asked', async () => {
    const words = 'run 123456789 還在跑，等 CI。'
    assert.equal(await github([tried('success')], { view: tried('success') }).state(words), 'unknown')
    assert.equal(await github([tried('failure')], { view: tried('failure') }).state(words), 'unknown')
    assert.equal(await github([tried('failure'), row('CI', 'success')], { view: tried('failure') }).state(words), 'success')
    assert.equal(await github([], { view: row('CI', 'success') }).state(words), 'success')
    assert.equal(await github([], { view: tried('success', { event: 'push' }) }).state(words), 'success')
  })

  test('GitHub is asked once more only where a run is called Try, and no answer to that is no verdict', async () => {
    const plain = github([row('CI', 'success')])
    assert.equal(await plain.state(), 'success')
    assert.deepEqual(plain.asked, [`gh run list --commit ${SHA} --limit 20 --json status,conclusion,workflowName`])
    for (const conclusion of ['success', 'failure']) assert.equal(await github([tried(conclusion), row('CI', 'success')], { api: false }).state(), 'unknown')
  })
})
