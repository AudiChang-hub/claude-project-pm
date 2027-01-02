// The gates before an acceptance round (T-305): this project's own tool, no part of the plugin. It hands out the brief
// for QA only when everything is green, and it never pushes, starts a run or publishes anything.
//   node scripts/qa-ready.mjs <item>... --range <base>..<sha> [--reason "<path or id>: <text>"]... [--check] [--ledger <file>]
// Without --check: what the range's files give away and the `gh workflow run try.yml` line to start, always with every
// test. With --check: the runs of exactly <sha> are read from GitHub (their real conclusion), and the brief follows,
// with the slowest tests as the runs' own records have them: no time holds the gate. It does not judge whether a change
// to a test is harmless: every file on the side of the tests that was there before and was touched needs a reason of its
// own, which the brief repeats as the developer's claim, for QA to read the diff. So do a picture not drawn again and a
// failure before the green, by their id.
// Exit code: 0 the brief is printed, 1 held, 2 not run.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, posix } from 'node:path'
import { fileURLToPath } from 'node:url'

import { attemptSays, greenFor, leftovers } from './gate-checks.mjs'

const SYSTEMS = ['ubuntu', 'macos', 'windows']
const MIB = 1024 * 1024
/** An item that no path names, let through by a reason under its id. `same`: what the id is made of, where not the lines. */
const ID = /^[0-9a-f]{6}$/
const item = (file, head, lines = [], ...same) => ({ id: createHash('sha1').update([file, head, ...(same.length ? same : lines)].join('\0')).digest('hex').slice(0, 6), file, head, lines })

// ---------------------------------------------------------------------------------------------------------- git

/** A diff also of a submodule that .gitmodules tells git to pass over. */
const DIFF = ['diff', '--ignore-submodules=none']

/** The repository as it stands at a commit, read from git alone: a replay of an old range needs no checkout. */
function tree(git, sha) {
  const files = git(['ls-tree', '-r', '-z', '--name-only', sha]).split('\0').filter(Boolean)

  return { files, read: file => (files.includes(file) ? git(['show', `${sha}:${file}`]) : '') }
}

/** What the range changed, a renamed file as one: [{ status, file, from }]. */
function changes(git, base, sha) {
  const parts = git([...DIFF, '--name-status', '-z', '-M', base, sha]).split('\0')
  const out = []
  for (let i = 0; i + 1 < parts.length; ) {
    const status = parts[i++][0]
    const from = parts[i++]
    out.push(status === 'R' || status === 'C' ? { status, from, file: parts[i++] } : { status, from, file: from })
  }

  return out
}

// ------------------------------------------------------------------------------------------------ 1. the tests

const isCoreSpec = file => /^core\/test\/[^/]+\.spec\.ts$/.test(file)
const isModTest = file => /^tests\/[^/]+\.test\.ts$/.test(file)

/** Every test there is, read from the folders; `out`: what is named as a test and try.yml cannot be given. */
export function allTests(files) {
  const names = is => files.filter(is).map(file => posix.basename(file)).sort()
  const out = files.filter(file => /^(core\/test|tests)\/.*\.(spec|test)\.[cm]?[jt]sx?$/.test(file) && !isCoreSpec(file) && !isModTest(file))

  return { core: names(isCoreSpec), mod: names(isModTest), out }
}

// ------------------------------------------------------------------------------------------ the tests touched

/** What has to do with testing, whatever is in it. */
const TEST_SIDE = /^(core\/test|tests|core\/scripts|\.github\/workflows)\/|(^|\/)(package\.json|tsconfig[^/]*\.json|\.npmrc|\.node-version)$/

/** Of git's list of changes, those on the side of the tests. `isNew`: not there before, listed and no reason asked. */
export const testFiles = changed =>
  changed.filter(one => TEST_SIDE.test(one.file) || TEST_SIDE.test(one.from)).map(one => ({ ...one, isNew: one.status === 'A' || one.status === 'C' }))

/** Lines added and removed, by the file's name at the end of the range; '-' where git counts none. */
function numstat(git, base, sha) {
  const parts = git([...DIFF, '--numstat', '-z', '-M', '--no-ext-diff', '--no-textconv', base, sha]).split('\0')
  const out = new Map()
  for (let i = 0; i < parts.length; i++) {
    const [added, removed, ...path] = parts[i].split('\t')
    if (removed === undefined) continue
    // A renamed file: its two names come after, each on its own.
    const file = path.join('\t') || parts[(i += 2)]
    out.set(file, `+${added} −${removed}`)
  }

  return out
}

const HOW = { A: '新增', M: '修改', D: '刪除', R: '改名', C: '複製', T: '類型改變' }
const named = (one, lines) => `${HOW[one.status] ?? one.status} ${one.status === 'R' ? `${one.from} → ` : ''}${one.file}（${lines.get(one.file) ?? '?'} 行）`

// ----------------------------------------------------------------------------------------------------- 4. files

/** This project's generated and local files, beside what no project commits. */
const OWN_LEFTOVERS = [
  [/\.generated\.ts$|^docs\/demo\/drawn\.js$|^\.claude-plugin\/types\//, '產生的檔案'],
  [/^core\/Microsoft\/|^\.claude\//, '暫存檔或本機設定'],
]

/** Files this project makes from others and commits: out of date where the source moved and they did not. */
function stale(after, changed) {
  const stop = []
  const items = []
  const touched = new Set(changed.flatMap(one => [one.from, one.file]))
  if (touched.has('core/package.json') || touched.has('core/package-lock.json')) {
    const json = file => JSON.parse(after.read(file) || '{}')
    const [pkg, lock] = [json('core/package.json'), json('core/package-lock.json')]
    const root = lock.packages?.['']
    const same = name => JSON.stringify(Object.entries(pkg[name] ?? {}).sort()) === JSON.stringify(Object.entries(root?.[name] ?? {}).sort())
    if (root && (pkg.version !== root.version || !same('dependencies') || !same('devDependencies'))) stop.push('core/package-lock.json：和 core/package.json 對不上，過期了（在 core/ 重跑 npm install）')
  }
  for (const [source, images] of [['overview', /^docs\/images\/overview(-zh-TW)?\.png$/], ['hero', /^docs\/images\/hero-/], ['board', /^docs\/images\/(board-|how-states)/]]) {
    if (touched.has(`docs/demo/${source}.html`) && ![...touched].some(file => images.test(file))) items.push(item(`docs/demo/${source}.html`, '改了，它畫出的圖片沒有重拍'))
  }

  return { stop, items }
}

/** What the range's files give away. `stop`: no reason lets it through. `items`: each let through by a reason of its own. */
function fileGate(git, after, changed, base, sha) {
  // Every commit of the range, not only its two ends: what one adds and the next takes out stays in the history. Of a
  // merge, what it brought in itself: what differs from each of its parents.
  const added = new Set(git(['log', '--format=', '--name-only', '--no-renames', '--diff-merges=combined', '--diff-filter=AM', '-z', `${base}..${sha}`]).split('\0').map(file => file.replace(/^\n+/, '')).filter(Boolean))
  const own = stale(after, changed)

  return { stop: [...leftovers([...added], OWN_LEFTOVERS), ...own.stop], items: own.items }
}

// --------------------------------------------------------------------------------------- 2 and 3. GitHub's runs

const plain = text => text.replace(/\x1b\[[0-9;]*m/g, '')

/** What the engine says in place of a file's tests. */
const NOT_LOADED = 'the file did not load'
/** A file the engine killed for its time: no test of it failed, and none passed. */
const killedSays = (job, file) => `跑超過 ${job.killed.get(file) / 1000} 秒被引擎中斷（${job.ran.size > 1 ? `和另外 ${job.ran.size - 1} 個檔同時跑` : '只有這一個檔在跑'}），不是測試失敗，也不算通過`
/** The job of a run that had this test: try.yml runs the mod's tests in parts, one job each; before T-305 in one. */
function jobOf(plan, { group, item: test }) {
  const part = group.startsWith('mod ') && Object.entries(plan.tests ?? {}).find(([, files]) => files.split(' ').includes(test))?.[0]

  return part ? group.replace(/\)$/, `, ${part})`) : group
}

/** What one run says of itself: its plan, and per job the times of its tests and the Claude Code it ran. */
function readLog(log) {
  const plan = {}
  const jobs = new Map()
  for (const row of log.split('\n')) {
    const [name, , ...rest] = row.replace(/\r$/, '').split('\t')
    if (!rest.length) continue
    const line = plain(rest.join('\t')).replace(/^\uFEFF?\d{4}-\d\d-\d\dT[\d:.]+Z ?/, '')
    if (name === 'plan') {
      const said = /^(core|mod|systems|tests)=(.*)$/.exec(line)
      if (said) plan[said[1]] = ['systems', 'tests'].includes(said[1]) ? JSON.parse(said[2]) : said[2].split(' ').filter(Boolean)
      continue
    }
    if (!jobs.has(name)) jobs.set(name, { times: [], ran: new Map(), nested: new Set(), failed: new Set(), killed: new Map(), version: '', file: '', failedIn: '' })
    const job = jobs.get(name)
    let found
    const ran = (file, count) => job.ran.set(file, (job.ran.get(file) ?? 0) + count)
    if ((found = /^tests[\\/]([\w.-]+\.test\.ts):$/.exec(line))) ran((job.file = found[1]), 0)
    else if ((found = /^ +it did not finish: its run passed (\d+) ms and was killed\b/.exec(line)) && job.failed.delete(`${job.file} ${NOT_LOADED}`)) job.killed.set(job.file, Number(found[1]))
    else if ((found = /^\((pass|fail)\) (.*?)(?: \[([\d.]+)(ms|s)\])?$/.exec(line))) {
      ran(job.file, 1)
      if (found[1] === 'fail') job.failed.add(`${job.file} ${found[2]}`)
      if (found[3]) job.times.push({ file: job.file, name: found[2], ms: Number(found[3]) * (found[4] === 's' ? 1000 : 1) })
    } else if ((found = /^\{"file":"([\w.-]+)","ran":(\d+)\}$/.exec(line))) ran(found[1], Number(found[2]))
    else if ((found = /^ *▶ (.*)$/.exec(line))) job.nested.add(found[1])
    else if ((found = /^ *([✔✖]) (.*) \(([\d.]+)ms\)(?: # .*)?$/.exec(line))) {
      // The list at the end says each failed test again, and there names its file.
      if (found[1] === '✖' && (job.failedIn || !job.nested.has(found[2]))) job.failed.add(found[2])
      if (!job.failedIn) job.times.push({ file: '', name: found[2], ms: Number(found[3]) })
    } else if (/^✖ failing tests:$/.test(line)) job.failedIn = 'list'
    else if ((found = /^(\d+\.\d+\.\d+\S*) \(Claude Code\)$/.exec(line))) job.version = found[1]
  }

  return { plan, jobs }
}

/**
 * The runs of exactly this commit: whether every test wanted passed everywhere (by try.yml), which did not run
 * somewhere, and what failed before. `failures` are items; `notes` and the `slowest` tests are for the brief.
 */
export function runGate(gh, sha, wanted, version, at) {
  const unreadable = []
  const failures = []
  const notes = []
  const tryName = /^name: *(.+?) *$/m.exec(at.read('.github/workflows/try.yml'))?.[1] ?? 'Try'
  const listed = JSON.parse(gh(['run', 'list', '--commit', sha, '--limit', '100', '--json', 'databaseId,attempt,workflowName,headSha,status,conclusion,createdAt'])).filter(run => run.headSha === sha)
  const view = (run, attempt, what) => gh(['run', 'view', String(run.databaseId), ...(attempt === (run.attempt ?? 1) ? [] : ['--attempt', String(attempt)]), ...what])
  const runs = []
  for (const run of listed) {
    const isTry = (run.workflowName ?? tryName) === tryName
    const last = run.attempt ?? 1
    let said = { plan: {}, jobs: new Map() }
    let results = new Map()
    for (let attempt = 1; attempt <= last; attempt++) {
      if (attempt === last && run.status !== 'completed') break
      if (attempt === last && !isTry && run.conclusion === 'success') break
      const name = `${run.workflowName ?? tryName} 執行 ${run.databaseId}${last > 1 ? ` 第 ${attempt} 次` : ''}`
      let conclusion = run.conclusion
      let jobs = []
      try {
        const seen = JSON.parse(view(run, attempt, ['--json', 'conclusion,jobs']))
        jobs = seen.jobs
        if (attempt < last) conclusion = seen.conclusion
      } catch (err) {
        // One called off early may have nothing to show: it covers nothing. Any other has to be readable.
        if (attempt < last || conclusion !== 'cancelled') unreadable.push(`${name} 讀不到：${String(err.message).split('\n')[0]}`)
        continue
      }
      const outcome = attemptSays(conclusion, jobs)
      let log = { plan: {}, jobs: new Map() }
      if (outcome === 'failure' || (isTry && attempt === last)) {
        try {
          log = readLog(view(run, attempt, ['--log']))
        } catch (err) {
          if (conclusion === 'success') unreadable.push(`${name} 的紀錄讀不到：${String(err.message).split('\n')[0]}`)
        }
      }
      if (outcome === 'cancelled') notes.push(`${name} 被取消，不算失敗，也不算通過`)
      if (outcome === 'failure') {
        const failed = [...log.jobs].flatMap(([job, one]) => [...[...one.failed].map(test => `${job}：${test}`), ...[...one.killed.keys()].map(file => `${job}：${file} ${killedSays(one, file)}`)])
        const red = jobs.filter(job => attemptSays(job.conclusion) === 'failure')
        // A job that failed with no test named in it: the job itself is what there is to say.
        const nameless = red.filter(job => !log.jobs.get(job.name)?.failed.size && !log.jobs.get(job.name)?.killed.size).map(job => `${job.name}：結論是 ${job.conclusion}，紀錄裡沒有測試名稱`)
        const lines = [...failed, ...nameless]
        failures.push({ ...item(name, `的結論是 ${conclusion}`, lines.length ? lines : ['紀錄裡沒有失敗的工作或測試名稱'], String(run.databaseId), String(attempt), ...lines), run: run.databaseId, isLast: attempt === last })
      }
      if (attempt === last && isTry) {
        said = log
        results = new Map(jobs.map(job => [job.name, job.conclusion]))
      }
    }
    if (!isTry) {
      if (run.status !== 'completed') notes.push(`${run.workflowName} 執行 ${run.databaseId} 還沒跑完`)
      continue
    }
    runs.push({
      ...run,
      ...said,
      id: run.databaseId,
      why({ group, item: test }) {
        const name = jobOf(said.plan, { group, item: test })
        const job = said.jobs.get(name)
        if (job?.killed.has(test)) return `，這個檔${killedSays(job, test)}`
        // node names no file for a failed test: what failed is said of the whole job.
        if (job && [...job.failed].some(one => group.startsWith('core ') || one.startsWith(`${test} `))) return '，這裡有測試失敗'

        return { success: '，這個工作本身有過', cancelled: '，這個工作被取消' }[results.get(name)] ?? ''
      },
      said({ group, item: test }) {
        const [kind, on] = /^(\w+) \((.*)\)$/.exec(group).slice(1)
        if (!said.plan[kind]?.includes(test) || !said.plan.systems?.includes(on)) return null
        const name = jobOf(said.plan, { group, item: test })
        const job = said.jobs.get(name)
        if (results.get(name) !== 'success') return `的 ${name} 是 ${results.get(name) ?? '不存在'}`
        if (kind === 'mod' && job?.version !== version) return `用的 Claude Code 是 ${job?.version || '看不出來'}，要 ${version}`
        if (!job?.ran.has(test)) return '的紀錄裡沒有它的結果'
        // Left out as a whole is no result of a failure: that it ran on another system is asked for below.
        return ''
      },
    })
  }
  const cells = ['core', 'mod'].flatMap(kind => wanted[kind].flatMap(test => SYSTEMS.map(system => ({ group: `${kind} (${system}-latest)`, item: test }))))
  const { held, used, red } = greenFor(sha, cells, runs)

  const leftOut = new Map()
  for (const { run, cell } of used) if (!run.jobs.get(jobOf(run.plan, cell)).ran.get(cell.item)) leftOut.set(cell.item, [...(leftOut.get(cell.item) ?? []), cell.group])
  for (const [test, groups] of leftOut) {
    if (groups.length === SYSTEMS.length) held.push(`${test} 在三種系統上都整個略過，一個測試都沒跑`)
    else notes.push(`${test} 在 ${groups.join('、')} 整個略過`)
  }

  const jobs = new Map(used.map(({ run, cell }) => [`${run.id} ${jobOf(run.plan, cell)}`, { run, job: jobOf(run.plan, cell) }]))
  // Each test once, where it took longest; a suite is no single test. node's record names no file.
  const times = new Map()
  for (const { run, job } of jobs.values()) {
    const { times: took, nested } = run.jobs.get(job)
    for (const one of took) {
      const test = `${one.file ? `tests/${one.file} ` : ''}「${one.name}」`
      if (!nested.has(one.name) && !(times.get(test)?.ms >= one.ms)) times.set(test, { ms: one.ms, job })
    }
  }
  const slowest = [...times].sort((a, b) => b[1].ms - a[1].ms).slice(0, 10).map(([test, { ms, job }]) => `${(ms / 1000).toFixed(1)} 秒　${job}　${test}`)

  // The run that holds the gate is red by itself; once a newer one is green, its failure is an item.
  return { held: [...unreadable, ...held], slowest, failures: failures.filter(one => !(one.isLast && red.has(one.run))), notes, used: [...new Set([...jobs.values()].map(one => one.run.id))] }
}

// ----------------------------------------------------------------------------------------------- 5. the brief

/** The items' acceptance criteria, from the ledger file of the project: whichever copy has been written to most. */
function ledger(git, given) {
  const main = given ? '' : /^worktree (.*)$/m.exec(git(['worktree', 'list', '--porcelain']))[1]
  const key = path => path.replaceAll('\\', '/').replace(/\/$/, '').toLowerCase()
  const folders = [join(homedir(), '.claude', 'project-pm', 'projects'), join(process.env.PROJECT_PM_HOME || join(homedir(), '.project-pm'), 'projects')]
  const candidates = given ? [given] : folders.filter(existsSync).flatMap(folder => readdirSync(folder).filter(name => name.endsWith('.json')).map(name => join(folder, name)))
  const found = []
  for (const file of candidates) {
    try {
      const data = JSON.parse(readFileSync(file, 'utf8'))
      if (Array.isArray(data.ledger) && (given || key(String(data.path ?? data.key)) === key(main))) found.push(data)
    } catch {
      // Not a ledger that can be read: as if it were not there, and said below where none is left.
    }
  }

  return found.sort((a, b) => (b.revision ?? 0) - (a.revision ?? 0))[0]?.ledger
}

function brief({ items, records, base, sha, tests, lines, explained, reasons, notes, slowest, used }) {
  const paths = [...new Set(tests.flatMap(one => [one.from, one.file]))].map(file => (/^[\w./@+-]+$/.test(file) ? file : `"${file}"`))

  return [
    '# 驗收派工單',
    '',
    `範圍：\`${base}..${sha}\`（用 \`git diff ${base} ${sha}\` 看）`,
    `GitHub 上這個 commit 的執行：${used.join('、')}`,
    '',
    '## 驗收條件（照工作清單原文）',
    ...items.flatMap(id => ['', `### T-${id}`, '', records.get(id)]),
    '',
    '## 改到的和測試有關的檔案',
    '',
    ...(tests.length
      ? [
          '理由是開發者的說法，未經查證。',
          '',
          ...tests.flatMap(one => [`- ${named(one, lines)}`, ...(one.isNew ? [] : [`  - 開發者的理由（未經查證）：${reasons.get(one.from)}`])]),
          '',
          `**驗收必須逐行讀 \`git diff -M ${base} ${sha} -- ${paths.join(' ')}\`，找任何變弱的地方：測試案例、斷言、預期值、上限、搬動的 hook、略過（skip）、提早結束。** 程式沒有判斷這些改動有沒有害。`,
        ]
      : ['- 沒有']),
    ...(explained.length
      ? ['', '## 開發者的說法（未經查證，請逐項判斷成不成立）', '', '每一項是程式列出的事實，理由是開發者寫的。', ...explained.flatMap(one => ['', `### ${one.id} ${one.file} ${one.head}`, '', ...one.lines.map(line => `- ${line}`), '', `開發者的理由：${reasons.get(one.id)}`])]
      : []),
    ...(notes.length ? ['', '## 執行紀錄裡要知道的事', '', ...notes.map(line => `- ${line}`)] : []),
    ...(slowest.length ? ['', '## 最慢的 10 個測試（只供參考，不擋）', '', ...slowest.map(line => `- ${line}`)] : []),
    '',
    '## 驗收規則',
    '',
    '- 先只讀驗收條件，自己寫一張情境表（正常、邊界、失敗、打斷、並行、舊資料、各系統），寫完才看改動和測試，再逐項比對。',
    '- 每一項情境寫：怎麼驗的、看到什麼、通過或不通過。沒驗到的列出來，不算通過。',
    '- 不採信任何開發者的結論；要自己跑出結果。',
    '- 不改被驗收的程式、不 push、不發布、不改工作清單。',
    '- 回報第一行寫通過或不通過，接著列問題（重現步驟、檔案和行號）。',
  ].join('\n')
}

// ------------------------------------------------------------------------------------------------ the command

const USAGE = '用法：node scripts/qa-ready.mjs <工作編號>... --range <base>..<sha> [--reason "<路徑或編號>: <理由>"]... [--check] [--ledger <檔案>]'

export function main(argv, { cwd = process.cwd(), gh, out = console.log } = {}) {
  const options = { items: [], check: false }
  const typed = []
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--check') options.check = true
    else if (argv[i] === '--reason') {
      typed.push(argv[++i])
    } else if (['--range', '--ledger'].includes(argv[i])) options[argv[i].slice(2)] = argv[++i]
    else if (/^(T-)?\d+$/i.test(argv[i])) options.items.push(Number(argv[i].replace(/^T-/i, '')))
    else return (out(`看不懂 ${argv[i]}\n${USAGE}`), 2)
  }
  const ends = /^([^.].*?)\.\.([^.].*)$/.exec(options.range ?? '')
  if (!options.items.length || !ends) return (out(USAGE), 2)
  const git = args => execFileSync('git', ['-C', cwd, '-c', 'core.quotepath=off', ...args], { encoding: 'utf8', maxBuffer: 256 * MIB, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
  // One process for both ends; a name git does not know ends it with an error all the same.
  const [base, sha] = git(['rev-parse', ...ends.slice(1).map(ref => `${ref}^{commit}`)]).trim().split('\n')
  gh ??= args => execFileSync('gh', args, { cwd, encoding: 'utf8', maxBuffer: 256 * MIB, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })

  // Asked for first: without the criteria there is no brief, whatever else is green.
  const list = ledger(git, options.ledger)
  if (!list) return (out('讀不到這個專案的工作清單，停在這裡（可以用 --ledger 指定檔案）。'), 2)
  const records = new Map()
  for (const id of options.items) {
    const criteria = list.find(item => item.id === id)?.criteria?.trim()
    if (!criteria) return (out(`工作清單上${list.some(item => item.id === id) ? ` T-${id} 沒有寫驗收條件` : `沒有 T-${id}`}，停在這裡。`), 2)
    records.set(id, criteria)
  }

  const changed = changes(git, base, sha)
  if (!changed.length) return (out('這個範圍沒有任何改動。'), 2)
  const after = tree(git, sha)
  const wanted = allTests(after.files)
  const tests = testFiles(changed)
  const lines = numstat(git, base, sha)
  const asked = tests.filter(one => !one.isNew)
  // A path that asks for a reason first, the longest first, as it may hold a colon itself; else up to the first colon.
  const paths = asked.map(one => one.from).sort((a, b) => b.length - a.length)
  const reasons = new Map()
  for (const text of typed) {
    const line = (text ?? '').trim()
    const path = paths.find(one => line.startsWith(one) && /^\s*[:：]/.test(line.slice(one.length)))
    // What stands before the colon (nothing, where a known path was taken off) and the reason after it.
    const [, id, why = ''] = (path ? /^(\s*)[:：]\s*([^]*)$/.exec(line.slice(path.length)) : /^([^:：]+?)\s*[:：]\s*([^]*)$/.exec(line)) ?? []
    const key = path ?? id
    if (!key || why.replace(/\s/g, '').length < 5) return (out(`--reason 要寫成 "<路徑或編號>: <理由>"，每一項各寫一句：${text ?? '（沒有內容）'}\n${USAGE}`), 2)
    if (reasons.has(key)) return (out(`${key} 有兩個理由，留一個。`), 2)
    reasons.set(key, why)
  }
  const strays = [...reasons.keys()].filter(key => !ID.test(key) && !asked.some(one => one.from === key))
  if (strays.length) return (out(`這些理由的路徑不在要理由的清單裡：${strays.join('、')}（改名的檔案寫原來的路徑，新檔不用理由）`), 2)
  const version = /claude_code_version \|\| '([\d.]+)'/.exec(after.read('.github/workflows/ci.yml'))?.[1] ?? '2.1.328'
  const { stop, items } = fileGate(git, after, changed, base, sha)
  let held = 0
  const gate = (title, lines) => {
    held += lines.length
    out(`\n[${lines.length ? '擋下' : '通過'}] ${title}`)
    for (const line of lines) out(`  - ${line}`)
  }

  const explained = []
  /** A gate of items: each one without a reason of its own holds it. */
  const itemGate = (title, list) => {
    const open = list.filter(one => !reasons.has(one.id))
    explained.push(...list.filter(one => reasons.has(one.id)))
    held += open.length
    out(`\n[${open.length ? '擋下' : '通過'}] ${title}${list.length ? `：${list.length} 項，${list.length - open.length} 項有理由` : ''}`)
    for (const one of list) {
      out(`  - ${one.id} ${one.file} ${one.head}`)
      for (const line of one.lines) out(`      ${line}`)
      if (reasons.has(one.id)) out(`      理由：${reasons.get(one.id)}`)
    }
    if (open.length) out('  每一項各用一個 --reason "<編號>: <理由>" 說明才放行；理由會原文寫進派工單。')
  }

  out(`範圍 ${base.slice(0, 7)}..${sha.slice(0, 7)}，改了 ${changed.length} 個檔案`)
  out(`\n要跑的測試（一律全部）：core ${wanted.core.length}，mod ${wanted.mod.length}`)
  for (const file of wanted.out) out(`  不在裡面：${file}（try.yml 只收 core/test/*.spec.ts 和 tests/*.test.ts）`)

  gate('產生的檔案、快取和暫存檔', stop)
  const open = asked.filter(one => !reasons.has(one.from))
  held += open.length
  out(`\n[${open.length ? '擋下' : '通過'}] 改到的和測試有關的檔案${tests.length ? `：${asked.length} 個要理由，${asked.length - open.length} 個有；新檔 ${tests.length - asked.length} 個` : ''}`)
  for (const one of tests) {
    out(`  - ${named(one, lines)}`)
    if (!one.isNew && reasons.has(one.from)) out(`      理由：${reasons.get(one.from)}`)
  }
  if (open.length) out('  每個檔各用一個 --reason "<路徑>: <理由>" 說明才放行；理由會原文寫進派工單。')
  if (items.length) itemGate('圖片有沒有重拍', items)

  const names = list => list.map(name => name.replace(/\.(spec|test)\.ts$/, '')).join(' ')
  const usesClaude = wanted.mod.length || wanted.core.includes('binary.spec.ts')
  const branch = `try/qa-${sha.slice(0, 7)}`
  out('\n要在 GitHub 跑的（本程式不推送、不啟動；請 PM 看過內容後執行）：')
  out(`  git push origin ${sha}:refs/heads/${branch}`)
  out(`  gh workflow run try.yml --ref ${branch}${wanted.core.length ? ` -f core_specs="${names(wanted.core)}"` : ''}${wanted.mod.length ? ` -f mod_tests="${names(wanted.mod)}"` : ''} -f systems="${SYSTEMS.join(' ')}"${usesClaude ? ` -f claude_code_version=${version}` : ''}`)

  let used = []
  let notes = []
  let slowest = []
  if (options.check) {
    const runs = runGate(gh, sha, wanted, version, after)
    ;({ used, notes, slowest } = runs)
    gate('三種系統上的結果', runs.held)
    for (const note of notes) out(`  （${note}）`)
    itemGate('同一個 commit 先前有沒有失敗過', runs.failures)
    const unused = [...reasons.keys()].filter(key => ID.test(key) && !explained.some(one => one.id === key))
    if (unused.length) out(`\n這些理由的編號對不到任何一項（改動變了編號就會變）：${unused.join('、')}`)
  }
  if (held) return (out(`\n沒通過，不給驗收派工單（${held} 項）。`), 1)
  if (!options.check) return (out('\n本機的關卡通過。GitHub 跑完後加 --check 再執行一次，才給驗收派工單。'), 1)
  out(`\n全部通過。\n\n${brief({ items: options.items, records, base, sha, tests, lines, explained, reasons, notes, slowest, used })}`)

  return 0
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    process.exitCode = main(process.argv.slice(2))
  } catch (err) {
    console.error(String(err.stderr || err.message))
    process.exitCode = 2
  }
}
