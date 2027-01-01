/**
 * The git alias init sets, while another program has git's settings file for a moment, for good, or where it cannot be
 * changed at all (T-278). In a throwaway home and repository.
 */
import assert from 'node:assert/strict'
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, test } from 'node:test'

import type { Run } from '../src/host'
import type { InstallEnv } from '../src/install'
import { init, readLog, uninstall } from '../src/install'
import { ct } from '../src/messages'
import type { ProjectRef } from '../src/project'
import { resolveProject } from '../src/project'
import type { World } from './helpers'
import { LANGS, fakeClaude, git, hostWith, world } from './helpers'

const isAlias = (argv: string[]) => argv[0] === 'git' && argv[1] === 'config' && argv.includes('alias.pm')
const isRead = (argv: string[]) => isAlias(argv) && argv.includes('--get')
const isWrite = (argv: string[]) => isAlias(argv) && !argv.includes('--get')

for (const lang of LANGS) {
  describe(`git's settings file in use or not to be changed (${lang})`, () => {
    let w: World
    let ref: ProjectRef
    let said: string[]
    const say = (text: string) => void said.push(text)
    const config = () => join(w.repo, '.git', 'config')
    const lock = () => `${config()}.lock`
    const hook = () => join(w.repo, '.git', 'hooks', 'pre-push')
    /** Runs everything for real, after `before` for each command, which may stand in the way. */
    const env = (before: (argv: string[]) => void = () => {}, self = 'acme-pm'): InstallEnv => {
      const real = fakeClaude(w.home, hostWith())
      const run: Run = (argv, ...rest) => {
        before(argv)

        return real(argv, ...rest)
      }

      return { env: w.env, run, home: w.home, self: [self], exe: null, now: Date.now() }
    }
    const setUp = (ie = env()) => init(ref, ie, { yes: true, ci: false }, say)
    const remove = (ie = env()) => uninstall(ref, ie, { yes: true, hooksOnly: false }, say)
    const alias = () => (/^\s*pm = (.*)$/m.exec(readFileSync(config(), 'utf8'))?.[1] ?? null)
    /** Another git has the file, as the first command that is `which` comes, until the next one. */
    const once = (which: (argv: string[]) => boolean) => {
      let n = 0
      const seen: string[][] = []
      const before = (argv: string[]) => {
        if (n === 1 && isAlias(argv) && seen.length) rmSync(lock(), { force: true })
        if (!which(argv)) return
        seen.push(argv)
        if (n++ === 0) writeFileSync(lock(), '')
      }

      return { before, seen }
    }

    beforeEach(async () => {
      w = world(lang)
      said = []
      mkdirSync(join(w.home, '.claude'), { recursive: true })
      ref = (await resolveProject(w.repo))!
    })
    afterEach(() => w.done())

    test('a setting up, an update, and a removal go through where git is refused once', async () => {
      const first = once(isWrite)
      assert.deepEqual((await setUp(env(first.before))).failed, [])
      assert.equal(alias(), '!acme-pm')
      assert.equal(first.seen.length, 2)
      const update = once(isWrite)
      assert.deepEqual((await setUp(env(update.before, 'acme-pm-2'))).failed, [])
      assert.equal(alias(), '!acme-pm-2')
      assert.equal(update.seen.length, 2)
      const removal = once(isWrite)
      await remove(env(removal.before))
      assert.equal(alias(), null)
      assert.equal(removal.seen.length, 2)
      assert.deepEqual((await readLog(w.env)).entries, [])
    })

    test('so does the way back from an update that failed', async () => {
      await setUp()
      let isSet = false
      const way = once(argv => isWrite(argv) && isSet)
      const out = await setUp(
        env(argv => {
          // The new value is there: what comes after it fails the update, and the way back finds git refused once.
          if (isSet) way.before(argv)
          if (isWrite(argv) && !isSet) {
            isSet = true
            rmSync(join(w.env.PROJECT_PM_HOME!, 'install-log.json'))
            mkdirSync(join(w.env.PROJECT_PM_HOME!, 'install-log.json', 'acme'), { recursive: true })
          }
        }, 'acme-pm-2'),
      )
      assert.ok(out.failed.length)
      assert.equal(alias(), '!acme-pm')
      assert.equal(way.seen.length, 2)
    })

    test('one that is held for good is given up on within seconds, with what git said and what to do, and the update is put back', async () => {
      await setUp()
      const was = readFileSync(hook(), 'utf8')
      const started = Date.now()
      const out = await setUp(env(argv => void (isWrite(argv) && writeFileSync(lock(), '')), 'acme-pm-2'))
      assert.ok(Date.now() - started < 15_000, `${Date.now() - started} ms`)
      const text = out.failed.join('\n')
      assert.ok(text.includes(ct('init.rolledBack')), text)
      assert.match(text, /could not lock config file/)
      assert.ok(text.includes(ct('init.gitHeld', { file: config(), lock: lock(), reason: '' }).split(config())[0]!), text)
      assert.ok(text.includes(lock()), text)
      assert.equal(readFileSync(hook(), 'utf8'), was)
      rmSync(lock())
      assert.equal(alias(), '!acme-pm')
    })

    test('a value that got there all the same is not written again, and one another program set meanwhile stays', async () => {
      let writes = 0
      const there = await setUp(
        env(argv => {
          if (!isWrite(argv)) return
          writes++
          git(w.repo, 'config', '--local', 'alias.pm', argv.at(-1)!)
          writeFileSync(lock(), '')
        }),
      )
      rmSync(lock())
      assert.deepEqual(there.failed, [])
      assert.equal(writes, 1)
      const out = await setUp(
        env(argv => {
          if (isRead(argv) && existsSync(lock())) rmSync(lock())
          if (!isWrite(argv)) return
          git(w.repo, 'config', '--local', 'alias.pm', '!acme-mine')
          writeFileSync(lock(), '')
        }, 'acme-pm-2'),
      )
      assert.equal(alias(), '!acme-mine')
      assert.ok(out.failed.join('\n').includes(ct('init.aliasMeanwhile')), out.failed.join('\n'))
    })

    test('an alias of the person\'s that cannot be read for a moment is not taken for none, and stays', async () => {
      git(w.repo, 'config', '--local', 'alias.pm', '!acme-mine')
      let reads = 0
      const real = env()
      const out = await setUp({
        ...real,
        run: (argv, cwd, timeoutMs, onFail) => {
          if (!isRead(argv) || reads++) return real.run(argv, cwd, timeoutMs, onFail)
          onFail?.('fatal: unable to access .git/config: Permission denied', 128)

          return Promise.resolve(null)
        },
      })
      assert.deepEqual(out.failed, [])
      assert.equal(alias(), '!acme-mine')
    })

    test('a settings file that is broken is not waited for, nor said to be in use for now', async () => {
      await setUp()
      const was = readFileSync(config(), 'utf8')
      let at = 0
      const out = await setUp(
        env(argv => {
          if (!isWrite(argv) || at) return
          at = Date.now()
          writeFileSync(config(), '[alias\n')
        }, 'acme-pm-2'),
      )
      assert.ok(Date.now() - at < 6_000, `${Date.now() - at} ms`)
      const text = out.failed.join('\n')
      assert.match(text, /bad config|invalid config/)
      assert.ok(text.includes(ct('init.gitCannot', { file: config(), reason: '' }).split(config())[0]!), text)
      assert.ok(!text.includes(ct('init.gitHeld', { file: config(), lock: lock(), reason: '' }).split(config())[0]!), text)
      writeFileSync(config(), was)
    })

    test('nor is one there is no right to change', { skip: process.platform === 'win32' ? 'git on Windows writes over a file marked read-only' : process.getuid?.() === 0 ? 'root may write anywhere' : false }, async () => {
      await setUp()
      const folder = join(w.repo, '.git')
      let at = 0
      const out = await setUp(
        env(argv => {
          if (!isWrite(argv) || at) return
          at = Date.now()
          chmodSync(folder, 0o555)
        }, 'acme-pm-2'),
      )
      const took = Date.now() - at
      chmodSync(folder, 0o755)
      assert.ok(took < 4_000, `${took} ms`)
      assert.match(out.failed.join('\n'), /Permission denied/)
      assert.ok(out.failed.join('\n').includes(ct('init.gitCannot', { file: config(), reason: '' }).split(config())[0]!))
      assert.equal(alias(), '!acme-pm')
    })
  })
}
