/**
 * The situations of the package step (T-247), one table for both specs: ci-template.spec.ts plays back what the real
 * osv-scanner printed for each (fixtures/osv-2.8.1.json), ci-template-live.spec.ts runs the real one on the same files.
 * PROJECT_PM_OSV_RECORD=<file> with the live spec writes the recording again. All projects are made up.
 */
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

import { ct } from '../src/messages'
import { git } from './helpers'

export type Step = { name?: string; id?: string; if?: string; uses?: string; run?: string; env?: Record<string, string> }
type State = 'pass' | 'partly' | 'fail' | 'skip'
export type Case = {
  files: Record<string, string | Buffer>
  state: State
  /** What the summary says, in plain text (see `plain`). */
  says?: string[]
  not?: string[]
  /** Written after the commit: files git does not know. */
  untracked?: Record<string, string>
  env?: Record<string, string>
  /** File names Windows cannot hold. */
  posix?: boolean
}

const npm = (packages: Record<string, string>) =>
  JSON.stringify({ name: 'acme', lockfileVersion: 3, packages: { '': { name: 'acme' }, ...Object.fromEntries(Object.entries(packages).map(([name, version]) => [`node_modules/${name}`, { version }])) } })
const SOUND = npm({ 'is-odd': '3.0.1' })
const SIX = 'six==1.17.0\n'
const ERROR_PAGE = '{"message":"Not Found"}'
const WEB_PAGE = '<!DOCTYPE html>\n<html><body>502 Bad Gateway</body></html>\n'
const utf16 = (text: string) => Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, 'utf16le')])
const dep = (group: string, name: string, version: string) => `<dependency><groupId>${group}</groupId><artifactId>${name}</artifactId><version>${version}</version></dependency>`
const pom = (name: string, rest: string) => `<project><modelVersion>4.0.0</modelVersion><groupId>example.acme</groupId><artifactId>${name}</artifactId><version>1.0</version>${rest}</project>\n`
const SLF4J = dep('org.slf4j', 'slf4j-api', '2.0.13')

const count = (n: number) => ct('ci.deps.count').replace('%s', String(n))
const empty = (file: string) => `${file}: ${ct('ci.deps.empty')}`
const unread = (file: string) => `${file}: ${ct('ci.deps.unread')}`
const loose = (...entries: string[]) => ct('ci.deps.loose').replace('%s', entries.join(', '))
const passed = (n: number) => ct('ci.deps.passed').replace('%s', String(n))

/** A function: the words follow the language. */
export const cases = (): Record<string, Case> => ({
  'a sound list': { files: { 'package-lock.json': SOUND }, state: 'pass', says: [`package-lock.json: ${count(1)}`] },
  'no list at all': { files: { 'README.md': '# Acme\n', 'package.json': '{"name":"acme"}' }, state: 'skip' },
  'a high risk': { files: { 'package-lock.json': npm({ lodash: '4.17.4', 'is-odd': '3.0.1' }) }, state: 'fail', says: [ct('ci.deps.failed'), count(2)], not: [ct('ci.deps.passed').split('%s')[0]!] },
  // T-264: these have no score. Anything else without a score does not block.
  'packages known to be malicious': {
    files: { 'package-lock.json': npm({ chalk: '5.6.1', 'is-odd': '3.0.1' }), 'web/package-lock.json': npm({ '@ctrl/tinycolor': '4.1.1' }) },
    state: 'fail',
    says: [ct('ci.deps.malicious').replace('%s', 'chalk 5.6.1 (MAL-2025-46969); @ctrl/tinycolor 4.1.1 (MAL-2025-47141)'), ct('ci.deps.maliciousFix'), count(2)],
    not: [ct('ci.deps.passed').split('%s')[0]!, ct('ci.deps.failed'), ct('ci.deps.fix'), ct('ci.deps.low').split('%s')[1]!],
  },
  'a known problem without a score that is not malicious': { files: { 'Cargo.lock': 'version = 3\n\n[[package]]\nname = "ansi_term"\nversion = "0.12.1"\nsource = "registry+https://github.com/rust-lang/crates.io-index"\n' }, state: 'pass', says: [ct('ci.deps.low').replace('%s', '1').replace('%s', 'ansi_term 0.12.1 (RUSTSEC-2021-0139)')] },
  // B1: nothing in these is broken.
  'Maven with several modules': {
    files: { 'pom.xml': pom('shop', '<packaging>pom</packaging><modules><module>core</module><module>web</module></modules>'), 'core/pom.xml': pom('core', `<dependencies>${SLF4J}</dependencies>`), 'web/pom.xml': pom('web', `<dependencies>${dep('example.acme', 'core', '1.0')}${SLF4J}</dependencies>`) },
    state: 'partly',
    says: [empty('pom.xml'), `core/pom.xml: ${count(1)}\n`, `web/pom.xml: ${count(2)} ${ct('ci.deps.direct')}`, ct('ci.deps.directFix')],
  },
  'a private package': {
    files: { 'requirements.txt': SIX + 'acme-internal-kit-zz==1.0.0\n', 'api/requirements.txt': 'pytz==2026.1\n' },
    state: 'partly',
    says: [`\n- requirements.txt: ${count(2)} ${ct('ci.deps.direct')}`, `api/requirements.txt: ${count(1)}\n`],
  },
  // B2, B4 and the other files the scanner passes over without a word.
  'an error page as package-lock.json': { files: { 'package-lock.json': ERROR_PAGE }, state: 'partly', says: [ct('ci.deps.nothing'), empty('package-lock.json'), ct('ci.deps.emptyFix')], not: [ct('ci.deps.passed').split('%s')[0]!] },
  'damaged lists the scanner says nothing of, beside a good one': {
    files: {
      'ok/package-lock.json': SOUND, 'a/composer.lock': ERROR_PAGE, 'b/Pipfile.lock': ERROR_PAGE, 'c/pubspec.lock': ERROR_PAGE, 'd/yarn.lock': WEB_PAGE, 'e/uv.lock': '', 'f/Gemfile.lock': utf16('GEM\n  specs:\n    rack (2.0.1)\n'),
      'g/Gemfile.lock': 'GEM\n  remote: https://rubygems.org/\n  specs:\n<<<<<<< HEAD\n    rack (2.0.1)\n=======\n    rack (2.0.2)\n>>>>>>> acme\n\nDEPENDENCIES\n  rack\n', 'h/mix.lock': '%{\n  "plug": {:hex, :plug, "1.3',
    },
    state: 'partly',
    says: [`ok/package-lock.json: ${count(1)}`, ...['a/composer.lock', 'b/Pipfile.lock', 'c/pubspec.lock', 'd/yarn.lock', 'e/uv.lock', 'f/Gemfile.lock', 'g/Gemfile.lock', 'h/mix.lock'].map(empty)],
  },
  'a UTF-16 list that stops the look-up of all': {
    files: { 'api/gradle.lockfile': utf16('org.slf4j:slf4j-api:2.0.13=compileClasspath\n'), 'package-lock.json': npm({ lodash: '4.17.4' }) },
    state: 'fail',
    says: [ct('ci.deps.stopped').replace('%s', '127'), `api/gradle.lockfile: ${ct('ci.deps.unreadFix')}`],
    not: [ct('ci.deps.rerun')],
  },
  'sound lists with no packages': { files: { 'package-lock.json': npm({}), 'go.mod': 'module acme.example/shop\n\ngo 1.22\n', 'requirements.txt': '# none\n' }, state: 'partly', says: [empty('package-lock.json'), empty('go.mod'), empty('requirements.txt')] },
  'lists the scanner does not open': { files: { '.gitignore': 'web/\n', 'web/package-lock.json': npm({ lodash: '4.17.4' }), 'bun.lockb': 'x', 'requirements/base.txt': 'rsa==4.9.1\n', 'ok/package-lock.json': SOUND }, state: 'partly', says: [empty('web/package-lock.json'), empty('bun.lockb'), empty('requirements/base.txt')] },
  'lists the scanner says it could not read': {
    files: { 'a/package-lock.json': WEB_PAGE, 'b/package-lock.json': '', 'c/poetry.lock': ERROR_PAGE, 'ok/package-lock.json': SOUND },
    state: 'fail',
    says: [ct('ci.deps.broken'), unread('a/package-lock.json'), unread('b/package-lock.json'), unread('c/poetry.lock'), `ok/package-lock.json: ${count(1)}`, ct('ci.deps.unreadFix')],
  },
  'no list read, one of them damaged': { files: { 'package-lock.json': WEB_PAGE }, state: 'fail', says: [unread('package-lock.json')] },
  'a damaged list git does not know': { files: { 'package-lock.json': SOUND }, untracked: { 'acme-cache/package-lock.json': WEB_PAGE }, state: 'pass' },
  // B3: each line of requirements.txt.
  'requirements.txt, line by line': {
    files: { 'requirements.txt': `${SIX}django==\ndjango=2.0.0\ndjango==\${V}\ndjango @ https://acme:pw@files.acme.example/django-2.0.0.tar.gz\n-e git+https://github.com/acme/kit.git\nrsa>=4\n-r gone.txt\n--index-url https://acme:pw@pip.acme.example\n` },
    state: 'partly',
    says: [`requirements.txt: ${ct('ci.deps.count').split('%s')[0]}`, loose('django==', 'django=2.0.0', 'django==${V}', 'django @ https://...@files.acme.example/django-2.0.0.tar.gz', '-e git+https://github.com/acme/kit.git', 'rsa>=4', '-r gone.txt')],
    not: ['acme:pw', 'pip.acme.example'],
  },
  'requirements.txt, every way to write a version': {
    files: { 'requirements.txt': '# Acme\r\n-r more/base.txt\r\nSix == 1.17.0 ; python_version > "3"  # note\r\npytz==2026.01 \\\r\n  --hash=sha256:aaaa\r\n', 'more/base.txt': 'zope.interface==8.0\ntyping_extensions==4.15\n' },
    state: 'pass',
    not: ['more/base.txt'],
  },
  'requirements.txt that includes another list, and itself': { files: { 'requirements.txt': '-r requirements/base.txt\n-r requirements.txt\nidna==3.18\n', 'requirements/base.txt': SIX }, state: 'pass', says: [`\n- requirements.txt: ${count(2)}\n`], not: ['requirements/base.txt'] },
  // A list that includes another has lines of its own: a match among them does not make it a part of that other list.
  'a list that includes requirements.txt, and has a package of its own': {
    files: { 'requirements.txt': SIX, 'requirements/dev.txt': `-r ../requirements.txt\n${SIX}django==2.0.0\n` },
    state: 'partly',
    says: [passed(1), `\n- requirements/dev.txt: ${count(1)} ${loose('django==2.0.0')}\n`, `\n- requirements.txt: ${count(1)}\n`],
  },
  'the same without the package both have': {
    files: { 'requirements.txt': SIX, 'requirements/dev.txt': '-r ../requirements.txt\ndjango==2.0.0\n' },
    state: 'partly',
    says: [passed(1), `\n- requirements/dev.txt: ${count(1)} ${loose('django==2.0.0')}\n`, `\n- requirements.txt: ${count(1)}\n`],
  },
  'base, local and production': {
    files: { 'requirements.txt': '-r requirements/production.txt\n', 'requirements/base.txt': `${SIX}pytz==2026.1\n`, 'requirements/local.txt': '-r base.txt\nidna==3.18\nwerkzeug==2.0.0\npytest==8.3.4\n', 'requirements/production.txt': '-r base.txt\nidna==3.18\n' },
    state: 'partly',
    says: [passed(3), `\n- requirements/local.txt: ${count(3)} ${loose('werkzeug==2.0.0', 'pytest==8.3.4')}\n`, `\n- requirements.txt: ${count(3)}\n`],
    not: ['requirements/base.txt'],
  },
  'base, local and production with nothing left unchecked': {
    files: { 'requirements.txt': '-r requirements/production.txt\n', 'requirements/base.txt': `${SIX}pytz==2026.1\n`, 'requirements/local.txt': '-r base.txt\nidna==3.18\n', 'requirements/production.txt': '-r base.txt\nidna==3.18\n', 'requirements/test.txt': '-r base.txt\n' },
    state: 'pass',
    says: [passed(3), `\n- requirements/local.txt: ${count(3)}\n`, `\n- requirements/test.txt: ${count(2)}\n`, `\n- requirements.txt: ${count(3)}\n`],
    not: ['requirements/base.txt'],
  },
  'a list included by another, with a line that matches nothing': {
    files: { 'requirements.txt': '-r requirements/base.txt\n', 'requirements/base.txt': `${SIX}rsa>=4\n`, 'requirements/notes.txt': '# none\n' },
    state: 'partly',
    says: [`\n- requirements.txt: ${ct('ci.deps.count').split('%s')[0]}`, `\n- requirements/base.txt: ${count(1)} ${loose('rsa>=4')}\n`, empty('requirements/notes.txt')],
  },
  'requirements.txt with many lines that match nothing': { files: { 'requirements.txt': SIX + Array.from({ length: 22 }, (_, n) => `-e ./kit-${n}\n`).join('') }, state: 'partly', says: [`${count(1)} ${loose(Array.from({ length: 20 }, (_, n) => `-e ./kit-${n}`).join(', ') + ct('ci.deps.more').replace('%s', '2'))}`], not: ['kit-20'] },
  'versions that are not exact, and a commit': {
    files: { 'pom.xml': pom('shop', `<dependencies>${dep('org.slf4j', 'slf4j-api', 'LATEST')}</dependencies>`), 'composer.lock': JSON.stringify({ packages: [{ name: 'acme/kit', version: 'dev-main' }], 'packages-dev': [] }), 'api/requirements.txt': 'six<=1.17.0\n', 'web/package-lock.json': JSON.stringify({ name: 'acme', lockfileVersion: 1, dependencies: { kit: { version: 'git+ssh://git@github.com/acme/kit.git#da39a3ee5e6b4b0d3255bfef95601890afd80709' } } }) },
    state: 'partly',
    says: [`${empty('pom.xml')} ${loose('org.slf4j:slf4j-api')}`, `${empty('composer.lock')} ${loose('acme/kit')}`, `${empty('api/requirements.txt')} ${loose('six<=1.17.0')}`, `web/package-lock.json: ${count(1)}\n`],
  },
  'a list that starts with a hidden mark, which ends up in a name': { files: { 'yarn.lock': '\ufeff"is-odd@npm:3.0.1":\n  version: 3.0.1\n  resolution: "is-odd@npm:3.0.1"\n\n"is-number@npm:6.0.0":\n  version: 6.0.0\n  resolution: "is-number@npm:6.0.0"\n' }, state: 'partly', says: [`yarn.lock: ${count(1)} ${ct('ci.deps.loose').split('%s')[0]}`] },
  'a .csproj with its packages.lock.json': { files: { 'Acme.csproj': '<Project><ItemGroup><PackageReference Include="Newtonsoft.Json" Version="13.0.3" /></ItemGroup></Project>\n', 'packages.lock.json': JSON.stringify({ version: 1, dependencies: { 'net8.0': { 'Newtonsoft.Json': { type: 'Direct', requested: '[13.0.3, )', resolved: '13.0.3', contentHash: 'aaaa' } } } }) }, state: 'pass', says: [`Acme.csproj: ${count(1)}\n`, `packages.lock.json: ${count(1)}\n`] },
  'a .csproj names only its direct packages': { files: { 'Acme.csproj': '<Project><ItemGroup><PackageReference Include="Newtonsoft.Json" Version="13.0.3" /></ItemGroup></Project>\n', 'Plain.csproj': '<Project></Project>\n' }, state: 'partly', says: [`Acme.csproj: ${count(1)} ${ct('ci.deps.direct')}`], not: ['Plain.csproj'] },
  // The scanner itself is downloaded all the same: only what it asks gets no answer.
  'nothing could be looked up': { files: { 'package-lock.json': npm({ lodash: '4.17.4' }) }, env: { https_proxy: 'http://127.0.0.1:9', no_proxy: 'github.com,githubusercontent.com' }, state: 'fail', says: [ct('ci.deps.stopped').replace('%s', '127'), ct('ci.deps.rerun')], not: [count(1)] },
  // Sound lists: their names are printed as well (T-247). The old form of a command counts anywhere in a line.
  'a folder named like a command in the old form': { files: { '##[error]x/package-lock.json': SOUND, 'a ##[stop-commands]x/requirements.txt': SIX }, state: 'pass', says: [`##[error]x/package-lock.json: ${count(1)}`, `a ##[stop-commands]x/requirements.txt: ${count(1)}`] },
  'folders named like a command, with sound lists': {
    posix: true,
    files: { '::stop-commands::x/package-lock.json': SOUND, ' ::error::x/requirements.txt': SIX, '\r::error::y/package-lock.json': SOUND },
    state: 'pass',
    says: [`::stop-commands::x/package-lock.json: ${count(1)}`, `::error::x/requirements.txt: ${count(1)}`, `::error::y/package-lock.json: ${count(1)}`],
  },
  'names made to mislead': {
    posix: true,
    files: Object.fromEntries(['n\nError running x extractor: y', 'q"u\'o', '%0A::error::x', '$(touch PWNED)', '`touch PWNED`', 'a|b', 'c: d, e', '<b>%s', '\n::stop-commands::x'].flatMap(name => [[`${name}/package-lock.json`, WEB_PAGE], [`${name}/requirements.txt`, WEB_PAGE]])),
    state: 'fail',
    says: ['q"u\'o', '%0A::error::x', '$(touch PWNED)', '`touch PWNED`', 'a|b', 'c: d, e', '<b>%s', ' ::stop-commands::x'].flatMap(name => [unread(`${name}/package-lock.json`), empty(`${name}/requirements.txt`)]).concat(empty('n Error running x extractor: y/package-lock.json')),
  },
  // Read as pip reads it (pip/_internal/req/req_file.py): no package goes without a word.
  'a comment that ends in a backslash, before a package': {
    files: { 'requirements.txt': `${SIX}# tools live in C:\\acme\\\nacme-kit @ git+https://github.com/acme/kit.git\n` },
    state: 'partly',
    says: [passed(1), `\n- requirements.txt: ${count(1)} ${loose('acme-kit @ git+https://github.com/acme/kit.git')}\n`],
  },
  'lines that end in a carriage return alone': {
    files: { 'requirements.txt': SIX, 'api/requirements.txt': '# Acme\rsix==1.17.0\racme-kit @ git+https://github.com/acme/kit.git\r' },
    state: 'partly',
    says: [passed(1), `\n- api/requirements.txt: ${count(1)} ${loose('acme-kit @ git+https://github.com/acme/kit.git')}\n`, `\n- requirements.txt: ${count(1)}\n`],
  },
  'a comment in the middle of a continued line': {
    files: { 'requirements.txt': 'six==1.17.0 \\\n# pinned \\\nacme-kit @ git+https://github.com/acme/kit.git\n' },
    state: 'partly',
    says: [passed(1), `\n- requirements.txt: ${count(1)} ${loose('acme-kit @ git+https://github.com/acme/kit.git')}\n`],
  },
  'a continued line with its hashes': { files: { 'requirements.txt': 'six==1.17.0 \\\n    --hash=sha256:aaaa \\\n    --hash=sha256:bbbb\n' }, state: 'pass', says: [passed(1), `\n- requirements.txt: ${count(1)}\n`] },
  // Only PyPI takes -, _ and . for the same in a name.
  'two npm names that differ in a sign only': { files: { 'package-lock.json': npm({ 'object-assign': '4.1.0', 'object.assign': '4.1.0' }) }, state: 'pass', says: [passed(2), `\n- package-lock.json: ${count(2)}\n`] },
  // T-277: pip reads every option on a line. One that installs nothing does not hide the include or editable after it.
  'an include after another option on one line': {
    files: { 'requirements.txt': `${SIX}--pre -r requirements/base.txt\n--index-url=https://pypi.org/simple --requirement requirements/base.txt\n-r requirements/base.txt --pre\n`, 'requirements/base.txt': SIX },
    state: 'pass',
    says: [passed(1), `\n- requirements.txt: ${count(1)}\n`],
    not: ['requirements/base.txt'],
  },
  'a package in a list included after another option': {
    files: { 'requirements.txt': `${SIX}--pre -r base.txt\n`, 'base.txt': 'acme-kit @ git+https://github.com/acme/kit.git\n' },
    state: 'partly',
    says: [passed(1), `\n- requirements.txt: ${count(1)} ${loose('acme-kit @ git+https://github.com/acme/kit.git')}\n`],
  },
  'an editable or an unreadable include after another option': {
    files: { 'requirements.txt': `${SIX}-i https://pypi.org/simple -e git+https://github.com/acme/kit.git\n--pre --editable=./kit\n-ihttps://pypi.org/simple -e./kit2\n--no-index --ed ./kit3\n--index-url https://pypi.org/simple -r gone.txt\n--pre --requirem gone.txt\n` },
    state: 'partly',
    says: [passed(1), `\n- requirements.txt: ${count(1)} ${loose('-i https://pypi.org/simple -e git+https://github.com/acme/kit.git', '--pre --editable=./kit', '-ihttps://pypi.org/simple -e./kit2', '--no-index --ed ./kit3', '--index-url https://pypi.org/simple -r gone.txt', '--pre --requirem gone.txt')}\n`],
  },
  'options that install nothing': {
    files: {
      'requirements.txt': `${SIX}--pre\n-i https://pypi.org/simple\n--extra-index-url=https://acme.example/acme-e/-r/simple\n-f https://acme.example/kit-e%20-r/\n--find-links "./acme -e wheels"\n--trusted-host acme.example --no-index\n--no-binary acme-e\n--only-binary :all: --prefer-binary\n--hash=sha256:aaaa\n-c constraints.txt\n--constraint=constraints.txt --require-hashes\n`,
      'constraints.txt': SIX,
    },
    state: 'pass',
    says: [passed(1), `\n- requirements.txt: ${count(1)}\n`],
  },
  // pip joins continued lines with nothing between, and takes every backslash at the end.
  'a name split over two lines': { files: { 'requirements.txt': SIX, 'requirements/dev.txt': 'si\\\nx==1.17.0\n' }, state: 'pass', says: [passed(1), `\n- requirements/dev.txt: ${count(1)}\n`] },
  'two backslashes at the end of a line': { files: { 'requirements.txt': SIX, 'requirements/dev.txt': 'si\\\\\nx==1.17.0\n' }, state: 'pass', says: [passed(1), `\n- requirements/dev.txt: ${count(1)}\n`] },
  'lines that end where Python ends them': {
    files: { 'requirements.txt': SIX, 'requirements/dev.txt': '# Acme\vsix==1.17.0\facme-kit @ git+https://github.com/acme/kit.git\u2028acme-tool>=1\n' },
    state: 'partly',
    says: [passed(1), `\n- requirements/dev.txt: ${count(1)} ${loose('acme-kit @ git+https://github.com/acme/kit.git', 'acme-tool>=1')}\n`],
  },
})

/** The summary as a reader sees it. */
export const plain = (text: string) => text.replace(/&#(\d+);/g, (_, code: string) => String.fromCharCode(Number(code)))

export function write(dir: string, files: Record<string, string | Buffer>): void {
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, file)), { recursive: true })
    writeFileSync(join(dir, file), text)
  }
}

/** The Acme project of one case, in `root`. */
export function acme(root: string, one: Case): string {
  const dir = mkdtempSync(join(root, 'acme-'))
  git(dir, 'init', '-q', '-b', 'main')
  git(dir, 'config', 'user.name', 'Acme Dev')
  git(dir, 'config', 'user.email', 'dev@acme.example')
  git(dir, 'config', 'core.autocrlf', 'false')
  write(dir, one.files)
  git(dir, 'add', '-A', '-f')
  git(dir, 'commit', '-q', '-m', 'Acme')
  write(dir, one.untracked ?? {})

  return dir
}

/** The package step in `dir`, as GitHub would run it. */
export function runPackages(bash: string, step: Step, words: Record<string, string>, root: string, dir: string, env: Record<string, string> = {}) {
  const temp = mkdtempSync(join(root, 'runner-'))
  const summary = join(temp, 'summary.md')
  const script = join(temp, 'step.sh')
  writeFileSync(summary, '')
  writeFileSync(script, step.run!)
  const out = spawnSync(bash, ['--noprofile', '--norc', '-eo', 'pipefail', script], { cwd: dir, env: { ...process.env, ...words, ...step.env, GITHUB_STEP_SUMMARY: summary, RUNNER_TEMP: temp, ...env }, encoding: 'utf8', windowsHide: true, maxBuffer: 1e9 })

  return { code: out.status, stdout: out.stdout, stderr: out.stderr, summary: readFileSync(summary, 'utf8'), temp }
}

export function expectCase(one: Pick<Case, 'state' | 'says' | 'not'>, out: ReturnType<typeof runPackages>): void {
  const all = `${out.summary}\n${out.stdout}\n${out.stderr}`
  const state = { pass: ct('ci.pass'), partly: ct('ci.deps.partly'), fail: ct('ci.fail'), skip: ct('ci.skip') }[one.state]
  assert.ok(out.summary.startsWith(`| ${ct('ci.deps.step')} | ${state} | `), all)
  assert.equal(out.code, one.state === 'fail' ? 1 : 0, all)
  // One row of five cells, whatever a name holds.
  assert.equal(out.summary.split('\n')[0]!.split('|').length, 7, all)
  if (one.state === 'skip') assert.ok(out.summary.includes(ct('ci.deps.none')), all)
  for (const text of one.says ?? []) assert.ok(plain(out.summary).includes(text), `${JSON.stringify(text)} is not said\n${all}`)
  for (const text of one.not ?? []) assert.ok(!plain(out.summary).includes(text) && !out.stdout.split('\n').some(line => line.startsWith('::') && line.includes(text)), `${JSON.stringify(text)} is said\n${all}`)
}
