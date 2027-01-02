/**
 * A question an agent or the PM puts to the person (T-256), as plain text in its reply:
 *
 *   QUESTION: <one sentence>
 *   - <option> :: <what follows from it>        (2 to 4 of these, 5 are taken too; one may end in "(recommended)")
 *   RISK: none                                  (only where nothing in it deletes data, costs money or goes public)
 *
 * and how it is kept: in this same form, behind the text that is stored anyway, with `ANSWERED: <option>` under it once
 * the person answered. Pure, and one for every board. An option is written by an agent, which may have read a
 * stranger's page, and a press makes it the person's word: anything a card could not show whole and plainly is no
 * question. A press sends at once only where the writer said so with the RISK line and the words hold nothing of the kind
 * either: a question that says nothing of it goes into the message box, for the person to read and send.
 */

export type Option = { label: string; follows: string; isRecommended: boolean }
/** `isRisky`: nobody said that it is harmless, or its words say otherwise, so its options only go into the message box. */
export type Question = { text: string; options: Option[]; isRisky: boolean }
/** A question as it is kept; `answered` is the option that was pressed, null while it is open. */
export type Kept = { question: Question; answered: string | null }

/** The most characters a card shows whole in a narrow column. */
export const QUESTION_MAX = 160
export const OPTION_MAX = 40
export const FOLLOWS_MAX = 120
const OPTIONS_MAX = 5

// As the form says, or with the marks of a heading, of bold words and of any list: what is meant is plain.
const ASKS = /^ {0,3}(?:#{1,6}\s+)?(\*\*|__)?(?:QUESTION|問題|问题)\s*(?:\1\s*[:：]|[:：]\s*\1)(.*)$/i
const ASKS_BOLD = /^ {0,3}(?:#{1,6}\s+)?(\*\*|__)(?:QUESTION|問題|问题)\s*[:：](.*)\1\s*$/i
const OPTION = /^ {0,3}(?:[-*+•]|\d{1,2}[.)、])\s+(.*)$/
const RISK = /^ {0,3}(?:[-*+•]\s+)?(?:\*\*|__)?(?:RISK|風險|风险)(?:\*\*|__)?\s*[:：](.*)$/i
const NO_RISK = /^(?:\*\*|__)?\s*(?:none|無|无|沒有|没有)\s*[.。]?\s*(?:\*\*|__)?$/i
const ANSWERED = /^ {0,3}(?:ANSWERED|已回答)\s*[:：]/i
const FENCE = /^ {0,3}(`{3,}|~{3,})/
const RECOMMENDED = /\s*[(（]\s*(?:recommended|建議|建议)\s*[)）]$/i

/**
 * What a card would show as nothing, or as something else: control, bidi and zero-width characters, fillers, piled-up
 * marks. And the start of a tag: the PM would read one of the app's own in what a press sends it.
 */
const UNSEEN = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Co}\p{Cs}\p{Cn}\u034f\u115f\u1160\u17b4\u17b5\u2800\u3164\uffa0\ufe00-\ufe0f\u{e0100}-\u{e01ef}]|\p{M}{3,}|<[/!a-z]/iu

/** A commit's number, or what is left where a bracket held nothing else (GONE): neither is for a card. */
const NUMBER = /\u0002|(?<![\w#-])(?=[0-9a-f]*\d)(?=\d*[a-f])[0-9a-f]{7,40}(?![\w-])/gi
const GONE = '\u0002'
/** A bracket with no other inside it, full or half width. */
const BRACKET = /[\[［][^\[\]［］()（）【】]*[\]］]|[(（][^\[\]［］()（）【】]*[)）]|【[^\[\]［］()（）【】]*】/
const SEPARATOR = /(\s*[,，、;；:：]\s*)/
/** What stays of an item once its number is out, and says nothing without it. */
const NO_WORD = /^(?:commits?|提交|[\s`"'*_.~…&+/「」\u0002])*$/i
const COMMIT_WORD = /^(?:commits?|提交)$/i

/**
 * Words that delete, pay, publish or open something up, from their start; rather one too many: it only costs the person
 * an Enter.
 */
const RISKY_EN =
  /\b(?:delet|remov|eras|wip(?:e|ing)|drop|destr[ou]|purg|trash|discard|overwrit|replac|reset|revert|roll(?:ed|ing)?[ -]?back|restor|forc|truncat|clear|empt(?:y|ied)|uninstall|kill|terminat|cancel|pay|paid|buy|bought|purchas|pric|cost|charg|bill|fees?\b|subscri|refund|order|spend|spent|money|transfer|trad(?:e|ing)|donat|credit|card number|bank|publi[sc]|post(?:s|ed|ing)?\b|push|releas|deploy|ship|go(?:es)? live|production|send|sent\b|e?-?mail|tweet|announc|shar(?:e|ing)|upload|invit|submit|permission|permit|grant|access|allow|authori[sz]|password|passcode|passphrase|secret|token|credential|(?:api|private|ssh) keys?|log ?in|sign ?in|account|admin|sudo|disabl|turn(?:ed|ing)? off|bypass|unlock|guideline|rm\b|usd|eur|ntd?\b|twd|(?:get|gets|getting|got) rid|thr(?:ow|ew)|scrap|dump|ditch|prun|nuk(?:e|ing)|t(?:ake|akes|aking|aken|ook)\b(?:\s+\S+){0,4}\s+(?:down|away|offline)|clean\w*(?:\s+\S+){0,4}\s+(?:up|out|away)|clean-?up|open[ -]?sourc|visible to|(?:every|any)(?:one|body)|online|launch|broadcast|notif(?:y|ies)|sign(?:s|ed|ing)?[ -]?up|top(?:s|ped|ping)?[ -]?up|upgrad|renew|rent(?:s|ed|ing)?\b|hir(?:e|ing)|dollars?\b|bucks?\b|cents?\b)/i
const RISKY_ZH =
  /[刪删移抹丟丢廢废付買买購购價价錢钱費费寄]|清[空掉除理]|[覆蓋盖]{2}|蓋掉|盖掉|取代|重[設设置]|還原|还原|復原|恢复|強制|强制|強推|捨棄|舍弃|放棄|放弃|取消|停用|[關关][閉闭掉]|解除|卸載|卸载|\d\s*元|[美歐欧日台]元|台幣|台币|訂閱|订阅|下[單单]|刷卡|信用卡|[轉转匯汇退撥拨][帳账款]|儲值|充值|交易|[發发][布佈文行送信給给]|公[開开布佈]|[貼贴]文|[張张][貼贴]|推[送版上]|上[線线架傳传]|部署|正式|[準准][則则]|[傳传]送|郵件|邮件|信件|分享|[權权]限|[授][權权]|允許|允许|密[碼码鑰钥]|金[鑰钥]|[帳账][號号戶户]|登入|登录|[憑凭][證证]|砍|[拿洗拆去除消]掉|扔|[歸归]零|[銷销][毀毁]|下架|[網网][路絡络]?上|[對对]外|[開开]源|曝光|(?:所有|每[個个]|任何)人|大家|通知(?:所有|全部|全體|全体|每|客[戶户]|用[戶户]|使用者)|送出|[續续][約约訂订]|加值|升[級级]|美金|[塊块][錢钱]|\d\s*[塊块]|租|[註注][冊册]/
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
/** Words out of which something was taken, without the marks and blanks that stood around it. */
const tidy = (text: string) => flat(text.replace(/`\s*`|"\s*"|「\s*」/g, '')).replace(/\s+(?=[?？!！.。,，:：;；])/g, '')

/**
 * A bracket read as a list: without the items that are only a commit's number, each with its separator. GONE where
 * none is left, and for a reply's own `[waiting_user]` mark. One with no number in it is as it was written.
 */
function listShown(bracket: string): string {
  const inner = bracket.slice(1, -1)
  const parts = inner.trim().split(SEPARATOR)
  const kept: { sign: string; item: string }[] = []
  let isChanged = false
  for (let at = 0; at < parts.length; at += 2) {
    const item = parts[at]!
    const sign = parts[at - 1] ?? ''
    const rest = item.replace(NUMBER, '')
    if (rest === item) kept.push({ sign, item })
    else {
      isChanged = true
      if (!NO_WORD.test(rest)) kept.push({ sign, item: tidy(rest) })
      // "commit: <number>": the word goes with its number.
      else if (/[:：]/.test(sign) && COMMIT_WORD.test(kept.at(-1)?.item ?? '')) kept.pop()
    }
  }
  const words = isChanged ? kept.filter(one => one.item) : kept
  if (/^[\[［【]/.test(bracket) && words.length === 1 && /^waiting_user$/i.test(words[0]!.item)) return GONE
  if (!isChanged) return bracket
  if (!words.length) return GONE
  const list = words.map((one, i) => (i ? one.sign : '') + one.item).join('')

  return bracket[0]! + /^\s*/.exec(inner)![0] + list + /\s*$/.exec(inner)![0] + bracket.at(-1)!
}

/** Words without what is no word of them. Brackets first, the inmost first, and held aside while the rest is read. */
function withoutMarks(text: string): string {
  const held: string[] = []
  let open = text
  for (let found = BRACKET.exec(open); found; found = BRACKET.exec(open)) {
    const shown = listShown(found[0])
    const mark = shown === GONE ? GONE : `\u0001${held.push(shown) - 1}\u0001`
    open = open.slice(0, found.index) + mark + open.slice(found.index + found[0].length)
  }
  const bare = open.replace(NUMBER, '')
  const back = (words: string): string => words.replace(/\u0001(\d+)\u0001/g, (_, i: string) => back(held[Number(i)]!))

  return back(bare === open ? open : tidy(bare))
}

/** One part as a card shows it: on one line, out of the bold or code marks around all of it, without what is no word of it. */
function shownPart(text: string): string {
  const bare = flat(text).replace(/^(\*\*|__|`)(?!\s)((?:(?!\1).)+)\1$/, '$2')
  const shown = withoutMarks(bare)

  // Until nothing is left to take off: it is read again from what is kept.
  return shown === flat(text) ? shown : shownPart(shown)
}

/** One option's line, past its dash; null for one that is not written as asked. */
function optionOf(line: string): Option | null {
  const isMarked = RECOMMENDED.test(line.trim())
  const parts = line.trim().replace(RECOMMENDED, '').split(/::|：：/)
  if (parts.length !== 2) return null
  const isLabelMarked = RECOMMENDED.test(parts[0]!.trim())
  const [label, follows] = [shownPart(parts[0]!.trim().replace(RECOMMENDED, '')), shownPart(parts[1]!)]
  if (!label || !follows || size(label) > OPTION_MAX || size(follows) > FOLLOWS_MAX || (isMarked && isLabelMarked)) return null

  return { label, follows, isRecommended: isMarked || isLabelMarked }
}

/**
 * A question made of these parts, or null where a card could not show it. `written` is its words before anything was
 * taken out of them: the risk is read there too.
 */
function questionOf(text: string, options: Option[], isHarmless: boolean, written: string[]): Question | null {
  if (!text || size(text) > QUESTION_MAX || options.length < 2 || options.length > OPTIONS_MAX) return null
  if (options.filter(one => one.isRecommended).length > 1) return null
  if (new Set(options.map(one => one.label.normalize('NFKC').toLowerCase())).size < options.length) return null

  return { text, options, isRisky: !isHarmless || isRiskyText([...written, text, ...options.flatMap(one => [one.label, one.follows])].join('\n')) }
}

const asks = (line: string) => ASKS.exec(line)?.[2] ?? ASKS_BOLD.exec(line)?.[2]

/** A reply's lines, those of a code fence as a mere "`": a block in there is quoted. */
function linesOf(reply: string): string[] {
  let fence = ''

  return reply.split(/\r?\n/).map(line => {
    const mark = FENCE.exec(line)?.[1]
    if (fence) {
      if (mark && mark[0] === fence[0] && mark.length >= fence.length && !line.trim().slice(mark.length).trim()) fence = ''

      return '`'
    }
    if (mark) fence = mark

    return mark ? '`' : line
  })
}

/**
 * Whether a reply means to ask with the form and no card can show it, so that who wrote it is told. "問題：" and the like open
 * many a sentence: those need an option's marks below them.
 */
export function isFormOff(reply: string): boolean {
  if (parseQuestion(reply)) return false
  const lines = linesOf(reply)
  const at = lines.findIndex(line => asks(line) !== undefined)

  return at >= 0 && (lines.some(line => /^\W*QUESTION\W*[:：]/.test(line)) || lines.slice(at + 1).some(line => /::|：：/.test(line)))
}

/**
 * The question a reply asks, or null. It stands right under the reply's first line or ends the reply, outside any code
 * fence, and there is one: a block quoted in the middle of a report, or a second one, asks nothing. An `ANSWERED:` line
 * of the writer's own is left out: only a press writes one (withAnswer).
 */
export function parseQuestion(reply: string): Question | null {
  const lines = linesOf(reply).map(line => (ANSWERED.test(line) ? '' : line))
  const starts = lines.flatMap((line, i) => (asks(line) !== undefined ? [i] : []))
  if (starts.length !== 1) return null
  const start = starts[0]!
  const options: string[] = []
  const risks: string[] = []
  let end = start + 1
  for (; end < lines.length; end += 1) {
    const risk = RISK.exec(lines[end]!)?.[1]
    const option = OPTION.exec(lines[end]!)?.[1]
    // Under the options or over them; a blank line may stand before it.
    if (risk !== undefined && !/::|：：/.test(risk)) risks.push(risk.trim())
    else if (option !== undefined) options.push(option)
    // A blank line may stand before the options, not among them; any other line right below them is not as asked.
    else if (lines[end]!.trim()) return null
    else if (options.length && !RISK.test(lines.slice(end).find(one => one.trim()) ?? '')) break
  }
  const isFilled = (line: string) => !!line.trim()
  const rest = lines.slice(end).filter(isFilled)
  // An option set apart by a blank line would be left off the card.
  if (rest[0] && OPTION.test(rest[0]) && /::|：：/.test(rest[0])) return null
  if (rest.length && lines.slice(0, start).filter(isFilled).length > 1) return null
  const written = [asks(lines[start]!)!, ...options, ...risks]
  if (written.some(one => UNSEEN.test(one.replace(/\t/g, ' ')))) return null
  const read = options.map(optionOf)

  // Any other word behind RISK, or two lines that do not agree, is a risk.
  return read.some(one => !one) ? null : questionOf(shownPart(written[0]!), read as Option[], risks.length > 0 && risks.every(one => NO_RISK.test(one)), [written[0]!, ...options])
}

/** A question in its standard form, each part on a line of its own. */
export function questionText(one: Question): string {
  return [`QUESTION: ${one.text}`, ...one.options.map(o => `- ${o.label} :: ${o.follows}${o.isRecommended ? ' (recommended)' : ''}`), ...(one.isRisky ? [] : ['RISK: none'])].join('\n')
}

/** The text that is kept with a question behind it; as it is without one. */
export const withQuestion = (text: string, one: Question | null) => (one ? `${text}\n${questionText(one)}` : text)

/** What is behind a kept text: a question in exactly the form questionText writes, and the press under it. */
const BEHIND = /\n(QUESTION: [^\n]+(?:\n- [^\n]+ :: [^\n]+){2,5}(?:\nRISK: none)?)(?:\nANSWERED: ([^\n]+))?$/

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
