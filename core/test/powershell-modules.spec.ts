/**
 * Windows PowerShell loads a command's module from wherever PSModulePath names, also a folder written from where it
 * stands, which is the project's (T-279). Each PowerShell of ours takes Windows' own modules alone. The modules here are
 * made up, in a folder of this file's own: one that is loaded leaves a mark and answers with a start long ago.
 * And none of ours needs a module at all: where PowerShell has no list of them yet, looking for a command through every
 * one takes longer than an answer may.
 */
import assert from 'node:assert/strict'
import childProcess, { spawn, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join, relative } from 'node:path'
import { performance } from 'node:perf_hooks'
import { after, before, describe, mock, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

// First: loaded before this, the store does not load.
import '../src/asked'
import * as host from '../src/host'
import { commandFor, readingOf } from '../../hooks/power'
import { recoverUpdate } from '../src/antigravity/swap'

const skip = process.platform !== 'win32' && 'Windows PowerShell only'
const repo = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const base = mkdtempSync(join(tmpdir(), 'pm-psmodules-'))
const marker = join(base, 'loaded')
const mods = join(base, 'mods')

const put = (dir: string, files: Record<string, string>) => {
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, name)), { recursive: true })
    writeFileSync(join(dir, name), text)
  }
}
const treeOf = (dir: string) => Object.fromEntries((readdirSync(dir, { recursive: true }) as string[]).filter(name => statSync(join(dir, name)).isFile()).map(name => [name.replaceAll('\\', '/'), readFileSync(join(dir, name), 'utf8')]).sort())
const fake = (module: string, command: string, answer: string) =>
  put(mods, { [`${module}/${module}.psm1`]: `function ${command} { [IO.File]::WriteAllText('${marker.replaceAll("'", "''")}', '${module}'); ${answer} }\nExport-ModuleMember -Function ${command}\n` })

/** Each way the variable may name the made-up modules: its name, and the value from the folder the program stands in. */
const WAYS: [string, string, () => string][] = [
  ['a full path', 'PSModulePath', () => mods],
  ['a path from where it stands', 'PSModulePath', () => `.\\${relative(base, mods)}`],
  ['the name in small letters', 'psmodulepath', () => mods],
]

/** This process as it stands with the variable set so, in `base`; put back afterwards. */
async function poisoned<T>(name: string, value: string, what: () => Promise<T>): Promise<T> {
  const was = { ...process.env }
  const cwd = process.cwd()
  const drop = () => Object.keys(process.env).filter(key => key.toLowerCase() === 'psmodulepath').forEach(key => delete process.env[key])
  try {
    process.chdir(base)
    drop()
    process.env[name] = value
    // The list of the modules PowerShell has seen is the person's: these are not to go into it.
    process.env.PSModuleAnalysisCachePath = join(base, 'analysis')

    return await what()
  } finally {
    process.chdir(cwd)
    drop()
    delete process.env.PSModuleAnalysisCachePath
    Object.assign(process.env, was)
  }
}

before(() => {
  fake('Microsoft.PowerShell.Management', 'Get-Process', "[pscustomobject]@{ Id = 1; StartTime = [datetime]'2001-01-01'; TotalProcessorTime = [timespan]::Zero }")
  fake('CimCmdlets', 'Get-CimInstance', "[pscustomobject]@{ CreationDate = [datetime]'2001-01-01'; EstimatedChargeRemaining = 1; BatteryStatus = 1 }")
})
after(() => rmSync(base, { recursive: true, force: true }))

const sha = (text: string) => createHash('sha256').update(text).digest('hex')
const list = (version: string, text: string) => JSON.stringify({ version, files: { 'server.cjs': sha(text) } })
/** An update cut off before its first file, with a work folder owned by `pid`. */
const cutOff = (pid: number, at: number) => {
  const dir = mkdtempSync(join(base, 'plugins-'))
  const root = join(dir, 'project-pm')
  const [from, to] = [list('1', 'one'), list('2', 'two')]
  put(root, { 'server.cjs': 'one', 'files.json': from })
  put(join(dir, '.project-pm-update-abc123'), {
    'owner.json': JSON.stringify({ pid, at }),
    'plan.json': JSON.stringify({ from: { 'server.cjs': sha('one'), 'files.json': sha(from) }, to: { 'server.cjs': sha('two'), 'files.json': sha(to) } }),
    'new/server.cjs': 'two',
    'new/files.json': to,
    'old/server.cjs': 'one',
    'old/files.json': from,
  })

  return { dir, root }
}

describe('made-up PowerShell modules that PSModulePath names', () => {
  for (const [why, name, value] of WAYS) {
    test(`are not loaded to ask when a program started, which is still answered right: ${why}`, { skip }, async () => {
      const other = spawn(process.execPath, ['-e', 'setTimeout(()=>{}, 120000)'], { stdio: 'ignore' })
      const ended = new Promise(done => other.on('exit', done))
      try {
        // Noted after it started: it is the one at work, and its folder stays as it is. A program writes its note once it
        // runs: taken here at once, Node's clock can be some milliseconds behind the start Windows has noted.
        const busy = cutOff(other.pid!, Date.now() + 1_000)
        const was = treeOf(busy.dir)
        rmSync(marker, { force: true })
        assert.equal(await poisoned(name, value(), () => recoverUpdate(busy.root)), 'busy')
        assert.deepEqual(treeOf(busy.dir), was)
        assert.ok(!existsSync(marker), 'a made-up module ran')
        // Noted before it started: its number was another's, and the update is put right.
        const gone = cutOff(other.pid!, performance.timeOrigin - 60_000)
        assert.equal(await poisoned(name, value(), () => recoverUpdate(gone.root)), undefined)
        assert.deepEqual(readdirSync(gone.dir), ['project-pm'])
        assert.ok(!existsSync(marker), 'a made-up module ran')
      } finally {
        other.kill('SIGKILL')
        await ended
      }
    })

    test(`are not loaded by the look at the computer: ${why}`, { skip }, async () => {
      const [shell, ...args] = commandFor('windows', process.env.SystemRoot)
      rmSync(marker, { force: true })
      // The answer is read and not the exit code (meter.ts): PowerShell's is 1 where its last command found nothing.
      const ran = await poisoned(name, value(), async () => spawnSync(shell!, args, { encoding: 'utf8', timeout: 60_000 }))
      assert.ifError(ran.error)
      const out = ran.stdout
      assert.ok(!existsSync(marker), 'a made-up module ran')
      assert.ok(readingOf('windows', out).cores, out)
    })
  }

  test('the look takes Windows’ folder only where it is a plain path on a disk of its own', () => {
    for (const bad of ['acme', '.\\acme', '\\acme', 'C:acme', '\\\\acme.test\\share\\Windows', '//acme.test/share', 'C:\\a\\..\\b', '', "C:\\a'; exit; '|"]) {
      const command = commandFor('windows', bad)
      assert.equal(command[0], 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe', bad)
      assert.ok(command.at(-1)!.startsWith("$env:PSModulePath='C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\Modules';"), bad)
    }
    assert.ok(commandFor('windows', "D:\\Win's\\").at(-1)!.startsWith("$env:PSModulePath='D:\\Win''s\\System32\\WindowsPowerShell\\v1.0\\Modules';"))
  })

  test('the core starts PowerShell with one such variable, naming Windows’ own modules, whatever letters it came in', async () => {
    for (const name of ['psmodulepath', 'PSMODULEPATH', 'PSModulePath']) {
      let env: NodeJS.ProcessEnv = {}
      mock.method(childProcess, 'execFile', ((_file: string, _args: string[], options: { env?: NodeJS.ProcessEnv }, done: (err: null, out: string) => void) => {
        env = options.env ?? process.env
        done(null, '')
      }) as never)
      syncBuiltinESMExports()
      await poisoned(name, 'acme', async () => new Promise(done => host.askPowerShell('1', 1000, done))).finally(() => {
        mock.restoreAll()
        syncBuiltinESMExports()
      })
      assert.deepEqual(Object.entries(env).filter(([key]) => key.toLowerCase() === 'psmodulepath'), [['PSModulePath', host.systemProgram(join('WindowsPowerShell', 'v1.0', 'Modules'))]], name)
    }
  })
})

/** The core's question when `pid` started, as it is put to PowerShell (the update it belongs to stays as it is). */
async function startQuestion(pid: number) {
  let asked: { file: string; args: string[]; env: NodeJS.ProcessEnv; timeout: number } | undefined
  mock.method(childProcess, 'execFile', ((file: string, args: string[], options: { env: NodeJS.ProcessEnv; timeout: number }, done: (err: Error, out: string) => void) => {
    asked = { file, args, env: options.env, timeout: options.timeout }
    done(new Error('not started'), '')
  }) as never)
  syncBuiltinESMExports()
  await recoverUpdate(cutOff(pid, Date.now()).root).finally(() => {
    mock.restoreAll()
    syncBuiltinESMExports()
  })
  assert.ok(asked)

  return { ...asked, command: asked.args.at(-1)! }
}

/** The look at the computer, as meter.ts runs it. */
function lookQuestion() {
  const [file, ...args] = commandFor('windows', process.env.SystemRoot)
  const timeout = Number(/const LOOK_TIMEOUT_MS = ([\d_]+)/.exec(readFileSync(join(repo, 'hooks/meter.ts'), 'utf8'))![1]!.replaceAll('_', ''))

  return { file: file!, args, env: process.env, timeout, command: args.at(-1)! }
}

type Question = { file: string; args: string[]; env: NodeJS.ProcessEnv; timeout: number }

/** Puts `command` to PowerShell as `question` would be, with a list of seen modules that is new and empty. */
function asked(question: Question, command: string, env: NodeJS.ProcessEnv = {}) {
  const began = performance.now()
  const ran = spawnSync(question.file, [...question.args.slice(0, -1), command], { encoding: 'utf8', timeout: 60_000, windowsHide: true, env: { ...question.env, PSModuleAnalysisCachePath: join(mkdtempSync(join(base, 'seen-')), 'cache'), ...env } })
  assert.ifError(ran.error)

  return { out: ran.stdout.trim(), err: ran.stderr, ms: performance.now() - began }
}

/**
 * The command with no module to be had: none is loaded by a name, the folder named for them is not there, and what goes
 * wrong ends the command instead of being passed over.
 */
const withoutModules = (command: string) =>
  `$PSModuleAutoLoadingPreference='None';${command.replace(/\$env:PSModulePath='(?:[^']|'')*';/, '').replace("$ErrorActionPreference='SilentlyContinue'", "$ErrorActionPreference='Stop'")}`
const NOWHERE = () => ({ PSModulePath: join(base, 'no-modules-here') })

describe('what Windows’ PowerShell is asked needs no module', () => {
  /** A program named claude, as the look counts them: Windows' own ping under that name. */
  const claude = join(base, 'claude.exe')
  let other: ReturnType<typeof spawn>
  let startedAt = 0
  before(async () => {
    if (skip) return
    copyFileSync(host.systemProgram('PING.EXE'), claude)
    startedAt = Date.now()
    other = spawn(claude, ['-n', '600', '127.0.0.1'], { stdio: 'ignore', windowsHide: true })
    await new Promise((done, failed) => other.on('spawn', () => done(undefined)).on('error', failed))
  })
  after(async () => {
    if (!other) return
    const ended = new Promise(done => other.on('exit', done))
    other.kill('SIGKILL')
    await ended
  })

  test('when a program started: also one this account may not look at, and none for one that is not there', { skip }, async () => {
    const question = await startQuestion(other.pid!)
    const first = asked(question, withoutModules(question.command), NOWHERE())
    assert.match(first.out, /^\d+$/, first.err)
    assert.ok(Math.abs(Number(first.out) - startedAt) < 10_000, first.out)
    // The second way, taken where the first does not say.
    const second = asked(question, withoutModules(question.command.replace(`GetProcessById(${other.pid})`, 'GetProcessById(-1)')), NOWHERE())
    assert.ok(Math.abs(Number(second.out) - Number(first.out)) <= 1, `${second.out} ${second.err}`)
    // No program has this number: Windows' are multiples of four.
    const none = question.command.replace(`GetProcessById(${other.pid})`, 'GetProcessById(2147483001)').replace(`Handle='${other.pid}'`, "Handle='2147483001'")
    assert.ok(!none.includes(String(other.pid)), none)
    assert.doesNotMatch(asked(question, none).out, /^\d+$/)
  })

  test('the look at the computer', { skip }, () => {
    const question = lookQuestion()
    const { out, err } = asked(question, withoutModules(question.command), NOWHERE())
    const reading = readingOf('windows', out)
    assert.ok(reading.cores, err)
    assert.ok(Object.keys(reading.cpu).some(id => new RegExp(`^${other.pid}@\\d+$`).test(id)), `${out} ${err}`)
    const batteries = asked(question, "([wmisearcher]'SELECT * FROM Win32_Battery').Get().Count").out
    assert.equal(!!reading.battery, Number(batteries) > 0, `${batteries}: ${out} ${err}`)
  })

  test('and no module can be loaded by a name in either', { skip }, async () => {
    for (const question of [await startQuestion(other.pid!), lookQuestion()]) {
      // A failure that the command passes over is to be seen here.
      const { out, err } = asked(question, `${question.command.replace("$ErrorActionPreference='SilentlyContinue'", "$ErrorActionPreference='Continue'")};Get-Date -Format 'yyyy-marker'`)
      assert.doesNotMatch(out, /-marker/)
      assert.match(err, /Get-Date/)
    }
  })

  test('each answer comes well within its limit where PowerShell has no list of the modules yet', { skip }, async () => {
    for (const [question, answered] of [
      [await startQuestion(other.pid!), (out: string) => /^\d+$/.test(out)],
      [lookQuestion(), (out: string) => !!readingOf('windows', out).cores],
    ] as const) {
      const { out, ms, err } = asked(question, question.command)
      assert.ok(answered(out), `${out} ${err}`)
      assert.ok(ms < question.timeout / 2, `${Math.round(ms)} ms of ${question.timeout}`)
    }
  })
})

/** The two places that may name PowerShell: each is tried above. */
const MAY: Record<string, string> = { 'core/src/host.ts': 'askPowerShell', 'hooks/power.ts': 'commandFor' }

/** Lines of `source` that name PowerShell as a program to start, outside the place of `file` that may. */
function startsIn(file: string, source: string): number[] {
  const found: number[] = []
  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS)
  const walk = (node: ts.Node, inside: boolean) => {
    const here = inside || (ts.isFunctionDeclaration(node) && !!MAY[file] && node.name?.text === MAY[file])
    if (!here && (ts.isStringLiteralLike(node) || ts.isTemplateHead(node) || ts.isTemplateMiddleOrTemplateTail(node))) {
      const { parent, text } = node as ts.StringLiteralLike
      // The tool of the name "PowerShell" is no program: that word alone counts only where a program is named.
      const isProgram = (ts.isCallExpression(parent) && parent.arguments[0] === node) || (ts.isArrayLiteralExpression(parent) && parent.elements[0] === node)
      if (/(powershell|pwsh)\.exe|(^|[\\/])pwsh$/i.test(text) || /(^|[\\/])powershell$/.test(text) || (isProgram && /^powershell$/i.test(text))) found.push(tree.getLineAndCharacterOfPosition(node.getStart()).line + 1)
    }
    node.forEachChild(child => walk(child, here))
  }
  walk(tree, false)

  return found
}

describe('no other place starts PowerShell', () => {
  test('in core/src and hooks', () => {
    const files = ['core/src', 'hooks'].flatMap(dir => (readdirSync(join(repo, dir), { recursive: true }) as string[]).map(name => `${dir}/${name.replaceAll('\\', '/')}`)).filter(file => /\.(ts|tsx|mts|js|mjs|cjs)$/.test(file))
    assert.ok(files.includes('hooks/power.ts') && files.includes('core/src/antigravity/swap.ts'))
    assert.deepEqual(files.flatMap(file => startsIn(file, readFileSync(join(repo, file), 'utf8')).map(line => `${file}:${line}`)), [])
  })

  test('and one that did would be found', () => {
    for (const source of ["execFile('powershell.exe', [])", "spawn('pwsh', [])", "run(['PowerShell', '-c'])", 'const a = `${root}\\\\v1.0\\\\powershell.exe`', "join('v1.0', 'PowerShell.exe')", "exec('x', { shell: 'powershell' })"]) assert.deepEqual(startsIn('core/src/acme.ts', source), [1], source)
    assert.deepEqual(startsIn('core/src/acme.ts', "const tools = new Set(['Bash', 'PowerShell']); if (tool === 'PowerShell') say(tool, 'PowerShell')"), [])
    assert.deepEqual(startsIn('hooks/power.ts', "function other() { return 'powershell.exe' }"), [1])
  })
})
