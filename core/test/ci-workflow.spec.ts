/**
 * The mod's tests on GitHub (.github/workflows/ci.yml, T-122). `claude plugin test` ends before a pipe has taken all it
 * said, and a step's output is one: the last lines, the totals among them, were lost. The step's script runs here in
 * bash as GitHub runs it (`bash -e`), with a program in Claude Code's place that says its totals to a file alone.
 */
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { afterEach, beforeEach, describe, test } from 'node:test'

import { parse } from 'yaml'

type Workflow = { jobs: Record<string, { steps: { name?: string; run?: string; shell?: string; 'continue-on-error'?: unknown }[] }> }

const flow = parse(readFileSync(new URL('../../.github/workflows/ci.yml', import.meta.url), 'utf8')) as Workflow
const step = flow.jobs.test!.steps.find(s => /\bclaude plugin test\b/.test(s.run ?? ''))!

/** git's own bash on Windows (not WSL's), bash elsewhere. */
function bashPath(): string {
  if (process.platform !== 'win32') return 'bash'

  return join(execFileSync('git', ['--exec-path'], { encoding: 'utf8' }).trim(), '..', '..', '..', 'bin', 'bash.exe')
}

describe("the mod's tests on GitHub (T-122)", () => {
  let root: string
  beforeEach(() => {
    root = realpathSync(mkdtempSync(join(tmpdir(), 'pm-ci-')))
  })
  afterEach(() => rmSync(root, { recursive: true, force: true }))

  /** Runs the step with a `claude` that says `lines`, then `totals` where its output is a file, and ends with `code`. */
  const run = (lines: string[], totals: string[], code: number) => {
    const bin = join(root, 'bin')
    const temp = join(root, 'temp')
    for (const dir of [bin, temp]) mkdirSync(dir)
    const say = (all: string[]) => all.map(line => `echo '${line}'`).join('\n')
    writeFileSync(join(bin, 'claude'), `#!/usr/bin/env bash\n[ "$*" = "plugin test ." ] || exit 9\n${say(lines)}\necho 'a warning' >&2\nif [ -f /dev/stdout ]; then\n:\n${say(totals)}\nfi\nexit ${code}\n`)
    chmodSync(join(bin, 'claude'), 0o755)
    const script = join(temp, 'step.sh')
    writeFileSync(script, step.run!)
    const env = { ...process.env, RUNNER_TEMP: temp }
    const path = Object.keys(env).find(key => key.toUpperCase() === 'PATH') ?? 'PATH'
    const out = spawnSync(bashPath(), ['--noprofile', '--norc', '-e', script], { cwd: root, env: { ...env, [path]: `${bin}${delimiter}${process.env[path]}` }, encoding: 'utf8', windowsHide: true })

    return { code: out.status, lines: out.stdout.trimEnd().split('\n') }
  }
  const PASSED = [' 24 pass', ' 0 fail', 'Ran 24 tests across 6 files. [5.99s]']

  test('all of the output is shown, and the totals last', () => {
    const { code, lines } = run(['(pass) Acme coupon field [1.00ms]'], PASSED, 0)
    assert.equal(code, 0)
    assert.ok(lines.includes('(pass) Acme coupon field [1.00ms]') && lines.includes('a warning'), lines.join('\n'))
    assert.deepEqual(lines.slice(-3), PASSED)
  })

  test('the step fails with the tests, with the exit code of the command, and still shows all of it', () => {
    const totals = [' 23 pass', ' 1 fail', 'Ran 24 tests across 6 files. [5.99s]']
    const { code, lines } = run(['(fail) Acme coupon field [1.00ms]'], totals, 3)
    assert.equal(code, 3)
    assert.ok(lines.includes('(fail) Acme coupon field [1.00ms]'), lines.join('\n'))
    assert.deepEqual(lines.slice(-3), totals)
    assert.equal(step['continue-on-error'], undefined)
  })

  test('a run that ends without totals says so, and its exit code stands', () => {
    for (const code of [0, 1]) {
      const got = run(['Acme'], [], code)
      assert.equal(got.code, code)
      assert.ok(got.lines.includes('Acme') && got.lines.at(-1)!.startsWith('::warning::'), got.lines.join('\n'))
      rmSync(join(root, 'bin'), { recursive: true })
      rmSync(join(root, 'temp'), { recursive: true })
    }
  })
})
