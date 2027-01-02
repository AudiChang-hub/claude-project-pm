/**
 * The gates before an acceptance round (scripts/qa-ready.mjs and gate-checks.mjs, T-305), on a made-up repository: each
 * gate stops a planted mistake and lets an honest change through. GitHub is stood in for; nothing is pushed or started.
 */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { after, before, describe, test } from 'node:test'

const load = (name: string) => import(new URL(`../../scripts/${name}`, import.meta.url).href)
const { main } = await load('qa-ready.mjs')
const { greenFor, leftovers, weakenedTests } = await load('gate-checks.mjs')

const CART_TEST = "import { expect, test } from 'claude-code/testing'\nimport { total } from '../hooks/cart'\ntest('adds up', () => {\n  expect(total([1, 2])).toEqual(\n    3,\n  )\n})\ntest('in the engine', { timeoutMs: 20_000 }, async ($, on) => { expect(1).toBe(1) })\n"
const FILES: Record<string, string> = {
  '.github/workflows/ci.yml': "env:\n  CLAUDE_CODE_VERSION: ${{ inputs.claude_code_version || '2.1.328' }}\n",
  'hooks/register.tsx': "import './view'\nimport './cart'\n",
  'hooks/view.ts': 'export const view = 1\n',
  'hooks/cart.ts': 'export const total = (all) => all.reduce((a, b) => a + b, 0)\n',
  'tests/cart.test.ts': CART_TEST,
  'tests/view.test.ts': "import { test } from 'claude-code/testing'\ntest('draws', async ($, on) => {})\n",
  'core/src/main.ts': "import './price'\n",
  'core/src/price.ts': 'export const price = 1\n',
  'core/src/web/app.js': 'void 0\n',
  'core/test/price.spec.ts': "import { test } from 'node:test'\nimport '../src/price'\ntest('price', () => {})\n",
  'core/test/start.spec.ts': "import { test } from 'node:test'\nserverCommand('mcp')\ntest('starts', { timeout: 10_000 }, () => {})\n",
  'core/test/other.spec.ts': "import { test } from 'node:test'\ntest('other', () => {})\n",
}

let root: string
let base: string
let ledger: string

const git = (...args: string[]) => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', windowsHide: true }).trim()
const put = (files: Record<string, string | null>) => {
  for (const [name, text] of Object.entries(files)) {
    const path = join(root, name)
    mkdirSync(dirname(path), { recursive: true })
    if (text === null) rmSync(path)
    else writeFileSync(path, text)
  }
  git('add', '-A', '-f')
  git('commit', '-qm', 'acme')
}
/** A commit of `files` on top of the base, which stays where it is. */
const change = (files: Record<string, string | null>) => {
  git('checkout', '-qf', base)
  put(files)

  return git('rev-parse', 'HEAD')
}

type Run = { sha: string; status?: string; conclusion?: string; core?: string[]; mod?: string[]; version?: string; ms?: number }
/** `gh` as the gate uses it, over the runs given, newest first. */
const github = (...runs: Run[]) => (args: string[]) => {
  if (args[1] === 'list') return JSON.stringify(runs.map((run, i) => ({ databaseId: i, headSha: run.sha, status: run.status ?? 'completed', conclusion: run.conclusion ?? 'success', createdAt: `2027-01-0${9 - i}` })))
  const run = runs[Number(args[2])]!
  const names = ['ubuntu', 'macos', 'windows'].flatMap(system => [`core (${system}-latest)`, `mod (${system}-latest)`])
  if (args.includes('--json')) return JSON.stringify({ jobs: names.map(name => ({ name, conclusion: 'success' })) })
  const row = (job: string, line: string) => `${job}\tstep\t2027-01-02T00:00:00.0000000Z ${line}`
  const plan = [`core=${(run.core ?? []).join(' ')}`, `mod=${(run.mod ?? []).join(' ')}`, 'systems=["ubuntu-latest","macos-latest","windows-latest"]']

  return [
    ...plan.map(line => row('plan', line)),
    ...names.flatMap(job =>
      job.startsWith('mod')
        ? [row(job, `${run.version ?? '2.1.328'} (Claude Code)`), ...(run.mod ?? []).flatMap(file => [row(job, job.includes('windows') ? `tests\\${file}:` : `tests/${file}:`), row(job, `(pass) in the engine [${run.ms ?? 12}ms]`)])]
        : [row(job, '▶ a suite'), row(job, `  ✔ starts (${run.ms ?? 12}.5ms)`), row(job, '✔ a suite (900000ms)')],
    ),
  ].join('\n')
}

const ready = (sha: string, more: string[] = [], gh = github()) => {
  let said = ''
  const code = main(['7', '--range', `${base}..${sha}`, '--ledger', ledger, ...more], { cwd: root, gh, out: (text: string) => (said += `${text}\n`) })

  return { code, said }
}

describe('the gates before an acceptance round (T-305)', () => {
  before(() => {
    root = realpathSync(mkdtempSync(join(tmpdir(), 'pm-ready-')))
    git('init', '-q')
    git('config', 'user.name', 'Acme')
    git('config', 'user.email', 'dev@acme.test')
    git('config', 'core.autocrlf', 'false')
    put(FILES)
    base = git('rev-parse', 'HEAD')
    ledger = join(root, '.git', 'ledger.json')
    writeFileSync(ledger, JSON.stringify({ ledger: [{ id: 7, text: 'Acme cart', criteria: 'The total is right.', note: 'DEVELOPER SAYS IT WORKS' }] }))
  })
  after(() => rmSync(root, { recursive: true, force: true }))

  test('the affected tests come from the files, and a whole group where imports cannot tell', () => {
    const one = ready(change({ 'core/src/price.ts': 'export const price = 2\n' })).said
    assert.match(one, /core: price start\n/)
    assert.doesNotMatch(one, /mod: /)
    // The engine loads every hook: a test that runs in it is picked though it imports nothing of the file.
    assert.match(ready(change({ 'hooks/view.ts': 'export const view = 2\n' })).said, /mod: cart view\n/)
    const web = ready(change({ 'core/src/web/app.js': 'void 1\n' })).said
    assert.match(web, /整組 core：打包或安裝時帶進程式的檔案/)
    assert.match(web, /core: other price start\n/)
  })

  test('green is for exactly this commit, finished, with every test, and the oldest Claude Code', () => {
    const sha = change({ 'hooks/cart.ts': 'export const total = () => 3\n' })
    const green = { sha, mod: ['cart.test.ts', 'view.test.ts'] }
    const held = (...runs: Run[]) => {
      const got = ready(sha, ['--check'], github(...runs))
      assert.equal(got.code, 1, got.said)
      assert.doesNotMatch(got.said, /# 驗收派工單/)

      return got.said
    }
    assert.match(held(), /別的 commit 的結果不算/)
    assert.match(held({ ...green, sha: base }), /別的 commit 的結果不算/)
    assert.match(held({ ...green, conclusion: 'cancelled' }), /結論是 cancelled/)
    assert.match(held({ ...green, status: 'in_progress' }), /還沒跑完/)
    assert.match(held({ ...green, mod: ['cart.test.ts'] }), /沒有跑過：view\.test\.ts/)
    assert.match(held({ ...green, version: '2.1.358' }), /要 2\.1\.328/)
    // A newer red run is not outweighed by an older green one.
    assert.match(held({ ...green, conclusion: 'failure' }, green), /結論是 failure/)
    const got = ready(sha, ['--check'], github(green))
    assert.equal(got.code, 0, got.said)
    assert.match(got.said, /# 驗收派工單[\s\S]*The total is right\./)
    assert.doesNotMatch(got.said, /DEVELOPER SAYS|Acme cart/)
  })

  test('a test over half its limit holds the gate by name; under it, not', () => {
    const sha = change({ 'hooks/cart.ts': 'export const total = () => 4\n', 'core/src/price.ts': 'export const price = 3\n' })
    const run = { sha, mod: ['cart.test.ts', 'view.test.ts'], core: ['price.spec.ts', 'start.spec.ts'] }
    const slow = ready(sha, ['--check'], github({ ...run, ms: 10_500 }))
    assert.equal(slow.code, 1, slow.said)
    assert.match(slow.said, /「starts」用了 10\.5 秒，上限 10 秒/)
    assert.match(slow.said, /tests\/cart\.test\.ts 「in the engine」用了 10\.5 秒，上限 20 秒/)
    assert.doesNotMatch(slow.said, /a suite/)
    const fast = ready(sha, ['--check'], github({ ...run, ms: 2000 }))
    assert.equal(fast.code, 0, fast.said)
  })

  test('a leftover file stops the gate, reason or not, also when a later commit took it out', () => {
    change({ 'debug.log': 'x\n' })
    put({ 'debug.log': null, 'hooks/view.ts': 'export const view = 3\n' })
    const got = ready(git('rev-parse', 'HEAD'), ['--reason', 'acme'])
    assert.match(got.said, /\[擋下\] 產生的檔案、快取和暫存檔\n {2}- debug\.log/)
    assert.match(ready(change({ 'hooks/view.ts': 'export const view = 4\n' })).said, /\[通過\] 產生的檔案/)
  })

  test('weakened tests need a reason, which the brief carries as a claim; honest changes need none', () => {
    const weak: [string, RegExp][] = [
      [CART_TEST.replace('    3,\n', '    4,\n'), /斷言或預期值改了/],
      [CART_TEST.replace('expect(1).toBe(1)', ''), /斷言少了 1 個/],
      [CART_TEST.replace("test('adds up'", "test.skip('adds up'"), /加上 skip/],
      [CART_TEST.replace('20_000', '90_000'), /時間上限調高了/],
    ]
    for (const [text, finding] of weak) {
      const got = ready(change({ 'tests/cart.test.ts': text }))
      assert.equal(got.code, 1)
      assert.match(got.said, /\[擋下\] 測試有沒有變弱/)
      assert.match(got.said, finding)
    }
    const gone = change({ 'tests/view.test.ts': null })
    assert.match(ready(gone).said, /整個測試檔刪掉了/)
    const passed = ready(gone, ['--check', '--reason', 'The view is gone.'], github({ sha: gone, mod: ['cart.test.ts'] }))
    assert.match(passed.said, /開發者的說法（未經查證[\s\S]*理由原文：The view is gone\./)
    // A new test with words such as skip in its strings, and a file renamed as it is.
    for (const files of [{ 'tests/cart.test.ts': `${CART_TEST}test('says skip: only once', () => { expect('only:').toBe('only:') }) // skip: no\n` }, { 'tests/cart.test.ts': null, 'tests/basket.test.ts': CART_TEST }] as Record<string, string | null>[]) {
      const got = ready(change(files))
      assert.match(got.said, /\[通過\] 測試有沒有變弱/, got.said)
    }
    assert.match(ready(change({ 'tests/fixtures/prices.json': '{}\n' })).said, /\[沒檢查\][^\n]*prices\.json/)
  })

  test('without a ledger that says the criteria there is no brief', () => {
    const sha = change({ 'hooks/view.ts': 'export const view = 5\n' })
    let said = ''
    const out = (text: string) => (said += text)
    assert.equal(main(['7', '--range', `${base}..${sha}`, '--ledger', join(root, 'none.json')], { cwd: root, out }), 2)
    assert.equal(main(['8', '--range', `${base}..${sha}`, '--ledger', ledger], { cwd: root, out }), 2)
    assert.match(said, /讀不到[\s\S]*沒有 T-8/)
  })

  test('the general checks take text and lists, and say what they cannot judge', () => {
    assert.deepEqual(leftovers(['src/a.py', 'a.log', 'node_modules/x/y.js']).length, 2)
    const diff = 'diff --git a/tests/test_cart.py b/tests/test_cart.py\n--- a/tests/test_cart.py\n+++ b/tests/test_cart.py\n@@ -1 +1 @@\n-assert total() == 3\n+pass\n'
    assert.deepEqual(weakenedTests([{ status: 'M', from: 'tests/test_cart.py', file: 'tests/test_cart.py' }], diff), { findings: [], notChecked: ['tests/test_cart.py'] })
    const run = { id: 1, headSha: 'abc', status: 'completed', conclusion: 'success', createdAt: '1', said: () => null }
    assert.deepEqual(greenFor('abc', [{ group: 'linux', item: 'cart' }], [run]).held, ['linux：沒有跑過：cart'])
    assert.equal(greenFor('def', [], [run]).held.length, 1)
  })
})
