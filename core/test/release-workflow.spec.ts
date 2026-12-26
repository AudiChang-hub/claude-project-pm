/**
 * The release workflow, read as GitHub reads it. A version tag builds, tests and publishes; started by hand
 * (workflow_dispatch) it only builds and tests, and leaves the five programs and SHA256SUMS as the run's artifacts, so
 * someone can download one from the web and see what Windows and macOS really say, before anything is published.
 */
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { describe, test } from 'node:test'
import { gzipSync } from 'node:zlib'

import { parse } from 'yaml'

type Step = { name?: string; uses?: string; run?: string; if?: string; with?: Record<string, unknown> }
type Job = { if?: string; needs?: string | string[]; permissions?: Record<string, string>; strategy?: { matrix?: { include?: { asset: string }[] } }; steps: Step[] }
type Workflow = { on: Record<string, unknown>; permissions?: Record<string, string>; jobs: Record<string, Job> }

const flow = parse(readFileSync(new URL('../../.github/workflows/release.yml', import.meta.url), 'utf8')) as Workflow
/** The condition that holds only for a pushed version tag: never for a run started by hand, whatever ref it names. */
const isTagPush = (condition: string | undefined) => !!condition && /github\.event_name\s*==\s*'push'/.test(condition) && /startsWith\(\s*github\.ref\s*,\s*'refs\/tags\/v'\s*\)/.test(condition)
const publishes = (job: Job) => job.steps.some(s => /\bgh\s+release\b|\bnpm\s+publish\b/.test(s.run ?? ''))

describe('the release workflow (T-37: a build to try before publishing)', () => {
  test('starts on a version tag, and by hand', () => {
    assert.deepEqual((flow.on.push as { tags: string[] }).tags, ['v*'])
    assert.ok('workflow_dispatch' in flow.on, Object.keys(flow.on).join(', '))
    assert.deepEqual(flow.permissions, { contents: 'read' })
  })

  test('every test run on GitHub has the limit `npm test` gives each test, so that one that hangs is named (T-125)', () => {
    const limitOf = (command: string) => / --test-timeout=(\d+) /.exec(command)?.[1]
    const { scripts } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { scripts: { test: string } }
    for (const file of ['core.yml', 'release.yml']) {
      const { jobs } = parse(readFileSync(new URL(`../../.github/workflows/${file}`, import.meta.url), 'utf8')) as Workflow
      const runs = Object.values(jobs).flatMap(job => job.steps.flatMap(step => (step.run ?? '').split('\n').filter(line => / --test\b/.test(line))))
      assert.ok(runs.length >= 2, file)
      for (const line of runs) assert.equal(limitOf(line), limitOf(scripts.test), `${file}: ${line}`)
    }
  })

  test('only a pushed tag publishes: the GitHub release and npm', () => {
    const publishing = Object.entries(flow.jobs).filter(([, job]) => publishes(job))
    assert.deepEqual(publishing.map(([name]) => name).sort(), ['npm', 'release'])
    for (const [name, job] of publishing) assert.ok(isTagPush(job.if), `${name}: if is ${job.if}`)
    // Write rights only where it publishes.
    for (const [name, job] of Object.entries(flow.jobs)) {
      const rights = Object.entries(job.permissions ?? {}).filter(([, level]) => level === 'write')
      if (!publishing.some(([n]) => n === name)) assert.deepEqual(rights, [], name)
    }
  })

  test('by hand, the five programs and SHA256SUMS are left as artifacts', () => {
    const build = flow.jobs.build!
    assert.equal(build.if, undefined)
    const assets = build.strategy!.matrix!.include!.map(one => one.asset)
    assert.deepEqual(assets.sort(), ['project-pm-linux-arm64', 'project-pm-linux-x64', 'project-pm-macos-arm64', 'project-pm-macos-x64', 'project-pm-windows-x64.exe'])
    assert.ok(build.steps.some(s => s.uses?.startsWith('actions/upload-artifact@') && s.with?.name === '${{ matrix.asset }}'))
    const sums = Object.entries(flow.jobs).find(([, job]) => job.steps.some(s => s.uses?.startsWith('actions/upload-artifact@') && s.with?.name === 'SHA256SUMS'))
    assert.ok(sums, 'no job uploads SHA256SUMS')
    const [name, job] = sums
    assert.equal(job.if, undefined, `${name} must run by hand too`)
    assert.ok(job.steps.some(s => /sha256sum\b.*>\s*SHA256SUMS/.test(s.run ?? '')), name)
    assert.ok(!publishes(job), name)
  })

  test('a run by hand is not held by the tag check: the tag is checked only on a tag, the program against package.json', () => {
    const build = flow.jobs.build!
    for (const s of build.steps.filter(one => /GITHUB_REF_NAME/.test(one.run ?? ''))) assert.match(s.if ?? '', /github\.ref_type\s*==\s*'tag'/, s.name)
    const tested = build.steps.find(s => /--version/.test(s.run ?? ''))
    assert.ok(tested?.run?.includes('package.json'), tested?.run)
  })

  test('a tag must match the core\'s version and the mod\'s, which are one (D7)', () => {
    const check = flow.jobs.build!.steps.find(s => /GITHUB_REF_NAME/.test(s.run ?? '') && /package\.json/.test(s.run ?? ''))
    assert.ok(check?.run?.includes('.claude-plugin/plugin.json'), check?.run)
    const read = (path: string) => (JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8')) as { version: string }).version
    assert.equal(read('../../.claude-plugin/plugin.json'), read('../package.json'))
  })

  test('one exact Node builds and tests the program, not whichever 24 the runner has (T-103)', () => {
    const core = parse(readFileSync(new URL('../../.github/workflows/core.yml', import.meta.url), 'utf8')) as Workflow
    const setups = [flow.jobs.build!, flow.jobs.npm!, core.jobs.test!].map(job => job.steps.find(s => s.uses?.startsWith('actions/setup-node@'))?.with)
    // The path is from the repository's root: working-directory does not reach an action.
    assert.deepEqual(setups.map(one => [one?.['node-version'], one?.['node-version-file']]), setups.map(() => [undefined, 'core/.node-version']))
    assert.match(readFileSync(new URL('../.node-version', import.meta.url), 'utf8'), /^\d+\.\d+\.\d+\n$/)
  })
})

/** The version of the Node in the programs, and the name its LICENSE has in the release. */
const NODE = readFileSync(new URL('../.node-version', import.meta.url), 'utf8').trim()
const LICENSE = `node-v${NODE}-LICENSE.txt`
const PROGRAMS = ['project-pm-linux-arm64', 'project-pm-linux-x64', 'project-pm-macos-arm64', 'project-pm-macos-x64', 'project-pm-windows-x64.exe']
const sha256 = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex')

/** git's own bash on Windows (not WSL's), bash elsewhere. */
const bashPath = () => (process.platform === 'win32' ? join(execFileSync('git', ['--exec-path'], { encoding: 'utf8' }).trim(), '..', '..', '..', 'bin', 'bash.exe') : 'bash')

describe("Node.js's LICENSE goes with the programs, which contain Node.js (T-131)", () => {
  /** Runs `job`'s SHA256SUMS step as GitHub does (`bash -e`), with `files` downloaded; a program in gh's place says what it is asked to publish. */
  const sums = (job: string, files: string[]) => {
    const root = mkdtempSync(join(tmpdir(), 'pm-release-'))
    try {
      for (const dir of ['bin', 'core', 'release', '.github']) mkdirSync(join(root, dir))
      writeFileSync(join(root, 'core', '.node-version'), `${NODE}\n`)
      writeFileSync(join(root, '.github', 'release-notes.md'), 'Acme {{VERSION}}\n')
      for (const file of files) writeFileSync(join(root, 'release', file), `Acme ${file}`)
      const program = (name: string, script: string) => {
        writeFileSync(join(root, 'bin', name), `#!/usr/bin/env bash\n${script}\n`)
        chmodSync(join(root, 'bin', name), 0o755)
      }
      program('gh', 'printf "%s\\n" "$@" > ../gh.txt')
      // The step runs on Linux; a Mac may have no sha256sum.
      if (process.platform === 'darwin') program('sha256sum', 'exec shasum -a 256 "$@"')
      writeFileSync(join(root, 'step.sh'), flow.jobs[job]!.steps.find(s => /sha256sum/.test(s.run ?? ''))!.run!)
      const path = Object.keys(process.env).find(key => key.toUpperCase() === 'PATH') ?? 'PATH'
      const env = { ...process.env, [path]: `${join(root, 'bin')}${delimiter}${process.env[path]}`, GITHUB_REF_NAME: 'v1.0.0', GITHUB_REPOSITORY: 'acme/acme' }
      const ran = spawnSync(bashPath(), ['--noprofile', '--norc', '-e', join(root, 'step.sh')], { cwd: root, env, encoding: 'utf8', windowsHide: true })
      const asked = join(root, 'gh.txt')

      return { code: ran.status, said: ran.stdout + ran.stderr, sums: readFileSync(join(root, 'release', 'SHA256SUMS'), 'utf8'), published: existsSync(asked) ? readFileSync(asked, 'utf8').trim().split('\n') : null }
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  }

  for (const job of ['checksums', 'release'])
    test(`${job}: SHA256SUMS covers it, and without it, or with another version's, the job fails and publishes nothing`, () => {
      const whole = sums(job, [...PROGRAMS, LICENSE])
      assert.equal(whole.code, 0, whole.said)
      assert.deepEqual(whole.sums.trim().split('\n').map(line => line.split(/ [ *]/)), [...PROGRAMS, LICENSE].map(file => [sha256(`Acme ${file}`), file]))
      if (job === 'release') assert.deepEqual(whole.published?.slice(-7), [...PROGRAMS, LICENSE, 'SHA256SUMS'])
      for (const files of [PROGRAMS, [...PROGRAMS, 'node-v0.0.1-LICENSE.txt']]) {
        const short = sums(job, files)
        assert.notEqual(short.code, 0, short.said)
        assert.ok(short.said.includes(LICENSE), short.said)
        assert.equal(short.published, null)
      }
      // The version is read from the repository, which the job must have; everything it needs comes from the build.
      assert.ok(flow.jobs[job]!.steps.some(s => s.uses?.startsWith('actions/checkout@')))
      assert.equal(flow.jobs[job]!.needs, 'build')
    })

  test('the build of a program that is released takes it, with the Node that becomes the program, and leaves it as an artifact', () => {
    const { steps, strategy } = flow.jobs.build!
    const taken = steps.findIndex(s => s.run === 'node scripts/node-license.mjs ../release')
    assert.ok(taken > steps.findIndex(s => s.uses?.startsWith('actions/setup-node@')))
    const left = steps.find(s => s.uses?.startsWith('actions/upload-artifact@') && s.with?.path === 'release/node-v*-LICENSE.txt')
    assert.equal(left?.with?.['if-no-files-found'], 'error')
    for (const s of [steps[taken]!, left!]) {
      const asset = /^matrix\.asset == '(.+)'$/.exec(s.if ?? '')?.[1]
      assert.ok(strategy!.matrix!.include!.some(one => one.asset === asset), s.if)
      assert.equal((s as { 'continue-on-error'?: unknown })['continue-on-error'], undefined)
    }
  })

  test("it is the official archive's: another SHA-256 or none, another Node, or no LICENSE fails", async () => {
    type Take = (from: { version: string; node: Buffer; get: (url: string) => Promise<Buffer> }) => Promise<Buffer>
    const { nodeLicense } = (await import(new URL('../scripts/node-license.mjs', import.meta.url).href)) as { nodeLicense: Take }
    const node = Buffer.from('the Acme Node'.repeat(100))
    const text = 'Acme license\n'.repeat(60)
    const tar = (files: Record<string, Buffer | string>) =>
      gzipSync(
        Buffer.concat([
          ...Object.entries(files).flatMap(([name, content]) => {
            const head = Buffer.alloc(512)
            head.write(name, 0)
            head.write(Buffer.byteLength(content).toString(8).padStart(11, '0'), 124)
            const body = Buffer.alloc(Math.ceil(Buffer.byteLength(content) / 512) * 512)
            Buffer.from(content).copy(body)
            return [head, body]
          }),
          Buffer.alloc(1024),
        ]),
      )
    const folder = 'node-v1.2.3-linux-x64'
    const good = tar({ [`${folder}/bin/node`]: node, [`${folder}/LICENSE`]: text })
    const take = (archive: Buffer, { sum = sha256(archive), name = `${folder}.tar.gz`, running = node } = {}) => {
      const site: Record<string, Buffer> = { 'https://nodejs.org/dist/v1.2.3/SHASUMS256.txt': Buffer.from(`${sha256('x')}  other.tar.gz\n${sum}  ${name}\n`), [`https://nodejs.org/dist/v1.2.3/${folder}.tar.gz`]: archive }
      return nodeLicense({ version: '1.2.3', node: running, get: async url => site[url] ?? assert.fail(url) })
    }
    assert.equal((await take(good)).toString(), text)
    await assert.rejects(take(good, { sum: sha256('another') }), /has the SHA-256/)
    await assert.rejects(take(good, { name: `${folder}.tar.xz` }), /gives no SHA-256 for/)
    await assert.rejects(take(good, { running: Buffer.from('another Node') }), /is not the one in/)
    await assert.rejects(take(tar({ [`${folder}/bin/node`]: node })), /has no node-v1\.2\.3-linux-x64\/LICENSE/)
    await assert.rejects(take(tar({ [`${folder}/bin/node`]: node, [`${folder}/LICENSE`]: '' })), /is empty/)
  })
})
