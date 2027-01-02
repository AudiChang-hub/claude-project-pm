/**
 * init and uninstall (docs/design/v1-core.md 5): init changes nothing without --yes, and init → uninstall leaves
 * every file exactly as it was. Claude Code's settings are written to a fake home folder, and Claude Code's own
 * command line is stood in for (fakeClaude), so nothing touches the person's real settings.
 */
import assert from 'node:assert/strict'
import type { ChildProcess } from 'node:child_process'
import { spawn, spawnSync } from 'node:child_process'
import { chmodSync, closeSync, copyFileSync, cpSync, existsSync, lstatSync, mkdirSync, openSync, readFileSync, readdirSync, readlinkSync, renameSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { createRequire, syncBuiltinESMExports } from 'node:module'
import { tmpdir } from 'node:os'
import { basename, join, relative } from 'node:path'
import { afterEach, beforeEach, describe, test } from 'node:test'

import { parse } from 'yaml'

import { installedCoreVersion } from '../../hooks/coreversion'
import { installSelf, isNpxCache } from '../src/commands'
import type { InstallEnv } from '../src/install'
import type { Done } from '../src/install'
import { END, apply, binPath, claudeSection, deleteAfterExit, mcpLauncher, SECTION_LIMIT, START, init, readLog, shCommand, skillText, uninstall, withBlock, withoutBlock, writeLog } from '../src/install'
import { NotPlainPathError } from '../src/localpath'
import { ct } from '../src/messages'
import { checkPrePush } from '../src/prepush'
import type { ProjectRef } from '../src/project'
import { projectRefOf } from '../src/project'
import { resolveProject } from './helpers'
import { paths } from '../src/store'
import { ciTemplate } from '../src/templates'
import { VERSION } from '../src/version'
import type { World } from './helpers'
import { LANGS, PROBE_HOST, fakeClaude, git, hostWith, patchFs, serverCommand, watchFs, world } from './helpers'

/** Every file under `dir` (but the core's own data folder and git's objects), with its bytes and, off Windows, its mode. */
function snapshot(...dirs: string[]): Record<string, string> {
  const out: Record<string, string> = {}
  const walk = (root: string, dir: string) => {
    for (const name of readdirSync(dir)) {
      const full = join(dir, name)
      if (name === '.project-pm' || name === 'objects' || name === 'logs') continue
      const stat = statSync(full)
      if (stat.isDirectory()) {
        out[`${relative(root, full)}/`] = ''
        walk(root, full)
      } else out[relative(root, full)] = `${process.platform === 'win32' ? '' : (stat.mode & 0o777).toString(8)}:${readFileSync(full).toString('base64')}`
    }
  }
  for (const dir of dirs) walk(join(dir, '..'), dir)

  return out
}

for (const lang of LANGS) {
  describe(`init and uninstall (${lang})`, () => {
    let w: World
    let ref: ProjectRef
    let said: string[]
    const say = (text: string) => said.push(text)
    const ie = (extra: Partial<InstallEnv> = {}): InstallEnv => ({ env: w.env, run: fakeClaude(w.home, hostWith()), home: w.home, self: ['C:\\Program Files\\Acme Tools\\project-pm.exe'], exe: null, now: Date.now(), ...extra })
    const claude = () => join(w.home, '.claude')
    const write = (file: string, text: string) => {
      mkdirSync(join(file, '..'), { recursive: true })
      writeFileSync(file, text)
    }
    const roundTrip = async (extra: Partial<InstallEnv> = {}) => {
      const before = snapshot(w.home, w.repo)
      const out = await init(ref, ie(extra), { yes: true, ci: false }, say)
      assert.deepEqual(out.failed, [])
      assert.notDeepEqual(snapshot(w.home, w.repo), before)
      const undone = await uninstall(ref, ie(extra), { yes: true, hooksOnly: false }, say)
      assert.ok(undone > 0)
      assert.deepEqual(snapshot(w.home, w.repo), before)
      assert.deepEqual((await readLog(w.env)).entries, [])

      return out
    }

    beforeEach(async () => {
      w = world(lang)
      said = []
      ref = (await resolveProject(w.repo))!
      // Someone who already uses Claude Code: its config and settings with their own hook.
      write(join(w.home, '.claude.json'), `${JSON.stringify({ numStartups: 3 }, null, 2)}\n`)
      write(join(claude(), 'settings.json'), `${JSON.stringify({ model: 'opus', hooks: { Stop: [{ matcher: '', hooks: [{ type: 'command', command: 'acme-notify' }] }] } }, null, 2)}\n`)
    })
    afterEach(() => w.done())

    test('init without --yes only lists the changes, in words, and changes nothing', async () => {
      const before = snapshot(w.home, w.repo)
      const out = await init(ref, ie(), { yes: false, ci: true }, say)
      assert.deepEqual(out.applied, [])
      assert.deepEqual(snapshot(w.home, w.repo), before)
      assert.ok(!existsSync(join(w.env.PROJECT_PM_HOME!, 'install-log.json')))
      const text = said.join('\n')
      assert.ok(text.includes(ct('init.heading', { project: 'acme-shop', path: ref.path })))
      assert.ok(text.includes(ct('init.dryRun')))
      assert.ok(text.includes(join(w.repo, 'CLAUDE.md')))
      assert.ok(!text.includes('AGENTS.md'))
      assert.ok(text.includes('claude mcp add --scope user project-pm -- "C:/Program Files/Acme Tools/project-pm.exe" mcp'))
      assert.ok(text.includes('project-pm-qa.yml'))
    })

    test('a hooks folder that is not .git/hooks is said in the list, with where it is; what init writes stays the same (T-107)', async () => {
      const listed = async () => {
        said = []
        const { changes } = await init(ref, ie(), { yes: false, ci: false }, say)
        // The one-click setup shows the same words.
        assert.ok(changes.some(text => said.includes(text) && text.includes('pre-push')))

        return said.find(text => text.includes('pre-push.local'))!
      }
      const own = ct('init.prepush', { file: join(w.repo, '.git', 'hooks', 'pre-push') })
      assert.equal(await listed(), own)
      git(w.repo, 'config', 'core.hooksPath', '.git/hooks')
      assert.equal(await listed(), own)
      git(w.repo, 'config', 'core.hooksPath', '.husky')
      const folder = join(w.repo, '.husky')
      const before = snapshot(w.home, w.repo)
      assert.equal(await listed(), ct('init.prepush', { file: join(folder, 'pre-push') }) + ct('init.prepushInTree', { folder }))
      assert.ok(ct('init.prepushInTree', { folder }).includes(lang === 'en' ? 'working tree' : '工作目錄'))
      assert.deepEqual(snapshot(w.home, w.repo), before)
      git(w.repo, 'config', 'core.hooksPath', '../acme-hooks')
      assert.equal(await listed(), ct('init.prepush', { file: join(w.root, 'acme-hooks', 'pre-push') }) + ct('init.prepushOutside', { folder: join(w.root, 'acme-hooks') }))
      git(w.repo, 'config', 'core.hooksPath', '.husky')
      await init(ref, ie(), { yes: true, ci: false }, say)
      assert.ok(existsSync(join(folder, 'pre-push')))
      const entry = (await readLog(w.env)).entries.find(e => e.kind === 'prepush')!
      assert.deepEqual(Object.keys(entry).sort(), ['at', 'baseline', 'command', 'existed', 'file', 'kind', 'project'])
    })

    test('no CLAUDE.md, no AGENTS.md: init writes every piece, uninstall leaves the very same files', async () => {
      const before = snapshot(w.home, w.repo)
      await init(ref, ie(), { yes: true, ci: false }, say)
      assert.equal(readFileSync(join(w.repo, 'CLAUDE.md'), 'utf8'), `${claudeSection()}\n`)
      assert.ok(Buffer.byteLength(claudeSection()) <= SECTION_LIMIT)
      assert.ok(!existsSync(join(w.repo, 'AGENTS.md')))
      assert.equal(readFileSync(join(claude(), 'skills', 'project-pm', 'SKILL.md'), 'utf8'), skillText())
      const settings = JSON.parse(readFileSync(join(claude(), 'settings.json'), 'utf8'))
      assert.equal(settings.model, 'opus')
      assert.deepEqual(settings.hooks.Stop.map((g: { hooks: { command: string }[] }) => g.hooks[0]!.command), ['acme-notify', '"C:/Program Files/Acme Tools/project-pm.exe" hook claude-code Stop'])
      assert.deepEqual(Object.keys(settings.hooks).sort(), ['PostToolUse', 'PreToolUse', 'Stop', 'UserPromptSubmit'])
      assert.deepEqual(JSON.parse(readFileSync(join(w.home, '.claude.json'), 'utf8')).mcpServers['project-pm'], { command: 'C:\\Program Files\\Acme Tools\\project-pm.exe', args: ['mcp'] })
      assert.ok(readFileSync(join(w.repo, '.git', 'hooks', 'pre-push'), 'utf8').includes('"C:/Program Files/Acme Tools/project-pm.exe" check pre-push'))
      assert.equal(git(w.repo, 'config', '--local', '--get', 'alias.pm'), '!"C:/Program Files/Acme Tools/project-pm.exe"')
      assert.ok(said.join('\n').includes(ct('init.done', { n: 6 })))
      await uninstall(ref, ie(), { yes: true, hooksOnly: false }, say)
      assert.deepEqual(snapshot(w.home, w.repo), before)
    })

    test('a CLAUDE.md that already reads @AGENTS.md, and an AGENTS.md without a last newline, come back byte for byte', async () => {
      write(join(w.repo, 'CLAUDE.md'), '# Acme\n\n@AGENTS.md\n')
      write(join(w.repo, 'AGENTS.md'), '# Acme agents\nUse pnpm.')
      const before = snapshot(w.home, w.repo)
      await init(ref, ie(), { yes: true, ci: false }, say)
      assert.equal(readFileSync(join(w.repo, 'AGENTS.md'), 'utf8'), '# Acme agents\nUse pnpm.')
      assert.equal(readFileSync(join(w.repo, 'CLAUDE.md'), 'utf8'), `# Acme\n\n@AGENTS.md\n\n${claudeSection()}\n`)
      await uninstall(ref, ie(), { yes: true, hooksOnly: false }, say)
      assert.deepEqual(snapshot(w.home, w.repo), before)
      assert.equal(readFileSync(join(w.repo, 'CLAUDE.md'), 'utf8'), '# Acme\n\n@AGENTS.md\n')
    })

    test('a CLAUDE.md (CRLF) gets the section after its own text, and loses it again', async () => {
      write(join(w.repo, 'CLAUDE.md'), '# Acme\r\nShip on Fridays.\r\n')
      const before = snapshot(w.home, w.repo)
      await init(ref, ie(), { yes: true, ci: false }, say)
      assert.equal(readFileSync(join(w.repo, 'CLAUDE.md'), 'utf8'), `# Acme\r\nShip on Fridays.\r\n\n${claudeSection()}\n`)
      assert.ok(!readFileSync(join(w.repo, 'CLAUDE.md'), 'utf8').startsWith(`${START}\n@AGENTS.md\n${END}`))
      await uninstall(ref, ie(), { yes: true, hooksOnly: false }, say)
      assert.deepEqual(snapshot(w.home, w.repo), before)
    })

    test('a pre-push hook already there becomes pre-push.local, and goes back', async () => {
      const own = join(w.repo, '.git', 'hooks', 'pre-push')
      write(own, '#!/bin/sh\nnpm run lint\n')
      chmodSync(own, 0o755)
      const before = snapshot(w.home, w.repo)
      await init(ref, ie(), { yes: true, ci: false }, say)
      assert.equal(readFileSync(join(w.repo, '.git', 'hooks', 'pre-push.local'), 'utf8'), '#!/bin/sh\nnpm run lint\n')
      await uninstall(ref, ie(), { yes: true, hooksOnly: false }, say)
      assert.deepEqual(snapshot(w.home, w.repo), before)
    })

    test('another git alias pm is left alone, and the note gives the full command instead', async () => {
      git(w.repo, 'config', '--local', 'alias.pm', 'push origin main')
      const out = await roundTrip()
      assert.ok(out.notes.includes(ct('init.aliasTaken', { value: 'push origin main', command: '"C:/Program Files/Acme Tools/project-pm.exe" skip "…"' })))
      assert.equal(git(w.repo, 'config', '--local', '--get', 'alias.pm'), 'push origin main')
    })

    test('the value of the person\'s own git alias pm is never said: the note names it and how to look at it, and an uninstall that cannot put it back says where its copy is (T-151)', async () => {
      const [value, look] = ['!acme-wrap acme-key-of-mine', 'git config --local --get alias.pm']
      git(w.repo, 'config', '--local', 'alias.pm', value)
      const listed = await init(ref, ie(), { yes: false, ci: false }, say)
      const out = await init(ref, ie(), { yes: true, ci: false }, say)
      for (const { notes } of [listed, out]) assert.equal(notes.filter(note => note.includes(look) && note.includes('skip "…"')).length, 1, notes.join('\n'))
      // The one init replaced (its record says so), which git then does not take back.
      git(w.repo, 'config', '--local', '--unset', 'alias.pm')
      await init(ref, ie({ now: Date.now() + 1000 }), { yes: true, ci: false }, say)
      const log = await readLog(w.env)
      Object.assign(log.entries.find(e => e.kind === 'alias')!, { existed: true, before: value })
      writeFileSync(paths(w.env).installLog, JSON.stringify(log))
      const run = fakeClaude(w.home, hostWith())
      await uninstall(ref, ie({ run: async (argv, cwd, ms) => (argv.includes(value) ? null : run(argv, cwd, ms)) }), { yes: true, hooksOnly: false }, say)
      const backups = join(paths(w.env).home, 'backups')
      const copy = readdirSync(backups, { recursive: true }).map(one => join(backups, String(one))).find(file => file.endsWith('-git-alias-pm.txt') && said.join('\n').includes(ct('init.howAlias', { copy: file })))
      assert.ok(copy && readFileSync(copy, 'utf8') === `${value}\n`, said.join('\n'))
      assert.ok(!JSON.stringify([said, listed, out]).includes('acme-key-of-mine'), said.join('\n'))
    })

    test('init run twice adds nothing twice, and uninstall still gives back the first state', async () => {
      write(join(w.repo, 'CLAUDE.md'), '# Acme\n')
      const before = snapshot(w.home, w.repo)
      await init(ref, ie(), { yes: true, ci: false }, say)
      const once = snapshot(w.home, w.repo)
      await init(ref, ie({ now: Date.now() + 1000 }), { yes: true, ci: false }, say)
      assert.deepEqual(snapshot(w.home, w.repo), once)
      await uninstall(ref, ie(), { yes: true, hooksOnly: false }, say)
      assert.deepEqual(snapshot(w.home, w.repo), before)
    })

    // ── T-120: the log of what init changed, where it cannot be read ──

    const logWords = (reason: string) => ct('install.logUnread', { file: paths(w.env).installLog, reason })
    for (const [name, isShut] of [['cannot be opened right now', true], ['is damaged', false]] as const) {
      test(`init and uninstall change nothing, and say so, while the log of what init changed ${name} (T-120)`, async () => {
        const logFile = paths(w.env).installLog
        await init(ref, ie(), { yes: true, ci: false }, say)
        if (!isShut) writeFileSync(logFile, readFileSync(logFile, 'utf8').slice(0, 200))
        const log = readFileSync(logFile, 'utf8')
        const before = snapshot(w.home, w.repo)
        const restore = patchFs(fsp => {
          const read = fsp.readFile as unknown as (...args: unknown[]) => Promise<unknown>
          Object.assign(fsp, { readFile: async (...args: unknown[]) => (isShut && args[0] === logFile ? Promise.reject(Object.assign(new Error('EBUSY: resource busy'), { code: 'EBUSY' })) : read(...args)) })
        })
        try {
          for (const yes of [false, true]) {
            said = []
            const out = await init(ref, ie({ self: [newer()] }), { yes, ci: false }, say)
            assert.equal(out.failed.length, 1)
            assert.deepEqual(out.notes, out.failed)
            assert.deepEqual([out.applied, out.changes], [[], []])
            assert.deepEqual(said, out.failed)
            assert.ok(out.failed[0]!.includes(logFile), out.failed[0])
            if (isShut) assert.equal(out.failed[0], logWords('EBUSY: resource busy'))
            assert.match(out.failed[0]!, lang === 'en' ? /^The record of what init changed, .+, cannot be read \(.+\)\. .*it stops here/ : /^讀不到 init 改過哪些設定的紀錄檔 .+（.+）。.*先停在這裡/)
            await assert.rejects(uninstall(ref, ie(), { yes, hooksOnly: false }, say), { message: out.failed[0] })
          }
        } finally {
          restore()
        }
        assert.equal(readFileSync(logFile, 'utf8'), log)
        assert.deepEqual(snapshot(w.home, w.repo), before)
      })
    }

    test('uninstall --json says that the log cannot be read, for the desktop mod to show (T-120)', { timeout: 60_000 }, () => {
      mkdirSync(join(paths(w.env).installLog, '..'), { recursive: true })
      writeFileSync(paths(w.env).installLog, '{ "entries": [')
      const { command, args } = serverCommand('uninstall', '--yes', '--json')
      const ran = spawnSync(command, args, { cwd: w.repo, env: { ...w.env, PROJECT_PM_LANG: lang }, encoding: 'utf8', windowsHide: true })
      assert.equal(ran.status, 1, ran.stderr)
      const out = JSON.parse(ran.stdout) as { undone: number; failed: string[] }
      assert.equal(out.undone, 0)
      assert.equal(out.failed.length, 1)
      assert.ok(out.failed[0]!.includes(paths(w.env).installLog), out.failed[0])
      assert.equal(readFileSync(paths(w.env).installLog, 'utf8'), '{ "entries": [')
    })

    // ── T-122: a file init changes, where it cannot be read ──

    /** Every file of `shut` cannot be opened, until restored. */
    const shutFiles = (isShut: (file: string) => boolean) =>
      patchFs(fsp => {
        const read = fsp.readFile as unknown as (...args: unknown[]) => Promise<unknown>
        Object.assign(fsp, { readFile: async (...args: unknown[]) => (isShut(String(args[0])) ? Promise.reject(Object.assign(new Error('EBUSY: resource busy'), { code: 'EBUSY' })) : read(...args)) })
      })
    const unreadWords = (file: string) => ct('install.fileUnread', { file, reason: ct('install.reasonBusy') })
    /** The files init writes to, and what a person may have in each. */
    const targets = (): [string, string][] => [
      [join(w.repo, 'CLAUDE.md'), '# Acme rules\n'],
      [join(claude(), 'settings.json'), '{ "model": "opus" }\n'],
      [join(claude(), 'skills', 'project-pm', 'SKILL.md'), '# An Acme skill\n'],
      [join(w.repo, '.git', 'hooks', 'pre-push'), '#!/bin/sh\nnpm run lint\n'],
      [join(w.repo, '.github', 'workflows', 'project-pm-qa.yml'), 'name: Acme checks\n'],
    ]

    test('a file that cannot be read stops init before anything is changed, and is named with why (T-122)', async () => {
      for (const [file, text] of targets()) write(file, text)
      const before = snapshot(w.home, w.repo)
      for (const [file] of targets()) {
        const restore = shutFiles(one => one === file)
        try {
          for (const yes of [false, true]) {
            said = []
            const out = await init(ref, ie(), { yes, ci: true }, say)
            assert.deepEqual(out, { applied: [], notes: [unreadWords(file)], failed: [unreadWords(file)], changes: [] })
            assert.deepEqual(said, [unreadWords(file)])
          }
        } finally {
          restore()
        }
        assert.deepEqual(snapshot(w.home, w.repo), before)
        assert.ok(!existsSync(paths(w.env).installLog))
      }
      assert.match(unreadWords('X'), lang === 'en' ? /^X is there but cannot be read \(another program is using it\)\. .*it stops here/ : /^X 在，但是讀不到內容（別的程式正在使用它）。.*先停在這裡/)
    })

    test('a file that cannot be read stops an update too, and uninstall, with the setup as it was (T-122)', async () => {
      const [ours] = [targets().filter(([file]) => !file.endsWith('SKILL.md') && !file.endsWith('.yml'))]
      for (const [file, text] of ours) write(file, text)
      const before = snapshot(w.home, w.repo)
      await init(ref, ie(), { yes: true, ci: true }, say)
      const setUp = snapshot(w.home, w.repo)
      const log = readFileSync(paths(w.env).installLog, 'utf8')
      for (const [file] of targets()) {
        const restore = shutFiles(one => one === file)
        try {
          for (const yes of [false, true]) {
            assert.deepEqual((await init(ref, ie({ self: [newer()] }), { yes, ci: true }, say)).failed, [unreadWords(file)])
            said = []
            await assert.rejects(uninstall(ref, ie(), { yes, hooksOnly: false }, say), { message: unreadWords(file) })
            assert.deepEqual(said, [])
          }
        } finally {
          restore()
        }
        assert.deepEqual(snapshot(w.home, w.repo), setUp)
        assert.equal(readFileSync(paths(w.env).installLog, 'utf8'), log)
      }
      await uninstall(ref, ie(), { yes: true, hooksOnly: false }, say)
      assert.deepEqual(snapshot(w.home, w.repo), before)
    })

    test('a file that cannot be read any more once init has begun is not written over either (T-122)', async () => {
      const [file, text] = targets()[0]!
      write(file, text)
      let reads = 0
      const restore = shutFiles(one => one === file && ++reads > 1)
      let out: Awaited<ReturnType<typeof init>>
      try {
        out = await init(ref, ie(), { yes: true, ci: false }, say)
      } finally {
        restore()
      }
      assert.equal(out.failed.length, 1)
      assert.ok(out.failed[0]!.includes(unreadWords(file)), out.failed[0])
      assert.equal(readFileSync(file, 'utf8'), text)
      assert.ok(!(await readLog(w.env)).entries.some(e => e.kind === 'text'))
    })

    test('a file another program had open for a moment only does not stop init (T-122)', async () => {
      write(...targets()[0]!)
      let reads = 0
      const restore = shutFiles(one => one === targets()[0]![0] && ++reads === 1)
      try {
        assert.deepEqual((await init(ref, ie(), { yes: true, ci: false }, say)).failed, [])
      } finally {
        restore()
      }
      assert.equal(readFileSync(targets()[0]![0], 'utf8'), `# Acme rules\n\n${claudeSection()}\n`)
    })

    test('where none of the files is there, init sets up and uninstall takes everything out, as before (T-122)', async () => {
      rmSync(claude(), { recursive: true })
      await roundTrip()
      // A folder where the skill's folder would be is none of ours: said as before, with the rest set up.
      write(join(claude(), 'skills'), 'an Acme file of that name\n')
      const out = await init(ref, ie(), { yes: true, ci: false }, say)
      assert.deepEqual(out.failed.map(text => text.includes('SKILL.md')), [true])
      assert.ok(existsSync(join(w.repo, 'CLAUDE.md')))
    })

    test('init --json and uninstall --json name the file that cannot be read, for the desktop mod to show (T-122)', { timeout: 120_000 }, async t => {
      if (process.env.PROJECT_PM_BIN) return t.skip('a file is made unreadable for the source only')
      const [file, text] = targets()[0]!
      write(file, text)
      await init(ref, ie(), { yes: true, ci: false }, say)
      const setUp = snapshot(w.home, w.repo)
      const shut = `import { syncBuiltinESMExports } from 'node:module'
        const fsp = process.getBuiltinModule('node:fs/promises')
        const read = fsp.readFile
        fsp.readFile = async (...args) => { if (args[0] === ${JSON.stringify(file)}) throw Object.assign(new Error('EBUSY: resource busy'), { code: 'EBUSY' }); return read(...args) }
        syncBuiltinESMExports()`
      for (const words of [['init'], ['init', '--yes'], ['uninstall', '--yes']]) {
        const { command, args } = serverCommand(...words, '--json')
        const ran = spawnSync(command, ['--import', `data:text/javascript,${encodeURIComponent(shut)}`, ...args], { cwd: w.repo, env: { ...w.env, PROJECT_PM_LANG: lang }, encoding: 'utf8', windowsHide: true })
        assert.equal(ran.status, 1, ran.stderr)
        const out = JSON.parse(ran.stdout) as { notes: string[]; failed: string[] }
        assert.deepEqual([out.notes, out.failed], [[unreadWords(file)], [unreadWords(file)]])
      }
      assert.deepEqual(snapshot(w.home, w.repo), setUp)
    })

    test('a log that is JSON but holds no list of changes stops init and uninstall, and is left as it is (T-122)', async () => {
      const logFile = paths(w.env).installLog
      await init(ref, ie(), { yes: true, ci: false }, say)
      const before = snapshot(w.home, w.repo)
      for (const text of ['{}', '[]', `{ "version": "${VERSION}" }`, '{ "entries": {} }', '{ "entries": [null] }']) {
        writeFileSync(logFile, text)
        const why = logWords(ct('install.logDamaged'))
        for (const yes of [false, true]) {
          assert.deepEqual(await init(ref, ie(), { yes, ci: false }, say), { applied: [], notes: [why], failed: [why], changes: [] }, text)
          await assert.rejects(uninstall(ref, ie(), { yes, hooksOnly: false }, say), { message: why }, text)
        }
        assert.equal(readFileSync(logFile, 'utf8'), text)
        assert.deepEqual(snapshot(w.home, w.repo), before)
      }
    })

    const hookFile = () => join(w.repo, '.git', 'hooks', 'pre-push')
    const ownHook = '#!/bin/sh\nnpm run lint\n'
    /** A person's own pre-push hook, init over it, and init's record lost. */
    const loseRecord = async () => {
      write(hookFile(), ownHook)
      chmodSync(hookFile(), 0o755)
      const before = snapshot(join(w.repo, '.git', 'hooks'))
      await init(ref, ie(), { yes: true, ci: false }, say)
      rmSync(paths(w.env).installLog)

      return before
    }

    for (const hooksOnly of [false, true]) {
      test(`with the log gone, uninstall${hooksOnly ? ' --hooks' : ''} still puts back the pre-push hook init moved aside (T-122)`, async () => {
        const before = await loseRecord()
        const setUp = snapshot(w.home, w.repo)
        said = []
        assert.equal(await uninstall(ref, ie(), { yes: false, hooksOnly }, say), 0)
        assert.deepEqual(said, [ct('uninstall.item', { what: ct('init.prepush', { file: hookFile() }) }), ct('uninstall.dryRun')])
        assert.deepEqual(snapshot(w.home, w.repo), setUp)
        assert.equal(await uninstall(ref, ie(), { yes: true, hooksOnly }, say), 1)
        assert.deepEqual(snapshot(join(w.repo, '.git', 'hooks')), before)
        assert.ok(!existsSync(paths(w.env).installLog))
        assert.equal(await uninstall(ref, ie(), { yes: true, hooksOnly }, say), 0)
        assert.equal(readFileSync(hookFile(), 'utf8'), ownHook)
      })
    }

    test('with the log gone and init run again, uninstall puts the hook moved aside back too (T-122)', async () => {
      const before = await loseRecord()
      await init(ref, ie(), { yes: true, ci: false }, say)
      assert.equal(readFileSync(`${hookFile()}.local`, 'utf8'), ownHook)
      await uninstall(ref, ie(), { yes: true, hooksOnly: false }, say)
      assert.deepEqual(snapshot(join(w.repo, '.git', 'hooks')), before)
    })

    test('with the log gone, a pre-push hook that is not init\'s to the letter is left as it is, and so is the one beside it (T-122)', async () => {
      await loseRecord()
      const ours = readFileSync(hookFile(), 'utf8')
      const left = async (hook: string | null) => {
        if (hook === null) rmSync(hookFile())
        else writeFileSync(hookFile(), hook)
        const setUp = snapshot(w.home, w.repo)
        said = []
        assert.equal(await uninstall(ref, ie(), { yes: true, hooksOnly: false }, say), 0)
        assert.deepEqual(said, [ct('uninstall.nothing')])
        assert.deepEqual(snapshot(w.home, w.repo), setUp)
      }
      for (const hook of [`${ours}npm run acme-check\n`, ours.replace('input=$(cat)', 'input=$(cat)\necho Acme'), '#!/bin/sh\nnpm test\n', null]) await left(hook)
      // Nothing was moved aside for it: there is nothing to put back.
      rmSync(`${hookFile()}.local`)
      await left(ours)
    })

    test('with the log gone, a hook in a folder outside the project is left: other projects may use it too (T-122)', async () => {
      const folder = join(w.root, 'acme-hooks')
      git(w.repo, 'config', 'core.hooksPath', '../acme-hooks')
      write(join(folder, 'pre-push'), ownHook)
      await init(ref, ie(), { yes: true, ci: false }, say)
      rmSync(paths(w.env).installLog)
      const setUp = snapshot(folder)
      assert.equal(await uninstall(ref, ie(), { yes: true, hooksOnly: false }, say), 0)
      assert.deepEqual(snapshot(folder), setUp)
    })

    // ── T-126: what is a person's own is never lost, and what could not be undone is said ──

    /** Settings of a person's who has `version` of the mod from a marketplace. */
    const withMod = (version: string) => {
      write(join(claude(), 'plugins', 'installed_plugins.json'), JSON.stringify({ version: 2, plugins: { 'project-pm@acme-market': [{ scope: 'user', version }] } }))

      return JSON.stringify({ model: 'opus', enabledPlugins: { 'project-pm@acme-market': true } }, null, 2)
    }

    for (const [name, text] of [['cut off', '{ "model": "opus", "enabledPlugins": { "project-pm@acme-market": tr'], ['no settings', '["opus"]']] as const) {
      test(`Claude Code settings that are ${name} stop init before anything is changed, and are not taken for a machine without the mod (T-126)`, async () => {
        withMod('1.0.0')
        const settings = join(claude(), 'settings.json')
        write(settings, text)
        const before = snapshot(w.home, w.repo)
        for (const yes of [false, true]) {
          said = []
          const out = await init(ref, ie(), { yes, ci: false }, say)
          assert.deepEqual([out.applied, out.changes], [[], []])
          assert.equal(out.failed.length, 1)
          assert.deepEqual([out.notes, said], [out.failed, out.failed])
          assert.ok(out.failed[0]!.includes(settings), out.failed[0])
          assert.match(out.failed[0]!, lang === 'en' ? /cannot be understood.*it stops here.*left as it was.*Open it/ : /讀不懂.*先停在這裡.*沒有被改動.*請打開它/)
        }
        assert.deepEqual(snapshot(w.home, w.repo), before)
        assert.ok(!existsSync(paths(w.env).installLog))
      })
    }

    test('an older mod is seen where the settings were shut for a moment, or start with a byte order mark (T-126)', async () => {
      const settings = join(claude(), 'settings.json')
      write(settings, withMod('1.0.0'))
      const fs = createRequire(import.meta.url)('node:fs') as { readFileSync: (...args: unknown[]) => unknown }
      const read = fs.readFileSync
      let looks = 0
      fs.readFileSync = (...args) => {
        if (args[0] === settings && ++looks) throw Object.assign(new Error('EBUSY: resource busy'), { code: 'EBUSY' })

        return read(...args)
      }
      syncBuiltinESMExports()
      const plan = await init(ref, ie(), { yes: false, ci: false }, say).finally(() => {
        fs.readFileSync = read
        syncBuiltinESMExports()
      })
      write(settings, `\uFEFF${withMod('1.0.0')}`)
      for (const out of [plan, await init(ref, ie(), { yes: false, ci: false }, say)]) {
        assert.deepEqual(out.failed, [])
        assert.ok(out.notes.includes(ct('init.modInstalled')), out.notes.join('\n'))
        assert.ok(!out.changes.some(text => text.includes('mcp add') || text.includes(settings)), out.changes.join('\n'))
      }
    })

    /** `file` as a link to `target`, which the system refuses to look at with `code` (made up: an account may not be let make links). */
    const shutLink = (file: string, target: string, code: string) =>
      patchFs(fsp => {
        const real = { ...fsp } as unknown as Record<string, (...args: unknown[]) => Promise<unknown>>
        const refuse = () => Promise.reject(Object.assign(new Error(`${code}: test`), { code }))
        const stand = (name: string, self: () => Promise<unknown>) => ({ [name]: async (...args: unknown[]) => (args[0] === file ? self() : args[0] === target ? refuse() : real[name]!(...args)) })
        Object.assign(fsp, stand('lstat', async () => ({ isSymbolicLink: () => true, isDirectory: () => false, isFile: () => false })), stand('readlink', async () => target), stand('stat', refuse), stand('realpath', refuse), stand('readFile', refuse), stand('copyFile', refuse))
      })

    test('a link whose target may not be looked at is not called broken: init and uninstall stop, with why (T-126)', async () => {
      const files = [join(w.repo, 'CLAUDE.md'), join(claude(), 'settings.json')]
      const target = join(w.root, 'acme-shut', 'notes.md')
      for (const file of files) if (!existsSync(file)) write(file, '# Acme rules\n')
      for (const setUp of [false, true]) {
        if (setUp) await init(ref, ie(), { yes: true, ci: false }, say)
        const before = snapshot(w.home, w.repo)
        for (const file of files) {
          const words = (code: string) => ct('link.unread', { file, target, reason: `${code}: test` })
          for (const code of ['EACCES', 'EPERM', 'EBUSY']) {
            const restore = shutLink(file, target, code)
            try {
              const out = await init(ref, ie(), { yes: true, ci: false }, say)
              assert.deepEqual(out, { applied: [], notes: [words(code)], failed: [words(code)], changes: [] })
              if (setUp) await assert.rejects(uninstall(ref, ie(), { yes: true, hooksOnly: false }, say), { message: words(code) })
            } finally {
              restore()
            }
            assert.deepEqual(snapshot(w.home, w.repo), before)
          }
          // One that is not there, or is no file, is a broken link as before.
          const restore = shutLink(file, target, 'ENOENT')
          try {
            assert.deepEqual((await init(ref, ie(), { yes: true, ci: false }, say)).failed, [ct('init.brokenLink', { reason: ct('link.broken', { file, target }) })])
          } finally {
            restore()
          }
        }
      }
      assert.match(ct('link.unread', { file: 'X', target: 'Y', reason: 'Z' }), lang === 'en' ? /^X is a link, but what it leads to, Y, cannot be looked at \(Z\).*It stops here.*your account/ : /^X 是連結，但是它指到的 Y 現在看不到（Z）.*先停在這裡.*你的帳號/)
    })

    const localHook = () => `${hookFile()}.local`
    const secondHook = '#!/bin/sh\nnpm run acme-check\n'

    test('init moves no hook over a pre-push.local that is there: both stay, the rest is set up, and it is said (T-126)', async () => {
      write(hookFile(), ownHook)
      write(localHook(), secondHook)
      const before = snapshot(w.home, w.repo)
      const why = ct('init.hookTaken', { file: hookFile(), aside: localHook() })
      for (const yes of [false, true]) {
        const out = await init(ref, ie(), { yes, ci: false }, say)
        assert.deepEqual(out.failed, [])
        assert.ok(out.notes.includes(why), out.notes.join('\n'))
        assert.ok(!out.changes.some(text => text.includes('pre-push')), out.changes.join('\n'))
        assert.deepEqual([readFileSync(hookFile(), 'utf8'), readFileSync(localHook(), 'utf8')], [ownHook, secondHook])
      }
      assert.ok(existsSync(join(w.repo, 'CLAUDE.md')))
      assert.match(why, lang === 'en' ? /neither was touched.*was not put in.*run init again/ : /兩個都沒有動.*沒有裝上.*再執行一次 init/)
      await uninstall(ref, ie(), { yes: true, hooksOnly: false }, say)
      assert.deepEqual(snapshot(w.home, w.repo), before)
    })

    test('a pre-push.local that comes between init\'s look and its change is not written over either (T-126)', async () => {
      write(hookFile(), ownHook)
      const run = fakeClaude(w.home, hostWith())
      const late: InstallEnv['run'] = async (argv, cwd, ms) => {
        if (argv[1] === 'mcp' && argv[2] === 'add') write(localHook(), secondHook)

        return run(argv, cwd, ms)
      }
      const out = await init(ref, ie({ run: late }), { yes: true, ci: false }, say)
      assert.equal(out.failed.length, 1)
      assert.ok(out.failed[0]!.includes(ct('init.hookTaken', { file: hookFile(), aside: localHook() })), out.failed[0])
      assert.deepEqual([readFileSync(hookFile(), 'utf8'), readFileSync(localHook(), 'utf8')], [ownHook, secondHook])
    })

    /**
     * init over a person's hook, where putting init's own in its place fails: its writing, or (where a system has modes)
     * its chmod. `meanwhile` runs right before that, and `isStuck` keeps the person's from getting its name back too.
     */
    const failingHook = async (what: 'write' | 'chmod', { meanwhile = () => {}, isStuck = false } = {}) => {
      const refused = () => Promise.reject(Object.assign(new Error('EIO: i/o error'), { code: 'EIO' }))
      const platform = Object.getOwnPropertyDescriptor(process, 'platform')!
      const restore = patchFs(fsp => {
        const [rename, chmod] = [fsp.rename, fsp.chmod] as unknown as ((...args: unknown[]) => Promise<unknown>)[]
        Object.assign(fsp, {
          rename: async (from: string, to: string) => {
            if (to !== hookFile()) return rename!(from, to)
            if (from === localHook()) return isStuck ? refused() : rename!(from, to)
            if (what === 'chmod') return rename!(from, to)
            meanwhile()

            return refused()
          },
          chmod: async (file: string, mode: number) => {
            if (what !== 'chmod' || file !== hookFile()) return chmod!(file, mode)
            meanwhile()

            return refused()
          },
        })
      })
      if (what === 'chmod') Object.defineProperty(process, 'platform', { ...platform, value: 'linux' })
      said = []
      try {
        return await init(ref, ie(), { yes: true, ci: false }, say)
      } finally {
        Object.defineProperty(process, 'platform', platform)
        restore()
      }
    }
    const hookDir = () => snapshot(join(w.repo, '.git', 'hooks'))

    for (const what of ['write', 'chmod'] as const) {
      test(`a person's hook gets its name back where init's own cannot be put in its place (${what}, T-126)`, async () => {
        write(hookFile(), ownHook)
        chmodSync(hookFile(), 0o755)
        const before = hookDir()
        const out = await failingHook(what)
        assert.equal(out.failed.length, 1, out.failed.join('\n'))
        assert.ok(out.failed[0]!.includes('EIO: i/o error'), out.failed[0])
        assert.deepEqual(hookDir(), before)
        // Neither is there anything of it to undo, nor in the way of the next init.
        assert.ok(!(await readLog(w.env)).entries.some(e => e.kind === 'prepush'))
        assert.deepEqual((await init(ref, ie(), { yes: true, ci: false }, say)).failed, [])
        assert.equal(readFileSync(localHook(), 'utf8'), ownHook)
        await uninstall(ref, ie(), { yes: true, hooksOnly: false }, say)
        assert.deepEqual(hookDir(), before)
      })

      test(`where it cannot get its name back either, it is said where the hook is and how to name it (${what}, T-126)`, async () => {
        write(hookFile(), ownHook)
        const out = await failingHook(what, { isStuck: true })
        const why = ct('init.asideStuck', { aside: localHook(), file: hookFile(), reason: 'EIO: i/o error' })
        assert.match(why, lang === 'en' ? /a push does not run it\. Rename it to / : /push 時不會執行它。請把它改名成/)
        assert.equal(out.failed.length, 1)
        assert.ok(out.failed[0]!.includes(why) && said.join('\n').includes(why), out.failed[0])
        assert.equal(readFileSync(localHook(), 'utf8'), ownHook)
      })

      test(`a pre-push that appeared meanwhile is not written over by the person's that was moved aside (${what}, T-126)`, async () => {
        write(hookFile(), ownHook)
        const out = await failingHook(what, { meanwhile: () => write(hookFile(), secondHook) })
        assert.deepEqual([readFileSync(hookFile(), 'utf8'), readFileSync(localHook(), 'utf8')], [secondHook, ownHook])
        assert.equal(out.failed.length, 1)
        assert.ok(out.failed[0]!.includes(ct('uninstall.asideStays', { aside: localHook(), file: hookFile() })), out.failed[0])
      })
    }

    test('init\'s hook may be executed from the moment it has its name, at a first setup and at an update (T-125)', async () => {
      const platform = Object.getOwnPropertyDescriptor(process, 'platform')!
      const modes = new Map<string, number>()
      const named: (number | undefined)[] = []
      const restore = patchFs(fsp => {
        const [rename, chmod] = [fsp.rename, fsp.chmod] as unknown as ((...args: unknown[]) => Promise<unknown>)[]
        Object.assign(fsp, {
          rename: async (from: string, to: string) => {
            if (to === hookFile()) named.push(modes.get(from))

            return rename!(from, to)
          },
          chmod: async (file: string, mode: number) => {
            modes.set(file, mode)

            return chmod!(file, mode)
          },
        })
      })
      Object.defineProperty(process, 'platform', { ...platform, value: 'linux' })
      try {
        for (const self of [older(), newer()]) assert.deepEqual((await init(ref, ie({ self: [self] }), { yes: true, ci: false }, say)).failed, [])
      } finally {
        Object.defineProperty(process, 'platform', platform)
        restore()
      }
      assert.deepEqual(named, [0o755, 0o755])
      assert.ok(readFileSync(hookFile(), 'utf8').includes('check pre-push'))
    })

    for (const isInFile of [true, false]) {
      test(`uninstall does not take a Claude Code that gives no answer in time for one without our server (${isInFile ? 'its file shows it' : 'nor does its file say'}, T-125)`, async () => {
        const real = fakeClaude(w.home, hostWith())
        assert.deepEqual((await init(ref, ie(), { yes: true, ci: false }, say)).failed, [])
        if (!isInFile) write(join(w.home, '.claude.json'), '{}\n')
        const clock = Date.now
        const run: InstallEnv['run'] = async (argv, cwd, ms) => {
          if (argv[0] !== 'claude' || !['get', 'remove'].includes(argv[2]!)) return real(argv, cwd, ms)
          const at = Date.now() + (ms ?? 0)
          Date.now = () => at

          return null
        }
        said = []
        await uninstall(ref, ie({ run }), { yes: true, hooksOnly: false }, say).finally(() => (Date.now = clock))
        assert.deepEqual((await readLog(w.env)).entries.map(e => e.kind), ['mcp'])
        assert.ok(said.join('\n').includes(ct('uninstall.mcpLeft', { command: 'claude mcp remove --scope user project-pm' })), said.join('\n'))
        // Once Claude Code answers, it is taken out, and nothing is left.
        await uninstall(ref, ie(), { yes: true, hooksOnly: false }, say)
        assert.deepEqual((await readLog(w.env)).entries, [])
        assert.ok(!readFileSync(join(w.home, '.claude.json'), 'utf8').includes('project-pm'))
      })
    }

    /**
     * init while another program is at the hooks too: `at` runs once, right before init gives the file `from` (null: any)
     * the name `to`, by whichever call. `hasLinks`: whether a file may have two names there, as it may not on FAT.
     */
    const withAnother = async (from: string | null, to: string, at: () => void, { hasLinks = true, before = async () => {}, nth = 1 }: { hasLinks?: boolean; before?: () => Promise<void>; nth?: number } = {}) => {
      let isDone = false
      let times = 0
      const restore = patchFs(fsp => {
        for (const name of ['rename', 'link', 'copyFile', 'symlink'] as const) {
          const real = fsp[name] as unknown as (...args: unknown[]) => Promise<unknown>
          Object.assign(fsp, {
            [name]: async (...args: unknown[]) => {
              if (name === 'link' && !hasLinks) throw Object.assign(new Error('EPERM: operation not permitted, link'), { code: 'EPERM' })
              if (!isDone && args[1] === to && args[0] !== to && (from === null || args[0] === from) && ++times === nth) {
                isDone = true
                at()
              }

              return real(...args)
            },
          })
        }
      })
      said = []
      try {
        await before()

        return await init(ref, ie(), { yes: true, ci: false }, say)
      } finally {
        restore()
        assert.ok(isDone, 'the other program never got its turn')
      }
    }
    const hookNames = () => readdirSync(join(w.repo, '.git', 'hooks')).filter(name => name.startsWith('pre-push') && !name.endsWith('.sample')).sort()

    test('a pre-push.local that appears while init waits to move the hook is not written over (T-127)', async () => {
      write(hookFile(), ownHook)
      // From the future: init waits its longest.
      utimesSync(hookFile(), new Date(), new Date(Date.now() + 3_600_000))
      const real = globalThis.setTimeout
      let waits = 0
      globalThis.setTimeout = ((fn: () => void, ms?: number, ...rest: unknown[]) => {
        if (ms === 150 && !waits++) write(localHook(), secondHook)

        return (real as (...args: unknown[]) => unknown)(fn, ms, ...rest)
      }) as unknown as typeof setTimeout
      const out = await init(ref, ie(), { yes: true, ci: false }, say).finally(() => (globalThis.setTimeout = real))
      assert.equal(waits, 1)
      assert.deepEqual([readFileSync(hookFile(), 'utf8'), readFileSync(localHook(), 'utf8')], [ownHook, secondHook])
      assert.equal(out.failed.length, 1)
      assert.ok(out.failed[0]!.includes(ct('init.hookTaken', { file: hookFile(), aside: localHook() })), out.failed[0])
      assert.deepEqual(hookNames(), ['pre-push', 'pre-push.local'])
    })

    for (const hasLinks of [true, false]) {
      const where = hasLinks ? '' : ', where a file has one name only'

      test(`a pre-push.local that appears right as init moves the hook is not written over (T-127${where})`, async () => {
        write(hookFile(), ownHook)
        const out = await withAnother(hookFile(), localHook(), () => write(localHook(), secondHook), { hasLinks })
        assert.deepEqual([readFileSync(hookFile(), 'utf8'), readFileSync(localHook(), 'utf8')], [ownHook, secondHook])
        assert.equal(out.failed.length, 1)
        assert.ok(out.failed[0]!.includes(ct('init.hookTaken', { file: hookFile(), aside: localHook() })), out.failed[0])
        assert.deepEqual(hookNames(), ['pre-push', 'pre-push.local'])
      })

      test(`a pre-push that appears after init moved the hook aside is not written over, and it is said where both are (T-127${where})`, async () => {
        write(hookFile(), ownHook)
        const out = await withAnother(null, hookFile(), () => write(hookFile(), secondHook), { hasLinks })
        assert.deepEqual([readFileSync(hookFile(), 'utf8'), readFileSync(localHook(), 'utf8')], [secondHook, ownHook])
        assert.equal(out.failed.length, 1)
        assert.ok(out.failed[0]!.includes(ct('uninstall.asideStays', { aside: localHook(), file: hookFile() })), out.failed[0])
        assert.deepEqual(hookNames(), ['pre-push', 'pre-push.local'])
      })

      test(`a pre-push that appears where there was none is not written over, and it is said what to do (T-127${where})`, async () => {
        const out = await withAnother(null, hookFile(), () => write(hookFile(), secondHook), { hasLinks })
        assert.equal(readFileSync(hookFile(), 'utf8'), secondHook)
        const why = ct('init.hookAppeared', { file: hookFile() })
        assert.match(why, lang === 'en' ? /was not touched.*was not put in\. Run init again/ : /沒有動它.*沒有裝上。請再執行一次 init/)
        assert.equal(out.failed.length, 1)
        assert.ok(out.failed[0]!.includes(why), out.failed[0])
        assert.deepEqual(hookNames(), ['pre-push'])
        // Done as said: both run, and both come back.
        assert.deepEqual((await init(ref, ie(), { yes: true, ci: false }, say)).failed, [])
        assert.equal(readFileSync(localHook(), 'utf8'), secondHook)
      })

      test(`a hook moved aside keeps its time and mode, and goes back, also with the log lost (T-127${where})`, async () => {
        for (const isLost of [false, true]) {
          write(hookFile(), ownHook)
          chmodSync(hookFile(), 0o755)
          const [before, { mtimeMs }] = [hookDir(), statSync(hookFile())]
          await withAnother(hookFile(), localHook(), () => {}, { hasLinks })
          assert.ok(Math.abs(statSync(localHook()).mtimeMs - mtimeMs) < 10)
          assert.deepEqual(hookNames(), ['pre-push', 'pre-push.local'])
          if (isLost) rmSync(paths(w.env).installLog)
          await uninstall(ref, ie(), { yes: true, hooksOnly: false }, say)
          assert.deepEqual(hookDir(), before)
        }
      })
    }

    test('a pre-push written at the last moment, just as init\'s own takes its place, is not lost (T-127)', async () => {
      for (const hadOwn of [true, false]) {
        rmSync(localHook(), { force: true })
        if (hadOwn) write(hookFile(), ownHook)
        else rmSync(hookFile(), { force: true })
        let isDone = false
        const restore = patchFs(fsp => {
          const real = fsp.rename as unknown as (...args: unknown[]) => Promise<unknown>
          Object.assign(fsp, {
            rename: async (...args: unknown[]) => {
              if (!isDone && args[1] === hookFile()) {
                isDone = true
                write(hookFile(), secondHook)
              }

              return real(...args)
            },
          })
        })
        const out = await init(ref, ie(), { yes: true, ci: false }, say).finally(restore)
        assert.ok(isDone)
        assert.ok(out.failed.length)
        assert.equal(readFileSync(hookFile(), 'utf8'), secondHook)
        if (hadOwn) assert.equal(readFileSync(localHook(), 'utf8'), ownHook)
        assert.deepEqual(hookNames(), hadOwn ? ['pre-push', 'pre-push.local'] : ['pre-push'])
      }
    })

    test('an update that cannot put its hook in does not delete one that appeared meanwhile (T-127)', async () => {
      await init(ref, ie(), { yes: true, ci: false }, say)
      rmSync(hookFile())
      const out = await withAnother(null, hookFile(), () => write(hookFile(), secondHook))
      assert.ok(out.failed.length)
      assert.equal(existsSync(hookFile()) && readFileSync(hookFile(), 'utf8'), secondHook)
      assert.deepEqual(hookNames(), ['pre-push'])
    })

    test('a failed update does not write over a hook that has taken the place of init\'s meanwhile (T-127)', async () => {
      await init(ref, ie({ self: [older()] }), { yes: true, ci: false }, say)
      const was = readFileSync(hookFile(), 'utf8')
      const run = fakeClaude(w.home, hostWith())
      const unlisted: InstallEnv['run'] = async (argv, cwd, ms) => {
        if (argv[1] !== 'mcp' || argv[2] !== 'list') return run(argv, cwd, ms)
        write(hookFile(), secondHook)

        return 'nothing'
      }
      const out = await init(ref, ie({ self: [newer()], run: unlisted }), { yes: true, ci: false }, say)
      assert.equal(readFileSync(hookFile(), 'utf8'), secondHook)
      const line = out.failed.at(-1)!.split('\n').find(one => one.startsWith(`• ${hookFile()}`))!
      assert.ok(line?.includes(ct('init.otherHook')), out.failed.join('\n'))
      const copy = new RegExp(lang === 'en' ? 'is in (.+): put that' : '內容在 (.+)，請用它').exec(line)![1]!
      assert.equal(readFileSync(copy, 'utf8'), was)
    })

    /** Another program's hook takes the place of the one at hookFile(): written into it, or renamed over it. */
    const takesPlace = (how: 'written' | 'renamed') => () => {
      if (how === 'written') return writeFileSync(hookFile(), secondHook)
      write(join(w.root, 'acme-second'), secondHook)
      renameSync(join(w.root, 'acme-second'), hookFile())
    }
    /** Runs `what` with `at` once, right after the hook was read for the nth time since `isOn` holds. */
    const afterRead = async <T>(nth: number, at: () => void, what: () => Promise<T>, isOn = () => true): Promise<T> => {
      let reads = 0
      const restore = patchFs(fsp => {
        const real = fsp.readFile as unknown as (...args: unknown[]) => Promise<unknown>
        Object.assign(fsp, {
          readFile: async (...args: unknown[]) => {
            const got = await real(...args)
            if (args[0] === hookFile() && isOn() && ++reads === nth) at()

            return got
          },
        })
      })
      try {
        return await what()
      } finally {
        restore()
        assert.ok(reads >= nth, 'the other program never got its turn')
      }
    }

    // On Windows an update first puts the text the hook has in its place, to learn whether it can be replaced (T-257): each
    // of these is tried in the middle of that, and in the middle of the update proper.
    const turns = process.platform === 'win32' ? [1, 2] : [1]
    for (const turn of turns)
      for (const how of ['written', 'renamed'] as const)
        test(`an update does not write over a hook that takes the place of init's while it works (${how}, ${turn}, T-127)`, async () => {
          await init(ref, ie({ self: [older()] }), { yes: true, ci: false }, say)
          // Read for the list, for the way back, and right before it is changed; on Windows twice more, before the way back.
          const out = await afterRead(turns.length === 1 ? 3 : turn === 1 ? 2 : 5, takesPlace(how), () => init(ref, ie({ self: [newer()] }), { yes: true, ci: false }, say))
          assert.equal(readFileSync(hookFile(), 'utf8'), secondHook)
          assert.ok(out.failed[0]!.includes(ct('init.hookAppeared', { file: hookFile() })), out.failed.join('\n'))
          // This run changed nothing there, so there is nothing of it to put back.
          assert.equal(out.failed.at(-1), ct('init.rolledBack'))
          assert.deepEqual(hookNames(), ['pre-push'])
          // Done as said: both run.
          assert.deepEqual((await init(ref, ie({ self: [newer()] }), { yes: true, ci: false }, say)).failed, [])
          assert.equal(readFileSync(localHook(), 'utf8'), secondHook)
        })

    for (const how of ['written', 'renamed'] as const) {
      test(`nor does the way back from an update that failed (${how}, T-127)`, async () => {
        await init(ref, ie({ self: [older()] }), { yes: true, ci: false }, say)
        const was = readFileSync(hookFile(), 'utf8')
        let isBack = false
        const run = fakeClaude(w.home, hostWith())
        const unlisted: InstallEnv['run'] = async (argv, cwd, ms) => (argv[1] === 'mcp' && argv[2] === 'list' ? ((isBack = true), 'nothing') : run(argv, cwd, ms))
        const out = await afterRead(1, takesPlace(how), () => init(ref, ie({ self: [newer()], run: unlisted }), { yes: true, ci: false }, say), () => isBack)
        assert.equal(readFileSync(hookFile(), 'utf8'), secondHook)
        const line = out.failed.at(-1)!.split('\n').find(one => one.startsWith(`• ${hookFile()}`))!
        assert.ok(line?.includes(ct('init.otherHook')), out.failed.join('\n'))
        const copy = new RegExp(lang === 'en' ? 'is in (.+): put that' : '內容在 (.+)，請用它').exec(line)![1]!
        assert.equal(readFileSync(copy, 'utf8'), was)
        assert.deepEqual(hookNames(), ['pre-push'])
      })
    }

    for (const nth of turns)
      for (const hasLinks of [true, false])
        test(`nor over one that comes right as init's new one is to take its name (${nth}, T-127${hasLinks ? '' : ', where a file has one name only'})`, async () => {
          await init(ref, ie({ self: [older()] }), { yes: true, ci: false }, say)
          const out = await withAnother(null, hookFile(), () => write(hookFile(), secondHook), { hasLinks, nth })
          assert.equal(readFileSync(hookFile(), 'utf8'), secondHook)
          assert.ok(out.failed[0]!.includes(ct('init.hookAppeared', { file: hookFile() })), out.failed.join('\n'))
          assert.deepEqual(hookNames(), ['pre-push'])
        })

    test('an update has its new hook written before it takes the older one\'s place in one step, so that a push never finds none (T-125, T-257)', async () => {
      await init(ref, ie({ self: [older()] }), { yes: true, ci: false }, say)
      const ready: boolean[] = []
      const gone: string[] = []
      const restore = patchFs(fsp => {
        const rename = fsp.rename as unknown as (...args: unknown[]) => Promise<unknown>
        const remove = fsp.unlink as unknown as (...args: unknown[]) => Promise<unknown>
        Object.assign(fsp, {
          unlink: async (file: string) => {
            if (file === hookFile()) gone.push(file)

            return remove(file)
          },
          rename: async (from: string, to: string) => {
            if (from === hookFile() && to !== from) gone.push(from)
            if (to === hookFile() && to !== from) ready.push(hookNames().some(name => readFileSync(join(w.repo, '.git', 'hooks', name), 'utf8').includes(shCommand([newer()]))))

            return rename(from, to)
          },
        })
      })
      try {
        assert.deepEqual((await init(ref, ie({ self: [newer()] }), { yes: true, ci: false }, say)).failed, [])
      } finally {
        restore()
      }
      assert.deepEqual([ready, gone], [turns.length === 1 ? [true] : [false, true], []])
      assert.deepEqual(hookNames(), ['pre-push'])
    })

    test('an update whose hook cannot take its place leaves the older one there, as it was (T-127)', async () => {
      await init(ref, ie({ self: [older()] }), { yes: true, ci: false }, say)
      const was = hookDir()
      const out = await failingHook('write')
      assert.ok(out.failed[0]!.includes('EIO: i/o error'), out.failed.join('\n'))
      assert.equal(out.failed.at(-1), ct('init.rolledBack'))
      assert.deepEqual(hookDir(), was)
    })

    test('a pre-push.local that appears during an update that fails is not taken for a hook init moved: init\'s check stays (T-127)', async () => {
      await init(ref, ie({ self: [older()] }), { yes: true, ci: false }, say)
      const was = readFileSync(hookFile(), 'utf8')
      const run = fakeClaude(w.home, hostWith())
      const unlisted: InstallEnv['run'] = async (argv, cwd, ms) => {
        if (argv[1] !== 'mcp' || argv[2] !== 'list') return run(argv, cwd, ms)
        write(localHook(), secondHook)

        return 'nothing'
      }
      const out = await init(ref, ie({ self: [newer()], run: unlisted }), { yes: true, ci: false }, say)
      assert.deepEqual([readFileSync(hookFile(), 'utf8'), readFileSync(localHook(), 'utf8')], [was, secondHook])
      assert.equal(out.failed.at(-1), ct('init.rolledBack'))
      assert.deepEqual(hookNames(), ['pre-push', 'pre-push.local'])
    })

    test('a pre-push.local that appears right as an update moves the person\'s hook: it is said once that neither was touched, and not that one was not put back (T-127)', async () => {
      await init(ref, ie(), { yes: true, ci: false }, say)
      write(hookFile(), ownHook)
      const out = await withAnother(hookFile(), localHook(), () => write(localHook(), secondHook))
      assert.deepEqual([readFileSync(hookFile(), 'utf8'), readFileSync(localHook(), 'utf8')], [ownHook, secondHook])
      assert.equal(out.failed.length, 2, out.failed.join('\n'))
      assert.ok(out.failed[0]!.includes(ct('init.hookTaken', { file: hookFile(), aside: localHook() })), out.failed[0])
      assert.equal(out.failed[1], ct('init.rolledBack'))
    })

    test('a hook that is a link is moved aside as a link, and goes back as one (T-127)', async t => {
      const target = join(w.repo, 'acme-hook.sh')
      write(target, ownHook)
      try {
        symlinkSync('../../acme-hook.sh', hookFile())
      } catch {
        return t.skip('this account may not make links here')
      }
      await init(ref, ie(), { yes: true, ci: false }, say)
      assert.ok(!lstatSync(hookFile()).isSymbolicLink())
      assert.equal(readlinkSync(localHook()).replace(/\\/g, '/'), '../../acme-hook.sh')
      assert.equal(readFileSync(target, 'utf8'), ownHook)
      await uninstall(ref, ie(), { yes: true, hooksOnly: false }, say)
      assert.equal(readlinkSync(hookFile()).replace(/\\/g, '/'), '../../acme-hook.sh')
      assert.deepEqual(hookNames(), ['pre-push'])
    })

    /** An update over a hook a person put in the place of init's, that cannot write its own; `isBackRefused` says whether the person's is refused its name that time. */
    const stuckUpdate = async (isBackRefused: (time: number) => boolean, meanwhile = () => {}) => {
      await init(ref, ie(), { yes: true, ci: false }, say)
      write(hookFile(), ownHook)
      let times = 0
      const restore = patchFs(fsp => {
        const real = fsp.rename as unknown as (...args: unknown[]) => Promise<unknown>
        Object.assign(fsp, {
          rename: async (from: string, to: string) => {
            if (to !== hookFile() || (from === localHook() && !isBackRefused(++times))) return real(from, to)
            if (from !== localHook()) meanwhile()
            throw Object.assign(new Error('EIO: i/o error'), { code: 'EIO' })
          },
        })
      })
      said = []
      const out = await init(ref, ie(), { yes: true, ci: false }, say).finally(restore)
      assert.ok(out.failed[0]!.includes('EIO: i/o error'), out.failed[0])

      return { out, asides: [out.failed.join('\n'), said.join('\n')].map(text => text.split(localHook()).length - 1) }
    }

    test('a hook that gets its name back only as a failed update is put back is not said to be left aside (T-127)', async () => {
      const { out, asides } = await stuckUpdate(time => time === 1)
      assert.equal(readFileSync(hookFile(), 'utf8'), ownHook)
      assert.deepEqual(hookNames(), ['pre-push'])
      assert.equal(out.failed.at(-1), ct('init.rolledBack'))
      assert.deepEqual(asides, [0, 0], out.failed.join('\n'))
      assert.doesNotMatch(out.failed.join('\n'), lang === 'en' ? /Rename it/ : /改名成/)
    })

    test('where a failed update leaves the hook aside, that and what to do are said once (T-127)', async () => {
      const { out, asides } = await stuckUpdate(() => true)
      assert.equal(readFileSync(localHook(), 'utf8'), ownHook)
      assert.ok(out.failed.at(-1)!.includes(ct('init.howCopy', { copy: localHook(), file: hookFile() })), out.failed.at(-1))
      assert.ok(!out.failed.includes(ct('init.rolledBack')))
      assert.deepEqual(asides, [1, 1], out.failed.join('\n'))
    })

    test('so it is where another hook has the name by then (T-127)', async () => {
      const { out, asides } = await stuckUpdate(() => true, () => write(hookFile(), secondHook))
      assert.deepEqual([readFileSync(hookFile(), 'utf8'), readFileSync(localHook(), 'utf8')], [secondHook, ownHook])
      assert.ok(out.failed.at(-1)!.includes(ct('uninstall.asideStays', { aside: localHook(), file: hookFile() })), out.failed.at(-1))
      assert.deepEqual(asides, [1, 1], out.failed.join('\n'))
    })

    test('nor does an update that fails there write over it, and it says both (T-126)', async () => {
      await init(ref, ie(), { yes: true, ci: false }, say)
      // The person puts a hook of their own in the place of init's.
      write(hookFile(), ownHook)
      const out = await failingHook('write', { meanwhile: () => write(hookFile(), secondHook) })
      assert.deepEqual([readFileSync(hookFile(), 'utf8'), readFileSync(localHook(), 'utf8')], [secondHook, ownHook])
      const last = out.failed.at(-1)!
      assert.ok(last.includes(ct('uninstall.asideStays', { aside: localHook(), file: hookFile() })), last)
      assert.ok(!last.includes(ct('init.howCopy', { copy: localHook(), file: hookFile() })), last)
    })

    test('a hook moved aside only by a second init goes back at uninstall (T-126)', async () => {
      await init(ref, ie(), { yes: true, ci: false }, say)
      // The person puts a hook of their own in the place of init's.
      write(hookFile(), ownHook)
      chmodSync(hookFile(), 0o755)
      const before = snapshot(join(w.repo, '.git', 'hooks'))
      for (let i = 1; i <= 2; i++) {
        assert.deepEqual((await init(ref, ie({ now: Date.now() + i * 1000 }), { yes: true, ci: false }, say)).failed, [])
        assert.equal(readFileSync(localHook(), 'utf8'), ownHook)
      }
      await uninstall(ref, ie(), { yes: true, hooksOnly: false }, say)
      assert.deepEqual(snapshot(join(w.repo, '.git', 'hooks')), before)
    })

    test('a hook put in the place of init\'s where it had moved one aside: neither is lost, and the update does not come back for it (T-126)', async () => {
      write(hookFile(), ownHook)
      await init(ref, ie({ self: [older()] }), { yes: true, ci: false }, say)
      write(hookFile(), secondHook)
      const out = await init(ref, ie({ self: [newer()] }), { yes: true, ci: false }, say)
      assert.deepEqual(out.failed, [])
      assert.ok(out.notes.includes(ct('init.hookTaken', { file: hookFile(), aside: localHook() })))
      assert.equal(installedCoreVersion(await readLog(w.env), ref.key), VERSION)
      await uninstall(ref, ie(), { yes: true, hooksOnly: false }, say)
      assert.deepEqual([readFileSync(hookFile(), 'utf8'), readFileSync(localHook(), 'utf8')], [secondHook, ownHook])
    })

    test('a pre-push.local a person had without a pre-push stays where it is, however often init runs (T-126)', async () => {
      write(localHook(), ownHook)
      const before = snapshot(w.home, w.repo)
      for (let i = 1; i <= 2; i++) await init(ref, ie({ now: Date.now() + i * 1000 }), { yes: true, ci: false }, say)
      await uninstall(ref, ie(), { yes: true, hooksOnly: false }, say)
      assert.deepEqual(snapshot(w.home, w.repo), before)
    })

    test('a hook that runs pre-push.local itself is not moved to that name, where it would call itself (T-126)', async () => {
      const own = '#!/bin/sh\n[ -x "$(dirname "$0")/pre-push.local" ] && "$(dirname "$0")/pre-push.local" "$@"\n'
      write(hookFile(), own)
      const out = await init(ref, ie(), { yes: true, ci: false }, say)
      assert.ok(out.notes.includes(ct('init.hookRunsLocal', { file: hookFile() })), out.notes.join('\n'))
      assert.equal(readFileSync(hookFile(), 'utf8'), own)
      assert.ok(!existsSync(localHook()))
    })

    /** init's hook with lines of a person's before the check and after it. */
    const addTo = (text: string) => `${text.replace(/^printf/m, 'echo Acme lint >> "$ACME_LOG"\nprintf').replace(/check pre-push "\$@"/, 'check pre-push "$@" || exit 1')}echo Acme after >> "$ACME_LOG"\n`

    for (const hadOwn of [false, true]) {
      test(`what a person added to init's hook stays: init changes only the program in it, uninstall takes out only the check (${hadOwn ? 'with' : 'without'} a hook moved aside, T-126)`, async () => {
        if (hadOwn) {
          write(hookFile(), '#!/bin/sh\necho Acme own >> "$ACME_LOG"\n')
          chmodSync(hookFile(), 0o755)
        }
        await init(ref, ie({ self: [older()] }), { yes: true, ci: false }, say)
        const mine = addTo(readFileSync(hookFile(), 'utf8'))
        writeFileSync(hookFile(), mine)
        const mode = statSync(hookFile()).mode
        const out = await init(ref, ie({ self: [newer()] }), { yes: true, ci: false }, say)
        assert.deepEqual(out.failed, [])
        assert.equal(readFileSync(hookFile(), 'utf8'), mine.replace(shCommand([older()]), shCommand([newer()])))
        assert.equal(statSync(hookFile()).mode, mode)
        // An update that fails puts it back.
        const setUp = snapshot(w.home, w.repo)
        const run = fakeClaude(w.home, hostWith())
        const unlisted: InstallEnv['run'] = async (argv, cwd, ms) => (argv[1] === 'mcp' && argv[2] === 'list' ? 'nothing' : run(argv, cwd, ms))
        assert.notDeepEqual((await init(ref, ie({ self: [older()], run: unlisted }), { yes: true, ci: false }, say)).failed, [])
        assert.deepEqual(snapshot(w.home, w.repo), setUp)
        said = []
        await uninstall(ref, ie(), { yes: true, hooksOnly: false }, say)
        assert.ok(said.includes(`! ${ct('uninstall.hookKept', { file: hookFile() })}`), said.join('\n'))
        assert.deepEqual((await readLog(w.env)).entries, [])
        const left = readFileSync(hookFile(), 'utf8')
        assert.ok(!left.includes('project-pm') && !left.includes('check pre-push'), left)
        assert.equal(statSync(hookFile()).mode, mode)
        // It runs, with the hook moved aside, and lets the push go.
        const log = join(w.root, 'acme.log')
        const shop = join(w.root, 'acme-shop.git')
        git(w.root, 'init', '-q', '--bare', shop)
        const ran = spawnSync('git', ['push', '-q', shop, 'HEAD:refs/heads/main'], { cwd: w.repo, env: { ...w.env, ACME_LOG: log.replace(/\\/g, '/') }, encoding: 'utf8', windowsHide: true })
        assert.equal(ran.status, 0, ran.stderr)
        assert.equal(readFileSync(log, 'utf8'), `${hadOwn ? 'Acme own\n' : ''}Acme lint\nAcme after\n`)
        // init again: nothing of theirs is lost, and no hook calls itself.
        const kept = snapshot(join(w.repo, '.git', 'hooks'))
        const again = await init(ref, ie(), { yes: true, ci: false }, say)
        assert.deepEqual(again.failed, [])
        if (hadOwn) assert.deepEqual(snapshot(join(w.repo, '.git', 'hooks')), kept)
        else assert.equal(readFileSync(localHook(), 'utf8'), left)
        assert.ok(!left.includes('pre-push.local') || hadOwn, left)
      })
    }

    test('init\'s hook whose check was changed past telling is left as it is, and it is said what to do (T-126)', async () => {
      await init(ref, ie({ self: [older()] }), { yes: true, ci: false }, say)
      const mine = readFileSync(hookFile(), 'utf8').replace(/^printf.*$/m, 'acme-wrap check pre-push "$@" <<< "$input"')
      writeFileSync(hookFile(), mine)
      const out = await init(ref, ie({ self: [newer()] }), { yes: true, ci: false }, say)
      assert.deepEqual(out.failed, [])
      assert.ok(out.notes.some(note => note.includes(hookFile()) && note.includes(`| ${shCommand([newer()])} check pre-push "$@"`)), out.notes.join('\n'))
      assert.equal(readFileSync(hookFile(), 'utf8'), mine)
      said = []
      await uninstall(ref, ie(), { yes: true, hooksOnly: false }, say)
      assert.equal(readFileSync(hookFile(), 'utf8'), mine)
      assert.ok(said.some(text => text.includes(ct('uninstall.hookChanged'))), said.join('\n'))
      assert.deepEqual((await readLog(w.env)).entries.map(e => e.kind), ['prepush'])
      // Done by hand: the next one has nothing left to undo.
      rmSync(hookFile())
      await uninstall(ref, ie(), { yes: true, hooksOnly: false }, say)
      assert.deepEqual((await readLog(w.env)).entries, [])
    })

    test('init\'s own hook with Windows line ends, as git may check it out, is still init\'s and goes at uninstall (T-126)', async () => {
      await init(ref, ie(), { yes: true, ci: false }, say)
      writeFileSync(hookFile(), readFileSync(hookFile(), 'utf8').replace(/\n/g, '\r\n'))
      await uninstall(ref, ie(), { yes: true, hooksOnly: false }, say)
      assert.ok(!existsSync(hookFile()))
    })

    /** init's record lost, and init run again: its copies are of files that hold init's part already. */
    const againWithoutRecord = async (extra: Partial<InstallEnv> = {}) => {
      rmSync(paths(w.env).installLog)
      const out = await init(ref, ie({ now: Date.now() + 1000, ...extra }), { yes: true, ci: true }, say)
      assert.deepEqual(out.failed, [])
    }

    for (const [name, files] of [
      ['nothing of a person\'s there', {}],
      ['a person\'s own CLAUDE.md', { 'CLAUDE.md': '# Acme\nShip on Fridays.\n' }],
    ] as const) {
      test(`with the log lost and init run again, uninstall puts nothing of init's back (${name}, T-126)`, async () => {
        for (const [file, text] of Object.entries(files)) write(join(w.repo, file), text)
        if (!Object.keys(files).length) rmSync(claude(), { recursive: true })
        const config = readFileSync(join(w.home, '.claude.json'))
        const before = snapshot(w.home, w.repo)
        await init(ref, ie(), { yes: true, ci: true }, say)
        for (const extra of [{}, { self: [newer()] }]) {
          git(w.repo, 'config', '--local', 'alias.pm', `!${shCommand([...(extra.self ?? ie().self)])}`)
          await againWithoutRecord(extra)
        }
        await uninstall(ref, ie(), { yes: true, hooksOnly: false }, say)
        // The MCP server is not init's to take out without its record: init said so (init.mcpTaken).
        writeFileSync(join(w.home, '.claude.json'), config)
        assert.deepEqual(snapshot(w.home, w.repo), before)
      })
    }

    test('with the log lost, a skill of init\'s in other words goes too, and one a person added to comes back as they had it (T-126)', async () => {
      const skill = join(claude(), 'skills', 'project-pm', 'SKILL.md')
      await init(ref, ie(), { yes: true, ci: true }, say)
      const ours = readFileSync(skill, 'utf8')
      const olderText = ours.replace(/^description: .*$/m, 'description: older words').replace(START, `${START}\nOlder words of init's.`)
      for (const [text, isKept] of [[olderText, false], [`${ours}\n## Acme notes\nShip on Fridays.\n`, true]] as const) {
        write(skill, text)
        if (existsSync(paths(w.env).installLog)) await againWithoutRecord()
        else await init(ref, ie(), { yes: true, ci: true }, say)
        assert.equal(readFileSync(skill, 'utf8'), ours)
        said = []
        await uninstall(ref, ie(), { yes: true, hooksOnly: false }, say)
        assert.equal(existsSync(skill) && readFileSync(skill, 'utf8'), isKept && text)
        assert.equal(said.includes(`! ${ct('uninstall.putBackChanged', { file: skill })}`), isKept)
      }
    })

    // ── T-126 (10): what a person added to the skill and the workflow ──

    const skillFile = () => join(claude(), 'skills', 'project-pm', 'SKILL.md')
    const ciFile = () => join(w.repo, '.github', 'workflows', 'project-pm-qa.yml')
    const SH_END = '# project-pm:end'
    /** Set up by an older version, whose skill and workflow had other words, as its log records it. */
    const setUpInOlderWords = async () => {
      await init(ref, ie({ self: [older()] }), { yes: true, ci: true }, say)
      const log = await readLog(w.env)
      for (const e of log.entries) {
        if (e.kind !== 'whole') continue
        e.text = e.after = e.text.replace(/^description: .*$/m, 'description: older words').replace(START, `${START}\nOlder words.`).replace(/^name: Project PM QA$/m, 'name: Older QA')
        assert.match(e.text, /older words|Older QA/)
        writeFileSync(e.file, e.text)
      }
      await writeLog(w.env, log)
    }
    const again = async (now = 1000) => {
      const out = await init(ref, ie({ now: Date.now() + now }), { yes: true, ci: true }, say)
      assert.deepEqual(out.failed, [])

      return out
    }
    const crlf = (text: string) => text.replace(/\n/g, '\r\n')

    for (const ends of ['LF', 'CRLF'] as const) {
      const as = (text: string) => (ends === 'CRLF' ? crlf(text) : text)

      test(`an update brings the new skill and workflow where nobody changed the older ones, and uninstall takes them out (${ends}, T-126)`, async () => {
        const before = snapshot(w.home, w.repo)
        await setUpInOlderWords()
        for (const file of [skillFile(), ciFile()]) writeFileSync(file, as(readFileSync(file, 'utf8')))
        const out = await again()
        assert.ok(!out.notes.some(note => note.includes(skillFile()) || note.includes(ciFile())), out.notes.join('\n'))
        assert.deepEqual([readFileSync(skillFile(), 'utf8'), readFileSync(ciFile(), 'utf8')], [skillText(), ciTemplate()])
        await uninstall(ref, ie(), { yes: true, hooksOnly: false }, say)
        assert.deepEqual(snapshot(w.home, w.repo), before)
      })

      test(`what a person added to the skill survives updates, which bring the new words, and uninstall, which takes out only init's (${ends}, T-126)`, async () => {
        await setUpInOlderWords()
        const above = as('Ask Acme first.\n\n')
        const below = as('\n## Acme notes\nShip on Fridays.\n')
        writeFileSync(skillFile(), as(readFileSync(skillFile(), 'utf8')).replace(START, () => `${above}${START}`) + below)
        const next = as(skillText()).replace(START, () => `${above}${START}`) + below
        for (const now of [1000, 2000]) {
          await again(now)
          assert.equal(readFileSync(skillFile(), 'utf8'), next)
        }
        said = []
        await uninstall(ref, ie(), { yes: true, hooksOnly: false }, say)
        assert.equal(readFileSync(skillFile(), 'utf8'), above + below)
        assert.ok(said.includes(`! ${ct('uninstall.addedKept', { file: skillFile() })}`), said.join('\n'))
        assert.deepEqual((await readLog(w.env)).entries, [])
        // init again: a skill of the person's alone now, left as it is.
        assert.ok((await again()).notes.includes(ct('init.skillTaken', { file: skillFile() })))
        assert.equal(readFileSync(skillFile(), 'utf8'), above + below)
      })

      test(`a job a person added to the workflow survives updates, still runs, and uninstall keeps the file it needs, and says so (${ends}, T-126)`, async () => {
        await setUpInOlderWords()
        const job = as('  acme-lint:\n    runs-on: ubuntu-latest\n    steps:\n      - run: npm run acme-lint\n')
        writeFileSync(ciFile(), as(readFileSync(ciFile(), 'utf8')) + job)
        const next = as(ciTemplate()) + job
        for (const now of [1000, 2000]) {
          await again(now)
          assert.equal(readFileSync(ciFile(), 'utf8'), next)
        }
        assert.deepEqual(Object.keys((parse(next) as { jobs: object }).jobs).at(-1), 'acme-lint')
        said = []
        await uninstall(ref, ie(), { yes: true, hooksOnly: false }, say)
        assert.equal(readFileSync(ciFile(), 'utf8'), next)
        assert.ok(said.some(line => line.includes(ciFile()) && line.includes(ct('uninstall.ciNeeded')) && line.includes('uninstall --yes')), said.join('\n'))
        // Kept in the log, so that a further init knows its own part, and uninstall ends once the file is dealt with.
        await again(3000)
        assert.equal(readFileSync(ciFile(), 'utf8'), next)
        rmSync(ciFile())
        await uninstall(ref, ie(), { yes: true, hooksOnly: false }, say)
        assert.deepEqual((await readLog(w.env)).entries, [])
      })
    }

    test('a skill or workflow changed inside init\'s part is left as it is by an update and by uninstall, with how to finish by hand (T-126)', async () => {
      await setUpInOlderWords()
      const skill = readFileSync(skillFile(), 'utf8').replace('Older words.', 'Older words.\n- Ship on Fridays.')
      const flow = readFileSync(ciFile(), 'utf8').replace('  workflow_dispatch:', "  workflow_dispatch:\n  schedule:\n    - cron: '0 6 * * 5'")
      writeFileSync(skillFile(), skill)
      writeFileSync(ciFile(), flow)
      const out = await again()
      for (const [file, end] of [[skillFile(), END], [ciFile(), SH_END]] as const) assert.ok(out.notes.includes(ct('init.partChanged', { file, end })), out.notes.join('\n'))
      assert.deepEqual([readFileSync(skillFile(), 'utf8'), readFileSync(ciFile(), 'utf8')], [skill, flow])
      said = []
      await uninstall(ref, ie(), { yes: true, hooksOnly: false }, say)
      for (const [file, start, end] of [[skillFile(), START, END], [ciFile(), '# project-pm:start v1', SH_END]] as const) {
        assert.ok(said.some(line => line.includes(file) && line.includes(ct('uninstall.partLeft', { start, end }))), said.join('\n'))
      }
      assert.deepEqual([readFileSync(skillFile(), 'utf8'), readFileSync(ciFile(), 'utf8')], [skill, flow])
      // Done by hand, as said.
      writeFileSync(skillFile(), '- Ship on Fridays.\n')
      rmSync(ciFile())
      await uninstall(ref, ie(), { yes: true, hooksOnly: false }, say)
      assert.equal(readFileSync(skillFile(), 'utf8'), '- Ship on Fridays.\n')
      assert.deepEqual((await readLog(w.env)).entries, [])
    })

    test('a workflow of a person\'s that runs by itself stays, with init\'s taken out of the file (T-126)', async () => {
      await init(ref, ie(), { yes: true, ci: true }, say)
      const own = 'name: Acme\non: push\njobs:\n  acme-lint:\n    runs-on: ubuntu-latest\n    steps:\n      - run: npm run acme-lint\n'
      writeFileSync(ciFile(), readFileSync(ciFile(), 'utf8') + own)
      said = []
      await uninstall(ref, ie(), { yes: true, hooksOnly: false }, say)
      assert.equal(readFileSync(ciFile(), 'utf8'), own)
      assert.ok(said.includes(`! ${ct('uninstall.addedKept', { file: ciFile() })}`), said.join('\n'))
    })

    test('with the log lost, init keeps a job added to the workflow, and leaves one it cannot tell its part of (T-126)', async () => {
      const job = '  acme-lint:\n    runs-on: ubuntu-latest\n'
      for (const [text, isTold] of [[ciTemplate() + job, true], [ciTemplate().replace('name: Project PM QA', 'name: Acme QA') + job, false]] as const) {
        write(ciFile(), text)
        const out = await again()
        assert.equal(readFileSync(ciFile(), 'utf8'), text)
        assert.equal(out.notes.includes(ct('init.partChanged', { file: ciFile(), end: SH_END })), !isTold)
        await uninstall(ref, ie(), { yes: true, hooksOnly: false }, say)
        assert.equal(readFileSync(ciFile(), 'utf8'), text)
      }
    })

    test('with the log lost and the backups gone, a job added to the workflow is still not deleted (T-126)', async () => {
      const text = `${ciTemplate()}  acme-lint:\n    runs-on: ubuntu-latest\n`
      write(ciFile(), text)
      await again()
      rmSync(join(paths(w.env).home, 'backups'), { recursive: true })
      said = []
      await uninstall(ref, ie(), { yes: true, hooksOnly: false }, say)
      assert.equal(existsSync(ciFile()) && readFileSync(ciFile(), 'utf8'), text)
      assert.ok(said.includes(`! ${ct('uninstall.leftChanged', { file: ciFile() })}`), said.join('\n'))
    })

    test('with the log lost, init says that it wrote the skill anew, and where what it held is (T-126)', async () => {
      write(skillFile(), `${skillText()}\n## Acme notes\n`)
      said = []
      const out = await again()
      const { backup } = out.applied.find(d => d.kind === 'whole' && d.file === skillFile())!
      const note = ct('init.skillRewritten', { file: skillFile(), backup: backup!, end: END })
      assert.ok(out.notes.includes(note) && said.includes(`! ${note}`), out.notes.join('\n'))
      assert.equal(readFileSync(backup!, 'utf8'), `${skillText()}\n## Acme notes\n`)
      // One that is init's to the letter needs no such word.
      rmSync(paths(w.env).installLog)
      write(skillFile(), skillText())
      assert.ok(!(await again()).notes.some(text => text.includes(skillFile())))
    })

    // ── T-126 (11): an update that fails, and whose way back fails too ──

    /** Claude Code does not list the server, so an update fails after every change; from then on `isStuck` files cannot be replaced or deleted. */
    const failingUpdate = async (isStuck: (file: string) => boolean, stuckRun: (argv: string[]) => boolean = () => false) => {
      let isBack = false
      const run = fakeClaude(w.home, hostWith())
      const unlisted: InstallEnv['run'] = async (argv, cwd, ms) => {
        if (argv[1] === 'mcp' && argv[2] === 'list') isBack = true
        if (isBack && (argv[2] === 'list' || stuckRun(argv))) return argv[2] === 'list' ? 'nothing' : null

        return run(argv, cwd, ms)
      }
      const restore = patchFs(fsp => {
        for (const name of ['rename', 'unlink']) {
          const real = fsp[name] as unknown as (...args: unknown[]) => Promise<unknown>
          Object.assign(fsp, { [name]: async (...args: unknown[]) => (isBack && isStuck(String(args.at(-1))) ? Promise.reject(Object.assign(new Error('EIO: i/o error'), { code: 'EIO' })) : real(...args)) })
        }
      })
      said = []
      try {
        return await init(ref, ie({ self: [newer()], run: unlisted }), { yes: true, ci: true }, say)
      } finally {
        restore()
      }
    }

    test('a failed update names each file it could not put back, with why and where its copy is, and puts back the rest (T-126)', async () => {
      await setUpInOlderWords()
      rmSync(ciFile())
      const added = readFileSync(hookFile(), 'utf8').replace('input=$(cat)', 'input=$(cat)\necho Acme')
      writeFileSync(hookFile(), added)
      const kept = snapshot(w.home, w.repo)
      const old = readFileSync(skillFile(), 'utf8')
      const stuck = [skillFile(), hookFile(), ciFile()]
      const out = await failingUpdate(file => stuck.includes(file))
      assert.ok(!out.failed.includes(ct('init.rolledBack')), out.failed.join('\n'))
      const last = out.failed.at(-1)!
      assert.match(last, lang === 'en' ? /^Not every change of this run was put back\./ : /^這次的改動沒有全部還原/)
      const lines = last.split('\n').slice(1)
      assert.equal(lines.length, 3, last)
      for (const [file, text] of [[skillFile(), old], [hookFile(), added]] as const) {
        const line = lines.find(one => one.startsWith(`• ${file}`))!
        assert.ok(line.includes('EIO: i/o error'), line)
        const copy = new RegExp(lang === 'en' ? 'What it held before is in (.+): put that' : '原本的內容在 (.+)，請用它').exec(line)![1]!
        assert.equal(readFileSync(copy, 'utf8'), text)
        assert.ok(line.endsWith(ct('init.howCopy', { copy, file })), line)
        writeFileSync(file, readFileSync(copy))
      }
      assert.ok(lines.some(one => one.startsWith(`• ${ciFile()}`) && one.endsWith(ct('init.howMadeNow', { file: ciFile() }))), last)
      assert.ok(said.join('\n').includes(last))
      // Done as said: everything is as it was.
      rmSync(ciFile())
      const now = snapshot(w.home, w.repo)
      for (const name of Object.keys(now)) if (/\.github/.test(name) && !(name in kept)) delete now[name]
      assert.deepEqual(now, kept)
    })

    test('a failed update names the settings of Claude Code and git it could not put back, with the command that does it (T-126)', async () => {
      await setUpInOlderWords()
      const out = await failingUpdate(() => false, argv => argv.includes('add') || (argv[0] === 'git' && argv.includes('alias.pm') && !argv.includes('--get')))
      const lines = out.failed.at(-1)!.split('\n').slice(1)
      assert.equal(lines.length, 2, out.failed.at(-1))
      assert.ok(lines.some(one => one.includes(ct('init.howRun', { command: `claude mcp add --scope user project-pm -- ${shCommand([older(), 'mcp'])}` }))), lines.join('\n'))
      assert.ok(lines.some(one => one.includes(ct('init.howRun', { command: `git config --local alias.pm ${shCommand([`!${shCommand([older()])}`])}` }))), lines.join('\n'))
    })

    test('a hook moved aside by a failed update that cannot go back is named, with where it is (T-126)', async () => {
      await setUpInOlderWords()
      write(hookFile(), ownHook)
      const out = await failingUpdate(file => file === hookFile())
      assert.ok(out.failed.at(-1)!.includes(ct('init.howCopy', { copy: localHook(), file: hookFile() })), out.failed.at(-1))
      assert.equal(readFileSync(localHook(), 'utf8'), ownHook)
    })

    test('a failed update whose record cannot be put back says so instead of ending without a word (T-126)', async () => {
      await setUpInOlderWords()
      const log = readFileSync(paths(w.env).installLog, 'utf8')
      const out = await failingUpdate(file => file === paths(w.env).installLog)
      const line = out.failed.at(-1)!.split('\n').find(one => one.startsWith(`• ${paths(w.env).installLog}`))
      assert.ok(line, out.failed.join('\n'))
      const copy = new RegExp(lang === 'en' ? 'is in (.+): put that' : '內容在 (.+)，請用它').exec(line)![1]!
      assert.deepEqual(JSON.parse(readFileSync(copy, 'utf8')), JSON.parse(log))
    })

    /** What is left in the log, by kind. */
    const leftInLog = async () => (await readLog(w.env)).entries.map(e => e.kind)
    const undoAll = async (extra: Partial<InstallEnv> = {}) => {
      said = []

      return uninstall(ref, ie(extra), { yes: true, hooksOnly: false }, say)
    }
    const saidThat = (...texts: string[]) => assert.ok(said.some(line => texts.every(text => line.includes(text))), `${texts.join(' … ')}\n--\n${said.join('\n')}`)

    test('with the backups gone, uninstall still takes out init\'s part, keeps the person\'s, and says what cannot be put back (T-126)', async () => {
      const own = '# Acme\nShip on Fridays.'
      const skill = join(claude(), 'skills', 'project-pm', 'SKILL.md')
      write(join(w.repo, 'CLAUDE.md'), own)
      write(skill, `${ct('skill.description')}\n${START}\nAcme notes\n${END}\n`)
      const settings = JSON.parse(readFileSync(join(claude(), 'settings.json'), 'utf8')) as unknown
      const out = await init(ref, ie(), { yes: true, ci: false }, say)
      const { backup } = out.applied.find(d => d.kind === 'whole')!
      rmSync(join(paths(w.env).home, 'backups'), { recursive: true })
      await undoAll()
      assert.equal(readFileSync(join(w.repo, 'CLAUDE.md'), 'utf8'), own)
      assert.deepEqual(JSON.parse(readFileSync(join(claude(), 'settings.json'), 'utf8')), settings)
      assert.ok(!existsSync(skill))
      assert.ok(said.includes(`! ${ct('uninstall.backupGone', { file: skill, backup: backup! })}`), said.join('\n'))
      assert.deepEqual(await leftInLog(), [])
    })

    test('a file that cannot be deleted is not counted as undone: it is named with why and how, and stays in the log (T-126)', async () => {
      const files = [join(w.repo, 'CLAUDE.md'), join(claude(), 'skills', 'project-pm', 'SKILL.md')]
      const before = snapshot(w.home, w.repo)
      await init(ref, ie(), { yes: true, ci: false }, say)
      const all = (await readLog(w.env)).entries.length
      const restore = patchFs(fsp => {
        const remove = fsp.unlink as unknown as (file: unknown) => Promise<unknown>
        Object.assign(fsp, { unlink: async (file: unknown) => (files.includes(String(file)) ? Promise.reject(Object.assign(new Error('EBUSY: resource busy'), { code: 'EBUSY' })) : remove(file)) })
      })
      try {
        assert.equal(await undoAll(), all - 2)
      } finally {
        restore()
      }
      assert.deepEqual((await leftInLog()).sort(), ['text', 'whole'])
      assert.ok(said.includes(ct('uninstall.partly', { n: all - 2, left: 2 })), said.join('\n'))
      for (const file of files) saidThat(file, 'EBUSY: resource busy', 'uninstall --yes')
      // A person may have text of their own in CLAUDE.md: nothing tells them to delete the file.
      saidThat(files[0]!, lang === 'en' ? 'not the whole file' : '不要刪掉整個檔案')
      assert.equal(await undoAll(), 2)
      assert.deepEqual(snapshot(w.home, w.repo), before)
    })

    test('an MCP server or git alias that is not taken out is said, with the command that does it, and stays in the log (T-126)', async () => {
      await init(ref, ie(), { yes: true, ci: false }, say)
      const run = fakeClaude(w.home, hostWith())
      const stuck: InstallEnv['run'] = async (argv, cwd, ms) => (argv.includes('remove') || argv.includes('--unset') ? null : run(argv, cwd, ms))
      await undoAll({ run: stuck })
      assert.deepEqual((await leftInLog()).sort(), ['alias', 'mcp'])
      saidThat('claude mcp remove --scope user project-pm')
      saidThat('git config --local --unset alias.pm')
      // Claude Code cannot be found at all.
      await undoAll({ run: fakeClaude(w.home, hostWith(), { installed: false }) })
      assert.deepEqual(await leftInLog(), ['mcp'])
      saidThat('claude mcp remove --scope user project-pm')
      // Taken out by hand: there is nothing left to undo.
      await run(['claude', 'mcp', 'remove', '--scope', 'user', 'project-pm'], w.home, 1000)
      assert.equal(await undoAll(), 1)
      assert.deepEqual(await leftInLog(), [])
    })

    test('an MCP server Claude Code neither lists nor takes out is not said to be taken back, and stays in the log (T-126)', async () => {
      const run = fakeClaude(w.home, hostWith())
      const stuck: InstallEnv['run'] = async (argv, cwd, ms) => (argv.includes('remove') ? null : argv[1] === 'mcp' && argv[2] === 'list' ? 'nothing' : run(argv, cwd, ms))
      const out = await init(ref, ie({ run: stuck }), { yes: true, ci: false }, say)
      assert.deepEqual(out.failed, [ct('init.mcpNotOut', { reason: ct('uninstall.mcpLeft', { command: 'claude mcp remove --scope user project-pm' }) })])
      assert.ok((await leftInLog()).includes('mcp'))
    })

    test('settings.json damaged since init: uninstall stops before anything is undone, and works once it is put right (T-126)', async () => {
      const file = join(claude(), 'settings.json')
      const before = snapshot(w.home, w.repo)
      await init(ref, ie(), { yes: true, ci: false }, say)
      const whole = readFileSync(file)
      writeFileSync(file, whole.subarray(0, -4))
      const damaged = snapshot(w.home, w.repo)
      const entries = await leftInLog()
      for (const yes of [false, true]) {
        await assert.rejects(uninstall(ref, ie(), { yes, hooksOnly: false }, say), (err: Error) => err.message.includes(file) && (lang === 'en' ? /cannot be understood.*it stops here/ : /讀不懂.*先停在這裡/).test(err.message))
        assert.deepEqual(snapshot(w.home, w.repo), damaged)
        assert.deepEqual(await leftInLog(), entries)
      }
      writeFileSync(file, whole)
      await undoAll()
      assert.deepEqual(snapshot(w.home, w.repo), before)
    })

    test('a CLAUDE.md with one of init\'s two marks gone is left as it is, and it is said how to finish by hand (T-126)', async () => {
      const file = join(w.repo, 'CLAUDE.md')
      for (const mark of [START, END]) {
        write(file, '# Acme\n')
        await init(ref, ie(), { yes: true, ci: false }, say)
        const text = `${readFileSync(file, 'utf8').replace(`${mark}\n`, '')}\nShip on Fridays.\n`
        writeFileSync(file, text)
        await undoAll()
        assert.equal(readFileSync(file, 'utf8'), text)
        assert.deepEqual(await leftInLog(), ['text'])
        saidThat(ct('uninstall.marksBroken', { file, start: START, end: END }), 'uninstall --yes')
        write(file, '# Acme\nShip on Fridays.\n')
        await undoAll()
        assert.equal(readFileSync(file, 'utf8'), '# Acme\nShip on Fridays.\n')
        assert.deepEqual(await leftInLog(), [])
      }
    })

    test('a person\'s text after a section whose end mark is gone survives an update and uninstall (T-126)', async () => {
      const file = join(w.repo, 'CLAUDE.md')
      await init(ref, ie(), { yes: true, ci: false }, say)
      writeFileSync(file, `${readFileSync(file, 'utf8').replace(END, '')}\nShip on Fridays.\n`)
      for (const self of [[newer()], [older()]]) {
        assert.deepEqual((await init(ref, ie({ self }), { yes: true, ci: false }, say)).failed, [])
        assert.ok(readFileSync(file, 'utf8').includes('\nShip on Fridays.\n'))
      }
      writeFileSync(file, `${readFileSync(file, 'utf8')}Use pnpm.\n`)
      await undoAll()
      assert.match(readFileSync(file, 'utf8'), /\nShip on Fridays\.\n[^]*Use pnpm\.\n$/)
      saidThat(ct('uninstall.marksBroken', { file, start: START, end: END }))
    })

    test('an old AGENTS.md section with a mark gone does not stop init: it is left, and said (T-126)', async () => {
      await v1Install()
      const file = join(w.repo, 'AGENTS.md')
      const text = readFileSync(file, 'utf8').replace(END, '')
      writeFileSync(file, text)
      said = []
      const out = await init(ref, ie({ now: Date.now() + 1000 }), { yes: true, ci: false }, say)
      assert.deepEqual(out.failed, [])
      assert.equal(readFileSync(file, 'utf8'), text)
      saidThat(ct('uninstall.marksBroken', { file, start: START, end: END }))
    })

    test('a skill that was there before init and was changed after it is kept, and uninstall says so (T-126)', async () => {
      const skill = join(claude(), 'skills', 'project-pm', 'SKILL.md')
      write(skill, `# Acme skill\n${START}\nAcme notes\n${END}\n`)
      const { applied } = await init(ref, ie(), { yes: true, ci: false }, say)
      const mine = `${readFileSync(skill, 'utf8')}Ship on Fridays.\n`
      writeFileSync(skill, mine)
      await undoAll()
      assert.equal(readFileSync(skill, 'utf8'), mine)
      assert.ok(said.includes(`! ${ct('uninstall.leftChanged', { file: skill })} ${ct('uninstall.heldBefore', { backup: (applied.find(d => d.kind === 'whole') as { backup: string }).backup })}`), said.join('\n'))
    })

    test('a hook moved aside that is gone, or whose place another has taken, is said at uninstall (T-126)', async () => {
      write(hookFile(), ownHook)
      await init(ref, ie(), { yes: true, ci: false }, say)
      rmSync(localHook())
      await undoAll()
      assert.ok(said.includes(`! ${ct('uninstall.asideGone', { aside: localHook() })}`), said.join('\n'))
      write(hookFile(), ownHook)
      await init(ref, ie(), { yes: true, ci: false }, say)
      write(hookFile(), secondHook)
      await undoAll()
      assert.ok(said.includes(`! ${ct('uninstall.asideStays', { aside: localHook(), file: hookFile() })}`), said.join('\n'))
      assert.deepEqual([readFileSync(hookFile(), 'utf8'), readFileSync(localHook(), 'utf8')], [secondHook, ownHook])
    })

    test('uninstall --json names a change for the whole computer that was not undone too (T-126)', { timeout: 60_000 }, async t => {
      if (process.env.PROJECT_PM_BIN) return t.skip('a file is kept from being deleted for the source only')
      await init(ref, ie(), { yes: true, ci: false }, say)
      const skill = join(claude(), 'skills', 'project-pm', 'SKILL.md')
      const shut = `import { syncBuiltinESMExports } from 'node:module'
        const fsp = process.getBuiltinModule('node:fs/promises')
        const remove = fsp.unlink
        fsp.unlink = async file => { if (file === ${JSON.stringify(skill)}) throw Object.assign(new Error('EBUSY: resource busy'), { code: 'EBUSY' }); return remove(file) }
        syncBuiltinESMExports()`
      const { command, args } = serverCommand('uninstall', '--yes', '--json')
      const ran = spawnSync(command, ['--import', `data:text/javascript,${encodeURIComponent(shut)}`, ...args], { cwd: w.repo, env: { ...w.env, PROJECT_PM_LANG: lang }, encoding: 'utf8', windowsHide: true })
      const out = JSON.parse(ran.stdout) as { notes: string[]; failed: string[] }
      assert.ok(out.failed.some(line => line.includes(skill)), ran.stdout)
      assert.ok(out.notes.some(line => line.includes(skill) && line.includes('EBUSY')), ran.stdout)
      assert.equal(ran.status, 1)
    })

    test('uninstall --hooks --json counts the git hook and the alias alone, as nothing else was asked for (T-126)', { timeout: 60_000 }, async () => {
      const uninstallHooks = () => {
        const { command, args } = serverCommand('uninstall', '--hooks', '--yes', '--json')
        const ran = spawnSync(command, args, { cwd: w.repo, env: { ...w.env, PROJECT_PM_LANG: lang }, encoding: 'utf8', windowsHide: true })

        return { code: ran.status, out: JSON.parse(ran.stdout) as { undone: number; notes: string[]; failed: string[] } }
      }
      await init(ref, ie(), { yes: true, ci: false }, say)
      // A hook whose check cannot be told is left: that is one that was asked for.
      const ours = readFileSync(hookFile(), 'utf8')
      writeFileSync(hookFile(), ours.replace(/^printf.*$/m, 'acme-wrap check pre-push "$@" <<< "$input"'))
      const left = uninstallHooks()
      assert.deepEqual([left.code, left.out.undone, left.out.failed], [1, 1, [ct('init.prepush', { file: hookFile() })]])
      writeFileSync(hookFile(), ours)
      assert.deepEqual(uninstallHooks(), { code: 0, out: { undone: 1, notes: [], failed: [] } })
      assert.ok(!existsSync(hookFile()) && existsSync(join(w.repo, 'CLAUDE.md')))
    })

    test('uninstall --json without --yes only shows what it would undo: nothing of it counts as failed (T-126)', { timeout: 60_000 }, async () => {
      const preview = (...more: string[]) => {
        const { command, args } = serverCommand('uninstall', '--json', ...more)
        const ran = spawnSync(command, args, { cwd: w.repo, env: { ...w.env, PROJECT_PM_LANG: lang }, encoding: 'utf8', windowsHide: true })

        return { code: ran.status, out: JSON.parse(ran.stdout) as { undone: number; notes: string[]; failed: string[] } }
      }
      await init(ref, ie(), { yes: true, ci: false }, say)
      const log = readFileSync(paths(w.env).installLog, 'utf8')
      for (const more of [[], ['--hooks']]) {
        const { code, out } = preview(...more)
        assert.deepEqual([code, out.failed, Object.keys(out)], [0, [], ['undone', 'notes', 'failed']], more.join(' '))
      }
      assert.equal(readFileSync(paths(w.env).installLog, 'utf8'), log)
      assert.ok(existsSync(hookFile()) && existsSync(join(w.repo, 'CLAUDE.md')))
      // A record that cannot be read is no preview: still failed.
      writeFileSync(paths(w.env).installLog, log.slice(0, 60))
      const unread = preview()
      assert.equal(unread.code, 1)
      assert.ok(unread.out.failed[0]!.includes(paths(w.env).installLog), JSON.stringify(unread.out))
    })

    // "Acme 規則" in Big5, and the same in UTF-16 as Notepad saves it: neither is UTF-8.
    const BIG5 = Buffer.concat([Buffer.from('# Acme '), Buffer.from([0xb3, 0x57, 0xab, 0x68]), Buffer.from('\n')])
    const UTF16 = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('# Acme 規則\n', 'utf16le')])
    const encodings = [['Big5', BIG5], ['UTF-16', UTF16], ['UTF-16 without a mark', Buffer.from('# Acme rules\n', 'utf16le')]] as const

    test('a CLAUDE.md or settings.json that is not UTF-8 is never rewritten: init stops before anything is changed, and says what to do (T-126)', async () => {
      const files = [join(w.repo, 'CLAUDE.md'), join(claude(), 'settings.json')]
      for (const file of files) {
        const own = existsSync(file) ? readFileSync(file) : null
        for (const [name, bytes] of encodings) {
          writeFileSync(file, bytes)
          const before = snapshot(w.home, w.repo)
          for (const yes of [false, true]) {
            said = []
            const why = ct('install.notUtf8', { file })
            assert.deepEqual(await init(ref, ie(), { yes, ci: true }, say), { applied: [], notes: [why], failed: [why], changes: [] }, name)
            assert.deepEqual(said, [why])
          }
          assert.deepEqual(snapshot(w.home, w.repo), before, name)
        }
        if (own) writeFileSync(file, own)
        else rmSync(file)
      }
      assert.match(ct('install.notUtf8', { file: 'X' }), lang === 'en' ? /^X is not saved as UTF-8 .*it stops here.*left as it was.*"Save as"/ : /^X 不是用 UTF-8 .*先停在這裡.*沒有被改動.*另存新檔/)
      await roundTrip()
    })

    test('a file saved in another encoding after init stops an update and uninstall, with nothing garbled (T-126)', async () => {
      const file = join(w.repo, 'CLAUDE.md')
      await init(ref, ie(), { yes: true, ci: true }, say)
      const skill = join(claude(), 'skills', 'project-pm', 'SKILL.md')
      const workflow = join(w.repo, '.github', 'workflows', 'project-pm-qa.yml')
      const hook = join(w.repo, '.git', 'hooks', 'pre-push')
      for (const one of [file, skill, workflow, hook]) {
        const whole = readFileSync(one)
        writeFileSync(one, Buffer.concat([whole, BIG5]))
        const before = snapshot(w.home, w.repo)
        const why = ct('install.notUtf8', { file: one })
        assert.deepEqual((await init(ref, ie({ self: [newer()] }), { yes: true, ci: true }, say)).failed, [why])
        await assert.rejects(uninstall(ref, ie(), { yes: true, hooksOnly: false }, say), { message: why })
        assert.deepEqual(snapshot(w.home, w.repo), before)
        writeFileSync(one, whole)
      }
      // One of a person's that holds nothing of init's any more is no reason to stop, and is left byte for byte.
      writeFileSync(file, BIG5)
      await uninstall(ref, ie(), { yes: true, hooksOnly: false }, say)
      assert.deepEqual(readFileSync(file), BIG5)
      assert.deepEqual((await readLog(w.env)).entries, [])
      assert.ok(!existsSync(skill) && !existsSync(workflow) && !existsSync(hook))
    })

    test('a CLAUDE.md an older version garbled comes back from its copy, in the encoding it had (T-126)', async () => {
      const file = join(w.repo, 'CLAUDE.md')
      write(file, '# Acme \uFFFDW\uFFFDh\n')
      await init(ref, ie(), { yes: true, ci: false }, say)
      const entry = (await readLog(w.env)).entries.find(e => e.kind === 'text')!
      writeFileSync(entry.backup!, BIG5)
      await uninstall(ref, ie(), { yes: true, hooksOnly: false }, say)
      assert.deepEqual(readFileSync(file), BIG5)
      assert.deepEqual((await readLog(w.env)).entries, [])
    })

    test('a person\'s own hook, skill and workflow in another encoding are not rewritten, so they do not stop init, and come back byte for byte (T-126)', async () => {
      const hook = join(w.repo, '.git', 'hooks', 'pre-push')
      const theirs = [hook, join(claude(), 'skills', 'project-pm', 'SKILL.md'), join(w.repo, '.github', 'workflows', 'project-pm-qa.yml')]
      for (const file of theirs) {
        write(file, '')
        writeFileSync(file, Buffer.concat([Buffer.from('#!/bin/sh\n'), BIG5]))
      }
      chmodSync(hook, 0o755)
      const before = snapshot(w.home, w.repo)
      const run = fakeClaude(w.home, hostWith())
      const unlisted: InstallEnv['run'] = async (argv, cwd, ms) => (argv[1] === 'mcp' && argv[2] === 'list' ? 'nothing' : run(argv, cwd, ms))
      const out = await init(ref, ie(), { yes: true, ci: true }, say)
      assert.deepEqual(out.failed, [])
      assert.deepEqual(out.notes, [ct('init.skillTaken', { file: theirs[1]! }), ct('init.ciTaken', { file: theirs[2]! })])
      assert.deepEqual(readFileSync(`${hook}.local`), readFileSync(theirs[1]!))
      // An update that fails puts everything back as it was, theirs too.
      const setUp = snapshot(w.home, w.repo)
      assert.notDeepEqual((await init(ref, ie({ self: [newer()], run: unlisted }), { yes: true, ci: true }, say)).failed, [])
      assert.deepEqual(snapshot(w.home, w.repo), setUp)
      await uninstall(ref, ie(), { yes: true, hooksOnly: false }, say)
      assert.deepEqual(snapshot(w.home, w.repo), before)
    })

    for (const hooksOnly of [false, true]) {
      test(`a person's own hook that is not UTF-8, with a pre-push.local beside it, does not keep uninstall${hooksOnly ? ' --hooks' : ''} from undoing the rest (T-126)`, async () => {
        const local = join(w.repo, '.git', 'hooks', 'pre-push.local')
        for (const [name, bytes] of encodings) {
          writeFileSync(hookFile(), Buffer.concat([Buffer.from('#!/bin/sh\n'), bytes]))
          writeFileSync(local, ownHook)
          const before = snapshot(w.home, w.repo)
          await init(ref, ie(), { yes: true, ci: false }, say)
          const [hooks, setUp] = [snapshot(join(w.repo, '.git', 'hooks')), snapshot(w.home, w.repo)]
          // Whose it is cannot be told while it does not open: nothing is undone then (T-122).
          const restore = patchFs(fsp => {
            const real = fsp.readFile as unknown as (...args: unknown[]) => Promise<unknown>
            Object.assign(fsp, { readFile: async (...args: unknown[]) => (String(args[0]) === hookFile() ? Promise.reject(Object.assign(new Error('EBUSY: resource busy'), { code: 'EBUSY' })) : real(...args)) })
          })
          await assert.rejects(uninstall(ref, ie(), { yes: true, hooksOnly }, say), (err: Error) => err.message.includes(ct('install.reasonBusy')) && /EBUSY: resource busy/.test(String(err.cause))).finally(restore)
          assert.deepEqual(snapshot(w.home, w.repo), setUp, name)
          assert.ok((await uninstall(ref, ie(), { yes: true, hooksOnly }, say)) > 0, name)
          assert.deepEqual(snapshot(join(w.repo, '.git', 'hooks')), hooks, name)
          assert.equal(spawnSync('git', ['config', '--local', '--get', 'alias.pm'], { cwd: w.repo, windowsHide: true }).status, 1)
          await uninstall(ref, ie(), { yes: true, hooksOnly: false }, say)
          assert.deepEqual(snapshot(w.home, w.repo), before, name)
        }
      })
    }

    const notify = { matcher: '', hooks: [{ type: 'command', command: 'acme-notify' }] }
    for (const [name, hooks] of [
      ['no list for an event', { Stop: null, Notification: null, SessionStart: [], PostToolUse: {}, PreToolUse: 'acme', SubagentStop: 7 }],
      ['no group in an event\'s list', { Stop: [null, 'acme', 7, notify], Notification: [null] }],
      ['no list, or no hook, in a group', { Stop: [{ matcher: 'a', hooks: null }, { matcher: 'b' }, { hooks: 'acme' }, { hooks: [null, 7, { type: 'command', command: 7 }, ...notify.hooks] }], Notification: [{ matcher: 'c', hooks: {} }] }],
      ['null', null],
      ['a list', ['acme']],
      ['a word', 'acme'],
    ] as const) {
      test(`settings of Claude Code's whose hooks are of no known shape are set up and come back, with every odd value as it was (${name}, T-126)`, async () => {
        const settings = join(claude(), 'settings.json')
        const own = { model: 'opus', hooks, enabledPlugins: null }
        const now = () => JSON.parse(readFileSync(settings, 'utf8')) as Record<string, unknown>
        const isSetUp = () => assert.equal(JSON.stringify(now().hooks).split(' hook claude-code Stop"').length, 2)
        write(settings, JSON.stringify(own))
        await roundTrip()
        // An update, then a change of the person's since: only what init put in is taken out.
        for (let i = 1; i <= 2; i++) assert.deepEqual((await init(ref, ie({ now: Date.now() + i * 1000 }), { yes: true, ci: false }, say)).failed, [])
        isSetUp()
        write(settings, JSON.stringify({ ...now(), model: 'sonnet' }))
        said = []
        await uninstall(ref, ie(), { yes: true, hooksOnly: false }, say)
        assert.deepEqual((await readLog(w.env)).entries, [], said.join('\n'))
        assert.deepEqual(now(), { ...own, model: 'sonnet' })
        // Init's record lost, and init run again over its own.
        write(settings, JSON.stringify(own))
        await init(ref, ie(), { yes: true, ci: false }, say)
        rmSync(paths(w.env).installLog)
        assert.deepEqual((await init(ref, ie({ now: Date.now() + 3000 }), { yes: true, ci: false }, say)).failed, [])
        isSetUp()
        said = []
        await uninstall(ref, ie(), { yes: true, hooksOnly: false }, say)
        assert.deepEqual((await readLog(w.env)).entries, [], said.join('\n'))
        assert.ok(!readFileSync(settings, 'utf8').includes('claude-code Stop'))
        assert.equal(now().model, 'opus')
      })
    }

    /** Long enough that a file written before it is not taken for one init moved aside just then. */
    const aWhile = () => new Promise(resolve => setTimeout(resolve, 1_300))
    const hooksNow = () => snapshot(join(w.repo, '.git', 'hooks'))

    for (const hooksOnly of [false, true]) {
      test(`with the log lost, uninstall${hooksOnly ? ' --hooks' : ''} does not make a pre-push.local a person always had into their pre-push hook, and says where it is (T-126)`, async () => {
        for (const isAgain of [false, true]) {
          write(localHook(), ownHook)
          chmodSync(localHook(), 0o755)
          const before = hooksNow()
          await aWhile()
          await init(ref, ie(), { yes: true, ci: false }, say)
          rmSync(paths(w.env).installLog)
          if (isAgain) await init(ref, ie({ now: Date.now() + 1000 }), { yes: true, ci: false }, say)
          said = []
          await uninstall(ref, ie(), { yes: true, hooksOnly }, say)
          assert.deepEqual(hooksNow(), before)
          const why = ct('uninstall.asideLeft', { aside: localHook(), file: hookFile() })
          assert.ok(said.includes(`! ${why}`), said.join('\n'))
          assert.match(why, lang === 'en' ? /left where it is.*rename it to/ : /留在原處.*改名成/)
          // Nothing more to undo there, and it stays where it is.
          await uninstall(ref, ie(), { yes: true, hooksOnly: false }, say)
          assert.deepEqual(hooksNow(), before)
        }
      })
    }

    /** init in a copy or clone of the project, whose hooks are in `dir`: its record is of the project alone. A pre-push.local always there stays. */
    const staysInCopy = async (copy: string, dir: string) => {
      const there = (await resolveProject(copy))!
      const [hook, local] = [join(dir, 'pre-push'), join(dir, 'pre-push.local')]
      assert.ok(existsSync(hook))
      said = []
      await uninstall(there, ie(), { yes: true, hooksOnly: false }, say)
      assert.deepEqual([existsSync(hook), readFileSync(local, 'utf8').replace(/\r\n/g, '\n')], [false, ownHook])
      assert.ok(said.includes(`! ${ct('uninstall.asideLeft', { aside: local, file: hook })}`), said.join('\n'))
    }

    for (const [how, order] of [
      ['both written anew, pre-push first', ['pre-push', 'pre-push.local']],
      ['both written anew, pre-push.local first', ['pre-push.local', 'pre-push']],
      ['with their times', null],
    ] as const) {
      test(`in a copy of the project (${how}), a pre-push.local a person always had is not made their pre-push hook (T-126)`, async () => {
        write(localHook(), ownHook)
        chmodSync(localHook(), 0o755)
        await aWhile()
        await init(ref, ie(), { yes: true, ci: false }, say)
        const copy = join(w.root, 'acme-shop-copy')
        // Nobody copies a project within 10 ms of init, as a fast machine does here: isMovedAside takes that for init's own move.
        await new Promise(resolve => setTimeout(resolve, 100))
        cpSync(w.repo, copy, { recursive: true, preserveTimestamps: true })
        const dir = join(copy, '.git', 'hooks')
        // As cp -r writes them, whatever this system's own copy keeps: one after the other, each given its mode.
        for (const name of order ?? []) {
          const bytes = readFileSync(join(dir, name))
          rmSync(join(dir, name))
          writeFileSync(join(dir, name), bytes)
          chmodSync(join(dir, name), 0o755)
        }
        await staysInCopy(copy, dir)
      })
    }

    test('in a clone of a project that keeps its hooks (core.hooksPath), a pre-push.local a person always had is not made their pre-push hook (T-126)', async () => {
      git(w.repo, 'config', 'core.hooksPath', '.githooks')
      const dir = join(w.repo, '.githooks')
      write(join(dir, 'pre-push.local'), ownHook)
      await aWhile()
      await init(ref, ie(), { yes: true, ci: false }, say)
      git(w.repo, 'add', '.githooks')
      git(w.repo, 'commit', '-q', '-m', 'Keep the Acme hooks')
      const clone = join(w.root, 'acme-shop-clone')
      git(w.root, 'clone', '-q', w.repo, clone)
      git(clone, 'config', 'core.hooksPath', '.githooks')
      await staysInCopy(clone, join(clone, '.githooks'))
    })

    test('with the log lost, a hook written right before init moved it aside goes back too, however fast the machine is, and after an update (T-126)', async () => {
      for (const isUpdated of [false, true]) {
        write(hookFile(), ownHook)
        chmodSync(hookFile(), 0o755)
        const before = hooksNow()
        // Written anew at each look init takes at it, the last one right before it is moved.
        const restore = patchFs(fsp => {
          const real = fsp.readFile as unknown as (...args: unknown[]) => Promise<unknown>
          Object.assign(fsp, {
            readFile: async (...args: unknown[]) => {
              const text = await real(...args)
              if (args[0] === hookFile() && readFileSync(hookFile(), 'utf8') === ownHook) {
                writeFileSync(hookFile(), ownHook)
                chmodSync(hookFile(), 0o755)
              }

              return text
            },
          })
        })
        await init(ref, ie({ self: [older()] }), { yes: true, ci: false }, say).finally(restore)
        assert.equal(readFileSync(localHook(), 'utf8'), ownHook)
        if (isUpdated) await init(ref, ie({ self: [newer()] }), { yes: true, ci: false }, say)
        rmSync(paths(w.env).installLog)
        await uninstall(ref, ie(), { yes: true, hooksOnly: false }, say)
        assert.deepEqual(hooksNow(), before)
      }
    })

    test('with the log lost long after init, and after updates, the hook init moved aside still goes back (T-126)', async () => {
      write(hookFile(), ownHook)
      chmodSync(hookFile(), 0o755)
      const before = hooksNow()
      for (const isAgain of [false, true]) {
        await init(ref, ie({ self: [older()] }), { yes: true, ci: false }, say)
        await aWhile()
        await init(ref, ie({ self: [newer()] }), { yes: true, ci: false }, say)
        rmSync(paths(w.env).installLog)
        if (isAgain) await init(ref, ie(), { yes: true, ci: false }, say)
        await uninstall(ref, ie(), { yes: true, hooksOnly: false }, say)
        assert.deepEqual(hooksNow(), before)
      }
    })

    test('with the log lost, a pre-push.local changed since init may be anyone\'s: it stays, and it is said where it is (T-126)', async () => {
      await loseRecord()
      await aWhile()
      write(localHook(), secondHook)
      said = []
      await uninstall(ref, ie(), { yes: true, hooksOnly: false }, say)
      assert.deepEqual([existsSync(hookFile()), readFileSync(localHook(), 'utf8')], [false, secondHook])
      assert.ok(said.includes(`! ${ct('uninstall.asideLeft', { aside: localHook(), file: hookFile() })}`), said.join('\n'))
    })

    // ── T-74: an older core set up first, then this one's init over it ──

    const older = () => join(w.root, 'Acme Tools', 'project-pm-1.2.0.exe')
    const newer = () => join(w.root, 'Acme Tools', `project-pm-${VERSION}.exe`)
    /** Set up by an older core: its program in every setting, and the log as that core left it (its own version). */
    const setUpOlder = async () => {
      await init(ref, ie({ self: [older()] }), { yes: true, ci: false }, say)
      await writeLog(w.env, { ...(await readLog(w.env)), version: '1.2.0' })
    }

    test('an update over an older core points every setting at the new program, and the log takes its version (T-74)', async () => {
      await setUpOlder()
      said = []
      const out = await init(ref, ie({ self: [newer()] }), { yes: true, ci: false }, say)
      assert.deepEqual(out.failed, [])
      const settings = readFileSync(join(claude(), 'settings.json'), 'utf8')
      assert.ok(settings.includes(`project-pm-${VERSION}.exe`) && !settings.includes('project-pm-1.2.0.exe'), settings)
      assert.equal(JSON.parse(readFileSync(join(w.home, '.claude.json'), 'utf8')).mcpServers['project-pm'].command, newer())
      assert.ok(readFileSync(join(w.repo, '.git', 'hooks', 'pre-push'), 'utf8').includes(`project-pm-${VERSION}.exe`))
      assert.ok(!existsSync(join(w.repo, '.git', 'hooks', 'pre-push.local')))
      assert.equal(readFileSync(join(w.repo, 'CLAUDE.md'), 'utf8').split(START).length, 2)
      assert.equal((await readLog(w.env)).version, VERSION)
    })

    test('an update over an older core that fails puts every setting back as the older core left it, and says why (T-74)', async () => {
      await setUpOlder()
      const kept = snapshot(w.home, w.repo)
      const log = await readLog(w.env)
      // Claude Code does not list the server afterwards: the last check of init fails, after every change was made.
      const unlisted: InstallEnv['run'] = async (argv, cwd, ms) => (argv[0] === 'claude' && argv[1] === 'mcp' && argv[2] === 'list' ? '' : fakeClaude(w.home, hostWith())(argv, cwd, ms))
      const out = await init(ref, ie({ self: [newer()], run: unlisted }), { yes: true, ci: false }, say)
      assert.deepEqual(out.failed, [ct('init.mcpNotListed'), ct('init.rolledBack')])
      assert.deepEqual(snapshot(w.home, w.repo), kept)
      assert.deepEqual(await readLog(w.env), log)
      // One that fails midway (claude mcp add): the same.
      const noAdd: InstallEnv['run'] = async (argv, cwd, ms) => (argv[0] === 'claude' && argv[2] === 'add' && argv.includes(newer()) ? null : fakeClaude(w.home, hostWith())(argv, cwd, ms))
      const again = await init(ref, ie({ self: [newer()], run: noAdd }), { yes: true, ci: false }, say)
      assert.equal(again.failed.at(-1), ct('init.rolledBack'))
      assert.deepEqual(snapshot(w.home, w.repo), kept)
      assert.deepEqual(await readLog(w.env), log)
    })

    test('an update whose install log cannot be written after its changes puts every setting back too (T-74)', async () => {
      await setUpOlder()
      const kept = snapshot(w.home, w.repo)
      const log = await readLog(w.env)
      const logFile = paths(w.env).installLog
      const held = `${logFile}.held`
      // While the new program is added, a folder takes the log's place, so init's own write of the log throws; putting
      // the older program back (the rollback) frees the place again, for the log as it was.
      const blocked: InstallEnv['run'] = async (argv, cwd, ms) => {
        if (argv[0] === 'claude' && argv[2] === 'add' && argv.includes(newer())) {
          renameSync(logFile, held)
          mkdirSync(logFile)
        } else if (argv[0] === 'claude' && argv[2] === 'add' && argv.includes(older()) && existsSync(held)) {
          rmSync(logFile, { recursive: true })
          renameSync(held, logFile)
        }

        return fakeClaude(w.home, hostWith())(argv, cwd, ms)
      }
      const out = await init(ref, ie({ self: [newer()], run: blocked }), { yes: true, ci: false }, say)
      assert.equal(out.failed.at(-1), ct('init.rolledBack'))
      assert.deepEqual(snapshot(w.home, w.repo), kept)
      assert.deepEqual(await readLog(w.env), log)
    })

    test('init lists, and with --yes makes, the one-time record of when old work was closed; a failed update does not (T-74)', async () => {
      // Set up by the older core, whose ledger tool closed this item without closedAt.
      await setUpOlder()
      const file = paths(w.env).project(ref)
      const ledger = [{ id: 1, text: 'Retire v1 coupons', owner: null, status: 'done', note: '', createdAt: 1000, updatedAt: 5000 }]
      write(file, `${JSON.stringify({ key: ref.key, name: ref.name, path: ref.path, pmId: null, isDismissed: false, nextId: 2, ledger }, null, 2)}\n`)
      const line = ct('init.fillClosedAt', { items: 1, backups: join(paths(w.env).home, 'backups') })
      assert.ok((await init(ref, ie({ self: [newer()] }), { yes: false, ci: false }, say)).changes.includes(line))
      assert.equal(JSON.parse(readFileSync(file, 'utf8')).ledger[0].closedAt, undefined)
      // The update fails: the items stay as they were too.
      const unlisted: InstallEnv['run'] = async (argv, cwd, ms) => (argv[0] === 'claude' && argv[1] === 'mcp' && argv[2] === 'list' ? '' : fakeClaude(w.home, hostWith())(argv, cwd, ms))
      const failedRun = await init(ref, ie({ self: [newer()], run: unlisted }), { yes: true, ci: false }, say)
      assert.equal(failedRun.failed.at(-1), ct('init.rolledBack'))
      assert.equal(JSON.parse(readFileSync(file, 'utf8')).ledger[0].closedAt, undefined)
      said = []
      await init(ref, ie({ self: [newer()], now: 9000 }), { yes: true, ci: false }, say)
      assert.equal(JSON.parse(readFileSync(file, 'utf8')).ledger[0].closedAt, 5000)
      assert.ok(said.join('\n').includes(ct('init.filledClosedAt', { items: 1 })))
      assert.ok(existsSync(join(paths(w.env).home, 'backups', '9000', 'projects', `${ref.file}.json`)))
    })

    test('init records when old work was closed in the project it runs in only: another project the core keeps stays byte for byte (T-74)', async () => {
      await setUpOlder()
      const closedBy = (one: ProjectRef, text: string) =>
        `${JSON.stringify({ key: one.key, name: one.name, path: one.path, pmId: null, isDismissed: false, nextId: 2, ledger: [{ id: 1, text, owner: null, status: 'done', note: '', createdAt: 1000, updatedAt: 5000 }] }, null, 2)}\n`
      const file = paths(w.env).project(ref)
      write(file, closedBy(ref, 'Retire v1 coupons'))
      // Another project on this computer, kept by the same core, whose item the older core closed too.
      mkdirSync(join(w.root, 'acme-weather'), { recursive: true })
      const other = projectRefOf(join(w.root, 'acme-weather'))
      const otherFile = paths(w.env).project(other)
      const otherText = closedBy(other, 'Show the forecast in Fahrenheit')
      write(otherFile, otherText)
      // The preview counts this project's item alone.
      const line = ct('init.fillClosedAt', { items: 1, backups: join(paths(w.env).home, 'backups') })
      assert.ok((await init(ref, ie({ self: [newer()] }), { yes: false, ci: false }, say)).changes.includes(line))
      said = []
      const out = await init(ref, ie({ self: [newer()], now: 9000 }), { yes: true, ci: false }, say)
      assert.deepEqual(out.failed, [])
      assert.equal(JSON.parse(readFileSync(file, 'utf8')).ledger[0].closedAt, 5000)
      assert.ok(said.join('\n').includes(ct('init.filledClosedAt', { items: 1 })))
      assert.ok(existsSync(join(paths(w.env).home, 'backups', '9000', 'projects', `${ref.file}.json`)))
      // The other project: its file as it was, no backup of it, no copy of it made in the mod's folder.
      assert.equal(readFileSync(otherFile, 'utf8'), otherText)
      assert.ok(!existsSync(join(paths(w.env).home, 'backups', '9000', 'projects', `${other.file}.json`)))
      assert.ok(!existsSync(paths(w.env).legacyProject(other)))
    })

    test('a first setup that fails keeps what it made in the log, as before, for uninstall to undo (T-74)', async () => {
      const unlisted: InstallEnv['run'] = async (argv, cwd, ms) => (argv[0] === 'claude' && argv[1] === 'mcp' && argv[2] === 'list' ? '' : fakeClaude(w.home, hostWith())(argv, cwd, ms))
      const out = await init(ref, ie({ run: unlisted }), { yes: true, ci: false }, say)
      assert.deepEqual(out.failed, [ct('init.mcpNotListed')])
      assert.ok((await readLog(w.env)).entries.length > 0)
    })

    test('a file changed after init loses only what init put in', async () => {
      write(join(w.repo, 'CLAUDE.md'), '# Acme agents\n')
      await init(ref, ie(), { yes: true, ci: false }, say)
      const agents = join(w.repo, 'CLAUDE.md')
      writeFileSync(agents, `${readFileSync(agents, 'utf8')}\nRun the Acme tests first.\n`)
      const settings = join(claude(), 'settings.json')
      writeFileSync(settings, JSON.stringify({ ...JSON.parse(readFileSync(settings, 'utf8')), theme: 'dark' }))
      await uninstall(ref, ie(), { yes: true, hooksOnly: false }, say)
      assert.equal(readFileSync(agents, 'utf8'), '# Acme agents\n\nRun the Acme tests first.\n')
      const left = JSON.parse(readFileSync(settings, 'utf8'))
      assert.equal(left.theme, 'dark')
      assert.deepEqual(left.hooks, { Stop: [{ matcher: '', hooks: [{ type: 'command', command: 'acme-notify' }] }] })
    })

    test('with the desktop mod installed, neither the MCP server nor the hooks go in (3.7)', async () => {
      write(join(claude(), 'local-mods', 'project-pm', '.claude-plugin', 'plugin.json'), '{"name":"project-pm"}\n')
      const out = await roundTrip()
      assert.ok(out.notes.includes(ct('init.modInstalled')))
      assert.ok(!out.applied.some(d => d.kind === 'mcp' || d.kind === 'hooks'))
    })

    test('a desktop mod of 1.1 or later uses the core: the MCP server and the hooks go in beside it (E2)', async () => {
      write(join(claude(), 'local-mods', 'project-pm', '.claude-plugin', 'plugin.json'), '{"name":"project-pm","version":"1.1.0"}\n')
      // A marketplace copy Claude Code no longer has enabled does not count.
      write(join(claude(), 'plugins', 'installed_plugins.json'), JSON.stringify({ version: 2, plugins: { 'project-pm@local-mods': [{ scope: 'user', version: '0.7.0' }] } }))
      const out = await roundTrip()
      assert.ok(out.notes.includes(ct('init.modOnCore')))
      assert.ok(!out.notes.includes(ct('init.modInstalled')))
      assert.ok(out.applied.some(d => d.kind === 'mcp'))
      assert.ok(out.applied.some(d => d.kind === 'hooks'))
    })

    test('the local-mods entry Claude Code keeps for the local copy is that copy: its stale version is not read (T-50)', async () => {
      // As on a desktop machine: the app's local-mods marketplace is the local-mods folder itself, enabled, and
      // installed_plugins.json still lists the version it held when first installed.
      write(join(claude(), 'local-mods', 'project-pm', '.claude-plugin', 'plugin.json'), '{"name":"project-pm","version":"1.1.0"}\n')
      write(join(claude(), 'local-mods', '.claude-plugin', 'marketplace.json'), JSON.stringify({ name: 'local-mods', plugins: [{ name: 'project-pm', source: './project-pm' }] }))
      write(join(claude(), 'plugins', 'known_marketplaces.json'), JSON.stringify({ 'local-mods': { source: { source: 'directory', path: join(claude(), 'local-mods') }, installLocation: join(claude(), 'local-mods') } }))
      write(join(claude(), 'plugins', 'installed_plugins.json'), JSON.stringify({ version: 2, plugins: { 'project-pm@local-mods': [{ scope: 'user', installPath: join(claude(), 'plugins', 'cache', 'local-mods', 'project-pm', '0.7.0'), version: '0.7.0' }] } }))
      const settings = join(claude(), 'settings.json')
      writeFileSync(settings, JSON.stringify({ ...JSON.parse(readFileSync(settings, 'utf8')), enabledPlugins: { 'project-pm@local-mods': true } }, null, 2))
      const out = await roundTrip()
      assert.ok(!out.notes.includes(ct('init.modInstalled')))
      assert.ok(out.applied.some(d => d.kind === 'mcp'))
      assert.ok(out.applied.some(d => d.kind === 'hooks'))
    })

    test('without the marketplace record, an enabled local-mods entry is still the local copy (T-50)', async () => {
      write(join(claude(), 'local-mods', 'project-pm', '.claude-plugin', 'plugin.json'), '{"name":"project-pm","version":"1.1.0"}\n')
      write(join(claude(), 'plugins', 'installed_plugins.json'), JSON.stringify({ version: 2, plugins: { 'project-pm@local-mods': [{ scope: 'user', version: '0.7.0' }] } }))
      const settings = join(claude(), 'settings.json')
      writeFileSync(settings, JSON.stringify({ ...JSON.parse(readFileSync(settings, 'utf8')), enabledPlugins: { 'project-pm@local-mods': true } }, null, 2))
      const out = await roundTrip()
      assert.ok(!out.notes.includes(ct('init.modInstalled')))
      assert.ok(out.applied.some(d => d.kind === 'mcp'))
    })

    test('an enabled marketplace copy older than 1.1 still keeps the MCP server and the hooks out (3.7)', async () => {
      write(join(claude(), 'local-mods', 'project-pm', '.claude-plugin', 'plugin.json'), '{"name":"project-pm","version":"1.1.0"}\n')
      write(join(claude(), 'plugins', 'installed_plugins.json'), JSON.stringify({ version: 2, plugins: { 'project-pm@acme-market': [{ scope: 'user', version: '1.0.0' }] } }))
      const settings = join(claude(), 'settings.json')
      writeFileSync(settings, JSON.stringify({ ...JSON.parse(readFileSync(settings, 'utf8')), enabledPlugins: { 'project-pm@acme-market': true } }, null, 2))
      const out = await roundTrip()
      assert.ok(out.notes.includes(ct('init.modInstalled')))
      assert.ok(!out.applied.some(d => d.kind === 'mcp' || d.kind === 'hooks'))
    })

    test('without Claude Code, init says so and still sets up git and CLAUDE.md', async () => {
      const out = await roundTrip({ run: fakeClaude(w.home, hostWith(), { installed: false }) })
      assert.ok(out.notes.includes(ct('init.noClaude')))
      assert.ok(!out.applied.some(d => d.kind === 'mcp'))
      assert.ok(out.applied.some(d => d.kind === 'prepush'))
    })

    test('without a claude command, the note holds for a terminal and for the desktop app alone, and what the desktop mod records counts at a push (T-164)', async () => {
      write(join(claude(), 'local-mods', 'project-pm', '.claude-plugin', 'plugin.json'), '{"name":"project-pm","version":"1.10.0"}\n')
      const noClaude = fakeClaude(w.home, hostWith(), { installed: false })
      const out = await init(ref, ie({ run: noClaude }), { yes: true, ci: false }, say)
      assert.deepEqual(out.failed, [])
      assert.ok(!out.applied.some(d => d.kind === 'mcp'))
      // Nothing was added for the mod to use: init does not say that it uses it.
      assert.ok(!out.notes.includes(ct('init.modOnCore')))
      const note = out.notes.find(one => one === ct('init.noClaude'))
      assert.ok(note)
      for (const words of lang === 'en' ? ['desktop app', 'nothing to do', 'reads the same data', 'git pm open', 'in a terminal', 'run init again'] : ['桌面版', '不用處理', '同一份資料', 'git pm open', '終端機', '再執行一次 init']) assert.ok(note.includes(words), words)
      // The mod goes on with tools of its own, which write its own copy of the project: the push check reads that one too.
      const sha = w.commit('coupon.js', 'export const ACME10 = 0.1\n', 'Add the coupon field')
      const item = { id: 1, text: 'Add the Acme coupon field', owner: null, status: 'open', note: '', createdAt: 1000, updatedAt: 2000 }
      const byMod = (one: object) => write(paths(w.env).legacyProject(ref), JSON.stringify({ key: ref.key, name: ref.name, path: ref.path, pmId: 'local_pm', isDismissed: false, nextId: 2, ledger: [one] }))
      const push = () => checkPrePush(ref, `refs/heads/main ${sha} refs/heads/main ${'0'.repeat(40)}\n`, hostWith(), w.env)
      byMod(item)
      assert.equal((await push()).ok, false)
      byMod({ ...item, qa: { result: 'pass', by: 'agent:qa1', at: 2000, note: '', commit: sha } })
      assert.equal((await push()).ok, true)
    })

    test('without claude on PATH, the Claude Code the desktop app bundles adds the MCP server (T-50)', { skip: process.platform === 'win32' ? false : 'the desktop app folder is a Windows one' }, async () => {
      const local = join(w.home, 'AppData', 'Local')
      const bundled = join(local, 'Claude-Data', 'claude_acme01', 'claude-code', '2.1.9', 'a1b2c3d4e5f6', 'claude.exe')
      write(bundled, '')
      const asClaude = fakeClaude(w.home, hostWith())
      const run: InstallEnv['run'] = (argv, cwd, timeoutMs) => (argv[0] === 'claude' ? Promise.resolve(null) : argv[0] === bundled ? asClaude(['claude', ...argv.slice(1)], cwd, timeoutMs) : asClaude(argv, cwd, timeoutMs))
      const env = { ...w.env, LOCALAPPDATA: local }
      const out = await roundTrip({ env, run })
      assert.ok(!out.notes.includes(ct('init.noClaude')))
      assert.ok(out.applied.some(d => d.kind === 'mcp'))
    })

    test('a project-pm MCP server init did not add is left alone', async () => {
      writeFileSync(join(w.home, '.claude.json'), `${JSON.stringify({ numStartups: 3, mcpServers: { 'project-pm': { command: 'npx', args: ['-y', 'project-pm@0.9.0', 'mcp'] } } }, null, 2)}\n`)
      const out = await roundTrip()
      assert.ok(out.notes.includes(ct('init.mcpTaken')))
    })

    test('--ci adds the QA workflow, and uninstall takes it and its folders out', async () => {
      const before = snapshot(w.home, w.repo)
      await init(ref, ie(), { yes: true, ci: true }, say)
      assert.ok(readFileSync(join(w.repo, '.github', 'workflows', 'project-pm-qa.yml'), 'utf8').startsWith('# project-pm:start v1'))
      await uninstall(ref, ie(), { yes: true, hooksOnly: false }, say)
      assert.deepEqual(snapshot(w.home, w.repo), before)
    })

    test('the AGENTS.md files a project has of its own are left as they are (T-40)', async () => {
      write(join(w.repo, 'AGENTS.md'), '# Acme agents\nUse pnpm.\n')
      write(join(w.repo, 'AGENTS.override.md'), `# Acme override\n${'Acme rule.\n'.repeat(3000)}`)
      const out = await roundTrip()
      assert.ok(!out.applied.some(d => 'file' in d && d.file.includes('AGENTS')))
      assert.equal(readFileSync(join(w.repo, 'AGENTS.md'), 'utf8'), '# Acme agents\nUse pnpm.\n')
    })

    /** What v1.0's init wrote for this project's instructions: its AGENTS.md section, and @AGENTS.md atop a CLAUDE.md there was. */
    const v1Install = async () => {
      const v1Section = `${START}\n## Project PM\n\nProject PM keeps this project's work list and its QA. Every AI tool working in this project: …\n${END}`
      const done: Done[] = []
      const keep = async (change: Parameters<typeof apply>[0]) => {
        const { prior: _, ...one } = await apply(change, ie(), ref)
        done.push(one)
      }
      const hadClaudeMd = existsSync(join(w.repo, 'CLAUDE.md'))
      await keep({ kind: 'text', file: join(w.repo, 'AGENTS.md'), block: v1Section })
      if (hadClaudeMd) await keep({ kind: 'text', file: join(w.repo, 'CLAUDE.md'), block: `${START}\n@AGENTS.md\n${END}`, atTop: true })
      await writeLog(w.env, { version: '1.0.0', entries: done })
    }

    for (const [name, files] of [
      ['no CLAUDE.md, no AGENTS.md', {}],
      ['its own CLAUDE.md (CRLF) and AGENTS.md', { 'CLAUDE.md': '# Acme\r\nShip on Fridays.\r\n', 'AGENTS.md': '# Acme agents\nUse pnpm.' }],
    ] as const) {
      test(`a v1.0 install (${name}): uninstall puts AGENTS.md and CLAUDE.md back as they were`, async () => {
        for (const [file, text] of Object.entries(files)) write(join(w.repo, file), text)
        const before = snapshot(w.home, w.repo)
        await v1Install()
        assert.ok(readFileSync(join(w.repo, 'AGENTS.md'), 'utf8').includes(START))
        await uninstall(ref, ie(), { yes: true, hooksOnly: false }, say)
        assert.deepEqual(snapshot(w.home, w.repo), before)
      })

      test(`a v1.0 install (${name}): init moves the section into CLAUDE.md, and uninstall still puts everything back`, async () => {
        for (const [file, text] of Object.entries(files)) write(join(w.repo, file), text)
        const before = snapshot(w.home, w.repo)
        await v1Install()
        const out = await init(ref, ie({ now: Date.now() + 1000 }), { yes: true, ci: false }, say)
        assert.deepEqual(out.failed, [])
        assert.ok(said.join('\n').includes(ct('init.retire', { file: join(w.repo, 'AGENTS.md') })))
        // AGENTS.md as it was before v1.0 (none, or the project's own); CLAUDE.md with the section, not @AGENTS.md.
        const own = (files as Record<string, string>)['AGENTS.md']
        if (own !== undefined) assert.equal(readFileSync(join(w.repo, 'AGENTS.md'), 'utf8'), own)
        else assert.ok(!existsSync(join(w.repo, 'AGENTS.md')))
        const claudeMd = readFileSync(join(w.repo, 'CLAUDE.md'), 'utf8')
        assert.ok(claudeMd.includes(claudeSection()))
        assert.ok(!claudeMd.includes('@AGENTS.md'))
        assert.ok(!(await readLog(w.env)).entries.some(e => 'file' in e && e.file.endsWith('AGENTS.md')))
        await uninstall(ref, ie(), { yes: true, hooksOnly: false }, say)
        assert.deepEqual(snapshot(w.home, w.repo), before)
      })
    }

    test('a v1.0 AGENTS.md that now leads to a network share stops init before anything is changed (T-39, T-40)', async t => {
      if (process.platform !== 'win32') return t.skip('only Windows reads \\\\host\\share as another machine')
      await v1Install()
      const before = snapshot(w.home, w.repo)
      const fs = watchFs({ [join(w.repo, 'AGENTS.md')]: `\\\\${PROBE_HOST}\\share\\AGENTS.md` })
      try {
        await assert.rejects(init(ref, ie(), { yes: true, ci: false }, say), NotPlainPathError)
        assert.deepEqual(fs.remote, [])
      } finally {
        fs.restore()
      }
      assert.deepEqual(snapshot(w.home, w.repo), before)
    })

    test('uninstall in one project keeps what another project still uses', async () => {
      const other = join(w.root, 'acme-admin')
      mkdirSync(other)
      git(other, 'init', '-q', '-b', 'main')
      const otherRef = (await resolveProject(other))!
      const before = snapshot(w.home, w.repo, other)
      await init(ref, ie(), { yes: true, ci: false }, say)
      await init(otherRef, ie(), { yes: true, ci: false }, say)
      await uninstall(ref, ie(), { yes: true, hooksOnly: false }, say)
      assert.ok(existsSync(join(claude(), 'skills', 'project-pm', 'SKILL.md')))
      assert.ok(existsSync(join(other, '.git', 'hooks', 'pre-push')))
      assert.ok(!existsSync(join(w.repo, '.git', 'hooks', 'pre-push')))
      await uninstall(otherRef, ie(), { yes: true, hooksOnly: false }, say)
      assert.deepEqual(snapshot(w.home, w.repo, other), before)
    })

    test('uninstall --hooks takes out the git hook and the alias alone', async () => {
      await init(ref, ie(), { yes: true, ci: false }, say)
      await uninstall(ref, ie(), { yes: true, hooksOnly: true }, say)
      assert.ok(!existsSync(join(w.repo, '.git', 'hooks', 'pre-push')))
      assert.ok(existsSync(join(w.repo, 'CLAUDE.md')))
      assert.deepEqual((await readLog(w.env)).entries.map(e => e.kind).sort(), ['hooks', 'mcp', 'text', 'whole'])
    })

    test('the single executable is copied into ~/.project-pm/bin, every setting points at the copy, and uninstall takes it out', async () => {
      const exe = join(w.root, 'Downloads', 'project-pm.exe')
      write(exe, 'MZ acme stand-in for the program')
      // Written with forward slashes, as a person may set it on Windows.
      const env = { ...w.env, PROJECT_PM_HOME: w.env.PROJECT_PM_HOME!.replace(/\\/g, '/') }
      const out = await init(ref, ie({ env, exe }), { yes: true, ci: false }, say)
      const copy = binPath(env)
      assert.equal(readFileSync(copy, 'utf8'), 'MZ acme stand-in for the program')
      assert.deepEqual(out.applied.find(d => d.kind === 'mcp')?.command, [copy, 'mcp'])
      assert.equal(git(w.repo, 'config', '--local', '--get', 'alias.pm'), `!${shCommand([copy])}`)
      await uninstall(ref, ie({ env, exe }), { yes: true, hooksOnly: false }, say)
      assert.ok(!existsSync(copy))
      assert.ok(!existsSync(join(copy, '..')))
    })

    test('the program and what init sets aside go into folders closed to other accounts (T-113)', async t => {
      if (process.platform === 'win32') return t.skip('Windows has no modes')
      const exe = join(w.root, 'Downloads', 'project-pm')
      write(exe, 'acme stand-in for the program')
      const settings = join(claude(), 'settings.json')
      const mode = (file: string) => (statSync(file).mode & 0o777).toString(8)
      const was = mode(settings)
      const out = await init(ref, ie({ exe }), { yes: true, ci: false }, say)
      assert.deepEqual(out.failed, [])
      const home = w.env.PROJECT_PM_HOME!
      const backup = out.applied.find(d => d.kind === 'hooks')!.backup!
      assert.deepEqual([home, join(home, 'bin'), join(home, 'backups'), join(backup, '..')].map(mode), ['700', '700', '700', '700'])
      assert.deepEqual([binPath(w.env), paths(w.env).installLog].map(mode), ['700', '600'])
      // What is not Project PM's own is as open as before.
      assert.equal(mode(settings), was)
    })

    test('a copy that cannot be deleted (Windows: the program running) leaves a sound log, the rest undone, and the way on', async () => {
      const before = snapshot(w.home, w.repo)
      const exe = join(w.root, 'Downloads', 'project-pm.exe')
      write(exe, 'MZ acme stand-in for the program')
      await init(ref, ie({ exe }), { yes: true, ci: false }, say)
      const copy = binPath(w.env)
      // A folder with a file in it stands for a file the system will not delete: rm fails the same way.
      rmSync(copy)
      write(join(copy, 'busy'), 'in use')
      said = []
      const undone = await uninstall(ref, ie({ exe }), { yes: true, hooksOnly: false }, say)
      assert.ok(undone > 0)
      assert.deepEqual(snapshot(w.home, w.repo), before)
      const left = (await readLog(w.env)).entries
      assert.deepEqual(left.map(e => e.kind), ['copy'])
      assert.ok(said.join('\n').includes(copy))
      // Once the file is free, uninstall finishes the job.
      rmSync(copy, { recursive: true })
      write(copy, 'MZ')
      await uninstall(ref, ie({ exe }), { yes: true, hooksOnly: false }, say)
      assert.deepEqual((await readLog(w.env)).entries, [])
      assert.ok(!existsSync(copy))
    })

    for (const code of ['EBUSY', 'EPERM', 'EACCES']) {
      test(`a copy held for a moment (${code}) is tried again and removed (T-195)`, async () => {
        const exe = join(w.root, 'Downloads', 'project-pm.exe')
        write(exe, 'MZ acme stand-in for the program')
        await init(ref, ie({ exe }), { yes: true, ci: false }, say)
        const copy = binPath(w.env)
        let until = 0
        const restore = patchFs(fsp => {
          const { rm } = fsp as unknown as { rm: (...args: unknown[]) => Promise<void> }
          Object.assign(fsp, {
            rm: async (file: unknown, ...more: unknown[]) => {
              if (file === copy && Date.now() < (until ||= Date.now() + 300)) throw Object.assign(new Error(`${code}: acme`), { code })

              return rm(file, ...more)
            },
          })
        })
        said = []
        await uninstall(ref, ie({ exe }), { yes: true, hooksOnly: false }, say).finally(restore)
        assert.ok(!said.some(text => text.includes(`${code}: acme`)), said.join('\n'))
        assert.deepEqual((await readLog(w.env)).entries, [])
        assert.ok(!existsSync(copy))
      })
    }

    test('a program put in the copy\'s place while it is tried again is not deleted: a failure, and it stays recorded (T-195)', async () => {
      const exe = join(w.root, 'Downloads', 'project-pm.exe')
      write(exe, 'MZ acme stand-in for the program')
      await init(ref, ie({ exe }), { yes: true, ci: false }, say)
      const copy = binPath(w.env)
      let tries = 0
      const restore = patchFs(fsp => {
        const { rm } = fsp as unknown as { rm: (...args: unknown[]) => Promise<void> }
        Object.assign(fsp, {
          rm: async (file: unknown, ...more: unknown[]) => {
            if (file !== copy || tries++) return rm(file, ...more)
            // As an install does: the new program is made beside it and renamed into place.
            write(`${copy}.new`, 'MZ acme newer program')
            renameSync(`${copy}.new`, copy)
            throw Object.assign(new Error('EBUSY: acme'), { code: 'EBUSY' })
          },
        })
      })
      said = []
      await uninstall(ref, ie({ exe }), { yes: true, hooksOnly: false }, say).finally(restore)
      assert.equal(readFileSync(copy, 'utf8'), 'MZ acme newer program')
      assert.ok(said.some(text => text.startsWith('! ') && text.includes('EBUSY: acme')), said.join('\n'))
      assert.deepEqual((await readLog(w.env)).entries.map(e => e.kind), ['copy'])
    })

    test('a copy held for good is given up after a bounded wait: a failure, and it stays recorded (T-195)', async () => {
      const exe = join(w.root, 'Downloads', 'project-pm.exe')
      write(exe, 'MZ acme stand-in for the program')
      await init(ref, ie({ exe }), { yes: true, ci: false }, say)
      const copy = binPath(w.env)
      let tries = 0
      const restore = patchFs(fsp => {
        const { rm } = fsp as unknown as { rm: (...args: unknown[]) => Promise<void> }
        Object.assign(fsp, { rm: (file: unknown, ...more: unknown[]) => (file === copy && ++tries ? Promise.reject(Object.assign(new Error('EBUSY: acme'), { code: 'EBUSY' })) : rm(file, ...more)) })
      })
      said = []
      await uninstall(ref, ie({ exe }), { yes: true, hooksOnly: false }, say).finally(restore)
      assert.ok(tries > 1 && tries < 50, String(tries))
      assert.ok(said.some(text => text.startsWith('! ') && text.includes('EBUSY: acme') && text.includes('uninstall --yes')), said.join('\n'))
      assert.deepEqual((await readLog(w.env)).entries.map(e => e.kind), ['copy'])
      assert.ok(existsSync(copy))
    })

    test('a .project-pm/ folder in the project that git would commit gets a reminder, and .gitignore is left alone (2.1)', async () => {
      write(join(w.repo, '.project-pm', 'notes.json'), '{"acme":"draft"}')
      let out = await init(ref, ie(), { yes: false, ci: false }, say)
      assert.ok(out.notes.includes(ct('init.gitignoreHint')), out.notes.join('\n'))
      assert.ok(!existsSync(join(w.repo, '.gitignore')))
      write(join(w.repo, '.gitignore'), 'node_modules/\n.project-pm/\n')
      out = await init(ref, ie(), { yes: false, ci: false }, say)
      assert.ok(!out.notes.includes(ct('init.gitignoreHint')))
      assert.equal(readFileSync(join(w.repo, '.gitignore'), 'utf8'), 'node_modules/\n.project-pm/\n')
    })

    test('a committed CLAUDE.md or .project-pm that leads to a network share stops init before anything is read or written there (T-39)', async t => {
      if (process.platform !== 'win32') return t.skip('only Windows reads \\\\host\\share as another machine')
      // AGENTS.md files are never read since v1.1 (T-40): one that leads to a share is never connected to either.
      for (const name of ['AGENTS.md', 'AGENTS.override.md']) {
        const before = snapshot(w.home, w.repo)
        const fs = watchFs({ [join(w.repo, name)]: `\\\\${PROBE_HOST}\\share\\${name}` })
        try {
          await init(ref, ie(), { yes: false, ci: false }, say)
          assert.deepEqual(fs.remote, [], name)
        } finally {
          fs.restore()
        }
        assert.deepEqual(snapshot(w.home, w.repo), before, name)
      }
      for (const name of ['CLAUDE.md']) {
        const before = snapshot(w.home, w.repo)
        const fs = watchFs({ [join(w.repo, name)]: `\\\\${PROBE_HOST}\\share\\${name}` })
        try {
          await assert.rejects(init(ref, ie(), { yes: true, ci: false }, say), NotPlainPathError, name)
          assert.deepEqual(fs.remote, [], name)
        } finally {
          fs.restore()
        }
        assert.deepEqual(snapshot(w.home, w.repo), before, name)
      }
      const fs = watchFs({ [join(w.repo, '.project-pm')]: `\\\\?\\UNC\\${PROBE_HOST}\\share` })
      try {
        await assert.rejects(init(ref, ie(), { yes: false, ci: false }, say), NotPlainPathError)
        assert.deepEqual(fs.remote, [])
      } finally {
        fs.restore()
      }
    })

    /** Makes `file` a link to `target`; false where this account may not (Windows without Developer Mode: GitHub's may). */
    const link = (target: string, file: string) => {
      mkdirSync(join(file, '..'), { recursive: true })
      rmSync(file, { force: true })
      try {
        symlinkSync(target, file, 'file')
      } catch (err) {
        if (process.platform === 'win32' && (err as NodeJS.ErrnoException).code === 'EPERM') return false
        throw err
      }

      return true
    }
    const NO_LINKS = 'this Windows account may not make file links'

    test('a CLAUDE.md or settings.json that is a link stays one: init, an update and uninstall change the file it leads to (T-113)', async t => {
      const settings = join(claude(), 'settings.json')
      const kept = join(w.root, 'acme-dotfiles', 'settings.json')
      const agents = join(w.repo, 'docs', 'AGENTS.md')
      write(kept, readFileSync(settings, 'utf8'))
      write(agents, '# Acme rules\n')
      if (!link(kept, settings)) return t.skip(NO_LINKS)
      link(join('docs', 'AGENTS.md'), join(w.repo, 'CLAUDE.md'))
      const before = snapshot(w.home, w.repo, join(w.root, 'acme-dotfiles'))
      const areLinks = () => {
        assert.equal(readlinkSync(settings), kept)
        assert.equal(readlinkSync(join(w.repo, 'CLAUDE.md')), join('docs', 'AGENTS.md'))
      }
      const { changes } = await init(ref, ie(), { yes: false, ci: false }, say)
      assert.ok(changes.some(text => text.includes(settings) && text.endsWith(ct('init.linkOutside', { file: settings, target: kept }))), changes.join('\n'))
      assert.ok(changes.some(text => text.endsWith(ct('init.link', { file: join(w.repo, 'CLAUDE.md'), target: agents }))), changes.join('\n'))
      assert.deepEqual(snapshot(w.home, w.repo, join(w.root, 'acme-dotfiles')), before)
      // Set up, then updated to another program.
      for (const program of ['/opt/acme/project-pm-1', '/opt/acme/project-pm-2']) {
        const out = await init(ref, ie({ self: [program] }), { yes: true, ci: false }, say)
        assert.deepEqual(out.failed, [])
        areLinks()
        assert.ok(readFileSync(kept, 'utf8').includes(`${program} hook claude-code Stop`))
        assert.equal(readFileSync(agents, 'utf8'), `# Acme rules\n\n${claudeSection()}\n`)
      }
      // An update that fails is put back through the links too.
      const run = fakeClaude(w.home, hostWith())
      const failing: InstallEnv['run'] = async (argv, cwd, timeoutMs) => (argv[1] === 'mcp' && argv[2] === 'list' ? 'nothing' : run(argv, cwd, timeoutMs))
      assert.notDeepEqual((await init(ref, ie({ self: ['/opt/acme/project-pm-3'], run: failing }), { yes: true, ci: false }, say)).failed, [])
      areLinks()
      assert.ok(readFileSync(kept, 'utf8').includes('/opt/acme/project-pm-2 hook claude-code Stop'))
      await uninstall(ref, ie(), { yes: true, hooksOnly: false }, say)
      areLinks()
      assert.deepEqual(snapshot(w.home, w.repo, join(w.root, 'acme-dotfiles')), before)
    })

    test('changed since init, a file behind a link loses only what init put in, and the link stays (T-113)', async t => {
      const kept = join(w.root, 'acme-notes', 'CLAUDE.md')
      write(kept, '# Acme rules\n')
      if (!link(kept, join(w.repo, 'CLAUDE.md'))) return t.skip(NO_LINKS)
      const { changes } = await init(ref, ie(), { yes: true, ci: false }, say)
      assert.equal(readlinkSync(join(w.repo, 'CLAUDE.md')), kept)
      assert.ok(changes.some(text => text.endsWith(ct('init.linkOutside', { file: join(w.repo, 'CLAUDE.md'), target: kept }))), changes.join('\n'))
      writeFileSync(kept, `${readFileSync(kept, 'utf8')}\nMore Acme rules\n`)
      await uninstall(ref, ie(), { yes: true, hooksOnly: false }, say)
      assert.equal(readlinkSync(join(w.repo, 'CLAUDE.md')), kept)
      assert.equal(readFileSync(kept, 'utf8'), '# Acme rules\n\nMore Acme rules\n')
    })

    test('a broken link stops init before anything is changed, and uninstall leaves it and says so (T-113)', async t => {
      const files = [join(w.repo, 'CLAUDE.md'), join(claude(), 'settings.json')]
      const own = readFileSync(files[1]!, 'utf8')
      const gone = join(w.root, 'acme-gone.md')
      for (const file of files) {
        if (!link(gone, file)) return t.skip(NO_LINKS)
        for (const yes of [false, true]) {
          said = []
          const out = await init(ref, ie(), { yes, ci: false }, say)
          const why = ct('init.brokenLink', { reason: ct('link.broken', { file, target: gone }) })
          assert.deepEqual([out.applied, out.changes, out.failed, said], [[], [], [why], [why]])
          assert.equal(readlinkSync(file), gone)
          assert.ok(!existsSync(gone))
          assert.ok(!existsSync(join(w.repo, '.git', 'hooks', 'pre-push')))
          assert.deepEqual((await readLog(w.env)).entries, [])
        }
        rmSync(file)
        if (file === files[1]) write(file, own)
      }
      write(gone, '# Acme rules\n')
      link(gone, files[0]!)
      await init(ref, ie(), { yes: true, ci: false }, say)
      rmSync(gone)
      said = []
      await uninstall(ref, ie(), { yes: true, hooksOnly: false }, say)
      assert.ok(said.some(text => text.includes(ct('link.broken', { file: files[0]!, target: gone }))), said.join('\n'))
      assert.ok(lstatSync(files[0]!).isSymbolicLink())
      assert.deepEqual((await readLog(w.env)).entries.map(e => e.kind), ['text'])
    })

    test('no .project-pm/ folder in the project: no reminder', async () => {
      const out = await init(ref, ie(), { yes: false, ci: false }, say)
      assert.ok(!out.notes.some(note => note.includes('.gitignore')))
    })

    test('uninstall without --yes only lists', async () => {
      await init(ref, ie(), { yes: true, ci: false }, say)
      const after = snapshot(w.home, w.repo)
      said = []
      assert.equal(await uninstall(ref, ie(), { yes: false, hooksOnly: false }, say), 0)
      assert.deepEqual(snapshot(w.home, w.repo), after)
      assert.ok(said.join('\n').includes(ct('uninstall.dryRun')))
    })
  })
}

for (const lang of LANGS) {
  describe(`the program is already in ~/.project-pm/bin, and running (T-115, ${lang})`, () => {
    let w: World
    let ref: ProjectRef
    let other: ProjectRef
    let program: string
    let download: string
    const running: ChildProcess[] = []
    const ie = (extra: Partial<InstallEnv> = {}): InstallEnv => ({ env: w.env, run: fakeClaude(w.home, hostWith()), home: w.home, self: [], exe: download, now: Date.now(), ...extra })
    const setUp = (where: ProjectRef, extra: Partial<InstallEnv> = {}) => init(where, ie(extra), { yes: true, ci: false }, () => undefined)
    const stop = () => Promise.all(running.splice(0).map(child => new Promise<void>(done => (child.exitCode === null ? child.once('exit', () => done()) && child.kill() : done()))))
    const inBin = () => readdirSync(join(program, '..')).sort()

    beforeEach(async () => {
      w = world(lang)
      writeFileSync(join(w.home, '.claude.json'), '{}\n')
      ref = (await resolveProject(w.repo))!
      const repo = join(w.root, 'acme-blog')
      mkdirSync(repo)
      git(repo, 'init', '-q', '-b', 'main')
      other = (await resolveProject(repo))!
      program = binPath(w.env)
      // Node itself stands for the program: a real one, run from where init put it, as a session's MCP server is.
      download = join(w.root, basename(program))
      copyFileSync(process.execPath, download)
      assert.deepEqual((await setUp(ref)).failed, [])
      const child = spawn(program, ['-e', 'console.log(1); setInterval(() => {}, 1000)'], { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true })
      running.push(child)
      await new Promise(done => child.stdout!.once('data', done))
    })
    afterEach(async () => {
      await stop()
      w.done()
    })

    test('the same program: a second project is set up without a copy, and one that fails leaves it there', { timeout: 120_000 }, async () => {
      const before = statSync(program)
      const unlisted: InstallEnv['run'] = async (argv, cwd, ms) => (argv[1] === 'mcp' && argv[2] === 'list' ? '' : fakeClaude(w.home, hostWith())(argv, cwd, ms))
      assert.deepEqual((await setUp(ref, { run: unlisted })).failed, [ct('init.mcpNotListed'), ct('init.rolledBack')])
      assert.ok(existsSync(program))
      assert.deepEqual((await setUp(other)).failed, [])
      const after = statSync(program)
      assert.deepEqual([after.ino, after.mtimeMs, after.size], [before.ino, before.mtimeMs, before.size])
      assert.deepEqual(inBin(), [basename(program)])
      assert.equal((await readLog(w.env)).entries.filter(e => e.kind === 'copy').length, 1)
      // The first project's uninstall keeps what the second still uses; the last one takes the program out.
      await uninstall(ref, ie(), { yes: true, hooksOnly: false }, () => undefined)
      assert.ok(existsSync(program))
      await stop()
      await uninstall(other, ie(), { yes: true, hooksOnly: false }, () => undefined)
      assert.ok(!existsSync(join(program, '..')))
    })

    test('another project\'s uninstall took the program away while this one waited to be set up: nothing is changed, and it says why and what to do (T-168)', { timeout: 120_000 }, async () => {
      // Init is run by the program in the bin folder itself, which has nothing to copy.
      await uninstall(ref, ie({ exe: program }), { yes: true, hooksOnly: false }, () => undefined)
      assert.ok(!existsSync(program))
      const before = snapshot(w.home, other.path)
      const said: string[] = []
      const gone = ct('init.programGone', { file: program })
      const out = await init(other, ie({ exe: program }), { yes: true, ci: false }, text => said.push(text))
      assert.deepEqual(out, { applied: [], notes: [gone], failed: [gone], changes: [] })
      assert.deepEqual(said, [gone])
      assert.deepEqual(snapshot(w.home, other.path), before)
      assert.deepEqual((await readLog(w.env)).entries, [])
      // From a program that is there, it goes through.
      assert.deepEqual((await setUp(other)).failed, [])
      assert.ok(existsSync(program))
    })

    test('another program of the same size: it takes the place of the running one, which goes on, and is cleared away later', { timeout: 120_000 }, async () => {
      const bytes = readFileSync(download)
      bytes[bytes.length - 1] = bytes[bytes.length - 1]! ^ 0xff
      writeFileSync(download, bytes)
      assert.deepEqual((await setUp(other)).failed, [])
      assert.ok(readFileSync(program).equals(bytes))
      if (process.platform !== 'win32') assert.equal(statSync(program).mode & 0o100, 0o100)
      assert.equal(running[0]!.exitCode, null)
      assert.ok(!inBin().some(name => name.endsWith('.tmp')), inBin().join())
      await stop()
      // The next setup clears away the old one, which nothing runs any more.
      assert.deepEqual((await setUp(ref)).failed, [])
      assert.deepEqual(inBin(), [basename(program)])
      for (const one of [ref, other]) await uninstall(one, ie(), { yes: true, hooksOnly: false }, () => undefined)
      assert.ok(!existsSync(join(program, '..')))
    })

    const onWindows = { skip: process.platform !== 'win32' && 'Windows only: elsewhere a running program can be deleted', timeout: 120_000 }
    const remove = async (where: ProjectRef) => {
      const said: string[] = []
      await uninstall(where, ie(), { yes: true, hooksOnly: false }, text => said.push(text))

      return said
    }

    test('a session still runs it as setup is removed: all the rest is undone, and it is out of the way of a later setup, which clears it away (T-167)', onWindows, async () => {
      const said = await remove(ref)
      assert.deepEqual((await readLog(w.env)).entries, [])
      assert.equal(running[0]!.exitCode, null)
      const left = inBin()
      assert.equal(left.length, 1, left.join())
      assert.match(left[0]!, /^project-pm-\d+\.\d+\.\d+\.exe\.old-[0-9a-f]{8}$/)
      const note = ct('uninstall.programInUse', { file: basename(program), folder: join(program, '..') })
      assert.deepEqual(said.slice(-1), [`! ${note}`])
      // Nothing to try again, and no command to run.
      assert.doesNotMatch(note, /try again|uninstall|--yes|再試|再執行|EPERM/i)
      // Nothing is set up, so there is nothing to remove; and it is set up again while the old one still runs.
      assert.deepEqual(await remove(ref), [ct('uninstall.nothing')])
      assert.deepEqual((await setUp(ref)).failed, [])
      assert.deepEqual(inBin(), [basename(program), left[0]!].sort())
      await stop()
      assert.deepEqual((await setUp(other)).failed, [])
      assert.deepEqual(inBin(), [basename(program)])
      for (const one of [ref, other]) assert.ok(!(await remove(one)).some(text => text.startsWith('! ')))
      assert.ok(!existsSync(join(program, '..')))
    })

    for (const code of ['EPERM', 'EACCES', 'EBUSY']) {
      test(`it cannot be deleted (${code}), and nothing says that it is in use: that is a failure as before, and it stays recorded (T-167)`, { timeout: 120_000 }, async () => {
        await stop()
        // Windows goes on holding a program for a moment after it has ended.
        for (let tries = 0; tries < 100; tries++) {
          try {
            closeSync(openSync(program, 'r+'))
            break
          } catch {
            await new Promise(done => setTimeout(done, 100))
          }
        }
        const restore = patchFs(fsp => {
          const { rm } = fsp as unknown as { rm: (...args: unknown[]) => Promise<void> }
          Object.assign(fsp, { rm: (file: unknown, ...more: unknown[]) => (file === program ? Promise.reject(Object.assign(new Error(`${code}: acme`), { code })) : rm(file, ...more)) })
        })
        const said = await remove(ref).finally(restore)
        assert.ok(said.some(text => text.startsWith('! ') && text.includes(`${code}: acme`) && text.includes('uninstall --yes')), said.join('\n'))
        assert.deepEqual((await readLog(w.env)).entries.map(e => e.kind), ['copy'])
        assert.deepEqual(inBin(), [basename(program)])
        await remove(ref)
        assert.ok(!existsSync(join(program, '..')))
      })
    }

    test('another program, and the one in place can be neither replaced nor moved: said with what to do, and nothing half done', { timeout: 120_000 }, async () => {
      const before = readFileSync(program)
      writeFileSync(download, Buffer.concat([before, Buffer.from('acme')]))
      const busy = () => Promise.reject(Object.assign(new Error('EBUSY: resource busy or locked'), { code: 'EBUSY' }))
      const restore = patchFs(fsp => {
        const { rename, copyFile } = fsp as unknown as Record<'rename' | 'copyFile', (...args: unknown[]) => Promise<void>>
        Object.assign(fsp, {
          rename: (from: unknown, to: unknown) => (from === program || to === program ? busy() : rename(from, to)),
          copyFile: (from: unknown, to: unknown, ...more: unknown[]) => (to === program ? busy() : copyFile(from, to, ...more)),
        })
      })
      let failed: string[]
      try {
        ;({ failed } = await setUp(ref))
      } finally {
        restore()
      }
      assert.ok(failed[0]!.includes(ct('init.programInUse', { file: program, reason: 'EBUSY: resource busy or locked' })), failed.join('\n'))
      assert.equal(failed.at(-1), ct('init.rolledBack'))
      assert.ok(readFileSync(program).equals(before))
      assert.deepEqual(inBin(), [basename(program)])
    })
  })
}

describe('the pieces of a section', () => {
  test('withBlock and withoutBlock undo each other, after any ending', () => {
    const block = `${START}\nAcme\n${END}`
    for (const text of ['', '# A', '# A\n', '# A\n\n', '# A\r\n']) {
      const sep = text.length && !text.endsWith('\n\n') ? (text.endsWith('\n') ? '\n' : '\n\n') : ''
      assert.equal(withoutBlock(withBlock(text, block), sep), text)
      assert.equal(withoutBlock(withBlock(text, block, true)), text)
    }
    assert.equal(withBlock(withBlock('# A\n', block), `${START}\nNew\n${END}`), `# A\n\n${START}\nNew\n${END}\n`)
  })

  test('shCommand quotes what sh would split, with slashes forward', () => {
    assert.equal(shCommand(['C:\\Users\\Acme Dev\\pm.exe', 'mcp']), '"C:/Users/Acme Dev/pm.exe" mcp')
    assert.equal(shCommand(['/usr/local/bin/project-pm']), '/usr/local/bin/project-pm')
    assert.equal(shCommand(['npx', '-y', 'project-pm@1.0.0']), 'npx -y project-pm@1.0.0')
    assert.equal(shCommand(['/opt/a$b']), '"/opt/a\\$b"')
  })
})

describe('how Claude Code starts the server from npm', () => {
  test('npx goes through cmd /c on Windows only; the single executable as it is', () => {
    assert.deepEqual(mcpLauncher(['npx', '-y', 'project-pm@1.0.0'], 'win32'), ['cmd', '/c', 'npx', '-y', 'project-pm@1.0.0'])
    assert.deepEqual(mcpLauncher(['npx', '-y', 'project-pm@1.0.0'], 'linux'), ['npx', '-y', 'project-pm@1.0.0'])
    assert.deepEqual(mcpLauncher(['C:\\Acme\\project-pm-1.0.0.exe'], 'win32'), ['C:\\Acme\\project-pm-1.0.0.exe'])
  })
})

describe('deleting the running program once it ends (T-37 QA2 2)', () => {
  const onWindows = { skip: process.platform !== 'win32' && 'Windows only: elsewhere a running program can be deleted', timeout: 90_000 }
  let w: World
  let running: ChildProcess | null = null
  beforeEach(() => {
    w = world('en')
  })
  afterEach(async () => {
    // kill() only asks Windows to end the program and returns at once: until it has exited, its file is still in use and
    // the world's folder cannot be deleted (EPERM on a busy runner, T-66). So the folder goes only after the exit.
    const child = running
    running = null
    if (child?.pid !== undefined && child.exitCode === null && child.signalCode === null) {
      const gone = new Promise(resolve => {
        child.once('exit', resolve)
        child.once('error', resolve)
      })
      child.kill()
      await gone
    }
    w.done()
  })
  /** A program in the bin folder, kept running for `seconds` (a copy of Windows' ping, which holds its own file). */
  const runFromBin = (seconds: number) => {
    const bin = paths(w.env).bin
    mkdirSync(bin, { recursive: true })
    const file = join(bin, 'project-pm-1.0.0.exe')
    copyFileSync(join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'PING.EXE'), file)
    running = spawn(file, ['-n', String(seconds + 1), '127.0.0.1'], { stdio: 'ignore', windowsHide: true })

    return { bin, file, ended: new Promise(resolve => running!.on('exit', resolve)) }
  }
  const until = async (done: () => boolean, ms: number) => {
    for (const end = Date.now() + ms; !done() && Date.now() < end; ) await new Promise(resolve => setTimeout(resolve, 200))

    return done()
  }

  test('a file outside the data folder\'s bin is never scheduled, however its path is written', () => {
    const bin = paths(w.env).bin
    mkdirSync(bin, { recursive: true })
    const outside = join(w.repo, 'acme.exe')
    writeFileSync(outside, 'Acme')
    for (const file of [outside, join(bin, '..', 'acme.exe'), bin, w.home]) assert.equal(deleteAfterExit(file, w.env), null, file)
    assert.ok(existsSync(outside))
  })

  test('it waits for the program to end, longer than a few seconds, then deletes it and its empty folder', onWindows, async () => {
    const { bin, file, ended } = runFromBin(6)
    const scheduled = deleteAfterExit(file, w.env, { show: false })
    assert.ok(scheduled)
    await ended
    assert.ok(await until(() => !existsSync(file), 15_000), 'the program is still there')
    assert.ok(await until(() => !existsSync(bin), 5_000), 'its folder is still there')
    assert.ok(await until(() => !existsSync(scheduled.note), 5_000), 'the note for a failure was left behind')
  })

  // cmd.exe puts a variable's value in the place of its name in the line it is given (T-168).
  test('a folder with %a variable\'s name% in it, the temp folder\'s too: the program is still deleted (T-168)', onWindows, async () => {
    const temp = process.env.TEMP
    const named = join(w.root, 'Acme %PM_ACME% & Co')
    mkdirSync(named)
    process.env.PM_ACME = 'elsewhere'
    process.env.TEMP = named
    try {
      const env = { ...w.env, PROJECT_PM_HOME: join(named, '.project-pm') }
      const { bin } = paths(env)
      mkdirSync(bin, { recursive: true })
      const file = join(bin, 'project-pm-1.0.0.exe')
      writeFileSync(file, 'Acme')
      const scheduled = deleteAfterExit(file, env, { tries: 2, show: false })
      assert.ok(scheduled && scheduled.script.startsWith(named))
      assert.ok(await until(() => !existsSync(file) && !existsSync(bin) && !existsSync(scheduled.script), 15_000), 'the program, its folder or the script is still there')
      assert.ok(!existsSync(scheduled.note))
    } finally {
      delete process.env.PM_ACME
      if (temp === undefined) delete process.env.TEMP
      else process.env.TEMP = temp
    }
  })

  test('Windows\' own cmd.exe is not to be found: nothing is scheduled or left behind, and nothing is thrown, later either (T-168)', onWindows, async () => {
    const bin = paths(w.env).bin
    mkdirSync(bin, { recursive: true })
    const file = join(bin, 'project-pm-1.0.0.exe')
    writeFileSync(file, 'Acme')
    const root = process.env.SystemRoot
    process.env.SystemRoot = w.root
    try {
      assert.equal(deleteAfterExit(file, w.env, { show: false }), null)
      // That a program could not be started is said in an event, after the call.
      await new Promise(done => setTimeout(done, 100))
    } finally {
      process.env.SystemRoot = root
    }
    assert.ok(existsSync(file))
    assert.deepEqual(readdirSync(tmpdir()).filter(name => name.startsWith(`project-pm-delete-${process.pid}-`)), [])
  })

  test('when it never can, it stops trying and says so', onWindows, async () => {
    const { file } = runFromBin(60)
    const scheduled = deleteAfterExit(file, w.env, { tries: 2, show: false })
    assert.ok(scheduled)
    assert.ok(await until(() => !existsSync(scheduled.script), 20_000), 'it is still trying')
    assert.ok(existsSync(file))
    assert.equal(readFileSync(scheduled.note, 'utf8'), ct('uninstall.deleteFailed', { file }))
    rmSync(scheduled.note, { force: true })
  })
})

describe('init and uninstall --json, for the desktop mod\'s one-click setup (T-51)', () => {
  let w: World
  beforeEach(() => {
    w = world('en')
    writeFileSync(join(w.home, '.claude.json'), `${JSON.stringify({ numStartups: 3 }, null, 2)}\n`)
  })
  afterEach(() => w.done())
  const pm = (cwd: string, ...args: string[]) => {
    const { command, args: before } = serverCommand(...args)
    // A dry run asks Claude Code (when it is on PATH) only what it has: nothing changes either way.
    const env = { ...w.env, PROJECT_PM_LANG: 'en' }

    return spawnSync(command, before, { cwd, env, encoding: 'utf8', windowsHide: true, timeout: 120_000 })
  }

  test('init --json lists the changes and notes in one JSON line, and changes nothing', () => {
    const before = snapshot(w.home, w.repo)
    const ran = pm(w.repo, 'init', '--json')
    assert.equal(ran.status, 0, ran.stderr)
    const lines = ran.stdout.trim().split(/\r?\n/)
    assert.equal(lines.length, 1)
    const out = JSON.parse(lines[0]!) as { changes: string[]; notes: string[]; applied: number; failed: string[] }
    assert.ok(out.changes.some(line => line.includes('CLAUDE.md')))
    assert.ok(Array.isArray(out.notes))
    assert.equal(out.applied, 0)
    assert.deepEqual(out.failed, [])
    assert.deepEqual(snapshot(w.home, w.repo), before)
  })

  /** Runs the program by a path in `folder`, as npm and npx lay it out: a link to this one. */
  const pmFrom = (folder: string, ...args: string[]) => {
    const { command, args: before } = serverCommand(...args)
    const script = before.findIndex(arg => /[\\/]src[\\/]main\.ts$/.test(arg))
    assert.ok(script >= 0)
    const core = join(before[script]!, '..', '..')
    const there = join(folder, 'node_modules', 'project-pm')
    if (!existsSync(there)) {
      mkdirSync(join(there, '..'), { recursive: true })
      symlinkSync(core, there, 'junction')
    }
    const path = join(there, relative(core, before[script]!))

    return { path, ran: spawnSync(command, before.with(script, path), { cwd: w.repo, env: { ...w.env, PROJECT_PM_LANG: 'en' }, encoding: 'utf8', windowsHide: true, timeout: 120_000 }) }
  }

  test('run from node_modules, init writes the full path of the program, never npx and a name on npm (T-113)', t => {
    if (process.env.PROJECT_PM_BIN) return t.skip('the built program is not run from node_modules')
    const { path, ran } = pmFrom(join(w.root, 'acme-tools'), 'init', '--json')
    assert.equal(ran.status, 0, ran.stderr)
    const { changes } = JSON.parse(ran.stdout.trim()) as { changes: string[] }
    assert.ok(changes.some(text => text.includes(`${path.replace(/\\/g, '/')} hook claude-code`)), changes.join('\n'))
    assert.ok(!changes.some(text => /\bnpx\b/.test(text)), changes.join('\n'))
  })

  test('run from npx\'s cache, init refuses, says why and what to do, and changes nothing; uninstall still works (T-113)', t => {
    if (process.env.PROJECT_PM_BIN) return t.skip('the built program is not run from node_modules')
    const cache = join(w.root, 'npm-cache', '_npx', '0a1b2c3d')
    const before = snapshot(w.home, w.repo)
    for (const args of [['init'], ['init', '--yes']]) {
      const { ran } = pmFrom(cache, ...args)
      assert.equal(ran.status, 1)
      assert.equal(ran.stdout.trim(), ct('init.npxCache'))
      const json = pmFrom(cache, ...args, '--json').ran
      assert.equal(json.status, 1)
      assert.deepEqual(JSON.parse(json.stdout.trim()), { project: w.repo, changes: [], notes: [ct('init.npxCache')], applied: 0, failed: [ct('init.npxCache')] })
    }
    assert.deepEqual(snapshot(w.home, w.repo), before)
    assert.equal(pmFrom(cache, 'uninstall', '--yes').ran.status, 0)
  })

  test('the program\'s own path is known by either separator (T-113)', () => {
    const script = process.argv[1]!
    try {
      for (const path of ['/opt/acme/node_modules/project-pm/main.js', 'C:\\Acme\\node_modules\\project-pm\\main.js', 'C:/Acme/node_modules/project-pm/main.js']) {
        process.argv[1] = path
        assert.deepEqual([installSelf().self[0], installSelf().self.at(-1), isNpxCache(path)], [process.execPath, path, false])
      }
      for (const path of ['/home/acme/.npm/_npx/0a1b/node_modules/project-pm/main.js', 'C:\\Acme\\npm-cache\\_npx\\0a1b\\node_modules\\project-pm\\main.js']) assert.ok(isNpxCache(path), path)
    } finally {
      process.argv[1] = script
    }
  })

  test('init --json outside a git project says notGit, in JSON', () => {
    const folder = join(w.home, 'acme-notes')
    mkdirSync(folder)
    const ran = pm(folder, 'init', '--json')
    assert.equal(ran.status, 1)
    assert.deepEqual(JSON.parse(ran.stdout.trim()), { error: 'notGit' })
  })

  test('uninstall --json while a session runs the program: nothing failed, and the note says what becomes of the file (T-167)', { skip: process.platform !== 'win32' && 'Windows only: elsewhere a running program can be deleted', timeout: 120_000 }, async () => {
    const file = binPath(w.env)
    mkdirSync(join(file, '..'), { recursive: true })
    copyFileSync(join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'PING.EXE'), file)
    await writeLog(w.env, { version: VERSION, entries: [{ kind: 'copy', file, from: file, at: 1, root: paths(w.env).home }] })
    const child = spawn(file, ['-n', '100', '127.0.0.1'], { stdio: 'ignore', windowsHide: true })
    try {
      await new Promise(done => child.once('spawn', () => done(null)))
      const ran = pm(w.repo, 'uninstall', '--yes', '--json')
      assert.equal(ran.status, 0, ran.stdout + ran.stderr)
      assert.deepEqual(JSON.parse(ran.stdout.trim()), { undone: 1, notes: [ct('uninstall.programInUse', { file: basename(file), folder: join(file, '..') })], failed: [] })
      assert.equal(child.exitCode, null)
    } finally {
      const ended = new Promise(done => child.once('exit', done))
      child.kill()
      await ended
    }
  })

  describe('the installed program removes the setup itself: the mod has no download of its own, or a person runs it in a terminal (T-167)', { skip: process.platform !== 'win32' && 'Windows only: elsewhere a running program can be deleted' }, () => {
    let file: string
    let bin: string
    const running: ChildProcess[] = []
    const inBin = () => (existsSync(bin) ? readdirSync(bin) : [])
    const until = async (done: () => boolean, ms: number) => {
      for (const end = Date.now() + ms; !done() && Date.now() < end; ) await new Promise(resolve => setTimeout(resolve, 100))

      return done()
    }
    const start = async (command: string, args: string[], env: NodeJS.ProcessEnv = w.env) => {
      const child = spawn(command, args, { cwd: w.repo, env, stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true })
      running.push(child)
      await new Promise((resolve, reject) => child.once('spawn', () => resolve(null)).once('error', reject))

      return child
    }
    const stop = () => Promise.all(running.splice(0).map(child => new Promise<void>(done => (child.exitCode === null ? child.once('exit', () => done()) && child.kill() : done()))))
    /** Runs uninstall by the program in the bin folder; `scripts` is what the run has left in the temp folder to delete a file with. */
    const uninstallItself = (extra: NodeJS.ProcessEnv = {}) => {
      const ran = spawnSync(file, serverCommand('uninstall', '--yes', '--json').args, { cwd: w.repo, env: { ...w.env, PROJECT_PM_LANG: 'en', ...extra }, encoding: 'utf8', windowsHide: true, timeout: 120_000 })
      const scripts = () => readdirSync(tmpdir()).filter(name => name.startsWith(`project-pm-delete-${ran.pid}-`))

      return { ran, out: JSON.parse(ran.stdout.trim() || '{}') as { undone: number; notes: string[]; failed: string[] }, scripts }
    }
    const ASIDE = /^project-pm-\d+\.\d+\.\d+\.exe\.old-[0-9a-f]{8}$/
    /** The environment in which the program runs `code` as it starts: Windows' own state there is made up by it. */
    const changed = (code: string): NodeJS.ProcessEnv => {
      const script = join(w.root, 'acme-changed.cjs')
      writeFileSync(script, code)

      return { NODE_OPTIONS: `--require "${script.replace(/\\/g, '/')}"` }
    }

    beforeEach(async () => {
      file = binPath(w.env)
      bin = join(file, '..')
      mkdirSync(bin, { recursive: true })
      // The real thing: the program's code, run by the very file that uninstall is to take away.
      copyFileSync(serverCommand().command, file)
      await writeLog(w.env, { version: VERSION, entries: [{ kind: 'copy', file, from: file, at: 1, root: paths(w.env).home }] })
    })
    afterEach(stop)

    test('a session runs it too: it is out of the way at once, no note is there to open, and it goes once the session has ended', { timeout: 120_000 }, async () => {
      const session = await start(file, serverCommand('mcp').args)
      const { ran, out, scripts } = uninstallItself()
      try {
        assert.equal(ran.status, 0, ran.stdout + ran.stderr)
        assert.equal(session.exitCode, null)
        const left = inBin()
        assert.equal(left.length, 1, left.join())
        assert.match(left[0]!, ASIDE)
        assert.deepEqual(scripts().map(name => name.slice(-4)), ['.cmd'])
        assert.deepEqual(out, { undone: 1, notes: [ct('uninstall.deleteLater', { file: basename(file), folder: bin })], failed: [] })
        assert.deepEqual((await readLog(w.env)).entries, [])
      } finally {
        await stop()
        assert.ok(await until(() => !scripts().length, 20_000), 'it is still trying')
      }
      assert.ok(!existsSync(bin))
    })

    test('it is set up again before the session ends: the program put there is not deleted', { timeout: 120_000 }, async () => {
      await start(file, serverCommand('mcp').args)
      const { ran, scripts } = uninstallItself()
      try {
        assert.equal(ran.status, 0, ran.stdout + ran.stderr)
        const from = join(w.root, 'acme-download.exe')
        writeFileSync(from, 'Acme')
        await apply({ kind: 'copy', file, from }, { env: w.env, run: hostWith(), home: w.home, self: [], exe: from, now: Date.now() }, (await resolveProject(w.repo))!)
      } finally {
        await stop()
        assert.ok(await until(() => !scripts().length, 20_000), 'it is still trying')
      }
      assert.ok(existsSync(file), 'the program just set up was deleted')
      assert.equal(readFileSync(file, 'utf8'), 'Acme')
    })

    test('nothing else runs it: it is gone a moment later, with its folder', { timeout: 120_000 }, async () => {
      const { ran, out, scripts } = uninstallItself()
      const left = inBin()
      try {
        assert.equal(ran.status, 0, ran.stdout + ran.stderr)
        assert.ok(left.every(name => ASIDE.test(name)), left.join())
        assert.deepEqual(out, { undone: 1, notes: [ct('uninstall.deleteLater', { file: basename(file), folder: bin })], failed: [] })
      } finally {
        assert.ok(await until(() => !scripts().length, 20_000), 'it is still trying')
      }
      assert.ok(!existsSync(bin))
    })

    test('what deletes it later cannot be started: setup is removed all the same, and the note says so and what to do, not that a session uses it (T-168)', { timeout: 120_000 }, async () => {
      const { ran, out, scripts } = uninstallItself(changed('process.env.SystemRoot = process.env.windir = __dirname\n'))
      assert.equal(ran.status, 0, ran.stdout + ran.stderr)
      const left = inBin()
      assert.equal(left.length, 1, left.join())
      assert.match(left[0]!, ASIDE)
      assert.deepEqual(out, { undone: 1, notes: [ct('uninstall.deleteByHand', { file: basename(file), folder: bin })], failed: [] })
      assert.deepEqual(scripts(), [])
      assert.deepEqual((await readLog(w.env)).entries, [])
    })

    test('the note no one is to open is held by another program: that is no failure of the removal (T-168)', { timeout: 120_000 }, async () => {
      // Stands in for an antivirus that looks into the new file: the program is told that it cannot delete it.
      const { ran, out, scripts } = uninstallItself(changed(`const fs = require('node:fs')
const { rmSync } = fs
fs.rmSync = (file, ...more) => {
  if (/project-pm-delete-.*\\.txt$/.test(String(file))) throw Object.assign(new Error('EBUSY: acme'), { code: 'EBUSY' })
  return rmSync(file, ...more)
}
require('node:module').syncBuiltinESMExports()
`))
      try {
        assert.equal(ran.status, 0, ran.stdout + ran.stderr)
        assert.deepEqual(out, { undone: 1, notes: [ct('uninstall.deleteLater', { file: basename(file), folder: bin })], failed: [] })
        assert.deepEqual((await readLog(w.env)).entries, [])
      } finally {
        assert.ok(await until(() => !scripts().length, 20_000), 'it is still trying, or the note was left behind')
      }
      assert.ok(!existsSync(bin))
    })

    test('it cannot be renamed either: a failure that stays recorded, nothing deletes it later, and the next try takes it away', { timeout: 120_000 }, async () => {
      // Another program has it open, and lets nobody rename or delete it meanwhile.
      const holder = await start(join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'), ['-NoProfile', '-Command', "$held = [IO.File]::Open($env:ACME_FILE, 'Open', 'Read', 'Read'); 'held'; Start-Sleep 100"], { ...w.env, ACME_FILE: file, PSModuleAnalysisCachePath: join(w.root, 'powershell-cache') })
      await new Promise(done => holder.stdout!.once('data', done))
      const first = uninstallItself()
      try {
        assert.equal(first.ran.status, 1, first.ran.stdout + first.ran.stderr)
        assert.equal(first.out.undone, 0)
        assert.equal(first.out.failed.length, 1)
        assert.match(first.out.notes.join('\n'), /^Could not undo: .*uninstall --yes again, or delete it by hand\.$/)
        assert.deepEqual((await readLog(w.env)).entries.map(e => e.kind), ['copy'])
        assert.deepEqual([inBin(), first.scripts()], [[basename(file)], []])
      } finally {
        await stop()
        await until(() => !first.scripts().length, 20_000)
      }
      const again = uninstallItself()
      assert.deepEqual([again.ran.status, again.out.failed], [0, []], again.ran.stdout + again.ran.stderr)
      assert.ok(await until(() => !again.scripts().length, 20_000), 'it is still trying')
      assert.ok(!existsSync(bin))
    })
  })

  test('uninstall --json with nothing set up: nothing undone, nothing left', () => {
    const ran = pm(w.repo, 'uninstall', '--yes', '--json')
    assert.equal(ran.status, 0, ran.stderr)
    assert.deepEqual(JSON.parse(ran.stdout.trim()), { undone: 0, notes: [], failed: [] })
  })
})
