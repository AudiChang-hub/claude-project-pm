import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import type { open as openFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

import { isSameId } from '../../hooks/qa'
import { isHandedOff } from '../../hooks/sessions'
import { main } from '../src/cli'
import { serve } from '../src/http'
import { ct } from '../src/messages'
import type { ProjectRef } from '../src/project'
import { resolveProject } from '../src/project'
import { changeActor, fillClosedAt, loadActor, loadProject, mergeLegacy, paths, withLock, writeAtomic } from '../src/store'
import { boardTool, ledgerTool, pmTool, reportTool } from '../src/tools'
import type { CoreItem, CoreProject } from '../src/types'
import type { World } from './helpers'
import { LANGS, patchFs, quickClock, world } from './helpers'

const item = (id: number, extra: Partial<CoreItem> = {}): CoreItem => ({ id, text: `Item ${id}`, owner: null, status: 'open', note: '', createdAt: 1, updatedAt: 1, ...extra })
const project = (ledger: CoreItem[], extra: Partial<CoreProject> = {}): CoreProject => ({ key: 'k', name: 'acme-shop', path: '/acme-shop', pmId: null, isDismissed: false, ledger, nextId: ledger.length + 1, ...extra })

describe('E1: the core and the desktop mod share a project', () => {
  test('the later copy of an item stands; the mod\'s copy gets the fields it does not know back', () => {
    const ours = item(1, { updatedAt: 10, uid: 'u1', createdBy: { actor: 'claude-code:pm1' }, commits: ['abc'], rev: 3, qa: { result: 'pass', by: 'agent:q', at: 5, note: '', byPerson: 'acme-dev' } })
    const theirs = item(1, { updatedAt: 20, text: 'Renamed in the desktop app', qa: { result: 'pass', by: 'agent:q', at: 5, note: '' } })
    const merged = mergeLegacy(project([ours]), project([theirs]), true)
    const [one] = merged.ledger
    assert.equal(one!.text, 'Renamed in the desktop app')
    assert.equal(one!.uid, 'u1')
    assert.deepEqual(one!.commits, ['abc'])
    assert.equal(one!.qa!.byPerson, 'acme-dev')
    assert.equal(one!.rev, 4)
    assert.deepEqual(one!.updatedBy, { actor: 'desktop-mod' })
  })

  test('a newer verdict from the mod does not take the old verdict\'s new fields', () => {
    const ours = item(1, { updatedAt: 10, qa: { result: 'pass', by: 'agent:q', at: 5, note: '', byPerson: 'acme-dev' } })
    const theirs = item(1, { updatedAt: 20, qa: { result: 'fail', by: 'agent:r', at: 15, note: 'broken' } })
    const [one] = mergeLegacy(project([ours]), project([theirs]), true).ledger
    assert.equal(one!.qa!.byPerson, undefined)
    assert.equal(one!.qa!.result, 'fail')
  })

  test('items only the mod has are added; the next id clears both', () => {
    const merged = mergeLegacy(project([item(1), item(2)], { nextId: 3 }), project([item(1), item(3)], { nextId: 4 }), false)
    assert.deepEqual(merged.ledger.map(i => i.id), [1, 2, 3])
    assert.equal(merged.nextId, 4)
  })

  test('the PM follows the file written last', () => {
    assert.equal(mergeLegacy(project([], { pmId: 'a' }), project([], { pmId: 'local_b' }), true).pmId, 'local_b')
    assert.equal(mergeLegacy(project([], { pmId: 'a' }), project([], { pmId: 'local_b' }), false).pmId, 'a')
  })
})

describe('E1 on disk', () => {
  let w: World
  beforeEach(() => {
    w = world('en', { legacy: true })
  })
  afterEach(() => w.done())

  test('a project only the mod has is read, and the core writes it back in the format the mod reads', async () => {
    const ref = (await resolveProject(w.repo))!
    const old = { key: ref.key, name: ref.name, path: ref.path, pmId: 'local_pm', isDismissed: false, nextId: 2, ledger: [{ id: 1, text: 'From the desktop', owner: 'local_dev', status: 'open', note: '', createdAt: 1, updatedAt: 1 }] }
    writeFileSync(paths(w.env).legacyProject(ref), JSON.stringify(old))
    const listed = await ledgerTool(w.ctx(), { action: 'list' })
    assert.ok(listed.text.includes('From the desktop'), listed.text)
    await ledgerTool(w.ctx(), { action: 'add', text: 'From the CLI' })
    const back = JSON.parse(readFileSync(paths(w.env).legacyProject(ref), 'utf8'))
    assert.equal(back.pmId, 'local_pm')
    assert.equal(back.nextId, 3)
    assert.deepEqual(back.ledger[0], old.ledger[0])
    assert.equal(back.ledger[1].text, 'From the CLI')
    for (const key of ['key', 'name', 'path', 'pmId', 'isDismissed', 'ledger', 'nextId']) assert.ok(key in back, key)
  })

  test('an item the mod changed after the core is read as the mod left it', async () => {
    const ref = (await resolveProject(w.repo))!
    await ledgerTool(w.ctx(), { action: 'add', text: 'Coupon field' })
    const legacy = JSON.parse(readFileSync(paths(w.env).legacyProject(ref), 'utf8'))
    // The mod (v0.9) writes its own copy of the item: without the fields it does not know.
    const { uid, createdBy, updatedBy, rev, ...plain } = legacy.ledger[0]
    void createdBy, void updatedBy, void rev
    legacy.ledger[0] = { ...plain, status: 'dropped', updatedAt: plain.updatedAt + 1000 }
    await new Promise(resolve => setTimeout(resolve, 20))
    writeFileSync(paths(w.env).legacyProject(ref), JSON.stringify(legacy))
    const [one] = (await loadProject(ref, w.env)).ledger
    assert.equal(one!.status, 'dropped')
    assert.equal(one!.uid, uid)
  })

  test('without the mod installed, nothing is written to its folder', async () => {
    const plain = world('en')
    try {
      await ledgerTool(plain.ctx(), { action: 'add', text: 'Coupon field' })
      const ref = (await resolveProject(plain.repo))!
      assert.throws(() => readFileSync(paths(plain.env).legacyProject(ref)))
    } finally {
      plain.done()
    }
  })
})

describe('many processes writing one project', () => {
  let w: World
  beforeEach(() => {
    w = world('en')
  })
  afterEach(() => w.done())

  test('10 processes adding 100 items each lose none', { timeout: 240_000 }, async () => {
    const writer = join(fileURLToPath(new URL('.', import.meta.url)), 'fixtures', 'writer.ts')
    const run = promisify(execFile)
    await Promise.all(Array.from({ length: 10 }, (_, n) => run(process.execPath, ['--import', 'tsx', writer, w.repo, String(n), '100'], { env: w.env, cwd: fileURLToPath(new URL('..', import.meta.url)) })))
    const ref = (await resolveProject(w.repo))!
    const done = await loadProject(ref, w.env)
    assert.equal(done.ledger.length, 1000)
    assert.equal(new Set(done.ledger.map(i => i.id)).size, 1000)
    assert.equal(done.nextId, 1001)
    assert.equal(done.revision, 1000)
  })
})

describe('a lock one process takes again and again (T-130)', () => {
  let w: World
  let file: string
  beforeEach(() => {
    w = world('en')
    file = join(w.root, 'acme.json')
  })
  afterEach(() => w.done())

  /** Takes the lock `times` times in a row, `holdMs` each, on a clock that a wait moves on at once: how long it was free before each. */
  const freeBetween = async (times: number, holdMs: number) => {
    const clock = quickClock()
    const free: number[] = []
    let freedAt = clock.now()
    try {
      for (let n = 0; n < times; n++) {
        await withLock(file, async () => {
          free.push(clock.now() - freedAt)
          await new Promise(resolve => setTimeout(resolve, holdMs))
          freedAt = clock.now()
        })
      }
    } finally {
      clock.restore()
    }

    return free
  }

  // A waiter pauses for up to 44 ms between two tries: only a lock left free for longer is sure to be found free.
  for (const holdMs of [5, 30, 400]) {
    test(`is left to those that wait for it after 50 ms at most, for longer than they pause between two tries (held ${holdMs} ms each time)`, async () => {
      const free = await freeBetween(100, holdMs)
      const turn = Math.ceil(50 / holdMs)
      for (let n = 1; n + turn <= free.length; n++) assert.ok(free.slice(n, n + turn).some(ms => ms > 44), `taken ${turn + 1} times in a row from take ${n}: ${free.slice(n, n + turn)}`)
    })
  }

  test('a few short writes in a row wait for nothing', async () => {
    assert.deepEqual(await freeBetween(5, 10), [0, 0, 0, 0, 0])
  })

  test('a clock set back meanwhile makes no write wait for longer', async () => {
    await freeBetween(1, 60)
    const now = Date.now
    Date.now = () => now() - 3_600_000
    try {
      const from = performance.now()
      await withLock(file, async () => {})
      assert.ok(performance.now() - from < 5_000)
    } finally {
      Date.now = now
    }
  })
})

for (const lang of LANGS) {
  describe(`formerOwners, as v0.9.1's mod keeps them, in the core too (${lang})`, () => {
    let w: World
    let ref: ProjectRef
    beforeEach(async () => {
      w = world(lang, { legacy: true })
      ref = (await resolveProject(w.repo))!
    })
    afterEach(() => w.done())

    const coreFile = () => JSON.parse(readFileSync(paths(w.env).project(ref), 'utf8')) as CoreProject
    const modFile = () => JSON.parse(readFileSync(paths(w.env).legacyProject(ref), 'utf8')) as CoreProject
    const both = () => [coreFile().ledger[0]!, modFile().ledger[0]!]
    /** The core writes, on its clock, after whatever the mod wrote. */
    const core = async (input: Record<string, unknown>) => {
      w.advance(10_000)
      const out = await ledgerTool(w.ctx(), { action: 'update', id: 1, ...input })
      assert.ok(!('error' in out.structured), out.text)
    }
    /**
     * The desktop mod (v0.9.1) changes the item in its own file, later than the core: its ledger update, line for line
     * (hooks/actions.ts, ledger 'update'), with `extra` for fields of a mod newer than this core.
     */
    const mod = async (change: { owner?: string | null; note?: string }, extra: Record<string, unknown> = {}) => {
      await new Promise(resolve => setTimeout(resolve, 30))
      const file = modFile()
      const item = file.ledger[0]!
      const owner = change.owner === undefined ? item.owner : change.owner
      const changed: CoreItem & Record<string, unknown> = { ...item, owner, note: change.note ?? item.note, updatedAt: item.updatedAt + 1_000, ...extra }
      if (item.owner && !isSameId(item.owner, owner)) changed.formerOwners = [...(item.formerOwners ?? []).filter(o => !isSameId(o, item.owner!)), item.owner.trim()]
      file.ledger = file.ledger.map(i => (i.id === 1 ? changed : i))
      writeFileSync(paths(w.env).legacyProject(ref), JSON.stringify(file, null, 2))
    }

    test('a core write keeps the formerOwners the mod wrote, and any field the core does not know', async () => {
      await ledgerTool(w.ctx(), { action: 'add', text: 'Add the Acme coupon field', owner: 'local_acme_a' })
      await mod({ owner: 'local_acme_b' }, { acmeLater: { kept: true } })
      await core({ note: 'ACME10 takes 10% off' })
      for (const one of both() as (CoreItem & { acmeLater?: unknown })[]) {
        assert.equal(one.note, 'ACME10 takes 10% off')
        assert.deepEqual(one.formerOwners, ['local_acme_a'])
        assert.deepEqual(one.acmeLater, { kept: true })
      }
    })

    test('the core records the owner an item leaves, as the mod does: once each, and only when it really changes', async () => {
      await ledgerTool(w.ctx(), { action: 'add', text: 'Add the Acme coupon field', owner: 'claude-code:acme-a' })
      // The same owner, spaced and cased otherwise, is no change.
      await core({ owner: ' Claude-Code:ACME-A ' })
      assert.equal(coreFile().ledger[0]!.formerOwners, undefined)
      await core({ note: 'no owner given: no change' })
      assert.equal(coreFile().ledger[0]!.formerOwners, undefined)
      await core({ owner: 'claude-code:acme-b' })
      assert.deepEqual(coreFile().ledger[0]!.formerOwners, ['Claude-Code:ACME-A'])
      // A → B → A → B: each owner once, the latest to leave last.
      await core({ owner: 'claude-code:acme-a' })
      await core({ owner: 'claude-code:acme-b' })
      for (const one of both()) assert.deepEqual(one.formerOwners, ['claude-code:acme-b', 'claude-code:acme-a'])
      // Left with no owner: the one it leaves is kept; from no owner, nothing is.
      await core({ owner: '' })
      await core({ owner: 'claude-code:acme-c' })
      for (const one of both()) assert.deepEqual(one.formerOwners, ['claude-code:acme-a', 'claude-code:acme-b'])
    })

    test('the mod and the core taking turns on one item lose nothing', async () => {
      await ledgerTool(w.ctx(), { action: 'add', text: 'Add the Acme coupon field', owner: 'local_acme_a' })
      await mod({ owner: 'local_acme_b' }, { acmeLater: 1 })
      await core({ owner: 'claude-code:acme-c' })
      await mod({ note: 'Acme review on Friday' })
      await core({ criteria: 'ACME10 takes 10% off' })
      await mod({ owner: 'local_acme_a' })
      await core({ owner: 'local_acme_b' })
      const loaded = (await loadProject(ref, w.env)).ledger[0]! as CoreItem & { acmeLater?: unknown }
      for (const one of [...both(), loaded] as (CoreItem & { acmeLater?: unknown })[]) {
        assert.equal(one.owner, 'local_acme_b')
        // A → B (mod), B → C (core), C → A (mod), A → B (core): each once, the latest to leave last.
        assert.deepEqual(one.formerOwners, ['local_acme_b', 'claude-code:acme-c', 'local_acme_a'])
        assert.equal(one.note, 'Acme review on Friday')
        assert.equal(one.criteria, 'ACME10 takes 10% off')
        assert.equal(one.acmeLater, 1)
        assert.ok(one.uid)
      }
      // The shared board (hooks/sessions isHandedOff) reads it: C handed it over; B, its owner again, still holds it.
      const ledger = [loaded]
      assert.equal(isHandedOff('claude-code:acme-c', ledger), true)
      assert.equal(isHandedOff('local_acme_b', ledger), false)
    })
  })
}

describe('E2: the v1.1 mod and the core take turns on one project', () => {
  let w: World
  let ref: ProjectRef
  beforeEach(async () => {
    w = world('en', { legacy: true })
    ref = (await resolveProject(w.repo))!
  })
  afterEach(() => w.done())

  const read = (file: string) => (existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as CoreProject) : null)
  /**
   * The v1.1 mod (hooks/actions.ts): reads both copies merged as the core does (hooks/core.ts mergedProject, which is
   * mergeLegacy), changes what the mod changes, and writes its own copy whole (it never writes the core's: E2).
   */
  const mod = async (id: number, change: Partial<CoreItem>) => {
    await new Promise(resolve => setTimeout(resolve, 20))
    const legacyFile = paths(w.env).legacyProject(ref)
    const coreFile = paths(w.env).project(ref)
    const legacy = read(legacyFile)
    const core = read(coreFile)
    const isLegacyNewer = !!legacy && !!core && statSync(legacyFile).mtimeMs > statSync(coreFile).mtimeMs
    const both = core && legacy ? mergeLegacy(core, legacy, isLegacyNewer) : (core ?? legacy)!
    w.advance(1_000)
    const now = w.ctx().now()
    both.ledger = both.ledger.map(i => (i.id === id ? { ...i, ...change, updatedAt: now } : i))
    writeFileSync(legacyFile, JSON.stringify(both, null, 2))
  }
  test('20 turns each way lose no field, and the mod\'s copy alone still reads as v1.0 reads it', async () => {
    for (const text of ['Acme coupon field', 'Acme tax rounding']) await ledgerTool(w.ctx('local_pm'), { action: 'add', text, owner: 'local_dev', criteria: 'Acme tests pass' })
    const sha = w.commit('coupon.txt', 'ACME10\n', 'Add the coupon field')
    for (let turn = 0; turn < 20; turn++) {
      const id = (turn % 2) + 1
      await mod(id, { note: `Acme note ${turn}` })
      w.advance(10_000)
      const out = await ledgerTool(w.ctx('local_pm'), { action: 'update', id, commit: sha, ...(turn === 10 ? { qa: 'pass', qa_by: 'local_qa', qa_note: 'Acme checks pass' } : {}) })
      assert.ok(!('error' in out.structured), out.text)
    }
    const core = read(paths(w.env).project(ref))!
    const legacy = read(paths(w.env).legacyProject(ref))!
    for (const copy of [core, legacy, await loadProject(ref, w.env)]) {
      assert.equal(copy.ledger.length, 2)
      for (const one of copy.ledger) {
        // The core's fields…
        assert.ok(one.uid)
        assert.equal(one.createdBy?.actor, 'local_pm')
        assert.ok((one.rev ?? 0) >= 11, String(one.rev))
        assert.deepEqual(one.commits, [sha])
        // …and the mod's, the last of each kept.
        assert.equal(one.owner, 'local_dev')
        assert.equal(one.criteria, 'Acme tests pass')
        assert.equal(one.note, `Acme note ${one.id === 1 ? 18 : 19}`)
      }
      assert.equal(copy.ledger.find(i => i.id === 1)!.qa?.result, 'pass')
    }
    // Back to v1.0 (the core removed): its folder alone holds every item with every field v1.0 reads.
    for (const one of legacy.ledger) for (const field of ['id', 'text', 'owner', 'status', 'note', 'createdAt', 'updatedAt', 'criteria']) assert.ok(field in one, field)
  })
})

describe('E1 merge: no field is lost, whichever copy stands', () => {
  test('the mod\'s copy stands: every field the mod does not know comes back from the core\'s, and formerOwners from both', () => {
    const ours = { ...item(1, { updatedAt: 10, uid: 'u1', formerOwners: ['local_acme_a'] }), acmeCoreLater: 'x' } as CoreItem
    const theirs = item(1, { updatedAt: 20, owner: 'local_acme_c', formerOwners: ['local_acme_b'] })
    const [one] = mergeLegacy(project([ours]), project([theirs]), true).ledger as (CoreItem & { acmeCoreLater?: string })[]
    assert.equal(one!.owner, 'local_acme_c')
    assert.equal(one!.acmeCoreLater, 'x')
    assert.deepEqual(one!.formerOwners, ['local_acme_b', 'local_acme_a'])
  })

  test('the core\'s copy stands: a field only a newer mod knows, and its formerOwners, are kept', () => {
    const ours = item(1, { updatedAt: 20, owner: 'local_acme_c', formerOwners: ['local_acme_a'] })
    const theirs = { ...item(1, { updatedAt: 10, formerOwners: ['local_acme_b'] }), acmeModLater: 2 } as CoreItem
    const [one] = mergeLegacy(project([ours]), project([theirs]), false).ledger as (CoreItem & { acmeModLater?: number })[]
    assert.equal(one!.owner, 'local_acme_c')
    assert.equal(one!.acmeModLater, 2)
    assert.deepEqual(one!.formerOwners, ['local_acme_a', 'local_acme_b'])
  })

  test('what the core cleared on purpose is not brought back from the mod\'s older copy', () => {
    const ours = item(1, { updatedAt: 20 })
    const theirs = item(1, { updatedAt: 10, criteria: 'old', qa: { result: 'pass', by: 'agent:q', at: 5, note: '' } })
    const [one] = mergeLegacy(project([ours]), project([theirs]), false).ledger
    assert.equal(one!.criteria, undefined)
    assert.equal(one!.qa, undefined)
  })
})

describe('filling in when old work was closed changes nothing else (T-76)', () => {
  let w: World
  beforeEach(() => {
    w = world('en', { legacy: true })
  })
  afterEach(() => w.done())

  test('both copies keep their revision, no galaxy phase is added, and only the items filled in change', async () => {
    const ref = (await resolveProject(w.repo))!
    const ledger = [item(1, { status: 'done', updatedAt: 5000 }), item(2, { updatedAt: 6000 }), item(3, { status: 'dropped', updatedAt: 7000, closedAt: 6500 })]
    // As a core before v1.4.0 left the project: revision 7, no galaxy phase (cosmos), item 1 closed without closedAt.
    const older = { ...project(ledger, { key: ref.key, name: ref.name, path: ref.path }), schema: 2 as const, revision: 7 }
    const files = [paths(w.env).project(ref), paths(w.env).legacyProject(ref)]
    for (const file of files) {
      mkdirSync(dirname(file), { recursive: true })
      writeFileSync(file, `${JSON.stringify(older, null, 2)}\n`)
    }
    assert.equal(await fillClosedAt(ref, w.env, 9000), 1)
    const expected = { ...older, closedAtFilledAt: 9000, ledger: [{ ...ledger[0]!, closedAt: 5000 }, ledger[1]!, ledger[2]!] }
    for (const file of files) assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), expected, file)
  })
})

for (const lang of LANGS) {
  describe(`a project file a crash left unreadable (T-113, ${lang})`, () => {
    let w: World
    let ref: ProjectRef
    beforeEach(async () => {
      w = world(lang, { legacy: true })
      ref = (await resolveProject(w.repo))!
    })
    afterEach(() => w.done())
    const folder = () => dirname(paths(w.env).project(ref))
    const aside = () => readdirSync(folder()).filter(name => name.includes('.damaged-'))

    test('a file is flushed to the disk before it takes the old one\'s place', async () => {
      const done: string[] = []
      const restore = patchFs(fsp => {
        const { open, rename } = fsp as unknown as { open: (...args: unknown[]) => Promise<{ sync: () => Promise<void> }>; rename: (...args: unknown[]) => Promise<void> }
        Object.assign(fsp, {
          open: async (...args: unknown[]) => {
            const handle = await open(...args)
            const sync = handle.sync.bind(handle)
            handle.sync = async () => {
              done.push('flushed')
              await sync()
            }

            return handle
          },
          rename: async (...args: unknown[]) => {
            done.push('renamed')
            await rename(...args)
          },
        })
      })
      try {
        await writeAtomic(join(w.root, 'acme.json'), '{}')
      } finally {
        restore()
      }
      assert.deepEqual(done, ['flushed', 'renamed'])
      assert.equal(readFileSync(join(w.root, 'acme.json'), 'utf8'), '{}')
    })

    for (const [name, bytes] of [['empty', ''], ['full of zeros', '\0'.repeat(64)], ['cut off', '{ "ledger": [{ "id": 1,'], ['null', 'null']] as const) {
      test(`the core's copy ${name}: the mod's copy is used, the bad file is kept under another name, and the board says so`, async () => {
        await ledgerTool(w.ctx(), { action: 'add', text: 'Acme coupon field' })
        const file = paths(w.env).project(ref)
        writeFileSync(file, bytes)
        const listed = await ledgerTool(w.ctx(), { action: 'list' })
        assert.ok(listed.text.includes('Acme coupon field'), listed.text)
        // Reading moves nothing; the board already says it.
        assert.equal(readFileSync(file, 'utf8'), bytes)
        const early = (await boardTool(w.ctx(), {})).structured.attention as { text: string }[]
        assert.ok(early.some(a => a.text === ct('board.dataDamaged', { file, used: paths(w.env).legacyProject(ref), kept: ct('board.dataDamagedInPlace') })), JSON.stringify(early))
        const added = await ledgerTool(w.ctx(), { action: 'add', text: 'Acme order emails' })
        assert.ok(!added.isError, added.text)
        assert.deepEqual((JSON.parse(readFileSync(file, 'utf8')) as CoreProject).ledger.map(i => i.text), ['Acme coupon field', 'Acme order emails'])
        const [kept] = aside()
        assert.equal(aside().length, 1)
        assert.equal(readFileSync(join(folder(), kept!), 'utf8'), bytes)
        const later = (await boardTool(w.ctx(), {})).structured.attention as { text: string }[]
        assert.ok(later.some(a => a.text === ct('board.dataDamaged', { file, used: paths(w.env).legacyProject(ref), kept: ct('board.dataDamagedKept', { kept: join(folder(), kept!) }) })), JSON.stringify(later))
        // Damaged again: the first one kept stays too.
        writeFileSync(file, '{')
        await ledgerTool(w.ctx(), { action: 'add', text: 'Acme returns page' })
        assert.equal(aside().length, 2)
        assert.equal(readFileSync(join(folder(), kept!), 'utf8'), bytes)
      })
    }

    test(`neither copy can be read: every tool says so with what to do, and no file is touched`, async () => {
      await ledgerTool(w.ctx(), { action: 'add', text: 'Acme coupon field' })
      const files = [paths(w.env).project(ref), paths(w.env).legacyProject(ref)]
      for (const file of files) writeFileSync(file, '{ not json')
      for (const call of [ledgerTool(w.ctx(), { action: 'list' }), ledgerTool(w.ctx(), { action: 'add', text: 'x' }), boardTool(w.ctx(), {}), boardTool(w.ctx(), { scope: 'all' }), pmTool(w.ctx(), { action: 'claim' })]) {
        const out = await call
        for (const file of files) assert.ok(out.text.includes(file), out.text)
        assert.match(out.text, lang === 'en' ? /acme-shop.*What to do:.*backup.*rename/s : /acme-shop.*可以這樣做：.*備份.*改名/s)
      }
      for (const file of files) assert.equal(readFileSync(file, 'utf8'), '{ not json')
      assert.deepEqual(aside(), [])
    })

    for (const [name, bytes] of [['empty', ''], ['cut off', '{ "ledger": [{ "id": 1,']] as const) {
      test(`the mod's copy ${name} beside a sound one of the core's: kept under another name before it is written, and the board says so`, async () => {
        await ledgerTool(w.ctx(), { action: 'add', text: 'Acme coupon field' })
        const [file, used] = [paths(w.env).legacyProject(ref), paths(w.env).project(ref)]
        writeFileSync(file, bytes)
        const lines = async () => ((await boardTool(w.ctx(), {})).structured.attention as { text: string }[]).map(a => a.text)
        const early = await lines()
        assert.ok(early.some(line => line.includes(file) && line.includes(used) && line.includes(ct('board.dataDamagedInPlace'))), early.join('\n'))
        assert.equal(readFileSync(file, 'utf8'), bytes)
        const added = await ledgerTool(w.ctx(), { action: 'add', text: 'Acme order emails' })
        assert.ok(!added.isError, added.text)
        const kept = readdirSync(dirname(file)).filter(one => one.includes('.damaged-'))
        assert.equal(kept.length, 1)
        assert.match(kept[0]!, /\.json\.damaged-\d+-[0-9a-f]{6}$/)
        assert.equal(readFileSync(join(dirname(file), kept[0]!), 'utf8'), bytes)
        assert.deepEqual((JSON.parse(readFileSync(file, 'utf8')) as CoreProject).ledger.map(i => i.text), ['Acme coupon field', 'Acme order emails'])
        const later = await lines()
        assert.ok(later.some(line => line.includes(ct('board.dataDamagedKept', { kept: join(dirname(file), kept[0]!) }))), later.join('\n'))
        assert.deepEqual(aside(), [])
      })
    }

    test('a copy the mod is in the middle of writing is not taken for a damaged one', async () => {
      await ledgerTool(w.ctx(), { action: 'add', text: 'Acme coupon field' })
      const file = paths(w.env).legacyProject(ref)
      const whole = readFileSync(file, 'utf8')
      writeFileSync(file, whole.slice(0, 40))
      setTimeout(() => writeFileSync(file, whole), 100)
      const added = await ledgerTool(w.ctx(), { action: 'add', text: 'Acme order emails' })
      assert.ok(!added.isError, added.text)
      assert.deepEqual(readdirSync(dirname(file)).filter(one => one.includes('.damaged-')), [])
      const said = (await boardTool(w.ctx(), {})).text
      assert.ok(!said.includes(file), said)
    })

    test('a copy of the mod\'s that cannot be opened right now is left as it is, and one that alone holds the project stops the write', async () => {
      await ledgerTool(w.ctx(), { action: 'add', text: 'Acme coupon field' })
      const file = paths(w.env).legacyProject(ref)
      const before = readFileSync(file, 'utf8')
      const restore = patchFs(fsp => {
        const read = fsp.readFile as unknown as (...args: unknown[]) => Promise<unknown>
        Object.assign(fsp, { readFile: async (...args: unknown[]) => (args[0] === file ? Promise.reject(Object.assign(new Error('EBUSY: resource busy'), { code: 'EBUSY' })) : read(...args)) })
      })
      try {
        const added = await ledgerTool(w.ctx(), { action: 'add', text: 'Acme order emails' })
        assert.ok(!added.isError, added.text)
        assert.equal(readFileSync(file, 'utf8'), before)
        rmSync(paths(w.env).project(ref))
        const out = await ledgerTool(w.ctx(), { action: 'add', text: 'x' })
        assert.equal(out.isError, true)
        assert.match(out.text, lang === 'en' ? /cannot be opened right now \(EBUSY/ : /現在打不開.*EBUSY/)
      } finally {
        restore()
      }
      assert.equal(existsSync(paths(w.env).project(ref)), false)
      assert.equal(readFileSync(file, 'utf8'), before)
    })

    test(`only the mod has the project and its copy is damaged: said, never taken for an empty project and written over`, async () => {
      const file = paths(w.env).legacyProject(ref)
      writeFileSync(file, '{ "ledger": [')
      const out = await ledgerTool(w.ctx(), { action: 'add', text: 'Acme coupon field' })
      assert.equal(out.isError, true)
      assert.ok(out.text.includes(file), out.text)
      assert.equal(readFileSync(file, 'utf8'), '{ "ledger": [')
    })

    test('a file another program holds for a moment is not taken for a damaged one', async () => {
      await ledgerTool(w.ctx(), { action: 'add', text: 'Acme coupon field' })
      const file = paths(w.env).project(ref)
      const restore = patchFs(fsp => {
        const read = fsp.readFile as unknown as (...args: unknown[]) => Promise<unknown>
        Object.assign(fsp, { readFile: async (...args: unknown[]) => (args[0] === file ? Promise.reject(Object.assign(new Error('EBUSY: resource busy'), { code: 'EBUSY' })) : read(...args)) })
      })
      try {
        const out = await ledgerTool(w.ctx(), { action: 'add', text: 'x' })
        assert.equal(out.isError, true)
      } finally {
        restore()
      }
      assert.deepEqual(aside(), [])
      assert.equal((await loadProject(ref, w.env)).ledger.length, 1)
    })
  })
}

for (const lang of LANGS) {
  describe(`a session's own record a crash left unreadable (T-118, ${lang})`, () => {
    let w: World
    let file: string
    let id: string
    beforeEach(() => {
      w = world(lang)
      id = w.ctx().actor
      file = paths(w.env).actor(id)
      mkdirSync(dirname(file), { recursive: true })
    })
    afterEach(() => w.done())
    const aside = () => readdirSync(dirname(file)).filter(name => name.includes('.damaged-'))
    const report = (summary: string) => reportTool(w.ctx(), { status: 'done', summary })

    for (const [name, bytes] of [['empty', ''], ['cut off', '{ "id": "claude-code:dev1", "report": {'], ['no record', '[]']] as const) {
      test(`${name}: kept under another name before a new one is written, and the session goes on`, async () => {
        writeFileSync(file, bytes)
        const out = await report('Acme coupon field added')
        assert.ok(!out.isError, out.text)
        assert.equal(aside().length, 1)
        assert.match(aside()[0]!, /\.json\.damaged-\d+-[0-9a-f]{6}$/)
        assert.equal(readFileSync(join(dirname(file), aside()[0]!), 'utf8'), bytes)
        assert.equal((await loadActor(id, w.env))!.report!.summary, 'Acme coupon field added')
        // The next change finds a sound one: nothing more is put aside, and what is there is kept.
        await changeActor(id, old => ({ ...old!, title: 'Acme coupons' }), w.env)
        assert.equal(aside().length, 1)
        assert.equal((await loadActor(id, w.env))!.report!.summary, 'Acme coupon field added')
      })
    }

    test('one that cannot be opened right now is left as it is, and the answer says which file', async () => {
      await report('Acme coupon field added')
      const before = readFileSync(file, 'utf8')
      const restore = patchFs(fsp => {
        const read = fsp.readFile as unknown as (...args: unknown[]) => Promise<unknown>
        Object.assign(fsp, { readFile: async (...args: unknown[]) => (args[0] === file ? Promise.reject(Object.assign(new Error('EBUSY: resource busy'), { code: 'EBUSY' })) : read(...args)) })
      })
      try {
        const out = await report('Acme order emails')
        assert.equal(out.isError, true)
        assert.equal(out.text, ct('report.notKept', { why: ct('error.recordShut', { file, reason: 'EBUSY: resource busy' }) }))
        assert.match(out.text, lang === 'en' ? /^This report was not kept\./ : /^這次的回報沒有記下來。/)
      } finally {
        restore()
      }
      assert.equal(readFileSync(file, 'utf8'), before)
      assert.deepEqual(aside(), [])
      assert.ok(!(await report('Acme order emails')).isError)
    })
  })
}

describe('a lock left by a process that died (T-113)', () => {
  let w: World
  let file: string
  beforeEach(() => {
    w = world('en')
    file = join(w.root, 'acme.json')
  })
  afterEach(() => w.done())
  const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

  test('two waiters that both found it old do not both take it', { timeout: 30_000 }, async () => {
    const lock = `${file}.lock`
    writeFileSync(lock, '1\n')
    const old = Date.now() / 1000 - 60
    utimesSync(lock, old, old)
    // The second waiter hears how old the lock is only after the first has taken it.
    let asked = 0
    const restore = patchFs(fsp => {
      const stat = fsp.stat as unknown as (...args: unknown[]) => Promise<unknown>
      Object.assign(fsp, {
        stat: async (...args: unknown[]) => {
          const found = await stat(...args)
          if (args[0] === lock && ++asked === 2) await pause(300)

          return found
        },
      })
    })
    let inside = 0
    let most = 0
    const hold = () =>
      withLock(file, async () => {
        most = Math.max(most, ++inside)
        await pause(700)
        inside -= 1
      })
    try {
      await Promise.all([hold(), hold()])
    } finally {
      restore()
    }
    assert.equal(most, 1)
    assert.deepEqual(readdirSync(w.root).filter(name => name.includes('.lock')), [])
  })

  // Waited for on a clock that a wait moves on at once (T-118). `refuse` answers how the lock is refused at a time, or null.
  const take = async (refuse: (ms: number) => string | null, onWait: (ms: number) => void = () => {}) => {
    const from = Date.now()
    const clock = quickClock(now => onWait(now - from))
    const restore = patchFs(fsp => {
      const real = fsp.open as unknown as (...args: unknown[]) => Promise<unknown>
      Object.assign(fsp, {
        open: async (...args: unknown[]) => {
          const code = args[0] === `${file}.lock` ? refuse(clock.now() - from) : null

          return code ? Promise.reject(Object.assign(new Error(`${code}: refused`), { code })) : real(...args)
        },
      })
    })
    try {
      const got = await withLock(file, async () => 'taken').catch((err: Error) => err.message)

      return { got, ms: clock.now() - from }
    } finally {
      restore()
      clock.restore()
    }
  }

  for (const code of ['EPERM', 'EACCES']) {
    test(`a folder that refuses every lock (${code}) is given up after about two seconds (T-118)`, async () => {
      const { got, ms } = await take(() => code)
      assert.match(got, new RegExp(`${code}: refused`))
      assert.ok(ms > 2_000 && ms < 3_000, `${ms} ms`)
    })
  }

  test('a lock that is there is waited for and then taken, however it is refused (T-118)', async () => {
    for (const code of [null, 'EPERM', 'EACCES']) {
      writeFileSync(`${file}.lock`, 'another holder\n')
      const { got, ms } = await take(
        now => (now < 8_000 ? code : null),
        now => now >= 8_000 && rmSync(`${file}.lock`, { force: true }),
      )
      assert.equal(got, 'taken', String(code))
      assert.ok(ms >= 8_000 && ms < 9_000, `${ms} ms`)
    }
  })

  test('a lock refused for a moment, as while it is being deleted, is waited for and then taken; each time it is seen again the count starts afresh (T-118)', async () => {
    const moment = await take(now => (now < 1_500 ? 'EPERM' : null))
    assert.equal(moment.got, 'taken')
    assert.ok(moment.ms >= 1_500 && moment.ms < 2_000, `${moment.ms} ms`)
    // Held by one after another, each lock refused while it is deleted.
    const often = await take(now => (now >= 9_000 ? null : now % 1_800 < 200 ? 'EEXIST' : 'EPERM'))
    assert.equal(often.got, 'taken')
    assert.ok(often.ms >= 9_000 && often.ms < 10_000, `${often.ms} ms`)
  })

  // Windows refuses a lock whose deletion another program holds up, and may not say how old it is; its folder still names it.
  const lingering = (fsp: Record<string, (...args: never[]) => unknown>, isThere: () => boolean, code: string) => {
    const [stat, readdir] = [fsp.stat, fsp.readdir] as unknown as ((...args: unknown[]) => Promise<unknown>)[]
    Object.assign(fsp, {
      stat: async (...args: unknown[]) => (args[0] === `${file}.lock` && isThere() ? Promise.reject(Object.assign(new Error(`${code}: refused`), { code })) : stat!(...args)),
      readdir: async (...args: unknown[]) => [...((await readdir!(...args)) as string[]), ...(args[0] === w.root && isThere() ? ['acme.json.lock'] : [])],
    })
  }

  for (const code of ['EPERM', 'ENOENT']) {
    test(`a lock that takes 7 seconds to be deleted is waited for and then taken, also where nothing but its folder tells it is there (${code}, T-120)`, async () => {
      let isThere = true
      const restore = patchFs(fsp => lingering(fsp, () => isThere, code))
      try {
        const { got, ms } = await take(
          now => (now < 7_000 ? 'EPERM' : null),
          now => (isThere = now < 7_000),
        )
        assert.equal(got, 'taken')
        assert.ok(ms >= 7_000 && ms < 8_000, `${ms} ms`)
      } finally {
        restore()
      }
    })
  }

  test('a folder this account may neither write nor look into is still given up after about two seconds (T-120)', async () => {
    const restore = patchFs(fsp => {
      const refuse = (real: (...args: unknown[]) => Promise<unknown>, path: string) => async (...args: unknown[]) => (args[0] === path ? Promise.reject(Object.assign(new Error('EACCES: refused'), { code: 'EACCES' })) : real(...args))
      Object.assign(fsp, { stat: refuse(fsp.stat as never, `${file}.lock`), readdir: refuse(fsp.readdir as never, w.root) })
    })
    try {
      const { got, ms } = await take(() => 'EACCES')
      assert.match(got, /EACCES: refused/)
      assert.ok(ms > 2_000 && ms < 3_000, `${ms} ms`)
    } finally {
      restore()
    }
  })

  // A lock left by a program that died, `ageS` old, in a folder that lets nothing be moved while `refuse` says so.
  const left = async (ageS: number, refuse: (ms: number) => string | null, opened: string | null = null, onWait: (ms: number) => void = () => {}) => {
    writeFileSync(`${file}.lock`, 'left behind\n')
    utimesSync(`${file}.lock`, new Date(Date.now() - ageS * 1000), new Date(Date.now() - ageS * 1000))
    let now = 0
    const restore = patchFs(fsp => {
      const real = fsp.rename as unknown as (...args: unknown[]) => Promise<unknown>
      Object.assign(fsp, {
        rename: async (...args: unknown[]) => {
          const code = args[0] === `${file}.lock` ? refuse(now) : null

          return code ? Promise.reject(Object.assign(new Error(`${code}: refused, rename`), { code })) : real(...args)
        },
      })
    })
    try {
      return await take(
        () => opened,
        ms => {
          now = ms
          onWait(ms)
        },
      )
    } finally {
      restore()
    }
  }

  for (const [code, opened] of [['EPERM', null], ['EACCES', null], ['EROFS', null], ['EPERM', 'EPERM'], ['EACCES', 'EACCES']] as const) {
    test(`a lock left in a folder that has become read-only is given up after about two seconds, and left there (${code}, the lock ${opened ? 'refused' : 'found'}, T-122)`, async () => {
      const { got, ms } = await left(60, () => code, opened)
      assert.match(got, new RegExp(`${code}: refused, rename`))
      assert.ok(ms > 2_000 && ms < 3_000, `${ms} ms`)
      assert.equal(readFileSync(`${file}.lock`, 'utf8'), 'left behind\n')
    })
  }

  test('a live lock in such a folder is waited for as before, and one refused for a moment, or open in another program, is still cleared (T-122)', async () => {
    const live = await left(1, () => 'EPERM', null, ms => ms >= 8_000 && rmSync(`${file}.lock`, { force: true }))
    assert.equal(live.got, 'taken')
    assert.ok(live.ms >= 8_000 && live.ms < 9_000, `${live.ms} ms`)
    const moment = await left(60, ms => (ms < 1_500 ? 'EPERM' : null))
    assert.equal(moment.got, 'taken')
    assert.ok(moment.ms >= 1_500 && moment.ms < 2_000, `${moment.ms} ms`)
    const open = await left(60, ms => (ms < 7_000 ? 'EBUSY' : null))
    assert.equal(open.got, 'taken')
    assert.ok(open.ms >= 7_000 && open.ms < 8_000, `${open.ms} ms`)
  })

  for (const step of ['writeFile', 'close'] as const) {
    test(`a full disk leaves no empty lock for the next ones to wait on (${step}, T-120)`, async () => {
      let isFull = true
      const restore = patchFs(fsp => {
        const real = fsp.open as unknown as (...args: unknown[]) => Promise<Record<string, (...args: unknown[]) => Promise<unknown>>>
        Object.assign(fsp, {
          open: async (...args: unknown[]) => {
            const handle = await real(...args)
            if (!isFull || args[0] !== `${file}.lock`) return handle
            const whole = handle[step]!.bind(handle)
            // The system closes a file also where closing it says that what it held could not be written.
            handle[step] = async () => {
              if (step === 'close') await whole()
              throw Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' })
            }

            return handle
          },
        })
      })
      const clock = quickClock()
      try {
        const from = clock.now()
        await assert.rejects(withLock(file, async () => 'taken'), /ENOSPC/)
        assert.deepEqual(readdirSync(w.root).filter(name => name.includes('.lock')), [])
        isFull = false
        assert.equal(await withLock(file, async () => 'taken'), 'taken')
        assert.ok(clock.now() - from < 100, `${clock.now() - from} ms`)
      } finally {
        clock.restore()
        restore()
      }
    })
  }

  type Handle = Record<string, (...args: unknown[]) => Promise<unknown>>
  const noSpace = () => Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' })

  for (const [step, written] of [['writeFile', ''], ['writeFile', '12'], ['close', '']] as const) {
    test(`a lock that could not be written leaves the one another has taken since (${step}${written && ', half written'}, T-120)`, async () => {
      const lock = `${file}.lock`
      let holders = 0
      let most = 0
      const others: Promise<unknown>[] = []
      let letGo = () => {}
      const held = new Promise<void>(resolve => (letGo = resolve))
      const hold = async (wait?: Promise<void>) => {
        most = Math.max(most, (holders += 1))
        await wait
        holders -= 1
      }
      let isFirst = true
      const restore = patchFs(fsp => {
        const real = fsp.open as unknown as (...args: unknown[]) => Promise<Handle>
        Object.assign(fsp, {
          open: async (...args: unknown[]) => {
            const handle = await real(...args)
            if (!isFirst || args[0] !== lock) return handle
            isFirst = false
            const whole = handle[step]!.bind(handle)
            const write = handle.writeFile!.bind(handle)
            handle[step] = async () => {
              if (step === 'close') await whole()
              else if (written) await write(written)
              // It took longer than a lock may stand: another clears it, and holds its own.
              const old = Date.now() / 1000 - 60
              utimesSync(lock, old, old)
              await new Promise<void>(resolve => others.push(withLock(file, () => (resolve(), hold(held)))))
              throw noSpace()
            }

            return handle
          },
        })
      })
      try {
        await assert.rejects(withLock(file, async () => hold()), /ENOSPC/)
        const now = existsSync(lock) ? readFileSync(lock, 'utf8') : null
        const next = withLock(file, () => hold())
        await new Promise(resolve => setTimeout(resolve, 200))
        letGo()
        await Promise.all([...others, next])
        assert.ok(now, 'the lock of the one that holds it is gone')
        assert.equal(most, 1)
        assert.deepEqual(readdirSync(w.root).filter(name => name.includes('.lock')), [])
      } finally {
        letGo()
        restore()
      }
    })
  }

  test('a lock that could not be written, taken by another just as it is put away, goes back to that one (T-120)', async () => {
    const lock = `${file}.lock`
    let isTaken = false
    const restore = patchFs(fsp => {
      const [open, rename, unlink] = [fsp.open, fsp.rename, fsp.unlink] as unknown as ((...args: unknown[]) => Promise<unknown>)[]
      const take = async () => {
        if (isTaken) return
        isTaken = true
        await rename!(lock, `${lock}.gone`)
        writeFileSync(lock, 'another holder\n')
      }
      Object.assign(fsp, {
        open: async (...args: unknown[]) => {
          const handle = (await open!(...args)) as Handle
          if (args[0] === lock) handle.writeFile = async () => Promise.reject(noSpace())

          return handle
        },
        rename: async (...args: unknown[]) => (args[0] === lock && (await take()), rename!(...args)),
        unlink: async (...args: unknown[]) => (args[0] === lock && (await take()), unlink!(...args)),
      })
    })
    try {
      await assert.rejects(withLock(file, async () => 'taken'), /ENOSPC/)
    } finally {
      restore()
    }
    assert.equal(isTaken, true)
    assert.equal(existsSync(lock) && readFileSync(lock, 'utf8'), 'another holder\n')
    assert.deepEqual(readdirSync(w.root).filter(name => name.includes('.lock')).sort(), ['acme.json.lock', 'acme.json.lock.gone'])
  })

  for (const [step, written] of [['writeFile', ''], ['writeFile', '12'], ['close', '']] as const) {
    test(`a lock that could not be written is known for one's own where the system has no birth time and gives the time of the last change (${step}${written && ', half written'}, T-120)`, async () => {
      const lock = `${file}.lock`
      const restore = patchFs(fsp => {
        const [open, stat, rename] = [fsp.open, fsp.stat, fsp.rename] as unknown as ((...args: unknown[]) => Promise<unknown>)[]
        // Each write and each rename changes it.
        let changes = 0n
        const noBirth = async (found: Promise<unknown>) => {
          const stats = (await found) as Record<string, unknown>
          if (typeof stats.birthtimeNs === 'bigint') stats.birthtimeNs = stats.ctimeNs = changes

          return stats
        }
        Object.assign(fsp, {
          open: async (...args: unknown[]) => {
            const handle = (await open!(...args)) as Handle
            if (args[0] !== lock) return handle
            const whole = { stat: handle.stat!.bind(handle), write: handle.writeFile!.bind(handle), close: handle.close!.bind(handle) }
            handle.stat = (...how) => noBirth(whole.stat(...how))
            handle.writeFile = async text => {
              if (step === 'close' || written) changes += 1n
              await whole.write(step === 'close' ? text : written)
              if (step === 'writeFile') throw noSpace()
            }
            if (step === 'close') handle.close = async () => whole.close().then(() => Promise.reject(noSpace()))

            return handle
          },
          stat: (...args: unknown[]) => noBirth(stat!(...args)),
          rename: async (...args: unknown[]) => {
            await rename!(...args)
            changes += 1n
          },
        })
      })
      try {
        await assert.rejects(withLock(file, async () => 'taken'), /ENOSPC/)
      } finally {
        restore()
      }
      assert.deepEqual(readdirSync(w.root).filter(name => name.includes('.lock')), [])
    })
  }

  test('a holder that finishes late leaves the lock another has taken since', async () => {
    const lock = `${file}.lock`
    await withLock(file, async () => {
      rmSync(lock)
      writeFileSync(lock, 'another holder\n')
    })
    assert.equal(readFileSync(lock, 'utf8'), 'another holder\n')
  })
})

describe('the data folder is closed to other accounts (T-113)', { skip: process.platform === 'win32' ? 'Windows has no modes: a folder there takes the access of the one it is in' : false }, () => {
  let w: World
  let umask: number
  beforeEach(() => {
    w = world('en')
    // The loosest a computer can be set to: what is closed here is closed by Project PM.
    umask = process.umask(0)
  })
  afterEach(() => {
    process.umask(umask)
    w.done()
  })
  /** Every file and folder under `root`, itself too, that the group or others may do anything with. */
  const open = (root: string): string[] => {
    const stat = lstatSync(root)
    const here = stat.mode & 0o077 ? [`${(stat.mode & 0o777).toString(8)} ${root}`] : []

    return stat.isDirectory() ? [...here, ...readdirSync(root).flatMap(name => open(join(root, name)))] : here
  }

  test('every file and folder made there is closed from the moment it is made', async () => {
    const made: string[] = []
    const restore = patchFs(fsp => {
      const real = fsp.open as unknown as typeof openFile
      fsp.open = async (path: string, flags: string, mode?: number) => {
        const handle = await real(path, flags, mode)
        if (flags === 'wx') made.push(`${((await handle.stat()).mode & 0o777).toString(8)}`)

        return handle
      }
    })
    try {
      await pmTool(w.ctx(), { action: 'claim' })
      await ledgerTool(w.ctx(), { action: 'add', text: 'Checkout page' })
      await reportTool(w.ctx('claude-code:dev1'), { status: 'done', summary: 'Checkout page is ready', detail: 'What was done to the checkout page.' })
      const served = await serve({ port: 0, env: w.env, ctx: { cwd: w.repo } })
      await served.close()
    } finally {
      restore()
    }
    assert.ok(made.length > 4)
    assert.deepEqual([...new Set(made)], ['600'])
    assert.ok(existsSync(join(w.env.PROJECT_PM_HOME!, 'reports')))
    assert.deepEqual(open(w.env.PROJECT_PM_HOME!), [])
  })

  test('a folder an earlier version left open is closed by the next command', async () => {
    await pmTool(w.ctx(), { action: 'claim' })
    const home = w.env.PROJECT_PM_HOME!
    for (const folder of [home, join(home, 'projects')]) chmodSync(folder, 0o755)
    const saved = process.env.PROJECT_PM_HOME
    process.env.PROJECT_PM_HOME = home
    try {
      await main(['board', '--json'])
    } finally {
      if (saved === undefined) delete process.env.PROJECT_PM_HOME
      else process.env.PROJECT_PM_HOME = saved
    }
    assert.deepEqual(open(home), [])
  })

  test('a file outside the data folder keeps the usual access', async () => {
    const file = join(w.repo, 'acme', 'notes.md')
    process.umask(0o022)
    await writeAtomic(file, 'Acme', { isPrivate: false })
    assert.deepEqual([statSync(file).mode & 0o777, statSync(join(file, '..')).mode & 0o777], [0o644, 0o755])
  })
})
