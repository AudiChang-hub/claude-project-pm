/**
 * Which chat of Antigravity is calling (T-224): one server process serves every chat of a window, and another one the
 * same chats after the app was opened again. Antigravity puts the chat's own id on each call; who is the PM goes by it.
 */
import assert from 'node:assert/strict'
import { mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, test } from 'node:test'
import { runInNewContext } from 'node:vm'

import { setLang } from '../../hooks/messages'
import { projectKey } from '../../hooks/sessions'
import { BOARD_URI, antigravityApp } from '../src/antigravity/apps'
import { McpSession } from '../src/mcp'
import { projectRefOf } from '../src/project'
import { changeProject, loadProject, paths } from '../src/store'
import { boardOf } from '../src/tools'
import type { World } from './helpers'
import { LANGS, git, hostWith, world } from './helpers'

type Meta = Record<string, unknown>
type Answer = { content: { text: string }[]; isError?: boolean; structuredContent?: unknown; _meta?: Record<string, unknown> }

const A = '0a000000-0000-4000-8000-00000000000a'
const B = '0b000000-0000-4000-8000-00000000000b'
const SUB = '0c000000-0000-4000-8000-00000000000c'
const KEY = 'antigravity.google/'
/** What Antigravity 2.43.1 puts on a call of a chat, and of a subagent of it (measured 2027-01-01). */
const chat = (id: string): Meta => ({ [`${KEY}conversation_id`]: id, [`${KEY}root_conversation_id`]: id, [`${KEY}artifacts_dir`]: '/acme/brain' })
const subagent = (id: string, parent: string): Meta => ({ ...chat(id), [`${KEY}root_conversation_id`]: parent, [`${KEY}parent_conversation_id`]: parent })

const QA = { action: 'update', id: 1, qa: 'pass', qa_by: 'agent:acme-checker', qa_note: 'Read the change and ran its test' }

for (const lang of LANGS)
  describe(`the chat that calls (${lang})`, () => {
    let w: World
    /** A server process of the plugin, as Antigravity starts one. */
    const start = async () => {
      const session = new McpSession({ cwd: w.home, env: { ...w.env, PROJECT_PM_LANG: lang }, run: hostWith(), app: 'antigravity' }, antigravityApp())
      await session.handle({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25', clientInfo: { name: 'antigravity-client' } } })
      setLang(lang)

      return async (meta: unknown, name: string, args: Meta, project = w.repo) => {
        const out = await session.handle({ jsonrpc: '2.0', id: 9, method: 'tools/call', params: { name, arguments: { ...args, project }, ...(meta === undefined ? {} : { _meta: meta as Meta }) } })
        assert.equal(out!.error, undefined, JSON.stringify(out!.error))

        return out!.result as Answer
      }
    }
    const kept = (folder = w.repo) => loadProject(projectRefOf(folder), w.env)
    beforeEach(() => {
      w = world(lang)
    })
    afterEach(() => w.done())

    test('the same chat after the app was opened again is still the PM: no new claim, and its QA is recorded', async () => {
      const before = await start()
      await before(chat(A), 'pm', { action: 'claim' })
      await before(chat(A), 'ledger', { action: 'add', text: 'Add the Acme coupon field' })
      const pm = (await kept()).pmId
      const after = await start()
      const answer = await after(chat(A), 'ledger', QA)
      assert.equal((await kept()).ledger[0]!.qa?.result, 'pass', answer.content[0]!.text)
      assert.equal((await kept()).pmId, pm)
      assert.equal(pm, `antigravity-client:${A}`)
    })

    test('the board says the PM is a chat in Antigravity, not a piece of its id', async () => {
      await (await start())(chat(A), 'pm', { action: 'claim' })
      const { json } = await boardOf(w.ctx(`antigravity-client:${A}`), projectRefOf(w.repo), false)
      assert.equal(json.project.pmName, lang === 'en' ? 'an Antigravity chat' : 'Antigravity 的對話')
      assert.equal(json.project.pmId, `antigravity-client:${A}`)
    })

    test('another chat, a subagent of the PM and another project are not the PM', async () => {
      const call = await start()
      await call(chat(A), 'pm', { action: 'claim' })
      await call(chat(A), 'ledger', { action: 'add', text: 'Add the Acme coupon field' })
      const { [`${KEY}conversation_id`]: _, ...nameless } = subagent(SUB, A)
      for (const meta of [chat(B), subagent(SUB, A), nameless, subagent(A, A)]) {
        const said = (await call(meta, 'ledger', QA)).content[0]!.text!
        assert.equal((await kept()).ledger[0]!.qa, undefined, JSON.stringify(meta))
        assert.ok(!/\/pm|Session|action: claim/i.test(said), `words for Claude Code: ${said}`)
        await call(meta, 'pm', { action: 'release' })
        assert.equal((await kept()).pmId, `antigravity-client:${A}`, JSON.stringify(meta))
      }
      const other = join(w.root, 'acme-other')
      mkdirSync(other)
      git(other, 'init')
      await call(chat(A), 'pm', { action: 'status' }, other)
      await call(chat(A), 'ledger', { action: 'add', text: 'Another Acme thing' }, other)
      assert.equal((await kept(other)).pmId, null)
    })

    test('a subagent that claims does not take the role from its own chat, and is told so', async () => {
      const call = await start()
      const { [`${KEY}conversation_id`]: _, ...nameless } = subagent(SUB, A)
      for (const pm of [null, `antigravity-client:${A}`]) {
        if (pm) await call(chat(A), 'pm', { action: 'claim' })
        for (const meta of [subagent(SUB, A), nameless]) {
          const told = await call(meta, 'pm', { action: 'claim' })
          assert.match(told.content[0]!.text, lang === 'en' ? /subagent/ : /子代理/)
          assert.equal((await kept()).pmId, pm)
        }
      }
    })

    test('two chats through one process, at the same time: each is itself on every call', async () => {
      const call = await start()
      const other = join(w.root, 'acme-other')
      mkdirSync(other)
      git(other, 'init')
      await Promise.all([call(chat(A), 'pm', { action: 'claim' }), call(chat(B), 'pm', { action: 'claim' }, other)])
      await Promise.all(Array.from({ length: 12 }, (_, i) => call(chat(i % 2 ? B : A), 'ledger', { action: 'add', text: `Acme ${i % 2 ? 'B' : 'A'}` }, i % 3 ? w.repo : other)))
      assert.deepEqual([(await kept()).pmId, (await kept(other)).pmId], [`antigravity-client:${A}`, `antigravity-client:${B}`])
      for (const project of [await kept(), await kept(other)]) for (const item of project.ledger) assert.equal(item.createdBy?.actor, `antigravity-client:${item.text === 'Acme A' ? A : B}`)
      await Promise.all([call(chat(B), 'pm', { action: 'release' }), call(chat(A), 'pm', { action: 'release' }, other)])
      assert.deepEqual([(await kept()).pmId, (await kept(other)).pmId], [`antigravity-client:${A}`, `antigravity-client:${B}`])
    })

    test('no id, or one that is none: as before, the process is who calls', async () => {
      const id = `${KEY}conversation_id`
      const odd: unknown[] = [undefined, null, 'x', 7, [], [A], {}, { [id]: null }, { [id]: 7 }, { [id]: { a: 1 } }, { [id]: [A] }, { [id]: '' }, { [id]: 'x'.repeat(129) }, { [id]: 'x'.repeat(2_000_000) }, { [id]: '../../evil' }, { [id]: `${A}\n` }, { [id]: 'a b' }, { [id]: '對話' }, { conversation_id: A }, JSON.parse(`{"__proto__":{"${id}":"${A}"}}`)]
      const call = await start()
      await call(undefined, 'pm', { action: 'claim' })
      const { pmId } = await kept()
      assert.match(pmId!, /^antigravity-client:[0-9a-f]{8}$/)
      await call(undefined, 'ledger', { action: 'add', text: 'Add the Acme coupon field' })
      for (const meta of odd) {
        await call(meta, 'pm', { action: 'release' })
        assert.equal((await kept()).pmId, null, JSON.stringify(meta)?.slice(0, 80))
        await call(meta, 'pm', { action: 'claim' })
        assert.equal((await kept()).pmId, pmId, JSON.stringify(meta)?.slice(0, 80))
      }
      // A chat with its id is not that process.
      await call(chat(B), 'ledger', QA)
      assert.equal((await kept()).ledger[0]!.qa, undefined)
    })

    test('a PM an older version kept (its process\'s own id): one claim, and no other after it', async () => {
      const old = await start()
      await old(undefined, 'pm', { action: 'claim' })
      await old(undefined, 'ledger', { action: 'add', text: 'Add the Acme coupon field' })
      // A yes is for the PM the chat was told of, so the question comes first (T-252).
      const now = await start()
      await now(chat(A), 'pm', { action: 'claim' })
      await now(chat(A), 'pm', { action: 'claim', takeOver: true })
      for (let run = 0; run < 3; run++) {
        await (await start())(chat(A), 'ledger', { ...QA, qa: run % 2 ? 'fail' : 'pass' })
        assert.equal((await kept()).ledger[0]!.qa?.result, run % 2 ? 'fail' : 'pass')
      }
    })

    test('a yes that names nobody the chat was told of is asked about first; after that it is for that PM alone (T-252)', async () => {
      await (await start())(chat(A), 'pm', { action: 'claim' })
      const call = await start()
      const said = await call(chat(B), 'pm', { action: 'claim', takeOver: true, take_over_from: `antigravity-client:${A}` })
      assert.deepEqual([said.isError, (await kept()).pmId], [false, `antigravity-client:${A}`])
      assert.match(said.content[0]!.text, /takeOver: true/)
      // Somebody else came before the yes.
      await changeProject(projectRefOf(w.repo), p => ({ project: { ...p, pmId: 'local_third' }, result: null }), w.env, { pmFrom: `antigravity-client:${A}` })
      await call(chat(B), 'pm', { action: 'claim', takeOver: true })
      assert.equal((await kept()).pmId, 'local_third')
      await call(chat(B), 'pm', { action: 'claim', takeOver: true })
      assert.equal((await kept()).pmId, `antigravity-client:${B}`)
      const session = new McpSession({ app: 'antigravity' }, antigravityApp())
      assert.ok(!JSON.stringify(await session.handle({ jsonrpc: '2.0', id: 1, method: 'tools/list' })).includes('take_over_from'))
    })

    test('takeOver counts only after this chat\'s own claim was refused, for this project and this PM (T-252)', async () => {
      const other = join(w.root, 'acme-other')
      mkdirSync(other)
      git(other, 'init')
      const call = await start()
      for (const folder of [w.repo, other]) await call(chat(A), 'pm', { action: 'claim' }, folder)
      await call(chat(A), 'ledger', { action: 'add', text: 'Add the Acme coupon field' })
      const taking = { action: 'claim', takeOver: true }
      const isAsked = (out: Answer) => assert.match(out.content[0]!.text, lang === 'en' ? /Ask once/ : /問一次使用者/)
      // Nothing but a refused claim says that the user was to be asked.
      for (const [name, args] of [['pm', { action: 'status' }], ['pm', { action: 'release' }], ['pm', { action: 'status', takeOver: true, by_mod: true }], ['board', {}], ['ledger', { action: 'list' }], ['ledger', QA], ['report', { status: 'done', summary: 'x' }]] as const) {
        const now = await start()
        const said = await now(chat(B), name, args)
        assert.ok(!/takeOver/.test(said.content[0]!.text), said.content[0]!.text)
        isAsked(await now(chat(B), 'pm', { ...taking, by_mod: true, take_over_from: `antigravity-client:${A}` }))
        assert.equal((await kept()).pmId, `antigravity-client:${A}`, name)
      }
      // Another project's refusal, a third chat's, and a subagent's are not this one's.
      await call(chat(B), 'pm', { action: 'claim' }, other)
      await call(chat('cccccccc-0000-4000-8000-000000000003'), 'pm', { action: 'claim' })
      await call(subagent(SUB, B), 'pm', { action: 'claim' })
      isAsked(await call(chat(B), 'pm', taking))
      assert.equal((await kept()).pmId, `antigravity-client:${A}`)
      // The app was opened again in between: asked once more.
      const again = await start()
      isAsked(await again(chat(B), 'pm', taking))
      // A status in between takes the user's yes away from nobody.
      await again(chat(B), 'pm', { action: 'status' })
      await again(chat(B), 'pm', taking)
      assert.equal((await kept()).pmId, `antigravity-client:${B}`)
      // Taken back since: the old yes is used up.
      for (const args of [{ action: 'claim' }, taking]) await again(chat(A), 'pm', args)
      isAsked(await again(chat(B), 'pm', taking))
      assert.equal((await kept()).pmId, `antigravity-client:${A}`)
    })

    test('claiming brings the board: the tool carries the page, and says which project it is for', async () => {
      const call = await start()
      const claimed = await call(chat(A), 'pm', { action: 'claim' })
      assert.equal(claimed._meta?.['project-pm/project'], projectKey(w.repo))
      // The model's words stay the only content: some clients read structuredContent instead of them.
      assert.equal(claimed.structuredContent, undefined)
      assert.match(claimed.content[0]!.text, lang === 'en' ? /right of this chat.*Project PM on the left/s : /對話的右邊.*左側的 Project PM/s)
      // Opened again after a restart, the same chat's pm call names the project for the page too.
      const again = await (await start())(chat(A), 'pm', { action: 'status' })
      assert.equal(again._meta?.['project-pm/project'], projectKey(w.repo))
      for (const name of ['board', 'ledger']) assert.equal((await call(chat(A), name, { action: 'list' }))._meta, undefined, name)
    })

    test('a new project, claimed a moment ago: the page has it to show, and it is the one shown first', async () => {
      const session = new McpSession({ cwd: w.home, env: w.env, run: hostWith(), app: 'antigravity' }, antigravityApp())
      const call = async (name: string, args: Meta) => (await session.handle({ jsonrpc: '2.0', id: 9, method: 'tools/call', params: { name, arguments: args, _meta: chat(A) } }))!.result as Answer
      await call('pm', { action: 'claim', project: w.repo })
      const projects = JSON.parse((await call('board_data', { ask: 'projects' })).content[0]!.text) as { body: { current: string; projects: { key: string }[] } }
      assert.deepEqual([projects.body.current, projects.body.projects.map(p => p.key)], [projectKey(w.repo), [projectKey(w.repo)]])
      assert.equal((JSON.parse((await call('board_data', { ask: 'board', project: projectKey(w.repo) })).content[0]!.text) as { status: number }).status, 200)
    })

    test('a pm call that leaves no board says so to the page, and never names another project; a taken one is named (T-250)', async () => {
      const call = await start()
      const named = (out: Answer) => out._meta?.['project-pm/project']
      // Outside Git, and with no folder named: the chat has a question to put, and there is no board yet.
      assert.equal(named(await call(chat(A), 'pm', { action: 'claim' }, w.home)), '')
      assert.equal(named(await call(chat(A), 'pm', { action: 'claim' }, '')), '')
      // A folder with Git that nobody has taken up has none either.
      assert.equal(named(await call(chat(A), 'pm', { action: 'status' })), '')
      assert.equal(named(await call(chat(A), 'pm', { action: 'claim' })), projectKey(w.repo))
      // Another PM, and the question whether to change: the project is there, and shown.
      assert.equal(named(await call(chat(B), 'pm', { action: 'claim' })), projectKey(w.repo))
    })

    test('a claim that cannot be written, and a subagent\'s, say which board is theirs: never another project\'s (T-250)', async () => {
      const call = await start()
      const named = (out: Answer) => out._meta?.['project-pm/project']
      await call(chat(A), 'pm', { action: 'claim' })
      const other = join(w.root, 'acme-other')
      mkdirSync(other)
      git(other, 'init')
      // No board yet in this folder: a subagent's claim, and one that cannot be written (the record's place is taken).
      assert.equal(named(await call(subagent(SUB, A), 'pm', { action: 'claim' }, other)), '')
      mkdirSync(paths(w.env).project(projectRefOf(other)), { recursive: true })
      const failed = await call(chat(A), 'pm', { action: 'claim' }, other)
      assert.equal(failed.isError, true, failed.content[0]!.text)
      assert.equal(named(failed), '')
      // A project with a board keeps it.
      assert.equal(named(await call(subagent(SUB, A), 'pm', { action: 'claim' })), projectKey(w.repo))
    })

    test('the page is told where the chat has no question to put: only a folder without Git has one (T-252)', async () => {
      const call = await start()
      const isQuiet = (out: Answer) => [out._meta?.['project-pm/project'], out._meta?.['project-pm/quiet']]
      const other = join(w.root, 'acme-other')
      mkdirSync(other)
      assert.deepEqual(isQuiet(await call(chat(A), 'pm', { action: 'claim' }, other)), ['', undefined])
      assert.deepEqual(isQuiet(await call(chat(A), 'pm', { action: 'claim' }, '')), ['', true])
      assert.deepEqual(isQuiet(await call(chat(A), 'pm', { action: 'claim' }, join(w.root, 'not-there'))), ['', true])
      git(other, 'init')
      assert.deepEqual(isQuiet(await call(chat(A), 'pm', { action: 'status' }, other)), ['', true])
      assert.deepEqual(isQuiet(await call(subagent(SUB, A), 'pm', { action: 'claim' }, other)), ['', true])
      mkdirSync(paths(w.env).project(projectRefOf(other)), { recursive: true })
      assert.deepEqual(isQuiet(await call(chat(A), 'pm', { action: 'claim' }, other)), ['', true])
      assert.deepEqual(isQuiet(await call(chat(A), 'pm', { action: 'claim' })), [projectKey(w.repo), undefined])
    })

    test('the PM asked again says so, and nothing is written; only its own chat is told it is the PM (T-230)', async () => {
      const call = await start()
      await call(chat(A), 'pm', { action: 'claim' })
      const before = await kept()
      const isMine = lang === 'en' ? /This chat is the PM already/ : /這個對話就是 PM/
      for (const action of ['status', 'claim']) assert.match((await call(chat(A), 'pm', { action })).content[0]!.text, isMine)
      assert.deepEqual(await kept(), before)
      for (const meta of [chat(B), subagent(SUB, A)]) {
        const told = (await call(meta, 'pm', { action: 'status' })).content[0]!.text
        assert.ok(!isMine.test(told) && told.includes(SAYS.other) && !told.includes(A), told)
      }
      assert.deepEqual(await kept(), before)
    })

    const SAYS = lang === 'en' ? { other: 'another Antigravity chat', claude: 'a chat in Claude Code', nothing: /Nothing was (changed|done)/ } : { other: '另一個 Antigravity 對話', claude: 'Claude Code 裡的一個對話', nothing: /什麼都(沒有改|沒做)/ }

    test('who the PM is reads as plain words, never an id: status, claim, release and after a takeover (T-224)', async () => {
      const call = await start()
      await call(chat(A), 'pm', { action: 'claim' })
      for (const args of [{ action: 'status' }, { action: 'claim' }, { action: 'release' }, { action: 'claim', takeOver: true }]) {
        const told = (await call(chat(B), 'pm', args)).content[0]!.text
        assert.ok(told.includes(SAYS.other) && !told.includes(A) && !told.includes(B), told)
      }
      const old = await call(chat(A), 'pm', { action: 'status' })
      assert.ok(old.content[0]!.text.includes(SAYS.other) && !old.content[0]!.text.includes(B))
      assert.equal((await kept()).pmId, `antigravity-client:${B}`)
      const desk = new McpSession({ cwd: w.repo, env: { ...w.env, PROJECT_PM_LANG: lang, CLAUDE_CODE_SESSION_ID: 'acme-session-1' }, run: hostWith() })
      await desk.handle({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { clientInfo: { name: 'claude-code' } } })
      for (const named of [{}, { take_over_from: `antigravity-client:${B}` }]) await desk.handle({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'pm', arguments: { action: 'claim', ...named } } })
      setLang(lang)
      for (const args of [{ action: 'status' }, { action: 'claim' }, { action: 'claim', takeOver: true }]) {
        const told = (await call(chat(A), 'pm', args)).content[0]!.text
        assert.ok(told.includes(SAYS.claude) && !told.includes('acme-session-1') && !told.includes(A), told)
      }
    })

    test('no Git yet, no Git at all and no folder named are questions, not errors; a folder that is not there is one (T-230)', async () => {
      const call = await start()
      const asked = async (answer: Answer) => {
        assert.equal(answer.isError, false, answer.content[0]!.text)
        assert.match(answer.content[0]!.text, SAYS.nothing)
      }
      for (const [name, args] of [['pm', { action: 'claim' }], ['board', {}], ['ledger', { action: 'add', text: 'Acme' }]] as const) {
        await asked(await call(chat(A), name, args, w.home))
        await asked(await call(chat(A), name, args, ''))
      }
      const gone = await call(chat(A), 'pm', { action: 'claim' }, join(w.root, 'acme-not-there'))
      assert.equal(gone.isError, true)
      const session = new McpSession({ cwd: w.home, env: { ...w.env, PROJECT_PM_LANG: lang }, run: async () => null, app: 'antigravity' }, antigravityApp())
      await asked((await session.handle({ jsonrpc: '2.0', id: 9, method: 'tools/call', params: { name: 'pm', arguments: { action: 'claim', project: w.repo } } }))!.result as Answer)
    })

    test('one claim call is enough: another PM stays until the claim says takeOver: true (T-230)', async () => {
      const call = await start()
      // No PM: takeOver changes nothing about it, the chat just takes the role.
      await call(chat(A), 'pm', { action: 'claim', takeOver: true })
      assert.equal((await kept()).pmId, `antigravity-client:${A}`)
      const before = await kept()
      for (const takeOver of [undefined, false, 'true', 1, null]) {
        const told = await call(chat(B), 'pm', { action: 'claim', takeOver })
        assert.equal(told.isError, false, told.content[0]!.text)
        assert.match(told.content[0]!.text, /takeOver: true/)
        assert.match(told.content[0]!.text, SAYS.nothing)
        assert.deepEqual(await kept(), before, String(takeOver))
      }
      const sub = await call(subagent(SUB, A), 'pm', { action: 'claim', takeOver: true })
      assert.equal(sub.isError, true)
      assert.deepEqual(await kept(), before)
      await call(chat(B), 'pm', { action: 'claim', takeOver: true })
      assert.equal((await kept()).pmId, `antigravity-client:${B}`)
    })

    test('two chats claim at the same moment: one wins and the other is told, through one process or two (T-230)', async () => {
      for (const [one, two] of [[await start(), null], [await start(), await start()]] as const) {
        const answers = await Promise.all([one(chat(A), 'pm', { action: 'claim' }), (two ?? one)(chat(B), 'pm', { action: 'claim' })])
        const { pmId } = await kept()
        const winner = pmId!.endsWith(A) ? 0 : 1
        assert.match(answers[1 - winner]!.content[0]!.text, /takeOver: true/)
        assert.doesNotMatch(answers[winner]!.content[0]!.text, /takeOver: true/)
        await one(chat(winner ? B : A), 'pm', { action: 'release' })
      }
    })

    test('outside Git: the words for the user name no command (T-230)', async () => {
      const told = (await (await start())(chat(A), 'pm', { action: 'status' }, w.home)).content[0]!.text
      const said = (lang === 'en' ? /"([^"]+)"/ : /「([^」]+)」/).exec(told)![1]!
      assert.ok(said.includes(lang === 'en' ? 'Shall I turn that on?' : '要我幫你打開嗎？') && !/git/i.test(said), said)
    })

    test('the pm tool opened by hand from the app\'s menu comes with nothing: no role is taken, and no error shown', async () => {
      const session = new McpSession({ cwd: w.repo, env: w.env, run: hostWith(), app: 'antigravity' }, antigravityApp())
      const out = (await session.handle({ jsonrpc: '2.0', id: 9, method: 'tools/call', params: { name: 'pm', arguments: {}, _meta: chat(A) } }))!.result as Answer
      assert.equal(out.isError, false)
      assert.ok(!(await kept()).pmId)
    })
  })

test('the pm tool carries the board beside the chat, in the tab show_board uses; no other tool of the core does (T-229)', async () => {
  const session = new McpSession({ app: 'antigravity' }, antigravityApp())
  const { tools } = (await session.handle({ jsonrpc: '2.0', id: 1, method: 'tools/list' }))!.result as { tools: { name: string; _meta?: { ui?: { resourceUri?: string }; 'com.google.antigravity/ui'?: { entrypoints: unknown[] } } }[] }
  const aside = { type: 'aux_pane', title: 'Project PM', tabKey: 'resourceUri' }
  assert.deepEqual(tools.filter(tool => tool._meta?.ui?.resourceUri === BOARD_URI).map(tool => [tool.name, tool._meta!['com.google.antigravity/ui']!.entrypoints]), [['pm', [aside]], ['show_board', [aside, { type: 'global', title: 'Project PM' }]]])
})

test('the page takes the project from the pm tool\'s answer as from show_board\'s, and from nothing else (T-229)', () => {
  let hear: (event: unknown) => void = () => {}
  const parent = { postMessage: () => {} }
  const window: { projectPmHost?: { project: () => string } } = {}
  runInNewContext(readFileSync(fileURLToPath(new URL('../src/panel/bridge.js', import.meta.url)), 'utf8'), { window, parent, document: { documentElement: { dataset: {} } }, addEventListener: (_: string, listener: typeof hear) => (hear = listener), setTimeout, clearTimeout, URL })
  const opened = (params: unknown) => {
    hear({ source: parent, data: { method: 'ui/notifications/tool-result', params } })

    return window.projectPmHost!.project()
  }
  assert.equal(opened({ content: [], structuredContent: { project: 'acme-1' } }), 'acme-1')
  assert.equal(opened({ content: [], _meta: { 'project-pm/project': 'acme-2' } }), 'acme-2')
  for (const params of [null, { content: [] }, { _meta: null }, { _meta: { 'project-pm/project': 7 } }]) assert.equal(opened(params), 'acme-2')
})

test('the page hears that there is no board yet, and has plain words for it in both languages (T-250)', () => {
  let hear: (event: unknown) => void = () => {}
  const parent = { postMessage: () => {} }
  const window: { projectPmHost?: { project: () => string; on: (name: string, listener: (key: string) => void) => void; words: Record<string, { states: Record<string, string[]> }> } } = {}
  runInNewContext(readFileSync(fileURLToPath(new URL('../src/panel/bridge.js', import.meta.url)), 'utf8'), { window, parent, document: { documentElement: { dataset: {} } }, addEventListener: (_: string, listener: typeof hear) => (hear = listener), setTimeout, clearTimeout, URL })
  const heard: string[] = []
  window.projectPmHost!.on('project', key => heard.push(key))
  for (const key of ['acme-1', '']) hear({ source: parent, data: { method: 'ui/notifications/tool-result', params: { content: [], _meta: { 'project-pm/project': key } } } })
  assert.deepEqual([heard, window.projectPmHost!.project()], [['acme-1', ''], ''])
  for (const lang of ['en', 'zh-TW']) assert.ok(window.projectPmHost!.words[lang]!.states.unclaimed?.[0], lang)
})

test('the page speaks of a question on the left only where the chat has one (T-252)', () => {
  let hear: (event: unknown) => void = () => {}
  const parent = { postMessage: () => {} }
  const window: { projectPmHost?: { noBoard: () => string; words: Record<string, { states: Record<string, string[]> }> } } = {}
  runInNewContext(readFileSync(fileURLToPath(new URL('../src/panel/bridge.js', import.meta.url)), 'utf8'), { window, parent, document: { documentElement: { dataset: {} } }, addEventListener: (_: string, listener: typeof hear) => (hear = listener), setTimeout, clearTimeout, URL })
  const host = window.projectPmHost!
  for (const [isQuiet, lang, says] of [[true, 'zh-TW', /說「當 PM」/], [undefined, 'zh-TW', /左邊的問題/], [true, 'en', /Be the PM/], [undefined, 'en', /question on the left/]] as const) {
    hear({ source: parent, data: { method: 'ui/notifications/tool-result', params: { content: [], _meta: { 'project-pm/project': '', ...(isQuiet ? { 'project-pm/quiet': true } : {}) } } } })
    const said = host.words[lang]!.states[host.noBoard()]!.join(' ')
    assert.match(said, says)
    assert.equal(/左邊|on the left/.test(said), !isQuiet, said)
  }
})

test('/pm is a skill of its own in the built plugin, and both skills together are no longer than the one before (T-230)', () => {
  const skills = fileURLToPath(new URL('../antigravity/skills', import.meta.url))
  const text = (name: string) => readFileSync(join(skills, name, 'SKILL.md'), 'utf8').replace(/\r\n/g, '\n')
  for (const name of ['pm', 'project-pm']) assert.match(text(name), new RegExp(`^---\\nname: ${name}\\ndescription: .+\\n---\\n`))
  assert.ok(text('pm').length + text('project-pm').length <= 3_007)
  for (const words of ['「當 PM」', '「PM」', 'Be the PM', '時間的 PM', '順帶提到', '別的專案的 PM']) assert.ok(text('pm').includes(words), words)
})

test('a client that is not the plugin: what it says of a chat changes nothing', async () => {
  const w = world('en')
  try {
    for (const name of ['claude-code', 'antigravity-client', 'claude-ai']) {
      const take_over_from = (await loadProject(projectRefOf(w.repo), w.env)).pmId ?? undefined
      const env = { ...w.env, CLAUDE_CODE_SESSION_ID: 'acme-session-1' }
      const session = new McpSession({ cwd: w.repo, env, run: hostWith() })
      await session.handle({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25', clientInfo: { name } } })
      for (const named of [{}, { take_over_from }]) await session.handle({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'pm', arguments: { action: 'claim', ...named }, _meta: subagent(SUB, A) } })
      const { pmId } = await loadProject(projectRefOf(w.repo), w.env)
      assert.match(pmId!, name === 'claude-code' ? /^claude-code:acme-session-1$/ : new RegExp(`^${name}:[0-9a-f]{8}$`))
    }
  } finally {
    w.done()
  }
})

test('takeOver is the plugin\'s alone: Claude Code\'s server has no such field (T-230)', async () => {
  const named = async (session: McpSession) => {
    const { tools } = (await session.handle({ jsonrpc: '2.0', id: 1, method: 'tools/list' }))!.result as { tools: { name: string; inputSchema: { properties: Record<string, { type: string }> } }[] }
    return tools.find(tool => tool.name === 'pm')!.inputSchema.properties.takeOver?.type
  }
  assert.deepEqual([await named(new McpSession({ app: 'antigravity' }, antigravityApp())), await named(new McpSession())], ['boolean', undefined])
})
