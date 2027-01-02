/**
 * The core in the desktop app (E2, docs/design/v1-core.md 2.4, 3.2, 3.7): the desktop session's own id (local_…) is the
 * core's actor id there, the board reads the desktop app's session list as the PM's mod last kept it (its round), and
 * the core's hooks stand aside where the mod keeps each session's record. Acme data in a temporary home only.
 */
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, test } from 'node:test'

import { t } from '../../hooks/messages'
import { ANSWER_KEPT, STATUS, ago, boardText, keepAnswer, keyFile, kpiOf, projectKey, statusText } from '../../hooks/sessions'
import type { Session, Track } from '../../types'
import { ROUND_FRESH_MS, projectSessions, trackOf, withReport } from '../src/actors'
import { boardCommand } from '../src/cli'
import { runHook } from '../src/hook'
import { actorFile } from '../src/host'
import { connectionActor } from '../src/identity'
import { McpSession } from '../src/mcp'
import { ct } from '../src/messages'
import type { ProjectRef } from '../src/project'
import { projectRefOf } from '../src/project'
import { resolveProject } from './helpers'
import { changeActor, closedAtMissing, fillClosedAt, loadProject, paths } from '../src/store'
import { boardOf, ledgerTool, reportTool } from '../src/tools'
import { VERSION } from '../src/version'
import type { World } from './helpers'
import { LANGS, NOW, git, hostWith, patchFs, world } from './helpers'

const write = (file: string, data: unknown) => {
  mkdirSync(join(file, '..'), { recursive: true })
  writeFileSync(file, JSON.stringify(data, null, 2))
}

const at = (minutesAgo: number) => new Date(NOW - minutesAgo * 60_000).toISOString()

const track = (id: string, cwd: string, extra: Partial<Track>): Track => ({
  id,
  title: id,
  cwd,
  plan: [],
  recap: null,
  ask: null,
  lastPrompt: '',
  lastAnswer: '',
  turnAt: NOW - 10 * 60_000,
  planAt: NOW - 10 * 60_000,
  ...extra,
})

test("a record of the core's says a turn is under way from its prompt to its end, its first turn too (T-114 D)", () => {
  const actor = { id: 'local_gone', tool: 'claude-code', title: 'Acme coupons', cwd: '/acme', lastSeenAt: NOW }
  assert.equal(trackOf({ ...actor, promptAt: NOW - 1000 }).turnStartedAt, NOW - 1000)
  assert.equal(trackOf({ ...actor, turnAt: NOW - 5000, promptAt: NOW - 1000 }).turnStartedAt, NOW - 1000)
  assert.ok(!('turnStartedAt' in trackOf({ ...actor, promptAt: NOW - 5000, turnAt: NOW - 1000 })))
  assert.ok(!('turnStartedAt' in trackOf(actor)))
})

for (const lang of LANGS) {
  describe(`the core in the desktop app (${lang})`, () => {
    let w: World
    let ref: ProjectRef
    let legacy: string
    let list: Session[]
    const desktopEnv = (id: string) => ({ ...w.env, CLAUDE_CODE_HOST_SESSION_ID: id, CLAUDE_CODE_ENTRYPOINT: 'claude-desktop' })

    beforeEach(async () => {
      w = world(lang, { legacy: true })
      ref = (await resolveProject(w.repo))!
      legacy = join(w.home, '.claude', 'project-pm')
      const session = (id: string, title: string, cwd: string, minutesAgo: number, isRunning = false): Session => ({ id, title, cwd, isRunning, lastActivityAt: at(minutesAgo), isPinned: false, hasOpenPr: false })
      list = [
        session('local_ask', 'Retire v1 coupon fields', w.repo, 12),
        session('local_run', 'Monthly payouts reconciliation', w.repo, 1, true),
        session('local_word', 'Fix the typo in order emails', join(w.repo, '.claude', 'worktrees', 'typo'), 20),
        session('local_other', 'Weather app', join(w.root, 'weather-app'), 5),
      ]
      // The PM's mod: its round (the desktop app's list, last words, CI, push) and each session's track.
      write(join(legacy, 'rounds', 'local_pm.json'), {
        sessions: { list, fetchedAt: NOW, error: null },
        lastWords: { local_word: { said: 'Fixed "recieve" in 3 templates. Ship it now or wait for the release?', isAsking: true, isWaiting: false, activity: at(20), error: null } },
        ciChecks: {},
        pushChecks: {},
      })
      write(join(legacy, 'sessions', 'local_ask.json'), track('local_ask', w.repo, { title: 'Retire v1 coupon fields', ask: 'Drop the coupon_v1 columns in this release, or keep them read-only until 0.9?' }))
      write(join(legacy, 'sessions', 'local_pm.json'), {
        ...track('local_pm', w.repo, { title: 'acme-shop · PM' }),
        agents: [{ id: 'a1b2c3', description: 'T-02 Add alt text to product images', item: 2, type: 'general-purpose', isolated: true, state: 'running', startedAt: NOW - 180_000 }],
      })
      write(join(legacy, 'projects', `${keyFile(projectKey(ref.path))}.json`), {
        key: ref.key,
        name: ref.name,
        path: ref.path,
        pmId: 'local_pm',
        isDismissed: false,
        nextId: 3,
        ledger: [
          { id: 1, text: 'Fix the typo in order emails', owner: 'local_word', status: 'open', note: '', createdAt: NOW - 3_600_000, updatedAt: NOW - 3_600_000 },
          { id: 2, text: 'Add alt text to product images', owner: 'agent:a1b2c3', status: 'open', note: '', createdAt: NOW - 3_600_000, updatedAt: NOW - 3_600_000 },
        ],
      })
    })
    afterEach(() => w.done())

    test('the PM’s own question, which the app’s list never holds, is counted and named for people on the web board (T-308)', async () => {
      const file = join(legacy, 'sessions', 'local_pm.json')
      const quiet = (await boardOf(w.ctx('local_pm'), ref, false)).json
      const asks = (extra: Partial<Track>) => write(file, { ...(JSON.parse(readFileSync(file, 'utf8')) as Track), ...extra })
      for (const extra of [
        { asked: { text: 'Ship T-01 today?', options: [], at: NOW } },
        { asked: null, lastAnswer: keepAnswer('QUESTION: Ship T-01 today?\n- Today :: customers see it tonight\n- Monday :: nothing changes', ANSWER_KEPT) },
      ] as Partial<Track>[]) {
        asks(extra)
        const { json, text } = await boardOf(w.ctx('local_pm'), ref, false)
        assert.equal(json.pane.kpi.asking, quiet.pane.kpi.asking + 1)
        assert.equal(json.attention.filter(one => one.text.includes('Ship T-01 today?')).length, 1)
        // The PM itself is not told what it asked.
        assert.ok(!text.includes('Ship T-01 today?'))
      }
      asks({ asked: null, lastAnswer: 'Two are done.' })
      assert.equal((await boardOf(w.ctx('local_pm'), ref, false)).json.pane.kpi.asking, quiet.pane.kpi.asking)
    })

    test('an MCP connection in the desktop app is its session (local_…), as the mod knows it; elsewhere as before', async () => {
      assert.equal(connectionActor('claude-code', desktopEnv('local_pm')), 'local_pm')
      assert.equal(connectionActor('claude-code', { CLAUDE_CODE_SESSION_ID: 'abc123-def' }), 'claude-code:abc123-def')
      // Not a desktop id: never taken.
      assert.equal(connectionActor('claude-code', { CLAUDE_CODE_HOST_SESSION_ID: '../evil', CLAUDE_CODE_SESSION_ID: 'abc123-def' }), 'claude-code:abc123-def')
      const session = new McpSession({ cwd: w.repo, env: desktopEnv('local_new'), run: hostWith(), now: () => NOW })
      await session.handle({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', clientInfo: { name: 'claude-code' } } })
      await session.handle({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'pm', arguments: { action: 'claim', take_over_from: 'local_pm', by_mod: true } } })
      assert.equal((await loadProject(ref, w.env)).pmId, 'local_new')
    })

    test('the board lists the desktop app\'s sessions from the PM\'s round, as the mod\'s board does', async () => {
      const { text, json } = await boardOf(w.ctx('local_pm'), ref, false)
      const byId = Object.fromEntries(json.actors.map(a => [a.id, a.status]))
      assert.deepEqual(byId, { local_ask: 'asking', local_run: 'running', local_word: 'asking' })
      // The same Sessions section the mod's own board writes from the same list.
      const found = await projectSessions(ref, ['local_word'], w.env, 'local_pm', NOW)
      const mods = boardText({ project: { name: ref.name, path: ref.path }, sessions: found.sessions, everyone: found.everyone, tracks: found.tracks, words: found.words, ledger: (await loadProject(ref, w.env)).ledger, agents: found.agents, now: NOW, isIncludingDone: false })
      const section = (board: string) => board.slice(board.indexOf('## Sessions'))
      assert.equal(section(text), section(mods))
      assert.ok(text.includes('Retire v1 coupon fields'))
      assert.ok(!text.includes('Weather app'))
      // The PM's agents, from its track.
      assert.deepEqual(json.agents.map(a => (a as { id: string }).id), ['a1b2c3'])
      // The pane's figures and looks, for the web board to draw alike (T-44): kpiOf over the same statuses, STATUS colors.
      assert.deepEqual(json.pane.kpi, kpiOf(json.actors.map(a => a.status), found.agents))
      assert.deepEqual(json.pane.kpi, { running: 2, runningAgents: 1, asking: 2, open: 0 })
      assert.equal(json.pane.words.kpiAsking, t('pane.kpiAsking'))
      for (const actor of json.actors) assert.equal(actor.look, STATUS[actor.status].color)
      assert.deepEqual(json.agentCards.map(c => [c.name, c.look, c.isRunning]), [['T-02 Add alt text to product images', STATUS.running.color, true]])
      const ask = json.actors.find(a => a.id === 'local_ask')!
      assert.equal(ask.summary, t('pane.question', { text: 'Drop the coupon_v1 columns in this release, or keep them read-only until 0.9?' }))
    })

    test('an ended QA agent folds away once its own work item is closed after it ended (T-49)', async () => {
      const file = join(legacy, 'sessions', 'local_pm.json')
      const qa = { id: 'q7', description: 'T-01 QA (7th)', item: 1, type: 'Explore', isolated: false, state: 'failed', result: '[fail] no repro test', startedAt: NOW - 7_200_000, endedAt: NOW - 7_000_000 }
      write(file, { ...track('local_pm', w.repo, { title: 'acme-shop · PM' }), agents: [qa] })
      const projectFile = join(legacy, 'projects', `${keyFile(projectKey(ref.path))}.json`)
      const project = (status: string, updatedAt: number) =>
        write(projectFile, { key: ref.key, name: ref.name, path: ref.path, pmId: 'local_pm', isDismissed: false, nextId: 2, ledger: [{ id: 1, text: 'Fix the typo in order emails', owner: 'local_word', status, note: '', createdAt: NOW - 9_000_000, updatedAt }] })
      const failed = t('board.attention.agentFailed', { name: 'T-01 QA (7th)', line: '[fail] no repro test' })
      const listed = async () => (await boardOf(w.ctx('local_pm'), ref, false)).text.includes(failed)
      project('open', NOW - 3_600_000)
      assert.equal(await listed(), true)
      // Closed before it ended: its own end says more.
      project('done', NOW - 8_000_000)
      assert.equal(await listed(), true)
      project('done', NOW - 3_600_000)
      assert.equal(await listed(), false)
      project('dropped', NOW - 3_600_000)
      assert.equal(await listed(), false)
    })

    test('a round older than the desktop app\'s refresh counts nobody as running', async () => {
      const file = join(legacy, 'rounds', 'local_pm.json')
      const old = new Date(Date.now() - ROUND_FRESH_MS - 60_000)
      utimesSync(file, old, old)
      const { json } = await boardOf(w.ctx('local_pm', { now: () => Date.now() }), ref, false)
      assert.notEqual(json.actors.find(a => a.id === 'local_run')?.status, 'running')
    })

    test('a close waits on a desktop owner the round says is asking the person', async () => {
      const out = await ledgerTool(w.ctx('local_pm'), { action: 'update', id: 1, status: 'done', qa: 'skip', qa_note: 'docs only', qa_by: 'local_pm' })
      assert.ok(out.text.includes(t('blocker.why.asking')), out.text)
      assert.equal((await loadProject(ref, w.env)).ledger[0]!.status, 'open')
    })

    test('a close never goes by a status only held while its owner\'s transcript is read again (T-100)', async () => {
      // local_word, last shown as ended, got a follow-up that died on an error; the PM's round holds "ended" (or
      // "running") on its last word while it reads the transcript again: unreadable, or read before the error is in it.
      const words = {
        unreadable: { said: '', isAsking: false, isWaiting: false, activity: at(20), error: 'not connected' },
        early: { said: 'OK, adding the field.', isAsking: false, isWaiting: false, activity: at(20), error: null },
      }
      write(join(legacy, 'sessions', 'local_word.json'), track('local_word', join(w.repo, '.claude', 'worktrees', 'typo'), { title: 'Fix the typo in order emails', report: { status: 'done', summary: 'Fixed the typo in 3 templates.' }, reportAt: NOW - 3_600_000, turnAt: NOW - 20 * 60_000, endedInError: true }))
      for (const read of ['unreadable', 'early'] as const) {
        for (const status of ['done', 'running']) {
          write(join(legacy, 'rounds', 'local_pm.json'), {
            sessions: { list, fetchedAt: NOW, error: null },
            lastWords: { local_word: { ...words[read], held: { status, activity: at(20), at: NOW - 30_000 } } },
            ciChecks: {},
            pushChecks: {},
          })
          // Held as shown on the board, but not delivered: its item does not read as awaiting QA.
          const { text } = await boardOf(w.ctx('local_pm'), ref, false)
          assert.ok(!/^- \[[^\]]*QA\] T-01/m.test(text), `${read}, held ${status}: ${text}`)
          const out = await ledgerTool(w.ctx('local_pm'), { action: 'update', id: 1, status: 'done', qa: 'skip', qa_note: 'docs only', qa_by: 'local_pm' })
          assert.ok(out.text.includes(t('blocker.why.unread')), `${read}, held ${status}: ${out.text}`)
          assert.equal((await loadProject(ref, w.env)).ledger[0]!.status, 'open', `${read}, held ${status}`)
        }
      }
    })

    test('a work item does not close while a usage limit has its owner stopped midway, and says when it resets; it does once the owner ended normally or changed (T-106)', async () => {
      const typo = join(w.repo, '.claude', 'worktrees', 'typo')
      const round = (said: string) =>
        write(join(legacy, 'rounds', 'local_pm.json'), {
          sessions: { list, fetchedAt: NOW, error: null },
          lastWords: { local_word: { said, isAsking: false, isWaiting: false, isError: true, activity: at(20), error: null } },
          ciChecks: {},
          pushChecks: {},
        })
      const stopped = (endedInError: boolean) =>
        write(join(legacy, 'sessions', 'local_word.json'), track('local_word', typo, { title: 'Fix the typo in order emails', plan: [{ content: 'Fix 3 templates', status: endedInError ? 'in_progress' : 'completed' }], turnAt: NOW - 20 * 60_000, endedInError }))
      const close = (extra: object = {}) => ledgerTool(w.ctx('local_pm'), { action: 'update', id: 1, status: 'done', qa: 'skip', qa_note: 'docs only', qa_by: 'local_pm', ...extra })
      const status = async () => (await loadProject(ref, w.env)).ledger[0]!.status
      const said = lang === 'en' ? 'was stopped midway by a usage limit' : '被用量上限打斷，工作停在半途'
      stopped(true)
      round("You've hit your weekly limit")
      const noTime = await close()
      assert.ok(noTime.text.includes(said) && !noTime.text.includes('3pm (Asia/Taipei)'), noTime.text)
      assert.equal(await status(), 'open')
      round("You've hit your 5-hour limit · resets 3pm (Asia/Taipei)")
      const refused = await close()
      assert.ok(refused.text.includes(lang === 'en' ? `${said}; it resumes after 3pm (Asia/Taipei)` : `${said}，3pm (Asia/Taipei) 後可續`), refused.text)
      assert.equal(await status(), 'open')
      // Another owner, whom nobody knows of any more: closed as before.
      await ledgerTool(w.ctx('local_pm'), { action: 'update', id: 1, owner: 'local_next' })
      await close()
      assert.equal(await status(), 'done')
      // Its own again, and it went on and ended normally: closed as before.
      await ledgerTool(w.ctx('local_pm'), { action: 'update', id: 1, status: 'open', owner: 'local_word' })
      await close()
      assert.equal(await status(), 'open')
      stopped(false)
      await close()
      assert.equal(await status(), 'done')
    })

    test('a refused close says why its owner is unfinished: an error, its report, its delivery line or its steps (T-112)', async () => {
      const typo = join(w.repo, '.claude', 'worktrees', 'typo')
      const zh = lang !== 'en'
      const left: Track['plan'] = [{ content: 'Fix 3 templates', status: 'pending' }]
      const error = zh ? '因錯誤中斷，工作停在半途' : 'was stopped midway by an error'
      const rows: [string, Partial<Track>, string?][] = [
        [zh ? `${error}（API Error: 529 Overloaded）。` : `${error} (API Error: 529 Overloaded).`, { plan: left, lastAnswer: 'Next template.', endedInError: true }, 'API Error: 529 Overloaded'],
        // Which error could not be read.
        [zh ? `${error}（最後回報：Next template.）。` : `${error} (last report: Next template.).`, { lastAnswer: 'Next template.', endedInError: true }],
        [zh ? '回報工作還在進行中（最後回報：[in_progress] 1 of 3 fixed）' : 'reported its work is still in progress (last report: [in_progress] 1 of 3 fixed)', { plan: left, report: { status: 'in_progress', summary: '1 of 3 fixed' }, reportAt: NOW - 1_200_000 }],
        [zh ? '回報工作卡住了（最後回報：[blocked] No access）' : 'reported its work is blocked (last report: [blocked] No access)', { report: { status: 'blocked', summary: 'No access' }, reportAt: NOW - 1_200_000 }],
        [zh ? '最後的交付狀態寫著進行中' : 'ended with a delivery line that says in progress', { plan: left, lastAnswer: zh ? '改了一個。\n交付狀態：進行中' : 'One fixed.\nDelivery: in progress' }],
        [zh ? '最後的交付狀態寫著卡住' : 'ended with a delivery line that says stuck', { lastAnswer: zh ? '缺權限。\n交付狀態：卡住' : 'No access.\nDelivery: stuck' }],
        [zh ? '任務清單仍有未完成步驟（最後回報：One fixed.）' : 'has steps left on its task list (last report: One fixed.)', { plan: left, lastAnswer: 'One fixed.' }],
      ]
      for (const [want, extra, said] of rows) {
        write(join(legacy, 'rounds', 'local_pm.json'), {
          sessions: { list, fetchedAt: NOW, error: null },
          lastWords: said ? { local_word: { said, isAsking: false, isWaiting: false, isError: true, activity: at(20), error: null } } : {},
          ciChecks: {},
          pushChecks: {},
        })
        write(join(legacy, 'sessions', 'local_word.json'), track('local_word', typo, { title: 'Fix the typo in order emails', turnAt: NOW - 20 * 60_000, endedInError: false, ...extra }))
        const out = await ledgerTool(w.ctx('local_pm'), { action: 'update', id: 1, status: 'done', qa: 'skip', qa_note: 'docs only', qa_by: 'local_pm' })
        assert.ok(out.text.includes(want), `${want}\n${out.text}`)
        assert.equal((await loadProject(ref, w.env)).ledger[0]!.status, 'open', want)
      }
    })

    test('a report a desktop session made through the core shows on its card, over the mod\'s older track', async () => {
      await changeActor('local_ask', () => ({ id: 'local_ask', tool: 'claude-code', title: '', cwd: w.repo, projectKey: ref.key, lastSeenAt: NOW, report: { status: 'done', summary: 'Dropped the coupon_v1 columns; migrations pass.' }, reportAt: NOW - 60_000 }), w.env)
      const { json } = await boardOf(w.ctx('local_pm'), ref, false)
      const card = json.actors.find(a => a.id === 'local_ask')!
      assert.equal(card.said, 'Dropped the coupon_v1 columns; migrations pass.')
      assert.equal(card.title, 'Retire v1 coupon fields')
    })

    test('without a desktop PM nothing of the mod\'s round is read', async () => {
      const found = await projectSessions(ref, [], w.env, 'claude-code:pm1', NOW)
      assert.deepEqual(found.everyone, [])
    })

    // ── T-59: archived sessions, and work already closed, are not counted ──

    /** The text board's counts line for these statuses, as the board writes it. */
    const countsOf = (statuses: string[]) => {
      const n = (s: string) => statuses.filter(one => one === s).length

      return t('board.counts', { total: statuses.length, asking: n('asking'), failed: n('failed'), limit: n('limit'), ci: n('ci'), unreleased: n('unreleased'), open: n('open'), running: n('running'), waiting: n('waiting'), done: n('done'), stale: n('stale') })
    }
    const projectFile = () => join(legacy, 'projects', `${keyFile(projectKey(ref.path))}.json`)
    const ledgerOf = (ledger: unknown[], nextId = 20) => write(projectFile(), { key: ref.key, name: ref.name, path: ref.path, pmId: 'local_pm', isDismissed: false, nextId, ledger })
    /** A work item, closed (done or dropped) at `updatedAt` unless `closedAt` says otherwise (null: closed before T-59 kept the time). */
    const item = (id: number, owner: string | null, status: string, updatedAt: number, text = `Item ${id}`, closedAt: number | null = updatedAt) => ({
      id,
      text,
      owner,
      status,
      note: '',
      createdAt: NOW - 9_000_000,
      updatedAt,
      ...(status !== 'open' && closedAt !== null ? { closedAt } : {}),
    })
    /** The PM's round with this list instead, its last words and checks kept. */
    const roundOf = (sessions: Session[]) => {
      const file = join(legacy, 'rounds', 'local_pm.json')
      write(file, { ...JSON.parse(readFileSync(file, 'utf8')), sessions: { list: sessions, fetchedAt: NOW, error: null } })
    }
    const listed = (id: string, title: string, minutesAgo: number): Session => ({ id, title, cwd: w.repo, isRunning: false, lastActivityAt: at(minutesAgo), isPinned: false, hasOpenPr: false })
    const reported = (id: string, title: string, status: string, summary: string, when: number) =>
      changeActor(id, () => ({ id, tool: 'claude-code', title, cwd: w.repo, projectKey: ref.key, lastSeenAt: when, report: { status, summary } as never, reportAt: when }), w.env)

    test('a desktop session the app no longer lists (archived) is not counted, on the text board, the web board and its figures (T-59)', async () => {
      // Reported through the core, then archived: the app's list (the PM's round, fetched at NOW) leaves them out.
      await reported('local_gone_ask', 'Old coupon question', 'waiting_user', 'Keep coupon_v1 read-only, or drop it?', NOW - 3 * 3_600_000)
      await reported('local_gone_rel', 'Old payouts release', 'waiting_release', 'Payouts fix committed (3fa1c2e); waiting for the release.', NOW - 2 * 3_600_000)
      await reported('local_gone_wip', 'Old search filters', 'in_progress', 'Half the filters done.', NOW - 3_600_000)
      // One that reported after the list was fetched: the app may not list it yet, so it still counts.
      await reported('local_newer', 'Brand-new invoices session', 'waiting_user', 'PDF or CSV for the invoices export?', NOW + 60_000)
      const { text, peopleText, json } = await boardOf(w.ctx('local_pm'), ref, false)
      const byId = Object.fromEntries(json.actors.map(a => [a.id, a.status]))
      assert.deepEqual(byId, { local_ask: 'asking', local_run: 'running', local_word: 'asking', local_newer: 'asking' })
      assert.deepEqual(json.pane.kpi, { running: 2, runningAgents: 1, asking: 3, open: 0 })
      // The text board counts what the web board and the pane count.
      for (const board of [text, peopleText]) {
        assert.ok(board.includes(countsOf(json.actors.map(a => a.status))), board)
        for (const title of ['Old coupon question', 'Old payouts release', 'Old search filters']) assert.ok(!board.includes(title), `${title} in\n${board}`)
        assert.ok(board.includes('Brand-new invoices session'))
      }
      assert.ok(!json.attention.some(line => /Old (coupon|payouts|search)/.test(line.text)))
    })

    test('a session whose work items were all closed after its last report is not waiting on you nor unfinished; one that spoke after the close is (T-59)', async () => {
      roundOf([...list, listed('local_named', 'Export columns', 30), listed('local_after', 'Refund rules', 30), listed('local_wip', 'Order search', 30), listed('local_mine', 'Gift cards', 30)])
      // local_ask asked (its track, turn 10 minutes ago); its item was closed 1 minute ago.
      // local_named owns nothing: its report names T-04, done (by an agent) after the report.
      await reported('local_named', 'Export columns', 'waiting_user', 'T-04: keep the old CSV columns or rename them?', NOW - 30 * 60_000)
      // local_after asked again after its item was closed: still waiting on you.
      await reported('local_after', 'Refund rules', 'waiting_user', 'T-05 reopened? The refund cap still looks wrong.', NOW - 30 * 60_000)
      // local_wip stopped midway; its work was taken over and dropped since.
      await reported('local_wip', 'Order search', 'in_progress', 'Search by SKU half done (T-06).', NOW - 30 * 60_000)
      // local_mine still owns an open item: still waiting on you.
      await reported('local_mine', 'Gift cards', 'waiting_user', 'T-07: one gift card per order, or many?', NOW - 30 * 60_000)
      const wip = { ...item(6, 'agent:z9', 'dropped', NOW - 5 * 60_000), formerOwners: ['local_wip'] }
      ledgerOf([item(1, 'local_word', 'open', NOW - 3_600_000), item(3, 'local_ask', 'done', NOW - 60_000), item(4, 'agent:z8', 'done', NOW - 5 * 60_000), item(5, 'local_after', 'done', NOW - 2 * 3_600_000), wip, item(7, 'local_mine', 'open', NOW - 3_600_000)])
      const { text, peopleText, json } = await boardOf(w.ctx('local_pm'), ref, false)
      const byId = Object.fromEntries(json.actors.map(a => [a.id, a.status]))
      assert.equal(byId.local_ask, 'done')
      assert.equal(byId.local_named, 'done')
      assert.equal(byId.local_wip, 'done')
      assert.equal(byId.local_after, 'asking')
      assert.equal(byId.local_mine, 'asking')
      assert.equal(byId.local_word, 'asking')
      assert.deepEqual(json.pane.kpi, kpiOf(json.actors.map(a => a.status), json.agents as never))
      assert.equal(json.pane.kpi.asking, 3)
      assert.equal(json.pane.kpi.open, 0)
      for (const board of [text, peopleText]) {
        assert.ok(board.includes(countsOf(json.actors.map(a => a.status))), board)
        const attention = board.slice(board.indexOf(t('board.section.attention')), board.indexOf(t('board.section.items')))
        for (const title of ['Retire v1 coupon fields', 'Export columns', 'Order search']) assert.ok(!attention.includes(title), `${title} in\n${attention}`)
        for (const title of ['Refund rules', 'Gift cards']) assert.ok(attention.includes(title), `${title} not in\n${attention}`)
      }
    })

    test('a hand-over whose new session was started, or whose work items are done, is not one to start; a real one is (T-59)', async () => {
      const handoff = (title: string, prompt = `Hand-over: read the notes at C:/notes/${title}.md and carry on.`) => ({ title, prompt, at: NOW - 2 * 3_600_000 })
      write(join(legacy, 'sessions', 'local_pm.json'), {
        ...track('local_pm', w.repo, { title: 'acme-shop · PM' }),
        pendingHandoffs: [
          handoff('Coupon cleanup, round 2'),
          handoff('T-08 search filters, round 2'),
          handoff('Old reports, round 2'),
          handoff('T-09 invoices, round 2'),
          handoff('Price rules, round 2'),
        ],
      })
      // Started since: listed by the app, or archived already (the core still knows its report).
      roundOf([...list, listed('local_coupon2', 'Coupon cleanup, round 2', 30)])
      await reported('local_reports2', 'Old reports, round 2', 'done', 'Reports moved to the new page.', NOW - 3_600_000)
      ledgerOf([item(1, 'local_word', 'open', NOW - 3_600_000), item(8, 'agent:z8', 'done', NOW - 3_600_000), item(9, null, 'open', NOW - 3_600_000)])
      const { text, peopleText, json } = await boardOf(w.ctx('local_pm'), ref, false)
      const pending = (title: string) => t('board.attention.handoffPending', { title })
      for (const board of [text, peopleText]) {
        for (const title of ['Coupon cleanup, round 2', 'T-08 search filters, round 2', 'Old reports, round 2']) assert.ok(!board.includes(pending(title)), `${title} in\n${board}`)
        for (const title of ['T-09 invoices, round 2', 'Price rules, round 2']) assert.ok(board.includes(pending(title)), `${title} not in\n${board}`)
      }
      assert.deepEqual(json.attention.filter(line => line.text === pending('T-09 invoices, round 2') || line.text === pending('Price rules, round 2')).length, 2)
    })

    test('a question asked after the close stays, however the closed item was edited since; a code the ledger lacks, or open work in another project, keeps it (T-59 QA)', async () => {
      const ids = ['local_p0', 'local_p1', 'local_p2', 'local_p3', 'local_p4', 'local_p6']
      roundOf([...list, ...ids.map(id => listed(id, `Probe ${id}`, 20))])
      // P1: asked, then its item was closed: not waiting on you.
      await reported('local_p1', 'Probe local_p1', 'waiting_user', 'Keep the old banner or drop it?', NOW - 30 * 60_000)
      // P0: its item was closed before closings kept their time: nothing says when, so it still shows.
      await reported('local_p0', 'Probe local_p0', 'waiting_user', 'Keep the old footer or drop it?', NOW - 30 * 60_000)
      // P2: asked 20 minutes ago; its item was closed an hour ago and its note edited 5 minutes ago.
      await reported('local_p2', 'Probe local_p2', 'waiting_user', 'The refund page needs a new rule: cap or no cap?', NOW - 20 * 60_000)
      // P3: names T-13 (closed since) and T-61, which this project's ledger does not hold.
      await reported('local_p3', 'Probe local_p3', 'waiting_user', 'T-13 is done. Shall I start T-61 next?', NOW - 30 * 60_000)
      // P4: its item here was closed since, but it owns an open one in another project.
      await reported('local_p4', 'Probe local_p4', 'waiting_user', 'Shared price helper: round up or down?', NOW - 30 * 60_000)
      const weather = projectRefOf(join(w.root, 'weather-app'))
      write(join(legacy, 'projects', `${keyFile(weather.key)}.json`), { key: weather.key, name: weather.name, path: weather.path, pmId: null, isDismissed: false, nextId: 4, ledger: [item(3, 'local_p4', 'open', NOW - 3_600_000)] })
      ledgerOf([
        item(1, 'local_word', 'open', NOW - 3_600_000),
        item(15, 'local_p1', 'done', NOW - 5 * 60_000),
        item(16, 'local_p0', 'done', NOW - 5 * 60_000, 'Item 16', null),
        { ...item(11, 'local_p2', 'done', NOW - 5 * 60_000, 'Item 11', NOW - 60 * 60_000), note: 'Edited after the close.' },
        item(13, 'agent:z8', 'done', NOW - 5 * 60_000),
        item(14, 'local_p4', 'done', NOW - 5 * 60_000),
        item(12, 'local_p6', 'done', NOW - 60 * 60_000),
      ])
      // P6: reports a new question through the core with a commit of its done item: the item's update is the report's own time.
      const sha = w.commit('banner.txt', 'new banner', 'Swap the banner')
      await reportTool(w.ctx('local_p6'), { status: 'waiting_user', summary: 'The banner is swapped; keep the old one as a fallback?', commit: sha, item: 12, title: 'Probe local_p6' })
      assert.ok((await loadProject(ref, w.env)).ledger.find(i => i.id === 12)!.updatedAt >= NOW, 'the report attached its commit to T-12')
      const { text, peopleText, json } = await boardOf(w.ctx('local_pm'), ref, false)
      const byId = Object.fromEntries(json.actors.map(a => [a.id, a.status]))
      assert.deepEqual(
        ids.map(id => [id, byId[id]]),
        [
          ['local_p0', 'asking'],
          ['local_p1', 'done'],
          ['local_p2', 'asking'],
          ['local_p3', 'asking'],
          ['local_p4', 'asking'],
          ['local_p6', 'asking'],
        ],
      )
      assert.deepEqual(json.pane.kpi, kpiOf(json.actors.map(a => a.status), json.agents as never))
      for (const board of [text, peopleText]) assert.ok(board.includes(countsOf(json.actors.map(a => a.status))), board)
    })

    test('the ledger keeps when an item was closed: set on done or dropped, kept through edits, gone on reopening (T-59 QA)', async () => {
      ledgerOf([item(1, 'local_word', 'open', NOW - 3_600_000), item(17, null, 'open', NOW - 3_600_000)])
      const ctx = w.ctx('local_pm')
      const closedAt = async () => (await loadProject(ref, w.env)).ledger.find(i => i.id === 17)!.closedAt
      await ledgerTool(ctx, { action: 'update', id: 17, status: 'done', qa: 'skip', qa_note: 'docs only', qa_by: 'local_pm' })
      assert.equal(await closedAt(), NOW)
      w.advance(60_000)
      await ledgerTool(w.ctx('local_pm'), { action: 'update', id: 17, note: 'A later note.' })
      assert.equal(await closedAt(), NOW)
      await ledgerTool(w.ctx('local_pm'), { action: 'update', id: 17, status: 'dropped' })
      assert.equal(await closedAt(), NOW + 60_000)
      await ledgerTool(w.ctx('local_pm'), { action: 'update', id: 17, status: 'open' })
      assert.equal(await closedAt(), undefined)
    })

    test('the PM, a list that came back empty, and a session older than a full list are never taken as archived (T-59 QA)', async () => {
      // The PM has a record of its own in the core; the list never holds it. Its open item still names it.
      await changeActor('local_pm', () => ({ id: 'local_pm', tool: 'claude-code', title: 'acme-shop · PM', cwd: w.repo, projectKey: ref.key, lastSeenAt: NOW - 3 * 3_600_000 }), w.env)
      ledgerOf([item(1, 'local_word', 'open', NOW - 3_600_000), item(18, 'local_pm', 'open', NOW - 3_600_000, 'Write the release notes')])
      const lost = t('board.attention.lost', { code: 'T-18', text: 'Write the release notes', owner: 'local_pm' })
      assert.ok(!(await boardOf(w.ctx('local_pm'), ref, false)).text.includes(lost))
      // A list that came back empty says nothing of who was archived.
      await reported('local_quiet', 'Quiet coupon question', 'waiting_user', 'Keep coupon_v1 read-only, or drop it?', NOW - 3 * 3_600_000)
      roundOf([])
      assert.equal((await boardOf(w.ctx('local_pm'), ref, false)).json.actors.find(a => a.id === 'local_quiet')?.status, 'asking')
      // A full list (the newest 100): one older than its oldest may only be past the limit; one newer and missing is archived.
      const elsewhere = join(w.root, 'weather-app')
      roundOf(Array.from({ length: 100 }, (_, i) => ({ ...listed(`local_w${i}`, `Weather ${i}`, i + 1), cwd: elsewhere })))
      await reported('local_newer_gone', 'Archived search question', 'waiting_user', 'Search by SKU or by name?', NOW - 30 * 60_000)
      const byId = Object.fromEntries((await boardOf(w.ctx('local_pm'), ref, false)).json.actors.map(a => [a.id, a.status]))
      assert.equal(byId.local_quiet, 'asking')
      assert.equal(byId.local_newer_gone, undefined)
    })

    test('sessions archived after their work item went to an agent and closed (no closedAt: an older core closed it) are not counted while the app no longer lists them (T-74)', async () => {
      // Each reported through the core before it was archived: one handing over midway, one done but not released.
      const holding = (id: string, title: string, report: Record<string, string>, when: number) =>
        changeActor(id, () => ({ id, tool: 'claude-code', title, cwd: w.repo, projectKey: ref.key, lastSeenAt: when, report: report as never, reportAt: when }), w.env)
      await holding('local_t74_wip', '', { status: 'in_progress', summary: '[hand-over, 4f1e2a7] T-41 gift-card field is on its branch; the shop owner has yet to try it at checkout.', commit: '4f1e2a7' }, NOW - 2 * 24 * 3_600_000)
      await holding('local_t74_rel', 'T-41 gift cards, round 2', { status: 'done', delivery: 'pending', summary: '[hand-over, 7c9b0d3] T-41 review notes on the gift-card field are answered; ready to ship.', commit: '7c9b0d3' }, NOW - 2 * 24 * 3_600_000 + 3_600_000)
      // T-41 went to an agent and was closed after both, by a core that kept no closedAt.
      ledgerOf([item(1, 'local_word', 'open', NOW - 3_600_000), { ...item(41, 'agent:z41', 'done', NOW - 2 * 24 * 3_600_000 + 2 * 3_600_000, 'Gift-card field at checkout', null), formerOwners: ['local_t74_wip', 'local_t74_rel'] }], 42)
      const titles = ['local_t74_wip', 'T-41 gift cards, round 2']
      const attentionOf = (board: string) => board.slice(board.indexOf(t('board.section.attention')), board.indexOf(t('board.section.items')))
      // Archived: the app's list (the PM's round, 4 sessions, fetched at NOW) leaves both out.
      const gone = await boardOf(w.ctx('local_pm'), ref, false)
      const byId = Object.fromEntries(gone.json.actors.map(a => [a.id, a.status]))
      assert.equal(byId.local_t74_wip, undefined)
      assert.equal(byId.local_t74_rel, undefined)
      assert.deepEqual(gone.json.pane.kpi, kpiOf(gone.json.actors.map(a => a.status), gone.json.agents as never))
      assert.equal(gone.json.pane.kpi.open, 0)
      for (const board of [gone.text, gone.peopleText]) {
        assert.ok(board.includes(countsOf(gone.json.actors.map(a => a.status))), board)
        for (const title of titles) assert.ok(!attentionOf(board).includes(title), `${title} in\n${board}`)
      }
      assert.ok(!gone.json.attention.some(line => titles.some(title => line.text.includes(title))))
      // Still listed, the same reports would count: the round's list is what tells them archived.
      roundOf([...list, listed('local_t74_wip', '', 60), listed('local_t74_rel', 'T-41 gift cards, round 2', 60)])
      const shown = Object.fromEntries((await boardOf(w.ctx('local_pm'), ref, false)).json.actors.map(a => [a.id, a.status]))
      assert.deepEqual([shown.local_t74_wip, shown.local_t74_rel], ['open', 'unreleased'])
    })

    test('a core older than the one the settings now start says so on the board the PM calls, over MCP and on the command line (T-74)', async () => {
      const logFile = paths(w.env).installLog
      const logWith = (version: string) => write(logFile, { version, entries: [{ kind: 'mcp', command: [join(w.home, '.project-pm', 'bin', `project-pm-${version}.exe`), 'mcp'], at: NOW }] })
      // What the PM's session gets from its own MCP server: a tools/call of board.
      const viaMcp = async () => {
        const session = new McpSession({ cwd: w.repo, env: desktopEnv('local_pm'), run: hostWith(), now: () => NOW })
        await session.handle({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', clientInfo: { name: 'claude-code' } } })
        const out = (await session.handle({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'board', arguments: {} } })) as { result: { content: { text: string }[] } }

        return out.result.content.map(c => c.text).join('\n')
      }
      const viaCli = async () => (await boardCommand(w.ctx('cli'), [])).text
      const outdated = (configured: string) => ct('board.coreOutdated', { running: VERSION, configured })
      // Updated since this program started (its session was opened before): every board it answers says so.
      logWith('99.0.0')
      // Each answer in the language its call set (the MCP server and the command line take the system's): read in it.
      for (const call of [viaMcp, viaCli, async () => (await boardOf(w.ctx('local_pm'), ref, false)).text]) {
        const board = await call()
        const attention = board.slice(board.indexOf(t('board.section.attention')), board.indexOf(t('board.section.items')))
        assert.ok(attention.includes(outdated('99.0.0')), board)
      }
      assert.ok((await boardOf(w.ctx('local_pm'), ref, false)).json.attention.some(line => line.text === outdated('99.0.0')))
      // The program the settings start, or an older one there: nothing to say.
      for (const version of [VERSION, '1.2.0']) {
        logWith(version)
        assert.ok(!(await viaMcp()).includes(outdated(version)))
        assert.ok(!(await viaCli()).includes(outdated(version)))
      }
    })

    test('the PM marks its own ended agent handled through the core (agent_done): every board takes it, and a wrong id, a running one or another session is refused (T-74)', async () => {
      const asked = { id: 'd15', description: 'Check old date format', item: null, type: 'Explore', isolated: false, state: 'decide', result: '[waiting_user] 312 rows use day-first dates: convert them?', startedAt: NOW - 7_200_000, endedAt: NOW - 7_000_000 }
      const file = join(legacy, 'sessions', 'local_pm.json')
      write(file, { ...track('local_pm', w.repo, { title: 'acme-shop · PM' }), agents: [asked, { id: 'a1b2c3', description: 'T-02 Add alt text to product images', item: 2, type: 'general-purpose', isolated: true, state: 'running', startedAt: NOW - 180_000 }] })
      const decide = t('board.attention.agentDecide', { name: 'Check old date format', line: asked.result })
      const shown = async () => {
        const { text, peopleText, json } = await boardOf(w.ctx('local_pm'), ref, false)

        return { inText: text.includes(decide) || peopleText.includes(decide), inJson: json.attention.some(line => line.text === decide), state: (json.agents as { id: string; state: string }[]).find(a => a.id === 'd15')?.state }
      }
      assert.deepEqual(await shown(), { inText: true, inJson: true, state: 'decide' })
      // Only the PM, only its own agents, only ended ones; each refusal says why, and nothing is written.
      const mark = (actor: string, input: Record<string, unknown>) => ledgerTool(w.ctx(actor), { action: 'agent_done', ...input })
      assert.equal((await mark('local_ask', { agent: 'd15' })).text, t('ledger.agentNotPm'))
      assert.equal((await mark('local_pm', { agent: 'd16' })).text, t('ledger.agentNotFound', { id: 'd16', known: 'd15 (Check old date format)' }))
      assert.equal((await mark('local_pm', { agent: 'a1b2c3' })).text, t('ledger.agentRunning', { id: 'a1b2c3' }))
      assert.equal((await mark('local_pm', { agent: 'd15', status: 'open' })).text, t('ledger.agentBadState'))
      assert.equal((await loadProject(ref, w.env)).agentMarks, undefined)
      const out = await mark('local_pm', { agent: 'agent:d15', status: 'dropped' })
      assert.equal(out.text, t('ledger.agentMarked', { name: 'Check old date format', state: t('agent.state.dropped') }))
      assert.deepEqual(await shown(), { inText: false, inJson: false, state: 'dropped' })
      // In both copies, where the mod's check takes it into its track for the pane.
      for (const copy of [paths(w.env).project(ref), paths(w.env).legacyProject(ref)]) assert.deepEqual(JSON.parse(readFileSync(copy, 'utf8')).agentMarks, [{ id: 'd15', state: 'dropped', at: NOW }])
      // A mark only the mod's copy holds (the mod's own ledger tool wrote it) is read too, beside the core's.
      const legacyCopy = JSON.parse(readFileSync(paths(w.env).legacyProject(ref), 'utf8'))
      write(paths(w.env).legacyProject(ref), { ...legacyCopy, agentMarks: [{ id: 'd15', state: 'done', at: NOW + 1 }] })
      assert.deepEqual((await loadProject(ref, w.env)).agentMarks, [{ id: 'd15', state: 'done', at: NOW + 1 }])
      assert.equal((await shown()).state, 'done')
    })

    test('an agent\'s item is not closed while the PM\'s record cannot be read or was damaged, and why is said (T-120)', async () => {
      const file = paths(w.env).legacySession('local_pm')
      const whole = readFileSync(file, 'utf8')
      const close = async (more: object = {}) => (await ledgerTool(w.ctx('local_pm'), { action: 'update', id: 2, status: 'done', qa: 'pass', qa_by: 'agent:q1', ...more })).text
      const isDone = async () => (await loadProject(ref, w.env)).ledger.find(i => i.id === 2)!.status === 'done'
      const cannotTell = lang === 'en' ? /whether its agent \(a1b2c3\) has delivered cannot be told: / : /無法確認負責的 Agent（a1b2c3）交付了沒有：/
      const restore = patchFs(fsp => {
        const real = fsp.readFile as unknown as (...args: unknown[]) => Promise<unknown>
        Object.assign(fsp, { readFile: async (...args: unknown[]) => (String(args[0]) === file ? Promise.reject(Object.assign(new Error('EBUSY: resource busy'), { code: 'EBUSY' })) : real(...args)) })
      })
      const shut = await close().finally(restore)
      assert.match(shut, cannotTell)
      assert.ok(shut.includes(file) && shut.includes('EBUSY: resource busy'), shut)
      assert.equal(await isDone(), false)
      // Damaged where it is.
      writeFileSync(file, whole.slice(0, 60))
      const damaged = await close()
      assert.match(damaged, cannotTell)
      assert.ok(damaged.includes(file), damaged)
      assert.equal(await isDone(), false)
      // Put aside by the PM's mod, a new one in its place, however long ago.
      const aside = `${file}.damaged-${NOW - 30 * 24 * 3_600_000}-0a1b2c`
      writeFileSync(aside, whole.slice(0, 60))
      write(file, track('local_pm', w.repo, { title: 'acme-shop · PM' }))
      const kept = await close()
      assert.match(kept, cannotTell)
      assert.ok(kept.includes(aside), kept)
      assert.equal(await isDone(), false)
      await close({ force: true, note: 'Acme said it is merged' })
      assert.equal(await isDone(), true)
    })

    for (const bytes of ['{}', '{"title":"acme-shop · PM"}']) {
      test(`an agent's item is not closed where the PM's record names no session, and it is said which file, ${bytes} (T-134)`, async () => {
        const file = paths(w.env).legacySession('local_pm')
        const whole = readFileSync(file, 'utf8')
        const close = async (more: object = {}) => (await ledgerTool(w.ctx('local_pm'), { action: 'update', id: 2, status: 'done', qa: 'pass', qa_by: 'agent:q1', ...more })).text
        const isDone = async () => (await loadProject(ref, w.env)).ledger.find(i => i.id === 2)!.status === 'done'
        const cannotTell = lang === 'en' ? /whether its agent \(a1b2c3\) has delivered cannot be told: .*was damaged/ : /無法確認負責的 Agent（a1b2c3）交付了沒有：.*壞掉過/
        writeFileSync(file, bytes)
        const { text, json } = await boardOf(w.ctx('local_pm'), ref, false)
        assert.equal(json.items.find(i => i.id === 2)!.qaShown, null)
        assert.match(text.split('\n').filter(line => line.startsWith(lang === 'en' ? '- [Agent to check] ' : '- [Agent 待確認] ')).join('\n'), cannotTell)
        const refused = await close()
        assert.match(refused, cannotTell)
        assert.ok(refused.includes(file), refused)
        assert.equal(await isDone(), false)
        // The core only reads it: the PM's mod is what keeps it aside.
        assert.equal(readFileSync(file, 'utf8'), bytes)
        // A sound record that holds no such agent lets the item go, as before.
        writeFileSync(file, whole)
        write(file, track('local_pm', w.repo, { title: 'acme-shop · PM' }))
        await close()
        assert.equal(await isDone(), true)
      })
    }

    test('the PM after a hand-over does not close the item of an agent the PM before it left at work, until it is done or merged (T-122)', async () => {
      const file = paths(w.env).legacySession('local_pm')
      const project = join(legacy, 'projects', `${keyFile(projectKey(ref.path))}.json`)
      write(project, { ...(JSON.parse(readFileSync(project, 'utf8')) as object), pmId: 'local_new' })
      const agentIs = (more: object) => write(file, { ...track('local_pm', w.repo, {}), agents: [{ id: 'a1b2c3', description: 'T-02 Add alt text', item: 2, type: 'general-purpose', isolated: true, startedAt: NOW - 180_000, ...more }] })
      const close = async (more: object = {}) => (await ledgerTool(w.ctx('local_new'), { action: 'update', id: 2, status: 'done', qa: 'pass', qa_by: 'agent:q1', ...more })).text
      const reopen = () => ledgerTool(w.ctx('local_new'), { action: 'update', id: 2, status: 'open' })
      const isDone = async () => (await loadProject(ref, w.env)).ledger.find(i => i.id === 2)!.status === 'done'
      const why = (state: 'running' | 'verify') => t('blocker.agentFormer', { why: t('blocker.agent', { name: 'T-02 Add alt text', why: t(`agent.state.${state}`) }) })
      assert.match(why('running'), lang === 'en' ? /by the record of the PM before this one/ : /前一位 PM 的紀錄/)
      agentIs({ state: 'running' })
      const held = await close()
      assert.ok(held.includes(why('running')), held)
      assert.equal(await isDone(), false)
      await close({ force: true, note: 'Acme said it is merged' })
      assert.equal(await isDone(), true)
      await reopen()
      // Committed on a branch of its own, then merged: git says so, whatever the record still says.
      git(w.repo, 'checkout', '-q', '-b', 'alt-text')
      const commit = w.commit('alt.txt', 'Acme alt text\n', 'Add alt text')
      git(w.repo, 'checkout', '-q', 'main')
      agentIs({ state: 'verify', commit: commit.slice(0, 7), endedAt: NOW - 60_000 })
      const unmerged = await close()
      assert.ok(unmerged.includes(why('verify')), unmerged)
      assert.equal(await isDone(), false)
      git(w.repo, 'merge', '-q', 'alt-text')
      await close()
      assert.equal(await isDone(), true)
      await reopen()
      agentIs({ state: 'done', endedAt: NOW - 60_000 })
      await close()
      assert.equal(await isDone(), true)
      // No record of it anywhere, and one beside it that does not read: as before.
      await reopen()
      write(file, track('local_pm', w.repo, {}))
      writeFileSync(paths(w.env).legacySession('local_ask'), '{ "id": ')
      await close()
      assert.equal(await isDone(), true)
    })

    test('the board counts an agent\'s item as delivered only where a record says so, or no record of it is anywhere (T-122)', async () => {
      const file = paths(w.env).legacySession('local_pm')
      const aside = `${file}.damaged-${NOW - 60_000}-0a1b2c`
      const agent = (id: string, more: object) => ({ id, description: 'T-02 Add alt text', item: 2, type: 'general-purpose', isolated: true, startedAt: NOW - 180_000, ...more })
      const board = async (pmId = 'local_pm') => {
        const { text, json } = await boardOf(w.ctx(pmId), ref, false)
        const tag = lang === 'en' ? '- [Agent to check] Work item T-02 "Add alt text to product images": ' : '- [Agent 待確認] 工作項目 T-02「Add alt text to product images」：'

        return { qa: json.items.find(i => i.id === 2)!.qaShown, said: text.split('\n').filter(line => line.startsWith(tag)).join('\n') }
      }
      // The PM's record holds another agent of its own, and nothing of this one: let go of, as before.
      write(file, { ...track('local_pm', w.repo, {}), agents: [agent('d4e5f6', { state: 'running' })] })
      assert.deepEqual(await board(), { qa: 'awaiting', said: '' })
      // That record began anew after it was damaged.
      writeFileSync(aside, '{ "id": ')
      const damaged = await board()
      assert.equal(damaged.qa, null)
      assert.ok(damaged.said.includes(aside), damaged.said)
      // After a hand-over: by the record of the PM before this one.
      const project = join(legacy, 'projects', `${keyFile(projectKey(ref.path))}.json`)
      write(project, { ...(JSON.parse(readFileSync(project, 'utf8')) as object), pmId: 'local_new' })
      write(join(legacy, 'sessions', 'local_new.json'), { ...track('local_new', w.repo, {}), agents: [agent('d4e5f6', { state: 'running' })] })
      w.advance(11 * 60_000)
      write(file, { ...track('local_pm', w.repo, {}), agents: [agent('a1b2c3', { state: 'running' })] })
      const former = await board('local_new')
      assert.equal(former.qa, null)
      assert.match(former.said, lang === 'en' ? /Running, by the record of the PM before this one/ : /執行中。這是前一位 PM 的紀錄/)
      // Another program's boards ask again and again: the record is not looked for each time, only after a while.
      write(file, { ...track('local_pm', w.repo, {}), agents: [agent('a1b2c3', { state: 'done' })] })
      assert.deepEqual(await board('local_new'), former)
      w.advance(11 * 60_000)
      assert.equal((await board('local_new')).said, '')
    })

    for (const where of ['listed', 'no longer listed', 'of no known list'] as const) {
      test(`a work item is not closed, nor awaiting QA, where the record of the session that owns it cannot be read (${where}, T-122)`, async () => {
        const file = paths(w.env).legacySession('local_word')
        const whole = JSON.stringify(track('local_word', w.repo, { title: 'Fix the typo in order emails', report: { status: 'done', summary: 'Fixed the typo in 3 templates.' }, reportAt: NOW - 20 * 60_000 }))
        const round = join(legacy, 'rounds', 'local_pm.json')
        if (where === 'of no known list') rmSync(round)
        else write(round, { sessions: { list: list.filter(s => where === 'listed' || s.id !== 'local_word'), fetchedAt: NOW, error: null }, lastWords: {}, ciChecks: {}, pushChecks: {} })
        const close = async () => (await ledgerTool(w.ctx('local_pm'), { action: 'update', id: 1, status: 'done', qa: 'pass', qa_by: 'agent:q1' })).text
        const reopen = async () => void (await ledgerTool(w.ctx('local_pm'), { action: 'update', id: 1, status: 'open' }))
        const isDone = async () => (await loadProject(ref, w.env)).ledger.find(i => i.id === 1)!.status === 'done'
        const board = async () => {
          const { text, json } = await boardOf(w.ctx('local_pm'), ref, false)
          const tag = lang === 'en' ? '- [Owner to check] Work item T-01 "Fix the typo in order emails": ' : '- [負責人待確認] 工作項目 T-01「Fix the typo in order emails」：'

          return { qa: json.items.find(i => i.id === 1)!.qaShown, said: text.split('\n').filter(line => line.startsWith(tag)).join('\n') }
        }
        const cannotTell = lang === 'en' ? /whether the owning session ".+" has finished cannot be told: / : /無法確認負責的 Session「.+」做完了沒有：/
        // Damaged, then held open by another program.
        writeFileSync(file, whole.slice(0, 60))
        const damaged = await board()
        assert.equal(damaged.qa, null)
        assert.match(damaged.said, cannotTell)
        assert.ok(damaged.said.includes(file), damaged.said)
        const refused = await close()
        assert.match(refused, cannotTell)
        assert.ok(refused.includes(file), refused)
        assert.equal(await isDone(), false)
        writeFileSync(file, whole)
        const restore = patchFs(fsp => {
          const real = fsp.readFile as unknown as (...args: unknown[]) => Promise<unknown>
          Object.assign(fsp, { readFile: async (...args: unknown[]) => (String(args[0]) === file ? Promise.reject(Object.assign(new Error('EBUSY: resource busy'), { code: 'EBUSY' })) : real(...args)) })
        })
        const shut = await close().finally(restore)
        assert.match(shut, cannotTell)
        assert.ok(shut.includes(file) && shut.includes('EBUSY: resource busy'), shut)
        assert.equal(await isDone(), false)
        // It reads again, and says done; and a session that never had a record holds nothing, as before.
        await close()
        assert.equal(await isDone(), true)
        await reopen()
        rmSync(file)
        assert.equal((await board()).said, '')
        await close()
        assert.equal(await isDone(), true)
      })
    }

    for (const where of ['listed', 'no longer listed'] as const) {
      test(`a work item is not closed, nor awaiting QA, where the record of the desktop session that owns it names no session (${where}, T-134)`, async () => {
        const file = paths(w.env).legacySession('local_word')
        write(join(legacy, 'rounds', 'local_pm.json'), { sessions: { list: list.filter(s => where === 'listed' || s.id !== 'local_word'), fetchedAt: NOW, error: null }, lastWords: {}, ciChecks: {}, pushChecks: {} })
        writeFileSync(file, '{}')
        const cannotTell = lang === 'en' ? /whether the owning session ".+" has finished cannot be told: its record is damaged .*Open that session/ : /無法確認負責的 Session「.+」做完了沒有：它的紀錄檔壞掉了.*請打開這個 Session/
        const close = async () => (await ledgerTool(w.ctx('local_pm'), { action: 'update', id: 1, status: 'done', qa: 'pass', qa_by: 'agent:q1' })).text
        const isDone = async () => (await loadProject(ref, w.env)).ledger.find(i => i.id === 1)!.status === 'done'
        const { text, json } = await boardOf(w.ctx('local_pm'), ref, false)
        assert.equal(json.items.find(i => i.id === 1)!.qaShown, null)
        assert.match(text.split('\n').filter(line => line.startsWith(lang === 'en' ? '- [Owner to check] ' : '- [負責人待確認] ')).join('\n'), cannotTell)
        const refused = await close()
        assert.match(refused, cannotTell)
        assert.ok(refused.includes(file), refused)
        assert.equal(await isDone(), false)
        // The session's next change writes a sound one, that says it is done.
        write(file, track('local_word', w.repo, { title: 'Fix the typo in order emails', report: { status: 'done', summary: 'Fixed the typo in 3 templates.' }, reportAt: NOW - 20 * 60_000 }))
        await close()
        assert.equal(await isDone(), true)
      })
    }

    for (const [where, hasReport] of [['listed', false], ['listed', true], ['no longer listed', false], ['no longer listed', true]] as const) {
      test(`a work item is not closed, nor awaiting QA, where the record of the desktop session that owns it holds ${hasReport ? 'a report but no list of steps' : 'an id alone'} (${where}, T-135)`, async () => {
        const file = paths(w.env).legacySession('local_word')
        write(join(legacy, 'rounds', 'local_pm.json'), { sessions: { list: list.filter(s => where === 'listed' || s.id !== 'local_word'), fetchedAt: NOW, error: null }, lastWords: {}, ciChecks: {}, pushChecks: {} })
        const cannotTell = lang === 'en' ? /whether the owning session ".+" has finished cannot be told: its record is damaged .*Open that session/ : /無法確認負責的 Session「.+」做完了沒有：它的紀錄檔壞掉了.*請打開這個 Session/
        const close = async () => (await ledgerTool(w.ctx('local_pm'), { action: 'update', id: 1, status: 'done', qa: 'pass', qa_by: 'agent:q1' })).text
        const isDone = async () => (await loadProject(ref, w.env)).ledger.find(i => i.id === 1)!.status === 'done'
        const done = track('local_word', w.repo, { title: 'Fix the typo in order emails', report: { status: 'done', summary: 'Fixed the typo in 3 templates.' }, reportAt: NOW - 20 * 60_000 })
        write(file, hasReport ? { ...done, plan: undefined } : { id: 'local_word' })
        const { text, json } = await boardOf(w.ctx('local_pm'), ref, false)
        assert.equal(json.items.find(i => i.id === 1)!.qaShown, null)
        assert.match(text.split('\n').filter(line => line.startsWith(lang === 'en' ? '- [Owner to check] ' : '- [負責人待確認] ')).join('\n'), cannotTell)
        const refused = await close()
        assert.match(refused, cannotTell)
        assert.ok(refused.includes(file), refused)
        assert.equal(await isDone(), false)
        write(file, done)
        await close()
        assert.equal(await isDone(), true)
      })
    }

    test('an agent\'s item is not closed where the desktop PM\'s record holds an id alone, and it is said which file (T-135)', async () => {
      const file = paths(w.env).legacySession('local_pm')
      writeFileSync(file, '{"id":"local_pm"}')
      const refused = (await ledgerTool(w.ctx('local_pm'), { action: 'update', id: 2, status: 'done', qa: 'pass', qa_by: 'agent:q1' })).text
      assert.match(refused, lang === 'en' ? /whether its agent \(a1b2c3\) has delivered cannot be told: .*was damaged/ : /無法確認負責的 Agent（a1b2c3）交付了沒有：.*壞掉過/)
      assert.ok(refused.includes(file), refused)
      assert.equal((await loadProject(ref, w.env)).ledger.find(i => i.id === 2)!.status, 'open')
      await boardOf(w.ctx('local_pm'), ref, false)
    })

    for (const where of ['listed', 'no longer listed'] as const) {
      test(`the steps lost with the mod's damaged record of a desktop session hold its item until it reports, and are named on the board after (${where}, T-134)`, async () => {
        const file = paths(w.env).legacySession('local_word')
        const brokenAt = NOW - 3 * 3_600_000
        const aside = `${file}.damaged-${brokenAt}-0a1b2c`
        const anew = (more: object = {}) => write(file, track('local_word', w.repo, { title: 'Fix the typo in order emails', turnAt: NOW - 20 * 60_000, planAt: 0, ...more }))
        write(join(legacy, 'rounds', 'local_pm.json'), { sessions: { list: list.filter(s => where === 'listed' || s.id !== 'local_word'), fetchedAt: NOW, error: null }, lastWords: {}, ciChecks: {}, pushChecks: {} })
        writeFileSync(aside, '{"id": "local_')
        const close = async () => (await ledgerTool(w.ctx('local_pm'), { action: 'update', id: 1, status: 'done', qa: 'pass', qa_by: 'agent:q1' })).text
        const isDone = async () => (await loadProject(ref, w.env)).ledger.find(i => i.id === 1)!.status === 'done'
        const linesOf = async (key: 'ownerHeld' | 'stepsLost') => {
          const start = t(`board.attention.${key}`, { code: 'T-01', text: 'Fix the typo in order emails' }).split(/\{(?:why|title)\}/)[0]!

          return (await boardOf(w.ctx('local_pm'), ref, false)).text.split('\n').filter(line => line.startsWith(start)).join('\n')
        }
        const cannotTell = lang === 'en' ? /whether the owning session ".+" has finished cannot be told: its record was damaged and began anew/ : /無法確認負責的 Session「.+」做完了沒有：它的紀錄壞掉過，現在的是新開始的/
        // It has said nothing since, or went on with a plan the new record does not hold.
        for (const more of [{}, { planAt: NOW - 20 * 60_000 }]) {
          anew(more)
          for (const said of [await linesOf('ownerHeld'), await close()]) {
            assert.match(said, cannotTell)
            assert.ok(said.includes(aside), said)
          }
          assert.equal(await linesOf('stepsLost'), '')
          assert.equal(await isDone(), false)
        }
        // What it reported to the core before the damage says nothing of the steps that were left then.
        const actor = (at: number) => write(paths(w.env).actor('local_word'), { id: 'local_word', tool: 'claude-code', title: 'Fix the typo in order emails', cwd: w.repo, state: 'idle', lastSeenAt: at, report: { status: 'done', summary: 'Fixed the typo in 3 templates.' }, reportAt: at })
        actor(brokenAt - 3_600_000)
        assert.match(await close(), cannotTell)
        actor(NOW - 60_000)
        assert.equal(await linesOf('ownerHeld'), '')
        assert.ok((await linesOf('stepsLost')).includes(aside))
        await close()
        assert.equal(await isDone(), true)
        // Its whole list, written again: nothing is missing any more.
        await ledgerTool(w.ctx('local_pm'), { action: 'update', id: 1, status: 'open' })
        anew({ plan: [{ content: 'Fix the templates', status: 'completed' }], planAt: NOW - 60_000 })
        assert.deepEqual([await linesOf('ownerHeld'), await linesOf('stepsLost')], ['', ''])
      })
    }

    for (const [name, record, reportedAt, isHeld, isNamed] of [
      ['reported through the mod, then had a turn without a report', { reportAt: NOW - 60 * 60_000 }, null, false, true],
      ['reported through the core, then had a turn without a report', {}, NOW - 60 * 60_000, false, true],
      ['reported through the core before the damage alone', {}, NOW - 5 * 3_600_000, true, false],
      ['wrote its whole list, an empty one', { planAt: NOW - 60_000, isListWritten: true }, null, false, false],
    ] as [string, Partial<Track>, number | null, boolean, boolean][]) {
      test(`the mod's damaged record of a desktop session ${isHeld ? 'holds' : 'does not hold'} its item where it ${name} (T-134)`, async () => {
        const file = paths(w.env).legacySession('local_word')
        write(join(legacy, 'rounds', 'local_pm.json'), { sessions: { list, fetchedAt: NOW, error: null }, lastWords: {}, ciChecks: {}, pushChecks: {} })
        writeFileSync(`${file}.damaged-${NOW - 3 * 3_600_000}-0a1b2c`, '{"id": "local_')
        write(file, track('local_word', w.repo, { title: 'Fix the typo in order emails', turnAt: NOW - 20 * 60_000, planAt: 0, ...record }))
        if (reportedAt !== null) write(paths(w.env).actor('local_word'), { id: 'local_word', tool: 'claude-code', title: 'Fix the typo in order emails', cwd: w.repo, state: 'idle', lastSeenAt: reportedAt, reportAt: reportedAt })
        const { text } = await boardOf(w.ctx('local_pm'), ref, false)
        const isOn = (key: 'ownerHeld' | 'stepsLost') => text.includes(t(`board.attention.${key}`, { code: 'T-01', text: 'Fix the typo in order emails' }).split(/\{(?:why|title)\}/)[0]!)
        assert.deepEqual([isOn('ownerHeld'), isOn('stepsLost')], [isHeld, isNamed])
        await ledgerTool(w.ctx('local_pm'), { action: 'update', id: 1, status: 'done', qa: 'pass', qa_by: 'agent:q1' })
        assert.equal((await loadProject(ref, w.env)).ledger.find(i => i.id === 1)!.status === 'done', !isHeld)
      })
    }

    test('the board says how to go on where the record of the desktop session that owns an item names no session (T-134)', async () => {
      writeFileSync(paths(w.env).legacySession('local_word'), '{}')
      const { text } = await boardOf(w.ctx('local_pm'), ref, false)
      const line = text.split('\n').find(one => one.startsWith(lang === 'en' ? '- [Owner to check] ' : '- [負責人待確認] '))
      assert.match(line ?? '', lang === 'en' ? /name another session or agent as its owner, or force the close once the user agrees/ : /把負責人（owner）改成另一個 Session 或 Agent，或在使用者同意後強制結案/)
    })

    test("a report the core holds counts as before beside a later one of the mod's that was dropped (T-134)", () => {
      const report = { status: 'done', summary: 'Fixed the typo in 3 templates.' } as const
      const reported = { id: 'local_word', tool: 'claude-code', title: '', cwd: w.repo, lastSeenAt: NOW, report, reportAt: NOW - 2_000 }
      assert.deepEqual(withReport(track('local_word', w.repo, { reportAt: NOW - 1_000 }), reported)?.report, report)
    })

    for (const owner of ['claude-code:abc', 'local_word'] as const) {
      test(`a work item is not closed, nor awaiting QA, where what its owner reported to the core cannot be read (${owner}, T-126)`, async () => {
        const file = paths(w.env).actor(owner)
        // The desktop app's own record of a session is the older one: it still says done.
        if (owner === 'local_word') write(paths(w.env).legacySession(owner), track(owner, w.repo, { title: 'Fix the typo in order emails', report: { status: 'done', summary: 'Fixed the typo in 3 templates.' }, reportAt: NOW - 40 * 60_000, turnAt: NOW - 40 * 60_000, planAt: 0 }))
        write(join(legacy, 'rounds', 'local_pm.json'), { sessions: { list, fetchedAt: NOW, error: null }, lastWords: {}, ciChecks: {}, pushChecks: {} })
        await ledgerTool(w.ctx('local_pm'), { action: 'update', id: 1, owner })
        const close = async (more: object = {}) => (await ledgerTool(w.ctx('local_pm'), { action: 'update', id: 1, status: 'done', qa: 'pass', qa_by: 'agent:q1', ...more })).text
        const reopen = () => ledgerTool(w.ctx('local_pm'), { action: 'update', id: 1, status: 'open', owner })
        const isDone = async () => (await loadProject(ref, w.env)).ledger.find(i => i.id === 1)!.status === 'done'
        const reported = async (status: string) => void (await reportTool(w.ctx(owner), { status, summary: 'The Acme mail templates are locked' }))
        const board = async () => {
          const { text, json } = await boardOf(w.ctx('local_pm'), ref, false)
          const tag = lang === 'en' ? '- [Owner to check] Work item T-01 "Fix the typo in order emails": ' : '- [負責人待確認] 工作項目 T-01「Fix the typo in order emails」：'

          return { qa: json.items.find(i => i.id === 1)!.qaShown, said: text.split('\n').filter(line => line.startsWith(tag)).join('\n') }
        }
        const cannotTell = lang === 'en' ? /whether the owning session ".+" has finished cannot be told: / : /無法確認負責的 Session「.+」做完了沒有：/
        // Before any verdict: it does not count as awaiting QA.
        mkdirSync(paths(w.env).actors, { recursive: true })
        writeFileSync(file, '{"id": "')
        assert.equal((await board()).qa, null)
        rmSync(file)
        // Nothing holds it where there is no such file, whoever else's cannot be read.
        writeFileSync(paths(w.env).actor('claude-code:other'), '{"id": "claude-code:ot')
        assert.equal((await board()).said, '')
        await close()
        assert.equal(await isDone(), true)
        await reopen()
        await reported('blocked')
        const whole = readFileSync(file, 'utf8')
        assert.match(await close(), lang === 'en' ? /reported its work is blocked/ : /回報工作卡住了/)
        // Cut off, empty, and a record of nobody's.
        for (const bytes of [whole.slice(0, 60), '', '{}']) {
          writeFileSync(file, bytes)
          const held = await board()
          assert.match(held.said, cannotTell)
          assert.ok(held.said.includes(file), held.said)
          const refused = await close()
          assert.match(refused, cannotTell)
          assert.ok(refused.includes(file), refused)
          assert.equal(await isDone(), false)
          assert.equal(readFileSync(file, 'utf8'), bytes)
        }
        // Held open by another program: for good, then for the first look alone.
        writeFileSync(file, whole)
        for (const looks of [Infinity, 1]) {
          let left = looks
          const restore = patchFs(fsp => {
            const real = fsp.readFile as unknown as (...args: unknown[]) => Promise<unknown>
            Object.assign(fsp, { readFile: async (...args: unknown[]) => (String(args[0]) === file && left-- > 0 ? Promise.reject(Object.assign(new Error('EBUSY: resource busy'), { code: 'EBUSY' })) : real(...args)) })
          })
          const shut = await close().finally(restore)
          assert.match(shut, looks === 1 ? (lang === 'en' ? /reported its work is blocked/ : /回報工作卡住了/) : cannotTell)
          if (looks !== 1) assert.ok(shut.includes(file) && shut.includes('EBUSY: resource busy'), shut)
          assert.equal(await isDone(), false)
        }
        // The ways out of a file that stays damaged, which the refusal names: a new report of the session's, another owner, the user's word.
        writeFileSync(file, whole.slice(0, 60))
        const refused = await close()
        assert.match(refused, lang === 'en' ? /report once more.*another session or agent as its owner/ : /再回報一次.*改成另一個 Session 或 Agent/)
        assert.ok(refused.includes('force: true'), refused)
        await close({ owner: 'claude-code:new' })
        assert.equal(await isDone(), true)
        await reopen()
        await close({ force: true, note: 'Acme said it is merged' })
        assert.equal(await isDone(), true)
        await reopen()
        await reported('done')
        assert.equal((await board()).said, '')
        await close()
        assert.equal(await isDone(), true)
      })
    }

    test('the item of a desktop session only the PM\'s round knows of is not closed, nor awaiting QA, while that round cannot be read, until a new one is written (T-126)', async () => {
      const file = join(legacy, 'rounds', 'local_pm.json')
      const roundOf = (isRunning: boolean) => JSON.stringify({ sessions: { list: list.map(s => (s.id === 'local_run' ? { ...s, isRunning } : s)), fetchedAt: NOW, error: null }, lastWords: {}, ciChecks: {}, pushChecks: {} })
      const close = async (id = 1) => (await ledgerTool(w.ctx('local_pm'), { action: 'update', id, status: 'done', qa: 'pass', qa_by: 'agent:q1' })).text
      const reopen = (owner = 'local_run') => ledgerTool(w.ctx('local_pm'), { action: 'update', id: 1, status: 'open', owner })
      const isDone = async () => (await loadProject(ref, w.env)).ledger.find(i => i.id === 1)!.status === 'done'
      const board = async () => {
        const { text, json } = await boardOf(w.ctx('local_pm'), ref, false)
        const tag = lang === 'en' ? '- [Owner to check] Work item T-01 "Fix the typo in order emails": ' : '- [負責人待確認] 工作項目 T-01「Fix the typo in order emails」：'

        return { qa: json.items.find(i => i.id === 1)!.qaShown, said: text.split('\n').filter(line => line.startsWith(tag)).join('\n') }
      }
      const cannotTell = lang === 'en' ? /whether the owning session ".+" has finished cannot be told: the desktop app's session list.+/ : /無法確認負責的 Session「.+」做完了沒有：.*桌面版的 Session 清單/
      const running = lang === 'en' ? /is still running/ : /仍在執行中/
      await reopen()
      writeFileSync(file, roundOf(true))
      assert.match(await close(), running)
      assert.equal(await isDone(), false)
      // Before any verdict: it does not count as awaiting QA.
      await reopen('local_ask')
      await reopen()
      writeFileSync(file, roundOf(true).slice(0, 40))
      assert.equal((await board()).qa, null)
      // Cut off, empty, and no round.
      for (const bytes of [roundOf(true).slice(0, 40), '', '{}', '{ "sessions": { "list": 1 } }']) {
        writeFileSync(file, bytes)
        const said = (await board()).said
        assert.match(said, cannotTell)
        assert.ok(said.includes(file), said)
        const refused = await close()
        assert.match(refused, cannotTell)
        assert.ok(refused.includes(file), refused)
        assert.equal(await isDone(), false)
        assert.equal(readFileSync(file, 'utf8'), bytes)
      }
      // Held open by another program.
      writeFileSync(file, roundOf(false))
      const restore = patchFs(fsp => {
        const real = fsp.readFile as unknown as (...args: unknown[]) => Promise<unknown>
        Object.assign(fsp, { readFile: async (...args: unknown[]) => (String(args[0]) === file ? Promise.reject(Object.assign(new Error('EBUSY: resource busy'), { code: 'EBUSY' })) : real(...args)) })
      })
      const shut = await close().finally(restore)
      assert.match(shut, cannotTell)
      assert.ok(shut.includes(file) && shut.includes('EBUSY: resource busy'), shut)
      assert.equal(await isDone(), false)
      // The PM's mod writes its next round: the close goes by that.
      writeFileSync(file, roundOf(true).slice(0, 40))
      assert.match(await close(), cannotTell)
      writeFileSync(file, roundOf(true))
      assert.equal((await board()).said, '')
      assert.match(await close(), running)
      writeFileSync(file, roundOf(false))
      await close()
      assert.equal(await isDone(), true)
    })

    test('a PM\'s round that cannot be read holds no item whose owner has a record of its own, and one that is not there holds none (T-126)', async () => {
      const file = join(legacy, 'rounds', 'local_pm.json')
      const close = async () => (await ledgerTool(w.ctx('local_pm'), { action: 'update', id: 1, status: 'done', qa: 'pass', qa_by: 'agent:q1' })).text
      const reopen = (owner: string) => ledgerTool(w.ctx('local_pm'), { action: 'update', id: 1, status: 'open', owner })
      const isDone = async () => (await loadProject(ref, w.env)).ledger.find(i => i.id === 1)!.status === 'done'
      const done = { report: { status: 'done', summary: 'Fixed the typo in 3 templates.' }, reportAt: NOW - 60_000 } as const
      writeFileSync(file, '{ "sessions": {')
      // Of the mod's, of the core's, and a session in a terminal nobody knows of.
      write(join(legacy, 'sessions', 'local_word.json'), track('local_word', w.repo, done))
      await changeActor('local_run', () => ({ id: 'local_run', tool: 'claude-code', title: 'Payouts', cwd: w.repo, lastSeenAt: NOW, ...done }), w.env)
      for (const owner of ['local_word', 'local_run', 'claude-code:abc']) {
        await reopen(owner)
        const said = await close()
        assert.equal(await isDone(), true, said)
      }
      rmSync(file)
      await reopen('local_never')
      await close()
      assert.equal(await isDone(), true)
    })

    test('an agent still running holds the close where the PM\'s round cannot be read, and one a sound record let go does not (T-120)', async () => {
      const file = paths(w.env).legacySession('local_pm')
      const close = async () => (await ledgerTool(w.ctx('local_pm'), { action: 'update', id: 2, status: 'done', qa: 'pass', qa_by: 'agent:q1' })).text
      const isDone = async () => (await loadProject(ref, w.env)).ledger.find(i => i.id === 2)!.status === 'done'
      writeFileSync(join(legacy, 'rounds', 'local_pm.json'), '{ "sessions": {')
      assert.ok((await close()).includes(t('blocker.agent', { name: 'T-02 Add alt text to product images', why: t('agent.state.running') })))
      assert.equal(await isDone(), false)
      write(file, track('local_pm', w.repo, { title: 'acme-shop · PM' }))
      await close()
      assert.equal(await isDone(), true)
    })

    test('what an agent left that its report does not name holds the close until it is merged or the PM drops it, and only a commit is a delivery (T-114 A)', async () => {
      const worktree = { path: 'C:/w/agent-a1b2c3', branch: 'worktree-agent-a1b2c3' }
      const agentOf = (extra: object) =>
        write(join(legacy, 'sessions', 'local_pm.json'), {
          ...track('local_pm', w.repo, { title: 'acme-shop · PM' }),
          agents: [{ id: 'a1b2c3', description: 'T-02 Add alt text', item: 2, type: 'general-purpose', isolated: true, state: 'verify', result: '[done] added', startedAt: NOW - 180_000, endedAt: NOW - 60_000, worktree, ...extra }],
        })
      const read = async () => {
        const { text, json } = await boardOf(w.ctx('local_pm'), ref, false)

        return { text, qa: json.items.find(i => i.id === 2)!.qaShown, label: json.agentCards[0]!.label, galaxy: JSON.stringify(json.cosmos.wide.bodies) }
      }
      const close = async () => (await ledgerTool(w.ctx('local_pm'), { action: 'update', id: 2, status: 'done', qa: 'pass', qa_by: 'agent:q1' })).text
      const isDone = async () => (await loadProject(ref, w.env)).ledger.find(i => i.id === 2)!.status === 'done'
      const files = () => t('agent.left.files', { n: 3, path: worktree.path })
      agentOf({ uncommitted: 3 })
      const uncommitted = await read()
      assert.equal(uncommitted.qa, null)
      assert.equal(uncommitted.label, t('agent.state.uncommitted'))
      assert.ok(uncommitted.text.includes(files()), uncommitted.text)
      assert.ok(uncommitted.galaxy.includes(t('progress.at', { pct: 25, step: t('progress.step.stopped') })), uncommitted.galaxy)
      // Its commit merged, the changes beside it still there: the row and the item at the same step (T-116).
      agentOf({ commit: '7c1d2e3', isCommitFound: false, uncommitted: 3 })
      const beside = await read()
      assert.deepEqual([beside.qa, beside.label], [null, t('agent.state.uncommitted')])
      assert.ok(beside.galaxy.includes(t('progress.at', { pct: 50, step: t('progress.step.stopped') })), beside.galaxy)
      agentOf({ uncommitted: 3 })
      assert.ok((await close()).includes(files()))
      agentOf({ commit: '7c1d2e3', isCommitFound: true })
      const commit = t('agent.left.commit', { commit: '7c1d2e3', branch: worktree.branch })
      const found = await read()
      assert.ok(found.text.includes(commit), found.text)
      assert.equal(found.label, t('agent.state.verify'))
      assert.ok((await close()).includes(commit))
      assert.equal(await isDone(), false)
      // The verdict stands; the PM says outright that these commits are dropped.
      await ledgerTool(w.ctx('local_pm'), { action: 'agent_done', agent: 'a1b2c3', status: 'dropped' })
      await close()
      assert.equal(await isDone(), true)
    })

    test('a report of done made after a background program was started closes the item, and the board still says the program runs (T-114 B)', async () => {
      const startedAt = NOW - 1_200_000
      const put = (reportAt: number) =>
        write(join(legacy, 'sessions', 'local_ask.json'), track('local_ask', w.repo, { title: 'Retire v1 coupon fields', report: { status: 'done', delivery: 'not_needed', summary: 'Fields retired' }, reportAt, background: [{ id: 'b1', label: 'acme dev server', at: startedAt }] }))
      ledgerOf([item(1, 'local_ask', 'open', NOW - 3_600_000)])
      const background = t('board.background', { n: 1, tasks: t('board.backgroundTask', { label: 'acme dev server', ago: ago(startedAt, NOW) }) })
      const close = async () => (await ledgerTool(w.ctx('local_pm'), { action: 'update', id: 1, status: 'done', qa: 'pass', qa_by: 'agent:q1' })).text
      const actorOf = async () => (await boardOf(w.ctx('local_pm'), ref, false)).json.actors.find(a => a.id === 'local_ask')!
      put(startedAt - 1)
      assert.ok((await close()).includes(t('blocker.why.waiting')))
      assert.deepEqual([(await actorOf()).status, (await actorOf()).background], ['waiting', background])
      put(NOW - 10 * 60_000)
      await close()
      assert.equal((await loadProject(ref, w.env)).ledger[0]!.status, 'done')
      const actor = await actorOf()
      assert.deepEqual([actor.status, actor.background, actor.isActive], ['done', background, true])
      assert.ok((await boardOf(w.ctx('local_pm'), ref, false)).text.includes(background))
    })

    test('an archived owner last seen unfinished holds the close, and the boards say where it stood; one that had finished closes as before (T-114 D)', async () => {
      const last = NOW - 2 * 3_600_000
      const kept = (extra: Partial<Track>) => write(join(legacy, 'sessions', 'local_gone.json'), track('local_gone', w.repo, { title: 'Acme coupons', lastAnswer: 'ok', turnAt: last, planAt: last, ...extra }))
      /** The item as new: the core's own copy, with the verdicts given so far, goes. */
      const fresh = () => {
        rmSync(paths(w.env).project(ref), { force: true })
        ledgerOf([item(1, 'local_gone', 'open', NOW - 6 * 3_600_000)])
      }
      const wordOf = (word: object | null) => {
        const file = join(legacy, 'rounds', 'local_pm.json')
        const round = JSON.parse(readFileSync(file, 'utf8'))
        const { local_gone: _old, ...rest } = round.lastWords
        write(file, { ...round, lastWords: { ...rest, ...(word ? { local_gone: { isAsking: false, isWaiting: false, activity: new Date(last).toISOString(), error: null, ...word } } : {}) } })
      }
      const resets = { said: '', resets: '3pm (Asia/Taipei)' }
      const close = async () => (await ledgerTool(w.ctx('local_pm'), { action: 'update', id: 1, status: 'done', qa: 'pass', qa_by: 'agent:q1' })).text
      const saved = async () => (await loadProject(ref, w.env)).ledger[0]!.status
      const state = (status: 'open' | 'limit' | 'asking' | 'ci', limit: typeof resets | null = null) => ({ tag: statusText(status, limit, 'tag'), label: statusText(status, limit, 'label') })
      const unfinished: [string, Partial<Track>, object | null, string, { tag: string; label: string }, 'stopped' | 'limit' | 'asking' | null][] = [
        ['steps left', { plan: [{ content: 'Write the tests', status: 'pending' }] }, null, t('blocker.why.open'), state('open'), 'stopped'],
        ['interrupted', { endedInError: true }, null, t('blocker.why.error'), state('open'), 'stopped'],
        ['a usage limit', { endedInError: true }, { said: "You've hit your session limit · resets 3pm (Asia/Taipei)", isError: true }, t('blocker.why.limitResumes', { time: '3pm (Asia/Taipei)' }), state('limit', resets), 'limit'],
        ['waiting for the user', { ask: 'Keep the v1 columns?' }, null, t('blocker.why.asking'), state('asking'), 'asking'],
        ['waiting on its own background work', { background: [{ id: 'b1', label: 'acme dev server', at: last - 60_000 }] }, null, t('blocker.why.goneWaiting', { tasks: 'acme dev server' }), state('open'), 'stopped'],
        ['in the middle of a turn', { turnStartedAt: last + 60_000 }, null, t('blocker.why.goneInTurn'), state('open'), 'stopped'],
        ['CI not finished', { report: { status: 'waiting_ci', summary: 'Pushed' }, reportAt: last }, null, t('blocker.ciRunning'), state('ci'), null],
      ]
      for (const [name, extra, word, why, { tag, label }, step] of unfinished) {
        fresh()
        kept(extra)
        wordOf(word)
        const { text, peopleText, json } = await boardOf(w.ctx('local_pm'), ref, false)
        if (step) assert.equal(json.items[0]!.qaShown, null, name)
        const line = (owner: string) => t('board.attention.lostOpen', { code: 'T-01', text: 'Item 1', owner, tag })
        assert.ok(text.includes(line('Acme coupons (local_gone)')), `${name}\n${text}`)
        assert.ok(peopleText.includes(line('Acme coupons')), name)
        assert.equal((json.items[0] as unknown as { ownerLine: string }).ownerLine, t('pane.ownerGoneOpen', { title: 'Acme coupons', status: label }), name)
        // Never listed or counted as a session (T-59); and no later step than it is at.
        assert.ok(!json.actors.some(a => a.id === 'local_gone'), name)
        if (step) assert.ok(JSON.stringify(json.cosmos.wide.bodies).includes(t('progress.at', { pct: 25, step: t(`progress.step.${step}`) })), name)
        const refused = await close()
        for (const part of ['Acme coupons', why, t('blocker.goneNext')]) assert.ok(refused.includes(part), `${name}: ${part}\n${refused}`)
        assert.equal(await saved(), 'open', name)
      }
      // The user's word, with force and a note.
      await ledgerTool(w.ctx('local_pm'), { action: 'update', id: 1, status: 'done', force: true, note: 'The user confirmed it in chat' })
      assert.equal(await saved(), 'done')
      wordOf(null)
      for (const extra of [{ report: { status: 'done', delivery: 'not_needed', summary: 'Coupons work' }, reportAt: last }, { lastAnswer: 'Coupon field added.' }, { report: { status: 'done', delivery: 'not_needed', summary: 'Coupons work' }, reportAt: last, background: [{ id: 'b1', label: 'acme dev server', at: last - 60_000 }] }] as Partial<Track>[]) {
        fresh()
        kept(extra)
        assert.equal((await boardOf(w.ctx('local_pm'), ref, false)).json.items[0]!.qaShown, 'awaiting')
        await close()
        assert.equal(await saved(), 'done', JSON.stringify(extra))
      }
      // Asked, then reported done through the core's own tool.
      fresh()
      kept({ ask: 'Keep the v1 columns?', report: { status: 'waiting_user', summary: 'Which?' }, reportAt: last })
      await reported('local_gone', 'Acme coupons', 'waiting_user', 'Which?', last + 60_000)
      assert.ok((await close()).includes(t('blocker.why.asking')))
      kept({ report: { status: 'waiting_user', summary: 'Which?' }, reportAt: last })
      await reported('local_gone', 'Acme coupons', 'done', 'Released', last + 120_000)
      await close()
      assert.equal(await saved(), 'done')
    })

    test('items an older core closed without closedAt get their last update as it, once, after a backup, with nothing else changed (T-74)', async () => {
      roundOf([...list, listed('local_f1', 'Old footer', 20)])
      // Asked, then its item was closed by a core that kept no closedAt: unsure, so it shows (T-59's P0).
      await reported('local_f1', 'Old footer', 'waiting_user', 'Keep the old footer or drop it?', NOW - 30 * 60_000)
      const old = { ...item(16, 'local_f1', 'done', NOW - 5 * 60_000, 'Footer', null), note: 'by an older core', uid: 'u16', rev: 4 }
      const dropped = item(17, null, 'dropped', NOW - 9 * 60_000, 'Banner', null)
      const kept = item(18, null, 'done', NOW - 7 * 60_000, 'Header', NOW - 8 * 60_000)
      ledgerOf([item(1, 'local_word', 'open', NOW - 3_600_000), old, dropped, kept])
      const statusOf = async () => (await boardOf(w.ctx('local_pm'), ref, false)).json.actors.find(a => a.id === 'local_f1')?.status
      assert.equal(await statusOf(), 'asking')
      const coreFile = paths(w.env).project(ref)
      const legacyFile = paths(w.env).legacyProject(ref)
      const original = readFileSync(legacyFile, 'utf8')
      assert.equal(await closedAtMissing(ref, w.env), 2)
      assert.equal(await fillClosedAt(ref, w.env, NOW + 1000), 2)
      // The copy the mod kept, as it was, in the backups.
      assert.equal(readFileSync(join(paths(w.env).home, 'backups', String(NOW + 1000), 'legacy-projects', `${ref.file}.json`), 'utf8'), original)
      const after = await loadProject(ref, w.env)
      const byId = Object.fromEntries(after.ledger.map(i => [i.id, i]))
      assert.deepEqual(byId[16], { ...old, closedAt: old.updatedAt })
      assert.deepEqual(byId[17], { ...dropped, closedAt: dropped.updatedAt })
      assert.deepEqual(byId[18], kept)
      assert.equal(byId[1]!.closedAt, undefined)
      assert.equal(after.closedAtFilledAt, NOW + 1000)
      for (const file of [coreFile, legacyFile]) assert.equal(JSON.parse(readFileSync(file, 'utf8')).closedAtFilledAt, NOW + 1000)
      // Closed after it asked: not waiting on you any more.
      assert.equal(await statusOf(), 'done')
      // Once: an item closed without closedAt since (an older mod's write) is left as it is.
      const changed = JSON.parse(readFileSync(coreFile, 'utf8'))
      write(coreFile, { ...changed, ledger: changed.ledger.map((i: { id: number }) => (i.id === 17 ? { ...i, closedAt: undefined } : i)) })
      write(legacyFile, { ...changed, ledger: changed.ledger.map((i: { id: number }) => (i.id === 17 ? { ...i, closedAt: undefined } : i)) })
      assert.equal(await closedAtMissing(ref, w.env), 0)
      assert.equal(await fillClosedAt(ref, w.env, NOW + 2000), 0)
      assert.ok(!existsSync(join(paths(w.env).home, 'backups', String(NOW + 2000))))
    })

    test('the hooks stand aside in a desktop session where the mod is installed, and use its id where it is not', async () => {
      const input = { session_id: 'cli-session-1', cwd: w.repo, hook_event_name: 'UserPromptSubmit', prompt: 'Retire the v1 coupon fields' }
      mkdirSync(join(w.home, '.claude', 'local-mods', 'project-pm', '.claude-plugin'), { recursive: true })
      writeFileSync(join(w.home, '.claude', 'local-mods', 'project-pm', '.claude-plugin', 'plugin.json'), '{"name":"project-pm","version":"1.1.0"}')
      assert.equal(await runHook('claude-code', 'UserPromptSubmit', input, desktopEnv('local_ask'), NOW, hostWith()), null)
      assert.ok(!existsSync(paths(w.env).actor('local_ask')))
      assert.ok(!existsSync(paths(w.env).actor('claude-code:cli-session-1')))
      // No mod: the hook keeps the desktop session's record under its own id, and tells the model the PM's words.
      const { rmSync } = await import('node:fs')
      rmSync(join(w.home, '.claude', 'local-mods'), { recursive: true })
      const out = await runHook('claude-code', 'UserPromptSubmit', input, desktopEnv('local_ask'), NOW, hostWith())
      assert.ok(existsSync(join(paths(w.env).actors, `${actorFile('local_ask')}.json`)))
      assert.ok(JSON.stringify(out).includes('local_ask'))
      // In a terminal, as v1.0.
      await runHook('claude-code', 'UserPromptSubmit', input, w.env, NOW, hostWith())
      assert.ok(existsSync(paths(w.env).actor('claude-code:cli-session-1')))
    })
  })
}
