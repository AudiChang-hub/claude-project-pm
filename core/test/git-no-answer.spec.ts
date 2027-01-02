/**
 * Where git gives no answer for longer than a moment (T-278): what the person is told, how long it takes, and that
 * nothing is taken for missing; and the real program while another one has git's settings file all to itself.
 */
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, test } from 'node:test'

import type { OnFail, Run } from '../src/host'
import { run as hostRun } from '../src/host'
import type { InstallEnv } from '../src/install'
import { aliasOf, init } from '../src/install'
import { ct } from '../src/messages'
import type { ProjectRef } from '../src/project'
import { askProject, configAbove } from '../src/project'
import { update } from '../src/update'
import { VERSION } from '../src/version'
import { LANGS, fakeClaude, git, hostWith, serverCommand, world } from './helpers'
import type { World } from './helpers'
import { gate } from './holding'

const OLD = 'project-pm-1.9.5'
const NEW = `project-pm-${VERSION}`
const asksAlias = (argv: string[]) => argv.includes('--get') && argv.includes('alias.pm')
const asksHooks = (argv: string[]) => argv.includes('hooks') && argv.includes('--git-path')

for (const lang of LANGS) {
  describe(`git gives no answer (${lang})`, () => {
    let w: World
    let ref: ProjectRef
    let asked: string[][]
    const config = () => join(w.repo, '.git', 'config')
    const hook = () => join(w.repo, '.git', 'hooks', 'pre-push')
    const env = (self: string, fails: (argv: string[]) => boolean = () => false, why: Parameters<OnFail> = ['', null]): InstallEnv => {
      const real = fakeClaude(w.home, hostWith())
      const run: Run = async (argv, cwd, ms, onFail) => {
        if (!fails(argv)) return real(argv, cwd, ms, onFail)
        asked.push(argv)
        onFail?.(...why)

        return null
      }

      return { env: w.env, run, home: w.home, self: [self], exe: null, now: Date.now() }
    }
    const setUp = (ie: InstallEnv) => init(ref, ie, { yes: true, ci: false }, () => {})
    const older = async () => {
      assert.deepEqual((await setUp(env(OLD))).failed, [])
      const log = join(w.env.PROJECT_PM_HOME!, 'install-log.json')
      writeFileSync(log, JSON.stringify({ ...JSON.parse(readFileSync(log, 'utf8')), version: '1.9.5' }))
    }
    /** The real program, as a person or the desktop mod runs it. */
    const program = (...args: string[]) =>
      new Promise<{ code: number | null; out: string; ms: number }>(done => {
        const { command, args: all } = serverCommand(...args)
        const began = Date.now()
        const child = spawn(command, all, { cwd: w.repo, env: { ...w.env, HOME: w.home, USERPROFILE: w.home, PROJECT_PM_LANG: lang }, windowsHide: true })
        let out = ''
        child.stdout.on('data', text => (out += text))
        child.stderr.on('data', text => (out += text))
        child.on('close', code => done({ code, out, ms: Date.now() - began }))
      })

    beforeEach(async () => {
      w = world(lang)
      asked = []
      mkdirSync(join(w.home, '.claude'), { recursive: true })
      const found = await askProject(w.repo)
      assert.ok(found.is === 'value')
      ref = found.value
    })
    afterEach(() => w.done())

    test('an update: the alias never told ends within seconds with git’s reason, and all is as it was; one taken out is asked about', async () => {
      await older()
      const before = [readFileSync(config(), 'utf8'), readFileSync(hook(), 'utf8')]
      const began = Date.now()
      const out = await update(ref, env(NEW, asksAlias, ['error: could not read it: Permission denied', 128]))
      assert.ok(Date.now() - began < 10_000)
      assert.equal(out.state, 'failed')
      assert.match(out.lines.join('\n'), /Permission denied/)
      assert.ok(!out.lines.join('\n').includes(ct('update.askGone')))
      assert.deepEqual([readFileSync(config(), 'utf8'), readFileSync(hook(), 'utf8')], before)
      git(w.repo, 'config', '--unset', 'alias.pm')
      const gone = await update(ref, env(NEW))
      assert.equal(gone.state, 'ask')
      assert.ok(gone.lines.join('\n').includes(ct('update.askGone')))
    })

    test('where the hooks are is never told: a first setup says that the check is not in, and an update is not said to be done', async () => {
      const out = await setUp(env(NEW, asksHooks))
      assert.ok(out.failed.some(line => line.startsWith(ct('init.checkLeft', { why: '|' }).split('|')[0]!)), out.failed.join('\n'))
      assert.ok(!existsSync(hook()))
      // Once git answers, the same again puts it in.
      assert.deepEqual((await setUp(env(OLD))).failed, [])
      const was = readFileSync(hook(), 'utf8')
      const log = join(w.env.PROJECT_PM_HOME!, 'install-log.json')
      writeFileSync(log, JSON.stringify({ ...JSON.parse(readFileSync(log, 'utf8')), version: '1.9.5' }))
      assert.equal((await update(ref, env(NEW, asksHooks))).state, 'failed')
      assert.equal(readFileSync(hook(), 'utf8'), was)
    })

    test('a folder in no repository is said to be none at once, after one question', async () => {
      let n = 0
      const counted: Run = (...args) => (n++, hostRun(...args))
      assert.deepEqual(await askProject(w.home, counted), { is: 'none' })
      assert.equal(n, 1)
      // Its folders say so where git says nothing.
      assert.equal((await askProject(w.home, async (_argv, _cwd, _ms, onFail) => (onFail?.('', null), null))).is, 'none')
    })

    test('a repository without a working folder (bare): no answer is not "no alias" there either', async () => {
      const bare = join(w.root, 'acme.git')
      git(w.root, 'init', '-q', '--bare', bare)
      const found = await askProject(bare)
      assert.ok(found.is === 'value' && (await configAbove(bare)) === join(bare, 'config'))
      assert.equal(await aliasOf(found.value.path, hostRun), null)
      await assert.rejects(aliasOf(found.value.path, env(NEW, asksAlias).run))
    })

    test('the real program waits for a settings file another one has for a second, and gives up on one that stays so, in words', { skip: process.platform !== 'win32' }, async () => {
      const other = await gate(w.root)
      try {
        for (const args of [['init', '--yes', '--json'], ['uninstall', '--yes', '--json']]) {
          await other.hold(config())
          const held = await program(...args)
          const said = JSON.parse(held.out) as { failed: string[]; error?: string }
          assert.equal(held.code, 1, held.out)
          assert.ok(held.ms < 15_000, `${held.ms} ms`)
          assert.ok(said.failed.join('\n').includes(ct('init.gitHeld', { file: config(), reason: '' }).split(config())[0]!), held.out)
          assert.ok(!held.out.includes('config.lock'), held.out)
          // Let go of a second after it began.
          const run = program(...args)
          await new Promise(next => setTimeout(next, 1_500))
          await other.free()
          const { out } = await run
          assert.deepEqual((JSON.parse(out) as { failed: string[] }).failed.filter(line => /git/i.test(line)), [], out)
          assert.equal(/pm = /.test(readFileSync(config(), 'utf8')), args[0] === 'init')
        }
      } finally {
        await other.free()
        await other.end()
      }
    })
  })
}
