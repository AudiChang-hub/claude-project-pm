import { expect, test } from 'claude-code/testing'

import { MESSAGES, setLang, t } from '../hooks/messages'
import type { Lang } from '../hooks/messages'
import { boardText, heldKey, ledgerText } from '../hooks/sessions'
import type { BoardInput } from '../hooks/sessions'
import { NOW, bigProject, longItem, middleProject, report, session, smallProjects, track } from './acmeledger'

// T-238: what the board and ledger tools answer the model with is a summary, whole each time, in which nothing that
// needs the PM is missing. Synthetic Acme data only.
const LANGS: Lang[] = ['zh-TW', 'en']
const said = <T>(lang: Lang, make: () => T): T => {
  setLang(lang)
  try {
    return make()
  } finally {
    setLang('zh-TW')
  }
}
const brief = (input: BoardInput) => boardText({ ...input, isBrief: true })
/** The lines under a heading. */
const under = (text: string, heading: string) => (text.split(`\n${heading}\n`)[1] ?? '').split('\n\n')[0]!.split('\n')
const count = (text: string, part: string) => text.split(part).length - 1
const codeOf = (id: number) => `T-${String(id).padStart(2, '0')}`
const openOf = (input: BoardInput) => input.ledger.filter(item => item.status === 'open')
/** How a title of the made-up project starts, as no other does. */
const titled = (id: number) => `項目${id}：`

for (const lang of LANGS) {
  test(`T-238 (${lang}): a project of 230 items is told in half the characters or fewer, one of 40 in two thirds, and a small one in no more than before`, () =>
    said(lang, () => {
      // The middle one is nearly all things that need the PM, which keep their lines and the start of their notes: less of it can go.
      for (const [input, times] of [[bigProject(), 2], [middleProject(), 1.5]] as const) {
        expect(brief(input).length * times).toBeLessThan(boardText(input).length)
        expect(ledgerText(input.ledger, false, true).length * times).toBeLessThan(ledgerText(input.ledger).length)
        for (const isIncludingDone of [false, true]) expect(brief({ ...input, isIncludingDone }).length * 1.5).toBeLessThan(boardText({ ...input, isIncludingDone }).length)
      }
      const longer = smallProjects().filter(({ input }) => brief(input).length > boardText(input).length || ledgerText(input.ledger, false, true).length > ledgerText(input.ledger).length)
      expect(longer.map(one => one.name)).toEqual([])
    }))

  test(`T-238 (${lang}): every open item is in the summary, its title once`, () =>
    said(lang, () => {
      for (const input of [bigProject(), middleProject(), ...smallProjects().map(one => one.input)]) {
        const [text, list] = [brief(input), ledgerText(input.ledger, false, true)]
        for (const { id, text: title } of openOf(input)) {
          expect([id, text.includes(codeOf(id)), list.includes(codeOf(id))]).toEqual([id, true, true])
          if (!title.startsWith(titled(id))) continue
          // Two things to do about one item are two lines: its owner is gone, and it awaits its QA.
          const isTwice = input.ledger.find(one => one.id === id)!.owner === 'local_gone'
          expect([id, count(text, titled(id))]).toEqual([id, isTwice ? 2 : 1])
          expect([id, count(list, titled(id))]).toEqual([id, 1])
        }
      }
    }))

  test(`T-238 (${lang}): whatever needs the PM keeps its line, with what to do next`, () =>
    said(lang, () => {
      const heading = t('board.section.attention')
      for (const input of [bigProject(), middleProject()]) {
        const [was, now] = [boardText(input), brief(input)].map(text => under(text!, heading)) as [string[], string[]]
        // The fixture holds each case the summary must not lose.
        for (const key of ['asking', 'failed', 'open', 'unreleased', 'handoffPending', 'agentVerify', 'agentFailed', 'lost', 'qaAwaiting', 'qaFailed', 'limit'] as const) {
          const lead = key === 'limit' ? (lang === 'en' ? '- [Usage limit' : '- [額度用完') : MESSAGES[lang][`board.attention.${key}`].split(']')[0]!.replace('{code}', '')
          expect([key, was.some(line => line.startsWith(lead)), now.some(line => line.startsWith(lead))]).toEqual([key, true, true])
        }
        for (const line of was) {
          const tag = line.slice(0, line.indexOf(']') + 1)
          const id = /T-(\d+)/.exec(line)?.[1]
          // A session's, an agent's and a hand-over's line: word for word.
          if (!/項目\d+：/.test(line)) expect(now).toContain(line)
          // An item that nobody has and that failed its QA is told by the QA alone, which says that nobody has it.
          else if (!(line.startsWith(MESSAGES[lang]['board.attention.unassigned'].split(']')[0]!) && id === '106')) expect([id, tag, now.some((one, i) => one.includes(`T-${id}`) && (one.startsWith(tag) || (/^ {2}T-/.test(one) && now.slice(0, i).some(head => head.startsWith(tag)))))]).toEqual([id, tag, true])
        }
        const lineOf = (id: number, from = now) => from.filter(line => line.includes(`T-${id}`)).join('\n')
        // A failed QA: why, the commit it was of, and who has it now and how they stand.
        expect(lineOf(105)).toContain('兩件商品時稅額少一元')
        expect(lineOf(105)).toContain('bad0001')
        expect(lineOf(105)).toContain(t('board.owner.status', { title: '結帳稅額', tag: t('status.running.tag'), elsewhere: '' }))
        expect(lineOf(106)).toContain('bad0002')
        expect(lineOf(106)).toContain(t('board.owner.unassigned'))
        // One that nobody has and that waits on the person by its note: in those words, not its code alone.
        expect(lineOf(108)).toContain('等使用者決定要用 A 還是 B')
        // A verdict on a commit that the owner has gone past: both are there to compare.
        const items = under(brief(input), t('board.section.items'))
        expect(lineOf(111, items)).toContain('0ldc0de')
        expect(brief(input)).toContain('feedbee')
        // Who has each item that asks for nothing itself, and how they stand.
        expect(lineOf(101, items)).toContain(t('board.owner.status', { title: '優惠券欄位', tag: t('status.asking.tag'), elsewhere: '' }))
      }
    }))

  test(`T-238 (${lang}): each item's percent and step is in the summary, once, as its row in the whole telling has it`, () =>
    said(lang, () => {
      const PROGRESS = /\d+%(?:・| · )[^｜|；;]+/g
      const own = (line: string) => (line.match(PROGRESS) ?? []).map(one => one.trim())
      // An agent whose record cannot be read: its row has none.
      const noRecord = { ...middleProject(), ledger: [...middleProject().ledger, longItem(300, 'agent:gone99')], heldOwners: { [heldKey('agent:gone99')]: { why: 'its record is damaged', hasDelivered: false } } }
      for (const input of [bigProject(), noRecord, ...smallProjects().map(one => one.input)]) {
        const [whole, text] = [boardText(input), brief(input)].map(one => one.split('\n')) as [string[], string[]]
        for (const { id, text: title } of openOf(input)) {
          const expected = own(whole.find(line => line.startsWith(`- ${codeOf(id)} (id ${id}) `))!)
          expect([id, expected.length]).toEqual([id, id === 300 ? 0 : 1])
          // Its lines have its title too; those of a session or an agent that name it do not.
          const name = title.startsWith(titled(id)) ? titled(id) : title
          const at = text.flatMap((line, i) => (line.includes(codeOf(id)) && line.includes(name) ? [i] : []))
          expect([id, at.length > 0]).toEqual([id, true])
          const first = text[at[0]!]!
          // One of several that nobody has: said where their list starts, for all of them.
          const head = first.startsWith('  ') ? text.slice(0, at[0]).findLast(line => line.startsWith('- '))! : first
          expect([id, own(head)]).toEqual([id, expected])
          for (const i of first.startsWith('  ') ? at : at.slice(1)) expect([id, own(text[i]!)]).toEqual([id, []])
        }
      }
    }))

  test(`T-238 (${lang}): whether all is done reads as before`, () =>
    said(lang, () => {
      for (const { name, input } of smallProjects()) {
        const text = brief(input)
        const isDone = openOf(input).length === 0
        if (isDone) expect(text).toBe(boardText(input))
        expect([name, text.includes(t('board.allDone'))]).toEqual([name, isDone && input.ledger.length > 0])
        // With an item open, neither section says there is nothing but where the old one did.
        expect([name, under(text, t('board.section.items'))[0] === t('board.none')]).toEqual([name, input.ledger.length === 0])
        expect([name, under(text, t('board.section.attention'))[0]]).toEqual([name, under(boardText(input), t('board.section.attention'))[0] === t('board.none') ? t('board.none') : under(text, t('board.section.attention'))[0]])
      }
    }))

  test(`T-238 (${lang}): a note that waits on the person is quoted wherever it says so, and no other part of a note is`, () =>
    said(lang, () => {
      const waits = ['等使用者決定 A 或 B', '還在等 使用者回覆', '待使用者確認', '需要使用者提供帳號', '請使用者在終端機執行', '等你決定', 'Waiting for the user to pick A or B', 'blocked on the user', 'Needs the user to choose', "waiting on the user's answer"]
      for (const note of waits) for (const owner of [null, 'local_x']) {
        const input = { project: { name: 'Acme', path: '/w' }, sessions: [session('local_x', '橫幅', 1, true)], tracks: {}, words: {}, ledger: [longItem(1, owner, { note: `${'前文'.repeat(100)}。${note}。${'後文'.repeat(100)}` })], now: NOW, isIncludingDone: false } as BoardInput
        for (const text of [brief(input), ledgerText(input.ledger, false, true)]) expect([note, text.includes(note)]).toEqual([note, true])
      }
      for (const note of ['使用者在 1 月 2 日選了 A', '等 CI 跑完', '已修好', 'The user chose A', 'Waiting for CI']) {
        expect(ledgerText([longItem(1, null, { note: `${'前文'.repeat(100)}。${note}` })], false, true)).not.toContain(note)
      }
    }))

  test(`T-238 (${lang}): the whole telling stays what it was, for people and on request`, () =>
    said(lang, () => {
      const input = bigProject()
      const whole = boardText(input)
      for (const item of openOf(input)) expect(under(whole, t('board.section.items')).some(line => line.startsWith(`- ${codeOf(item.id)} (id ${item.id}) [open] `) && line.includes(`條件${item.id}：`) && line.includes(`備註${item.id}：`) === item.note.startsWith('備註'))).toBe(true)
      expect(ledgerText(input.ledger)).toContain('條件240：')
    }))
}

// Words for a note that waits, on the person or on something else, that no list of phrases knows (QA of T-238).
const NOTES = [
  '使用者還沒回覆：刪掉還是保留？', '等候使用者回覆', '已問使用者還沒回', '卡在使用者', '要使用者同意才能做', '需使用者提供', '等妳決定',
  'Waiting on your answer', 'Waiting for your decision', 'Awaiting user decision', 'Needs your approval', 'Pending user approval', 'Blocked: user must choose', 'Waiting for an answer from the user',
  '等 T-100', '等 CI', '做到一半',
]
const plain = (id: number, owner: string | null, note: string, more = {}) => longItem(id, owner, { text: `尺寸表 ${id}`, note, criteria: '', ...more })
const holding = (ledger: BoardInput['ledger']): BoardInput => ({ project: { name: 'Acme', path: '/w' }, sessions: [session('local_x', '橫幅', 1, true)], tracks: {}, words: {}, ledger, now: NOW, isIncludingDone: false })

for (const lang of LANGS) {
  test(`T-238 (${lang}): an open item's note is never left out of a summary, however it is worded`, () =>
    said(lang, () => {
      const label = t('board.itemNote', { note: '' })
      for (const note of NOTES) {
        // Three that nobody has (told together), one alone, one under way.
        for (const input of [holding([plain(1, null, note), plain(2, null, ''), plain(3, null, '')]), holding([plain(1, null, note)]), holding([plain(1, 'local_x', note)])]) {
          for (const text of [brief(input), ledgerText(input.ledger, false, true)]) {
            const line = text.split('\n').find(one => one.includes('尺寸表 1'))!
            // The whole of a short one; of a longer one its start, marked as cut.
            expect([note, line.includes(note.length > 22 ? `${label}${note.slice(0, 21)}…` : `${label}${note}`)]).toEqual([note, true])
          }
        }
      }
    }))

  test(`T-238 (${lang}): a long note is told by how it starts, marked as cut; a closed item's is not told`, () =>
    said(lang, () => {
      const note = `開頭在這裡，${'後文'.repeat(100)}最後一句`
      const input = holding([plain(1, null, note), plain(2, null, note), plain(3, 'local_x', note), plain(4, null, note, { status: 'done' })])
      for (const text of [brief({ ...input, isIncludingDone: true }), ledgerText(input.ledger, true, true)]) {
        const lineOf = (id: number) => text.split('\n').find(one => one.includes(`尺寸表 ${id}`))!
        for (const id of [1, 2, 3]) expect(lineOf(id)).toMatch(/開頭在這裡，(後文)+後?…/)
        expect(text).not.toContain('最後一句')
        expect(lineOf(4)).not.toContain('開頭在這裡')
      }
    }))
}

test('T-238: an item with no note field, as in a damaged or hand-edited file, is still told', () => {
  const bare = (id: number, owner: string | null) => {
    const { note: _, ...item } = plain(id, owner, '')
    return item as BoardInput['ledger'][number]
  }
  for (const ledger of [[bare(1, null)], [bare(1, null), bare(2, null)], [bare(1, 'local_x')]]) {
    for (const text of [brief(holding(ledger)), ledgerText(ledger, false, true)]) expect(text).toContain('尺寸表 1')
  }
})

test('T-238: the whole list gives the title of an item that nobody has at its full length', () => {
  const item = longItem(1, null, { text: `尺寸表${'欄'.repeat(80)}末`, note: '', criteria: '' })
  expect(ledgerText([item])).toContain(item.text)
})

test('T-238: two reports in a row, with nothing changed between them, are the same: none leans on the one before', () => {
  const input = bigProject()
  expect(brief(input)).toBe(brief(input))
  expect(brief({ ...input, tracks: { ...input.tracks, local_done: track('local_done', '尺寸表', 8, report('in_progress', '又改了', 8)) } })).toContain('T-284')
})
