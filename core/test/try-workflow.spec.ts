/**
 * Chosen tests on a branch, started by hand (.github/workflows/try.yml, T-267): what was typed never becomes part of a
 * script, a name that is no test file ends the run, and no workflow releases from a branch. The script that reads the
 * names runs here as GitHub runs it; the workflow itself can only run there.
 */
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, test } from 'node:test'
import { fileURLToPath } from 'node:url'

import { parse } from 'yaml'

type Step = { name?: string; if?: string; uses?: string; run?: string; env?: Record<string, string> }
type Job = { if?: string; needs?: string; permissions?: Record<string, string>; 'timeout-minutes'?: number; env?: Record<string, string>; outputs?: Record<string, string>; steps?: Step[] }
type Workflow = { on: Record<string, any>; permissions: unknown; concurrency: Record<string, unknown>; jobs: Record<string, Job> }

const folder = new URL('../../.github/workflows/', import.meta.url)
const text = (name: string) => readFileSync(new URL(name, folder), 'utf8')
const read = (name: string) => parse(text(name)) as Workflow
const flow = read('try.yml')
const script = fileURLToPath(new URL('../scripts/try-plan.mjs', import.meta.url))
const steps = (job: string) => flow.jobs[job]!.steps!
const step = (from: Workflow, job: string, name: string) => from.jobs[job]!.steps!.find(s => s.name === name)!
const bashPath = () => (process.platform === 'win32' ? join(execFileSync('git', ['--exec-path'], { encoding: 'utf8' }).trim(), '..', '..', '..', 'bin', 'bash.exe') : 'bash')

describe('chosen tests on a branch (T-267)', () => {
  let root: string
  beforeEach(() => {
    root = realpathSync(mkdtempSync(join(tmpdir(), 'pm-try-')))
  })
  afterEach(() => rmSync(root, { recursive: true, force: true }))

  const run = (args: string[], env: Record<string, string>) => {
    writeFileSync(join(root, 'output'), '')
    const out = spawnSync(process.execPath, [script, ...args], { cwd: root, env: { ...process.env, CORE_SPECS: '', MOD_TESTS: '', SYSTEMS: '', GITHUB_OUTPUT: join(root, 'output'), ...env }, encoding: 'utf8', windowsHide: true })

    return { code: out.status, said: out.stdout + out.stderr, output: readFileSync(join(root, 'output'), 'utf8') }
  }

  test('the files named, in any of their spellings, on the systems named', () => {
    assert.equal(run(['plan'], { CORE_SPECS: 'store, core/test/prepush.spec.ts  store.spec.ts', MOD_TESTS: 'tests/pm.test.ts autoupdate autoupdate.rounds', SYSTEMS: 'windows ubuntu' }).output, 'core=store.spec.ts prepush.spec.ts\nbuilt=prepush.spec.ts\nmod=pm.test.ts autoupdate.test.ts autoupdate.rounds.test.ts\nsystems=["windows-latest","ubuntu-latest"]\n')
    assert.equal(run(['plan'], { MOD_TESTS: 'band' }).output, 'core=\nbuilt=\nmod=band.test.ts\nsystems=["ubuntu-latest"]\n')
  })

  test('nothing named, a name that is none of our tests or a system there is not ends the run', () => {
    for (const env of [{}, { CORE_SPECS: ' , ' }, { CORE_SPECS: 'helpers.ts' }, { CORE_SPECS: 'nothing' }, { CORE_SPECS: '../test/store.spec.ts' }, { CORE_SPECS: '$(id)' }, { CORE_SPECS: 'store;id' }, { CORE_SPECS: '--import=x' }, { MOD_TESTS: 'acme' }, { MOD_TESTS: 'pm', SYSTEMS: 'self-hosted' }, { CORE_SPECS: 'store\n::set-output name=x::y' }] as Record<string, string>[]) {
      const got = run(['plan'], env)
      assert.deepEqual([got.code, got.output], [1, ''], JSON.stringify(env))
      assert.match(got.said, /^::error::[^\n]*\n$/)
    }
  })

  test('only the named mod tests stay, with what they import', () => {
    const tests = join(root, 'tests')
    mkdirSync(join(tests, 'shop'), { recursive: true })
    for (const [name, body] of Object.entries({
      'cart.test.ts': "import { shop } from './shop/acme'\nimport '../hooks/x'\n",
      'pay.test.ts': "import type { Paid } from './paid'\n",
      'shop/acme.ts': "export { price } from '../price'\nexport const shop = await import('./late')\n",
      'shop/late.ts': '',
      'price.ts': '',
      'paid.ts': '',
    })) writeFileSync(join(tests, name), body)
    assert.equal(run(['keep', 'tests'], { MOD_TESTS: 'cart.test.ts' }).code, 0)
    assert.deepEqual(readdirSync(tests, { recursive: true }).map(one => String(one).replaceAll('\\', '/')).sort(), ['cart.test.ts', 'price.ts', 'shop', 'shop/acme.ts', 'shop/late.ts'])
    assert.equal(run(['keep', 'tests'], {}).code, 1)
    assert.ok(readdirSync(tests).length)
  })

  test('the names reach the test command as its arguments', () => {
    const one = step(flow, 'core', 'Test the source')
    writeFileSync(join(root, 'step.sh'), `node() { printf '%s\\n' "$@"; }\n${one.run}`)
    const out = spawnSync(bashPath(), ['--noprofile', '--norc', '-e', join(root, 'step.sh')], { env: { ...process.env, SPECS: 'store.spec.ts prepush.spec.ts' }, encoding: 'utf8', windowsHide: true })
    assert.deepEqual(out.stdout.trim().split('\n'), ['--import', 'tsx', '--test', '--test-timeout=600000', 'test/store.spec.ts', 'test/prepush.spec.ts'], out.stderr)
  })

  test('started by hand only, reading only, within a time, the older run of a branch called off, no secret, nothing typed in a script', () => {
    assert.deepEqual(Object.keys(flow.on), ['workflow_dispatch'])
    assert.deepEqual(Object.keys(flow.on.workflow_dispatch.inputs), ['core_specs', 'mod_tests', 'systems', 'claude_code_version'])
    assert.deepEqual(flow.permissions, { contents: 'read' })
    assert.deepEqual(flow.concurrency, { group: 'try-${{ github.ref }}', 'cancel-in-progress': true })
    assert.doesNotMatch(text('try.yml'), /secrets\.|github\.token|GITHUB_TOKEN|gh release|npm publish/)
    for (const [name, job] of Object.entries(flow.jobs)) {
      assert.ok(job['timeout-minutes'], name)
      assert.equal(job.permissions, undefined, name)
      for (const s of job.steps!) {
        assert.doesNotMatch(s.run ?? '', /\$\{\{/, s.name)
        if (s.uses) assert.match(s.uses, /^actions\/[\w-]+@[0-9a-f]{40}$/)
      }
    }
  })

  test('its steps and its Claude Code version are those of ci.yml and core.yml', () => {
    const ci = read('ci.yml')
    const core = read('core.yml')
    for (const name of ['Install Claude Code', 'Validate the plugin', 'Run the tests']) assert.equal(step(flow, 'mod', name).run, step(ci, 'test', name).run, name)
    for (const name of ['Typecheck', 'Start the test browser once', 'Build the bundle and the single executable', "Install Claude Code's command line"]) assert.equal(step(flow, 'core', name).run, step(core, 'test', name).run, name)
    for (const job of ['core', 'mod']) assert.equal(flow.jobs[job]!.env!.CLAUDE_CODE_VERSION, ci.jobs.test!.env!.CLAUDE_CODE_VERSION)
    // The specs run against the built program are the ones core.yml names.
    const built = /BUILT = \[(.*)\]/.exec(readFileSync(script, 'utf8'))![1]!.match(/[\w-]+\.spec\.ts/g)!
    const named = [...step(core, 'test', 'Test the built program').run!.matchAll(/test\/([\w-]+\.spec\.ts)/g)].map(m => m[1]!)
    assert.deepEqual([...built].sort(), [...new Set(named)].sort())
    assert.ok(steps('core').length && steps('mod').length)
  })

  test('no workflow starts by a push to try/…, and none that may write or publish runs for a branch', () => {
    for (const file of readdirSync(folder).filter(name => name.endsWith('.yml'))) {
      const one = read(file)
      const pushed = one.on.push as { branches?: string[]; tags?: string[] } | undefined
      if (pushed) assert.ok(pushed.branches ? pushed.branches.every(name => name === 'main') : !!pushed.tags, file)
      for (const [name, job] of Object.entries(one.jobs)) {
        const writes = Object.values(job.permissions ?? {}).includes('write') || (job.steps ?? []).some(s => /gh release create|npm publish/.test(s.run ?? ''))
        if (writes) assert.match(job.if ?? '', /^github\.event_name == 'push' && startsWith\(github\.ref, 'refs\/tags\/v'\)$/, `${file} ${name}`)
      }
    }
  })
})
