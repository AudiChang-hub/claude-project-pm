import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync, writeFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, test } from 'node:test'

import { t } from '../../hooks/messages'
import { stepWord } from '../../hooks/progress'
import type { ProgressStep } from '../../hooks/progress'
import type { Ctx } from '../src/context'
import { McpSession, toolDefinitions } from '../src/mcp'
import { ct } from '../src/messages'
import type { Run } from '../src/host'
import type { Done } from '../src/install'
import { writeLog } from '../src/install'
import { resolveProject } from '../src/project'
import { PmKeptError, changeActor, changeProject, loadProject, paths } from '../src/store'
import { boardOf, boardTool, ledgerTool, pmTool, reportTool } from '../src/tools'
import type { CoreProject } from '../src/types'
import type { World } from './helpers'
import { LANGS, NOW, PROBE_HOST, git, hostWith, patchFs, watchFs, world } from './helpers'

/** Words each language must say, written out, so a test fails when a message loses its meaning, not only its key. */
const SAYS = {
  'zh-TW': { onlyPm: '只有這個專案的 PM 能記錄驗收結果', added: '已新增工作項目 T-01', noQa: '還沒有驗收紀錄', updated: '已更新工作項目 T-01', claimed: '已擔任', role: '你是「acme-shop」專案的 PM', board: '# 專案狀態報告：acme-shop', notGit: '不在 git repo 裡', noPm: '還沒有 PM', reported: '已回報給 PM：done' },
  en: { onlyPm: 'Only this project\'s PM records QA', added: 'Added work item T-01', noQa: 'no QA record', updated: 'Updated work item T-01', claimed: 'is now the PM', role: 'You are the PM of the "acme-shop" project', board: '# Project status: acme-shop', notGit: 'not in a git repository', noPm: 'no PM yet', reported: 'Reported to the PM: done' },
} as const

for (const lang of LANGS) {
  describe(`tools (${lang})`, () => {
    let w: World
    const says = SAYS[lang]
    beforeEach(() => {
      w = world(lang)
    })
    afterEach(() => w.done())

    const items = async () => (await loadProject((await resolveProject(w.repo))!, w.env)).ledger

    test('ledger add keeps the item with a uid, its author and rev 1', async () => {
      const out = await ledgerTool(w.ctx(), { action: 'add', text: 'Add a coupon field to checkout', criteria: 'The field takes ACME10 and rejects bogus codes' })
      assert.ok(!out.isError)
      assert.ok(out.text.includes(says.added), out.text)
      const [item] = await items()
      assert.match(item!.uid!, /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
      assert.deepEqual(item!.createdBy, { actor: 'claude-code:pm1' })
      assert.deepEqual(item!.updatedBy, { actor: 'claude-code:pm1' })
      assert.equal(item!.rev, 1)
      assert.equal((out.structured.item as { code: string }).code, 'T-01')
    })

    test('two items added at the same moment get different uids', async () => {
      await ledgerTool(w.ctx(), { action: 'add', text: 'One' })
      await ledgerTool(w.ctx(), { action: 'add', text: 'Two' })
      const [a, b] = await items()
      assert.notEqual(a!.uid, b!.uid)
    })

    test('closing without QA is refused, and nothing changes', async () => {
      await ledgerTool(w.ctx(), { action: 'add', text: 'Coupon field' })
      const out = await ledgerTool(w.ctx(), { action: 'update', id: 1, status: 'done' })
      assert.ok(!out.isError)
      assert.ok(out.text.includes(says.noQa), out.text)
      const [item] = await items()
      assert.equal(item!.status, 'open')
      assert.equal(item!.rev, 1)
    })

    test('the owner may not check its own work', async () => {
      await ledgerTool(w.ctx(), { action: 'add', text: 'Coupon field', owner: 'claude-code:dev1' })
      const out = await ledgerTool(w.ctx(), { action: 'update', id: 1, qa: 'pass', qa_by: 'claude-code:dev1' })
      assert.ok(out.text.includes(t('ledger.qaByOwner', { code: 'T-01', owner: 'claude-code:dev1' })), out.text)
      assert.equal((await items())[0]!.qa, undefined)
    })

    test('skipping QA needs a reason', async () => {
      await ledgerTool(w.ctx(), { action: 'add', text: 'Fix a typo in the README' })
      const out = await ledgerTool(w.ctx(), { action: 'update', id: 1, qa: 'skip' })
      assert.ok(out.text.startsWith(t('ledger.qaNeedsNote')), out.text)
    })

    test('a QA pass by someone else closes the item and keeps the HEAD it checked', async () => {
      await ledgerTool(w.ctx(), { action: 'add', text: 'Coupon field' })
      const head = w.commit('coupon.js', 'export const code = "ACME10"\n', 'Add the coupon field')
      w.advance(60_000)
      const out = await ledgerTool(w.ctx(), { action: 'update', id: 1, status: 'done', qa: 'pass', qa_by: 'agent:qa1' })
      assert.ok(out.text.includes(says.updated), out.text)
      const [item] = await items()
      assert.equal(item!.status, 'done')
      assert.equal(item!.qa!.commit, head)
      assert.equal(item!.qa!.by, 'agent:qa1')
      assert.equal(item!.rev, 2)
      assert.equal(item!.updatedAt, Date.parse('2026-11-19T12:01:00.000Z'))
    })

    test('qa_sha names the commit checked, and commit is recorded on the item', async () => {
      const first = w.commit('a.js', '1\n', 'First')
      w.commit('b.js', '2\n', 'Second')
      await ledgerTool(w.ctx(), { action: 'add', text: 'Coupon field' })
      await ledgerTool(w.ctx(), { action: 'update', id: 1, qa: 'pass', qa_by: 'user', qa_sha: first.slice(0, 7), commit: first.slice(0, 7) })
      const [item] = await items()
      assert.equal(item!.qa!.commit, first)
      assert.deepEqual(item!.commits, [first])
    })

    test('force with a note closes without QA', async () => {
      await ledgerTool(w.ctx(), { action: 'add', text: 'Coupon field' })
      const out = await ledgerTool(w.ctx(), { action: 'update', id: 1, status: 'done', force: true, note: 'The user confirmed it in chat' })
      assert.ok(out.text.includes(says.updated), out.text)
      assert.equal((await items())[0]!.status, 'done')
    })

    test('an owner with steps left holds the close; the verdict given with it is kept', async () => {
      await ledgerTool(w.ctx(), { action: 'add', text: 'Coupon field', owner: 'claude-code:dev1' })
      await changeActor('claude-code:dev1', () => ({ id: 'claude-code:dev1', tool: 'claude-code', title: 'Coupon work', cwd: w.repo, lastSeenAt: Date.now(), turnAt: Date.now(), plan: [{ content: 'Write the tests', status: 'in_progress' }] }), w.env)
      const out = await ledgerTool(w.ctx(), { action: 'update', id: 1, status: 'done', qa: 'pass', qa_by: 'agent:qa1' })
      assert.ok(out.text.includes(t('blocker.why.open')), out.text)
      assert.ok(out.text.startsWith(t('ledger.qaKept', { reason: '' }).trim().slice(0, 4)), out.text)
      const [item] = await items()
      assert.equal(item!.status, 'open')
      assert.equal(item!.qa!.result, 'pass')
    })

    test('an item written before v1 is not given the new fields until it is changed', async () => {
      const ref = (await resolveProject(w.repo))!
      const old: CoreProject = { key: ref.key, name: ref.name, path: ref.path, pmId: null, isDismissed: false, nextId: 2, ledger: [{ id: 1, text: 'Old work', owner: null, status: 'open', note: '', createdAt: 1, updatedAt: 1 }] }
      mkdirSync(join(w.env.PROJECT_PM_HOME!, 'projects'), { recursive: true })
      writeFileSync(paths(w.env).project(ref), JSON.stringify(old))
      await ledgerTool(w.ctx(), { action: 'add', text: 'New work' })
      const [kept, added] = await items()
      assert.deepEqual(Object.keys(kept!).sort(), ['createdAt', 'id', 'note', 'owner', 'status', 'text', 'updatedAt'])
      assert.ok(added!.uid)
      await ledgerTool(w.ctx(), { action: 'update', id: 1, note: 'touched' })
      const [changed] = await items()
      assert.equal(changed!.uid, undefined)
      assert.equal(changed!.rev, 1)
      assert.deepEqual(changed!.updatedBy, { actor: 'claude-code:pm1' })
    })

    /**
     * The PM's update of T-01, with `lands` done by others while it is on its slow part (git looking its commit up):
     * after it read the item, before it takes the lock.
     */
    const updateWhile = async (input: Record<string, unknown>, lands: () => Promise<unknown>) => {
      const sha = w.commit('coupon.js', 'export const code = "ACME10"\n', 'Add the coupon field')
      const host = hostWith()
      let isLanded = false
      const run: Run = async (argv, cwd, timeoutMs) => {
        if (!isLanded && argv.includes(`${sha}^{commit}`)) {
          isLanded = true
          await lands()
        }

        return host(argv, cwd, timeoutMs)
      }
      const out = await ledgerTool(w.ctx('claude-code:pm1', { run }), { action: 'update', id: 1, commit: sha, ...input })
      assert.ok(isLanded, 'nothing landed during the update')

      return out
    }

    test('a QA fail recorded while a note update is under way survives it (T-107)', async () => {
      await ledgerTool(w.ctx(), { action: 'add', text: 'Coupon field', owner: 'claude-code:dev1' })
      await ledgerTool(w.ctx(), { action: 'update', id: 1, qa: 'pass', qa_by: 'agent:qa1' })
      const out = await updateWhile({ note: 'Reworked' }, () => ledgerTool(w.ctx('claude-code:qa2'), { action: 'update', id: 1, qa: 'fail', qa_by: 'agent:qa2', qa_note: 'ACME10 is refused' }))
      assert.ok(out.text.includes(says.updated), out.text)
      const [item] = await items()
      assert.equal(item!.note, 'Reworked')
      assert.equal(item!.qa?.result, 'fail')
      assert.equal(item!.qa?.by, 'agent:qa2')
    })

    test('an owner changed while another update is under way survives it, and so does what goes with the change (T-107)', async () => {
      await ledgerTool(w.ctx(), { action: 'add', text: 'Coupon field', owner: 'claude-code:dev1' })
      await ledgerTool(w.ctx(), { action: 'update', id: 1, qa: 'pass', qa_by: 'agent:qa1' })
      await updateWhile({ note: 'Reworked' }, () => ledgerTool(w.ctx('claude-code:pm1'), { action: 'update', id: 1, owner: 'claude-code:dev2' }))
      const [item] = await items()
      assert.equal(item!.note, 'Reworked')
      assert.equal(item!.owner, 'claude-code:dev2')
      assert.deepEqual(item!.formerOwners, ['claude-code:dev1'])
      // The pass was for the first owner's work: it went with the handover and does not come back.
      assert.equal(item!.qa, undefined)
    })

    test('a close decided on an old pass does not go through once a fail landed (T-107)', async () => {
      await ledgerTool(w.ctx(), { action: 'add', text: 'Coupon field' })
      await ledgerTool(w.ctx(), { action: 'update', id: 1, qa: 'pass', qa_by: 'agent:qa1' })
      const out = await updateWhile({ status: 'done', note: 'Closing' }, () => ledgerTool(w.ctx('claude-code:qa2'), { action: 'update', id: 1, qa: 'fail', qa_by: 'agent:qa2', qa_note: 'ACME10 is refused' }))
      assert.ok(out.text.startsWith(t('ledger.qaFailed', { code: 'T-01', note: 'ACME10 is refused' })), out.text)
      const [item] = await items()
      assert.equal(item!.status, 'open')
      assert.equal(item!.qa?.result, 'fail')
      // A refused close changes nothing, as when it is refused at once.
      assert.equal(item!.note, '')
    })

    const working = (id: string) =>
      changeActor(id, () => ({ id, tool: 'claude-code', title: 'Coupon work', cwd: w.repo, lastSeenAt: Date.now(), turnAt: Date.now(), plan: [{ content: 'Write the tests', status: 'in_progress' }] }), w.env)

    test('a close waits on the owner the item has when it is written, not the one it had when read (T-107)', async () => {
      await ledgerTool(w.ctx(), { action: 'add', text: 'Coupon field' })
      await working('claude-code:dev2')
      const out = await updateWhile({ status: 'done', qa: 'pass', qa_by: 'agent:qa1' }, () => ledgerTool(w.ctx('claude-code:qa2'), { action: 'update', id: 1, owner: 'claude-code:dev2' }))
      assert.ok(out.text.includes(t('blocker.why.open')), out.text)
      const [item] = await items()
      assert.equal(item!.status, 'open')
      assert.equal(item!.owner, 'claude-code:dev2')
      assert.equal(item!.qa?.result, 'pass')
    })

    test('a verdict by who became the owner meanwhile is not recorded (T-107)', async () => {
      await ledgerTool(w.ctx(), { action: 'add', text: 'Coupon field' })
      const out = await updateWhile({ qa: 'pass', qa_by: 'claude-code:dev2' }, () => ledgerTool(w.ctx(), { action: 'update', id: 1, owner: 'claude-code:dev2' }))
      assert.ok(out.text.startsWith(t('ledger.qaByOwner', { code: 'T-01', owner: 'claude-code:dev2' })), out.text)
      assert.equal((await items())[0]!.qa, undefined)
    })

    test('an item handed on each time its owner is looked up is not decided for ever: the close is refused, and says to try again (T-107)', async () => {
      await ledgerTool(w.ctx(), { action: 'add', text: 'Coupon field', owner: 'claude-code:dev0' })
      await ledgerTool(w.ctx(), { action: 'update', id: 1, qa: 'skip', qa_note: 'words only' })
      const sha = w.commit('README.md', '# Acme\n', 'Shorten the title')
      let owner = 0
      const host = hostWith()
      // git is asked about each owner's report, and each time the item has been given to yet another.
      const report = (id: string) =>
        changeActor(id, () => ({ id, tool: 'claude-code', title: id, cwd: w.repo, lastSeenAt: Date.now(), turnAt: Date.now(), report: { status: 'done', summary: 'Pushed', commit: sha }, reportAt: Date.now() }), w.env)
      for (let i = 0; i < 40; i++) await report(`claude-code:dev${i}`)
      const run: Run = async (argv, cwd, timeoutMs) => {
        if (argv[0] === 'git' && argv.some(a => a.includes(sha))) {
          owner += 1
          await ledgerTool(w.ctx(), { action: 'update', id: 1, owner: `claude-code:dev${owner}`, qa: 'skip', qa_note: 'words only' })
        }

        return host(argv, cwd, timeoutMs)
      }
      const out = await ledgerTool(w.ctx('claude-code:pm1', { run }), { action: 'update', id: 1, status: 'done' })
      assert.ok(owner >= 2 && owner < 40, String(owner))
      assert.ok(out.text.startsWith(lang === 'en' ? 'T-01 kept changing' : 'T-01 一直有人在改'), out.text)
      const [item] = await items()
      assert.equal(item!.status, 'open')
      assert.equal(item!.owner, `claude-code:dev${owner}`)
    })

    const verdicts = [
      { qa: 'pass', qa_by: 'agent:qa1' },
      { qa: 'pass', qa_by: 'user' },
      { qa: 'fail', qa_by: 'agent:qa1', qa_note: 'ACME10 is refused' },
      { qa: 'skip', qa_note: 'docs only' },
    ]

    test('with a PM, a verdict from any other session is refused, and nothing of that call is written (T-108)', async () => {
      await pmTool(w.ctx(), { action: 'claim' })
      await ledgerTool(w.ctx(), { action: 'add', text: 'Coupon field', owner: 'claude-code:dev1', criteria: 'ACME10 takes 10% off' })
      const sha = w.commit('coupon.js', 'export const code = "ACME10"\n', 'Add the coupon field')
      const ref = (await resolveProject(w.repo))!
      const before = await loadProject(ref, w.env)
      // The item's owner, another session, and another tool's.
      for (const actor of ['claude-code:dev1', 'claude-code:qa1', 'codex:other']) {
        for (const verdict of verdicts) {
          const out = await ledgerTool(w.ctx(actor), { action: 'update', id: 1, note: 'Checked', owner: 'claude-code:dev2', criteria: 'x', text: 'y', status: 'done', commit: sha, ...verdict })
          assert.ok(out.text.startsWith(says.onlyPm), `${actor} ${verdict.qa}: ${out.text}`)
          assert.equal(out.structured.error, 'not_pm')
          assert.deepEqual(await loadProject(ref, w.env), before)
        }
        // Not even with force, which closes without a verdict.
        await ledgerTool(w.ctx(actor), { action: 'update', id: 1, status: 'done', force: true, note: 'Sure', qa: 'pass', qa_by: 'user' })
        assert.deepEqual(await loadProject(ref, w.env), before)
      }
    })

    test('with a PM, the PM records every verdict as before, never the owner\'s own (T-108)', async () => {
      await pmTool(w.ctx(), { action: 'claim' })
      await ledgerTool(w.ctx(), { action: 'add', text: 'Coupon field', owner: 'claude-code:dev1' })
      for (const verdict of verdicts) {
        const out = await ledgerTool(w.ctx(), { action: 'update', id: 1, ...verdict })
        assert.ok(out.text.includes(says.updated), out.text)
        assert.equal((await items())[0]!.qa!.result, verdict.qa === 'skip' ? 'skipped' : verdict.qa)
      }
      const kept = await items()
      const own = await ledgerTool(w.ctx(), { action: 'update', id: 1, qa: 'pass', qa_by: 'claude-code:dev1' })
      assert.ok(own.text.startsWith(t('ledger.qaByOwner', { code: 'T-01', owner: 'claude-code:dev1' })), own.text)
      assert.deepEqual(await items(), kept)
    })

    test('without a PM, and once the PM has stepped down, any session records a verdict as before (T-108)', async () => {
      await ledgerTool(w.ctx(), { action: 'add', text: 'Coupon field' })
      const first = await ledgerTool(w.ctx('claude-code:qa1'), { action: 'update', id: 1, qa: 'pass', qa_by: 'agent:qa1' })
      assert.ok(first.text.includes(says.updated), first.text)
      await pmTool(w.ctx(), { action: 'claim' })
      await pmTool(w.ctx(), { action: 'release' })
      const later = await ledgerTool(w.ctx('claude-code:qa1'), { action: 'update', id: 1, qa: 'skip', qa_note: 'docs only' })
      assert.ok(later.text.includes(says.updated), later.text)
      assert.equal((await items())[0]!.qa?.result, 'skipped')
    })

    test('with a PM, any session still changes the rest of an item, and closes one the PM recorded a pass on (T-108)', async () => {
      await pmTool(w.ctx(), { action: 'claim' })
      await ledgerTool(w.ctx(), { action: 'add', text: 'Coupon field' })
      await ledgerTool(w.ctx('claude-code:dev1'), { action: 'update', id: 1, note: 'Started', criteria: 'ACME10 takes 10% off', owner: 'agent:dev2' })
      const [item] = await items()
      assert.deepEqual([item!.note, item!.criteria, item!.owner], ['Started', 'ACME10 takes 10% off', 'agent:dev2'])
      await ledgerTool(w.ctx(), { action: 'update', id: 1, qa: 'pass', qa_by: 'agent:qa1' })
      const closed = await ledgerTool(w.ctx('claude-code:dev1'), { action: 'update', id: 1, status: 'done' })
      assert.ok(closed.text.includes(says.updated), closed.text)
      assert.equal((await items())[0]!.status, 'done')
    })

    test('a PM that handed over while its verdict was under way no longer records it (T-108)', async () => {
      await pmTool(w.ctx(), { action: 'claim' })
      await ledgerTool(w.ctx(), { action: 'add', text: 'Coupon field' })
      const kept = await items()
      const out = await updateWhile({ qa: 'pass', qa_by: 'agent:qa1', note: 'Checked' }, () => pmTool(w.ctx('claude-code:pm2'), { action: 'claim', take_over_from: w.ctx().actor, by_mod: true }))
      assert.ok(out.text.startsWith(says.onlyPm), out.text)
      assert.deepEqual(await items(), kept)
    })

    test('a PM whose session id changed is told how to take the role again, not only to ask the PM (T-113)', async () => {
      await pmTool(w.ctx(), { action: 'claim' })
      await ledgerTool(w.ctx(), { action: 'add', text: 'Coupon field' })
      const kept = await items()
      const out = await ledgerTool(w.ctx('claude-code:pm1-reopened'), { action: 'update', id: 1, qa: 'pass', qa_by: 'agent:qa1' })
      assert.ok(out.text.startsWith(says.onlyPm), out.text)
      assert.match(out.text, lang === 'en' ? /Ask the PM.*If this session was the PM.*tell the user.*once they agree.*claim/s : /請 PM 記錄.*這個 Session 原本就是 PM.*告訴使用者.*同意後.*claim/s)
      assert.deepEqual(await items(), kept)
    })

    test('the ledger tool says that only the PM records QA (T-108)', () => {
      for (const key of ['tool.ledger.description', 'tool.ledger.qa', 'ledger.qaNone'] as const) assert.match(t(key), lang === 'en' ? /only the PM/ : /只有 PM 能/, key)
    })

    test('the ledger outside a git repository is an error, not an empty list', async () => {
      const out = await ledgerTool(w.ctx('claude-code:pm1', { cwd: w.home }), { action: 'list' })
      assert.equal(out.isError, true)
      assert.ok(out.text.includes(says.notGit), out.text)
    })

    test('a network folder given as `project` is refused before git or the file system goes there (T-37 QA5)', async t => {
      // The model fills `project`; on Windows git starting in \\host\share connects to it (SMB, the person's NTLM hash).
      if (process.platform !== 'win32') return t.skip('only Windows reads \\\\host\\share as another machine')
      const visited: string[] = []
      const run = hostWith()
      const ctx = w.ctx('claude-code:pm1', { run: async (argv: string[], cwd: string, timeoutMs?: number) => (visited.push(cwd), cwd.startsWith(w.root) ? run(argv, cwd, timeoutMs) : null) })
      const fs = watchFs()
      try {
        for (const project of [`\\\\${PROBE_HOST}\\share\\acme`, `//${PROBE_HOST}/share/acme`, `\\\\?\\UNC\\${PROBE_HOST}\\share\\acme`, `\\\\.\\pipe\\acme`, `\\\\.\\C:\\..\\UNC\\${PROBE_HOST}\\share\\acme`, `//?/C:/x/../../UNC/${PROBE_HOST}/share/acme`]) {
          for (const call of [() => ledgerTool(ctx, { action: 'list', project }), () => boardTool(ctx, { project }), () => reportTool(ctx, { status: 'done', summary: 'x', project }), () => pmTool(ctx, { action: 'status', project })]) {
            const out = await call()
            assert.deepEqual(visited.filter(cwd => !cwd.startsWith(w.root)), [], `ran a command in ${project}`)
            assert.deepEqual(fs.remote, [], `looked up ${project}`)
            assert.equal(out.isError, true, project)
            assert.equal(out.text, ct('error.remotePath', { path: project }), project)
          }
        }
        assert.deepEqual(visited.filter(cwd => !cwd.startsWith(w.root)), [], 'ran a command in a network folder')
        assert.deepEqual(fs.remote, [], 'looked up a network path')
      } finally {
        fs.restore()
      }
      // A plain folder reached through a link that leads to a share: refused without git going there (T-39).
      const linked = watchFs({ [join(w.root, 'shared')]: `\\\\${PROBE_HOST}\\share` })
      try {
        const out = await ledgerTool(ctx, { action: 'list', project: join(w.root, 'shared', 'acme') })
        assert.equal(out.isError, true)
        assert.deepEqual(linked.remote, [])
        assert.deepEqual(visited.filter(cwd => cwd.includes('shared')), [])
      } finally {
        linked.restore()
      }
      // So is a drive-relative folder, a stream, a device name.
      for (const project of ['C:acme', `${w.repo}:stream`, join(w.repo, 'NUL')]) {
        const out = await ledgerTool(ctx, { action: 'list', project })
        assert.equal(out.text, ct('error.remotePath', { path: project }), project)
      }
      // The project's own folder in its long-path spelling is not a plain path either (T-39); its plain one works.
      const long = await ledgerTool(ctx, { action: 'list', project: `\\\\?\\${w.repo}` })
      assert.equal(long.text, ct('error.remotePath', { path: `\\\\?\\${w.repo}` }))
      const out = await ledgerTool(ctx, { action: 'list', project: w.repo })
      assert.notEqual(out.isError, true, out.text)
    })

    test('a data file that is not JSON is the core failing, and it is left as it was', async () => {
      const ref = (await resolveProject(w.repo))!
      mkdirSync(join(w.env.PROJECT_PM_HOME!, 'projects'), { recursive: true })
      writeFileSync(paths(w.env).project(ref), '{ not json')
      const out = await ledgerTool(w.ctx(), { action: 'add', text: 'Coupon field' })
      assert.equal(out.isError, true)
      assert.equal(readFileSync(paths(w.env).project(ref), 'utf8'), '{ not json')
    })

    test('report keeps the actor and the detail file, and says there is no PM yet', async () => {
      const out = await reportTool(w.ctx('claude-code:dev1'), { status: 'done', summary: 'Coupon field added', detail: '## How\nTests pass.', title: 'Coupon work' })
      assert.ok(!out.isError)
      assert.ok(out.text.includes(says.noPm), out.text)
      const actor = JSON.parse(readFileSync(paths(w.env).actor('claude-code:dev1'), 'utf8'))
      assert.equal(actor.report.status, 'done')
      assert.equal(actor.title, 'Coupon work')
      assert.equal(readFileSync(actor.report.detail, 'utf8'), '## How\nTests pass.\n')
    })

    test('report says reported once the project has a PM, and records its commit on the item', async () => {
      await pmTool(w.ctx(), { action: 'claim' })
      await ledgerTool(w.ctx(), { action: 'add', text: 'Coupon field' })
      const sha = w.commit('coupon.js', 'x\n', 'Coupon')
      const out = await reportTool(w.ctx('claude-code:dev1'), { status: 'done', summary: 'Coupon field added', commit: sha.slice(0, 7), item: 1 })
      assert.ok(out.text.startsWith(says.reported), out.text)
      assert.deepEqual((await items())[0]!.commits, [sha])
    })

    test('report outside a git repository says it saved nothing', async () => {
      const out = await reportTool(w.ctx('claude-code:dev1', { cwd: w.home }), { status: 'done', summary: 'x' })
      assert.equal(out.isError, true)
      assert.ok(!existsSync(paths(w.env).actor('claude-code:dev1')))
    })

    test('a PM in a terminal is told what it does not have there, and one that claims again gets its rules alone (T-124)', async () => {
      const terminal = lang === 'en' ? 'no start_session tool' : '沒有 start_session 工具'
      const first = (await pmTool(w.ctx(), { action: 'claim' })).text
      assert.ok(first.includes(terminal), first)
      const justClaimed = t('role.justClaimed', { board: 'mcp__project-pm__board' })
      assert.ok(first.includes(justClaimed), first)
      // Read again after a compaction: the rules, and no word that the user just made it the PM.
      const again = (await pmTool(w.ctx(), { action: 'claim' })).text
      assert.ok(again.includes(says.role) && again.includes(terminal), again)
      assert.ok(!again.includes(justClaimed), again)
      // In the desktop app there is one.
      const desktop = (await pmTool(w.ctx('local_pm'), { action: 'claim', take_over_from: w.ctx().actor, by_mod: true })).text
      assert.ok(desktop.includes(says.role) && desktop.includes(justClaimed), desktop)
      assert.ok(!desktop.includes(terminal), desktop)
    })

    test('a claim replaces another PM only where it names that one, from whatever folder of the repository (T-252)', async () => {
      const web = join(w.repo, 'packages', 'web')
      mkdirSync(web, { recursive: true })
      w.commit('a.js', 'x\n', 'One')
      const tree = join(w.root, 'acme-feature')
      git(w.repo, 'worktree', 'add', tree)
      const pmNow = async () => (await loadProject((await resolveProject(w.repo))!, w.env)).pmId
      // Each chat on its own connection, which remembers what it was told.
      const chats = new Map<string, Ctx>()
      const claim = (id: string, project: string, take_over_from?: unknown) => pmTool(chats.get(id) ?? chats.set(id, w.ctx(id)).get(id)!, { action: 'claim', project, take_over_from })
      assert.equal((await claim('local_old', w.repo)).isError, undefined)
      for (const project of [w.repo, web, tree])
        for (const named of [undefined, null, true, '', ' ', 'local_third', 'claude-code:old']) {
          const out = await claim('local_me', project, named)
          assert.equal(out.isError, true, out.text)
          assert.equal(out.text, ct('pm.hasPm', { project: 'acme-shop', pm: t('claim.inClaude'), id: 'local_old' }))
          assert.equal(await pmNow(), 'local_old')
        }
      assert.equal((await claim('local_me', tree, 'local_old')).structured.before, 'local_old')
      // A yes is for that one PM; and the PM itself needs none.
      assert.equal((await claim('local_late', tree, 'local_old')).isError, true)
      assert.equal(await pmNow(), 'local_me')
      assert.equal((await claim('local_me', web)).isError, undefined)
      // One put away on the band is still one (T-252).
      await changeProject((await resolveProject(w.repo))!, p => ({ project: { ...p, isDismissed: true }, result: null }), w.env)
      assert.equal((await claim('local_new', web)).isError, true)
    })

    describe('only a claim that was refused here opens the way to taking over (T-252)', () => {
      const yes = (take_over_from: string, more: object = {}) => ({ action: 'claim', take_over_from, ...more })
      const pmNow = async (folder = w.repo) => (await loadProject((await resolveProject(folder))!, w.env)).pmId
      const another = (name = 'acme-other') => {
        const other = join(w.root, name)
        mkdirSync(other)
        git(other, 'init')

        return other
      }
      for (const [tool, me] of [['Claude Code in a terminal', 'claude-code:me'], ['Codex', 'codex:me'], ['a desktop chat without the mod', 'local_me']] as const)
        test(`naming the PM is not enough, whatever was asked before; after a refusal it is, once (${tool})`, async () => {
          await pmTool(w.ctx('local_old'), { action: 'claim' })
          await ledgerTool(w.ctx('local_old'), { action: 'add', text: 'One' })
          const ctx = w.ctx(me)
          for (const ask of [() => pmTool(ctx, { action: 'status' }), () => pmTool(ctx, { action: 'release' }), () => pmTool(ctx, { action: 'claim', handover_from: 'local_old' }), () => boardTool(ctx, {}), () => ledgerTool(ctx, { action: 'list' }), () => ledgerTool(ctx, { action: 'update', id: 1, qa: 'pass' }), () => reportTool(ctx, { status: 'done', summary: 'x' })]) {
            await ask()
            const out = await pmTool({ ...ctx, refused: new Map(ctx.refused) }, yes('local_old'))
            assert.deepEqual([out.isError, out.structured.error, await pmNow()], [true, 'has_pm', 'local_old'])
          }
          assert.equal((await pmTool(ctx, { action: 'claim' })).structured.error, 'has_pm')
          // Nothing asked in between takes the yes away.
          await pmTool(ctx, { action: 'status' })
          assert.equal((await pmTool(ctx, yes('local_old'))).structured.before, 'local_old')
          // The old PM takes it back: a new question.
          await pmTool(w.ctx('local_old'), yes(me, { by_mod: true }))
          assert.equal((await pmTool(ctx, yes('local_old'))).structured.error, 'has_pm')
          assert.equal(await pmNow(), 'local_old')
        })

      test('a refusal is this chat\'s, for this project, and for this PM alone', async () => {
        const other = another()
        for (const project of [w.repo, other]) await pmTool(w.ctx('local_old'), { action: 'claim', project })
        const [me, you] = [w.ctx('codex:me'), w.ctx('codex:you')]
        await pmTool(me, { action: 'claim', project: other })
        // Another project's, and another chat's: also where one program serves both chats.
        assert.equal((await pmTool(me, yes('local_old'))).structured.error, 'has_pm')
        for (const chat of [you, { ...me, actor: 'codex:you' }]) assert.equal((await pmTool(chat, yes('local_old', { project: other }))).structured.error, 'has_pm')
        assert.deepEqual([await pmNow(), await pmNow(other)], ['local_old', 'local_old'])
        // Somebody else came between the refusal and the yes, by a yes or by the PM's own hand-over: they are asked about anew.
        await pmTool(w.ctx('local_new'), yes('local_old', { by_mod: true }))
        for (const named of ['local_old', 'local_third']) assert.equal((await pmTool(w.ctx('codex:late'), yes(named))).structured.pmId, 'local_new')
        mkdirSync(join(paths(w.env).legacy, 'sessions'), { recursive: true })
        writeFileSync(paths(w.env).legacySession('local_new'), JSON.stringify({ id: 'local_new', selfHandoff: { at: NOW, tokens: 1, to: 'local_next' } }))
        await pmTool(w.ctx('local_next'), { action: 'claim', handover_from: 'local_new' })
        assert.equal(await pmNow(), 'local_next')
        const again = await pmTool(me, yes('local_old'))
        assert.deepEqual([again.structured.pmId, await pmNow()], ['local_next', 'local_next'])
        assert.equal((await pmTool(me, yes('local_next'))).structured.before, 'local_next')
      })

      test('a refusal is found again from another folder of the project, and gone with the program', async () => {
        const web = join(w.repo, 'packages', 'web')
        mkdirSync(web, { recursive: true })
        await pmTool(w.ctx('local_old'), { action: 'claim' })
        const me = w.ctx('codex:me')
        await pmTool(me, { action: 'claim', project: web })
        // Started again, the program remembers nothing: it asks once more.
        assert.equal((await pmTool(w.ctx('codex:me'), yes('local_old'))).structured.error, 'has_pm')
        assert.equal((await pmTool(me, yes('local_old'))).structured.before, 'local_old')
      })

      test('the PM stepped down after the refusal: the role is free, and the refusal is used up', async () => {
        const old = w.ctx('local_old')
        const me = w.ctx('codex:me')
        await pmTool(old, { action: 'claim' })
        await pmTool(me, { action: 'claim' })
        await pmTool(old, { action: 'release' })
        assert.equal((await pmTool(me, yes('local_old'))).structured.before, null)
        await pmTool(me, { action: 'release' })
        await pmTool(old, { action: 'claim' })
        assert.equal((await pmTool(me, yes('local_old'))).structured.error, 'has_pm')
        assert.equal(await pmNow(), 'local_old')
      })

      test('the mod asks the person itself: one call is enough, and it alone is told the PM\'s id', async () => {
        await pmTool(w.ctx('local_old'), { action: 'claim' })
        const mod = w.ctx('local_me')
        for (const by_mod of [undefined, false, 'true', 1]) assert.equal((await pmTool(w.ctx('local_me'), yes('local_old', { by_mod }))).structured.error, 'has_pm')
        assert.ok((await pmTool(mod, { action: 'status', by_mod: true })).text.includes(': local_old\n') || (await pmTool(mod, { action: 'status', by_mod: true })).text.includes('：local_old\n'))
        // Only the one it names, all the same.
        assert.equal((await pmTool(w.ctx('local_me'), { action: 'claim', by_mod: true })).structured.error, 'has_pm')
        assert.equal((await pmTool(w.ctx('local_me'), yes('local_third', { by_mod: true }))).structured.error, 'has_pm')
        assert.equal((await pmTool(mod, yes('local_old', { by_mod: true }))).structured.before, 'local_old')
        assert.ok(!JSON.stringify(toolDefinitions(w.env)).includes('by_mod'))
      })

      test('`by_mod` from a program that has no mod is the model\'s own: refused first, and told no id (T-271)', async () => {
        await pmTool(w.ctx('local_old'), { action: 'claim' })
        const connect = async (name: string) => {
          const session = new McpSession({ cwd: w.repo, env: w.env, run: hostWith(), now: () => NOW })
          await session.handle({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', clientInfo: { name } } })

          return async (args: Record<string, unknown>) => {
            const { result } = (await session.handle({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'pm', arguments: args } })) as unknown as { result: { isError: boolean; content: { text: string }[] } }

            return { isError: result.isError, text: result.content[0]!.text }
          }
        }
        for (const name of ['codex-mcp-client', 'Codex', 'acme-tool', '']) {
          const call = await connect(name)
          const status = await call({ action: 'status', by_mod: true })
          assert.deepEqual([status.isError, status.text.includes('local_old')], [false, false], name)
          assert.equal((await call(yes('local_old', { by_mod: true }))).isError, true, name)
          assert.equal(await pmNow(), 'local_old', name)
        }
        // After the refusal the name counts, as for any other; `by_mod` beside it changes nothing.
        const call = await connect('codex-mcp-client')
        await call({ action: 'claim' })
        assert.equal((await call(yes('local_old', { by_mod: true }))).isError, false)
        const now = await pmNow()
        assert.match(now!, /^codex-mcp-client:/)
        // The mod's own call comes over Claude Code's connection, in the desktop app and in a terminal: one is enough.
        const mod = await connect('claude-code')
        assert.ok((await mod({ action: 'status', by_mod: true })).text.includes(now!))
        assert.equal((await mod(yes(now!, { by_mod: true }))).isError, false)
        assert.match((await pmNow())!, /^claude-code:/)
      })

      test('status says which tool the PM is in, and no id; the PM reads its own', async () => {
        for (const [id, word] of [['local_old', 'claim.inClaude'], ['claude-code:acme-77', 'claim.inClaude'], ['antigravity-client:acme-7777', 'claim.inAntigravity'], ['codex:12ab34cd', 'claim.inOther']] as const) {
          await pmTool(w.ctx(id), { action: 'claim' })
          const { text } = await pmTool(w.ctx('codex:me'), { action: 'status' })
          assert.ok(text.includes(t(word)) && !text.includes(id), text)
          assert.ok((await pmTool(w.ctx(id), { action: 'status' })).text.includes(id))
          await pmTool(w.ctx(id), { action: 'release' })
        }
        assert.ok((await pmTool(w.ctx('codex:me'), { action: 'status' })).text.includes(ct('pm.nobody')))
      })
    })

    test('the pm tool is described no longer than in 1.16.0, with every rule in it (T-252)', () => {
      const tool = toolDefinitions({}).find(one => one.name === 'pm')!
      assert.ok(JSON.stringify(tool).length <= (lang === 'en' ? 813 : 552), String(JSON.stringify(tool).length))
      const said = (name?: string) => (name ? (tool.inputSchema.properties as unknown as Record<string, { description: string }>)[name]!.description : tool.description)
      for (const [name, rules] of Object.entries({
        '': lang === 'en' ? [/become.*claim/i, /step down.*release/, /board address.*status/, /work item/, /instructions/, /ask the user/i] : [/擔任.*claim/, /卸任.*release/, /看板網址.*status/, /工作項目/, /工作指示/, /先問使用者/],
        handover_from: lang === 'en' ? [/claim/, /old PM/, /session id/, /started/] : [/claim/, /舊 PM/, /Session id/, /開/],
        take_over_from: lang === 'en' ? [/claim/, /agreed/, /answer/] : [/claim/, /同意/, /回覆/],
      })) for (const rule of rules) assert.match(said(name)!, rule)
    })

    test('no caller replaces or lets go a PM it does not name: the store itself keeps it (T-252)', async () => {
      const ref = (await resolveProject(w.repo))!
      await pmTool(w.ctx('local_old'), { action: 'claim' })
      for (const pmId of ['local_me', null])
        for (const pmFrom of [undefined, '', 'local_me'])
          await assert.rejects(changeProject(ref, p => ({ project: { ...p, pmId }, result: null }), w.env, { pmFrom }), PmKeptError)
      assert.equal((await pmTool(w.ctx('local_me'), { action: 'release' })).structured.pmId, 'local_old')
      assert.equal((await loadProject(ref, w.env)).pmId, 'local_old')
      // Every other tool, by a chat that is not the PM.
      for (const args of [{ action: 'add', text: 'One' }, { action: 'update', id: 1, status: 'done', force: true }, { action: 'list' }]) await ledgerTool(w.ctx('local_me'), args)
      await reportTool(w.ctx('local_me'), { status: 'in_progress', summary: 'x' })
      assert.equal((await loadProject(ref, w.env)).pmId, 'local_old')
    })

    test('the program writes a project\'s file in one place alone, the one that keeps the PM (T-252)', t => {
      const src = join(import.meta.dirname, '..', 'src')
      if (!existsSync(join(src, 'store.ts'))) return t.skip('bundled, without its sources')
      const lines = readdirSync(src, { recursive: true, encoding: 'utf8' }).filter(f => f.endsWith('.ts') && !f.includes('generated')).flatMap(f => readFileSync(join(src, f), 'utf8').split('\n').map(line => ({ f, line })))
      const where = (what: RegExp) => lines.filter(one => what.test(one.line)).map(one => one.f)
      // Who knows where a project's file is, and the two writes of it (both copies), below the gate.
      assert.deepEqual([...new Set(where(/\.project\(|legacyProject\(/))], ['store.ts'])
      assert.deepEqual(where(/writeAtomic\((?:coreFile|p\.)/), ['store.ts', 'store.ts'])
      // The mod's side: one write, below saveProject's gate, and each caller that sets a PM says whom it may replace.
      const mod = readdirSync(join(src, '..', '..', 'hooks')).flatMap(f => readFileSync(join(src, '..', '..', 'hooks', f), 'utf8').split('\n'))
      assert.equal(mod.filter(line => /fs\.write\(.*(?:mods\.path|core\.path|\/projects\/)/.test(line)).length, 1)
      const sets = mod.filter(line => /saveProject\(.*pmId:/.test(line))
      assert.ok(sets.length === 2 && sets.every(line => /, \{ from: [^}]+\}\)/.test(line)), sets.join('\n'))
      // Who sets a PM, and who names the one it may replace: a claim and a release. A new one belongs in the test above.
      assert.deepEqual([where(/\{ \.\.\.\w+, pmId: /), where(/\{ pmFrom: /)], [['tools.ts', 'tools.ts'], ['tools.ts', 'tools.ts']])
    })

    test('report with a bad status changes nothing', async () => {
      const out = await reportTool(w.ctx('claude-code:dev1'), { status: 'finished', summary: 'x' })
      assert.equal(out.text, t('report.badStatus'))
    })

    test('with a git alias pm of the person\'s own, status does not say to open the board by it, but by the program itself (T-168)', async () => {
      const status = async () => (await pmTool(w.ctx(), { action: 'status' })).text
      const { key } = (await resolveProject(w.repo))!
      const command = 'C:/Acme/project-pm-1.0.0.exe'
      const hook: Done = { kind: 'prepush', file: join(w.repo, '.git', 'hooks', 'pre-push'), command, at: 1, existed: false, project: key }
      const alias: Done = { kind: 'alias', repo: w.repo, value: `!${command}`, at: 1, existed: false, project: key }
      git(w.repo, 'config', '--local', 'alias.pm', '!acme-pm')
      await writeLog(w.env, { version: '1.0.0', entries: [hook] })
      const text = await status()
      assert.ok(text.includes(ct('pm.noBoardUrlOwn', { command: `${command} open` })) && !text.includes('git pm open'), text)
      // Init's own, whichever version made it.
      git(w.repo, 'config', '--local', 'alias.pm', alias.value)
      await writeLog(w.env, { version: '1.0.0', entries: [hook, alias] })
      assert.ok((await status()).includes(ct('pm.noBoardUrl')))
      // Changed by the person since; and the shared hook's entry is another project's.
      git(w.repo, 'config', '--local', 'alias.pm', '!acme-pm')
      assert.ok(!(await status()).includes('git pm open'))
      await writeLog(w.env, { version: '1.0.0', entries: [{ ...hook, project: 'acme-blog' }, { kind: 'hooks', file: join(w.home, 'settings.json'), command, at: 1, existed: false }] })
      assert.ok((await status()).includes(ct('pm.noBoardUrlOwn', { command: `${command} open` })))
    })

    test('pm claim hands over the instructions; release and status follow', async () => {
      const claimed = await pmTool(w.ctx(), { action: 'claim' })
      assert.ok(claimed.text.includes(says.claimed), claimed.text)
      assert.ok(claimed.text.includes(says.role), claimed.text)
      const other = await pmTool(w.ctx('codex:other'), { action: 'release' })
      assert.ok(other.text.includes('claude-code:pm1'), other.text)
      const status = await pmTool(w.ctx(), { action: 'status' })
      assert.equal(status.structured.pmId, 'claude-code:pm1')
      assert.equal(status.structured.boardUrl, null)
      const released = await pmTool(w.ctx(), { action: 'release' })
      assert.equal(released.structured.pmId, null)
      assert.equal((await loadProject((await resolveProject(w.repo))!, w.env)).pmId, null)
    })

    test('board lists the ledger, the sessions that reported, and what needs attention', async () => {
      await pmTool(w.ctx(), { action: 'claim' })
      await ledgerTool(w.ctx(), { action: 'add', text: 'Coupon field', owner: 'claude-code:dev1' })
      await ledgerTool(w.ctx(), { action: 'add', text: 'Shipping rates' })
      await reportTool(w.ctx('claude-code:dev1'), { status: 'done', summary: 'Coupon field added', delivery: 'not_needed', title: 'Coupon work' })
      const out = await boardTool(w.ctx(), {})
      assert.ok(out.text.startsWith(says.board), out.text)
      const json = out.structured as { progress: { done: number; total: number }; actors: { id: string; status: string }[]; attention: { text: string; item?: number }[]; items: { code: string; qaShown: string | null }[] }
      assert.deepEqual(json.progress, { done: 0, total: 2 })
      assert.deepEqual(json.actors.map(a => [a.id, a.status]), [['claude-code:dev1', 'done']])
      // The owner delivered and there is no QA yet: the item awaits QA; the other has no owner.
      assert.equal(json.items[0]!.qaShown, 'awaiting')
      const awaiting = t('board.attention.qaAwaiting', { code: 'T-01', text: 'Coupon field', owner: '' }).split('T-01')[0]!
      assert.ok(json.attention.some(a => a.item === 1 && a.text.startsWith(awaiting)), JSON.stringify(json.attention))
      assert.ok(json.attention.some(a => a.item === 2), JSON.stringify(json.attention))
    })

    test('the open items by kind add up, and the web board gets the very line the board says (T-42)', async () => {
      await pmTool(w.ctx(), { action: 'claim' })
      await ledgerTool(w.ctx(), { action: 'add', text: 'Coupon field', owner: 'claude-code:dev1' })
      await ledgerTool(w.ctx(), { action: 'add', text: 'Shipping rates' })
      // No owner and a failed verdict: counted once, under the failed QA.
      await ledgerTool(w.ctx(), { action: 'add', text: 'Tax rounding' })
      await ledgerTool(w.ctx(), { action: 'update', id: 3, qa: 'fail', qa_by: 'agent:q1', qa_note: 'rounds half down' })
      await ledgerTool(w.ctx(), { action: 'add', text: 'Order emails', owner: 'claude-code:dev2' })
      await reportTool(w.ctx('claude-code:dev1'), { status: 'done', summary: 'Coupon field added', delivery: 'not_needed' })
      await reportTool(w.ctx('claude-code:dev2'), { status: 'in_progress', summary: 'Templates half done' })
      const out = await boardTool(w.ctx(), {})
      const json = out.structured as { breakdown: { total: number; text: string; parts: { kind: string; n: number }[] } }
      assert.deepEqual(json.breakdown.parts.map(p => [p.kind, p.n]), [['qaFailed', 1], ['qaAwaiting', 1], ['unassigned', 1], ['normal', 1]])
      assert.equal(json.breakdown.parts.reduce((n, p) => n + p.n, 0), json.breakdown.total)
      assert.equal(json.breakdown.total, 4)
      assert.ok(out.text.includes(`\n${json.breakdown.text}\n`), out.text)
      assert.equal(json.breakdown.text, lang === 'zh-TW' ? '4 項進行中：1 項 QA 不通過・1 項待 QA・1 項未指派・1 項正常' : '4 open: 1 failed QA · 1 awaiting QA · 1 unassigned · 1 on track')
    })

    test('the web board\'s galaxy says each open item\'s percent and step, by the rule the PM\'s band goes by (T-116)', async () => {
      await pmTool(w.ctx(), { action: 'claim' })
      await ledgerTool(w.ctx(), { action: 'add', text: 'Coupon field', owner: 'claude-code:dev1' })
      await ledgerTool(w.ctx(), { action: 'add', text: 'Tax rounding', owner: 'claude-code:dev1' })
      await ledgerTool(w.ctx(), { action: 'add', text: 'Order emails', owner: 'claude-code:dev2' })
      await ledgerTool(w.ctx(), { action: 'update', id: 2, qa: 'pass', qa_by: 'agent:q1' })
      await ledgerTool(w.ctx(), { action: 'update', id: 3, qa: 'fail', qa_by: 'agent:q1', qa_note: 'no subject line' })
      await reportTool(w.ctx('claude-code:dev1'), { status: 'done', summary: 'Coupon field added', delivery: 'not_needed' })
      const { json } = await boardOf(w.ctx(), (await resolveProject(w.repo))!, false)
      const wordOf = (code: string) => json.cosmos.wide.bodies.find(b => b.card.code === code)?.word
      const at = (pct: number, step: ProgressStep) => t('progress.at', { pct, step: stepWord(step) })
      assert.deepEqual(['T-01', 'T-02', 'T-03'].map(wordOf), [at(70, 'waitingQa'), at(85, 'qaPassed'), at(50, 'qaFailed')])
    })

    test('the text board says each item\'s percent and step on its row, and none for an agent it has no record of (T-124)', async () => {
      await pmTool(w.ctx(), { action: 'claim' })
      await ledgerTool(w.ctx(), { action: 'add', text: 'Coupon field', owner: 'claude-code:dev1' })
      await ledgerTool(w.ctx(), { action: 'add', text: 'Tax rounding' })
      await ledgerTool(w.ctx(), { action: 'add', text: 'Order emails', owner: 'agent:a1b2c3' })
      await reportTool(w.ctx('claude-code:dev1'), { status: 'done', summary: 'Coupon field added', delivery: 'not_needed' })
      const rows = (await boardTool(w.ctx(), { full: true })).text.split('\n').filter(line => /^- T-0\d \(id/.test(line))
      const at = (pct: number, step: ProgressStep) => t('board.itemProgress', { progress: t('progress.at', { pct, step: stepWord(step) }) })
      assert.equal(rows.length, 3)
      assert.ok(rows[0]!.includes(at(70, 'waitingQa')), rows[0])
      assert.ok(rows[1]!.includes(at(0, 'unassigned')), rows[1])
      assert.doesNotMatch(rows[2]!, /%/)
      // The summary, which is what the PM reads unless it asks for more, says the same of each, once (T-238).
      const brief = (await boardTool(w.ctx(), {})).text.split('\n')
      const lineOf = (title: string) => brief.filter(line => line.includes(title) && /T-0\d/.test(line))
      for (const title of ['Coupon field', 'Tax rounding', 'Order emails']) assert.equal(lineOf(title).length, 1, brief.join('\n'))
      assert.ok(lineOf('Coupon field')[0]!.includes(at(70, 'waitingQa')), lineOf('Coupon field')[0])
      assert.ok(lineOf('Tax rounding')[0]!.includes(at(0, 'unassigned')), lineOf('Tax rounding')[0])
      assert.doesNotMatch(lineOf('Order emails')[0]!, /%/)
    })

    test('an agent\'s item is not closed, nor awaiting QA, while the record of a PM in a terminal cannot be read or was damaged, and why is said (T-126)', async () => {
      const pm = 'claude-code:pm1'
      await pmTool(w.ctx(), { action: 'claim' })
      await ledgerTool(w.ctx(), { action: 'add', text: 'Coupon field', owner: 'agent:a1b2c3' })
      const ref = (await resolveProject(w.repo))!
      const file = paths(w.env).actor(pm)
      const agent = (id: string, state: 'running' | 'done') => ({ id, description: 'T-01 Coupon field', item: 1, type: 'general-purpose', isolated: true, startedAt: NOW - 180_000, state, ...(state === 'done' ? { endedAt: NOW - 60_000 } : {}) })
      const recordOf = (...agents: object[]) => JSON.stringify({ id: pm, tool: 'claude-code', title: 'Acme PM', cwd: w.repo, lastSeenAt: NOW, agents })
      const close = async (more: object = {}) => (await ledgerTool(w.ctx(), { action: 'update', id: 1, status: 'done', qa: 'pass', qa_by: 'agent:q1', ...more })).text
      const reopen = () => ledgerTool(w.ctx(), { action: 'update', id: 1, status: 'open', owner: 'agent:a1b2c3' })
      const isDone = async () => (await items())[0]!.status === 'done'
      const board = async () => {
        const { text, json } = await boardOf(w.ctx(), ref, false)
        const tag = lang === 'en' ? '- [Agent to check] Work item T-01 "Coupon field": ' : '- [Agent 待確認] 工作項目 T-01「Coupon field」：'

        return { qa: json.items[0]!.qaShown, said: text.split('\n').filter(line => line.startsWith(tag)).join('\n') }
      }
      const cannotTell = lang === 'en' ? /whether its agent \(a1b2c3\) has delivered cannot be told: / : /無法確認負責的 Agent（a1b2c3）交付了沒有：/
      mkdirSync(paths(w.env).actors, { recursive: true })
      const whole = recordOf(agent('a1b2c3', 'running'))
      // Before any verdict: it does not count as awaiting QA.
      writeFileSync(file, whole.slice(0, 60))
      assert.equal((await board()).qa, null)
      // Cut off, empty, and a record of nobody's.
      for (const bytes of [whole.slice(0, 60), '', '{}']) {
        writeFileSync(file, bytes)
        const shown = (await board()).said
        assert.ok(shown.includes(t('blocker.recordDamaged', { file })), shown)
        const refused = await close()
        assert.match(refused, cannotTell)
        assert.ok(refused.includes(t('blocker.recordDamaged', { file })), refused)
        assert.equal(await isDone(), false)
        assert.equal(readFileSync(file, 'utf8'), bytes)
      }
      // Held open by another program.
      writeFileSync(file, recordOf(agent('a1b2c3', 'done')))
      const restore = patchFs(fsp => {
        const real = fsp.readFile as unknown as (...args: unknown[]) => Promise<unknown>
        Object.assign(fsp, { readFile: async (...args: unknown[]) => (String(args[0]) === file ? Promise.reject(Object.assign(new Error('EBUSY: resource busy'), { code: 'EBUSY' })) : real(...args)) })
      })
      const shut = await close().finally(restore)
      assert.match(shut, cannotTell)
      assert.ok(shut.includes(t('blocker.recordShut', { file, reason: 'EBUSY: resource busy' })), shut)
      assert.equal(await isDone(), false)
      // It opens again, and says done.
      await close()
      assert.equal(await isDone(), true)
      // The user's word lets it go while it is damaged.
      await reopen()
      writeFileSync(file, whole.slice(0, 60))
      assert.match(await close(), cannotTell)
      await close({ force: true, note: 'Acme said it is merged' })
      assert.equal(await isDone(), true)
      // Put aside by the PM's next event, a new one that reads in its place: nothing writes agents there, so none was lost.
      await reopen()
      writeFileSync(`${file}.damaged-${NOW}-0a1b2c`, whole.slice(0, 60))
      writeFileSync(file, recordOf())
      assert.equal((await board()).said, '')
      await close()
      assert.equal(await isDone(), true)
      // An agent there is a record of goes by it.
      await reopen()
      writeFileSync(file, recordOf(agent('a1b2c3', 'running')))
      assert.ok((await close()).includes(t('blocker.agent', { name: 'T-01 Coupon field', why: t('agent.state.running') })))
      assert.equal(await isDone(), false)
      writeFileSync(file, recordOf(agent('a1b2c3', 'done')))
      await close()
      assert.equal(await isDone(), true)
    })

    test('an agent\'s item is held by no other record than the PM\'s own, nor where a PM in a terminal has none (T-126)', async () => {
      await pmTool(w.ctx(), { action: 'claim' })
      await ledgerTool(w.ctx(), { action: 'add', text: 'Coupon field', owner: 'agent:a1b2c3' })
      mkdirSync(paths(w.env).actors, { recursive: true })
      const other = paths(w.env).actor('claude-code:pm10')
      writeFileSync(other, '{"id": "claude-code:pm')
      writeFileSync(`${other}.damaged-${NOW}-0a1b2c`, '{"id": "claude-code:pm')
      await ledgerTool(w.ctx(), { action: 'update', id: 1, status: 'done', qa: 'pass', qa_by: 'agent:q1' })
      assert.equal((await items())[0]!.status, 'done')
    })

    test('board answers with the ledger when the session records cannot be read', async () => {
      await ledgerTool(w.ctx(), { action: 'add', text: 'Coupon field' })
      mkdirSync(paths(w.env).actors, { recursive: true })
      writeFileSync(join(paths(w.env).actors, 'broken.json'), '{')
      const out = await boardTool(w.ctx(), {})
      assert.ok(!out.isError)
      assert.ok(out.text.includes('Coupon field'))
      assert.ok(out.text.includes(ct('board.noSessionsRead', { error: '' }).slice(0, 6)), out.text)
    })
  })
}
