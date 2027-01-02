/**
 * The test browser's first start (T-79). On a new Linux runner Chrome's first start waits on a cost that machine pays
 * once, and every start made meanwhile waits with it: three browser tests ran out of their 30 s in CI. The workflows
 * start the browser once before the tests (test/warm-browser.ts), and a start that fails says how long it was given and
 * what the browser said, so the next slow start shows what it waited on. Stand-in browsers (Node) say made-up words.
 */
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, describe, test } from 'node:test'
import { fileURLToPath } from 'node:url'

import { parse } from 'yaml'

import { browserPath, openBrowser, processesUsing } from './browser'

type Step = { name?: string; run?: string; if?: string }
type Workflow = { jobs: Record<string, { steps: Step[] }> }

/** Says a made-up line on stderr, then `silent` keeps running without saying where it listens, and `ends` ends (3) a little later. */
const STAND_IN = `
const [mode] = process.argv.slice(2)
process.stderr.write('[stand-in] waiting on the made-up service\\n')
if (mode === 'ends') setTimeout(() => process.exit(3), 300)
else setInterval(() => {}, 1000)
`

const core = fileURLToPath(new URL('..', import.meta.url))

describe('the test browser\'s first start (T-79)', () => {
  let dir: string
  let standIn: string

  before(() => {
    dir = mkdtempSync(join(tmpdir(), 'pm-stand-in-'))
    standIn = join(dir, 'stand-in.mjs')
    writeFileSync(standIn, STAND_IN)
  })
  after(() => rmSync(dir, { recursive: true, force: true }))

  test('a browser that does not say where it listens in time: the error says how long it was given and what it said', async () => {
    const err = await openBrowser(process.execPath, { before: [standIn, 'silent'], startTimeoutMs: 2_000 }).then(
      () => assert.fail('the stand-in said where it listens'),
      (e: Error & { profile?: string }) => e,
    )
    assert.match(err.message, /^the browser did not say where it listens within 2 s; it said:\n\[stand-in\] waiting on the made-up service$/)
    assert.deepEqual(await processesUsing(err.profile!), [], 'a process with the test profile is still running')
  })

  test('a browser that ends before it listens: the error says what it said', async () => {
    await assert.rejects(openBrowser(process.execPath, { before: [standIn, 'ends'] }), /^Error: the browser ended \(3\) before it listened; it said:\n\[stand-in\] waiting on the made-up service$/)
  })

  test('a browser that ends before its last words reach the test: the error still says them, and its exit code (T-79 QA)', async () => {
    // Node may tell of the end before the last of stderr has been read (the browser quits at once, or a helper that
    // shares its stderr writes after it): a helper here writes 300 ms after the stand-in has ended (4). It is detached,
    // so Windows does not end it with the stand-in (Node's job object).
    const late = join(dir, 'late.mjs')
    writeFileSync(
      late,
      `import { spawn } from 'node:child_process'\nspawn(process.execPath, ['-e', "setTimeout(() => process.stderr.write('[stand-in helper] the last made-up words\\\\n'), 300)"], { stdio: ['ignore', 'ignore', 'inherit'], windowsHide: true, detached: true }).unref()\nprocess.exit(4)\n`,
    )
    await assert.rejects(openBrowser(process.execPath, { before: [late] }), /^Error: the browser ended \(4\) before it listened; it said:\n\[stand-in helper\] the last made-up words$/)
  })

  test('a browser that says nothing: the error says so', async () => {
    // A script that only waits: the browser's options are its arguments, and it writes nothing.
    const quiet = join(dir, 'quiet.mjs')
    writeFileSync(quiet, 'setTimeout(() => {}, 5000)\n')
    await assert.rejects(openBrowser(process.execPath, { before: [quiet], startTimeoutMs: 1_000 }), /did not say where it listens within 1 s; it said nothing$/)
  })

  /** Counts its starts in a file, then goes as the word of that start says: the last one from then on. */
  const counted = (...ends: string[]) => {
    const name = join(dir, `counted-${ends.join('-')}`)
    writeFileSync(
      `${name}.mjs`,
      `import { appendFileSync, readFileSync } from 'node:fs'
appendFileSync(${JSON.stringify(name)}, '.')
const ends = ${JSON.stringify(ends)}
const now = ends[Math.min(readFileSync(${JSON.stringify(name)}, 'utf8').length, ends.length) - 1]
if (now === 'said') process.stderr.write('a made-up word\\n', () => process.kill(process.pid, 'SIGKILL'))
else if (now === 'killed') process.kill(process.pid, 'SIGKILL')
else process.exit(3)
`,
    )

    return { start: () => openBrowser(process.execPath, { before: [`${name}.mjs`] }), starts: () => readFileSync(name, 'utf8').length }
  }
  const noSignals = process.platform === 'win32' && 'Windows ends a program with a code, never a signal'

  test('a browser the system kills before it says a word is started once more, and only once (T-211)', { skip: noSignals }, async () => {
    const once = counted('killed', 'ends')
    await assert.rejects(once.start(), /^Error: the browser ended \(3\) before it listened; it said nothing$/)
    assert.equal(once.starts(), 2)
    const always = counted('killed')
    await assert.rejects(always.start(), /^Error: the browser ended \(SIGKILL\) before it listened; it said nothing$/)
    assert.equal(always.starts(), 2)
  })

  test('one that said something before it was killed is not started again (T-211)', { skip: noSignals }, async () => {
    const said = counted('said')
    await assert.rejects(said.start(), /^Error: the browser ended \(SIGKILL\) before it listened; it said:\na made-up word$/)
    assert.equal(said.starts(), 1)
  })

  test('one that ends by itself is not started again (T-211)', async () => {
    const ends = counted('ends')
    await assert.rejects(ends.start(), /^Error: the browser ended \(3\) before it listened; it said nothing$/)
    assert.equal(ends.starts(), 1)
  })

  test('a real browser keeps what it said, the line where it listens too', async t => {
    const exe = browserPath()
    if (!exe) return t.skip('no Edge or Chrome here: set PROJECT_PM_BROWSER to run it')
    const page = await openBrowser(exe)
    try {
      assert.match(page.said(), /DevTools listening on ws:\/\//)
    } finally {
      await page.close()
    }
  })

  test('the warm-up never fails: a browser that does not start is named with what it said, for the tests to report', () => {
    // Node plays a browser that cannot start: it refuses the browser's options and ends.
    const ran = spawnSync(process.execPath, ['--import', 'tsx', 'test/warm-browser.ts'], { cwd: core, encoding: 'utf8', timeout: 120_000, windowsHide: true, env: { ...process.env, PROJECT_PM_BROWSER: process.execPath } })
    assert.equal(ran.status, 0, ran.stderr)
    assert.match(ran.stdout, /^::warning::the test browser did not start \(.+\) after \d+ ms: the browser ended \(\d+\) before it listened; it said:\n/)
  })

  test('without a browser the warm-up says so and does not fail', () => {
    const ran = spawnSync(process.execPath, ['--import', 'tsx', 'test/warm-browser.ts'], { cwd: core, encoding: 'utf8', timeout: 120_000, windowsHide: true, env: { ...process.env, PROJECT_PM_BROWSER: join(dir, 'no-browser-here') } })
    assert.equal(ran.status, 0, ran.stderr)
    assert.equal(ran.stdout, 'no Edge or Chrome here: no browser to start\n')
  })

  for (const [file, job, tests] of [
    ['core.yml', 'test', /^npm test$/],
    ['release.yml', 'build', /\bnpm test\b/],
  ] as const)
    test(`${file} starts the test browser once on Linux before the source's tests`, () => {
      const flow = parse(readFileSync(new URL(`../../.github/workflows/${file}`, import.meta.url), 'utf8')) as Workflow
      const steps = flow.jobs[job]!.steps
      const warm = steps.findIndex(s => s.run === 'node --import tsx test/warm-browser.ts')
      const tested = steps.findIndex(s => tests.test(s.run ?? ''))
      assert.ok(warm >= 0, `${file} does not start the test browser once`)
      assert.ok(tested > warm, `${file} starts the test browser after the tests`)
      assert.equal(steps[warm]!.if, "runner.os == 'Linux'")
    })
})
