/**
 * What is the person's own stays (T-291): a server named project-pm that is not init's is neither taken out at uninstall
 * nor written over where it came after init looked; what cannot be read is not said to be either one. And Claude Code that
 * gives no answer ends an update, its way back included, within about half a minute, while one that is only slow does not.
 */
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, test } from 'node:test'

import { looksLikeGuidelines } from '../../hooks/guidelines'
import { namesGuidelines } from '../src/guidelinenames'
import type { Run } from '../src/host'
import type { InstallEnv } from '../src/install'
import { init, readLog, shCommand, uninstall, writeLog } from '../src/install'
import { ct } from '../src/messages'
import type { ProjectRef } from '../src/project'
import { resolveProject } from './helpers'
import { paths } from '../src/store'
import { update } from '../src/update'
import { VERSION } from '../src/version'
import type { World } from './helpers'
import { fakeClaude, git, hostWith, world } from './helpers'

const OLD = '0.1.0'
type Entry = Record<string, unknown>

describe('what is the person\'s stays, and no answer ends soon (T-291)', () => {
  let w: World
  let ref: ProjectRef
  let said: string[] = []
  const say = (text: string) => void said.push(text)
  const program = (version: string) => join(w.root, 'Acme Tools', `project-pm-${version}.exe`)
  const ie = (extra: Partial<InstallEnv> = {}): InstallEnv => ({ env: w.env, run: fakeClaude(w.home, hostWith()), home: w.home, self: [program(VERSION)], exe: null, now: Date.now(), ...extra })
  const claudeJson = () => join(w.home, '.claude.json')
  const entryNow = (): Entry | undefined => (JSON.parse(readFileSync(claudeJson(), 'utf8')) as { mcpServers?: Record<string, Entry> }).mcpServers?.['project-pm']
  const setEntry = (entry: Entry | null) => writeFileSync(claudeJson(), JSON.stringify(entry ? { mcpServers: { 'project-pm': entry } } : {}))
  const inLog = async () => (await readLog(w.env)).entries.map(e => e.kind)
  const setUp = async (self = [program(VERSION)]) => assert.deepEqual((await init(ref, ie({ self }), { yes: true, ci: false }, () => undefined)).failed, [])
  const setUpOlder = async () => {
    await setUp([program(OLD)])
    await writeLog(w.env, { ...(await readLog(w.env)), version: OLD })
  }
  const remove = async (extra: Partial<InstallEnv> = {}) => {
    said = []
    await uninstall(ref, ie(extra), { yes: true, hooksOnly: false }, say)
  }
  const press = (extra: Partial<InstallEnv> = {}) => init(ref, ie(extra), { yes: true, ci: false }, () => undefined)
  const THEIRS: Entry = { type: 'stdio', command: 'acme-wrapper', args: ['serve'], env: { ACME_KEY: 'mine' } }
  /** Claude Code with what it is asked, `mcp` left out, and `then` run after each answer. */
  const watched = (asked: string[], then: (what: string, nth: number) => void = () => undefined): Run => {
    const real = fakeClaude(w.home, hostWith())

    return async (argv, cwd, ...rest) => {
      const out = await real(argv, cwd, ...rest)
      if (argv[0] !== 'claude') return out
      const what = argv[1] === 'mcp' ? argv[2]! : argv[1]!
      asked.push(what)
      then(what, asked.filter(one => one === what).length)

      return out
    }
  }
  const quietNow = (only: (what: string) => boolean): Run => {
    const real = fakeClaude(w.home, hostWith())

    return async (argv, cwd, ms, onFail) => {
      if (argv[0] !== 'claude' || !only(argv[2] ?? argv[1]!)) return real(argv, cwd, ms, onFail)
      onFail?.('', null)

      return null
    }
  }

  beforeEach(async () => {
    w = world('en')
    ref = (await resolveProject(w.repo))!
  })
  afterEach(() => w.done())

  // ── Removing ──

  for (const [what, edit] of [
    ['another program', () => THEIRS],
    ['an argument more', (own: Entry) => ({ ...own, args: ['mcp', '--acme'] })],
    ['a variable more', (own: Entry) => ({ ...own, env: { ACME_KEY: 'mine' } })],
    ['a server on the web', () => ({ type: 'http', url: 'https://acme.example/mcp' })],
    ['the same name of program in a folder of theirs', () => ({ command: join(w.root, 'mine', `project-pm-${VERSION}.exe`), args: ['mcp'] })],
  ] as [string, (own: Entry) => Entry][]) {
    test(`uninstall leaves a project-pm server that is not the one init put in, and says so: ${what}`, async () => {
      await setUp()
      setEntry(edit(entryNow()!))
      const [before, asked] = [entryNow(), [] as string[]]
      await remove({ run: watched(asked) })
      assert.deepEqual(entryNow(), before)
      assert.ok(!asked.includes('remove'), asked.join(' '))
      assert.ok(said.join('\n').includes(ct('uninstall.mcpTheirs', { command: 'claude mcp remove --scope user project-pm' })), said.join('\n'))
      assert.ok(!said.join('\n').includes('ACME_KEY'))
      // As with the git alias: what init put in is gone, so nothing of it is left to undo.
      assert.deepEqual(await inLog(), [])
    })
  }

  test('what any version of ours wrote is ours still, and goes', async () => {
    const bin = (version: string) => join(paths(w.env).bin, `project-pm-${version}${process.platform === 'win32' ? '.exe' : ''}`)
    const node = (version: string) => ['C:\\Program Files\\nodejs\\node.exe', `C:\\Acme\\dist\\project-pm-${version}.cjs`]
    const npx = (version: string) => ['cmd', '/c', 'npx', '-y', `project-pm@${version}`]
    // [what the record says, what is there]: the same, and where an update could not be put back, another version.
    for (const [recordedAs, there] of [
      [npx('1.0.0'), npx('1.0.0')], [npx('1.0.0'), npx('1.2.0')], [node('1.7.2'), node('1.7.2')], [node('1.7.2'), node('1.9.0')], [npx('1.0.0'), [bin('1.10.0')]], [[program(OLD)], [program(VERSION)]],
    ] as [string[], string[]][]) {
      await setUp()
      const log = await readLog(w.env)
      await writeLog(w.env, { ...log, entries: log.entries.map(e => (e.kind === 'mcp' ? { ...e, command: [...recordedAs, 'mcp'] } : e)) })
      setEntry({ type: 'stdio', command: there[0], args: [...there.slice(1), 'mcp'], env: {} })
      await remove()
      assert.equal(entryNow(), undefined, there.join(' '))
      assert.deepEqual(await inLog(), [])
    }
    // The one of a settings folder in use again, which its hooks tell of (T-143).
    await setUp()
    const log = await readLog(w.env)
    const other = ['C:\\Acme Old\\project-pm.exe']
    await writeLog(w.env, { ...log, entries: log.entries.map(e => (e.kind === 'hooks' ? { ...e, command: shCommand(other) } : e)) })
    setEntry({ command: other[0], args: ['mcp'] })
    await remove()
    assert.equal(entryNow(), undefined)
  })

  test('what cannot be read at uninstall is neither ours nor gone: it is left, said, and tried again next time', async () => {
    for (const isShut of [false, true]) {
      await setUp()
      const text = readFileSync(claudeJson(), 'utf8')
      const broken = isShut ? '{ "mcpServers": {' : '{}\n'
      writeFileSync(claudeJson(), broken)
      const asked: string[] = []
      const silent = quietNow(what => what === 'get')
      await remove({ run: async (argv, ...rest) => (argv[0] === 'claude' && asked.push(argv[2] ?? argv[1]!), silent(argv, ...rest)) })
      assert.ok(!asked.includes('remove'), asked.join(' '))
      assert.equal(readFileSync(claudeJson(), 'utf8'), broken)
      assert.deepEqual(await inLog(), ['mcp'])
      assert.ok(said.join('\n').includes('no telling whether it is the one Project PM put in'), said.join('\n'))
      writeFileSync(claudeJson(), text)
      await remove()
      assert.equal(entryNow(), undefined)
      assert.deepEqual(await inLog(), [])
    }
  })

  // ── Looked at again before it is written ──

  test('a server that came after init looked is not written over: it is said, and init can be run again', async () => {
    const out = await press({ run: watched([], (what, nth) => what === 'get' && nth === 1 && setEntry(THEIRS)) })
    assert.ok(out.failed.length === 1 && out.failed[0]!.includes(ct('init.mcpMeanwhile')), out.failed.join('\n'))
    assert.deepEqual(entryNow(), THEIRS)
    assert.ok(!(await inLog()).includes('mcp'))
    assert.ok((await press()).notes.includes(ct('init.mcpTaken')))
  })

  test('an update nobody was asked about does not write over what was changed meanwhile, and puts the rest back', async () => {
    for (const mine of [THEIRS, null]) {
      await setUpOlder()
      // The first look lists; the second is made by the run that changes.
      const out = await update(ref, ie({ run: watched([], (what, nth) => what === 'get' && nth === 2 && setEntry(mine)) }))
      assert.equal(out.state, 'failed', JSON.stringify(out))
      assert.ok(out.lines[0]!.includes(ct('init.mcpMeanwhile')) && out.lines.at(-1) === ct('init.rolledBack'), out.lines.join('\n'))
      assert.deepEqual(entryNow(), mine ?? undefined)
      assert.ok(git(w.repo, 'config', 'alias.pm').includes(OLD))
      assert.equal((await update(ref, ie())).state, 'ask')
      assert.deepEqual((await press()).failed, [])
      assert.equal(entryNow()!.command, program(VERSION))
    }
  })

  test('what was changed while the list was on screen is not written over either', async () => {
    await setUpOlder()
    const same = ie()
    await init(ref, same, { yes: false, ci: false }, () => undefined)
    setEntry(THEIRS)
    const run = () => init(ref, same, { yes: true, ci: false }, () => undefined)
    assert.ok((await run()).failed[0]!.includes(ct('init.mcpMeanwhile')))
    assert.deepEqual(entryNow(), THEIRS)
    // Pressed again, it is what was listed: as any change of theirs, it is copied and replaced.
    assert.deepEqual((await run()).failed, [])
  })

  test('the way back of a failed update leaves what another program set meanwhile, and names it', async () => {
    await setUpOlder()
    const real = watched([], what => what === 'list' && setEntry(THEIRS))
    const out = await press({ run: async (argv, ...rest) => (argv[2] === 'list' ? (await real(argv, ...rest), '') : real(argv, ...rest)) })
    assert.deepEqual(entryNow(), THEIRS)
    assert.ok(out.failed.at(-1)!.includes(ct('init.mcpMeanwhile')) && !out.failed.includes(ct('init.rolledBack')), out.failed.join('\n'))
  })

  // ── The project's git alias, which goes the same way ──

  const MINE = '!acme-mine'
  const aliasNow = () => git(w.repo, 'config', '--local', '--default', '', '--get', 'alias.pm')
  const setAlias = (value: string | null) => (value === null ? git(w.repo, 'config', '--local', '--unset', 'alias.pm') : git(w.repo, 'config', '--local', 'alias.pm', value))
  const ofVersion = (version: string) => `!${shCommand([program(version)])}`
  /** git as it is, counted where it is asked for the alias, and `then` run after each answer. */
  const readingAlias = (then: (nth: number) => void = () => undefined) => {
    const real = fakeClaude(w.home, hostWith())
    const seen = { reads: 0, all: 0 }
    const run: Run = async (argv, cwd, ...rest) => {
      const out = await real(argv, cwd, ...rest)
      if (argv[0] === 'git') seen.all++
      if (argv[0] === 'git' && argv.includes('--get') && argv.includes('alias.pm')) then(++seen.reads)

      return out
    }

    return { run, seen }
  }

  test('an alias changed or taken out after any look of an update nobody watches is not written over: it stops, is put back, and can be run again', async () => {
    await setUpOlder()
    const { run, seen } = readingAlias()
    assert.equal((await update(ref, ie({ run }))).state, 'updated')
    // After the last look it is written at once.
    assert.ok(seen.reads >= 6, String(seen.reads))
    for (const mine of [MINE, null, ofVersion(VERSION), ofVersion('0.0.9')]) {
      for (let at = 1; at < seen.reads; at++) {
        setAlias(null)
        await remove()
        await setUpOlder()
        const out = await update(ref, ie({ run: readingAlias(nth => nth === at && setAlias(mine)).run }))
        const where = `${mine} after look ${at}: ${JSON.stringify(out)}`
        assert.equal(aliasNow(), mine ?? '', where)
        assert.ok(['ask', 'failed'].includes(out.state), where)
        if (out.state === 'failed') {
          assert.ok(out.lines[0]!.includes(ct('init.aliasMeanwhile')) && out.lines.at(-1) === ct('init.rolledBack'), where)
          assert.equal(entryNow()!.command, program(OLD), where)
        }
        assert.ok(!JSON.stringify(out).includes(MINE), where)
        // Asked first, as any change of theirs, and then it goes through.
        assert.deepEqual((await press()).failed, [], where)
        assert.equal(aliasNow(), ofVersion(VERSION), where)
      }
    }
  })

  test('an alias that came after the first look of a first install stays, is said, and is the person\'s the next time', async () => {
    const out = await press({ run: readingAlias(nth => nth === 1 && setAlias(MINE)).run })
    assert.ok(out.failed.length === 1 && out.failed[0]!.includes(ct('init.aliasMeanwhile')), out.failed.join('\n'))
    assert.equal(aliasNow(), MINE)
    assert.ok(!(await inLog()).includes('alias'))
    const again = await press()
    assert.deepEqual(again.failed, [])
    assert.ok(again.notes.some(note => note.includes('another git alias named pm')), again.notes.join('\n'))
    assert.equal(aliasNow(), MINE)
  })

  test('an alias changed while the list was on screen is not written over; pressed again, it is what was listed', async () => {
    await setUpOlder()
    const same = ie()
    await init(ref, same, { yes: false, ci: false }, () => undefined)
    setAlias(MINE)
    const run = () => init(ref, same, { yes: true, ci: false }, () => undefined)
    const out = await run()
    assert.ok(out.failed[0]?.includes(ct('init.aliasMeanwhile')), out.failed.join('\n'))
    assert.equal(aliasNow(), MINE)
    assert.deepEqual((await run()).failed, [])
    assert.equal(aliasNow(), ofVersion(VERSION))
  })

  test('an alias pm set for the whole computer meanwhile is another one: it stays, and stops nothing', async () => {
    await setUpOlder()
    const file = join(w.root, 'global.gitconfig')
    const before = process.env.GIT_CONFIG_GLOBAL
    process.env.GIT_CONFIG_GLOBAL = file
    try {
      const out = await update(ref, ie({ run: readingAlias(nth => nth === 3 && git(w.repo, 'config', '--global', 'alias.pm', MINE)).run }))
      assert.equal(out.state, 'updated', JSON.stringify(out))
      assert.equal(git(w.repo, 'config', '--global', '--get', 'alias.pm'), MINE)
      assert.equal(aliasNow(), ofVersion(VERSION))
    } finally {
      if (before === undefined) delete process.env.GIT_CONFIG_GLOBAL
      else process.env.GIT_CONFIG_GLOBAL = before
    }
  })

  test('where git gives no answer at the last look, the alias is taken for neither none nor the same', async () => {
    await setUpOlder()
    const counted = readingAlias()
    assert.equal((await update(ref, ie({ run: counted.run }))).state, 'updated')
    setAlias(null)
    await remove()
    await setUpOlder()
    let [reads, writes] = [0, 0]
    const real = fakeClaude(w.home, hostWith())
    const run: Run = async (argv, cwd, ms, onFail) => {
      const isAlias = argv[0] === 'git' && argv.includes('alias.pm')
      if (isAlias && !argv.includes('--get')) writes++
      // Without an answer from the look before the write on, as long as this run goes forward.
      if (!isAlias || !argv.includes('--get') || ++reads < counted.seen.reads || reads > counted.seen.reads + 1) return real(argv, cwd, ms, onFail)
      onFail?.('', null)

      return null
    }
    const out = await update(ref, ie({ run }))
    assert.equal(out.state, 'failed', JSON.stringify(out))
    assert.ok(out.lines[0]!.includes('gave no answer') && out.lines.at(-1) === ct('init.rolledBack'), out.lines.join('\n'))
    assert.deepEqual([writes, aliasNow()], [0, ofVersion(OLD)])
    assert.equal((await update(ref, ie())).state, 'updated')
  })

  test('the way back leaves an alias another program set after this run had, and names it', async () => {
    await setUpOlder()
    const real = fakeClaude(w.home, hostWith())
    const out = await press({ run: async (argv, ...rest) => (argv[2] === 'list' ? (setAlias(MINE), '') : real(argv, ...rest)) })
    assert.equal(aliasNow(), MINE)
    assert.ok(out.failed.at(-1)!.includes(ct('init.aliasMeanwhile')) && !out.failed.includes(ct('init.rolledBack')), out.failed.join('\n'))
  })

  // ── No answer, and a slow one ──

  /** Claude Code taking `seconds(nth)` over its nth question, by a clock that runs ahead. Past its time it is stopped: with nothing done, or (`isDone`) done and its answer lost. */
  const timed = async <T>(seconds: (nth: number) => number, isDone: boolean, what: (run: Run, spent: () => number) => Promise<T>): Promise<T> => {
    const [clock, real] = [Date.now, fakeClaude(w.home, hostWith())]
    let [ahead, nth] = [0, 0]
    Date.now = () => clock() + ahead
    try {
      return await what(async (argv, cwd, ms, onFail) => {
        if (argv[0] !== 'claude') return real(argv, cwd, ms, onFail)
        const takes = seconds(++nth) * 1000
        const isLate = takes > (ms ?? 4_000)
        ahead += Math.min(takes, ms ?? 4_000)
        const out = isLate && !isDone ? null : await real(argv, cwd, ms)
        if (isLate) onFail?.('', null)
        else if (out === null) onFail?.('No MCP server named "project-pm"', 1)

        return isLate ? null : out
      }, () => ahead / 1000)
    } finally {
      Date.now = clock
    }
  }
  const startsAll = (version: string) => {
    const texts = [git(w.repo, 'config', 'alias.pm'), readFileSync(join(w.repo, '.git', 'hooks', 'pre-push'), 'utf8'), readFileSync(join(w.home, '.claude', 'settings.json'), 'utf8')]

    return texts.every(text => text.includes(`project-pm-${version}`))
  }

  for (const isDone of [false, true]) {
    test(`Claude Code that stops answering at any point (${isDone ? 'what it was asked is done all the same' : 'nothing done'}): an update ends within 31 s, says why, and leaves no half of it unsaid`, async () => {
      for (let from = 1; ; from++) {
        setEntry(null)
        await remove()
        await setUpOlder()
        const [out, spent] = await timed(nth => (nth >= from ? 999 : 0), isDone, async (run, ahead) => [await update(ref, ie({ run })), ahead()] as const)
        const where = `from question ${from}, after ${spent} s: ${JSON.stringify(out)}`
        assert.ok(spent <= 31, where)
        const server = entryNow()?.command
        if (out.state === 'updated') assert.ok(server === program(VERSION) && startsAll(VERSION), where)
        else {
          assert.equal(out.state, 'failed', where)
          assert.ok(out.lines.join('\n').includes('gave no answer'), where)
          assert.ok(startsAll(OLD), where)
          const isNamed = out.lines.at(-1)!.includes('claude mcp add')
          assert.ok(server === program(OLD) || isNamed, where)
          // All is called put back only where it is; nothing else was begun where the first question had no answer.
          assert.equal(out.lines.includes(ct('init.rolledBack')), from > 1 && server === program(OLD), where)
          // The next try puts it right.
          assert.deepEqual((await press()).failed, [], where)
          assert.ok(entryNow()?.command === program(VERSION) && startsAll(VERSION), where)
        }
        if (!spent) return assert.ok(from > 5, where)
      }
    })
  }

  test('the way back is tried also where the way there used up its time, and what is not back is named', async () => {
    await setUpOlder()
    const asked: string[] = []
    // Claude Code takes the server out, and never answers from then on, nor does anything.
    const real = fakeClaude(w.home, hostWith())
    let isGone = false
    const clock = Date.now
    let ahead = 0
    Date.now = () => clock() + ahead
    const run: Run = async (argv, cwd, ms, onFail) => {
      if (argv[0] !== 'claude') return real(argv, cwd, ms, onFail)
      asked.push(argv[2] ?? argv[1]!)
      if (argv[2] !== 'remove' && !isGone) return real(argv, cwd, ms, onFail)
      if (!isGone) await real(argv, cwd, ms)
      isGone = true
      ahead += ms!
      onFail?.('', null)

      return null
    }
    const out = await update(ref, ie({ run })).finally(() => (Date.now = clock))
    assert.ok(ahead <= 31_000, String(ahead))
    assert.ok(asked.filter(one => one === 'add').length >= 2, asked.join(' '))
    assert.ok(out.state === 'failed' && !out.lines.includes(ct('init.rolledBack')), JSON.stringify(out))
    assert.ok(out.lines.at(-1)!.includes(ct('init.howRun', { command: `claude mcp add --scope user project-pm -- ${shCommand([program(OLD), 'mcp'])}` })), out.lines.at(-1))
    assert.ok(startsAll(OLD))
    assert.deepEqual((await press()).failed, [])
    assert.equal(entryNow()!.command, program(VERSION))
  })

  test('a slow computer is no silent one: every question of Claude Code takes 5 to 8 s, or nearly its whole time', async () => {
    for (const seconds of [(nth: number) => 5 + (nth % 4), () => 8, () => 14.5]) {
      await setUpOlder()
      const [out, spent] = await timed(seconds, false, async (run, ahead) => [await update(ref, ie({ run })), ahead()] as const)
      assert.equal(out.state, 'updated', JSON.stringify(out))
      assert.ok(spent > 30 && startsAll(VERSION), String(spent))
      // One that fails for another reason is put back as slowly.
      await setUpOlder()
      const failed = await timed(seconds, false, run => update(ref, ie({ run: async (argv, ...rest) => (argv[2] === 'list' ? 'nothing' : run(argv, ...rest)) })))
      assert.deepEqual(failed.lines, [ct('init.mcpNotListed'), ct('init.rolledBack')])
      assert.equal(entryNow()!.command, program(OLD))
      await remove()
      assert.equal(entryNow(), undefined)
    }
  })

  test('one answer lost is not the end of an update', async () => {
    for (let lost = 1; lost < 8; lost++) {
      await setUpOlder()
      const out = await timed(nth => (nth === lost ? 999 : 1), true, run => update(ref, ie({ run })))
      assert.equal(out.state, 'updated', `${lost}: ${JSON.stringify(out)}`)
    }
  })

  test('a removal where Claude Code never answers ends as soon', async () => {
    await setUp()
    const spent = await timed(() => 999, false, async (run, ahead) => (await remove({ run }), ahead()))
    assert.ok(spent <= 31, String(spent))
    assert.deepEqual(await inLog(), ['mcp'])
  })

  // ── Which names are guidelines ──

  test('which file names are guidelines is one list for the core and the mod', () => {
    const held = ['RULES', '開發規範.md', '軟體開發準則.md', '原則.txt', '規則.md', '守則', 'GUIDELINES.md', 'guidelines.json', 'dev-guideline.mdx', 'RULES.md', 'coding-standards.md', 'policies.rst', 'conventions.adoc', 'principles.markdown', 'rules.mdc', 'standards.rtf', 'rules.org', '開發規範.doc', '規則.docx', 'conventions.pdf']
    const free = ['rules.json', 'eslint-rules.js', 'standard.ts', 'policy.py', 'coupon.js', 'README.md', 'notes.md', 'index.html', 'privacy-policy.html', 'house-rules.html', 'policy.htm', 'RULES.html', 'notes.docx', 'rules.css', 'ruler.md', 'overrules.md', 'conventional.ts', 'iam-policy.yaml', 'firestore.rules', '規則.ts']
    for (const folder of ['', 'docs/', 'C:\\work\\acme\\']) {
      for (const name of held) assert.ok(namesGuidelines(`${folder}${name}`) && looksLikeGuidelines(`${folder}${name}`), name)
      for (const name of free) assert.ok(!namesGuidelines(`${folder}${name}`) && !looksLikeGuidelines(`${folder}${name}`), name)
    }
    // The mod goes by the folder of a document too, as before.
    assert.ok(looksLikeGuidelines('C:/rules/dev.md') && !looksLikeGuidelines('C:/standard-shop/index.html') && !looksLikeGuidelines('C:/rules/coupon.ts'))
  })
})

