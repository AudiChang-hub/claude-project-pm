/**
 * The QA workflow init --ci writes (docs/design/v1-core.md 6.3). The YAML is parsed as GitHub would; the steps that
 * need no network (finding the tests, running them, the private words) run here in bash, as GitHub runs them
 * (`bash -eo pipefail`), on Acme projects. gitleaks and osv-scanner download Linux programs: they run on GitHub only.
 */
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, test } from 'node:test'

import { parse } from 'yaml'

import { setLang } from '../../hooks/messages'
import { ct } from '../src/messages'
import { ciTemplate } from '../src/templates'
import { LANGS, git } from './helpers'

type Step = { name?: string; id?: string; if?: string; uses?: string; run?: string; env?: Record<string, string> }
type Job = { env?: Record<string, string>; needs?: unknown; if?: unknown; steps: Step[] }
type Workflow = { name: string; on: Record<string, unknown>; permissions: Record<string, string>; jobs: Record<string, Job> }

/** git's own bash on Windows (not WSL's), bash elsewhere. */
function bashPath(): string {
  if (process.platform !== 'win32') return 'bash'
  const exec = execFileSync('git', ['--exec-path'], { encoding: 'utf8' }).trim()

  return join(exec, '..', '..', '..', 'bin', 'bash.exe')
}

for (const lang of LANGS) {
  describe(`the CI template (${lang})`, () => {
    let root: string
    let flow: Workflow
    beforeEach(() => {
      setLang(lang)
      flow = parse(ciTemplate()) as Workflow
      root = realpathSync(mkdtempSync(join(tmpdir(), 'pm-ci-')))
    })
    afterEach(() => rmSync(root, { recursive: true, force: true }))

    const jobOf = (name: string) => Object.values(flow.jobs).find(job => job.steps.some(s => s.name === name || s.id === name))!
    const step = (name: string) => jobOf(name).steps.find(s => s.name === name || s.id === name)!
    /** An Acme project with these files, committed. */
    const project = (files: Record<string, string>) => {
      const dir = join(root, 'acme-shop')
      mkdirSync(dir, { recursive: true })
      git(dir, 'init', '-q', '-b', 'main')
      git(dir, 'config', 'user.name', 'Acme Dev')
      git(dir, 'config', 'user.email', 'dev@acme.example')
      for (const [file, text] of Object.entries(files)) {
        mkdirSync(dirname(join(dir, file)), { recursive: true })
        writeFileSync(join(dir, file), text)
      }
      git(dir, 'add', '-A')
      git(dir, 'commit', '-q', '--allow-empty', '-m', 'Acme')

      return dir
    }
    /** Runs one step's script in `dir` as GitHub would, with `${{ … }}` given by `values`. */
    const runStep = (s: Step, dir: string, values: Record<string, string> = {}) => {
      const temp = mkdtempSync(join(root, 'runner-'))
      const summary = join(temp, 'summary.md')
      const output = join(temp, 'output.txt')
      writeFileSync(summary, '')
      writeFileSync(output, '')
      const env: NodeJS.ProcessEnv = { ...process.env, GITHUB_STEP_SUMMARY: summary, GITHUB_OUTPUT: output, RUNNER_TEMP: temp }
      for (const [key, value] of Object.entries({ ...(Object.values(flow.jobs).find(job => job.steps.includes(s))!.env ?? {}), ...(s.env ?? {}) })) env[key] = String(value).startsWith('${{') ? (values[key] ?? '') : String(value)
      const script = join(temp, 'step.sh')
      writeFileSync(script, s.run!)
      const out = spawnSync(bashPath(), ['--noprofile', '--norc', '-eo', 'pipefail', script], { cwd: dir, env, encoding: 'utf8', windowsHide: true })

      return { code: out.status, stdout: out.stdout, stderr: out.stderr, summary: readFileSync(summary, 'utf8'), output: readFileSync(output, 'utf8') }
    }

    test('parses, reads only, pins every action to a commit, and speaks the language', () => {
      assert.ok(ciTemplate().startsWith('# project-pm:start v1'))
      assert.ok(!ciTemplate().includes('{{pm:'))
      assert.deepEqual(flow.permissions, { contents: 'read' })
      assert.ok('pull_request' in flow.on)
      const uses = Object.values(flow.jobs).flatMap(job => job.steps).filter(s => s.uses).map(s => s.uses!)
      assert.ok(uses.length >= 3)
      for (const one of uses) assert.match(one, /^[\w-]+\/[\w-]+@[0-9a-f]{40}$/)
      assert.ok(ciTemplate().includes(ct('ci.tests.why')))
      for (const name of ['ci.tests.step', 'ci.secrets.step', 'ci.terms.step', 'ci.deps.step'] as const) assert.ok(step(ct(name)), name)
      // Every check after the tests runs even when the tests fail.
      for (const name of ['ci.secrets.step', 'ci.deps.step'] as const) assert.equal(step(ct(name)).if, '${{ !cancelled() }}')
    })

    test('the private words are read in a job of their own, where no package is installed', () => {
      // A package's install script runs with the job's rights; it must never share a job with the BLOCKED_TERMS secret.
      const jobs = Object.entries(flow.jobs)
      const seeing = jobs.filter(([, job]) => JSON.stringify(job).includes('secrets.BLOCKED_TERMS'))
      assert.equal(seeing.length, 1, seeing.map(([name]) => name).join(', '))
      const [, job] = seeing[0]!
      for (const s of job.steps) {
        if (s.uses) assert.match(s.uses, /^actions\/checkout@/, `${s.uses} in the job that reads BLOCKED_TERMS`)
        assert.doesNotMatch(s.run ?? '', /\b(npm|npx|pnpm|yarn|corepack|pip|pytest|python)\b/, `an install or a test run in the job that reads BLOCKED_TERMS: ${s.name}`)
      }
    })

    test('the private-words job waits for nothing and has no if of its own, so the scan always runs (T-37 QA2 3)', () => {
      // With needs or a job-level if, tests that fail or are cancelled would skip the scan.
      const job = flow.jobs['private-words']
      assert.ok(job, Object.keys(flow.jobs).join(', '))
      assert.equal(job.needs, undefined)
      assert.equal(job.if, undefined)
    })

    test('nothing in the whole workflow but the private-words job reads BLOCKED_TERMS, the top-level env included (T-37 QA2 3)', () => {
      const { 'private-words': words, ...otherJobs } = flow.jobs
      assert.match(JSON.stringify(words), /secrets\.BLOCKED_TERMS/)
      // No mention of secrets at all, in any case, outside that job: secrets["BLOCKED_TERMS"], toJSON(secrets) and
      // secrets: inherit hand the words over as surely as secrets.BLOCKED_TERMS does (T-37 QA3 2).
      const rest = JSON.stringify({ ...flow, jobs: otherJobs })
      assert.doesNotMatch(rest, /secrets/i, rest.match(/.{0,40}secrets.{0,40}/i)?.[0])
    })

    test('finds npm, pnpm, yarn and pytest, and no tests where there are none', () => {
      const cases: [Record<string, string>, string][] = [
        [{ 'package.json': '{"scripts":{"test":"node test.js"}}' }, 'npm'],
        [{ 'package.json': '{"scripts":{"test":"vitest"}}', 'pnpm-lock.yaml': '' }, 'pnpm'],
        [{ 'package.json': '{"scripts":{"test":"jest"}}', 'yarn.lock': '' }, 'yarn'],
        [{ 'package.json': '{"scripts":{"test":"echo \\"Error: no test specified\\" && exit 1"}}' }, 'none'],
        [{ 'pyproject.toml': '[project]\nname = "acme"\n' }, 'pytest'],
        [{ 'README.md': '# Acme\n' }, 'none'],
      ]
      for (const [files, kind] of cases) {
        rmSync(join(root, 'acme-shop'), { recursive: true, force: true })
        const out = runStep(step('find'), project(files))
        assert.equal(out.code, 0, out.stderr)
        assert.equal(out.output.trim(), `kind=${kind}`, JSON.stringify(files))
      }
    })

    test('no tests: the step says so in the summary and does not fail', () => {
      const out = runStep(step(ct('ci.tests.step')), project({ 'README.md': '# Acme\n' }), { KIND: 'none' })
      assert.equal(out.code, 0, out.stderr)
      assert.ok(out.summary.includes(`| ${ct('ci.tests.step')} | ${ct('ci.skip')} | ${ct('ci.tests.none')} |`), out.summary)
    })

    test('tests that fail are marked and explained; tests that pass say so', { timeout: 120_000 }, () => {
      const failing = runStep(step(ct('ci.tests.step')), project({ 'package.json': '{"name":"acme","version":"1.0.0","scripts":{"test":"node test.js"}}', 'test.js': 'process.exit(1)\n' }), { KIND: 'npm' })
      assert.equal(failing.code, 1)
      assert.ok(failing.stdout.includes(`::error title=${ct('ci.tests.step')}::${ct('ci.tests.failed')}`), failing.stdout)
      assert.ok(failing.summary.includes(ct('ci.fail')) && failing.summary.includes(ct('ci.tests.fix')), failing.summary)
      rmSync(join(root, 'acme-shop'), { recursive: true, force: true })
      const passing = runStep(step(ct('ci.tests.step')), project({ 'package.json': '{"name":"acme","version":"1.0.0","scripts":{"test":"node test.js"}}', 'test.js': 'console.log("ok")\n' }), { KIND: 'npm' })
      assert.equal(passing.code, 0, passing.stderr)
      assert.ok(passing.summary.includes(`| ${ct('ci.pass')} | ${ct('ci.tests.passed')} |`), passing.summary)
    })

    test('a private word is held and located, and never printed', () => {
      const dir = project({ 'README.md': '# Acme Shop\n', 'notes/customers.md': 'Acme customers\nCall ACME VIP CLIENT on Monday\n' })
      const out = runStep(step(ct('ci.terms.step')), dir, { BLOCKED_TERMS: '  Acme VIP Client \r\n\r\nAcme Partner Zeta\n' })
      assert.equal(out.code, 1)
      assert.ok(out.stdout.includes(`::error file=notes/customers.md,line=2,title=${ct('ci.terms.step')}::${ct('ci.terms.hit')}`), out.stdout)
      assert.ok(out.summary.includes(ct('ci.terms.failed').replace('%s', '1')), out.summary)
      for (const said of [out.stdout, out.stderr, out.summary]) assert.ok(!/acme vip client|acme partner zeta/i.test(said))
    })

    test('no private word, or no list: the step passes or says it was skipped', () => {
      const dir = project({ 'README.md': '# Acme Shop\n' })
      const clean = runStep(step(ct('ci.terms.step')), dir, { BLOCKED_TERMS: 'Acme VIP Client\n' })
      assert.equal(clean.code, 0, clean.stderr)
      assert.ok(clean.summary.includes(ct('ci.terms.passed')))
      const unset = runStep(step(ct('ci.terms.step')), dir, { BLOCKED_TERMS: '' })
      assert.equal(unset.code, 0, unset.stderr)
      assert.ok(unset.summary.includes(`| ${ct('ci.skip')} | ${ct('ci.terms.none')} |`), unset.summary)
    })

    // Step 3, with programs in the places of curl, sha256sum and osv-scanner (T-247). What the scanner says on
    // stderr is what osv-scanner 2.8.1 says: a list it cannot read does not show in its exit code.
    const report = (...severities: string[]) => JSON.stringify({ results: severities.map(max_severity => ({ packages: [{ package: { name: 'acme-pad', version: '1.0.0' }, groups: [{ ids: ['GHSA-acme'], max_severity }] }] })) })
    const CLEAN = '{"results":[]}'
    const unread = (file: string) => `Error running javascript/packagelockjson extractor: @/${file}: could not extract: unexpected end of JSON input`
    /** Runs the package step: the scanner prints `said`, then `log` on stderr (@ is the project's path), and ends with `code`. */
    const scan = (code: number, said = '', log: string[] = [], { curl = '', sha256sum = 'exit 0', files = {} as Record<string, string>, untracked = {} as Record<string, string> } = {}) => {
      rmSync(join(root, 'acme-shop'), { recursive: true, force: true })
      const dir = project({ 'README.md': '# Acme\n', ...files })
      for (const [file, text] of Object.entries(untracked)) {
        mkdirSync(dirname(join(dir, file)), { recursive: true })
        writeFileSync(join(dir, file), text)
      }
      const bin = mkdtempSync(join(root, 'bin-'))
      const program = (name: string, script: string) => {
        writeFileSync(join(bin, name), `#!/usr/bin/env bash\n${script}\n`)
        chmodSync(join(bin, name), 0o755)
      }
      writeFileSync(join(bin, 'said'), said)
      writeFileSync(join(bin, 'log'), log.map(line => `${line}\n`).join(''))
      writeFileSync(join(bin, 'scanner'), `#!/usr/bin/env bash\ncat "$FAKE/said"\nhere="$(pwd -P)"\nsed "s|@|\${here#/}|g" "$FAKE/log" >&2\nexit ${code}\n`)
      program('curl', curl || 'while [ "$1" != -o ]; do shift; done\ncp "$FAKE/scanner" "$2"')
      program('sha256sum', sha256sum)
      const s = step(ct('ci.deps.step'))
      // The stand-ins go first in PATH inside the shell: git's bash on Windows puts its own curl before what it is given.
      const script = s.run!
      s.run = `export FAKE="$(cd '${bin.replaceAll('\\', '/')}' && pwd)"\nPATH="$FAKE:$PATH"\n${script}`
      const out = runStep(s, dir)
      s.run = script

      return { ...out, all: out.stdout + out.stderr }
    }
    const row = (out: { summary: string }) => out.summary.trim()
    const failsWith = (out: ReturnType<typeof scan>, ...said: string[]) => {
      assert.equal(out.code, 1, out.all + out.summary)
      for (const one of said) assert.ok(row(out).includes(one), `${one}\n${out.summary}`)
    }
    const passes = (out: ReturnType<typeof scan>) => {
      assert.equal(out.code, 0, out.all + out.summary)
    }
    const said = (key: Parameters<typeof ct>[0], value = '') => ct(key).replace('%s', value)

    test('packages: a scanner that cannot be fetched or is not the one pinned says nothing was checked (T-247)', () => {
      for (const how of [{ curl: 'exit 22' }, { sha256sum: 'exit 1' }]) failsWith(scan(0, CLEAN, [], how), said('ci.deps.download'), said('ci.deps.rerun'))
    })

    test('packages: a scanner that breaks off says so, with or without a report (T-247)', () => {
      for (const [code, text] of [[139, ''], [2, CLEAN], [127, CLEAN], [130, CLEAN]] as const) failsWith(scan(code, text), said('ci.deps.stopped', String(code)), said('ci.deps.rerun'))
    })

    test('packages: no report, or one that cannot be read, says nothing was checked (T-247)', () => {
      for (const text of ['', 'panic', '{}', '{"results":null}', '{"results":[']) failsWith(scan(0, text), said('ci.deps.unreadable'), said('ci.deps.rerun'))
      failsWith(scan(1, CLEAN), said('ci.deps.unreadable'))
    })

    test('packages: a lockfile that cannot be read is named and fails, alone or beside good ones (T-247)', () => {
      const files = { 'package-lock.json': '{}', 'web app/package-lock.json': '{', 'api/package-lock.json': '{' }
      // Alone: the scanner ends with 128, as for a project with no list at all.
      const alone = scan(128, '', [unread('web app/package-lock.json')], { files })
      failsWith(alone, said('ci.deps.broken', 'web app/package-lock.json'), said('ci.deps.brokenFix'))
      assert.ok(alone.stdout.includes(`::error file=web app/package-lock.json,title=${ct('ci.deps.step')}::${ct('ci.deps.brokenHit')}`), alone.stdout)
      // Several of one kind come as indented lines, an error may run over more than one.
      const several = scan(0, CLEAN, ['Error running javascript/pnpmlock extractor: ', '\t@/api/package-lock.json: could not extract: yaml: unmarshal errors:', '  line 1: cannot unmarshal', '\t@/web app/package-lock.json: could not extract: x'], { files })
      failsWith(several, said('ci.deps.broken', 'api/package-lock.json, web app/package-lock.json'))
      // A list another one asks for, which is not there.
      failsWith(scan(128, '', ['openAndExtractFromFile("@/missing.txt"): open @/missing.txt: no such file or directory'], { files }), said('ci.deps.broken', 'missing.txt'))
    })

    test('packages: the lists that were read are still judged beside a broken one (T-247)', () => {
      const files = { 'sub/package-lock.json': '{' }
      const high = scan(1, report('9.8'), [unread('sub/package-lock.json')], { files })
      failsWith(high, said('ci.deps.failed'), said('ci.deps.broken', 'sub/package-lock.json'), said('ci.deps.fix'), said('ci.deps.brokenFix'))
      assert.ok(high.stdout.includes('acme-pad'), high.stdout)
      failsWith(scan(1, report('3.1'), [unread('sub/package-lock.json')], { files }), said('ci.deps.broken', 'sub/package-lock.json'), 'acme-pad')
    })

    test('packages: no list, a list with no packages, or a broken file that is not the project\'s passes as before (T-247)', () => {
      for (const out of [
        scan(128, '', ['No package sources found, --help for usage information.']),
        scan(128, '', ['Scanned @/package-lock.json file and found 0 packages'], { files: { 'package-lock.json': '{}' } }),
        scan(128, '', [unread('node_modules/acme/pom.xml')], { untracked: { 'node_modules/acme/pom.xml': '<p' } }),
      ]) {
        passes(out)
        assert.ok(out.summary.includes(`| ${ct('ci.skip')} | ${ct('ci.deps.none')} |`), out.summary)
      }
    })

    test('packages: only CVSS 7 or more fails, as before (T-247)', () => {
      passes(scan(0, CLEAN))
      const low = scan(1, report('6.9'))
      passes(low)
      assert.ok(low.summary.includes('acme-pad 1.0.0 (GHSA-acme)'), low.summary)
      failsWith(scan(1, report('3.1', '7.0')), said('ci.deps.failed'), said('ci.deps.fix'))
    })
    // Each field of a problem stays in its place, the empty ones too (T-247).
    const problems = (...list: { name?: string; version?: string; severity?: string; ids?: string[] }[]) =>
      JSON.stringify({ results: [{ packages: list.map(({ name = 'acme-pad', version = '1.0.0', severity = '', ids = ['GHSA-acme'] }) => ({ package: { name, version }, groups: [{ ids, max_severity: severity }] })) }] })
    const hit = (name: string, version: string, ids: string) => `::error title=${ct('ci.deps.step')}::${[name, version, ids].reduce((text, value) => text.replace('%s', value), ct('ci.deps.hit'))}`
    const lower = (count: number, list: string) => ct('ci.deps.low').replace('%s', String(count)).replace('%s', list)

    test('packages: a high risk with no version given is still high risk (T-247)', () => {
      const out = scan(1, problems({ version: '', severity: '9.8' }))
      failsWith(out, said('ci.deps.failed'))
      assert.ok(out.stdout.includes(hit('acme-pad', '', 'GHSA-acme')), out.stdout)
    })

    test('packages: with no severity given, name, version and ids stay in their places (T-247)', () => {
      const out = scan(1, problems({}))
      passes(out)
      assert.ok(out.summary.includes(lower(1, ' acme-pad 1.0.0 (GHSA-acme);')), out.summary)
    })

    test('packages: a separator or a line break inside a name or version moves nothing (T-247)', () => {
      const out = scan(1, problems({ name: 'acme\u001fpad\tx', version: '1\u001f0\n0', severity: '9.8' }))
      failsWith(out, said('ci.deps.failed'))
      assert.ok(out.stdout.includes(hit('acme pad x', '1 0 0', 'GHSA-acme')), out.stdout)
    })

    test('packages: what is said of ordinary problems is word for word as it was (T-247)', () => {
      const out = scan(1, problems({ severity: '9.8', ids: ['GHSA-a', 'CVE-b'] }, { name: '@acme/two words', version: '2.0.0', severity: '5.0' }, { name: 'acme-cup', severity: '3.1' }))
      assert.equal(out.code, 1, out.all)
      const note = lower(2, ' @acme/two words 2.0.0 (GHSA-acme); acme-cup 1.0.0 (GHSA-acme);')
      assert.deepEqual(out.stdout.trimEnd().split('\n'), [hit('acme-pad', '1.0.0', 'GHSA-a, CVE-b'), note])
      assert.equal(row(out), `| ${ct('ci.deps.step')} | ${ct('ci.fail')} | ${ct('ci.deps.failed')} | ${ct('ci.deps.why')} | ${ct('ci.deps.fix')} ${note} |`)
    })
  })
}
