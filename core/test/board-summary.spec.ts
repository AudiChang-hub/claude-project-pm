/**
 * T-238: what the board and ledger tools answer a model with, through the core: a summary that is whole each time,
 * `full` for every item's criteria and note, and the same board as before for people. Synthetic Acme data only; the
 * summary itself is tested with the mod's (tests/boardtext.test.ts).
 */
import assert from 'node:assert/strict'
import { afterEach, beforeEach, describe, test } from 'node:test'

import { t } from '../../hooks/messages'
import { stepWord } from '../../hooks/progress'
import type { LedgerItem } from '../../types'
import { longItem } from '../../tests/acmeledger'
import { boardCommand } from '../src/cli'
import { toolDefinitions } from '../src/mcp'
import { resolveProject } from '../src/project'
import { changeProject } from '../src/store'
import type { CoreItem } from '../src/types'
import { boardTool, ledgerTool, pmTool, reportTool } from '../src/tools'
import { LANGS, world } from './helpers'
import type { World } from './helpers'

const DEV = 'claude-code:dev1'
const QA = { by: 'agent:q1', at: 1, note: '' }

for (const lang of LANGS) {
  describe(`the tools' summary (${lang})`, { timeout: 120_000 }, () => {
    let w: World
    beforeEach(async () => {
      w = world(lang)
      await pmTool(w.ctx(), { action: 'claim' })
      await reportTool(w.ctx(DEV), { status: 'done', summary: 'Coupon field added', delivery: 'not_needed', title: 'Coupon work' })
      const items: LedgerItem[] = [
        ...Array.from({ length: 60 }, (_, i) => longItem(i + 1, null, { status: 'done' })),
        longItem(61, DEV),
        longItem(62, null, { qa: { ...QA, result: 'fail', note: 'one cent short', commit: 'bad0001' } }),
        longItem(63, null, { note: 'Waiting for the user to pick A or B' }),
        longItem(64, 'claude-code:dev2'),
        ...Array.from({ length: 45 }, (_, i) => longItem(i + 65)),
      ]
      await reportTool(w.ctx('claude-code:dev2'), { status: 'in_progress', summary: 'Half done' })
      await changeProject((await resolveProject(w.repo))!, project => ({ project: { ...project, ledger: items as CoreItem[], nextId: 110 }, result: null }), w.env)
    })
    afterEach(() => w.done())

    test('the board tells each open item once, and what needs the PM with what to do; full tells it as before', async () => {
      const [brief, full] = [(await boardTool(w.ctx(), {})).text, (await boardTool(w.ctx(), { full: true })).text]
      assert.ok(brief.length * 2 < full.length, `${brief.length} of ${full.length}`)
      for (let id = 61; id < 110; id++) assert.equal(brief.split(`項目${id}：`).length - 1, 1, `T-${id} in\n${brief}`)
      assert.doesNotMatch(brief, /條件\d+：/)
      // Of a note, only its start: item 109's is told, cut short.
      assert.ok(brief.includes(`${t('board.itemNote', { note: '' })}備註109：`) && !brief.includes(longItem(109).note), brief)
      assert.match(full, /條件109：/)
      const lineOf = (id: number) => brief.split('\n').find(line => line.includes(`T-${id}`))!
      assert.ok(lineOf(61).startsWith(t('board.attention.qaAwaiting', { code: 'T-61' }).split('T-61')[0]!), lineOf(61))
      assert.match(lineOf(62), /one cent short.*bad0001/)
      assert.match(lineOf(63), /Waiting for the user to pick A or B/)
      assert.ok(brief.includes(`\n${t('board.attention.unassignedMany', { n: 45, progress: t('progress.at', { pct: 0, step: stepWord('unassigned') }) })}\n  T-65 項目65：`), brief)
      // Every project's too; and the done ones on request, in the summary's words.
      assert.ok((await boardTool(w.ctx(), { scope: 'all' })).text.includes(brief.split('\n').find(line => line.includes('T-62'))!))
      const done = (await boardTool(w.ctx(), { include_done: true })).text
      assert.match(done, /- T-01 \(id 1\) \[done\] 項目1：/)
      assert.doesNotMatch(done, /條件\d+：/)
    })

    test('the ledger\'s list is a summary too, an item asked for by id is whole', async () => {
      const list = async (more: object = {}) => (await ledgerTool(w.ctx(), { action: 'list', ...more })).text
      const [brief, full] = [await list(), await list({ full: true })]
      assert.ok(brief.length * 2 < full.length, `${brief.length} of ${full.length}`)
      assert.deepEqual(brief.match(/^T-\d+/gm), full.match(/^T-\d+/gm))
      assert.match(full, /條件109：/)
      const item = longItem(109)
      const whole = await list({ id: 109 })
      for (const text of [item.text, item.note, item.criteria!]) assert.ok(whole.includes(text), whole)
    })

    test('people see every item as before: the terminal\'s board and the web board\'s JSON are no summary', async () => {
      const printed = (await boardCommand(w.ctx(), [])).text
      for (const id of [61, 62, 63, 64, 65, 109]) assert.ok(printed.includes(`- T-${id} (id ${id}) [open] 項目${id}：`), `T-${id} in\n${printed}`)
      assert.match(printed, /條件109：/)
      const json = (await boardTool(w.ctx(), {})).structured as { attention: { text: string; item?: number }[]; items: LedgerItem[] }
      assert.ok(json.attention.some(line => line.item === 109 && line.text === t('board.attention.unassigned', { code: 'T-109', text: longItem(109).text })))
      assert.equal(json.items.find(item => item.id === 109)!.criteria, longItem(109).criteria)
    })

    test('the tools say how to get the rest', () => {
      for (const name of ['board', 'ledger']) {
        const full = (toolDefinitions().find(tool => tool.name === name)!.inputSchema.properties as unknown as Record<string, { type: string; description: string }>).full!
        assert.deepEqual(full, { type: 'boolean', description: t(name === 'board' ? 'tool.board.full' : 'tool.ledger.full') })
        assert.match(full.description, /\bid\b/)
      }
    })
  })
}
