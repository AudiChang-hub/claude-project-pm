// Checks before an acceptance round that hold for any repository (T-305), kept apart from what is this project's own
// (qa-ready.mjs). Pure: text and lists come in, findings go out; no git, no file reads, no processes. What a file type
// cannot be judged by is returned as not checked, never taken for fine.

const LEFTOVER = [
  [/(^|\/)(node_modules|dist|build|coverage|__pycache__|\.pytest_cache|\.next|\.cache)\/|\.(pyc|tsbuildinfo)$/, '快取或建置結果'],
  [/\.(log|tmp|temp|bak|orig|rej|swp)$|(^|\/)(~\$[^/]*|\.DS_Store|Thumbs\.db)$|~$/, '暫存檔'],
]

/** Of the files commits added or changed: those that are no source. `own` adds a project's patterns. */
export function leftovers(files, own = []) {
  return files.flatMap(file => {
    const kind = [...LEFTOVER, ...own].find(([pattern]) => pattern.test(file))

    return kind ? [`${file}：${kind[1]}進了 commit`] : []
  })
}

/** A file of the tests, by where it lies or what it is called. */
export const isTestFile = file => /(^|\/)(tests?|__tests__|spec)\/|\.(test|spec)\.[^/.]+$/.test(file)
/** The languages the checks below can read. */
const READ = /\.(tsx?|jsx?|mjs|cjs)$/
/** Files besides the tests that set how long a test or a run may take. */
const SETS_LIMITS = /(^|\/)package\.json$|^\.github\/workflows\/[^/]+\.ya?ml$/

const LIMIT = /(timeout(Ms|-minutes)?["']?\s*[:=]|--test-timeout=|\b[A-Z][A-Z0-9_]*(_MS|_LIMIT|BOUNDS)\b\s*[=:])/
const OFF = /\b(test|it|describe|kitTest)\.(skip|only|todo)\b|([{,]|^)\s*(skip|only|todo)\s*:|\bt\.(skip|todo)\(/
/** A line without its strings and comment: a word inside them turns no test off. */
const codeOf = line => line.replace(/(['"`])(?:\\.|(?!\1)[^\\])*\1/g, "''").replace(/^(\/\/|\*|\/\*).*|\/\/.*/, '')
const ASSERT = /\b(assert(\.\w+)?|expect)\s*\(/g
const TESTCASE = /^\s*(kitTest|test|it)\s*\(/

/**
 * The lines of each file in a git diff, with their numbers. Made with --unified=1000000, a file's old lines are all
 * there, which an assertion over several lines needs.
 */
export function readDiff(text) {
  const out = []
  let one
  let old = 0
  let now = 0
  let inHunk = false
  for (const line of text.split('\n')) {
    const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)/.exec(line)
    if (line.startsWith('diff --git ')) {
      one = { from: '', file: '', removed: [], added: [], before: [], isBinary: false }
      out.push(one)
      inHunk = false
    } else if (!one) continue
    else if (hunk) {
      ;[old, now, inHunk] = [Number(hunk[1]), Number(hunk[2]), true]
    } else if (inHunk && line.startsWith('-')) {
      one.before[old] = line.slice(1)
      one.removed.push({ at: old++, text: line.slice(1).trim() })
    } else if (inHunk && line.startsWith('+')) one.added.push({ at: now++, text: line.slice(1).trim() })
    else if (inHunk && line.startsWith(' ')) {
      one.before[old++] = line.slice(1)
      now++
    } else if (inHunk) continue
    else if (line.startsWith('--- a/')) one.from = line.slice(6).replace(/\t$/, '')
    else if (line.startsWith('+++ b/')) one.file = line.slice(6).replace(/\t$/, '')
    else if (line.startsWith('Binary files ')) one.isBinary = true
  }

  return out
}

/** The line numbers (from 1) that belong to an assertion, however many it spans. */
function assertionLines(text) {
  const lines = new Set()
  const lineOf = index => text.slice(0, index).split('\n').length
  for (const match of text.matchAll(ASSERT)) {
    let depth = 0
    let quote = ''
    let i = match.index + match[0].length - 1
    for (; i < text.length && i < match.index + 4000; i++) {
      const c = text[i]
      if (c === '\\') i++
      else if (quote) {
        if (c === quote || (c === '\n' && quote !== '`')) quote = ''
      } else if (c === "'" || c === '"' || c === '`') quote = c
      else if (c === '(') depth++
      // expect(x).not.toEqual(y) goes on past the first bracket, over as many lines as it takes.
      else if (c === ')' && --depth === 0 && !/^(\s*\.\s*\w+)+\s*\(/.test(text.slice(i + 1, i + 200))) break
    }
    const end = text.indexOf('\n', i)
    for (let line = lineOf(match.index), last = lineOf(end < 0 ? text.length : end); line <= last; line++) lines.add(line)
  }

  return lines
}

/**
 * Whether the tests became weaker. `changed` is the range's files as [{ status, file, from }], `diff` its git diff
 * (-M, --unified=1000000). `findings` are deleted, skipped, dropped or rewritten checks and changed limits;
 * `notChecked` the files among the tests that could not be judged.
 */
export function weakenedTests(changed, diff) {
  const findings = []
  const notChecked = new Set()
  const matters = file => isTestFile(file) || SETS_LIMITS.test(file)
  for (const one of changed) {
    const file = one.from || one.file
    if (!isTestFile(file) && !isTestFile(one.file)) continue
    if (!READ.test(one.file) && !SETS_LIMITS.test(one.file)) notChecked.add(one.file)
    else if (one.status === 'D') findings.push(`${one.file}：整個測試檔刪掉了`)
    else if (one.status === 'R' && isTestFile(file) && !isTestFile(one.file)) findings.push(`${file}：改名成 ${one.file}，看起來不再是測試`)
  }
  const parts = readDiff(diff).filter(one => matters(one.file || one.from))
  for (const one of parts) if (one.isBinary) notChecked.add(one.file || one.from)
  const judged = parts.filter(one => READ.test(one.file || one.from) || SETS_LIMITS.test(one.file || one.from))
  // A line that is only moved, within a file or to another one, is neither gone nor new.
  const pool = side => {
    const count = new Map()
    for (const one of judged) for (const line of one[side]) count.set(line.text, (count.get(line.text) ?? 0) + 1)

    return text => count.get(text) > 0 && count.set(text, count.get(text) - 1).size > 0
  }
  const [movedTo, movedFrom] = [pool('added'), pool('removed')]
  const deleted = new Set(changed.filter(one => one.status === 'D').map(one => one.file))
  let had = 0
  let have = 0
  for (const one of judged) {
    const file = one.file || one.from
    const isCode = isTestFile(file) && READ.test(file)
    const gone = one.removed.filter(line => !movedTo(line.text))
    const fresh = one.added.filter(line => !movedFrom(line.text))
    if (isCode) {
      for (const line of one.removed) had += line.text.match(ASSERT)?.length ?? 0
      for (const line of one.added) have += line.text.match(ASSERT)?.length ?? 0
      for (const line of fresh) if (OFF.test(codeOf(line.text))) findings.push(`${file}:${line.at}：加上 skip／only／todo：${line.text.slice(0, 120)}`)
    }
    if (deleted.has(file)) continue
    const asserts = isCode ? assertionLines([...one.before.slice(1)].map(line => line ?? '').join('\n')) : new Set()
    for (const line of gone) {
      const where = `${one.from || file}:${line.at}（舊行號）`
      if (LIMIT.test(line.text)) {
        const number = text => Number(/(\d[\d_]*)/.exec(text.slice(LIMIT.exec(text)?.index ?? 0))?.[1].replaceAll('_', ''))
        const name = text => text.replace(/\d[\d_]*/g, '#')
        const next = fresh.find(other => name(other.text) === name(line.text)) ?? fresh.find(other => LIMIT.test(other.text))
        const raised = next && number(next.text) > number(line.text)
        findings.push(`${where}：時間上限${raised ? '調高了' : '改了或拿掉了'}：${line.text.slice(0, 100)}${next ? ` → ${next.text.slice(0, 100)}` : ''}`)
      } else if (asserts.has(line.at)) findings.push(`${where}：斷言或預期值改了、拿掉了：${line.text.slice(0, 120)}`)
      else if (isCode && TESTCASE.test(line.text)) findings.push(`${where}：測試案例改名或拿掉了：${line.text.slice(0, 120)}`)
    }
  }
  if (have < had) findings.push(`改到的測試檔合起來，斷言少了 ${had - have} 個（拿掉 ${had}、加上 ${have}）`)

  return { findings, notChecked: [...notChecked] }
}

/**
 * Green for exactly this commit, judged from the runs handed in. `runs`: [{ id, headSha, status, conclusion,
 * createdAt, said(cell) }], where said answers null when the run did not have that cell, '' when it passed there, and
 * otherwise what is wrong. `cells`: what has to be green, [{ group, item }]. The newest run that had a cell decides.
 */
export function greenFor(sha, cells, runs) {
  const own = runs.filter(run => run.headSha === sha).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
  if (!own.length) return { held: [`沒有 ${sha.slice(0, 7)} 的執行（別的 commit 的結果不算）`], used: [] }
  const held = own.filter(run => run.status !== 'completed').map(run => `執行 ${run.id} 還沒跑完（${run.status}）`)
  const done = own.filter(run => run.status === 'completed')
  const problems = new Map()
  const used = []
  for (const cell of cells) {
    let problem = '沒有跑過'
    for (const run of done) {
      const said = run.said(cell)
      if (said === null) continue
      problem = run.conclusion !== 'success' ? `執行 ${run.id} 的結論是 ${run.conclusion}` : said && `執行 ${run.id} ${said}`
      if (!problem) used.push({ run, cell })
      break
    }
    if (problem) {
      const key = `${cell.group}：${problem}`
      problems.set(key, [...(problems.get(key) ?? []), cell.item])
    }
  }
  for (const [problem, items] of problems) held.push(`${problem}：${items.join(' ')}`)

  return { held, used }
}
