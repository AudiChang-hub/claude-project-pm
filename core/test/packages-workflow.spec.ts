/**
 * The scan of this repository's own packages (.github/workflows/packages.yml, T-234). The step's script runs here in
 * bash as GitHub runs it (`bash -e`), with programs in the places of curl, sha256sum and osv-scanner: only high risk
 * fails, and so does a scanner that cannot be fetched, is not the one pinned, or does not finish.
 */
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, test } from 'node:test'
import { fileURLToPath } from 'node:url'

import { parse } from 'yaml'

type Step = { name?: string; run?: string; env?: Record<string, string> }
type Workflow = { on: Record<string, unknown>; permissions: Record<string, string>; jobs: Record<string, { uses?: string; if?: string; needs?: unknown; steps?: Step[] }> }

const read = (name: string) => parse(readFileSync(new URL(`../../.github/workflows/${name}`, import.meta.url), 'utf8')) as Workflow
const flow = read('packages.yml')
const step = flow.jobs.scan!.steps!.find(s => s.name === 'Scan the lockfile')!
const repo = fileURLToPath(new URL('../../', import.meta.url))

/** git's own bash on Windows (not WSL's), bash elsewhere. */
const bashPath = () => (process.platform === 'win32' ? join(execFileSync('git', ['--exec-path'], { encoding: 'utf8' }).trim(), '..', '..', '..', 'bin', 'bash.exe') : 'bash')

const report = (...severities: string[]) => JSON.stringify({ results: severities.map(max_severity => ({ packages: [{ package: { name: 'acme-pad', version: '1.0.0' }, groups: [{ ids: ['GHSA-acme'], max_severity }] }] })) })

describe("the scan of this repository's packages (T-234)", () => {
  let root: string
  beforeEach(() => {
    root = realpathSync(mkdtempSync(join(tmpdir(), 'pm-osv-')))
    mkdirSync(join(root, 'bin'))
  })
  afterEach(() => rmSync(root, { recursive: true, force: true }))

  /** Runs the step with a scanner that says `said` and ends with `code`; `curl` and `sha256sum` do as given. */
  const run = (said: string, code: number, { curl = '', sha256sum = 'exit 0' } = {}) => {
    const program = (name: string, script: string) => {
      writeFileSync(join(root, 'bin', name), `#!/usr/bin/env bash\n${script}\n`)
      chmodSync(join(root, 'bin', name), 0o755)
    }
    writeFileSync(join(root, 'said'), said)
    writeFileSync(join(root, 'scanner'), `#!/usr/bin/env bash\ncat "$(dirname "$0")/said"\nexit ${code}\n`)
    // curl -o <file>: the scanner is put where it was asked for.
    program('curl', curl || `while [ "$1" != -o ]; do shift; done\ncp "$RUNNER_TEMP/scanner" "$2"`)
    program('sha256sum', sha256sum)
    // The stand-ins go first in PATH inside the shell: git's bash on Windows puts its own curl before what it is given.
    writeFileSync(join(root, 'step.sh'), `PATH="$(cd "$RUNNER_TEMP/bin" && pwd):$PATH"\n${step.run}`)
    const env = { ...process.env, RUNNER_TEMP: root, VERSION: String(step.env!.VERSION), SHA256: step.env!.SHA256! }
    const out = spawnSync(bashPath(), ['--noprofile', '--norc', '-e', join(root, 'step.sh')], { cwd: repo, env, encoding: 'utf8', windowsHide: true })

    return { code: out.status, output: out.stdout + out.stderr }
  }

  test('nothing found, lower risk or none rated passes', () => {
    assert.equal(run('{"results":[]}', 0).code, 0)
    const low = run(report('6.9', ''), 1)
    assert.equal(low.code, 0, low.output)
    assert.ok(low.output.includes('acme-pad 1.0.0: GHSA-acme (CVSS 6.9)'), low.output)
  })

  test('CVSS 7 or more fails, and is named', () => {
    for (const severity of ['7.0', '9.8']) {
      const high = run(report('3.1', severity), 1)
      assert.equal(high.code, 1, high.output)
      assert.ok(high.output.includes(`::error::acme-pad 1.0.0: GHSA-acme (CVSS ${severity})`), high.output)
    }
  })

  test('a scanner that cannot be fetched, is not the one pinned, or does not finish fails', () => {
    assert.notEqual(run('{"results":[]}', 0, { curl: 'exit 22' }).code, 0)
    assert.notEqual(run('{"results":[]}', 0, { sha256sum: 'exit 1' }).code, 0)
    // 127: an error; 128: no package list read; 139: it crashed. Even with a clean report beside it.
    for (const code of [2, 127, 128, 139]) assert.notEqual(run('{"results":[]}', code).code, 0, String(code))
    for (const said of ['', 'panic', '{}', '{"results":null}']) assert.notEqual(run(said, 0).code, 0, said)
    assert.notEqual(run('{"results":[]}', 1).code, 0)
    assert.notEqual(run(report('high'), 1).code, 0)
  })

  test('the tool is pinned with its checksum, every lockfile is scanned, and it runs on changes and daily', () => {
    assert.match(String(step.env!.VERSION), /^\d+\.\d+\.\d+$/)
    assert.match(step.env!.SHA256!, /^[0-9a-f]{64}$/)
    const locks = execFileSync('git', ['ls-files', '*package-lock.json', '*pnpm-lock.yaml', '*yarn.lock', '*requirements*.txt', '*Cargo.lock', '*go.mod'], { cwd: repo, encoding: 'utf8' }).split('\n').filter(Boolean)
    assert.ok(locks.length >= 1)
    for (const lock of locks) assert.ok(step.run!.includes(`--lockfile ${lock} `), lock)
    assert.deepEqual(flow.permissions, { contents: 'read' })
    for (const event of ['push', 'pull_request', 'workflow_call']) assert.ok(event in flow.on, event)
    const daily = read('claude-daily.yml').jobs.packages!
    assert.equal(daily.uses, './.github/workflows/packages.yml')
    assert.deepEqual([daily.if, daily.needs], [undefined, undefined])
  })
})
