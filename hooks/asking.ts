// What a reply of the PM's asks the person, read from its last words (T-308). No words are asked of the PM for it, so this
// can only be a guess: a question asked by a tool or the QUESTION form outranks it (sessions.ts askedAfter). It goes by
// form. A question mark in doubt is shown, also where the next words answer it in a way not known here; a request without
// one is found by the few forms below only, and others are missed. Left out is what is quoted or code, told of someone else, answered
// by the words right behind it, or asks about nothing: a sentence of the few general words below and no other.
// Pure, and read once at a turn's end: only the last lines of a long reply are looked at closely.

import type { Asked } from '../types'

/** This much of a question, of a button's name and of what stands under it is kept: what a board shows whole. */
const ASKED_MAX = 300
const LABEL_MAX = 120
const BUTTONS_MAX = 4
/** This much of one line is read. */
const READ_MAX = 4 * ASKED_MAX

type Button = Asked['options'][number]

/** One line of plain words: no character the app would refuse a whole board for, or that shows as nothing. */
export function plainLine(text: unknown): string {
  return typeof text === 'string' ? text.replace(/\u001b\[[\d;]*[a-z]/gi, '').replace(/\s+/g, ' ').replace(/[\p{Cc}\p{Cf}]/gu, '').trim() : ''
}

/** The buttons a board can show, four at most. One too long for it is left out, never cut: what it sends is what it says. */
function buttonsOf(all: readonly Button[]): Button[] {
  const kept: Button[] = []
  for (const one of all) {
    if (kept.length === BUTTONS_MAX) break
    const isWhole = one.label && one.label.length <= LABEL_MAX && (one.message ?? '').length <= ASKED_MAX && (one.follows ?? '').length <= ASKED_MAX
    if (isWhole && !kept.some(other => other.label === one.label)) kept.push(one)
  }

  return kept
}

const cutEnd = (text: string) => (text.length > ASKED_MAX ? `${text.slice(0, ASKED_MAX - 1)}…` : text)
/** In words of its own the question stands last. */
const cutStart = (text: string) => (text.length > ASKED_MAX ? `…${text.slice(1 - ASKED_MAX)}` : text)

// ── A sentence, and what of it is quoted ──

/** In the place of every character that is quoted, in code or part of an address: no letter, no mark. */
const HELD = '\ue000'
const QUOTED = /`[^`]*`|「[^「」]*」|『[^『』]*』|“[^“”]*”|"[^"]*"|(?<![\p{L}\p{N}])['‘][^'‘’]*['’](?![\p{L}\p{N}])|\b[a-z][a-z+.-]{1,9}:\/\/[^\s「」()（）]*[^\s「」()（）.,!?;:，。！？；：]/giu

function held(text: string): string {
  let now = text
  // One quote may stand in another.
  for (let i = 0; i < 3; i += 1) now = now.replace(QUOTED, all => HELD.repeat(all.length))

  return now
}

/** `bare` is `text`, as long, without what is quoted. */
type Sentence = { text: string; bare: string }
const ENDS = /(?:[。！？][。！？!?]*|[!?]+(?![\w=&/])[！？!?]*|(?<!\b(?:e\.g|i\.e|vs|etc|approx|nr))\.(?=\s|$))[)）\]*]*\s*/giu

function sentencesOf(text: string): Sentence[] {
  const bare = held(text)
  const ends = [...bare.matchAll(ENDS)].map(one => one.index + one[0].length)

  return [...ends, bare.length].flatMap((end, i) => {
    const from = ends[i - 1] ?? 0
    const [one, its] = [text.slice(from, end).trim(), bare.slice(from, end).trim()]
    const isRemark = /^[(（][^()（）]*[)）][.。]?$/.test(its) && !isQuestion(its)

    return /[\p{L}\p{N}]/u.test(one) && !isRemark ? [{ text: one, bare: its }] : []
  })
}

const isQuestion = (bare: string) => /[?？][!！?？]*[\s)）\]*]*$/.test(bare) || /[嗎吗](?:[(（][^()（）]*[)）])?[。.]?$/.test(bare)

// ── What asks about nothing ──

/** All a polite end is made of. One word more, and the sentence is about something. */
const GENERAL_ZH =
  /如果|要是|有沒有|沒有|還有|任何|什麼|甚麼|哪裡|哪些|哪|問題|疑問|需要|需求|想要|想法|意見|要不要|請問|告訴|說一聲|一聲|知道|或者|或是|直接|隨時|儘管|回覆|調整|修改|修正|的話|地方|部分|其他|其它|別的|可以|幫忙|協助|事情|處理|補充|了解|這樣清楚|清楚|一下|提出|提問|聯絡|歡迎|建議|一起|那麼|今天|目前|現在|接下來|對此|留言|開口|吩咐|[若有想要請說讓我你您或再改的嗎呢嘛吧能幫事件做就好都是也些那還到喔哦啊跟和來問回]/g
const GENERAL_EN = new Set(
  ('any anything something else other further more question questions thought thoughts concern concerns comment comments feedback help helps assist need needs needed change changes changed adjust adjusted ' +
    'let me know tell if you d ll s re ve m would like want have has had do does did is are there that this it i can could may for with to or and so just please feel free ask reply here us we my in of the a at on about now today next ' +
    'your should anytime time clear unclear make makes sense tweak tweaks everything all good well set done what how be away happy glad').split(' '),
)
/** Words that open such an end: without one, 「要改嗎？」 and "Should I do it?" ask for a yes. */
const OPEN_ZH = /(?:有|任何)(?:沒有)?[什甚任其別哪需要想問疑地意建]|(?:需要|還要).{0,4}(?:什麼|甚麼|任何|其他|別的)|幫忙|協助|清楚/
const OPEN_EN = /\b(?:any\w*|else|questions?|helps?|assist|sense|clear|feedback|thoughts|concerns|comments)\b/i

function isGeneral(clause: string): boolean {
  if (/[\p{N}\ue000]/u.test(clause)) return false
  if (/\p{Script=Han}/u.test(clause)) return !/[\p{L}]/u.test(clause.replace(GENERAL_ZH, ''))

  return (clause.toLowerCase().match(/\p{L}+/gu) ?? []).every(word => GENERAL_EN.has(word))
}

/** What may stand before a polite end: that something is so. A subject (「這份合約，有問題嗎？」) makes it a question about that. */
const isTold = (clause: string) => !/^(?:如果|若|要是|萬一|關於|for|about|if|when|on)/i.test(clause) && /[了已完好過]|\b(?:is|are|was|were|has|have|done|ready|live|finished|passed|merged|fixed)\b/i.test(clause)

/** Whether a sentence asks about nothing: a polite end. `isTell`: it is no question, but a "let me know". */
function isPolite(bare: string, isTell = false): boolean {
  const clauses = bare.split(/[,，、;；:：—–]|\s-\s/).filter(one => /[\p{L}\p{N}\ue000]/u.test(one)).map(one => one.trim())
  let from = clauses.length
  while (from > 0 && isGeneral(clauses[from - 1]!)) from -= 1
  const end = clauses.slice(from).join(' ')

  return end !== '' && (isTell || OPEN_ZH.test(end) || OPEN_EN.test(end)) && clauses.slice(0, from).every(isTold)
}

/** What someone else asked, or is to be asked, told of. The writer's own 「我想問：」 is none, nor is 「簡單說：」. */
const TOLD_OF = /(?:(?<![我想要請先來單話是白實])(?:問道?|說|寫[道著]?|表示)(?:它|他|她|他們|她們|對方|客戶|Claude)?|\b(?:asked|asks|said|says|wrote|writes|reads)|\b(?:ask|tell)\s+(?:it|him|her|them|claude)\b[^:：]{0,20}|^Q)\s*[:：][^:：]*$/i

// ── Asked without a question mark ──

/** 「請回 A 或 B」, 「回我「試」或「不試」就好」: the verb stands where a sentence or a part of it begins, so that 「你選了 A 或 B」 is none. */
const TELL_ZH = new RegExp(
  `(?:^|[，,：:；;。])\\s*(?:再|就|也|只要|所以|那|到時)*(?:` +
    `(?:麻煩|請)(?:你|您)?(?:先|直接|再|幫我)*(?:回覆我?|回答我?|回我?|跟我說|告訴我|說|選擇?|挑|決定)` +
    `|(?:你|您)?(?:先|直接|再)*(?:回覆我?|回答我?|回我|跟我說|告訴我|挑一|選一|(?:回|選)(?=\\s*(?:${HELD}|[A-Za-z\\d](?![A-Za-z\\d]))))` +
    `)(?![了過完報到頭來去家應合項單])`,
)
const CHOICE_ZH = new RegExp(`或(?!(?:是|者)?(?:直接)?(?:回覆|告訴|留言|跟我|說))|還是|哪|是否|[要能好行可]不[要能好行可]|[A-Za-z\\d]\\s*[、/／]\\s*[A-Za-z\\d]|[，,]?我(?:就|再|馬上)|回(?:覆|答)?我?\\s*(?:${HELD}|[A-Za-z\\d](?![A-Za-z\\d]))`)
const TELL_EN = new RegExp(
  `^(?:(?:so|then|please|just|simply|and|now|kindly)\\s+)*(?:reply|respond|answer|choose|pick(?! up)|select|say|type|tell me|let me know|decide)\\b` +
    `|(?:[,:;—–]\\s*|\\byou can )(?:(?:please|just|simply|then|and|either)\\s+)*(?:tell me|let me know|(?:reply|respond|answer|choose|pick|say|type)(?: with)? (?:${HELD}|[A-Z\\d]\\b|one\\b))`,
  'i',
)
const CHOICE_EN = new RegExp(`\\bor\\b(?! (?:just )?(?:reply|tell|ask|message|write|let me)\\b)|\\b(?:which|whether|what|when|where|who)\\b|\\b[A-Z\\d]\\s*/\\s*[A-Z\\d]\\b|\\band i(?:['’]ll| will)\\b|(?:reply|respond|answer|choose|pick|say|type)(?: with)? ${HELD}`, 'i')
/** 「要不要今天上線，由你決定」, "whether we ship is up to you". */
const YOURS = /(?:由|等|看|請)[你您]來?(?:決定|選|挑)|\b(?:up to you|your (?:call|choice|decision)|you decide)\b/i
/** 「請告訴我…」 and "tell me …" ask for something whatever it is; not where they only offer to listen. */
const TELL_ME = /(?:^|[，,：:；;。]\s*)(?:麻煩|請)(?:你|您)?(?:先|直接|再)*告訴我|^(?:(?:so|then|please|just|now)\s+)*tell me\b/i
/** 「請看一下插頭有沒有插好」: asked to look and say what is so. */
const LOOK = /(?:^|[，,：:；;。]\s*)(?:麻煩|請)(?:你|您)?(?:先|再|也|幫我)*(?:看|確認|檢查|查|試)[^，,。]*(?:有沒有|是否|是不是|會不會|能不能|哪)|^(?:(?:so|then|now)\s+)*please (?:check|see|look|confirm)\b.*\b(?:whether|if|which)\b/i
const IF = /^(?:如果|若|要是|萬一|有|if|when|should)/i

/** Whether a sentence asks for a choice or an answer without a question mark; `hasList`: what there is to choose stands under it. */
function isTell(bare: string, hasList: boolean): boolean {
  const asks =
    (TELL_ZH.test(bare) && (hasList || CHOICE_ZH.test(bare))) ||
    (TELL_EN.test(bare) && (hasList || CHOICE_EN.test(bare))) ||
    (YOURS.test(bare) && (CHOICE_ZH.test(bare) || CHOICE_EN.test(bare))) ||
    (!IF.test(bare) && (TELL_ME.test(bare) || LOOK.test(bare))) ||
    (hasList && /(?:哪一?[個種天版款邊]|\bwhich (?:one|of)\b).*[:：]$/i.test(bare))

  return asks && !isPolite(bare, true)
}

// ── A question with words behind it ──

/** A yes, a no, or that it is settled. */
const ANSWERS =
  /^(?:(?:是的?|對|有|沒有?|能|會|可以|不是|不會|不用|不必|不需要|不行|還沒|過了)(?=[，。,.！!]|$)|答案|[你您](?:已經|剛才?|上次|昨天)?(?:說|選|回|決定)[過了]|我(?:已|把|先把|決定|保留了|沿用了|選了|改成了)|(?:yes|no|nope|yep|not yet)\b|you (?:already |just )?(?:said|told|chose|picked|decided)\b|(?:so )?i (?:have |already |just )*(?:\w+ed|kept|chose|left|made|went|put|did|took)\b)/i
/** Asked only to be told at once: why, what changed, what there is to see. */
const LEADS_IN =
  /為什麼|為何|怎麼會|怎麼回事|發生什麼|差在哪|原因|什麼(?:影響|差別|不同|意思|好處)|(?:看到|得到)什麼|^(?:結果|接下來|然後|所以)呢|\bwhy\b|\bhow come\b|\bwhat happened\b|\bwhat(?:['’]s| is) (?:new|next|left|different)\b|\bwhat (?:will|does|do|did|has|have)\b.*\b(?:see|get|mean|means|change|changed)\b/i
/** About what has been, which the writer knows and tells next. */
const IS_PAST = /了[嗎吗]?[?？]|^(?:what|which|who|did|was|were)\b.*\b(?:\w+ed|broke|went|did|was|were)\b/i
/** What is said to help with the answer. */
const ADVISES = /建議|推薦|傾向|我會選|如果|若|的話|否則|不然|不急|[你您]|\b(?:recommend|suggest|advice|prefer|lean|i(?:['’])?d|i would|if|otherwise|unless|no (?:rush|hurry)|you|your)\b/i

/** Whether a question still waits with these sentences behind it: it does unless they look like its answer. */
function isStillOpen(asks: string, after: readonly Sentence[]): boolean {
  if (!after.length) return true
  const isToPerson = /[你您]|\byou(?:r)?\b/i.test(asks)
  if (after.length > 2 || ANSWERS.test(after[0]!.bare)) return false
  if (LEADS_IN.test(asks) && !(isToPerson && ADVISES.test(after[0]!.bare))) return false

  return isToPerson || !IS_PAST.test(asks) || after.some(one => ADVISES.test(one.bare))
}

// ── The last lines ──

const LIST_MARK = /^\s*(?:[-*+•]|\d{1,2}[.)、]|[A-Za-z][.)、:：])\s*(?=\S)(?!\*(?!\*))/
const STATUS_LINE = /^\W*(?:交付(?:狀態)?|狀態|delivery(?: status)?|status)\W*[:：]/i
const LINK_LINE = /^\W*(?:\S+\s*[:：]\s*)?(?:https?:\/\/\S+|\[[^\]]*\]\([^)]*\))\W*$/i
type Line = { kind: 'text' | 'list' | 'more' | 'skip'; text: string }

/** This many of a reply's last lines are looked at, and so many choices. */
const LINES_READ = 120
const CHOICES_READ = 12

/** A reply's last lines by what they are to a question above them: `skip` asks nothing and takes nothing from it (a quote, a table, a status). Code is left out. */
function linesOf(answer: string): Line[] {
  let fence = ''
  const all = answer.split('\n').filter(line => {
    const mark = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1]
    if (!fence && !mark) return line.trim() !== ''
    if (!fence) fence = mark!
    else if (mark?.startsWith(fence)) fence = ''

    return false
  })
  let isInList = false

  return all.slice(-LINES_READ).map((whole): Line => {
    const start = whole.slice(0, READ_MAX)
    if (/^\s*[>|]/.test(start) || /^[\s|:+-]*-{2,}[\s|:+-]*$/.test(start) || STATUS_LINE.test(start) || LINK_LINE.test(start)) return { kind: 'skip', text: '' }
    const isList = LIST_MARK.test(start)
    const isMore = !isList && isInList && /^\s{2,}/.test(start)
    isInList = isList || isMore

    return { kind: isList ? 'list' : isMore ? 'more' : 'text', text: whole.length > READ_MAX ? whole.slice(-READ_MAX) : whole }
  })
}

const withoutMarks = (text: string) => text.replace(/^\s*#{1,6}\s+/, '').replace(/\*\*|__|(?<![\p{L}\p{N}])\*(?=\S)|(?<=\S)\*(?![\p{L}\p{N}])/gu, '')
const wordsOf = (text: string) => plainLine(withoutMarks(text.replace(LIST_MARK, '')))
const shown = (sentences: readonly Sentence[]) => cutStart(sentences.map(one => one.text).join(' ').replace(/`/g, ''))

const RECOMMENDED = /\s*[(（]\s*(?:建議|建议|推薦|推荐|recommended)\s*[)）]/i

/** The choices a list under a question names, each with what stands behind its name; none where the list is no choice: the reasons, say. */
function choicesOf(list: readonly string[], isChoice: boolean): Button[] {
  let isNamed = isChoice
  const all = list.slice(0, CHOICES_READ).map((line): Button & { isBold: boolean } => {
    const isRecommended = RECOMMENDED.test(line)
    if (isRecommended) isNamed = true
    // 「A. 今天」 is answered with its letter; 「1. 今天」 with its words.
    const item = line.replace(/^\s*(?:[-*+•]|\d{1,2}[.)、])\s*(?=\S)(?!\*(?!\*))/, '').replace(RECOMMENDED, '').trim()
    const bold = /^(\*\*|__)(.+?)\1(.*)$/.exec(item)
    const parts = bold ? [bold[2], bold[3]] : (/^([A-Za-z])[.)、:：]\s*(.+)$/.exec(item) ?? /^(.{1,60}?)(?:\s*(?:::|：：|：)\s*|: | [—–-] )(.+)$/.exec(item))?.slice(1)
    const [label, follows] = [parts?.[0] ?? item, parts?.[1] ?? ''].map(part => plainLine(withoutMarks(part).replace(/`/g, '')).replace(/^[\s:：,，—–-]+|[\s:：]+$/g, ''))

    return { label: label!, ...(follows && { follows }), ...(isRecommended && { isRecommended }), isBold: !!bold }
  })
  if (!isNamed && !all.every(one => one.isBold)) return []
  const buttons = buttonsOf(all.map(({ isBold: _, ...one }) => one))

  return buttons.length > 1 ? buttons : []
}

/**
 * What a reply's end asks the person in its own words, or null: its last question, or its last words that ask for a
 * choice. Behind it may stand two sentences that do not answer it, a polite end, a list of the choices, a status line, a
 * table, a quote or a mark.
 */
export function plainAsked(answer: string, at: number): Asked | null {
  const lines = linesOf(answer)
  const list: string[] = []
  let after: Sentence[] = []
  for (let i = lines.length - 1; i >= 0 && after.length <= 2; i -= 1) {
    const { kind, text } = lines[i]!
    if (kind === 'skip' || kind === 'more') continue
    let sentences = kind === 'list' && !/[?？嗎吗]/.test(text) ? [] : sentencesOf(wordsOf(text))
    if (kind === 'list' && !sentences.some(one => isQuestion(one.bare))) {
      list.unshift(text)
      continue
    }
    const isAsking = (one: Sentence) => isQuestion(one.bare) && !isPolite(one.bare)
    // Bold words are what to reply with, as quoted ones are: 「回 **好**」.
    const named = sentencesOf(wordsOf(text.replace(/(\*\*|__)([^*_「」]{1,20})\1/g, '「$2」')))
    const isTelling = (one: Sentence, n: number) => isTell(one.bare, list.length > 0) || (named.length === sentences.length && isTell(named[n]!.bare, list.length > 0))
    const last = sentences.findLastIndex((one, n) => isAsking(one) || isTelling(one, n))
    if (last < 0) {
      sentences = sentences.filter(one => !isPolite(one.bare, !isQuestion(one.bare)))
      // Words over a list that ask nothing: the list is none of choices. A question right before that is not the last word.
      if (sentences.length && list.length) return null
      after = [...sentences, ...after]
      continue
    }
    after = [...sentences.slice(last + 1).filter(one => !isPolite(one.bare, !isQuestion(one.bare))), ...after]
    const asks = sentences[last]!
    const isQuestioned = isAsking(asks)
    let first = last
    while (isQuestioned && first > 0 && isAsking(sentences[first - 1]!)) first -= 1
    if (TOLD_OF.test(sentences[first]!.bare)) return null
    if (isQuestioned ? !isStillOpen(asks.bare, after) : after.length > 2) return null
    const all = sentences.slice(first, last + 1)
    // Several questions in one list are asked together.
    for (let n = i - 1; kind === 'list' && lines[n]?.kind === 'list' && all.length < CHOICES_READ; n -= 1) {
      const above = sentencesOf(wordsOf(lines[n]!.text))
      if (!above.length || !above.every(isAsking)) break
      all.unshift(...above)
    }
    const isChoice = !isQuestioned || /哪|還是|或|選|\b(?:which|or|pick|choose|what)\b/i.test(asks.bare)

    return { text: isQuestioned ? shown(all) : shown(all).replace(/[。.!！:：]+$/, ''), options: choicesOf(list, isChoice), at, isGuess: true }
  }

  return null
}

export const plainAsk = (answer: string): string | null => plainAsked(answer, 0)?.text ?? null

// ── Asked by a tool ──

/** What a question with buttons asks (wrap_up's `ask` and `actions`); null where it asks nothing. */
export function askedWith(text: unknown, actions: unknown, at: number): Asked | null {
  const asks = plainLine(text)
  const options = buttonsOf(
    (Array.isArray(actions) ? actions : []).map((one: { label?: unknown; message?: unknown } | null) => {
      const [label, message] = [plainLine(one?.label), plainLine(one?.message)]

      return { label, ...(message && message !== label ? { message } : {}) }
    }),
  )
  if (!asks || (!options.length && isPolite(held(asks.slice(0, READ_MAX)), !isQuestion(asks)))) return null

  return { text: cutEnd(asks), options, at }
}

/** Whether two questions are the same one, said again in a few other words: most of the shorter one's letters stand in the other, in pairs, and no number differs. */
export function isSameAsk(a: string, b: string): boolean {
  const [one, two] = [a, b].map(text => text.normalize('NFKC').toLowerCase())
  const numbers = (text: string): string[] => text.match(/\d+(?:\.\d+)*/g) ?? []
  const [few, many] = [numbers(one!), numbers(two!)].sort((x, y) => x.length - y.length)
  if (!few!.every(n => many!.includes(n))) return false
  const pairs = (text: string) => {
    const letters = [...text.replace(/[^\p{L}\p{N}]/gu, '')]

    return new Set(letters.slice(1).map((letter, i) => letters[i]! + letter))
  }
  const [short, long] = [pairs(one!), pairs(two!)].sort((x, y) => x.size - y.size)
  if (!short!.size) return one === two

  return [...short!].filter(pair => long!.has(pair)).length / short!.size >= 0.6
}

type Window = { text: string; labels: string[] }
/** What the app's own question window asks, by question. */
export const windowOf = (questions: unknown): Window[] =>
  (Array.isArray(questions) ? questions.slice(0, 4) : []).flatMap((one: { question?: unknown; options?: unknown } | null) => {
    const text = plainLine(one?.question)

    return text ? [{ text, labels: (Array.isArray(one?.options) ? one.options : []).map((option: { label?: unknown } | null) => plainLine(option?.label)).filter(Boolean) }] : []
  })

/** The question of that window while it is open. Its options are in the window, which alone takes the answer; `waited` was open before it. */
export function askedInWindow(questions: unknown, waited: Asked | null, at: number): Asked | null {
  const asks = windowOf(questions).map(one => cutEnd(one.text))

  return asks.length ? { text: asks.join('\n'), options: [], at, isInWindow: true, waited: waited?.isInWindow ? (waited.waited ?? null) : waited } : null
}

/** The words of each answer of theirs in that window, with its question. */
export function saidIn(questions: unknown, result: unknown): { question: string; answer: string }[] {
  const said = result as { answers?: unknown; response?: unknown } | null | undefined
  const answers = Object.entries(said?.answers && typeof said.answers === 'object' ? said.answers : {})

  return answeredIn(questions, result).map(({ text }) => {
    // One that is under no question of the window is taken with each.
    const own = answers.filter(([key]) => plainLine(key) === text)

    return { question: text, answer: [...(own.length ? own : answers).map(([, one]) => one), said?.response].filter(one => typeof one === 'string').join('\n') }
  })
}

/** What the person answered in that window; none where they closed it, or it closed by itself. */
export function answeredIn(questions: unknown, result: unknown): Window[] {
  const all = windowOf(questions)
  const said = result as { answers?: unknown; response?: unknown; afkTimeoutMs?: unknown } | null | undefined
  if (!said || typeof said !== 'object' || said.afkTimeoutMs !== undefined) return []
  const answers = Object.entries(said.answers && typeof said.answers === 'object' ? said.answers : {}).filter(([, one]) => typeof one === 'string' && one.trim())
  const named = all.filter(one => answers.some(([text]) => plainLine(text) === one.text))

  return named.length ? named : answers.length || (typeof said.response === 'string' && said.response.trim()) ? all : []
}
