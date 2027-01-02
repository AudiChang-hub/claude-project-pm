/**
 * A git that gives no answer is not a folder without git (T-287): the check before a push holds it, in seconds and with
 * what to do next; skip, the tools and the board say that they could not read the project. Where git answers, as many
 * programs are started as before, and a folder that is in no project is said to be in none.
 */
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, test } from 'node:test'

import { antigravityApp } from '../src/antigravity/apps'
import { surely } from '../src/asked'
import { checkPush, doubleClick, skipAt } from '../src/commands'
import type { Run } from '../src/host'
import type { InstallEnv } from '../src/install'
import { init, readLog } from '../src/install'
import { McpSession } from '../src/mcp'
import { ct } from '../src/messages'
import { pushCheckGone, remoteTips } from '../src/prepush'
import { projectRefOf } from '../src/project'
import { changeProject, loadProject } from '../src/store'
import { boardTool, ledgerTool, pmTool, reportTool } from '../src/tools'
import { VERSION } from '../src/version'
import type { World } from './helpers'
import { LANGS, fakeClaude, hostWith, quickClock, serverCommand, world } from './helpers'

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

    describe('no git that works, in every command', () => {
      const STAND_IN = 'xcode-select: note: No developer tools were found, requesting install.'
      const noGitRun = (fail: [string, number | null, boolean?], starts: string[][] = []): Run => async (argv, cwd, ms, onFail) => {
        if (argv[0] !== 'git') return fakeClaude(w.home, hostWith())(argv, cwd, ms, onFail)
        starts.push(argv)
        onFail?.(...fail)

        return null
      }
      const KINDS: [string, [string, number | null, boolean?]][] = [
        ['program missing', ['', null, true]],
        ['Mac stand-in', [STAND_IN, 1]],
        ['Mac stand-in, developer tools gone', ['xcrun: error: invalid active developer path (/Library/Developer/CommandLineTools)', 1]],
      ]
      const ie = (run: Run = fakeClaude(w.home, hostWith())): InstallEnv => ({ env: w.env, run, home: w.home, self: [join(w.root, 'project-pm.exe')], exe: null, now: Date.now() })
      const setUp = async () => assert.deepEqual((await init(projectRefOf(w.repo), ie(), { yes: true, ci: false }, () => undefined)).failed, [])
      /** What a double-click says, and whether it opened the board. */
      const click = async (cwd: string, run: Run) => {
        const said: string[] = []
        let isOpen = false
        const code = await doubleClick(cwd, ie(run), { write: text => said.push(text), enter: async () => true }, async () => ((isOpen = true), 0))

        return { code, said, isOpen }
      }
      /** A folder for PATH with no git in it, or with one that only says that Mac's developer tools are not there. */
      const pathWith = (isStandIn: boolean) => {
        const bin = join(w.root, isStandIn ? 'stand-in' : 'empty')
        mkdirSync(bin)
        if (isStandIn && process.platform === 'win32') writeFileSync(join(bin, 'git.cmd'), `@echo ${STAND_IN} 1>&2\r\n@exit /b 1\r\n`)
        else if (isStandIn) writeFileSync(join(bin, 'git'), `#!/bin/sh\necho '${STAND_IN}' >&2\nexit 1\n`, { mode: 0o755 })

        return bin
      }
      const program = (cwd: string, path: string, ...words: string[]) =>
        new Promise<{ code: number | null; out: string; err: string }>(done => {
          const { command, args } = serverCommand(...words)
          const env = Object.fromEntries(Object.entries(w.env).filter(([key]) => !/^path$/i.test(key)))
          const child = spawn(command, args, { cwd, env: { ...env, HOME: w.home, USERPROFILE: w.home, PATH: path, PROJECT_PM_LANG: lang }, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
          let [out, err] = ['', '']
          child.stdout.on('data', (part: Buffer) => (out += String(part)))
          child.stderr.on('data', (part: Buffer) => (err += String(part)))
          child.on('close', code => done({ code, out: out.trim(), err: err.trim() }))
        })

      for (const isStandIn of [false, true])
        test(`init, update and uninstall, run as the program: ${isStandIn ? 'Mac stand-in' : 'program missing'}`, { timeout: 120_000 }, async () => {
          await setUp()
          const before = JSON.stringify(await readLog(w.env))
          const bin = pathWith(isStandIn)
          const noGit = ct('error.noGit')
          const notGit = JSON.stringify({ error: 'notGit' })
          const failed = { state: 'failed', from: null, version: VERSION, lines: [noGit], notes: [] }
          const ROWS: [string[], string, { code: number; out?: unknown; err?: string }][] = [
            [['init'], w.repo, { code: 1, out: '', err: noGit }],
            [['init'], w.home, { code: 1, out: '', err: noGit }],
            // The line the desktop mod reads stays as it was; the words are beside it.
            [['init', '--json'], w.repo, { code: 1, out: notGit, err: noGit }],
            [['init', '--json'], w.home, { code: 1, out: notGit, err: noGit }],
            [['update'], w.repo, { code: 1, out: JSON.stringify(failed), err: '' }],
            [['update'], w.home, { code: 1, out: notGit, err: noGit }],
            [['uninstall', '--yes'], w.repo, { code: 1, out: '', err: noGit }],
            [['uninstall', '--yes', '--json'], w.repo, { code: 1, out: JSON.stringify({ undone: 0, notes: [noGit], failed: [noGit] }), err: '' }],
            // In no project there is nothing of one to take out, and no need of git to say so.
            [['uninstall', '--yes'], w.home, { code: 0, out: ct('uninstall.nothing'), err: '' }],
          ]
          for (const [words, cwd, want] of ROWS) {
            const { code, out, err } = await program(cwd, bin, ...words)
            assert.deepEqual({ code, out, err }, want, `${words.join(' ')} in ${cwd}`)
          }
          assert.equal(JSON.stringify(await readLog(w.env)), before)
        })

      for (const [kind, fail] of KINDS)
        test(`a double-click, the check before a push, and the board in Antigravity: ${kind}`, async () => {
          const starts: string[][] = []
          const run = noGitRun(fail, starts)
          const said = { code: 1, said: [ct('error.noGit'), ct('click.close')], isOpen: false }
          for (const cwd of [w.repo, w.home]) {
            assert.deepEqual(await click(cwd, run), said, cwd)
            // A wait brings no git: the push is let through, said to be unchecked.
            assert.deepEqual(await checkPush(cwd, input, run, w.env), { code: 0, stderr: ct('push.noProject') }, cwd)
            const session = new McpSession({ cwd: w.home, env: { ...w.env, PROJECT_PM_LANG: lang }, run, app: 'antigravity' }, antigravityApp())
            const shown = (await session.handle({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'show_board', arguments: { project: cwd } } }))!.result as { content: { text: string }[] }
            assert.equal(shown.content[0]!.text, ct('antigravity.noGit'), cwd)
          }
          // Each start of the stand-in puts up a window on a Mac: once for the project, once for git itself.
          assert.ok(starts.length <= 2 * 3 * 2, `${starts.length} starts`)
          // Set up: in a project that is what is wrong; outside one the board opens, as with git.
          await setUp()
          assert.deepEqual(await click(w.repo, run), said)
          assert.deepEqual(await click(w.home, run), { code: 0, said: [ct('click.setUp'), ct('click.close')], isOpen: true })
        })

      test('a question git must answer is no "no" from a stand-in', async () => {
        for (const [, fail] of KINDS) await assert.rejects(surely(noGitRun(fail))(['git', 'rev-list', 'HEAD'], w.repo), (err: Error) => err.message === ct('error.noGit'))
      })

      test('a folder that is gone is not called a computer without git', async () => {
        const gone = join(w.root, 'gone')
        assert.deepEqual((await click(gone, hostWith())).said, [ct('error.notGit', { path: gone }), ct('click.notGit'), ct('click.close')])
        assert.deepEqual(await checkPush(gone, input, hostWith(), w.env), { code: 0, stderr: ct('push.noProject') })
      })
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
