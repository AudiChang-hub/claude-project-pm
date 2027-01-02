/**
 * A question an agent or the PM puts to the person (T-256), as plain text in its reply:
 *
 *   QUESTION: <one sentence>
 *   - <option> :: <what follows from it>        (2 to 4 of these; one may end in "(recommended)")
 *
 * and how it is kept: in this same form, behind the text that is stored anyway, with `ANSWERED: <option>` under it once
 * the person answered. Pure, and one for every board. An option is written by an agent, which may have read a
 * stranger's page, and a press makes it the person's word: anything a card could not show whole and plainly is no
 * question, and whether a press may send at once is told from the words, never from a mark the agent sets.
 */

export type Option = { label: string; follows: string; isRecommended: boolean }
/** `isRisky`: it may delete, pay, publish or open something up, so its options only go into the message box. */
export type Question = { text: string; options: Option[]; isRisky: boolean }
/** A question as it is kept; `answered` is the option that was pressed, null while it is open. */
export type Kept = { question: Question; answered: string | null }

/** The most characters a card shows whole in a narrow column. */
export const QUESTION_MAX = 160
export const OPTION_MAX = 40
export const FOLLOWS_MAX = 120
const OPTIONS_MAX = 4

const ASKS = /^ {0,3}(?:QUESTION|問題|问题)\s*[:：](.*)$/i
const OPTION = /^ {0,3}-\s(.*)$/
const ANSWERED = /^ {0,3}(?:ANSWERED|已回答)\s*[:：]/i
const FENCE = /^ {0,3}(`{3,}|~{3,})/
const RECOMMENDED = /\s*[(（]\s*(?:recommended|建議|建议)\s*[)）]$/i

/**
 * What a card would show as nothing, or as something else: control, bidi and zero-width characters, fillers, piled-up
 * marks. And the start of a tag: the PM would read one of the app's own in what a press sends it.
 */
const UNSEEN = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Co}\p{Cs}\p{Cn}\u034f\u115f\u1160\u17b4\u17b5\u2800\u3164\uffa0\ufe00-\ufe0f\u{e0100}-\u{e01ef}]|\p{M}{3,}|<[/!a-z]/iu

/**
 * Words that delete, pay, publish or open something up, from their start; rather one too many: it only costs the person
 * an Enter.
 */
const RISKY_EN =
  /\b(?:delet|remov|eras|wip(?:e|ing)|drop|destr[ou]|purg|trash|discard|overwrit|replac|reset|revert|roll(?:ed|ing)?[ -]?back|restor|forc|truncat|clear|empt(?:y|ied)|uninstall|kill|terminat|cancel|pay|paid|buy|bought|purchas|pric|cost|charg|bill|fees?\b|subscri|refund|order|spend|spent|money|transfer|trad(?:e|ing)|donat|credit|card number|bank|publi[sc]|post(?:s|ed|ing)?\b|push|releas|deploy|ship|go(?:es)? live|production|send|sent\b|e?-?mail|tweet|announc|shar(?:e|ing)|upload|invit|submit|permission|permit|grant|access|allow|authori[sz]|password|passcode|passphrase|secret|token|credential|(?:api|private|ssh) keys?|log ?in|sign ?in|account|admin|sudo|disabl|turn(?:ed|ing)? off|bypass|unlock|guideline|rm\b|usd|eur|ntd?\b|twd)/i
const RISKY_ZH =
  /[刪删移抹丟丢廢废付買买購购價价錢钱費费寄]|清[空掉除理]|[覆蓋盖]{2}|蓋掉|盖掉|取代|重[設设置]|還原|还原|復原|恢复|強制|强制|強推|捨棄|舍弃|放棄|放弃|取消|停用|[關关][閉闭掉]|解除|卸載|卸载|\d\s*元|[美歐欧日台]元|台幣|台币|訂閱|订阅|下[單单]|刷卡|信用卡|[轉转匯汇退撥拨][帳账款]|儲值|充值|交易|[發发][布佈文行送信給给]|公[開开布佈]|[貼贴]文|[張张][貼贴]|推[送版上]|上[線线架傳传]|部署|正式|[準准][則则]|[傳传]送|郵件|邮件|信件|分享|[權权]限|[授][權权]|允許|允许|密[碼码鑰钥]|金[鑰钥]|[帳账][號号戶户]|登入|登录|[憑凭][證证]/
const MONEY = /\p{Sc}/u
/** Letters of a script neither language is written in: one that looks like another may spell a word these lists would know. */
const STRANGE = /(?!\p{Script=Common}|\p{Script=Inherited})[^\p{Script=Latin}\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Bopomofo}]/u

/** Whether these words may mean something that cannot be taken back. In doubt, yes. */
export function isRiskyText(text: string): boolean {
  if (STRANGE.test(text)) return true
  // Full-width and accented letters as plain ones; letters or characters spaced out, put together.
  const plain = text.normalize('NFKD').replace(/\p{M}/gu, '')
  const joined = plain
    .replace(/(?<![a-z])[a-z](?:[\s._*-]+[a-z](?![a-z]))+/gi, run => run.replace(/[^a-z]/gi, ''))
    .replace(/(?<=\p{Script=Han})[^\p{L}\p{N}]+(?=\p{Script=Han})/gu, '')

  return MONEY.test(text) || [text, plain, joined, plain.replace(/(?<=[a-z])[._*-](?=[a-z])/gi, '')].some(one => RISKY_EN.test(one) || RISKY_ZH.test(one))
}

const flat = (text: string) => text.replace(/[\s\u3000]+/g, ' ').trim()
const size = (text: string) => [...text].length

/** One option's line, past its dash; null for one that is not written as asked. */
function optionOf(line: string): Option | null {
  const isMarked = RECOMMENDED.test(line.trim())
  const parts = line.trim().replace(RECOMMENDED, '').split(/::|：：/)
  if (parts.length !== 2) return null
  const isLabelMarked = RECOMMENDED.test(parts[0]!.trim())
  const [label, follows] = [flat(parts[0]!.trim().replace(RECOMMENDED, '')), flat(parts[1]!)]
  if (!label || !follows || size(label) > OPTION_MAX || size(follows) > FOLLOWS_MAX || (isMarked && isLabelMarked)) return null

  return { label, follows, isRecommended: isMarked || isLabelMarked }
}

/** A question made of these parts, or null where a card could not show it. */
function questionOf(text: string, options: Option[]): Question | null {
  if (!text || size(text) > QUESTION_MAX || options.length < 2 || options.length > OPTIONS_MAX) return null
  if (options.filter(one => one.isRecommended).length > 1) return null
  if (new Set(options.map(one => one.label.normalize('NFKC').toLowerCase())).size < options.length) return null

  return { text, options, isRisky: isRiskyText([text, ...options.flatMap(one => [one.label, one.follows])].join('\n')) }
}

/**
 * The question a reply asks, or null. It stands right under the reply's first line or ends the reply, outside any code
 * fence, and there is one: a block quoted in the middle of a report, or a second one, asks nothing. An `ANSWERED:` line
 * of the writer's own is left out: only a press writes one (withAnswer).
 */
export function parseQuestion(reply: string): Question | null {
  let fence = ''
  const lines = reply.split(/\r?\n/).map(line => {
    const mark = FENCE.exec(line)?.[1]
    if (fence) {
      if (mark && mark[0] === fence[0] && mark.length >= fence.length && !line.trim().slice(mark.length).trim()) fence = ''

      return '`'
    }
    if (mark) fence = mark

    return mark ? '`' : ANSWERED.test(line) ? '' : line
  })
  const starts = lines.flatMap((line, i) => (ASKS.test(line) ? [i] : []))
  if (starts.length !== 1) return null
  const start = starts[0]!
  const options: string[] = []
  let end = start + 1
  for (; end < lines.length; end += 1) {
    const option = OPTION.exec(lines[end]!)?.[1]
    if (option !== undefined) options.push(option)
    // A blank line may stand before the options, not among them; any other line right below them is not as asked.
    else if (lines[end]!.trim()) return null
    else if (options.length) break
  }
  const isFilled = (line: string) => !!line.trim()
  const rest = lines.slice(end).filter(isFilled)
  // An option set apart by a blank line would be left off the card.
  if (rest[0] && OPTION.test(rest[0]) && /::|：：/.test(rest[0])) return null
  if (rest.length && lines.slice(0, start).filter(isFilled).length > 1) return null
  const written = [ASKS.exec(lines[start]!)![1]!, ...options]
  if (written.some(one => UNSEEN.test(one.replace(/\t/g, ' ')))) return null
  const read = options.map(optionOf)

  return read.some(one => !one) ? null : questionOf(flat(written[0]!), read as Option[])
}

/** A question in its standard form, each part on a line of its own. */
export function questionText(one: Question): string {
  return [`QUESTION: ${one.text}`, ...one.options.map(o => `- ${o.label} :: ${o.follows}${o.isRecommended ? ' (recommended)' : ''}`)].join('\n')
}

/** The text that is kept with a question behind it; as it is without one. */
export const withQuestion = (text: string, one: Question | null) => (one ? `${text}\n${questionText(one)}` : text)

/** What is behind a kept text: a question in exactly the form questionText writes, and the press under it. */
const BEHIND = /\n(QUESTION: [^\n]+(?:\n- [^\n]+ :: [^\n]+){2,4})(?:\nANSWERED: ([^\n]+))?$/

/** The question kept behind a text, or null. Read anew, so one changed on the disk is held to the same rules. */
export function keptQuestion(kept: string | null | undefined): Kept | null {
  const found = BEHIND.exec(kept ?? '')
  const question = found && parseQuestion(found[1]!)
  if (!question || questionText(question) !== found[1]) return null
  const answered = found[2] ?? null

  return { question, answered: question.options.some(one => one.label === answered) ? answered : null }
}

/** A kept text without what is behind it: what every line that shows it takes. */
export const withoutQuestion = (kept: string) => (kept.includes('\nQUESTION: ') ? kept.replace(BEHIND, '') : kept)

/** A kept text once the person pressed `label`; as it is where no open question of its has that option. */
export function withAnswer(kept: string, label: string): string {
  const one = keptQuestion(kept)

  return one && !one.answered && one.question.options.some(o => o.label === label) ? `${kept}\nANSWERED: ${label}` : kept
}
