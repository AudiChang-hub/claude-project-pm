// What a test run started by hand on a branch is to run (.github/workflows/try.yml, T-267). What was typed on GitHub
// comes in through the environment; a name that is no file of ours ends the run with an error, never with a green run
// that tested nothing.
//   node try-plan.mjs plan           (CORE_SPECS, MOD_TESTS, SYSTEMS; the answers go to GITHUB_OUTPUT)
//   node try-plan.mjs keep <folder>  (MOD_TESTS; leaves in the folder only those tests and what they import)
import { appendFileSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const SYSTEMS = ['ubuntu', 'macos', 'windows']
/** The specs core.yml also runs against the built program. */
const BUILT = ['mcp.spec.ts', 'prepush.spec.ts', 'binary.spec.ts']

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

/** What to run, from what was typed. */
export function plan({ coreSpecs, modTests, systems }, files) {
  const core = named(coreSpecs, files.core, 'core/test', '.spec.ts')
  const mod = named(modTests, files.mod, 'tests', '.test.ts')
  if (!core.length && !mod.length) throw new Error('Name at least one test file')
  const on = words(systems || 'ubuntu').map(word => {
    if (!SYSTEMS.includes(word)) throw new Error(`${JSON.stringify(word)} is none of ${SYSTEMS.join(', ')}`)

    return `${word}-latest`
  })

  return { core: core.join(' '), built: core.filter(file => BUILT.includes(file)).join(' '), mod: mod.join(' '), systems: JSON.stringify(on.length ? on : ['ubuntu-latest']) }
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

function main([command, folder]) {
  if (command === 'plan') {
    const { CORE_SPECS: coreSpecs, MOD_TESTS: modTests, SYSTEMS: systems } = process.env
    const got = plan({ coreSpecs, modTests, systems }, { core: readdirSync(join(ROOT, 'core', 'test')), mod: readdirSync(join(ROOT, 'tests')) })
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
  } else throw new Error('try-plan.mjs plan | keep <folder>')
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    main(process.argv.slice(2))
  } catch (err) {
    console.error(`::error::${err.message}`)
    process.exitCode = 1
  }
}
