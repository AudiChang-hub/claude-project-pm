// Which Claude Code versions the daily check is to test (.github/workflows/claude-daily.yml, T-227). It asks nothing of
// the network itself: the workflow hands it what `npm view` said, and what the cache holds of versions that passed.
// Anything it cannot read for certain ends it with an error, so a failure is never taken for "nothing new".
//   node claude-daily.mjs versions <dist-tags.json>   (MANUAL: a version named by hand, and then no file)
//   node claude-daily.mjs plan                        (LATEST, NEXT, PASSED_LATEST, PASSED_NEXT, MANUAL)
import { appendFileSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const VERSION = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(-[0-9A-Za-z]+([.-][0-9A-Za-z]+)*)?$/

/** `value`, which must be a version as npm writes one: it goes into a command line and a cache key. */
export function checkVersion(value, what) {
  if (typeof value !== 'string' || !VERSION.test(value)) throw new Error(`${what} is not a version: ${JSON.stringify(value) ?? 'missing'}`)

  return value
}

/** The two tags in `npm view @anthropic-ai/claude-code dist-tags --json`. */
export function distTags(text) {
  if (!text.trim()) throw new Error('npm said nothing about the versions')
  const tags = JSON.parse(text)

  return { latest: checkVersion(tags?.latest, 'the dist-tag latest'), next: checkVersion(tags?.next, 'the dist-tag next') }
}

/** The official changelog, at this version. */
export const changelog = version => `https://github.com/anthropics/claude-code/blob/main/CHANGELOG.md#${version.replaceAll('.', '')}`

/** The versions to test, and the lines for the run's summary. A version named by hand is tested, passed before or not. */
export function plan({ latest, next, passedLatest, passedNext, manual }) {
  const found = manual
    ? [{ tag: 'by hand', version: checkVersion(manual, 'the version named'), passed: false }]
    : [
        { tag: 'latest', version: checkVersion(latest, 'latest'), passed: passedLatest === 'true' },
        { tag: 'next', version: checkVersion(next, 'next'), passed: passedNext === 'true' },
      ]
  const versions = [...new Set(found.filter(one => !one.passed).map(one => one.version))]
  const lines = found.map(one => `- ${one.tag}: [${one.version}](${changelog(one.version)}), ${one.passed ? 'passed before: not tested again' : 'to be tested'}`)
  lines.push('', versions.length ? `Testing ${versions.join(' and ')}; each result is below.` : 'No new version: no test run.')

  return { versions, lines }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [command, file] = process.argv.slice(2)
  const env = process.env
  const output = (name, value) => appendFileSync(env.GITHUB_OUTPUT, `${name}=${value}\n`)
  if (command === 'versions') {
    if (!env.MANUAL) for (const [name, value] of Object.entries(distTags(readFileSync(file, 'utf8')))) output(name, value)
  } else if (command === 'plan') {
    const { versions, lines } = plan({ latest: env.LATEST, next: env.NEXT, passedLatest: env.PASSED_LATEST, passedNext: env.PASSED_NEXT, manual: env.MANUAL })
    output('versions', JSON.stringify(versions))
    appendFileSync(env.GITHUB_STEP_SUMMARY, `## Claude Code daily check\n\n${lines.join('\n')}\n`)
    console.log(lines.join('\n'))
  } else throw new Error(`unknown command: ${command}`)
}
