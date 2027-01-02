/**
 * The QA workflow init --ci writes (docs/design/v1-core.md 6.3). The YAML is parsed as GitHub would; the steps that
 * need no network (finding the tests, running them, the private words) run here in bash, as GitHub runs them
 * (`bash -eo pipefail`), on Acme projects. gitleaks and osv-scanner download Linux programs: they run on GitHub only.
 * The package step runs here on what the real osv-scanner printed for each case of osv-cases.ts (fixtures/osv-2.8.1.json).
 */
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, test } from 'node:test'

import { parse } from 'yaml'

import { setLang } from '../../hooks/messages'
import { ct } from '../src/messages'
import { ciTemplate } from '../src/templates'
import { LANGS, git } from './helpers'
import { acme, cases, expectCase, plain, runPackages, type Case } from './osv-cases'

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
  })
}

const WEB = '<html>502 Bad Gateway</html>'
type Recorded = { code: number; report: '' | { results: unknown[] }; log: string }
const RECORDED = JSON.parse(readFileSync(new URL('./fixtures/osv-2.8.1.json', import.meta.url), 'utf8')) as Record<string, Recorded>

/**
 * The lines GitHub's runner takes as a command (actions/runner 55f52e5: OutputManager.cs OnDataReceived,
 * ActionCommandManager.cs TryProcessCommand, ActionCommand.cs TryParseV2 and TryParse): "::name …::" where a line
 * starts, else "##[name …]" anywhere in it. A carriage return ends a line too.
 */
const COMMANDS = ['add-mask', 'add-matcher', 'add-path', 'debug', 'echo', 'endgroup', 'error', 'group', 'notice', 'remove-matcher', 'save-state', 'set-env', 'set-output', 'stop-commands', 'warning']
function commandsIn(out: { stdout: string; stderr: string }): string[] {
  const is = (found: RegExpExecArray | null) => found !== null && COMMANDS.includes(found[1]!.split(' ')[0]!.toLowerCase())

  return `${out.stdout}\n${out.stderr}`.split(/\r\n?|\n/).filter(line => is(/^\s*::(.*?)::/.exec(line)) || is(/##\[(.*?)\]/.exec(line)))
}
/** Commands that are not the step's own marks. */
const foreign = (out: { stdout: string; stderr: string }) => commandsIn(out).filter(line => !/^::(error|warning) (file=[^:,]*,)?title=[^:,]*::/.test(line) || !line.includes(`title=${ct('ci.deps.step')}::`))

for (const lang of LANGS) {
  describe(`the package step on what the real scanner printed (${lang}, T-247)`, () => {
    let root: string
    beforeEach(() => {
      setLang(lang)
      // In full: git's bash on Windows says it without the short names (RUNNER~1) the temp folder may have.
      root = realpathSync.native(mkdtempSync(join(tmpdir(), 'pm-osv-')))
    })
    afterEach(() => rmSync(root, { recursive: true, force: true }))

    /** The step on the files of `one`; the scanner gives back `said`, and `extra` is read by bash before the step. */
    const play = (one: Case, said: { code: number; report: unknown; log: string }, extra = '') => {
      const dir = acme(root, one)
      const here = dir.replaceAll('\\', '/')
      const at = (text: string) => text.replaceAll('/@DIR@', here).replaceAll('@DIR@', here.replace(/^\//, ''))
      const put = (name: string, text: string) => {
        writeFileSync(join(root, name), text)

        return join(root, name).replaceAll('\\', '/')
      }
      const scanner = put('scanner.sh', `#!/bin/bash\ncat '${put('report', at(typeof said.report === 'string' ? said.report : JSON.stringify(said.report)))}'\ncat '${put('log', at(said.log))}' >&2\nexit ${said.code}\n`)
      const job = (parse(ciTemplate()) as Workflow).jobs.qa!
      // Functions, not programs on the PATH: git's bash on Windows puts its own curl first.
      const env = { BASH_ENV: put('stand-ins.sh', `curl() { while [ "$1" != -o ]; do shift; done; cp '${scanner}' "$2"; }\nsha256sum() { cat > /dev/null; }\n${extra}\n`) }

      return runPackages(bashPath(), job.steps.find(s => s.name === ct('ci.deps.step'))!, job.env!, root, dir, env)
    }
    const only = (name: string) => [cases()[name]!, RECORDED[name]!] as const
    const row = (what: string, fix: string) => `| ${ct('ci.deps.step')} | ${ct('ci.fail')} | ${what} | ${ct('ci.deps.why')} | ${fix} |\n`

    test('every case has a recording, and every recording a case', () => assert.deepEqual(Object.keys(RECORDED).sort(), Object.keys(cases()).sort()))

    for (const name of Object.keys(cases())) {
      test(name, { skip: cases()[name]!.posix && process.platform === 'win32' ? 'Windows cannot hold these file names' : false }, () => {
        const out = play(...only(name))
        expectCase(cases()[name]!, out)
        assert.deepEqual(readdirSync(out.temp).sort(), ['osv-scanner', 'osv.json', 'osv.log', 'step.sh', 'summary.md'])
      })
    }

    test('over all cases: every requirements file git knows and every list in the report is in the summary, and no name is a command', { skip: lang === LANGS[0] ? false : 'the names do not follow the language' }, () => {
      for (const [name, one] of Object.entries(cases())) {
        if (one.posix && process.platform === 'win32') continue
        const out = play(one, RECORDED[name]!)
        assert.deepEqual(foreign(out), [], name)
        if (!out.summary.includes(ct('ci.deps.lists'))) continue
        const { report } = RECORDED[name]!
        const reported = report ? (report.results as { source: { path: string } }[]).map(list => list.source.path.replace('/@DIR@/', '')) : []
        for (const file of [...Object.keys(one.files).filter(file => /requirements.*\.txt$/.test(file)), ...reported]) {
          // Only a case that says so may leave a list out: its lines are in the count of the one that includes it.
          if (!one.not?.includes(file)) assert.ok(plain(out.summary).includes(`\n- ${file.replace(/[\r\n]/g, ' ')}: `), `${name}: ${JSON.stringify(file)} is not in the summary\n${out.summary}`)
        }
      }
    })

    test('two lists that include each other, and that the report does not have, do not both go', () => {
      const files = { 'requirements.txt': 'six==1.17.0\nidna==3.18\n', 'requirements/a.txt': '-r b.txt\nsix==1.17.0\n', 'requirements/b.txt': '-r a.txt\nidna==3.18\n' }
      const packages = [['six', '1.17.0'], ['idna', '3.18']].map(([name, version]) => ({ package: { name, version, ecosystem: 'PyPI' } }))
      const out = play({ files, state: 'pass' }, { code: 0, report: { results: [{ source: { path: '/@DIR@/requirements.txt', type: 'lockfile' }, packages }] }, log: '' })
      const counted = ct('ci.deps.count').replace('%s', '2')
      expectCase({ state: 'pass', says: [ct('ci.deps.passed').replace('%s', '2'), ...Object.keys(files).map(file => `\n- ${file}: ${counted}\n`)] }, out)
    })

    test('the total counts a package once, and two of one name that are not the same package twice', () => {
      const list = (path: string, ...packages: object[]) => ({ source: { path: `/@DIR@/${path}`, type: 'lockfile' }, packages: packages.map(found => ({ package: found })) })
      const six = { name: 'six', version: '1.17.0', ecosystem: 'npm' }
      const kit = (commit: string) => ({ name: 'kit', version: '', commit })
      const results = [list('a/package-lock.json', six, kit('aaaa')), list('b/package-lock.json', six, kit('bbbb')), list('c/requirements.txt', { ...six, ecosystem: 'PyPI' })]
      const out = play({ files: { 'c/requirements.txt': 'six==1.17.0\n' }, state: 'pass' }, { code: 0, report: { results }, log: '' })
      expectCase({ state: 'pass', says: [ct('ci.deps.passed').replace('%s', '4'), `a/package-lock.json: ${ct('ci.deps.count').replace('%s', '2')}`] }, out)
    })

    test('a scanner that did not finish, or gave no report, never passes and never says there is no list', () => {
      const [one, good] = only('a sound list')
      const bad: [number, unknown, string][] = [[126, '', ''], [127, '', ''], [137, '', ''], [127, good.report, good.log], [130, good.report, good.log], [0, '', ''], [0, WEB, ''], [0, {}, ''], [1, good.report, good.log], [0, good.report, `${good.log}Error running vulnmatch/osvdev enricher: offline\n`]]
      for (const [code, report, log] of bad) {
        const out = play(one, { code, report, log })
        assert.equal(out.code, 1, out.stdout)
        assert.equal(out.summary, row(ct('ci.deps.stopped').replace('%s', String(code)), ct('ci.deps.rerun')))
      }
    })

    test('what is not checked comes first, is marked on its file, and cannot write to the summary or to GitHub', () => {
      const files = { 'a/package-lock.json': '{}', 'b/requirements.txt': 'six \\\n  ==1.17.0\nis-odd==3.0.1\nkit==latest\n<img>|%0A::error::acme\n', 'c,line=1/package-lock.json': '{}' }
      const found = (path: string, type: string, name: string, version: string, ecosystem: string) => ({ source: { path: `/@DIR@/${path}`, type }, packages: [{ package: { name, version, ecosystem } }] })
      // is-odd 3.0.1 is an npm package: the line of the same name in requirements.txt is not checked by that.
      const results = [found('a/package-lock.json', 'lockfile', 'is-odd', '3.0.1', 'npm'), found('b/requirements.txt', 'lockfile', 'six', '1.17.0', 'PyPI'), found('b/requirements.txt', 'lockfile', 'kit', 'latest', 'PyPI'), found('b/requirements.txt', 'unknown', 'idna', '3.18', 'PyPI')]
      const out = play({ files, state: 'partly' }, { code: 0, report: { results }, log: '' })
      const gap = `${ct('ci.deps.loose').replace('%s', 'is-odd==3.0.1, kit==latest, <img>|%0A::error::acme')}`
      expectCase({ state: 'partly', says: [`${ct('ci.deps.passed').replace('%s', '3')} ${ct('ci.deps.part')}`, `- b/requirements.txt: ${ct('ci.deps.count').replace('%s', '2')} ${gap}\n- c,line=1/package-lock.json: ${ct('ci.deps.empty')}\n- a/package-lock.json: `] }, out)
      assert.ok(out.summary.includes('&#60;img&#62;&#124;%0A'), out.summary)
      assert.ok(out.stdout.includes(`::warning file=b/requirements.txt,title=${ct('ci.deps.step')}::b/requirements.txt: `) && out.stdout.includes('<img>|%250A::error::acme'), out.stdout)
      assert.ok(out.stdout.includes('::warning file=c%2Cline=1/package-lock.json,title='), out.stdout)
    })

    test('a risk of 7 blocks, a lower one is only listed', () => {
      const [one, good] = only('a sound list')
      for (const [max_severity, state] of [['7.0', 'fail'], ['6.9', 'pass']] as const) {
        const out = play(one, { ...good, code: 1, report: { results: (good.report as { results: { packages: object[] }[] }).results.map(list => ({ ...list, packages: list.packages.map(found => ({ ...found, groups: [{ ids: ['GHSA-acme'], max_severity }] })) })) } })
        expectCase({ state, says: [state === 'fail' ? ct('ci.deps.fix') : ct('ci.deps.low').replace('%s', '1').replace('%s', 'is-odd 3.0.1 (GHSA-acme)')] }, out)
        assert.equal(out.stdout.includes(`::error title=${ct('ci.deps.step')}::${ct('ci.deps.hit').replace('%s', 'is-odd').replace('%s', '3.0.1').replace('%s', 'GHSA-acme')}\n`), state === 'fail', out.stdout)
      }
    })

    test('a package is malicious by its other names and with a score too, and a scanner that says all is well changes nothing', () => {
      const [one, good] = only('a sound list')
      for (const [code, group] of [[1, { ids: ['GHSA-acme'], aliases: ['GHSA-acme', 'MAL-2027-1'], max_severity: '' }], [0, { ids: ['MAL-2027-1'], aliases: null, max_severity: '9.8' }]] as const) {
        const out = play(one, { ...good, code, report: { results: (good.report as { results: { packages: object[] }[] }).results.map(list => ({ ...list, packages: list.packages.map(found => ({ ...found, groups: [group] })) })) } })
        const what = ct('ci.deps.malicious').replace('%s', `is-odd 3.0.1 (${group.ids[0]})`)
        expectCase({ state: 'fail', says: [`| ${what} |`, `| ${ct('ci.deps.maliciousFix')} |`], not: [ct('ci.deps.failed'), ct('ci.deps.low').split('%s')[1]!] }, out)
        assert.ok(out.stdout.includes(`::error title=${ct('ci.deps.step')}::${what} ${ct('ci.deps.maliciousFix')}\n`), out.stdout)
      }
    })

    test('the program that sums up breaks down, or is not there: the summary says so, and not to run it again', () => {
      const [one, good] = only('a sound list')
      for (const out of [play(one, { ...good, report: { results: [null] } }), play(one, good, 'node() { return 1; }'), play(one, good, 'node() { return 134; }')]) {
        assert.equal(out.code, 1, out.stdout)
        assert.equal(out.summary, row(ct('ci.deps.crashed'), ct('ci.deps.crashedFix')))
      }
    })

    test('a tool that cannot be downloaded, or is not the published one', () => {
      for (const extra of ['curl() { return 22; }', 'sha256sum() { return 1; }']) {
        const out = play(...only('a sound list'), extra)
        assert.equal(out.code, 1, out.stdout)
        assert.equal(out.summary, row(ct('ci.deps.download'), ct('ci.deps.rerun')))
      }
    })

    test('no file name in the log can speak to GitHub', () => {
      const [one, good] = only('a sound list')
      const out = play(one, { ...good, log: `${good.log}\n::stop-commands::acme\n  ::error::acme\n` })
      assert.ok(!out.stdout.concat(out.stderr).split('\n').some(line => /^\s*::(stop|error)/.test(line)), out.stdout)
    })

    test('no name, line or log is a command to GitHub, in either form, and the marks of the step still are (T-247)', () => {
      const names = ['::stop-commands::acme', '##[error]acme', 'acme ##[stop-commands]x']
      const sign = (level: string, file = '') => `::${level} ${file}title=${ct('ci.deps.step')}::`
      const files = { '##[error]x/package-lock.json': '{}', 'requirements.txt': `six==1.17.0\nkit##[stop-commands]acme\n::error::acme\n` }
      const list = (path: string, packages: object[]) => ({ source: { path: `/@DIR@/${path}`, type: 'lockfile' }, packages })
      const known = (group: object) => names.map(name => ({ package: { name, version: '1.0.0', ecosystem: 'npm' }, groups: [group] }))
      const log = names.map(name => `${name}\nScanned \r${name}\r\n`).join('')
      for (const [group, marks] of [[{ ids: ['MAL-2027-1'], max_severity: '' }, 1], [{ ids: ['GHSA-acme'], max_severity: '9.8' }, names.length], [{ ids: ['GHSA-acme\r::error::x'], max_severity: '9.8' }, names.length]] as const) {
        const results = [list('##[error]x/package-lock.json', known(group)), list('requirements.txt', [{ package: { name: 'six', version: '1.17.0', ecosystem: 'PyPI' } }])]
        const out = play({ files, state: 'fail' }, { code: 1, report: { results }, log })
        assert.equal(out.code, 1, out.stdout)
        assert.deepEqual(foreign(out), [])
        assert.equal(commandsIn(out).filter(line => line.startsWith(sign('error'))).length, marks, out.stdout)
        assert.equal(commandsIn(out).filter(line => line.startsWith(sign('warning', 'file=requirements.txt,'))).length, 1, out.stdout)
        // Said all the same, as text.
        for (const line of ['osv-scanner: ::stop-commands::acme', 'osv-scanner: # #[error]acme', 'osv-scanner: # #[error]x/package-lock.json: ']) assert.ok(out.stdout.includes(`${line}`), out.stdout)
      }
      const crashed = play({ files, state: 'fail' }, { code: 0, report: { results: [{ source: { path: 1 } , packages: [] }] }, log }, 'node() { printf "%s\\n" "::error::acme" "##[error]acme" >&2; return 1; }')
      assert.deepEqual(foreign(crashed), [])
      assert.equal(commandsIn(crashed).length, 1, crashed.stdout)
    })

    test('a sed that writes a line and its end apart cannot glue a mark of the step behind a line (T-296)', () => {
      const one = { files: { 'package-lock.json': '{}' }, state: 'fail' } as Case
      const found = { package: { name: 'kit', version: '1.0.0', ecosystem: 'npm' }, groups: [{ ids: ['GHSA-acme'], max_severity: '9.8' }] }
      const said = { code: 1, report: { results: [{ source: { path: '/@DIR@/package-lock.json', type: 'lockfile' }, packages: [found] }] }, log: 'Scanned acme\n'.repeat(15) }
      // The real sed's lines, each in two writes with a pause between, as macOS's sed may write them.
      const slow = 'sed() { command sed "$@" | while IFS= read -r line; do printf %s "$line"; sleep 0.2; echo; done; }'
      const out = play(one, said, slow)
      assert.equal(out.code, 1, out.stdout)
      const lines = out.stdout.split('\n')
      assert.deepEqual(lines.filter(line => line.includes(`title=${ct('ci.deps.step')}::`) && !line.startsWith('::error title=')), [], out.stdout)
      assert.equal(commandsIn(out).length, 1, out.stdout)
      assert.equal(lines.filter(line => line === 'osv-scanner: Scanned acme').length, 15, out.stdout)
      assert.equal(lines.filter(line => line === 'osv-scanner ended with 1').length, 1, out.stdout)
    })

    for (const [name, said, extra, kept, ended] of [
      ['a scanner stopped in the middle of a line', { code: 137, report: '', log: 'Scanned\nScann' }, '', 'osv-scanner: Scann', 137],
      ['a download that fails with a message with no line end', {}, `curl() { printf %s 'curl: (22) no newline' >&2; return 22; }`, 'osv-scanner: curl: (22) no newline', undefined],
      ['a filter that ends in the middle of a line', {}, 'sed() { printf %s "$(command sed "$@")"; }', 'osv-scanner: ', 0],
    ] as const) {
      test(`${name}: every mark of the step still starts a line (T-296)`, () => {
        const [one, good] = only('a sound list')
        for (const pipefail of ['', 'set +o pipefail\n']) {
          const out = play(one, { ...good, ...said }, pipefail + extra)
          const lines = out.stdout.split('\n')
          assert.ok(lines.some(line => line.startsWith(kept)), out.stdout)
          if (ended !== undefined) assert.ok(lines.includes(`osv-scanner ended with ${ended}`), out.stdout)
          const marks = ended === 0 ? 0 : 1
          assert.equal(lines.filter(line => line.startsWith(`::error title=${ct('ci.deps.step')}::`)).length, marks, out.stdout)
          assert.equal(commandsIn(out).length, marks, out.stdout)
          assert.equal(out.code, marks, out.stdout)
        }
      })
    }

    test('a filter that fails fails the step with its code, with and without pipefail, and the marks are still written (T-296)', () => {
      const [one, good] = only('a sound list')
      for (const extra of ['', 'set +o pipefail\n']) {
        const out = play(one, good, `${extra}sed() { cat > /dev/null; return 5; }`)
        assert.equal(out.code, 5, out.stdout)
        assert.ok(out.stdout.includes('osv-scanner ended with 0\n'), out.stdout)
      }
    })

    test('GitHub runs the step without pipefail: it still fails where it should', () => {
      const [one, good] = only('a sound list')
      for (const out of [play(one, { ...good, code: 137 }, 'set +o pipefail'), play(one, good, 'set +o pipefail\nnode() { return 1; }'), play(one, good, 'set +o pipefail\ncurl() { return 22; }')]) assert.equal(out.code, 1, out.stdout)
      assert.equal(play(one, good, 'set +o pipefail').code, 0)
    })
  })
}
