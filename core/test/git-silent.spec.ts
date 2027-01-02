/**
 * A git that gives no answer is not a folder without git (T-287): the check before a push holds it, in seconds and with
 * what to do next; skip, the tools and the board say that they could not read the project. Where git answers, as many
 * programs are started as before, and a folder that is in no project is said to be in none.
 */
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, test } from 'node:test'

import { checkPush, skipAt } from '../src/commands'
import type { Run } from '../src/host'
import { ct } from '../src/messages'
import { pushCheckGone, remoteTips } from '../src/prepush'
import { projectRefOf } from '../src/project'
import { changeProject, loadProject } from '../src/store'
import { boardTool, ledgerTool, pmTool, reportTool } from '../src/tools'
import type { World } from './helpers'
import { LANGS, hostWith, quickClock, world } from './helpers'

const DENIED = "fatal: unable to access '.git/config': Permission denied"
/** How git fails: without a word (too slow, or not started), or in words that are about reading a file. */
const WAYS = { silent: ['', null], told: [DENIED, 128] } as const

for (const lang of LANGS) {
  describe(`a git that does not answer (${lang})`, () => {
    let w: World
    let sha: string
    let input: string
    let waited: number
    let asked: string[][]
    /** git as it is, but for the questions `isLost` names; `waited` adds up how long those may have taken. */
    const losing = (way: keyof typeof WAYS, isLost: (argv: string[]) => boolean = () => true): Run => async (argv, cwd, ms, onFail) => {
      asked.push(argv)
      if (argv[0] !== 'git' || !isLost(argv)) return hostWith()(argv, cwd, ms, onFail)
      waited += way === 'silent' ? (ms ?? 4_000) : 0
      onFail?.(WAYS[way][0], WAYS[way][1])

      return null
    }
    const items = async () => (await loadProject(projectRefOf(w.repo), w.env)).ledger
    const push = (run: Run) => checkPush(w.repo, input, run, w.env)
    beforeEach(async () => {
      w = world(lang)
      ;[waited, asked] = [0, []]
      await ledgerTool(w.ctx(), { action: 'add', text: 'Add the Acme coupon field' })
      sha = w.commit('coupon.js', 'export const ACME10 = 0.1\n', 'Add the coupon field')
      input = `refs/heads/main ${sha} refs/heads/main ${'0'.repeat(40)}\n`
    })
    afterEach(() => w.done())

    /** What holds a push says so, says what to do, and never names the way around the check. */
    const isHeldWell = (out: { code: number; stderr: string }) => {
      assert.equal(out.code, 1, out.stderr)
      assert.match(out.stderr, lang === 'en' ? /Nothing was uploaded.*push again/is : /沒有上傳.*再 push 一次/s)
      assert.doesNotMatch(out.stderr, /no-verify|\{\w+\}/)
      assert.ok(waited <= 15_000, `waits ${waited} ms`)
    }

    for (const way of ['silent', 'told'] as const) {
      test(`the check before a push holds it, whatever question gets no answer: ${way}`, async () => {
        const isQuestion: Record<string, (argv: string[]) => boolean> = {
          every: () => true,
          project: argv => argv.includes('--git-common-dir'),
          branches: argv => argv[1] === 'for-each-ref',
          remotes: argv => argv[1] === 'config',
          commits: argv => argv[1] === 'rev-list',
        }
        for (const [name, isLost] of Object.entries(isQuestion)) {
          waited = 0
          const clock = quickClock()
          const out = await push(losing(way, isLost)).finally(clock.restore)
          assert.ok(!out.stderr.includes(ct('push.noProject')), name)
          isHeldWell(out)
          if (way === 'told') assert.ok(out.stderr.includes(DENIED), `${name}: ${out.stderr}`)
        }
      })

      test(`checked work is not said to be unchecked where git does not answer about its record: ${way}`, async () => {
        const qa = { result: 'pass' as const, by: 'claude-code:pm1', at: w.ctx().now(), note: 'Tried the coupon', commit: sha }
        await changeProject(projectRefOf(w.repo), p => ({ project: { ...p, ledger: p.ledger.map(item => ({ ...item, qa })) }, result: null }), w.env)
        assert.equal((await push(hostWith())).code, 0)
        const out = await push(losing(way, argv => argv.includes('--verify')))
        isHeldWell(out)
        assert.ok(!out.stderr.includes(sha.slice(0, 7)), out.stderr)
      })

      test(`skip records nothing and says why: ${way}`, async () => {
        for (const isLost of [() => true, (argv: string[]) => argv[1] === 'rev-list', (argv: string[]) => argv.includes('--abbrev-ref')]) {
          const clock = quickClock()
          const out = await skipAt(w.repo, 'Docs only', losing(way, isLost), w.env).finally(clock.restore)
          assert.equal(out.code, 1)
          assert.match(out.said, lang === 'en' ? /Nothing was recorded.*again/is : /沒有記錄.*再/s)
          assert.ok(!out.said.includes(ct('error.notGit', { path: w.repo })), out.said)
          assert.deepEqual((await items()).map(item => item.qa ?? null), [null])
        }
      })

      test(`the tools and the board say that the project could not be read, not that there is none: ${way}`, async () => {
        for (const [name, tool, args] of [['ledger', ledgerTool, { action: 'add', text: 'Fix the Acme cart' }], ['report', reportTool, { status: 'done', summary: 'Done' }], ['pm', pmTool, { action: 'claim' }], ['board', boardTool, {}]] as const) {
          for (const input of [args, { ...args, project: w.repo }]) {
            const clock = quickClock()
            waited = 0
            const out = await tool({ ...w.ctx(), run: losing(way) }, input).finally(clock.restore)
            assert.equal(out.isError, true, name)
            assert.equal(out.structured.error, 'git_no_answer', name)
            assert.ok(!out.text.includes(ct('error.notGit', { path: w.repo })), out.text)
            assert.match(out.text, lang === 'en' ? /again/ : /再/)
            assert.ok(waited < 10_000, `${name} waits ${waited} ms`)
          }
        }
        assert.equal((await items()).length, 1)
      })
    }

    test('a folder the client works in that git does not tell about is not passed over for another project', async () => {
      const other = world(lang)
      const clock = quickClock()
      const lost: Run = (argv, cwd, ms, onFail) => losing('silent', () => cwd === w.repo)(argv, cwd, ms, onFail)
      const out = await ledgerTool({ ...w.ctx(), run: lost, cwd: other.repo, roots: async () => [w.repo] }, { action: 'add', text: 'Fix the Acme cart' }).finally(() => (clock.restore(), other.done()))
      assert.equal(out.structured.error, 'git_no_answer', out.text)
    })

    test('where the hooks are, and what the remote has, is not taken for known where git does not say', async () => {
      const ref = projectRefOf(w.repo)
      assert.deepEqual(await pushCheckGone(ref, losing('silent'), null), { is: 'unknown', said: '', code: null })
      await assert.rejects(remoteTips(w.repo, losing('silent')), (err: Error) => !!err.message)
      await assert.rejects(remoteTips(w.repo, losing('told', argv => argv[1] === 'config')), /Permission denied/)
      assert.deepEqual(await remoteTips(w.repo, hostWith()), [])
    })

    test('a commit git does not have holds nothing up: the push goes through, and is said', async () => {
      input = `refs/heads/main ${'1234'.repeat(10)} refs/heads/main ${'0'.repeat(40)}\n`
      const out = await push(hostWith())
      assert.equal(out.code, 0)
      assert.ok(out.stderr.includes(ct('push.gitFailed', { ref: 'refs/heads/main' })), out.stderr)
    })

    test('where there is no git on this computer, the tools say that and how to get it, not to turn it on for the project', async () => {
      const none: Run = async (argv, cwd, ms, onFail) => (argv[0] === 'git' ? (onFail?.('', null, true), null) : hostWith()(argv, cwd, ms, onFail))
      for (const [name, tool, args] of [['ledger', ledgerTool, { action: 'add', text: 'Fix the Acme cart' }], ['report', reportTool, { status: 'done', summary: 'Done' }], ['pm', pmTool, { action: 'claim' }], ['board', boardTool, {}]] as const) {
        // In a folder that is in no project too: what is missing first is git.
        for (const [cwd, input] of [[w.repo, args], [w.repo, { ...args, project: w.repo }], [w.home, args]] as const) {
          const out = await tool({ ...w.ctx(), cwd, run: none }, input)
          assert.deepEqual([out.isError, out.structured.error, out.text], [true, 'no_git', ct('error.noGitInTool')], name)
          assert.match(out.text, /git-scm\.com/)
        }
      }
      // Mac's own git without its tools starts, and only says that they are not there.
      const shim: Run = async (argv, cwd, ms, onFail) => (argv[0] === 'git' ? (onFail?.('xcode-select: note: No developer tools were found', 1), null) : hostWith()(argv, cwd, ms, onFail))
      assert.equal((await ledgerTool({ ...w.ctx(), cwd: w.home, run: shim }, { action: 'add', text: 'Fix the cart' })).structured.error, 'no_git')
    })

    test('each way git is not to be had, in every tool and in skip: what is said, and what to do there', async () => {
      const every = (said: string, code: number | null, isMissing?: boolean): Run => async (argv, cwd, ms, onFail) => (argv[0] === 'git' ? (onFail?.(said, code, isMissing), null) : hostWith()(argv, cwd, ms, onFail))
      const versionSilent: Run = async (argv, cwd, ms, onFail) => (argv.join(' ') === 'git --version' ? (onFail?.('', null), null) : hostWith()(argv, cwd, ms, onFail))
      const gone = join(w.root, 'gone')
      type Said = { error: string | undefined; text?: string; code: number; said?: string }
      const noGit = (): Said => ({ error: 'no_git', text: ct('error.noGitInTool'), code: 1, said: ct('error.noGit') })
      const notGit = (path: string): Said => ({ error: 'not_git', text: ct('error.notGit', { path }), code: 1, said: ct('error.notGit', { path }) })
      const noAnswer = (path: string): Said => ({ error: 'git_no_answer', text: ct('error.gitNoAnswer', { reason: ct('git.silent'), path }), code: 1, said: ct('skip.noAnswer', { reason: ct('git.silent') }) })
      const ROWS: [string, Run, () => string, Said][] = [
        ['no git', every('', null, true), () => w.repo, noGit()],
        ['no git, folder in no project', every('', null, true), () => w.home, noGit()],
        ['no git, folder gone', every('', null, true), () => gone, noGit()],
        ['Mac stub', every('xcode-select: note: No developer tools were found, requesting install.', 1), () => w.repo, noGit()],
        ['Mac stub, developer tools gone', every('xcrun: error: invalid active developer path (/Library/Developer/CommandLineTools)', 1), () => w.home, noGit()],
        ['folder gone', hostWith(), () => gone, notGit(gone)],
        ['git --version silent', versionSilent, () => w.home, noAnswer(w.home)],
        ['folder that is no git project', hostWith(), () => w.home, notGit(w.home)],
        ['git there', hostWith(), () => w.repo, { error: undefined, code: 0 }],
      ]
      const TOOLS = [['ledger', ledgerTool, { action: 'add', text: 'Fix the Acme cart' }], ['report', reportTool, { status: 'done', summary: 'Done' }], ['pm', pmTool, { action: 'claim' }], ['board', boardTool, {}]] as const
      for (const [row, run, folder, want] of ROWS) {
        for (const [name, tool, args] of TOOLS) {
          // The folder named in the call, and the one the server runs in.
          for (const [cwd, input] of [[w.repo, { ...args, project: folder() }], [folder(), args]] as const) {
            const out = await tool({ ...w.ctx(), cwd, run }, input)
            const where = `${row}, ${name}: ${out.text}`
            assert.equal(out.structured.error, want.error, where)
            if (want.text) assert.deepEqual([out.isError, out.text], [true, want.text], where)
            else assert.ok(!out.isError, where)
            assert.doesNotMatch(out.text, /terminal window|終端機視窗|\{\w+\}/, where)
          }
        }
        const skip = await skipAt(folder(), 'Docs only', run, w.env)
        assert.equal(skip.code, want.code, `${row}, skip: ${skip.said}`)
        if (want.said) assert.equal(skip.said, want.said, `${row}, skip`)
      }
    })

    test('where git answers, no more programs are started than before, and a folder in no project is in none', async () => {
      const all = losing('silent', () => false)
      assert.equal((await push(all)).code, 1)
      // The project; the remotes' settings, their branches, the commits.
      assert.deepEqual(asked.map(argv => argv[1]), ['rev-parse', 'config', 'for-each-ref', 'rev-list'])
      asked = []
      const out = await checkPush(w.home, input, all, w.env)
      assert.deepEqual([out.code, out.stderr, asked.length], [0, ct('push.noProject'), 1])
      assert.equal((await ledgerTool({ ...w.ctx(), cwd: w.home }, { action: 'add', text: 'Fix the cart' })).structured.error, 'not_git')
      assert.equal((await skipAt(w.home, 'Docs only', all, w.env)).said, ct('error.notGit', { path: w.home }))
    })
  })
}
