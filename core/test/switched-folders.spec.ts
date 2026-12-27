/**
 * The git hooks folder (core.hooksPath) or Claude Code's settings folder switched away, the core updated there, and
 * switched back (T-143): what git and Claude Code run then is the older core's, and the project counts as older until it
 * is updated. All in a made-up home folder, with Claude Code stood in for (helpers.ts).
 */
import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, test } from 'node:test'

import { hookMayTell, installedCoreVersion } from '../../hooks/coreversion'
import type { InstallEnv } from '../src/install'
import { init, readLog, writeLog } from '../src/install'
import { ct } from '../src/messages'
import type { ProjectRef } from '../src/project'
import { resolveProject } from '../src/project'
import { update } from '../src/update'
import { VERSION } from '../src/version'
import type { World } from './helpers'
import { LANGS, fakeClaude, git, hostWith, world } from './helpers'

const OLD = '1.2.0'

for (const lang of LANGS) {
  describe(`folders switched away and back (${lang})`, () => {
    let w: World
    let ref: ProjectRef
    const program = (version: string) => join(w.root, 'Acme Tools', `project-pm-${version}.exe`)
    const ie = (extra: Partial<InstallEnv> = {}): InstallEnv => ({ env: w.env, run: fakeClaude(w.home, hostWith()), home: w.home, self: [program(VERSION)], exe: null, now: Date.now(), ...extra })
    const setUp = async (version: string, at = ref, extra: Partial<InstallEnv> = {}) => {
      const out = await init(at, ie({ self: [program(version)], ...extra }), { yes: true, ci: false }, () => undefined)
      assert.deepEqual(out.failed, [])
    }
    const ownHook = () => join(w.repo, '.git', 'hooks', 'pre-push')
    const starts = (file: string) => /project-pm-(\d+\.\d+\.\d+)\.exe/.exec(readFileSync(file, 'utf8'))?.[1]

    beforeEach(async () => {
      w = world(lang)
      mkdirSync(join(w.home, '.claude'), { recursive: true })
      ref = (await resolveProject(w.repo))!
    })
    afterEach(() => w.done())

    test('git\'s hooks folder: back in the first one, the older hook git runs there is updated, and then it is up to date', async () => {
      await setUp(OLD)
      mkdirSync(join(w.repo, '.husky'))
      git(w.repo, 'config', 'core.hooksPath', '.husky')
      await setUp(VERSION)
      assert.equal((await update(ref, ie())).state, 'current')
      git(w.repo, 'config', '--unset', 'core.hooksPath')
      assert.equal(starts(ownHook()), OLD)
      const out = await update(ref, ie())
      assert.deepEqual([out.state, out.from, out.lines], ['updated', OLD, []])
      assert.equal(starts(ownHook()), VERSION)
      assert.equal((await update(ref, ie())).state, 'current')
    })

    test('a shared hooks folder whose hook another project\'s older core wrote counts too', async () => {
      const shared = join(w.root, 'acme-hooks')
      const blog = join(w.root, 'acme-blog')
      for (const dir of [shared, blog]) mkdirSync(dir)
      git(blog, 'init', '-q')
      git(blog, 'config', 'core.hooksPath', shared)
      await setUp(OLD, (await resolveProject(blog))!)
      await setUp(VERSION)
      assert.equal((await update(ref, ie())).state, 'current')
      git(w.repo, 'config', 'core.hooksPath', shared)
      assert.equal((await update(ref, ie())).state, 'updated')
      assert.equal(starts(join(shared, 'pre-push')), VERSION)
      assert.equal((await update(ref, ie())).state, 'current')
    })

    test('where the check line of that hook cannot be told, the update leaves it, says so, and does not come back for it', async () => {
      const shared = join(w.root, 'acme-hooks')
      const blog = join(w.root, 'acme-blog')
      for (const dir of [shared, blog]) mkdirSync(dir)
      git(blog, 'init', '-q')
      git(blog, 'config', 'core.hooksPath', shared)
      await setUp(OLD, (await resolveProject(blog))!)
      await setUp(VERSION)
      git(w.repo, 'config', 'core.hooksPath', shared)
      const hook = join(shared, 'pre-push')
      writeFileSync(hook, readFileSync(hook, 'utf8').replace(/^printf.*$/m, 'acme-wrap check pre-push "$@" <<< "$input"'))
      const out = await update(ref, ie())
      assert.equal(out.state, 'updated')
      assert.ok(out.notes.some(note => note.includes(hook)), out.notes.join('\n'))
      assert.equal((await update(ref, ie())).state, 'current')
    })

    test('Claude Code\'s settings folder: back in the first one, its older hooks and MCP server are updated, and nothing is asked that nobody changed', async () => {
      await setUp(OLD)
      const moved = join(w.home, 'acme-claude')
      mkdirSync(moved)
      const there = { env: { ...w.env, CLAUDE_CONFIG_DIR: moved }, run: fakeClaude(moved, hostWith()) }
      await setUp(VERSION, ref, there)
      assert.equal((await update(ref, ie(there))).state, 'current')
      const settings = join(w.home, '.claude', 'settings.json')
      const claudeJson = join(w.home, '.claude.json')
      assert.deepEqual([starts(settings), starts(claudeJson)], [OLD, OLD])
      const out = await update(ref, ie())
      assert.deepEqual([out.state, out.lines], ['updated', []])
      assert.deepEqual([starts(settings), starts(claudeJson)], [VERSION, VERSION])
      assert.equal((await update(ref, ie())).state, 'current')
    })

    test('there, what a person changed in the MCP server is still asked about', async () => {
      await setUp(OLD)
      const moved = join(w.home, 'acme-claude')
      mkdirSync(moved)
      await setUp(VERSION, ref, { env: { ...w.env, CLAUDE_CONFIG_DIR: moved }, run: fakeClaude(moved, hostWith()) })
      const file = join(w.home, '.claude.json')
      const all = JSON.parse(readFileSync(file, 'utf8'))
      all.mcpServers['project-pm'].env = { ACME_KEEP: 'a value of mine' }
      writeFileSync(file, JSON.stringify(all))
      const out = await update(ref, ie())
      assert.equal(out.state, 'ask')
      assert.ok(out.lines.length === 1 && out.lines[0]!.includes(ct('update.askChanged', { what: 'env ACME_KEEP' })), out.lines.join('\n'))
    })

    test('git is asked only where its answer may matter, and where it gives none, what was set up last counts, as before', async () => {
      const asked: string[][] = []
      const real = fakeClaude(w.home, hostWith())
      const run: InstallEnv['run'] = async (argv, cwd, ms) => {
        if (!argv.includes('--git-path')) return real(argv, cwd, ms)
        asked.push(argv)

        return null
      }
      await setUp(VERSION)
      assert.equal((await update(ref, ie({ run }))).state, 'current')
      assert.equal(asked.length, 0)
      const log = await readLog(w.env)
      const older = log.entries.flatMap(e => (e.kind === 'prepush' ? [{ ...e, file: join(w.root, 'acme-hooks', 'pre-push'), at: e.at - 1000, command: program(OLD) }] : []))
      await writeLog(w.env, { ...log, entries: [...log.entries, ...older] })
      assert.equal((await update(ref, ie({ run }))).state, 'current')
      assert.ok(asked.length > 0)
    })
  })
}

test('the version a project runs, by the folders in use: the desktop mod and the core both go by this', () => {
  const [own, shared, home, moved] = ['C:\\acme\\.git\\hooks\\pre-push', 'C:\\acme-hooks\\pre-push', 'C:\\home\\.claude\\settings.json', 'C:\\acme-claude\\settings.json']
  const [older, newer] = ['project-pm-1.2.0.exe', 'project-pm-1.9.0.exe']
  const row = (kind: string, file: string, command: string, at: number, project?: string) => ({ kind, file, command, at, ...(project ? { project } : {}) })
  const log = { version: '1.9.0', entries: [row('prepush', own, older, 1, 'acme'), row('prepush', shared, newer, 2, 'acme'), row('hooks', home, older, 1), row('hooks', moved, newer, 2)] }
  const now = (inUse?: Parameters<typeof installedCoreVersion>[2]) => installedCoreVersion(log, 'acme', inUse)
  assert.equal(now(), '1.9.0')
  assert.equal(now({ hook: shared, settings: moved }), '1.9.0')
  // git writes a path with forward slashes; Windows has one file by either, in any case.
  assert.equal(now({ hook: 'c:/acme/.git/hooks/pre-push', settings: moved }), '1.2.0')
  assert.equal(now({ hook: shared, settings: 'C:/home/.claude/settings.json' }), '1.2.0')
  // Folders nothing was ever set up in say nothing: what was set up last counts.
  assert.equal(now({ hook: 'C:/elsewhere/pre-push', settings: 'C:/elsewhere/settings.json' }), '1.9.0')
  assert.equal(now({ hook: null, settings: null }), '1.9.0')
  assert.deepEqual([hookMayTell(log, 'acme'), hookMayTell({ ...log, entries: log.entries.slice(1) }, 'acme'), hookMayTell(null, 'acme')], [true, false, false])
})
