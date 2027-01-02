/**
 * One question that gets no answer (git or Claude Code says why it cannot tell, or nothing at all; a file is held for
 * a moment), at every place there is one, in setting up, setting up again, an update, a removal and the way back from an
 * update that failed (T-278). Whatever the place: nothing is said that is not so, no part is left out in silence, and
 * what is the person's stays. A question added later is asked here by itself: none is listed.
 *
 * git is stood in for (real questions, a real .git folder), as some thousand runs of it would take many minutes.
 */
import assert from 'node:assert/strict'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { after, before, describe, test } from 'node:test'

import type { Run } from '../src/host'
import type { InstallEnv } from '../src/install'
import { init, readLog, uninstall } from '../src/install'
import { setLang } from '../../hooks/messages'
import { checkPush, skipAt } from '../src/commands'
import { newCtx } from '../src/context'
import { ct } from '../src/messages'
import type { ProjectRef } from '../src/project'
import { projectRefOf } from '../src/project'
import { changeProject, paths } from '../src/store'
import { ledgerTool } from '../src/tools'
import type { CoreItem } from '../src/types'
import { update } from '../src/update'
import { VERSION } from '../src/version'
import { fakeClaude, patchFs, quickClock } from './helpers'

const OLD = 'project-pm-1.9.5'
const NEW = `project-pm-${VERSION}`
const OWN_HOOK = '#!/bin/sh\necho acme\n'

/** The commit that is pushed. */
const WORK = 'ab12'.repeat(10)

/** How the one question goes wrong: with a reason, without a word, or done and not read to its end. */
const WAYS = { told: 'fatal: unable to access the file: Permission denied', silent: '', late: '' } as const
type Way = keyof typeof WAYS | 'read'

let root: string
let repo: string
let home: string
let ref: ProjectRef
let env: NodeJS.ProcessEnv
const saved = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE }
const config = () => join(repo, '.git', 'config')
const aliasIn = () => /^\tpm = (.*)$/m.exec(readFileSync(config(), 'utf8'))?.[1] ?? null
const read = (file: string) => (existsSync(file) ? readFileSync(file, 'utf8') : '')

/** git's answers to what the program asks, from the real files; what it is not taught is an error of the test's. */
const git: Run = async (argv, _cwd, _ms, onFail) => {
  const no = (said = '', code = 1) => (onFail?.(said, code), null)
  const asked = argv.slice(1).filter(word => word !== '--path-format=absolute').join(' ')
  if (asked === '--version') return 'git version 2.50.0'
  if (asked === 'rev-parse --git-common-dir') return join(repo, '.git')
  if (asked === 'rev-parse --git-path hooks') return join(repo, '.git', 'hooks')
  if (asked === 'config --local --get alias.pm') return aliasIn() ?? no()
  const text = readFileSync(config(), 'utf8')
  const without = text.replace(/^\tpm = .*\n/m, '')
  if (asked === 'config --local --unset alias.pm') return without === text ? no('', 5) : (writeFileSync(config(), without), '')
  const to = /^config --local alias\.pm (.*)$/.exec(asked)?.[1]
  if (to) return writeFileSync(config(), without.replace('[alias]\n', () => `[alias]\n\tpm = ${to}\n`)), ''
  // What is asked of commits (T-287): the one pushed, which no branch of the remote holds.
  const named = /^rev-parse --verify --quiet (\w+)\^\{commit\}$/.exec(asked)?.[1]
  if (named) return named
  if (/^rev-parse (HEAD|--abbrev-ref HEAD)$/.test(asked)) return asked.endsWith('-ref HEAD') ? 'main' : WORK
  if (/^rev-list /.test(asked)) return asked.includes(`^${WORK}`) ? '' : WORK
  if (/^(for-each-ref|remote|config --get-all|config --get-regexp)/.test(asked)) return ''
  if (/pm-rename/.test(asked)) {
    const [from, over] = argv.slice(-2).map(file => resolve(join(repo, '.git', 'hooks'), file))
    cpSync(from!, over!)
    rmSync(from!)

    return ''
  }

  return no('fatal: not taught', 128)
}

/** Everything the program asks, the `nth` question failing in `way`; `count` is how many there were, `hit` the one that failed. */
function asking(nth: number, way: Way, refuse: (argv: string[]) => boolean = () => false) {
  const claude = fakeClaude(home, git)
  const seen = { count: 0, hit: '' }
  const run: Run = async (argv, cwd, ms, onFail) => {
    const isHit = way !== 'read' && ++seen.count === nth
    if (isHit) seen.hit = argv.slice(0, 7).join(' ')
    if (isHit && way !== 'late') return onFail?.(WAYS[way as 'told'], way === 'told' ? 128 : null), null
    if (refuse(argv)) return onFail?.('error: no space left on device', 255), null
    let isTold = false
    const said = await claude(argv, cwd, ms, isHit ? undefined : (...why) => ((isTold = true), onFail?.(...why)))
    if (isHit) return onFail?.('', null), null
    if (said === null && !isTold) onFail?.('No MCP server named "project-pm"', 1)

    return said
  }
  const ie = (self: string): InstallEnv => ({ env, run, home, self: [self], exe: null, now: Date.now() })

  return { ie, seen }
}

/** The parts of a setup that start `program`, by name; those that are not there, or start another. */
function missing(program: string) {
  const mcp = (JSON.parse(read(join(home, '.claude.json')) || '{}') as { mcpServers?: Record<string, { command: string }> }).mcpServers?.['project-pm']?.command
  const has = { alias: aliasIn() === `!${program}`, 'pre-push': read(join(repo, '.git', 'hooks', 'pre-push')).includes(program), mcp: mcp === program, hooks: read(join(home, '.claude', 'settings.json')).includes(program) }

  return Object.entries(has).flatMap(([part, isThere]) => (isThere ? [] : [part]))
}

/** What no run may say here: git is there, and so are the project, Claude Code, and each part that was set up. */
const UNTRUE = () => [ct('update.askGone'), ct('error.noGit'), ct('error.notGit', { path: repo }), ct('push.noProject'), ct('init.noClaude'), ct('init.mcpNotListed'), ct('uninstall.nothing'), ct('update.askNew'), ct('init.mcpTaken')]

function theirsStays() {
  const problems: string[] = []
  if (!/^\tco = checkout$/m.test(read(config()))) problems.push('their git alias is gone')
  const hooks = ['pre-push', 'pre-push.local'].map(name => read(join(repo, '.git', 'hooks', name)))
  if (!hooks.includes(OWN_HOOK)) problems.push('their hook is gone')
  if (!read(join(home, '.claude', 'settings.json')).includes('acme-model')) problems.push('their settings are gone')
  if (!read(join(repo, 'CLAUDE.md')).includes('Acme rules')) problems.push('their CLAUDE.md is gone')

  return problems
}

type Outcome = { code?: number; said: string; isDone: boolean; hasWord: boolean }
/** `least`: the questions there are at the very least, where that is fewer than five. */
type Job = { name: string; from: 'bare' | 'old' | 'own' | 'unchecked' | 'checked'; least?: number; refuse?: (argv: string[]) => boolean; run: (ie: (self: string) => InstallEnv) => Promise<Outcome>; check: (out: Outcome) => string[] }

const settingUp = async (ie: InstallEnv): Promise<Outcome> => {
  const said: string[] = []
  const out = await init(ref, ie, { yes: true, ci: false }, text => void said.push(text))

  return { said: [...said, ...out.failed, ...out.notes].join('\n'), isDone: !out.failed.length, hasWord: out.failed.length + out.notes.length > 0 }
}
const whole = (out: Outcome) => (out.isDone && missing(NEW).length ? [`said to be done, without ${missing(NEW).join(', ')}`] : [])
/** An update that is not done leaves the older setup whole, or says what it left. */
const wholeOrBack = (out: Outcome) => (out.isDone ? whole(out) : missing(OLD).length && !/what|還原|put back/i.test(out.said) ? [`failed, and left ${missing(OLD).join(', ')}`] : [])

const isNewAlias = (argv: string[]) => argv.join(' ') === `git config --local alias.pm !${NEW}`
const JOBS: Job[] = [
  { name: 'setting up', from: 'bare', run: ie => settingUp(ie(NEW)), check: whole },
  { name: 'setting up again', from: 'old', run: ie => settingUp(ie(NEW)), check: wholeOrBack },
  {
    name: 'an update',
    from: 'old',
    run: async ie => {
      const out = await update(ref, ie(NEW))

      return { said: [out.state, ...out.lines, ...out.notes].join('\n'), isDone: out.state === 'updated', hasWord: out.lines.length > 0 }
    },
    check: out => [...wholeOrBack(out), ...(/^(current|notSetUp|ask)/.test(out.said) ? ['the update says there is nothing to do, or asks'] : []), ...(!out.isDone && !out.hasWord ? ['not done, and no word why'] : [])],
  },
  {
    name: 'a removal',
    from: 'old',
    run: async ie => {
      const said: string[] = []
      const gone = await uninstall(ref, ie(OLD), { yes: true, hooksOnly: false }, text => void said.push(text)).catch((err: Error) => (said.push(err.message), -1))
      const left = (await readLog(env)).entries.length

      return { said: said.join('\n'), isDone: gone >= 0 && !left, hasWord: gone < 0 || said.some(text => text.startsWith('! ')) }
    },
    check: out => {
      const left = ['alias', 'pre-push', 'mcp', 'hooks'].filter(part => !missing(OLD).includes(part))

      return [...(out.isDone && left.length ? [`said to be gone, with ${left.join(', ')}`] : []), ...(!out.isDone && !out.hasWord ? ['not done, and no word why'] : [])]
    },
  },
  { name: 'the way back from an update', from: 'old', refuse: isNewAlias, run: ie => settingUp(ie(NEW)), check: out => [...wholeOrBack(out), ...(out.isDone ? ['said to be done'] : [])] },
  {
    name: 'setting up beside an alias and a server of their own',
    from: 'own',
    run: ie => settingUp(ie(NEW)),
    check: () => [...(aliasIn() === '!acme-own' ? [] : ['their alias pm is gone']), ...(read(join(home, '.claude.json')).includes('acme-server') ? [] : ['their server is gone'])],
  },
]

/** The check before a push, and `git pm skip` (T-287): with its question lost, a push waits, and no work is said to be what it is not. */
const pushing = async (ie: InstallEnv): Promise<Outcome> => {
  const { code, stderr } = await checkPush(repo, `refs/heads/main ${WORK} refs/heads/main ${'0'.repeat(40)}\n`, ie.run, env)

  return { said: stderr, isDone: true, hasWord: !!stderr, code }
}
const isNamed = (out: Outcome) => out.said.includes(WORK.slice(0, 7))
const qaOf = () => (JSON.parse(read(paths(env).project(ref))) as { ledger: { qa?: { result: string; commit: string } | null }[] }).ledger.map(item => item.qa?.result ?? null)
JOBS.push(
  // Where the data cannot be read it goes through, in words, as ever.
  { name: 'a push of work nobody checked', from: 'unchecked', least: 3, run: ie => pushing(ie(OLD)), check: out => [...(out.code === 0 && !out.said.includes('goes through') ? ['goes through without a word'] : []), ...(out.code && !isNamed(out) && !out.said.includes('push again') ? ['held, and no word what to do'] : [])] },
  { name: 'a push of checked work', from: 'checked', least: 3, run: ie => pushing(ie(OLD)), check: out => [...(isNamed(out) ? ['said to be unchecked'] : []), ...(out.code && !out.said.includes('push again') ? ['held, and no word what to do'] : [])] },
  {
    name: 'a skip',
    least: 3,
    from: 'unchecked',
    run: async ie => {
      const { code, said } = await skipAt(repo, 'Docs only', ie(OLD).run, env)

      return { said, isDone: !code, hasWord: !!said }
    },
    check: out => (JSON.stringify(qaOf()) === JSON.stringify([out.isDone ? 'skipped' : null]) ? [] : [`${out.isDone ? 'done' : 'not done'}, and the record holds ${JSON.stringify(qaOf())}`]),
  },
  {
    name: 'a tool',
    from: 'unchecked',
    least: 1,
    run: async ie => {
      const ctx = { ...newCtx({ actor: 'claude-code:pm1', tool: 'claude-code', cwd: repo, env, run: ie(OLD).run }) }
      setLang('en')
      const { text, isError } = await ledgerTool(ctx, { action: 'list' })

      return { said: text, isDone: !isError, hasWord: !!text }
    },
    check: out => (out.isDone && !out.said.includes('Add the coupon') ? ['the work is left out'] : []),
  },
)

/** Runs `job` from the same start with its first, second, … question failing, until there is none left; what was wrong. */
async function every(job: Job, way: Way): Promise<string[]> {
  const wrong: string[] = []
  for (let nth = 1; ; nth++) {
    rmSync(join(root, 'now'), { recursive: true, force: true })
    cpSync(join(root, job.from), join(root, 'now'), { recursive: true })
    const { ie, seen } = asking(nth, way, job.refuse)
    let reads = 0
    const restore =
      way !== 'read'
        ? () => {}
        : patchFs(fsp => {
            const real = fsp.readFile as (...args: unknown[]) => Promise<unknown>
            fsp.readFile = ((...args: unknown[]) => {
              if (!String(args[0]).startsWith(root) || ++reads !== nth) return real(...args)
              seen.hit = String(args[0]).slice(root.length)

              return Promise.reject(Object.assign(new Error(`EBUSY: resource busy or locked, open '${String(args[0])}'`), { code: 'EBUSY' }))
            }) as never
          })
    // Each wait ends at once: what is looked at here is what comes of it, and there are some thousand.
    const clock = quickClock()
    const out = await job
      .run(ie)
      .catch((err: Error): Outcome => ({ said: err.message, isDone: false, hasWord: true }))
      .finally(() => (clock.restore(), restore()))
    if (!seen.hit) {
      assert.ok(nth > (job.least ?? 5), `${job.name}: only ${nth - 1} questions`)
      assert.ok(job.refuse || job.from === 'own' || out.isDone, out.said)

      return wrong
    }
    // Of their own alias and server it may say that they are taken.
    const untrue = UNTRUE().filter(text => out.said.includes(text) && !(job.from === 'own' && text === ct('init.mcpTaken')))
    for (const problem of [...untrue.map(text => `says: ${text.slice(0, 70)}`), ...theirsStays(), ...job.check(out)]) wrong.push(`${nth} (${seen.hit}): ${problem}`)
  }
}

describe('one question without an answer, at every place', () => {
  before(async () => {
    setLang('en')
    root = realpathSync.native(mkdtempSync(join(tmpdir(), 'pm-one-')))
    ;[home, repo] = [join(root, 'now', 'home'), join(root, 'now', 'acme-shop')]
    ;[process.env.HOME, process.env.USERPROFILE] = [home, home]
    env = { ...process.env, LOCALAPPDATA: join(home, 'AppData', 'Local'), PROJECT_PM_HOME: join(home, '.project-pm'), PROJECT_PM_NO_GH: '1' }
    for (const folder of [join(home, '.claude'), join(repo, '.git', 'hooks'), join(repo, '.git', 'objects'), join(repo, '.git', 'refs')]) mkdirSync(folder, { recursive: true })
    writeFileSync(join(repo, '.git', 'HEAD'), 'ref: refs/heads/main\n')
    writeFileSync(config(), '[core]\n\tbare = false\n[alias]\n\tco = checkout\n')
    writeFileSync(join(repo, '.git', 'hooks', 'pre-push'), OWN_HOOK, { mode: 0o755 })
    writeFileSync(join(home, '.claude', 'settings.json'), '{\n  "model": "acme-model"\n}\n')
    writeFileSync(join(repo, 'CLAUDE.md'), '# Acme rules\n')
    ref = projectRefOf(repo)
    const keep = (name: string) => cpSync(join(root, 'now'), join(root, name), { recursive: true })
    keep('bare')
    const done = await settingUp(asking(0, 'told').ie(OLD))
    assert.ok(done.isDone && !missing(OLD).length, done.said)
    const log = join(env.PROJECT_PM_HOME!, 'install-log.json')
    writeFileSync(log, JSON.stringify({ ...JSON.parse(read(log)), version: '1.9.5' }))
    keep('old')
    rmSync(join(root, 'now'), { recursive: true })
    cpSync(join(root, 'bare'), join(root, 'now'), { recursive: true })
    for (const name of ['unchecked', 'checked'] as const) {
      const item = { id: 1, text: 'Add the coupon', owner: null, status: 'open', note: '', createdAt: 1, updatedAt: 1, commits: [WORK], ...(name === 'checked' ? { qa: { result: 'pass', by: 'claude-code:pm1', at: 1, note: '', commit: WORK } } : {}) } as unknown as CoreItem
      await changeProject(ref, project => ({ project: { ...project, ledger: [item], nextId: 2 }, result: null }), env)
      keep(name)
    }
    rmSync(join(root, 'now'), { recursive: true })
    cpSync(join(root, 'bare'), join(root, 'now'), { recursive: true })
    writeFileSync(config(), `${read(config())}\tpm = !acme-own\n`)
    writeFileSync(join(home, '.claude.json'), JSON.stringify({ mcpServers: { 'project-pm': { command: 'acme-server', args: [] } } }))
    keep('own')
  })
  after(() => {
    for (const [name, value] of Object.entries(saved)) if (value === undefined) delete process.env[name]
      else process.env[name] = value
    rmSync(root, { recursive: true, force: true })
  })

  for (const job of JOBS) for (const way of [...(Object.keys(WAYS) as Way[]), 'read'] as Way[]) test(`${job.name}: ${way}`, async () => assert.deepEqual(await every(job, way), []))
})
