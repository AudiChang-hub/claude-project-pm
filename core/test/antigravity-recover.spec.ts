/**
 * An update that is killed (T-202): at whatever step, the next start brings back one complete version by itself, the
 * old one or the new, and what the person added stays. A child of this same file updates and kills itself at the Nth
 * step, as a computer that is switched off does: nothing of it runs afterwards.
 */
import assert from 'node:assert/strict'
import childProcess, { spawn, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import fsp from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { performance } from 'node:perf_hooks'
import { after, describe, mock, test } from 'node:test'
import { fileURLToPath } from 'node:url'

import { replaceFolder } from '../src/antigravity/update'
import { recoverUpdate } from '../src/antigravity/swap'
import { renameOver } from '../src/store'

type Files = Record<string, string>
const sha = (text: string) => createHash('sha256').update(text).digest('hex')
const withList = (version: string, files: Files): Files => ({ ...files, 'files.json': JSON.stringify({ version, files: Object.fromEntries(Object.entries(files).map(([name, text]) => [name, sha(text)])) }) })
const OLD = withList('1.14.0', { 'plugin.json': 'p14', 'mcp_config.json': 'm', 'server.cjs': 's14', 'skills/a/SKILL.md': 'a14', 'gone/old.txt': 'old', turns: 'a file' })
const NEW = withList('1.15.0', { 'plugin.json': 'p15', 'mcp_config.json': 'm', 'server.cjs': 's15', 'skills/a/SKILL.md': 'a15', 'more/new.txt': 'new', 'turns/into.txt': 'a folder' })
const MINE: Files = { 'mine/notes.txt': 'kept', 'skills/a/mine.md': 'kept too' }

const put = (dir: string, files: Files) => {
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, name)), { recursive: true })
    writeFileSync(join(dir, name), text)
  }
}
const treeOf = (dir: string): Files => Object.fromEntries((readdirSync(dir, { recursive: true }) as string[]).filter(name => statSync(join(dir, name)).isFile()).map(name => [name.replaceAll('\\', '/'), readFileSync(join(dir, name), 'utf8')]).sort())
const sorted = (files: Files) => Object.fromEntries(Object.entries(files).sort())
const filesNew = () => new Map(Object.entries(NEW).map(([name, text]) => [name, Buffer.from(text)]))

/** In the child: does `what`, and dies at step `at`; `hold`: waits there for that file instead. */
async function child() {
  const { PM_CHILD: what, PM_ROOT: root, PM_AT: at, PM_HOLD: hold } = process.env
  let n = 0
  const moment = async () => {
    if (++n !== Number(at)) return
    if (!hold) process.kill(process.pid, 'SIGKILL')
    else writeFileSync(`${hold}.there`, '')
    while (!hold || !existsSync(hold)) await new Promise(done => setTimeout(done, 20))
  }
  const rename: typeof renameOver = async (from, to) => {
    await moment()
    await renameOver(from, to)
    await moment()
  }
  if (what === 'update') await replaceFolder(root!, filesNew(), rename, moment)
  else await recoverUpdate(root!, { rename, moment })
  process.exit(0)
}

if (process.env.PM_CHILD) {
  void child()
} else {
  const self = fileURLToPath(import.meta.url)
  const args = [...(self.endsWith('.ts') ? ['--import', 'tsx'] : []), self]
  const env = (what: string, root: string, at: number, hold = '') => ({ ...process.env, NODE_TEST_CONTEXT: '', PM_CHILD: what, PM_ROOT: root, PM_AT: String(at), PM_HOLD: hold })
  /** True when the child was killed at that step; false when it had fewer steps and finished. */
  const killedAt = (what: 'update' | 'recover', root: string, at: number) => {
    const out = spawnSync(process.execPath, args, { env: env(what, root, at), encoding: 'utf8', cwd: join(dirname(self), '..'), timeout: 60_000 })
    if (out.status === 0) return false
    assert.ok(out.signal === 'SIGKILL' || (process.platform === 'win32' && out.status === 1 && !out.stderr), `${what} ${at}: ${out.status} ${out.signal} ${out.stderr}`)

    return true
  }
  const fresh = () => {
    const base = mkdtempSync(join(tmpdir(), 'pm-recover-'))
    const plugins = join(base, 'plugins')
    const root = join(plugins, 'project-pm')
    put(root, { ...OLD, ...MINE })

    return { base, plugins, root, done: () => rmSync(base, { recursive: true, force: true }) }
  }
  /** One complete version, the person's files with it, and nothing left beside the folder. */
  const isWhole = (plugins: string, root: string, why: string) => {
    const now = treeOf(root)
    const version = now['server.cjs'] === 's15' ? NEW : OLD
    assert.deepEqual(now, sorted({ ...version, ...MINE }), why)
    assert.deepEqual(readdirSync(plugins), ['project-pm'], why)

    return version
  }
  /** Antigravity can start the plugin at every step: the files it starts from are there and whole. */
  const canStart = (root: string, why: string) => {
    for (const name of ['plugin.json', 'mcp_config.json', 'server.cjs']) assert.ok([OLD[name], NEW[name]].includes(readFileSync(join(root, name), 'utf8')), `${why}: ${name}`)
  }

  describe('an update that is killed', () => {
    test('at every step, the next start brings back one complete version', async () => {
      const seen = new Set<unknown>()
      for (let at = 1; ; at++) {
        const one = fresh()
        try {
          const wasKilled = killedAt('update', one.root, at)
          canStart(one.root, `step ${at}`)
          await recoverUpdate(one.root)
          seen.add(isWhole(one.plugins, one.root, `step ${at}`))
          if (!wasKilled) {
            assert.ok(at > 15, `only ${at} steps`)
            break
          }
        } finally {
          one.done()
        }
      }
      assert.equal(seen.size, 2)
    })

    test('and killed again while it is being put right, at every step', async () => {
      // One kill with nothing of the new version in place yet, and one with half of it.
      let mid = 0
      for (let at = 1; !mid; at++) {
        const one = fresh()
        assert.ok(killedAt('update', one.root, at), 'no step left the folder half done')
        if (readFileSync(join(one.root, 'plugin.json'), 'utf8') === 'p15') mid = at
        one.done()
      }
      for (const first of [mid, mid + 3]) {
        for (let at = 1; ; at++) {
          const one = fresh()
          try {
            assert.ok(killedAt('update', one.root, first))
            const wasKilled = killedAt('recover', one.root, at)
            canStart(one.root, `${first}/${at}`)
            const out = await recoverUpdate(one.root)
            isWhole(one.plugins, one.root, `${first}/${at}, killed again: ${wasKilled}, said ${JSON.stringify(out)}`)
            if (!wasKilled) break
          } finally {
            one.done()
          }
        }
      }
    })

    test('a file the person changed after the kill is kept beside ours', async () => {
      const one = fresh()
      try {
        let at = 1
        for (; ; at++) {
          put(one.root, OLD)
          assert.ok(killedAt('update', one.root, at))
          if (readFileSync(join(one.root, 'plugin.json'), 'utf8') === 'p15') break
          rmSync(one.plugins, { recursive: true })
          put(one.root, { ...OLD, ...MINE })
        }
        writeFileSync(join(one.root, 'server.cjs'), 'my own')
        await recoverUpdate(one.root)
        assert.equal(treeOf(one.root)['server.cjs.yours'], 'my own')
        assert.equal(treeOf(one.root)['server.cjs'], 's15')
      } finally {
        one.done()
      }
    })

    /** Marked read-only, as a folder copied from a disc or a backup is. */
    const lock = (root: string) => {
      for (const name of Object.keys(treeOf(root))) chmodSync(join(root, name), 0o444)
    }

    test('with read-only files, killed at every step, the next start brings back one complete version', async () => {
      const seen = new Set<unknown>()
      for (let at = 1; ; at++) {
        const one = fresh()
        try {
          lock(one.root)
          const wasKilled = killedAt('update', one.root, at)
          canStart(one.root, `step ${at}`)
          await recoverUpdate(one.root)
          seen.add(isWhole(one.plugins, one.root, `step ${at}`))
          if (!wasKilled) break
        } finally {
          one.done()
        }
      }
      assert.equal(seen.size, 2)
    })

    /** Killed with plugin.json of the new version in place and the program still the old one: made once, then copied. */
    const halves = new Map<boolean, ReturnType<typeof fresh>>()
    after(() => halves.forEach(one => one.done()))
    const halfDone = (locked = false) => {
      for (let at = 1; !halves.has(locked); at++) {
        const one = fresh()
        if (locked) lock(one.root)
        assert.ok(killedAt('update', one.root, at), 'no step left the folder half done')
        if (readFileSync(join(one.root, 'plugin.json'), 'utf8') === 'p15') halves.set(locked, one)
        else one.done()
      }
      const one = fresh()
      rmSync(one.plugins, { recursive: true, force: true })
      cpSync(halves.get(locked)!.plugins, one.plugins, { recursive: true })

      return one
    }
    const workOf = (plugins: string) => join(plugins, readdirSync(plugins).find(name => name !== 'project-pm')!)
    const refusing = (refuse: (from: string, to: string) => boolean): typeof renameOver => async (from, to) => {
      if (refuse(from, to)) throw Object.assign(new Error('EPERM'), { code: 'EPERM' })
      await renameOver(from, to)
    }

    test('when it cannot be finished, the old version comes back whole', async () => {
      const one = halfDone()
      try {
        await recoverUpdate(one.root, { rename: refusing((from, to) => from.includes('new') && to.endsWith('server.cjs')) })
        assert.equal(isWhole(one.plugins, one.root, 'not finished'), OLD)
      } finally {
        one.done()
      }
    })

    test('when it can be neither finished nor undone, everything stays, and it is said where the old one is', async () => {
      const one = halfDone()
      try {
        const out = await recoverUpdate(one.root, { rename: refusing(() => true) })
        const [work] = readdirSync(one.plugins).filter(name => name !== 'project-pm')
        assert.deepEqual(out, { stuck: join(one.plugins, work!, 'old') })
        canStart(one.root, 'stuck')
        await recoverUpdate(one.root)
        isWhole(one.plugins, one.root, 'the next time')
      } finally {
        one.done()
      }
    })

    test('neither version complete: it is said, and again the next time', async () => {
      // Gone before it is looked at (new/ of one file, old/ of another), or found out only when finishing fails.
      for (const lost of [['new/server.cjs', 'old/plugin.json'], ['old/plugin.json']]) {
        const one = halfDone()
        try {
          for (const name of lost) rmSync(join(workOf(one.plugins), name))
          const hooks = { rename: refusing((from, to) => from.includes('new') && to.endsWith('server.cjs')) }
          const before = treeOf(one.plugins)
          assert.deepEqual(await recoverUpdate(one.root, hooks), { broken: true }, lost.join())
          assert.deepEqual(await recoverUpdate(one.root, hooks), { broken: true }, lost.join())
          if (lost.length > 1) assert.deepEqual(treeOf(one.plugins), before)
        } finally {
          one.done()
        }
      }
    })

    test('a file of the new version that cannot be taken away: the old one is not back, and it is done the next time', async () => {
      const one = halfDone()
      try {
        const out = await recoverUpdate(one.root, {
          rename: refusing((from, to) => from.includes('new') && to.endsWith('server.cjs')),
          remove: async path => {
            if (String(path).endsWith('new.txt')) throw Object.assign(new Error('EBUSY'), { code: 'EBUSY' })
            rmSync(path)
          },
        })
        assert.deepEqual(out, { stuck: join(workOf(one.plugins), 'old') })
        await recoverUpdate(one.root)
        isWhole(one.plugins, one.root, 'the next time')
      } finally {
        one.done()
      }
    })

    test('what only old/ or new/ holds of the person is put back before they go, killed at any step', async () => {
      // 1.15.1 moved the whole folder to old/ and was ended; the person then put a version there and changed a file of it.
      const other = withList('1.16.0', { 'plugin.json': 'p16', 'server.cjs': 's16' })
      for (let at = 1; ; at++) {
        const one = fresh()
        try {
          const work = join(one.plugins, '.project-pm-update-abc123')
          put(join(work, 'old'), { ...OLD, 'mine.txt': 'mine', 'notes/mine.md': 'of before' })
          put(join(work, 'new'), { ...NEW, 'mine.txt': 'mine' })
          rmSync(one.root, { recursive: true })
          put(one.root, { ...other, 'server.cjs': 'changed', 'notes/mine.md': 'since' })
          let n = 0
          let wasKilled = false
          await recoverUpdate(one.root, {
            moment: async () => {
              if (++n < at) return
              wasKilled = true
              throw new Error('killed')
            },
          })
          const all = () => Object.values(treeOf(one.plugins))
          for (const text of ['mine', 'of before', 'since', 'changed']) assert.ok(all().includes(text), `step ${at}: ${text} is gone`)
          await recoverUpdate(one.root)
          const now = treeOf(one.root)
          assert.deepEqual([now['mine.txt'], now['notes/mine.md'], now['notes/mine.md.yours'], now['server.cjs.yours']], ['mine', 'since', 'of before', 'changed'], `step ${at}`)
          if (!wasKilled) break
        } finally {
          one.done()
        }
      }
    })

    test('a read-only file the person changed is kept beside ours, even when putting it right is killed', async () => {
      for (let at = 1; ; at++) {
        const one = halfDone(true)
        try {
          chmodSync(join(one.root, 'server.cjs'), 0o644)
          writeFileSync(join(one.root, 'server.cjs'), 'my own')
          chmodSync(join(one.root, 'server.cjs'), 0o444)
          const wasKilled = killedAt('recover', one.root, at)
          const why = `step ${at}, killed again: ${wasKilled}, said ${JSON.stringify(await recoverUpdate(one.root))}`
          assert.equal(treeOf(one.root)['server.cjs.yours'], 'my own', why)
          assert.equal(treeOf(one.root)['server.cjs'], 's15', why)
          assert.deepEqual(readdirSync(one.plugins), ['project-pm'], why)
          if (!wasKilled) break
        } finally {
          one.done()
        }
      }
    })

    /** While `act` runs, reading `file` fails as it does when another program holds it. */
    const held = async <T>(file: string, code: string, act: () => Promise<T>) => {
      const real = fsp.readFile
      mock.method(fsp, 'readFile', (async (path: string, ...rest: unknown[]) => {
        if (String(path) === file) throw Object.assign(new Error(code), { code })

        return (real as (...all: unknown[]) => Promise<unknown>)(path, ...rest)
      }) as typeof fsp.readFile)
      syncBuiltinESMExports()
      try {
        return await act()
      } finally {
        mock.restoreAll()
        syncBuiltinESMExports()
      }
    }

    test('a plan that cannot be read for now is not a missing one: both copies stay, and it is done the next time', async () => {
      for (const code of ['EACCES', 'EBUSY', 'EPERM', 'EISDIR']) {
        const one = halfDone()
        try {
          const plan = join(workOf(one.plugins), 'plan.json')
          const text = readFileSync(plan, 'utf8')
          if (code === 'EISDIR') {
            rmSync(plan)
            mkdirSync(plan)
          }
          const before = treeOf(one.plugins)
          const out = code === 'EISDIR' ? await recoverUpdate(one.root) : await held(plan, code, () => recoverUpdate(one.root))
          assert.deepEqual(treeOf(one.plugins), before, code)
          assert.deepEqual(out, { held: true }, code)
          if (code === 'EISDIR') {
            rmSync(plan, { recursive: true })
            writeFileSync(plan, text)
          }
          await recoverUpdate(one.root)
          isWhole(one.plugins, one.root, code)
        } finally {
          one.done()
        }
      }
    })

    /** Plans that say nothing: cut off, zeros after a power cut, or JSON of another shape. */
    const torn = ['', '{bad', '\0\0\0\0', 'null', '{}', '[]', '{"from":{},"to":{}}', '{"from":[],"to":[]}', JSON.stringify({ from: { 'server.cjs': sha('s14') }, to: { 'server.cjs': sha('s15') } }), JSON.stringify({ from: { 'files.json': 1 }, to: { 'files.json': 2 } })]
    type Stage = 'before' | 'mid' | 'after'
    /** An update ended before its first change, with plugin.json replaced, or with the new version in place; its plan is `text`. */
    const tornAt = (stage: Stage, text: string, change: Files = {}, lost: string[] = []) => {
      const one = fresh()
      const work = join(one.plugins, '.project-pm-update-abc123')
      put(join(work, 'old'), OLD)
      put(join(work, 'new'), NEW)
      put(work, { 'plan.json': text, 'owner.json': '{"pid":0}' })
      if (stage !== 'before') rmSync(join(one.root, 'turns'))
      const moved = stage === 'before' ? [] : stage === 'mid' ? ['plugin.json'] : Object.keys(NEW).filter(name => name !== 'mcp_config.json')
      for (const name of moved) {
        put(one.root, { [name]: NEW[name]! })
        rmSync(join(work, 'new', name))
      }
      for (const name of lost) rmSync(join(work, name), { force: true })
      put(one.root, change)

      return { ...one, work }
    }

    test('a plan that is empty or damaged: the version that is all there comes back, and nothing is said', async () => {
      const [noOld, noNew] = ['old/plugin.json', 'new/server.cjs']
      const cases: [Stage, string[], Files | null][] = [
        ['before', [], null], ['before', [noOld], null], ['before', [noNew], OLD], ['before', [noOld, noNew], OLD],
        ['mid', [], null], ['mid', [noOld], NEW], ['mid', [noNew], OLD],
        ['after', [], NEW], ['after', [noOld], NEW], ['after', [noOld, 'old/files.json'], NEW],
        // A list is lost too: the one in the folder is still the old version's.
        ['mid', ['old/files.json'], NEW], ['mid', ['new/files.json'], OLD], ['mid', ['old/files.json', 'new/files.json'], OLD],
      ]
      for (const text of torn) {
        for (const [stage, lost, wanted] of cases) {
          const why = `${JSON.stringify(text)} ${stage} without ${lost.join()}`
          const one = tornAt(stage, text, {}, lost)
          try {
            assert.equal(await recoverUpdate(one.root), undefined, why)
            const now = treeOf(one.root)
            const version = wanted ?? (now['server.cjs'] === 's15' ? NEW : OLD)
            // Without the new version's list, what it put in place cannot be known to be ours: kept beside.
            if (lost.includes('new/files.json')) {
              assert.equal(now['plugin.json.yours'], 'p15', why)
              delete now['plugin.json.yours']
            }
            // Nor, without the old version's, what it alone had.
            if (lost.includes('old/files.json') && stage === 'after') delete now['gone/old.txt']
            assert.deepEqual(now, sorted({ ...version, ...MINE }), why)
            if (!lost.includes('old/files.json') || stage === 'mid' && lost.length === 1) assert.deepEqual(readdirSync(one.plugins), ['project-pm'], why)
            // Whatever is kept is not acted on again, nor is it said later.
            put(one.root, { 'server.cjs': 'my own' })
            assert.equal(await recoverUpdate(one.root), undefined, why)
            assert.equal(treeOf(one.root)['server.cjs'], 'my own', why)
          } finally {
            one.done()
          }
        }
      }
    })

    test('a plan that is empty or damaged, and neither version can be shown to be whole: said each time, and everything stays', async () => {
      const cases: [string[], Files][] = [
        [['old/plugin.json', 'new/server.cjs'], {}],
        [['old/files.json', 'new/files.json'], { 'files.json': '' }],
        // Another version's list, and not all of its files.
        [[], { 'files.json': withList('1.16.0', { 'plugin.json': 'p16', 'server.cjs': 's16' })['files.json']! }],
      ]
      for (const text of torn) {
        for (const [lost, change] of cases) {
          const one = tornAt('mid', text, change, lost)
          try {
            const before = treeOf(one.plugins)
            for (let n = 0; n < 2; n++) assert.deepEqual(await recoverUpdate(one.root), { broken: true }, `${JSON.stringify(text)} ${lost.join()}`)
            assert.deepEqual(treeOf(one.plugins), before)
          } finally {
            one.done()
          }
        }
      }
    })

    test('a plan that is empty or damaged, and a file the person changed: it is kept beside a whole version', async () => {
      for (const stage of ['before', 'mid', 'after'] as const) {
        const one = tornAt(stage, '', { 'server.cjs': 'my own' })
        try {
          assert.equal(await recoverUpdate(one.root), undefined, stage)
          const { 'server.cjs.yours': kept, ...now } = treeOf(one.root)
          assert.equal(kept, 'my own', stage)
          assert.deepEqual(now, sorted({ ...(now['server.cjs'] === 's15' ? NEW : OLD), ...MINE }), stage)
          assert.deepEqual(readdirSync(one.plugins), ['project-pm'], stage)
        } finally {
          one.done()
        }
      }
    })

    test('a plan that is empty or damaged: a copy in old/ that is no version\'s is kept, and nothing acts on it', async () => {
      for (const stage of ['before', 'mid', 'after'] as const) {
        const one = tornAt(stage, '')
        try {
          put(join(one.work, 'old'), { 'server.cjs': 'my own' })
          assert.equal(await recoverUpdate(one.root), undefined, stage)
          assert.deepEqual(treeOf(one.root), sorted({ ...NEW, ...MINE }), stage)
          assert.equal(treeOf(one.work)['old/server.cjs'], 'my own', stage)
          assert.deepEqual(readdirSync(one.work), ['old'], stage)
        } finally {
          one.done()
        }
      }
    })

    test('a plan that is empty or damaged, and putting it right ends at any step: the next start does it', async () => {
      for (const [stage, lost] of [['before', []], ['mid', []], ['mid', ['new/server.cjs']], ['after', []]] as [Stage, string[]][]) {
        for (let at = 1; ; at++) {
          const one = tornAt(stage, '', {}, lost)
          try {
            const wasKilled = killedAt('recover', one.root, at)
            canStart(one.root, `${stage}/${at}`)
            assert.equal(await recoverUpdate(one.root), undefined, `${stage}/${at}`)
            isWhole(one.plugins, one.root, `${stage}/${at}`)
            if (!wasKilled) break
          } finally {
            one.done()
          }
        }
      }
    })

    test('a plan that is empty or damaged, and another whole version put there since: that one stays', async () => {
      const other = withList('1.16.0', { 'plugin.json': 'p16', 'mcp_config.json': 'm', 'server.cjs': 's16', 'skills/a/SKILL.md': 'a16' })
      const one = tornAt('mid', '', other)
      try {
        assert.equal(await recoverUpdate(one.root), undefined)
        assert.deepEqual(treeOf(one.root), sorted({ ...other, ...MINE }))
        assert.deepEqual(readdirSync(one.plugins), ['project-pm'])
      } finally {
        one.done()
      }
    })

    test('with no plan at all, what an update left before its first change is still cleared', async () => {
      const one = fresh()
      try {
        const work = join(one.plugins, '.project-pm-update-abc123')
        put(work, { 'owner.json': '{"pid":0}', 'new/server.cjs': 's15', 'old/server.cjs': 's14' })
        assert.equal(await recoverUpdate(one.root), undefined)
        isWhole(one.plugins, one.root, 'cleared')
      } finally {
        one.done()
      }
    })

    test('a file in the folder that cannot be read: the half done update is said, and finished the next time', async () => {
      const one = halfDone()
      try {
        assert.deepEqual(await held(join(one.root, 'server.cjs'), 'EBUSY', () => recoverUpdate(one.root)), { held: true })
        await recoverUpdate(one.root)
        isWhole(one.plugins, one.root, 'the next time')
      } finally {
        one.done()
      }
    })

    test('another whole version the person put there after the kill stays', async () => {
      const other = withList('1.16.0', { 'plugin.json': 'p16', 'mcp_config.json': 'm', 'server.cjs': 's16', 'skills/a/SKILL.md': 'a16' })
      const one = halfDone()
      try {
        put(one.root, other)
        await recoverUpdate(one.root)
        assert.deepEqual(treeOf(one.root), sorted({ ...other, ...MINE }))
        assert.deepEqual(readdirSync(one.plugins), ['project-pm'])
      } finally {
        one.done()
      }
    })

    test('two windows: neither undoes the update the other has running', async () => {
      for (const at of [3, 12, 18]) {
        const one = fresh()
        const go = join(one.base, 'go')
        const other = spawn(process.execPath, args, { env: env('update', one.root, at, go), cwd: join(dirname(self), '..'), stdio: 'inherit' })
        const ended = new Promise<number | null>(done => other.on('exit', done))
        try {
          for (let waited = 0; !existsSync(`${go}.there`); waited++) {
            assert.ok(waited < 1500, `step ${at} was not reached`)
            await new Promise(done => setTimeout(done, 20))
          }
          const before = treeOf(one.plugins)
          assert.equal(await recoverUpdate(one.root), 'busy', `step ${at}`)
          assert.deepEqual(treeOf(one.plugins), before)
        } finally {
          writeFileSync(go, '')
          assert.equal(await ended, 0)
        }
        assert.deepEqual(treeOf(one.root), sorted({ ...NEW, ...MINE }))
        assert.deepEqual(readdirSync(one.plugins), ['project-pm'])
        one.done()
      }
    })

    test('a work folder, or its old folder, that is a link is not followed and nothing is deleted through it', async () => {
      const one = fresh()
      try {
        const away = join(one.base, 'away')
        put(away, { ...OLD, 'new/files.json': NEW['files.json']! })
        const linked = join(one.plugins, '.project-pm-update-abc123')
        mkdirSync(linked)
        writeFileSync(join(linked, 'owner.json'), JSON.stringify({ pid: 0 }))
        symlinkSync(away, join(linked, 'old'), 'junction')
        const whole = join(one.plugins, '.project-pm-update-def456')
        symlinkSync(away, whole, 'junction')
        const before = [treeOf(away), treeOf(one.root)]
        await recoverUpdate(one.root)
        assert.deepEqual([treeOf(away), treeOf(one.root)], before)
        assert.ok(existsSync(join(linked, 'old', 'server.cjs')) && existsSync(join(whole, 'server.cjs')))
      } finally {
        one.done()
      }
    })

    test('what the version before 1.15.2 left half done is finished too, and a folder it kept is left alone', async () => {
      // 1.15.1, its file-by-file way: copies of ours in old/, the rest of the new version in new/, no plan and no owner.
      const one = fresh()
      try {
        const work = join(one.plugins, '.project-pm-update-abc123')
        put(join(work, 'old'), OLD)
        const { 'plugin.json': moved, ...rest } = NEW
        delete rest['turns/into.txt']
        rmSync(join(one.root, 'turns'))
        put(one.root, { 'plugin.json': moved!, 'turns/into.txt': NEW['turns/into.txt']! })
        put(join(work, 'new'), rest)
        await recoverUpdate(one.root)
        assert.deepEqual(treeOf(one.root), sorted({ ...NEW, ...MINE }))
        assert.deepEqual(readdirSync(one.plugins), ['project-pm'])
        // A folder it kept because something in it was written to: no new/ in it.
        put(join(work, 'old'), OLD)
        writeFileSync(join(one.root, 'server.cjs'), 'my own')
        await recoverUpdate(one.root)
        assert.equal(treeOf(one.root)['server.cjs'], 'my own')
        assert.deepEqual(treeOf(join(work, 'old')), sorted(OLD))
      } finally {
        one.done()
      }
    })

    // ── who is at work, and files held for a moment (T-279) ──

    const isWindows = process.platform === 'win32'
    /** Another program, running until `act` is through. */
    const withOther = async <T>(act: (pid: number) => Promise<T>) => {
      const other = spawn(process.execPath, ['-e', 'console.log(1);setInterval(()=>{},1e3)'], { stdio: ['ignore', 'pipe', 'inherit'] })
      const ended = new Promise(done => other.on('exit', done))
      await new Promise(done => other.stdout.once('data', done))
      try {
        return await act(other.pid!)
      } finally {
        other.kill('SIGKILL')
        await ended
      }
    }
    /** owner.json of a work folder, written at `at`; as 1.17.0 wrote it, without saying when, where `isOld`. */
    const ownedBy = (work: string, pid: number, at: number, isOld = false) => {
      const file = join(work, 'owner.json')
      writeFileSync(file, JSON.stringify(isOld ? { pid } : { pid, at }))
      if (isOld) utimesSync(file, at / 1000, at / 1000)
    }

    test('the number of the one that was killed is another program\'s now, or this one\'s: on Windows it is put right at once', async () => {
      // Before this program started; elsewhere than on Windows only its age counts, and this test may itself start minutes late.
      const at = (isWindows ? performance.timeOrigin : Date.now()) - 60_000
      await withOther(async other => {
        for (const pid of [other, process.pid]) {
          for (const isOld of [false, true]) {
            const one = halfDone()
            try {
              ownedBy(workOf(one.plugins), pid, at, isOld)
              const before = treeOf(one.plugins)
              const out = await recoverUpdate(one.root)
              const why = `${pid === other ? 'another' : 'this one'}, ${isOld ? '1.17.0' : 'now'}`
              assert.equal(out, isWindows ? undefined : 'busy', why)
              if (isWindows) isWhole(one.plugins, one.root, why)
              else assert.deepEqual(treeOf(one.plugins), before, why)
            } finally {
              one.done()
            }
          }
        }
      })
    })

    test('an owner that runs, or may run for all that can be seen, is left at work', async () => {
      await withOther(async other => {
        const refused = Object.assign(new Error('EPERM'), { code: 'EPERM' })
        // A whole second, as a file's time may be.
        const then = Math.floor(Date.now() / 1000) * 1000 - 60_000
        const cases: [string, number, number, boolean, (() => Promise<number | null>)?, boolean?][] = [
          ['it runs', other, Date.now(), false],
          ['it runs, 1.17.0', other, Date.now(), true],
          ['this one', process.pid, Date.now(), false],
          ['when it started cannot be had', other, Date.now() - 60_000, false, async () => null],
          // The system's own first process, which an ordinary account may not look at.
          ['no right to it', isWindows ? 4 : 1, Date.now() - 1000, false],
          ['no right to it, nor to when it started', other, Date.now() - 60_000, false, async () => null, true],
          // A file's time may be a little off: too close to tell.
          ['1.17.0, just before', other, then, true, async () => then + 2000],
        ]
        for (const [why, pid, at, isOld, startOf, isRefused] of cases) {
          const one = halfDone()
          try {
            ownedBy(workOf(one.plugins), pid, at, isOld)
            const before = treeOf(one.plugins)
            if (isRefused) mock.method(process, 'kill', () => { throw refused })
            const out = await recoverUpdate(one.root, startOf ? { startOf } : {}).finally(() => mock.restoreAll())
            assert.equal(out, 'busy', why)
            assert.deepEqual(treeOf(one.plugins), before, why)
          } finally {
            one.done()
          }
        }
      })
    })

    test('when a program started is asked of Windows\' own PowerShell, whatever SystemRoot names', { skip: !isWindows && 'asked on Windows only' }, async () => {
      const was = { SystemRoot: process.env.SystemRoot, windir: process.env.windir }
      const one = halfDone()
      try {
        ownedBy(workOf(one.plugins), process.ppid, Date.now())
        const before = treeOf(one.plugins)
        for (const bad of ['acme', '.\\acme', '\\acme', 'C:acme', '\\\\acme.test\\share\\Windows', '//acme.test/share/Windows', '\\\\?\\UNC\\acme.test\\share']) {
          const started: string[] = []
          mock.method(childProcess, 'execFile', ((file: string, _args: string[], _options: object, done: (err: Error | null, out: string) => void) => {
            started.push(file)
            done(new Error('not started'), '')
          }) as never)
          syncBuiltinESMExports()
          process.env.SystemRoot = process.env.windir = bad
          const out = await recoverUpdate(one.root).finally(() => {
            Object.assign(process.env, was)
            mock.restoreAll()
            syncBuiltinESMExports()
          })
          assert.deepEqual(started.map(file => file.toLowerCase()), ['c:\\windows\\system32\\windowspowershell\\v1.0\\powershell.exe'], bad)
          // Without an answer, it may be at work.
          assert.equal(out, 'busy', bad)
          assert.deepEqual(treeOf(one.plugins), before, bad)
        }
      } finally {
        one.done()
      }
    })

    test('one that ends while it is asked when it started is at work no more', { skip: !isWindows && 'asked on Windows only' }, async () => {
      await withOther(async other => {
        const one = halfDone()
        try {
          ownedBy(workOf(one.plugins), other, Date.now())
          const startOf = async (pid: number) => {
            process.kill(pid, 'SIGKILL')
            for (let isThere = true; isThere; ) {
              await new Promise(done => setTimeout(done, 20))
              try {
                process.kill(pid, 0)
              } catch {
                isThere = false
              }
            }

            return null
          }
          assert.equal(await recoverUpdate(one.root, { startOf }), undefined)
          isWhole(one.plugins, one.root, 'ended meanwhile')
        } finally {
          one.done()
        }
      })
    })

    test('who is at work cannot be read: nothing is touched, and it is said as far as it is known', async () => {
      for (const code of ['EBUSY', 'EPERM', 'EACCES']) {
        const [half, whole] = [halfDone(), fresh()]
        try {
          put(join(whole.plugins, '.project-pm-update-abc123'), { 'owner.json': '{"pid":0}', 'new/server.cjs': 's15' })
          for (const [one, wanted] of [[half, { held: true }], [whole, 'busy']] as const) {
            const before = treeOf(one.plugins)
            // Elsewhere only EPERM is taken for somebody else's, as before.
            const said = one === half || isWindows || code === 'EPERM' ? wanted : undefined
            assert.deepEqual(await held(join(workOf(one.plugins), 'owner.json'), code, () => recoverUpdate(one.root)), said, code)
            assert.deepEqual(treeOf(one.plugins), before, code)
          }
        } finally {
          half.done()
          whole.done()
        }
      }
    })

    test('when a program started is asked for only where an update was left and its number is in use', async () => {
      const one = fresh()
      try {
        let asked = 0
        const startOf = async () => {
          asked++

          return null
        }
        assert.equal(await recoverUpdate(one.root, { startOf }), undefined)
        put(join(one.plugins, '.project-pm-update-abc123'), { 'owner.json': '{"pid":0}' })
        assert.equal(await recoverUpdate(one.root, { startOf }), undefined)
        assert.equal(asked, 0)
        isWhole(one.plugins, one.root, 'cleared')
      } finally {
        one.done()
      }
    })

    type Op = 'readFile' | 'copyFile' | 'rm' | 'readdir' | 'rmdir' | 'mkdir' | 'unlink' | 'chmod'
    /** While `act` runs, the `nth` call of `op` (and the `more` after it) is refused; true when there was one. */
    const refused = async (op: Op, nth: number, code: string, act: () => Promise<unknown>, more = 0) => {
      const real = fsp[op] as (...all: unknown[]) => Promise<unknown>
      let n = 0
      mock.method(fsp, op, (async (...all: unknown[]) => {
        if (++n >= nth && n <= nth + more) throw Object.assign(new Error(code), { code })

        return real(...all)
      }) as never)
      syncBuiltinESMExports()
      try {
        await act()
      } finally {
        mock.restoreAll()
        syncBuiltinESMExports()
      }

      return n >= nth
    }

    test('any one step refused for a moment: nothing of the person\'s is lost, and on Windows it is all done at once', async () => {
      const notNew = refusing((from, to) => from.includes('new') && to.endsWith('server.cjs'))
      for (const [way, rename] of [['finished', renameOver], ['undone', notNew]] as const) {
        for (const op of ['readFile', 'copyFile', 'rm', 'readdir', 'rmdir', 'unlink', 'mkdir'] as const) {
          // The first look at the plugins' folder is not one at a file.
          for (let nth = op === 'readdir' ? 2 : 1; ; nth++) {
            const one = halfDone()
            const why = `${way}: ${op} ${nth}`
            try {
              // Theirs: a changed file in the folder, and one that only old/ holds (1.15.1 moved the whole folder there).
              writeFileSync(join(one.root, 'skills/a/SKILL.md'), 'my own')
              put(join(workOf(one.plugins), 'old'), { 'notes/mine.md': 'of before' })
              let out: unknown
              const wasRefused = await refused(op, nth, nth % 2 ? 'EBUSY' : 'EPERM', async () => (out = await recoverUpdate(one.root, { rename })))
              const all = Object.values(treeOf(one.plugins))
              for (const text of ['my own', 'of before']) assert.ok(all.includes(text), `${why}: ${text} is gone`)
              if (!isWindows) await recoverUpdate(one.root)
              const { 'skills/a/SKILL.md.yours': changed, 'notes/mine.md': kept, ...now } = treeOf(one.root)
              assert.deepEqual([changed, kept], ['my own', 'of before'], `${why}, said ${JSON.stringify(out)}`)
              assert.deepEqual(now, sorted({ ...(now['server.cjs'] === 's15' ? NEW : OLD), ...MINE }), `${why}, said ${JSON.stringify(out)}`)
              assert.deepEqual(readdirSync(one.plugins), ['project-pm'], `${why}, said ${JSON.stringify(out)}`)
              if (!wasRefused) break
            } finally {
              one.done()
            }
          }
        }
      }
    })

    test('a folder that cannot be listed for now is not an empty one: what old/ holds of the person stays', async () => {
      // From the second look at it on: the first finds no link in there.
      for (let nth = 2; ; nth++) {
        const one = halfDone()
        try {
          put(join(workOf(one.plugins), 'old'), { 'notes/mine.md': 'of before' })
          const wasRefused = await refused('readdir', nth, 'EPERM', () => recoverUpdate(one.root, { heldWait: 0 }), Infinity)
          assert.ok(Object.values(treeOf(one.plugins)).includes('of before'), `look ${nth}: it is gone`)
          await recoverUpdate(one.root)
          assert.equal(treeOf(one.root)['notes/mine.md'], 'of before', `look ${nth}`)
          assert.deepEqual(readdirSync(one.plugins), ['project-pm'], `look ${nth}`)
          if (!wasRefused) break
        } finally {
          one.done()
        }
      }
    })

    test('a file another program really holds shut for a moment: it is waited for', { skip: !isWindows && 'only Windows keeps a reader out' }, async () => {
      for (const name of ['owner.json', 'plan.json', 'new/server.cjs', 'old/server.cjs', '../project-pm/server.cjs']) {
        const one = halfDone()
        try {
          const file = join(workOf(one.plugins), name)
          const holder = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `$f = [IO.File]::Open('${file}', 'Open', 'Read', 'None'); 'there'; Start-Sleep -Milliseconds 400; $f.Close()`], { stdio: ['ignore', 'pipe', 'inherit'] })
          const ended = new Promise(done => holder.on('exit', done))
          await new Promise(done => holder.stdout.once('data', done))
          const out = await recoverUpdate(one.root)
          await ended
          assert.equal(out, undefined, name)
          isWhole(one.plugins, one.root, name)
        } finally {
          one.done()
        }
      }
    })
  })
}
