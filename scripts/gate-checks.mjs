// Checks before an acceptance round that hold for any repository (T-305), kept apart from what is this project's own
// (qa-ready.mjs). Pure: lists come in, findings go out; no git, no file reads, no processes. Whether the tests became
// weaker is test-changes.mjs.

const LEFTOVER = [
  [/(^|\/)(node_modules|dist|build|coverage|__pycache__|\.pytest_cache|\.next|\.cache)\/|\.(pyc|tsbuildinfo)$/, '快取或建置結果'],
  [/^(?!(.*\/)?(fixtures|__fixtures__|testdata)\/).*(\.(log|tmp|temp|bak|orig|rej|swp)$|(^|\/)(~\$[^/]*|\.DS_Store|Thumbs\.db)$|~$)/, '暫存檔'],
  // Values of one machine, and often its secrets; an example of such a file is none.
  [/(^|\/)\.env(?![^/]*(example|sample|template))[^/]*$/i, '環境設定（可能有密碼）'],
]

/** Of the files commits added or changed: those that are no source. `own` adds a project's patterns. */
export function leftovers(files, own = []) {
  return files.flatMap(file => {
    const kind = [...LEFTOVER, ...own].find(([pattern]) => pattern.test(file))

    return kind ? [`${file}：${kind[1]}進了 commit`] : []
  })
}

/** Conclusions of a run or a job that are no failure. One called off proves nothing either way, and is said. */
const NO_FAILURE = new Set(['success', 'skipped', 'neutral', 'cancelled', '', null, undefined])
/** What went wrong in one attempt of a run: 'failure', 'cancelled' or ''. A failed job counts also where the rest was called off. */
export const attemptSays = (conclusion, jobs = []) => (!NO_FAILURE.has(conclusion) || jobs.some(job => !NO_FAILURE.has(job.conclusion)) ? 'failure' : conclusion === 'cancelled' ? 'cancelled' : '')

/**
 * Green for exactly this commit, judged from the runs handed in. `runs`: [{ id, headSha, status, conclusion,
 * createdAt, said(cell) }], where said answers null when the run did not have that cell, '' when it passed there, and
 * otherwise what is wrong; `why(cell)`, where there is one, says what a run that is not green has to do with that cell.
 * `cells`: what has to be green, [{ group, item }]. The newest run that had a cell decides;
 * `red` are the runs that hold the gate by their own conclusion.
 */
export function greenFor(sha, cells, runs) {
  const own = runs.filter(run => run.headSha === sha).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
  if (!own.length) return { held: [`沒有 ${sha.slice(0, 7)} 的執行（別的 commit 的結果不算）`], used: [], red: new Set() }
  const held = own.filter(run => run.status !== 'completed').map(run => `執行 ${run.id} 還沒跑完（${run.status}）`)
  const done = own.filter(run => run.status === 'completed')
  const problems = new Map()
  const red = new Set()
  const used = []
  for (const cell of cells) {
    let problem = '沒有跑過'
    for (const run of done) {
      const said = run.said(cell)
      if (said === null) continue
      problem = run.conclusion !== 'success' ? `執行 ${run.id} 的結論是 ${run.conclusion}${run.why?.(cell) ?? ''}` : said && `執行 ${run.id} ${said}`
      if (!problem) used.push({ run, cell })
      else if (run.conclusion !== 'success') red.add(run.id)
      break
    }
    if (problem) {
      const key = `${cell.group}：${problem}`
      problems.set(key, [...(problems.get(key) ?? []), cell.item])
    }
  }
  for (const [problem, items] of problems) held.push(`${problem}：${items.join(' ')}`)

  return { held, used, red }
}
