/**
 * The check before a push while another program has its file, and what a setting up that was stopped there leaves
 * behind (T-273, T-271). In a throwaway home and repository.
 */
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { appendFileSync, existsSync, linkSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, test } from 'node:test'

import type { InstallEnv } from '../src/install'
import { init, prePushScript } from '../src/install'
import { ct } from '../src/messages'
import type { ProjectRef } from '../src/project'
import { resolveProject } from '../src/project'
import type { World } from './helpers'
import { LANGS, fakeClaude, hostWith, patchFs, world } from './helpers'
import { gate } from './holding'

const THEIRS = '#!/bin/sh\n# Acme\'s own check\nexit 0\n'
const onlyWindows = { skip: process.platform !== 'win32' && 'only Windows keeps others out of a file in use', timeout: 120_000 }

for (const lang of LANGS) {
  describe(`the hook in use, and what is left beside it (${lang})`, () => {
    let w: World
    let ref: ProjectRef
    const folder = () => join(w.repo, '.git', 'hooks')
    const hook = () => join(folder(), 'pre-push')
    const aside = () => `${hook()}.local`
    const names = () => readdirSync(folder()).filter(name => name.startsWith('pre-push') && !name.endsWith('.sample')).sort()
    const ie = (self = 'acme-pm', now = Date.now()): InstallEnv => ({ env: w.env, run: fakeClaude(w.home, hostWith()), home: w.home, self: [self], exe: null, now })
    const setUp = (self?: string, now?: number) => init(ref, ie(self, now), { yes: true, ci: false }, () => {})
    /** Runs `act` with `before` called ahead of each call of these, with its name and its paths. */
    const watched = async <T>(ops: string[], before: (op: string, from: string, to: string) => unknown, act: () => Promise<T>) => {
      const restore = patchFs(fsp => {
        for (const op of ops) {
          const real = fsp[op] as unknown as (...args: unknown[]) => Promise<unknown>
          Object.assign(fsp, { [op]: async (...args: unknown[]) => (await before(op, String(args[0]), String(args[1])), real(...args)) })
        }
      })

      return act().finally(restore)
    }
    const fail = (code: string) => {
      throw Object.assign(new Error(`${code}: acme`), { code })
    }
    /** Both hooks are in, and run: nothing else is beside them. */
    const isWhole = (theirs = THEIRS) => {
      assert.deepEqual(names(), ['pre-push', 'pre-push.local'])
      assert.equal(readFileSync(aside(), 'utf8'), theirs)
      assert.ok(readFileSync(hook(), 'utf8').includes('acme-pm'))
    }

    beforeEach(async () => {
      w = world(lang)
      mkdirSync(join(w.home, '.claude'), { recursive: true })
      mkdirSync(folder(), { recursive: true })
      ref = (await resolveProject(w.repo))!
    })
    afterEach(() => w.done())

    test('a first setting up that finds the hook in use midway leaves no second one, says so, and works once it is free', onlyWindows, async () => {
      writeFileSync(hook(), THEIRS)
      const other = await gate(w.root)
      let isHeld = false
      const out = await watched(['rename'], async (_op, from, to) => {
        if (from !== hook() || to === hook() || isHeld) return
        isHeld = true
        await other.hold(hook())
      }, () => setUp())
      await other.end()
      assert.ok(isHeld)
      assert.deepEqual(names(), ['pre-push'])
      assert.ok(out.failed.join('\n').includes(ct('init.hookHeld', { file: hook() })), out.failed.join('\n'))
      assert.deepEqual((await setUp()).failed, [])
      isWhole()
    })

    test('init\'s own empty file that is in use is not said to be another hook, and the next setting up puts all right', onlyWindows, async () => {
      writeFileSync(hook(), THEIRS)
      const other = await gate(w.root)
      let isHeld = false
      const out = await watched(['rename'], async (_op, from, to) => {
        if (to !== hook() || from === hook() || isHeld) return
        isHeld = true
        await other.hold(hook())
      }, () => setUp())
      await other.end()
      const text = out.failed.join('\n')
      assert.ok(text.includes(ct('init.asideHeld', { file: hook(), aside: aside() })), text)
      assert.ok(!text.includes(ct('uninstall.asideStays', { file: hook(), aside: aside() })), text)
      // The list alone says nothing of two hooks to put together.
      const listed = await init(ref, ie(), { yes: false, ci: false }, () => {})
      assert.ok(!listed.notes.includes(ct('init.hookTaken', { file: hook(), aside: aside() })))
      const again = await setUp()
      assert.deepEqual([again.failed, again.applied.find(one => one.kind === 'prepush')?.existed], [[], true])
      isWhole()
    })

    test('what another program wrote into the older hook and keeps is named where it is', onlyWindows, async () => {
      await setUp('acme-pm-1')
      const other = await gate(w.root)
      let copy = ''
      let times = 0
      // On Windows an update first puts the text the hook has in its place: the second time is the new one.
      const out = await watched(['rename', 'stat'], async (op, from, to) => {
        if (op === 'rename' && to === hook() && from !== hook()) times++
      }, async () => {
        let isDone = false

        return watched(['readFile'], async (_op, from) => {
          if (times < 2 || isDone || !/pre-push\.\d+\.[0-9a-f]{8}$/.test(from)) return
          isDone = true
          copy = from
          appendFileSync(copy, 'acme-late\n')
          await other.hold(copy)
        }, () => setUp('acme-pm-2'))
      })
      await other.end()
      assert.ok(copy)
      assert.match(readFileSync(copy, 'utf8'), /acme-late/)
      const text = out.failed.join('\n')
      assert.ok(text.includes(ct('init.howLateText', { copy, file: hook() })), text)
      assert.ok(!text.includes(ct('init.rolledBack')), text)
      assert.ok(readFileSync(hook(), 'utf8').includes('acme-pm-1'))
      // Nor is it taken away later.
      await setUp('acme-pm-2', Date.now() + 86_400_000)
      assert.match(readFileSync(copy, 'utf8'), /acme-late/)
    })

    test('a program that opens the hook and lets it go again and again is answered within seconds', onlyWindows, async () => {
      await setUp('acme-pm-1')
      let isOver = false
      const began = new Map<string, number>()
      const started = Date.now()
      // Each look finds it shut for 0.8 s and then free, and each rename finds it in use.
      const out = await watched(['readFile', 'rename'], (op, from, to) => {
        if (isOver) return
        if (op === 'rename') return to === hook() && from !== hook() ? fail('EPERM') : undefined
        if (from !== hook()) return
        const at = began.get(from) ?? (began.set(from, Date.now()), Date.now())
        if (Date.now() - at < 800) return fail('EBUSY')
        began.delete(from)
      }, () => setUp('acme-pm-2').finally(() => (isOver = true)))
      assert.ok(Date.now() - started < 10_000, `${Date.now() - started} ms`)
      assert.equal(out.isHeld, true)
      assert.ok(readFileSync(hook(), 'utf8').includes('acme-pm-1'))
      assert.deepEqual(names(), ['pre-push'])
    })

    test('a short hold is waited for where a file has one name only', onlyWindows, async () => {
      await setUp('acme-pm-1')
      let copies = 0
      const out = await watched(['link', 'copyFile'], (op, from) => {
        if (op === 'link') return fail('EPERM')
        if (from === hook() && copies++ < 2) fail('EBUSY')
      }, () => setUp('acme-pm-2'))
      assert.deepEqual(out.failed, [])
      assert.ok(copies > 2)
      assert.ok(readFileSync(hook(), 'utf8').includes('acme-pm-2'))
    })

    test('a second name that could not be taken away at once is by the end of the update', async () => {
      await setUp('acme-pm-1')
      const tries = new Map<string, number>()
      const out = await watched(['unlink'], (_op, file) => {
        if (!/pre-push\.\d+\.[0-9a-f]{8}$/.test(file) || !existsSync(file)) return
        tries.set(file, (tries.get(file) ?? 0) + 1)
        if (tries.get(file)! <= 21) fail('EBUSY')
      }, () => setUp('acme-pm-2'))
      assert.deepEqual(out.failed, [])
      assert.ok([...tries.values()].some(n => n > 21))
      assert.deepEqual(names(), ['pre-push'])
    })

    test('what an update ended by force left beside the hook is cleared by a later one, and nothing else is (T-271)', async () => {
      await setUp('acme-pm-1')
      const { pid } = spawnSync(process.execPath, ['-e', ''])
      const at = (id: number, n: number) => `${hook()}.${id}.0000000${n}`
      linkSync(hook(), at(pid, 1))
      writeFileSync(at(pid, 2), prePushScript('acme-pm-2'))
      writeFileSync(at(pid, 3), '')
      writeFileSync(`${at(pid, 4)}.${pid}.00000004.tmp`, '#!/bin/sh\n')
      const keep: Record<string, string> = {
        // A person's words, a hook of theirs, and a name that is not one of init's.
        [at(pid, 5)]: `${readFileSync(hook(), 'utf8')}acme-late\n`,
        [at(pid, 6)]: THEIRS,
        [`${hook()}.acme`]: '',
        // A process that runs still: an update at work.
        [at(process.ppid, 7)]: prePushScript('acme-pm-2'),
      }
      for (const [file, text] of Object.entries(keep)) writeFileSync(file, text)
      // So soon after, they may be of one at work elsewhere.
      assert.deepEqual((await setUp('acme-pm-2')).failed, [])
      assert.ok(existsSync(at(pid, 2)))
      assert.deepEqual((await setUp('acme-pm-2', Date.now() + 120_000)).failed, [])
      assert.deepEqual(names(), ['pre-push', ...Object.keys(keep).map(file => file.slice(folder().length + 1))].sort())
      for (const [file, text] of Object.entries(keep)) assert.equal(readFileSync(file, 'utf8'), text)
      assert.ok(readFileSync(hook(), 'utf8').includes('acme-pm-2'))
    })

    test('one hook with both names is set up as one; two that only hold the same are left', async () => {
      writeFileSync(hook(), THEIRS)
      writeFileSync(aside(), THEIRS)
      assert.ok((await setUp()).notes.includes(ct('init.hookTaken', { file: hook(), aside: aside() })))
      assert.deepEqual([readFileSync(hook(), 'utf8'), readFileSync(aside(), 'utf8')], [THEIRS, THEIRS])
      rmSync(aside())
      linkSync(hook(), aside())
      assert.deepEqual((await setUp()).failed, [])
      isWhole()
    })
  })
}
