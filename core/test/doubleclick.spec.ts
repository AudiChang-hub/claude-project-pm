/**
 * A double-click on the program (T-52): Windows opens a console window, runs it with no arguments, and closes the
 * window as soon as it ends. With stdin a terminal it shows what init would change and waits for Enter, sets up on
 * Enter (or opens the board when this is set up already), and waits for Enter again before the window closes. With
 * stdin not a terminal (a script, a pipe, an AI tool's shell) it keeps printing the usage and ends with 1.
 */
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, symlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, test } from 'node:test'

import { main } from '../src/cli'
import type { ClickConsole } from '../src/commands'
import { doubleClick } from '../src/commands'
import type { InstallEnv } from '../src/install'
import { binPath, readLog } from '../src/install'
import type { Lang } from '../../hooks/messages'
import { ct } from '../src/messages'
import { resolveProject } from '../src/project'
import type { World } from './helpers'
import { LANGS, fakeClaude, hostWith, serverCommand, world } from './helpers'

/** In each language, a word from the board's Set up and one from the project folder's way, in click.notGit. */
const NOT_GIT_WAYS: Record<Lang, { board: string; folder: string }> = {
  'zh-TW': { board: '「設定」', folder: '資料夾' },
  en: { board: 'Set up', folder: 'folder' },
}

/** The console window: what was written, and Enter pressed (true) or the window closed (false), in turn. */
function consoleWith(...presses: boolean[]): ClickConsole & { said: string[]; asked: number } {
  const said: string[] = []
  const out = {
    said,
    asked: 0,
    write: (text: string) => {
      said.push(text)
    },
    enter: async () => {
      out.asked += 1

      return presses.shift() ?? false
    },
  }

  return out
}

describe('the program with no arguments and stdin not a terminal (T-52)', () => {
  test('prints the usage and ends with 1, as before', () => {
    const { command, args } = serverCommand()
    const ran = spawnSync(command, args, { encoding: 'utf8', windowsHide: true, env: { ...process.env, PROJECT_PM_LANG: 'en' }, input: '', timeout: 60_000 })
    assert.equal(ran.status, 1, ran.stderr)
    assert.match(ran.stdout, /^Usage: project-pm <command>/)
  })

  test('main without a terminal never waits for Enter', async () => {
    const written: string[] = []
    const write = process.stdout.write
    // The program writes text. The test runner reports over this same stdout, in Buffers, also while main is awaited:
    // those go on as they came.
    process.stdout.write = ((...args: Parameters<typeof write>) => (typeof args[0] === 'string' ? written.push(args[0]) > 0 : write.apply(process.stdout, args))) as typeof write
    try {
      assert.equal(await main([], false), 1)
    } finally {
      process.stdout.write = write
    }
    assert.equal(written.join(''), `${ct('cli.usage')}\n`)
  })
})

for (const lang of LANGS) {
  describe(`a double-click on the program (${lang}, T-52)`, () => {
    let w: World
    let ie: InstallEnv
    beforeEach(() => {
      w = world(lang)
      ie = { env: w.env, run: fakeClaude(w.home, hostWith()), home: w.home, self: ['C:\\Program Files\\Acme Tools\\project-pm.exe'], exe: null, now: Date.now() }
    })
    afterEach(() => w.done())
    const opened = () => {
      const calls: number[] = []

      return { calls, open: async () => calls.push(1) && 0 }
    }

    test('not set up: shows what init would change, waits for Enter, sets up, then waits for Enter to close', async () => {
      const c = consoleWith(true, true)
      const board = opened()
      assert.equal(await doubleClick(w.repo, ie, c, board.open), 0)
      const ref = (await resolveProject(w.repo))!
      const heading = ct('init.heading', { project: ref.name, path: ref.path })
      const text = c.said.join('\n')
      assert.ok(text.includes(heading), text)
      assert.ok(text.includes('CLAUDE.md'), text)
      // No command to type: the line that says to run init --yes is left out, and Enter is asked for instead.
      assert.ok(!text.includes(ct('init.dryRun').trim()), text)
      const ask = c.said.indexOf(ct('click.ask'))
      assert.ok(ask > 0, text)
      // The list is shown once: after Enter, only how it went.
      assert.equal(c.said.filter(line => line === heading).length, 1)
      assert.ok((await readLog(w.env)).entries.some(e => e.project === ref.key))
      assert.equal(c.said.at(-1), ct('click.close'))
      assert.equal(c.said.at(-2)!.trim().split('\n')[0], ct('init.done', { n: (await readLog(w.env)).entries.length }).trim().split('\n')[0])
      assert.equal(c.asked, 2)
      assert.deepEqual(board.calls, [])
    })

    test('a CLAUDE.md that is a broken link: says so and only waits to close (T-113)', async t => {
      const [file, gone] = [join(w.repo, 'CLAUDE.md'), join(w.root, 'acme-gone.md')]
      try {
        symlinkSync(gone, file, 'file')
      } catch (err) {
        if (process.platform !== 'win32') throw err

        return t.skip('this Windows account may not make file links')
      }
      const c = consoleWith(true, true)
      assert.equal(await doubleClick(w.repo, ie, c, opened().open), 1)
      assert.deepEqual(c.said, [ct('init.brokenLink', { reason: ct('link.broken', { file, target: gone }) }), ct('click.close')])
      assert.equal(c.asked, 1)
    })

    test('closing the window instead of Enter changes nothing', async () => {
      const c = consoleWith(false)
      assert.equal(await doubleClick(w.repo, ie, c, opened().open), 1)
      assert.ok(c.said.includes(ct('click.ask')))
      assert.deepEqual((await readLog(w.env)).entries, [])
      assert.equal(existsSync(join(w.repo, 'CLAUDE.md')), false)
    })

    test('set up already: opens the board, then waits for Enter to close', async () => {
      assert.equal(await doubleClick(w.repo, ie, consoleWith(true, true), opened().open), 0)
      const c = consoleWith(true)
      const board = opened()
      assert.equal(await doubleClick(w.repo, ie, c, board.open), 0)
      assert.deepEqual(board.calls, [1])
      assert.deepEqual(c.said, [ct('click.setUp'), ct('click.close')])
      assert.equal(c.asked, 1)
    })

    test('outside a git project, nothing set up: says so and how, then waits for Enter to close', async () => {
      const folder = join(w.root, 'Downloads')
      mkdirSync(folder)
      const c = consoleWith(true)
      const board = opened()
      assert.equal(await doubleClick(folder, ie, c, board.open), 1)
      assert.deepEqual(c.said, [ct('error.notGit', { path: folder }), ct('click.notGit'), ct('click.close')])
      assert.deepEqual(board.calls, [])
      assert.deepEqual((await readLog(w.env)).entries, [])
    })

    test('git is not on the computer: says that and where to get it, not to run git init (T-168)', async () => {
      const folder = join(w.root, 'Downloads')
      mkdirSync(folder)
      const c = consoleWith(true)
      assert.equal(await doubleClick(folder, { ...ie, run: async () => null }, c, opened().open), 1)
      assert.deepEqual(c.said, [ct('error.noGit'), ct('click.close')])
      assert.doesNotMatch(ct('error.noGit'), /git init/)
    })

    test('init and skip without git say the same; init --json answers as before (T-168)', () => {
      const run = (...words: string[]) => {
        const { command, args } = serverCommand(...words)
        const env = Object.fromEntries(Object.entries(w.env).filter(([key]) => !/^path$/i.test(key)))

        return spawnSync(command, args, { cwd: w.repo, encoding: 'utf8', windowsHide: true, env: { ...env, PATH: w.home, PROJECT_PM_LANG: lang }, input: '', timeout: 60_000 })
      }
      for (const words of [['init'], ['skip', 'docs only']]) {
        const ran = run(...words)
        assert.deepEqual([ran.status, ran.stderr.trim()], [1, ct('error.noGit')], words[0])
      }
      assert.deepEqual(JSON.parse(run('init', '--json').stdout.trim()), { error: 'notGit' })
    })

    test('outside a git project, with a project set up: opens the board', async () => {
      assert.equal(await doubleClick(w.repo, ie, consoleWith(true, true), opened().open), 0)
      const folder = join(w.root, 'Downloads')
      mkdirSync(folder)
      const board = opened()
      assert.equal(await doubleClick(folder, ie, consoleWith(true), board.open), 0)
      assert.deepEqual(board.calls, [1])
    })

    test('outside a git project: names Set up on the desktop board first, the project folder only after it', () => {
      const text = ct('click.notGit')
      const ways = NOT_GIT_WAYS[lang]
      assert.ok(text.includes(ways.board), text)
      assert.ok(text.includes(ways.folder), text)
      assert.ok(text.indexOf(ways.board) < text.indexOf(ways.folder), text)
    })

    test('set up from a downloaded program: says it is copied to ~/.project-pm/bin, so the download can be deleted', async () => {
      const exe = join(w.repo, 'project-pm.exe')
      writeFileSync(exe, 'the program')
      const c = consoleWith(true, true)
      assert.equal(await doubleClick(w.repo, { ...ie, self: [exe], exe }, c, opened().open), 0)
      const copied = ct('click.copied', { folder: dirname(binPath(w.env)) })
      assert.equal(existsSync(binPath(w.env)), true)
      // After how it went, before the window waits to close.
      assert.equal(c.said.at(-2), copied)
      assert.equal(c.said.at(-3)!.trim().split('\n')[0], ct('init.done', { n: (await readLog(w.env)).entries.length }).trim().split('\n')[0])
      assert.equal(c.said.at(-1), ct('click.close'))
    })

    test('the line about deleting the download is not shown when nothing was copied, or setup did not work', async () => {
      const copiedLine = (said: string[]) => said.filter(line => line === ct('click.copied', { folder: dirname(binPath(w.env)) }))
      // npm or the source: no program file to copy.
      const npm = consoleWith(true, true)
      assert.equal(await doubleClick(w.repo, ie, npm, opened().open), 0)
      assert.deepEqual(copiedLine(npm.said), [])
      w.done()
      w = world(lang)
      // The program in ~/.project-pm/bin itself: that one must stay.
      const bin = binPath(w.env)
      mkdirSync(dirname(bin), { recursive: true })
      writeFileSync(bin, 'the program')
      const kept = consoleWith(true, true)
      assert.equal(await doubleClick(w.repo, { ...ie, env: w.env, home: w.home, run: fakeClaude(w.home, hostWith()), self: [bin], exe: bin }, kept, opened().open), 0)
      assert.deepEqual(copiedLine(kept.said), [])
      assert.equal(existsSync(bin), true)
      w.done()
      w = world(lang)
      // The copy failed (the program is gone): setup did not work, so the download is still needed.
      const gone = join(w.repo, 'project-pm.exe')
      const failed = consoleWith(true, true)
      assert.equal(await doubleClick(w.repo, { ...ie, env: w.env, home: w.home, run: fakeClaude(w.home, hostWith()), self: [gone], exe: gone }, failed, opened().open), 1)
      assert.deepEqual(copiedLine(failed.said), [])
    })

    // init can throw (a committed link that leads off this computer's disks, a log that cannot be written): the window
    // must still say so in plain words and wait for Enter, never close on a stack trace.
    const failing = (when: (argv: string[]) => boolean): InstallEnv => {
      const rest = fakeClaude(w.home, hostWith())

      return {
        ...ie,
        run: async (argv, cwd, timeoutMs) => {
          if (when(argv)) throw new Error('the disk said no')

          return rest(argv, cwd, timeoutMs)
        },
      }
    }

    test('init throws while it lists the changes: one plain line, then it waits for Enter to close', async () => {
      const c = consoleWith(true)
      assert.equal(await doubleClick(w.repo, failing(argv => argv[0] === 'claude'), c, opened().open), 1)
      assert.deepEqual(c.said.slice(-2), [ct('click.failed', { reason: 'the disk said no' }), ct('click.close')])
      assert.equal(c.asked, 1)
      assert.ok(!c.said.includes(ct('click.ask')))
    })

    test('init throws while it sets up: one plain line, then it waits for Enter to close', async () => {
      const c = consoleWith(true, true)
      assert.equal(await doubleClick(w.repo, failing(argv => argv[0] === 'claude' && argv[1] === 'mcp' && argv[2] === 'list'), c, opened().open), 1)
      assert.ok(c.said.includes(ct('click.ask')))
      assert.deepEqual(c.said.slice(-2), [ct('click.failed', { reason: 'the disk said no' }), ct('click.close')])
      // Enter to set up, then Enter to close: asked once after the failure.
      assert.equal(c.asked, 2)
    })
  })
}
