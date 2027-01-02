// What a test run started by hand on a branch is to run (.github/workflows/try.yml, T-267). What was typed on GitHub
// comes in through the environment; a name that is no file of ours ends the run with an error, never with a green run
// that tested nothing.
//   node try-plan.mjs plan           (CORE_SPECS, MOD_TESTS, SYSTEMS, ASKED_VERSION; the answers go to GITHUB_OUTPUT)
//   node try-plan.mjs keep <folder>  (MOD_TESTS; leaves in the folder only those tests and what they import)
//   node try-plan.mjs ran <file>...  (SPECS; what this script wrote as a reporter of `node --test`: an error where no test ran)
//   node try-plan.mjs ran-mod <file> (MOD_TESTS; the same of what `claude plugin test` printed)
import { appendFileSync, existsSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { basename, dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const SYSTEMS = ['ubuntu', 'macos', 'windows']
/** The specs core.yml also runs against the built program. */
const BUILT = ['mcp.spec.ts', 'prepush.spec.ts', 'binary.spec.ts']
/** Those of them that start Claude Code itself: no other spec does, and the mod's tests all run in it. */
const USES_CLAUDE = ['binary.spec.ts']

const words = text => [...new Set((text ?? '').split(/[\s,]+/).filter(Boolean))]

/** The files `text` names, each one of `files`: `prepush`, `prepush.spec.ts` and `core/test/prepush.spec.ts` are one. */
export function named(text, files, folder, ending) {
  const found = words(text).map(word => {
    const name = word.startsWith(`${folder}/`) ? word.slice(folder.length + 1) : word
    const file = files.find(one => one.endsWith(ending) && (one === name || one === name + ending))
    if (!file) throw new Error(`${folder} has no ${JSON.stringify(word)}`)

    return file
  })

  return [...new Set(found)]
}

/**
 * The part of ci.yml (`flow`, its text) that each of `tests` runs in: the files of one part run side by side, and the
 * engine kills a file that takes too long that way (T-305). Read from the list there, so that there is no second one.
 */
export function parts(tests, flow) {
  const list = /^ *case "\$file" in\n([^]*?)^ *esac$/m.exec(flow.replaceAll('\r\n', '\n'))?.[1].trimEnd().split('\n') ?? []
  const rules = list.map(line => {
    const [, patterns, part] = /^ *([\w./*-]+(?: \| [\w./*-]+)*)\) part=([\w-]+) ;;$/.exec(line) ?? []
    if (!part) throw new Error(`ci.yml: cannot read which tests are one part: ${line.trim()}`)

    return { part, patterns: patterns.split(' | ').map(one => new RegExp(`^${one.replace(/[.+]/g, '\\$&').replaceAll('*', '.*')}$`)) }
  })
  const found = {}
  for (const test of tests) {
    const part = rules.find(rule => rule.patterns.some(pattern => pattern.test(`tests/${test}`)))?.part
    if (!part) throw new Error(`ci.yml names no part for tests/${test}`)
    found[part] = [...(found[part] ?? []), test]
  }

  return Object.fromEntries(Object.entries(found).map(([part, files]) => [part, files.join(' ')]))
}

/** What to run, from what was typed. `flow` is the text of ci.yml. */
export function plan({ coreSpecs, modTests, systems, version }, files, flow) {
  const core = named(coreSpecs, files.core, 'core/test', '.spec.ts')
  const mod = named(modTests, files.mod, 'tests', '.test.ts')
  if (!core.length && !mod.length) throw new Error('Name at least one test file')
  if (version) {
    if (!/^\d+\.\d+\.\d+(-[\w.]+)?$/.test(version)) throw new Error(`${JSON.stringify(version)} is no full Claude Code version, such as 2.1.328`)
    if (!mod.length && !core.some(file => USES_CLAUDE.includes(file))) throw new Error(`Claude Code ${version} was asked for, and none of the files named runs it: only tests/ and ${USES_CLAUDE.join(', ')} do. Leave the version empty, or name one of those`)
  }
  const on = words(systems || 'ubuntu').map(word => {
    if (!SYSTEMS.includes(word)) throw new Error(`${JSON.stringify(word)} is none of ${SYSTEMS.join(', ')}`)

    return `${word}-latest`
  })

  const tests = parts(mod, flow)

  return { core: core.join(' '), built: core.filter(file => BUILT.includes(file)).join(' '), mod: mod.join(' '), systems: JSON.stringify(on.length ? on : ['ubuntu-latest']), parts: JSON.stringify(Object.keys(tests)), tests: JSON.stringify(tests) }
}

/** The files of `folder` that `tests` need: themselves, and what they import there, however deep. */
export function needed(tests, folder, read = file => readFileSync(join(folder, file), 'utf8'), all = filesIn(folder)) {
  const keep = new Set()
  const look = file => {
    if (keep.has(file)) return
    keep.add(file)
    for (const [, to] of read(file).matchAll(/(?:\bfrom|\bimport|\bimport\(|\brequire\()\s*['"](\.[^'"]*)['"]/g)) {
      const path = relative(folder, join(folder, dirname(file), to)).replaceAll('\\', '/')
      const found = [path, `${path}.ts`, `${path}.tsx`, `${path}/index.ts`].find(one => all.includes(one))
      if (found) look(found)
    }
  }
  tests.forEach(look)

  return [...keep]
}

const filesIn = folder => readdirSync(folder, { recursive: true, withFileTypes: true }).filter(one => one.isFile()).map(one => relative(folder, join(one.parentPath, one.name)).replaceAll('\\', '/'))

/** As a reporter of `node --test`: how many tests of each file ran. One that is left out (skipped) did not. */
export default async function* (source) {
  for await (const { type, data } of source) if (type === 'test:summary' && data.file) yield `${JSON.stringify({ file: basename(data.file), ran: data.counts.tests - data.counts.skipped })}\n`
}

const noneRan = files => new Error(`No test ran on ${process.env.RUNNER_OS}: each of ${files.join(' ')} was left out there, or there is none. The test step says why`)

/** What GitHub shows as an error or a warning: one line, in which it finds no other command, whatever was typed. */
const shown = text => text.replaceAll('%', '%25').replaceAll('\r', '%0D').replaceAll('\n', '%0A').replaceAll('##[', '# #[')

function main([command, ...paths]) {
  const [folder] = paths
  if (command === 'plan') {
    const { CORE_SPECS: coreSpecs, MOD_TESTS: modTests, SYSTEMS: systems, ASKED_VERSION: version } = process.env
    const got = plan({ coreSpecs, modTests, systems, version }, { core: readdirSync(join(ROOT, 'core', 'test')), mod: readdirSync(join(ROOT, 'tests')) }, readFileSync(join(ROOT, '.github', 'workflows', 'ci.yml'), 'utf8'))
    const lines = Object.entries(got).map(([name, value]) => `${name}=${value}\n`).join('')
    if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, lines)
    process.stdout.write(lines)
  } else if (command === 'keep' && folder) {
    const all = filesIn(folder)
    const tests = named(process.env.MOD_TESTS, all, 'tests', '.test.ts')
    if (!tests.length) throw new Error('Name at least one test file')
    const keep = needed(tests, folder)
    for (const file of all) if (!keep.includes(file)) rmSync(join(folder, file))
    console.log(`Kept: ${keep.join(' ')}`)
  } else if (command === 'ran') {
    const lines = paths.filter(path => existsSync(path)).flatMap(path => readFileSync(path, 'utf8').split('\n').filter(Boolean)).map(line => JSON.parse(line))
    const specs = words(process.env.SPECS)
    const none = specs.filter(spec => !lines.some(one => one.file === spec && one.ran > 0))
    if (none.length === specs.length) throw noneRan(specs)
    if (none.length) console.log(`::warning::${shown(`No test of ${none.join(' ')} ran on ${process.env.RUNNER_OS}`)}`)
  } else if (command === 'ran-mod' && folder) {
    // The totals are the last of their lines; without them nothing says that a test ran.
    const passed = [...readFileSync(folder, 'utf8').matchAll(/^ *(\d+) pass\r?$/gm)].at(-1)
    if (!Number(passed?.[1])) throw noneRan(words(process.env.MOD_TESTS))
  } else throw new Error('try-plan.mjs plan | keep <folder> | ran <file>... | ran-mod <file>')
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    main(process.argv.slice(2))
  } catch (err) {
    console.error(`::error::${shown(err.message)}`)
    process.exitCode = 1
  }
}
