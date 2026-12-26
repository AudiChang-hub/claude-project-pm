/**
 * `project-pm update` (T-125, docs/design/v1-core.md 5.5): the desktop mod's automatic update. It brings a project an
 * older core set up to this version, once, and only where nobody is at work and nobody has to be asked. All in a
 * made-up home folder with Claude Code stood in for (helpers.ts); nothing of the person's own is read or changed.
 */
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, unlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { delimiter, join } from 'node:path'
import { afterEach, beforeEach, describe, test } from 'node:test'
import { fileURLToPath } from 'node:url'

import { build } from 'esbuild'

import { installedCoreVersion } from '../../hooks/coreversion'
import type { InstallEnv } from '../src/install'
import { BusyInstallError, END, START, init, readLog, uninstall, underInstallLock, writeLog } from '../src/install'
import { ct } from '../src/messages'
import type { ProjectRef } from '../src/project'
import { resolveProject } from '../src/project'
import { STALE_LOCK_MS, paths } from '../src/store'
import type { Actor } from '../src/types'
import { GONE_MS, QUIET_MS, update } from '../src/update'
import { VERSION } from '../src/version'
import type { World } from './helpers'
import { LANGS, fakeClaude, git, hostWith, world } from './helpers'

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

    // ── Idle ──

    test('it waits while a terminal session is at work, has only just finished, or left an agent or a command running', async () => {
      await setUpOlder()
      const now = Date.now()
      const working = [ct('update.atWork', { title: 'Checkout page' })]
      for (const extra of [
        { state: 'running', promptAt: now - 60_000 },
        { state: 'idle', turnAt: now - QUIET_MS / 2 },
        { state: 'idle', turnAt: now - QUIET_MS * 2, background: [{ id: 'b1', label: 'Acme tests', at: now - 60_000 }] },
        { state: 'idle', turnAt: now - QUIET_MS * 2, agents: [{ id: 'a1', state: 'running', startedAt: now - 60_000 }] },
      ]) {
        actor(extra as Partial<Actor>)
        assert.deepEqual(await holds('busy'), working, JSON.stringify(extra))
      }
      // Of another project: not this one's.
      actor({ state: 'running', promptAt: now, projectKey: 'c:/projects/acme-blog' })
      assert.equal((await update(ref, ie())).state, 'updated')
    })

    test('a turn without a sign for a day ended with its terminal: it holds nothing up', async () => {
      await setUpOlder()
      const long = Date.now() - GONE_MS - 60_000
      actor({ state: 'running', promptAt: long, lastSeenAt: long })
      assert.equal((await update(ref, ie())).state, 'updated')
    })

    test('a session record that cannot be read is not taken for an idle project', async () => {
      await setUpOlder()
      actor({ state: 'idle' })
      writeFileSync(paths(w.env).actor('claude-code:acme1'), '{"id":"claude-c')
      const [line] = await holds('busy')
      assert.match(line!, lang === 'en' ? /^A session's record cannot be read \(.+\), so there is no telling whether anyone is at work$/ : /^有一份 Session 紀錄讀不到（.+），看不出有沒有人在工作$/)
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

    // ── A failed one, and several at once ──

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
      await Promise.all([slow, underInstallLock(w.env, () => uninstall(ref, ie(), { yes: true, hooksOnly: false }, () => undefined)).then(() => order.push('uninstall'))])
      assert.deepEqual(order, ['first', 'uninstall'])
      assert.equal((await update(ref, ie())).state, 'notSetUp')
    })
  })
}
