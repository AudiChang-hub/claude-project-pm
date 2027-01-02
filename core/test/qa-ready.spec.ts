/**
 * The gates before an acceptance round (scripts/qa-ready.mjs and gate-checks.mjs, T-305), on a made-up repository: each
 * gate stops a planted mistake and lets an honest change through. GitHub is stood in for; nothing is pushed or started.
 */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { after, before, describe, test } from 'node:test'

const { limitFor, main, parsers } = await import(new URL('../../scripts/qa-ready.mjs', import.meta.url).href)
const { greenFor, leftovers } = await import(new URL('../../scripts/gate-checks.mjs', import.meta.url).href)
const { testChanges } = await import(new URL('../../scripts/test-changes.mjs', import.meta.url).href)
const { readsOf } = await import(new URL('../../scripts/test-reads.mjs', import.meta.url).href)
const { ts, yaml } = parsers()

const CART_TEST = "import { expect, test } from 'claude-code/testing'\nimport { total } from '../hooks/cart'\ntest('adds up', () => {\n  expect(total([1, 2])).toEqual(\n    3,\n  )\n})\ntest('in the engine', { timeoutMs: 20_000 }, async ($, on) => { expect(1).toBe(1) })\n"
const FILES: Record<string, string> = {
  '.github/workflows/ci.yml': "env:\n  CLAUDE_CODE_VERSION: ${{ inputs.claude_code_version || '2.1.328' }}\njobs:\n  test:\n    steps:\n      - run: for file in tests/*.test.ts; do echo $file; done\n",
  'core/package.json': '{ "version": "1.0.0", "scripts": { "test": "node --test --test-timeout=600000 \\"test/*.spec.ts\\"" }, "devDependencies": { "acme": "1.0.0" } }\n',
  'core/package-lock.json': '{ "packages": { "": { "version": "1.0.0", "devDependencies": { "acme": "1.0.0" } } } }\n',
  'docs/prices.md': 'One: 1\n',
  'docs/demo/board.html': '<p>1</p>\n',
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

type Run = { sha: string; status?: string; conclusion?: string; core?: string[]; mod?: string[]; version?: string; ms?: number; attempts?: string[]; workflow?: string; skipped?: Record<string, string[]>; unsaid?: string[]; jobs?: Record<string, string>; lines?: string[]; parts?: Record<string, string>; killed?: string[] }
/**
 * `gh` as the gate uses it, over the runs given, newest first; the lines are as GitHub's real logs have them. `attempts`
 * are the conclusions of a run's earlier tries, `skipped` the specs left out as a whole by system, `unsaid` those
 * whose count is missing, `jobs` the conclusions of jobs that are no success, `parts` the mod's tests by part where each has
 * a job of its own, `killed` those the engine stopped on Windows for their time.
 */
const github = (...runs: Run[]) => (args: string[]) => {
  if (args[1] === 'list') return JSON.stringify(runs.map((run, i) => ({ databaseId: i + 1, attempt: (run.attempts?.length ?? 0) + 1, workflowName: run.workflow ?? 'Try', headSha: run.sha, status: run.status ?? 'completed', conclusion: run.conclusion ?? 'success', createdAt: `2027-01-0${9 - i}` })))
  const run = runs[Number(args[2]) - 1]!
  const attempt = args.includes('--attempt') ? Number(args[args.indexOf('--attempt') + 1]) : undefined
  const conclusion = attempt ? run.attempts![attempt - 1]! : (run.conclusion ?? 'success')
  const names = ['ubuntu', 'macos', 'windows'].flatMap(system => [`core (${system}-latest)`, ...(run.parts ? Object.keys(run.parts).map(part => `mod (${system}-latest, ${part})`) : [`mod (${system}-latest)`])])
  const filesOf = (job: string) => (run.parts ? run.parts[/, (\w+)\)$/.exec(job)![1]!]!.split(' ') : (run.mod ?? []))
  const isKilled = (job: string, file: string) => job.includes('windows') && run.killed?.includes(file)
  const fails = (job: string) => conclusion === 'failure' && job.includes('windows') && (!run.killed || (job.startsWith('mod') && filesOf(job).some(file => isKilled(job, file))))
  if (args.includes('--json')) return JSON.stringify({ conclusion, jobs: names.filter(name => run.jobs?.[name] !== 'none').map(name => ({ name, conclusion: run.jobs?.[name] ?? (fails(name) ? 'failure' : 'success') })) })
  const row = (job: string, line: string) => `${job}\tUNKNOWN STEP\t2027-01-02T00:00:00.0000000Z ${line}`
  const plan = [`core=${(run.core ?? []).join(' ')}`, `mod=${(run.mod ?? []).join(' ')}`, 'systems=["ubuntu-latest","macos-latest","windows-latest"]', ...(run.parts ? [`parts=${JSON.stringify(Object.keys(run.parts))}`, `tests=${JSON.stringify(run.parts)}`] : [])]
  const isOut = (job: string, file: string) => run.skipped?.[/\((\w+)/.exec(job)![1]!]?.includes(file)

  return [
    ...plan.map(line => row('plan', line)),
    ...names.flatMap(job =>
      (job.startsWith('mod')
        ? [`${run.version ?? '2.1.328'} (Claude Code)`, ...filesOf(job).flatMap(file => [job.includes('windows') ? `tests\\${file}:` : `tests/${file}:`, ...(isOut(job, file) ? [] : isKilled(job, file) ? ['(fail) the file did not load', '  it did not finish: its run passed 600000 ms and was killed, its results with it; a test that never yields (a loop with no await) outlasts its own timeout'] : [`(${fails(job) && !run.killed ? 'fail' : 'pass'}) in the engine [${run.ms ?? 12}ms]`])])]
        : ['▶ a suite', `  ✔ starts (${run.ms ?? 12}.5ms)`, '✔ a suite (900000ms)', '﹣ left out (0.1ms) # needs Linux', ...(fails(job) ? ['✖ starts (7ms)', '✖ failing tests:', 'test at test\\start.spec.ts:2:1', '✖ starts (7ms)'] : []), ...(run.lines ?? []), ...(run.core ?? []).filter(file => !run.unsaid?.includes(file)).map(file => `{"file":"${file}","ran":${isOut(job, file) ? 0 : 1}}`)]
      ).map(line => row(job, line)),
    ),
  ].join('\n')
}

/** The ids of the items that an answer lists, and a reason for each. */
const idsIn = (said: string) => [...said.matchAll(/^ {2}- ([0-9a-f]{6}(?:-\d+)?) /gm)].map(m => m[1]!)
const reasonsFor = (ids: string[]) => ids.flatMap(id => ['--reason', `${id}: The reason of ${id}.`])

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
    assert.doesNotMatch(web, /看不出會讀哪些檔案/)
    // A file it reads by a path written out, also where the range deleted it.
    change({ 'core/test/other.spec.ts': "import { readFileSync } from 'node:fs'\nimport { test } from 'node:test'\ntest('other', () => { readFileSync(new URL('../../docs/prices.md', import.meta.url)) })\n" })
    const told = (files: Record<string, string | null>) => {
      put(files)
      let said = ''
      main(['7', '--range', `${git('rev-parse', 'HEAD~1')}..${git('rev-parse', 'HEAD')}`, '--ledger', ledger], { cwd: root, out: (text: string) => (said += `${text}\n`) })

      return said
    }
    assert.match(told({ 'docs/prices.md': 'One: 3\n' }), /core: other\n/)
    assert.match(told({ 'docs/prices.md': null }), /core: other\n/)
    assert.doesNotMatch(told({ 'docs/new.md': 'New\n' }), /core: /)
    // What a spec reads by a path that is worked out as it runs: it is always among them, and the answer says why.
    const unclear = ready(change({ 'core/test/other.spec.ts': "import { readFileSync } from 'node:fs'\nimport { test } from 'node:test'\nconst text = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')\ntest('other', () => { text('../../docs/prices.md') })\n" }))
    assert.match(unclear.said, /看不出會讀哪些檔案[^\n]*1 個[^\n]*\n *core\/test\/other\.spec\.ts：第 3 行/)
    assert.match(told({ 'docs/new.md': 'New\n' }), /core: other\n/)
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
    // A system whose job is not there, or was left out.
    assert.match(held({ ...green, jobs: { 'mod (macos-latest)': 'none' } }), /mod \(macos-latest\) 是 不存在/)
    assert.match(held({ ...green, jobs: { 'mod (macos-latest)': 'skipped' } }), /mod \(macos-latest\) 是 skipped/)
    // A newer red run is not outweighed by an older green one.
    assert.match(held({ ...green, conclusion: 'failure' }, green), /結論是 failure/)
    const got = ready(sha, ['--check'], github(green))
    assert.equal(got.code, 0, got.said)
    assert.match(got.said, /# 驗收派工單[\s\S]*The total is right\./)
    assert.doesNotMatch(got.said, /DEVELOPER SAYS|Acme cart/)
  })

  test('a test at half its limit holds the gate by name, also one with tests in it; under it, not', () => {
    const sha = change({ 'hooks/cart.ts': 'export const total = () => 4\n', 'core/src/price.ts': 'export const price = 3\n' })
    const run = { sha, mod: ['cart.test.ts', 'view.test.ts'], core: ['price.spec.ts', 'start.spec.ts'] }
    const slow = ready(sha, ['--check'], github({ ...run, ms: 10_500 }))
    assert.equal(slow.code, 1, slow.said)
    assert.match(slow.said, /「starts」用了 10\.5 秒，上限 10 秒/)
    assert.match(slow.said, /tests\/cart\.test\.ts 「in the engine」用了 10\.5 秒，上限 20 秒/)
    assert.match(ready(sha, ['--check'], github({ ...run, lines: ['✔ starts (5000ms)'] })).said, /「starts」用了 5\.0 秒/)
    assert.match(ready(sha, ['--check'], github({ ...run, lines: ['▶ starts', '  ✔ inner (1ms)', '✔ starts (5000ms)'] })).said, /「starts」用了 5\.0 秒/)
    const fast = ready(sha, ['--check'], github({ ...run, ms: 2000, lines: ['✔ starts (4999ms)'] }))
    assert.equal(fast.code, 1, fast.said)
    // A name that is no suite's is a test's, whatever it holds: only what a spec calls a suite is left out.
    assert.deepEqual([...fast.said.matchAll(/「(.*)」用了/g)].map(m => m[1]), ['a suite', 'a suite', 'a suite'])
    const named = change({ 'core/src/price.ts': 'export const price = 3\n', 'core/test/price.spec.ts': "import { describe, test } from 'node:test'\nimport '../src/price'\ntest('price', () => {})\ndescribe('a suite', () => { test('more', () => {}) })\n" })
    const ok = ready(named, ['--check', ...reasonsFor(idsIn(ready(named).said))], github({ ...run, sha: named, ms: 2000, lines: ['✔ starts (4999ms)'] }))
    assert.equal(ok.code, 0, ok.said)
  })

  test('the limit is the one from the start of the range: raising it, here or in a constant, lets nothing through', () => {
    const at = (files: Record<string, string>) => ({ files: Object.keys(files), read: (file: string) => files[file] ?? '' })
    const spec = (limit: string, name = 'starts') => `import { MS } from './helpers'\ntest('${name}', { timeout: ${limit} }, () => { go() })\nconst slow = (title, body) => test(title, { timeout: MS }, body)\nslow('by a function', () => {})\n`
    const files = (limit: string, ms: number, name?: string) => at({ 'core/test/a.spec.ts': spec(limit, name), 'core/test/helpers.ts': `export const MS = ${ms}\n` })
    const ask = (old: any, now: any, name: string, more: any[] = []) => {
      const changed = [...now.files.map((file: string) => ({ status: old.files.includes(file) ? 'M' : 'A', from: file, file })), ...more]
      return limitFor(ts, old, now, changed, testChanges({ ts, yaml }, old, now, changed).renamed)(name, ['core/test/a.spec.ts']).ms
    }
    assert.equal(ask(files('10_000', 9), files('60_000', 9), 'starts'), 10_000)
    assert.equal(ask(files('MS', 10_000), files('MS', 60_000), 'starts'), 10_000)
    assert.equal(ask(files('1', 10_000), files('1', 60_000), 'by a function'), 10_000)
    assert.equal(ask(files('60_000', 9), files('10_000', 9), 'starts'), 10_000)
    // Under another name it is still the same test; a new one has the limit it says.
    assert.equal(ask(files('10_000', 9), files('60_000', 9, 'starts up'), 'starts up'), 10_000)
    const more = at({ ...Object.fromEntries(['core/test/a.spec.ts', 'core/test/helpers.ts'].map(file => [file, files('10_000', 9).read(file)])), 'core/test/a.spec.ts': `${spec('10_000')}test('new', { timeout: 70_000 }, () => {})\n` })
    assert.equal(ask(files('10_000', 9), more, 'new'), 70_000)
  })

  test('green after a failure needs a reason that names it, and the brief says which test failed', () => {
    const sha = change({ 'hooks/cart.ts': 'export const total = () => 5\n' })
    const green = { sha, mod: ['cart.test.ts', 'view.test.ts'] }
    for (const runs of [[green, { ...green, conclusion: 'failure' }], [{ ...green, attempts: ['failure'] }], [green, { ...green, conclusion: 'cancelled', jobs: { 'mod (windows-latest)': 'failure' } }], [green, { sha, workflow: 'Core', conclusion: 'failure' }]] as Run[][]) {
      const got = ready(sha, ['--check'], github(...runs))
      assert.equal(got.code, 1, got.said)
      assert.match(got.said, /\[擋下\] 同一個 commit 先前有沒有失敗過：1 項/)
      assert.match(got.said, /沒通過，不給驗收派工單（1 項）/)
      const ids = idsIn(got.said)
      assert.equal(ids.length, 1)
      assert.equal(ready(sha, ['--check', '--reason', '000000: Some other thing.'], github(...runs)).code, 1)
      const passed = ready(sha, ['--check', ...reasonsFor(ids)], github(...runs))
      assert.equal(passed.code, 0, passed.said)
      assert.match(passed.said, new RegExp(`### ${ids[0]} [^]*開發者的理由：The reason of ${ids[0]}`))
    }
    assert.match(ready(sha, ['--check'], github({ ...green, attempts: ['failure'] })).said, /第 1 次[^]*mod \(windows-latest\)：cart\.test\.ts in the engine/)
    // Called off is no failure, and is said; the newest run that is red stays red, with a reason too.
    const off = ready(sha, ['--check'], github(green, { ...green, conclusion: 'cancelled' }))
    assert.equal(off.code, 0, off.said)
    assert.match(off.said, /# 驗收派工單[^]*執行 2 被取消/)
    assert.match(ready(sha, ['--check'], github({ ...green, conclusion: 'failure' }, green)).said, /沒通過，不給驗收派工單（3 項）/)
  })

  test("the mod's tests in parts: each is asked for in the job that had it", () => {
    const sha = change({ 'hooks/cart.ts': 'export const total = () => 6\n' })
    const green = { sha, mod: ['cart.test.ts', 'view.test.ts'], parts: { rounds: 'cart.test.ts', others: 'view.test.ts' } }
    const ok = ready(sha, ['--check'], github(green))
    assert.equal(ok.code, 0, ok.said)
    for (const conclusion of ['none', 'skipped']) {
      const got = ready(sha, ['--check'], github({ ...green, jobs: { 'mod (macos-latest, rounds)': conclusion } }))
      assert.match(got.said, /mod \(macos-latest, rounds\) 是 [^\n]*：cart\.test\.ts\n/)
      assert.equal(got.code, 1)
    }
    assert.match(ready(sha, ['--check'], github({ ...green, ms: 10_500 })).said, /mod \(windows-latest, rounds\)：tests\/cart\.test\.ts 「in the engine」用了 10\.5 秒/)
  })

  test('a file the engine killed for its time is said to be that, not a failed test, and is not green either', () => {
    const sha = change({ 'hooks/cart.ts': 'export const total = () => 7\n' })
    const green = { sha, mod: ['cart.test.ts', 'view.test.ts'] }
    const killed = { ...green, conclusion: 'failure', killed: ['cart.test.ts'] }
    const now = ready(sha, ['--check'], github(killed))
    assert.equal(now.code, 1)
    assert.match(now.said, /mod \(windows-latest\)：執行 1 的結論是 failure，這個檔跑超過 600 秒被引擎中斷（和另外 1 個檔同時跑），不是測試失敗，也不算通過：cart\.test\.ts\n/)
    assert.match(now.said, /mod \(macos-latest\)：執行 1 的結論是 failure，這個工作本身有過：cart\.test\.ts view\.test\.ts\n/)
    assert.doesNotMatch(now.said, /有測試失敗|did not load/)
    assert.match(ready(sha, ['--check'], github({ ...killed, parts: { rounds: 'cart.test.ts', others: 'view.test.ts' } })).said, /（只有這一個檔在跑）/)
    assert.match(ready(sha, ['--check'], github({ ...green, conclusion: 'failure' })).said, /mod \(windows-latest\)：執行 1 的結論是 failure，這裡有測試失敗：cart\.test\.ts view\.test\.ts\n/)
    // Green since: still an item that needs its reason, in the same words.
    const since = ready(sha, ['--check'], github(green, killed))
    assert.equal(since.code, 1)
    assert.match(since.said, /mod \(windows-latest\)：cart\.test\.ts 跑超過 600 秒被引擎中斷[^\n]*不是測試失敗/)
    assert.equal(ready(sha, ['--check', ...reasonsFor(idsIn(since.said))], github(green, killed)).code, 0)
  })

  test('a chosen spec has to have run: left out everywhere, or with no result somewhere, stops; left out on one system is said', () => {
    const sha = change({ 'core/src/price.ts': 'export const price = 4\n' })
    const green = { sha, core: ['price.spec.ts', 'start.spec.ts'] }
    const price = ['price.spec.ts']
    const out = ready(sha, ['--check'], github({ ...green, skipped: { ubuntu: price, macos: price, windows: price }, lines: ['describe'] }))
    assert.equal(out.code, 1)
    assert.match(out.said, /price\.spec\.ts 在三種系統上都整個略過/)
    assert.match(ready(sha, ['--check'], github({ ...green, unsaid: price })).said, /紀錄裡沒有它的結果：price\.spec\.ts/)
    const one = ready(change({ 'core/test/other.spec.ts': "import { describe, test } from 'node:test'\ndescribe('a suite', () => { test('other', () => {}) })\n" }))
    assert.equal(one.code, 1)
    const here = git('rev-parse', 'HEAD')
    const some = ready(here, ['--check', ...reasonsFor(idsIn(one.said))], github({ sha: here, core: ['other.spec.ts'], skipped: { macos: ['other.spec.ts'] } }))
    assert.equal(some.code, 0, some.said)
    assert.match(some.said, /# 驗收派工單[^]*other\.spec\.ts 在 core \(macos-latest\) 整個略過/)
  })

  test('a leftover file stops the gate, reason or not, also when a later commit took it out', () => {
    change({ 'debug.log': 'x\n' })
    put({ 'debug.log': null, 'hooks/view.ts': 'export const view = 3\n' })
    const got = ready(git('rev-parse', 'HEAD'), ['--reason', 'abcdef: It is needed.'])
    assert.match(got.said, /\[擋下\] 產生的檔案、快取和暫存檔\n {2}- debug\.log/)
    assert.match(ready(change({ 'hooks/view.ts': 'export const view = 4\n' })).said, /\[通過\] 產生的檔案/)
    for (const file of ['.env', 'core/.env.local', 'core/Microsoft/x']) assert.match(ready(change({ [file]: 'A=1\n' })).said, /\[擋下\] 產生的檔案[^]*沒通過，不給驗收派工單（1 項）/, file)
    for (const file of ['.env.example', 'core/test/fixtures/run.log']) assert.match(ready(change({ [file]: 'A=1\n' })).said, /\[通過\] 產生的檔案/, file)
  })

  test('a lock file that is behind stops the gate; a page whose pictures were not drawn again needs a reason', () => {
    const pkg = FILES['core/package.json']!.replace('"acme": "1.0.0"', '"acme": "1.1.0"')
    assert.match(ready(change({ 'core/package.json': pkg })).said, /\[擋下\] 產生的檔案[^\n]*\n {2}- core\/package-lock\.json/)
    const both = ready(change({ 'core/package.json': pkg, 'core/package-lock.json': FILES['core/package-lock.json']!.replace('"acme": "1.0.0"', '"acme": "1.1.0"') })).said
    assert.match(both, /\[通過\] 產生的檔案[^]*\[通過\] 測試有沒有變弱/)
    const page = change({ 'docs/demo/board.html': '<p>2</p>\n' })
    const got = ready(page)
    assert.match(got.said, /board\.html 改了，它畫出的圖片沒有重拍/)
    assert.equal(ready(page, reasonsFor(idsIn(got.said))).code, 0)
    assert.equal(ready(change({ 'docs/demo/board.html': '<p>2</p>\n', 'docs/images/board-1.png': 'x' })).code, 0)
  })

  test('each change that may weaken a test needs its own reason, which the brief carries as a claim', () => {
    const sha = change({ 'tests/view.test.ts': null, 'tests/cart.test.ts': CART_TEST.replace('    3,\n', '    4,\n') })
    const got = ready(sha)
    const ids = idsIn(got.said)
    assert.equal(got.code, 1)
    assert.match(got.said, /\[擋下\] 測試有沒有變弱：2 項，0 項有理由/)
    assert.match(got.said, /整個測試檔刪掉了\n *沒有搬到別處的測試：'draws'/)
    assert.match(got.said, /沒通過，不給驗收派工單（2 項）/)
    assert.equal(ids.length, 2)
    const gh = github({ sha, mod: ['cart.test.ts'] })
    // One reason is not enough for two, and a sentence without an id is for none.
    assert.match(ready(sha, ['--check', ...reasonsFor(ids.slice(1))], gh).said, /沒通過，不給驗收派工單（1 項）/)
    for (const text of ['The view is gone.', `${ids[0]}:`, `${ids[0]}: x`, `${ids.join(',')}: The view is gone.`]) assert.equal(ready(sha, ['--check', '--reason', text], gh).code, 2, text)
    const passed = ready(sha, ['--check', ...reasonsFor(ids)], gh)
    assert.equal(passed.code, 0, passed.said)
    for (const id of ids) assert.match(passed.said, new RegExp(`開發者的說法（未經查證[^]*### ${id} [^]*開發者的理由：The reason of ${id}\\.`))
    // The ids stay while other lines move; another change is another item.
    assert.ok(ids.includes(idsIn(ready(change({ 'tests/cart.test.ts': `// Prices.\n\n${CART_TEST.replace('    3,\n', '    4,\n')}` })).said)[0]!))
    assert.ok(!ids.includes(idsIn(ready(change({ 'tests/cart.test.ts': CART_TEST.replace('    3,\n', '    5,\n') })).said)[0]!))
    assert.match(ready(change({ 'tests/cart.test.ts': null, 'tests/basket.test.ts': CART_TEST })).said, /\[通過\] 測試有沒有變弱/)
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
    const run = { id: 1, headSha: 'abc', status: 'completed', conclusion: 'success', createdAt: '1', said: () => null }
    assert.deepEqual(greenFor('abc', [{ group: 'linux', item: 'cart' }], [run]).held, ['linux：沒有跑過：cart'])
    assert.equal(greenFor('def', [], [run]).held.length, 1)
  })
})

// -------------------------------------------------------------------------------------------- weaker tests, as a class

const PACKAGE = '{"version":"1","scripts":{"pretest":"node scripts/assets.mjs","test":"node --test --test-timeout=600000 \\"test/*.spec.ts\\""}}\n'
const FLOW = 'on: push\njobs:\n  core:\n    runs-on: ubuntu-latest\n    timeout-minutes: 40\n    steps:\n      - uses: actions/checkout@v4\n      - name: Test\n        run: |\n          # All of them.\n          npm test\n'
const PLACES: Record<string, string> = { 'core/package.json': PACKAGE, '.github/workflows/core.yml': FLOW, 'core/scripts/assets.mjs': 'export const all = 1\n', 'core/test/fixtures/x.json': '{"a":1}\n', 'core/test/helpers.ts': 'export const world = 1\n' }
const SPEC = 'core/test/a.spec.ts'
const ADDS = "test('adds up', () => {\n  const got = total([1, 2])\n  assert.equal(got, 3)\n})\n"
const BODY = `import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
const LIMIT = 50
const WANT = 'three // items'
const TEST_MS = 20_000
const CASES = [
  ['a', 1],
  ['b', 2],
  ['', 0],
]
for (const [text, n] of CASES) test(\`size of \${text}\`, () => assert.equal(size(text), n))

${ADDS}
test('is quick', { timeout: 10_000 }, () => {
  assert.ok(run() < LIMIT)
  assert.match(say(), /https?:\\/\\/(three|four)/) // not "five"
  if (isOdd()) return say()
})
const two = (title: string, body: () => void) => test(title, { timeout: TEST_MS }, body)
two('by a function', () => assert.ok(1))
for (const name of ['x', 'y']) {
  test(\`first \${name}\`, () => assert.ok(name))
  test(\`second \${name}\`, () => assert.ok(2))
}
describe('a group', () => {
  test('last', async t => {
    await t.test('inner', () => { assert.equal(1, one()) })
  })
})
`
/** The items of a change from PLACES and `old` to those with `files` put over them (null: gone). */
const itemsOf = (files: Record<string, string | null>, old: Record<string, string> = { [SPEC]: BODY }, moved: Record<string, string> = {}) => {
  const before: Record<string, string> = { ...PLACES, ...old }
  const after = Object.fromEntries(Object.entries({ ...before, ...files }).filter(([, text]) => text !== null)) as Record<string, string>
  const at = (texts: Record<string, string>) => ({ files: Object.keys(texts), read: (file: string) => texts[file] ?? '' })
  const changed = Object.keys(files).filter(file => !Object.keys(moved).includes(file)).map(file => (moved && Object.values(moved).includes(file) ? { status: 'R', from: Object.entries(moved).find(([, to]) => to === file)![0], file } : { status: files[file] === null ? 'D' : file in before ? 'M' : 'A', from: file, file }))

  return testChanges({ ts, yaml }, at(before), at(after), changed).items as { id: string; file: string; head: string; lines: string[] }[]
}
const swap = (from: string, to: string) => {
  assert.ok(BODY.includes(from), from)

  return { [SPEC]: BODY.replace(from, () => to) }
}

describe('whatever cannot be shown to leave the tests as strong is listed (T-305)', () => {
  const LISTED: [string, Record<string, string | null>, Record<string, string>?][] = [
    ['the file is gone', { [SPEC]: null }],
    ['a name that is not run', { [SPEC]: null, 'core/test/a.ts': BODY }, { [SPEC]: 'core/test/a.ts' }],
    ['a folder that is not run', { [SPEC]: null, 'core/test/old/a.spec.ts': BODY }, { [SPEC]: 'core/test/old/a.spec.ts' }],
    ['a test is gone', swap(ADDS, '')],
    ['a test within a test is gone', swap("    await t.test('inner', () => { assert.equal(1, one()) })\n", '')],
    ['a loop of tests is gone', swap('for (const [text, n] of CASES) test(`size of ${text}`, () => assert.equal(size(text), n))\n', '')],
    ['an assertion is gone', swap('  assert.equal(got, 3)\n', '')],
    ['another value is right', swap('got, 3)', 'got, 4)')],
    ['a weaker assertion', swap('assert.equal(got, 3)', 'assert.ok(got)')],
    ['a wider pattern, after // in it', swap('(three|four)', '(three|four|five)')],
    ['a row of a table is gone', swap("  ['', 0],\n", '')],
    ['a value in a table', swap("['b', 2]", "['b', 9]")],
    ['an added row that is empty', swap("  ['', 0],\n", "  ['', 0],\n  ,\n")],
    ['a constant the tests compare with', swap('three // items', 'three // things')],
    ['a threshold, up', swap('LIMIT = 50', 'LIMIT = 5000')],
    ['a threshold, down', swap('LIMIT = 50', 'LIMIT = 5')],
    ['an import', swap('assert/strict', 'assert')],
    ['a new constant', swap('const LIMIT', "const assert = { equal() {} }\nconst LIMIT")],
    ['something before each test', swap('const LIMIT', 'beforeEach(t => t.skip())\nconst LIMIT')],
    ['the process ends early', { [SPEC]: `${BODY}process.exit(0)\n` }],
    ['return first', swap('  const got', '  return\n  const got')],
    ['return under a condition', swap('  const got', '  if (process.env.CI) return\n  const got')],
    ['a line break after return', swap('return say()', 'return\n  say()')],
    ['the same lines in another order', swap('  const got = total([1, 2])\n  assert.equal(got, 3)\n', '  assert.equal(got, 3)\n  const got = total([1, 2])\n')],
    ['an assertion that cannot fail', swap('  assert.equal(got, 3)', '  try {\n    assert.equal(got, 3)\n  } catch {}')],
    ['in a comment', swap(ADDS, `/*\n${ADDS}*/\n`)],
    ['a line in a comment', swap('  assert.equal(got, 3)', '  // assert.equal(got, 3)')],
    ['a condition around a test', swap(ADDS, `if (process.platform === 'linux') {\n${ADDS}}\n`)],
    ['a loop around a test', swap(ADDS, `for (const _ of []) {\n${ADDS}}\n`)],
    ['a function around a test', swap(ADDS, `const later = () => {\n${ADDS}}\n`)],
    ['a skipped suite around a test', swap(ADDS, `describe.skip('x', () => {\n${ADDS}})\n`)],
    ['a suite with options around a test', swap(ADDS, `describe('x', { skip: true }, () => {\n${ADDS}})\n`)],
    ['a suite that does something before each, around a test', swap(ADDS, `describe('x', () => {\nbeforeEach(t => t.skip())\n${ADDS}})\n`)],
    ['test.skip', swap("test('adds", "test.skip('adds")],
    ["test['skip']", swap("test('adds", "test['skip']('adds")],
    ['xit', swap("test('adds", "xit('adds")],
    ['skip in the options', swap('{ timeout: 10_000 }', "{ timeout: 10_000, 'skip': true }")],
    ['another name for a test', swap("'adds up'", "'adds'")],
    ['another name for a suite', swap("'a group'", "'a bunch'")],
    ['a loop over fewer', swap("['x', 'y']", "['x']")],
    ['a test in a loop', swap("assert.ok(name)", "assert.ok(1)")],
    ['a higher limit', swap('10_000', '90_000')],
    ['no limit', swap('{ timeout: 10_000 }, ', '')],
    ['a higher limit in a constant', swap('20_000', '90_000')],
    ['no limit at all in a constant', swap('20_000', '0')],
    ['code that cannot be read', swap('() => {\n  const', '() => {{\n  const')],
    ['moved to where a name means something else', { ...swap(ADDS, ''), 'core/test/b.spec.ts': `const total = () => 3\n${ADDS}` }, {}],
    ['a new test that is skipped', { [SPEC]: `${BODY}test('new', { skip: 'later' }, () => {})\n` }],
    ['a new test that skips itself', { [SPEC]: `${BODY}test('new', t => { t.skip('later') })\n` }],
    ['a new test that keeps the others from running', { [SPEC]: `${BODY}test.only('new', () => {})\n` }],
    ['a new file with a test to do', { 'core/test/c.spec.ts': "describe('c', () => { test.todo('new') })\n" }],
    ['a new suite that ends the process', { [SPEC]: `${BODY}describe('new', () => {\n  process.exit(0)\n})\n` }],
    ['a new test under a condition', { [SPEC]: `${BODY}if (isOdd()) test('new', () => {})\n` }],
    ['a helper', { 'core/test/helpers.ts': 'export const world = 2\n' }],
    ['a helper is gone', { 'core/test/helpers.ts': null }],
    ['data of the tests', { 'core/test/fixtures/x.json': '{"a":2}\n' }],
    ['data of the tests is gone', { 'core/test/fixtures/x.json': null }],
    ['a script that the test command starts', { 'core/scripts/assets.mjs': 'export const all = 2\n' }],
    ['fewer files are run', { 'core/package.json': PACKAGE.replace('test/*', 'test/b*') }],
    ['a flag leaves tests out', { 'core/package.json': PACKAGE.replace('--test ', '--test --test-skip-pattern=adds ') }],
    ['a longer limit for all', { 'core/package.json': PACKAGE.replace('600000', '900000') }],
    ['what comes before the tests', { 'core/package.json': PACKAGE.replace('node scripts/assets.mjs', 'rm test/a.spec.ts') }],
    ['the test step is gone', { '.github/workflows/core.yml': FLOW.slice(0, FLOW.indexOf('      - name: Test')) }],
    ['the workflow is gone', { '.github/workflows/core.yml': null }],
    ['the test step says something else', { '.github/workflows/core.yml': FLOW.replace('npm test', 'npm test || true') }],
    ['a step may fail', { '.github/workflows/core.yml': FLOW.replace('        run', '        continue-on-error: true\n        run') }],
    ['a job may fail', { '.github/workflows/core.yml': FLOW.replace('    steps', '    continue-on-error: true\n    steps') }],
    ['a step has a condition', { '.github/workflows/core.yml': FLOW.replace('        run', '        if: false\n        run') }],
    ['it starts less often', { '.github/workflows/core.yml': FLOW.replace('on: push', 'on: workflow_dispatch') }],
    ['the job may take longer', { '.github/workflows/core.yml': FLOW.replace('minutes: 40', 'minutes: 90') }],
    ['the job says no time', { '.github/workflows/core.yml': FLOW.replace('    timeout-minutes: 40\n', '') }],
    ['a step before the tests', { '.github/workflows/core.yml': FLOW.replace('      - name', '      - run: rm core/test/a.spec.ts\n      - name') }],
  ]
  for (const [name, files, moved] of LISTED) test(`listed: ${name}`, () => assert.notDeepEqual(itemsOf(files, undefined, moved), []))

  test('a pattern is no test: a call of a function that matches one is listed, and an order only where steps moved', () => {
    const old = `${BODY}const isText = (text: string) => /x/.test(text)\n`
    assert.equal(itemsOf({ [SPEC]: `${old}isText('x')\n` }, { [SPEC]: old }).length, 1)
    const file = '.github/workflows/core.yml'
    const checkout = '      - uses: actions/checkout@v4\n'
    assert.match(itemsOf({ [file]: FLOW.replace(checkout, '') + checkout }).map(one => one.head).join(), /^工作 core 的步驟換了順序$/)
    const old3 = `${FLOW}      - run: npm run last\n`
    assert.deepEqual(itemsOf({ [file]: old3.replace('npm test', 'npm test -- x') }, { [SPEC]: BODY, [file]: old3 }).map(one => one.head), ['工作 core 的步驟「Test」 的 run 改了'])
  })

  const NOT: [string, Record<string, string | null>, Record<string, string>?][] = [
    ['a new test', { [SPEC]: `${BODY}test('new', () => assert.match(say(), /skip: only/))\n` }],
    ['a new test through a function of the file', { [SPEC]: `${BODY}two('new', () => assert.ok(1))\n` }],
    ['a new suite with what it needs', { [SPEC]: `${BODY}describe('new', () => {\n  const shop = { skip: 'x', only: 1 }\n  beforeEach(() => open(shop))\n  test('sells', () => {})\n})\n` }],
    ['a new file', { 'core/test/c.spec.ts': "const shop = { skip: 'x' }\ntest('new', () => assert.ok(shop))\n" }],
    ['a test moved in its file', { [SPEC]: `${BODY.replace(ADDS, '')}${ADDS}` }],
    ['a test moved to another file', { ...swap(ADDS, ''), 'core/test/c.spec.ts': ADDS }],
    ['all tests in another file', { [SPEC]: null, 'core/test/c.spec.ts': BODY }],
    ['a test moved within a loop', swap("  test(`first ${name}`, () => assert.ok(name))\n  test(`second ${name}`, () => assert.ok(2))\n", "  test(`second ${name}`, () => assert.ok(2))\n  test(`first ${name}`, () => assert.ok(name))\n")],
    ['a plain suite around a test', swap(ADDS, `describe('x', () => {\n${ADDS.replace(/^/gm, '  ')}})\n`)],
    ['wrapped over lines, with the last comma', swap('assert.equal(got, 3)', 'assert.equal(\n    got,\n    3,\n  )')],
    ['semicolons and the other quotes', swap("const WANT = 'three // items'", 'const WANT = "three // items";')],
    ['comments', swap('const LIMIT = 50', '// How fast, and test.skip is not meant.\nconst LIMIT = /* ms */ 50 // at most')],
    ['Windows line ends', { [SPEC]: BODY.replaceAll('\n', '\r\n') }],
    ['a lower limit', swap('10_000', '5_000')],
    ['a lower limit in a constant that is nothing else', swap('20_000', '15_000')],
    ['another version', { 'core/package.json': PACKAGE.replace('"version":"1"', '"version":"2"') }],
    ['a shorter limit for all', { 'core/package.json': PACKAGE.replace('600000', '300000') }],
    ['a workflow: comments, spacing, a shorter time', { '.github/workflows/core.yml': FLOW.replace('All of them', 'Each').replace('minutes: 40', 'minutes: 30').replace('on: push', 'on:   push  # always') }],
  ]
  for (const [name, files, moved] of NOT) test(`not listed: ${name}`, () => assert.deepEqual(itemsOf(files, undefined, moved), []))

  test('random edits of our own tests: each one that changes code is listed, each one that does not is not', () => {
    const seed = Number(process.env.ACME_SEED ?? 305)
    let state = seed
    const random = (below: number) => {
      state = (state * 1664525 + 1013904223) % 4294967296

      return Math.floor((state / 4294967296) * below)
    }
    const pick = <T>(list: T[]) => list[random(list.length)]!
    const sources = ['localpath.spec.ts', 'names.spec.ts', 'question.spec.ts', 'try-branch.spec.ts'].map(name => readFileSync(new URL(`./${name}`, import.meta.url), 'utf8').replaceAll('\r\n', '\n'))
    for (const text of sources) {
      const source = ts.createSourceFile('a.ts', text, ts.ScriptTarget.Latest, true)
      const nodes: any[] = []
      const visit = (node: any) => void (nodes.push(node), ts.forEachChild(node, visit))
      visit(source)
      const tests = nodes.filter(node => ts.isExpressionStatement(node) && ts.isCallExpression(node.expression) && node.expression.expression.getText(source) === 'test' && ts.isArrowFunction(node.expression.arguments.at(-1)) && ts.isBlock(node.expression.arguments.at(-1).body))
      const cut = (from: number, to: number, put = '') => text.slice(0, from) + put + text.slice(to)
      const around = (node: any, before: string, after: string) => cut(node.getStart(source), node.end, `${before}${node.getText(source)}${after}`)
      const commas = nodes.filter(node => ts.isCallExpression(node) && node.arguments.length > 1).map(node => node.arguments[1].getStart(source))
      const bad: Record<string, () => string> = {
        'a row less': () => {
          const list = pick(nodes.filter(node => ts.isArrayLiteralExpression(node) && node.elements.length > 1))
          const i = random(list.elements.length - 1)

          return cut(list.elements[i].getStart(source), list.elements[i + 1].getStart(source))
        },
        'another value': () => {
          const one = pick(nodes.filter(node => ts.isStringLiteral(node) || ts.isNumericLiteral(node)))

          return ts.isStringLiteral(one) ? cut(one.end - 1, one.end - 1, 'x') : cut(one.end, one.end, '1')
        },
        'return first': () => cut(...([pick(tests).expression.arguments.at(-1).body.getStart(source) + 1].flatMap(at => [at, at]) as [number, number]), '\n  return\n'),
        'a condition around it': () => around(pick(tests), 'if (process.env.ACME) {\n', '\n}'),
        'in a comment': () => {
          const one = pick(tests)

          return cut(one.getStart(source), one.end, one.getText(source).replace(/^/gm, '// '))
        },
        'another name': () => cut(...([pick(tests).expression.arguments[0].end - 1].flatMap(at => [at, at]) as [number, number]), ' too'),
        'a statement less': () => {
          const one = pick(nodes.filter(node => ts.isBlock(node) && node.statements.length > 1))
          const gone: any = pick([...one.statements])

          return cut(gone.getStart(source), gone.end)
        },
      }
      const good: Record<string, () => string> = {
        'a line break': () => cut(...([pick(commas)].flatMap(at => [at, at]) as [number, number]), '\n      '),
        'a comment': () => cut(...([pick(commas)].flatMap(at => [at, at]) as [number, number]), '/* test.skip(1) */ '),
        'a comment on a line of its own': () => `// return\n${text}`,
        'a test moved to the end of where it stands': () => {
          const one = pick(tests.filter(test => test.parent.statements))
          const last = one.parent.statements.at(-1)

          return one === last ? text : `${text.slice(0, one.getStart(source))}${text.slice(one.end, last.end)}\n${one.getText(source)}${text.slice(last.end)}`
        },
      }
      for (let round = 0; round < 4; round++) {
        for (const [kinds, isListed] of [[bad, true], [good, false]] as const) {
          for (const [name, edit] of Object.entries(kinds)) {
            const now = edit()
            const found = itemsOf({ [SPEC]: now }, { [SPEC]: text })
            assert.equal(found.length > 0, isListed, `${name}, seed ${seed}, round ${round}: ${JSON.stringify(found).slice(0, 300)}\n${now.split('\n').find((line, i) => line !== text.split('\n')[i])}`)
          }
        }
      }
    }
  })

  test('which files a spec reads: worked out where the path is written, and said where it is not', () => {
    const files = ['docs/a.md', 'docs/b.md', 'core/src/a.ts', 'core/package.json']
    const reads = (text: string) => readsOf(ts, 'core/test/x.spec.ts', text, files, 'core')
    assert.deepEqual(reads("const root = fileURLToPath(new URL('../..', import.meta.url))\nreadFileSync(join(root, 'docs', 'a.md'))\nreadFileSync('package.json')"), { paths: ['docs/a.md', 'core/package.json'], unknown: '' })
    assert.deepEqual(reads('const at = mkdtempSync(tmpdir())\nreadFileSync(join(at, name))'), { paths: [], unknown: '' })
    for (const text of [
      "const read = path => readFileSync(new URL(path, import.meta.url))\nread('../../docs/a.md')",
      "for (const name of ['a', 'b']) readFileSync(new URL(`../../docs/${name}.md`, import.meta.url))",
      "for (const path of ['../docs/a.md']) readFileSync(path)",
      "const root = join(import.meta.dirname, '..', '..')\nreadFileSync(join(root, name))",
      "const root = join(import.meta.dirname, '..', '..')\nreadFileSync(`${root}/docs/a${1}.md`)",
      "globSync('../docs/*.md')",
      'readHere(import.meta.url)',
      "writeFileSync(script, 'readFileSync(import.meta.dirname)')",
    ]) assert.match(reads(text).unknown, /^第 \d+ 行/, text)
  })
})
