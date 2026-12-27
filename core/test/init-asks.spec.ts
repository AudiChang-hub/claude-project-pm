/**
 * What of the person's own changes `init` would write over is in its list, by name, before anything is changed (T-141):
 * the MCP server and Claude Code's hooks belong to every project, so the first setup of another one writes them anew. All
 * in a made-up home folder, with Claude Code stood in for (helpers.ts).
 */
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, test } from 'node:test'

import { doubleClick } from '../src/commands'
import type { InstallEnv } from '../src/install'
import { END, init, readLog } from '../src/install'
import { ct } from '../src/messages'
import type { ProjectRef } from '../src/project'
import { resolveProject } from '../src/project'
import { paths } from '../src/store'
import type { World } from './helpers'
import { LANGS, fakeClaude, git, hostWith, serverCommand, world } from './helpers'

const SECRET = 'a value of mine'

/** Every file under the folders, with its text; not the core's lock files, nor git's objects. */
function snapshot(...dirs: string[]): Record<string, string> {
  const out: Record<string, string> = {}
  for (const dir of dirs) {
    for (const entry of readdirSync(dir, { recursive: true, withFileTypes: true })) {
      const file = join(entry.parentPath, entry.name)
      if (entry.isFile() && !/[\\/](?:objects|logs)[\\/]/.test(file)) out[file] = readFileSync(file, 'latin1')
    }
  }

  return out
}

for (const lang of LANGS) {
  describe(`init lists what of the person's it would write over (${lang})`, () => {
    let w: World
    let shop: ProjectRef
    let blog: ProjectRef
    let said: string[]
    const say = (text: string) => said.push(text)
    const ie = (extra: Partial<InstallEnv> = {}): InstallEnv => ({ env: w.env, run: fakeClaude(w.home, hostWith()), home: w.home, self: [join(w.root, 'project-pm-1.9.0.exe')], exe: null, now: Date.now(), ...extra })
    const settingsFile = () => join(w.home, '.claude', 'settings.json')
    const claudeJson = () => join(w.home, '.claude.json')
    const edit = (file: string, change: (all: any) => void) => {
      const all = JSON.parse(readFileSync(file, 'utf8'))
      change(all)
      writeFileSync(file, JSON.stringify(all, null, 2))
    }
    const setUp = async (at: ProjectRef) => {
      said = []
      const out = await init(at, ie(), { yes: true, ci: false }, say)
      assert.deepEqual(out.failed, [])

      return out
    }
    const listFor = (at: ProjectRef, extra: Partial<InstallEnv> = {}) => {
      said = []

      return init(at, ie(extra), { yes: false, ci: false }, say)
    }
    /** The person's changes in what every project shares. */
    const change = () => {
      edit(claudeJson(), all => Object.assign(all.mcpServers['project-pm'], { args: ['mcp', '--acme-key', SECRET], env: { ACME_KEEP: SECRET } }))
      edit(settingsFile(), all => Object.assign(all.hooks.Stop[0].hooks[0], { timeout: 120 }))
    }
    const copies = () => {
      const folder = join(paths(w.env).home, 'backups')

      return existsSync(folder) ? readdirSync(folder, { recursive: true }).map(name => join(folder, String(name))) : []
    }

    beforeEach(async () => {
      w = world(lang)
      said = []
      mkdirSync(join(w.home, '.claude'), { recursive: true })
      shop = (await resolveProject(w.repo))!
      const folder = join(w.root, 'acme-blog')
      mkdirSync(folder)
      git(folder, 'init', '-q')
      blog = (await resolveProject(folder))!
    })
    afterEach(() => w.done())

    test('another project\'s first setup: each change is listed by name, never with its value, with where a copy goes, and nothing is changed yet', async () => {
      await setUp(shop)
      change()
      const before = snapshot(w.home, w.repo, blog.path)
      const out = await listFor(blog)
      assert.equal(out.asks!.length, 2, out.asks!.join('\n'))
      assert.ok(out.asks![0]!.includes('claude mcp add') && out.asks![0]!.includes(ct('update.askChanged', { what: 'args, env ACME_KEEP' })), out.asks![0])
      assert.ok(out.asks![1]!.includes(settingsFile()) && out.asks![1]!.includes(ct('update.askChanged', { what: 'Stop: timeout' })), out.asks![1])
      const where = ct('update.keptFirst', { what: 'project-pm-mcp.json, settings.json', backups: join(paths(w.env).home, 'backups') })
      assert.ok(out.notes.includes(where), out.notes.join('\n'))
      // In a terminal the same, before the last line, which says how to go on.
      assert.deepEqual(said.slice(-4), [ct('init.asks'), ...out.asks!.map(line => `• ${line}`), ct('init.dryRun')])
      assert.ok(!JSON.stringify([out, said]).includes(SECRET))
      assert.deepEqual(snapshot(w.home, w.repo, blog.path), before)
    })

    test('agreed to (--yes), they are replaced, with a copy of each, and the record is written as ever', async () => {
      await setUp(shop)
      const keys = Object.keys(await readLog(w.env)).sort()
      change()
      const out = await setUp(blog)
      assert.ok(said.includes(ct('init.asks')) && said.indexOf(ct('init.asks')) < said.length - 1, said.join('\n'))
      assert.ok(!readFileSync(claudeJson(), 'utf8').includes(SECRET) && !readFileSync(settingsFile(), 'utf8').includes('timeout'))
      const kept = copies()
      assert.ok(kept.some(file => file.endsWith('-project-pm-mcp.json') && readFileSync(file, 'utf8').includes(SECRET)), kept.join('\n'))
      assert.ok(kept.some(file => file.endsWith('-settings.json') && readFileSync(file, 'utf8').includes('"timeout": 120')), kept.join('\n'))
      const log = await readLog(w.env)
      assert.deepEqual(Object.keys(log).sort(), keys)
      assert.ok(!JSON.stringify([out, said]).includes(SECRET) && !JSON.stringify(log.entries.filter(e => e.kind === 'mcp')).includes(SECRET))
    })

    test('nothing changed: nothing is asked, in a project set up and in one that is not, and the list reads as before', async () => {
      const first = await listFor(shop)
      assert.deepEqual(first.asks, [])
      await setUp(shop)
      for (const at of [shop, blog]) {
        const out = await listFor(at)
        assert.deepEqual([out.asks, out.notes], [[], first.notes])
        assert.equal(said.length, 1 + out.changes.length + out.notes.length + 1, said.join('\n'))
        assert.ok(!said.includes(ct('init.asks')))
      }
      // A hook of the person's own beside ours is no change of ours.
      edit(settingsFile(), all => all.hooks.Stop.push({ matcher: '', hooks: [{ type: 'command', command: 'acme-notify', timeout: 5 }] }))
      assert.deepEqual((await listFor(blog)).asks, [])
    })

    test('init run again in a project: its own section, git alias and check line are listed where the person changed them', async () => {
      await setUp(shop)
      const [claudeMd, hook] = [join(w.repo, 'CLAUDE.md'), join(w.repo, '.git', 'hooks', 'pre-push')]
      writeFileSync(claudeMd, readFileSync(claudeMd, 'utf8').replace(END, `- Acme: ask before a release\n${END}`))
      writeFileSync(hook, readFileSync(hook, 'utf8').replace(/\| (.* check pre-push)/, '| timeout 60 $1'))
      git(w.repo, 'config', 'alias.pm', `!acme-wrap ${SECRET}`)
      const out = await listFor(shop)
      assert.equal(out.asks!.length, 3, out.asks!.join('\n'))
      assert.ok(out.asks![0]!.includes(claudeMd) && out.asks![0]!.includes(ct('update.askEdited')))
      assert.ok(out.asks![1]!.includes(hook) && out.asks![1]!.includes(ct('update.askChanged', { what: ct('update.checkLine') })))
      assert.ok(out.asks![2]!.includes('pm') && out.asks![2]!.includes(ct('update.askEdited')))
      assert.ok(!JSON.stringify([out, said]).includes(SECRET))
      // Of the shop alone: the blog's are its own.
      assert.deepEqual((await listFor(blog)).asks, [])
    })

    test('an MCP entry that cannot be read is listed too: there is no telling whether it was changed', async () => {
      await setUp(shop)
      const real = fakeClaude(w.home, hostWith())
      const run: InstallEnv['run'] = async (argv, cwd, ms) => (argv[0] === 'claude' && argv[2] === 'get' ? 'project-pm:\n  Scope: User config' : real(argv, cwd, ms))
      writeFileSync(claudeJson(), '{}\n')
      const out = await listFor(blog, { run })
      assert.ok(out.asks!.length === 1 && out.asks![0]!.includes(ct('update.askUnread', { reason: ct('install.mcpUnseen', { file: claudeJson() }) })), out.asks!.join('\n'))
    })

    test('a double-click on the program shows them before it waits for Enter', async () => {
      await setUp(shop)
      change()
      const shown: string[] = []
      let atEnter = -1
      const before = readFileSync(claudeJson(), 'utf8')
      const code = await doubleClick(blog.path, ie(), {
        write: text => shown.push(text),
        enter: async () => {
          atEnter = shown.length

          return false
        },
      })
      assert.equal(code, 1)
      assert.ok(shown.slice(0, atEnter).includes(ct('init.asks')) && shown.slice(0, atEnter).some(line => line.includes('env ACME_KEEP')), shown.join('\n'))
      assert.equal(readFileSync(claudeJson(), 'utf8'), before)
    })

    test('init --json has them for the desktop mod, and init prints them in a terminal', { timeout: 120_000 }, async () => {
      const env = { ...w.env, PROJECT_PM_LANG: lang, PATH: (w.env.PATH ?? w.env.Path ?? '').split(process.platform === 'win32' ? ';' : ':').filter(dir => !['claude', 'claude.exe', 'claude.cmd'].some(name => existsSync(join(dir, name)))).join(process.platform === 'win32' ? ';' : ':') }
      const pm = (cwd: string, ...words: string[]) => {
        const { command, args } = serverCommand(...words)
        const ran = spawnSync(command, args, { cwd, env, encoding: 'utf8', windowsHide: true, timeout: 60_000 })
        assert.equal(ran.status, 0, ran.stderr)

        return ran.stdout.trim()
      }
      assert.deepEqual(JSON.parse(pm(w.repo, 'init', '--json')).asks, [])
      pm(w.repo, 'init', '--yes', '--json')
      edit(settingsFile(), all => Object.assign(all.hooks.Stop[0].hooks[0], { timeout: 120 }))
      const { asks } = JSON.parse(pm(blog.path, 'init', '--json')) as { asks: string[] }
      assert.ok(asks.length === 1 && asks[0]!.includes('Stop: timeout'), JSON.stringify(asks))
      assert.ok(pm(blog.path, 'init').includes(`• ${asks[0]}`))
    })
  })
}
