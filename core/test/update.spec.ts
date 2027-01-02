/**
 * `project-pm update` (T-125, docs/design/v1-core.md 5.5): the desktop mod's automatic update. It brings a project an
 * older core set up to this version, once, and only where nobody is at work and nobody has to be asked. All in a
 * made-up home folder with Claude Code stood in for (helpers.ts); nothing of the person's own is read or changed.
 */
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, unlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { delimiter, join } from 'node:path'
import { afterEach, beforeEach, describe, test } from 'node:test'
import { fileURLToPath } from 'node:url'

import { build } from 'esbuild'

import { installedCoreVersion, isAllPutBack, isNews } from '../../hooks/coreversion'
import type { InstallEnv } from '../src/install'
import { BusyInstallError, END, START, init, readLog, uninstall, underInstallLock, writeLog } from '../src/install'
import { ct } from '../src/messages'
import type { ProjectRef } from '../src/project'
import { resolveProject } from '../src/project'
import { STALE_LOCK_MS, paths } from '../src/store'
import type { Actor } from '../src/types'
import { update } from '../src/update'
import { VERSION } from '../src/version'
import type { World } from './helpers'
import { LANGS, fakeClaude, git, hostWith, patchFs, world } from './helpers'
import { shellEnv } from './holding'

const OLD = '1.2.0'

/** Every file of the project and of Claude Code's made-up home, and init's log, with its text. */
function snapshot(w: World): Record<string, string> {
  const out: Record<string, string> = {}
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name)
      if (['objects', 'logs', 'backups', 'index'].includes(entry.name)) continue
      if (entry.isDirectory()) walk(full)
      else out[full] = readFileSync(full, 'latin1')
    }
  }
  walk(w.home)
  walk(w.repo)

  return out
}

for (const lang of LANGS) {
  describe(`update (${lang})`, () => {
    let w: World
    let ref: ProjectRef
    const program = (version: string) => join(w.root, 'Acme Tools', `project-pm-${version}.exe`)
    const ie = (extra: Partial<InstallEnv> = {}): InstallEnv => ({ env: w.env, run: fakeClaude(w.home, hostWith()), home: w.home, self: [program(VERSION)], exe: null, now: Date.now(), ...extra })
    const settingsFile = () => join(w.home, '.claude', 'settings.json')
    const claudeMd = () => join(w.repo, 'CLAUDE.md')
    const hook = () => join(w.repo, '.git', 'hooks', 'pre-push')
    const skill = () => join(w.home, '.claude', 'skills', 'project-pm', 'SKILL.md')
    const versionNow = async () => installedCoreVersion(await readLog(w.env), ref.key)
    const setUpOlder = async (at = ref) => {
      const out = await init(at, ie({ self: [program(OLD)] }), { yes: true, ci: false }, () => undefined)
      assert.deepEqual(out.failed, [])
      await writeLog(w.env, { ...(await readLog(w.env)), version: OLD })
    }
    const actor = (extra: Partial<Actor>) => {
      const one: Actor = { id: 'claude-code:acme1', tool: 'claude-code', title: 'Checkout page', cwd: w.repo, projectKey: ref.key, lastSeenAt: Date.now() - 3_600_000, ...extra } as Actor
      mkdirSync(paths(w.env).actors, { recursive: true })
      writeFileSync(paths(w.env).actor(one.id), JSON.stringify(one))
    }
    /** Nothing was changed, and `lines` say why. */
    const holds = async (state: 'ask' | 'busy' | 'failed', extra: Partial<InstallEnv> = {}) => {
      const before = snapshot(w)
      const out = await update(ref, ie(extra))
      assert.equal(out.state, state, JSON.stringify(out))
      assert.deepEqual(snapshot(w), before)
      assert.equal(await versionNow(), OLD)

      return out.lines
    }

    beforeEach(async () => {
      w = world(lang)
      ref = (await resolveProject(w.repo))!
      mkdirSync(join(w.home, '.claude'), { recursive: true })
      writeFileSync(settingsFile(), `${JSON.stringify({ model: 'opus', hooks: { Stop: [{ matcher: '', hooks: [{ type: 'command', command: 'acme-notify' }] }] } }, null, 2)}\n`)
    })
    afterEach(() => w.done())

    test('an idle project an older core set up is brought to this version, and nothing of the person\'s is lost', async () => {
      await setUpOlder()
      const out = await update(ref, ie())
      assert.deepEqual([out.state, out.from, out.version, out.lines], ['updated', OLD, VERSION, []])
      assert.equal(await versionNow(), VERSION)
      const settings = readFileSync(settingsFile(), 'utf8')
      assert.ok(settings.includes('acme-notify') && settings.includes(`project-pm-${VERSION}.exe`) && !settings.includes(`project-pm-${OLD}.exe`), settings)
      assert.ok(readFileSync(hook(), 'utf8').includes(`project-pm-${VERSION}.exe`))
      // Asked again: this version is there, and nothing is done.
      const before = snapshot(w)
      assert.equal((await update(ref, ie())).state, 'current')
      assert.deepEqual(snapshot(w), before)
    })

    test('what init leaves alone is in the notes, and that the desktop mod is there is not', async () => {
      const mod = join(w.home, '.claude', 'local-mods', 'project-pm', '.claude-plugin')
      mkdirSync(mod, { recursive: true })
      writeFileSync(join(mod, 'plugin.json'), JSON.stringify({ name: 'project-pm', version: VERSION }))
      await setUpOlder()
      writeFileSync(hook(), readFileSync(hook(), 'utf8').replace(/^printf.*$/m, 'acme-wrap check pre-push "$@" <<< "$input"'))
      const out = await update(ref, ie())
      assert.equal(out.state, 'updated', JSON.stringify(out))
      assert.equal(out.notes.length, 1, out.notes.join('\n'))
      assert.ok(out.notes[0]!.startsWith(ct('init.hookChanged', { file: hook(), line: '' }).slice(0, -1)), out.notes[0])
    })

    test('a project nobody set up is never set up, whether or not another one is, and gets no file', async () => {
      const before = snapshot(w)
      assert.equal((await update(ref, ie())).state, 'notSetUp')
      assert.deepEqual(snapshot(w), before)
      assert.ok(!existsSync(paths(w.env).home))
      await setUpOlder()
      const other = join(w.root, 'acme-blog')
      mkdirSync(other)
      git(other, 'init', '-q')
      assert.equal((await update((await resolveProject(other))!, ie())).state, 'notSetUp')
      assert.deepEqual(readdirSync(other), ['.git'])
      assert.ok(!existsSync(join(other, '.git', 'hooks', 'pre-push')))
    })

    test('a project set up by a newer core is left alone', async () => {
      await setUpOlder()
      const log = JSON.stringify(await readLog(w.env)).replaceAll(`project-pm-${OLD}`, 'project-pm-99.0.0')
      await writeLog(w.env, JSON.parse(log))
      const before = snapshot(w)
      assert.equal((await update(ref, ie())).state, 'current')
      assert.deepEqual(snapshot(w), before)
    })

    // ── Who is at work holds nothing up (T-257) ──

    test('whoever is at work in a terminal, with an agent or a command running, it is updated all the same', async () => {
      const now = Date.now()
      for (const extra of [
        { state: 'running', promptAt: now - 60_000 },
        { state: 'idle', turnAt: now - 1_000 },
        { state: 'idle', turnAt: now - 3_600_000, background: [{ id: 'b1', label: 'Acme tests', at: now - 60_000 }] },
        { state: 'idle', turnAt: now - 3_600_000, agents: [{ id: 'a1', state: 'running', startedAt: now - 60_000 }] },
        // Of another project, and one whose terminal is gone.
        { state: 'running', promptAt: now, projectKey: 'c:/projects/acme-blog' },
        { state: 'running', promptAt: now - 25 * 3_600_000, lastSeenAt: now - 25 * 3_600_000 },
      ]) {
        await setUpOlder()
        actor(extra as Partial<Actor>)
        assert.equal((await update(ref, ie())).state, 'updated', JSON.stringify(extra))
        assert.equal(await versionNow(), VERSION)
      }
    })

    test('a push in the middle of an update, or of one that is put back, is checked by the one program or the other, and never by none', { timeout: 300_000 }, async () => {
      await setUpOlder()
      const remote = join(w.root, 'acme-remote.git')
      git(w.repo, 'init', '-q', '--bare', remote)
      // Another process reads the hook all the while, as git does: it is there, whole, at every moment.
      const watcher = `
        const { readFileSync } = require('node:fs')
        const seen = {}
        let isOver = false
        process.stdin.on('data', () => (isOver = true))
        const look = () => {
          for (let i = 0; i < 200; i++) {
            let what
            try { what = (/project-pm-[0-9.]+(?=\\.exe)/.exec(readFileSync(process.argv[1], 'utf8')) ?? ['no check in it'])[0] } catch (err) { what = err.code }
            seen[what] = (seen[what] ?? 0) + 1
          }
          if (isOver) { console.log(JSON.stringify(seen)); process.exit(0) }
          setImmediate(look)
        }
        console.log('ready')
        look()`
      const child = spawn(process.execPath, ['-e', watcher, hook()], { stdio: ['pipe', 'pipe', 'inherit'] })
      let printed = ''
      child.stdout.on('data', data => (printed += data))
      while (!printed.includes('ready')) await new Promise(next => setTimeout(next, 20))
      const pushes: { code: number | null; said: string }[] = []
      let isOver = false
      const pushing = (async () => {
        while (!isOver)
          pushes.push(
            await new Promise(done => {
              const one = spawn('git', ['push', remote, 'HEAD:refs/heads/main'], { cwd: w.repo, env: w.env })
              let said = ''
              for (const stream of [one.stdout, one.stderr]) stream.on('data', data => (said += data))
              one.on('close', code => done({ code, said }))
            }),
          )
      })()
      const unseen: InstallEnv['run'] = async (argv, ...rest) => (argv.includes('list') ? '' : ie().run(argv, ...rest))
      for (let round = 0; round < 8; round++) {
        assert.equal((await update(ref, ie({ run: unseen }))).state, 'failed')
        assert.equal(await versionNow(), OLD)
        assert.equal((await update(ref, ie())).state, 'updated')
        await setUpOlder()
      }
      isOver = true
      await pushing
      const closed = new Promise(done => child.on('close', done))
      child.stdin.write('over')
      await closed
      const seen = JSON.parse(printed.split('\n')[1]!) as Record<string, number>
      if (process.env.ACME_SHOW) console.log(lang, seen, pushes.length, [...new Set(pushes.map(one => `${one.code}: ${one.said.trim().split('\n')[0]}`))])
      assert.deepEqual(Object.keys(seen).sort(), [`project-pm-${OLD}`, `project-pm-${VERSION}`].sort(), JSON.stringify(seen))
      // The made-up program is not there to let one through: each was stopped at the check, and none reached the remote.
      assert.ok(pushes.length > 3)
      for (const { code, said } of pushes) assert.ok(code !== 0 && new RegExp(`project-pm-(${OLD}|${VERSION})\\.exe`).test(said), said)
      assert.equal(git(remote, 'for-each-ref').trim(), '')
    })

    // ── The hook while something else has to do with it (T-257) ──

    const isMarked = (file: string) => !(statSync(file).mode & 0o200)
    const names = () => readdirSync(join(w.repo, '.git', 'hooks')).filter(name => name.startsWith('pre-push') && !name.endsWith('.sample')).sort()
    /** A real push that stays in its hook, in the person's own check, until `end`. */
    const longPush = async () => {
      const remote = join(w.root, 'acme-remote.git')
      if (!existsSync(remote)) git(w.repo, 'init', '-q', '--bare', remote)
      const flag = join(w.root, 'in-hook')
      const child = spawn('git', ['push', remote, 'HEAD:refs/heads/main'], { cwd: w.repo, env: w.env })
      let said = ''
      for (const stream of [child.stdout, child.stderr]) stream.on('data', data => (said += data))
      const over = new Promise<string>(done => child.on('close', code => done(`${code} ${said}`)))
      while (!existsSync(flag)) await new Promise(next => setTimeout(next, 20))

      return { child, remote, end: async () => (unlinkSync(flag), over) }
    }
    /** The person's own hook, there before init: it says that it began, and goes on until told. */
    const ownHook = () => writeFileSync(hook(), `#!/bin/sh\ntouch "${join(w.root, 'in-hook').replaceAll('\\', '/')}"\nwhile [ -e "${join(w.root, 'in-hook').replaceAll('\\', '/')}" ]; do sleep 0.1; done\n`, { mode: 0o755 })

    for (const isReadOnly of [false, true]) {
      test(`a push that stays in its hook holds no update up: it ends as it began, and the next one meets the new check${isReadOnly ? ', read-only' : ''}`, { timeout: 120_000 }, async () => {
        ownHook()
        await setUpOlder()
        if (isReadOnly) chmodSync(hook(), 0o555)
        const push = await longPush()
        const out = await update(ref, ie())
        const isStillRunning = push.child.exitCode === null
        const first = await push.end()
        assert.ok(isStillRunning)
        assert.equal(out.state, 'updated', JSON.stringify(out))
        assert.ok(first.includes(`project-pm-${OLD}.exe`) && !first.startsWith('0'), first)
        const next = await longPush()
        const second = await next.end()
        assert.ok(second.includes(`project-pm-${VERSION}.exe`) && !second.startsWith('0'), second)
        assert.equal(git(push.remote, 'for-each-ref').trim(), '')
        assert.deepEqual([names(), isMarked(hook())], [['pre-push', 'pre-push.local'], isReadOnly])
      })
    }

    test('a read-only hook is updated, and put back, and is read-only after either; so is a person\'s own, moved aside', async () => {
      writeFileSync(hook(), '#!/bin/sh\nexit 0\n', { mode: 0o755 })
      chmodSync(hook(), 0o555)
      await setUpOlder()
      assert.ok(isMarked(`${hook()}.local`))
      chmodSync(hook(), 0o555)
      const was = readFileSync(hook(), 'utf8')
      const unseen: InstallEnv['run'] = async (argv, ...rest) => (argv.includes('list') ? '' : ie().run(argv, ...rest))
      assert.equal((await update(ref, ie({ run: unseen }))).state, 'failed')
      assert.deepEqual([readFileSync(hook(), 'utf8'), isMarked(hook())], [was, true])
      const out = await update(ref, ie())
      assert.equal(out.state, 'updated', JSON.stringify(out))
      assert.ok(readFileSync(hook(), 'utf8').includes(`project-pm-${VERSION}.exe`))
      assert.deepEqual([names(), isMarked(hook()), isMarked(`${hook()}.local`)], [['pre-push', 'pre-push.local'], true, true])
    })

    /** Another program opens the hook and lets nobody else change it, as a virus scanner may: until `end`. */
    const holder = async () => {
      const child = spawn('powershell', ['-NoProfile', '-Command', `$f=[IO.File]::Open('${hook()}','Open','Read','Read'); 'held'; [Console]::In.ReadLine()`], { stdio: ['pipe', 'pipe', 'inherit'], env: shellEnv(w.root) })
      await new Promise(next => child.stdout.once('data', next))

      return async () => {
        const over = new Promise(done => child.on('close', done))
        child.stdin.end('over\n')
        await over
      }
    }

    test('a hook that cannot be replaced while it is in use is later, not a failure: known before anything is changed, or put back', { skip: process.platform !== 'win32', timeout: 120_000 }, async () => {
      await setUpOlder()
      const before = snapshot(w)
      const ran: string[] = []
      const run: InstallEnv['run'] = async (argv, ...rest) => (ran.push(argv.join(' ')), ie().run(argv, ...rest))
      const later = { state: 'busy', from: OLD, version: VERSION, lines: [ct('update.hookHeld')], notes: [ct('update.hookHeldHow')], isLocked: true }
      let end = await holder()
      const atOnce = await update(ref, ie({ run }))
      await end()
      assert.deepEqual(atOnce, later)
      assert.ok(!ran.some(line => / mcp (add|remove) /.test(line)), ran.join('\n'))
      assert.deepEqual(snapshot(w), before)
      // It begins once the run is at work.
      let isHeld = false
      const inTheMiddle: InstallEnv['run'] = async (argv, ...rest) => {
        if (argv.includes('add') && !isHeld) {
          isHeld = true
          end = await holder()
        }

        return ie().run(argv, ...rest)
      }
      const out = await update(ref, ie({ run: inTheMiddle }))
      await end()
      assert.ok(isHeld)
      assert.deepEqual(out, later)
      assert.deepEqual([await versionNow(), names(), readFileSync(hook(), 'utf8').includes(OLD)], [OLD, ['pre-push'], true])
      assert.equal((await update(ref, ie())).state, 'updated')
    })

    /** A program that opens the hook, or its second name, as it is told, and lets others do no more with it than `share` says; for `ms`, or until `free`. */
    const gate = async () => {
      const script = `while ($l = [Console]::In.ReadLine()) { $p = $l.Split('|'); if ($p[0] -eq 'free') { if ($f) { $f.Close() }; $f = $null } else { $f = [IO.File]::Open($p[0], 'Open', 'Read', $p[1]) }; 'done'; if ($p[2]) { Start-Sleep -Milliseconds $p[2]; $f.Close(); $f = $null } }`
      const child = spawn('powershell', ['-NoProfile', '-Command', script], { stdio: ['pipe', 'pipe', 'inherit'], env: shellEnv(w.root) })
      const ask = (line: string) => new Promise(next => (child.stdout.once('data', next), child.stdin.write(`${line}\n`)))

      return { hold: (file: string, share: string, ms = '') => ask(`${file}|${share}|${ms}`), free: () => ask('free'), end: () => new Promise(done => (child.on('close', done), child.stdin.end())) }
    }
    /** An update where `at` is run right before the nth time the hook (or its second name) is read or copied; which of the two that was. */
    const atReading = async (nth: number, at: (file: string) => unknown, run?: InstallEnv['run']) => {
      let times = 0
      let name: string | null = null
      const restore = patchFs(fsp => {
        for (const op of ['readFile', 'copyFile'] as const) {
          const real = fsp[op] as unknown as (...args: unknown[]) => Promise<unknown>
          Object.assign(fsp, {
            [op]: async (...args: unknown[]) => {
              if (String(args[0]).startsWith(hook()) && ++times === nth) await at((name = String(args[0])))

              return real(...args)
            },
          })
        }
      })
      const out = await update(ref, ie(run ? { run } : {})).finally(restore)

      return { out, name: name as string | null }
    }
    /** Every file as `before` has it. */
    const putBack = (before: Record<string, string>) => Object.entries(before).forEach(([file, text]) => writeFileSync(file, text, 'latin1'))
    const later = () => ({ state: 'busy', from: OLD, version: VERSION, lines: [ct('update.hookHeld')], notes: [ct('update.hookHeldHow')], isLocked: true })
    const isAnother = (lines: string[]) => lines.some(line => line.includes(ct('init.otherHook')) || line.includes(ct('init.hookAppeared', { file: hook() })))

    for (const share of [lang === 'en' ? 'None' : 'Delete'])
      test(`a hook that another program lets nobody read is later too, whenever that begins (${share})`, { skip: process.platform !== 'win32', timeout: 300_000 }, async () => {
        await setUpOlder()
        const before = snapshot(w)
        const other = await gate()
        try {
          for (let nth = 1; ; nth++) {
            const { out, name } = await atReading(nth, file => other.hold(file, share, file === hook() ? '' : '1500'))
            await other.free()
            // The old one is in nobody's way once the new one has its place.
            if (name !== hook()) {
              assert.equal(out.state, 'updated', `${nth} ${JSON.stringify(out)}`)
              putBack(before)
            } else assert.deepEqual(out, later(), String(nth))
            if (!name) {
              assert.ok(nth > 9, String(nth))
              break
            }
            assert.deepEqual([snapshot(w), names()], [before, ['pre-push']], String(nth))
          }
        } finally {
          await other.end()
        }
      })

    test('one that lets nobody read it for a moment only is waited for, and the update goes on', { skip: process.platform !== 'win32', timeout: 300_000 }, async () => {
      await setUpOlder()
      const before = snapshot(w)
      const other = await gate()
      try {
        for (let nth = 1, isReached = true; isReached; nth++) {
          putBack(before)
          const one = await atReading(nth, file => other.hold(file, 'None', '150'))
          isReached = !!one.name
          assert.equal(one.out.state, 'updated', `${nth} ${JSON.stringify(one.out)}`)
          assert.ok(readFileSync(hook(), 'utf8').includes(`project-pm-${VERSION}.exe`))
          assert.deepEqual(names(), ['pre-push'])
        }
      } finally {
        await other.end()
      }
    })

    test('a hook this account may not read is a failure whenever that begins, never another hook, and is not written over', { skip: process.getuid?.() === 0, timeout: 300_000 }, async () => {
      await setUpOlder()
      const before = snapshot(w)
      const isWindows = process.platform === 'win32'
      for (let nth = 1; ; nth++) {
        const { out, name } = await atReading(nth, file => (isWindows ? spawnSync('icacls', [file, '/deny', `${process.env.USERNAME}:(RD)`], { stdio: 'ignore' }) : chmodSync(file, 0)))
        if (isWindows) spawnSync('icacls', [hook(), '/reset'], { stdio: 'ignore' })
        else chmodSync(hook(), 0o755)
        assert.equal(out.state, name === hook() ? 'failed' : 'updated', `${nth} ${JSON.stringify(out)}`)
        assert.ok(!isAnother(out.lines), out.lines.join('\n'))
        if (name !== hook()) putBack(before)
        assert.deepEqual([snapshot(w), names()], [before, ['pre-push']], String(nth))
        if (!name) break
      }
    })

    test('a new hook that nobody may read as a failed update is put back is named as not put back, not as another one', { skip: process.platform !== 'win32', timeout: 120_000 }, async () => {
      await setUpOlder()
      const other = await gate()
      try {
        const unseen: InstallEnv['run'] = async (argv, ...rest) => (argv.includes('list') ? (await other.hold(hook(), 'None'), '') : ie().run(argv, ...rest))
        const out = await update(ref, ie({ run: unseen }))
        await other.free()
        assert.equal(out.state, 'failed', JSON.stringify(out))
        assert.ok(out.lines.at(-1)!.includes(`• ${hook()}`) && !isAnother(out.lines), out.lines.join('\n'))
      } finally {
        await other.end()
      }
    })

    test('a read-only hook whose mark this account may not take away is a failure in plain words, and as it was', { skip: process.platform !== 'win32' }, async () => {
      await setUpOlder()
      chmodSync(hook(), 0o555)
      spawnSync('icacls', [hook(), '/deny', `${process.env.USERNAME}:(WA)`], { stdio: 'ignore' })
      try {
        assert.deepEqual(await holds('failed'), [ct('init.hookRights', { file: hook() }), ct('init.rolledBack')])
        assert.deepEqual([names(), isMarked(hook())], [['pre-push'], true])
      } finally {
        spawnSync('icacls', [hook(), '/reset'], { stdio: 'ignore' })
      }
    })

    test('a read-only hook that is held shut as it is to be replaced is read-only after it', { skip: process.platform !== 'win32', timeout: 120_000 }, async () => {
      await setUpOlder()
      chmodSync(hook(), 0o555)
      const other = await gate()
      const restore = patchFs(fsp => {
        const chmod = fsp.chmod as unknown as (...args: unknown[]) => Promise<unknown>
        let isHeld = false
        Object.assign(fsp, { chmod: async (...args: unknown[]) => (await chmod(...args), args[0] === hook() && !isHeld && ((isHeld = true), await other.hold(hook(), 'None'))) })
      })
      try {
        assert.deepEqual(await update(ref, ie()).finally(restore), later())
        await other.free()
        assert.deepEqual([names(), isMarked(hook())], [['pre-push'], true])
      } finally {
        await other.end()
      }
    })

    test('a hook this account may not change is a failure, said in plain words', { skip: process.getuid?.() === 0 }, async () => {
      await setUpOlder()
      const dir = join(w.repo, '.git', 'hooks')
      const deny = (what: string[]) => spawnSync('icacls', what, { stdio: 'ignore' })
      if (process.platform === 'win32') {
        deny([hook(), '/deny', `${process.env.USERNAME}:(DE)`])
        deny([dir, '/deny', `${process.env.USERNAME}:(DC)`])
      } else chmodSync(dir, 0o555)
      try {
        const lines = await holds('failed')
        // Found out at the change itself, where it is not looked ahead (macOS, Linux), its name stands before the reason.
        assert.ok(process.platform === 'win32' ? lines[0] === ct('init.hookRights', { file: hook() }) : lines[0]!.endsWith(`: ${ct('init.hookRights', { file: hook() })}`), lines[0])
        assert.deepEqual(lines.slice(1), [ct('init.rolledBack')])
      } finally {
        if (process.platform === 'win32') deny([dir, '/reset', '/t'])
        else chmodSync(dir, 0o755)
      }
    })

    test('a hook deleted as it is to be replaced is not said to be another one, and is there again after it', async () => {
      await setUpOlder()
      const was = readFileSync(hook(), 'utf8')
      let times = 0
      const restore = patchFs(fsp => {
        const rename = fsp.rename as unknown as (...args: unknown[]) => Promise<unknown>
        Object.assign(fsp, {
          rename: async (from: string, to: string) => {
            // The first puts the text it has in its place, before anything is changed.
            if (to === hook() && from !== to && ++times === (process.platform === 'win32' ? 2 : 1)) {
              unlinkSync(hook())
              throw Object.assign(new Error('EPERM: operation not permitted'), { code: 'EPERM' })
            }

            return rename(from, to)
          },
        })
      })
      const out = await update(ref, ie()).finally(restore)
      assert.equal(out.state, 'failed')
      assert.ok(out.lines[0]!.includes(ct('init.hookGone', { file: hook() })) && !out.lines.join().includes(ct('init.otherHook')), out.lines.join('\n'))
      assert.deepEqual([readFileSync(hook(), 'utf8'), names()], [was, ['pre-push']])
      assert.equal((await update(ref, ie())).state, 'updated')
    })

    test('a session record that cannot be read is not taken for an idle project', async () => {
      await setUpOlder()
      actor({ state: 'idle' })
      writeFileSync(paths(w.env).actor('claude-code:acme1'), '{"id":"claude-c')
      const [line] = await holds('busy')
      assert.match(line!, lang === 'en' ? /^A session's record cannot be read \(.+\), so there is no telling whether anyone is at work$/ : /^有一份 Session 紀錄讀不到（.+），看不出有沒有人在工作$/)
    })

    test('nor is one that names no session: whose it is, and what runs in it, cannot be told', async () => {
      await setUpOlder()
      actor({ state: 'idle' })
      const file = paths(w.env).actor('claude-code:acme1')
      for (const text of ['{}', '{"state":"running"}']) {
        writeFileSync(file, text)
        assert.deepEqual(await holds('busy'), [ct('update.unsure', { reason: file })])
      }
      unlinkSync(file)
      assert.equal((await update(ref, ie())).state, 'updated')
    })

    // ── Only what was agreed to ──

    test('a kind of setting the record does not show as agreed to is asked about, each by name', async () => {
      await setUpOlder()
      const log = await readLog(w.env)
      const kinds = [
        ['mcp', 'claude mcp add'],
        ['hooks', settingsFile()],
        ['text', claudeMd()],
        ['whole', skill()],
        ['prepush', hook()],
        ['alias', 'pm'],
      ] as const
      for (const [kind, named] of kinds) {
        await writeLog(w.env, { ...log, entries: log.entries.filter(e => e.kind !== kind) })
        // A server or an alias without its record is another's to init, which leaves it alone: not there, it would be added.
        if (kind === 'alias') git(w.repo, 'config', '--unset', 'alias.pm')
        if (kind === 'mcp') await fakeClaude(w.home)(['claude', 'mcp', 'remove', 'project-pm'], w.repo)
        const lines = await holds('ask')
        assert.equal(lines.length, 1, `${kind}: ${lines.join('\n')}`)
        assert.ok(lines[0]!.includes(named) && lines[0]!.includes(ct('update.askNew')), lines[0])
        if (kind === 'mcp') await fakeClaude(w.home)(['claude', 'mcp', 'add', 'project-pm', '--', program(OLD), 'mcp'], w.repo)
      }
      git(w.repo, 'config', 'alias.pm', `!"${program(OLD).replace(/\\/g, '/')}"`)
      // The single program would be new to a setup that ran on Node.
      const exe = join(w.root, 'new.exe')
      writeFileSync(exe, 'MZ acme')
      await writeLog(w.env, log)
      assert.ok((await holds('ask', { exe })).some(line => line.includes(ct('update.askNew'))))
    })

    test('a setting someone took out is not put back without asking', async () => {
      await setUpOlder()
      const kept = { settings: readFileSync(settingsFile(), 'utf8'), claude: readFileSync(claudeMd(), 'utf8'), hook: readFileSync(hook(), 'utf8'), skill: readFileSync(skill(), 'utf8') }
      const asked = async (named: string, why: string) => {
        const lines = await holds('ask')
        assert.equal(lines.length, 1, lines.join('\n'))
        assert.ok(lines[0]!.includes(named) && lines[0]!.includes(why), lines[0])
      }
      writeFileSync(claudeMd(), '# Acme Shop\n')
      await asked(claudeMd(), ct('update.askGone'))
      writeFileSync(claudeMd(), kept.claude)
      unlinkSync(hook())
      await asked(hook(), ct('update.askGone'))
      writeFileSync(hook(), kept.hook, { mode: 0o755 })
      unlinkSync(skill())
      await asked(skill(), ct('update.askGone'))
      writeFileSync(skill(), kept.skill)
      const settings = JSON.parse(kept.settings)
      delete settings.hooks.PreToolUse
      writeFileSync(settingsFile(), JSON.stringify(settings))
      await asked(settingsFile(), ct('update.askEvents', { events: 'PreToolUse' }))
      writeFileSync(settingsFile(), kept.settings)
      git(w.repo, 'config', '--unset', 'alias.pm')
      await asked('pm', ct('update.askGone'))
      git(w.repo, 'config', 'alias.pm', `!${program(OLD).replace(/\\/g, '/')}`)
      await asked('pm', ct('update.askEdited'))
    })

    test('a section someone rewrote is not written over without asking', async () => {
      await setUpOlder()
      writeFileSync(claudeMd(), readFileSync(claudeMd(), 'utf8').replace(END, `- Acme: ask before a release\n${END}`))
      const lines = await holds('ask')
      assert.ok(lines.length === 1 && lines[0]!.includes(ct('update.askEdited')), lines.join('\n'))
      // Only its line ends changed (git's autocrlf): it is the same section.
      writeFileSync(claudeMd(), readFileSync(claudeMd(), 'utf8').replace('- Acme: ask before a release\n', '').replace(/\n/g, '\r\n'))
      assert.equal((await update(ref, ie())).state, 'updated')
      assert.equal(readFileSync(claudeMd(), 'utf8').split(START).length, 2)
    })

    test('where Claude Code cannot be found, the update that would leave its server on the older version is asked about, not made', async () => {
      await setUpOlder()
      const lines = await holds('ask', { run: fakeClaude(w.home, hostWith(), { installed: false }) })
      assert.ok(lines.some(line => line.includes(ct('update.askLeft'))), lines.join('\n'))
    })

    test('old items without the time they were closed are the person\'s records: filling them in is asked about', async () => {
      await setUpOlder()
      const ledger = [{ id: 1, text: 'Retire v1 coupons', owner: null, status: 'done', note: '', createdAt: 1000, updatedAt: 5000 }]
      mkdirSync(join(paths(w.env).home, 'projects'), { recursive: true })
      writeFileSync(paths(w.env).project(ref), JSON.stringify({ key: ref.key, name: ref.name, path: ref.path, pmId: null, isDismissed: false, nextId: 2, ledger }))
      assert.equal((await holds('ask')).length, 1)
    })

    // ── What a person changed in the MCP entry or in our hooks (acceptance of T-125) ──

    const claudeJson = () => join(w.home, '.claude.json')
    type Entry = Record<string, unknown>
    const entryNow = (): Entry => JSON.parse(readFileSync(claudeJson(), 'utf8')).mcpServers['project-pm']
    const setEntry = (change: (entry: Entry) => Entry) => {
      const all = JSON.parse(readFileSync(claudeJson(), 'utf8'))
      all.mcpServers['project-pm'] = change(all.mcpServers['project-pm'])
      writeFileSync(claudeJson(), `${JSON.stringify(all, null, 2)}\n`)
    }
    type Group = { matcher?: string; hooks: Entry[] } & Entry
    /** Changes our group of `event`, as a person would in the file. */
    const setHook = (event: string, change: (group: Group) => Group) => {
      const settings = JSON.parse(readFileSync(settingsFile(), 'utf8')) as { hooks: Record<string, Group[]> }
      settings.hooks[event] = settings.hooks[event]!.map(group => (group.hooks.some(hook => String(hook.command).includes('hook claude-code')) ? change(group) : group))
      writeFileSync(settingsFile(), JSON.stringify(settings, null, 4))
    }
    const inHook = (more: (hook: Entry) => Entry) => (group: Group) => ({ ...group, hooks: group.hooks.map(hook => ({ ...hook, ...more(hook) })) })
    /** Each change of a person's, and how the question names it. */
    const EDITS: [string, () => void, string][] = [
      ['an extra argument and env on the MCP server', () => setEntry(entry => ({ ...entry, args: ['mcp', '--acme'], env: { ACME_KEEP: 'a value of mine' } })), 'args, env ACME_KEEP'],
      ['the MCP server pointed at another program', () => setEntry(() => ({ type: 'stdio', command: 'acme-wrapper', args: ['mcp'], env: {} })), 'command'],
      ['the MCP server made one that is asked over the network', () => setEntry(() => ({ type: 'http', url: 'http://127.0.0.1:9/acme' })), 'type, command, args, url'],
      ['a timeout and an env prefix on the Stop hook', () => setHook('Stop', inHook(hook => ({ command: `ACME_KEEP=1 ${String(hook.command)}`, timeout: 120 }))), 'Stop: command, timeout'],
      ['the PreToolUse matcher narrowed', () => setHook('PreToolUse', group => ({ ...group, matcher: 'Write' })), 'PreToolUse: matcher'],
    ]
    for (const [what, edit, named] of EDITS) {
      test(`${what}: it is asked about by name, its values are not said, and nothing is changed`, async () => {
        await setUpOlder()
        edit()
        const lines = await holds('ask')
        assert.equal(lines.length, 1, lines.join('\n'))
        assert.ok(lines[0]!.includes(ct('update.askChanged', { what: named })), lines[0])
        assert.ok(!lines[0]!.includes('a value of mine'), lines[0])
      })
    }

    test('our hook that a person put on another event too would go: that is asked about', async () => {
      await setUpOlder()
      const settings = JSON.parse(readFileSync(settingsFile(), 'utf8'))
      settings.hooks.SubagentStop = [settings.hooks.Stop.at(-1)]
      writeFileSync(settingsFile(), JSON.stringify(settings))
      const lines = await holds('ask')
      assert.ok(lines.length === 1 && lines[0]!.includes(ct('update.askChanged', { what: 'SubagentStop: command' })), lines.join('\n'))
    })

    test('a hook taken out and another changed are both named', async () => {
      await setUpOlder()
      setHook('Stop', inHook(() => ({ timeout: 120 })))
      const settings = JSON.parse(readFileSync(settingsFile(), 'utf8'))
      delete settings.hooks.PreToolUse
      writeFileSync(settingsFile(), JSON.stringify(settings))
      const lines = await holds('ask')
      assert.ok(lines[0]!.includes(ct('update.askEvents', { events: 'PreToolUse' })) && lines[0]!.includes(ct('update.askChanged', { what: 'Stop: timeout' })), lines.join('\n'))
    })

    test('where Claude Code has the server and its file does not show what is set in it, it is asked about', async () => {
      await setUpOlder()
      const real = fakeClaude(w.home, hostWith())
      const run: InstallEnv['run'] = async (argv, cwd, ms) => (argv[0] === 'claude' && argv[2] === 'get' ? 'project-pm:\n  Scope: User config' : real(argv, cwd, ms))
      const kept = readFileSync(claudeJson(), 'utf8')
      writeFileSync(claudeJson(), '{}\n')
      const lines = await holds('ask', { run })
      assert.ok(lines.length === 1 && lines[0]!.includes(ct('update.askUnread', { reason: ct('install.mcpUnseen', { file: claudeJson() }) })), lines.join('\n'))
      writeFileSync(claudeJson(), kept.slice(0, -9))
      assert.ok((await holds('ask', { run }))[0]!.includes(claudeJson()))
    })

    test('a hook of the person\'s own beside ours, in a group of ours too, is no change of ours: nothing is asked, and it stays', async () => {
      await setUpOlder()
      setHook('PreToolUse', group => ({ ...group, hooks: [...group.hooks, { type: 'command', command: 'acme-lint', timeout: 5 }] }))
      assert.equal((await update(ref, ie())).state, 'updated')
      const { hooks } = JSON.parse(readFileSync(settingsFile(), 'utf8')) as { hooks: Record<string, Group[]> }
      assert.deepEqual(hooks.PreToolUse!.map(group => group.hooks.map(hook => (hook.command === 'acme-lint' ? hook.timeout : 'ours'))), [[5], ['ours']])
    })

    /**
     * The settings as every published version from v1.0.0 to v1.7.3 has written them, word for word and not by today's
     * code: withHooks, shCommand, mcpLauncher, HOOK_EVENTS and the `claude mcp add` line are the same in all of them.
     */
    const asPublished = (sh: string, mcp: { command: string; args: string[] }, isInFull: boolean) => {
      const settings = JSON.parse(readFileSync(settingsFile(), 'utf8'))
      const ours = (event: string, matcher: string) => ({ matcher, hooks: [{ type: 'command', command: `${sh} hook claude-code ${event}` }] })
      settings.hooks = {
        Stop: [{ matcher: '', hooks: [{ type: 'command', command: 'acme-notify' }] }, ours('Stop', '')],
        UserPromptSubmit: [ours('UserPromptSubmit', '')],
        PreToolUse: [ours('PreToolUse', 'Edit|MultiEdit|Write|NotebookEdit')],
        PostToolUse: [ours('PostToolUse', 'TodoWrite|TaskCreate|TaskUpdate|Bash|PowerShell|Edit|MultiEdit|Write|NotebookEdit')],
      }
      writeFileSync(settingsFile(), `${JSON.stringify(settings, null, 2)}\n`)
      setEntry(() => (isInFull ? { type: 'stdio', ...mcp, env: {} } : mcp))
    }
    const launches: [string, string[], string, { command: string; args: string[] }][] = [
      ['the single program', ['C:\\Acme Tools\\project-pm-1.2.0.exe'], '"C:/Acme Tools/project-pm-1.2.0.exe"', { command: 'C:\\Acme Tools\\project-pm-1.2.0.exe', args: ['mcp'] }],
      ['the program on macOS and Linux', ['/home/acme/.project-pm/bin/project-pm-1.6.5'], '/home/acme/.project-pm/bin/project-pm-1.6.5', { command: '/home/acme/.project-pm/bin/project-pm-1.6.5', args: ['mcp'] }],
      ['the bundle on Node', ['C:\\Program Files\\nodejs\\node.exe', 'C:\\Acme\\dist\\project-pm-1.7.2.cjs'], '"C:/Program Files/nodejs/node.exe" C:/Acme/dist/project-pm-1.7.2.cjs', { command: 'C:\\Program Files\\nodejs\\node.exe', args: ['C:\\Acme\\dist\\project-pm-1.7.2.cjs', 'mcp'] }],
    ]
    for (const [what, self, sh, mcp] of launches) {
      test(`the settings older versions wrote, for ${what}, are not taken for changed`, async () => {
        for (const isInFull of [true, false]) {
          assert.deepEqual((await init(ref, ie({ self }), { yes: true, ci: false }, () => undefined)).failed, [])
          asPublished(sh, mcp, isInFull)
          const out = await update(ref, ie())
          assert.deepEqual([out.state, out.lines], ['updated', []], JSON.stringify(out))
          const settings = readFileSync(settingsFile(), 'utf8')
          assert.ok(settings.includes('acme-notify') && !settings.includes(sh) && entryNow().command === program(VERSION), settings)
        }
      })
    }

    // ── A failed one, and several at once ──

    test('one that fails puts back what a person had set, and only then says that all was put back', async () => {
      await setUpOlder()
      const real = fakeClaude(w.home, hostWith())
      const run: InstallEnv['run'] = async (argv, cwd, ms) => (argv[0] === 'claude' && argv[2] === 'list' ? '' : real(argv, cwd, ms))
      // 更新 pressed: it may write over them, but one that fails leaves them as they were.
      for (const env of [{ ACME_KEEP: '1 2=x', ACME_B: '' }, {}]) {
        setEntry(entry => ({ type: 'stdio', command: entry.command, args: ['mcp', '--acme'], env }))
        setHook('Stop', inHook(hook => ({ command: String(hook.command).replace(/^(ACME_KEEP=1 )?/, 'ACME_KEEP=1 '), timeout: 120 })))
        const [entry, settings] = [entryNow(), readFileSync(settingsFile(), 'utf8')]
        const out = await init(ref, ie({ run }), { yes: true, ci: false }, () => undefined)
        assert.deepEqual(out.failed, [ct('init.mcpNotListed'), ct('init.rolledBack')])
        assert.deepEqual({ type: 'stdio', env: {}, ...entryNow() }, entry)
        assert.equal(readFileSync(settingsFile(), 'utf8'), settings)
      }
      // What `claude mcp add` cannot say goes back whole too, and so does its not being there.
      setEntry(entry => ({ ...entry, timeout: 9000 }))
      const entry = entryNow()
      assert.equal((await init(ref, ie({ run }), { yes: true, ci: false }, () => undefined)).failed.at(-1), ct('init.rolledBack'))
      assert.deepEqual(entryNow(), entry)
      await real(['claude', 'mcp', 'remove', '--scope', 'user', 'project-pm'], w.repo)
      assert.equal((await init(ref, ie({ run }), { yes: true, ci: false }, () => undefined)).failed.at(-1), ct('init.rolledBack'))
      assert.ok(!readFileSync(claudeJson(), 'utf8').includes('project-pm'))
    })

    test('one that fails and cannot put back all a person had set says so, and where that is', async () => {
      await setUpOlder()
      const real = fakeClaude(w.home, hostWith())
      const run: InstallEnv['run'] = async (argv, cwd, ms) => (argv[0] === 'claude' && argv[2] === 'list' ? '' : real(argv, cwd, ms))
      // Claude Code drops what it does not know.
      setEntry(entry => ({ ...entry, env: { ACME_KEEP: 'a value of mine' }, acmeNote: 'mine' }))
      const entry = entryNow()
      const out = await init(ref, ie({ run }), { yes: true, ci: false }, () => undefined)
      const last = out.failed.at(-1)!
      assert.ok(!out.failed.includes(ct('init.rolledBack')) && last.includes(ct('init.mcpNotBack')) && !last.includes('a value of mine'), last)
      const copy = new RegExp(lang === 'en' ? 'held before is in (.+): put that at' : '原本的內容在 (.+)，請把它放回').exec(last)![1]!
      assert.ok(last.includes(ct('init.howMcp', { copy, file: claudeJson() })), last)
      assert.deepEqual(JSON.parse(readFileSync(copy, 'utf8')), entry)
      // What it held was not to be read at all: the older program is started again, and that is not called all of it.
      writeFileSync(claudeJson(), '{}\n')
      const unseen: InstallEnv['run'] = async (argv, cwd, ms) => (argv[0] === 'claude' && argv[2] === 'get' ? 'project-pm:\n  Scope: User config' : run(argv, cwd, ms))
      const again = await init(ref, ie({ run: unseen }), { yes: true, ci: false }, () => undefined)
      assert.ok(again.failed.at(-1)!.includes(ct('init.howMcpUnread', { command: `"${program(OLD).replace(/\\/g, '/')}" mcp` })), again.failed.at(-1))
      assert.equal(entryNow().command, program(OLD))
    })

    // ── What the second acceptance found (T-125) ──

    const inPrePush = (change: (line: string) => string) => writeFileSync(hook(), readFileSync(hook(), 'utf8').replace(/^.* check pre-push .*$/m, change))
    const checkAsked = () => ct('update.askChanged', { what: ct('update.checkLine') })
    for (const [what, change] of [
      ['a prefix', (line: string) => line.replace('| ', '| ACME_HOME=/acme/data timeout 60 ')],
      ['an argument', (line: string) => line.replace(' check pre-push', ' --acme check pre-push')],
      ['another program', (line: string) => line.replace(/\| .* check/, '| acme-wrap check')],
    ] as const) {
      test(`the check line of our pre-push with ${what} of the person's: it is asked about, and nothing is changed`, async () => {
        await setUpOlder()
        inPrePush(change)
        const lines = await holds('ask')
        assert.equal(lines.length, 1, lines.join('\n'))
        assert.ok(lines[0]!.includes(checkAsked()), lines[0])
      })
    }

    test('what a person wrote after the check line, or on other lines, stays, so nothing is asked', async () => {
      await setUpOlder()
      inPrePush(line => `acme-before\n${line} --acme-after`)
      writeFileSync(hook(), readFileSync(hook(), 'utf8').replace(/\n/g, '\r\n'))
      const out = await update(ref, ie())
      assert.equal(out.state, 'updated', JSON.stringify(out))
      const text = readFileSync(hook(), 'utf8')
      assert.ok(text.includes(`project-pm-${VERSION}.exe" check pre-push "$@" --acme-after`) && text.includes('acme-before'), text)
    })

    test('in a hook manager\'s folder (core.hooksPath), beside its own hook, it is the same: asked only where the line was changed', async () => {
      const managed = join(w.repo, '.husky')
      mkdirSync(managed)
      writeFileSync(join(managed, 'pre-push'), '#!/bin/sh\nacme-tests\n')
      git(w.repo, 'config', 'core.hooksPath', '.husky')
      await setUpOlder()
      const file = join(managed, 'pre-push')
      const was = readFileSync(file, 'utf8')
      assert.ok(was.includes(`project-pm-${OLD}.exe`) && readFileSync(`${file}.local`, 'utf8').includes('acme-tests'))
      writeFileSync(file, was.replace(/\| (.* check pre-push)/, '| timeout 60 $1'))
      const lines = await holds('ask')
      assert.ok(lines.length === 1 && lines[0]!.includes(checkAsked()), lines.join('\n'))
      writeFileSync(file, was)
      assert.equal((await update(ref, ie())).state, 'updated')
      assert.ok(readFileSync(file, 'utf8').includes(`project-pm-${VERSION}.exe`))
    })

    for (const [name, file] of [['settings.json', () => settingsFile()], ['.claude.json', () => claudeJson()]] as const) {
      test(`why ${name} is no JSON is said without a word of what is in it`, async () => {
        await setUpOlder()
        const real = fakeClaude(w.home, hostWith())
        const run: InstallEnv['run'] = async (argv, cwd, ms) => (argv[0] === 'claude' && argv[1] === 'mcp' ? null : real(argv, cwd, ms))
        const said = async () => (await holds(name === 'settings.json' ? 'failed' : 'ask', { run })).join('\n')
        writeFileSync(file(), '{ "env": { "ACME_WORD": zebra-stripes } }')
        const lines = await said()
        assert.ok(lines.includes(file()) && lines.includes('not valid JSON') && !/zebr|ACME_WORD/.test(lines), lines)
        // Where it breaks is still said.
        writeFileSync(file(), '{ "env": {} "ACME_WORD": 1 }')
        assert.match(await said(), /Expected ',' or '}' after property value in JSON at position 12/)
      })
    }

    /** Claude Code that takes its whole time over `mcp get`, and is stopped. */
    const slowly = async <T>(what: (run: InstallEnv['run']) => Promise<T>): Promise<T> => {
      const real = fakeClaude(w.home, hostWith())
      const clock = Date.now
      try {
        return await what(async (argv, cwd, ms) => {
          if (argv[0] !== 'claude' || argv[2] !== 'get') return real(argv, cwd, ms)
          const at = Date.now() + (ms ?? 0)
          Date.now = () => at

          return null
        })
      } finally {
        Date.now = clock
      }
    }
    test('Claude Code that does not answer in time about the server is not taken for one without it', async () => {
      await setUpOlder()
      // Its file has the entry, as it was set up: there is nothing to ask.
      assert.equal((await slowly(run => update(ref, ie({ run })))).state, 'updated')
    })
    test('nor where its file does not show the entry: it is said that there was no answer', async () => {
      await setUpOlder()
      writeFileSync(claudeJson(), '{}\n')
      const lines = await slowly(run => holds('ask', { run }))
      assert.ok(lines.length === 1 && lines[0]!.includes(ct('update.askUnread', { reason: ct('install.mcpSlow', { seconds: 20 }) })), lines.join('\n'))
      // One that says there is none has none.
      assert.ok((await holds('ask'))[0]!.includes(ct('update.askGone')))
    })

    test('where the older version\'s server cannot be put back either, it is not said to start now', async () => {
      await setUpOlder()
      const real = fakeClaude(w.home, hostWith())
      writeFileSync(claudeJson(), '{}\n')
      const run: InstallEnv['run'] = async (argv, cwd, ms) => (argv[0] !== 'claude' || argv[1] !== 'mcp' ? real(argv, cwd, ms) : argv[2] === 'get' ? 'project-pm:\n  Scope: User config' : null)
      const last = (await init(ref, ie({ run }), { yes: true, ci: false }, () => undefined)).failed.at(-1)!
      const command = `"${program(OLD).replace(/\\/g, '/')}" mcp`
      assert.ok(last.includes(ct('init.howMcpUnset', { command })) && !last.includes(ct('init.howMcpUnread', { command })), last)
    })

    test('a session record that cannot be read is said with what to do about it', async () => {
      await setUpOlder()
      actor({ state: 'running', promptAt: Date.now(), lastSeenAt: Date.now() })
      for (const text of ['{ cut off', '{}']) {
        writeFileSync(paths(w.env).actor('claude-code:acme1'), text)
        const out = await update(ref, ie())
        assert.deepEqual([out.state, out.lines.length, out.notes], ['busy', 1, [ct('update.unsureHow')]])
      }
    })

    test('one that fails puts the section v1.0 kept in AGENTS.md back too, as the record that goes back has it', async () => {
      await setUpOlder()
      const agents = join(w.repo, 'AGENTS.md')
      const block = `${START}\n## Project PM\n\nReport to the PM.\n${END}`
      const text = `# Acme agents\nUse pnpm.\n\n${block}\n`
      writeFileSync(agents, text)
      const log = await readLog(w.env)
      await writeLog(w.env, { ...log, entries: [...log.entries, { kind: 'text', file: agents, block, at: 1, existed: true, after: text, sep: '\n', root: ref.path, project: ref.key }] })
      const real = fakeClaude(w.home, hostWith())
      const run: InstallEnv['run'] = async (argv, cwd, ms) => (argv[0] === 'claude' && argv[2] === 'list' ? '' : real(argv, cwd, ms))
      const out = await init(ref, ie({ run }), { yes: true, ci: false }, () => undefined)
      assert.equal(out.failed.at(-1), ct('init.rolledBack'))
      assert.equal(readFileSync(agents, 'utf8'), text)
      assert.deepEqual((await init(ref, ie(), { yes: true, ci: false }, () => undefined)).failed, [])
      assert.equal(readFileSync(agents, 'utf8'), '# Acme agents\nUse pnpm.\n')
    })

    test('one that fails is put back, says why, and the older version works on', async () => {
      await setUpOlder()
      const real = fakeClaude(w.home, hostWith())
      const run: InstallEnv['run'] = async (argv, cwd, ms) => (argv[0] === 'claude' && argv[2] === 'list' ? '' : real(argv, cwd, ms))
      assert.deepEqual(await holds('failed', { run }), [ct('init.mcpNotListed'), ct('init.rolledBack')])
      assert.ok(readFileSync(join(w.home, '.claude.json'), 'utf8').includes(`project-pm-${OLD}.exe`))
      // The cause gone, the next one goes through.
      assert.equal((await update(ref, ie())).state, 'updated')
    })

    test('a record that cannot be read stops it in words, never with a throw', async () => {
      await setUpOlder()
      writeFileSync(paths(w.env).installLog, '{"entries":[')
      const before = snapshot(w)
      const out = await update(ref, ie())
      assert.equal(out.state, 'failed')
      assert.ok(out.lines[0]!.includes(paths(w.env).installLog))
      assert.deepEqual(snapshot(w), before)
    })

    test('several processes at once: one applies it, the others find it done, and each setting is there once', { timeout: 120_000 }, async () => {
      await setUpOlder()
      const added = join(w.root, 'added.txt')
      const url = (file: string) => JSON.stringify(new URL(file, import.meta.url).href)
      const code = `
        import { appendFileSync } from 'node:fs'
        const { fakeClaude, hostWith } = await import(${url('./helpers.ts')})
        const { update } = await import(${url('../src/update.ts')})
        const { resolveProject } = await import(${url('../src/project.ts')})
        const real = fakeClaude(process.env.ACME_HOME, hostWith())
        const run = async (argv, cwd, ms) => {
          if (argv[0] === 'claude' && argv[2] === 'add') appendFileSync(${JSON.stringify(added)}, 'add\\n')
          return real(argv, cwd, ms)
        }
        const out = await update(await resolveProject(process.cwd()), { env: process.env, run, home: process.env.ACME_HOME, self: [${JSON.stringify(program(VERSION))}], exe: null, now: Date.now() })
        process.stdout.write(JSON.stringify(out))`
      const one = () =>
        new Promise<{ state: string; lines: string[] }>((resolve, reject) => {
          const child = spawn(process.execPath, ['--import', import.meta.resolve('tsx'), '--input-type=module', '-e', code], { cwd: w.repo, env: { ...w.env, ACME_HOME: w.home, PROJECT_PM_LANG: lang }, windowsHide: true })
          let out = ''
          let err = ''
          child.stdout.on('data', piece => (out += piece))
          child.stderr.on('data', piece => (err += piece))
          child.on('close', () => (out ? resolve(JSON.parse(out)) : reject(new Error(err))))
        })
      const outs = await Promise.all([one(), one(), one()])
      assert.equal(outs.filter(out => out.state === 'updated').length, 1, JSON.stringify(outs))
      // One that waited past its patience says busy, and asks again later: nothing was done twice either way.
      assert.ok(outs.every(out => ['updated', 'current', 'busy'].includes(out.state)), JSON.stringify(outs))
      assert.equal(readFileSync(added, 'utf8'), 'add\n')
      assert.equal(await versionNow(), VERSION)
      assert.equal(readFileSync(settingsFile(), 'utf8').split('hook claude-code Stop').length, 2)
      assert.ok(!existsSync(`${paths(w.env).installLog}.lock`))
    })

    test('an update already under way for longer than a lock lasts keeps its lock, and another says it is busy', { timeout: 60_000 }, async () => {
      await setUpOlder()
      let free: () => void = () => undefined
      const lock = `${paths(w.env).installLog}.lock`
      const held = underInstallLock(w.env, () => new Promise<void>(resolve => (free = resolve)))
      while (!existsSync(lock)) await new Promise(resolve => setTimeout(resolve, 5))
      // Kept fresh: made old, it is new again before anyone may take it for left behind.
      const old = new Date(Date.now() - STALE_LOCK_MS + 3000)
      utimesSync(lock, old, old)
      const out = await update(ref, ie())
      assert.deepEqual([out.state, out.lines], ['busy', [ct('install.busy')]])
      await assert.rejects(underInstallLock(w.env, async () => assert.fail('ran beside it')), BusyInstallError)
      free()
      await held
      assert.equal((await update(ref, ie())).state, 'updated')
    })

    // ── What the third acceptance found (T-125) ──

    const husky = () => join(w.repo, '.husky', 'pre-push')
    const [mine, managers] = ['#!/bin/sh\nacme-tests\n', '#!/bin/sh\nacme-lint\n']
    /** A project whose hooks folder a hook manager moved after an older core had set it up, with a hook of the person's in each. */
    const moveHooks = async () => {
      writeFileSync(hook(), mine, { mode: 0o755 })
      await setUpOlder()
      mkdirSync(join(w.repo, '.husky'))
      writeFileSync(husky(), managers, { mode: 0o755 })
      git(w.repo, 'config', 'core.hooksPath', '.husky')
    }
    const pushEntries = async () => (await readLog(w.env)).entries.filter(e => e.kind === 'prepush')

    for (const [what, pressed] of [['the person presses Update', VERSION], ['an older core set it up again there, as v1.7.3 did', '1.3.0']] as const) {
      test(`the hooks folder moved after the setup, and ${what}: it is no older for good, and uninstall takes our line out of both folders`, async () => {
        await moveHooks()
        const [old] = await pushEntries()
        // Nobody agreed to a hook there yet.
        const lines = await holds('ask')
        assert.ok(lines.length === 1 && lines[0]!.includes(husky()) && lines[0]!.includes(ct('update.askNew')), lines.join('\n'))
        assert.deepEqual((await init(ref, ie({ self: [program(pressed)] }), { yes: true, ci: false }, () => undefined)).failed, [])
        assert.equal(await versionNow(), pressed)
        if (pressed !== VERSION) assert.equal((await update(ref, ie())).state, 'updated')
        assert.equal(await versionNow(), VERSION)
        const before = snapshot(w)
        assert.equal((await update(ref, ie())).state, 'current')
        assert.deepEqual(snapshot(w), before)
        // The record of the folder left behind is as it was written: nothing of it is forgotten.
        assert.deepEqual((await pushEntries()).find(e => e.file === hook()), old)
        writeFileSync(hook(), `${readFileSync(hook(), 'utf8')}acme-added\n`)
        await uninstall(ref, ie(), { yes: true, hooksOnly: false }, () => undefined)
        const left = readFileSync(hook(), 'utf8')
        assert.ok(left.includes('acme-added') && !left.includes('project-pm'), left)
        assert.equal(readFileSync(`${hook()}.local`, 'utf8'), mine)
        assert.equal(readFileSync(husky(), 'utf8'), managers)
        assert.deepEqual((await readLog(w.env)).entries, [])
      })
    }

    test('back in the first hooks folder, whose hook an older core wrote, the next update takes it along and asks nothing', async () => {
      await moveHooks()
      assert.deepEqual((await init(ref, ie({ self: [program('1.3.0')] }), { yes: true, ci: false }, () => undefined)).failed, [])
      git(w.repo, 'config', '--unset', 'core.hooksPath')
      const out = await update(ref, ie())
      assert.deepEqual([out.state, out.lines, await versionNow()], ['updated', [], VERSION])
      assert.ok(readFileSync(hook(), 'utf8').includes(`project-pm-${VERSION}.exe`))
    })

    test('Claude Code\'s settings folder moved after the setup: the hooks left in the old one do not keep the project older', async () => {
      await setUpOlder()
      const moved = join(w.home, 'acme-claude')
      mkdirSync(moved)
      const there = { ...w.env, CLAUDE_CONFIG_DIR: moved }
      assert.deepEqual((await init(ref, ie({ env: there }), { yes: true, ci: false }, () => undefined)).failed, [])
      assert.equal(await versionNow(), VERSION)
    })

    test('beside a record that cannot be read, someone at work is not what it waits for: the record alone is said, and what to do', async () => {
      await setUpOlder()
      actor({ state: 'running', promptAt: Date.now(), lastSeenAt: Date.now() })
      writeFileSync(paths(w.env).actor('claude-code:acme2'), '{ cut off')
      const out = await update(ref, ie())
      assert.deepEqual([out.state, out.lines.length, out.notes], ['busy', 1, [ct('update.unsureHow')]], JSON.stringify(out))
    })

    test('whether a failed update put all back is told by what init says last, as the card reads it', () => {
      assert.ok(isAllPutBack(['Acme: why', ct('init.rolledBack')]))
      for (const failed of [[], ['Acme: why'], [ct('init.brokenLink', { reason: 'Acme' })], ['Acme: why', ct('init.rolledBackPartly', { left: ct('init.rolledBack') })]]) assert.ok(!isAllPutBack(failed), failed.join())
    })

    test('that the desktop mod is there is told by what init says of it, as the card leaves it out', () => {
      assert.ok(!isNews(ct('init.modOnCore')))
      for (const note of [ct('init.noClaude'), ct('init.modInstalled'), ct('init.hookChanged', { file: 'pre-push', line: '' }), ct('init.skillTaken', { file: 'SKILL.md' })]) assert.ok(isNews(note), note)
    })

    // ── A hooks folder several projects share, and what a press of Update writes over (T-137) ──

    describe('a git hooks folder that two projects share', () => {
      let other: ProjectRef
      const shared = () => join(w.root, 'acme-hooks')
      const sharedHook = () => join(shared(), 'pre-push')
      beforeEach(async () => {
        const blog = join(w.root, 'acme-blog')
        for (const dir of [shared(), blog]) mkdirSync(dir)
        git(blog, 'init', '-q')
        for (const repo of [w.repo, blog]) git(repo, 'config', 'core.hooksPath', shared())
        other = (await resolveProject(blog))!
        await setUpOlder()
        await setUpOlder(other)
        // The one set up last has the only record of that file.
        assert.deepEqual((await pushEntries()).map(e => [e.file, e.project]), [[sharedHook(), other.key]])
      })

      test('it was agreed to, whichever of them the record names: neither is asked about it', async () => {
        for (const at of [ref, other]) {
          const out = await update(at, ie())
          assert.deepEqual([out.state, out.lines], ['updated', []], JSON.stringify(out))
        }
        assert.ok(readFileSync(sharedHook(), 'utf8').includes(`project-pm-${VERSION}.exe`))
      })

      test('a check line someone changed there is asked about all the same, and so is one of a program no record names', async () => {
        const was = readFileSync(sharedHook(), 'utf8')
        for (const now of [was.replace(/\| (.* check pre-push)/, '| timeout 60 $1'), was.replaceAll(`project-pm-${OLD}.exe`, 'project-pm-1.1.0.exe')]) {
          assert.notEqual(now, was)
          writeFileSync(sharedHook(), now)
          const lines = await holds('ask')
          assert.ok(lines.length === 1 && lines[0]!.includes(sharedHook()) && lines[0]!.includes(checkAsked()), lines.join('\n'))
        }
      })

      test('one taken out of there is not put back without asking', async () => {
        unlinkSync(sharedHook())
        const lines = await holds('ask')
        assert.ok(lines.length === 1 && lines[0]!.includes(ct('update.askGone')), lines.join('\n'))
      })

      test('that another project agreed to its own hooks folder says nothing of this one\'s', async () => {
        const log = await readLog(w.env)
        const own = join(other.path, '.git', 'hooks', 'pre-push')
        await writeLog(w.env, { ...log, entries: log.entries.map(e => (e.kind === 'prepush' ? { ...e, file: own } : e)) })
        const lines = await holds('ask')
        assert.ok(lines.length === 1 && lines[0]!.includes(sharedHook()) && lines[0]!.includes(ct('update.askNew')), lines.join('\n'))
      })

      test('nor does its record speak for this project\'s other settings', async () => {
        const log = await readLog(w.env)
        await writeLog(w.env, { ...log, entries: log.entries.filter(e => !(e.kind === 'text' && e.project === ref.key)) })
        const lines = await holds('ask')
        assert.ok(lines.length === 1 && lines[0]!.includes(claudeMd()) && lines[0]!.includes(ct('update.askNew')), lines.join('\n'))
      })
    })

    /** The copies of the MCP entry in the core's backups folder. */
    const mcpCopies = () => {
      const folder = join(paths(w.env).home, 'backups')

      return existsSync(folder) ? readdirSync(folder, { recursive: true }).map(name => join(folder, String(name))).filter(file => file.endsWith('-project-pm-mcp.json')) : []
    }
    const SECRET = 'a value of mine'

    test('the MCP entry an update replaces is kept first, whole, where the other backups are; no word of its values is said or logged', async () => {
      await setUpOlder()
      setEntry(entry => ({ ...entry, args: ['mcp', '--acme-key', SECRET], env: { ACME_KEEP: SECRET } }))
      const entry = entryNow()
      const asked = await update(ref, ie())
      assert.equal(asked.state, 'ask')
      assert.ok(!JSON.stringify(asked).includes(SECRET), JSON.stringify(asked))
      // Only asked so far: nothing is replaced, so nothing is kept.
      assert.deepEqual(mcpCopies(), [])
      const said: string[] = []
      const now = Date.now()
      const out = await init(ref, ie({ now }), { yes: true, ci: false }, text => said.push(text))
      assert.deepEqual(out.failed, [])
      const [copy, ...more] = mcpCopies()
      assert.deepEqual(more, [])
      assert.ok(copy!.startsWith(join(paths(w.env).home, 'backups', String(now))), copy)
      assert.deepEqual(JSON.parse(readFileSync(copy!, 'utf8')), entry)
      if (process.platform !== 'win32') assert.deepEqual([statSync(copy!).mode & 0o777, statSync(join(copy!, '..')).mode & 0o777], [0o600, 0o700])
      assert.equal(entryNow().command, program(VERSION))
      assert.ok(!JSON.stringify([out, said]).includes(SECRET), JSON.stringify([out, said]))
      assert.ok(!readFileSync(paths(w.env).installLog, 'utf8').includes(SECRET))
      // As it is already: nothing is replaced.
      assert.deepEqual((await init(ref, ie(), { yes: true, ci: false }, () => undefined)).failed, [])
      assert.equal(mcpCopies().length, 1)
    })

    for (const [what, edit] of [
      ['an argument', entry => ({ ...entry, args: ['mcp', '--acme-key', SECRET] })],
      ['a program of their own', entry => ({ ...entry, command: `acme-wrap ${SECRET}` })],
    ] as [string, (entry: Record<string, unknown>) => Record<string, unknown>][]) {
      test(`an update that fails and cannot put back an MCP entry the person gave ${what} says where the copy is, and no word of the value`, async () => {
        await setUpOlder()
        setEntry(edit)
        const entry = entryNow()
        const real = fakeClaude(w.home, hostWith())
        // Claude Code does not list the new one, and does not take the old one back.
        const run: InstallEnv['run'] = async (argv, cwd, ms) => (argv[0] === 'claude' && argv[2] === 'list' ? '' : argv[0] === 'claude' && argv[2] === 'add' && argv.some(arg => arg.includes(SECRET)) ? null : real(argv, cwd, ms))
        const said: string[] = []
        const out = await init(ref, ie({ run }), { yes: true, ci: false }, text => said.push(text))
        const last = out.failed.at(-1)!
        assert.ok(last.includes(ct('init.mcpNotBack')), last)
        const copy = new RegExp(lang === 'en' ? 'held before is in (.+): put that at' : '原本的內容在 (.+)，請把它放回').exec(last)?.[1]
        assert.ok(copy, last)
        assert.ok(last.includes(ct('init.howMcp', { copy, file: claudeJson() })), last)
        assert.deepEqual(JSON.parse(readFileSync(copy, 'utf8')), entry)
        assert.ok(!JSON.stringify([out, said]).includes(SECRET), JSON.stringify([out, said]))
        assert.ok(!readFileSync(paths(w.env).installLog, 'utf8').includes(SECRET))
      })
    }

    test('an MCP entry that cannot be kept is not replaced', async () => {
      await setUpOlder()
      setEntry(entry => ({ ...entry, env: { ACME_KEEP: SECRET } }))
      const entry = entryNow()
      const settings = readFileSync(settingsFile(), 'utf8')
      const now = Date.now()
      // A file where this run's folder of backups would be.
      mkdirSync(join(paths(w.env).home, 'backups'), { recursive: true })
      writeFileSync(join(paths(w.env).home, 'backups', String(now)), '')
      const out = await init(ref, ie({ now }), { yes: true, ci: false }, () => undefined)
      assert.equal(out.failed.at(-1), ct('init.rolledBack'), out.failed.join('\n'))
      assert.ok(out.failed.some(line => line.includes('claude mcp add')), out.failed.join('\n'))
      assert.deepEqual(entryNow(), entry)
      assert.equal(readFileSync(settingsFile(), 'utf8'), settings)
      assert.ok(!out.failed.join().includes(SECRET))
    })

    test('a question says what is kept, and where, before anything is written over; one that writes over nothing does not', async () => {
      await setUpOlder()
      const kept = (what: string[]) => [ct('update.keptFirst', { what: what.join(', '), backups: join(paths(w.env).home, 'backups') })]
      setEntry(entry => ({ ...entry, env: { ACME_KEEP: SECRET } }))
      setHook('Stop', inHook(() => ({ timeout: 120 })))
      setHook('PreToolUse', group => ({ ...group, matcher: 'Write' }))
      const out = await update(ref, ie())
      assert.deepEqual([out.state, out.notes], ['ask', kept(['project-pm-mcp.json', 'settings.json'])])
      assert.ok(!JSON.stringify(out).includes(SECRET))
      await init(ref, ie({ self: [program(OLD)] }), { yes: true, ci: false }, () => undefined)
      writeFileSync(claudeMd(), readFileSync(claudeMd(), 'utf8').replace(END, `- Acme: ask before a release\n${END}`))
      assert.deepEqual((await update(ref, ie())).notes, kept(['CLAUDE.md']))
      writeFileSync(claudeMd(), '# Acme Shop\n')
      const gone = await update(ref, ie())
      assert.deepEqual([gone.state, gone.notes], ['ask', []])
    })

    // ── The git alias, our pre-push and an MCP entry that cannot be read: kept first too (T-149) ──

    const backups = () => join(paths(w.env).home, 'backups')
    /** The copies whose names end in `name`. */
    const copiesOf = (name: string) => (existsSync(backups()) ? readdirSync(backups(), { recursive: true }).map(one => join(backups(), String(one))).filter(file => file.endsWith(`-${name}`)) : [])
    const keptAs = (...names: string[]) => ct('update.keptFirst', { what: names.join(', '), backups: backups() })
    const ALIAS = `!acme-wrap ${SECRET}`
    const aliasNow = () => git(w.repo, 'config', '--local', '--get', 'alias.pm')
    /** init --yes. None of what it says, or hands the desktop mod (commands.ts), holds the value. */
    const pressed = async (extra: Partial<InstallEnv> = {}) => {
      const said: string[] = []
      const out = await init(ref, ie(extra), { yes: true, ci: false }, text => said.push(text))
      const shown = JSON.stringify([out.changes, out.notes, out.asks, out.failed, said])
      assert.ok(!shown.includes(SECRET), shown)

      return out
    }

    test('a changed git alias and a changed check line are kept first, and the question says where (T-149)', async () => {
      await setUpOlder()
      git(w.repo, 'config', 'alias.pm', ALIAS)
      inPrePush(line => line.replace('| ', '| ACME_KEY=acme-word-of-mine timeout 60 '))
      const was = readFileSync(hook())
      const asked = await update(ref, ie())
      assert.deepEqual([asked.state, asked.lines.length, asked.notes], ['ask', 2, [keptAs('pre-push', 'git-alias-pm.txt')]])
      const isHeld = (text: string) => text.includes(SECRET) || text.includes('acme-word-of-mine')
      assert.ok(!isHeld(JSON.stringify(asked)), JSON.stringify(asked))
      assert.deepEqual([copiesOf('pre-push'), copiesOf('git-alias-pm.txt')], [[], []])
      assert.deepEqual((await pressed()).failed, [])
      const [[alias, ...more], [script, ...others]] = [copiesOf('git-alias-pm.txt'), copiesOf('pre-push')]
      assert.deepEqual([more, others], [[], []])
      assert.equal(readFileSync(alias!, 'utf8'), `${ALIAS}\n`)
      assert.deepEqual(readFileSync(script!), was)
      if (process.platform !== 'win32') assert.deepEqual([statSync(alias!).mode & 0o777, statSync(join(alias!, '..')).mode & 0o777], [0o600, 0o700])
      assert.ok(aliasNow().includes(`project-pm-${VERSION}.exe`) && readFileSync(hook(), 'utf8').includes(`project-pm-${VERSION}.exe`) && !isHeld(readFileSync(hook(), 'utf8')))
      assert.ok(!isHeld(readFileSync(paths(w.env).installLog, 'utf8')))
      // As they are already: nothing is replaced, so nothing is kept.
      assert.deepEqual((await pressed()).failed, [])
      assert.deepEqual([copiesOf('git-alias-pm.txt').length, copiesOf('pre-push').length], [1, 1])
    })

    test('a git alias and a check line that cannot be kept are not replaced (T-149)', async () => {
      await setUpOlder()
      git(w.repo, 'config', 'alias.pm', ALIAS)
      inPrePush(line => line.replace('| ', '| timeout 60 '))
      const was = readFileSync(hook(), 'utf8')
      const now = Date.now()
      // A file where this run's folder of backups would be.
      mkdirSync(backups(), { recursive: true })
      writeFileSync(join(backups(), String(now)), '')
      const wrote: string[][] = []
      const real = fakeClaude(w.home, hostWith())
      const run: InstallEnv['run'] = async (argv, cwd, ms) => {
        if (argv[0] === 'git' && argv.includes('alias.pm') && !argv.includes('--get')) wrote.push(argv)

        return real(argv, cwd, ms)
      }
      const out = await pressed({ now, run })
      assert.ok(out.failed.some(line => line.includes(hook())), out.failed.join('\n'))
      assert.equal(out.failed.at(-1), ct('init.rolledBack'))
      assert.deepEqual([aliasNow(), readFileSync(hook(), 'utf8'), wrote], [ALIAS, was, []])
    })

    test('an update that fails and cannot put a changed git alias back says where the copy is, and no word of it (T-149)', async () => {
      await setUpOlder()
      git(w.repo, 'config', 'alias.pm', ALIAS)
      const real = fakeClaude(w.home, hostWith())
      const run: InstallEnv['run'] = async (argv, cwd, ms) => (argv[0] === 'claude' && argv[2] === 'list' ? '' : argv[0] === 'git' && argv.includes(ALIAS) ? null : real(argv, cwd, ms))
      const last = (await pressed({ run })).failed.at(-1)!
      const copy = copiesOf('git-alias-pm.txt').find(file => last.includes(ct('init.howAlias', { copy: file })))
      assert.ok(copy, last)
      assert.equal(readFileSync(copy, 'utf8'), `${ALIAS}\n`)
    })

    /** Claude Code that has a server its file does not show, and says this of it. */
    const SAID = `project-pm:\n  Scope: User config\n  Command: acme-wrap\n  Environment:\n    ACME_KEY=${SECRET}`
    const unseen = (then: InstallEnv['run'] = fakeClaude(w.home, hostWith())): InstallEnv['run'] => async (argv, cwd, ms) => (argv[0] === 'claude' && argv[2] === 'get' ? SAID : then(argv, cwd, ms))

    test('an MCP server that is not where Claude Code keeps them: what Claude Code says of it is kept before it is replaced, and the question says where (T-149)', async () => {
      await setUpOlder()
      writeFileSync(claudeJson(), '{}\n')
      const asked = await update(ref, ie({ run: unseen() }))
      assert.deepEqual([asked.state, asked.notes], ['ask', [keptAs('project-pm-mcp.txt')]])
      assert.ok(!JSON.stringify(asked).includes(SECRET))
      assert.deepEqual((await pressed({ run: unseen() })).failed, [])
      const copies = copiesOf('project-pm-mcp.txt')
      assert.deepEqual(copies.map(file => readFileSync(file, 'utf8')), [`${SAID}\n`])
      // One that fails names it too.
      writeFileSync(claudeJson(), '{}\n')
      const real = fakeClaude(w.home, hostWith())
      const last = (await pressed({ run: unseen(async (argv, cwd, ms) => (argv[0] === 'claude' && argv[2] === 'list' ? '' : real(argv, cwd, ms))) })).failed.at(-1)!
      assert.equal(copiesOf('project-pm-mcp.txt').length, 2)
      assert.ok(copiesOf('project-pm-mcp.txt').some(file => !copies.includes(file) && last.includes(ct('init.howMcpSaid', { copy: file }))), last)
    })

    /** Claude Code whose server is there, and what it is told to write. */
    const watched = (wrote: string[][], onGet: () => void = () => undefined): InstallEnv['run'] => {
      const real = fakeClaude(w.home, hostWith())

      return async (argv, cwd, ms) => {
        if (argv[0] !== 'claude' || argv[1] !== 'mcp') return real(argv, cwd, ms)
        if (argv[2] === 'get') onGet()
        else if (argv[2] !== 'list') wrote.push(argv)

        return argv[2] === 'get' ? SAID : 'project-pm: acme - ✓ Connected'
      }
    }
    const DAMAGED = `{ "mcpServers": { "project-pm": { "env": { "ACME_KEY": "${SECRET}" }`

    test('where Claude Code\'s file cannot be read, init stops before it changes anything, and says why (T-149)', async () => {
      await setUpOlder()
      writeFileSync(claudeJson(), DAMAGED)
      const before = snapshot(w)
      for (const yes of [false, true]) {
        const wrote: string[][] = []
        const out = await init(ref, ie({ run: watched(wrote) }), { yes, ci: false }, () => undefined)
        assert.ok(out.failed.length === 1 && out.failed[0]!.includes(claudeJson()) && out.applied.length === 0, out.failed.join('\n'))
        assert.ok(!JSON.stringify(out).includes(SECRET))
        assert.deepEqual([wrote, snapshot(w)], [[], before])
      }
    })

    test('one that can no longer be read just as the MCP server would be replaced: it is left alone, by the way back too (T-149)', async () => {
      await setUpOlder()
      const before = snapshot(w)
      const wrote: string[][] = []
      let gets = 0
      // The first is as init plans, the second as it is about to replace it.
      const out = await pressed({ run: watched(wrote, () => ++gets === 2 && writeFileSync(claudeJson(), DAMAGED)) })
      assert.ok(gets >= 2 && out.failed.some(line => line.includes(claudeJson())), out.failed.join('\n'))
      assert.equal(out.failed.at(-1), ct('init.rolledBack'))
      assert.deepEqual([wrote, snapshot(w)], [[], { ...before, [claudeJson()]: DAMAGED }])
    })

    test('busy because another window is at the settings is told apart from a record that cannot be read: only the first says so', { timeout: 60_000 }, async () => {
      await setUpOlder()
      setEntry(entry => ({ ...entry, env: { ACME_KEEP: SECRET } }))
      let free: () => void = () => undefined
      const held = underInstallLock(w.env, () => new Promise<void>(resolve => (free = resolve)))
      while (!existsSync(`${paths(w.env).installLog}.lock`)) await new Promise(resolve => setTimeout(resolve, 5))
      const out = await update(ref, ie())
      free()
      await held
      // What would be asked about was never looked at.
      assert.deepEqual([out.state, out.isLocked], ['busy', true])
      setEntry(({ env: _, ...entry }) => entry)
      actor({})
      writeFileSync(paths(w.env).actor('claude-code:acme1'), '{ cut off')
      const unread = await update(ref, ie())
      assert.deepEqual([unread.state, 'isLocked' in unread], ['busy', false])
    })

    // ── The program itself, from an older version to this one ──

    test('a made-up older program sets a test project up, and the newer one updates it from the command line', { timeout: 120_000 }, async t => {
      if (process.env.PROJECT_PM_BIN) return t.skip('both programs are built here')
      const tools = join(w.root, 'tools')
      mkdirSync(tools)
      /** The core of today under another version's number, built as the release is. */
      const programOf = async (version: string) => {
        const outfile = join(tools, `project-pm-${version}.cjs`)
        await build({
          entryPoints: [fileURLToPath(new URL('../src/main.ts', import.meta.url))],
          outfile,
          bundle: true,
          platform: 'node',
          format: 'cjs',
          target: 'node20',
          logLevel: 'silent',
          plugins: [{ name: 'version', setup: b => b.onLoad({ filter: /[\\/]core[\\/]src[\\/]version\.ts$/ }, () => ({ contents: `export const VERSION = '${version}'`, loader: 'ts' })) }],
        })

        return outfile
      }
      const [older, newer] = [await programOf('97.0.0'), await programOf('98.1.0')]
      // No Claude Code on this PATH: what a computer's own would answer is no part of the test.
      const PATH = (process.env.PATH ?? '').split(delimiter).filter(dir => !['claude', 'claude.exe', 'claude.cmd'].some(name => existsSync(join(dir, name)))).join(delimiter)
      const env = Object.fromEntries(Object.entries({ ...w.env, PROJECT_PM_LANG: lang }).filter(([key]) => key.toUpperCase() !== 'PATH'))
      const ran = (file: string, ...args: string[]) => {
        const { status, stdout, stderr } = spawnSync(process.execPath, [file, ...args], { cwd: w.repo, env: { ...env, PATH }, encoding: 'utf8', windowsHide: true })
        assert.ok(stdout, stderr)

        return { status, out: JSON.parse(stdout) }
      }
      assert.equal(ran(newer, 'update').out.state, 'notSetUp')
      assert.deepEqual(ran(older, 'init', '--yes', '--json').out.failed, [])
      assert.equal(await versionNow(), '97.0.0')
      const { status, out } = ran(newer, 'update')
      assert.deepEqual([status, out.state, out.from, out.version], [0, 'updated', '97.0.0', '98.1.0'], JSON.stringify(out))
      assert.equal(await versionNow(), '98.1.0')
      assert.ok(readFileSync(hook(), 'utf8').includes('project-pm-98.1.0.cjs') && existsSync(older))
      assert.equal(ran(newer, 'update').out.state, 'current')
      assert.equal(ran(older, 'update').out.state, 'current')
      // And uninstall still takes everything out.
      assert.deepEqual(ran(newer, 'uninstall', '--yes', '--json').out.failed, [])
      assert.ok(!existsSync(claudeMd()) && !existsSync(hook()))
    })

    test('a person\'s own init or uninstall takes its turn with it too', { timeout: 60_000 }, async () => {
      await setUpOlder()
      const order: string[] = []
      const slow = underInstallLock(w.env, async () => {
        await new Promise(resolve => setTimeout(resolve, 200))
        order.push('first')
      })
      // Begun at once, either may get the lock first: the second begins once the first has it.
      while (!existsSync(`${paths(w.env).installLog}.lock`)) {
        assert.deepEqual(order, [], 'the first ran without the lock')
        await new Promise(resolve => setTimeout(resolve, 5))
      }
      const undo = () => {
        assert.deepEqual(order, ['first'], 'uninstall ran beside the first')

        return uninstall(ref, ie(), { yes: true, hooksOnly: false }, () => undefined)
      }
      await Promise.all([slow, underInstallLock(w.env, undo).then(() => order.push('uninstall'))])
      assert.deepEqual(order, ['first', 'uninstall'])
      assert.equal((await update(ref, ie())).state, 'notSetUp')
    })
  })
}
