/**
 * `project-pm hook claude-code <event>` (layer 3, docs/design/v1-core.md 7.1): Claude Code runs it on its hook
 * events with the event's JSON on stdin. It writes the session's actor record (its last instruction, task list,
 * background commands, last words), so the board knows where a terminal session stands without the AI reporting;
 * on UserPromptSubmit it hands the turn the PM's delivery ask and the development guidelines; on PreToolUse it keeps
 * the guidelines file from being edited unless the person asked about the guidelines this turn, and after a tool that
 * can write it warns when the file changed anyway (guard.ts: it never puts anything back). A hook never fails
 * the tool's turn: whatever goes wrong, it exits 0 and says nothing. The lock alone does not take a look that failed
 * for a no (T-280): what is, or may be, the guidelines file is refused then, with why; any other file never is.
 */
import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { isAbsolute, join, relative, resolve } from 'node:path'

import { MAX_CHARS, WRITING_TOOLS, asksForGuidelines, guidelinesPath, isSameFile, maybeSameFile, ownWords } from '../../hooks/guidelines'
import { t } from '../../hooks/messages'
import { ANSWER_KEPT, clip, finishedTasks, keepAnswer, planFromTodos } from '../../hooks/sessions'
import { hasWholeList } from '../../hooks/projectfile'
import type { BackgroundTask, Step } from '../../types'
import type { Run } from './host'
import type { GuidelinesSetting } from './guard'
import { GUARDED_TOOLS, alertText, knownSetting, lastPromptAt, markPrompt, rememberSetting, watchGuidelines } from './guard'
import { dataHome, homeOf, run as hostRun } from './host'
import { hostSessionId, isModInstalled } from './mod'
import { NotPlainPathError, NotSeenError, localRealpath, plainLocalPath } from './localpath'
import { ct } from './messages'
import type { ProjectRef } from './project'
import { gitPath, projectByFolders, resolveProject } from './project'
import { RecordShutError, changeActor, loadActor, loadProject, readJsonFile, sleep } from './store'
import type { Actor, CoreProject } from './types'
import { PM_TOOL, REPORT_TOOL, localMinute } from './tools'
import { coreThresholds, transcriptContext } from './quota'
import { effectiveTokens, hasWorkLeft, needsHandoff, tokensText } from '../../hooks/context'
import { trackOf } from './actors'

export type HookInput = {
  session_id?: string
  cwd?: string
  hook_event_name?: string
  prompt?: string
  /** Which prompt is being answered: the same through a turn (a Stop hook that makes it go on too), another in the next. */
  prompt_id?: string
  tool_name?: string
  tool_input?: Record<string, unknown>
  tool_response?: unknown
  tool_use_id?: string
  last_assistant_message?: string
  background_tasks?: unknown
  transcript_path?: string
}

/** What the hook prints for Claude Code to read; null prints nothing. */
export type HookOutput = Record<string, unknown> | null

/**
 * An actor record's extras the hooks keep for themselves: when the turn began, when the person last spoke (a
 * notification starts a turn too), that they asked about the guidelines in the turn now running and which prompt that
 * was (when Claude Code says), and the task tools' ids.
 */
type HookActor = Actor & { spokeAt?: number; askedGuidelinesAt?: number; askedGuidelinesIn?: string; taskIds?: string[] }

/**
 * Whether the person asked about the guidelines in the turn this event belongs to (T-107). Another prompt's id is
 * another turn's, also where no UserPromptSubmit came before it. Stop does not end it: another Stop hook may make the
 * same turn go on, so the next prompt ends it.
 */
function isAskedNow(actor: HookActor | null, input: HookInput): boolean {
  if (!actor?.askedGuidelinesAt) return false

  return !actor.askedGuidelinesIn || !input.prompt_id || actor.askedGuidelinesIn === input.prompt_id
}

/**
 * isAskedNow for the lock and the check after a tool (T-118). Where no ids tell the turns apart, an agreement from
 * before the last prompt the guard knows of is over too: that prompt could not end it in a record it could not change.
 */
async function isAgreedNow(id: string, actor: HookActor | null, input: HookInput, env: NodeJS.ProcessEnv): Promise<boolean> {
  if (!isAskedNow(actor, input)) return false
  if (actor?.askedGuidelinesIn && input.prompt_id) return true

  return (await lastPromptAt(id, env)) <= (actor?.askedGuidelinesAt ?? 0)
}

const TITLE_CHARS = 60

export async function runHook(tool: string, event: string, input: HookInput, env: NodeJS.ProcessEnv = process.env, now = Date.now(), run: Run = hostRun): Promise<HookOutput> {
  const session = input.session_id?.trim()
  if (!session || !/^[\w-]+$/.test(session)) return null
  const desktop = hostSessionId(env)
  // A desktop session with the mod installed: the mod keeps its record and hands its turns the delivery ask and the
  // guidelines (prompt.compose), so the hooks stand aside rather than say it all twice (E2).
  if (desktop && isModInstalled({ env, home: homedir() })) return null
  // In the desktop app the session's own id (local_…), as the mod and the core's MCP server name it.
  const id = desktop ?? `${tool}:${session}`
  const cwd = input.cwd || process.cwd()
  const ref = event === 'PreToolUse' ? await projectToLock(cwd, run) : await resolveProject(cwd, run)
  // A folder outside git has no ledger and no board: nothing to keep.
  if (!ref) return null
  const base = (old: Actor | null): HookActor => ({ ...(old ?? { id, tool, title: '', cwd, lastSeenAt: now }), id, tool, cwd: old?.cwd ?? cwd, projectKey: ref.key, lastSeenAt: now })
  switch (event) {
    case 'UserPromptSubmit':
      return promptSubmit(id, ref, input, env, now, base, run)
    case 'PostToolUse':
      await postToolUse(id, input, env, now, base)
      return guardAfter(id, ref, input, env, now, run)
    case 'PreToolUse':
      return preToolUse(id, ref, input, env, run)
    case 'Stop':
    case 'SubagentStop':
      if (event === 'Stop') await stop(id, input, env, now, base)
      // A change made after the turn's last tool (a background command, say) is caught before the person speaks again.
      return guardAfter(id, ref, input, env, now, run, true)
    default:
      return null
  }
}

/**
 * The project, or why its data cannot be read (T-113). Whether it has a PM is not known then, so the guidelines stay
 * locked and watched as in one that has: a damaged file never switches them off in silence.
 */
async function projectOrWhy(ref: ProjectRef, env: NodeJS.ProcessEnv): Promise<{ project: CoreProject; why: null } | { project: null; why: string }> {
  try {
    return { project: await loadProject(ref, env), why: null }
  } catch (err) {
    return { project: null, why: err instanceof Error ? err.message : String(err) }
  }
}

/**
 * changeActor for a hook (T-118): a session's record that cannot be opened, or not written, costs it neither the
 * hook's answer nor the checks after it. The hook goes on in memory with what the record holds, or an empty one where
 * that cannot be read; nothing is written, and `shut` says why.
 */
async function noteActor(id: string, change: (old: Actor | null) => Actor, env: NodeJS.ProcessEnv): Promise<{ actor: Actor; shut: string | null }> {
  try {
    return { actor: await changeActor(id, change, env), shut: null }
  } catch (err) {
    if (!(err instanceof RecordShutError)) throw err
    if (env.PROJECT_PM_DEBUG) process.stderr.write(`project-pm hook: ${err.message}\n`)

    return { actor: change(err.old), shut: err.message }
  }
}

async function promptSubmit(id: string, ref: ProjectRef, input: HookInput, env: NodeJS.ProcessEnv, now: number, base: (old: Actor | null) => HookActor, run: Run): Promise<HookOutput> {
  const prompt = input.prompt ?? ''
  // A notification or another session's message wakes the turn; it is not the person's instruction.
  const isOwn = !prompt.trimStart().startsWith('<')
  // For the guidelines, told closely: a message of the person's may begin with a pasted tag, and another session's
  // message begins with words.
  const words = ownWords(prompt)
  const finished = new Set(finishedTasks(prompt))
  const noted = await noteActor(
    id,
    old => {
      const next = base(old) as HookActor
      next.state = 'running'
      next.promptAt = now
      if (isOwn) {
        next.lastPrompt = clip(prompt, 500)
        if (!next.title) next.title = clip(prompt.replace(/\s+/g, ' ').trim(), TITLE_CHARS)
      }
      if (words !== null) next.spokeAt = now
      // Their agreement lasts for the turn they gave it in (T-107): any other prompt ends it, except a notice Claude
      // Code delivers into that very turn.
      if (words !== null && asksForGuidelines(words)) {
        next.askedGuidelinesAt = now
        if (input.prompt_id) next.askedGuidelinesIn = input.prompt_id
        else delete next.askedGuidelinesIn
      } else if (words !== null || !input.prompt_id || next.askedGuidelinesIn !== input.prompt_id) {
        delete next.askedGuidelinesAt
        delete next.askedGuidelinesIn
      }
      if (finished.size && next.background) next.background = next.background.filter(task => !finished.has(task.id))

      return next
    },
    env,
  )
  const me = noted.actor as HookActor
  // An agreement from an earlier turn still stands in a record that cannot be changed now: marked as over beside it.
  if (noted.shut) await markPrompt(id, env, now).catch(() => {})
  const { project, why } = await projectOrWhy(ref, env)
  if (project && !project.pmId) return null
  const parts: string[] = why ? [ct('hook.projectUnreadable', { why })] : []
  if (noted.shut) parts.push(ct('hook.recordShut', { why: noted.shut }))
  // The person speaking: the guidelines file as it is now is where this session's turn starts from (guard.ts). A
  // notification waking the turn is not the person: what changed since the session's last look is judged first, as of
  // the person's last word.
  const alert = await guidelinesSetting(ref, env, run)
    .then(async setting => {
      if (words !== null) await rememberSetting(ref, setting, env)

      return watchGuidelines(ref, id, setting, words !== null, isAskedNow(me, input), env, now)
    })
    .catch(() => null)
  if (alert) parts.push(warningText(alert))
  const isPm = project?.pmId === id
  if (project && !isPm && !project.isDismissed) parts.push(t('role.delivery', { project: ref.name, tool: REPORT_TOOL, template: t('handover.template') }), ct('hook.actorHint', { actor: id }))
  // The PM's rules came with its claim alone, and a compaction leaves a summary of them (T-124): where to read them.
  if (isPm) parts.push(ct('hook.pmRules', { project: ref.name, tool: PM_TOOL }))
  // Past the hand-over threshold with work left (T-48): asked to hand over, as the mod asks a desktop session. Not
  // while its record cannot be opened or written: how full the context is, and whether the work was reported done, may
  // be missing there or out of date.
  if (project && !isPm && !project.isDismissed && !noted.shut && me.context) {
    const { handoff } = await coreThresholds(env)
    const track = trackOf(me)
    if (needsHandoff(me.context, track, handoff, hasWorkLeft(id, track, project.ledger))) {
      parts.push(t('context.handoffAsk', { tokens: tokensText(effectiveTokens(me.context, track)), threshold: tokensText(handoff), template: t('handover.template') }))
    }
  }
  const found = await readGuidelines(ref, env, run)
  if (found && 'text' in found) {
    parts.push(t('guidelines.section', { file: found.file, project: ref.name }))
    if (isPm) parts.push(t('guidelines.pm'))
    parts.push(found.text)
    if (found.isClipped) parts.push(t('guidelines.clipped', { max: MAX_CHARS, file: found.file }))
  }
  if (!parts.length) return null

  return { hookSpecificOutput: { hookEventName: 'UserPromptSubmit', additionalContext: parts.join('\n\n') } }
}

async function postToolUse(id: string, input: HookInput, env: NodeJS.ProcessEnv, now: number, base: (old: Actor | null) => HookActor) {
  const name = input.tool_name ?? ''
  const args = input.tool_input ?? {}
  const answer = (input.tool_response ?? {}) as Record<string, unknown>
  if (name === 'TodoWrite') {
    // A whole new list: the task tools' ids belong to the steps it takes the place of (T-134).
    await noteActor(id, old => ({ ...base(old), plan: planFromTodos(args.todos), planAt: now, taskIds: undefined }), env)
  } else if (name === 'TaskCreate') {
    const task = (answer.task ?? {}) as { id?: unknown; subject?: unknown }
    const subject = typeof args.subject === 'string' ? args.subject : typeof task.subject === 'string' ? task.subject : ''
    if (!subject) return
    await noteActor(
      id,
      old => {
        const next = base(old) as HookActor
        const before = next.plan ?? []
        next.plan = [...before, { content: subject, status: 'pending' }]
        // Each id at its step's place; a step TodoWrite wrote has none (''). Where the list it wrote was empty, one after
        // the ids says that it wrote it (stepsLost, T-135).
        const ids = [...before.map((_, i) => next.taskIds?.[i] ?? ''), String(task.id ?? next.plan.length)]
        next.taskIds = hasWholeList(next) && !ids.includes('') ? [...ids, ''] : ids
        next.planAt = now

        return next
      },
      env,
    )
  } else if (name === 'TaskUpdate') {
    const taskId = String(args.taskId ?? '')
    const status = args.status
    await noteActor(
      id,
      old => {
        const next = base(old) as HookActor
        const at = taskId ? (next.taskIds ?? []).indexOf(taskId) : -1
        const plan: Step[] = [...(next.plan ?? [])]
        if (at < 0 || !plan[at]) return next
        if (status === 'deleted') {
          plan.splice(at, 1)
          next.taskIds = (next.taskIds ?? []).filter((_, i) => i !== at)
        } else if (status === 'pending' || status === 'in_progress' || status === 'completed') plan[at] = { ...plan[at]!, status }
        if (typeof args.subject === 'string' && plan[at] && status !== 'deleted') plan[at] = { ...plan[at]!, content: args.subject }
        next.plan = plan
        next.planAt = now

        return next
      },
      env,
    )
  } else if (name === 'Bash' && args.run_in_background === true) {
    const taskId = typeof answer.backgroundTaskId === 'string' ? answer.backgroundTaskId : input.tool_use_id
    if (!taskId) return
    const label = clip(String(args.description || args.command || ''), 80)
    await noteActor(id, old => {
      const next = base(old)
      const task: BackgroundTask = { id: taskId, label, at: now }

      return { ...next, background: [...(next.background ?? []).filter(b => b.id !== taskId), task] }
    }, env)
  }
}

/**
 * After a tool that can write, or when a turn stops (T-39 2): the guidelines setting and file now compared with what
 * this session's turn started from. Changed without the person agreeing to a guidelines change this turn (the file,
 * or the setting: turned off, another file, git no longer tracking it): the model is told and the board lists it.
 * Nothing is put back; a new setting's file is not compared with the old one. When a turn stops nothing is told to the
 * model: the board lists it, or the person is shown it where the board's list cannot be written.
 */
async function guardAfter(id: string, ref: ProjectRef, input: HookInput, env: NodeJS.ProcessEnv, now: number, run: Run, isStop = false): Promise<HookOutput> {
  if (!isStop && !GUARDED_TOOLS.has(input.tool_name ?? '')) return null
  const { project } = await projectOrWhy(ref, env)
  if (project && !project.pmId) return null
  const setting = await guidelinesSetting(ref, env, run).catch(() => null)
  if (!setting) return null
  const actor = (await loadActor(id, env).catch(() => null)) as HookActor | null
  const alert = await watchGuidelines(ref, id, setting, false, await isAgreedNow(id, actor, input, env), env, now).catch(() => null)
  if (!alert) return null
  // At a turn's end the board says it. Where its list could not take it in, the person is told at once: their next
  // message starts a new turn from the file as it is, and nothing would say it then (T-120).
  if (isStop) return alert.isUnlisted ? { systemMessage: alertText(alert, localMinute(now), who => actor?.title || who) + ct('board.guidelinesUnlisted') } : null

  return { hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext: warningText(alert) } }
}

/** A guidelines warning as the model is told it, with a word where the board does not list it (T-120). */
const warningText = (alert: NonNullable<Awaited<ReturnType<typeof watchGuidelines>>>) => alertText(alert) + (alert.isUnlisted ? ct('guidelines.unlisted') : '')

async function stop(id: string, input: HookInput, env: NodeJS.ProcessEnv, now: number, base: (old: Actor | null) => HookActor) {
  const said = input.last_assistant_message ?? ''
  // The context the turn left (T-48): the CLI has no mod to record it, so the transcript's tail says it.
  const tokens = await transcriptContext(input.transcript_path)
  await noteActor(
    id,
    old => {
      const next = base(old) as HookActor
      next.state = 'idle'
      next.turnAt = now
      next.lastAnswer = keepAnswer(said, ANSWER_KEPT)
      next.ask = null
      if (tokens !== null) next.context = { tokens, at: now }
      // A report from before this turn began spoke of the work as it stood then (the mod drops it the same way). When it
      // was made stays: steps lost before it hold nothing any more (stepsLost, T-134).
      if (next.report && (next.reportAt ?? 0) < (next.promptAt ?? 0)) delete next.report
      // Claude Code says which background commands still run; an empty list settles every one it had.
      if (Array.isArray(input.background_tasks)) {
        const running = new Set(input.background_tasks.map(task => String((task as { id?: unknown })?.id ?? task)))
        next.background = (next.background ?? []).filter(task => running.has(task.id))
      }

      return next
    },
    env,
  )
}

async function preToolUse(id: string, ref: ProjectRef, input: HookInput, env: NodeJS.ProcessEnv, run: Run): Promise<HookOutput> {
  const field = WRITING_TOOLS[input.tool_name ?? '']
  if (!field) return null
  const target = input.tool_input?.[field]
  if (typeof target !== 'string') return null
  const { project, why } = await projectOrWhy(ref, env)
  if (project && !project.pmId) return null
  // Asked about this turn: the lock stands aside, and nothing about the target need be looked up.
  const actor = (await loadActor(id, env).catch(() => null)) as HookActor | null
  if (await isAgreedNow(id, actor, input, env)) return null
  const reason = await whyLocked(ref, target, input.cwd || ref.cwd, env, run)
  if (!reason) return null

  return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: why ? `${reason}\n\n${ct('hook.projectUnreadable', { why })}` : reason } }
}

/** The project the lock goes by: as git tells it, and where git did not answer, as the folders themselves do (T-280). */
async function projectToLock(cwd: string, run: Run): Promise<ProjectRef | null> {
  let isUnanswered = false
  const ref = await resolveProject(cwd, async (argv, folder, timeoutMs) => {
    const said = await run(argv, folder, timeoutMs)
    if (said === null) isUnanswered = true

    return said
  })

  return isUnanswered ? ((await projectByFolders(cwd)) ?? ref) : ref
}

/** How long the lock waits before each further look at what could not be read: a program holds a file for a moment. */
const LOOK_WAITS_MS: readonly number[] = [20, 80]

/**
 * The files one of the two settings (the project's, the person's) names as the guidelines. `unread` is its settings file
 * where that cannot be read: `files` are then those it may name, and with `isAnyName` nothing at all is known of them.
 */
type Named = { files: string[]; unread: string | null; isAnyName: boolean }

/**
 * Why a write to `target` is refused, or null when it is not the guidelines file. Only the settings are read for every
 * write, and git is asked only about a target that one of them names: however slow or broken git or a settings file is,
 * any other file is written as ever, with no more wait (T-280).
 */
async function whyLocked(ref: ProjectRef, target: string, cwd: string, env: NodeJS.ProcessEnv, run: Run): Promise<string | null> {
  const [project, mine] = await Promise.all([projectNames(ref, env), userNames(ref, env)])
  const where = onceSeen(target, cwd)
  const inProject = await matchOf(project, target, where)
  const inMine = await matchOf(mine, target, where)
  if (!inProject && !inMine) return null
  const why = ({ file, which }: Match, unread: string | null) => {
    if (which === 'unplain') return t('guidelines.remote', { path: target, file })
    if (unread) return t('guidelines.unsureSetting', { setting: unread, file: target })

    return which === 'maybe' ? t('guidelines.unsureFile', { path: target, file }) : t('guidelines.locked', { file })
  }
  if (project.unread) {
    if (inProject) return why(inProject, project.unread)
  } else if (project.files[0]) {
    // The project's file is the guidelines only when git tracks it; else the person's own is.
    const own = await isProjectsOwn(project.files[0], ref, run)
    if (own === 'yes') return inProject && why(inProject, null)
    if (own !== 'no') {
      const hit = (inProject ?? inMine)!

      return hit.which === 'unplain' ? why(hit, null) : own === 'unanswered' ? t('guidelines.unsureGit', { file: target }) : t('guidelines.unsureFile', { path: target, file: hit.file })
    }
  }

  return inMine && why(inMine, mine.unread)
}

/** A settings file's JSON (null: there is none), or its text, as far as it can be read, where it is not JSON. */
async function readSettings(file: string): Promise<{ value: { guidelines?: unknown } | null } | { text: string }> {
  for (let look = 0; ; look++) {
    let text = ''
    try {
      text = await readFile(file, 'utf8')

      return { value: JSON.parse(text.replace(/^\uFEFF/, '')) as { guidelines?: unknown } | null }
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return { value: null }
      if (look === LOOK_WAITS_MS.length) return { text }
    }
    await sleep(LOOK_WAITS_MS[look]!)
  }
}

/** localRealpath for the lock: strict, and looked at again a moment later where it could not be told. */
async function seenPath(path: string, cwd?: string): Promise<string | null> {
  for (let look = 0; ; look++) {
    try {
      return await localRealpath(path, cwd, true)
    } catch (err) {
      if (!(err instanceof NotSeenError) || look === LOOK_WAITS_MS.length) throw err
    }
    await sleep(LOOK_WAITS_MS[look]!)
  }
}

/** What a setting's `guidelines` names, as `toFile` reads it; nothing where it names none. */
const namedIn = (value: unknown, toFile: (path: string) => string | null): string[] => {
  const file = typeof value === 'string' && value.trim() ? toFile(value) : null

  return file ? [file] : []
}

/** The files a settings file that is not JSON may name: what its text still says, and the setting known last. */
async function maybeNamed(file: string, text: string, from: 'project' | 'user', ref: ProjectRef, env: NodeJS.ProcessEnv, toFile: (path: string) => string | null): Promise<Named> {
  const known = await knownSetting(ref, env)
  const files = [...text.matchAll(/"guidelines"\s*:\s*("(?:[^"\\\r\n]|\\.)*")/g)].flatMap(([, value]) => {
    try {
      return namedIn(JSON.parse(value!), toFile)
    } catch {
      return []
    }
  })
  if (known?.from === from) files.push(known.file)

  return { files, unread: file, isAnyName: !files.length && !known }
}

/** What the project's .project-pm.json names (projectNamed), whether or not git tracks it. */
async function projectNames(ref: ProjectRef, env: NodeJS.ProcessEnv): Promise<Named> {
  const file = join(ref.path, '.project-pm.json')
  const toFile = (path: string) => projectGuidelinesFile(path, ref.path)
  // The repository's own file: a link there may lead to another machine, and is not followed then.
  const settings = await seenPath(file).then(
    async real => (real ? readSettings(real) : { value: null }),
    () => ({ text: '' }),
  )

  return 'text' in settings ? maybeNamed(file, settings.text, 'project', ref, env, toFile) : { files: namedIn(settings.value?.guidelines, toFile), unread: null, isAnyName: false }
}

/** What the person's own config.json names (userNamed). */
async function userNames(ref: ProjectRef, env: NodeJS.ProcessEnv): Promise<Named> {
  const file = join(dataHome(env), 'config.json')
  const toFile = (path: string) => guidelinesPath(path, homeOf(env).replace(/\\/g, '/'), ref.path.replace(/\\/g, '/'))
  const settings = await readSettings(file)

  return 'text' in settings ? maybeNamed(file, settings.text, 'user', ref, env, toFile) : { files: namedIn(settings.value?.guidelines, toFile), unread: null, isAnyName: false }
}

/**
 * Whether the file a project names is its guidelines, by projectNamed's and readGuidelines' test: tracked, really inside
 * the repository, not in .git. Where that cannot be told now: git did not answer, or the file could not be looked up.
 */
async function isProjectsOwn(named: string, ref: ProjectRef, run: Run): Promise<'yes' | 'no' | 'unanswered' | 'unseen'> {
  const said = (tracked: boolean | null) => (tracked === null ? 'unanswered' : tracked ? 'yes' : 'no')
  const tracked = said(await trackedBy(named, ref.path, run))
  if (tracked !== 'yes') return tracked
  let real: string
  let repo: string
  try {
    real = (await seenPath(named)) ?? named
    repo = (await seenPath(ref.path)) ?? ref.path
  } catch (err) {
    return err instanceof NotPlainPathError ? 'no' : 'unseen'
  }
  if (!isInside(real, repo) || isInGit(real, repo)) return 'no'

  return gitPath(repo, real) === gitPath(ref.path, named) ? 'yes' : said(await trackedBy(real, repo, run))
}

/** Which of a setting's files a target is, and how sure that is; `file` is the target itself where no file is known. */
type Match = { file: string; which: 'same' | 'unplain' | 'maybe' }

type Seen = { at: string | null; real: () => Promise<string | null> }

/** Where a tool's target is (plainLocalPath), and where that really is, looked up once and only when asked. */
function onceSeen(target: string, cwd: string): Seen {
  const at = plainLocalPath(target, cwd)
  let real: Promise<string | null> | null = null

  return { at, real: () => (real ??= seenPath(at!)) }
}

async function matchOf(named: Named, target: string, where: Seen): Promise<Match | null> {
  for (const file of named.files) {
    const which = await isGuidelinesFile(file, target, where)
    if (which !== 'other') return { file, which }
  }

  // Nothing is known of what the setting names: a file called guidelines may well be it.
  return named.isAnyName && asksForGuidelines(target.split(/[\\/]/).pop()!) ? { file: target, which: 'maybe' } : null
}

/**
 * Whether a tool's target is the guidelines file: written the same way, or the same file on disk however it is written
 * (an 8.3 short name such as C:\Users\RUNNER~1, a folder link, a subst drive, a path relative to the session's folder).
 * Git gives the repository's folder in one spelling and a tool may use another, so names alone let the lock be passed.
 *
 * `unplain` when the target is not a plain path on this machine's disks (plainLocalPath: \\host\share, \\?\…, a device
 * name, C:x, a stream) or a link on the way leads to one: looking it up could connect to another host before the
 * person allowed anything (localpath.ts), so it is never looked up, and since it cannot be told apart from the
 * guidelines file (\\localhost\C$\… is this machine's own disk), the lock refuses it.
 *
 * `maybe` when where one of the two really is cannot be told now (T-280) and it may be the guidelines file: the target
 * goes through a link that cannot be checked, or its name is that file's, or a short one. Another name is another file.
 */
async function isGuidelinesFile(guidelines: string, target: string, where: Seen): Promise<'same' | 'other' | 'unplain' | 'maybe'> {
  if (isSameFile(guidelines, target.replace(/\\/g, '/'))) return 'same'
  if (where.at === null) return 'unplain'
  if (isSameFile(guidelines, where.at.replace(/\\/g, '/'))) return 'same'
  const unsure = (path: string) => (maybeSameFile(guidelines, path) ? 'maybe' : 'other')
  let real: string | null
  try {
    real = await where.real()
  } catch (err) {
    if (err instanceof NotPlainPathError) return 'unplain'

    return err instanceof NotSeenError && err.isLink ? 'maybe' : unsure(where.at)
  }
  try {
    const own = await seenPath(guidelines)

    return !!own && !!real && isSameFile(own, real) ? 'same' : 'other'
  } catch (err) {
    // The guidelines file is the person's or the repository's: one that is not a plain local path is matched by its name
    // alone, above.
    return err instanceof NotPlainPathError ? 'other' : unsure(real ?? where.at)
  }
}

/**
 * The guidelines file a project's .project-pm.json names, or null when it is not a plain path inside the repository.
 * That file is committed with the code, so whoever can commit could aim it at ~/.aws/credentials and have it read
 * into every turn: no absolute path (C:\, C:x, /, \, \\server), no ~, no .. anywhere, nothing in .git, and the result
 * inside `repo`.
 */
export function projectGuidelinesFile(value: string, repo: string): string | null {
  const path = value.trim().replace(/^["']|["']$/g, '')
  if (!path || path.startsWith('~') || /^[a-z]:/i.test(path) || /^[\\/]/.test(path) || isAbsolute(path)) return null
  if (path.split(/[\\/]+/).includes('..')) return null
  const file = resolve(repo, path)

  return isInside(file, repo) && !isInGit(file, repo) ? file : null
}

function isInside(file: string, folder: string): boolean {
  const rel = relative(resolve(folder), resolve(file))

  return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel)
}

/**
 * Whether `file` is in the repository's .git folder, or might be. Windows drops a name's trailing dots and spaces and
 * ignores case, so ".git." and ".GIT " are .git there; macOS ignores case by default, so ".GIT" is .git there. Read the
 * same way on every system (CI run 44716640045: on Linux and macOS ".GIT./config" and ".GIT/config" got through): a
 * folder that only looks like .git, on a system where it is not, is refused too, which costs nothing.
 */
function isInGit(file: string, repo: string): boolean {
  const first = relative(resolve(repo), resolve(file)).split(/[\\/]+/)[0] ?? ''

  return first.replace(/[. ]+$/, '').toLowerCase() === '.git'
}

/** Whether git tracks `file` (in its index): a .env, an ignored file or one never added is not the project's. */
async function isTracked(file: string, repo: string, run: Run): Promise<boolean> {
  return (await trackedBy(file, repo, run)) === true
}

/** Whether git tracks `file`; null when git did not answer (it failed, or took too long). */
async function trackedBy(file: string, repo: string, run: Run): Promise<boolean | null> {
  // As git names it: a backslash is a separator only on Windows (T-39 QA6).
  const rel = gitPath(repo, file)
  // Literal: a name with * or : in it is that name, not a pattern matching some other file git tracks. -z: each name as
  // it is, ended by NUL; without it git quotes and escapes a name with " or \, a control character, or (core.quotepath,
  // on by default) any non-ASCII letter, so 開發準則.md was never found tracked (CI run 44716640045, `say "hi".md`).
  const listed = await run(['git', '--literal-pathspecs', 'ls-files', '-z', '--', rel], repo)
  if (listed === null) return null

  return listed.split('\0').some(name => name === rel)
}

/** A guidelines setting that could not be read: why. */
class SettingError extends Error {
  constructor(readonly reason: 'git' | 'corrupt' | 'notPlain') {
    super(reason)
  }
}

/**
 * The file a project's .project-pm.json names, when it is a plain path inside the repository that git tracks by that
 * name; null otherwise. Where a link there leads is not looked at here. Throws SettingError when it cannot be told:
 * .project-pm.json is not a plain local path or not JSON, or git does not answer.
 */
async function projectNamed(ref: ProjectRef, run: Run): Promise<string | null> {
  // .project-pm.json is the repository's: a committed link there may lead to another machine.
  const settings = await localRealpath(join(ref.path, '.project-pm.json')).catch(err => {
    throw new SettingError(err instanceof NotPlainPathError ? 'notPlain' : 'corrupt')
  })
  const fromProject = settings
    ? await readJsonFile<{ guidelines?: unknown }>(settings).catch(() => {
        throw new SettingError('corrupt')
      })
    : null
  if (typeof fromProject?.guidelines !== 'string' || !fromProject.guidelines.trim()) return null
  const named = projectGuidelinesFile(fromProject.guidelines, ref.path)
  if (!named) return null
  const tracked = await trackedBy(named, ref.path, run)
  if (tracked === null) throw new SettingError('git')

  return tracked ? named : null
}

/**
 * The file the person's own ~/.project-pm/config.json names (any path; nothing about it is looked up here). `~` is the
 * env's home folder (homeOf), as the mod reads it (hooks/guidelines.ts), where config.json itself is found (T-54).
 */
async function userNamed(ref: ProjectRef, env: NodeJS.ProcessEnv): Promise<string | null> {
  const fromUser = await readJsonFile<{ guidelines?: unknown }>(join(dataHome(env), 'config.json')).catch(() => {
    throw new SettingError('corrupt')
  })
  if (typeof fromUser?.guidelines !== 'string' || !fromUser.guidelines.trim()) return null

  return guidelinesPath(fromUser.guidelines, homeOf(env).replace(/\\/g, '/'), ref.path.replace(/\\/g, '/'))
}

/**
 * The guidelines setting the after-the-fact check watches (guard.ts): the file the project names (by its name,
 * wherever a link there now leads, so a file swapped for a link is noticed rather than passed over), else the person's
 * own, else none; or unreadable, with why, so that a setting nobody can read is a change too, not "none".
 */
export async function guidelinesSetting(ref: ProjectRef, env: NodeJS.ProcessEnv = process.env, run: Run = hostRun): Promise<GuidelinesSetting> {
  try {
    const named = await projectNamed(ref, run)
    if (named) return { from: 'project', file: named }
    const mine = await userNamed(ref, env)

    return mine ? { from: 'user', file: mine } : { from: 'none' }
  } catch (err) {
    return { from: 'unreadable', reason: err instanceof SettingError ? err.reason : 'corrupt' }
  }
}

/**
 * The development guidelines file: `guidelines` in the project's .project-pm.json (a file git tracks inside the
 * repository, not in .git, where a link leads checked too), else in ~/.project-pm/config.json (the person's own: any
 * plain local path). `real` is where the file really is, the one read. Nothing is read through a path that is not a
 * plain local path or a link that leads to one (localpath.ts): .project-pm.json, the file it names, the person's file.
 */
export async function readGuidelines(ref: ProjectRef, env: NodeJS.ProcessEnv = process.env, run: Run = hostRun): Promise<{ file: string; real: string; text: string; isClipped: boolean } | { file: string; real?: string; error: string } | null> {
  let file: string | null = null
  const named = await projectNamed(ref, run).catch(() => null)
  if (named) {
    // A link committed in the repository may lead anywhere: where it really goes must be inside too, and not in .git.
    // One that leads off this machine's disks (\\host\share) is refused unfollowed: following it connects there.
    const real = await localRealpath(named).then(
      found => found ?? named,
      () => null,
    )
    const repo = real && (await localRealpath(ref.path).then(
      found => found ?? ref.path,
      () => null,
    ))
    // Only what the project keeps in git: never a .env or another file the person keeps beside the code. Both the
    // name (projectNamed) and the file it really is: a committed link (RULES.md -> .env) is tracked, the file it leads
    // to may not be.
    if (real && repo && isInside(real, repo) && !isInGit(real, repo) && (await isTracked(real, repo, run))) file = named
  }
  if (!file) file = await userNamed(ref, env).catch(() => null)
  if (!file) return null
  const failed = (err: unknown) => (err instanceof Error ? err.message : String(err))
  // The person's file may be named relative to the project, through a link the repository holds: checked the same.
  let real: string | null
  try {
    real = await localRealpath(file)
  } catch (err) {
    return { file, error: failed(err) }
  }
  if (!real) return { file, error: 'not found' }
  // From here `real` is where the file is, or would be: an empty or missing file is still the one named.
  try {
    const text = (await readFile(real, 'utf8')).replace(/^\uFEFF/, '').trim()
    if (!text) return { file, real, error: 'empty' }

    return text.length <= MAX_CHARS ? { file, real, text, isClipped: false } : { file, real, text: text.slice(0, MAX_CHARS), isClipped: true }
  } catch (err) {
    return { file, real, error: failed(err) }
  }
}

/** Reads the event from stdin, runs the hook and prints its answer; never fails the tool. */
export async function hookMain(tool: string, event: string): Promise<number> {
  try {
    const chunks: Buffer[] = []
    for await (const chunk of process.stdin) chunks.push(chunk as Buffer)
    const input = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}') as HookInput
    const out = await runHook(tool, event || input.hook_event_name || '', input)
    if (out) process.stdout.write(`${JSON.stringify(out)}\n`)
  } catch (err) {
    if (process.env.PROJECT_PM_DEBUG) process.stderr.write(`project-pm hook: ${err instanceof Error ? err.message : String(err)}\n`)
  }

  return 0
}

