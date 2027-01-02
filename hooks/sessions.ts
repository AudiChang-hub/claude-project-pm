// Reading sessions into a project's board: who is working, who waits on you,
// who stopped with steps left, and what the PM was asked to keep track of.

import type { AgentRecord, AgentState, Asked, BackgroundTask, CiCheck, DamagedFile, GoneOwner, GoneSession, HeldOwner, KeyState, LastWord, LedgerItem, LostCheck, PendingHandoff, ProjectFile, PushCheck, Report, ReportStatus, Session, Status, Step, Track } from '../types'
import { agentLine, agentName, agentStateText, isAskingPerson, isInterimNotice, isPmsToHandle, isLeftUncommitted, isReadFromWorktree, isSettledAgent, leftText } from './agents'
import { MESSAGES, t } from './messages'
import { progressOf, stepWord } from './progress'
import { damagedText } from './projectfile'
import { lostCheckText } from './pushhook'
import { keptQuestion, parseQuestion, questionText, withQuestion, withoutQuestion } from '../core/src/question'
import type { Kept } from '../core/src/question'
import type { Actor } from '../core/src/types'
import { isAgentId, isSameId, openBreakdown, qaAttention, qaShown, qaText } from './qa'
import { DEFAULT_THRESHOLDS, compactedLine, contextLine, contextOf, effectiveTokens, handoverFromOf, hasWorkLeft, needsHandoff, tokensText } from './context'
import type { ContextMark, Thresholds } from './context'
import { isOnRemote, isTryBranch, remoteRefs } from './trybranch'

export type { GoneOwner, GoneSession, Status } from '../types'

/** How each status looks: `color` is a theme key (drawn right in light and dark), `hex` the same hue for SVG marks. */
const LOOK: Record<Status, { color: string; hex: string; rank: number }> = {
  asking: { color: 'warning', hex: '#f59e0b', rank: 0 },
  failed: { color: 'error', hex: '#ef4444', rank: 1 },
  limit: { color: 'warning', hex: '#ea580c', rank: 2 },
  open: { color: 'claude', hex: '#d97757', rank: 3 },
  unreleased: { color: 'planMode', hex: '#0d9488', rank: 4 },
  ci: { color: 'permission', hex: '#8b5cf6', rank: 5 },
  running: { color: 'success', hex: '#22c55e', rank: 6 },
  waiting: { color: 'suggestion', hex: '#3b82f6', rank: 7 },
  done: { color: 'inactive', hex: '#9ca3af', rank: 8 },
  stale: { color: 'subtle', hex: '#6b7280', rank: 9 },
}

/**
 * How each status reads and looks: `label` on the pane, `tag` what the PM model reads on its board,
 * both in the language the mod speaks now (messages.ts).
 */
export const STATUS = Object.fromEntries(
  (Object.keys(LOOK) as Status[]).map(status => [
    status,
    {
      ...LOOK[status],
      get label() {
        return t(`status.${status}.label`)
      },
      get tag() {
        return t(`status.${status}.tag`)
      },
    },
  ]),
) as Record<Status, { label: string; tag: string; color: string; hex: string; rank: number }>

export function isActive(status: Status): boolean {
  return status !== 'done' && status !== 'stale'
}

// ── A turn a usage limit ended ──

/**
 * The message a usage limit ends a turn with (the plan's 5-hour or weekly limit, extra usage run out), by its own
 * form: its first clause says the limit was hit. You've hit your 5-hour limit, Claude usage limit reached, You're out
 * of extra usage, 已達用量上限, 額度已用完: at the very start, before it only punctuation and spaces (never words: 為了避免
 * usage limit exceeded is the model's). Not words that only name a limit (stay under the weekly limit, 已達到上限的檔案),
 * nor another limit (the context, output or rate limit, a file limit, 上下文長度上限, 速率上限), nor any other error.
 *
 * LEAD takes all of what stands before the first word or none of it: what follows starts with a letter or a digit, and
 * tried again from each mark of a long run it took a second (T-112).
 */
const LEAD = String.raw`^[\s\p{P}\p{S}]*(?![\s\p{P}\p{S}])`
/** Only a usage limit's own words may stand between "hit your" and "limit": 5-hour, weekly, usage (not maximum file). */
const KIND = String.raw`(?:5-hour|five-hour|weekly|daily|monthly|session|usage|plan|opus|sonnet)`
/** Chinese: the usage or quota (用量, 使用量, 額度) must be named; the context and the rate never may. */
const NOT_OTHER_ZH = String.raw`(?![^，,。；;]*(?:上下文|context|速率|rate))`
const USAGE_LIMIT = new RegExp(
  [
    String.raw`${LEAD}(?:you(?:'ve|’ve| have)?|claude(?:\s+ai)?)\s+(?:hit|reached)\s+(?:your|the)\s+(?:${KIND}\s+){0,2}limit\b`,
    String.raw`${LEAD}(?:claude\s+(?:ai\s+)?)?(?:opus\s+|sonnet\s+)?(?:5-hour|five-hour|weekly|daily|monthly|session|usage|plan)\s+(?:usage\s+)?limit\s+(?:reached|exceeded|hit)\b`,
    String.raw`${LEAD}you(?:'re|’re| are)\s+out of (?:extra\s+)?usage\b`,
    String.raw`${LEAD}${NOT_OTHER_ZH}(?:你)?(?:已經?)?(?:達到?|用完|用盡|超過)了?(?:你的|本週|每週|每日|五小時|5\s?小時)?的?(?:用量|使用量|額度)(?:上限|限制)`,
    String.raw`${LEAD}${NOT_OTHER_ZH}(?:你的)?(?:本週|每週|每日|五小時|5\s?小時)?的?(?:用量|使用量|額度)(?:已經?)?(?:(?:達到?|超過)了?(?:上限|限制)|用完|用盡|耗盡)`,
  ].join('|'),
  'iu',
)
/** A message's first clause, cut at a comma or semicolon too: where a usage limit's message says what happened. */
const FIRST_CLAUSE = /[.。!！·∙•|\n，,；;]/
/**
 * When the limit resets, as its words give it: resets 3pm (Asia/Taipei), will reset at 3pm, 將於 15:00 重置. What stands
 * before the last word is tried before a bare space: 將於 重置時間 15:00 恢復 names the reset itself (T-118).
 */
const RESETS = /\b(?:resets?|will reset)\s+(?:at\s+|on\s+|in\s+)?([^\n·∙•|]+)|(?:將於|將在|於)(?:\s*([^\s，。,；;][^，。,；;\n]{0,199}?)(?<!\s)\s*|\s+)(?:重置|恢復|重新計算)/i

/** A usage limit that ended a turn: its words, and when it resets (null when they do not say). */
export type UsageLimit = { said: string; resets: string | null }

/** The usage limit an error's message tells of, or null for any other error or words that only name a limit. */
export function usageLimitOf(text: string): UsageLimit | null {
  if (!USAGE_LIMIT.test(text.trim().split(FIRST_CLAUSE)[0] ?? '')) return null
  const m = RESETS.exec(text)
  // "於 重置後恢復" names the reset twice and no time (T-118).
  const isBare = /^(?:將於|將在|於)\s+(?:重置|恢復|重新計算)[^\d點]*$/.test(m?.[0] ?? '')
  const resets = isBare ? '' : /^(?:[.。\s]*[^.。\s]+)*/.exec((m?.[1] ?? m?.[2] ?? '').trim())![0]

  return { said: text.trim(), resets: resets ? clip(resets, 40) : null }
}

/** The app's own form of an API error as a reply: "API Error: 529 …", "API Error: Connection error.", with its colon. */
const API_ERROR_REPLY = /^API Error: \S/

/**
 * Whether a reply is an error's own words, not its writer's (T-100): the app's "API Error: 529 …", or a usage limit's
 * message, standing first and in the app's own form. One of the PM's agents so cut off has not finished, whatever its
 * notification's status says. Stricter than usageLimitOf, which reads a message the transcript already marks as an
 * error: here the reply may be a report, so the limit's words must be its whole first clause ("You've hit your limit ·
 * resets 3pm"), never the start of a sentence about one ("Usage limit reached banner now shows the reset time").
 */
export function isErrorReply(text: string): boolean {
  const reply = text.trim()
  if (API_ERROR_REPLY.test(reply)) return true
  const clause = reply.split(FIRST_CLAUSE)[0] ?? ''
  const limit = USAGE_LIMIT.exec(clause)

  return !!limit && !/[\p{L}\p{N}]/u.test(clause.slice(limit.index + limit[0].length))
}

/**
 * The usage limit the session's last turn ended on, or null. Only the error itself counts, never the model's words: the
 * track says whether the turn ended in error (an older mod's track does not say), and the transcript, read at the
 * session's last activity, holds the error's message, the last words before its `[result] error`. A later turn that
 * ended otherwise, or the session running again, ends it.
 */
export function limitOf(one: Session, track: Track | undefined, word: LastWord | undefined): UsageLimit | null {
  if (one.isRunning || track?.endedInError === false) return null
  const isRead = !!word && word.isError === true && !word.error && word.activity === one.lastActivityAt

  return isRead ? usageLimitOf(word.said) : null
}

/**
 * Whether the session's last turn ended in error and the transcript has not yet told which (T-96): not read at its last
 * activity, read with an error, or read before the error's end was in it. Until it has, a usage limit cannot be told
 * from any other error, and its task list and report say nothing of how it stopped.
 */
export function isEndUnread(one: Session, track: Track | undefined, word: LastWord | undefined): boolean {
  if (one.isRunning || track?.endedInError !== true) return false

  return !(word && !word.error && word.activity === one.lastActivityAt && word.isError === true)
}

/**
 * How long a held status (LastWord.held) stands with no new round holding it (T-100). The PM's round holds it anew
 * every 30 s while it reads the transcript again; a round that old is a mod no longer running (as the core takes a
 * round older than 10 minutes), and what it held then is no longer what any board shows.
 */
export const HELD_MS = 10 * 60_000

/**
 * The status a session keeps on the boards while its transcript is read again, or null (T-100): the one the boards last
 * showed, which the PM's round holds on its last word (hooks/actions.ts holdActed, catchUp) until the transcript says how its turn
 * ended or the reads are used up. Until then nothing is known that a board could claim: not which error ended the turn
 * (a usage limit or another), nor what its last words were. Only for the activity it was held for, while the session
 * is idle, and while the hold is recent. It is what a board shows, never what is decided by: a close is refused while
 * it stands (ownerBlocker, here and in the core), and its owner does not count as delivered (deliveredOf).
 */
export function heldStatusOf(one: Session, word: LastWord | undefined, now: number): Status | null {
  const held = word?.held
  if (one.isRunning || !held || held.activity !== one.lastActivityAt || now - held.at >= HELD_MS) return null

  return Object.hasOwn(STATUS, held.status) ? (held.status as Status) : null
}

/** An error other than a usage limit that ended a turn (T-98): its words, or null while the transcript does not hold them. */
export type ErrorEnd = { said: string | null }

/**
 * The error the session's last turn ended on when it was no usage limit, or null (T-98): an API error, an overload. The
 * turn stopped midway, whatever its task list or report says. The track says it ended in error (an older mod's track
 * does not say: the transcript's `[result] error` alone then); the transcript, read at its last activity, holds the
 * error's words. A usage limit is limitOf's. A later turn that ended otherwise, or the session running again, ends it.
 */
export function errorEndOf(one: Session, track: Track | undefined, word: LastWord | undefined): ErrorEnd | null {
  if (one.isRunning || track?.endedInError === false) return null
  const isRead = !!word && !word.error && word.activity === one.lastActivityAt
  if (isRead && word.isError === true) return usageLimitOf(word.said) ? null : { said: word.said || null }

  return track?.endedInError === true ? { said: null } : null
}

/**
 * Whether a track leaves how its last turn ended to the transcript: one that ended in error (its answer is the model's
 * own words, not the error's), or one an older mod wrote with nothing said (as a turn a usage limit ended leaves it).
 */
export function needsTranscript(track: Track): boolean {
  if (track.endedInError !== undefined) return track.endedInError

  return !track.lastAnswer && !track.recap && !track.report && !track.ask && !track.asked
}

/**
 * Whether the session's work in the ledger has all left it: it has had work items (owned or handed over from it),
 * and none open is its own now. A session the usage limit stopped is then not waited on.
 */
export function isHandedOff(id: string, ledger: LedgerItem[]): boolean {
  const owned = ledger.filter(item => isSameId(item.owner, id))
  if (owned.some(item => item.status === 'open')) return false

  return owned.length > 0 || ledger.some(item => (item.formerOwners ?? []).some(former => isSameId(former, id)))
}

/** A status as people read it: the pane's `label` or the board's `tag`, a usage limit with when it resets. */
export function statusText(status: Status, limit: UsageLimit | null, kind: 'label' | 'tag'): string {
  if (status === 'limit' && limit?.resets) return t('status.limit.resumes', { time: limit.resets })

  return STATUS[status][kind]
}

/**
 * A session's id as people read it when it has no name (T-43): without the tool's prefix, its first 8 characters
 * (claude-code:6f1d3b2a-… → 6f1d3b2a, local_00000000-… → 00000000, agent:a1b2c3 → a1b2c3).
 */
export function shortId(id: string): string {
  return id
    .trim()
    .replace(/^[a-z][\w-]*:/i, '')
    .replace(/^local_/, '')
    .slice(0, 8)
}

/** How long a name taken from an instruction may be. */
const NAME_CHARS = 40

/**
 * A session's name as people read it (T-43): its title (the desktop app's, or one it reported, which the core keeps as
 * its title), else its track's, else its instruction cut short, and only then its short id. A title that is only its
 * id, or the desktop app's "untitled", is no name; nor is a notification that woke it (<task-notification>).
 */
export function sessionName(one: { id: string; title?: string | null }, track?: { title?: string | null; lastPrompt?: string | null } | null): string {
  const untitled = Object.values(MESSAGES).map(words => words['session.untitled'])
  const named = (text: string | null | undefined) => {
    const value = text?.trim() ?? ''

    return value && value !== one.id.trim() && !untitled.includes(value) ? value : ''
  }
  const prompt = track?.lastPrompt?.trim() ?? ''

  return named(one.title) || named(track?.title) || (prompt && !prompt.startsWith('<') ? clip(prompt, NAME_CHARS) : '') || shortId(one.id)
}

/** A ledger id as people read it: T-01. */
export function itemCode(id: number): string {
  return `T-${String(id).padStart(2, '0')}`
}

const WAITING_MINUTES = 45
const STALE_DAYS = 3
/** How far the app's last activity may run ahead of a track's last write before the track has missed a turn. */
export const BEHIND_MS = 2 * 60000
/** How long a background command counts as running without its notification: a session whose process ended never gets one. */
const BACKGROUND_HOURS = 6

/**
 * Words a session leaves when its turn ends but work goes on: a background job, a CI run, a deploy.
 * Each says the work is under way or what comes once it ends; a word merely named (背景偵測, the
 * status 「等待 CI」, a command "started in the background" that a report describes) is not enough.
 */
const WAITING = new RegExp(
  [
    // 正在乾淨 worktree 裡背景執行 / 還在背景跑
    /(正在|還在|仍在|持續)[^。\n「」]{0,20}?背景(裡|中)?(執行|跑|進行|處理|運行|監看|盯)(?!的)/,
    // 我在背景等結果 / 已丟到背景跑 / 先放到背景執行: the speaker's own, not 「它把測試丟到背景跑」 or 丟到背景跑的指令
    /(我|已|已經|先|會)[^。，,\n「」]{0,10}?(在|丟到|丟進|放到|放進|移到|轉到)背景(裡|中)?(執行|跑|進行|處理|等|監看|盯|運行)(?!的)/,
    // 背景執行中 / 背景跑著
    /背景(執行|跑|處理|運行)(中|著)/,
    // 背景…完成後 / 背景跑完之後
    /背景[^。\n「」]{0,20}?(完成|跑完|結束)(後|之後)/,
    // 等 CI 通過 / 等測試跑完: not the status named in quotes or brackets (「等待 CI」, (等待 CI)) or as a noun
    // (標成等待 CI, 維持等待 CI), not 不用等, not 等級 or 相等
    /(?<![「『"'(（\[【相平同對均高]|不用|不必|不需要|無需|別|不要)(?<!標|維持|卡在|成|為|是|算|顯示)(?<!(?:[、／/→從和與及]|->)\s*(?=等待))等(?![級等於同]|待\s*CI\s*(?:[、／/→,，)）]|->))[^。\n「」]{0,16}?(CI|部署|測試|建置|build|跑完|完成|結果)/,
    // 跑完會通知 / 完成後再推送
    /(跑完|完成後)[^。\n「」]{0,8}?(會|再|就)/,
    /自動接著/,
    // "Waiting for CI to finish", "I'm still waiting on the checks": not a table's "Waiting on CI (等待 CI)"
    /(^|[.!?]\s+|\n[^\S\n]*)(waiting|wait) (for|on)\b|\b(I'm|I am|I'll|I will|still|now|currently|am|are|is)\s+(waiting|wait)\s+(for|on)\b/,
    // "tests are running in the background", "still in the background": not "a command started in the background"
    /\b(running|runs|still|now|keeps?|continues?|moved)\b[^.\n]{0,40}\bin(to)? the background|\bin the background\b[^.\n]{0,20}\b(now|still|running)\b/,
    // "I'll tag it once the checks pass" / "once it finishes, I'll deploy"
    /\b(I'll|I will|will)\b[^.\n]{0,60}\bonce (it|the|they)\b[^.\n]{0,30}(finish|pass|complete)|\bonce (it|the|they)\b[^.\n]{0,30}(finish|pass|complete)\w*,? I('ll| will)\b/,
  ]
    .map(r => r.source)
    .join('|'),
  'i',
)

/** Words that say CI (or the checks a release waits on) has not finished yet. */
const CI_PENDING = new RegExp(
  [
    // CI 還在跑 / checks still running / CI 尚未完成: the run's own state, not "檢查兩個工具還在", a name like CI_PENDING
    // or the next status in a list (CI 失敗／等待 CI → 背景執行 → 未完成); a re-run told of (重跑, 又跑) is not one running
    /(CI|GitHub Actions|workflow|pipeline|checks?)[^。\n→／、]{0,16}(還在|仍在|正在|尚未|還沒|未(?!來|知)|進行中|執行中|(?<![重又])跑(?!完)|[重又]跑[中著]|\b(running|pending|in progress|queued|not (yet )?(finished|done|passed)))/,
    /檢查[^。\n]{0,10}(還在(跑|執行|進行)|仍在(跑|執行|進行)|正在(跑|執行|進行)|尚未(跑完|完成|通過)|還沒(跑完|完成|通過|過)|進行中|執行中)/,
    // 正在等 9f8e7d6 的 CI: room for a hash between
    /(還在|仍在|正在)(跑|等)[^。\n]{0,16}(CI|測試|workflow|pipeline|檢查|checks?)/,
    // 等 CI 通過: not the status named in quotes or brackets (「等待 CI」, (等待 CI)) or as a noun (不再標等待 CI, 從等待 CI 轉成,
    // 未完成、等待 CI、CI 失敗, CI 失敗／等待 CI → 背景執行), not 不用等
    /(?<![「『"'(（\[【相平同對均高]|不用|不必|不需要|無需|別|不要)(?<!標|維持|卡在|成|為|是|算|顯示)(?<!(?:[、／/→從和與及]|->)\s*(?=等待))等(?![級等於同]|待\s*CI\s*(?:[、／/→,，)）]|->))[^。\n]{0,16}(CI|checks?)/,
    /(waiting|wait) (for|on) (the )?(CI|checks?|workflow|pipeline)/,
    /(CI|checks?)[^。\n]{0,10}(通過|跑完|完成)(後|之後|再|才)/,
    /once (the )?(CI|checks?)[^.\n]{0,20}(pass|finish|complete)/,
  ]
    .map(r => r.source)
    .join('|'),
  'gi',
)

/** Words that say CI has finished and passed. */
const CI_PASSED = /(CI|GitHub Actions|workflow|pipeline|檢查|checks?)[^。\n]{0,12}(已|都)?(通過|跑完|全綠|綠燈|成功|passed|succeeded|green)(?!後|之後|再|才|就)/gi

function lastIndex(re: RegExp, text: string): number {
  let at = -1
  for (const m of text.matchAll(re)) at = m.index ?? at

  return at
}

/**
 * The words as a report of the work: quoted words (a status 「等待 CI」, a step, a phrase) gone, and the
 * clauses about a rule, an example, a condition or someone else's work blanked; separators and offsets kept.
 */
export function reportedText(text: string): string {
  const parts = blankQuoted(text).split(/([。！？!?；;，,\n]+|\.\s+)/)
  // Blanking keeps lengths, so a sentence's offsets in `parts` are its offsets in `text`, quotes and all.
  const offsets = [0]
  for (const part of parts) offsets.push(offsets.at(-1)! + part.length)
  // Blanked to as many spaces, so an offset in it is one in `text`.
  const blank = (i: number) => {
    parts[i] = ' '.repeat(parts[i]!.length)
  }
  // Another session spoken of as 它 or by its link, or a rule laid out (流程是, 規範是): the sentence's next clauses
  // without an I of their own go on with it (接下來它會推送，CI 通過後部署; 規範是先打標籤，通過後才推標籤).
  let isCarried = false
  for (let i = 0; i < parts.length; i += 2) {
    const part = parts[i]!
    if (i >= 2 && !/^[，,]+$/.test(parts[i - 1]!)) isCarried = false
    if (THEIRS.test(part) || RULE_LEAD.test(part)) isCarried = true
    if (ABOUT_A_RULE.test(part) || (isCarried && !FIRST_PERSON.test(part))) blank(i)
    else if (DISCLAIMER.test(part)) {
      blank(i)
      // 那些未提交的修改，我都沒有動: what is disclaimed often stands just before, in the same sentence,
      // with no I of its own (我還沒 push，別人的修改我沒碰 keeps its first half).
      if (i >= 2 && /^[，,]+$/.test(parts[i - 1]!) && !FIRST_PERSON.test(parts[i - 2]!)) blank(i - 2)
    }
  }
  // A sentence that tells how something is judged (判成, 誤判, 列為, flags as) describes the judging: all of it,
  // before and after that clause, but a clause with an I of its own (看板會判成待發布，因為我還沒 push).
  for (let start = 0; start < parts.length; ) {
    let end = start
    while (end + 2 < parts.length && /^[，,]+$/.test(parts[end + 1]!)) end += 2
    if (isJudging(text.slice(offsets[start]!, offsets[end]! + parts[end]!.length))) {
      for (let i = start; i <= end; i += 2) if (!FIRST_PERSON.test(parts[i]!)) blank(i)
    }
    start = end + 2
  }

  return parts.join('')
}

/** The latest turn says CI has not finished (and says nothing later about it passing). */
export function isCiPending(text: string): boolean {
  const plain = reportedText(text)
  const pending = lastIndex(CI_PENDING, plain)

  return pending >= 0 && pending > lastIndex(CI_PASSED, plain)
}

const REPORT_STATUSES: readonly ReportStatus[] = ['done', 'in_progress', 'blocked', 'waiting_user', 'waiting_ci', 'waiting_release']
const DELIVERIES: readonly NonNullable<Report['delivery']>[] = ['not_needed', 'released', 'pending']

/** The report tool's input as a Report, or null when its status is not one it knows. Text fields are trimmed and clipped. */
export function reportOf(input: Record<string, unknown>): Report | null {
  const status = input.status
  if (typeof status !== 'string' || !REPORT_STATUSES.includes(status as ReportStatus)) return null
  const text = (v: unknown, max: number) => (typeof v === 'string' && v.trim() ? clip(v, max) : undefined)
  const delivery = DELIVERIES.find(d => d === input.delivery)
  const commit = typeof input.commit === 'string' ? /\b[0-9a-f]{7,40}\b/i.exec(input.commit)?.[0]?.toLowerCase() : undefined
  const report: Report = { status: status as ReportStatus, summary: withQuestion(text(input.summary, 300) ?? '', status === 'waiting_user' && typeof input.summary === 'string' ? parseQuestion(input.summary) : null) }
  if (delivery) report.delivery = delivery
  if (commit) report.commit = commit
  const ci = text(input.ci, 200)
  if (ci) report.ci = ci
  const next = text(input.next, 200)
  if (next) report.next = next

  return report
}

/**
 * A hand-over's first line, as role.delivery and handover.template ask for it: `[交接, sha]` or `[handover, sha]`, also
 * as Markdown wraps it (in backticks, bold, a quote); never a Markdown link that opens with the word, `[Handover](…)`.
 */
const HANDOVER_LINE = /^[\s`*_>]*\[\s*(?:交接|hand-?over)\s*(?:[,，]|\](?!\())/i

/**
 * Where a session stands as far as its PM must hear of it at once (T-57), from its report and its last answer:
 * `handover` when either opens with the hand-over line; `verify` for a `done` report (its work waits for QA);
 * `blocked` for `blocked`, and for `waiting_user`, which waits on a decision only the PM can bring to the user (PM
 * rule 7). Null for any other (in progress, waiting on CI or a release, no report): the board shows those at its next
 * round, and the PM is not sent an update for them.
 */
export function keyStateOf(report: Pick<Report, 'status' | 'summary'> | null | undefined, answer = ''): KeyState | null {
  if (HANDOVER_LINE.test(report?.summary ?? '') || HANDOVER_LINE.test(answer)) return 'handover'
  if (report?.status === 'done') return 'verify'
  if (report?.status === 'blocked' || report?.status === 'waiting_user') return 'blocked'

  return null
}

/** The line a report's `released` gives, told from a delivery line a session wrote itself (leftOf). */
const REPORTED_RELEASE = 'Delivery: deployed (reported)'

/**
 * A report as the words the board's fact checks read: CI still running (with the run or commit for GitHub), the own
 * commit (for git), and the delivery line (declaredOf). Only these, in fixed English, never the free text of the
 * summary or the next step, so nothing the session wrote can read as something it did not report.
 */
export function reportWords(report: Report): string {
  const lines: string[] = []
  if (report.status === 'waiting_ci') {
    const ci = report.ci ? ` (${report.ci})` : ''
    const commit = report.commit ? ` for commit ${report.commit}` : ''
    lines.push(`CI is still running${ci}${commit}.`)
  }
  if (report.commit) lines.push(`Committed as ${report.commit}.`)
  const delivery = report.delivery ?? (report.status === 'waiting_release' ? 'pending' : undefined)
  if (delivery === 'released') lines.push(REPORTED_RELEASE)
  else if (delivery) lines.push(`Delivery: ${delivery === 'not_needed' ? 'not needed' : 'pending'}`)

  return lines.join('\n')
}

/**
 * What the session said in its latest turn: its own report when it made one (reportWords), else its recap and final
 * answer, the later one last.
 */
export function latestWords(track: Track): string {
  if (track.report) return reportWords(track.report)
  const words = [track.recap ?? '', withoutQuestion(track.lastAnswer)]
  // A recap written after the last turn ended belongs to the turn still going: it is the newer word.
  if ((track.recapAt ?? 0) > track.turnAt) words.reverse()

  // Apart, so that a delivery line ending the one and one opening the other are not a list: the later stands (T-106).
  return words.filter(Boolean).join('\n\n')
}

/**
 * The session's latest word as people read it, for the board to quote beside its verdict: its report (status, delivery
 * and commit, then its summary) when it made one, never the fixed words the checks read (reportWords); else its recap
 * and final answer, or the transcript's last word.
 */
export function quoteOf(track: Track | undefined, word: LastWord | undefined): string {
  const report = track?.report
  if (report) return `[${[report.status, report.delivery, report.commit].filter(Boolean).join(', ')}] ${withoutQuestion(report.summary)}`.trim()

  return ciWords(track, word)
}

/**
 * When the person closed this session's work in the ledger: the latest update of the items it owns, all done (none
 * open), or undefined while any is open or it owns none. A verdict read from its words (not delivered, steps left)
 * gives way to it until the session reports again (statusOf).
 */
export function settledAt(id: string, ledger: LedgerItem[]): number | undefined {
  const owned = ledger.filter(item => isSameId(item.owner, id) && item.status !== 'dropped')
  if (owned.length === 0 || owned.some(item => item.status !== 'done')) return undefined

  return Math.max(...owned.map(item => item.updatedAt))
}

/** The work items a text names by code (T-12, t-7), each once: a report's summary, a hand-over's title. */
export function itemCodesIn(text: string): number[] {
  return [...new Set([...text.matchAll(/\bT-(\d+)\b/gi)].map(m => Number(m[1])))]
}

/** An item's `closedAt` once its status becomes `status` at `now`: set when it closes, kept while it stays closed, gone when open. */
export function closeTimeOf(was: Pick<LedgerItem, 'status' | 'closedAt'>, status: LedgerItem['status'], now: number): number | undefined {
  if (status === 'open') return undefined

  return status === was.status ? was.closedAt : now
}

/**
 * When the work a session was on was all closed (T-59): the latest `closedAt` of the items tied to it, every one done
 * or dropped. Tied: the items it owns, in any project's ledger (`ledger`), and those its last report names (T-12),
 * looked up in `named`, its own project's ledger (codes are per project); the items handed over from it count too, but
 * never tie it alone. Undefined, so the session still shows, when it is unsure: nothing ties to it, any tied item is
 * open or was closed before closings kept their time, or its report names a code its own ledger lacks.
 */
export function closedAt(id: string, track: Track | undefined, ledger: readonly LedgerItem[], named: readonly LedgerItem[] = ledger): number | undefined {
  const codes = track?.report ? itemCodesIn(`${withoutQuestion(track.report.summary)} ${track.report.next ?? ''}`) : []
  // Not registered yet, or another project's: what it waits on may be open.
  if (codes.some(code => !named.some(item => item.id === code))) return undefined
  const tied = [...ledger.filter(item => isSameId(item.owner, id)), ...named.filter(item => codes.includes(item.id))]
  if (tied.length === 0) return undefined
  const items = [...tied, ...ledger.filter(item => (item.formerOwners ?? []).some(former => isSameId(former, id)))]
  if (items.some(item => item.status === 'open' || item.closedAt === undefined)) return undefined

  return Math.max(...items.map(item => item.closedAt!))
}

/** The words statusOf reads for CI: the track's latest turn, else the transcript's last word. */
export function ciWords(track: Track | undefined, word: LastWord | undefined): string {
  return track ? latestWords(track) : (word?.said ?? '')
}

/**
 * The runs and commits a session's words name, the likeliest first: nearest to where the report itself
 * talks of CI (not in a quote or a rule), then the later one. A commit is seven to forty hex digits
 * with a digit and a letter (3fa1c2e, not 1204 or "deadbeef") that is not part of an id (local_…-9e0f1a2b3c4d);
 * the caller tries them in turn against the session's repository.
 */
export function ciTargets(text: string): { runs: string[]; shas: string[] } {
  const plain = reportedText(text)
  const ci = [...plain.matchAll(/CI|GitHub Actions|workflow|pipeline|checks?|檢查/gi)].map(m => m.index ?? 0)
  const rank = (found: { word: string; at: number }[]) =>
    found
      .map(f => ({ ...f, distance: ci.length ? Math.min(...ci.map(c => Math.abs(c - f.at))) : 0 }))
      .sort((a, b) => a.distance - b.distance || b.at - a.at)
      .map(f => f.word)
      .filter((w, i, all) => all.indexOf(w) === i)
  const runs = [...text.matchAll(/(?:actions\/runs\/|\brun\s*(?:id\s*)?(?:[#:：]\s*)?)(\d{8,12})\b/gi)].map(m => ({ word: m[1]!, at: (m.index ?? 0) + m[0].length - m[1]!.length }))
  const shas = [...text.matchAll(/(?<![0-9a-z_-])[0-9a-f]{7,40}(?![0-9a-z_-])/gi)]
    .filter(m => /\d/.test(m[0]) && /[a-f]/i.test(m[0]))
    .map(m => ({ word: m[0].toLowerCase(), at: m.index ?? 0 }))

  return { runs: rank(runs), shas: rank(shas) }
}

/** The likeliest CI the words name: a run id, else a commit. */
export function ciTarget(text: string): { run: string } | { sha: string } | null {
  const { runs, shas } = ciTargets(text)
  if (runs[0]) return { run: runs[0] }

  return shas[0] ? { sha: shas[0] } : null
}

/** A run on GitHub. Where it comes from (event, headBranch, path) is asked only of those called Try (withOrigin). */
export type CiRun = { status?: string; conclusion?: string | null; workflowName?: string; event?: string; headBranch?: string | null; path?: string }

/**
 * Whether a run is the chosen tests somebody started by hand on a branch for testing (.github/workflows/try.yml, T-271),
 * which stand for no CI. By all three, never by its name: a project may call a check of its own Try.
 */
const isTryRun = (r: CiRun): boolean => r.event === 'workflow_dispatch' && isTryBranch(`refs/heads/${r.headBranch ?? ''}`) && r.path?.split('@')[0] === '.github/workflows/try.yml'

/**
 * `runs` with where they come from, where one of them is called Try; the others need no second question. gh's own list
 * has no field for a workflow's file, GitHub's API has. `which`: the same runs as that API names them. Null without an answer.
 */
export async function withOrigin(runs: CiRun[], which: string, gh: (argv: string[]) => Promise<string | null>): Promise<CiRun[] | null> {
  if (!runs.some(r => r.workflowName === 'Try')) return runs
  const fields = '[(.workflow_runs // [.])[] | {status, conclusion, workflowName: .name, event, headBranch: .head_branch, path}]'
  const out = await gh(['gh', 'api', `repos/{owner}/{repo}/actions/runs${which}`, '--jq', fields])

  return out === null ? null : (JSON.parse(out) as CiRun[])
}

/**
 * What GitHub's runs for a commit (or one run) come to: any still going is pending, any failed is failure.
 *
 * A cancelled run is not a failure. One whose workflow has another run on the same commit (re-run, or run
 * again after it was called off) is left out; a workflow whose runs were all cancelled never finished, so
 * the commit has not passed either: unknown, and a newer commit or the words decide. Tests tried on a branch for
 * testing are not looked at (isTryRun).
 */
export function ciVerdict(all: CiRun[]): CiCheck['state'] {
  const runs = all.filter(r => !isTryRun(r))
  const isCancelled = (r: CiRun) => r.status === 'completed' && r.conclusion === 'cancelled'
  const workflow = (r: CiRun) => r.workflowName ?? ''
  const counted = runs.filter(r => !isCancelled(r))
  const unfinished = runs.some(r => isCancelled(r) && !counted.some(c => workflow(c) === workflow(r)))
  if (counted.some(r => r.status !== 'completed')) return 'pending'
  if (counted.some(r => !['success', 'skipped', 'neutral'].includes(String(r.conclusion)))) return 'failure'

  return counted.length === 0 || unfinished ? 'unknown' : 'success'
}

/**
 * Of two answers for the same work, the one that says more for it: a commit is as good as anything that
 * holds it, so a newer build that passed clears an older one that failed or was called off, and one still
 * running keeps it pending. success, then pending, then failure, then unknown.
 */
export function betterCi(a: CiCheck['state'], b: CiCheck['state']): CiCheck['state'] {
  const order: CiCheck['state'][] = ['success', 'pending', 'failure', 'unknown']

  return order.indexOf(a) <= order.indexOf(b) ? a : b
}

/**
 * Whether a track has missed the session's latest turns: the app saw activity well after the
 * track's last write while the session sits idle (a module that lost its track for a while).
 */
export function isBehind(one: Session, track: Track): boolean {
  return !one.isRunning && (Date.parse(one.lastActivityAt) || 0) - Math.max(track.turnAt, track.planAt) > BEHIND_MS
}

/**
 * The tracks as they stand against the transcripts: a track behind its session takes the
 * transcript's last word for its words (its recap and question were an older turn's) and keeps its task list.
 */
export function liveTracks(list: Session[], tracks: Record<string, Track>, words: Record<string, LastWord>): Record<string, Track> {
  const live: Record<string, Track> = { ...tracks }
  for (const one of list) {
    const track = tracks[one.id]
    const word = words[one.id]
    if (!track || !isBehind(one, track) || !word || word.error || !word.said || word.activity !== one.lastActivityAt) continue
    // Its background list missed the notifications those turns got too; how its last turn ended is the transcript's.
    live[one.id] = { ...track, recap: null, recapAt: undefined, ask: word.isAsking ? clip(word.said, WORD_SHOWN) : null, lastAnswer: word.said, background: [], endedInError: !!word.isError }
  }

  return live
}

/** Words a recap uses for work left other than delivering it: not done, not verified, not tested (delivery: undeliveredOf). */
const CAVEAT = /(還沒|尚未|沒有|未)(完成|驗證|確認|測試|處理|做)|not (yet )?(done|verified|tested)|still (needs|to do)|TODO/i

/** A double negative that says nothing is left: 沒有任何未提交的修改, 沒有未推送的 commit. */
const NOTHING_LEFT = /(沒有|没有|並無|并无|無|不再有)(任何|其他|別的|剩下|剩餘|留下)?[^。，,；;！!\n]{0,4}?(還沒|尚未|未)/g

export type Project = { key: string; name: string; path: string; sessions: Session[] }

/** The folder a session works in, by its path alone: a worktree kept inside its repository counts as the repository. */
export function ownFolder(cwd: string): string {
  const cut = cwd.search(/[\\/]\.(claude[\\/]worktrees|worktrees)[\\/]/i)

  return (cut >= 0 ? cwd.slice(0, cut) : cwd).replace(/[\\/]+$/, '')
}

/** The main folder of the repository a folder is in, where it is another one (hooks/repo.ts): a subfolder, a worktree elsewhere (T-252). */
const mainFolders = new Map<string, string>()

function folderKey(folder: string): string {
  return folder.replace(/\//g, '\\').toLowerCase()
}

/** Keeps that `folder` belongs to the repository whose main folder is `main`, where its path alone says otherwise. */
export function mainFolderIs(folder: string, main: string) {
  const [own, at] = [ownFolder(main), folder.replace(/[\\/]+$/, '')]
  if (folderKey(own) === folderKey(ownFolder(at))) mainFolders.delete(folderKey(at))
  else mainFolders.set(folderKey(at), own)
}

/** The project a session works on: a worktree counts as its repository. */
export function projectPath(cwd: string): string {
  const folder = ownFolder(cwd)

  return mainFolders.get(folderKey(cwd.replace(/[\\/]+$/, ''))) ?? mainFolders.get(folderKey(folder)) ?? folder
}

export function isScratch(cwd: string): boolean {
  return /scratch-workspaces/i.test(cwd)
}

export function projectName(cwd: string): string {
  if (isScratch(cwd)) return t('project.scratch')

  return projectPath(cwd).split(/[\\/]/).filter(Boolean).at(-1) ?? t('project.unsorted')
}

export function projectKey(cwd: string): string {
  return isScratch(cwd) ? 'scratch' : projectPath(cwd).replace(/\//g, '\\').toLowerCase()
}

/** A short stable file name for a project key. */
export function keyFile(key: string): string {
  let h = 5381
  for (let i = 0; i < key.length; i++) h = ((h << 5) + h + key.charCodeAt(i)) >>> 0
  const name = key.split(/[\\/]/).filter(Boolean).at(-1) ?? 'project'

  return `${name.replace(/[^\p{L}\p{N}_-]+/gu, '_').slice(0, 40)}-${h.toString(16)}`
}

/** Projects, most recently active first; within one, the latest session first. */
export function groupProjects(list: Session[]): Project[] {
  const byKey = new Map<string, Project>()
  for (const one of list) {
    const key = projectKey(one.cwd)
    let project = byKey.get(key)
    if (!project) {
      project = { key, name: projectName(one.cwd), path: projectPath(one.cwd), sessions: [] }
      byKey.set(key, project)
    }
    project.sessions.push(one)
  }
  const at = (s: Session) => Date.parse(s.lastActivityAt) || 0
  for (const project of byKey.values()) project.sessions.sort((a, b) => at(b) - at(a))

  return [...byKey.values()].sort((a, b) => at(b.sessions[0]!) - at(a.sessions[0]!))
}

/**
 * Whether a track holds anything the session reported. A track a session writes when it
 * (re)loads, before its next turn ends, holds nothing: its transcript's last word says more.
 * That its last turn ended in error is something, though the turn was cut off before it said a word (T-111).
 */
export function hasReport(track: Track | null | undefined): track is Track {
  return !!track && (track.endedInError === true || track.plan.length > 0 || !!track.lastAnswer || !!track.recap || !!track.ask || !!track.asked || !!track.report)
}

/**
 * The background tasks a notification in `text` reports as over: completed, failed, killed or stopped. An agent's
 * interim notice (it waits on background work of its own, and notifies again) is not over (T-69).
 */
export function finishedTasks(text: string): string[] {
  const ids: string[] = []
  for (const m of text.matchAll(/<task-notification>([\s\S]*?)<\/task-notification>/g)) {
    const body = m[1] ?? ''
    const id = /<task-id>\s*([^<\s]+)\s*<\/task-id>/.exec(body)?.[1]
    const status = /<status>\s*([^<\s]+)\s*<\/status>/.exec(body)?.[1] ?? ''
    if (id && !/^(running|pending|started|in_progress)$/i.test(status) && !isInterimNotice(body)) ids.push(id)
  }

  return ids
}

/** The background commands a session started and has not heard back from (within BACKGROUND_HOURS of their start). */
export function backgroundOf(track: Track | undefined, now: number): BackgroundTask[] {
  return (track?.background ?? []).filter(t => now - t.at < BACKGROUND_HOURS * 3600000)
}

/** This very chat as the app's list would hold it: that list never holds the chat that asks for it. */
export function ownSessionOf(self: { id: string; title: string; projectPath: string }, track: Track, isRunning: boolean): Session {
  return { id: self.id, title: self.title, cwd: self.projectPath, isRunning, lastActivityAt: new Date(Math.max(track.turnAt || 0, track.turnStartedAt ?? 0)).toISOString(), isPinned: false, hasOpenPr: false }
}

/**
 * How the last turn of this very chat ended, where that was an error (T-308): it cannot read its own transcript, and its
 * record does not hold the error's words, but whether the plan's quota was used up (`outUntil`): that is what ended it.
 */
export function ownWordOf(one: Session, track: Track, now: number): LastWord | null {
  if (track.endedInError !== true) return null
  const resetsAt = track.outUntil
  const when = resetsAt ? new Date(resetsAt) : null
  const two = (n: number) => String(n).padStart(2, '0')
  const day = when && resetsAt! - now > 20 * 3_600_000 ? `${when.getMonth() + 1}/${when.getDate()} ` : ''
  const said = resetsAt === undefined ? '' : `Usage limit reached${when ? ` · resets ${day}${two(when.getHours())}:${two(when.getMinutes())}` : ''}`

  return { said, isAsking: false, isWaiting: false, isError: true, error: null, activity: one.lastActivityAt }
}

/** How long a turn just over still counts as at work: the next one may be about to start. */
export const QUIET_MS = 2 * 60_000
/** A session's turn, or its agent, without a sign for this long ended with its process, which says so to nobody. */
export const GONE_MS = 24 * 3_600_000

/**
 * Whether a session is at work by the core's record of it. The core's update asks it right before it changes anything,
 * and the mod before it starts the core (T-138): the same rule, or the mod could hold up what the core would do.
 */
export function isActorAtWork(actor: Actor, now: number): boolean {
  const isLive = (at: number) => now - at < GONE_MS
  const isRunning = actor.state === 'running' && isLive(Math.max(actor.lastSeenAt ?? 0, actor.turnAt ?? 0, actor.reportAt ?? 0, actor.planAt ?? 0, actor.promptAt ?? 0))
  const hasAgents = (actor.agents ?? []).some(one => one.state === 'running' && isLive(Math.max(one.startedAt, one.resumedAt ?? 0)))

  return isRunning || hasAgents || backgroundOf({ background: actor.background } as Track, now).length > 0 || now - (actor.turnAt ?? 0) < QUIET_MS
}

export function openSteps(track: Track | undefined): Step[] {
  return track ? track.plan.filter(s => s.status !== 'completed') : []
}

// ── Work not delivered yet: not committed, not pushed, not released, waiting on a go-ahead ──

/** What delivering takes, as the words name it. */
export type DeliveryKind = 'commit' | 'push' | 'release'

const VERB = String.raw`commit(?:ted)?|push(?:ed)?|deploy(?:ed)?|release[sd]?|merge[sd]?|ship(?:ped)?|tagged|提交|推送|推上|發布|發佈|部署|上線|合併|交付|升版|打標籤|打\s?tag`
/** A delivery verb, and those joined to it: 沒有 commit 或 push, not committed or pushed. */
const VERBS = String.raw`(?:${VERB})(?![^\s，。,；;]{0,2}(?:設定|腳本|流程|文件|檔案|權限|環境|相關|說明|紀錄|動詞))(?:\s*(?:或|和|、|及|跟|與|並|再|也沒有?|/|／|,|and|or|nor)\s*(?:${VERB}))*`
/** 尚未 commit, 還沒上線, 仍未 commit 或 push, 也沒有 push: the negation a few characters before the verb (a verb after 的 is a noun: 還沒公開的 commit). */
const NOT_DONE = new RegExp(String.raw`(尚未|還沒有?|仍未|仍然沒有|並未|并未|沒有?|未)[^。，,；;：:\n]{0,4}?(?<!的\s*)(${VERBS})|\b(not(?: yet)?|haven't(?: yet)?|hasn't(?: yet)?|have not(?: yet)?|has not(?: yet)?|didn't|did not)\s+(?:been\s+)?(${VERBS})`, 'gi')
/**
 * A negation that says the work is still to come (還沒, 尚未, 未, not yet, not pushed, haven't pushed): it counts. A
 * bare one (沒有 push, 並未部署, didn't deploy) only says it was not done this time, as often because it was not
 * needed (only tests changed, the project's rules ask no tag) as because it is left: it counts only in a sentence
 * that waits on something. What is really left of commit and push git shows (PushCheck); of a release, the
 * session's declaration (declaredOf).
 */
const YET = /還|尚|仍|^未$|yet|^not$|haven't|hasn't|have not|has not/i
/**
 * Not needed: 不需要 push, 無需發布, 不用升版號, no need to push, nothing to commit. The kinds it names are settled,
 * like done ones (版號, 標籤 and tag are a release's).
 */
const NO_NEED = new RegExp(
  String.raw`(?:不需要|不需|不用|無需|無須|毋需|毋須|不必|沒必要)\s*(?:(?:再|做|進行)\s*)?((?:${VERBS})|版號|升版|打標籤|標籤|tag)|\b(?:no need to|nothing to|don't need to|do not need to|doesn't need to|does not need to)\s+(?:be\s+)?((?:${VERBS}))`,
  'gi',
)
/**
 * The work still sits here: 只在本機, 還在本機, 留在本機, 放在本機, only locally. Said of it, 沒有 push and 沒有 commit
 * say it is left, as a wait does.
 */
const STILL_LOCAL = /(?:還|仍|只|都只|僅)(?:存|留|放)?在[^，。,；;\n]{0,10}?(?:本機|本地)|(?:留|放)在本機|\bonly (?:on this machine|locally)\b|\bstill local\b|\blocal only\b/i
/** The work waits on something before it is done: 等 PM 確認, 確認後再推, pending, until. A bare negation then counts. */
const WAITING_TONE = /等(?!於)|待(?!發布|處理事項)|之後(?:再|才)|稍後|晚點|once\b|\buntil\b|\bpending\b|\bwaiting\b|\bafter (?:the )?(?:PM|review|approval|go-ahead)/i
/**
 * Its own delivery still to come, said as what happens next with no negation: 之後再 push, 接下來部署到正式站,
 * 明天發布 2.4.2, PM 確認後我再推, 稍後 commit, I'll push after review, Next: deploy to production. A time or a step
 * ahead, then (a few characters on) the verb; 推 alone is a push here (再推, 才推). Not a verb used as a noun:
 * 多了兩個 commit, 合併後的提交, 之後部署會改成, commit 再 push 就會更新.
 */
const FUTURE = new RegExp(
  String.raw`(?:之後|稍後|待會兒?|晚點|接下來|下一步|再來|明天|今晚|下午|下週|隨後|然後|預計|打算|準備|將|(?:確認|通過|審核|審查|放行|review|合併|完成|跑完|結束)後)[^。，,；;：:\n]{0,6}?(?<![個筆次條份的]\s*)((?:${VERBS})|推(?![薦測論動進出廣]))(?!\s*(?:[就便]?會|時|的))|\b(?:I'll|I will|I'm going to|I am going to|we'll|we will|will|going to|next[:,]|then|later|tomorrow)\s+(?:then\s+)?((?:${VERBS}))`,
  'gi',
)
/** The time or step a future match opens with, to read what follows it. */
const FUTURE_MARKER = /^(?:之後|稍後|待會兒?|晚點|接下來|下一步|再來|明天|今晚|下午|下週|隨後|然後|預計|打算|準備|將|(?:確認|通過|審核|審查|放行|review|合併|完成|跑完|結束)後)/i
/**
 * What follows the marker when the order is told after the fact: 才 with no one doing it next (CI success 之後才推標籤,
 * a step in the order things went). Not 才能, not 才由我推: those are still to come.
 */
const AFTER_THE_FACT = /^\s*才(?!能)(?![^。，,；;\n]*?我)/
/**
 * A sentence still looking ahead, anywhere in it: then 之後才推 is the plan (我還在等 2.4.0 部署完成，之後才推 2.4.1;
 * 我會先申請放行，放行後才 push), not the order things went.
 */
const STILL_AHEAD = /會|要|等|再|將|打算|準備|預計|還在|\byet\b/i
/**
 * A delivery that waits on something before it: 2.4.2 部署前還要等 PM, 推送前要等 CI. The kind is still to come.
 * Not a fact of what came before (部署前有備份, 推之前檢查通過), nor a step to take first (推送前要先 rebase): an
 * instruction, often for whoever does it next.
 */
const BEFORE_IT = new RegExp(String.raw`((?:${VERB})|推(?![薦測論動進出廣]))\s*(?:之)?前[^。，,；;\n]{0,6}?(?:還要等|要等|得等|需等|需要等|等待|待)`, 'gi')

/**
 * After a future verb, what makes it a consequence, a noun or a fact: (more verbs, then) 就會, 便會, 會, 時, 的;
 * a commit hash (之後另外提交 7fcc930: a commit to come has none yet); a 就/便…會 soon after (之後推送、SSH 就不會再詢問).
 */
const NOUN_AFTER = new RegExp(
  String.raw`^\s*(?:(?:或|和|、|及|跟|與|並|再|and|or)\s*(?:${VERB})\s*)*(?:[就便]?會|時|的|` + '`?' + String.raw`[0-9a-f]{7,40}\b)|^[^。，,；;\n]{0,8}?[就便]不?會`,
  'i',
)
/**
 * A future that will not come (不會再部署, won't deploy), a past told in order (之後它完成部署, 之後補了一個提交),
 * a guess (今晚可能還會推送, might deploy), or a noun that follows the marker (接下來的推版).
 */
const NOT_FUTURE = /不|沒|別|無需|毋需|了|已|完成|過|可能|也許|或許|大概|^的|won't|will not|never|no longer|\bmaybe\b|\bprobably\b|\bmight\b/i
/**
 * Words that leave the next step to the person: 你可以之後再 push, 下一步可以部署, 建議, 要不要, you can, you could.
 * An offer is theirs to take (a question already shows the session as waiting on them), not this session's to-do.
 */
const OFFER = /你可以|您可以|你也可以|您也可以|你要|可以|建議|要不要|是否要|\byou (?:can|could|may|might)\b|\bwould you\b|\bfeel free\b|\boptional(?:ly)?\b|\bif you (?:want|like)\b/i

/**
 * The person's own plan, not this session's: 你原本打算上線後自己改, you'll deploy it. Not 幫你, 給你 or 通知你,
 * where the session still does the work.
 */
const YOURS = /(?<![幫給替向跟和對讓與知訴])(?:你|您)(?!的)|\byou(?:'ll| will| plan| were going| are going)\b/i

/**
 * Between a negation and its verb, how the work was done rather than that it was not: 沒有另開 commit, 沒有另外 commit,
 * 沒有新增 commit, 沒有拆成兩個 commit, 沒有用 force push, 沒有先手動 merge, 沒有直接 push 到 main.
 */
const MANNER =
  /另(?:開|外|行|起)?|新增|再開|多開|額外|單獨|拆成|拆開|分成|分開|先|手動|自動|直接|透過|經由|用|force|強制|separate|another|extra|additional|split|manually|directly|first/i
/**
 * A commit made, named by its hash: commit 是 3fa1c2e, 新的 commit 為 3fa1c2e, amend 成 3fa1c2e, 併進 3fa1c2e,
 * committed (as) 3fa1c2e, amended into 3fa1c2e.
 */
const COMMITTED =
  /\bcommit\s*(?:是|為|:|：)\s*`?[0-9a-f]{7,40}\b|\bamend(?:ed)?\s*(?:(?:成|為|到|into|to|as)\s*)?`?[0-9a-f]{7,40}\b|(?:併進|併入|合進|合入)\s*`?[0-9a-f]{7,40}\b|\bcommitted\s+(?:it\s+)?(?:as\s+|to\s+|in\s+)?`?[0-9a-f]{7,40}\b/gi

/** 已推上 main, 已部署, 部署完成, 上線了, pushed to main: the same kinds done, which a later word may say. */
const DONE = new RegExp(String.raw`(?:已經?|都已|也已|皆已|完成(?!後))[^。，,；;：:\n]{0,4}?(${VERBS})|(${VERB})(?:完成|好了|成功|了)|\b(?:I|we|it|was|were|is|has been|have been)\s+(committed|pushed|deployed|released|merged|shipped)\b`, 'gi')
/**
 * Delivery waits on someone's word: 等 PM 放行, 等 PM 通知 2.4.1 上線後才發布, 等確認才 push, waiting for
 * your go-ahead. Not 等 PM 下一輪確認 (a check to come, with nothing to deliver after it).
 */
const AWAITING_GO = new RegExp(
  String.raw`等[^。，,；;\n]{0,10}?(?:放行|批准|核准|同意)|等[^。，,；;\n]{0,12}?(?:通知|確認)[^。；;\n]{0,16}?(?:後|再|才)[^。；;\n]{0,16}?(?:${VERB})|\bwaiting (?:for|on) (?:the PM's |the PM |your |a |an |the )?(?:go-ahead|approval|sign-off|OK)\b`,
  'gi',
)
/**
 * A clause about a rule, a status or an example, not about the work: 看板會把它判成待發布, 這類字眼, 就不能顯示已結束;
 * a condition (回報說還沒交付時, 如果還沒部署), words reported (摘要提到尚未部署), or someone else's work
 * (其他 Session 還沒提交的修改都原樣留著: a folder shared with other sessions).
 */
const ABOUT_A_RULE =
  /另一個 ?Session|另個 ?Session|另外一個 ?Session|(?:另一個|另個|另外一個|另一|其他|別的|別個)\s*(?:Session|session|工作階段|人|同事|版本|分支|專案|工作|任務|項目)|(?:由|交給|交由)\s*[^\s，,。]{1,12}?\s*(?:負責|管|處理|接手|主導)|子 ?Session|子工作階段|的\s*(?:[A-Za-z0-9_.-]+\s*)?(?:Session|工作階段)|它(?:們)?(?=會|將|就|再|要|先|已|還|也|正|在|自己|負責)|\(#local_|其他人|別人|他人|其餘|another session|other sessions?|someone else|someone's|判|列為|列進|標成|標為|視為|字眼|說法|正則|regex|正例|反例|這類|例如|像是|顯示|不能是|不算|才算|當成|當作|被當|(?<![小同即當準及按暫])時\s*$|(?<![小同即當準及按暫])時(?:就|會|才|便|也|一樣|照樣|仍|都)|的時候|的話|如果|假如|只要|一旦|回報(?:裡|中|上)?[^，,。]{0,4}?(?:說|寫|宣告|聲明|提到)|(?:流程|步驟|順序|做法|規則|規範|規定|慣例)(?:是|為|：|:)|\bthe (?:process|flow|order|rule) is\b|摘要[^，,。]{0,4}?(?:說|寫|宣告|聲明|提到)|提到|e\.g\.|for example|such as|\bif\b|\bwhen\b/i
/**
 * A clause that disowns what it speaks of: 我都沒有動, 沒碰, 不是我的, 不屬於這次, not mine, I didn't touch.
 * Its words, and the subject-less clause it disowns just before it, say nothing about this session's work.
 */
const DISCLAIMER =
  /(?<![還尚仍])(?:都|也|並|完全)?沒(?:有)?(?:動|碰|改動)(?![手工])(?:過|到)?|沒碰|不是我的|不是這次的|不屬於(?:這次|本次|我)|與我無關|not mine|isn't mine|aren't mine|weren't mine|\bI (?:didn't|did not|haven't|have not) touch|left (?:them|it|those|that) (?:alone|untouched)|untouched/i
/** Another session spoken of as 它 (it) or by its link, whose words may run on into the next clauses. */
const THEIRS = /它(?:們)?(?=會|將|就|再|要|先|已|還|也|正|在|自己|負責)|\(#local_/
/** A rule or a process laid out, whose words may run on into the next clauses: 流程是, 規範是, the process is. */
const RULE_LEAD = /(?:流程|步驟|順序|做法|規則|規範|規定|慣例)(?:是|為|：|:)|\bthe (?:process|flow|order|rule) is\b/i
/** A clause with its own I: what it says is this session's own. */
const FIRST_PERSON = /我|自己|這次|本次|\bI\b|\bwe\b|\bmy\b|\bour\b/i
/** The board, or what judges for it. */
const BOARD = /看板|\bboard\b|偵測器?|\bdetector\b/i
/** Judging, but not a misjudgment fixed (修了一個誤判, 誤判已修好: the work done, not the board's judging). */
const JUDGE =
  /判成|判定|判為|(?<!修[好掉正了復]?\s*(?:了|完)?\s*(?:一個|這個|那個|兩個|幾個)?\s*小?)(?:誤判|漏判|誤擋|漏擋)(?!\s*(?:已經?|都)?(?:修好|修正|修掉|解決))|列為|列進|標成|標為|顯示成|顯示為|\bflag(?:s|ged)? (?:it |them |this |that )?as\b|\bmark(?:s|ed)? (?:it |them |this |that )?as\b|\breads? (?:it |them |this |that )?as\b|\bmisread/i
/** A judging verb with a status after it: 列為待發布, 判成「已結束」, 標成需追蹤. */
const JUDGED_AS = /(?:判成|判為|列為|列進|標成|標為|顯示成|顯示為)\s*(?:[「『"]\s*)?(?:待發布|需追蹤|已結束|等待 ?CI|背景執行|待回覆|未完成|CI ?失敗|長期閒置|中斷)/

/**
 * A sentence that describes a judgment (the board's, a rule's) rather than this session's work: the board and a
 * judging word in it, or a judging verb with a status after it. Not 看板 or a status name alone (a product may
 * have a dashboard; 「2.4.3 待發布，還沒 push」 is a session's own state), not 列為 alone (列為待確認事項).
 */
function isJudging(sentence: string): boolean {
  return (BOARD.test(sentence) && JUDGE.test(sentence)) || JUDGED_AS.test(sentence)
}
/** What a possessive (X 的未提交修改) may name and still be this session's own: 我, this turn, now, here. */
const OWN = /我|自己|本次|這次|這個 ?Session|這邊|目前|現在|本機|本地|手上|剩下|剩餘|\bmy\b|\bour\b|this session/i

/**
 * The commit the words name as theirs: commit 是 3fa1c2e, 本機 commit **3fa1c2e**, 提交為 3fa1c2e, 本機提交（3fa1c2e）,
 * amend 成 3fa1c2e, 併進 3fa1c2e, committed as 3fa1c2e. Not a hash named otherwise (以 3fa1c2e 為基準, 取代原本的 9b8c7d6).
 *
 * Here and in the other patterns on a message, an optional word carries its own spaces, `\s*(?:X\s*)?`: written
 * `\s*X?\s*`, a long run of spaces (a blanked quote is one, reportedText) is split in every way between the two, and
 * took half a minute at 2,000 of them (T-112).
 */
const OWN_COMMIT =
  /(?:\bcommit(?:ted)?|提交)\s*(?:(?:是|為|成|:|：|hash|as|to|in)\s*)?(?:[（(]\s*)?[`*]*([0-9a-f]{7,40})\b|\bamend(?:ed)?\s*(?:(?:成|為|到|into|to|as)\s*)?[`*]*([0-9a-f]{7,40})\b|(?:併進|併入|合進|合入)\s*[`*]*([0-9a-f]{7,40})\b/i

export function ownCommitOf(text: string): string | null {
  const m = OWN_COMMIT.exec(text)

  return (m?.[1] ?? m?.[2] ?? m?.[3])?.toLowerCase() ?? null
}

/** The commit the words name: the hash after "commit", else the first one that is not part of an id (local_…-9e0f1a2b3c4d). */
function commitOf(text: string): string | null {
  const named = ownCommitOf(text)
  if (named) return named
  const any = [...text.matchAll(/(?<![0-9a-z_-])[0-9a-f]{7,40}(?![0-9a-z_-])/gi)].map(m => m[0]).find(w => /\d/.test(w) && /[a-f]/i.test(w))

  return any?.toLowerCase() ?? null
}
/**
 * Quoted words name something (a status, a step, a phrase); backticks hold code and hashes. A bracket's closing mark is
 * looked for apart (blankQuoted), up to 400 characters on.
 */
const QUOTED = /"[^"\n]*"|`[^`\n]*`|[「『“]/g
const CLOSING: Record<string, string> = { '「': '」', '『': '』', '“': '”' }
const QUOTE_REACH = 400

/**
 * The words with every quoted part, its marks too, blanked to as many spaces. Where the next closing mark stands is
 * kept from one opening mark to the next: as a pattern (`「[^」]{0,400}」`), it was looked for anew from each of many
 * never closed, 400 characters every time (T-129).
 */
function blankQuoted(text: string): string {
  const closeAt: Record<string, number> = {}
  let blanked = ''
  let done = 0
  QUOTED.lastIndex = 0
  for (let m = QUOTED.exec(text); m; m = QUOTED.exec(text)) {
    let end = m.index + m[0].length
    const closing = CLOSING[m[0]]
    if (closing) {
      let at = closeAt[closing] ?? -1
      if (at < end) {
        at = text.indexOf(closing, end)
        if (at < 0) at = Infinity
        closeAt[closing] = at
      }
      if (at - end > QUOTE_REACH) continue
      end = at + 1
    }
    blanked += text.slice(done, m.index) + ' '.repeat(end - m.index)
    done = QUOTED.lastIndex = end
  }

  return blanked + text.slice(done)
}

function deliveryKind(verb: string): DeliveryKind {
  if (/^(commit|committed|提交)$/i.test(verb)) return 'commit'
  if (/^(push|pushed|推送|推上)$/i.test(verb)) return 'push'

  return 'release'
}

function verbsIn(segment: string): DeliveryKind[] {
  return [...segment.matchAll(new RegExp(VERB, 'gi'))].map(m => deliveryKind(m[0]))
}

/**
 * What the words say is not delivered yet, read sentence by sentence: what a kind was last said to be
 * (not done, or done later on) decides it. A sentence about a rule or an example, quoted words and a
 * double negative (沒有任何未提交的修改) say nothing about the work.
 */
export function undeliveredOf(text: string): { kinds: DeliveryKind[]; sha: string | null } | null {
  const last = new Map<DeliveryKind, boolean>()
  // Rules, examples, quotes, someone else's work and what a clause disowns are gone (reportedText) before
  // anything is read: of what is left, a kind's last word stands.
  const plain = reportedText(text.replace(NOTHING_LEFT, ''))
  // Sentences with what ends them: a question mark makes the sentence a question to the person.
  const pieces = plain.split(/([。！？!?；;\n]+|\.\s+)/)
  for (let p = 0; p < pieces.length; p += 2) {
    const whole = pieces[p]!
    const isQuestion = /[?？]/.test(pieces[p + 1] ?? '')
    // A wait anywhere in the sentence (沒有 push，等 PM 確認), or work still sitting here (只在本機，沒有 push), keeps
    // its bare negations: the work is still to come.
    const isWaiting = WAITING_TONE.test(whole) || STILL_LOCAL.test(whole)
    for (const sentence of whole.split(/[，,]+/)) {
      if (!sentence.trim()) continue
      const said: { at: number; kind: DeliveryKind; isLeft: boolean }[] = []
      for (const m of sentence.matchAll(NOT_DONE)) {
        // 版本 2.4.2 的未提交修改: undone, but someone else's, unless the owner named is this session.
        const before = sentence.slice(Math.max(0, (m.index ?? 0) - 200), m.index ?? 0)
        const owner = /([^\s，,。]+(?:\s+[^\s，,。]+)?)\s*的\s*$/.exec(before)?.[1]
        if (owner && !OWN.test(owner)) continue
        // 沒有另開 commit, 沒有新增 commit, 沒有用 force push: how it was done, not that it was not.
        const negation = m[1] ?? m[3] ?? ''
        const verbs = m[2] ?? m[4] ?? ''
        if (MANNER.test(m[0].slice(negation.length, m[0].length - verbs.length))) continue
        // 沒有打標籤也沒有部署: not done this time, not said to be left (YET). Unless the sentence waits on something.
        const isYet = YET.test(negation) || /^\s*yet\b/i.test(sentence.slice((m.index ?? 0) + m[0].length))
        if (!isYet && !isWaiting) continue
        for (const kind of verbsIn(m[2] ?? m[4] ?? '')) said.push({ at: m.index ?? 0, kind, isLeft: true })
      }
      for (const m of sentence.matchAll(DONE)) for (const kind of verbsIn(m[1] ?? m[2] ?? m[3] ?? '')) said.push({ at: m.index ?? 0, kind, isLeft: false })
      for (const m of sentence.matchAll(COMMITTED)) said.push({ at: m.index ?? 0, kind: 'commit', isLeft: false })
      for (const m of sentence.matchAll(BEFORE_IT)) {
        const named = m[1] ?? ''
        for (const kind of /^推$/.test(named) ? (['push'] as const) : verbsIn(named)) said.push({ at: m.index ?? 0, kind, isLeft: true })
      }
      for (const m of sentence.matchAll(NO_NEED)) {
        const named = m[1] ?? m[2] ?? ''
        const kinds = /版號|升版|標籤|tag/i.test(named) ? (['release'] as const) : verbsIn(named)
        for (const kind of kinds) said.push({ at: m.index ?? 0, kind, isLeft: false })
      }
      for (const m of sentence.matchAll(AWAITING_GO)) said.push({ at: m.index ?? 0, kind: 'release', isLeft: true })
      // Its own delivery said as what comes next: not an offer to the person, not a question to them, not a "won't".
      if (!OFFER.test(sentence) && !YOURS.test(sentence) && !isQuestion) {
        for (const m of sentence.matchAll(FUTURE)) {
          // The marker's own words (通過後) aside: a negation or a past in what follows it.
          if (AFTER_THE_FACT.test(m[0].replace(FUTURE_MARKER, '')) && !STILL_AHEAD.test(whole)) continue
          if (NOT_FUTURE.test(m[0].replace(/^(?:之後|稍後|待會兒?|晚點|接下來|下一步|再來|明天|今晚|下午|下週|隨後|然後|預計|打算|準備|將|(?:確認|通過|審核|審查|放行|review|合併|完成|跑完|結束)後)/i, ''))) continue
          // A verb that goes on into a consequence or a noun (commit 再 push 就會更新, 部署時, 部署的): not a step to take.
          if (NOUN_AFTER.test(sentence.slice((m.index ?? 0) + m[0].length))) continue
          const named = m[1] ?? m[2] ?? ''
          const kinds = /^推$/.test(named) ? (['push'] as const) : verbsIn(named)
          for (const kind of kinds) said.push({ at: m.index ?? 0, kind, isLeft: true })
        }
      }
      for (const one of said.sort((a, b) => a.at - b.at)) last.set(one.kind, one.isLeft)
    }
  }
  const kinds = (['commit', 'push', 'release'] as const).filter(kind => last.get(kind))

  return kinds.length ? { kinds, sha: commitOf(text) } : null
}

/**
 * What a delivery line says (declaredOf): `none` (needs no release), `done` (released: live), `pending` (still to
 * release), `finished` (the work is done, and nothing said of a push or a release), `in_progress` or `stuck`.
 */
export type Declared = 'none' | 'done' | 'pending' | 'finished' | 'in_progress' | 'stuck'

/**
 * A delivery line: at the start of its line, or behind a list mark, a number or heading marks, set off in bold or not.
 * Not behind `>`, a quote mark or a code mark: that line is quoted.
 */
const DECLARED = /^(?: ?(?:#{1,6}(?= )|\d{1,2}[.)、]|[-*_•+]))* ?(?:交付(?:狀態)?|Delivery(?: status)?)(?:\*\*|__)? ?[:：](.*)$/i
/** A code block's first or last line, on a list's line or not. */
const FENCE = /^\s*(?:(?:[-*+•]|\d{1,2}[.)、])\s+)*(`{3,}|~{3,})([^`]*)$/

/** Where the work stands, and what its delivery comes to, in the words the taught lines use; each with its note in brackets. */
const NOTE = String.raw`(?:\s*[（(][^（()）\n]*[）)])?`
const STAND = String.raw`(?:完成|進行中|卡住|done|in progress|stuck)${NOTE}`
const TAUGHT = String.raw`(?:完成|進行中|卡住|不需要部署|已部署|待部署|done|in progress|stuck|not needed|deployed|pending)${NOTE}`
/**
 * A line about the format, not a state (T-106): the states to pick from (完成／進行中／卡住; done, in progress, or
 * stuck; done | stuck), or what one of them means (完成 表示…, done means …). Not two things said in one line
 * (已部署 2.4.1；2.4.2 待部署).
 */
const FORMAT = new RegExp(
  String.raw`^(?:${STAND}\s*[/／|｜]\s*${STAND}|${TAUGHT}(?:\s*[/／|｜]\s*${TAUGHT}){2}|${TAUGHT}(?:\s*[、,，]\s*${TAUGHT}){2,}\s*(?:$|[，,。.；;：:）)\]>])|${TAUGHT}(?:\s*[/／|｜、,，]\s*${TAUGHT})*\s*[,，]?\s*(?:或|or\b)\s*${TAUGHT}|${TAUGHT}\s*(?:表示|代表|是指|指的是|的意思|means?\b|stands for\b))`,
  'i',
)
/** A note left as the taught lines give it, its place not filled in: 版本或位置, what it waits on, 等…. */
const UNFILLED = String.raw`\s*(?:(?:版本或位置|等什麼|version or where|what it waits on|(?:(?:等|waiting on)\s*)?(?:…|\.\.\.))\s*)?`
const TEMPLATE = new RegExp(String.raw`[（(]${UNFILLED}[）)]`, 'i')
/** One item's state among several on a line: 完成（T-12）, T-13 進行中, 已部署 2.4.1. */
const NAMED = String.raw`(?:T-\d+|#\d+|v?\d+(?:\.\d+)+)`
const HAS_NAME = new RegExp(NAMED, 'i')
const ITEM_STATE = new RegExp(
  String.raw`^\s*(?:(${NAMED})\s*)?((?:尚未|還沒|部分|未)?完成|進行中|卡住|暫停|不需要部署|已部署|待部署|done|in progress|stuck|blocked|paused|not needed|deployed|pending)\s*(?:(?:(${NAMED})|[（(]([^（()）]*)[）)])\s*)?$`,
  'i',
)

/**
 * What may follow a state word for it to be the state, not a word in a sentence about the product (進行中的訂單加上標籤,
 * in progress orders now show a badge): the end, a mark, or a word that goes on about the state.
 */
const ENDS_ZH = String.raw`(?=$|[^\p{L}]|T-\d|了|等|還|剩|因|缺|沒|無|在|於|到|但|待|需)`
const ENDS_EN = String.raw`(?=\s*(?:$|[^\p{L}\s])|\s+(?:v\d|T-\d|(?:on|in|at|to|as|by|for|with|until|till|waiting|pending|but|because|since|due|while|after|and|now|again|already|today|via)\b))`
const STUCK = new RegExp(String.raw`^(?:目前|仍|還)?(?:卡住|受阻)${ENDS_ZH}|^(?:still\s+)?(?:stuck|blocked)${ENDS_EN}`, 'iu')
const IN_PROGRESS = new RegExp(
  [
    String.raw`^(?:目前|仍然?|還|正|部分)?在?(?:進行中|(?:已經?)?暫停)${ENDS_ZH}`,
    String.raw`^(?:目前)?(?:尚未|還沒有?|還未|仍未|並未|未|沒有?)(?:全部|完全)?\s*(?:完成|做完)(?!的)`,
    String.raw`^(?:只|僅)?(?:一部分|大部分|部分)已?完成(?!的)`,
    String.raw`^已?經?完成了?\s*(?:一半|大半|一部分|部分)`,
    String.raw`^(?:still\s+|currently\s+)?(?:in[ -]progress|paused|on hold|unfinished|incomplete)${ENDS_EN}`,
    String.raw`^not\s+(?:yet\s+|fully\s+|all\s+)?(?:done|finished|completed?)\b`,
    String.raw`^(?:partly|partially|mostly|almost|nearly|half)[ -](?:done|finished|completed?)${ENDS_EN}`,
  ].join('|'),
  'iu',
)
/** A share of the work: 完成 80%, done (2 of 3), 80% done. Not n/m, which may be a date: 完成（1/5）. */
const SHARE = /^(?:已?經?完成度?|done)[\s:：（(]*(\d+)\s*(?:[%％]|of\b\s*(\d+))|^(\d+)\s*[%％]\s*(?:done|completed?|完成)/i
const DONE_WORK = new RegExp(String.raw`^已?經?(?:全部|都)?完成(?![的後時度率])|^(?:all\s+)?done${ENDS_EN}`, 'iu')

/**
 * A release made: the line opens with the taught form, said to be made well or formally and checked or not (T-112:
 * 已成功部署, 已部署並驗證, deployed and verified), and goes on with an end, a mark, a version or a place, not with what
 * the product calls so.
 */
const RELEASED = /^已經?(?:成功|正式|順利)?(?:部署|發布|發佈|上線)(?:成功)?(?:並已?(?:完成|通過)?(?:驗證|測試|確認|檢查)(?:完成|通過|過)?)?(?=$|[^\p{L}]|v\d|了|完成|到|至|於|在|正式|測試)|^(?:successfully )?(?:deployed|released|shipped|live)(?: successfully| and (?:verified|tested|checked|confirmed))?(?=$| ?[^\p{L} ]| (?:v\d|(?:as|to|in|on|at)\b))/iu
/** What may stand before a state: an emoji, a bracket, an item's code (🔴 stuck, （卡住）, T-12 卡住). Not a struck-out word. */
const BEFORE_STATE = /^(?:(?:T-|#)\d+|[^\p{L}\p{N}~])+/iu

/** Of several states given together, each for an item of its own, the least finished; undefined when none is open. */
function leastFinished<T>(all: T[], stateOf: (one: T) => Declared | null): T | undefined {
  for (const state of ['stuck', 'in_progress', 'pending']) {
    const open = all.find(one => stateOf(one) === state)
    if (open !== undefined) return open
  }

  return undefined
}

/** The states a line gives for several items (完成（T-12）／進行中（T-13）); none for one state, or for the format's own list. */
function itemStates(value: string): Declared[] {
  const items = (value.match(/(?:[（(][^（()）]*[）)]|[^／/｜|、,，；;（(])+/g) ?? []).flatMap(part => {
    const m = ITEM_STATE.exec(part)

    return m ? [{ state: stateIn(m[2]!), isNamed: !!(m[1] || m[3]) || HAS_NAME.test(m[4] ?? ''), isNoted: m[4] !== undefined && !TEMPLATE.test(`(${m[4]})`) }] : []
  })
  const kinds = new Set(items.map(one => one.state)).size
  // Every state there is to pick from, each with a word on what it means, is the format still, unless it names items.
  const isFilled = items.some(one => one.isNamed) || (kinds < 3 && items.some(one => one.isNoted))

  return kinds > 1 && isFilled ? items.flatMap(one => one.state ?? []) : []
}

function declaredIn(raw: string): Declared | null {
  // The state may be set off: `進行中`, 「進行中」, **進行中**.
  const value = flat(raw.replace(/[`*「」『』"“”]|__/g, ''))
  const items = itemStates(value)
  const open = leastFinished(items, one => one)
  if (open) return open
  const state = value.replace(BEFORE_STATE, '')

  return items.length === 0 && FORMAT.test(state) ? null : stateIn(state)
}

/** The one state these words give. Unclear between finished and not, they give none, or the unfinished one. */
function stateIn(value: string): Declared | null {
  if (STUCK.test(value)) return 'stuck'
  const share = SHARE.exec(value)
  if (IN_PROGRESS.test(value) || (share && Number(share[1] ?? share[3]) < Number(share[2] ?? 100))) return 'in_progress'
  if (/待(?:部署|發布|發佈|上線)(?!的)|還要(?:部署|發布|上線)|尚未(?:部署|發布|上線)|^(?:待|等)|\bpending\b|\bwaiting\b|\bnot yet\b/i.test(value)) return 'pending'
  if (/^(?:不需要?|不必|不用|無需|無須|毋需|免)|^(?:none|not needed|no (?:deploy|release)|n\/a)\b/i.test(value)) return 'none'
  // 完成 and done speak of the work alone (T-106), whatever release they name: git, CI and the words say what is left.
  if (DONE_WORK.test(value)) return 'finished'

  return RELEASED.test(value) ? 'done' : null
}

/** The delivery line that stands in these words: its state, its text on one line, and where it is. */
type DeliveryLine = { state: Declared; text: string; start: number; end: number }

/** This much of a delivery line is read, and kept (keepAnswer). */
const LINE_READ = 400

/** Which rows are in a code block. One never closed is none: it would hide all that follows. */
function codeRows(rows: string[]): Set<number> {
  const code = new Set<number>()
  let open: { at: number; mark: string } | null = null
  for (const [i, row] of rows.entries()) {
    const m = FENCE.exec(row)
    if (!m) continue
    if (!open) open = { at: i, mark: m[1]! }
    else if (m[1]!.startsWith(open.mark) && !m[2]!.trim()) {
      for (let k = open.at; k <= i; k++) code.add(k)
      open = null
    }
  }

  return code
}

/**
 * The last delivery line stands. Of lines one right under the other, one for each of several items, the least finished
 * does; with a place in one not filled in (版本或位置) they are the taught lines quoted, and say nothing.
 */
function deliveryLine(text: string): DeliveryLine | null {
  const standing = (run: DeliveryLine[]) => {
    if (new Set(run.map(one => one.state)).size > 1 && run.some(one => TEMPLATE.test(one.text))) return undefined

    return leastFinished(run, one => one.state) ?? run.at(-1)
  }
  // No label, no such line: most answers, and the rows of a long one need not each be read (T-129).
  if (!LABEL.test(text)) return null
  const rows = text.split('\n')
  const code = codeRows(rows)
  let last: DeliveryLine | null = null
  let run: DeliveryLine[] = []
  let next = 0
  for (let i = 0, start = 0; i < rows.length; start += rows[i]!.length + 1, i++) {
    if (!LABEL.test(rows[i]!)) continue
    let line = code.has(i) ? '' : clip(rows[i]!, LINE_READ)
    let value = DECLARED.exec(line)?.[1]
    if (value === undefined) continue
    let end = i
    // The state on the next line, under a heading say.
    if (!value.replace(/[*_]/g, '').trim()) {
      do end++
      while (end < rows.length && !rows[end]!.trim())
      if (end === rows.length || code.has(end) || /^\s*[->+•#]/.test(rows[end]!)) continue
      value = clip(rows[end]!, LINE_READ - line.length - 1)
      line = `${line} ${value}`
    }
    const state = declaredIn(value)
    if (state === null) continue
    if (i !== next) {
      last = standing(run) ?? last
      run = []
    }
    next = end + 1
    run.push({ state, text: line, start, end: start + rows.slice(i, end + 1).join('\n').length })
  }

  return standing(run) ?? last
}

/**
 * The delivery a session declares, one line in a form the sessions of a project with a PM are taught: role.delivery's
 * (交付：不需要部署, 交付：已部署 2.4.1, 交付：待部署（等 PM 放行）; Delivery: not needed, deployed, pending (waiting on …)),
 * or the CLAUDE.md section's and the skill's (交付狀態：完成, 進行中, 卡住; Delivery: done, in progress, stuck). Null with
 * no such line, or one that says none of these. The last line stands (deliveryLine); one that is quoted, in a code
 * block, or explains the format says nothing.
 */
export function declaredOf(text: string): Declared | null {
  return deliveryLine(text)?.state ?? null
}

/** A web address, with the ? before its query (?id=1). Any other ? after it may be a question's own. */
const ADDRESS = /https?:\/\/[!->@-~]*(?:\?(?=[\w.~%[\]-]+=))?/gi
/** A question: a question mark of any form, or 嗎 or 呢 with no Chinese word going on after it. */
const QUESTION = /[?？﹖⁇⁈⁉❓❔]|[嗎吗呢](?!\p{Script=Han})/u
/** A delivery label, wherever it stands, with a colon after it on its line, whatever is between them. */
const LABEL = /交付|delivery/i
/** What may stand before a done word: an item's code, and marks that say done. Any other (an unticked box) may say it is not. */
const BEFORE_DONE = /^(?:(?:T-|#)\d+|\[x\]|[\s:：✅✔☑🟢🎉🚀\u{FE0F}])+/iu
/** What may follow a done word for the line to say that and nothing more. */
const NOTHING_MORE = /^了?[。.!！]?$/
/** One version number (2.4.1, v2.4.1, 2.4.1-rc.1). No other suffix: it may be a commit or a place. */
const VERSION = String.raw`v?\d+(?:\.\d+)+(?:-(?:alpha|beta|rc|pre)(?:[.-]?\d+)*)?`
/** What may follow a released word: the same, or one version alone, in brackets or not, as the taught line gives it. */
const VERSION_ALONE = new RegExp(String.raw`^了? ?(?:${VERSION}|\(${VERSION}\)|（${VERSION}）)[。.!！]?$`, 'i')

/**
 * Whether a whole answer closes on a plain delivery line that says finished or released (T-118): nothing on the line
 * after the word but one version behind a released one (a place is a note, as is what it still waits on), nothing after
 * the line, no other delivery label with a colon but on such a line, and no question anywhere. The rules are blunt: held
 * too long costs a word from the user, freed too soon hides work. Judged by how the answer is built, not by what its
 * prose says: a plain done line that closes it outweighs free words above it such as "the load test is at
 * 40%", an accepted limit, as no list of words would catch them all.
 */
function isClosedDone(text: string): boolean {
  // Without a label it has no such line (T-129).
  if (!LABEL.test(text) || QUESTION.test(text.replace(ADDRESS, ' '))) return false
  const rows = text.trimEnd().split(/\r?\n/)
  const code = codeRows(rows)
  let isClosing = false
  for (let i = 0; i < rows.length; i++) {
    const row = flat(rows[i]!)
    let value = code.has(i) ? undefined : DECLARED.exec(row)?.[1]
    if (value === undefined) {
      const label = LABEL.exec(row)
      if (label && /[:：﹕︰]/.test(row.slice(label.index))) return false
      if (row) isClosing = false
      continue
    }
    // The state on the next line, as deliveryLine reads it.
    if (!value.replace(/[*_]/g, '').trim()) {
      do i++
      while (i < rows.length && !rows[i]!.trim())
      value = rows[i] ?? ''
    }
    const state = flat(value.replace(/[`*「」『』"“”]|__/g, '')).replace(BEFORE_DONE, '')
    const released = RELEASED.exec(state)?.[0]
    const word = released ?? DONE_WORK.exec(state)?.[0]
    if (word === undefined) return false
    const more = state.slice(word.length)
    if (!NOTHING_MORE.test(more) && !(released !== undefined && VERSION_ALONE.test(more))) return false
    isClosing = true
  }

  return isClosing
}

/**
 * An answer is kept up to this many characters, wherever it is kept: what it says is left (a commit, a push, CI, a
 * release) often stands at its end (T-112), and a delivery line must not hide it (T-106). Kept for the checks to read:
 * what shows an answer clips it.
 */
export const ANSWER_KEPT = 8000

/** `text` cut to `max` characters in the middle: its start is kept, and a quarter of `max` from its end. */
function cutMiddle(text: string, max: number): string {
  if (text.length <= max) return text
  const end = max >> 2

  return `${text.slice(0, max - end - 2)}…\n${text.slice(-end)}`
}

/**
 * `cutMiddle(flat(text), max)`, without putting all of a very long text on one line first (T-129): the start of a text
 * on one line is the start of the whole on one line, and so is its end, so where those two hold enough they do.
 */
function flatCut(text: string, max: number): string {
  if (text.length > 4 * max) {
    const start = flat(text.slice(0, 2 * max))
    const end = flat(text.slice(-2 * max))
    if (start.length > max && end.length > max) return cutMiddle(start + end, max)
  }

  return cutMiddle(flat(text), max)
}

/**
 * A session's last answer as it is kept: on one line and cut to `max`, in the middle. One with a delivery line (T-106)
 * keeps that on a line of its own, where it is read again, and is cut to ANSWER_KEPT: its start, what stands right
 * before the line, the line, and the end of what follows (a question) are kept.
 */
export function keepAnswer(text: string, max: number): string {
  // A question of it that a card can show stays readable as one, behind the rest (T-256).
  return withQuestion(keepWords(text, max), parseQuestion(text))
}

function keepWords(text: string, max: number): string {
  // What the whole answer does not declare, a part of it on one line must not seem to.
  const quiet = (part: string) => (declaredOf(part) ? `… ${part}` : part)
  const line = deliveryLine(text)
  if (!line) return quiet(flatCut(text, max))
  let before = flat(text.slice(0, line.start))
  let after = flat(text.slice(line.end))
  const room = ANSWER_KEPT - line.text.length
  if (before.length + after.length > room) {
    const half = Math.floor(room / 2)
    const forAfter = Math.max(half, room - before.length)
    if (after.length > forAfter) after = `…${after.slice(-forAfter)}`
    const forBefore = room - after.length
    // From the start of a sentence or a word, where one is near.
    if (before.length > forBefore) before = `${before.slice(0, forBefore >> 1)}…\n${before.slice(-(forBefore >> 1)).replace(/^[^\s。.!?！？；;]{0,40}[\s。.!?！？；;]\s*/, '')}`
  }

  // Blank lines around it: another delivery line there is not one of a list with it.
  return [before, line.text, quiet(after)].filter(Boolean).join('\n\n')
}

/** The question a session puts to the person in the form a card can show, answered or not: its report's, else its last answer's (T-256). */
export function askedOf(track: Track | undefined): Kept | null {
  return (track?.report?.status === 'waiting_user' && keptQuestion(track.report.summary)) || keptQuestion(track?.lastAnswer)
}

/** The words of that question while nobody answered it, or null. */
export function openQuestionOf(track: Track | undefined): string | null {
  const asked = askedOf(track)

  return asked && !asked.answered ? asked.question.text : null
}

/**
 * The PM's last answer as it is kept (T-256): with the question this turn asks, else with the one still open before it. Most
 * turns are not the person's (an agent's end, a schedule), and none of those answers what the person was asked.
 */
export function answerKept(was: Track, answer: string): string {
  const kept = keepAnswer(answer, ANSWER_KEPT)
  const before = askedOf(was)

  return before && !before.answered && !keptQuestion(kept) ? withQuestion(kept, before.question) : kept
}

/** A record once the PM said that `asked`, the question that stood then, was answered. One asked since is not over. */
export function withoutAsked(track: Track, asked: string): Track {
  const now = askedOf(track)
  if (!now || questionText(now.question) !== asked) return track

  return { ...track, lastAnswer: withoutQuestion(track.lastAnswer), ...(track.report ? { report: { ...track.report, summary: withoutQuestion(track.report.summary) } } : {}) }
}

// ── The PM's question in words of its own (T-308) ──

/** This much of such a question, or of one of its buttons, is kept. */
const ASKED_MAX = 300
const ASKED_LABEL_MAX = 120

/** One line of plain words: no character the app would refuse a whole board for, or that shows as nothing. */
function plainLine(text: unknown, max: number): string {
  return typeof text === 'string' ? clip(text.replace(/\u001b\[[\d;]*[a-z]/gi, '').replace(/\s+/g, ' ').replace(/[\p{Cc}\p{Cf}]/gu, '').trim(), max) : ''
}

/** What a question with buttons asks (wrap_up's `ask` and `actions`); null where it asks nothing. */
export function askedWith(text: unknown, actions: unknown, at: number): Asked | null {
  const asks = plainLine(text, ASKED_MAX)
  if (!asks) return null
  const options = (Array.isArray(actions) ? actions : []).flatMap((one: { label?: unknown; message?: unknown } | null) => {
    const [label, message] = [plainLine(one?.label, ASKED_LABEL_MAX), plainLine(one?.message, ASKED_MAX)]

    return label ? [{ label, ...(message && message !== label ? { message } : {}) }] : []
  })

  return { text: asks, options: options.filter((one, i) => options.findIndex(other => other.label === one.label) === i), at }
}

/** What the app's own question window asks while it is open. Its options are in the window, which alone takes the answer. */
export function askedInWindow(questions: unknown, at: number): Asked | null {
  const asks = (Array.isArray(questions) ? questions : []).map((one: { question?: unknown } | null) => plainLine(one?.question, ASKED_MAX)).filter(Boolean)

  return asks.length ? { text: asks.join('\n'), options: [], at, isInWindow: true } : null
}

const LIST_LINE = /^\s*(?:[-*+•]|\d{1,2}[.)、]|[A-Za-z][.)、:：])\s*\S/
/** Whether anything is left to ask: a polite end, not a question that waits. The whole sentence must be one of these. */
const POLITE = [
  /^(?:請問|那麼?|你|您|對此)*(?:還有|有)(?:沒有)?(?:什麼|甚麼|任何|其他|別的|哪裡|哪些)*(?:事情?|地方|問題|疑問)?(?:是)?(?:還)?(?:需要|要|想)?(?:請?我|你|您)?(?:再|一起)?(?:幫忙|幫你|幫您|協助|處理|做|調整|修改|補充|問|知道|了解)?的?(?:事情?|地方|問題|疑問)?[嗎呢]?$/,
  /^(?:還|是否)?需要我?(?:再)?(?:做|幫忙|協助|調整|處理)?些?(?:什麼|甚麼|其他|別的)*(?:事情?|地方)?[嗎呢]?$/,
  /^(?:and |so )?(?:(?:is|are) there |do you (?:have |need |want )?)?anything else\b.*$/i,
  /^(?:and |so )?(?:(?:is|are) there |do you have )?any (?:(?:other|further|more) )?(?:questions|thoughts|concerns|comments|feedback)$/i,
]
/** What someone else asked, told of. The writer's own 「我想問：」 is none. */
const TOLD_OF = /(?:(?<![我想要請先])(?:問|問道|說|表示|寫道?)|\b(?:asked|asks|said|says|wrote|writes))\s*[:：]\s*[^:：]*$/i
/** 「請回 A 或 B」, "reply A or B": asked without a question mark, with a choice in it. */
const TELL_ZH = /^(?:\S{0,8}[，,]\s*)?(?:再|就|也)?(?:麻煩|請)(?:你|您)?(?:先|直接|再)?(?:回覆?|回答|選擇?|挑|告訴我|決定)(?=.*(?:或|還是|哪|是否|要不要|[A-Za-z\d]\s*[、/／]\s*[A-Za-z\d]))/
const TELL_EN = /^(?:so |then |please |just )*(?:reply|answer|choose|pick|tell me|let me know|say)\b(?=.*(?:\b(?:or|which|whether)\b|\b[A-Z\d]\s*\/\s*[A-Z\d]\b))/i

/**
 * What an answer's end asks the person, in its own words, or null (T-308): its last sentences that end on a question
 * mark, or that ask for a choice; a list of the choices may stand under them. No words are asked of the PM for it. What
 * is quoted, in a code block, told of someone else or a polite end asks nothing.
 */
export function plainAsk(answer: string): string | null {
  let fence = ''
  const lines = answer.split(/\r?\n/).flatMap(line => {
    const mark = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1]
    if (fence) {
      if (mark?.startsWith(fence)) fence = ''

      return ['>']
    }
    if (mark) fence = mark

    return mark ? ['>'] : line.trim() ? [line] : []
  })
  while (lines.length > 1 && LIST_LINE.test(lines.at(-1)!) && !/[?？]\W*$/.test(lines.at(-1)!)) lines.pop()
  const line = plainLine((lines.at(-1) ?? '').slice(-4 * ASKED_MAX), 4 * ASKED_MAX)
    .replace(/^(?:#{1,6}\s+|[-*+•]\s+|\d{1,2}[.)、]\s*)/, '')
    .replace(/\*\*|__|`/g, '')
    .replace(/(?<=\S)\s*[(（][^()（）]*[)）]\s*$/, '')
    .trim()
  if (!line || line.startsWith('>')) return null
  const sentences = line.split(/(?<=[。！？!?][」』”"’')）]*)(?![」』”"’')）?？!！])|(?<=\.)\s+/).map(one => one.trim()).filter(Boolean)
  let from = sentences.length
  while (from > 0 && /[?？]$/.test(sentences[from - 1]!)) from -= 1
  const asks = sentences.slice(from).filter(one => !POLITE.some(polite => polite.test(one.replace(/[?？!！\s]+$/, ''))))
  if (asks.length) return TOLD_OF.test(asks[0]!) ? null : clip(asks.join(' '), ASKED_MAX)
  const last = sentences.at(-1) ?? ''

  return from === sentences.length && (TELL_ZH.test(last) || TELL_EN.test(last)) ? clip(last.replace(/[。.!！]+$/, ''), ASKED_MAX) : null
}

/** Whether two questions are the same one, said again in a few other words: most of the shorter one's letters stand in the other, in pairs, and no number differs. */
function isSameAsk(a: string, b: string): boolean {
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

/** The PM's question in words of its own, as its record has it; one of an older version by the words it kept. */
export function plainAskedOf(track: Track | undefined): Asked | null {
  if (!track) return null
  if (track.asked !== undefined) return typeof track.asked?.text === 'string' && Array.isArray(track.asked.options) ? track.asked : null
  if (askedOf(track)) return null
  const text = plainLine(track.ask, ASKED_MAX) || plainAsk(track.lastAnswer) || (track.report?.status === 'waiting_user' ? plainLine(track.report.summary, ASKED_MAX) : '')

  return text ? { text, options: [], at: track.turnAt } : null
}

/** What stands once the PM asks `now`: the same question again keeps the buttons it had. */
function askedOver(was: Asked | null, now: Asked): Asked {
  return was && !was.isInWindow && !now.options.length && was.options.length > 0 && isSameAsk(was.text, now.text) ? was : now
}

/** The PM's record as wrap_up asks: at once, before the turn's end. Where its card asks the same, the card stays: it says what follows. */
export function withWrapUp(was: Track, now: Asked | null): Pick<Track, 'asked'> {
  const card = openQuestionOf(was)
  if (!now || (card !== null && isSameAsk(card, now.text))) return { asked: plainAskedOf(was) }

  return { asked: askedOver(plainAskedOf(was), now) }
}

/**
 * What is open of the PM's as a turn of its ends with `answer` (T-308): the question this turn asks, for a card
 * (answerKept) or in words of its own, by wrap_up, its last words or its report; else the one still open before it. One
 * question at a time: what it asks now takes the place of what it asked before, the same asked twice stands once.
 */
export function askedAfter(was: Track, answer: string, now: number): Pick<Track, 'lastAnswer' | 'asked'> {
  const isOfTurn = (at = 0) => at > was.turnAt
  const reported = was.report?.status === 'waiting_user' && isOfTurn(was.reportAt) ? was.report.summary : ''
  if (parseQuestion(answer) || keptQuestion(reported)) return { lastAnswer: answerKept(was, answer), asked: null }
  // A window does not outlive its turn.
  const before = plainAskedOf(was)
  const stood = before?.isInWindow ? null : before
  const text = plainAsk(answer) ?? (plainLine(reported, ASKED_MAX) || null)
  const fresh = stood && isOfTurn(stood.at) ? stood : text === null ? null : askedOver(stood, { text, options: [], at: now })
  const card = openQuestionOf(was)
  if (!fresh) return { lastAnswer: answerKept(was, answer), asked: stood }
  if (card !== null && isSameAsk(card, fresh.text)) return { lastAnswer: answerKept(was, answer), asked: null }

  return { lastAnswer: keepAnswer(answer, ANSWER_KEPT), asked: fresh }
}

/** What the PM asks the person now, whichever way it asked; null while it asks nothing. One question for every board. */
export function pmAsks(track: Track | undefined): string | null {
  const plain = plainAskedOf(track)

  return plain?.isInWindow ? plain.text : (openQuestionOf(track) ?? plain?.text ?? null)
}

/** Whether a last answer asks something: its question for a card while nobody answered it, or its words end on one. */
function isAnswerAsking(answer: string): boolean {
  const asked = keptQuestion(answer)

  return asked ? !asked.answered : /[?？]\s*$/.test(answer)
}

/** Whether these words declare the work unfinished: in progress, or stuck. */
function isDeclaredOpen(text: string): boolean {
  const declared = declaredOf(text)

  return declared === 'in_progress' || declared === 'stuck'
}

/**
 * What a session has left to deliver, facts first. Commit and push: git's answer for these words (PushCheck), when
 * there is one: a clean folder has nothing left to commit; the commit the words name, or a clean folder's HEAD, on a
 * remote branch has nothing left to push; the words' own commit (ownCommitOf) on none has its push left. A release (tag, deploy): the session's declaration, when it made one
 * that speaks of it (`finished` does not: the work is done, whatever is left to push or release still counts).
 * Otherwise the words (undeliveredOf), which count only work said to be left.
 */
export function leftOf(text: string, push: PushCheck | undefined): DeliveryKind[] {
  const declared = declaredOf(text)
  // The words' own commit, in this repository and on no remote branch: not pushed, whatever the words say.
  const isUnpushed = push?.words === text && push.isOwn === true && !push.isPushed
  // Released: live, so nothing the words leave is left. A report's `released` settles the push too, however its commit
  // was carried there (a cherry-pick or rebase git may not tie back to it); a delivery line never does (T-106).
  if (declared === 'done') return isUnpushed && !text.endsWith(REPORTED_RELEASE) ? ['push'] : []
  const kinds = new Set(undeliveredOf(text)?.kinds ?? [])
  if (declared === 'pending') kinds.add('release')
  else if (declared === 'none') kinds.delete('release')
  if (push?.words === text) {
    if (isUnpushed) kinds.add('push')
    if (push.isPushed) kinds.delete('push')
    if (push.isClean) kinds.delete('commit')
  }

  return (['commit', 'push', 'release'] as const).filter(kind => kinds.has(kind))
}

function isUndelivered(text: string, push: PushCheck | undefined): boolean {
  return leftOf(text, push).length > 0
}

/** Runs git with these arguments in the session's folder: its standard output, or null when it failed. */
export type Git = (args: string[]) => Promise<string | null>

/** More files than this, and a commit's content is not compared (an argument list has its limits): it reads as not pushed. */
const CONTENT_FILES = 200
/** How many of a remote branch's commits that touched those files are compared, newest first. */
const CONTENT_COMMITS = 20
/** How many local branches holding a commit, and of its descendants on each, are tried, newest first. */
const DESCENDANT_TIPS = 3
const DESCENDANTS = 5
/** How many remote branches the content checks try: the remote's default branch first, then the latest updated. */
const REMOTES_TRIED = 5
/** How many commits of the same title on a remote branch are compared. */
const SAME_TITLED = 3
/** The share of a commit's added lines a commit of the same title must add too, to be that change picked over. */
const SAME_LINES = 0.95

/** Each file's blob in `commit`, from `git ls-tree -r -z`; a file absent there is absent here. */
async function blobsOf(git: Git, commit: string, files: string[]): Promise<Map<string, string> | null> {
  const out = await git(['ls-tree', '-r', '-z', commit, '--', ...files])
  if (out === null) return null
  const blobs = new Map<string, string>()
  for (const entry of out.split('\0').filter(Boolean)) {
    const tab = entry.indexOf('\t')
    const [, , blob] = entry.slice(0, tab).split(' ')
    if (tab > 0 && blob) blobs.set(entry.slice(tab + 1), blob)
  }

  return blobs
}

function isSameContent(a: Map<string, string>, b: Map<string, string>, files: string[]): boolean {
  return files.every(f => a.get(f) === b.get(f))
}

/**
 * The remote branches worth comparing a commit with: the remote's default branch (origin/HEAD) first, then those
 * updated last. A repository may keep dozens of old ones; the commit itself is found on any (`branch -r --contains`).
 * Those for testing only (try/…) are none of them (T-267).
 */
async function remotesToTry(git: Git): Promise<string[]> {
  const main = (await git(['symbolic-ref', '-q', '--short', 'refs/remotes/origin/HEAD'])) ?? ''
  const refs = ((await git(['for-each-ref', '--sort=-committerdate', '--format=%(refname:short)', 'refs/remotes'])) ?? '').split('\n')
  const all = [main, ...refs].map(r => r.trim()).filter(r => r && !r.endsWith('/HEAD') && r.includes('/'))
  if (!all.length) return []
  const { isLeftOut } = await remoteRefs(git)

  return [...new Set(all)].filter(r => !isLeftOut(r)).slice(0, REMOTES_TRIED)
}

/** The lines a commit adds, by file, trimmed, blank ones left out (`git diff-tree -p`). */
async function addedLines(git: Git, commit: string): Promise<Map<string, string[]>> {
  const lines = new Map<string, string[]>()
  let file: string | null = null
  for (const line of ((await git(['-c', 'core.quotepath=off', 'diff-tree', '-p', '-r', '--no-color', '--no-commit-id', commit])) ?? '').split('\n')) {
    if (line.startsWith('+++ ')) file = line.startsWith('+++ b/') ? line.slice(6) : null
    else if (file && line.startsWith('+') && line.slice(1).trim()) lines.set(file, [...(lines.get(file) ?? []), line.slice(1).trim()])
  }

  return lines
}

/**
 * Whether `remote` holds the change `sha` made, though not `sha` itself, after `base` (their merge-base). Cheapest first:
 * - `git cherry`: a commit there with the same patch (patch-id), as a clean cherry-pick or rebase leaves it.
 * - A commit there with the same title that adds nearly all the lines `sha` adds (SAME_LINES): a cherry-pick whose
 *   conflicts were resolved on the way, the files having changed on the remote in between.
 * - The files `sha` changed hold exactly its content at the tip or at one of the commits since the base that touched
 *   them: the last of several commits squashed into one.
 */
async function isChangeOnRemote(git: Git, sha: string, remote: string, base: string): Promise<boolean> {
  if (((await git(['cherry', remote, sha, `${sha}^`])) ?? '').startsWith('-')) return true
  const title = await git(['log', '-1', '--format=%s', sha])
  if (title) {
    const titled = ((await git(['log', '--format=%H%x09%s', '--fixed-strings', `--grep=${title}`, `${base}..${remote}`])) ?? '')
      .split('\n')
      .filter(line => line.slice(line.indexOf('\t') + 1) === title)
      .map(line => line.slice(0, line.indexOf('\t')))
    if (titled.length) {
      const mine = [...(await addedLines(git, sha))].flatMap(([file, lines]) => lines.map(line => `${file}\0${line}`))
      for (const other of titled.slice(0, SAME_TITLED)) {
        const theirs = new Set([...(await addedLines(git, other))].flatMap(([file, lines]) => lines.map(line => `${file}\0${line}`)))
        if (mine.length && mine.filter(line => theirs.has(line)).length >= mine.length * SAME_LINES) return true
      }
    }
  }
  const files = ((await git(['-c', 'core.quotepath=off', 'diff', '--name-only', '-z', base, sha])) ?? '').split('\0').filter(Boolean)
  // Nothing of its own beyond the base the remote already holds.
  if (files.length === 0) return true
  if (files.length > CONTENT_FILES) return false
  const mine = await blobsOf(git, sha, files)
  if (!mine) return false
  const touched = ((await git(['log', '--format=%H', `-${CONTENT_COMMITS}`, `${base}..${remote}`, '--', ...files])) ?? '').split('\n').filter(Boolean)
  for (const commit of [remote, ...touched]) {
    const theirs = await blobsOf(git, commit, files)
    if (theirs && isSameContent(mine, theirs, files)) return true
  }

  return false
}

async function isContentOnRemote(git: Git, sha: string, remotes: string[]): Promise<boolean> {
  for (const remote of remotes) {
    const base = await git(['merge-base', sha, remote])
    if (base && (await isChangeOnRemote(git, sha, remote, base))) return true
  }

  return false
}

/**
 * Whether what `sha` changed has reached a remote branch: the commit itself is on one; or its change is, picked over or
 * squashed (isChangeOnRemote, on the branches remotesToTry names); or the content of one of its descendants on a local
 * branch is, newest first. The last covers an earlier commit of several squashed into one: its lines may have been
 * edited again by the later ones, so only the squash's last commit matches the pushed content.
 *
 * Anything else reads as not pushed, even when the remote holds the work in another form (only part of it, or edited
 * on top before any match): the safe way, since a work item wrongly kept undelivered shows and can be closed by hand,
 * while one wrongly delivered disappears from the board.
 */
export async function isPushedContent(git: Git, sha: string): Promise<boolean> {
  if (await isOnRemote(git, sha)) return true
  const remotes = await remotesToTry(git)
  if (remotes.length === 0) return false
  if (await isContentOnRemote(git, sha, remotes)) return true
  const tips = ((await git(['for-each-ref', '--contains', sha, '--format=%(objectname)', 'refs/heads'])) ?? '').split('\n').filter(Boolean)
  const tried = new Set<string>()
  for (const tip of tips.slice(0, DESCENDANT_TIPS)) {
    const after = ((await git(['rev-list', '--ancestry-path', `-${DESCENDANTS}`, `${sha}..${tip}`])) ?? '').split('\n').filter(Boolean)
    for (const later of after) {
      if (tried.has(later)) continue
      tried.add(later)
      if (await isContentOnRemote(git, later, remotes)) return true
    }
  }

  return false
}

/** What a session still has to deliver, as people read it. */
export function deliveryText(kinds: DeliveryKind[]): string {
  return kinds.map(k => t(`delivery.${k}`)).join(t('list.joiner'))
}

/**
 * The recap, when it says something is left: work not done, verified or tested (read like every report, quotes,
 * rules and someone else's work aside), or delivery left that the latest words still leave undone, as the
 * board reads it: gone once git shows the one push left done (the same check as *Not released*).
 */
export function caveatOf(track: Track | undefined, push?: PushCheck): string | null {
  const recap = track?.recap
  if (!recap) return null
  if (CAVEAT.test(reportedText(recap.replace(NOTHING_LEFT, '')))) return recap

  return leftOf(recap, push).length > 0 && isUndelivered(latestWords(track), push) ? recap : null
}

/**
 * Whether the background work a session left running does not hold it (T-114): it reported done after starting every
 * one of them, so the report speaks for the work with them running (a development server, say). Not one whose delivery,
 * CI or own words say that CI or a release is still to come: that is what it waits on.
 */
function isReportedDoneBeside(track: Track, background: readonly BackgroundTask[]): boolean {
  const { report, reportAt = 0 } = track
  if (report?.status !== 'done' || report.delivery === 'pending') return false
  const said = [withoutQuestion(report.summary), report.ci ? `CI ${report.ci}` : ''].filter(Boolean).join('\n')

  return background.every(task => task.at < reportAt) && !isCiPending(said) && !isDeclaredOpen(said) && declaredOf(said) !== 'pending'
}

/** The background work a session left running, in one line, as its card and the board say it; '' for none. */
export function backgroundText(track: Track | undefined, now: number): string {
  const running = backgroundOf(track, now)
  if (!running.length) return ''
  const tasks = running.map(task => t('board.backgroundTask', { label: clip(task.label, 80), ago: ago(task.at, now) })).join(t('list.steps'))

  return t('board.background', { n: running.length, tasks })
}

/**
 * What the CI the words left running comes to, as GitHub last answered for those same words:
 * `ci` while it runs or cannot be checked, `failed` once it failed, null when it passed or none is running.
 */
function ciStatus(text: string, ci: CiCheck | undefined): Status | null {
  if (!isCiPending(text)) return null
  const known = ci?.words === text ? ci.state : 'unknown'
  if (known === 'success') return null

  return known === 'failure' ? 'failed' : 'ci'
}

export function statusOf(
  one: Session,
  track: Track | undefined,
  word: LastWord | undefined,
  now: number,
  ci?: CiCheck,
  push?: PushCheck,
  settled?: number,
  isHandedOver = false,
  closed?: number,
): Status {
  if (one.isRunning) return 'running'
  // Its transcript is being read again (T-100): the status the boards last showed stands until it says.
  const held = heldStatusOf(one, word, now)
  if (held) return held
  // Stopped by a usage limit mid-turn: whatever its task list or words say, the turn did not end where it meant to.
  // Not once its work items have all left it (handed over, closed: isHandedOff).
  if (!isHandedOver && limitOf(one, track, word)) return 'limit'
  // Stopped by another error mid-turn (T-98): interrupted and unfinished, never ended, whatever its task list or report
  // says. Likewise not once its work items have all left it.
  if (!isHandedOver && errorEndOf(one, track, word)) return 'open'
  const minutes = (now - (Date.parse(one.lastActivityAt) || 0)) / 60000
  // The person closed its work (settledAt) after its last report or turn: what its words leave is theirs to judge, and
  // they judged it. Running, asking, CI and background work still show: they are what is happening, not a reading.
  const spokeAt = Math.max(track?.reportAt ?? 0, track?.turnAt ?? 0, Date.parse(word?.activity ?? '') || 0)
  // Every work item it was on was closed after it last spoke (closedAt, T-59): its question, its stop midway, its steps
  // left and its undelivered words were answered by that close. CI, background work and running still show. Strictly
  // after: a close in the very moment of its report (one that attached a commit) does not answer it.
  const isClosed = closed !== undefined && closed > spokeAt
  const isSettled = isClosed || (settled !== undefined && settled >= spokeAt)
  if (track) {
    // The session's own report says where it stands; facts (git, GitHub) still check what it reported below.
    const reported = isClosed ? undefined : track.report?.status
    if (reported === 'waiting_user' && !keptQuestion(track.report?.summary)?.answered) return 'asking'
    if (reported === 'in_progress' || reported === 'blocked') return backgroundOf(track, now).length > 0 ? 'waiting' : 'open'
    // The PM's own questions are kept with it (T-308): its last words alone do not say what is open.
    if (!isClosed && (track.asked !== undefined ? pmAsks(track) : track.ask || (!track.report && isAnswerAsking(track.lastAnswer)))) return 'asking'
    // Its delivery line says the work is in progress or stuck (T-106): unfinished, as a report that says so.
    if (!isSettled && isDeclaredOpen(latestWords(track))) return backgroundOf(track, now).length > 0 ? 'waiting' : 'open'
    // CI that has not finished is never done, however long ago the session stopped.
    const pending = ciStatus(latestWords(track), ci)
    if (pending) return pending
    // A session that ended its turn to wait on its own background work has not stopped midway,
    // whatever its task list still holds: while the work runs (its notification not yet in), however long that takes.
    // One that reported done after starting it does not wait on it: what is left is judged below (T-114).
    const background = backgroundOf(track, now)
    if (background.length > 0 && !isReportedDoneBeside(track, background)) return 'waiting'
    // Words alone say the same for a while: a session that never came back has stopped after all.
    // Only for a turn that left neither a report nor a wrap_up recap: one that did said where it stands, and the work it
    // waits on is tracked (its background commands and agents, above). Its words may well describe waiting (要等它完成
    // 才能結案) without doing any.
    if (!track.report && !track.recap && WAITING.test(reportedText(withoutQuestion(track.lastAnswer))) && minutes < WAITING_MINUTES) return 'waiting'
    if (openSteps(track).length > 0 && !isSettled) return 'open'
    // Not committed, pushed or released, however ticked its task list (wrap_up ticks every step).
    if (isUndelivered(latestWords(track), push) && !isSettled) return 'unreleased'
  } else {
    if (word?.isAsking && !isClosed) return 'asking'
    if (word && !isSettled && isDeclaredOpen(word.said)) return 'open'
    const pending = word ? ciStatus(word.said, ci) : null
    if (pending) return pending
    if (word?.isWaiting && minutes < WAITING_MINUTES) return 'waiting'
    if (word && isUndelivered(word.said, push) && !isSettled) return 'unreleased'
  }

  return minutes > STALE_DAYS * 24 * 60 ? 'stale' : 'done'
}

/**
 * What makes statusOf read a session as unfinished (`open`), for a refused close to name (T-112), in the order it
 * looks: an error that ended its turn, its report, its delivery line, else the steps left on its task list. Each is
 * the end of a `blocker.why.…` message.
 */
export function openWhy(one: Session, track: Track | undefined, word: LastWord | undefined): 'error' | 'inProgress' | 'blocked' | 'saysInProgress' | 'saysStuck' | 'open' {
  if (errorEndOf(one, track, word)) return 'error'
  if (track?.report?.status === 'in_progress') return 'inProgress'
  if (track?.report?.status === 'blocked') return 'blocked'
  const declared = declaredOf(ciWords(track, word))
  if (declared === 'in_progress') return 'saysInProgress'

  return declared === 'stuck' ? 'saysStuck' : 'open'
}

export function ago(iso: string | number, now: number): string {
  const at = typeof iso === 'number' ? iso : Date.parse(iso)
  if (!Number.isFinite(at) || at === 0) return t('time.unknown')
  const min = Math.max(0, Math.round((now - at) / 60000))
  if (min < 1) return t('time.now')
  if (min < 60) return t('time.minutes', { n: min })
  const hours = Math.round(min / 60)
  if (hours < 24) return t('time.hours', { n: hours })

  return t('time.days', { n: Math.round(hours / 24) })
}

/**
 * How much of each text the PM's tools return, in characters: every one goes into the PM's conversation, each call.
 * A quote beside a verdict, the latest prompt, a report or recap, the next step; a work item's text and note in a list.
 * One work item asked for by id shows its text and note whole.
 */
export const QUOTE = 120
export const PROMPT = 100
export const SAID = 160
export const NEXT = 80
export const ITEM_TEXT = 100
export const ITEM_NOTE = 60
/** The title of an item that nobody has yet, and of one told of a second time, in a summary (T-238). */
export const ITEM_SHORT = 40
/** How much of the start of an open item's note a summary gives, where no part of it is quoted. */
export const NOTE_START = 22

/** Words of a note that say the work waits on the person: 等使用者決定, "waiting for the user"; not 不用等使用者. */
const WAITS_ON_PERSON = /(?<!不|無|不用|不必|不需要|無需)(?:等|待|需要|[需須]由|請)\s*(?:使用者|用戶|您|你)|\b(?:wait(?:s|ing)?|blocked|pending|held)\s+(?:for|on)\s+(?:the\s+)?(?:user|person|you)\b|\bneeds?\s+(?:the\s+)?(?:user|person|you)\b/i

/**
 * What a summary says of an item's note: an open item's is never left out (T-238), for no list of words finds every
 * way to say that it waits. Where one of WAITS_ON_PERSON does, that part is quoted; else how the note starts.
 */
function briefNote(item: LedgerItem): string {
  // A damaged or hand-edited file may have no note field at all.
  const noted = item.note ?? ''
  if (item.status !== 'open' || !noted.trim()) return ''
  const at = noted.search(WAITS_ON_PERSON)
  if (at < 0) return t('board.itemNote', { note: clip(noted, NOTE_START) })
  const from = noted.length > ITEM_NOTE ? Math.max(0, at - 10) : 0

  return t('board.itemNote', { note: clip(`${from ? '…' : ''}${noted.slice(from)}`, ITEM_NOTE) })
}

/**
 * Whether nothing is known of an open item but that nobody has it, and perhaps a note that quotes nothing: a summary
 * names it by its code, short title and the start of that note.
 */
const isUntouched = (item: LedgerItem) => item.status === 'open' && !item.owner?.trim() && !item.qa && !WAITS_ON_PERSON.test(item.note ?? '')

/**
 * A work item as one line of the ledger: its text and note clipped, or whole for the one item asked for. `isBrief`:
 * without its criteria, and with its note as briefNote has it (T-238).
 */
export function ledgerRow(item: LedgerItem, isWhole = false, isBrief = false): string {
  const text = isWhole ? item.text : clip(item.text, isBrief && isUntouched(item) ? ITEM_SHORT : ITEM_TEXT)
  const note = isBrief ? briefNote(item) : item.note ? t('board.itemNote', { note: isWhole ? item.note : clip(item.note, ITEM_NOTE) }) : ''
  const shown = qaShown(item, false)
  const qa = shown ? t('board.itemQa', { qa: qaText(item, shown, isWhole) }) : ''
  const criteria = item.criteria && !isBrief ? t('board.itemCriteria', { criteria: isWhole ? item.criteria : clip(item.criteria, ITEM_NOTE) }) : ''

  return t('ledger.row', { code: itemCode(item.id), id: item.id, status: item.status, text, owner: item.owner ?? t('ledger.unassigned'), qa, criteria, note })
}

// ── QA (the core is qa.ts): what counts, on this desktop's board, as an owner that has delivered ──

/** An owner session's statuses that mean its work is handed over, so its QA is due. */
const DELIVERED: readonly Status[] = ['done', 'unreleased', 'ci']

/** The fields a ledger update named, as its one-line reply lists them (T-48): owner, qa, … in the input's own words. */
export function updatedFields(input: Record<string, unknown>): string {
  const names = ['text', 'owner', 'status', 'note', 'criteria'].filter(k => input[k] !== undefined)
  if (['qa', 'qa_by', 'qa_note'].some(k => input[k] !== undefined)) names.push('qa')

  return names.join(t('context.fieldJoiner')) || '-'
}

export function isDeliveredStatus(status: Status): boolean {
  return DELIVERED.includes(status)
}

export function isDeliveredAgent(state: AgentState): boolean {
  return state === 'done' || state === 'verify'
}

/**
 * Whether an agent has handed its work over: one to verify only once there is a commit to check (T-114), and no longer
 * once that is merged and changes nobody committed are all that is left, as its own row says (T-116).
 */
export function hasDelivered(one: AgentRecord): boolean {
  return isDeliveredAgent(one.state) && (one.state === 'done' || (!!one.commit && !isLeftUncommitted(one)))
}

/** The ledger's open items, or every item with `isIncludingDone`, a line each (`isBrief`: a shorter one, ledgerRow); and how many are left out. */
export function ledgerText(items: LedgerItem[], isIncludingDone = false, isBrief = false): string {
  if (items.length === 0) return t('ledger.empty')
  const shown = isIncludingDone ? items : items.filter(item => item.status === 'open')
  const hidden = items.length - shown.length
  const rows = shown.length ? shown.map(item => ledgerRow(item, false, isBrief)).join('\n') : t('ledger.noneOpen')

  return hidden > 0 ? `${rows}\n${t('ledger.hidden', { n: hidden })}` : rows
}

/** On one line. */
function flat(text: string): string {
  // Every run of white space but a lone space, which is one already: most of a text's are (T-129).
  return text.replace(/[^\S ]\s*| \s+/g, ' ').trim()
}

export function clip(text: string, max: number): string {
  const line = flat(text)

  return line.length > max ? `${line.slice(0, max - 1)}…` : line
}

/** Parses list_sessions' JSON text; archived sessions are left out. */
export function parseSessions(text: string): Session[] {
  const rows: unknown = JSON.parse(text)
  if (!Array.isArray(rows)) throw new Error(t('error.notArray'))

  return rows.flatMap(row => {
    if (typeof row !== 'object' || row === null) return []
    const o = row as Record<string, unknown>
    if (typeof o.sessionId !== 'string' || o.isArchived === true) return []

    return [
      {
        id: o.sessionId,
        title: typeof o.title === 'string' && o.title ? o.title : t('session.untitled'),
        cwd: typeof o.cwd === 'string' ? o.cwd : '',
        isRunning: o.isRunning === true,
        lastActivityAt: typeof o.lastActivityAt === 'string' ? o.lastActivityAt : '',
        isPinned: o.pinned === true,
        hasOpenPr: o.prState === 'OPEN',
      },
    ]
  })
}

/** This much of a transcript's last word is shown; more of it is kept, for the checks to read (keepAnswer). */
export const WORD_SHOWN = 140

/** Reads list_events' plaintext into the session's last word. */
export function parseLastWord(text: string, activity: string): LastWord {
  const marks: { role: string; end: number; at: number }[] = []
  // At the start of a line, looked at once a mark is found: with ^, every one of many line ends was tried (T-129).
  const re = /\[(user|assistant|result)\] /g
  for (let m = re.exec(text); m; m = re.exec(text)) {
    const isAtStart = m.index === 0 || /[\n\r\u2028\u2029]/.test(text[m.index - 1]!)
    if (isAtStart) marks.push({ role: m[1] as string, at: m.index, end: m.index + m[0].length })
  }
  const entries = marks.map((mark, i) => ({ role: mark.role, body: text.slice(mark.end, marks[i + 1]?.at ?? text.length).trim() }))

  const said = entries.filter(e => e.role === 'assistant' && !/^\(called /.test(e.body)).at(-1)
  const last = entries.filter(e => e.role !== 'result').at(-1)
  const isLast = !!said && last === said
  const isAsking = isLast && /[?？]\s*$/.test(said.body)
  // The turn ended on an API error (`[result] error …`, not error_max_turns and the like) right after these words, where
  // the app writes the error's message (a usage limit's). Whether they are one, usageLimitOf tells by their form.
  const end = entries.at(-1)
  const isError = isLast && end?.role === 'result' && /^error\b/i.test(end.body)

  return {
    said: said ? keepAnswer(said.body, ANSWER_KEPT) : '',
    isAsking,
    isWaiting: isLast && !isAsking && WAITING.test(reportedText(cutMiddle(said.body, ANSWER_KEPT))),
    activity,
    error: null,
    // Read from the whole answer: what is kept of it has its lines run together, and a long one's middle cut out.
    ...(isLast && isClosedDone(said.body) && !isCiPending(said.body) && !WAITING.test(reportedText(said.body)) ? { isDone: true } : {}),
    ...(isError ? { isError } : {}),
  }
}

function isStatus(v: unknown): v is Step['status'] {
  return v === 'pending' || v === 'in_progress' || v === 'completed'
}

/** The task list after one update_plan call: a whole list, `advance`, `done` or `start`. */
export function applyPlan(plan: Step[], input: Record<string, unknown>): Step[] {
  if (Array.isArray(input.items)) {
    return input.items.flatMap(item => {
      const o = item as Record<string, unknown>
      if (typeof o?.content !== 'string') return []

      return [{ content: o.content, status: isStatus(o.status) ? o.status : 'pending' }]
    })
  }
  const next = plan.map(s => ({ ...s }))
  if (input.advance === true) {
    const at = next.findIndex(s => s.status === 'in_progress')
    if (at >= 0) next[at]!.status = 'completed'
    const following = next.findIndex((s, i) => i > at && s.status === 'pending')
    if (following >= 0) next[following]!.status = 'in_progress'
  }
  if (Array.isArray(input.done)) {
    for (const n of input.done) if (typeof n === 'number' && next[n - 1]) next[n - 1]!.status = 'completed'
  }
  if (typeof input.start === 'number' && next[input.start - 1]) {
    for (const s of next) if (s.status === 'in_progress') s.status = 'pending'
    next[input.start - 1]!.status = 'in_progress'
  }

  return next
}

/** TodoWrite's list, for a session that keeps its tasks there (a terminal session). */
export function planFromTodos(todos: unknown): Step[] {
  if (!Array.isArray(todos)) return []

  return todos.flatMap(t => {
    const o = t as Record<string, unknown>
    if (typeof o?.content !== 'string') return []

    return [{ content: o.content, status: isStatus(o.status) ? o.status : 'pending' }]
  })
}

const STEP_MARK: Record<Step['status'], string> = { completed: '[x]', in_progress: '[>]', pending: '[ ]' }

export type BoardInput = {
  project: { name: string; path: string }
  sessions: Session[]
  /** Every listed (unarchived) session, of any project: an owner elsewhere is still there. */
  everyone?: Session[]
  /**
   * Sessions the desktop app no longer lists (archived) that the core still holds a report of (T-59): never counted or
   * listed, only read to tell a hand-over already started.
   */
  archived?: Session[]
  /**
   * Every project's work items, by project key (T-59): what a session owns is read across all of them, as the pane
   * reads it, and the codes its report names in its own project's. Absent, `ledger` alone.
   */
  ledgers?: Record<string, LedgerItem[]>
  /** The owners of open work items the app no longer lists, as they last stood (T-114): never counted or listed as sessions. */
  gone?: Record<string, GoneOwner>
  tracks: Record<string, Track>
  words: Record<string, LastWord>
  ci?: Record<string, CiCheck>
  push?: Record<string, PushCheck>
  ledger: LedgerItem[]
  /** The PM's agents, on its own project's board. */
  agents?: AgentRecord[]
  /** The owners of open work items whose record is missing or cannot be read, though they may not have delivered, by heldKey (T-122). */
  heldOwners?: Record<string, HeldOwner>
  /** The owners that reported since their record was damaged, with where that one is: the steps it held are lost, by heldKey (T-127). */
  stepsLost?: Record<string, string>
  now: number
  isIncludingDone: boolean
  /**
   * The summary the board tool answers the model with (T-238): each work item once, where it needs attention or else
   * among the items, without its criteria, and with its note as briefNote has it. Whole each time: it never leans on an earlier one.
   */
  isBrief?: boolean
  /** Words for people (the web board): sessions by name alone, never by id (T-43). The model's board keeps the ids. */
  isForPeople?: boolean
  /** The desktop app's live context of running sessions (get_usage), by id: newer than a track's own figure (T-48). */
  live?: Record<string, ContextMark>
  /** The hand-over and compaction thresholds (T-48); absent, the defaults. */
  thresholds?: Thresholds
  /** The project's PM: its track holds the hand-overs waiting to start, and its card its last compaction. */
  pmId?: string | null
  /** The project's damaged data files that a sound copy stood in for (T-113), on the mod's own board. */
  damaged?: DamagedFile[]
  /** Git no longer runs the project's push check, or that cannot be told (T-150), on the mod's own board: the core adds its own. */
  lostCheck?: LostCheck
}

/** The sessions past the hand-over threshold with work left, as "Needs attention" lists them, and the hand-overs to start (T-48). */
export function quotaAttention(input: BoardInput, rows: { one: Session; track: Track | undefined }[], nameOf: (one: Session, track: Track | undefined) => string): string[] {
  const threshold = (input.thresholds ?? DEFAULT_THRESHOLDS).handoff
  const lines: string[] = []
  for (const { one, track } of rows) {
    if (input.pmId && one.id === input.pmId) continue
    const mark = contextOf(track, input.live?.[one.id])
    if (!mark || !needsHandoff(mark, track, threshold, hasWorkLeft(one.id, track, input.ledger))) continue
    lines.push(t('board.attention.handingOver', { name: nameOf(one, track), tokens: tokensText(effectiveTokens(mark, track)) }))
  }
  const pm = input.pmId ? input.tracks[input.pmId] : undefined
  for (const one of pm?.pendingHandoffs ?? []) if (!isHandoffSettled(one, input)) lines.push(t('board.attention.handoffPending', { title: one.title }) + startedAlikeText(withStarted(one, startedLike(one, input)), whoOf(input)))

  return lines
}

/** A session that was started, where the answer named no id (`PendingHandoff.others` and `sources`). */
export const UNKNOWN_ID = '?'

/** What the PM is told of a hand-over to start that a session started already may be for (T-159): it compares the two. */
export function startedAlikeText(one: PendingHandoff, who: (id: string) => string = id => id): string {
  const names = (one.others ?? []).map(id => (id === UNKNOWN_ID ? t('context.pendingNoId') : who(id)))

  return names.length ? t('context.pendingStarted', { ids: names.join(t('context.idComma')) }) : ''
}

const isOfOneTitle = (a: { title: string }, b: { title: string }) => a.title.trim().toLowerCase() === b.title.trim().toLowerCase()

/** Whether two of the hand-overs to start have one title, or come from one session: the PM is asked to compare them. */
export function hasAlikeHandoffs(held: readonly PendingHandoff[]): boolean {
  return held.some((one, i) => held.slice(i + 1).some(other => isOfOneTitle(one, other) || isSameId(one.from, other.from)))
}

const joined = (was: string[] | undefined, ids: (string | undefined)[]) => [...new Set([...(was ?? []), ...ids.filter(id => id !== undefined)])]

/** `one`, noting the sessions started that may be for it. */
export function withStarted(one: PendingHandoff, ids: string[]): PendingHandoff {
  return ids.length ? { ...one, others: joined(one.others, ids) } : one
}

const isNamed = (title: string, names: (string | undefined)[]) => names.some(name => name?.trim() === title.trim())

/** The sessions known by a hand-over's title as it is held: what they do later does not say that it was started (T-159). */
export function sessionsTitled(title: string, list: Session[], tracks: Record<string, Track>, pmId: string | null): string[] {
  const ids = [...list.filter(s => isNamed(title, [s.title, tracks[s.id]?.title])).map(s => s.id), ...Object.keys(tracks).filter(id => isNamed(title, [tracks[id]?.title]))]

  return [...new Set(ids)].filter(id => !isSameId(id, pmId))
}

/** The PM's hand-overs to start of `one`'s title, itself among them. */
const alikeOf = (one: PendingHandoff, input: BoardInput) => ((input.pmId ? input.tracks[input.pmId] : undefined)?.pendingHandoffs ?? []).filter(other => isOfOneTitle(one, other))

/**
 * The sessions of a hand-over's title, other than the PM, that did something after it was held, perhaps archived since:
 * not the one it comes from (recorded with it, T-60, or named by a PM's brief), nor those known not to be for it (T-159).
 */
export function startedLike(one: PendingHandoff, input: BoardInput): string[] {
  const sessions = [...(input.everyone ?? input.sessions), ...input.sessions, ...(input.archived ?? [])]
  const known = [input.pmId, one.from ?? handoverFromOf(one.prompt), ...(one.others ?? []), ...(one.sources ?? []), ...alikeOf(one, input).map(other => other.from)]
  const found = sessions.filter(s => {
    if (known.some(id => isSameId(id, s.id))) return false
    const track = input.tracks[s.id]
    const activeAt = Math.max(Date.parse(s.lastActivityAt) || 0, track?.turnAt ?? 0, track?.reportAt ?? 0)

    return isNamed(one.title, [s.title, track?.title]) && activeAt > one.at
  })

  return [...new Set(found.map(s => s.id))]
}

/**
 * Whether a hand-over the PM still holds as one to start no longer is (T-59): a session of its title did something
 * after it was held (`startedLike`: the new session was started), and no other held has that title, whose session it
 * may as well be, nor was one started that nobody named: it may be that one (T-159); or the work items its title and
 * brief name (T-12) are all done or dropped, the last of them after it was held. Otherwise, as when nothing says
 * either, it still waits to start.
 */
export function isHandoffSettled(one: PendingHandoff, input: BoardInput): boolean {
  const isAnyUnknown = [...(one.others ?? []), ...(one.sources ?? [])].includes(UNKNOWN_ID)
  if (!isAnyUnknown && alikeOf(one, input).length < 2 && startedLike(one, input).length > 0) return true
  const codes = itemCodesIn(`${one.title} ${one.prompt}`)
  const items = input.ledger.filter(item => codes.includes(item.id))

  // When each was closed, not last edited: one closed before closings kept their time says nothing.
  return items.length > 0 && items.every(item => item.status !== 'open' && item.closedAt !== undefined) && Math.max(...items.map(item => item.closedAt!)) > one.at
}

/**
 * The session a hand-over the PM starts comes from (T-60), among its project's sessions (`list`, the PM's own left
 * out), or null when nothing tells one apart: the PM's own marker (`[project-pm:handover-from …]`); else the one
 * session the brief names by id; else, among the sessions handing over (a hand-over line in their report or last
 * answer, or the PM woken to ask them for notes, `asked`), the one of the hand-over's title, the one owning a work
 * item the title or brief names, or the only one; else the one session of the hand-over's title.
 */
export function handoverSourceOf(
  brief: { title: string; prompt: string },
  list: Session[],
  tracks: Record<string, Track>,
  ledger: LedgerItem[],
  asked: Record<string, number> = {},
  pmId?: string | null,
): string | null {
  const marker = handoverFromOf(brief.prompt)
  if (marker) return marker
  const one = (found: Session[]) => (found.length === 1 ? found[0]!.id : null)
  const others = list.filter(s => !(pmId && isSameId(s.id, pmId)))
  const title = brief.title.trim()
  const isTitled = (s: Session) => [s.title, tracks[s.id]?.title].some(name => !!title && name?.trim() === title)
  const named = brief.prompt.match(/\blocal_[0-9a-z][\w-]*/gi) ?? []
  const handing = others.filter(s => {
    const track = tracks[s.id]

    return Object.keys(asked).some(id => isSameId(id, s.id)) || keyStateOf(track?.report, withoutQuestion(track?.lastAnswer ?? '')) === 'handover'
  })
  const codes = itemCodesIn(`${brief.title} ${brief.prompt}`)
  const owning = (s: Session) => ledger.some(item => codes.includes(item.id) && !!item.owner && isSameId(item.owner, s.id))

  return (
    one(others.filter(s => named.some(id => isSameId(id, s.id)))) ??
    one(handing.filter(isTitled)) ??
    one(handing.filter(owning)) ??
    one(handing) ??
    one(others.filter(isTitled))
  )
}

type Brief = Pick<PendingHandoff, 'title' | 'prompt' | 'from'>

/** A brief as it is compared with others: read once, however many they are. */
type ReadBrief<T extends Brief = Brief> = { one: T; text: string; codes: number[]; marker: string | null }

const readBrief = <T extends Brief>(one: T): ReadBrief<T> => ({ one, text: flat(one.prompt), codes: itemCodesIn(one.title), marker: handoverFromOf(one.prompt) })

/** Whether both seem to come from one session. `from` may be a guess (handoverSourceOf): no reason to take one off the list. */
const isOfOneSource = (a: ReadBrief, b: ReadBrief) => isSameId(a.one.from, b.one.from)
const areOfTwoSources = (a: ReadBrief, b: ReadBrief) => !!a.one.from && !!b.one.from && !isOfOneSource(a, b)
/** Whether both titles name work items, and not the same ones. */
const areOfOtherItems = (a: ReadBrief, b: ReadBrief) => a.codes.length > 0 && b.codes.length > 0 && (a.codes.length !== b.codes.length || a.codes.some(code => !b.codes.includes(code)))

/** Whether `a` is the beginning of `b`, cut short with an ellipsis, as the PM is shown a long brief. */
function isCutOf(a: ReadBrief, b: ReadBrief): boolean {
  const bare = a.text.replace(/(?:…|\.{3})$/, '')

  return isOfOneTitle(a.one, b.one) && bare !== a.text && bare.length >= 40 && b.text.startsWith(bare)
}

/**
 * Whether two briefs are of one hand-over (T-159): the very same words, or one of the two cut short under the same
 * title, and nothing known tells them apart. Nothing is read out of other words: to lose a hand-over is worse than to
 * list one twice.
 */
const isSameBrief = (a: ReadBrief, b: ReadBrief) => !areOfTwoSources(a, b) && !areOfOtherItems(a, b) && (a.text === b.text || isCutOf(a, b) || isCutOf(b, a))

/**
 * The PM's hand-overs to start, with one more that was not started: listed too, unless it is one held already
 * (`isSameBrief`), of which the whole brief is kept. Where it may be any of several, it takes the place of none.
 */
export function withPendingHandoff(held: readonly PendingHandoff[], entry: PendingHandoff): PendingHandoff[] {
  const brief = readBrief(entry)
  const rows = held.map(readBrief)
  const same = rows.filter(one => isSameBrief(one, brief))
  // The sessions there by now are not the one it is to start, for one held by an earlier version either.
  const withSources = (one: PendingHandoff) => (entry.sources?.length ? { ...one, sources: joined(one.sources, entry.sources) } : one)
  if (same.length > 1 && same.some(one => one.text === brief.text || isCutOf(brief, one))) return rows.map(row => (same.includes(row) ? withSources(row.one) : row.one))
  if (same.length !== 1) {
    // What was started before for one of its title is not this one's either (isHandoffSettled).
    const sources = joined(entry.sources, held.filter(one => isOfOneTitle(one, entry)).flatMap(one => [...(one.others ?? []), ...(one.sources ?? [])]))

    return [...held, { ...entry, ...(sources.length ? { sources } : {}) }]
  }
  const was = same[0]!
  const from = entry.from ?? was.one.from

  return held.map(one => (one === was.one ? { ...withSources(one), ...(isCutOf(was, brief) ? { prompt: entry.prompt } : {}), at: entry.at, ...(from ? { from } : {}) } : one))
}

/**
 * The PM's hand-overs left to start once `brief` was started as session `id` (null, where the answer named none): less
 * one at most. That is the one of its title and words, wherever it now seems to come from; else the only one that is
 * the same (`isSameBrief`); else, in other words, the only one of its title whose brief is marked as from the same
 * session, as this one is (`handoverFromOf`). Any other that may be the one started stays, and notes the session: the
 * PM compares.
 */
export function withoutStartedHandoff(held: readonly PendingHandoff[], brief: Brief, id: string | null): PendingHandoff[] {
  const its = readBrief(brief)
  const rows = held.map(readBrief)
  const only = (found: ReadBrief<PendingHandoff>[]) => (found.length === 1 ? found[0] : undefined)
  const own = rows.filter(one => isOfOneTitle(one.one, brief) && one.text === its.text)
  const same = rows.filter(one => isSameBrief(one, its))
  const started = own.length ? (own.find(one => isOfOneSource(one, its)) ?? own[0]) : same.length ? only(same) : only(rows.filter(one => isOfOneTitle(one.one, brief) && isSameId(one.marker, its.marker)))

  return rows
    .filter(one => one !== started)
    .map(row => {
      if (!isOfOneTitle(row.one, brief) && !isOfOneSource(row, its) && !same.includes(row)) return row.one
      const sources = joined(row.one.sources, [brief.from, started?.one.from])

      return { ...withStarted(row.one, [id ?? UNKNOWN_ID]), ...(sources.length ? { sources } : {}) }
    })
}

/** How long a done agent stays on the board before it folds away (include_done shows it). */
export const AGENT_SHOWN_MS = 60 * 60_000

/** A duration as the board says it: 2 m 20 s, 40 s. */
export function tookText(ms: number): string {
  const total = Math.max(0, Math.round(ms / 1000))

  return total >= 60 ? t('time.minSec', { m: Math.floor(total / 60), s: String(total % 60).padStart(2, '0') }) : t('time.sec', { s: total })
}

/** An agent's time: how long it has run, or how long it took. */
export function agentTime(one: AgentRecord, now: number): string {
  return one.state === 'running'
    ? t('board.agentRunning', { min: Math.max(0, Math.round((now - (one.resumedAt ?? one.startedAt)) / 60000)) })
    : t('board.agentTook', { took: tookText(one.durationMs ?? (one.endedAt ?? now) - one.startedAt) })
}

/** The agents a board lists: every one not settled (done, dropped), and the settled ones of the last hour (all with `isIncludingDone`). */
export function shownAgents(list: AgentRecord[], now: number, isIncludingDone: boolean): AgentRecord[] {
  return list.filter(a => isIncludingDone || !isSettledAgent(a.state) || now - (a.endedAt ?? a.startedAt) < AGENT_SHOWN_MS)
}

/**
 * Each session's status on a board: statusOf with what the ledger says of its work (settledAt, isHandedOff, closedAt),
 * so the text board, the web board and the pane read every session alike (T-59). The codes its report names are this
 * project's: looked up only for the board's own sessions.
 */
export function boardStatusOf(input: BoardInput, tracks: Record<string, Track>): (one: Session) => Status {
  const { all, namedOf } = ledgerViewsOf(input)

  // Worked out once a session: each time reads every ledger through, and a board asks for each work item's owner again.
  const statuses = new Map<Session, Status>()

  return (one: Session) => {
    const known = statuses.get(one)
    if (known) return known
    const track = tracks[one.id]
    const status = statusOf(one, track, input.words[one.id], input.now, input.ci?.[one.id], input.push?.[one.id], settledAt(one.id, all), isHandedOff(one.id, all), closedAt(one.id, track, all, namedOf(one)))
    statuses.set(one, status)

    return status
  }
}

/**
 * The work items a board reads a session's work in (T-59), as the pane does: every project's for what it owns, and its
 * own project's (by its folder; else the board's, for the board's own sessions) for the codes its report names.
 */
export function ledgerViewsOf(input: BoardInput): { all: LedgerItem[]; namedOf: (one: Session) => LedgerItem[] } {
  const ledgers = input.ledgers
  const all = ledgers ? Object.values(ledgers).flat() : input.ledger

  return {
    all,
    namedOf: one => ledgers?.[projectKey(one.cwd)] ?? (input.sessions.some(s => isSameId(s.id, one.id)) ? input.ledger : []),
  }
}

/** The board as the PM model reads it: what needs attention first, then every session. */
/**
 * Whether an owner has handed its work over, as the board reads it: a session ended, waiting to release or on CI, or no
 * longer listed (archived or gone: it has nothing left to do); an agent done or to verify, or no longer recorded (pruned
 * past AGENTS_KEPT) on a board that holds the PM's agents. A board without them cannot tell. The web board's JSON reads
 * it too, so both show each item's QA alike.
 */
/**
 * How the board names a work item's owner (T-43): a session by its name, its status, and whether it works from another
 * project's folder; an agent by its task; one nobody knows of any more by its id (for people, its short id).
 */
export function ownerTextOf(input: BoardInput): (id: string | null) => string {
  const everyone = input.everyone ?? input.sessions
  const tracks = liveTracks(everyone, input.tracks, input.words)
  const agents = input.agents ?? []
  const inProject = new Set(input.sessions.map(s => s.id))
  const status = boardStatusOf(input, tracks)
  const idOf = (id: string) => (input.isForPeople ? shortId(id) : id.trim())

  return (id: string | null) => {
    if (!id) return t('board.owner.unassigned')
    if (isAgentId(id)) {
      const agent = agents.find(a => isSameId(`agent:${a.id}`, id))

      return agent ? t('board.owner.agent', { name: agentName(agent), status: agentStateText(agent) }) : t('board.owner.agentGone', { id: idOf(id) })
    }
    const one = everyone.find(s => isSameId(s.id, id))
    const gone = one ? undefined : goneOf(input.gone, id)
    if (isGoneOpen(gone)) return t('board.owner.goneOpen', { title: sessionName(gone.session, gone.track), tag: goneStatusText(gone, 'tag') })
    if (!one) return t('board.owner.gone', { id: idOf(id) })
    const now = status(one)
    const tag = statusText(now, now === 'limit' ? limitOf(one, tracks[one.id], input.words[one.id]) : null, 'tag')

    return t('board.owner.status', { title: sessionName(one, tracks[one.id]), tag, elsewhere: inProject.has(one.id) ? '' : t('board.owner.elsewhere') })
  }
}

/** Who someone is, as the board says it to people: a session's name, an agent's task, else a short id (T-43). */
export function whoOf(input: BoardInput): (id: string) => string {
  const everyone = input.everyone ?? input.sessions
  const tracks = liveTracks(everyone, input.tracks, input.words)
  const agents = input.agents ?? []

  return (id: string) => {
    if (!input.isForPeople) return id
    if (isAgentId(id)) {
      const agent = agents.find(a => isSameId(`agent:${a.id}`, id))

      return agent ? agentName(agent) : `agent ${shortId(id)}`
    }
    const one = everyone.find(s => isSameId(s.id, id))

    return one ? sessionName(one, tracks[one.id]) : shortId(id)
  }
}

/** An owner's id as BoardInput.heldOwners has it: however a work item spaced or cased it. */
export function heldKey(owner: string): string {
  return owner.trim().toLowerCase()
}

export function deliveredOf(input: BoardInput): (id: string | null) => boolean {
  const everyone = input.everyone ?? input.sessions
  const tracks = liveTracks(everyone, input.tracks, input.words)
  const agents = input.agents ?? []
  const status = boardStatusOf(input, tracks)

  return (id: string | null) => {
    if (!id) return false
    if (isAgentId(id)) {
      const agent = agents.find(a => isSameId(`agent:${a.id}`, id))

      // One without a record was let go of once it had delivered, unless its record is lost or another PM's (T-122).
      return agent ? hasDelivered(agent) : (input.heldOwners?.[heldKey(id)]?.hasDelivered ?? input.agents !== undefined)
    }
    // Its own record cannot be read: what else is known of it does not say it has finished (T-122).
    if (input.heldOwners?.[heldKey(id)]) return false
    const one = everyone.find(s => isSameId(s.id, id))

    // Not while its status is only held for its transcript to be read again (T-100): nothing says it has delivered.
    if (!one) return hasGoneDelivered(goneOf(input.gone, id))

    return !heldStatusOf(one, input.words[one.id], input.now) && isDeliveredStatus(status(one))
  }
}

// ── An owner no longer listed (archived), as it last stood (T-114) ──

/** The kept record and word of session `id`, no longer listed, as a session that stopped then; null when nothing says where it stood. */
export function goneSessionOf(id: string, kept: Track | null | undefined, heard: LastWord | undefined): GoneSession | null {
  // One cut off in its very first turn holds no words yet, but that turn.
  const track = kept && (kept.turnStartedAt !== undefined || hasReport(kept)) ? kept : undefined
  // A status held while its transcript was to be read again is no word of its own: nothing reads it any more.
  const { held: _held, ...said } = heard ?? NO_WORD_HEARD
  const word = said.said && !said.error ? said : undefined
  if (!track && !word) return null
  const spokeAt = Math.max(track?.turnAt ?? 0, track?.turnStartedAt ?? 0, track?.planAt ?? 0, track?.reportAt ?? 0)
  const heardAt = Date.parse(word?.activity ?? '') || 0
  // Its last turn and the word read of it are the same moment a little apart: the word's, by which it is told (limitOf).
  const lastActivityAt = word && heardAt >= spokeAt - BEHIND_MS ? word.activity : new Date(spokeAt).toISOString()
  const session: Session = { id, title: track?.title || id, cwd: track?.cwd ?? '', isRunning: false, lastActivityAt, isPinned: false, hasOpenPr: false }
  const live = track && liveTracks([session], { [id]: track }, word ? { [id]: word } : {})[id]

  const at = Date.parse(lastActivityAt) || 0
  // Turns its record missed ended with words that say the work is done (liveTracks): a task list changed or background
  // work started before them holds nothing (T-118). A turn known to have started still has to be said done.
  const isTold = live !== track && !!word && isToldDone(word)
  const cut = track && cutOf(isTold ? { ...track, turnAt: at, background: track.background?.filter(task => task.at > at) } : track, at)

  // What it ran in the background ended with it.
  return { session, track: live && { ...live, background: [] }, word, ...(cut ? { cut } : {}) }
}

/**
 * Whether a session's last words say outright that its work is done (T-118): they end its transcript and close on a
 * plain delivery line that says finished or released (isClosedDone), with nothing beside it known to be waited on. Any
 * other words may come from the middle of the work, however they sound, and a line that only says no release is needed
 * does not say it is done.
 */
function isToldDone(word: LastWord): boolean {
  const declared = declaredOf(word.said)

  return !!word.isDone && !word.isError && !word.isAsking && !word.isWaiting && (declared === 'finished' || declared === 'done') && !isCiPending(word.said)
}

/**
 * What a session last seen at `at` was in the middle of and never said was done. A turn that had not ended, by its start
 * (an older mod's track: a task list changed after the last turn's end), with neither a report nor a wrap_up of its own
 * since; or the background work it waited on, as statusOf has a listed session wait (isReportedDoneBeside).
 */
function cutOf(track: Track, at: number): GoneSession['cut'] {
  const turnFrom = track.turnStartedAt ?? (track.planAt > track.turnAt ? track.turnAt : null)
  if (turnFrom !== null && Math.max(track.reportAt ?? 0, track.recapAt ?? 0) <= turnFrom) return { by: 'turn' }
  const waited = backgroundOf(track, at)

  return waited.length && !isReportedDoneBeside(track, waited) ? { by: 'background', tasks: waited.map(task => task.label) } : undefined
}
const NO_WORD_HEARD: LastWord = { said: '', isAsking: false, isWaiting: false, activity: '', error: null }

/** Where it stood, with what GitHub and git say now of the CI and the push its words leave. */
export function goneOwnerOf({ cut, ...gone }: GoneSession, ci?: CiCheck, push?: PushCheck): GoneOwner {
  // Judged past the time in which words alone say it waits on something: nothing of it runs any more.
  const at = (Date.parse(gone.session.lastActivityAt) || 0) + WAITING_MINUTES * 60_000

  const status = statusOf(gone.session, gone.track, gone.word, at, ci, push)
  // A turn cut off is the last that is known of it, whatever the one before left, but for a usage limit, which says when
  // it could go on. Background work holds it where nothing else does.
  const isCut = cut?.by === 'turn' ? status !== 'limit' : !!cut && (status === 'done' || status === 'stale')

  return isCut ? { ...gone, ci, push, status: 'open', cut } : { ...gone, ci, push, status }
}

/** Whether it had not finished when it was last seen, so that its open work item needs another owner. */
export function isGoneOpen(gone: GoneOwner | undefined): gone is GoneOwner {
  return !!gone && gone.status !== 'done' && gone.status !== 'stale'
}

/** Whether it counts as having handed its work over, by the status a listed session would; one nothing is kept of does. */
export function hasGoneDelivered(gone: GoneOwner | undefined): boolean {
  return !gone || isDeliveredStatus(gone.status) || gone.status === 'stale'
}

/** The kept state of an owner, by its id however it was spaced or cased. */
export function goneOf(all: Record<string, GoneOwner> | undefined, id: string | null | undefined): GoneOwner | undefined {
  return id ? Object.values(all ?? {}).find(one => isSameId(one.session.id, id)) : undefined
}

/** Its facts as an item's progress takes them (hooks/progress.ts), as a listed owner's are. */
export function goneFacts(gone: GoneOwner) {
  return { ...gone.session, ...gone.track, status: gone.status, words: ciWords(gone.track, gone.word) }
}

/** Its status in words: a usage limit with when it resets. */
export function goneStatusText(gone: GoneOwner, form: 'tag' | 'label'): string {
  return statusText(gone.status, gone.status === 'limit' ? limitOf(gone.session, gone.track, gone.word) : null, form)
}

/** Why an owner no longer listed keeps its item from closing, and what to do; null once it had finished. The mod's rule and the core's. */
export function goneBlocker(gone: GoneOwner): string | null {
  if (!isGoneOpen(gone)) return null
  const { session, track, word, status, ci, push, cut } = gone
  const resets = status === 'limit' ? limitOf(session, track, word)?.resets : null
  const why = cut
    ? cut.by === 'turn'
      ? t('blocker.why.goneInTurn')
      : t('blocker.why.goneWaiting', { tasks: clip(cut.tasks.join(t('list.steps')), 120) })
    : status === 'failed' && ci?.target
      ? t('blocker.ciFailedOn', { target: ci.target })
      : status === 'ci'
        ? t('blocker.ciRunning')
        : status === 'unreleased'
          ? t('blocker.undelivered', { kinds: deliveryText(leftOf(ciWords(track, word), push)) })
          : resets
            ? t('blocker.why.limitResumes', { time: resets })
            : t(`blocker.why.${status === 'open' ? openWhy(session, track, word) : (status as 'limit' | 'asking' | 'failed')}`)
  // The turn that was cut off said nothing yet: what is kept is of the one before.
  const said = cut?.by === 'turn' ? '' : clip((status === 'open' && errorEndOf(session, track, word)?.said) || quoteOf(track, word), 120)

  return t('blocker.gone', { title: sessionName(session, track), why, said: said ? t('blocker.goneSaid', { said }) : '', next: t('blocker.goneNext') })
}

export function boardText(input: BoardInput): string {
  const { project, sessions, words, ledger, now } = input
  const everyone = input.everyone ?? sessions
  const tracks = liveTracks(everyone, input.tracks, words)
  const ci = input.ci ?? {}
  const push = input.push ?? {}
  const settled = (id: string) => settledAt(id, ledger)
  const status = boardStatusOf(input, tracks)
  const rows = sessions
    .map(one => ({ one, track: tracks[one.id], word: words[one.id], status: status(one) }))
    .map(r => ({ ...r, limit: r.status === 'limit' ? limitOf(r.one, r.track, r.word) : null }))
    .sort((a, b) => STATUS[a.status].rank - STATUS[b.status].rank)
  const lines: string[] = []
  lines.push(t('board.title', { project: project.name }), t('board.path', { path: project.path }))
  const count = (s: Status) => rows.filter(r => r.status === s).length
  lines.push(
    t('board.counts', {
      total: rows.length,
      asking: count('asking'),
      failed: count('failed'),
      limit: count('limit'),
      ci: count('ci'),
      unreleased: count('unreleased'),
      open: count('open'),
      running: count('running'),
      waiting: count('waiting'),
      done: count('done'),
      stale: count('stale'),
    }),
  )

  const counted = ledger.filter(item => item.status !== 'dropped')
  if (counted.length) lines.push(t('board.progress', { done: counted.filter(i => i.status === 'done').length, total: counted.length }))
  // The open items by kind (T-42) go here, once the owners are known below.
  const breakdownAt = lines.length

  // A damaged copy of its data, first: a sound one stood in for it, and the last changes may be missing (T-113).
  const attention: string[] = [...(input.lostCheck ? [lostCheckText(input.lostCheck)] : []), ...(input.damaged ?? []).map(damagedText)]
  // Every project's work items, as each session's status reads them (boardStatusOf).
  const everyItem = ledgerViewsOf(input).all
  for (const r of rows) {
    const title = sessionName(r.one, r.track)
    const name = input.isForPeople ? t('board.namePeople', { title }) : t('board.name', { title, id: r.one.id })
    // One line each: the quote is a pointer to the session's own report, which the Sessions section and its detail file hold.
    if (r.status === 'asking') {
      const reported = r.track?.report?.status === 'waiting_user' ? withoutQuestion(r.track.report.summary) || undefined : undefined
      attention.push(t('board.attention.asking', { name, said: clip(openQuestionOf(r.track) ?? r.track?.asked?.text ?? r.track?.ask ?? reported ?? (r.track && withoutQuestion(r.track.lastAnswer)) ?? r.word?.said ?? '', QUOTE) }))
    }
    // An error ended its turn (T-98): that is why it stopped, not the steps it left. Not once its work items have all
    // left it (isHandedOff): its status does not go by the error then (statusOf), nor do the words (T-100).
    // Nor while its status is held for its transcript to be read again: which error is not known yet (T-100).
    const error = r.status === 'open' && !isHandedOff(r.one.id, everyItem) && !heldStatusOf(r.one, r.word, now) ? errorEndOf(r.one, r.track, r.word) : null
    if (error) attention.push(error.said ? t('board.attention.interrupted', { name, said: clip(error.said, QUOTE) }) : t('board.attention.interruptedUnread', { name }))
    else if (r.status === 'open') {
      const left = openSteps(r.track)
      const report = r.track?.report
      if (left.length > 0) attention.push(t('board.attention.open', { name, n: left.length, steps: clip(left.map(s => s.content).join(t('list.steps')), QUOTE) }))
      // Unfinished by its own report (in progress, blocked) with every step ticked: its report's words, and no count of
      // steps to give, as the PM's notice says it (T-96, T-100). Only a report that says so: its status stands for a
      // summary it left empty.
      else if (report?.status === 'in_progress' || report?.status === 'blocked') attention.push(t('board.attention.reportedOpen', { name, said: clip(withoutQuestion(report.summary) || `[${report.status}]`, QUOTE) }))
      // Or by the delivery line it ended with, in progress or stuck (T-106): its words.
      else if (isDeclaredOpen(ciWords(r.track, r.word))) attention.push(t('board.attention.reportedOpen', { name, said: clip(quoteOf(r.track, r.word), QUOTE) }))
      // Neither a step left nor a report that says so: a status only held while its transcript is read again (T-100).
      // Nothing of why it is unfinished is certain, least of all an older report: only that it stopped and is read.
      else attention.push(t('board.attention.heldOpen', { name }))
    }
    if (r.status === 'ci') attention.push(t('board.attention.ci', { name, said: clip(quoteOf(r.track, r.word), QUOTE) }))
    if (r.status === 'unreleased') {
      const kinds = deliveryText(leftOf(ciWords(r.track, r.word), push[r.one.id]))
      attention.push(t('board.attention.unreleased', { name, kinds, said: clip(quoteOf(r.track, r.word), QUOTE) }))
    }
    if (r.status === 'failed') {
      const target = ci[r.one.id]?.target || t('board.attention.failedTarget')
      attention.push(t('board.attention.failed', { name, target, said: clip(quoteOf(r.track, r.word), QUOTE) }))
    }
    if (r.status === 'limit') attention.push(t('board.attention.limit', { tag: statusText('limit', r.limit, 'tag'), name, said: clip(r.limit?.said ?? '', QUOTE) }))
    const caveat = caveatOf(r.track, push[r.one.id])
    if (caveat && settled(r.one.id) === undefined && !['running', 'ci', 'failed', 'limit', 'unreleased'].includes(r.status)) attention.push(t('board.attention.caveat', { name, said: clip(caveat, QUOTE) }))
    if (r.one.hasOpenPr && r.status !== 'running') attention.push(t('board.attention.pr', { name }))
  }
  attention.push(...quotaAttention(input, rows, (one, track) => {
    const title = sessionName(one, track)

    return input.isForPeople ? t('board.namePeople', { title }) : t('board.name', { title, id: one.id })
  }))
  const openLedger = ledger.filter(item => item.status === 'open')
  // The PM's agents that need it: failed, interrupted, waiting on the person, or committed for the PM to verify.
  const agents = input.agents ?? []
  for (const one of agents) {
    const name = agentName(one)
    const line = clip(agentLine(one), QUOTE)
    if (one.state === 'failed') attention.push(t('board.attention.agentFailed', { name, line }))
    if (one.state === 'lost') attention.push(t('board.attention.agentLost', { name }))
    if (one.state === 'decide') attention.push(t('board.attention.agentDecide', { name, line }))
    if (one.state === 'verify') {
      // What it left that its report does not say (T-114): on a line of its own when the report named no commit.
      const left = leftText(one)
      if (isReadFromWorktree(one)) attention.push(t('board.attention.agentLeft', { state: agentStateText(one), name, left }))
      else attention.push([t('board.attention.agentVerify', { name, commit: one.commit ?? '', branch: one.worktree?.branch ?? '' }), left].filter(Boolean).join(t('agent.left.joiner')))
    }
  }
  // An owner is found however its id was spaced or cased (items written before ids were trimmed).
  const sessionOf = (id: string) => everyone.find(s => isSameId(s.id, id))
  /** An owner as the ledger shows it: its name and status, and whether it works from another project's folder. */
  const ownerText = ownerTextOf(input)
  const isDelivered = deliveredOf(input)
  const qaOf = (item: LedgerItem) => qaShown(item, isDelivered(item.owner))
  /** How far along its steps an item is, from the facts the pane and the web board go by; '' where this board cannot tell. */
  const progressWords = (item: LedgerItem) => {
    const one = item.owner ? sessionOf(item.owner) : undefined
    const lost = one ? undefined : goneOf(input.gone, item.owner)
    const session = one ? { ...one, ...tracks[one.id], status: status(one), words: ciWords(tracks[one.id], words[one.id]) } : lost && goneFacts(lost)
    const agent = agents.find(a => isSameId(`agent:${a.id}`, item.owner))
    const progress = progressOf(item, { qa: qaOf(item), agent, session, ci: one ? ci[one.id] : lost?.ci })
    // An agent it has no record of has begun, at the least: not the step of an owner that has not (T-124).
    if (!progress || (isAgentId(item.owner) && !agent && progress.step === 'assigned')) return ''

    return t('progress.at', { pct: progress.percent, step: stepWord(progress.step) })
  }
  const progressText = (item: LedgerItem) => {
    const progress = progressWords(item)

    return progress && t('board.itemProgress', { progress })
  }
  if (openLedger.length) lines.splice(breakdownAt, 0, openBreakdown(openLedger.map(item => ({ item, qa: qaOf(item) }))).text)
  // Who checked it: by name for people, by id for the model (whoOf).
  const qaPart = (item: LedgerItem) => {
    const shown = qaOf(item)

    return shown ? t('board.itemQa', { qa: qaText(item, shown, false, whoOf(input)) }) : ''
  }
  // The open items named under what needs attention. The summary (isBrief) says there all it says of one, and leaves it
  // out of the items below.
  const told = new Set<number>()
  const lineOf = (item: LedgerItem) => ({ code: itemCode(item.id), text: input.isBrief ? clip(item.text, told.has(item.id) ? ITEM_SHORT : ITEM_TEXT) : item.text })
  const tell = (item: LedgerItem, line: string, facts: () => string) => {
    attention.push(input.isBrief && !told.has(item.id) ? `${line}${facts()}${briefNote(item)}` : line)
    told.add(item.id)
  }
  const standing = (item: LedgerItem) => `${qaPart(item)}${progressText(item)}`
  const ownerAndStanding = (item: LedgerItem) => `${t('board.itemOwner', { owner: ownerText(item.owner) })}${standing(item)}`
  const tellUnassigned = (item: LedgerItem) => tell(item, t('board.attention.unassigned', lineOf(item)), () => standing(item))
  for (const item of openLedger) {
    const damaged = item.owner ? input.stepsLost?.[heldKey(item.owner)] : undefined
    if (item.owner && damaged) {
      const one = sessionOf(item.owner)
      tell(item, t('board.attention.stepsLost', { ...lineOf(item), title: one ? sessionName(one, tracks[one.id]) : shortId(item.owner), file: damaged }), () => ownerAndStanding(item))
    }
    if (!item.owner) {
      // In the summary, one that failed its QA is told by that alone (below), and those with nothing to say but their title together.
      if (!input.isBrief || (!isUntouched(item) && qaOf(item) !== 'fail')) tellUnassigned(item)
    }
    // Held for want of its record (T-122): why.
    else if (input.heldOwners?.[heldKey(item.owner)]) {
      const line = { ...lineOf(item), why: input.heldOwners[heldKey(item.owner)]!.why }
      tell(item, isAgentId(item.owner) ? t('board.attention.agentHeld', line) : t('board.attention.ownerHeld', line), () => ownerAndStanding(item))
    }
    // An agent owner is accounted for by its own record (above, and in the owner's words below).
    else if (!isAgentId(item.owner) && !sessionOf(item.owner)) {
      const gone = goneOf(input.gone, item.owner)
      const line = lineOf(item)
      // Last seen unfinished (T-114): with its name, where it stood and what to do.
      if (isGoneOpen(gone)) {
        const name = sessionName(gone.session, gone.track)
        tell(item, t('board.attention.lostOpen', { ...line, owner: input.isForPeople ? name : `${name} (${gone.session.id})`, tag: goneStatusText(gone, 'tag') }), () => standing(item))
      } else tell(item, t('board.attention.lost', { ...line, owner: input.isForPeople ? shortId(item.owner) : item.owner.trim() }), () => standing(item))
    }
  }
  for (const item of openLedger) {
    for (const line of qaAttention([{ ...item, text: lineOf(item).text }], isDelivered, ownerText, whoOf(input))) tell(item, line, () => (qaOf(item) === 'awaiting' ? progressText(item) : ownerAndStanding(item)))
  }
  // Told together only where they stand alike: how far they are is said once, for all of them.
  const alike = new Map<string, LedgerItem[]>()
  for (const item of input.isBrief ? openLedger : []) {
    if (!isUntouched(item) || told.has(item.id)) continue
    const progress = progressWords(item)
    alike.set(progress, [...(alike.get(progress) ?? []), item])
  }
  for (const [progress, untouched] of alike) {
    if (untouched.length === 1) {
      tellUnassigned(untouched[0]!)
      continue
    }
    attention.push(t('board.attention.unassignedMany', { n: untouched.length, progress }), ...untouched.map(item => `  ${itemCode(item.id)} ${clip(item.text, ITEM_SHORT)}${briefNote(item)}`))
    for (const item of untouched) told.add(item.id)
  }
  lines.push('', t('board.section.attention'), attention.length ? attention.join('\n') : t('board.none'))

  lines.push('', t('board.section.items'))
  const kept = input.isIncludingDone ? ledger : openLedger
  const shown = input.isBrief ? kept.filter(item => !told.has(item.id)) : kept
  if (input.isBrief && told.size) lines.push(t('board.itemsAbove', { n: told.size }))
  else if (shown.length === 0) lines.push(openLedger.length === 0 && ledger.length > 0 ? t('board.allDone') : t('board.none'))
  for (const item of shown) {
    const note = input.isBrief ? briefNote(item) : item.note ? t('board.itemNote', { note: clip(item.note, ITEM_NOTE) }) : ''
    const criteria = item.criteria && !input.isBrief ? t('board.itemCriteria', { criteria: clip(item.criteria, ITEM_NOTE) }) : ''
    lines.push(t('board.item', { code: itemCode(item.id), id: item.id, status: item.status, text: clip(item.text, ITEM_TEXT), owner: ownerText(item.owner), qa: qaPart(item), progress: progressText(item), criteria, note }))
  }

  if (agents.length) {
    lines.push('', t('board.section.agents'))
    const listedAgents = shownAgents(agents, now, input.isIncludingDone)
    for (const one of listedAgents) {
      const line = one.result ? t('board.agentLine', { line: clip(agentLine(one), QUOTE) }) : ''
      lines.push(t('board.agent', { state: agentStateText(one), name: agentName(one), id: one.id, time: agentTime(one, now), line }))
    }
    if (agents.length > listedAgents.length) lines.push(t('board.agentsHidden', { n: agents.length - listedAgents.length }))
  }

  lines.push('', '## Sessions')
  let listed = 0
  for (const r of rows) {
    const isOwner = openLedger.some(item => isSameId(item.owner, r.one.id))
    const isCaveat = !!caveatOf(r.track, push[r.one.id]) && settled(r.one.id) === undefined
    if (!input.isIncludingDone && !isActive(r.status) && !isCaveat && !r.one.hasOpenPr && !isOwner && !backgroundOf(r.track, now).length) continue
    listed += 1
    const flags = [r.one.hasOpenPr ? t('board.flag.pr') : '', r.one.isPinned ? t('board.flag.pinned') : ''].filter(Boolean).join(t('list.joiner'))
    const heading = `### [${statusText(r.status, r.limit, 'tag')}] ${sessionName(r.one, r.track)}`
    lines.push(input.isForPeople ? heading : `${heading} (${r.one.id})`)
    lines.push(t('board.lastActive', { ago: ago(r.one.lastActivityAt, now), flags: flags ? t('board.flags', { flags }) : '' }))
    // Its context, idle time and what waking it costs (T-48); the PM's card, its last compaction too.
    const context = contextLine(r.one, r.track, input.live?.[r.one.id], now)
    if (context) lines.push(context)
    const compacted = input.pmId === r.one.id ? compactedLine(r.track) : null
    if (compacted) lines.push(compacted)
    if (r.track) {
      if (r.track.plan.length) {
        // The steps left, on one line: the ticked ones are in the count.
        const done = r.track.plan.filter(s => s.status === 'completed').length
        const left = r.track.plan.filter(s => s.status !== 'completed')
        if (left.length === 0) lines.push(t('board.tasksDone', { done, total: r.track.plan.length }))
        else lines.push(t('board.tasks', { done, total: r.track.plan.length, steps: clip(left.map(s => `${STEP_MARK[s.status]} ${s.content}`).join(' / '), QUOTE) }))
      }
      // The person's instruction, not a notification or another session's message the turn was woken by (<task-notification>, <cross-session-message>).
      if (r.track.lastPrompt && !r.track.lastPrompt.trimStart().startsWith('<')) lines.push(t('board.prompt', { text: clip(r.track.lastPrompt, PROMPT) }))
      const report = r.track.report
      if (report) {
        const next = report.next ? t('board.reportNext', { next: clip(report.next, NEXT) }) : ''
        lines.push(t('board.report', { status: [report.status, report.delivery, report.commit, report.ci].filter(Boolean).join(', '), summary: clip(withoutQuestion(report.summary), SAID), next }))
        if (report.detail) lines.push(t('board.reportDetail', { path: report.detail }))
      }
      // A report says where the work stands: the recap or answer beside it is the same turn's longer telling.
      if (!report && r.track.recap) lines.push(t('board.recap', { text: clip(r.track.recap, SAID) }))
      else if (!report && r.track.lastAnswer) lines.push(t('board.answer', { text: clip(withoutQuestion(r.track.lastAnswer), SAID) }))
      if (r.track.ask) lines.push(t('board.ask', { text: r.track.ask }))
      const background = backgroundText(r.track, now)
      if (background) lines.push(background)
    } else {
      const said = r.word?.error ? t('board.readFailed', { error: r.word.error }) : (r.word ? clip(r.word.said, WORD_SHOWN) : t('board.reading'))
      lines.push(t('board.untracked', { said }))
    }
  }
  const hidden = rows.length - listed
  if (hidden > 0) lines.push('', t('board.hidden', { n: hidden }))

  return lines.join('\n')
}

export function emptyProject(key: string, name: string, path: string): ProjectFile {
  return { key, name, path, pmId: null, isDismissed: false, ledger: [], nextId: 1 }
}

// ── The pane's figures and words, shared with the web board (T-44) ──

/** The session status an agent's state reads as: its color and meaning on the pane's diamonds and on the web board. */
const AGENT_STATUS: Record<AgentState, Status> = { running: 'running', verify: 'unreleased', decide: 'asking', failed: 'failed', lost: 'failed', done: 'done', dropped: 'done' }
/** The status of the same meaning for an agent: one that stopped is asking only where its question is the person's (T-256). */
export const agentStatus = (one: Pick<AgentRecord, 'state' | 'result'>): Status => (isPmsToHandle(one) ? 'open' : AGENT_STATUS[one.state])

export type Kpi = { running: number; runningAgents: number; asking: number; open: number }

/** The pane's three figures: running (its running agents included), waiting on the person, not finished. */
export function kpiOf(statuses: Status[], agents: AgentRecord[]): Kpi {
  const count = (...wanted: Status[]) => statuses.filter(s => wanted.includes(s)).length
  const agentCount = (...wanted: AgentState[]) => agents.filter(a => wanted.includes(a.state)).length
  const runningAgents = agentCount('running')

  return {
    running: count('running', 'waiting') + runningAgents,
    runningAgents,
    asking: count('asking') + agents.filter(isAskingPerson).length,
    open: count('open', 'ci', 'failed', 'limit', 'unreleased') + agentCount('verify', 'failed', 'lost') + agents.filter(isPmsToHandle).length,
  }
}

/** This much of a session's last answer is shown under its card, and in the galaxy. */
const ANSWER_SHOWN = 800

/** The line under a session's card: its question, its report and what is next, its recap, last answer or instruction. */
export function cardSummary(track: Track | undefined, word: LastWord | undefined): string {
  if (track) {
    const asks = track.asked?.text ?? track.ask
    if (asks) return t('pane.question', { text: asks })
    // The session's own report, when it made one this turn: what it says it did and what is next.
    const summary = withoutQuestion(track.report?.summary ?? '')
    if (summary) return track.report?.next ? `${summary} → ${track.report.next}` : summary

    return track.recap || clip(withoutQuestion(track.lastAnswer), ANSWER_SHOWN) || (track.lastPrompt ? t('pane.instruction', { text: track.lastPrompt }) : t('pane.noReport'))
  }
  if (word?.error) return t('pane.cannotReadTranscript', { error: word.error })

  return word ? clip(word.said, WORD_SHOWN) || t('pane.noReport') : t('pane.reading')
}
