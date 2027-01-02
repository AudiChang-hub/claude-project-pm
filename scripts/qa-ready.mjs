// The gates before an acceptance round (T-305): this project's own tool, no part of the plugin. It hands out the brief
// for QA only when everything is green, and it never pushes, starts a run or publishes anything.
//   node scripts/qa-ready.mjs <item>... --range <base>..<sha> [--reason "<text>"] [--check] [--ledger <file>]
// Without --check: which tests the range affects (worked out from its files), what its files give away, and the
// `gh workflow run try.yml` line to start. With --check: the runs of exactly <sha> are read from GitHub (their real
// conclusion and the time each test took), and the brief follows. Exit code: 0 the brief is printed, 1 held, 2 not run.
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, posix } from 'node:path'
import { fileURLToPath } from 'node:url'

import { needed } from '../core/scripts/try-plan.mjs'
import { greenFor, leftovers, weakenedTests } from './gate-checks.mjs'

const SYSTEMS = ['ubuntu', 'macos', 'windows']
const MIB = 1024 * 1024

// ---------------------------------------------------------------------------------------------------------- git

/** The repository as it stands at a commit, read from git alone: a replay of an old range needs no checkout. */
function tree(repo, sha) {
  const git = (args, options) => execFileSync('git', ['-C', repo, '-c', 'core.quotepath=off', ...args], { maxBuffer: 256 * MIB, windowsHide: true, ...options })
  const files = git(['ls-tree', '-r', '-z', '--name-only', sha]).toString().split('\0').filter(Boolean)
  const code = files.filter(file => /\.(tsx?|mjs|cjs|js|json|ya?ml)$/.test(file))
  // One process for all of them: one each takes most of a minute on Windows.
  const out = git(['cat-file', '--batch'], { input: code.map(file => `${sha}:${file}\n`).join('') })
  const texts = new Map()
  let at = 0
  for (const file of code) {
    const end = out.indexOf(10, at)
    const size = Number(out.subarray(at, end).toString().split(' ')[2])
    texts.set(file, out.subarray(end + 1, end + 1 + size).toString())
    at = end + size + 2
  }

  return { files, read: file => texts.get(file) ?? '' }
}

/** What the range changed, a renamed file as one: [{ status, file, from }]. */
function changes(git, base, sha) {
  const parts = git(['diff', '--name-status', '-z', '-M', base, sha]).split('\0')
  const out = []
  for (let i = 0; i + 1 < parts.length; ) {
    const status = parts[i++][0]
    const from = parts[i++]
    out.push(status === 'R' || status === 'C' ? { status, from, file: parts[i++] } : { status, from, file: from })
  }

  return out
}

// ------------------------------------------------------------------------------------------------- 1. selection

const isCoreSpec = file => /^core\/test\/[^/]+\.spec\.ts$/.test(file)
const isModTest = file => /^tests\/[^/]+\.test\.ts$/.test(file)

/** What a spec reads by a path written out in it, which no import shows: files, and folders as all their files. */
function byPath(spec, text, files) {
  const found = []
  const add = path => {
    const clean = posix.normalize(path).replace(/\/$/, '')
    if (clean === '.' || clean.startsWith('..')) return
    // A folder, or the start of a name that goes on with a variable.
    for (const file of files) if (file === clean || file.startsWith(`${clean}/`)) found.push(file)
  }
  const here = posix.dirname(spec)
  for (const [, , path] of text.matchAll(/new URL\(\s*(['"`])(\.[^'"`$]*)(?:\$\{[^}]*\}[^'"`]*)?\1\s*,\s*import\.meta\.url/g)) add(posix.join(here, path))
  for (const [, list] of text.matchAll(/join\(\s*import\.meta\.dirname\s*,((?:\s*'[^']*'\s*,?)+)\)/g)) add(posix.join(here, ...[...list.matchAll(/'([^']*)'/g)].map(m => m[1])))

  return found
}

/** A spec that reads the repository by paths it puts together itself. */
const READS_THE_TREE = /import\.meta\.dirname|fileURLToPath\(import\.meta\.url\)\),\s*'\.\.'|new URL\(\s*'(\.\.\/)*\.\.\/?'\s*,/
/** A spec that starts the program, which then loads what no import of the spec names. */
const STARTS_THE_PROGRAM = /serverCommand\(|src\/main\.ts|src\/antigravity\/main\.ts|PROJECT_PM_BIN|dist\//
/** A mod test that runs in the engine: the engine loads every hook of the plugin, not only what the test imports. */
const IN_THE_ENGINE = /\(\s*\$\s*[,)]|\$\s*=>/

export function select(at, changed) {
  const { files, read } = at
  const has = new Set(files)
  const closure = file => needed([file], '.', read, files)
  const core = files.filter(isCoreSpec)
  const mod = files.filter(isModTest)
  const built = /BUILT = \[(.*)\]/.exec(read('core/scripts/try-plan.mjs'))?.[1].match(/[\w-]+\.spec\.ts/g) ?? []
  const imports = new Map([...core, ...mod].map(test => [test, new Set(closure(test))]))
  const paths = new Map(core.map(spec => [spec, new Set(byPath(spec, read(spec), files).flatMap(file => (/\.(tsx?|mjs|js)$/.test(file) ? closure(file) : [file])))]))
  const starters = core.filter(spec => built.includes(posix.basename(spec)) || STARTS_THE_PROGRAM.test(read(spec)))
  const readers = core.filter(spec => READS_THE_TREE.test(read(spec)))
  const engine = mod.filter(test => [...imports.get(test)].filter(file => file.startsWith('tests/')).some(file => IN_THE_ENGINE.test(read(file))))
  const loaded = new Set(has.has('hooks/register.tsx') ? closure('hooks/register.tsx') : [])
  const inProgram = new Set(['core/src/main.ts', 'core/src/antigravity/main.ts'].filter(file => has.has(file)).flatMap(closure))

  const picked = { core: new Set(), mod: new Set() }
  const why = new Map()
  const take = (group, tests, reason, file) => {
    if (!tests.length) return
    for (const test of tests) picked[group].add(test)
    if (!why.has(reason)) why.set(reason, { files: new Set(), tests: new Set() })
    why.get(reason).files.add(file)
    for (const test of tests) why.get(reason).tests.add(test)
  }
  const unread = []

  for (const file of new Set(changed.flatMap(one => (one.status === 'R' ? [one.from, one.file] : [one.file])))) {
    if (isCoreSpec(file) || isModTest(file)) {
      if (has.has(file)) take(isCoreSpec(file) ? 'core' : 'mod', [file], '改到的測試自己', file)
      continue
    }
    const byImport = { core: core.filter(spec => imports.get(spec).has(file)), mod: mod.filter(test => imports.get(test).has(file)) }
    const named = core.filter(spec => paths.get(spec).has(file))
    take('core', byImport.core, 'import 找得到', file)
    take('mod', byImport.mod, 'import 找得到', file)
    take('core', named, '測試依路徑讀它', file)
    const reached = byImport.core.length + byImport.mod.length + named.length > 0
    const whole = (group, reason) => take(group, group === 'core' ? core : mod, `整組 ${group}：${reason}`, file)

    if (file.startsWith('core/')) {
      if (/^core\/(src\/(web|panel)|templates|antigravity|shims)\//.test(file)) whole('core', '打包或安裝時帶進程式的檔案，import 看不到')
      else if (/^core\/(package(-lock)?\.json|tsconfig\.json|\.node-version)$/.test(file)) whole('core', '整個 core 的建置設定')
      else if (!reached) whole('core', '沒有 import 或路徑找得到用它的測試，無法確定')
      if (/^core\/(src|templates|scripts|package|tsconfig)/.test(file)) take('core', starters, '測試會啟動做好的程式，import 看不到', file)
    } else if (/^(hooks|types|\.claude-plugin|tests)\//.test(file)) {
      if (loaded.has(file) || /^(hooks\/hooks\.json|\.claude-plugin\/|types\/)/.test(file)) take('mod', engine, '引擎會載入整個外掛的 hooks，在引擎裡跑的測試全部要跑', file)
      else if (!reached) whole('mod', '沒有 import 找得到用它的測試，無法確定')
      if (file.startsWith('.claude-plugin/')) whole('mod', '外掛的設定檔')
      if (inProgram.has(file)) take('core', starters, '做好的程式裡也有這個檔案', file)
    } else if (file.startsWith('.github/')) {
      take('core', core.filter(spec => read(spec).includes('.github')), '讀 .github 的測試', file)
    } else if (!reached) {
      if (file.startsWith('scripts/')) whole('core', '沒有測試讀這支腳本，無法確定')
    }
    if (/^(hooks|types|core\/src)\//.test(file)) take('core', readers, '測試自己組路徑讀整個原始碼', file)
    else if (!file.startsWith('core/') && !/^(tests|\.github)\//.test(file)) take('core', readers, '從專案根目錄讀檔的測試', file)
    if (![...why.values()].some(one => one.files.has(file))) unread.push(file)
  }
  const names = set => [...set].map(file => posix.basename(file)).sort()

  return { core: names(picked.core), mod: names(picked.mod), why, unread, all: { core: core.length, mod: mod.length } }
}

// ----------------------------------------------------------------------------------------------------- 4. files

/** This project's generated and local files, beside what no project commits. */
const OWN_LEFTOVERS = [
  [/\.generated\.ts$|^docs\/demo\/drawn\.js$|^\.claude-plugin\/types\//, '產生的檔案'],
  [/^core\/Microsoft\/|^\.claude\//, '暫存檔或本機設定'],
]

/** Files this project makes from others and commits: out of date where the source moved and they did not. */
function stale(after, changed) {
  const stop = []
  const explain = []
  const touched = new Set(changed.flatMap(one => [one.from, one.file]))
  if (touched.has('core/package.json') || touched.has('core/package-lock.json')) {
    const json = file => JSON.parse(after.read(file) || '{}')
    const [pkg, lock] = [json('core/package.json'), json('core/package-lock.json')]
    const root = lock.packages?.['']
    const same = name => JSON.stringify(Object.entries(pkg[name] ?? {}).sort()) === JSON.stringify(Object.entries(root?.[name] ?? {}).sort())
    if (root && (pkg.version !== root.version || !same('dependencies') || !same('devDependencies'))) stop.push('core/package-lock.json：和 core/package.json 對不上，過期了（在 core/ 重跑 npm install）')
  }
  for (const [source, images] of [['overview', /^docs\/images\/overview(-zh-TW)?\.png$/], ['hero', /^docs\/images\/hero-/], ['board', /^docs\/images\/(board-|how-states)/]]) {
    if (touched.has(`docs/demo/${source}.html`) && ![...touched].some(file => images.test(file))) explain.push(`docs/demo/${source}.html 改了，它畫出的圖片沒有重拍`)
  }

  return { stop, explain }
}

/**
 * What the range's files give away. `stop`: no reason lets it through. `explain`: let through with --reason, which the
 * brief repeats as the developer's claim. `notChecked`: test files no check here can read.
 */
function fileGate(git, after, changed, base, sha) {
  // Every commit of the range, not only its two ends: what one adds and the next takes out stays in the history.
  const added = new Set(git(['log', '--format=', '--name-only', '--no-renames', '--diff-filter=AM', '-z', `${base}..${sha}`]).split('\0').map(file => file.replace(/^\n+/, '')).filter(Boolean))
  const tests = weakenedTests(changed, git(['diff', '--unified=1000000', '-M', '--no-color', '--no-ext-diff', '--src-prefix=a/', '--dst-prefix=b/', base, sha]))
  const own = stale(after, changed)

  return { stop: [...leftovers([...added], OWN_LEFTOVERS), ...own.stop], explain: [...tests.findings, ...own.explain], notChecked: tests.notChecked }
}

// --------------------------------------------------------------------------------------- 2 and 3. GitHub's runs

const plain = text => text.replace(/\x1b\[[0-9;]*m/g, '')
const escaped = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** The time limits written in a test file and what it shares: the default, and one for each title that has its own. */
export function limits(test, at, fallback) {
  const group = posix.dirname(test)
  const texts = needed([test], '.', at.read, at.files).filter(file => posix.dirname(file) === group).map(file => at.read(file))
  const constants = new Map(texts.flatMap(text => [...text.matchAll(/\bconst (\w+)\s*=\s*([\d_]+)\b/g)].map(m => [m[1], Number(m[2].replaceAll('_', ''))])))
  const titled = []
  const defaults = []
  for (const text of texts) {
    for (const call of text.matchAll(/(?<![.\w])(?:kitTest|test|it)\(\s*(?:(['"`])((?:\\.|(?!\1)[^\\])*)\1|(\w+))\s*,/g)) {
      const options = text.slice(call.index + call[0].length, call.index + call[0].length + 300).split(/=>|\basync\b|\bfunction\b|\n\s*(?:kitTest|test|it)\(/)[0]
      const value = /\btimeout(?:Ms)?\s*:\s*(\w+)/.exec(options)?.[1]
      const ms = value && (/^\d/.test(value) ? Number(value.replaceAll('_', '')) : constants.get(value))
      if (!ms) continue
      const title = call[2]
      const parts = title?.replace(/\\(['"`])/g, '$1').split(/\$\{(?:[^{}]|\{[^{}]*\})*\}/)
      if (!parts?.some(Boolean)) defaults.push(ms)
      else titled.push({ pattern: new RegExp(`${parts.map(escaped).join('.*')}$`), weight: parts.join('').length, ms })
    }
  }
  const usual = defaults.length ? Math.min(...defaults) : fallback

  return name => {
    const own = titled.filter(one => one.pattern.test(name)).sort((a, b) => b.weight - a.weight || a.ms - b.ms)[0]

    return { ms: own?.ms ?? usual, own: own?.weight ?? 0 }
  }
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
      const said = /^(core|mod|systems)=(.*)$/.exec(line)
      if (said) plan[said[1]] = said[1] === 'systems' ? JSON.parse(said[2]) : said[2].split(' ').filter(Boolean)
      continue
    }
    if (!jobs.has(name)) jobs.set(name, { times: [], files: new Set(), suites: new Set(), version: '', file: '' })
    const job = jobs.get(name)
    let found
    if ((found = /^tests[\\/]([\w.-]+\.test\.ts):$/.exec(line))) job.files.add((job.file = `tests/${found[1]}`))
    else if ((found = /^\((?:pass|fail)\) (.*) \[([\d.]+)(ms|s)\]$/.exec(line))) job.times.push({ file: job.file, name: found[1], ms: Number(found[2]) * (found[3] === 's' ? 1000 : 1) })
    else if ((found = /^ *▶ (.*)$/.exec(line))) job.suites.add(found[1])
    else if ((found = /^ *[✔✖] (.*) \(([\d.]+)ms\)(?: # .*)?$/.exec(line))) job.times.push({ file: '', name: found[1], ms: Number(found[2]) })
    else if ((found = /^(\d+\.\d+\.\d+\S*) \(Claude Code\)$/.exec(line))) job.version = found[1]
  }

  return { plan, jobs }
}

/** The runs of try.yml for exactly this commit: whether every test wanted passed everywhere, and in what time. */
export function runGate(gh, sha, wanted, version, at) {
  const unreadable = []
  const slow = []
  const listed = JSON.parse(gh(['run', 'list', '--workflow', 'try.yml', '--commit', sha, '--limit', '100', '--json', 'databaseId,headSha,status,conclusion,createdAt']))
  const runs = listed.filter(run => run.headSha === sha).map(run => {
    let said = { plan: {}, jobs: new Map() }
    let results = new Map()
    if (run.status === 'completed') {
      try {
        results = new Map(JSON.parse(gh(['run', 'view', String(run.databaseId), '--json', 'jobs'])).jobs.map(job => [job.name, job.conclusion]))
        said = readLog(gh(['run', 'view', String(run.databaseId), '--log']))
      } catch (err) {
        // A run called off early has no log: it covers nothing. One that says it passed has to be readable.
        if (run.conclusion === 'success') unreadable.push(`執行 ${run.databaseId} 的紀錄讀不到：${String(err.message).split('\n')[0]}`)
      }
    }

    return {
      ...run,
      ...said,
      id: run.databaseId,
      said({ group, item }) {
        const [kind, on] = /^(\w+) \((.*)\)$/.exec(group).slice(1)
        if (!said.plan[kind]?.includes(item) || !said.plan.systems?.includes(on)) return null
        const job = said.jobs.get(group)
        if (results.get(group) !== 'success') return `的 ${group} 是 ${results.get(group) ?? '不存在'}`
        if (kind === 'mod' && job?.version !== version) return `用的 Claude Code 是 ${job?.version || '看不出來'}，要 ${version}`
        if (kind === 'mod' && !job.files.has(`tests/${item}`)) return '的紀錄裡沒有它的結果'

        return job?.times.length ? '' : '的紀錄讀不出每個測試的時間'
      },
    }
  })
  const cells = ['core', 'mod'].flatMap(kind => wanted[kind].flatMap(item => SYSTEMS.map(system => ({ group: `${kind} (${system}-latest)`, item }))))
  const { held, used } = greenFor(sha, cells, runs)
  const jobs = new Map(used.map(({ run, cell }) => [`${run.id} ${cell.group}`, { run, job: cell.group }]))

  const specs = new Map()
  const limitOf = (file, fallback) => specs.get(file) ?? specs.set(file, limits(file, at, fallback)).get(file)
  for (const { run, job } of jobs.values()) {
    const { times, suites } = run.jobs.get(job)
    for (const one of times) {
      if (suites.has(one.name)) continue
      // node's report names no file: the spec that writes a limit under this very title, else the usual 10 minutes.
      const limit = job.startsWith('mod ') ? limitOf(one.file, 5000)(one.name).ms : (run.plan.core.map(spec => limitOf(`core/test/${spec}`, 600_000)(one.name)).filter(l => l.own).sort((a, b) => b.own - a.own || a.ms - b.ms)[0]?.ms ?? 600_000)
      if (one.ms > limit / 2) slow.push(`${job}：${one.file ? `${one.file} ` : ''}「${one.name}」用了 ${(one.ms / 1000).toFixed(1)} 秒，上限 ${limit / 1000} 秒`)
    }
  }

  return { held: [...unreadable, ...held], slow, used: [...new Set([...jobs.values()].map(one => one.run.id))] }
}

// ----------------------------------------------------------------------------------------------- 5. the brief

/** The items' acceptance criteria, from the ledger file of the project: whichever copy has been written to most. */
function ledger(git, given) {
  const main = /^worktree (.*)$/m.exec(git(['worktree', 'list', '--porcelain']))[1]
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

function brief({ items, records, base, sha, changed, reason, explain, notChecked, used }) {
  const tests = changed.filter(one => /^(tests|core\/test)\/|\.test\.mjs$/.test(one.file))
  const how = { A: '新增', M: '修改', D: '刪除', R: '改名', C: '複製' }

  return [
    '# 驗收派工單',
    '',
    `範圍：\`${base}..${sha}\`（用 \`git diff ${base} ${sha}\` 看）`,
    used.length ? `GitHub 上這個 commit 的執行：${used.join('、')}` : '這個範圍沒有受影響的測試，沒有 GitHub 執行。',
    '',
    '## 驗收條件（照工作清單原文）',
    ...items.flatMap(id => ['', `### T-${id}`, '', records.get(id)]),
    '',
    '## 這個範圍裡改到的測試檔',
    '',
    ...(tests.length ? tests.map(one => `- ${how[one.status] ?? one.status} ${one.status === 'R' ? `${one.from} → ` : ''}${one.file}`) : ['- 沒有']),
    ...(notChecked.length ? ['', '## 程式沒檢查、要你自己看的測試檔', '', ...notChecked.map(file => `- ${file}`)] : []),
    ...(reason && explain.length ? ['', '## 開發者的說法（未經查證，請自己判斷成不成立）', '', ...explain.map(line => `- ${line}`), '', `理由原文：${reason}`] : []),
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

const USAGE = '用法：node scripts/qa-ready.mjs <工作編號>... --range <base>..<sha> [--reason "<理由>"] [--check] [--ledger <檔案>]'

export function main(argv, { cwd = process.cwd(), gh, out = console.log } = {}) {
  const options = { items: [], check: false }
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--check') options.check = true
    else if (['--range', '--reason', '--ledger'].includes(argv[i])) options[argv[i].slice(2)] = argv[++i]
    else if (/^(T-)?\d+$/i.test(argv[i])) options.items.push(Number(argv[i].replace(/^T-/i, '')))
    else return (out(`看不懂 ${argv[i]}\n${USAGE}`), 2)
  }
  const ends = /^([^.].*?)\.\.([^.].*)$/.exec(options.range ?? '')
  if (!options.items.length || !ends) return (out(USAGE), 2)
  const git = args => execFileSync('git', ['-C', cwd, '-c', 'core.quotepath=off', ...args], { encoding: 'utf8', maxBuffer: 256 * MIB, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
  const [base, sha] = ends.slice(1).map(ref => git(['rev-parse', '--verify', `${ref}^{commit}`]).trim())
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

  const after = tree(cwd, sha)
  const changed = changes(git, base, sha)
  if (!changed.length) return (out('這個範圍沒有任何改動。'), 2)
  const wanted = select(after, changed)
  const version = /claude_code_version \|\| '([\d.]+)'/.exec(after.read('.github/workflows/ci.yml'))?.[1] ?? '2.1.328'
  const { stop, explain, notChecked } = fileGate(git, after, changed, base, sha)
  let held = 0
  const gate = (title, lines) => {
    held += lines.length
    out(`\n[${lines.length ? '擋下' : '通過'}] ${title}`)
    for (const line of lines) out(`  - ${line}`)
  }

  out(`範圍 ${base.slice(0, 7)}..${sha.slice(0, 7)}，改了 ${changed.length} 個檔案`)
  out(`\n受影響的測試：core ${wanted.core.length}/${wanted.all.core}，mod ${wanted.mod.length}/${wanted.all.mod}`)
  for (const [reason, { files, tests }] of wanted.why) out(`  - ${reason}（${tests.size} 個測試檔；因為 ${[...files].slice(0, 3).join('、')}${files.size > 3 ? ` 等 ${files.size} 個` : ''}）`)
  if (wanted.core.length) out(`  core: ${wanted.core.map(name => name.replace('.spec.ts', '')).join(' ')}`)
  if (wanted.mod.length) out(`  mod: ${wanted.mod.map(name => name.replace('.test.ts', '')).join(' ')}`)
  if (wanted.unread.length) out(`  沒有任何測試讀的檔案：${wanted.unread.join('、')}`)

  gate('產生的檔案、快取和暫存檔', stop)
  gate('測試有沒有變弱', options.reason ? [] : explain.length ? [...explain, '上面各項要用 --reason "<理由>" 說明才放行'] : [])
  if (options.reason && explain.length) {
    out('  以下附理由放行，理由會原文寫進派工單：')
    for (const line of explain) out(`  - ${line}`)
  }

  if (notChecked.length) out(`\n[沒檢查] 這些測試檔的類型程式判斷不了（不代表沒問題）：${notChecked.join('、')}`)

  let used = []
  const needs = wanted.core.length + wanted.mod.length > 0
  if (needs) {
    const names = list => list.map(name => name.replace(/\.(spec|test)\.ts$/, '')).join(' ')
    const usesClaude = wanted.mod.length || wanted.core.includes('binary.spec.ts')
    const branch = `try/qa-${sha.slice(0, 7)}`
    out('\n要在 GitHub 跑的（本程式不推送、不啟動；請 PM 看過內容後執行）：')
    out(`  git push origin ${sha}:refs/heads/${branch}`)
    out(`  gh workflow run try.yml --ref ${branch}${wanted.core.length ? ` -f core_specs="${names(wanted.core)}"` : ''}${wanted.mod.length ? ` -f mod_tests="${names(wanted.mod)}"` : ''} -f systems="${SYSTEMS.join(' ')}"${usesClaude ? ` -f claude_code_version=${version}` : ''}`)
    if (options.check) {
      const runs = runGate(gh, sha, wanted, version, after)
      used = runs.used
      gate('三種系統上的結果', runs.held)
      gate('單一測試的時間（不超過上限的一半）', runs.slow)
    }
  }
  if (held) return (out(`\n沒通過，不給驗收派工單（${held} 項）。`), 1)
  if (needs && !options.check) return (out('\n本機的關卡通過。GitHub 跑完後加 --check 再執行一次，才給驗收派工單。'), 1)
  out(`\n全部通過。\n\n${brief({ items: options.items, records, base, sha, changed, reason: options.reason, explain, notChecked, used })}`)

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
