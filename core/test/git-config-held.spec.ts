/**
 * The git alias init sets, while another program has git's settings file for a moment, for good, or where it cannot be
 * changed at all (T-278). In a throwaway home and repository.
 */
import assert from 'node:assert/strict'
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, test } from 'node:test'

import type { Run } from '../src/host'
import { run as hostRun } from '../src/host'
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

    /** Git's answer that never comes in time: it is ended at its limit, or has answered and is read too late (T-280). */
    const unanswered: Record<string, Run> = {
      // One that sleeps past its limit, whatever it is asked: a real answer may come within a millisecond (Linux).
      'git takes too long': (_argv, _cwd, _limit, onFail) => hostRun(['git', '-c', 'alias.acme-slow=!sleep 2', 'acme-slow'], tmpdir(), 150, onFail),
      'its answer is read too late': async (argv, cwd, _limit, onFail) => {
        // Node looks at its timers next, and not at what git said.
        await new Promise(next => setImmediate(next))
        const out = hostRun(argv, cwd, 400, onFail)
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 900)

        return out
      },
    }
    for (const [how, unread] of Object.entries(unanswered)) {
      /** Everything for real, but the alias's reads from the `from`th on, `times` of them. */
      const deaf = (from: number, times: number, self?: string): InstallEnv => {
        const real = env(undefined, self)
        let reads = 0

        return { ...real, run: (argv, ...rest) => (isRead(argv) && ++reads >= from && reads < from + times ? unread(argv, ...rest) : real.run(argv, ...rest)) }
      }
      test(`no answer is told as none, not as an alias that is not set: ${how}`, async () => {
        git(w.repo, 'config', '--local', 'alias.pm', '!acme-mine')
        const told: [string, number | null][] = []
        assert.equal(await unread(['git', 'config', '--local', '--get', 'alias.pm'], w.repo, undefined, (why, code) => told.push([why, code])), null)
        assert.deepEqual(told, [['', null]])
      })

      test(`the person's own alias stays through a setting up, an update and a removal: ${how}`, async () => {
        git(w.repo, 'config', '--local', 'alias.pm', '!acme-mine')
        for (const times of [1, 99]) {
          const out = await setUp(deaf(1, times))
          assert.equal(alias(), '!acme-mine')
          if (times > 1) assert.deepEqual([out.applied, out.failed], [[], [ct('init.gitNoAnswer', { file: config() })]])
        }
        // Again with the first answer given, and none after.
        for (const from of [1, 2, 3]) for (const times of [1, 99]) {
          await setUp(deaf(from, times, 'acme-pm-2'))
          assert.equal(alias(), '!acme-mine', `${from}, ${times}`)
        }
        await setUp()
        await remove(deaf(1, 99))
        assert.equal(alias(), '!acme-mine')
      })

      test(`init's own alias that cannot be read is not said to be out, and a later removal takes it: ${how}`, async () => {
        await setUp()
        await remove(deaf(1, 99))
        assert.equal(alias(), '!acme-pm')
        assert.ok(said.join('\n').includes(ct('init.gitNoAnswer', { file: config() })), said.join('\n'))
        assert.deepEqual((await readLog(w.env)).entries.map(one => one.kind), ['alias'])
        await remove()
        assert.equal(alias(), null)
      })

      test(`one another program set as init's was refused is not written over where it cannot be read: ${how}`, async () => {
        let isRefused = false
        const real = env()
        const out = await setUp({
          ...real,
          run: (argv, ...rest) => {
            if (isRead(argv) && isRefused) return unread(argv, ...rest)
            if (isWrite(argv) && !isRefused) {
              isRefused = true
              git(w.repo, 'config', '--local', 'alias.pm', '!acme-mine')
              rest[2]?.('error: could not lock config file .git/config: File exists', 255)

              return Promise.resolve(null)
            }

            return real.run(argv, ...rest)
          },
        })
        assert.ok(isRefused)
        assert.equal(out.failed.length, 1)
        assert.equal(alias(), '!acme-mine')
      })
    }

    test('git that never answers again ends the update within a bound, and it is put back', async () => {
      await setUp()
      let isSilent = false
      let asked = 0
      const real = env(undefined, 'acme-pm-2')
      const started = Date.now()
      const out = await setUp({
        ...real,
        run: async (argv, cwd, timeoutMs, onFail) => {
          if (isWrite(argv)) isSilent = true
          if (!isSilent || !isAlias(argv)) return real.run(argv, cwd, timeoutMs, onFail)
          asked++
          onFail?.('', null)

          return null
        },
      })
      // Each would take git's whole limit, 4 s.
      assert.ok(asked <= 4, `${asked} times`)
      assert.ok(Date.now() - started < 10_000)
      assert.ok(out.failed.join('\n').includes(ct('init.gitNoAnswer', { file: config() })), out.failed.join('\n'))
    })

    test('with no alias set, git is asked no more than it takes', async () => {
      let reads = 0
      assert.deepEqual((await setUp(env(argv => void (isRead(argv) && reads++)))).failed, [])
      assert.equal(alias(), '!acme-pm')
      assert.equal(reads, 2)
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
