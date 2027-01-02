/**
 * The guidelines file's lock where something it goes by cannot be told (T-280): git that does not answer, a settings
 * file or a path that cannot be read, for a moment or for good. What is, or may be, the guidelines file is refused
 * then, with why; any other file is written as ever, and a project without guidelines too.
 */
import assert from 'node:assert/strict'
import { mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, test } from 'node:test'

import { t } from '../../hooks/messages'
import { runHook } from '../src/hook'
import type { HookInput } from '../src/hook'
import { run as hostRun } from '../src/host'
import type { Run } from '../src/host'
import { projectByFolders } from '../src/project'
import { resolveProject } from './helpers'
import { paths } from '../src/store'
import { pmTool } from '../src/tools'
import type { World } from './helpers'
import { LANGS, NOW, git, hostWith, patchFs, shortPath, world } from './helpers'

const SESSION = '00000000-0000-4000-8000-000000000002'
const busy = (code = 'EBUSY') => Object.assign(new Error(`${code}: resource busy or locked`), { code })

for (const lang of LANGS) {
  describe(`the guidelines lock where it cannot be told (T-280, ${lang})`, () => {
    let w: World
    let restore: () => void
    beforeEach(() => {
      w = world(lang)
      restore = () => {}
    })
    afterEach(() => {
      restore()
      w.done()
    })

    const rules = () => join(w.repo, 'GUIDELINES.md')
    const settings = () => join(w.repo, '.project-pm.json')
    const config = () => join(w.env.PROJECT_PM_HOME!, 'config.json')
    const hook = (name: string, extra: Partial<HookInput>, run: Run = hostWith(), cwd = w.repo) => runHook('claude-code', name, { session_id: SESSION, cwd, hook_event_name: name, ...extra }, w.env, NOW, run)
    /** Why an edit of `file` is refused; null when it is let through. */
    const edit = async (file: string, run?: Run, cwd?: string) => {
      const out = (await hook('PreToolUse', { tool_name: 'Edit', tool_input: { file_path: file } }, run, cwd)) as { hookSpecificOutput: { permissionDecision: string; permissionDecisionReason: string } } | null
      if (out) assert.equal(out.hookSpecificOutput.permissionDecision, 'deny')

      return out?.hookSpecificOutput.permissionDecisionReason ?? null
    }
    const speak = (prompt: string) => hook('UserPromptSubmit', { prompt })
    const other = () => join(w.repo, 'coupon.js')
    const isLocked = (said: string | null) => said?.startsWith(t('guidelines.locked', { file: '' }).split(/[（(]/)[0]!) ?? false

    /** A project with a PM whose own file `name` is the guidelines. */
    const ofProject = async (name = 'GUIDELINES.md') => {
      await pmTool(w.ctx(), { action: 'claim' })
      writeFileSync(join(w.repo, name), '1. Tests first.\n')
      git(w.repo, 'add', name)
      writeFileSync(settings(), JSON.stringify({ guidelines: name }))

      return join(w.repo, name)
    }
    /** A project with a PM, and the person's own guidelines file, for every project. */
    const ofPerson = async (name = 'acme-rules.md') => {
      await pmTool(w.ctx(), { action: 'claim' })
      const mine = join(w.root, name)
      writeFileSync(mine, '1. Tests first.\n')
      mkdirSync(w.env.PROJECT_PM_HOME!, { recursive: true })
      writeFileSync(config(), JSON.stringify({ guidelines: mine }))

      return mine
    }
    /** git whose calls from the `from`th to the `to`th are not answered; `calls` counts them. */
    const silentGit = (from = 1, to = Infinity) => {
      const host = hostWith()
      const silent = Object.assign(
        (async (argv, cwd, timeoutMs) => {
          silent.calls += 1

          return silent.calls >= from && silent.calls <= to ? null : host(argv, cwd, timeoutMs)
        }) as Run & { calls: number },
        { calls: 0 },
      )

      return silent
    }
    /** `name` of node:fs/promises fails on `file` the first `times` times. */
    const shut = (name: 'readFile' | 'lstat' | 'realpath' | 'readlink', file: string, times = Infinity, code = 'EBUSY') => {
      restore()
      let left = times
      restore = patchFs(fsp => {
        const real = fsp[name] as unknown as (...args: unknown[]) => Promise<unknown>
        Object.assign(fsp, {
          [name]: async (...args: unknown[]) => {
            if (String(args[0]).toLowerCase() === file.toLowerCase() && left-- > 0) throw busy(code)

            return real(...args)
          },
        })
      })
    }

    test('git that does not answer, at whichever call, lets no spelling of the guidelines file through, and holds no other file', async () => {
      const file = await ofProject()
      const spellings = [file, 'GUIDELINES.md']
      if (process.platform === 'win32') {
        // As in the T-39 test that let one through on a busy computer.
        spellings.push(`\\\\?\\${file}`, `\\\\.\\${file}`, `\\\\?\\${file.toUpperCase()}`, `\\\\?\\${join(w.root, 'elsewhere', 'GUIDELINES.md')}`, `${file}.`)
        const short = shortPath(file)
        if (short && short !== file) spellings.push(`\\\\?\\${short}`)
      }
      for (const spelling of spellings) {
        for (let call = 1; call <= 4; call++) assert.ok(await edit(spelling, silentGit(call, call)), `${spelling}, call ${call}`)
        assert.ok(await edit(spelling, silentGit()), spelling)
      }
      assert.equal(await edit(file, silentGit()), t('guidelines.unsureGit', { file }))
      for (const name of ['coupon.js', 'README.md', 'docs/GUIDELINES.md', 'team-guidelines.md']) assert.equal(await edit(join(w.repo, name), silentGit()), null, name)
    })

    test('git that takes too long, or whose answer a busy computer reads too late, is not "no guidelines"', async () => {
      const file = await ofProject()
      // The program itself stands still past git's time limit, while git ends well: its answer is lost, without an error.
      const late: Run = (argv, cwd) => {
        const answer = hostRun(argv, cwd, 20)
        const end = performance.now() + 1_000
        while (performance.now() < end);

        return answer
      }
      for (const argv of [['git', 'rev-parse', '--git-common-dir'], ['git', 'ls-files', '-z', '--', 'GUIDELINES.md']]) assert.equal(await late(argv, w.repo), null, argv.join(' '))
      // One that is still at work when its time is up, however fast the computer.
      const slow: Run = (_argv, cwd) => hostRun([process.execPath, '-e', 'setTimeout(() => {}, 10_000)'], cwd, 50)
      for (const run of [late, slow]) {
        assert.equal(await edit(file, run), t('guidelines.unsureGit', { file }))
        assert.equal(await edit(other(), run), null)
      }
      // It answers again: said as ever.
      assert.ok(isLocked(await edit(file)))
    })

    test('the person\'s own guidelines file stays locked while git does not answer', async () => {
      const mine = await ofPerson()
      assert.ok(isLocked(await edit(mine, silentGit())))
      assert.equal(await edit(other(), silentGit()), null)
      // With a file the project names too, git says which of the two it is: either may be.
      writeFileSync(settings(), JSON.stringify({ guidelines: 'GUIDELINES.md' }))
      assert.ok(isLocked(await edit(mine)))
      assert.equal(await edit(rules()), null)
      for (const file of [mine, rules()]) assert.equal(await edit(file, silentGit()), t('guidelines.unsureGit', { file }))
      writeFileSync(rules(), 'x\n')
      git(w.repo, 'add', 'GUIDELINES.md')
      assert.equal(await edit(mine), null)
      assert.ok(isLocked(await edit(rules())))
    })

    test('where git does not answer, the folders tell the same project: from a subfolder, a worktree, a submodule, a linked folder', async () => {
      await ofProject()
      git(w.repo, 'commit', '-q', '-m', 'Rules')
      const sub = join(w.repo, 'src', 'cart')
      mkdirSync(sub, { recursive: true })
      const tree = join(w.root, 'acme-tree')
      git(w.repo, 'worktree', 'add', '-q', tree)
      mkdirSync(join(tree, 'deep'))
      const module = join(w.root, 'acme-lib')
      mkdirSync(module)
      git(module, 'init', '-q')
      git(module, '-c', 'user.name=Acme Dev', '-c', 'user.email=dev@acme.example', 'commit', '-q', '--allow-empty', '-m', 'Start')
      git(w.repo, '-c', 'protocol.file.allow=always', 'submodule', '--quiet', 'add', module, 'lib')
      const alias = join(w.root, 'acme-alias')
      symlinkSync(w.repo, alias, 'junction')
      for (const cwd of [w.repo, sub, tree, join(tree, 'deep'), join(w.repo, 'lib'), alias, join(alias, 'src')]) {
        const told = await resolveProject(cwd)
        assert.ok(told, cwd)
        assert.deepEqual(await projectByFolders(cwd), told, cwd)
      }
      assert.equal(await projectByFolders(w.root), null)
      assert.equal(await edit(rules(), silentGit(), sub), t('guidelines.unsureGit', { file: rules() }))
      assert.equal(await edit(rules(), silentGit(), tree), t('guidelines.unsureGit', { file: rules() }))
    })

    test('a project without guidelines, without a PM, or a folder outside git is as before, git answering or not', async () => {
      writeFileSync(rules(), 'x\n')
      for (const run of [hostWith(), silentGit()]) assert.equal(await edit(rules(), run), null, 'no PM')
      await pmTool(w.ctx(), { action: 'claim' })
      for (const run of [hostWith(), silentGit()]) assert.equal(await edit(rules(), run), null, 'no guidelines')
      assert.equal(await edit(join(w.home, 'GUIDELINES.md'), silentGit(), w.home), null, 'outside git')
    })

    test('a file the settings do not name costs no question to git but which project it is', async () => {
      await ofProject()
      const asked = silentGit(Infinity)
      assert.equal(await edit(other(), asked), null)
      assert.equal(asked.calls, 1)
    })

    for (const [whose, make, where] of [['the project\'s', ofProject, settings], ['the person\'s', ofPerson, config]] as const) {
      test(`${whose} settings file held by another program for a moment changes nothing`, async () => {
        const file = await make('RULES.md')
        for (const code of ['EBUSY', 'EPERM', 'EACCES']) {
          shut('readFile', where(), 1, code)
          assert.ok(isLocked(await edit(file)), code)
        }
      })

      test(`${whose} settings file that stays unreadable or damaged: the file known last is held, every other is not`, async () => {
        const file = await make('RULES.md')
        await speak('Add a coupon field')
        const unsure = t('guidelines.unsureSetting', { setting: where(), file })
        const others = async (why: string) => {
          for (const name of ['coupon.js', 'README.md', 'brand-guidelines.md']) assert.equal(await edit(join(w.repo, name)), null, `${name}: ${why}`)
          // The settings file itself can be put right.
          assert.equal(await edit(where()), null, why)
        }
        shut('readFile', where())
        assert.equal(await edit(file), unsure)
        await others('held')
        restore()
        for (const text of ['', '{ "guidelines": ', 'Acme']) {
          writeFileSync(where(), text)
          // Also in later turns, which find it damaged from their start.
          await speak('Fix the cart')
          assert.equal(await edit(file), unsure, text)
          await others(text)
        }
        // Asked for, it may be changed: nobody is stuck with a file that stays damaged.
        await speak(lang === 'en' ? 'Please update the guidelines' : '請改準則')
        assert.equal(await edit(file), null)
      })

      test(`${whose} damaged settings file still says which file it names, in a session that never saw it sound`, async () => {
        const file = await make('RULES.md')
        const line = JSON.stringify({ guidelines: whose === 'the project\'s' ? 'RULES.md' : file }).slice(1, -1)
        writeFileSync(where(), `{\n<<<<<<< HEAD\n${line},\n=======\n  "guidelines": "docs/OLD.md"\n>>>>>>> acme\n}\n`)
        assert.equal(await edit(file), t('guidelines.unsureSetting', { setting: where(), file }))
        assert.ok(await edit(join(w.repo, 'docs', 'OLD.md')))
        assert.equal(await edit(other()), null)
        assert.equal(await edit(join(w.repo, 'guidelines.md')), null)
      })

      test(`${whose} settings file damaged, and nothing known of it: a file called guidelines is held, no other`, async () => {
        await make('RULES.md')
        rmSync(join(w.env.PROJECT_PM_HOME!, 'guidelines'), { recursive: true, force: true })
        writeFileSync(where(), '{')
        for (const name of ['GUIDELINES.md', '開發準則.md']) assert.equal(await edit(join(w.repo, name)), t('guidelines.unsureSetting', { setting: where(), file: join(w.repo, name) }))
        assert.equal(await edit(other()), null)
      })
    }

    test('a damaged settings file in a project known to have no guidelines holds nothing', async () => {
      await pmTool(w.ctx(), { action: 'claim' })
      await speak('Add a coupon field')
      for (const file of [settings(), config()]) {
        writeFileSync(file, '{')
        assert.equal(await edit(join(w.repo, 'GUIDELINES.md')), null, file)
        assert.equal(await edit(other()), null, file)
      }
    })

    test('a path that cannot be looked up is not taken for another file\'s: held where its name could be the guidelines\'', async () => {
      const file = await ofProject()
      const alias = join(w.root, 'acme-alias')
      symlinkSync(w.repo, alias, 'junction')
      const through = join(alias, 'GUIDELINES.md')
      assert.ok(isLocked(await edit(through)))
      const unsure = t('guidelines.unsureFile', { path: through, file })
      const look = process.platform === 'win32' ? 'lstat' : 'realpath'
      const [first, last] = process.platform === 'win32' ? [alias, file] : [through, through]
      // For a moment: looked at again.
      shut(look, first, 1, 'EPERM')
      assert.ok(isLocked(await edit(through)))
      for (const held of [first, last]) {
        shut(look, held)
        assert.equal(await edit(through), unsure, held)
        assert.equal(await edit(join(alias, 'coupon.js')), null, held)
        assert.equal(await edit(other()), null, held)
      }
      // The guidelines file itself is the one that cannot be looked up.
      shut('realpath', file)
      assert.equal(await edit(through), unsure)
      assert.equal(await edit(join(alias, 'coupon.js')), null)
      assert.equal(await edit(other()), null)
    })

    test('a link that cannot be read may lead to the guidelines file, whatever its name', async t2 => {
      if (process.platform !== 'win32') return t2.skip('elsewhere the system follows the links itself')
      const file = await ofProject()
      const alias = join(w.root, 'acme-alias')
      symlinkSync(w.repo, alias, 'junction')
      shut('readlink', alias)
      assert.equal(await edit(join(alias, 'notes.md')), t('guidelines.unsureFile', { path: join(alias, 'notes.md'), file }))
      assert.equal(await edit(other()), null)
    })

    test('the setting known last is kept with the person\'s own data, and its loss costs a turn nothing', async () => {
      await ofProject('RULES.md')
      const known = join(w.env.PROJECT_PM_HOME!, 'guidelines', 'known')
      mkdirSync(join(w.env.PROJECT_PM_HOME!, 'guidelines'), { recursive: true })
      // The folder cannot be made: the turn is answered as ever.
      writeFileSync(known, '')
      const told = JSON.stringify(await speak('Add a coupon field'))
      assert.ok(told.includes('1. Tests first.'))
      rmSync(known)
      assert.equal(JSON.stringify(await speak('Add a coupon field')), told)
      assert.ok(paths(w.env).home.startsWith(w.root))
    })
  })
}
