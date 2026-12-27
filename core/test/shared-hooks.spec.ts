/**
 * A git hooks folder several projects share (a global core.hooksPath, say): each has its own record of the push check
 * there (T-140). All in a made-up home folder, with Claude Code stood in for (helpers.ts).
 */
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, test } from 'node:test'

import type { Done, InstallEnv, InstallLog } from '../src/install'
import { init, readLog, uninstall, writeLog } from '../src/install'
import { ct } from '../src/messages'
import { prePushInstalled } from '../src/prepush'
import type { ProjectRef } from '../src/project'
import { resolveProject } from '../src/project'
import { boardTool } from '../src/tools'
import type { World } from './helpers'
import { LANGS, fakeClaude, git, hostWith, world } from './helpers'

const THEIRS = '#!/bin/sh\nacme-lint\n'

for (const lang of LANGS) {
  describe(`a git hooks folder that several projects share (${lang})`, () => {
    let w: World
    let shop: ProjectRef
    let blog: ProjectRef
    let said: string[]
    const shared = () => join(w.root, 'acme-hooks')
    const hook = () => join(shared(), 'pre-push')
    const isChecking = () => existsSync(hook()) && readFileSync(hook(), 'utf8').includes('check pre-push')
    const ie = (extra: Partial<InstallEnv> = {}): InstallEnv => ({ env: w.env, run: fakeClaude(w.home, hostWith()), home: w.home, self: [join(w.root, 'project-pm-1.9.0.exe')], exe: null, now: Date.now(), ...extra })
    const setUp = async (at: ProjectRef, extra: Partial<InstallEnv> = {}) => assert.deepEqual((await init(at, ie(extra), { yes: true, ci: false }, () => undefined)).failed, [])
    const takeOut = (at: ProjectRef, options: { yes?: boolean; hooksOnly?: boolean } = {}, extra: Partial<InstallEnv> = {}) => {
      said = []

      return uninstall(at, ie(extra), { yes: true, hooksOnly: false, ...options }, text => said.push(text))
    }
    const kept = (...names: string[]) => ct('uninstall.hookShared', { file: hook(), projects: names.join(', ') })
    const project = async (name: string) => {
      const folder = join(w.root, name)
      if (!existsSync(folder)) {
        mkdirSync(folder)
        git(folder, 'init', '-q', '-b', 'main')
      }
      git(folder, 'config', 'core.hooksPath', shared())

      return (await resolveProject(folder))!
    }
    const boardOf = async (at: ProjectRef) => (await boardTool(w.ctx('claude-code:pm1', { cwd: at.path }), {})).text
    /** What every core up to v1.9.0 does to the record as it sets `at` up: the first one of the file makes way, whosever it is. */
    const olderInit = async (at: ProjectRef) => {
      const log = await readLog(w.env)
      const done: Done = { kind: 'prepush', file: hook(), command: 'project-pm-1.9.0', at: Date.now(), existed: false, baseline: [], project: at.key }
      const older = log.entries.findIndex(e => e.kind === 'prepush' && e.file === hook())
      if (older < 0) log.entries.push(done)
      else log.entries[older] = { ...done, existed: (log.entries[older] as Done).existed, baseline: log.entries[older]!.baseline }
      if (!log.entries.some(e => e.kind === 'alias' && e.repo === at.path)) log.entries.push({ kind: 'alias', repo: at.path, value: '!acme', at: Date.now(), project: at.key })
      await writeLog(w.env, log)
    }
    /** The record as every core up to v1.9.0 wrote it: one of the file, that of the project set up last. */
    const asOlder = async () => {
      const { version, entries } = await readLog(w.env)
      await writeLog(w.env, { version, entries })
    }

    beforeEach(async () => {
      w = world(lang)
      mkdirSync(join(w.home, '.claude'), { recursive: true })
      mkdirSync(shared())
      writeFileSync(hook(), THEIRS, { mode: 0o755 })
      shop = await project('acme-shop')
      blog = await project('acme-blog')
    })
    afterEach(() => w.done())

    test('each project\'s board says that its pushes are not checked, whichever was set up last', async () => {
      await setUp(shop)
      await setUp(blog)
      const missing = ct('board.pushCheckMissing', { folder: shared() })
      for (const at of [shop, blog]) assert.ok(!(await boardOf(at)).includes(missing))
      rmSync(hook())
      for (const at of [shop, blog]) assert.ok((await boardOf(at)).includes(missing), `${at.name}: ${await boardOf(at)}`)
    })

    test('each has the remote branches of its own from when the check was put in, not another project\'s', async () => {
      const tips: string[] = []
      for (const [at, name] of [[shop, 'one'], [blog, 'two']] as const) {
        git(at.path, '-c', 'user.name=Acme Dev', '-c', 'user.email=dev@acme.example', 'commit', '-q', '--allow-empty', '-m', name)
        tips.push(git(at.path, 'rev-parse', 'HEAD'))
        git(at.path, 'update-ref', 'refs/remotes/origin/main', 'HEAD')
        await setUp(at)
      }
      // Set up again after more was pushed: what each had at first still stands.
      git(shop.path, '-c', 'user.name=Acme Dev', '-c', 'user.email=dev@acme.example', 'commit', '-q', '--allow-empty', '-m', 'three')
      git(shop.path, 'update-ref', 'refs/remotes/origin/main', 'HEAD')
      await setUp(shop)
      assert.deepEqual([(await prePushInstalled(shop, w.env))?.baseline, (await prePushInstalled(blog, w.env))?.baseline], tips.map(tip => [tip]))
    })

    for (const order of ['the last first', 'the first first']) {
      test(`the shared hook goes only with the last project that uses it, and the person's own comes back then (${order})`, async () => {
        await setUp(shop)
        await setUp(blog)
        const [one, other] = order === 'the last first' ? [blog, shop] : [shop, blog]
        // Shown first, and nothing changed.
        const before = readFileSync(hook(), 'utf8')
        await takeOut(one, { yes: false })
        assert.ok(said.includes(kept(other.name)) && !said.some(line => line.startsWith('• ') && line.includes(hook())), said.join('\n'))
        await takeOut(one)
        assert.ok(said.includes(`! ${kept(other.name)}`), said.join('\n'))
        assert.equal(readFileSync(hook(), 'utf8'), before)
        assert.equal(await prePushInstalled(one, w.env), null)
        assert.equal((await prePushInstalled(other, w.env))?.file, hook())
        assert.ok(!(await readLog(w.env)).entries.some(e => e.project === one.key))
        await takeOut(other)
        assert.ok(!said.some(line => line.includes(ct('uninstall.hookShared', { file: hook(), projects: '' }).slice(-20))), said.join('\n'))
        assert.equal(readFileSync(hook(), 'utf8'), THEIRS)
        assert.ok(!existsSync(`${hook()}.local`))
        assert.deepEqual((await readLog(w.env)).entries, [])
      })
    }

    test('uninstall --hooks keeps the shared hook too, and one that left it that way does not keep it for good', async () => {
      await setUp(shop)
      await setUp(blog)
      await takeOut(blog, { hooksOnly: true })
      assert.ok(isChecking() && said.includes(`! ${kept(shop.name)}`), said.join('\n'))
      await takeOut(shop, { hooksOnly: true })
      assert.equal(readFileSync(hook(), 'utf8'), THEIRS)
    })

    test('a project that has left the shared folder does not keep the hook there', async () => {
      await setUp(shop)
      await setUp(blog)
      git(shop.path, 'config', '--unset', 'core.hooksPath')
      await takeOut(blog)
      assert.equal(readFileSync(hook(), 'utf8'), THEIRS)
    })

    test('a project whose folder cannot be asked still counts by its record', async () => {
      await setUp(shop)
      await setUp(blog)
      // The folder is there, and git gives no answer in it.
      const { run } = ie()
      await takeOut(blog, {}, { run: async (argv, cwd, timeoutMs) => (argv[0] === 'git' && cwd === shop.path ? null : run(argv, cwd, timeoutMs)) })
      assert.ok(isChecking() && said.includes(`! ${kept(shop.name)}`), said.join('\n'))
    })

    for (const [what, leave] of [
      ['deleted', (folder: string) => rmSync(folder, { recursive: true, force: true })],
      ['moved away', (folder: string) => {
        mkdirSync(join(w.root, 'acme-archive'))
        renameSync(folder, join(w.root, 'acme-archive', 'acme-shop'))
      }],
      ['deleted with the folder it was in', (folder: string) => {
        rmSync(folder, { recursive: true, force: true })
        rmSync(join(w.root, 'acme-clients'), { recursive: true, force: true })
      }],
    ] as const) {
      test(`a project whose folder is gone (${what}) does not keep the hook, and the person's own comes back`, async () => {
        mkdirSync(join(w.root, 'acme-clients'))
        const gone = what === 'deleted with the folder it was in' ? await project(join('acme-clients', 'acme-shop')) : shop
        await setUp(gone)
        await setUp(blog)
        leave(gone.path)
        await takeOut(blog)
        assert.deepEqual([readFileSync(hook(), 'utf8'), existsSync(`${hook()}.local`), said.filter(line => line.startsWith('! '))], [THEIRS, false, []])
        assert.ok(!(await readLog(w.env)).entries.some(e => e.kind === 'prepush'))
      })
    }

    test('a project renamed and set up again is one: the hook goes with it, and the person\'s own comes back', async () => {
      await setUp(shop)
      renameSync(shop.path, join(w.root, 'acme-store'))
      const store = await project('acme-store')
      await setUp(store)
      await takeOut(store)
      assert.deepEqual([readFileSync(hook(), 'utf8'), existsSync(`${hook()}.local`), said.filter(line => line.startsWith('! '))], [THEIRS, false, []])
    })

    test('a gone project is not named with those that keep the hook, and is asked after again once it is back', async () => {
      const news = await project('acme-news')
      await setUp(news)
      await setUp(blog)
      await setUp(shop)
      const away = join(w.root, 'acme-away')
      renameSync(shop.path, away)
      await takeOut(blog)
      assert.ok(isChecking() && said.includes(`! ${kept(news.name)}`), said.join('\n'))
      assert.deepEqual((await readLog(w.env)).entries.flatMap(e => (e.kind === 'prepush' ? [e.project] : [])), [news.key])
      await takeOut(news)
      assert.equal(readFileSync(hook(), 'utf8'), THEIRS)
      // Back again: its board says that its pushes are not checked, as it did not lose its record.
      renameSync(away, shop.path)
      assert.ok((await boardOf(shop)).includes(ct('board.pushCheckUnsure', { file: hook() })), await boardOf(shop))
    })

    // ── What the record says of the hook ──

    test('a project left with the hook has the program the hook starts now in its record: its next update asks nothing of it', async () => {
      const at = (version: string) => ({ self: [join(w.root, `project-pm-${version}.exe`)] })
      await setUp(shop, at('1.9.1'))
      await setUp(blog, at('1.9.2'))
      await takeOut(blog, {}, at('1.9.2'))
      const { asks } = await init(shop, ie(at('1.9.3')), { yes: false, ci: false }, () => undefined)
      assert.deepEqual(asks, [])
      // What a person changed there is asked after still.
      writeFileSync(hook(), readFileSync(hook(), 'utf8').replace('project-pm-1.9.2.exe', 'acme-check.exe'))
      const changed = await init(shop, ie(at('1.9.3')), { yes: false, ci: false }, () => undefined)
      assert.equal(changed.asks?.length, 1)
    })

    for (const isFirstOut of [true, false]) {
      test(`a hooks folder moved, with a link where it was, is one folder still: the hook stays for the other, and the person's own comes back last (${isFirstOut ? 'the one from before' : 'the one from after'} first)`, async () => {
        await setUp(shop)
        // From here on git says the folder's new place: the record of the one, and that of the other, name two.
        const moved = join(w.root, 'acme-hooks-moved')
        renameSync(shared(), moved)
        symlinkSync(moved, shared(), 'junction')
        await setUp(blog)
        assert.deepEqual((await readLog(w.env)).entries.flatMap(e => (e.kind === 'prepush' ? [e.file] : [])), [hook(), join(moved, 'pre-push')])
        const [one, other] = isFirstOut ? [shop, blog] : [blog, shop]
        await takeOut(one)
        assert.ok(isChecking() && said.some(line => line.startsWith('! ') && line.includes(other.name)), said.join('\n'))
        assert.ok(await prePushInstalled(other, w.env))
        await takeOut(other)
        assert.deepEqual([readFileSync(hook(), 'utf8'), existsSync(`${hook()}.local`)], [THEIRS, false])
      })
    }

    test('in a record from before, a project with a `pm` alias of its own counts too; one an older core took the hook out of does not', async () => {
      git(shop.path, 'config', 'alias.pm', '!acme-pm')
      await setUp(shop)
      await setUp(blog)
      await asOlder()
      assert.deepEqual((await readLog(w.env)).entries.flatMap(e => (e.project === shop.key ? [e.kind] : [])), ['text'])
      await takeOut(blog, { yes: false })
      assert.ok(said.includes(kept(shop.name)), said.join('\n'))
      // `uninstall --hooks` of an older core: the alias went, and the text stays recorded.
      git(shop.path, 'config', '--unset', 'alias.pm')
      await takeOut(blog)
      assert.equal(readFileSync(hook(), 'utf8'), THEIRS)
    })

    test('a record from before, with the last project\'s entry alone: the hook another still uses stays, and goes with it', async () => {
      await setUp(shop)
      await setUp(blog)
      await asOlder()
      assert.deepEqual((await readLog(w.env)).entries.flatMap(e => (e.kind === 'prepush' ? [e.project] : [])), [blog.key])
      await takeOut(blog)
      assert.ok(isChecking() && said.includes(`! ${kept(shop.name)}`), said.join('\n'))
      assert.equal((await prePushInstalled(shop, w.env))?.file, hook())
      await takeOut(shop)
      assert.equal(readFileSync(hook(), 'utf8'), THEIRS)
    })

    test('a record from before gets what is missing as each project is set up again, and loses none', async () => {
      await setUp(shop)
      await setUp(blog)
      await asOlder()
      await setUp(shop)
      for (const at of [shop, blog]) assert.equal((await prePushInstalled(at, w.env))?.file, hook(), at.name)
    })

    test('an older core that sets a project up again writes over no other project\'s record', async () => {
      await setUp(shop)
      const news = await project('acme-news')
      await olderInit(blog)
      await olderInit(news)
      await olderInit(blog)
      assert.equal((await prePushInstalled(shop, w.env))?.file, hook())
      await takeOut(blog)
      assert.ok(isChecking() && said.some(line => line.includes(shop.name) && line.includes(news.name)), said.join('\n'))
    })

    test('a project an older core has taken out since is not taken for one that uses the hook', async () => {
      await setUp(shop)
      await setUp(blog)
      const log = await readLog(w.env)
      await writeLog(w.env, { ...log, entries: log.entries.filter(e => e.project !== shop.key) } as InstallLog)
      assert.equal(await prePushInstalled(shop, w.env), null)
      await takeOut(blog)
      assert.equal(readFileSync(hook(), 'utf8'), THEIRS)
    })

    test('a project alone in its hooks folder is as it was: one entry, and the hook goes with it', async () => {
      git(shop.path, 'config', '--unset', 'core.hooksPath')
      await setUp(blog)
      await setUp(shop)
      const own = join(shop.path, '.git', 'hooks', 'pre-push')
      assert.deepEqual((await readLog(w.env)).entries.flatMap(e => (e.kind === 'prepush' ? [[e.file, e.project]] : [])), [[hook(), blog.key], [own, shop.key]])
      await takeOut(shop)
      assert.ok(!existsSync(own) && isChecking() && !said.some(line => line.startsWith('! ')), said.join('\n'))
    })
  })
}
