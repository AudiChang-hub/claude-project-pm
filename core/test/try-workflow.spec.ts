/**
 * Chosen tests on a branch, started by hand (.github/workflows/try.yml, T-267): what was typed never becomes part of a
 * script, a name that is no test file ends the run, and no workflow releases from a branch. The script that reads the
 * names runs here as GitHub runs it; the workflow itself can only run there.
 */
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, test } from 'node:test'
import { fileURLToPath } from 'node:url'

import { parse } from 'yaml'

const { parts } = (await import(new URL('../scripts/try-plan.mjs', import.meta.url).href)) as { parts: (tests: string[], flow: string) => Record<string, string> }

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
    assert.equal(run(['plan'], { CORE_SPECS: 'store, core/test/prepush.spec.ts  store.spec.ts', MOD_TESTS: 'tests/pm.test.ts autoupdate autoupdate.rounds', SYSTEMS: 'windows ubuntu' }).output, 'core=store.spec.ts prepush.spec.ts\nbuilt=prepush.spec.ts\nmod=pm.test.ts autoupdate.test.ts autoupdate.rounds.test.ts\nsystems=["windows-latest","ubuntu-latest"]\nparts=["pm","autoupdate","rounds"]\ntests={"pm":"pm.test.ts","autoupdate":"autoupdate.test.ts","rounds":"autoupdate.rounds.test.ts"}\n')
    assert.equal(run(['plan'], { MOD_TESTS: 'band' }).output, 'core=\nbuilt=\nmod=band.test.ts\nsystems=["ubuntu-latest"]\nparts=["others"]\ntests={"others":"band.test.ts"}\n')
    assert.match(run(['plan'], { CORE_SPECS: 'store' }).output, /\nparts=\[\]\ntests=\{\}\n$/)
  })

  test("the mod's tests run in ci.yml's own parts, one job each: no job has more of them side by side (T-305)", () => {
    const folder = new URL('../../tests/', import.meta.url)
    const names = [...readdirSync(folder).filter(name => name.endsWith('.test.ts')), 'pm.test.ts', 'pm.acme.test.ts', 'pmacme.test.ts', 'autoupdate.acme.test.ts', 'acme.test.ts']
    const got = JSON.parse(/^tests=(.*)$/m.exec(run(['plan'], { MOD_TESTS: names.filter(name => !name.includes('acme')).join(' ') }).output)![1]!) as Record<string, string>
    const ci = read('ci.yml').jobs.test as Job & { strategy: { matrix: { part: string[] } } }
    for (const part of ci.strategy.matrix.part) {
      // What ci.yml's own step keeps, run as GitHub runs it.
      const at = join(root, part)
      mkdirSync(join(at, 'tests'), { recursive: true })
      for (const name of names) writeFileSync(join(at, 'tests', name), '')
      writeFileSync(join(root, 'step.sh'), step(read('ci.yml'), 'test', 'Keep the tests of this part').run!)
      const out = spawnSync(bashPath(), ['--noprofile', '--norc', '-e', join(root, 'step.sh')], { cwd: at, env: { ...process.env, PART: part }, encoding: 'utf8', windowsHide: true })
      assert.equal(out.status, 0, out.stderr)
      const kept = readdirSync(join(at, 'tests')).sort()
      assert.ok(kept.length, part)
      assert.deepEqual(names.filter((name, i) => names.indexOf(name) === i && parts([name], text('ci.yml'))[part]).sort(), kept)
      assert.deepEqual(got[part]!.split(' ').sort(), kept.filter(name => !name.includes('acme')))
    }
    assert.deepEqual(Object.keys(got).sort(), [...ci.strategy.matrix.part].sort())
    const mod = flow.jobs.mod as Job & { strategy: { matrix: Record<string, string> } }
    assert.deepEqual(mod.strategy.matrix, { os: '${{ fromJSON(needs.plan.outputs.systems) }}', part: '${{ fromJSON(needs.plan.outputs.parts) }}' })
    assert.equal(mod.env!.MOD_TESTS, '${{ fromJSON(needs.plan.outputs.tests)[matrix.part] }}')
    for (const name of ['parts', 'tests']) assert.equal(flow.jobs.plan!.outputs![name], `\${{ steps.plan.outputs.${name} }}`)
    // A list that cannot be read, or that leaves a file out, is an error and no smaller run.
    for (const flawed of ['', text('ci.yml').replace('part=pm ;;', 'part=$(id) ;;'), text('ci.yml').replace(/^ *\*\) part=.*\n/m, '')]) assert.throws(() => parts(['band.test.ts'], flawed), /^Error: ci\.yml/)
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

  /** The core job's own steps as GitHub runs them (bash -eo pipefail), on made-up specs: `source`, and `built` where there is one. */
  const ranSteps = (source: Record<string, string>, built: string[] = []) => {
    const core = join(root, 'core')
    for (const one of ['core/scripts', 'core/test', 'temp']) mkdirSync(join(root, one), { recursive: true })
    copyFileSync(script, join(core, 'scripts', 'try-plan.mjs'))
    for (const [name, body] of Object.entries(source)) writeFileSync(join(core, 'test', name), `import { describe, test } from 'node:test'\n${body}\n`)
    let said = ''
    for (const name of ['Test the source', ...(built.length ? ['Test the built program'] : []), 'Some test ran']) {
      const one = step(flow, 'core', name)
      assert.ok(one, name)
      // The stand-in drops `--import tsx`, which is not here: these specs are plain JavaScript.
      writeFileSync(join(root, 'step.sh'), `node() { if [ "$1" = --import ]; then shift 2; fi; command node "$@"; }\n${one.run}`)
      const own = Object.fromEntries(Object.entries(one.env ?? {}).map(([key, value]) => [key, value.replaceAll('${{ runner.temp }}', join(root, 'temp'))]))
      const { NODE_TEST_CONTEXT: _, PROJECT_PM_BIN: __, ...env } = process.env
      const out = spawnSync(bashPath(), ['--noprofile', '--norc', '-eo', 'pipefail', join(root, 'step.sh')], { cwd: core, env: { ...env, ...own, SPECS: Object.keys(source).join(' '), BUILT: built.join(' '), RUNNER_TEMP: join(root, 'temp'), RUNNER_OS: 'Windows' }, encoding: 'utf8', windowsHide: true })
      said += out.stdout + out.stderr
      if (out.status) return { code: out.status, at: name, said }
    }

    return { code: 0, at: '', said }
  }
  const SKIPPED = "describe('acme', { skip: 'needs Linux' }, () => { test('pay', () => {}) })"
  const ONE_RUNS = "describe('acme', () => { test('pay', () => {}); test('refund', { skip: 'not on Windows' }, () => {}) })"

  test('a run in which no test ran fails and says why; a test left out on one system is no failure (T-271)', () => {
    for (const body of [SKIPPED, "test('pay', { skip: true }, () => {})", "describe('acme', () => { test('pay', t => t.skip('needs Linux')) })", '']) {
      const got = ranSteps({ 'pay.spec.ts': body })
      assert.deepEqual([got.code, got.at], [1, 'Some test ran'], `${body}\n${got.said}`)
      assert.match(got.said, /^::error::No test ran on Windows[^\n]*pay\.spec\.ts/m)
    }
    const some = ranSteps({ 'pay.spec.ts': ONE_RUNS })
    assert.deepEqual([some.code, /::(error|warning)/.test(some.said)], [0, false], some.said)
    // One of two files: green, and the other is named.
    const two = ranSteps({ 'pay.spec.ts': SKIPPED, 'cart.spec.ts': ONE_RUNS })
    assert.equal(two.code, 0, two.said)
    assert.match(two.said, /^::warning::[^\n]*pay\.spec\.ts/m)
    assert.doesNotMatch(two.said, /::warning::[^\n]*cart\.spec\.ts/)
    // A test that fails is the test step's own failure, as before.
    assert.deepEqual([ranSteps({ 'pay.spec.ts': "test('pay', () => { throw new Error('ACME10') })" }).at], ['Test the source'])
  })

  test('a spec that runs only against the built program counts by that step (T-271)', () => {
    const body = "describe('acme', { skip: process.env.PROJECT_PM_BIN ? false : 'build first' }, () => { test('pay', () => {}) })"
    const got = ranSteps({ 'binary.spec.ts': body }, ['binary.spec.ts'])
    assert.deepEqual([got.code, /::(error|warning)/.test(got.said)], [0, false], got.said)
    assert.equal(ranSteps({ 'binary.spec.ts': SKIPPED }, ['binary.spec.ts']).at, 'Some test ran')
  })

  test('the same on Windows, from PowerShell, and for the mod\'s tests by their totals (T-271)', () => {
    const windows = step(flow, 'core', 'Test the source (Windows)')
    assert.match(windows.run!, /--test --test-timeout=600000 @report @specs/)
    assert.deepEqual(windows.env, { REPORT: step(flow, 'core', 'Test the source').env!.REPORT })
    // One file and two, as PowerShell hands them on: what is on Windows alone runs there alone.
    if (process.platform === 'win32') {
      writeFileSync(join(root, 'step.ps1'), `function node { $args; "REPORT=$env:REPORT" }\n${windows.run}`)
      for (const specs of [['pay.spec.ts'], ['pay.spec.ts', 'cart.spec.ts']]) {
        const out = spawnSync('powershell', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', join(root, 'step.ps1')], { env: { ...process.env, SPECS: specs.join(' '), REPORT: '--one --two' }, encoding: 'utf8', windowsHide: true })
        assert.deepEqual(out.stdout.trim().split(/\r?\n/), ['--import', 'tsx', '--test', '--test-timeout=600000', '--one', '--two', ...specs.map(one => `test/${one}`), 'REPORT='], out.stderr)
      }
    }
    for (const name of ['core', 'mod']) assert.deepEqual([steps(name).at(-1)!.name, steps(name).at(-1)!.if], ['Some test ran', undefined])
    mkdirSync(join(root, 'core', 'scripts'), { recursive: true })
    copyFileSync(script, join(root, 'core', 'scripts', 'try-plan.mjs'))
    writeFileSync(join(root, 'step.sh'), step(flow, 'mod', 'Some test ran').run!)
    const said = (totals: string) => {
      writeFileSync(join(root, 'plugin-test.txt'), totals)
      const out = spawnSync(bashPath(), ['--noprofile', '--norc', '-eo', 'pipefail', join(root, 'step.sh')], { cwd: root, env: { ...process.env, RUNNER_TEMP: root, RUNNER_OS: 'macOS', MOD_TESTS: 'cart.test.ts' }, encoding: 'utf8', windowsHide: true })

      return [out.status, /^::error::No test ran on macOS[^\n]*cart\.test\.ts/m.test(out.stdout + out.stderr)]
    }
    assert.deepEqual(said(' 3 pass\n 0 fail\nRan 3 tests across 1 file. [1.00s]\n'), [0, false])
    assert.deepEqual(said(' 1 pass\n 2 skip\n 0 fail\nRan 3 tests across 1 file. [1.00s]\n'), [0, false])
    for (const none of [' 0 pass\n 2 skip\n 0 fail\nRan 2 tests across 1 file. [1.00s]\n', 'console.log: 4 pass\n 0 pass\n 0 fail\n', 'No totals\n', '']) assert.deepEqual(said(none), [1, true], none)
  })

  test('a Claude Code version that nothing named would use, or that is no full version, ends the run (T-271)', () => {
    for (const env of [{ CORE_SPECS: 'store' }, { CORE_SPECS: 'store prepush mcp' }] as Record<string, string>[]) {
      const got = run(['plan'], { ...env, ASKED_VERSION: '9.9.99' })
      assert.deepEqual([got.code, got.output], [1, ''], JSON.stringify(env))
      assert.match(got.said, /^::error::[^\n]*9\.9\.99[^\n]*\n$/)
      assert.equal(run(['plan'], { ...env, ASKED_VERSION: '' }).code, 0)
    }
    for (const env of [{ CORE_SPECS: 'binary' }, { MOD_TESTS: 'pm' }, { CORE_SPECS: 'store', MOD_TESTS: 'pm' }] as Record<string, string>[]) assert.equal(run(['plan'], { ...env, ASKED_VERSION: '2.1.358' }).output, run(['plan'], env).output)
    for (const version of ['2.1', 'latest', ' ', ' 2.1.358', '2.1.358\n', '^2.1.358', 'npm:acme', '2.1.358;id', '##[set-output name=x]y', '2.1\n::warning::x', '%0A::warning::x']) {
      const got = run(['plan'], { MOD_TESTS: 'pm', ASKED_VERSION: version })
      assert.deepEqual([got.code, got.output], [1, ''], version)
      // One line of ours, in which GitHub reads no other command.
      assert.match(got.said, /^::error::[^\n]*\n$/, version)
      assert.doesNotMatch(got.said, /##\[|%(?!25)/, version)
    }
    assert.doesNotMatch(run(['plan'], { CORE_SPECS: '##[add-mask]x' }).said, /##\[/)
    // What the plan step is given, and the list of what starts the real command line.
    assert.equal(step(flow, 'plan', 'Read what to run').env!.ASKED_VERSION, '${{ inputs.claude_code_version }}')
    const uses = /USES_CLAUDE = \[(.*)\]/.exec(readFileSync(script, 'utf8'))![1]!.match(/[\w-]+\.spec\.ts/g)!
    const built = /BUILT = \[(.*)\]/.exec(readFileSync(script, 'utf8'))![1]!.match(/[\w-]+\.spec\.ts/g)!
    assert.deepEqual(uses, built.filter(file => /(?:spawnSync|execFileSync|spawn)\('claude'/.test(readFileSync(new URL(file, import.meta.url), 'utf8'))))
  })

  test('another version than the one asked for is said, and fails, in both jobs (T-271)', () => {
    const name = 'The version asked for is the one installed'
    assert.equal(step(flow, 'core', name).run, step(flow, 'mod', name).run)
    assert.equal(step(flow, 'core', name).if, "needs.plan.outputs.built != '' && inputs.claude_code_version != ''")
    const names = steps('core').map(s => s.name)
    assert.ok(names.indexOf("Install Claude Code's command line") < names.indexOf(name) && names.indexOf(name) < names.indexOf('Test the built program'))
    writeFileSync(join(root, 'step.sh'), `claude() { echo "2.1.358 (Claude Code)"; }\n${step(flow, 'core', name).run}`)
    const said = (version: string) => spawnSync(bashPath(), ['--noprofile', '--norc', '-eo', 'pipefail', join(root, 'step.sh')], { env: { ...process.env, CLAUDE_CODE_VERSION: version }, encoding: 'utf8', windowsHide: true })
    assert.equal(said('2.1.358').status, 0)
    const other = said('2.1.328')
    assert.equal(other.status, 1)
    assert.match(other.stdout, /^::error::[^\n]*2\.1\.328[^\n]*2\.1\.358/m)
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
