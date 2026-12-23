/**
 * The delivery line a session without the `report` tool ends its summary with (T-106): every line the words teach, in
 * the CLAUDE.md section, the skill, role.delivery, any other message and the docs, taken from there and not written out
 * again here, is one the board reads, and reads as what it says. A line taught later and not read fails here.
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, test } from 'node:test'
import { fileURLToPath } from 'node:url'

import { MESSAGES } from '../../hooks/messages'
import { declaredOf, leftOf, statusOf } from '../../hooks/sessions'
import type { PushCheck, Session, Track } from '../../types'
import { CORE_MESSAGES } from '../src/messages'
import { LANGS, NOW } from './helpers'

const one: Session = { id: 'local_dev', title: 'Coupon field', cwd: '', isRunning: false, lastActivityAt: new Date(NOW - 5 * 60_000).toISOString(), isPinned: false, hasOpenPr: false }
/** What the board makes of a session whose last answer is `text`. */
const board = (text: string, push?: PushCheck, extra: Partial<Track> = {}) =>
  statusOf(one, { id: one.id, title: one.title, cwd: '', plan: [], recap: null, ask: null, lastPrompt: '', lastAnswer: text, turnAt: NOW - 5 * 60_000, planAt: 0, ...extra }, undefined, NOW, undefined, push)

/** A delivery line, up to the quote, code mark or line end that closes it. */
const LINE = /(?:交付狀態|交付|Delivery)\s*[:：]\s*[^」"`\n]+/g
/** The states a taught line offers: one, or several a session picks from. */
const statesOf = (line: string) => {
  const [, head, value] = /^([^:：]+[:：]\s*)(.+)$/.exec(line)!

  return value!.split(/\s*[／/]\s*/).map(state => `${head}${state.trim()}`)
}

/** What each taught state means: how it is read, and the board's status when nothing else is left. */
const MEANS: Record<string, [ReturnType<typeof declaredOf>, ReturnType<typeof board>]> = {
  完成: ['finished', 'done'],
  進行中: ['in_progress', 'open'],
  卡住: ['stuck', 'open'],
  不需要部署: ['none', 'done'],
  已部署: ['done', 'done'],
  待部署: ['pending', 'unreleased'],
  done: ['finished', 'done'],
  'in progress': ['in_progress', 'open'],
  stuck: ['stuck', 'open'],
  'not needed': ['none', 'done'],
  deployed: ['done', 'done'],
  pending: ['pending', 'unreleased'],
}
const stateOf = (line: string) => line.replace(/^[^:：]+[:：]\s*/, '').replace(/\s*[（(].*$/, '').trim()

for (const lang of LANGS) {
  describe(`the delivery line (${lang})`, () => {
    const tables = { ...MESSAGES[lang], ...CORE_MESSAGES[lang] } as Record<string, string>
    const taught = Object.entries(tables).flatMap(([key, text]) => [...text.matchAll(LINE)].map(m => ({ key, line: m[0].trim() })))

    test('is taught where it is known to be: the CLAUDE.md section, the skill and role.delivery', () => {
      const lines = (key: string) => taught.filter(one => one.key === key).length
      assert.deepEqual([lines('claude.section'), lines('skill.body'), lines('role.delivery')], [1, 1, 3])
    })

    test('every state a message teaches is read, and as what it says (T-106)', () => {
      for (const { key, line } of taught) {
        for (const state of statesOf(line)) {
          const means = MEANS[stateOf(state)]
          assert.ok(means, `${key} teaches a state this test does not know: ${state}`)
          for (const said of [state, `All merged.\n${state}`, `- **${state}**`]) assert.deepEqual([declaredOf(said), board(said)], means, `${key}: ${said}`)
        }
      }
    })

    test('a line that lists the states to pick from is the format, not a state (T-106)', () => {
      for (const { key, line } of taught.filter(one => statesOf(one.line).length > 1)) {
        assert.equal(declaredOf(line), null, `${key}: ${line}`)
        assert.equal(board(line), 'done', `${key}: ${line}`)
        // The state reported before or after it stands.
        const stuck = statesOf(line).at(-1)!
        assert.equal(declaredOf(`${stuck}\n${line}`), 'stuck')
        assert.equal(declaredOf(`${line}\n${stuck}`), 'stuck')
      }
      // The three lines of role.delivery quoted together, one under the other, likewise.
      const role = taught.filter(one => one.key === 'role.delivery').map(one => one.line).join('\n')
      assert.equal(declaredOf(role), null, role)
      // The whole text that teaches it, quoted.
      for (const key of ['claude.section', 'skill.body', 'role.delivery']) assert.equal(declaredOf(tables[key]!), null, key)
    })
  })
}

test('every delivery line the docs give is read (T-106)', () => {
  for (const file of ['how-it-works.md', 'how-it-works.zh-TW.md']) {
    const text = readFileSync(join(fileURLToPath(new URL('../../docs/', import.meta.url)), file), 'utf8')
    // Those given as a line to write: in a code mark or quotes, not a sentence about delivery.
    const lines = [...text.matchAll(LINE)].filter(m => /[`「"]/.test(text[m.index - 1] ?? '')).map(m => m[0].trim())
    assert.ok(lines.length > 0, file)
    for (const line of lines.flatMap(statesOf)) assert.equal(declaredOf(line), MEANS[stateOf(line)]?.[0], `${file}: ${line}`)
  }
})

test('done says the work is done, never that it was pushed, released or deployed: what is left still shows (T-106)', () => {
  for (const line of ['交付狀態：完成', '交付：已完成', 'Delivery: done', 'Delivery status: done (all tests pass)']) {
    const said = `Committed as 3fa1c2e.\n${line}`
    const push = (isPushed: boolean): PushCheck => ({ words: said, sha: '3fa1c2e', isPushed, isOwn: true, isClean: true, checkedAt: NOW })
    assert.deepEqual(leftOf(said, push(false)), ['push'], line)
    assert.equal(board(said, push(false)), 'unreleased', line)
    assert.equal(board(said, push(true)), 'done', line)
    assert.deepEqual(leftOf(`Not pushed yet.\n${line}`, undefined), ['push'], line)
    assert.deepEqual(leftOf(`2.4.2 還沒部署到正式站。\n${line}`, undefined), ['release'], line)
    assert.equal(board(`Pushed to main; CI is still running.\n${line}`), 'ci', line)
    // Steps left on its task list are left, whatever the line says.
    assert.equal(board(line, undefined, { plan: [{ content: 'Add the coupon field', status: 'pending' }] }), 'open', line)
  }
  // Done and deployed, said in one line: released.
  for (const line of ['交付：完成部署', '交付：已完成，已部署 2.4.1', 'Delivery: done, deployed as 2.4.1']) assert.equal(declaredOf(line), 'done', line)
  for (const line of ['交付狀態：完成，之後由 PM 部署', 'Delivery: done, not deployed', '交付：完成部署文件']) assert.equal(declaredOf(line), 'finished', line)
})

test('in progress and stuck are unfinished, unless its background work still runs or its work items were closed since (T-106)', () => {
  for (const line of ['交付狀態：進行中', '交付狀態：卡住（等 PM 給權限）', 'Delivery: in progress, waiting on the PM', 'Delivery: stuck (pending an answer)']) {
    assert.equal(board(line), 'open', line)
    assert.equal(board(line, undefined, { background: [{ id: 'b1', label: 'npm test', at: NOW - 60_000 }] }), 'waiting', line)
    assert.equal(board(line, undefined, { ask: 'Which column?' }), 'asking', line)
    // Closed by the person after it spoke: settled, as every verdict read from its words.
    assert.equal(statusOf(one, { id: one.id, title: one.title, cwd: '', plan: [], recap: null, ask: null, lastPrompt: '', lastAnswer: line, turnAt: NOW - 5 * 60_000, planAt: 0 }, undefined, NOW, undefined, undefined, NOW), 'done', line)
    // The last line stands.
    assert.equal(declaredOf(`${line}\n…\nDelivery: done`), 'finished', line)
  }
})

test('a line that quotes or explains the format is no state (T-106)', () => {
  for (const line of [
    '交付狀態：完成／進行中／卡住，三選一',
    '交付狀態：完成、進行中、卡住',
    '交付狀態：完成 | 進行中 | 卡住',
    '交付狀態：完成或進行中',
    '交付：不需要部署／已部署／待部署',
    '交付狀態：完成 表示這個 Session 的工作做完了',
    '「交付狀態：完成」',
    '`Delivery: done`',
    '最後寫一行「交付狀態：進行中」',
    'Delivery: done / in progress / stuck',
    'Delivery: <done | in progress | stuck>',
    'Delivery: done, in progress, or stuck',
    'Delivery: not needed / deployed / pending',
    'Delivery: done means the work is finished',
    'Without the tool, end with a line "Delivery: stuck".',
  ]) {
    assert.equal(declaredOf(line), null, line)
    assert.equal(board(line), 'done', line)
  }
  // Two things said in one line are still read as before.
  assert.equal(declaredOf('交付：已部署 2.4.1；2.4.2 待部署'), 'pending')
  assert.equal(declaredOf('Delivery: deployed, 2.4.2 pending'), 'pending')
})
