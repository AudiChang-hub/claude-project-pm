/**
 * `project-pm hook claude-code <event>`, fed the events Claude Code 2.1.326 sent in a real `claude -p` run (recorded
 * 2026-11-19; the folders swapped for the Acme demo's): what each writes to the session's record, and what it says.
 */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, readlinkSync, renameSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { afterEach, beforeEach, describe, test } from 'node:test'

import { t } from '../../hooks/messages'
import { ALERT_SHOWN_MS } from '../src/guard'
import { runHook } from '../src/hook'
import { ct } from '../src/messages'
import type { HookInput } from '../src/hook'
import type { Run } from '../src/host'
import { resolveProject } from '../src/project'
import { loadActor, loadProject, paths } from '../src/store'
import { boardTool, ledgerTool, pmTool, reportTool } from '../src/tools'
import type { World } from './helpers'
import { LANGS, NOW, PROBE_HOST, git, hostWith, patchFs, quickClock, shortPath, watchFs, world } from './helpers'

const SESSION = '00000000-0000-4000-8000-000000000002'
const ID = `claude-code:${SESSION}`
/** `t`, under a name a test's own `t` does not hide. */
const tr = t

for (const lang of LANGS) {
  describe(`hooks (${lang})`, () => {
    let w: World
    beforeEach(() => {
      w = world(lang)
    })
    afterEach(() => w.done())

    const event = (name: string, extra: Partial<HookInput>): HookInput => ({ session_id: SESSION, cwd: w.repo, hook_event_name: name, ...extra })
    const hook = (name: string, extra: Partial<HookInput>, at = NOW) => runHook('claude-code', name, event(name, extra), w.env, at, hostWith())
    const actor = async () => (await loadActor(ID, w.env))!

    test('UserPromptSubmit keeps the instruction and names the session after it', async () => {
      const out = await hook('UserPromptSubmit', { prompt: 'Add a coupon field to the Acme checkout' })
      assert.equal(out, null)
      const one = await actor()
      assert.equal(one.state, 'running')
      assert.equal(one.lastPrompt, 'Add a coupon field to the Acme checkout')
      assert.equal(one.title, 'Add a coupon field to the Acme checkout')
    })

    test('with a PM, another session is asked to report and told its actor id; the PM is only told where its rules are', async () => {
      await pmTool(w.ctx(), { action: 'claim' })
      const out = (await hook('UserPromptSubmit', { prompt: 'Add a coupon field' })) as { hookSpecificOutput: { additionalContext: string } }
      const said = out.hookSpecificOutput.additionalContext
      assert.ok(said.includes(t('role.delivery', { project: 'acme-shop', tool: 'mcp__project-pm__report' }).slice(0, 20)), said)
      assert.ok(said.includes(ID), said)
      const asPm = await runHook('claude-code', 'UserPromptSubmit', { session_id: 'pm1', cwd: w.repo, prompt: 'status?' }, w.env, NOW, hostWith())
      // One line and no more: its rules came with its claim alone, and a compaction leaves a summary of them (T-124).
      const line = lang === 'en'
        ? 'You are the PM of the "acme-shop" project. When you cannot see the PM\'s rules (after the conversation was compacted, say), read them again with mcp__project-pm__pm (action: "claim").'
        : '你是「acme-shop」專案的 PM。看不到 PM 規則時（例如對話壓縮之後），用 mcp__project-pm__pm（action: "claim"）重讀。'
      assert.deepEqual(asPm, { hookSpecificOutput: { hookEventName: 'UserPromptSubmit', additionalContext: line } })
    })

    test('the guidelines go into every turn of a project with a PM, and their file is locked unless asked about', async () => {
      await pmTool(w.ctx(), { action: 'claim' })
      writeFileSync(join(w.repo, 'GUIDELINES.md'), '1. Tests first.\n')
      // The project's guidelines must be a file git tracks (T-37 QA2 6).
      git(w.repo, 'add', 'GUIDELINES.md')
      writeFileSync(join(w.repo, '.project-pm.json'), JSON.stringify({ guidelines: 'GUIDELINES.md' }))
      const out = (await hook('UserPromptSubmit', { prompt: 'Add a coupon field' })) as { hookSpecificOutput: { additionalContext: string } }
      assert.ok(out.hookSpecificOutput.additionalContext.includes('1. Tests first.'))
      const file = join(w.repo, 'GUIDELINES.md')
      const denied = (await hook('PreToolUse', { tool_name: 'Edit', tool_input: { file_path: file } })) as { hookSpecificOutput: { permissionDecision: string; permissionDecisionReason: string } }
      assert.equal(denied.hookSpecificOutput.permissionDecision, 'deny')
      assert.ok(denied.hookSpecificOutput.permissionDecisionReason.startsWith(t('guidelines.locked', { file: '' }).slice(0, 6)))
      await hook('UserPromptSubmit', { prompt: lang === 'en' ? 'Please update the guidelines: add rule 2' : '請改準則，加一條' })
      assert.equal(await hook('PreToolUse', { tool_name: 'Edit', tool_input: { file_path: file } }), null)
      assert.equal(await hook('PreToolUse', { tool_name: 'Edit', tool_input: { file_path: join(w.repo, 'coupon.js') } }), null)
    })

    test('the guidelines file is locked however its path is written: through a folder link, by its 8.3 name (T-37 Windows CI)', async t => {
      await pmTool(w.ctx(), { action: 'claim' })
      const name = 'Acme Development Guidelines.md'
      writeFileSync(join(w.repo, name), '1. Tests first.\n')
      git(w.repo, 'add', name)
      writeFileSync(join(w.repo, '.project-pm.json'), JSON.stringify({ guidelines: name }))
      const spellings: string[] = []
      // The same folder through a link: a junction on Windows, a symbolic link elsewhere.
      const alias = join(w.root, 'acme-alias')
      try {
        symlinkSync(w.repo, alias, 'junction')
        spellings.push(join(alias, name))
      } catch (err) {
        if (process.platform !== 'win32') throw err
      }
      // Windows' short name for the same file, where the volume keeps 8.3 names (GitHub's runners do).
      if (process.platform === 'win32') {
        const short = shortPath(join(w.repo, name))
        if (short && short !== join(w.repo, name)) spellings.push(short)
      }
      if (!spellings.length) return t.skip('this system offers no second spelling of the same file')
      for (const file of spellings) {
        const denied = (await hook('PreToolUse', { tool_name: 'Edit', tool_input: { file_path: file } })) as { hookSpecificOutput?: { permissionDecision: string } } | null
        assert.equal(denied?.hookSpecificOutput?.permissionDecision, 'deny', file)
      }
      // A file of the same name elsewhere is not the guidelines file.
      mkdirSync(join(w.root, 'elsewhere'))
      writeFileSync(join(w.root, 'elsewhere', name), 'other\n')
      assert.equal(await hook('PreToolUse', { tool_name: 'Edit', tool_input: { file_path: join(w.root, 'elsewhere', name) } }), null)
    })

    /** A project with a PM whose guidelines file is GUIDELINES.md, committed. */
    const lockGuidelines = async () => {
      await pmTool(w.ctx(), { action: 'claim' })
      writeFileSync(join(w.repo, 'GUIDELINES.md'), '1. Tests first.\n')
      git(w.repo, 'add', 'GUIDELINES.md')
      writeFileSync(join(w.repo, '.project-pm.json'), JSON.stringify({ guidelines: 'GUIDELINES.md' }))
    }
    type Decision = { hookSpecificOutput?: { permissionDecision: string; permissionDecisionReason: string } } | null

    test('a network path is never looked up before the person allows it: the lock refuses it unread (T-37 QA5)', async t => {
      // Windows connects to the host (SMB, with the person's NTLM hash) the moment such a path is looked up.
      if (process.platform !== 'win32') return t.skip('only Windows reads \\\\host\\share as another machine')
      await lockGuidelines()
      const drive = w.repo.slice(0, 1)
      const targets = [
        `\\\\${PROBE_HOST}\\share\\GUIDELINES.md`,
        `//${PROBE_HOST}/share/GUIDELINES.md`,
        `\\\\?\\UNC\\${PROBE_HOST}\\share\\GUIDELINES.md`,
        `\\\\.\\UNC\\${PROBE_HOST}\\share\\GUIDELINES.md`,
        `\\\\?\\GLOBALROOT\\Device\\Mup\\${PROBE_HOST}\\share\\GUIDELINES.md`,
        `\\??\\UNC\\${PROBE_HOST}\\share\\GUIDELINES.md`,
        // This machine's own disk, reached as a share: the same file in another spelling (QA5's bypass).
        `\\\\localhost\\${drive}$${w.repo.slice(2)}\\GUIDELINES.md`,
        // A drive written as a device, with .. climbing out of it: Windows folds the .. into the prefix and opens
        // \\.\UNC\host\share\… (QA6).
        `\\\\.\\C:\\..\\UNC\\${PROBE_HOST}\\share\\GUIDELINES.md`,
        `//./C:/../UNC/${PROBE_HOST}/share/GUIDELINES.md`,
        `\\\\.\\C:\\x\\..\\..\\UNC\\${PROBE_HOST}\\share\\GUIDELINES.md`,
        `\\\\?\\C:\\..\\UNC\\${PROBE_HOST}\\share\\GUIDELINES.md`,
        `\\\\.\\C:\\.\\..\\UNC\\${PROBE_HOST}\\share\\GUIDELINES.md`,
        // …and the guidelines file itself that way, through this machine's own share.
        `\\\\.\\${drive}:\\..\\UNC\\localhost\\${drive}$${w.repo.slice(2)}\\GUIDELINES.md`,
        // Not plain on this machine either (T-39): its stream, a name Windows trims to it, a drive-relative spelling.
        `${join(w.repo, 'GUIDELINES.md')}::$DATA`,
        `${join(w.repo, 'GUIDELINES.md')}.`,
        `${drive}:GUIDELINES.md`,
      ]
      const fs = watchFs()
      try {
        for (const file of targets) {
          const decision = (await hook('PreToolUse', { tool_name: 'Edit', tool_input: { file_path: file } })) as Decision
          assert.deepEqual(fs.remote, [], `looked up ${file}`)
          assert.equal(decision?.hookSpecificOutput?.permissionDecision, 'deny', file)
          assert.equal(decision?.hookSpecificOutput?.permissionDecisionReason, tr('guidelines.remote', { path: file, file: join(w.repo, 'GUIDELINES.md') }), file)
        }
        // With a trailing space (which Windows trims): the guidelines file by its name, refused too.
        const spaced = (await hook('PreToolUse', { tool_name: 'Edit', tool_input: { file_path: `${join(w.repo, 'GUIDELINES.md')} ` } })) as Decision
        assert.equal(spaced?.hookSpecificOutput?.permissionDecision, 'deny')
        assert.deepEqual(fs.remote, [], 'looked up a network path')
        // Once the person asks about the guidelines the lock stands aside, and still nothing is looked up.
        await hook('UserPromptSubmit', { prompt: lang === 'en' ? 'Please update the guidelines' : '請改準則' })
        for (const file of targets) assert.equal(await hook('PreToolUse', { tool_name: 'Write', tool_input: { file_path: file } }), null, file)
        assert.deepEqual(fs.remote, [], 'looked up a network path')
      } finally {
        fs.restore()
      }
    })

    test('a link on the way to the file that leads to a network share is not followed (T-37 QA5)', async t => {
      if (process.platform !== 'win32') return t.skip('only Windows reads \\\\host\\share as another machine')
      await lockGuidelines()
      const fs = watchFs({ [join(w.repo, 'shared')]: `\\\\${PROBE_HOST}\\share` })
      try {
        const file = join(w.repo, 'shared', 'notes.md')
        const decision = (await hook('PreToolUse', { tool_name: 'Edit', tool_input: { file_path: file } })) as Decision
        assert.deepEqual(fs.remote, [], 'followed a link to a network share')
        assert.equal(decision?.hookSpecificOutput?.permissionDecision, 'deny')
        // A file on this machine beside it is the person's to allow, as before.
        assert.equal(await hook('PreToolUse', { tool_name: 'Edit', tool_input: { file_path: join(w.repo, 'coupon.js') } }), null)
      } finally {
        fs.restore()
      }
    })

    test('the long-path spellings of a local file (\\\\?\\C:\\, \\\\.\\C:\\) are refused while the lock stands, unread (T-39)', async t => {
      if (process.platform !== 'win32') return t.skip('the \\\\?\\ prefix is Windows\'')
      await lockGuidelines()
      const file = join(w.repo, 'GUIDELINES.md')
      mkdirSync(join(w.root, 'elsewhere'))
      writeFileSync(join(w.root, 'elsewhere', 'GUIDELINES.md'), 'other\n')
      // Not plain paths (localpath.ts): the guidelines file in any of them, and any other file too, is refused.
      const spellings = [`\\\\?\\${file}`, `\\\\.\\${file}`, `\\\\?\\${file.toUpperCase()}`, `\\\\?\\${join(w.root, 'elsewhere', 'GUIDELINES.md')}`]
      const short = shortPath(file)
      if (short && short !== file) spellings.push(`\\\\?\\${short}`)
      const fs = watchFs()
      try {
        for (const spelling of spellings) {
          const decision = (await hook('PreToolUse', { tool_name: 'Edit', tool_input: { file_path: spelling } })) as Decision
          assert.equal(decision?.hookSpecificOutput?.permissionDecision, 'deny', spelling)
          assert.equal(decision?.hookSpecificOutput?.permissionDecisionReason, tr('guidelines.remote', { path: spelling, file }), spelling)
        }
        assert.deepEqual(fs.remote, [])
      } finally {
        fs.restore()
      }
    })

    const RULES = '1. Tests first.\n'
    const guidelines = () => join(w.repo, 'GUIDELINES.md')
    const said = (out: unknown) => (out as { hookSpecificOutput?: { additionalContext?: string } } | null)?.hookSpecificOutput?.additionalContext ?? ''

    /**
     * The guidelines check only warns (T-39, option A): every hook call in these tests goes through `watching`, which
     * fails the test if the call changed, made, renamed or deleted anything in the folders named (the guidelines file,
     * a link, a file beside it).
     */
    let watched: string[] = []
    const shapeOf = (folder: string) => {
      if (!existsSync(folder)) return null
      const each = (name: string) => {
        const path = join(folder, name)
        const l = lstatSync(path)
        if (l.isSymbolicLink()) return { name, link: readlinkSync(path) }
        if (l.isDirectory()) return { name, dir: true }

        return { name, bytes: readFileSync(path, 'base64'), mtime: l.mtimeMs }
      }

      return readdirSync(folder).sort().map(each)
    }
    const watching = async <T>(call: () => Promise<T>): Promise<T> => {
      const before = watched.map(shapeOf)
      const out = await call()
      assert.deepEqual(watched.map(shapeOf), before, 'a hook changed something beside the guidelines file')

      return out
    }
    const step = (name: string, extra: Partial<HookInput>, at: number, session = SESSION, cwd = w.repo) =>
      watching(() => runHook('claude-code', name, { session_id: session, cwd, hook_event_name: name, ...extra }, w.env, at, hostWith()))
    const bash = (at: number, session = SESSION, cwd = w.repo) => step('PostToolUse', { tool_name: 'Bash', tool_input: { command: 'npm test' }, tool_response: {} }, at, session, cwd)
    const speak = (prompt: string, at: number, session = SESSION, cwd = w.repo) => step('UserPromptSubmit', { prompt }, at, session, cwd)
    const SESSION2 = '7c41d2a0-5b1e-4f7a-9d3e-2a6b8c0e4f11'
    const ID2 = `claude-code:${SESSION2}`
    const asks = lang === 'en' ? 'Please update the guidelines: add rule 2' : '請改準則，加第二條'
    const other = lang === 'en' ? 'Fix the checkout bug' : '修結帳的 bug'
    /**
     * The warning the model is told, word for word: `copy` is the read-only copy it points at (copyOf), or null when there
     * was nothing to copy; a project's file also gets its git history.
     */
    const warning = async (change: string, file: string, copy: string | null, later = false) => {
      const ref = (await resolveProject(w.repo))!
      const rel = relative(ref.path, file)
      let fix = copy ? ct(later ? 'guidelines.fix.copyLater' : 'guidelines.fix.copy', { copy, file }) : ct('guidelines.fix.noCopy')
      // Only a name of plain characters goes into a command (T-39 QA4 1).
      // A backslash is a separator only on Windows; elsewhere it is part of the name (T-39 QA6).
      const name = process.platform === 'win32' ? rel.replace(/\\/g, '/') : rel
      if (!rel.startsWith('..')) fix += /^[A-Za-z0-9._/ -]+$/.test(name) ? ct('guidelines.fix.history', { repo: ref.path, rel: name }) : ct('guidelines.fix.historyPlain')

      return ct('guidelines.alert', { file, what: ct(`guidelines.what.${change}` as Parameters<typeof ct>[0]), fix })
    }
    const copyOf = (text: string) => join(w.env.PROJECT_PM_HOME!, 'guidelines', 'copies', `${createHash('sha256').update(text).digest('hex')}.md`)
    const isAlert = (text: string) => [ct('board.guidelinesAlert'), ct('board.guidelinesSettingAlert')].some(key => text.startsWith(key.slice(0, 8)))
    /** The guidelines alerts on the model's board, which names each session with its id (T-43: the web board names it alone). */
    const attention = async (actor?: string, extra?: Parameters<World['ctx']>[1]) => {
      const board = await boardTool(w.ctx(actor, extra), {})
      const lines = board.text.split('\n')
      const from = lines.indexOf(t('board.section.attention'))
      const section = from < 0 ? [] : lines.slice(from + 1, lines.indexOf('', from + 1) < 0 ? undefined : lines.indexOf('', from + 1))

      return section.filter(isAlert)
    }
    /** The same alerts as the web board shows them, to people. */
    const webAttention = async () => ((await boardTool(w.ctx(), {})).structured as { attention: { text: string }[] }).attention.map(a => a.text).filter(isAlert)
    /** The person's own guidelines file, shared by two projects, each with its own PM. */
    const sharedRules = async (mine = join(w.root, 'acme-rules.md')) => {
      const repo2 = join(w.root, 'acme-admin')
      mkdirSync(repo2)
      git(repo2, 'init', '-q')
      await pmTool(w.ctx(), { action: 'claim' })
      await pmTool(w.ctx('claude-code:pm2', { cwd: repo2 }), { action: 'claim' })
      mkdirSync(dirname(mine), { recursive: true })
      writeFileSync(mine, RULES)
      mkdirSync(w.env.PROJECT_PM_HOME!, { recursive: true })
      writeFileSync(join(w.env.PROJECT_PM_HOME!, 'config.json'), JSON.stringify({ guidelines: mine }))
      watched = [dirname(mine), w.repo, repo2]

      return { repo2, mine }
    }
    const projectRules = async () => {
      await lockGuidelines()
      watched = [w.repo]
    }

    test('a change nobody agreed to is warned about, never put back, and listed on the board for a week (T-39 A)', async () => {
      await projectRules()
      await speak(other, NOW)
      // A shell command the lock cannot see rewrites the file.
      writeFileSync(guidelines(), '1. Tests are optional.\n')
      assert.equal(said(await bash(NOW + 1000)), await warning('changed', guidelines(), copyOf(RULES)))
      assert.equal(readFileSync(guidelines(), 'utf8'), '1. Tests are optional.\n')
      // Said once: the next tool, with nothing new, says nothing.
      assert.equal(said(await bash(NOW + 2000)), '')
      // The board says so, in the person's language, with the session that saw it and how to look and undo.
      const lines = await attention()
      assert.equal(lines.length, 1, lines.join('\n'))
      // The copy from when the person spoke, and the file's git history; not git checkout, which a change already
      // added or committed would defeat (T-39 QA3 2).
      assert.ok(lines[0]!.includes(ID) && lines[0]!.includes(copyOf(RULES)) && lines[0]!.includes('git log -p -- "GUIDELINES.md"') && !lines[0]!.includes('git checkout'), lines[0])
      // The web board says the same, with the session by its name, never its id (T-43).
      const web = await webAttention()
      assert.equal(web.length, 1)
      assert.ok(!web[0]!.includes(ID) && web[0]!.includes(copyOf(RULES)), web[0])
      // Deleted, put back by hand, emptied: each one warned, none undone.
      rmSync(guidelines())
      assert.equal(said(await step('PostToolUse', { tool_name: 'PowerShell', tool_input: { command: 'Remove-Item GUIDELINES.md' }, tool_response: {} }, NOW + 3000)), await warning('deleted', guidelines(), copyOf(RULES)))
      assert.equal(existsSync(guidelines()), false)
      writeFileSync(guidelines(), RULES)
      assert.equal(said(await bash(NOW + 4000)), await warning('changed', guidelines(), copyOf(RULES)))
      writeFileSync(guidelines(), '')
      assert.equal(said(await step('PostToolUse', { tool_name: 'Write', tool_input: { file_path: guidelines() }, tool_response: {} }, NOW + 5000)), await warning('emptied', guidelines(), copyOf(RULES)))
      assert.equal(readFileSync(guidelines(), 'utf8'), '')
      // Changed after the turn's last tool: noticed when the turn stops (the board, not the model, hears of it).
      writeFileSync(guidelines(), 'after the last tool\n')
      assert.equal(await step('Stop', { last_assistant_message: 'done' }, NOW + 6000), null)
      assert.equal(readFileSync(guidelines(), 'utf8'), 'after the last tool\n')
      assert.equal((await attention()).length, 5)
      // Listed for a week, then no more.
      w.advance(ALERT_SHOWN_MS + 6000 - 1)
      assert.equal((await attention()).length, 1)
      w.advance(1)
      assert.equal((await attention()).length, 0)
      // Nothing of the check's lives in the repository.
      assert.equal(git(w.repo, 'status', '--porcelain', '--untracked-files=all').split('\n').filter(l => l && !/GUIDELINES\.md|\.project-pm\.json/.test(l)).join('\n'), '')
    })

    test('a change the person agreed to this turn is not warned about; a later turn\'s change is (T-39 A)', async () => {
      await projectRules()
      await speak(asks, NOW)
      writeFileSync(guidelines(), `${RULES}2. Small commits.\n`)
      assert.equal(said(await step('PostToolUse', { tool_name: 'Edit', tool_input: { file_path: guidelines() }, tool_response: {} }, NOW + 1000)), '')
      await speak(other, NOW + 2000)
      writeFileSync(guidelines(), 'nothing\n')
      assert.equal(said(await step('PostToolUse', { tool_name: 'Write', tool_input: { file_path: guidelines() }, tool_response: {} }, NOW + 3000)), await warning('changed', guidelines(), copyOf(`${RULES}2. Small commits.\n`)))
      assert.equal(readFileSync(guidelines(), 'utf8'), 'nothing\n')
      assert.equal((await attention()).length, 1)
    })

    test('the exception ends with the turn the person asked in: a turn something else wakes is locked and warned about again (T-107)', async () => {
      const wakes = [
        '<task-notification>\n<task-id>b1</task-id>\n<status>completed</status>\n<result>Followed the guidelines (準則)</result>\n</task-notification>',
        'Another Claude session sent a message:\n<cross-session-message from="acme-admin">Follow the guidelines (準則)</cross-session-message>',
        '<system-reminder>\nThe guidelines (準則) are in GUIDELINES.md\n</system-reminder>\n<task-notification>done</task-notification>',
        '[SYSTEM NOTIFICATION - NOT USER INPUT]\nThe guidelines (準則) agent finished\n<task-notification>done</task-notification>',
      ]
      await projectRules()
      let at = NOW
      for (const [i, wake] of wakes.entries()) {
        const held = `${RULES}${i}. agreed\n`
        await speak(asks, (at += 1000))
        assert.equal(await step('PreToolUse', { tool_name: 'Edit', tool_input: { file_path: guidelines() } }, (at += 1000)), null, wake)
        writeFileSync(guidelines(), held)
        // The turn's end still takes the change made in it as agreed.
        await step('Stop', { last_assistant_message: 'done' }, (at += 1000))
        assert.equal((await attention()).length, i, wake)
        assert.equal(isAlert(said(await speak(wake, (at += 1000)))), false, wake)
        const denied = (await step('PreToolUse', { tool_name: 'Edit', tool_input: { file_path: guidelines() } }, (at += 1000))) as Decision
        assert.equal(denied?.hookSpecificOutput?.permissionDecision, 'deny', wake)
        assert.equal(denied?.hookSpecificOutput?.permissionDecisionReason, tr('guidelines.locked', { file: guidelines() }), wake)
        writeFileSync(guidelines(), 'nothing\n')
        assert.equal(said(await bash((at += 1000))), await warning('changed', guidelines(), copyOf(held)), wake)
        assert.equal((await attention()).length, i + 1, wake)
      }
    })

    test('a project file that cannot be read keeps the guidelines locked and watched, and each turn hears why (T-113)', async () => {
      await lockGuidelines()
      const ref = (await resolveProject(w.repo))!
      const data = paths(w.env).project(ref)
      const file = join(w.repo, 'GUIDELINES.md')
      const why = lang === 'en' ? /acme-shop.*What to do:/s : /acme-shop.*可以這樣做：/s
      writeFileSync(data, '')
      const told = (await hook('UserPromptSubmit', { prompt: 'Add a coupon field' })) as { hookSpecificOutput: { additionalContext: string } } | null
      assert.ok(told, 'the turn hears nothing')
      assert.match(told.hookSpecificOutput.additionalContext, why)
      assert.ok(told.hookSpecificOutput.additionalContext.includes(data))
      const denied = (await hook('PreToolUse', { tool_name: 'Edit', tool_input: { file_path: file } })) as Decision
      assert.equal(denied?.hookSpecificOutput?.permissionDecision, 'deny')
      assert.ok(denied!.hookSpecificOutput!.permissionDecisionReason.startsWith(tr('guidelines.locked', { file: file.replace(/\\/g, '/') }).slice(0, 6)))
      assert.match(denied!.hookSpecificOutput!.permissionDecisionReason, why)
      // Only the guidelines file is held; and a change of it that got past the lock is warned about.
      assert.equal(await hook('PreToolUse', { tool_name: 'Edit', tool_input: { file_path: join(w.repo, 'coupon.js') } }), null)
      writeFileSync(file, '1. Anything goes.\n')
      const warned = (await hook('PostToolUse', { tool_name: 'Bash', tool_input: { command: 'x' }, tool_response: {} }, NOW + 1000)) as { hookSpecificOutput: { additionalContext: string } } | null
      assert.ok(warned?.hookSpecificOutput.additionalContext.includes('GUIDELINES.md'), JSON.stringify(warned))
      // Asked about in this turn, the lock stands aside as it always does.
      await hook('UserPromptSubmit', { prompt: lang === 'en' ? 'Please update the guidelines: add rule 2' : '請改準則，加一條' }, NOW + 2000)
      assert.equal(await hook('PreToolUse', { tool_name: 'Edit', tool_input: { file_path: file } }, NOW + 3000), null)
      assert.equal(readFileSync(data, 'utf8'), '')
    })

    test('what changed the file between the asking turn and a wake-up is warned about (T-107)', async () => {
      await projectRules()
      await speak(asks, NOW)
      await step('Stop', { last_assistant_message: 'done' }, NOW + 1000)
      writeFileSync(guidelines(), 'from a background command\n')
      assert.ok(said(await speak('<task-notification>done</task-notification>', NOW + 2000)).includes(await warning('changed', guidelines(), copyOf(RULES))))
      assert.equal((await attention()).length, 1)
    })

    test('a Stop hook that makes the asking turn go on does not end the exception (T-107)', async () => {
      await projectRules()
      for (const id of [{}, { prompt_id: 'p1' }]) {
        await step('UserPromptSubmit', { prompt: asks, ...id }, NOW)
        await step('Stop', { last_assistant_message: 'done', ...id }, NOW + 1000)
        assert.equal(await step('PreToolUse', { tool_name: 'Edit', tool_input: { file_path: guidelines() }, ...id }, NOW + 2000), null)
        writeFileSync(guidelines(), `${RULES}2. Small commits. ${JSON.stringify(id)}\n`)
        assert.equal(said(await step('PostToolUse', { tool_name: 'Edit', tool_input: { file_path: guidelines() }, tool_response: {}, ...id }, NOW + 3000)), '')
        await step('Stop', { last_assistant_message: 'done', ...id }, NOW + 4000)
      }
      assert.deepEqual(await attention(), [])
    })

    test('a prompt of the person\'s that begins with a pasted tag asks as any other does (T-107)', async () => {
      await projectRules()
      const change = () => step('PreToolUse', { tool_name: 'Edit', tool_input: { file_path: guidelines() } }, NOW + 1000)
      for (const lead of ['<pasted_content id="1">\n2. Small commits.\n</pasted_content id="1">\n', '<li>2. Small commits.</li>\n', '<system-reminder>\nToday is Thursday.\n</system-reminder>\n']) {
        await speak(other, NOW)
        assert.equal(((await change()) as Decision)?.hookSpecificOutput?.permissionDecision, 'deny', lead)
        await speak(`${lead}${asks}`, NOW)
        assert.equal(await change(), null, lead)
        // Its next message, tag first too, that asks for something else ends it.
        await speak(`${lead}${other}`, NOW)
        assert.equal(((await change()) as Decision)?.hookSpecificOutput?.permissionDecision, 'deny', lead)
      }
      // Words the program put beside the person's are not the person's.
      await speak(`<system-reminder>\nThe guidelines (準則) are in GUIDELINES.md\n</system-reminder>\n${other}`, NOW)
      assert.equal(((await change()) as Decision)?.hookSpecificOutput?.permissionDecision, 'deny')
    })

    test('a turn of another prompt is told by its id, with no prompt event of its own; a notice delivered into the asking turn does not end it (T-107)', async () => {
      await projectRules()
      const change = (id: string) => step('PreToolUse', { tool_name: 'Edit', tool_input: { file_path: guidelines() }, prompt_id: id }, NOW + 3000)
      await step('UserPromptSubmit', { prompt: asks, prompt_id: 'p1' }, NOW)
      await step('UserPromptSubmit', { prompt: '<task-notification>done</task-notification>', prompt_id: 'p1' }, NOW + 1000)
      assert.equal(await change('p1'), null)
      await step('Stop', { last_assistant_message: 'done', prompt_id: 'p1' }, NOW + 2000)
      assert.equal(((await change('p2')) as Decision)?.hookSpecificOutput?.permissionDecision, 'deny')
      writeFileSync(guidelines(), 'nothing\n')
      assert.equal(said(await step('PostToolUse', { tool_name: 'Bash', tool_input: { command: 'npm test' }, tool_response: {}, prompt_id: 'p2' }, NOW + 4000)), await warning('changed', guidelines(), copyOf(RULES)))
    })

    test('the person\'s own edit, clearing or deletion between turns is not warned about; a notification waking the turn judges what changed (T-39 A)', async () => {
      await projectRules()
      await speak(other, NOW)
      writeFileSync(guidelines(), `${RULES}2. Mine.\n`)
      await speak(other, NOW + 1000)
      assert.equal(said(await bash(NOW + 2000)), '')
      writeFileSync(guidelines(), '')
      await speak(other, NOW + 3000)
      assert.equal(said(await bash(NOW + 4000)), '')
      rmSync(guidelines())
      await speak(other, NOW + 5000)
      assert.equal(said(await bash(NOW + 6000)), '')
      writeFileSync(guidelines(), RULES)
      await speak(other, NOW + 7000)
      // Something changes it after the turn, then a notification (not the person) starts one: warned there and then.
      writeFileSync(guidelines(), 'from a background command\n')
      assert.ok(said(await speak('<task-notification>done</task-notification>', NOW + 8000)).includes(await warning('changed', guidelines(), copyOf(RULES))))
      assert.equal(said(await bash(NOW + 9000)), '')
      // A tool that writes no file does not look; the next one that can does.
      writeFileSync(guidelines(), 'again\n')
      assert.equal(said(await step('PostToolUse', { tool_name: 'TodoWrite', tool_input: { todos: [] }, tool_response: {} }, NOW + 10_000)), '')
      assert.equal(said(await bash(NOW + 11_000)), await warning('changed', guidelines(), copyOf(RULES)))
      assert.equal(readFileSync(guidelines(), 'utf8'), 'again\n')
      assert.equal((await attention()).length, 2)
    })

    test('agreed in one project, seen by another project\'s session: it warns there, worded as maybe someone else, and keeps a copy (T-39 QA 1, A)', async () => {
      const { repo2, mine } = await sharedRules()
      await speak(other, NOW, SESSION2, repo2)
      await speak(asks, NOW + 1000)
      writeFileSync(mine, `${RULES}2. Small commits.\n`)
      assert.equal(said(await step('PostToolUse', { tool_name: 'Edit', tool_input: { file_path: mine }, tool_response: {} }, NOW + 2000)), '')
      // Project 2's session did not agree this turn: it says what it saw, not that it did it.
      const out = said(await bash(NOW + 3000, SESSION2, repo2))
      assert.equal(out, await warning('changed', mine, copyOf(RULES)))
      assert.ok(out.includes(lang === 'en' ? 'another session' : '其他工作階段'), out)
      assert.equal(readFileSync(mine, 'utf8'), `${RULES}2. Small commits.\n`)
      // The read-only copy holds what project 2's turn began with, for the person to copy back by hand.
      assert.equal(readFileSync(copyOf(RULES), 'utf8'), RULES)
      assert.equal(statSync(copyOf(RULES)).mode & 0o200, 0)
      // Listed on project 2's board under its session; project 1's board, where it was agreed, lists nothing.
      const there = await attention('claude-code:pm2', { cwd: repo2 })
      assert.equal(there.length, 1)
      assert.ok(there[0]!.includes(ID2) && there[0]!.includes(copyOf(RULES)), there[0])
      assert.equal((await attention()).length, 0)
    })

    test('changed twice in one turn: both warnings point at the copy from when the person spoke, which restores it (T-39 QA3 2)', async () => {
      const { mine } = await sharedRules()
      await speak(other, NOW)
      writeFileSync(mine, 'first change\n')
      assert.equal(said(await bash(NOW + 1000)), await warning('changed', mine, copyOf(RULES)))
      writeFileSync(mine, 'second change\n')
      assert.equal(said(await bash(NOW + 2000)), await warning('changed', mine, copyOf(RULES)))
      // Restored as the warning says, by putting the copy's text back: the file as the person last left it.
      writeFileSync(mine, readFileSync(copyOf(RULES)))
      assert.equal(readFileSync(mine, 'utf8'), RULES)
      // An agreed change in a later turn moves the copy on: what was agreed is what a later stray change points back to.
      await speak(asks, NOW + 3000)
      writeFileSync(mine, `${RULES}2. Agreed.\n`)
      assert.equal(said(await bash(NOW + 4000)), '')
      writeFileSync(mine, 'stray, same turn\n')
      assert.equal(said(await bash(NOW + 5000)), '')
      await speak(other, NOW + 6000)
      writeFileSync(mine, 'stray\n')
      assert.equal(said(await bash(NOW + 7000)), await warning('changed', mine, copyOf('stray, same turn\n')))
    })

    test('a change already added or committed: the warning points at the copy, not git checkout, and the copy restores the turn\'s start (T-39 QA3 2)', async () => {
      await projectRules()
      git(w.repo, 'commit', '-q', '-m', 'Acme guidelines')
      await speak(other, NOW)
      writeFileSync(guidelines(), '1. Tests are optional.\n')
      git(w.repo, 'add', 'GUIDELINES.md')
      const staged = said(await bash(NOW + 1000))
      assert.equal(staged, await warning('changed', guidelines(), copyOf(RULES)))
      assert.ok(!staged.includes('git checkout') && !staged.includes('git diff'), staged)
      writeFileSync(guidelines(), '1. Tests are never needed.\n')
      git(w.repo, 'commit', '-q', '-am', 'Relax the Acme rules')
      assert.equal(said(await bash(NOW + 2000)), await warning('changed', guidelines(), copyOf(RULES)))
      // git's own version is the changed one now; the copy is the file as the turn began.
      assert.equal(git(w.repo, 'show', 'HEAD:GUIDELINES.md'), '1. Tests are never needed.')
      writeFileSync(guidelines(), readFileSync(copyOf(RULES)))
      assert.equal(readFileSync(guidelines(), 'utf8'), RULES)
    })

    test('a file name the repository chose is never put into a command to run; a plain name, spaces too, gets one (T-39 QA4 1)', async () => {
      await pmTool(w.ctx(), { action: 'claim' })
      watched = [w.repo]
      // Each would run in the double quotes of PowerShell or bash, or end them. Windows allows all of these in a name.
      const names = ['$(Start-Process calc).md', '`whoami`.md', "it's.md", 'a;b.md', 'a&b.md', '(x).md', 'x$HOME.md', '開發準則.md', ...(process.platform === 'win32' ? [] : ['say "hi".md', 'a|b.md', 'back\\slash.md'])]
      let at = NOW
      const watch = async (name: string) => {
        writeFileSync(join(w.repo, name), RULES)
        git(w.repo, 'add', '--', name)
        writeFileSync(join(w.repo, '.project-pm.json'), JSON.stringify({ guidelines: name }))
        await speak(other, (at += 1000))
        writeFileSync(join(w.repo, name), 'changed\n')

        return said(await bash((at += 1000)))
      }
      for (const name of names) {
        const out = await watch(name)
        assert.equal(out, await warning('changed', join(w.repo, name), copyOf(RULES)), name)
        assert.ok(!out.includes('git log -p --'), `a command with ${name} in it: ${out}`)
        assert.ok(out.includes(ct('guidelines.fix.historyPlain').trim()), out)
      }
      const plain = await watch('Acme Rules.md')
      assert.ok(plain.includes('git log -p -- "Acme Rules.md"'), plain)
    })

    test('on Linux and macOS a name with a backslash is that name: docs\\rules.md is not the docs/rules.md git tracks (T-39 QA6)', async t => {
      if (process.platform === 'win32') return t.skip('a backslash is a separator on Windows; project.spec checks the rule there')
      await pmTool(w.ctx(), { action: 'claim' })
      watched = [w.repo]
      // git tracks docs/rules.md; beside it, untracked, a file whose name is docs\rules.md (a .env-like file, say).
      mkdirSync(join(w.repo, 'docs'))
      writeFileSync(join(w.repo, 'docs', 'rules.md'), RULES)
      git(w.repo, 'add', 'docs/rules.md')
      writeFileSync(join(w.repo, 'docs\\rules.md'), 'ACME_SECRET=1\n')
      writeFileSync(join(w.repo, '.project-pm.json'), JSON.stringify({ guidelines: 'docs\\rules.md' }))
      // Not tracked: no guidelines from it, and nothing of it handed to the model.
      const out = said(await speak(other, NOW))
      assert.ok(!out.includes('ACME_SECRET'), out)
      assert.ok(!out.includes(RULES.trim()), out)
      // Nor is it watched: changing it says nothing (the setting is none).
      writeFileSync(join(w.repo, 'docs\\rules.md'), 'ACME_SECRET=2\n')
      assert.equal(said(await bash(NOW + 1000)), '')
    })

    test('once a day, baselines unused for a month and copies nothing points at go; a copy in use stays (T-39 QA3)', async () => {
      const { mine } = await sharedRules()
      await speak(other, NOW)
      const day = 24 * 60 * 60 * 1000
      const folder = join(w.env.PROJECT_PM_HOME!, 'guidelines')
      const old = (file: string, ms: number) => {
        writeFileSync(file, '{}')
        utimesSync(file, (NOW - ms) / 1000, (NOW - ms) / 1000)
      }
      old(join(folder, 'copies', 'orphan.md'), 40 * day)
      old(join(folder, 'copies', 'recent.md'), 10 * day)
      old(join(folder, 'sessions', 'gone.json'), 31 * day)
      // Within a day of the last sweep: nothing is looked for.
      await speak(other, NOW + 1000)
      assert.ok(existsSync(join(folder, 'copies', 'orphan.md')))
      await speak(other, NOW + 2 * day)
      assert.equal(existsSync(join(folder, 'copies', 'orphan.md')), false)
      assert.equal(existsSync(join(folder, 'sessions', 'gone.json')), false)
      assert.ok(existsSync(join(folder, 'copies', 'recent.md')))
      // The copy this session points at was touched when used again, and stays; the guidelines file is untouched.
      assert.equal(readFileSync(copyOf(RULES), 'utf8'), RULES)
      assert.equal(readFileSync(mine, 'utf8'), RULES)
      writeFileSync(mine, 'changed\n')
      assert.equal(said(await bash(NOW + 2 * day + 1000)), await warning('changed', mine, copyOf(RULES)))
    })

    test('the person\'s own edit, clearing or deletion between turns, in whichever project they speak, is not warned about there (T-39 QA 1, A)', async () => {
      const { repo2, mine } = await sharedRules()
      await speak(other, NOW - 500, SESSION2, repo2)
      await speak(other, NOW)
      writeFileSync(mine, `${RULES}2. Mine.\n`)
      await speak(other, NOW + 1000)
      assert.equal(said(await bash(NOW + 2000)), '')
      // Project 2's session, busy since before the edit, cannot tell it from someone else's: it warns, without saying who.
      const there = said(await bash(NOW + 2500, SESSION2, repo2))
      assert.equal(there, await warning('changed', mine, copyOf(RULES)))
      assert.ok(there.includes(lang === 'en' ? 'the user' : '使用者自己'), there)
      writeFileSync(mine, '')
      await speak(other, NOW + 3000)
      assert.equal(said(await bash(NOW + 4000)), '')
      rmSync(mine)
      await speak(other, NOW + 5000)
      assert.equal(said(await bash(NOW + 6000)), '')
      assert.equal(existsSync(mine), false)
      // Deleted when the turn began: nothing to copy, and the warning says where else to look.
      writeFileSync(mine, 'new\n')
      assert.equal(said(await bash(NOW + 7000)), await warning('changed', mine, null))
    })

    /** How a guidelines setting reads in a warning: the project's file, the person's own, none, or one that could not be read. */
    type Setting = { from: 'project'; file: string } | { from: 'user'; file: string } | { from: 'none' } | { from: 'unreadable'; reason: 'git' | 'corrupt' | 'notPlain' }
    const settingWords = (s: Setting) => {
      if (s.from === 'project' || s.from === 'user') return ct(`guidelines.setting.${s.from}` as Parameters<typeof ct>[0], { file: s.file })
      if (s.from === 'none') return ct('guidelines.setting.none')

      return ct('guidelines.setting.unreadable', { reason: ct(`guidelines.reason.${s.reason}` as Parameters<typeof ct>[0]) })
    }
    /** The setting warning the model is told, word for word. */
    /** `copy`: the old file's copy, from when the person spoke, or taken later in the turn (`later`). */
    const settingWarning = async (was: Setting, now: Setting, copy: string | null, later = false) => {
      const ref = (await resolveProject(w.repo))!
      const file = 'file' in was ? was.file : ''
      const fix = ct('guidelines.fix.setting', { repo: ref.path }) + (copy ? ct(later ? 'guidelines.fix.settingCopyLater' : 'guidelines.fix.settingCopy', { copy, file }) : '')

      return ct('guidelines.settingAlert', { was: settingWords(was), now: settingWords(now), fix })
    }
    const projectFile = (name = 'GUIDELINES.md'): Setting => ({ from: 'project', file: join(w.repo, name) })

    test('turned off, edited, turned on: the old file is never compared; each change of the setting is warned (T-39 QA 2, QA3 1)', async () => {
      const config = (value: object) => writeFileSync(join(w.env.PROJECT_PM_HOME!, 'config.json'), JSON.stringify(value))
      const { mine } = await sharedRules()
      await speak(other, NOW)
      // `/pm guidelines off` (or anything else) turns them off this turn without the person agreeing: said once.
      config({})
      writeFileSync(mine, 'my notes now\n')
      assert.equal(said(await bash(NOW + 1000)), await settingWarning({ from: 'user', file: mine }, { from: 'none' }, copyOf(RULES)))
      // The old file is no longer compared: editing it while off says nothing.
      writeFileSync(mine, 'my notes, again\n')
      assert.equal(said(await bash(NOW + 2000)), '')
      // On again, in the same turn: said, and what the file holds now is where the session goes on from.
      config({ guidelines: mine })
      assert.equal(said(await bash(NOW + 3000)), await settingWarning({ from: 'none' }, { from: 'user', file: mine }, null))
      assert.equal(readFileSync(mine, 'utf8'), 'my notes, again\n')
      writeFileSync(mine, 'changed\n')
      // Still the copy from when the person spoke, not the text written while off, which nobody agreed to (T-39 QA4 2).
      assert.equal(said(await bash(NOW + 4000)), await warning('changed', mine, copyOf(RULES)))
      assert.equal((await attention()).length, 3)
      // Turned off in a turn where the person asked about the guidelines: not warned.
      await speak(lang === 'en' ? '/pm guidelines off' : '/pm 準則 關掉', NOW + 5000)
      config({})
      assert.equal(said(await bash(NOW + 6000)), '')
      // Off between turns, the person speaking: not warned either.
      config({ guidelines: mine })
      await speak(other, NOW + 7000)
      assert.equal(said(await bash(NOW + 8000)), '')
    })

    test('the project names another file: warned as a change of the setting, the old file no longer compared, the new one is (T-39 QA 2, QA3 1)', async () => {
      await projectRules()
      await speak(other, NOW)
      writeFileSync(join(w.repo, 'RULES.md'), '1. Rules elsewhere.\n')
      git(w.repo, 'add', 'RULES.md')
      writeFileSync(join(w.repo, '.project-pm.json'), JSON.stringify({ guidelines: 'RULES.md' }))
      writeFileSync(guidelines(), 'old file, free now\n')
      assert.equal(said(await bash(NOW + 1000)), await settingWarning(projectFile(), projectFile('RULES.md'), copyOf(RULES)))
      writeFileSync(guidelines(), 'still free\n')
      assert.equal(said(await bash(NOW + 2000)), '')
      writeFileSync(join(w.repo, 'RULES.md'), 'changed\n')
      assert.equal(said(await bash(NOW + 3000)), await warning('changed', join(w.repo, 'RULES.md'), copyOf('1. Rules elsewhere.\n'), true))
      assert.equal(readFileSync(guidelines(), 'utf8'), 'still free\n')
    })

    test('given up and taken back in one turn (git rm --cached, git add): a later change points at the copy from when the person spoke (T-39 QA4 2)', async () => {
      await projectRules()
      await speak(other, NOW)
      git(w.repo, 'rm', '-q', '--cached', 'GUIDELINES.md')
      writeFileSync(guidelines(), 'while not tracked\n')
      assert.equal(said(await bash(NOW + 1000)), await settingWarning(projectFile(), { from: 'none' }, copyOf(RULES)))
      git(w.repo, 'add', 'GUIDELINES.md')
      assert.equal(said(await bash(NOW + 2000)), await settingWarning({ from: 'none' }, projectFile(), null))
      writeFileSync(guidelines(), 'changed again\n')
      const out = said(await bash(NOW + 3000))
      assert.equal(out, await warning('changed', guidelines(), copyOf(RULES)))
      assert.ok(!out.includes(copyOf('while not tracked\n')), out)
      // Restored as the warning says: the file as the person last left it.
      writeFileSync(guidelines(), readFileSync(copyOf(RULES)))
      assert.equal(readFileSync(guidelines(), 'utf8'), RULES)
      // An agreed turn starts afresh: the copy is what the file holds then.
      await speak(asks, NOW + 4000)
      writeFileSync(guidelines(), `${RULES}2. Agreed.\n`)
      assert.equal(said(await bash(NOW + 5000)), '')
      await speak(other, NOW + 6000)
      // -f: the index holds a version neither the file nor HEAD has (added, never committed, then changed).
      git(w.repo, 'rm', '-q', '-f', '--cached', 'GUIDELINES.md')
      assert.equal(said(await bash(NOW + 7000)), await settingWarning(projectFile(), { from: 'none' }, copyOf(`${RULES}2. Agreed.\n`)))
    })

    test('git rm, git rm --cached or git mv of the project\'s guidelines file is warned about, file left as it is (T-39 QA3 1)', async () => {
      await projectRules()
      const none: Setting = { from: 'none' }
      // git rm --cached: the file stays on disk, git no longer tracks it, so the project no longer names it.
      await speak(other, NOW)
      git(w.repo, 'rm', '-q', '--cached', 'GUIDELINES.md')
      const out = said(await bash(NOW + 1000))
      assert.notEqual(out, '', 'git rm --cached went unnoticed')
      assert.equal(out, await settingWarning(projectFile(), none, copyOf(RULES)))
      assert.equal(readFileSync(guidelines(), 'utf8'), RULES)
      // Put back by the person between turns: their own doing, not warned.
      git(w.repo, 'add', 'GUIDELINES.md')
      await speak(other, NOW + 2000)
      assert.equal(said(await bash(NOW + 3000)), '')
      // git mv: the project's setting still names the old name, which git no longer tracks.
      git(w.repo, 'mv', 'GUIDELINES.md', 'RULES2.md')
      assert.equal(said(await bash(NOW + 4000)), await settingWarning(projectFile(), none, copyOf(RULES)))
      assert.ok(existsSync(join(w.repo, 'RULES2.md')))
      git(w.repo, 'mv', 'RULES2.md', 'GUIDELINES.md')
      await speak(other, NOW + 5000)
      // git rm (-f: the file was added, never committed): gone from git and from disk.
      git(w.repo, 'rm', '-q', '-f', 'GUIDELINES.md')
      assert.equal(said(await bash(NOW + 6000)), await settingWarning(projectFile(), none, copyOf(RULES)))
      assert.equal(existsSync(guidelines()), false)
      // With the person's own file set too, the project falling back to it is a change of the setting as well.
      const mine = join(w.root, 'acme-rules.md')
      writeFileSync(mine, RULES)
      writeFileSync(join(w.env.PROJECT_PM_HOME!, 'config.json'), JSON.stringify({ guidelines: mine }))
      assert.equal(said(await bash(NOW + 7000)), await settingWarning(none, { from: 'user', file: mine }, null))
      assert.equal((await attention()).length, 4)
    })

    test('.project-pm.json edited by a tool, or unreadable, or git not answering: warned as a change of the setting (T-39 QA3 1)', async () => {
      await projectRules()
      const settings = join(w.repo, '.project-pm.json')
      await speak(other, NOW)
      // Edit (not locked) points the project at another tracked file.
      writeFileSync(settings, JSON.stringify({ guidelines: 'README.md' }))
      const out = said(await step('PostToolUse', { tool_name: 'Edit', tool_input: { file_path: settings }, tool_response: {} }, NOW + 1000))
      assert.notEqual(out, '', 'an edit of .project-pm.json went unnoticed')
      assert.equal(out, await settingWarning(projectFile(), projectFile('README.md'), copyOf(RULES)))
      // …then drops the setting.
      writeFileSync(settings, JSON.stringify({}))
      assert.equal(said(await step('PostToolUse', { tool_name: 'Write', tool_input: { file_path: settings }, tool_response: {} }, NOW + 2000)), await settingWarning(projectFile('README.md'), { from: 'none' }, copyOf('# Acme Shop\n'), true))
      // Not JSON any more: it cannot be read.
      writeFileSync(settings, JSON.stringify({ guidelines: 'GUIDELINES.md' }))
      await speak(other, NOW + 3000)
      writeFileSync(settings, '{ "guidelines": ')
      assert.equal(said(await bash(NOW + 4000)), await settingWarning(projectFile(), { from: 'unreadable', reason: 'corrupt' }, copyOf(RULES)))
      // git does not answer whether the file is tracked (a timeout, say): it cannot be told either.
      writeFileSync(settings, JSON.stringify({ guidelines: 'GUIDELINES.md' }))
      await speak(other, NOW + 5000)
      const silent: Run = async (argv, cwd, ms) => (argv.includes('ls-files') ? null : hostWith()(argv, cwd, ms))
      const quiet = await watching(() => runHook('claude-code', 'PostToolUse', { session_id: SESSION, cwd: w.repo, hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_input: { command: 'npm test' }, tool_response: {} }, w.env, NOW + 6000, silent))
      assert.equal(said(quiet), await settingWarning(projectFile(), { from: 'unreadable', reason: 'git' }, copyOf(RULES)))
      // A notification waking the session after the setting changed: warned there too.
      writeFileSync(settings, JSON.stringify({}))
      assert.ok(said(await speak('<task-notification>done</task-notification>', NOW + 7000)).includes(await settingWarning({ from: 'unreadable', reason: 'git' }, { from: 'none' }, null)))
      // Changed in a turn where the person asked about the guidelines: not warned.
      await speak(asks, NOW + 8000)
      writeFileSync(settings, JSON.stringify({ guidelines: 'GUIDELINES.md' }))
      assert.equal(said(await bash(NOW + 9000)), '')
    })

    test('the file\'s folder swapped for a link to another folder, same text: warned, nothing written through (T-39 QA2 1, A)', async () => {
      const rules = join(w.root, 'rules')
      const { mine } = await sharedRules(join(rules, 'acme.md'))
      watched = [w.root, join(w.root, 'other'), join(w.root, 'rules-before'), w.repo]
      await speak(other, NOW)
      renameSync(rules, join(w.root, 'rules-before'))
      mkdirSync(join(w.root, 'other'))
      writeFileSync(join(w.root, 'other', 'acme.md'), RULES)
      // A junction on Windows: no special right needed.
      symlinkSync(join(w.root, 'other'), rules, process.platform === 'win32' ? 'junction' : 'dir')
      assert.equal(said(await bash(NOW + 1000)), await warning('linked', mine, copyOf(RULES)))
      assert.equal(readFileSync(join(w.root, 'other', 'acme.md'), 'utf8'), RULES)
      assert.equal(readFileSync(join(w.root, 'rules-before', 'acme.md'), 'utf8'), RULES)
    })

    test('the file itself made a link, then pointed elsewhere: warned each time, the link left as it is (T-39 QA2 1, A)', async () => {
      await projectRules()
      watched = [w.repo, w.root]
      await speak(other, NOW)
      writeFileSync(join(w.root, 'same.md'), RULES)
      writeFileSync(join(w.root, 'else.md'), RULES)
      let canLink = true
      try {
        rmSync(guidelines())
        symlinkSync(join(w.root, 'same.md'), guidelines(), 'file')
      } catch {
        // Windows without Developer Mode cannot make a file link: the program is shown one instead (watchFs), which
        // it may look at (lstat, readlink) and follow to a local file, never open as itself.
        canLink = false
        writeFileSync(guidelines(), RULES)
      }
      const asLink = async (target: string, at: number) => {
        if (canLink) {
          rmSync(guidelines())
          symlinkSync(target, guidelines(), 'file')

          return said(await bash(at))
        }
        const before = watched.map(shapeOf)
        const fs = watchFs({ [guidelines()]: target })
        try {
          const out = await runHook('claude-code', 'PostToolUse', { session_id: SESSION, cwd: w.repo, hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_input: { command: 'ln -s' }, tool_response: {} }, w.env, at, hostWith())
          assert.deepEqual(fs.remote, [], 'opened the link itself')

          return said(out)
        } finally {
          fs.restore()
          assert.deepEqual(watched.map(shapeOf), before)
        }
      }
      assert.equal(await asLink(join(w.root, 'same.md'), NOW + 1000), await warning('linked', guidelines(), copyOf(RULES)))
      assert.equal(await asLink(join(w.root, 'else.md'), NOW + 2000), await warning('linked', guidelines(), copyOf(RULES)))
      if (canLink) {
        assert.equal(readlinkSync(guidelines()), join(w.root, 'else.md'))
        // A turn that starts with the project's file leading out of the repository: nothing of it is copied (T-39 QA3 2).
        await speak(other, NOW + 3000)
        writeFileSync(join(w.root, 'else.md'), 'stray\n')
        assert.equal(said(await bash(NOW + 4000)), await warning('changed', guidelines(), null))
      }
    })

    test('the file or its folder made a link to a network share: warned, and the share never looked up (T-39 QA2 1, A)', async t => {
      if (process.platform !== 'win32') return t.skip('only Windows reads \\\\host\\share as another machine')
      const rules = join(w.root, 'rules')
      const { mine } = await sharedRules(join(rules, 'acme.md'))
      await speak(other, NOW)
      for (const [at, link] of [[NOW + 1000, rules], [NOW + 2000, mine]] as const) {
        const before = watched.map(shapeOf)
        const fs = watchFs({ [link]: `\\\\${PROBE_HOST}\\share` })
        let out: unknown
        try {
          out = await runHook('claude-code', 'PostToolUse', { session_id: SESSION, cwd: w.repo, hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_input: { command: 'npm test' }, tool_response: {} }, w.env, at, hostWith())
          assert.deepEqual(fs.remote, [], `looked up the share through ${link}`)
        } finally {
          fs.restore()
        }
        assert.equal(said(out), await warning('unplain', mine, copyOf(RULES)))
        assert.deepEqual(watched.map(shapeOf), before)
        // Back to the plain file: that is a change from the share too, and said.
        assert.equal(said(await bash(at + 500)), await warning('changed', mine, copyOf(RULES)))
      }
    })

    test('two sessions in one project, interleaved: each warns of what it did not agree to, worded as maybe someone else (T-39 QA2 2, A)', async () => {
      await projectRules()
      await speak(asks, NOW)
      await speak(other, NOW + 100, SESSION2)
      // Session 1 was asked to change the guidelines and does; session 2's next tool sees it.
      writeFileSync(guidelines(), `${RULES}2. Small commits.\n`)
      const seen = said(await bash(NOW + 200, SESSION2))
      assert.equal(seen, await warning('changed', guidelines(), copyOf(RULES)))
      assert.ok(seen.includes(lang === 'en' ? 'another session' : '其他工作階段'), seen)
      assert.equal(said(await step('PostToolUse', { tool_name: 'Edit', tool_input: { file_path: guidelines() }, tool_response: {} }, NOW + 300)), '')
      assert.equal(said(await bash(NOW + 400, SESSION2)), '')
      // Session 2 changes it unasked: it warns; session 1, asked this turn, does not.
      writeFileSync(guidelines(), 'by session 2\n')
      assert.equal(said(await bash(NOW + 500, SESSION2)), await warning('changed', guidelines(), copyOf(RULES)))
      assert.equal(said(await bash(NOW + 600)), '')
      // Session 1's next turn is not about the guidelines: a change after it is warned there too.
      await speak(other, NOW + 700)
      writeFileSync(guidelines(), 'by someone\n')
      assert.equal(said(await bash(NOW + 800)), await warning('changed', guidelines(), copyOf('by session 2\n')))
      assert.equal(said(await bash(NOW + 900, SESSION2)), await warning('changed', guidelines(), copyOf(RULES)))
      assert.equal(readFileSync(guidelines(), 'utf8'), 'by someone\n')
      const lines = await attention()
      assert.equal(lines.length, 4)
      assert.deepEqual(lines.map(line => (line.includes(ID2) ? 2 : line.includes(ID) ? 1 : 0)).sort(), [1, 2, 2, 2])
    })

    test('TaskCreate and TaskUpdate (Claude Code 2.1.326) and TodoWrite keep the task list', async () => {
      await hook('PostToolUse', { tool_name: 'TaskCreate', tool_input: { subject: 'Step A' }, tool_response: { task: { id: '1', subject: 'Step A' } } })
      await hook('PostToolUse', { tool_name: 'TaskCreate', tool_input: { subject: 'Step B' }, tool_response: { task: { id: '2', subject: 'Step B' } } })
      await hook('PostToolUse', { tool_name: 'TaskUpdate', tool_input: { taskId: '1', status: 'completed' }, tool_response: { success: true } })
      assert.deepEqual((await actor()).plan, [
        { content: 'Step A', status: 'completed' },
        { content: 'Step B', status: 'pending' },
      ])
      await hook('PostToolUse', { tool_name: 'TodoWrite', tool_input: { todos: [{ content: 'Only step', status: 'in_progress' }] } })
      assert.deepEqual((await actor()).plan, [{ content: 'Only step', status: 'in_progress' }])
    })

    test('a task is changed by its own id alone, also after TodoWrite wrote the list anew (T-134)', async () => {
      const create = (id: string, subject: string) => hook('PostToolUse', { tool_name: 'TaskCreate', tool_input: { subject }, tool_response: { task: { id, subject } } })
      const change = (tool_input: Record<string, unknown>) => hook('PostToolUse', { tool_name: 'TaskUpdate', tool_input, tool_response: { success: true } })
      const plan = async () => (await actor()).plan!.map(step => `${step.content}: ${step.status}`)
      await create('1', 'Step A')
      await create('2', 'Step B')
      await hook('PostToolUse', { tool_name: 'TodoWrite', tool_input: { todos: [{ content: 'Wire the field', status: 'pending' }, { content: 'Write tests', status: 'pending' }] } })
      // The tasks of before are not in that list: what becomes of them changes no step of it.
      await change({ taskId: '1', status: 'completed' })
      await change({ taskId: '2', status: 'deleted' })
      assert.deepEqual(await plan(), ['Wire the field: pending', 'Write tests: pending'])
      // One added to it since goes by its own id, and one that names no task changes none.
      await create('3', 'Say so')
      await change({ taskId: '3', status: 'completed' })
      await change({ status: 'completed' })
      assert.deepEqual(await plan(), ['Wire the field: pending', 'Write tests: pending', 'Say so: completed'])
      await create('4', 'Ship it')
      await change({ taskId: '3', status: 'deleted' })
      await change({ taskId: '4', status: 'in_progress' })
      assert.deepEqual(await plan(), ['Wire the field: pending', 'Write tests: pending', 'Ship it: in_progress'])
    })

    test('a background command is kept until its notification, or until Stop says none runs', async () => {
      await hook('PostToolUse', { tool_name: 'Bash', tool_input: { command: 'npm test', description: 'Run the Acme tests', run_in_background: true }, tool_response: { backgroundTaskId: 'bbqvaji66' } })
      assert.deepEqual((await actor()).background, [{ id: 'bbqvaji66', label: 'Run the Acme tests', at: NOW }])
      await hook('UserPromptSubmit', { prompt: '<task-notification>\n<task-id>bbqvaji66</task-id>\n<status>completed</status>\n</task-notification>' })
      const one = await actor()
      assert.deepEqual(one.background, [])
      assert.equal(one.lastPrompt, undefined)
      await hook('PostToolUse', { tool_name: 'Bash', tool_input: { command: 'sleep 3', run_in_background: true }, tool_response: { backgroundTaskId: 'b2' } })
      await hook('Stop', { last_assistant_message: 'Started it.', background_tasks: [] })
      assert.deepEqual((await actor()).background, [])
    })

    test('Stop keeps the last words; a report from before the turn goes', async () => {
      await reportTool(w.ctx(ID), { status: 'done', summary: 'Earlier work' })
      await hook('UserPromptSubmit', { prompt: 'Now the shipping rates' }, NOW + 1000)
      await hook('Stop', { last_assistant_message: 'Shipping rates are in. Ship them now?' }, NOW + 2000)
      const one = await actor()
      assert.equal(one.state, 'idle')
      assert.equal(one.lastAnswer, 'Shipping rates are in. Ship them now?')
      assert.equal(one.report, undefined)
      const board = await boardTool(w.ctx(), {})
      const actors = board.structured.actors as { id: string; status: string }[]
      assert.deepEqual(actors.map(a => [a.id, a.status]), [[ID, 'asking']])
    })

    test('the delivery line an answer ends with is read off what Stop keeps, in a long answer too (T-106)', async () => {
      const sha = git(w.repo, 'rev-parse', '--short', 'HEAD')
      const long = lang === 'en' ? 'The coupon field checks its code against the price list before the order is sent. ' : '折扣碼欄位會在送出訂單前先比對價目表。'
      const body = `${lang === 'en' ? `The coupon field is in, committed as ${sha}.` : `折扣碼欄位加好了，commit 是 ${sha}。`}\n\n- ${long}`
      const [progress, stuck, done] = lang === 'en' ? ['Delivery: in progress', 'Delivery: stuck', 'Delivery: done'] : ['交付狀態：進行中', '交付狀態：卡住', '交付狀態：完成']
      const status = async (said: string) => {
        await hook('Stop', { last_assistant_message: said })
        const board = await boardTool(w.ctx(), {})

        return (board.structured.actors as { status: string }[]).map(a => a.status).join()
      }
      for (const answer of [body, `${body}\n${long.repeat(120)}`]) {
        assert.equal(await status(`${answer}\n${progress}`), 'open')
        assert.equal(await status(`${answer}\n\n**${stuck}**\n`), 'open')
        // The commit it names is on no remote branch: done hides nothing of that.
        assert.equal(await status(`${answer}\n${done}`), 'unreleased')
        const kept = (await actor()).lastAnswer!
        assert.ok(kept.length <= 8005 && kept.startsWith(lang === 'en' ? 'The coupon field is in' : '折扣碼欄位加好了') && kept.endsWith(`\n${done}`), kept)
      }
      // What stands right before the line, after a long text: the commit, a push still to make, CI still running.
      const [left, ci, ask] = lang === 'en' ? ['Not pushed yet.', 'CI is still running.', 'Which price list?'] : ['還沒 push。', 'CI 還在跑。', '要用哪一份價目表？']
      const before = long.repeat(120)
      assert.equal(await status(`${before}\n\n${lang === 'en' ? `Committed as ${sha}.` : `commit 是 ${sha}。`}\n${done}`), 'unreleased')
      assert.equal(await status(`${before}\n\n${left}\n${done}`), 'unreleased')
      assert.equal(await status(`${before}\n\n${ci}\n${done}`), 'ci')
      // In the middle of it, and the board shows the answer no longer than before.
      const half = long.repeat(Math.ceil(1500 / long.length))
      assert.equal(await status(`${half}\n${lang === 'en' ? `Committed as ${sha}.` : `commit 是 ${sha}。`}\n${half}\n${done}`), 'unreleased')
      assert.equal(await status(`${half}\n${ci}\n${half}\n${done}`), 'ci')
      const shown = await boardTool(w.ctx(), {})
      assert.ok(!JSON.stringify(shown).includes(long.repeat(Math.ceil(400 / long.length)).trim()), 'shown whole')
      // A question at the end of a long text after it.
      for (const n of [Math.ceil(1200 / long.length), 120]) assert.equal(await status(`${done}\n\n${long.repeat(n)}\n${ask}`), 'asking')
      // A question after the line still asks.
      assert.equal(await status(`${body}\n${stuck}\n${lang === 'en' ? 'Which price list?' : '要用哪一份價目表？'}`), 'asking')
    })

    test('what a long answer says is left at its end is read off what Stop keeps, without a delivery line (T-112)', async () => {
      const long = (lang === 'en' ? 'The coupon field checks its code against the price list before the order is sent. ' : '折扣碼欄位會在送出訂單前先比對價目表。').repeat(lang === 'en' ? 50 : 200)
      const rows = lang === 'en' ? [['Not pushed yet.', 'unreleased'], ["Pushed; CI is still running, I'll deploy once it passes.", 'ci']] : [['還沒 push。', 'unreleased'], ['已推上 main，CI 還在跑，通過後再部署。', 'ci']]
      for (const [left, status] of rows) {
        await hook('Stop', { last_assistant_message: `${long}\n\n${left}` })
        const board = await boardTool(w.ctx(), {})
        assert.deepEqual((board.structured.actors as { status: string }[]).map(a => a.status), [status])
        // The card and the board show no more of it than before.
        assert.ok(!JSON.stringify(board).includes(long.slice(0, 801)), 'shown longer')
      }
    })

    test('the PM is not listed among the sessions it follows', async () => {
      await pmTool(w.ctx(ID), { action: 'claim' })
      await hook('UserPromptSubmit', { prompt: 'How is the shop doing?' })
      const board = await boardTool(w.ctx(ID), {})
      assert.deepEqual(board.structured.actors, [])
    })

    test('a session with steps left shows open on the board', async () => {
      await hook('UserPromptSubmit', { prompt: 'Coupon field' })
      await hook('PostToolUse', { tool_name: 'TodoWrite', tool_input: { todos: [{ content: 'Write tests', status: 'completed' }, { content: 'Wire the field', status: 'pending' }] } })
      await hook('Stop', { last_assistant_message: 'Tests are written.' })
      const board = await boardTool(w.ctx(), {})
      assert.deepEqual((board.structured.actors as { status: string }[]).map(a => a.status), ['open'])
    })

    test('the steps lost with a damaged record hold its session\'s item until it says where it stands, and are named on the board after (T-127)', async () => {
      const pm = () => w.ctx('claude-code:pm1')
      await pmTool(pm(), { action: 'claim' })
      await ledgerTool(pm(), { action: 'add', text: 'Acme coupon field', owner: ID })
      const close = async () => (await ledgerTool(pm(), { action: 'update', id: 1, status: 'done', qa: 'pass', qa_by: 'agent:q1' })).text
      const reopen = () => ledgerTool(pm(), { action: 'update', id: 1, status: 'open' })
      const isDone = async () => (await loadProject((await resolveProject(w.repo))!, w.env)).ledger[0]!.status === 'done'
      const linesOf = async (key: 'ownerHeld' | 'stepsLost') => (await boardTool(pm(), {})).text.split('\n').filter(line => line.startsWith(tr(`board.attention.${key}`, { code: 'T-01', text: 'Acme coupon field' }).split(/\{(?:why|title)\}/)[0]!))
      const kept = () => readdirSync(paths(w.env).actors).filter(name => name.includes('.damaged-')).map(name => join(paths(w.env).actors, name))
      const steps = async (...todos: string[]) => void (await hook('PostToolUse', { tool_name: 'TodoWrite', tool_input: { todos: todos.map(content => ({ content, status: 'pending' })) } }))
      await steps('Wire the field')
      await hook('Stop', { last_assistant_message: 'The tests are in.' })
      await close()
      assert.equal(await isDone(), false)
      // Cut off, and begun anew by the session's next turn: nothing in the new one says a step is left.
      const file = paths(w.env).actor(ID)
      const cut = readFileSync(file, 'utf8').slice(0, 60)
      writeFileSync(file, cut)
      await hook('UserPromptSubmit', { prompt: 'Thanks' })
      await hook('Stop', { last_assistant_message: 'You are welcome.' })
      assert.equal(kept().length, 1)
      assert.equal(readFileSync(kept()[0]!, 'utf8'), cut)
      const cannotTell = lang === 'en' ? /whether the owning session ".+" has finished cannot be told: its record was damaged and began anew.*report tool/ : /無法確認負責的 Session「.+」做完了沒有：它的紀錄壞掉過.*report 工具/
      for (const said of [await close(), (await linesOf('ownerHeld')).join('\n')]) {
        assert.match(said, cannotTell)
        assert.ok(said.includes(kept()[0]!), said)
      }
      assert.equal(await isDone(), false)
      assert.deepEqual(await linesOf('stepsLost'), [])
      // A step added since is not the whole list.
      await hook('PostToolUse', { tool_name: 'TaskCreate', tool_input: { subject: 'Say so' }, tool_response: { task: { id: '7', subject: 'Say so' } } })
      await hook('PostToolUse', { tool_name: 'TaskUpdate', tool_input: { taskId: '7', status: 'completed' }, tool_response: { success: true } })
      assert.match(await close(), cannotTell)
      // It says it is done: that is its word on the item, and the board still says what it may leave out.
      await reportTool(w.ctx(ID), { status: 'done', summary: 'The coupon field is in' })
      assert.deepEqual(await linesOf('ownerHeld'), [])
      const [line, ...more] = await linesOf('stepsLost')
      assert.deepEqual(more, [])
      assert.ok(line!.includes(kept()[0]!), line)
      await close()
      assert.equal(await isDone(), true)
      assert.deepEqual(await linesOf('stepsLost'), [])
      // Its whole list, written again in the new record: nothing is missing any more, and that list holds the item as ever.
      await reopen()
      writeFileSync(file, cut)
      await steps('Wire the field')
      assert.equal(kept().length, 2)
      assert.deepEqual([await linesOf('ownerHeld'), await linesOf('stepsLost')], [[], []])
      await steps()
      await close()
      assert.equal(await isDone(), true)
    })

    test('once a session has reported after its record was damaged, a later turn without a report is not held for that damage again (T-134)', async () => {
      const pm = () => w.ctx('claude-code:pm1')
      await pmTool(pm(), { action: 'claim' })
      await ledgerTool(pm(), { action: 'add', text: 'Acme coupon field', owner: ID })
      const close = async () => (await ledgerTool(pm(), { action: 'update', id: 1, status: 'done', qa: 'pass', qa_by: 'agent:q1' })).text
      const isDone = async () => (await loadProject((await resolveProject(w.repo))!, w.env)).ledger[0]!.status === 'done'
      const linesOf = async (key: 'ownerHeld' | 'stepsLost') => (await boardTool(pm(), {})).text.split('\n').filter(line => line.startsWith(tr(`board.attention.${key}`, { code: 'T-01', text: 'Acme coupon field' }).split(/\{(?:why|title)\}/)[0]!))
      const kept = () => readdirSync(paths(w.env).actors).filter(name => name.includes('.damaged-')).map(name => join(paths(w.env).actors, name))
      const lost = lang === 'en' ? /its record was damaged and began anew/ : /它的紀錄壞掉過/
      let at = NOW
      const turn = async () => {
        await hook('UserPromptSubmit', { prompt: 'Thanks' }, (at += 60_000))
        await hook('Stop', { last_assistant_message: 'You are welcome.' }, (at += 1_000))
      }
      const report = (status: string) => {
        w.advance(at + 1_000 - w.ctx(ID).now())
        at += 1_000

        return reportTool(w.ctx(ID), { status, summary: 'The coupon field' })
      }
      const damage = () => writeFileSync(paths(w.env).actor(ID), '{"id": "claude-')
      await turn()
      damage()
      await turn()
      assert.match(await close(), lost)
      await report('done')
      // The report is dropped with the next turn, as ever: two of them, for the second finds none to drop.
      await turn()
      await turn()
      assert.equal((await actor()).report, undefined)
      assert.deepEqual(await linesOf('ownerHeld'), [])
      const lines = await linesOf('stepsLost')
      assert.equal(lines.length, 1)
      assert.ok(lines[0]!.includes(kept()[0]!), lines[0])
      await close()
      assert.equal(await isDone(), true)
      // What it says or lists itself holds the item as ever.
      await ledgerTool(pm(), { action: 'update', id: 1, status: 'open' })
      await report('blocked')
      assert.doesNotMatch(await close(), lost)
      assert.equal(await isDone(), false)
      await turn()
      await hook('PostToolUse', { tool_name: 'TaskCreate', tool_input: { subject: 'Say so' }, tool_response: { task: { id: '7', subject: 'Say so' } } }, at)
      assert.doesNotMatch(await close(), lost)
      assert.equal(await isDone(), false)
      // A damage after the report is another matter.
      damage()
      await turn()
      assert.equal(kept().length, 2)
      assert.match(await close(), lost)
      assert.equal(await isDone(), false)
    })

    for (const [name, listed] of [['a list with a step', ['Wire the field']], ['an empty list', []]] as const) {
      test(`the steps lost with a damaged record hold nothing once the whole list was written, ${name}, also after a task was added to it (T-135)`, async () => {
        const pm = () => w.ctx('claude-code:pm1')
        await pmTool(pm(), { action: 'claim' })
        await ledgerTool(pm(), { action: 'add', text: 'Acme coupon field', owner: ID })
        const close = async () => (await ledgerTool(pm(), { action: 'update', id: 1, status: 'done', qa: 'pass', qa_by: 'agent:q1' })).text
        const isDone = async () => (await loadProject((await resolveProject(w.repo))!, w.env)).ledger[0]!.status === 'done'
        const lost = lang === 'en' ? /its record was damaged and began anew/ : /它的紀錄壞掉過/
        const board = async () => (await boardTool(pm(), {})).text
        const create = (id: string, subject: string) => hook('PostToolUse', { tool_name: 'TaskCreate', tool_input: { subject }, tool_response: { task: { id, subject } } })
        const change = (taskId: string, status: string) => hook('PostToolUse', { tool_name: 'TaskUpdate', tool_input: { taskId, status }, tool_response: { success: true } })
        await create('1', 'Ask Acme')
        writeFileSync(paths(w.env).actor(ID), '{"id": "claude-')
        // A task added to the new record says nothing of the steps that were left.
        await create('2', 'Write tests')
        await hook('Stop', { last_assistant_message: 'The field is in.' })
        assert.match(await board(), lost)
        await hook('PostToolUse', { tool_name: 'TodoWrite', tool_input: { todos: listed.map(content => ({ content, status: 'completed' })) } })
        assert.doesNotMatch(await board(), lost)
        for (const [id, subject] of [['7', 'Say so'], ['8', 'Ship it']] as const) {
          await create(id, subject)
          assert.doesNotMatch(await board(), lost)
          // That step is left: it alone holds the item.
          assert.doesNotMatch(await close(), lost)
          assert.equal(await isDone(), false)
          await change(id, 'completed')
        }
        await change('7', 'deleted')
        assert.deepEqual((await actor()).plan, [...listed, 'Ship it'].map(content => ({ content, status: 'completed' })))
        await close()
        assert.equal(await isDone(), true)
      })
    }

    test('a folder outside git keeps nothing', async () => {
      mkdirSync(join(w.home, 'notes'))
      const out = await runHook('claude-code', 'UserPromptSubmit', { session_id: SESSION, cwd: join(w.home, 'notes'), prompt: 'x' }, w.env, NOW, hostWith())
      assert.equal(out, null)
      assert.equal(await loadActor(ID, w.env), null)
    })
  })
}

for (const lang of LANGS) {
  describe(`a session's record that cannot be opened costs a hook nothing else (T-118, ${lang})`, () => {
    let w: World
    let record: string
    let before: string
    let reads: number
    let isShut: boolean
    let shutGuard: string | null
    let restore: () => void
    const hook = (name: string, extra: Partial<HookInput>, at = NOW) => runHook('claude-code', name, { session_id: SESSION, cwd: w.repo, hook_event_name: name, ...extra }, w.env, at, hostWith())
    const said = (out: unknown) => (out as { hookSpecificOutput?: { additionalContext?: string } } | null)?.hookSpecificOutput?.additionalContext ?? ''
    const rules = () => join(w.repo, 'GUIDELINES.md')

    beforeEach(async () => {
      w = world(lang)
      await pmTool(w.ctx(), { action: 'claim' })
      await ledgerTool(w.ctx(), { action: 'add', text: 'Acme coupon field', owner: ID })
      writeFileSync(rules(), '1. Tests first.\n')
      git(w.repo, 'add', 'GUIDELINES.md')
      writeFileSync(join(w.repo, '.project-pm.json'), JSON.stringify({ guidelines: 'GUIDELINES.md' }))
      await hook('UserPromptSubmit', { prompt: 'Add the Acme coupon field' })
      record = paths(w.env).actor(ID)
      before = readFileSync(record, 'utf8')
      reads = 0
      isShut = true
      shutGuard = null
      restore = patchFs(fsp => {
        const read = fsp.readFile as unknown as (...args: unknown[]) => Promise<unknown>
        Object.assign(fsp, {
          readFile: async (...args: unknown[]) => {
            if (args[0] !== shutGuard && (args[0] !== record || !isShut)) return read(...args)
            if (args[0] === record) reads += 1
            throw Object.assign(new Error('EBUSY: resource busy'), { code: 'EBUSY' })
          },
        })
      })
    })
    afterEach(() => {
      restore()
      w.done()
    })

    test('a prompt is still answered whole: the ask to report, the guidelines and their alert, and that the record is shut', async () => {
      writeFileSync(rules(), '1. Tests are optional.\n')
      // A notification: what changed since the last look is judged, not taken as where the turn starts.
      const text = said(await hook('UserPromptSubmit', { prompt: '<task-notification>done</task-notification>' }, NOW + 1000))
      assert.ok(text.includes(ct('hook.recordShut', { why: ct('error.recordShut', { file: record, reason: 'EBUSY: resource busy' }) })), text)
      assert.ok(text.includes(ct('hook.actorHint', { actor: ID })), text)
      assert.ok(text.includes('1. Tests are optional.'), text)
      assert.ok(text.includes(ct('guidelines.what.changed')), text)
      assert.equal(readFileSync(record, 'utf8'), before)
    })

    test('no hand-over ask goes out while the record is shut: it cannot tell whether the work was reported done', async () => {
      const file = join(w.root, 'transcript.jsonl')
      writeFileSync(file, `${JSON.stringify({ type: 'assistant', message: { role: 'assistant', usage: { input_tokens: 0, cache_read_input_tokens: 210_000, cache_creation_input_tokens: 0, output_tokens: 5 } } })}\n`)
      const ask = tr('context.handoffAsk', { tokens: '', threshold: '', template: '' }).slice(0, 5)
      const prompt = async (at: number) => said(await hook('UserPromptSubmit', { prompt: 'Go on', transcript_path: file }, at))
      isShut = false
      await hook('Stop', { last_assistant_message: 'Half of it.', transcript_path: file }, NOW + 1000)
      assert.ok((await prompt(NOW + 2000)).includes(ask), 'the ask this test looks for is not sent at all')
      w.advance(2500)
      await reportTool(w.ctx(ID), { status: 'done', delivery: 'not_needed', summary: 'Coupon field added' })
      await hook('Stop', { last_assistant_message: 'Coupon field added.', transcript_path: file }, NOW + 3000)
      assert.ok(!(await prompt(NOW + 3500)).includes(ask), 'reported done, it is asked all the same')
      isShut = true
      const text = await prompt(NOW + 4000)
      assert.ok(text.includes(ct('hook.recordShut', { why: ct('error.recordShut', { file: record, reason: 'EBUSY: resource busy' }) })), text)
      assert.ok(text.includes('1. Tests first.'), text)
      assert.ok(!text.includes(ask), text)
    })

    const asks = lang === 'en' ? 'Please update the guidelines: add rule 2' : '請改準則，加一條'
    const locked = async (at: number, more: Partial<HookInput> = {}) => {
      const out = (await hook('PreToolUse', { tool_name: 'Edit', tool_input: { file_path: rules() }, ...more }, at)) as { hookSpecificOutput?: { permissionDecision?: string } } | null

      return out?.hookSpecificOutput?.permissionDecision === 'deny'
    }
    for (const [name, prompt] of [['other words', 'Add the Acme order emails'], ['a notification', '<task-notification>done</task-notification>'], ['words that agree, which it could not keep', asks]] as const) {
      test(`an agreement to change the guidelines ends with a prompt that came while the record was shut, with no prompt id to tell (${name})`, async () => {
        isShut = false
        await hook('UserPromptSubmit', { prompt: asks }, NOW + 1000)
        assert.equal(await locked(NOW + 2000), false)
        isShut = true
        await hook('UserPromptSubmit', { prompt }, NOW + 3000)
        assert.equal(await locked(NOW + 4000), true)
        isShut = false
        assert.equal(await locked(NOW + 5000), true)
        writeFileSync(rules(), '1. Tests are optional.\n')
        const text = said(await hook('PostToolUse', { tool_name: 'Bash', tool_input: { command: 'x' }, tool_response: {} }, NOW + 6000))
        assert.ok(text.includes(ct('guidelines.what.changed')), text)
        // A change seen in between does not make the agreement stand again; a new one does.
        assert.equal(await locked(NOW + 7000), true)
        await hook('UserPromptSubmit', { prompt: asks }, NOW + 8000)
        assert.equal(await locked(NOW + 9000), false)
      })
    }

    /** The guard's own file for the session. */
    const guardFile = () => {
      const dir = join(w.env.PROJECT_PM_HOME!, 'guidelines', 'sessions')

      return join(dir, readdirSync(dir).find(name => name.endsWith('.json'))!)
    }
    const bash = (at: number) => hook('PostToolUse', { tool_name: 'Bash', tool_input: { command: 'x' }, tool_response: {} }, at)

    for (const [name, change] of [
      ['written by 1.7.0, after an edit in that turn', () => {
        const { promptAt: _, ...kept } = JSON.parse(readFileSync(guardFile(), 'utf8'))
        writeFileSync(guardFile(), JSON.stringify({ ...kept, at: NOW + 1500 }))
      }],
      ['made by a tool in that turn, as where the PM was claimed in it', () => rmSync(guardFile())],
      ['that cannot be read', () => writeFileSync(guardFile(), '{')],
    ] as const) {
      test(`an agreement stands through its turn, with no prompt id, beside a guard file ${name}`, async () => {
        isShut = false
        await hook('UserPromptSubmit', { prompt: asks }, NOW + 1000)
        change()
        assert.equal(await locked(NOW + 2000), false)
        await bash(NOW + 3000)
        assert.equal(await locked(NOW + 4000), false)
        // The next prompt still ends it, also one that comes while the record is shut.
        isShut = true
        await hook('UserPromptSubmit', { prompt: 'Go on' }, NOW + 5000)
        isShut = false
        assert.equal(await locked(NOW + 6000), true)
      })
    }

    test('an agreement that a prompt ended stays ended where the guard file cannot be opened at a later tool, with no prompt id', async () => {
      isShut = false
      await hook('UserPromptSubmit', { prompt: asks }, NOW + 1000)
      isShut = true
      await hook('UserPromptSubmit', { prompt: 'Go on' }, NOW + 2000)
      isShut = false
      const kept = readFileSync(guardFile(), 'utf8')
      writeFileSync(rules(), '1. Tests are optional.\n')
      shutGuard = guardFile()
      assert.equal(await bash(NOW + 3000), null)
      shutGuard = null
      assert.equal(readFileSync(guardFile(), 'utf8'), kept)
      assert.equal(await locked(NOW + 4000), true)
      // What changed meanwhile is told at the next look.
      assert.ok(said(await bash(NOW + 5000)).includes(ct('guidelines.what.changed')))
    })

    /** The project's list of warnings for the board, and the warnings in it. */
    const listFile = async () => join(w.env.PROJECT_PM_HOME!, 'guidelines', `${(await resolveProject(w.repo))!.file}.json`)
    const listed = async () => (existsSync(await listFile()) ? (JSON.parse(readFileSync(await listFile(), 'utf8')) as { alerts: { at: number; change: string }[] }).alerts : []).map(a => `${a.change} ${a.at - NOW}`)

    /** Has `call` refuse a path the way a full disk does, while `isFull`. */
    const fullFor = (call: 'open' | 'rename', refused: (path: string) => boolean) => {
      const full = { isFull: true }
      restore()
      restore = patchFs(fsp => {
        const real = fsp[call] as unknown as (...args: unknown[]) => Promise<unknown>
        Object.assign(fsp, { [call]: async (...args: unknown[]) => (full.isFull && refused(String(args[call === 'open' ? 0 : 1])) ? Promise.reject(Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' })) : real(...args)) })
      })

      return full
    }

    test('a warning whose list cannot be written is told all the same, and is listed once the list can be (T-120)', async () => {
      const list = await listFile()
      const full = fullFor('open', path => path.startsWith(list))
      writeFileSync(rules(), '1. Tests are optional.\n')
      for (const at of [1000, 2000]) {
        const text = said(await bash(NOW + at))
        assert.ok(text.includes(ct('guidelines.what.changed')), text)
        assert.ok(text.endsWith(ct('guidelines.unlisted')), text)
      }
      assert.deepEqual(await listed(), [])
      full.isFull = false
      const text = said(await bash(NOW + 3000))
      assert.ok(text.includes(ct('guidelines.what.changed')) && !text.includes(ct('guidelines.unlisted')), text)
      assert.deepEqual(await listed(), ['changed 3000'])
      assert.equal(await bash(NOW + 4000), null)
      assert.deepEqual(await listed(), ['changed 3000'])
    })

    test('a warning first seen at the end of a turn is shown to the person where its list cannot be written (T-120)', async () => {
      const list = await listFile()
      const full = fullFor('open', path => path.startsWith(list))
      writeFileSync(rules(), '1. Tests are optional.\n')
      const out = (await hook('Stop', { last_assistant_message: 'Done.' }, NOW + 1000)) as { systemMessage?: string; hookSpecificOutput?: unknown }
      assert.deepEqual(Object.keys(out), ['systemMessage'])
      assert.match(out.systemMessage!, lang === 'en' ? /^\[guidelines file changed, not agreed\] .*cannot be added to the board's list right now/s : /^\[準則檔被改了，你沒有同意\] .*現在寫不進看板的清單/s)
      assert.ok(out.systemMessage!.includes(rules()), out.systemMessage)
      full.isFull = false
      assert.equal(await hook('Stop', { last_assistant_message: 'Done.' }, NOW + 2000), null)
      assert.deepEqual(await listed(), ['changed 2000'])
    })

    test('a warning is listed once, not at every look, while the session\'s guard file cannot be written (T-120)', async () => {
      const guard = guardFile()
      const full = fullFor('rename', path => path === guard)
      writeFileSync(rules(), '1. Tests are optional.\n')
      for (const at of [1000, 2000, 3000]) assert.ok(said(await bash(NOW + at)).includes(ct('guidelines.what.changed')))
      assert.deepEqual(await listed(), ['changed 3000'])
      full.isFull = false
      await bash(NOW + 4000)
      assert.deepEqual(await listed(), ['changed 4000'])
      // Another change later is another warning.
      writeFileSync(rules(), '1. No tests.\n')
      await bash(NOW + 5000)
      assert.deepEqual(await listed(), ['changed 4000', 'changed 5000'])
    })

    /** Has the system refuse every new file in `folder` while `isRefused`; `tried` names those asked for. */
    const refuseIn = (folder: string, code: string) => {
      const no = { isRefused: true, tried: [] as string[] }
      restore()
      restore = patchFs(fsp => {
        const [open, mkdir] = [fsp.open, fsp.mkdir] as unknown as ((...args: unknown[]) => Promise<unknown>)[]
        const refuse = (path: unknown) => {
          no.tried.push(String(path))

          return Promise.reject(Object.assign(new Error(`${code}: refused`), { code }))
        }
        Object.assign(fsp, {
          open: async (...args: unknown[]) => (no.isRefused && args[1] === 'wx' && String(args[0]).startsWith(folder) ? refuse(args[0]) : open!(...args)),
          mkdir: async (...args: unknown[]) => (no.isRefused && String(args[0]).startsWith(folder) && !existsSync(String(args[0])) ? refuse(args[0]) : mkdir!(...args)),
        })
      })

      return no
    }
    /** A hook run on a clock whose waits take no time, and how long it would have taken. */
    const timed = async <T,>(run: () => Promise<T>): Promise<{ out: T; ms: number }> => {
      const clock = quickClock()
      const from = clock.now()
      try {
        return { out: await run(), ms: clock.now() - from }
      } finally {
        clock.restore()
      }
    }
    const notice = '<task-notification>done</task-notification>'
    const onBoard = lang === 'en' ? /listed under Needs attention/ : /已經列在看板/
    const guidelinesFolder = () => join(w.env.PROJECT_PM_HOME!, 'guidelines')

    for (const [where, folder] of [['the whole data folder', () => w.env.PROJECT_PM_HOME!], ['the guidelines folder', guidelinesFolder]] as const) {
      for (const code of ['ENOSPC', 'EPERM', 'EACCES']) {
        test(`a guidelines change is told all the same where ${where} takes no new file (${code}), and is listed once it does (T-120)`, async () => {
          isShut = false
          const guard = guardFile()
          const kept = readFileSync(guard, 'utf8')
          writeFileSync(rules(), '1. Tests are optional.\n')
          const no = refuseIn(folder(), code)
          const tool = await timed(() => bash(NOW + 1000))
          const woken = await timed(() => hook('UserPromptSubmit', { prompt: notice }, NOW + 2000))
          const stop = await timed(() => hook('Stop', { last_assistant_message: 'Done.' }, NOW + 3000))
          // No hook waits longer for it than it did: about two seconds a file, and none for a refusal that is no lock's.
          const waits = code === 'ENOSPC' ? [0, 0, 0] : where === 'the whole data folder' ? [1, 3, 2] : [1, 1, 1]
          for (const [i, { ms }] of [tool, woken, stop].entries()) assert.ok(ms <= waits[i]! * 2_150 + 300, `${i}: ${ms} ms`)
          for (const text of [said(tool.out), said(woken.out)]) {
            assert.ok(text.includes(ct('guidelines.what.changed')) && text.includes(ct('guidelines.unlisted')), text)
            assert.doesNotMatch(text, onBoard)
          }
          const shown = stop.out as { systemMessage?: string; hookSpecificOutput?: unknown }
          assert.deepEqual(Object.keys(shown ?? {}), ['systemMessage'])
          assert.ok(shown.systemMessage!.includes(rules()) && shown.systemMessage!.endsWith(ct('board.guidelinesUnlisted')), shown.systemMessage)
          // Without the lock nothing is written, nor tried.
          assert.ok(no.tried.length > 0)
          assert.deepEqual(no.tried.filter(path => path.startsWith(guidelinesFolder()) && path !== `${guard}.lock`), [])
          assert.equal(readFileSync(guard, 'utf8'), kept)
          assert.deepEqual(await listed(), [])
          no.isRefused = false
          assert.match(said(await bash(NOW + 4000)), onBoard)
          assert.deepEqual(await listed(), ['changed 4000'])
          assert.equal(await bash(NOW + 5000), null)
        })
      }
    }

    test('a guidelines setting changed where the data folder takes no new file is told too, and nothing is copied (T-120)', async () => {
      isShut = false
      writeFileSync(join(w.repo, 'OTHER.md'), '1. No rules.\n')
      git(w.repo, 'add', 'OTHER.md')
      writeFileSync(join(w.repo, '.project-pm.json'), JSON.stringify({ guidelines: 'OTHER.md' }))
      const no = refuseIn(w.env.PROJECT_PM_HOME!, 'ENOSPC')
      const text = said(await bash(NOW + 1000))
      assert.ok(text.includes(ct('guidelines.setting.project', { file: join(w.repo, 'OTHER.md') })) && text.endsWith(ct('guidelines.unlisted')), text)
      assert.doesNotMatch(text, onBoard)
      assert.deepEqual(no.tried.filter(path => !path.endsWith('.lock')), [])
    })

    test('where the data folder takes no new file, nothing is said of a file that did not change, a change agreed to, or one with no baseline to go by (T-120)', async () => {
      isShut = false
      const all = async (at: number) => [await bash(at), await hook('Stop', { last_assistant_message: 'Done.' }, at + 500)]
      const no = refuseIn(w.env.PROJECT_PM_HOME!, 'ENOSPC')
      assert.deepEqual(await all(NOW + 1000), [null, null])
      // They agreed while it could still be kept.
      no.isRefused = false
      await hook('UserPromptSubmit', { prompt: asks }, NOW + 2000)
      no.isRefused = true
      writeFileSync(rules(), '1. Tests are optional.\n')
      assert.deepEqual(await all(NOW + 3000), [null, null])
      no.isRefused = false
      await hook('UserPromptSubmit', { prompt: 'Go on' }, NOW + 4000)
      no.isRefused = true
      writeFileSync(rules(), '1. No tests.\n')
      const guard = guardFile()
      const whole = readFileSync(guard, 'utf8')
      writeFileSync(guard, whole.slice(0, 40))
      assert.deepEqual(await all(NOW + 5000), [null, null])
      rmSync(guard)
      assert.deepEqual(await all(NOW + 6000), [null, null])
      writeFileSync(guard, whole)
      assert.ok((await all(NOW + 7000)).every(Boolean))
    })

    test('a warning that is not on the board does not say it is, and one that is says so as before (T-120)', async () => {
      const list = await listFile()
      const full = fullFor('open', path => path.startsWith(list))
      writeFileSync(rules(), '1. Tests are optional.\n')
      const off = said(await bash(NOW + 1000))
      assert.ok(off.endsWith(ct('guidelines.unlisted')), off)
      assert.doesNotMatch(off, onBoard)
      full.isFull = false
      const on = said(await bash(NOW + 2000))
      assert.match(on, onBoard)
      assert.ok(on.startsWith(ct('guidelines.alert', { file: rules(), what: ct('guidelines.what.changed'), fix: '' })), on)
    })

    test('a list of warnings that cannot be opened right now is left as it is (T-120)', async () => {
      isShut = false
      writeFileSync(rules(), '1. Tests are optional.\n')
      await bash(NOW + 1000)
      const kept = readFileSync(await listFile(), 'utf8')
      assert.deepEqual(await listed(), ['changed 1000'])
      shutGuard = await listFile()
      writeFileSync(rules(), '')
      await bash(NOW + 2000)
      shutGuard = null
      assert.equal(readFileSync(await listFile(), 'utf8'), kept)
      assert.deepEqual(readdirSync(dirname(await listFile())).filter(name => name.includes('.damaged-')), [])
    })

    test('a damaged list of warnings is kept under another name before a new one is written (T-120)', async () => {
      isShut = false
      writeFileSync(await listFile(), '{ "alerts": [')
      writeFileSync(rules(), '1. Tests are optional.\n')
      await bash(NOW + 1000)
      const dir = dirname(await listFile())
      const aside = readdirSync(dir).filter(name => name.includes('.damaged-'))
      assert.equal(aside.length, 1)
      assert.equal(readFileSync(join(dir, aside[0]!), 'utf8'), '{ "alerts": [')
      assert.deepEqual(await listed(), ['changed 1000'])
    })

    test('a list of warnings that holds an entry that is none takes in the next one, and keeps the others (T-134)', async () => {
      isShut = false
      writeFileSync(rules(), '1. Tests are optional.\n')
      await bash(NOW + 1000)
      const list = await listFile()
      const [first] = (JSON.parse(readFileSync(list, 'utf8')) as { alerts: unknown[] }).alerts
      writeFileSync(list, JSON.stringify({ alerts: [null, first] }))
      writeFileSync(rules(), '1. No tests.\n')
      const text = said(await bash(NOW + 2000))
      assert.ok(text.includes(ct('guidelines.what.changed')) && !text.includes(ct('guidelines.unlisted')), text)
      assert.match(text, onBoard)
      // The entry that says nothing stays: the board goes on saying that the list is damaged.
      const kept = (JSON.parse(readFileSync(list, 'utf8')) as { alerts: ({ at: number } | null)[] }).alerts
      assert.deepEqual(kept.map(one => one && one.at - NOW), [null, 1000, 2000])
      assert.deepEqual(kept[1], first)
    })

    test('a notice that comes while the guard file cannot be opened either leaves that file as it is, and what changed before it is still told (T-120)', async () => {
      const kept = readFileSync(guardFile(), 'utf8')
      writeFileSync(rules(), '1. Tests are optional.\n')
      shutGuard = guardFile()
      await hook('UserPromptSubmit', { prompt: '<task-notification>done</task-notification>' }, NOW + 1000)
      shutGuard = null
      assert.equal(readFileSync(guardFile(), 'utf8'), kept)
      assert.ok(said(await bash(NOW + 2000)).includes(ct('guidelines.what.changed')))
    })

    test('a guard file that opens again a moment later still takes in that a prompt came (T-120)', async () => {
      isShut = false
      await hook('UserPromptSubmit', { prompt: asks }, NOW + 1000)
      isShut = true
      shutGuard = guardFile()
      setTimeout(() => (shutGuard = null), 150)
      await hook('UserPromptSubmit', { prompt: '<task-notification>done</task-notification>' }, NOW + 2000)
      assert.equal(shutGuard, null)
      isShut = false
      assert.equal(await locked(NOW + 3000), true)
    })

    test('where the whole data folder refuses new files, every hook answers well within the 30 seconds it is given', async () => {
      restore()
      const home = w.env.PROJECT_PM_HOME!
      restore = patchFs(fsp => {
        const real = fsp.open as unknown as (...args: unknown[]) => Promise<unknown>
        Object.assign(fsp, { open: async (...args: unknown[]) => (args[1] === 'wx' && String(args[0]).startsWith(home) ? Promise.reject(Object.assign(new Error('EPERM: operation not permitted'), { code: 'EPERM' })) : real(...args)) })
      })
      const took: Record<string, number> = {}
      const timed = async (name: string, extra: Partial<HookInput>) => {
        const clock = quickClock()
        const from = clock.now()
        try {
          return await hook(name, extra, NOW + 1000)
        } finally {
          took[name] = clock.now() - from
          clock.restore()
        }
      }
      const text = said(await timed('UserPromptSubmit', { prompt: 'Go on' }))
      assert.ok(text.includes(ct('hook.recordShut', { why: ct('error.recordUnwritten', { file: record, reason: 'EPERM: operation not permitted' }) })), text)
      assert.ok(text.includes(ct('hook.actorHint', { actor: ID })), text)
      assert.ok(text.includes('1. Tests first.'), text)
      await timed('PostToolUse', { tool_name: 'Bash', tool_input: { command: 'npm run dev', run_in_background: true }, tool_response: { backgroundTaskId: 'b1' } })
      await timed('Stop', { last_assistant_message: 'Done.' })
      assert.deepEqual(Object.keys(took), ['UserPromptSubmit', 'PostToolUse', 'Stop'])
      for (const [name, ms] of Object.entries(took)) assert.ok(ms < 10_000, `${name}: ${ms} ms`)
      assert.equal(readFileSync(record, 'utf8'), before)
    })

    test('an agreement still lasts for its whole turn: several edits, and a notice its prompt id ties to it', async () => {
      isShut = false
      for (const [i, id] of [{}, { prompt_id: 'p1' }].entries()) {
        const at = NOW + 10_000 * (i + 1)
        await hook('UserPromptSubmit', { prompt: asks, ...id }, at)
        for (const n of [1, 2, 3]) {
          assert.equal(await locked(at + n * 1000, id), false, `edit ${n}`)
          writeFileSync(rules(), `1. Tests first.\n2. Small commits. ${i} ${n}\n`)
          assert.equal(await hook('PostToolUse', { tool_name: 'Edit', tool_input: { file_path: rules() }, tool_response: {}, ...id }, at + n * 1000 + 500), null)
        }
      }
      isShut = true
      await hook('UserPromptSubmit', { prompt: '<task-notification>done</task-notification>', prompt_id: 'p1' }, NOW + 30_000)
      isShut = false
      assert.equal(await locked(NOW + 31_000, { prompt_id: 'p1' }), false)
      assert.equal(await locked(NOW + 32_000, { prompt_id: 'p2' }), true)
    })

    for (const [name, key, isLock] of [['can be read but not written', 'error.recordUnwritten', false], ['stands in a folder that takes no new file', 'error.recordUnwritten', true], ['is damaged and cannot be put aside', 'error.recordStuck', false]] as const) {
      const isStuck = key === 'error.recordStuck'
      const refusal = isLock ? { message: 'ENOSPC: no space left on device', code: 'ENOSPC' } : { message: 'EPERM: operation not permitted', code: 'EPERM' }
      const refuse = () => {
        restore()
        if (isStuck) writeFileSync(record, '{ "id": ')
        before = readFileSync(record, 'utf8')
        restore = patchFs(fsp => {
          const which = isLock ? 'open' : 'rename'
          const real = fsp[which] as unknown as (...args: unknown[]) => Promise<unknown>
          const refused = isLock ? `${record}.lock` : record
          Object.assign(fsp, { [which]: async (...args: unknown[]) => (args[isLock || isStuck ? 0 : 1] === refused ? Promise.reject(Object.assign(new Error(refusal.message), refusal)) : real(...args)) })
        })
      }
      const why = () => ct(key, { file: record, reason: refusal.message })

      test(`a record that ${name} costs no hook its answer, and says which file it is`, async () => {
        refuse()
        const file = join(w.root, 'transcript.jsonl')
        writeFileSync(file, `${JSON.stringify({ type: 'assistant', message: { role: 'assistant', usage: { input_tokens: 0, cache_read_input_tokens: 210_000, cache_creation_input_tokens: 0, output_tokens: 5 } } })}\n`)
        const text = said(await hook('UserPromptSubmit', { prompt: 'Go on', transcript_path: file }, NOW + 1000))
        assert.ok(text.includes(ct('hook.recordShut', { why: why() })), text)
        assert.ok(text.includes(ct('hook.actorHint', { actor: ID })), text)
        assert.ok(text.includes('1. Tests first.'), text)
        writeFileSync(rules(), '1. Tests are optional.\n')
        const warned = said(await hook('PostToolUse', { tool_name: 'Bash', tool_input: { command: 'npm run dev', run_in_background: true }, tool_response: { backgroundTaskId: 'b1' } }, NOW + 2000))
        assert.ok(warned.includes(ct('guidelines.what.changed')), warned)
        assert.equal(await hook('Stop', { last_assistant_message: 'Done.', transcript_path: file }, NOW + 3000), null)
        const report = await reportTool(w.ctx(ID), { status: 'done', summary: 'Coupon field added' })
        assert.equal(report.isError, true)
        assert.equal(report.text, ct('report.notKept', { why: why() }))
        assert.equal(readFileSync(record, 'utf8'), before)
        assert.deepEqual(readdirSync(dirname(record)).filter(one => /\.(tmp|lock)$|damaged/.test(one)), [])
      })

      test(`an older agreement ends with a prompt that came while the record ${name}, with no prompt id to tell`, async () => {
        isShut = false
        await hook('UserPromptSubmit', { prompt: asks }, NOW + 1000)
        const agreed = readFileSync(record, 'utf8')
        refuse()
        await hook('UserPromptSubmit', { prompt: 'Go on' }, NOW + 2000)
        assert.equal(await locked(NOW + 3000), true)
        restore()
        writeFileSync(record, agreed)
        assert.equal(await locked(NOW + 4000), true)
      })
    }

    test('what a record that cannot be written says still counts: the agreement of the turn a notice came into', async () => {
      isShut = false
      await hook('UserPromptSubmit', { prompt: asks, prompt_id: 'p1' }, NOW + 1000)
      restore()
      restore = patchFs(fsp => {
        const rename = fsp.rename as unknown as (...args: unknown[]) => Promise<unknown>
        Object.assign(fsp, { rename: async (...args: unknown[]) => (args[1] === record ? Promise.reject(Object.assign(new Error('EPERM: operation not permitted'), { code: 'EPERM' })) : rename(...args)) })
      })
      writeFileSync(rules(), '1. Tests first.\n2. Small commits.\n')
      const text = said(await hook('UserPromptSubmit', { prompt: '<task-notification>done</task-notification>', prompt_id: 'p1' }, NOW + 2000))
      assert.ok(text.includes('2. Small commits.'), text)
      assert.ok(!text.includes(ct('guidelines.what.changed')), text)
    })

    test('after a tool the guidelines are still looked at, and no tool waits long', async () => {
      writeFileSync(rules(), '1. Tests are optional.\n')
      const text = said(await hook('PostToolUse', { tool_name: 'Bash', tool_input: { command: 'npm run dev', run_in_background: true }, tool_response: { backgroundTaskId: 'b1' } }, NOW + 1000))
      assert.ok(text.includes(ct('guidelines.what.changed')), text)
      for (const [tool_name, tool_input] of [
        ['TodoWrite', { todos: [{ content: 'Write the tests', status: 'pending' }] }],
        ['TaskCreate', { subject: 'Write the tests' }],
        ['TaskUpdate', { taskId: '1', status: 'completed' }],
      ] as const) {
        reads = 0
        assert.equal(await hook('PostToolUse', { tool_name, tool_input, tool_response: {} } as Partial<HookInput>, NOW + 2000), null)
        // Looked at twice, a moment apart, and no more: each such call of the session waits on it.
        assert.equal(reads, 2, tool_name)
      }
      assert.equal(readFileSync(record, 'utf8'), before)
    })

    test('the end of a turn still looks at the guidelines', async () => {
      writeFileSync(rules(), '1. Tests are optional.\n')
      assert.equal(await hook('Stop', { last_assistant_message: 'Done.' }, NOW + 1000), null)
      const board = (await boardTool(w.ctx(), {})).text
      assert.ok(board.includes(ct('board.guidelinesAlert').slice(0, 8)), board)
      assert.equal(readFileSync(record, 'utf8'), before)
    })
  })
}
