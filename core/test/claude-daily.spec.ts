/**
 * The daily check of the newest Claude Code (.github/workflows/claude-daily.yml, claude-version.yml, T-227): which
 * versions it tests, and that a failure is never taken for "nothing new". The steps' scripts run in bash as GitHub
 * runs them (`bash -e`), with a program in npm's place.
 */
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { afterEach, beforeEach, describe, test } from 'node:test'
import { fileURLToPath } from 'node:url'

import { parse } from 'yaml'

type Step = { name?: string; id?: string; if?: string; uses?: string; run?: string; with?: Record<string, unknown> }
type Job = { needs?: unknown; if?: string; uses?: string; env?: Record<string, string>; steps?: Step[]; with?: Record<string, string> }
type Workflow = { on: Record<string, any>; permissions: Record<string, string>; jobs: Record<string, Job> }
type Found = { latest?: string; next?: string; passedLatest?: string; passedNext?: string; manual?: string }
type Script = { distTags(text: string): { latest: string; next: string }; plan(found: Found): { versions: string[]; lines: string[] } }

const read = (name: string) => parse(readFileSync(new URL(`../../.github/workflows/${name}`, import.meta.url), 'utf8')) as Workflow
const daily = read('claude-daily.yml')
const one = read('claude-version.yml')
const { distTags, plan } = (await import(new URL('../scripts/claude-daily.mjs', import.meta.url).href)) as Script

/** git's own bash on Windows (not WSL's), bash elsewhere. */
const bashPath = () => (process.platform === 'win32' ? join(execFileSync('git', ['--exec-path'], { encoding: 'utf8' }).trim(), '..', '..', '..', 'bin', 'bash.exe') : 'bash')

describe('which Claude Code versions the daily check tests (T-227)', () => {
  const tags = { latest: '2.1.358', next: '2.1.360' }

  test('those that have not passed, once each', () => {
    assert.deepEqual(plan(tags).versions, ['2.1.358', '2.1.360'])
    assert.deepEqual(plan({ latest: '2.1.358', next: '2.1.358' }).versions, ['2.1.358'])
    assert.deepEqual(plan({ ...tags, passedLatest: 'true', passedNext: '' }).versions, ['2.1.360'])
    const none = plan({ ...tags, passedLatest: 'true', passedNext: 'true' })
    assert.deepEqual(none.versions, [])
    assert.ok(none.lines.includes('No new version: no test run.'), none.lines.join('\n'))
    // A lookup that answered nothing is not a pass.
    assert.deepEqual(plan({ ...tags, passedLatest: 'false' }).versions, ['2.1.358', '2.1.360'])
  })

  test('a version named by hand, passed before or not, with its changelog', () => {
    const got = plan({ manual: '2.1.300' })
    assert.deepEqual(got.versions, ['2.1.300'])
    assert.match(got.lines.join('\n'), /\[2\.1\.300\]\(https:\/\/github\.com\/anthropics\/claude-code\/blob\/main\/CHANGELOG\.md#21300\)/)
  })

  test('an empty or malformed answer is an error, never "nothing new"', () => {
    assert.deepEqual(distTags('{"stable":"2.1.352","latest":"2.1.358","next":"2.1.359-beta.1"}'), { latest: '2.1.358', next: '2.1.359-beta.1' })
    for (const text of ['', '  \n', 'npm error', '{}', 'null', '[]', '"2.1.358"', '{"latest":"2.1.358"}', '{"latest":"","next":"2.1.358"}', '{"latest":"2.1","next":"2.1.358"}', '{"latest":"2.1.358","next":"latest"}', '{"latest":"2.1.358\\nversions=[]","next":"2.1.358"}']) assert.throws(() => distTags(text), text)
    for (const manual of ['v2.1.358', '2.1', ' ', '2.1.358; exit 0']) assert.throws(() => plan({ manual }), manual)
    assert.throws(() => plan({}))
  })
})

describe("the daily check's steps on GitHub (T-227)", () => {
  let root: string
  beforeEach(() => {
    root = realpathSync(mkdtempSync(join(tmpdir(), 'pm-daily-')))
    mkdirSync(join(root, 'bin'))
  })
  afterEach(() => rmSync(root, { recursive: true, force: true }))

  /** Runs a step's script from the repository's root, with `npm` doing `npm`. */
  const run = (step: Step, env: Record<string, string>, npm = 'exit 9') => {
    writeFileSync(join(root, 'bin', 'npm'), `#!/usr/bin/env bash\n${npm}\n`)
    chmodSync(join(root, 'bin', 'npm'), 0o755)
    for (const file of ['output', 'summary']) writeFileSync(join(root, file), '')
    writeFileSync(join(root, 'step.sh'), step.run!)
    const path = Object.keys(process.env).find(key => key.toUpperCase() === 'PATH') ?? 'PATH'
    const out = spawnSync(bashPath(), ['--noprofile', '--norc', '-e', join(root, 'step.sh')], {
      cwd: fileURLToPath(new URL('../../', import.meta.url)),
      env: { ...process.env, [path]: `${join(root, 'bin')}${delimiter}${process.env[path]}`, RUNNER_TEMP: root, GITHUB_OUTPUT: join(root, 'output'), GITHUB_STEP_SUMMARY: join(root, 'summary'), MANUAL: '', ...env },
      encoding: 'utf8',
      windowsHide: true,
    })

    return { code: out.status, output: readFileSync(join(root, 'output'), 'utf8'), summary: readFileSync(join(root, 'summary'), 'utf8') }
  }
  const step = (flow: Workflow, job: string, name: string) => flow.jobs[job]!.steps!.find(s => s.name === name)!

  test("npm's answer gives the two versions; a failed or empty one turns the step red", () => {
    const tags = step(daily, 'decide', 'Read the versions')
    const good = run(tags, {}, `echo '{"latest":"2.1.358","next":"2.1.360"}'`)
    assert.equal(good.code, 0)
    assert.equal(good.output, 'latest=2.1.358\nnext=2.1.360\n')
    // Even where npm wrote a good answer before it failed.
    for (const npm of ['exit 1', `echo '{"latest":"2.1.358","next":"2.1.360"}'; exit 1`, 'true', `echo '{}'`]) {
      const bad = run(tags, {}, npm)
      assert.notEqual(bad.code, 0, npm)
      assert.equal(bad.output, '', npm)
    }
    // A version named by hand needs no npm.
    assert.equal(run(tags, { MANUAL: '2.1.300' }).code, 0)
  })

  test('the plan goes to the matrix and the summary', () => {
    const got = run(step(daily, 'decide', 'Decide what to test'), { LATEST: '2.1.358', NEXT: '2.1.360', PASSED_LATEST: 'true', PASSED_NEXT: '' })
    assert.equal(got.code, 0)
    assert.equal(got.output, 'versions=["2.1.360"]\n')
    assert.ok(got.summary.includes('2.1.358') && got.summary.includes('to be tested'), got.summary)
  })

  test('the result is said, and only a version that passed all of CI and Core is remembered', () => {
    const say = step(one, 'result', 'Say the result')
    const passed = run(say, { VERSION: '2.1.358', CI_RESULT: 'success', CORE_RESULT: 'success' })
    assert.equal(passed.code, 0)
    assert.match(passed.summary, /### Claude Code 2\.1\.358: passed\n[\s\S]*CHANGELOG\.md#21358/)
    for (const result of ['failure', 'cancelled', 'skipped']) assert.match(run(say, { VERSION: '2.1.358', CI_RESULT: 'success', CORE_RESULT: result }).summary, /did NOT pass/)
    assert.deepEqual(one.jobs.result!.needs, ['ci', 'core'])
    const both = "needs.ci.result == 'success' && needs.core.result == 'success'"
    const save = one.jobs.result!.steps!.find(s => s.uses?.startsWith('actions/cache/save@'))!
    assert.equal(save.if, both)
    // The lookups ask for the entry that is saved: same key, and same path, which is part of the entry's version.
    const lookups = daily.jobs.decide!.steps!.filter(s => s.uses?.startsWith('actions/cache/restore@'))
    assert.equal(lookups.length, 2)
    for (const lookup of lookups) {
      assert.equal(lookup.with!.path, save.with!.path)
      assert.equal(lookup.with!['lookup-only'], true)
      assert.equal(String(lookup.with!.key).replace(/\$\{\{.*$/, ''), String(save.with!.key).replace(/\$\{\{.*$/, ''))
    }
  })

  test('daily and by hand, reading only, with actions pinned to commits, and CI and Core themselves', () => {
    assert.ok(daily.on.schedule[0].cron)
    assert.ok('version' in daily.on.workflow_dispatch.inputs)
    for (const flow of [daily, one]) {
      assert.deepEqual(flow.permissions, { contents: 'read' })
      for (const s of Object.values(flow.jobs).flatMap(job => job.steps ?? []).filter(s => s.uses)) assert.match(s.uses!, /^[\w-]+\/[\w/-]+@[0-9a-f]{40}$/)
    }
    assert.equal(daily.jobs.test!.uses, './.github/workflows/claude-version.yml')
    assert.equal(daily.jobs.test!.if, "needs.decide.outputs.versions != '[]'")
    for (const [job, file] of [['ci', 'ci.yml'], ['core', 'core.yml']] as const) {
      assert.equal(one.jobs[job]!.uses, `./.github/workflows/${file}`)
      assert.equal(one.jobs[job]!.with!.claude_code_version, '${{ inputs.version }}')
      const called = read(file)
      assert.ok('workflow_call' in called.on && 'push' in called.on && 'pull_request' in called.on && 'workflow_dispatch' in called.on, file)
      // Without the input, as on a push, the version the plugin is promised for.
      assert.match(called.jobs.test!.env!.CLAUDE_CODE_VERSION!, /^\$\{\{ inputs\.claude_code_version \|\| '2\.1\.\d+' \}\}$/)
    }
  })
})
