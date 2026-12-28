/**
 * A git hooks folder several projects share (a global core.hooksPath, say): each has its own record of the push check
 * there (T-140). All in a made-up home folder, with Claude Code stood in for (helpers.ts).
 */
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, test } from 'node:test'

import { projectKey } from '../../hooks/sessions'
import { doubleClick } from '../src/commands'
import type { Done, InstallEnv, InstallLog } from '../src/install'
import { init, isGoneFrom, nameIn, readLog, uninstall, writeLog } from '../src/install'
import { ct } from '../src/messages'
import { prePushHook, prePushInstalled } from '../src/prepush'
import type { ProjectRef } from '../src/project'
import { resolveProject } from '../src/project'
import { boardTool, ledgerTool } from '../src/tools'
import { update } from '../src/update'
import { VERSION } from '../src/version'
import type { World } from './helpers'
import { LANGS, fakeClaude, git, hostWith, patchFs, serverCommand, world } from './helpers'

const THEIRS = '#!/bin/sh\nacme-lint\n'

// What is there is made up, so that macOS' and Linux' mounts are judged wherever the tests run.
describe('whether a project\'s folder is certainly gone, by what is left on the way to it', () => {
  const [ROOT, RUN, DISK, STICK] = [1, 2, 3, 4]
  const MADE_UP: { what: string; folder: string; there: Record<string, number | 'unsure'>; isGone: boolean }[] = [
    { what: '/run/media/<user> is there, and the stick is not in', folder: '/run/media/dev/STICK/acme-shop', there: { '/run': RUN, '/run/media': RUN, '/run/media/dev': RUN }, isGone: false },
    { what: 'no stick was in since the start: not even /run/media is there', folder: '/run/media/dev/STICK/acme-shop', there: { '/run': RUN }, isGone: false },
    { what: '/run/media is there, and nothing of the user\'s in it', folder: '/run/media/dev/STICK/acme-shop', there: { '/run': RUN, '/run/media': RUN }, isGone: false },
    { what: '/mnt is a disk of its own, and /mnt/usb, a folder on it, has nothing mounted', folder: '/mnt/usb/acme-shop', there: { '/mnt': DISK, '/mnt/usb': DISK }, isGone: false },
    { what: '/mnt is a disk of its own, without /mnt/usb', folder: '/mnt/usb/acme-shop', there: { '/mnt': DISK }, isGone: false },
    { what: '/mnt is on the main disk, and nothing is mounted', folder: '/mnt/usb/acme-shop', there: { '/mnt': ROOT, '/mnt/usb': ROOT }, isGone: false },
    { what: '/media/<user> is there, and the stick is not in', folder: '/media/dev/STICK/acme-shop', there: { '/media': ROOT, '/media/dev': ROOT }, isGone: false },
    { what: 'a Mac\'s drive is not in', folder: '/Volumes/STICK/acme-shop', there: { '/Volumes': ROOT }, isGone: false },
    { what: 'what is mounted cannot be looked at', folder: '/run/media/dev/STICK/acme-shop', there: { '/run': RUN, '/run/media': 'unsure', '/run/media/dev': RUN, '/run/media/dev/STICK': STICK }, isGone: false },
    { what: 'a folder on the way cannot be looked at', folder: '/home/dev/work/acme-shop', there: { '/home': ROOT, '/home/dev': 'unsure' }, isGone: false },
    { what: 'the folder is there', folder: '/home/dev/acme-shop', there: { '/home': ROOT, '/home/dev': ROOT, '/home/dev/acme-shop': ROOT }, isGone: false },
    { what: 'the stick is in, and the folder deleted', folder: '/run/media/dev/STICK/acme-shop', there: { '/run': RUN, '/run/media': RUN, '/run/media/dev': RUN, '/run/media/dev/STICK': STICK }, isGone: true },
    { what: 'the disk in /mnt/usb is mounted, and the folder deleted with the one it was in', folder: '/mnt/usb/work/acme-shop', there: { '/mnt': DISK, '/mnt/usb': STICK }, isGone: true },
    { what: 'a Mac\'s drive is in, and the folder deleted', folder: '/Volumes/STICK/acme-shop', there: { '/Volumes': ROOT, '/Volumes/STICK': STICK }, isGone: true },
    { what: 'deleted in the home folder', folder: '/home/dev/acme-shop', there: { '/home': ROOT, '/home/dev': ROOT }, isGone: true },
    { what: 'a folder whose name only begins as a mount\'s', folder: '/mnt-acme/acme-shop', there: { '/mnt-acme': ROOT }, isGone: true },
  ]
  for (const { what, folder, there, isGone } of MADE_UP) {
    for (const platform of ['linux', 'darwin'] as const) {
      test(`${isGone ? 'gone' : 'not certain'}: ${what} (${platform})`, async () => {
        const found = new Map<string, number | 'unsure'>([['/', ROOT], ...Object.entries(there)])
        const lookAt = async (path: string) => {
          const dev = found.get(path)

          return dev === undefined ? null : dev === 'unsure' ? dev : { dev }
        }
        assert.equal(await isGoneFrom(folder, lookAt, platform), isGone)
      })
    }
  }
  for (const [what, drive, isGone] of [['the drive is there', 'C:\\', true], ['the drive is not', 'D:\\', false]] as const) {
    test(`${isGone ? 'gone' : 'not certain'}: ${what} (win32)`, async () => {
      assert.equal(await isGoneFrom('C:\\work\\acme-shop', async path => (path === drive ? { dev: DISK } : null), 'win32'), isGone)
    })
  }
})

// A project's key has backslashes and small letters on every system: it is no path where paths have slashes.
describe('what a project is called, by what is recorded of it', () => {
  for (const [platform, folder, name] of [
    ['linux', '/home/dev/Work/Acme-Shop', 'Acme-Shop'],
    ['darwin', '/Users/dev/Acme Shop', 'Acme Shop'],
    ['linux', '/home/dev/acme\\shop', 'acme\\shop'],
    ['win32', 'C:\\Work\\Acme-Shop', 'Acme-Shop'],
  ] as const) {
    test(`${platform}: ${folder}`, () => {
      const project = projectKey(folder)
      const alias = { kind: 'alias', repo: folder, value: '!acme', at: 1, project } as Done
      const text = { kind: 'text', file: 'CLAUDE.md', block: '', root: folder, at: 1, project } as Done
      const other = { kind: 'alias', repo: '/home/dev/acme-blog', value: '!acme', at: 1, project: 'acme-blog' } as Done
      for (const one of [alias, text]) assert.equal(nameIn([other, one], project, platform), name)
      // Its folder is not recorded: the last part of the key.
      assert.equal(nameIn([other], project, platform), name.toLowerCase().split('\\').at(-1))
    })
  }
})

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

    /** A work item, and a commit no QA has seen: what the check stops a push for. */
    const addWork = async (at: ProjectRef) => {
      await ledgerTool(w.ctx('claude-code:pm1', { cwd: at.path }), { action: 'add', text: 'Add the Acme coupon field', criteria: 'ACME10 takes 10% off' })
      git(at.path, '-c', 'user.name=Acme Dev', '-c', 'user.email=dev@acme.example', 'commit', '-q', '--allow-empty', '-m', 'Add the coupon field')
    }
    /** Whether the check stops a push of it, as the hook asks it. */
    const isStopped = async (at: ProjectRef) => {
      const { code, stderr } = await prePushHook(at, `refs/heads/main ${git(at.path, 'rev-parse', 'HEAD')} refs/heads/main ${'0'.repeat(40)}\n`, hostWith(), w.env)
      assert.equal(stderr.includes('Project PM'), code === 1, stderr)

      return code === 1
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

    test('those that keep the hook are named as their folders are, capitals and all', async () => {
      const news = await project('Acme-News')
      await setUp(news)
      await setUp(blog)
      await takeOut(blog, { yes: false })
      assert.ok(said.includes(kept('Acme-News')), said.join('\n'))
    })

    test('those of the same name are told apart by their folders, and the one whose setup is removed is not taken for another (T-152)', async () => {
      mkdirSync(join(w.root, 'acme-clients'))
      const twin = await project(join('acme-clients', 'acme-shop'))
      for (const one of [twin, shop, blog]) await setUp(one)
      await takeOut(blog, { yes: false })
      const named = said.find(line => [twin, shop].every(one => line.includes(one.path)))
      assert.ok(named, said.join('\n'))
      await takeOut(shop, { yes: false })
      assert.ok(said.some(line => line.includes(hook()) && line.includes(twin.path) && line.includes(blog.name) && !line.includes(blog.path)), said.join('\n'))
      await takeOut(twin)
      await takeOut(blog, { yes: false })
      assert.ok(said.includes(kept(shop.name)), said.join('\n'))
    })

    for (const [what, damage] of [
      ['the folder of an alias', (e: Done) => (e.kind === 'alias' ? { ...e, repo: 7 } : e)],
      ['the folder of a section', (e: Done) => (e.kind === 'text' ? { ...e, root: ['acme'] } : e)],
      ['both', (e: Done) => (e.kind === 'alias' ? { ...e, repo: { acme: 1 } } : e.kind === 'text' ? { ...e, root: 7 } : e)],
      ['the project', (e: Done) => (e.kind === 'text' || e.kind === 'alias' ? { ...e, project: 7 } : e)],
      ['the project, everywhere, and its folder', (e: Done) => ({ ...e, ...(e.kind === 'alias' ? { repo: 7 } : e.kind === 'text' ? { root: 7 } : {}), project: 7 })],
    ] as const) {
      test(`${what} of another project is no text in the record: that is not gone by, and this project's setup is removed (T-152)`, async () => {
        await setUp(shop)
        await setUp(blog)
        const log = await readLog(w.env)
        const damaged = <T extends Done>(e: T) => (e.project === shop.key ? (damage(e) as unknown as T) : e)
        await writeLog(w.env, { ...log, entries: log.entries.map(damaged), projectHooks: log.projectHooks!.map(damaged) })
        const others = (await readLog(w.env)).entries.filter(e => e.project !== blog.key && e.project)
        assert.ok(await takeOut(blog) > 0)
        const { entries } = await readLog(w.env)
        assert.ok(!entries.some(e => e.project === blog.key))
        // What is recorded of the other one stays as it is, and it keeps the hook.
        for (const one of others) assert.ok(entries.some(e => e.kind === one.kind && JSON.stringify(e.project) === JSON.stringify(one.project)), one.kind)
        const name = what === 'the project, everywhere, and its folder' ? '7' : 'acme-shop'
        assert.ok(isChecking() && said.includes(`! ${kept(name)}`), said.join('\n'))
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

    test('a project on a drive that is not there now, or off this computer\'s disks, still counts by its record', async () => {
      await setUp(shop)
      await setUp(blog)
      const drive = [...'QRSTUVWXYZ'].find(letter => !existsSync(`${letter}:\\`)) ?? 'B'
      const away = process.platform === 'win32' ? [`${drive}:\\acme-shop`, '\\\\acme-host\\work\\acme-shop'] : [process.platform === 'darwin' ? '/Volumes/acme-drive/acme-shop' : '/mnt/acme-drive/acme-shop', '//acme-host/work/acme-shop']
      const log = await readLog(w.env)
      for (const folder of away) {
        await writeLog(w.env, { ...log, entries: log.entries.map(e => (e.project !== shop.key ? e : e.kind === 'alias' ? { ...e, repo: folder } : { ...e, root: folder })) })
        await takeOut(blog, { yes: false })
        assert.ok(said.includes(kept(shop.name)), said.join('\n'))
      }
    })

    // What the automount daemon says of a server that does not answer is what it says of a folder that is not there.
    for (const [what, statfs, isCounted] of [
      ['on a network drive that autofs could not connect', async () => ({ type: 0x0187 }), true],
      ['where the kind of disk cannot be asked', async () => Promise.reject(Object.assign(new Error('EIO: acme'), { code: 'EIO' })), true],
      ['on a disk of another kind', async () => ({ type: 0xef53 }), false],
    ] as const) {
      test(`a project whose folder is not there, ${what}, ${isCounted ? 'still counts by its record' : 'does not keep the hook'} (T-152)`, async () => {
        await setUp(shop)
        await setUp(blog)
        renameSync(shop.path, join(w.root, 'acme-away'))
        const restore = patchFs(fsp => Object.assign(fsp, { statfs }))
        await takeOut(blog, { yes: false }).finally(restore)
        assert.equal(said.includes(kept(shop.name)), isCounted, said.join('\n'))
      })
    }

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

    // ── A project whose setup was removed, while the hook stays for others ──

    for (const hooksOnly of [false, true]) {
      test(`once its setup is removed${hooksOnly ? ' (--hooks)' : ''} a project's pushes are not stopped; the other's are, and its own again once it is set up again`, async () => {
        for (const at of [shop, blog]) {
          await setUp(at)
          await addWork(at)
        }
        assert.deepEqual([await isStopped(shop), await isStopped(blog)], [true, true])
        await takeOut(shop, { hooksOnly })
        assert.ok(isChecking() && said.includes(`! ${kept(blog.name)}`), said.join('\n'))
        assert.deepEqual([await isStopped(shop), await isStopped(blog)], [false, true])
        await setUp(shop)
        assert.deepEqual([await isStopped(shop), await isStopped(blog)], [true, true])
        // And removed again, the other way round.
        await takeOut(blog, { hooksOnly })
        assert.deepEqual([await isStopped(shop), await isStopped(blog)], [true, false])
      })

      test(`one an older core sets up again after that${hooksOnly ? ' (--hooks)' : ''} is checked again, also where another is set up after it`, async () => {
        await setUp(shop)
        await setUp(blog)
        await addWork(shop)
        await takeOut(shop, { hooksOnly })
        assert.equal(await isStopped(shop), false)
        // Its rows are new; that of the hook goes to the other's next set-up, and with an alias of the person's own none is of the alias.
        const log = await readLog(w.env)
        const text = { kind: 'text', file: join(shop.path, 'CLAUDE.md'), block: '', at: Date.now() + 1, root: shop.path, project: shop.key } as Done
        await writeLog(w.env, { ...log, entries: [...log.entries.filter(e => e.kind !== 'text' || e.project !== shop.key), text] })
        assert.equal(await isStopped(shop), true)
        await olderInit(shop)
        assert.equal(await isStopped(shop), true)
        await olderInit(blog)
        assert.equal(await isStopped(shop), true)
      })
    }

    test('set up again where nothing on disk has to change (a `pm` alias of its own, its text and the hook there), it is checked again', async () => {
      git(shop.path, 'config', 'alias.pm', '!acme-pm')
      await setUp(shop)
      await setUp(blog)
      await addWork(shop)
      await takeOut(shop, { hooksOnly: true })
      const onDisk = () => [readFileSync(hook(), 'utf8'), readFileSync(join(shop.path, 'CLAUDE.md'), 'utf8'), git(shop.path, 'config', '--local', '--list')]
      const before = onDisk()
      assert.equal(await isStopped(shop), false)
      await setUp(shop)
      assert.deepEqual([await isStopped(shop), onDisk()], [true, before])
    })

    for (const version of [VERSION, '1.8.0']) {
      test(`one whose hook alone was taken out (set up by ${version === VERSION ? 'this version' : 'an older one'}) is not called set up: an update leaves it so, and a double-click offers to set it up`, async () => {
        const self = { self: [join(w.root, `project-pm-${version}.exe`)] }
        git(shop.path, 'config', 'alias.pm', '!acme-pm')
        await setUp(shop, self)
        await setUp(blog, self)
        await addWork(shop)
        await takeOut(shop, { hooksOnly: true }, self)
        const log = await readLog(w.env)
        assert.equal((await update(shop, ie({ self: [join(w.root, `project-pm-${VERSION}.exe`)] }))).state, 'notSetUp')
        assert.deepEqual([await readLog(w.env), await isStopped(shop)], [log, false])
        const words: string[] = []
        const answer = (isPressed: boolean) => ({ write: (text: string) => void words.push(text), enter: async () => isPressed })
        assert.equal(await doubleClick(shop.path, ie(self), answer(false), async () => assert.fail('it opened the board')), 1)
        assert.ok(words.includes(ct('click.ask')) && !words.includes(ct('click.setUp')), words.join('\n'))
        assert.equal(await doubleClick(shop.path, ie(self), answer(true), async () => assert.fail('it opened the board')), 0)
        assert.equal(await isStopped(shop), true)
      })
    }

    test('a record of the hook another project\'s older core wrote over does not keep the removed one from being let through', async () => {
      await setUp(shop)
      await setUp(blog)
      await addWork(shop)
      await addWork(blog)
      await asOlder()
      await takeOut(shop)
      assert.ok(isChecking() && said.includes(`! ${kept(blog.name)}`), said.join('\n'))
      assert.deepEqual([await isStopped(shop), await isStopped(blog)], [false, true])
    })

    test('no record, one that is damaged, or none of the project alone: its pushes are checked as before', async () => {
      await setUp(shop)
      await setUp(blog)
      await addWork(shop)
      const file = join(w.env.PROJECT_PM_HOME!, 'install-log.json')
      const { removedProjects: _, ...older } = await readLog(w.env)
      // As an older core may leave it: no entry of the project at all.
      writeFileSync(file, JSON.stringify({ ...older, entries: older.entries.filter(e => e.project !== shop.key) }))
      assert.equal(await isStopped(shop), true)
      await writeLog(w.env, older)
      await takeOut(shop)
      assert.equal(await isStopped(shop), false)
      const sound = await readLog(w.env)
      const odd = [
        '{ "version": "1.9.1", "entries": [',
        '[]',
        JSON.stringify({ ...sound, entries: {} }),
        JSON.stringify({ ...sound, entries: [...sound.entries, null] }),
        JSON.stringify({ ...sound, removedProjects: 'acme' }),
        JSON.stringify({ ...sound, removedProjects: [null, { project: shop.key }] }),
      ]
      for (const text of odd) {
        writeFileSync(file, text)
        assert.equal(await isStopped(shop), true, text.slice(0, 80))
      }
      rmSync(file)
      assert.equal(await isStopped(shop), true)
    })

    test('where the hook starts an older core, which goes by no such record, it is said that the pushes may still be checked', async () => {
      const older = { self: [join(w.root, 'project-pm-1.9.0.exe')] }
      const newer = { self: [join(w.root, 'project-pm-1.9.1.exe')] }
      const told = ct('uninstall.hookSharedOlder', { file: hook(), projects: blog.name })
      await setUp(shop, newer)
      await setUp(blog, older)
      await takeOut(shop, { yes: false }, newer)
      assert.ok(said.includes(told) && !said.includes(kept(blog.name)), said.join('\n'))
      await setUp(blog, newer)
      await takeOut(shop, {}, newer)
      assert.ok(said.includes(`! ${kept(blog.name)}`), said.join('\n'))
    })

    test('real pushes: the removed project\'s goes through and the person\'s own hook still runs for it, the other\'s is held', async () => {
      const { command, args } = serverCommand()
      const self = { self: [command, ...args] }
      writeFileSync(hook(), '#!/bin/sh\ncat > /dev/null\necho acme-lint >> "$(git rev-parse --show-toplevel)/linted.txt"\n', { mode: 0o755 })
      for (const at of [shop, blog]) {
        const remote = join(w.root, `${at.name}.git`)
        git(w.root, 'init', '-q', '--bare', '-b', 'main', remote)
        git(at.path, 'remote', 'add', 'origin', remote)
        await setUp(at, self)
        await addWork(at)
      }
      await takeOut(shop, {}, self)
      const push = (at: ProjectRef) => spawnSync('git', ['push', 'origin', 'main'], { cwd: at.path, env: { ...w.env, PROJECT_PM_LANG: lang }, encoding: 'utf8', windowsHide: true })
      const [free, held] = [push(shop), push(blog)]
      assert.equal(free.status, 0, free.stderr)
      assert.notEqual(held.status, 0, held.stderr)
      for (const at of [shop, blog]) assert.equal(readFileSync(join(at.path, 'linted.txt'), 'utf8'), 'acme-lint\n')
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
        await addWork(one)
        await takeOut(one)
        assert.ok(isChecking() && said.some(line => line.startsWith('! ') && line.includes(other.name)), said.join('\n'))
        assert.equal(await isStopped(one), false)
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
