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
import { createContext, runInContext } from 'node:vm'

import { MESSAGES, getLang, setLang } from '../../hooks/messages'
import { boardText, cardSummary, declaredOf, isErrorReply, keepAnswer, leftOf, liveTracks, parseLastWord, reportedText, reportWords, statusOf } from '../../hooks/sessions'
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
  // A deployment named after it changes nothing: with nothing else left it shows as done anyway.
  for (const line of ['交付：完成部署', '交付：已完成，已部署 2.4.1', 'Delivery: done, deployed as 2.4.1']) assert.deepEqual([declaredOf(line), board(line)], ['finished', 'done'], line)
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

/** The commit these words name, in this repository and on no remote branch. */
const unpushed = (words: string): PushCheck => ({ words, sha: '3fa1c2e', isPushed: false, isOwn: true, isClean: true, checkedAt: NOW })
const COMMITTED = 'Committed as 3fa1c2e.'

test('a line that opens with done is never a release made, whatever follows (T-106)', () => {
  for (const line of [
    // Asked for, later, conditional, or someone else's.
    '交付狀態：完成，請 PM 部署',
    '交付狀態：完成，請 PM 驗收後發布',
    '交付狀態：完成，PM 確認後部署',
    '交付狀態：完成（部署交給 PM）',
    '交付狀態：完成，部署到正式站請 PM 處理',
    'Delivery: done, should be released in 1.6.5',
    'Delivery: done, deployed once the PM approves',
    'Delivery: done, ready to be deployed',
    // Not done at all.
    'Delivery: done, nothing deployed',
    'Delivery: done, never released',
    'Delivery: done, but not live',
    // About a deployment, not one.
    '交付狀態：完成，部署指令已更新',
    '交付狀態：完成，已更新部署指令',
    'Delivery: done, released orders now show a badge',
  ]) {
    const said = `${COMMITTED}\n${line}`
    assert.equal(declaredOf(said), 'finished', line)
    assert.ok(leftOf(said, unpushed(said)).includes('push'), line)
    assert.equal(board(said, unpushed(said)), 'unreleased', line)
  }
  for (const line of ['交付狀態：完成，已發布 1.6.5', '交付：完成，已經部署到正式站', '交付：完成，已隨 2.4.1 上線', '交付：完成，部署完成', 'Delivery: done and deployed', 'Delivery: done, now live', 'Delivery: done, 2.4.1 is released']) assert.deepEqual([declaredOf(line), board(line)], ['finished', 'done'], line)
  // Preparing one, another version's, or the product's: the push its words leave still shows, as kept too.
  for (const line of [
    '交付狀態：完成發布 1.6.5 的準備',
    '交付狀態：完成部署到正式站的腳本',
    '交付狀態：完成，1.6.4 已發布，這項留到下一版',
    'Delivery: done, 1.6.4 is live, this goes in 1.6.5',
    '交付狀態：完成，修正已發布版本的下載連結',
    '交付狀態：完成，部署完成前先別合併',
  ]) {
    const said = `改好了，還沒 push。\n${line}`
    assert.deepEqual([declaredOf(said), board(said), board(keepAnswer(said, 800))], ['finished', 'unreleased', 'unreleased'], line)
  }
  // What only starts like a release: git and the words say what is left.
  assert.equal(declaredOf('交付：已 commit，尚未 push'), null)
  assert.deepEqual(leftOf('交付：已 commit，尚未 push', undefined), ['push'])
})

test('a delivery line never hides a commit git knows is not pushed; a report of a release still settles it (T-106)', () => {
  for (const line of ['交付：已部署 2.4.1', 'Delivery: deployed as 2.4.1', 'Delivery: done, deployed as 2.4.1', '交付：不需要部署']) {
    const said = `${COMMITTED}\n${line}`
    assert.deepEqual(leftOf(said, unpushed(said)), ['push'], line)
    assert.deepEqual(leftOf(said, { ...unpushed(said), isPushed: true }), [], line)
  }
  // The report tool's own field, as before: however its commit reached the release.
  const words = reportWords({ status: 'done', summary: 'Coupon field', commit: '3fa1c2e', delivery: 'released' })
  assert.equal(declaredOf(words), 'done')
  assert.deepEqual(leftOf(words, unpushed(words)), [])
})

test('a line quoted, in a code block or about the product is not the session’s own (T-106)', () => {
  for (const own of ['交付狀態：完成', 'Delivery: done']) {
    for (const after of [
      '> 交付狀態：卡住',
      '> Delivery: stuck',
      '```\n交付狀態：卡住\n```',
      '~~~text\nDelivery: in progress\n~~~',
      '- Delivery: in progress orders now show a badge',
      '- Delivery: stuck orders are listed first',
      '- Delivery: paused orders are grey',
      '- 交付：進行中的訂單加上標籤',
      '- 交付：未完成的訂單排在前面',
      '- 交付：完成後寄信給客戶',
    ]) {
      assert.equal(declaredOf(`${own}\n\n${after}`), 'finished', after)
      assert.equal(declaredOf(after), null, after)
      assert.equal(board(keepAnswer(`${own}\n\n${after}`, 800)), 'done', after)
    }
  }
  // Nor does a product line about finished ones settle a session that is stuck.
  for (const after of ['- Delivery: done orders move to the archive', '- 交付：完成的訂單移到封存']) assert.equal(declaredOf(`Delivery: stuck\n\n${after}`), 'stuck', after)
})

test('unfinished in other words, and a state set off by marks, is unfinished (T-106)', () => {
  for (const line of [
    '交付狀態：尚未完成',
    '交付狀態：還沒完成',
    '交付狀態：部分完成',
    '交付狀態：完成 80%',
    '交付狀態：完成一半',
    '交付狀態：暫停',
    '交付狀態：已暫停，等 PM 給權限',
    '交付狀態：仍在進行中',
    'Delivery: paused',
    'Delivery: not finished',
    'Delivery: partly done',
    'Delivery: in progress (T-12)',
    '交付狀態：`進行中`',
    '交付狀態：「進行中」，還剩匯出',
    'Delivery: `in progress`',
    '交付狀態：**進行中**',
    '## 交付狀態：進行中',
    '3. 交付狀態：進行中',
    '### Delivery: in progress',
    '2) Delivery: in progress',
  ]) {
    assert.equal(declaredOf(line), 'in_progress', line)
    assert.equal(board(keepAnswer(`${COMMITTED}\n${line}`, 800)), 'open', line)
  }
  for (const line of ['交付狀態：「卡住」', '交付狀態：卡住了', 'Delivery: `stuck` on the export', '# Delivery: blocked by the export']) assert.equal(declaredOf(line), 'stuck', line)
  assert.equal(declaredOf('交付狀態：「完成」'), 'finished')
  assert.equal(declaredOf('Delivery: `deployed`'), 'done')
})

test('several states of several items are read, and the least finished counts (T-106)', () => {
  const rows: [string, ReturnType<typeof declaredOf>][] = [
    ['交付狀態：完成（T-12）／進行中（T-13）', 'in_progress'],
    ['交付狀態：卡住（T-12）／完成（T-13）／進行中（T-14）', 'stuck'],
    ['Delivery: done (T-12) / in progress (T-13)', 'in_progress'],
    ['Delivery: deployed (T-12) / pending (T-13)', 'pending'],
    // One line for each item.
    ['交付：已部署\n交付：不需要部署\n交付：待部署', 'pending'],
    ['交付：待部署（等 PM 放行）\n交付：已部署 2.4.1\n交付：不需要部署', 'pending'],
    ['交付狀態：卡住（T-12）\n交付狀態：進行中（T-13）\n交付狀態：完成（T-14）', 'stuck'],
    ['Delivery: deployed 2.4.1\nDelivery: not needed\nDelivery: pending (waiting on the PM)', 'pending'],
    ['交付狀態：完成\n交付：不需要部署', 'none'],
    // The format, its places not filled in.
    ['交付狀態：完成（做完了）／進行中（還有步驟）／卡住（等使用者）', null],
  ]
  for (const [text, want] of rows) {
    assert.equal(declaredOf(text), want, text)
    if (want) assert.equal(declaredOf(keepAnswer(`${COMMITTED}\n${text}`, 800)), want, text)
  }
})

test('what is kept of an answer reads as the whole answer does, however long (T-106)', () => {
  const long = 'The coupon field checks its code against the price list. '.repeat(60)
  const lines = ['交付狀態：完成', '交付狀態：進行中', '交付狀態：卡住（等 PM 給權限）', '交付：待部署（等 PM 放行）', '**Delivery: deployed as 2.4.1**', 'Delivery: not needed', '> Delivery: stuck', '交付狀態：完成／進行中／卡住']
  for (const line of lines) {
    for (const answer of [line, `Fixed.\n${line}`, `${long}\n${line}`, `${line}\n${long}`, `${long}\n\n${line}\n\n${long}`, `Delivery: stuck\n…\n${long}\n${line}`, `\`\`\`\n${long}\n\`\`\`\n${line}`]) {
      const kept = keepAnswer(answer, 800)
      if (declaredOf(line)) assert.equal(declaredOf(kept), declaredOf(answer), `${kept.slice(0, 60)} … ${line}`)
      assert.ok(kept.length <= (declaredOf(answer) ? 8005 : 800), String(kept.length))
    }
  }
  // No delivery line: kept as ever, on one line and cut at the end.
  assert.equal(keepAnswer('Fixed.\n\nAll tests pass.', 800), 'Fixed. All tests pass.')
  assert.equal(keepAnswer(long, 800).length, 800)
})

test('the transcript’s last word keeps the delivery line, where no track is there to read (T-106)', () => {
  const long = 'The coupon field checks its code against the price list. '.repeat(10)
  for (const [line, status] of [['交付狀態：卡住', 'open'], ['Delivery: in progress', 'open'], ['Delivery: pending (waiting on the PM)', 'unreleased'], ['交付狀態：完成', 'done']] as const) {
    const word = parseLastWord(`[user] go on\n[assistant] ${long}\n${line}\n[result] done (success), 1 turns`, one.lastActivityAt)
    assert.equal(statusOf(one, undefined, word, NOW), status, line)
  }
})

test('done with a release still to come is pending, and a date is no share of the work (T-106)', () => {
  const rows: [string, ReturnType<typeof declaredOf>, ReturnType<typeof board>][] = [
    ['交付狀態：完成，待部署', 'pending', 'unreleased'],
    ['交付：完成，待部署 2.4.2', 'pending', 'unreleased'],
    ['交付：完成（待發布）', 'pending', 'unreleased'],
    ['Delivery: done, pending release', 'pending', 'unreleased'],
    ['Delivery: done, waiting for QA', 'pending', 'unreleased'],
    ['交付狀態：完成（12/23）', 'finished', 'done'],
    ['交付狀態：完成 1/31', 'finished', 'done'],
    ['Delivery: done (12/23)', 'finished', 'done'],
    // Any n/m may be one: no share, on whatever day.
    ['交付狀態：完成（1/5）', 'finished', 'done'],
    ['交付狀態：完成 2/3', 'finished', 'done'],
    ['Delivery: done (13/23)', 'finished', 'done'],
    ['Delivery: done (12/32)', 'finished', 'done'],
    ['交付狀態：完成 80%', 'in_progress', 'open'],
    ['Delivery: done 12 of 23', 'in_progress', 'open'],
  ]
  for (const [line, declared, status] of rows) {
    for (const said of [line, `Fixed.\n${line}`, `${filler(1200)}\n${line}`]) {
      const kept = keepAnswer(said, 800)
      assert.deepEqual([declaredOf(said), board(said), declaredOf(kept), board(kept)], [declared, status, declared, status], line)
    }
  }
})

test('a line that opens with the release says it was made, whatever its note; one that names the product does not (T-106)', () => {
  for (const line of [
    '交付：已部署（v2.4.1，部署後已驗證）',
    '交付：已部署（由 CI 自動部署）',
    '交付：已部署到正式站',
    '交付：已發布 1.6.5',
    '交付：已上線',
    'Delivery: deployed (v2.4.1, released by CI)',
    'Delivery: released 2.4.1',
    'Delivery: live on production',
    'Delivery: shipped.',
  ]) assert.equal(declaredOf(line), 'done', line)
  for (const line of ['交付：已部署的訂單加上標籤', '交付：已發布版本的下載連結已修正', 'Delivery: released orders show a badge', 'Delivery: live chat has a new icon']) assert.equal(declaredOf(line), null, line)
  assert.equal(declaredOf('交付：已部署測試站，正式站待部署'), 'pending')
})

/** Long text without a word on delivery, `n` characters or a little more. */
const filler = (n: number, lang: 'zh' | 'en' = 'en') => {
  const one = lang === 'en' ? 'The coupon field checks its code against the price list. ' : '折扣碼欄位會先比對價目表。'

  return one.repeat(Math.ceil(n / one.length)).trim()
}

test('what is kept of an answer gives the status the whole answer gives, however long (T-106)', () => {
  const rows: [string, string][] = [
    // The question after the line, in an answer that fits and in one that does not.
    [`Delivery: done\n\n${filler(570)}\nWhich one do you want?`, 'asking'],
    [`改好了。\n交付狀態：完成\n\n${filler(480, 'zh')}\n要用哪一個？`, 'asking'],
    [`Delivery: stuck\n\n${filler(570)}\nWhich one do you want?`, 'asking'],
    [`Fixed.\nDelivery: done\n${filler(3000)}\nWhich one do you want?`, 'asking'],
    [`${filler(3000)}\nDelivery: done\n${filler(3000)}\nWhich one do you want?`, 'asking'],
    // What stands right before it.
    ...[208, 1030, 2108, 9000].flatMap((n): [string, string][] => [
      [`${filler(n)}\n\nCommitted as 3fa1c2e.\nDelivery: done`, 'unreleased'],
      [`${filler(n, 'zh')}\n\ncommit 是 3fa1c2e。\n交付狀態：完成`, 'unreleased'],
      [`${filler(n)}\n\nNot pushed yet.\nDelivery: done`, 'unreleased'],
      [`${filler(n, 'zh')}\n\n還沒 push。\n交付狀態：完成`, 'unreleased'],
      [`${filler(n)}\n\nCI is still running.\nDelivery: done`, 'ci'],
      [`${filler(n)}\n\n交付狀態：卡住`, 'open'],
    ]),
  ]
  const status = (said: string) => board(said, said.includes('3fa1c2e') ? unpushed(said) : undefined)
  for (const [answer, want] of rows) {
    const label = `${answer.length}: ${answer.slice(0, 20)} … ${answer.slice(-40)}`
    assert.equal(status(answer), want, label)
    for (const max of [800, 2000, 8000]) {
      const kept = keepAnswer(answer, max)
      assert.equal(status(kept), want, `${max} of ${label}`)
      assert.ok(kept.length <= 8005, `${kept.length} of ${label}`)
      // One that fits is kept whole.
      const flat = (text: string) => text.replace(/\s+/g, ' ')
      if (flat(answer).length <= 8000) assert.equal(flat(kept), flat(answer))
    }
    // The transcript's last word, where no track is there to read; the board still shows the start alone.
    const word = parseLastWord(`[user] go on\n[assistant] ${answer}\n[result] done (success), 1 turns`, one.lastActivityAt)
    assert.equal(statusOf(one, undefined, word, NOW, undefined, word.said.includes('3fa1c2e') ? unpushed(word.said) : undefined), want, `last word of ${label}`)
    assert.ok(cardSummary(undefined, word).length <= 140)
  }
})

test('taught lines quoted beside the session’s own, or opening an answer, do not change what is kept of it (T-106)', () => {
  const taught = '交付：不需要部署\n交付：已部署（版本或位置）\n交付：待部署（等什麼）'
  for (const answer of [taught, `${taught}\n\nThe three forms.`, `交付狀態：完成\n\n${taught}`, `${taught}\n\n交付狀態：完成`]) assert.equal(declaredOf(keepAnswer(answer, 800)), declaredOf(answer), answer)
})

test('a code block on a list’s line, nested or never closed does not hide the line after it (T-106)', () => {
  for (const block of ['1. ```sh\n   npm test\n   ```', '- ```\n  npm test\n  ```', '```md\n```sh\nnpm test\n```\n```', '```\nnpm test']) assert.equal(declaredOf(`${block}\n交付狀態：卡住`), 'stuck', block)
  assert.equal(declaredOf('1. ```\n   交付狀態：卡住\n   ```'), null)
})

test('a state behind an emoji, a bracket or an item code is read; a share of the work is unfinished (T-106)', () => {
  for (const line of ['Delivery: 🔴 stuck', '交付狀態：（卡住）', '交付狀態：T-12 卡住', 'Delivery: T-12: stuck']) assert.equal(declaredOf(line), 'stuck', line)
  for (const line of ['交付狀態：🚧 進行中', 'Delivery: done 2 of 3', 'Delivery: done (2 of 3)']) assert.equal(declaredOf(line), 'in_progress', line)
  for (const line of ['交付狀態：✅ 完成', '交付狀態：完成 3/3', 'Delivery: done (3/3)', '交付狀態：完成 2/3', 'Delivery: done (2/3)', '交付狀態：完成 100%']) assert.equal(declaredOf(line), 'finished', line)
})

test('of a recap’s delivery line and the answer’s own, the later stands (T-106)', () => {
  assert.equal(board('交付：已部署 2.4.1', undefined, { recap: '匯出改好了。\n交付：待部署（等 PM 放行）' }), 'done')
  assert.equal(board('Delivery: stuck', undefined, { recap: 'Fixed.\nDelivery: done' }), 'open')
})

/**
 * How long `read` took, in ms, each time it was read: again while it takes `limit` or longer, up to three times in all.
 * A machine that stalls for a moment is over once; slow code is over every time, and then the last one is too. One that
 * reaches ten times the limit is stopped there and not read again: some slow patterns would go on for minutes.
 */
function timesOf(limit: number, read: () => unknown): number[] {
  const context = createContext({ read })
  const times: number[] = []
  do {
    const from = performance.now()
    try {
      // The one way to stop a search under way from the thread it runs in.
      runInContext('read()', context, { timeout: limit * 10 })
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ERR_SCRIPT_EXECUTION_TIMEOUT') throw err
    }
    times.push(performance.now() - from)
  } while (times.at(-1)! >= limit && times.at(-1)! < limit * 10 && times.length < 3)

  return times
}
const inMs = (times: number[]) => `${times.map(ms => Math.round(ms)).join(', ')} ms`

test('a very long answer, whatever it repeats, is read at once (T-106)', t => {
  const N = 100_000
  const spaces = ' '.repeat(N)
  for (const [name, text] of Object.entries({
    'spaces after done': `Delivery: done${spaces}x`,
    'tabs after 已': `交付：完成，已${'\t'.repeat(N)}x`,
    'spaces in a bracket': `交付：完成（${spaces}x`,
    'spaces before': `${spaces}交付：完成`,
    'delivery lines': '交付：完成\n'.repeat(N / 6),
    'different delivery lines': Array.from({ length: N / 12 }, (_, i) => `交付：完成 ${i}`).join('\n'),
    'empty delivery lines': '交付：\n'.repeat(N / 4),
    'blank lines': `交付：${'\n'.repeat(N)}x`,
    'fences': '```\n'.repeat(N / 4),
    'brackets': `Delivery: done ${'('.repeat(N)}`,
    'states': `Delivery: ${'done (a) / '.repeat(N / 11)}`,
    'marks': `${'*'.repeat(N)}交付：完成`,
    'one long line': `Delivery: done ${'x'.repeat(N)}`,
  })) {
    // Generous, for a slow machine: these took seconds before.
    for (const [way, read] of [['read', () => declaredOf(text)], ['kept', () => keepAnswer(text, 800)]] as const) {
      const times = timesOf(2000, read)
      t.diagnostic(`${name}: ${way} ${inMs(times)}`)
      assert.ok(times.at(-1)! < 2000, `${name}: ${way} ${inMs(times)}`)
    }
  }
})

/** The three places an answer is kept in: the mod's track, the core's, and the transcript's last word; with the status each gives. */
const KEPT_IN: [string, (answer: string) => [string, ReturnType<typeof board>]][] = [
  ['turn.complete', answer => statusOfKept(keepAnswer(answer, 800))],
  ['Stop', answer => statusOfKept(keepAnswer(answer, 2000))],
  [
    'the transcript',
    answer => {
      const word = parseLastWord(`[user] go on\n[assistant] ${answer}\n[result] done (success), 1 turns`, one.lastActivityAt)

      return [word.said, statusOf(one, undefined, word, NOW, undefined, word.said.includes('3fa1c2e') ? unpushed(word.said) : undefined)]
    },
  ],
]
const statusOfKept = (kept: string): [string, ReturnType<typeof board>] => [kept, board(kept, kept.includes('3fa1c2e') ? unpushed(kept) : undefined)]

test('what is left shows wherever a long answer says it (T-106)', () => {
  const bullets = (what: string) => Array.from({ length: 4 }, (_, i) => `- ${what} ${i + 1}: the coupon field checks its code against the price list before the order goes out.`).join('\n')
  // An ordinary summary: what changed, the commit in its middle, the checks, and the line it was taught to end with.
  const summary = `## What changed\n${bullets('Change')}\n\n## Commit\nCommitted as 3fa1c2e on the feature branch.\n\n## Checks\n${bullets('Check')}`
  assert.ok(summary.length > 800 && summary.length < 1000, String(summary.length))
  const rows: [string, string][] = [
    [`${summary}\nDelivery: done`, 'unreleased'],
    [`${summary}\nDelivery: deployed (v2.4.1)`, 'unreleased'],
  ]
  for (const n of [900, 1500, 3000, 7000]) {
    for (const [left, status] of [['Committed as 3fa1c2e.', 'unreleased'], ['Not pushed yet.', 'unreleased'], ['CI is still running.', 'ci'], ['commit 是 3fa1c2e。', 'unreleased'], ['還沒 push。', 'unreleased'], ['CI 還在跑。', 'ci']] as const) {
      for (const part of [0, 0.25, 0.5, 0.75, 1]) {
        const at = Math.round(n * part)
        rows.push([`${at ? `${filler(at)}\n` : ''}${left}\n${at < n ? `${filler(n - at)}\n` : ''}Delivery: done`, status])
      }
    }
  }
  for (const [answer, want] of rows) {
    assert.equal(statusOfKept(answer)[1], want)
    for (const [where, keep] of KEPT_IN) assert.equal(keep(answer)[1], want, `${where}, ${answer.length}: ${answer.slice(0, 40)} … ${answer.slice(-60)}`)
  }
  // With no delivery line: kept as ever.
  for (const [i, max] of [800, 2000].entries()) assert.equal(KEPT_IN[i]![1](summary.repeat(3))[0].length, max)
  assert.equal(statusOfKept(keepAnswer(summary.repeat(12), 8000))[0].length, 8000)
  assert.equal(KEPT_IN[0]![1](summary)[1], 'unreleased')
})

test('an answer kept long is shown as short as before: the board, the cards, the galaxy (T-106)', () => {
  const answer = `${filler(3500)}\nNot pushed yet.\n${filler(3400)}\nDelivery: done`
  for (const [i, [where, keep]] of KEPT_IN.entries()) {
    const kept = keep(answer)[0]
    assert.ok(kept.length > 6900, where)
    const track: Track | undefined = i < 2 ? { id: one.id, title: one.title, cwd: '', plan: [], recap: null, ask: null, lastPrompt: '', lastAnswer: kept, turnAt: NOW - 5 * 60_000, planAt: 0 } : undefined
    const word = i < 2 ? undefined : { said: kept, isAsking: false, isWaiting: false, activity: one.lastActivityAt, error: null }
    const summary = cardSummary(track, word)
    assert.ok(summary.length <= (track ? 800 : 140) && !summary.includes('\n'), `${where}: ${summary.length}`)
    const text = boardText({ project: { name: 'Acme Shop', path: '' }, sessions: [one], tracks: track ? { [one.id]: track } : {}, words: word ? { [one.id]: word } : {}, ledger: [], now: NOW } as unknown as Parameters<typeof boardText>[0])
    assert.ok(text.includes('The coupon field'), text)
    for (const line of text.split('\n')) assert.ok(line.split('The coupon field').length < 5, `${where}: ${line.length}: ${line}`)
  }
})

test('a transcript answer with no delivery line is shown at 140 characters, on the card and on the board (T-112)', () => {
  const was = getLang()
  try {
    for (const lang of LANGS) {
      setLang(lang)
      for (const text of ['en', 'zh'] as const) {
        for (const left of ['', text === 'en' ? '\nNot pushed yet.' : '\n還沒 push。']) {
          const answer = `${filler(3000, text)}${left}`
          const word = lastWord(answer)
          assert.ok(word.said.length > 2900, String(word.said.length))
          const shown = `${answer.slice(0, 139)}…`
          assert.equal(cardSummary(undefined, word), shown)
          const board = boardText({ project: { name: 'Acme Shop', path: '' }, sessions: [one], tracks: {}, words: { [one.id]: word }, ledger: [], now: NOW, isIncludingDone: true } as unknown as Parameters<typeof boardText>[0])
          assert.ok(board.includes(MESSAGES[lang]['board.untracked'].replace('{said}', shown)), `${lang}: ${board}`)
          assert.ok(!board.includes(answer.slice(0, 140)), `${lang}, shown longer: ${board}`)
        }
      }
    }
  } finally {
    setLang(was)
  }
})

/** A session's last message as list_events gives it. */
const lastWord = (answer: string, end = 'done (success), 1 turns') => parseLastWord(`[user] go on\n[assistant] ${answer}\n[result] ${end}`, one.lastActivityAt)

test('what a long last message says is left is read from the transcript wherever it stands, with no delivery line; it is shown as short as before (T-112)', () => {
  const rows: [string, 'en' | 'zh', ReturnType<typeof board>][] = [
    ["Pushed; CI is still running, I'll deploy once it passes.", 'en', 'ci'],
    ['Not pushed yet.', 'en', 'unreleased'],
    ['Committed as 3fa1c2e.', 'en', 'unreleased'],
    ['2.4.2 is not released yet.', 'en', 'unreleased'],
    ['已推上 main，CI 還在跑，通過後再部署。', 'zh', 'ci'],
    ['還沒 push。', 'zh', 'unreleased'],
    ['commit 是 3fa1c2e。', 'zh', 'unreleased'],
    ['2.4.2 還沒部署到正式站。', 'zh', 'unreleased'],
  ]
  // A track two hours behind its session: the transcript's last word stands for its words (liveTracks).
  const behind: Track = { id: one.id, title: one.title, cwd: '', plan: [], recap: null, ask: null, lastPrompt: '', lastAnswer: 'Started.', turnAt: NOW - 7_200_000, planAt: 0 }
  for (const [left, lang, want] of rows) {
    // The last one is longer than what is kept: its end is, as its start is.
    for (const [before, after] of [[150, 0], [3000, 0], [1500, 1500], [7000, 0], [20_000, 0]] as const) {
      const answer = `${filler(before, lang)}\n${left}${after ? `\n${filler(after, lang)}` : ''}`
      const word = lastWord(answer)
      const push = word.said.includes('3fa1c2e') ? unpushed(word.said) : undefined
      const label = `${before}+${after}: ${left}`
      assert.equal(statusOf(one, undefined, word, NOW, undefined, push), want, label)
      const live = liveTracks([one], { [one.id]: behind }, { [one.id]: word })[one.id]!
      assert.equal(statusOf(one, live, word, NOW, undefined, push), want, `behind, ${label}`)
      assert.ok(word.said.length <= 8000, `${word.said.length}: ${label}`)
      // Shown: the first 140 characters under the card, 120 or 160 of them on the board.
      const start = answer.replace(/\s+/g, ' ')
      assert.equal(cardSummary(undefined, word), `${start.slice(0, 139)}…`)
      for (const track of [undefined, behind]) {
        const text = boardText({ project: { name: 'Acme Shop', path: '' }, sessions: [one], tracks: track ? { [one.id]: track } : {}, words: { [one.id]: word }, push: push ? { [one.id]: push } : {}, ledger: [], now: NOW } as unknown as Parameters<typeof boardText>[0])
        assert.ok(text.includes(start.slice(0, 100)), text)
        assert.ok(!text.includes(start.slice(0, 160)), `shown longer: ${label}`)
      }
    }
  }
  // A question at its end is still shown from the message's start, no longer than before.
  const asking = lastWord(`${filler(3000)}\nWhich one do you want?`)
  assert.equal(liveTracks([one], { [one.id]: behind }, { [one.id]: asking })[one.id]!.ask!.length, 140)
  // Nothing left, however long: ended, as before.
  assert.equal(statusOf(one, undefined, lastWord(filler(7000)), NOW), 'done')
})

test('a very long last message, whatever it repeats, is read at once (T-112)', t => {
  const N = 100_000
  const stalled: string[] = []
  for (const [name, unit] of Object.entries({ letters: 'x', spaces: ' ', blanks: '\n', questions: '? ', hex: '3fa1c2e ', 'one hash': '3f', negations: '還沒', 'not': 'not ', 於: '於', quotes: '「', backticks: '`', commas: '，', CI: 'CI ', 等: '等', once: 'once it ', 背景: '背景', 的: 'a 的', push: 'push', 'push or': 'push or ', 之後: '之後', commit: 'commit ', bullets: '- a\n', marks: '**', sentences: 'Not pushed. ' })) {
    const text = unit.repeat(Math.ceil(N / unit.length))
    for (const [answer, end] of [[text], [`${text}x`], [`x${text}\nNot pushed yet.`], [`You've hit your weekly limit · ${text}`, 'error']] as const) {
      const times = timesOf(200, () => statusOf(one, undefined, lastWord(answer, end), NOW))
      assert.ok(times.at(-1)! < 200, `${name}: ${inMs(times)}`)
      if (times.length > 1) stalled.push(`${name}: ${inMs(times)}`)
    }
  }
  t.diagnostic(stalled.length ? `over 200 ms, then under it: ${stalled.join('; ')}` : 'all under 200 ms')
})

test('quoted words are blanked where their marks close, and only there (T-129)', () => {
  const blank = (n: number) => ' '.repeat(n)
  for (const [open, close] of ['「」', '『』', '“”']) {
    // Up to 400 characters between them, line ends too; one more and it is no quote.
    assert.equal(reportedText(`a${open}${'\n'.repeat(400)}${close}b`), `a${blank(402)}b`)
    assert.equal(reportedText(`a${open}${'x'.repeat(401)}${close}b`), `a${open}${'x'.repeat(401)}${close}b`)
    // Of many opened, the first that is near enough to the closing one.
    assert.equal(reportedText(`${open!.repeat(500)}${close}b`), `${open!.repeat(99)}${blank(402)}b`)
  }
  for (const mark of ['"', '`']) {
    assert.equal(reportedText(`a${mark}${'x'.repeat(900)}${mark}b${mark}c`), `a${blank(902)}b${mark}c`)
    // Not over a line's end: the second mark opens on its own line.
    assert.equal(reportedText(`a${mark}x\nb${mark}y${mark}c`), `a${mark}x\nb${blank(3)}c`)
  }
  // A mark inside another's quote opens nothing, and one found before is not used after it is passed.
  assert.equal(reportedText('「a『b」c』d「e」f'), `${blank(5)}c』d${blank(3)}f`)
})

test('a very long answer is kept as the start and the end of all of it on one line, wherever its white space stands (T-129)', () => {
  const max = 300
  // Around the lengths where only its ends are put on one line, and with ends that hold nearly nothing there.
  for (const length of [299, 301, 1199, 1200, 1201, 1202, 1210, 5000]) {
    for (const unit of ['a', 'ab \r\n', 'ab  c\n', '字　', '\n']) {
      for (const lead of ['', 'x', 'ab ', '\n\n']) {
        const text = `${lead}${unit.repeat(length)}`.slice(0, length - 1) + 'z'
        const line = text.replace(/\s+/g, ' ').trim()
        const want = line.length <= max ? line : `${line.slice(0, max - 77)}…\n${line.slice(-75)}`
        assert.equal(keepAnswer(text, max), want, JSON.stringify([length, unit, lead]))
      }
    }
  }
})

test('the words an error ended a turn with, or that name a commit, are read at once whatever they repeat (T-112)', t => {
  const N = 8000
  const runs = { dots: '.', dashes: '—', 'full-width marks': '。', brackets: '（', quotes: '「', backticks: '`', spaces: ' ', 'full-width spaces': '　', 'line ends': '\n', digits: '1', letters: 'a', 'Chinese words': '不' }
  const open = ['', "You've hit your", "You've hit your weekly limit · resets 3pm", '已達用量上限 於', 'commit', 'amend', '判為', '不用', 'Delivery: done (', 'run']
  let worst = { ms: 0, name: '' }
  for (const [run, mark] of Object.entries(runs)) {
    for (const start of open) {
      const text = `${start}${mark.repeat(N)}x`
      const ways: Record<string, () => unknown> = {
        'the error ends the turn': () => statusOf(one, undefined, { said: text, isAsking: false, isWaiting: false, activity: one.lastActivityAt, error: null, isError: true }, NOW),
        "an agent's reply": () => isErrorReply(text),
        'an answer': () => board(text),
        // A quote is blanked to as many spaces before the rest is read.
        'after a quote': () => board(`${start}「${mark === '「' ? 'a' : mark}」`.repeat(40) + text),
      }
      for (const [way, read] of Object.entries(ways)) {
        const times = timesOf(700, read)
        const ms = times.at(-1)!
        if (times.length > 1 && ms < 700) t.diagnostic(`over 700 ms, then under it: ${way}: ${start} + ${run}: ${inMs(times)}`)
        if (ms > worst.ms) worst = { ms, name: `${way}: ${start} + ${run}` }
        // Generous, for a slow machine: a run of marks took a second, and one of 2,000 spaces after "commit" half a minute.
        assert.ok(ms < 700, `${way}: ${start} + ${run}: ${inMs(times)}`)
      }
    }
  }
  t.diagnostic(`the slowest: ${Math.round(worst.ms)} ms (${worst.name})`)
})

test('a release said to be made well, formally or checked is one; product text and what is pending are not (T-112)', () => {
  for (const line of [
    '交付：已部署並驗證',
    '交付：已部署並已驗證，正式站正常',
    '交付：已上線並測試通過',
    '交付：已成功部署到正式站',
    '交付：已經成功上線',
    '交付：已部署成功',
    '交付：已正式發布 1.6.5',
    '交付：已正式上線',
    'Delivery: deployed and verified',
    'Delivery: deployed and verified on production',
    'Delivery: released and tested (v1.6.5)',
    'Delivery: deployed successfully',
    'Delivery: deployed successfully to production',
    'Delivery: successfully deployed 1.6.5',
  ]) {
    assert.deepEqual([declaredOf(line), board(line)], ['done', 'done'], line)
    // A commit git knows is not pushed is never hidden.
    const said = `${COMMITTED}\n${line}`
    assert.deepEqual([leftOf(said, unpushed(said)), board(said, unpushed(said))], [['push'], 'unreleased'], line)
  }
  for (const line of [
    '交付：已部署版本的下載連結已修正',
    '交付：已正式發布版本的下載連結已修正',
    '交付：已成功部署的訂單加上標籤',
    '交付：已部署成功的訂單加上標籤',
    '交付：已發布並驗證的商品加上標籤',
    '交付：已發布並下架的商品不再顯示',
    '交付：已部署並驗證失敗',
    'Delivery: deployed and verified orders show a badge',
    'Delivery: released and archived orders show a badge',
    'Delivery: successfully shipped orders show a badge',
    'Delivery: live and upcoming events are sorted',
  ]) assert.equal(declaredOf(line), null, line)
  // What is still to come is looked at first.
  for (const line of ['交付：已成功部署到測試站，正式站待部署', '交付：已部署並驗證測試站，尚未發布', 'Delivery: deployed and verified on staging, production pending', 'Delivery: deployed successfully to staging, not yet released']) assert.deepEqual([declaredOf(line), board(line)], ['pending', 'unreleased'], line)
})
