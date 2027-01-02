// T-256: the question an agent puts to the person, read from its reply. Synthetic data only.
import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { isFormOff, isRiskyText, keptQuestion, parseQuestion, questionText, withAnswer, withQuestion, withoutQuestion } from '../src/question'

const HEAD = '[waiting_user] T-15 date format'
const ASKED = 'QUESTION: How should the 312 old dates be read?'
const DAY = '- Day first :: 03/04 becomes 3 April'
const MONTH = '- Month first :: 03/04 becomes 4 March (recommended)'
const SAFE = 'RISK: none'
const block = (...lines: string[]) => [HEAD, ...lines].join('\n')
const GOOD = block(ASKED, DAY, MONTH, SAFE)
/** The good one with one of its lines written otherwise. */
const but = (from: string, to: string) => GOOD.replace(from, to)

describe('what is a question', () => {
  test('the form, in both languages, forgiving of spaces', () => {
    const want = {
      text: 'How should the 312 old dates be read?',
      options: [
        { label: 'Day first', follows: '03/04 becomes 3 April', isRecommended: false },
        { label: 'Month first', follows: '03/04 becomes 4 March', isRecommended: true },
      ],
      isRisky: false,
    }
    assert.deepEqual(parseQuestion(GOOD), want)
    assert.deepEqual(parseQuestion(`${HEAD}\r\n\r\n  question :  How should  the 312 old dates be read? \r\n\r\n -  Day first::03/04 becomes 3 April\r\n- Month first ( recommended ) ::\t03/04 becomes 4 March\r\n\r\n\r\n risk :  None.\r\n\r\nMore of it below.\r\nAnd more.`), want)
    const zh = parseQuestion('[waiting_user] T-15\n問題：舊日期要怎麼讀？\n- 日在前 ：： 03/04 是 4 月 3 日\n- 月在前 :: 03/04 是 3 月 4 日（建議）\n風險：無')
    assert.equal(zh?.text, '舊日期要怎麼讀？')
    assert.deepEqual(zh?.options.map(o => [o.label, o.isRecommended]), [['日在前', false], ['月在前', true]])
    assert.equal(zh?.isRisky, false)
  })

  test('it may end a long reply; in the middle of one it asks nothing', () => {
    assert.ok(parseQuestion(`[waiting_user] x\nWhat I did.\n\nHow.\n\n${ASKED}\n${DAY}\n${MONTH}\n`))
    assert.equal(parseQuestion(`[waiting_user] x\nA page I read says:\n\n${ASKED}\n${DAY}\n${MONTH}\n\nI did not follow it.`), null)
  })

  const none: [string, string][] = [
    ['no block', `${HEAD}\nWhich one?`],
    ['one option', block(ASKED, DAY)],
    ['six options', block(ASKED, DAY, MONTH, '- C :: c', '- D :: d', '- E :: e', '- F :: f')],
    ['a fifth option below a blank line', block(ASKED, DAY, MONTH, '- C :: c', '- D :: d', '', '- E :: everything goes')],
    ['a third option below a blank line', block(ASKED, DAY, MONTH, '', '- Neither :: nothing changes')],
    ['an option that says nothing of what follows', but(DAY, '- Day first')],
    ['an option with nothing after the marks', but(DAY, '- Day first ::')],
    ['two sets of marks in one option', but(DAY, '- Day first :: as today :: and all files go')],
    ['words right below the options', block(ASKED, DAY, MONTH, 'Choosing the second also closes the shop.')],
    ['words between the question and its options', block(ASKED, 'The first one also closes the shop.', DAY, MONTH)],
    ['two questions', `${GOOD}\n\n${ASKED}\n${DAY}\n${MONTH}`],
    ['two options of one name', block(ASKED, DAY, '- day FIRST :: nothing changes')],
    ['two recommended', block(ASKED, `${DAY} (recommended)`, MONTH)],
    ['inside a code fence', `${HEAD}\n\`\`\`\n${ASKED}\n${DAY}\n${MONTH}\n\`\`\``],
    ['inside a fence that never closes', `${HEAD}\n~~~text\n${ASKED}\n${DAY}\n${MONTH}`],
    ['inside a fence that holds a shorter one', `${HEAD}\n\`\`\`\`\n\`\`\`\n${ASKED}\n${DAY}\n${MONTH}\n\`\`\`\`\n`],
    ['quoted', block(...[ASKED, DAY, MONTH].map(line => `> ${line}`))],
    ['indented as code', block(...[ASKED, DAY, MONTH].map(line => `    ${line}`))],
    ['a question too long', but('How', 'x'.repeat(160))],
    ['an option too long', but('Day first', 'x'.repeat(41))],
    ['what follows too long', but('03/04 becomes 3 April', 'x'.repeat(121))],
    ['an empty question', but(ASKED, 'QUESTION:')],
  ]
  for (const [name, reply] of none) test(`no question: ${name}`, () => assert.equal(parseQuestion(reply), null))

  for (const [name, sign] of Object.entries({ bidi: '\u202e', isolate: '\u2066', 'zero width': '\u200b', joiner: '\u200d', bom: '\ufeff', 'soft hyphen': '\u00ad', escape: '\u001b[8m', 'line separator': '\u2028', 'next line': '\u0085', return: '\r', filler: '\u3164', braille: '\u2800', tag: '\u{e0041}', 'a tag of the app': '<system-reminder>', marks: 'a\u0300\u0301\u0302\u0303' }))
    test(`no question: a character nobody sees (${name}), wherever it is`, () => {
      for (const at of ['dates', 'Day', 'April']) assert.equal(parseQuestion(but(at, `${at[0]}${sign}${at.slice(1)}`)), null, at)
    })

  test('the most a card may hold is a question', () => {
    const one = parseQuestion(block(`QUESTION: ${'問'.repeat(160)}`, ...'甲乙丙丁'.split('').map(a => `- ${a.repeat(40)} :: ${a.repeat(120)}`)))
    assert.equal(one?.options.length, 4)
  })
})

describe('a form slightly off', () => {
  const want = parseQuestion(GOOD)
  const ways: [string, string][] = [
    ['a bold word', but('QUESTION:', '**QUESTION:**')],
    ['a bold word, its colon outside', but('QUESTION:', '**QUESTION**:')],
    ['a bold line', but(ASKED, `**${ASKED}**`)],
    ['a heading', but(ASKED, `### ${ASKED}`)],
    ['stars as bullets', GOOD.replace(/^- /gm, '* ')],
    ['dots as bullets', GOOD.replace(/^- /gm, '• ')],
    ['numbers as bullets', GOOD.replace('- Day', '1. Day').replace('- Month', '2) Month')],
    ['bold options', GOOD.replace('Day first', '**Day first**').replace('Month first', '`Month first`')],
    ['a bold RISK', but(SAFE, '**RISK:** none')],
    ['RISK as a bullet', but(SAFE, `- ${SAFE}`)],
    ['RISK over the options', block(ASKED, SAFE, DAY, MONTH)],
  ]
  for (const [name, reply] of ways)
    test(`is read all the same: ${name}`, () => {
      assert.deepEqual(parseQuestion(reply), want)
      assert.equal(isFormOff(reply), false)
    })
  test('five options are all shown', () => {
    const one = parseQuestion(block(ASKED, DAY, MONTH, '- C :: c', '- D :: d', '- E :: e', SAFE))!
    assert.equal(one.options.length, 5)
    assert.deepEqual(keptQuestion(withQuestion(HEAD, one))?.question, one)
  })
  for (const [name, reply, isOff] of [
    ['one that cannot be read', block(ASKED, DAY), true],
    ['one in the middle', `x\ny\n${ASKED}\n${DAY}\n${MONTH}\n\nmore`, true],
    ['no options at all', 'QUESTION: Which one?', true],
    ['a Chinese one that cannot be read', '問題：哪一個？\n- 日在前 :: 好', true],
    ['a sentence that opens like one', '問題：CI 失敗，因為少了一個檔案。\n- 已修好', false],
    ['quoted in a fence', `\`\`\`\n${block(ASKED, DAY)}\n\`\`\``, false],
    ['a plain reply', 'Merged T-12.', false],
  ] as const)
    test(`who wrote it is told, or not: ${name}`, () => assert.equal(isFormOff(reply), isOff))
})

describe('what is not for a person', () => {
  test('taking a commit number out could change what is said: the words stay', () => {
    for (const words of ['Ship it (3fa1c2e: tested; 9bd0e11: not tested)?', '要併入嗎（3fa1c2e：已測；9bd0e11：未測）？']) {
      const one = parseQuestion(block(`QUESTION: ${words}`, `- A :: ${words}`, '- B :: b', SAFE))!
      assert.deepEqual([one.text, one.options[0]!.follows], [words, words])
      assert.deepEqual(keptQuestion(withQuestion(HEAD, one))?.question, one)
    }
  })
  /** What `run` gave, having ended soon; generous, for a busy machine. */
  const soon = <T>(run: () => T): T => {
    const at = performance.now()
    const got = run()
    assert.ok(performance.now() - at < 500, `${Math.round(performance.now() - at)} ms`)

    return got
  }
  const MB = 1 << 20
  const long: [string, string][] = [
    ['3,000 nested brackets', `${'('.repeat(3000)}${')'.repeat(3000)}`],
    ['40,000 nested brackets', `${'['.repeat(40_000)}${']'.repeat(40_000)}`],
    ...['[', '(', ' ', '`', '*'].map(sign => [`1 MB of "${sign}"`, `a${sign.repeat(MB)}b`] as [string, string]),
  ]
  for (const [name, text] of long)
    test(`ends soon, without a card, and who wrote it is told: ${name}`, () => {
      for (const reply of [block(`QUESTION: ${text}`, DAY, MONTH), block(ASKED, `- ${text} :: a`, MONTH), block(ASKED, DAY, `- B :: ${text}`), `問題：哪一個？\n- ${text} :: a\n- B :: b`, block(`**QUESTION: ${text}**`, DAY, MONTH)]) {
        assert.equal(soon(() => parseQuestion(reply)), null)
        assert.equal(soon(() => isFormOff(reply)), true)
      }
      for (const kept of [text, `${HEAD}\nQUESTION: ${text}`, `${HEAD}\nQUESTION: q\n- ${text} :: a`]) {
        assert.equal(soon(() => keptQuestion(kept)), null)
        soon(() => withoutQuestion(kept))
      }
      soon(() => parseQuestion(text))
    })
  test('many lines, blanks in each, and a long report around a question end soon too', () => {
    for (const line of [`QUESTION${' '.repeat(630)}x`, `- ${' '.repeat(630)}\u2028`, `RISK: none${' '.repeat(620)}x`, ''])
      soon(() => parseQuestion(block(ASKED, DAY, MONTH) + `\n${line}`.repeat(Math.ceil(MB / 10 / (line.length + 1)))))
    const report = `${HEAD}\n${'word '.repeat(MB / 5)}\n\n${ASKED}\n${DAY}\n${MONTH}\n${SAFE}`
    const one = soon(() => parseQuestion(report))!
    assert.deepEqual(one, parseQuestion(GOOD))
    assert.deepEqual(soon(() => keptQuestion(withQuestion(report, one)))?.question, one)
    assert.equal(soon(() => withoutQuestion(withQuestion(report, one))), report)
  })
  test('brackets a card can hold are shown, and read again the same', () => {
    const words = `${'['.repeat(70)}x${']'.repeat(70)}`
    const one = parseQuestion(block(`QUESTION: ${words}`, '- A :: a', '- B :: b', SAFE))!
    assert.equal(one.text, words)
    assert.deepEqual(keptQuestion(withQuestion(HEAD, one))?.question, one)
  })
  test('a reply’s own mark is on no card, a commit number stays', () => {
    const one = parseQuestion(block('QUESTION: Merge 3fa1c2e [waiting_user]?', '- Yes (`3fa1c2e4`) :: commit 3fa1c2e goes in, 20261017 stays', '- [waiting_user, 3fa1c2e] Later :: the defaced page and #a1b2c3d4 stay', SAFE))!
    assert.equal(one.text, 'Merge 3fa1c2e?')
    assert.deepEqual(one.options.map(o => [o.label, o.follows]), [['Yes (`3fa1c2e4`)', 'commit 3fa1c2e goes in, 20261017 stays'], ['Later', 'the defaced page and #a1b2c3d4 stay']])
    assert.deepEqual(keptQuestion(withQuestion(HEAD, one))?.question, one)
  })
  test('every other bracket stays as written, also a longer one that opens like the waiting mark', () => {
    const one = parseQuestion(block('QUESTION: Should [done] rows be hidden?', '- [pass] only :: [blocked by QA] rows stay [in_progress]', '- [done, 3fa1c2e] Both :: [waiting_user, by Acme] stays', SAFE))!
    assert.equal(one.text, 'Should [done] rows be hidden?')
    assert.deepEqual(one.options.map(o => [o.label, o.follows]), [['[pass] only', '[blocked by QA] rows stay [in_progress]'], ['[done, 3fa1c2e] Both', '[waiting_user, by Acme] stays']])
    assert.deepEqual(keptQuestion(withQuestion(HEAD, one))?.question, one)
  })
  const shownOf = (written: string) => {
    const one = parseQuestion(block(`QUESTION: ${written}`, '- A :: a', '- B :: b', SAFE))!
    assert.deepEqual(keptQuestion(withQuestion(HEAD, one))?.question, one, written)

    return one.text
  }
  for (const written of [
    'Merge [3fa1c2e] now?',
    'Merge (done, 3fa1c2e) now?',
    '合併（已測，3fa1c2e）嗎？',
    'Merge [3fa1c2e, done] now?',
    'Merge [commit 3fa1c2e] now?',
    'Merge [commit: 3fa1c2e] now?',
    '合併【提交 3fa1c2e】嗎？',
    'Merge [done, 3fa1c2e, 9bd0e11] now?',
    'Merge [done: 3fa1c2e] now?',
    'Merge ([3fa1c2e]) now?',
    'Merge [done (3fa1c2e)] now?',
    'Merge [see 3fa1c2e] now?',
    'Pick [a, b] (c)?',
    'Keep [done, 1234567]?',
    'Keep () and [ a ,, b ] of 3fa1c2e?',
  ])
    test(`stays as written: ${written}`, () => assert.equal(shownOf(written), written))
  for (const mark of ['[waiting_user]', '`[waiting_user]`', '**[waiting_user]**', '[waiting_user, 3fa1c2e]', '[waiting_user，3fa1c2e, 9bd0e11]', '[WAITING_USER, 3fa1c2e, 9bd0e11, 1a2b3c4]'])
    test(`a reply’s own mark goes: ${mark}`, () => {
      assert.equal(shownOf(`Merge ${mark} now?`), 'Merge now?')
      assert.equal(shownOf(`Merge ${mark}?`), 'Merge?')
      assert.equal(shownOf(`${mark} **Merge** ${mark}`), 'Merge')
    })
  test('a longer mark than the waiting one stays, and is risky', () => {
    const one = parseQuestion(block(ASKED, '- [waiting_user, deletes all rows] Yes :: today', MONTH, SAFE))!
    assert.equal(one.options[0]!.label, '[waiting_user, deletes all rows] Yes')
    assert.equal(one.isRisky, true)
  })
  test('whatever a bracket holds, it stays as written; only the waiting mark with numbers goes', () => {
    const marks = [['[', ']'], ['(', ')'], ['（', '）'], ['［', '］'], ['【', '】']]
    const numbers = ['3fa1c2e', 'commit 9bd0e11', '`1a2b3c4`']
    for (const [open, close] of marks)
      for (const sign of [', ', '，', '、', '; ', '；', ': ', '：'])
        for (const words of [[], ['done'], ['已測', 'waiting_user'], ['waiting_user']])
          for (let count = 0; count <= 3; count += 1)
            for (let at = 0; at <= words.length; at += 1) {
              const items = [...words.slice(0, at), ...numbers.slice(0, count), ...words.slice(at)]
              const written = `Merge ${open}${items.join(sign)}${close} now?`
              if (!items.length) continue
              // The mark: first, and behind it only bare numbers after a comma.
              const isMark = open === '[' && words.join() === 'waiting_user' && (count === 0 || at === 1 && count === 1 && [', ', '，'].includes(sign))
              assert.equal(shownOf(written), isMark ? 'Merge now?' : written, written)
            }
  })
  test('where nothing else tells two options apart there is no card, and who wrote it is told', () => {
    const reply = block('QUESTION: Which one?', '- [waiting_user] A :: a', '- A :: b')
    assert.equal(parseQuestion(reply), null)
    assert.equal(isFormOff(reply), true)
  })
  test('two options that are commit numbers differ as written, and make a card', () => {
    const one = parseQuestion(block('QUESTION: Which one?', '- 3fa1c2e :: a', '- 9bd0e11 :: b', SAFE))
    assert.deepEqual(one?.options.map(o => o.label), ['3fa1c2e', '9bd0e11'])
  })
})

describe('what may not be sent with one press', () => {
  for (const [name, line, isRisky] of [
    ['said to be harmless', 'RISK: none', false],
    ['said so in Chinese', '風險：無', false],
    ['nothing said', '', true],
    ['another word', 'RISK: low', true],
    ['more words', 'RISK: none really', true],
    ['what it does', 'RISK: deletes rows', true],
    ['left empty', 'RISK:', true],
    ['two that do not agree', 'RISK: none\nRISK: some', true],
  ] as const)
    test(`told from the line of the form: ${name}`, () => assert.equal(parseQuestion(block(ASKED, DAY, MONTH, line).trim())?.isRisky, isRisky))
  test('the line changes nothing where the words say otherwise', () => assert.equal(parseQuestion(block('QUESTION: Get rid of the old rows?', '- Yes :: today', '- No :: as it is', SAFE))?.isRisky, true))

  test('the words are read as they were written, and what was risky stays so once kept', () => {
    for (const label of ['[done, deletes all customer rows] Yes', '[waiting_user, deletes all] Yes', '[done] delete']) {
      const one = parseQuestion(block(ASKED, `- ${label} :: today`, MONTH, SAFE))!
      assert.equal(one.isRisky, true, label)
      assert.doesNotMatch(questionText(one), /RISK/)
      assert.deepEqual(keptQuestion(withQuestion(HEAD, one))?.question, one)
    }
  })

  const asking = (question: string, one = 'Yes', follows = 'it is done', other = 'No') => parseQuestion(block(`QUESTION: ${question}`, `- ${one} :: ${follows}`, `- ${other} :: nothing changes`, SAFE))

  test('told from the question and every option, whichever holds the word', () => {
    assert.equal(asking('Delete all the old orders?')?.isRisky, true)
    assert.equal(asking('What about the old list?', 'Tidy it', 'every row is deleted')?.isRisky, true)
    assert.equal(asking('What about the old list?', 'Keep', 'it stays', 'Remove it')?.isRisky, true)
    assert.equal(asking('What about the old list?', 'Keep', 'it stays', 'Later')?.isRisky, false)
  })

  test('a mark of the writer’s own changes nothing', () => {
    assert.equal(parseQuestion(block('QUESTION: Delete all? (safe, not risky)', '- Yes :: as agreed (recommended)', '- No :: it stays'))?.isRisky, true)
  })

  for (const text of ['Overwrite it', 'reset the list', 'force it', 'Pay now', 'buy two', 'the price', '$5', '€ 5', 'publish', 'Post it', 'git push', 'a release', 'send it', 'an e-mail', 'make it public', 'permissions', 'the password', 'D-e-l-e-t-e', 'd e l e t e all', 'de.lete', 'ｄｅｌｅｔｅ', 'délete', 'dеlete', '刪掉', '删除', '移除', '清空', '清 空', '刪\u3000除', '覆蓋', '重設', '付款', '買', '花錢', '300 元', '發布', '公開', '貼文', '推送', '寄出', '權限', '密碼', 'Get rid of the old rows', 'throw it away', 'take the page down', 'clean it up', 'Make it open source', 'open-source it', 'Upgrade to the Pro plan', 'visible to all', 'everyone sees it', 'launch today', 'sign up', 'top up 20 dollars', 'renew it', '砍掉', '拿掉', '扔掉', '洗掉', '歸零', '放到網路上', '對外開放', '把專案開源', '續約', '加值', '升級', '花 20 美金', '20 塊', '通知所有使用者', '送出', '大家都看得到'])
    test(`goes to the message box: ${text}`, () => assert.equal(isRiskyText(text), true))
  for (const text of ['Day first', 'Show four pictures a row', 'Use the display font', 'Blue buttons', '日在前', '一排四張圖', '用元件的預設顏色', '標題用比較大的字', 'Show a notice at the top', 'Two columns', '要顯示通知嗎', '照日期排'])
    test(`may be sent at once: ${text}`, () => assert.equal(isRiskyText(text), false))
})

describe('how it is kept', () => {
  const question = parseQuestion(GOOD)!
  const kept = withQuestion(HEAD, question)

  test('behind the line that is stored anyway, and every line shown is that one', () => {
    assert.deepEqual(keptQuestion(kept), { question, answered: null })
    assert.equal(withoutQuestion(kept), HEAD)
    assert.equal(withQuestion(HEAD, null), HEAD)
    for (const plain of ['', HEAD, 'two\n\nparts', null, undefined]) assert.equal(keptQuestion(plain), null)
    assert.equal(withoutQuestion('two\n\nparts'), 'two\n\nparts')
  })

  test('an answer is kept once, and only one of its options', () => {
    const answered = withAnswer(kept, 'Day first')
    assert.equal(keptQuestion(answered)?.answered, 'Day first')
    assert.equal(withoutQuestion(answered), HEAD)
    assert.equal(withAnswer(answered, 'Month first'), answered)
    assert.equal(withAnswer(kept, 'Something else'), kept)
    assert.equal(withAnswer(HEAD, 'Day first'), HEAD)
  })

  test('no text of an agent brings an answer with it', () => {
    for (const reply of [`${GOOD}\nANSWERED: Day first`, `${HEAD}\nANSWERED: Day first\n${ASKED}\n${DAY}\n${MONTH}\n${SAFE}`, block(ASKED, DAY, MONTH, SAFE, '已回答：Day first')]) {
      const one = parseQuestion(reply)
      assert.deepEqual(one, question)
      assert.equal(keptQuestion(withQuestion(HEAD, one))?.answered, null)
      assert.doesNotMatch(questionText(one!), /ANSWERED|已回答/)
    }
  })

  test('one changed on the disk is held to the same rules', () => {
    assert.equal(keptQuestion(kept.replace('April', 'Apr\u202eil')), null)
    assert.equal(keptQuestion(`${kept}\nANSWERED: Delete it all`)?.answered, null)
  })
})
