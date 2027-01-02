import { atom, read } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { Me } from '../types'

import { ANSWER_KEPT, applyPlan, afterWindow, askedAfter, clip, finishedTasks, keepAnswer, keyStateOf, plainAskedOf, planFromTodos, projectKey, projectName, projectPath, reportOf, withWrapUp, withoutWindow } from './sessions'
import { askedInWindow, askedWith, saidIn } from './asking'
import { isFormOff, parseQuestion } from '../core/src/question'
import {
  BOARD_TOOL,
  CLAIM,
  LEDGER_TOOL,
  MGMT,
  PANE,
  PAUSE,
  POLL_MS,
  REPORT_TOOL,
  ROLE,
  agentCallInput,
  agentDetailPath,
  agentRecords,
  board,
  changeMine,
  noteAnswered,
  checkAgents,
  claim,
  claimElsewhere,
  isOwnProject,
  claimOrSay,
  claimWords,
  closesBoard,
  deliveryAsk,
  ensureBoard,
  ensureTools,
  getMine,
  holdAgentsUnsure,
  identify,
  isPmCall,
  isReporter,
  isSelf,
  ledger,
  loadRound,
  noteKeyState,
  noticeProject,
  openBoard,
  openProject,
  pause,
  reason,
  refresh,
  refreshSoon,
  registerReportTool,
  registerTools,
  release,
  rememberBoard,
  report,
  resumeAgent,
  startAgent,
  startTurn,
  str,
  takeNotices,
  textOf,
  updateOf,
  usesCore,
} from './actions'
import { MAX_CHARS, WRITING_TOOLS, asksForGuidelines, endsLike, guidelinesPath, isSameFile, isSurelyPersons, looksLikeGuidelines, ownWords, promptAfter, readGuidelines } from './guidelines'
import { CORE_PM_TOOL } from './core'
import { asksToBePm, isFirstWord, isPmAlone, unnameIfReplaced } from './pmrole'
import { READ_ONLY_TYPES, briefOf, itemOf } from './agents'
import { isQaDescription } from './qa'
import { getLang, resolveLang, setLang, systemLocale, t } from './messages'
import { reloadIfUpdated } from './update'
import { autoUpdateRound, turnEnded, changeAutoUpdate, isGotByItself, isAutoUpdateOn, isStillOn, setAutoUpdate } from './autoupdate'
import { changeNewVersionNotice, isNewVersionNoticeOn, isNoticeNowOn, newVersionRound, setNewVersionNotice } from './newversion'
import { takeOverNotice, unsay } from './notice'
import { isNewYearNowOn, isNewYearOn, setNewYear } from './newyearswitch'
import { OPTIONS, isUnanswered, keepsOptions, menuSaves, newlyKept, rowOf, saveOption, topicOf } from './options'
import type { OptionName } from './options'
import { pushCheckRound } from './pushcheck'
import { clearLeftPrograms, notReadyRound } from './setup'
import { getThresholds, handoverFromOf, parseThresholds, setThresholds, thresholdsWords } from './context'
import { afterStartSession, afterTurn, claimHandover, compactedSizes, heldSendReason, isUnstarted, noteSubmit, quotaRound, quotaSections, recordCompaction } from './quota'
import { answersIn, ownOf, endOwn, endsPlainAsk, forgetPress, isOwnDone, openOfPm, waitingLine } from './askcard'
import { changePower, dropHoldWhenOff, givePassBack, giveReminderBack, heldDispatch, isPowerSavingOn, meterAfterTurn, meterRound, modeNow, powerRowChanged, powerWhy, setPowerSaving, takeReminder } from './meter'
import { noteProcess, noteTurn, readLeft } from './turns'
import { faultOf, renderBand, renderBandPlain, renderPanePlain } from './band'
import { renderPane } from './view'
import { agentEnded, heldCall, spentMinutes, stepAnswered, stepBegan } from './waits'
import type { HeldInput } from './waits'
import { answerWords, callBegan, callEnded, heardPerson, isLeanHidden, isLeanRefused, leanTypeOf, personsWord, modelChange, noteMissingModels, ordinaryCall, readyLean, writerLevel } from './lean'

// The engine reads each module's state refs from its own source: these name the same values as the other modules'.
const me = atom({ plugin: 'project-pm', key: 'me' } as const, null as Me | null)

/** Whether this copy of the module has done its start-up: a reload starts a fresh copy. */
let isStarted = false

/**
 * `/pm context <handoff> <compact>` sets the thresholds (saved as the `context` option), `/pm context default` puts the
 * defaults back, and `/pm context` alone says what they are.
 */
async function changeContext($: EngineInterface, args: string): Promise<string> {
  const parsed = parseThresholds(args)
  if ('show' in parsed || 'error' in parsed) return t('context.usage', { now: thresholdsWords(getThresholds()) })
  const value = 'set' in parsed ? thresholdsWords(parsed.set) : ''
  const failure = await saveOption($, 'context', value)
  if (failure !== null) return t('context.notSaved', { reason: failure })
  setThresholds(value)
  const now = getThresholds()
  const words = { handoff: thresholdsWords(now).split(' ')[0]!, compact: thresholdsWords(now).split(' ')[1]! }

  return 'set' in parsed ? t('context.set', words) : t('context.reset', words)
}

/** The `guidelines` option as this copy of the module was loaded with it, or as /pm guidelines just set it. */
let guidelinesOption = ''

/**
 * The person's own message the turn now running began with, '' when something else began it (promptAfter): the
 * guidelines file may be edited only in a turn it asks about the guidelines in. A reload forgets it, which keeps the
 * file locked.
 */
let lastOwnPrompt = ''

/** Guidelines files already reported unreadable, so a broken path is logged once, not every turn. */
const unreadable = new Set<string>()

/**
 * The development guidelines as a system prompt section, for the PM and for the other sessions of a project with a
 * PM (prompt.compose): the file is read each turn, so an edit reaches the next turn of every session.
 */
async function guidelinesSection($: EngineInterface, self: Me): Promise<string | null> {
  const found = await readGuidelines($, guidelinesOption, self.projectPath)
  if (!found) return null
  if ('error' in found) {
    if (!unreadable.has(found.file)) {
      unreadable.add(found.file)
      $.ui.log(t('guidelines.unreadable', { file: found.file, error: found.error }))
    }

    return null
  }
  unreadable.delete(found.file)
  const parts = [t('guidelines.section', { file: found.file, project: self.projectName })]
  if (self.isPm) parts.push(t('guidelines.pm'))
  parts.push(found.text)
  if (found.isClipped) parts.push(t('guidelines.clipped', { max: MAX_CHARS, file: found.file }))

  return parts.join('\n\n')
}

/** The guidelines as an agent of the PM is given them: the file, without the PM's own part. */
async function agentGuidelines($: EngineInterface, self: Me): Promise<string | null> {
  const found = await readGuidelines($, guidelinesOption, self.projectPath)
  if (!found || 'error' in found) return null
  const parts = [t('guidelines.section', { file: found.file, project: self.projectName }), found.text]
  if (found.isClipped) parts.push(t('guidelines.clipped', { max: MAX_CHARS, file: found.file }))

  return parts.join('\n\n')
}

/**
 * `/pm guidelines <file>` saves the path as the `guidelines` option (the same `/config` row a person sets by hand),
 * `/pm guidelines off` clears it, and `/pm guidelines` alone says what is set and whether it reads.
 */
async function changeGuidelines($: EngineInterface, wanted: string): Promise<string> {
  const self = await read($, me)
  const projectPath = self?.projectPath ?? ''
  const value = /^(off|none|clear|取消|關閉)$/i.test(wanted.trim()) ? '' : wanted.trim().replace(/^["']|["']$/g, '')
  if (!wanted.trim()) {
    const found = await readGuidelines($, guidelinesOption, projectPath)
    const now = !found
      ? t('guidelines.none')
      : 'error' in found
        ? t('guidelines.broken', { file: found.file, error: found.error })
        : t('guidelines.ok', { file: found.file, chars: found.text.length })

    return t('guidelines.usage', { now })
  }
  const failure = await saveOption($, 'guidelines', value)
  if (failure !== null) return t('guidelines.notSaved', { reason: failure })
  guidelinesOption = value
  if (!value) return t('guidelines.off')
  const found = await readGuidelines($, value, projectPath)
  const text = t('guidelines.set', { file: found?.file ?? value })

  return found && 'error' in found ? `${text}\n${t('guidelines.broken', { file: found.file, error: found.error })}` : text
}

async function registerCommands($: EngineInterface) {
  await $.command.register({ name: 'pm', description: t('command.pm') })
  await $.command.register({ name: 'board', description: t('command.board') })
}

/**
 * Speaks `value` (the `language` option) from now on. Words the engine already holds, the commands' and the tools'
 * descriptions, are given again in the new language.
 */
async function speak($: EngineInterface, value: string) {
  setLang(resolveLang(value, systemLocale()))
  await registerCommands($)
  if (await usesCore($)) {
    // The core's tools: the core speaks its own language setting.
  } else if ((await read($, me))?.isPm) await registerTools($)
  else if (await isReporter($)) await registerReportTool($)
}

/** This copy goes by `value` from now on. Power-saving mode's change ends a hold too: powerRowChanged. */
async function goBy($: EngineInterface, name: OptionName, value: unknown) {
  if (name === 'guidelines') guidelinesOption = typeof value === 'string' ? value : ''
  else if (name === 'context') setThresholds(value)
  else if (name === 'autoUpdate') setAutoUpdate(value)
  else if (name === 'newVersionNotice') setNewVersionNotice(value)
  else if (name === 'newYear') setNewYear(value)
  else if (name === 'language') {
    const isOther = resolveLang(value, systemLocale()) !== getLang()
    if (isOther && isStarted) await speak($, String(value))
    else if (isOther) setLang(resolveLang(value, systemLocale()))
  }
  await unsay($, topicOf(name))
}

/** The switches of the board's settings page, as last looked at. */
const switchesNow = () => ({ autoUpdate: isAutoUpdateOn(), powerSaving: isPowerSavingOn(), newVersionNotice: isNewVersionNoticeOn(), newYear: isNewYearOn() })

/**
 * Goes by what the mod's store keeps of the options (options.ts): all of it at the start, before anything is decided by
 * them; then, at each poll, what another window saved, which no reload brings here. The switches are asked again
 * at each use besides.
 */
async function followOptions($: EngineInterface) {
  if (isStarted && !(await keepsOptions($))) return
  const before = getLang()
  for (const [name, value] of await newlyKept($, ['language', 'guidelines', 'context'])) await goBy($, name, value)
  const was = switchesNow()
  const why = powerWhy()
  await isStillOn($)
  await modeNow($)
  await isNoticeNowOn($).catch(() => undefined)
  await isNewYearNowOn($)
  const now = switchesNow()
  // Power saving is off while its setting cannot be read, which nobody chose (meter.ts).
  const isUnread = why === 'unread' || powerWhy() === 'unread'
  const changed = (['autoUpdate', 'powerSaving', 'newVersionNotice', 'newYear'] as const).filter(name => now[name] !== was[name] && !(name === 'powerSaving' && isUnread))
  // Changed in another window: what this board said of it is no longer so (T-178).
  for (const name of changed) await unsay($, topicOf(name))
  // The board's words and buttons go by them, and nothing else may have changed.
  if (isStarted && (getLang() !== before || changed.length || powerWhy() !== why)) $.ui.invalidate('ui.render')
}

/** The first of it, awaited by every hook that goes by an option, however many come at once. */
let firstRead: Promise<void> | null = null
function readOptions($: EngineInterface): Promise<void> {
  firstRead ??= followOptions($).catch(err => $.ui.log(`project-pm: options: ${reason(err)}`))

  return firstRead
}

/**
 * `/pm lang <en|zh-TW|auto>`: speaks it from now on, and saves it as the `language` option (options.ts); where that is
 * the `/config` row, the engine then reloads the module with it.
 */
async function changeLanguage($: EngineInterface, wanted: string): Promise<string> {
  const value = /^(en|english|英)/i.test(wanted) ? 'en' : /^(zh|中|繁|tw)/i.test(wanted) ? 'zh-TW' : /^(auto|system|系統|自動)/i.test(wanted) ? 'auto' : null
  if (!value) return t('lang.usage', { lang: getLang() })
  await speak($, value)
  const failure = await saveOption($, 'language', value)
  if (failure !== null) return t('lang.notSaved', { lang: getLang(), reason: failure })

  return value === 'auto' ? t('lang.setAuto', { lang: getLang() }) : t('lang.set', { lang: getLang() })
}

/** Brings the board back when it should be up (ensureBoard): a failure is logged, never in the way. */
async function keepBoard($: EngineInterface, why: 'start' | 'prompt' | 'poll') {
  try {
    await ensureBoard($, why)
  } catch (err) {
    $.ui.log(`project-pm: ${reason(err)}`)
  }
}

/**
 * The commands, the PM's tools and the polling timer. `session.start` does it at the session's
 * start; /reload-plugins loads a fresh copy without one (and the engine drops the old copy's
 * tools), so the first hook to run in that copy does it instead. Tools the engine drops later
 * (a change to the mod's folder reloads it before a command of it runs) come back by ensureTools.
 */
async function start($: EngineInterface) {
  await readOptions($)
  if (isStarted) return
  isStarted = true
  // First: what is registered now is there from this process's first turn on.
  await readyLean($)
  await noteProcess($).catch(() => undefined)
  // Until the engine has said which agents run, the records are the process's before this one (T-286).
  await holdAgentsUnsure($, true).catch(() => undefined)
  // What the copy before this one said had failed is not said again after an update or a reload (T-178).
  await takeOverNotice($).catch(err => $.ui.log(`project-pm: ${reason(err)}`))
  await registerCommands($)
  try {
    const self = await identify($)
    // The PM's board and ledger, or a reporting session's report tool.
    await ensureTools($)
    await unnameIfReplaced($)
    // The PM's agents: one the engine no longer runs ended with the process before this one.
    if (self?.isPm) await checkAgents($)
    // A new process draws the board from the last round at once; its own first round follows.
    await loadRound($)
  } catch (err) {
    $.ui.log(`project-pm: ${reason(err)}`)
  } finally {
    await holdAgentsUnsure($, false).catch(() => undefined)
  }
  await keepBoard($, 'start')
  // A round still running when its copy of the module goes (a reload) has nowhere left to report.
  $.clock.every(POLL_MS, () => void keepBoard($, 'poll')
    .then(() => followOptions($))
    .then(() => noticeProject($, true))
    .then(() => refresh($))
    .then(() => quotaRound($))
    .then(() => reloadIfUpdated($))
    .catch(() => undefined))
  // On its own clock, and not waited for: getting the program may take minutes. Off, it does nothing (T-125).
  $.clock.every(POLL_MS, () => void autoUpdateRound($).catch(err => $.ui.log(`project-pm: auto-update: ${reason(err)}`)))
  // A release that was not there yet is asked for again (T-206).
  $.clock.every(POLL_MS, () => void notReadyRound($, () => isGotByItself($)).catch(err => $.ui.log(`project-pm: setup: ${reason(err)}`)))
  $.clock.every(POLL_MS, () => void pushCheckRound($).catch(err => $.ui.log(`project-pm: push check: ${reason(err)}`)))
  // Usage and power, on its own clock too: the first reading of the records takes a while (meter.ts).
  $.clock.every(POLL_MS, () => void meterRound($).catch(() => undefined))
  // A newer version of the plugin itself (newversion.ts): said quietly, or not at all. What is known already comes first.
  $.clock.every(POLL_MS, () => void newVersionRound($, true).catch(() => undefined))
  $.clock.after(1_000, () => void newVersionRound($, false).catch(() => undefined))
  void dropHoldWhenOff($).catch(() => undefined)
  void clearLeftPrograms($).catch(() => undefined)
  $.clock.after(800, () => void meterRound($).catch(() => undefined))
  refreshSoon($, 300)
  $.clock.after(1_000, () => void reloadIfUpdated($).catch(() => undefined))
  // The quota's first round (quota.ts) once the first round has the sessions; the poll's after that.
  $.clock.after(1_000, () => void quotaRound($).catch(() => undefined))
}

/**
 * The person asks this chat to be the PM in words of their own (T-230): done here, with no tool for the model to call;
 * what it is to pass on, or null for any other message. "PM" alone counts only where nothing was said before.
 */
async function claimAsked($: EngineInterface, e: Parameters<typeof promptAfter>[1]): Promise<string | null> {
  const words = e.origin?.kind === 'plugin' ? '' : promptAfter('', e)
  if (!asksToBePm(words) && !(isPmAlone(words) && (await isFirstWord($)))) return null

  return claimWords($, await claimOrSay($))
}

/** A call of the pm tool with no PM named to replace, and nothing in it that only the mod says to the core (`by_mod`). */
function withoutYes<E>(e: E): E {
  const { take_over_from: _, by_mod: __, ...rest } = e as E & { take_over_from?: unknown; by_mod?: unknown }

  return rest as E
}

/** Whether the record of this chat's own project says already what this claim or release of the pm tool asks for. */
async function isWritten($: EngineInterface, input: Record<string, unknown>): Promise<boolean> {
  const self = await read($, me)
  if (!self || str(input.project)?.trim()) return false
  const { project, blocked } = await openProject($, self.projectKey, self.projectName, self.projectPath)

  return !blocked && isSelf(project.pmId, self) === (input.action === 'claim')
}

// ── Hooks ──

export const register: Register = (on, options) => {
  // The `language` option when it names one, else the system's (messages.ts): read once per load,
  // and a change to the option reloads the module.
  setLang(resolveLang(options.language, systemLocale()))
  guidelinesOption = typeof options.guidelines === 'string' ? options.guidelines : ''
  setThresholds(options.context)
  setAutoUpdate(options.autoUpdate)
  setPowerSaving(options.powerSaving)
  setNewVersionNotice(options.newVersionNotice)
  setNewYear(options.newYear)

  on('session.start', async ($, e, next) => {
    await start($)
    // A new process has no panes: the board comes back if it was left open (a start in the same copy, too).
    await keepBoard($, 'start')
    // A new process: background commands of the one before it ended with it. Loaded anew in the same one, its own go on.
    const isLeft = await readLeft($)
    const self = (await read($, me))?.id ?? null
    await changeMine($, t => (t.background?.some(one => !isLeft(self, one.at)) ? { ...t, background: t.background.filter(one => isLeft(self, one.at)) } : t))
    // So did its question window, which the web board reads from this record (T-308). One of an older version is read here, not at each drawing.
    if ((await read($, me))?.isPm) await changeMine($, t => { const asked = plainAskedOf(t); return asked?.isInWindow && !isLeft(self, asked.at) ? withoutWindow({ ...t, asked }) : { ...t, asked } })

    return next(e)
  })

  on('prompt.submit', async ($, e, next) => {
    await start($)
    // A PM the project got since, or another one, before the tools and the asks that go by it (T-111).
    await noticeProject($)
    await ensureTools($)
    await keepBoard($, 'prompt')
    let notMade: string | null = null
    if (e.text.includes(CLAIM)) {
      const made = await claimOrSay($)
      if (!made.isDone) $.ui.toast(made.text)
      // Its own words say that it is the PM: the model is told where it is not (T-252).
      if (!made.isDone) notMade = await claimWords($, made)
    }
    const claimed = notMade ?? (await claimAsked($, e).catch(err => void $.ui.log(`project-pm: ${reason(err)}`)))
    lastOwnPrompt = promptAfter(lastOwnPrompt, e)
    noteSubmit(e as unknown as Parameters<typeof noteSubmit>[0])
    // The brief of a PM's own hand-over: this session takes the project over, when that PM started it (quota.ts).
    const from = handoverFromOf(e.text)
    if (from) await claimHandover($, from).catch(err => $.ui.log(`project-pm: ${reason(err)}`))
    // A new turn starts: last turn's recap and question no longer stand (a background wake-up included).
    // Not the PM's (T-308): that waits for the person, and most turns are not theirs. Taken over from an older record first.
    const isPm = !!(await read($, me))?.isPm
    if (!e.command) await changeMine($, t => ({ ...t, ...(isPm && { asked: plainAskedOf(t) }), ask: null, recap: null, ...(e.isMeta ? {} : { lastPrompt: clip(e.text, 400) }) }))
    // A background command's notification: it has finished, one way or another.
    const finished = finishedTasks(e.text)
    noteMissingModels(e.text)
    if (finished.length) await changeMine($, t => ({ ...t, background: (t.background ?? []).filter(b => !finished.includes(b.id)) }))
    refreshSoon($, 500)
    // The PM's agents that finished: taken in, and each reply read as its first line and the file the rest is in.
    const text = e.text.includes('<task-notification>') && (await read($, me))?.isPm ? await takeNotices($, e.text) : e.text
    const input = text === e.text ? e : { ...e, text }
    // The charge falls: said once, beside the prompt (meter.ts). What the engine writes itself, or a command, takes none.
    const reminder = e.isMeta || e.command ? null : await takeReminder($).catch(() => null)
    // What the person writes may be about something else: a question stays open until the PM says so, and it is told how
    // (T-256). Only a card's own words, which a press put into the message box, are an answer by themselves.
    const answers = isSurelyPersons(e) ? await answersIn($, e.text).catch(() => []) : []
    // Theirs, and nothing else, is their newest word on a model (lean.ts).
    if (isSurelyPersons(e)) heardPerson(ownOf(ownWords(e.text) ?? '', answers))
    const waiting = e.isMeta || e.command ? null : (await waitingLine($, answers.map(one => one.open.drawn)).catch(() => '')) || null
    const formOff = !e.command && (await read($, me))?.isPm && getMine()?.isFormOff ? t('ask.formOff') : null
    const added = [claimed, reminder, waiting, formOff].filter(one => typeof one === 'string')
    const isOver = isSurelyPersons(e) && (await endsPlainAsk($, e.text, answers.map(one => one.open)).catch(() => false))
    if (!added.length && !answers.length && !isOver) return next(input)
    const result = await next(added.length ? { ...input, context: [...(e.context ?? []), ...added] } : input)
    if (reminder && result.drop !== undefined) await giveReminderBack($).catch(() => undefined)
    if (result.drop !== undefined) return result
    for (const { open, label } of answers) await noteAnswered($, open.agent?.id ?? null, label).catch(err => $.ui.log(`project-pm: ${reason(err)}`))
    if (formOff) await changeMine($, t => ({ ...t, isFormOff: undefined })).catch(() => undefined)
    if (isOver) await changeMine($, t => ({ ...t, asked: null })).catch(() => undefined)

    return result
  }).catch(($, e, next) => next(e))

  // The commands of the PM's agents (waits.ts, T-304): when each request of an agent went out, and what its cache is.
  // No `.catch` here: on an event that streams, one that calls `next` sends the request again, and what it said comes
  // twice (core/test/streaming-hooks.spec.ts). Our own code is guarded by itself instead.
  on('turn.step', async function* ($, e, next) {
    const id = e.agentId
    if (id === undefined) return yield* next(e)
    try {
      stepBegan(id, await $.clock.now())
    } catch {
      agentEnded(id)
    }
    const result = yield* next(e)
    try {
      stepAnswered(id, result.usage)
    } catch {
      agentEnded(id)
    }

    return result
  })

  // The PM's Agent call: in the background, and in a worktree of its own unless it only reads (agentCallInput).
  on('tool.call', { tool: 'Agent' }, async ($, e, next) => {
    if (!(await isPmCall($, e.agentId))) {
      const result = await next(e)
      // Another session's agent in the background: the session waits on it, as on a background command, until its
      // notification (prompt.submit, finishedTasks) comes in.
      const started = result.result as { agentId?: unknown; isAsync?: unknown } | undefined
      if (e.agentId === undefined && started?.isAsync === true && typeof started.agentId === 'string') {
        const id = started.agentId
        const now = await $.clock.now()
        const label = clip(str((e as unknown as Record<string, unknown>).description) ?? id, 120)
        await changeMine($, t => ({ ...t, background: [...(t.background ?? []).filter(b => b.id !== id), { id, label, at: now }] }))
      }

      return result
    }
    const input = ordinaryCall(e as unknown as Record<string, unknown>)
    const made = await agentCallInput($, input)
    if ('deny' in made) return { deny: made.deny }
    // Power-saving mode: a new agent waits while the battery is low (meter.ts).
    const power = await heldDispatch($)
    if ('deny' in power) return { deny: power.deny }
    // Nothing started: the person's one pass is still good.
    const giveBack = async () => power.pass && givePassBack($, power.pass).catch(() => undefined)
    const callId = str(input.tool_use_id) ?? ''
    const send = () => next(made.input as unknown as typeof e).catch(async (err: unknown) => {
      callEnded(callId)
      await giveBack()
      throw err
    })
    callBegan(callId, made.input)
    let result = await send()
    // The lean type is not to be had (lean.ts): the same call goes out as the PM wrote it.
    if (isLeanRefused(callId, result)) result = await send()
    const { ran, line } = callEnded(callId, result.result)
    if (result.deny !== undefined || result.isError === true) await giveBack()
    if (result.deny !== undefined || result.isError === true) return result
    await startAgent($, { ...made.input, ...ran }, result.result, callId)
    // Found falling just now, by the look for this dispatch: the PM hears of it with the answer.
    const reminder = await takeReminder($).catch(() => null)
    const added = [line, reminder].filter(one => typeof one === 'string')

    return added.length ? { ...result, context: [...(result.context ?? []), ...added] } : result
  }).catch(($, e, next) => next(e))

  // The lean types (lean.ts) are for the PM's own calls: no chat's model is shown them, so they cost none a word.
  on('agent.offer', ($, e, next) => (isLeanHidden(e) ? { isOffered: false } : next(e))).catch(($, e, next) => next(e))

  // What the PM's agent is told beside its task: how to report, where to write the rest, and the guidelines; a QA
  // agent ("T-12 QA") also the checklist. One that only reads has no detail file: its reply holds the rest.
  on('agent.spawn', async ($, e, next) => {
    // An agent may be the first thing this copy of the module hears of: the guidelines it is given, and the brief's language.
    await readOptions($)
    if (e.parentAgentId !== undefined || e.workflow || !(await isPmCall($, undefined))) return next(e)
    const self = await read($, me)
    const isIsolated = !READ_ONLY_TYPES.includes(e.subagentType)
    const detail = isIsolated ? await agentDetailPath($, e.tool_use_id) : null
    const rules = self ? await agentGuidelines($, self) : null
    const lean = leanTypeOf(e)
    const model = await modelChange($, e, personsWord(), async () => (self ? writerLevel(e.description, (await openProject($, self.projectKey, self.projectName, self.projectPath)).project.ledger, agentRecords()) : null))

    return next({ ...e, ...(lean ? { subagentType: lean } : {}), ...model, prompt: `${e.prompt}${briefOf(detail, itemOf(e.description), isIsolated, rules, isQaDescription(e.description))}` })
  }).catch(($, e, next) => next(e))

  on('tool.call', { tool: 'mcp__ccd_turn__update_plan' }, async ($, e, next) => {
    const result = await next(e)
    if (e.agentId === undefined && result.deny === undefined && result.isError !== true) {
      const input = e as unknown as Record<string, unknown>
      const now = await $.clock.now()
      await changeMine($, t => ({ ...t, plan: applyPlan(t.plan, input), planAt: now, ...(Array.isArray(input.items) ? { isListWritten: true } : {}) }))
    }

    return result
  }).catch(($, e, next) => next(e))

  // A command run in the background (asked for, or moved there) runs on after the turn: the session waits on it.
  on('tool.call', { tool: ['Bash', 'PowerShell'] }, async ($, e, next) => {
    const result = await next(e)
    // Bash and PowerShell both answer `backgroundTaskId` when the command runs on in the background.
    const id = (result.result as { backgroundTaskId?: string } | undefined)?.backgroundTaskId
    if (e.agentId === undefined && id) {
      const now = await $.clock.now()
      const label = clip(e.description || e.command, 120)
      await changeMine($, t => ({ ...t, background: [...(t.background ?? []).filter(b => b.id !== id), { id, label, at: now }] }))
    }

    return result
  }).catch(($, e, next) => next(e))

  on('tool.call', { tool: 'TaskStop' }, async ($, e, next) => {
    const result = await next(e)
    const input = e as unknown as Record<string, unknown>
    const id = str(input.task_id) ?? str(input.shell_id)
    if (id && result.deny === undefined) await changeMine($, t => ({ ...t, background: (t.background ?? []).filter(b => b.id !== id) }))

    return result
  }).catch(($, e, next) => next(e))

  on('tool.call', { tool: 'TodoWrite' }, async ($, e, next) => {
    const result = await next(e)
    if (e.agentId === undefined && result.deny === undefined && result.isError !== true) {
      const now = await $.clock.now()
      await changeMine($, t => ({ ...t, plan: planFromTodos(e.todos), planAt: now, isListWritten: true }))
    }

    return result
  }).catch(($, e, next) => next(e))

  on('tool.call', { tool: 'mcp__ccd_turn__wrap_up' }, async ($, e, next) => {
    const result = await next(e)
    if (e.agentId === undefined && result.deny === undefined && result.isError !== true) {
      const input = e as unknown as Record<string, unknown>
      const now = await $.clock.now()
      const isPm = !!(await read($, me))?.isPm
      await changeMine($, t => ({
        ...t,
        ...(isPm && withWrapUp(t, askedWith(input.ask, input.actions, now))),
        recap: str(input.recap) ?? null,
        ask: str(input.ask)?.slice(0, ANSWER_KEPT) ?? null,
        recapAt: now,
        plan: t.plan.map(s => ({ ...s, status: 'completed' as const })),
        planAt: now,
      }))
    }

    return result
  }).catch(($, e, next) => next(e))

  // The app's own question window (T-308): what it asks is on the board while it is open, however long that is. Nothing
  // of this may fail the call, nor ask twice: it goes on once, outside of everything that can throw.
  on('tool.call', { tool: 'AskUserQuestion' }, async ($, e, next) => {
    const { questions } = e as unknown as Record<string, unknown>
    const asked = (await isPmCall($, e.agentId).catch(() => false)) ? askedInWindow(questions, plainAskedOf(getMine() ?? undefined), await $.clock.now()) : null
    if (!asked) return next(e)
    await changeMine($, t => ({ ...t, asked })).catch(() => undefined)
    let result: unknown
    try {
      const done = await next(e)
      if (done.deny === undefined && done.isError !== true) result = done.result

      return done
    } finally {
      // What they answered is their newest word on a model (lean.ts).
      const words = saidIn(questions, result).map(one => answerWords(one.question, one.answer))
      if (words.length) heardPerson(words.join('\n'))
      // What was asked before it is open again, but for what was answered here.
      await changeMine($, t => afterWindow(t, questions, result)).catch(() => undefined)
    }
  })

  // The main conversation's turn that starts: a report made in it is kept with it (noteKeyState).
  on('turn.start', async ($, e, next) => {
    if (e.agentId === undefined) {
      startTurn(e.turnId)
      await noteTurn($, e.turnId, true).catch(() => undefined)
      // An owner archived before this turn ends has not finished (goneSessionOf, T-114).
      const now = await $.clock.now()
      await changeMine($, t => ({ ...t, turnStartedAt: now })).catch(() => undefined)
    }

    return next(e)
  })

  on('turn.complete', async ($, e, next) => {
    if (e.agentId !== undefined) agentEnded(e.agentId)
    if (e.agentId === undefined) {
      await noteTurn($, e.turnId, false).catch(() => undefined)
      const now = await $.clock.now()
      const isPm = !!(await read($, me).catch(() => null))?.isPm
      // A question of this very turn, in its words or its report: one asked anew is a card of its own (T-256).
      const before = getMine()
      const isAsking = isPm && (!!parseQuestion(e.answer) || (before?.report?.status === 'waiting_user' && (before.reportAt ?? 0) > before.turnAt))
      // A turn that ended without its own wrap_up leaves no recap: the one there is an older turn's.
      await changeMine($, t => ({
        ...t,
        ...(isPm ? askedAfter(t, e.answer, now) : { lastAnswer: keepAnswer(e.answer, ANSWER_KEPT), asked: undefined }),
        turnAt: now,
        turnStartedAt: undefined,
        isFormOff: (isPm && !parseQuestion(e.answer) && (t.isFormOff || isFormOff(e.answer))) || undefined,
        // How it ended: a usage limit or an API error ends a turn with `error`. The answer is the model's own last words,
        // not the error's: those the app writes into the transcript, where the board reads them (limitOf).
        endedInError: e.reason === 'error',
        outUntil: undefined,
        ...((t.recapAt ?? 0) > t.turnAt ? {} : { recap: null, ask: null }),
        // Likewise a report: one made in an earlier turn no longer says where this turn left the work. When it was made
        // stays: steps lost before it hold nothing any more (modStepsLost, T-134).
        ...((t.reportAt ?? 0) > t.turnAt ? {} : { report: undefined }),
      }))
      const asked = isAsking ? openOfPm(getMine() ?? undefined) : null
      if (asked && !asked.answered) await forgetPress($, asked).catch(err => $.ui.log(`project-pm: ${reason(err)}`))
      // An update that waited for this turn (T-257), not waited for: it takes a while.
      void turnEnded($).catch(err => $.ui.log(`project-pm: auto-update: ${reason(err)}`))
      // The title is often given after the first turn.
      if (getMine() && !getMine()?.title) {
        try {
          const result = await $.mcp.call(MGMT, 'get_session', { session_id: 'self' })
          const o = JSON.parse(textOf(result)) as Record<string, unknown>
          if (typeof o.title === 'string') await changeMine($, t => ({ ...t, title: o.title as string }))
        } catch {
          // The title is a nicety.
        }
      }
      // Before the thresholds are gone by (T-170).
      await readOptions($)
      // The context this turn left: the card's figure, the hand-over's and the PM's own compaction's (quota.ts).
      await afterTurn($, e.usage).catch(err => $.ui.log(`project-pm: ${reason(err)}`))
      // The computer and the quota, for the PM's band (meter.ts): not waited for, a look takes a moment.
      void meterAfterTurn($, e.reason === 'error').catch(() => undefined)
      refreshSoon($, 500)
      // The PM hears of it now only when the session enters a key state (T-57): this turn's report says where it
      // stands, or the hand-over line its answer opens with; a turn without either leaves the key state it was in.
      try {
        const kept = getMine()?.keyState
        const reported = kept?.turnId !== undefined && kept.turnId === e.turnId ? kept.state : null
        await noteKeyState($, keyStateOf(null, e.answer) ?? reported, false)
      } catch (err) {
        $.ui.log(`project-pm: ${reason(err)}`)
      }
    }

    return next(e)
  })

  // A compaction of the main conversation, any trigger: the PM's summary keeps what it needs, and the size it left is
  // recorded (quota.ts). A failure to record never stops the compaction or runs it twice.
  on('session.compact', async ($, e, next) => {
    if (e.agentId !== undefined) return next(e)
    let input = e
    try {
      if ((await read($, me))?.isPm && !e.instructions?.trim()) input = { ...e, instructions: t('context.compactInstructions') }
    } catch {
      input = e
    }
    const result = await next(input)
    const sizes = compactedSizes(result)
    if (sizes) await recordCompaction($, sizes.tokensBefore, sizes.tokensAfter, e.trigger).catch(() => undefined)

    return result
  })

  // The PM's message to an idle session that is costly to wake waits once, for the PM to weigh it (quota.ts). One that
  // reaches an agent of its own that had ended sets it going again: running until its next notice (T-96).
  on('tool.call', { tool: 'SendMessage' }, async ($, e, next) => {
    if (e.agentId === undefined) {
      const held = await heldSendReason($, e as unknown as Record<string, unknown>)
      if (held) return { deny: held }
    }
    const result = await next(e)
    // Never thrown past here: the catch below would send the message again.
    try {
      const to = str((e as unknown as Record<string, unknown>).to)
      if (to && result.deny === undefined && result.isError !== true && (await isPmCall($, e.agentId))) await resumeAgent($, to)
    } catch (err) {
      $.ui.log(`project-pm: ${reason(err)}`)
    }

    return result
  }).catch(($, e, next) => next(e))

  // Power-saving mode turned on or off in /config, in any window: what was held before is over (meter.ts).
  on('config.set', { key: rowOf('powerSaving') }, async ($, e, next) => {
    const result = await next(e)
    if (result.deny === undefined) await powerRowChanged($, result.value, e.previous).catch(err => $.ui.log(`project-pm: power: ${reason(err)}`))

    return result
  }).catch(($, e, next) => next(e))

  // An option changed in the /config menu: the last change counts, over what the mod's store kept of it (options.ts),
  // here at once and not only in the copy the engine loads next.
  for (const name of OPTIONS)
    on('config.set', { key: rowOf(name) }, async ($, e, next) => {
      const result = await menuSaves($, name, () => next(e), e.value)
      if ('value' in result && result.deny === undefined) await goBy($, name, result.value).catch(err => $.ui.log(`project-pm: option ${name}: ${reason(err)}`))

      return result
    }).catch(($, e, next) => next(e))

  // The PM's start_session: a hand-over the app would not start is kept for the person's next message (quota.ts). In
  // power-saving mode a new session waits while the battery is low (meter.ts); a hand-over among them is kept too.
  on('tool.call', { tool: 'mcp__ccd_session__start_session' }, async ($, e, next) => {
    const power = (await isPmCall($, e.agentId)) ? await heldDispatch($, str((e as unknown as Record<string, unknown>).prompt)) : { pass: null }
    // Nothing started (a proposal is no start either): the person's one pass is still good.
    const giveBack = async () => 'pass' in power && power.pass && givePassBack($, power.pass).catch(() => undefined)
    const result =
      'deny' in power
        ? { deny: power.deny }
        : await next(e).catch(async (err: unknown) => {
            await giveBack()
            throw err
          })
    if (isUnstarted(result)) await giveBack()
    if (e.agentId === undefined) await afterStartSession($, e as unknown as Record<string, unknown>, result).catch(err => $.ui.log(`project-pm: ${reason(err)}`))
    if (result.deny !== undefined || isUnstarted(result)) return result
    const reminder = await takeReminder($).catch(() => null)

    return reminder ? { ...result, context: [...(result.context ?? []), reminder] } : result
  })

  on('tool.call', { tool: REPORT_TOOL }, async ($, e, next) => {
    const { status, summary } = e as unknown as Record<string, unknown>
    if (e.agentId === undefined && status === 'waiting_user' && typeof summary === 'string' && isFormOff(summary) && (await read($, me))?.isPm) await changeMine($, t => ({ ...t, isFormOff: true })).catch(() => undefined)
    // The core's report tool (E2): it keeps the report; the PM hears of it at once when it enters a key state (T-57).
    if (await usesCore($)) {
      const result = await next(e)
      refreshSoon($, 100)
      const made = result.deny === undefined && result.isError !== true ? reportOf(e as unknown as Record<string, unknown>) : null
      if (made) await noteKeyState($, keyStateOf(made), true).catch(() => undefined)

      return result
    }

    return { result: await report($, e as unknown as Record<string, unknown>) }
  }).catch(() => ({
    deny: t('report.badStatus'),
  }))

  // An update from another session of the project: its track is on disk, so the board reads it now. Taken in here,
  // so it is never queued, written to the transcript or read by the model: no turn, no tokens.
  // The limit (T-57): only while this copy of the mod runs. The engine raises session.receive for the desktop app's
  // host-injected peer messages too, but where the PM's hooks are not running (seen under Claude Code 2.1.330: a PM
  // whose mod hooks stopped mid-session, until /reload-plugins, with no notice in the conversation), every hook fails
  // open and each update reaches the PM's model as "Another Claude session sent a message", a turn of its own. The
  // sender reads the difference: a consumed update answers "did not accept it", one queued for the model answers
  // delivered (CHANGELOG 0.6.1). So notifyPm stops sending to a PM that answered delivered until its mod writes again,
  // and sessions send an update only on entering a key state (noteKeyState).
  on('session.receive', async ($, e, next) => {
    const id = updateOf(e.text)
    if (!id) return next(e)
    refreshSoon($, 100)

    return { consumed: `project-pm: update from ${id}` }
  })

  // The mod's own wait for a round under way (actions.ts waitFor): answered here, no server is asked.
  on('mcp.call', { server: PAUSE }, async ($, e) => {
    await pause($, e.args)

    return { value: { content: [], isError: false } }
  })

  on('tool.call', { tool: BOARD_TOOL }, async ($, e, next) => {
    // The core's board (E2) reads the desktop app's sessions from this PM's last round: a fresh one first.
    if (await usesCore($)) {
      await refresh($, true, (e as unknown as Record<string, unknown>).scope === 'all')

      return next(e)
    }

    return { result: await board($, e as unknown as Record<string, unknown>) }
  }).catch(() => ({
    deny: t('command.denyBoard'),
  }))
  // The model takes the role for the person (they asked in other words): the same steps as /pm, the question among them.
  // A hand-over is the core's own, and another project's PM too, once the person agreed to take it from a chat that has it.
  on('tool.call', { tool: CORE_PM_TOOL }, async ($, e, next) => {
    const input = e as unknown as Record<string, unknown>
    const isRelease = input.action === 'release'
    if (input.action !== 'claim' && !isRelease) return next(withoutYes(e))
    if (e.agentId !== undefined) return { deny: t('claim.agent') }
    // The person's yes is asked for here: one the model brings along is never passed on (T-252).
    const asked = withoutYes(e)
    // Blank names nobody: the core takes it for a plain claim.
    if (str(input.handover_from)?.trim()) return next(asked)
    const self = await identify($, true)
    if (!self) return { deny: t('claim.failed') }
    const project = str(input.project)?.trim()
    if (isRelease) return self.isPm && (!project || (await isOwnProject($, self, project))) ? { result: await release($) } : next(asked)
    const may = project ? await claimElsewhere($, self, project) : 'own'
    if (may === 'own') return { result: await claimWords($, await claim($), { isAsked: true }) }

    return 'why' in may ? { result: may.why } : next(may.from ? ({ ...asked, take_over_from: may.from, by_mod: true } as typeof e) : asked)
  }).catch(async ($, e, next) => {
    const input = e as unknown as Record<string, unknown>
    // A claim or release that failed here is not the core's to make: it would take over without asking (T-252). Where the
    // write was made before the failure, the core only says so; the rest (a status, a hand-over) is the core's anyway.
    if ((input.action !== 'claim' && input.action !== 'release') || str(input.handover_from)?.trim()) return next(withoutYes(e))
    if (await isWritten($, input).catch(() => false)) return next(withoutYes(e))

    const self = await read($, me).catch(() => null)

    return { deny: self && input.action === 'claim' && !str(input.project)?.trim() ? t('claim.notMade', { project: self.projectName }) : t('claim.failed') }
  })
  on('tool.call', { tool: LEDGER_TOOL }, async ($, e, next) => {
    const input = e as unknown as Record<string, unknown>
    // The PM's agents read the ledger; changing it is the PM's.
    if (e.agentId !== undefined && input.action !== 'list') return { deny: t('ledger.agentDenied') }
    // Its own question is in this record alone, whoever serves the ledger.
    if (isOwnDone(input) && (await read($, me))?.isPm) return { result: await endOwn($) }
    if (await usesCore($)) {
      // A close waits on its owner, as the core reads it from this PM's round: a fresh one first.
      if (input.action === 'update' && input.status === 'done') await refresh($, true, true)
      const result = await next(e)
      refreshSoon($)

      return result
    }
    const text = await ledger($, input)
    refreshSoon($)

    return { result: text }
  }).catch(() => ({ deny: t('command.denyLedger') }))

  // The guidelines change only when the person asks for it: an edit to the file in a turn whose message does not
  // mention the guidelines is refused, with the reason, so the model asks first. Where the folder the file's path starts
  // from cannot be told, a target that ends the same may be it, and is refused too (T-280); any other goes through.
  // Before it: a command of the PM's agent that may outlast its cache is not started, nor what was sent behind it in the
  // same message (waits.ts, T-304). In this one because the engine takes a single hook for every tool; guarded by itself,
  // so that a failure of it does not leave the guidelines open.
  on('tool.call', async ($, e, next) => {
    try {
      if (e.agentId !== undefined && (await read($, me))?.isPm) {
        const now = await $.clock.now()
        const held = heldCall(e.agentId, e as unknown as HeldInput, now)
        if (held) return { deny: held === 'late' ? t('waits.held', { min: spentMinutes(e.agentId, now) }) : t('waits.after') }
      }
    } catch {
      // Not known: the call runs.
    }
    const field = WRITING_TOOLS[e.tool]
    const target = field ? (e as unknown as Record<string, unknown>)[field] : undefined
    if (field) await readOptions($)
    // The store did not say which file it is (T-280): asked again now, and only then.
    if (field && isUnanswered('guidelines')) for (const [name, value] of await newlyKept($, ['guidelines'])) await goBy($, name, value)
    if (typeof target !== 'string' || asksForGuidelines(lastOwnPrompt)) return next(e)
    if (!guidelinesOption.trim()) return isUnanswered('guidelines') && looksLikeGuidelines(target) ? { deny: t('guidelines.unreadOption', { path: target }) } : next(e)
    const self = await read($, me).catch(() => null)
    const project = self?.projectPath ?? (await $.session.cwd().then(projectPath, () => null))
    const home = await Promise.resolve($.env.get('USERPROFILE')).then(async found => found ?? (await $.env.get('HOME')) ?? null).catch(() => null)
    const file = guidelinesPath(guidelinesOption, home, project ?? '')
    if (isSameFile(target, file)) return { deny: t('guidelines.locked', { file }) }
    const option = guidelinesOption.trim().replace(/^["']/, '')
    const isStartUnknown = /^~(?=$|[\\/])/.test(option) ? !home : project === null && !/^(?:[a-z]:)?[\\/]/i.test(option)
    if (isStartUnknown && endsLike(option, target)) return { deny: t('guidelines.unsureFile', { path: target, file: option }) }

    return next(e)
  }).catch(($, e, next) => next(e))

  on('prompt.compose', async ($, e, next) => {
    await start($)
    await ensureTools($)
    const composed = await next(e)
    const self = await read($, me)
    // Outside the desktop app the core's hooks hand each turn the same (E2): said once.
    if (!self?.id && (await usesCore($))) return composed
    if (!self?.isPm) {
      // A session of a project with a PM declares its delivery at its end; other projects' sessions hear nothing.
      const ask = await deliveryAsk($)
      if (!self || !ask) return composed
      const rules = await guidelinesSection($, self)
      const quota = await quotaSections($).catch(() => [])

      return {
        sections: [
          ...composed.sections,
          { id: 'project-pm:delivery', text: ask, scope: 'session' as const },
          ...(rules ? [{ id: 'project-pm:guidelines', text: rules, scope: 'session' as const }] : []),
          ...quota,
        ],
      }
    }
    const rules = await guidelinesSection($, self)
    const quota = await quotaSections($).catch(() => [])

    return {
      sections: [
        ...composed.sections,
        { id: 'project-pm:role', text: ROLE(self), scope: 'session' as const },
        ...(rules ? [{ id: 'project-pm:guidelines', text: rules, scope: 'session' as const }] : []),
        ...quota,
      ],
    }
  })

  on('command.run', { command: 'pm' }, async ($, e) => {
    await start($)
    if (/^\s*(off|卸任|取消)\s*$/i.test(e.args)) return { text: await release($) }
    const lang = /^\s*(?:lang|language|語言)(?:\s+(\S+))?\s*$/i.exec(e.args)
    if (lang) return { text: await changeLanguage($, lang[1] ?? '') }
    const rules = /^\s*(?:guidelines?|rules|準則)(?:\s+([\s\S]+))?$/i.exec(e.args)
    if (rules) return { text: await changeGuidelines($, rules[1] ?? '') }
    const context = /^\s*(?:context|上下文|門檻)(?:\s+([\s\S]+))?$/i.exec(e.args)
    if (context) return { text: await changeContext($, context[1] ?? '') }
    const auto = /^\s*(?:auto-?update|自動更新)(?:\s+(\S+))?\s*$/i.exec(e.args)
    if (auto) return { text: await changeAutoUpdate($, auto[1] ?? '') }
    const power = /^\s*(?:power|省電)(?:\s+(\S+))?\s*$/i.exec(e.args)
    if (power) return { text: await changePower($, power[1] ?? '') }
    const version = /^\s*(?:new-?version|新版提醒)(?:\s+(\S+))?\s*$/i.exec(e.args)
    if (version) return { text: await changeNewVersionNotice($, version[1] ?? '') }
    const made = await claimOrSay($)
    if (!made.isDone || made.isAlready) return { text: made.text }

    return { text: made.text, context: [await claimWords($, made, { isSeen: true })] }
  })

  // /board turns the board on and off, and the board stays as the person leaves it. A board left undrawn (opened
  // unasked on a narrow window) is not on yet: /board places it.
  on('command.run', { command: 'board' }, async $ => {
    await start($)
    if ((await $.ui.panes()).some(pane => pane.id === PANE && pane.isPlaced)) {
      // The close itself keeps it closed (ui.close below).
      await $.ui.close({ id: PANE })

      return { text: t('command.boardClosed') }
    }
    const self = await identify($)
    await rememberBoard($, true)
    await openBoard($, self)
    // As the poll's round: nowhere to report once this copy of the module is gone.
    void refresh($, true).catch(() => undefined)
    void newVersionRound($, false).catch(() => undefined)

    return { text: t('command.boardOpened') }
  })

  // The person's close (the pane's close mark or key, the app closing it) and /board's own: the board stays closed
  // until /board. An unload (the engine dropping a pane nothing draws) never reaches the hooks, and a process that
  // ends closes nothing: those come back (ensureBoard).
  on('ui.close', async ($, e, next) => {
    const result = await next(e)
    if (closesBoard(e)) await rememberBoard($, false)

    return result
  })

  // ── Drawing ──

  // Without an answer here the app leaves out a row, or a board, that failed, and says so nowhere (T-309).
  on('ui.render', { component: 'AbovePrompt' }, ($, e, next) => renderBand($, e, () => next(e))).catch(($, e, next) => renderBandPlain($, e, () => next(e), faultOf(next.error)))
  on('ui.render', { component: 'Pane', requestId: PANE }, ($, e) => renderPane($, e)).catch(($, e, next) => renderPanePlain($, e, faultOf(next.error)))
}
