// The gates before an acceptance round (T-305): this project's own tool, no part of the plugin. It hands out the brief
// for QA only when everything is green, and it never pushes, starts a run or publishes anything.
//   node scripts/qa-ready.mjs <item>... --range <base>..<sha> [--reason "<path or id>: <text>"]... [--check] [--ledger <file>]
// Without --check: what the range's files give away and the `gh workflow run try.yml` line to start, always with every
// test. With --check: the runs of exactly <sha> are read from GitHub (their real conclusion and the time each test
// took), and the brief follows. It does not judge whether a change to a test is harmless: every file on the side of the
// tests that was there before and was touched needs a reason of its own, which the brief repeats as the developer's
// claim, for QA to read the diff. So do a picture not drawn again and a failure before the green, by their id.
// Exit code: 0 the brief is printed, 1 held, 2 not run.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, posix } from 'node:path'
import { fileURLToPath } from 'node:url'

import { needed } from '../core/scripts/try-plan.mjs'
import { attemptSays, greenFor, leftovers } from './gate-checks.mjs'

const SYSTEMS = ['ubuntu', 'macos', 'windows']
const MIB = 1024 * 1024
/** An item that no path names, let through by a reason under its id. `same`: what the id is made of, where not the lines. */
const ID = /^[0-9a-f]{6}$/
const item = (file, head, lines = [], ...same) => ({ id: createHash('sha1').update([file, head, ...(same.length ? same : lines)].join('\0')).digest('hex').slice(0, 6), file, head, lines })

// ---------------------------------------------------------------------------------------------------------- git

/** The repository as it stands at a commit, read from git alone: a replay of an old range needs no checkout. */
function tree(repo, sha) {
  const git = (args, options) => execFileSync('git', ['-C', repo, '-c', 'core.quotepath=off', ...args], { maxBuffer: 256 * MIB, windowsHide: true, ...options })
  const files = git(['ls-tree', '-r', '-z', '--name-only', sha]).toString().split('\0').filter(Boolean)
  const code = files.filter(file => /\.(tsx?|mjs|cjs|js|json|ya?ml)$/.test(file) && !file.includes('\n'))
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
  const parts = git(['diff', '--numstat', '-z', '-M', '--no-ext-diff', '--no-textconv', base, sha]).split('\0')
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
  // Every commit of the range, not only its two ends: what one adds and the next takes out stays in the history.
  const added = new Set(git(['log', '--format=', '--name-only', '--no-renames', '--diff-filter=AM', '-z', `${base}..${sha}`]).split('\0').map(file => file.replace(/^\n+/, '')).filter(Boolean))
  const own = stale(after, changed)

  return { stop: [...leftovers([...added], OWN_LEFTOVERS), ...own.stop], items: own.items }
}

// --------------------------------------------------------------------------------------- 2 and 3. GitHub's runs

const plain = text => text.replace(/\x1b\[[0-9;]*m/g, '')
const NODE_MS = 600_000
/** The limit of a core test that says none, as the commands at a commit set it. */
const usualMs = at => Math.min(...[...`${at.read('.github/workflows/try.yml')} ${at.read('core/package.json')}`.matchAll(/--test-timeout[= ](\d+)/g)].map(m => Number(m[1])).filter(Boolean), NODE_MS)
/** Claude Code's own limit for a test of a mod; also what holds where a limit cannot be read. */
const ENGINE_MS = 5000

const NUMBER = String.raw`\d[\d_]*(?:\s*\*\s*\d[\d_]*)*`
const product = text => text.split('*').reduce((all, one) => all * Number(one.replaceAll('_', '')), 1)
/** A call that makes a test or a suite: its function, its title where written out, and the start of its options. */
const CALL = /(?<![\w.])(?:t\.)?(test|it|kitTest|describe|suite)(?:\.\w+)?\(\s*(?:(['"`])((?:\\.|\$\{(?:[^{}`]|`[^`]*`)*\}|(?!\2)[^\\])*)\2|[A-Za-z_][\w.]*)\s*,\s*(\{)?/g

/** What stands between the brace at `at` and the one that closes it. */
function braced(text, at) {
  let depth = 0
  let end = at
  for (; end < text.length; end++) if ((depth += text[end] === '{' ? 1 : text[end] === '}' ? -1 : 0) === 0) break

  return text.slice(at + 1, end)
}

/**
 * The limits one file names, read from its text: by title (`${…}` stands for anything), those of calls whose title
 * is not written out (`shared`), and the titles of suites. `constants`: the numbers a limit may be named by.
 */
function limitsIn(text, constants) {
  const titled = []
  const shared = []
  const suites = []
  for (const found of text.matchAll(CALL)) {
    const [whole, call, , title, brace] = found
    const said = /\btimeout(?:Ms)?\b(?:\s*:\s*([^,}\n]+))?/.exec(brace ? braced(text, found.index + whole.length - 1) : '')
    const value = said && (said[1]?.trim() ?? said[0])
    const ms = said ? (new RegExp(`^${NUMBER}$`).test(value) ? product(value) : (constants.get(value) ?? ENGINE_MS)) : undefined
    const words = title?.split(/\$\{(?:[^{}`]|`[^`]*`)*\}/).map(part => part.replace(/\\(.)/g, '$1'))
    const weight = words?.join('').length
    const pattern = weight ? new RegExp(`^${words.map(part => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('[^]*')}$`) : undefined
    if (call === 'describe' || call === 'suite') pattern && suites.push(pattern)
    else if (pattern) titled.push({ pattern, weight, ms })
    else if (ms !== undefined) shared.push(ms)
  }

  return { titled, shared, suites, replaces: /\bconst test = /.test(text) }
}

/**
 * The limit a test is judged by, asked by its name and the files it can be from: the smaller of what those files said
 * of that name at the start of the range and say now, or the usual one. A file that is new is asked about in every
 * test file the range touched, so that a test that moved keeps its limit.
 */
export function limitFor(before, after, changed) {
  const cameFrom = new Map(changed.filter(one => one.status === 'R').map(one => [one.file, one.from]))
  const isTest = file => isCoreSpec(file) || isModTest(file)
  const was = new Set(before.files.filter(isTest))
  const touched = changed.map(one => one.from).filter(file => was.has(file))
  const known = new Map()
  const of = (at, test) => {
    const key = `${at === after} ${test}`
    if (!known.has(key)) {
      const constants = new Map()
      for (const file of needed([test], '.', at.read, at.files).filter(file => posix.dirname(file) === posix.dirname(test))) {
        for (const [, name, ms, limit, its] of at.read(file).matchAll(new RegExp(String.raw`\b(?:const|let)\s+(\w+)\s*=\s*(${NUMBER})|\b(\w*[Tt]imeout\w*)\s*=\s*(${NUMBER})`, 'g')))
          constants.set(name ?? limit, Math.min(product(ms ?? its), constants.get(name ?? limit) ?? Infinity))
      }
      known.set(key, limitsIn(at.read(test), constants))
    }

    return known.get(key)
  }

  return (name, tests) => {
    const all = tests.flatMap(test => {
      const from = cameFrom.get(test) ?? test
      const files = [...(after.files.includes(test) ? [[after, test]] : []), ...(was.has(from) ? [from] : touched).map(file => [before, file])]
      const read = files.map(([at, file]) => of(at, file))
      const shared = read.flatMap(one => one.shared)
      // A mod's test has the engine's limit, unless its file gives `test` another one of its own.
      const usual = isModTest(test) ? (read.some(one => one.replaces) && shared.length ? Math.min(...shared) : ENGINE_MS) : Math.min(usualMs(before), usualMs(after), ...shared)

      return read.map(one => {
        // Of the titles that fit the name and name a limit (a function that makes tests names it at its own), the one
        // that says most of it; of two that say the same, the lower limit.
        const fits = one.titled.filter(other => other.pattern.test(name))
        const [best] = fits.filter(other => other.ms !== undefined).sort((a, b) => b.weight - a.weight || a.ms - b.ms)

        return { usual, ms: best ? best.ms : fits.length ? usual : undefined, isSuite: one.suites.some(pattern => pattern.test(name)) }
      })
    })
    const own = all.filter(each => each.ms !== undefined)
    if (own.length) return { ms: Math.min(...own.map(each => each.ms)), isSuite: false }

    return { ms: Math.min(...all.map(each => each.usual)), isSuite: all.some(each => each.isSuite) }
  }
}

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
 * The runs of exactly this commit: whether every test wanted passed everywhere (by try.yml), in what time, which did
 * not run somewhere, and what failed before. `failures` are items, `notes` are for the brief.
 */
export function runGate(gh, sha, wanted, version, at, limit) {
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
        if (!job.ran.get(test)) return ''

        return job.times.length ? '' : '的紀錄讀不出每個測試的時間'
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

  const slow = []
  const jobs = new Map(used.map(({ run, cell }) => [`${run.id} ${jobOf(run.plan, cell)}`, { run, job: jobOf(run.plan, cell) }]))
  for (const { run, job } of jobs.values()) {
    const { times, nested } = run.jobs.get(job)
    for (const one of times) {
      // node's report names no file: judged by every spec of the run that it could be from.
      const { ms, isSuite } = limit(one.name, job.startsWith('mod ') ? [`tests/${one.file}`] : run.plan.core.map(spec => `core/test/${spec}`))
      if (isSuite && nested.has(one.name)) continue
      if (one.ms >= ms / 2) slow.push(`${job}：${one.file ? `tests/${one.file} ` : ''}「${one.name}」用了 ${(one.ms / 1000).toFixed(1)} 秒，上限 ${ms / 1000} 秒`)
    }
  }

  // The run that holds the gate is red by itself; once a newer one is green, its failure is an item.
  return { held: [...unreadable, ...held], slow: [...new Set(slow)], failures: failures.filter(one => !(one.isLast && red.has(one.run))), notes, used: [...new Set([...jobs.values()].map(one => one.run.id))] }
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

function brief({ items, records, base, sha, tests, lines, explained, reasons, notes, used }) {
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
  const reasons = new Map()
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--check') options.check = true
    else if (argv[i] === '--reason') {
      const [, id, why] = /^\s*([^:：]+?)\s*[:：]\s*([^]*\S)\s*$/.exec(argv[++i] ?? '') ?? []
      if (!id || why.replace(/\s/g, '').length < 5) return (out(`--reason 要寫成 "<路徑或編號>: <理由>"，每一項各寫一句：${argv[i] ?? '（沒有內容）'}\n${USAGE}`), 2)
      if (reasons.has(id)) return (out(`${id} 有兩個理由，留一個。`), 2)
      reasons.set(id, why)
    } else if (['--range', '--ledger'].includes(argv[i])) options[argv[i].slice(2)] = argv[++i]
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

  const changed = changes(git, base, sha)
  if (!changed.length) return (out('這個範圍沒有任何改動。'), 2)
  const [before, after] = [tree(cwd, base), tree(cwd, sha)]
  const wanted = allTests(after.files)
  const tests = testFiles(changed)
  const lines = numstat(git, base, sha)
  const asked = tests.filter(one => !one.isNew)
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
  if (options.check) {
    const runs = runGate(gh, sha, wanted, version, after, limitFor(before, after, changed))
    ;({ used, notes } = runs)
    gate('三種系統上的結果', runs.held)
    for (const note of notes) out(`  （${note}）`)
    if (used.length) gate('單一測試的時間（不到上限的一半；上限照範圍起點的算）', runs.slow)
    else out('\n[沒檢查] 單一測試的時間：還沒有可以看的結果')
    itemGate('同一個 commit 先前有沒有失敗過', runs.failures)
    const unused = [...reasons.keys()].filter(key => ID.test(key) && !explained.some(one => one.id === key))
    if (unused.length) out(`\n這些理由的編號對不到任何一項（改動變了編號就會變）：${unused.join('、')}`)
  }
  if (held) return (out(`\n沒通過，不給驗收派工單（${held} 項）。`), 1)
  if (!options.check) return (out('\n本機的關卡通過。GitHub 跑完後加 --check 再執行一次，才給驗收派工單。'), 1)
  out(`\n全部通過。\n\n${brief({ items: options.items, records, base, sha, tests, lines, explained, reasons, notes, used })}`)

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
