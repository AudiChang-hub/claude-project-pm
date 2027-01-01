// Judges what osv-scanner said about this repository's own lockfiles (.github/workflows/packages.yml, T-234), as the QA
// workflow template does for a user's project: only high risk (CVSS 7 or more) fails. Anything but a finished scan with
// a report that can be read is an error, so a scanner that broke is never taken for "nothing found".
//   node osv-gate.mjs <report.json> <the scanner's exit code: 0 nothing found, 1 something found>
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

export function judge(text, code) {
  if (code !== '0' && code !== '1') throw new Error(`osv-scanner did not finish its scan (exit code ${code})`)
  const { results } = JSON.parse(text)
  if (!Array.isArray(results)) throw new Error('the report holds no list of results')
  const found = results.flatMap(result => result.packages.flatMap(one => one.groups.map(group => {
    const severity = String(group.max_severity ?? '')
    if (severity && !Number.isFinite(Number(severity))) throw new Error(`a severity that is not a number: ${severity}`)

    return { name: one.package.name, version: one.package.version, ids: group.ids.join(', '), severity, high: Number(severity) >= 7 }
  })))
  if (code === '1' && !found.length) throw new Error('osv-scanner found something, but its report names nothing')

  return found
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [report, code] = process.argv.slice(2)
  // A scan that did not finish may have left no report: the exit code is what there is to say then.
  const found = judge(code === '0' || code === '1' ? readFileSync(report, 'utf8') : '', code)
  for (const one of found) console.log(`${one.high ? '::error::' : ''}${one.name} ${one.version}: ${one.ids} (CVSS ${one.severity || 'not given'})`)
  const high = found.filter(one => one.high).length
  console.log(high ? `${high} high-risk problem(s) in the packages.` : `No high-risk problem in the packages (${found.length} lower or unrated).`)
  process.exitCode = high ? 1 : 0
}
