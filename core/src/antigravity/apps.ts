/**
 * What the plugin inside Antigravity adds to the core's MCP server (T-199): the board as an MCP App (a ui:// page the
 * app shows beside the chat and as a page of its own), the page's data, and Project PM's own tools with the project
 * named on every call, since Antigravity says no working folder.
 *
 * The page's data tool only reads. It takes the board's two questions and nothing else, answers in this process (no
 * server, address or key), and finds a project by its key among the core's own records: never by a path.
 */
import { stat } from 'node:fs/promises'

import { askGit, isNoGit } from '../asked'
import { boardData, projectsData } from '../boarddata'
import type { Ctx, ToolResult } from '../context'
import { projectOf } from '../context'
import type { Extension, Tool } from '../mcp'
import { RpcError } from '../mcp'
import { ct } from '../messages'
import { localRealpath, plainLocalPath } from '../localpath'
import type { ProjectRef } from '../project'
import { allProjects, loadProject } from '../store'
import { boardTool as progressOf, gitNoAnswer, refusedFor, roleText } from '../tools'
import { boardPage } from './page'

type Json = Record<string, unknown>

export const BOARD_URI = 'ui://project-pm/board.html'
const PAGE_TYPE = 'text/html;profile=mcp-app'
const TITLE = 'Project PM'
/** Where the pm tool's answer names the project for the page (src/panel/bridge.js); '' where it has no board yet (T-250). */
const PROJECT_META = 'project-pm/project'
/** For an answer of the pm tool's that comes before any project: else its page shows the first one it knows (T-250). */
const NO_BOARD = { _meta: { [PROJECT_META]: '' } }
/** With it, where the chat puts no question to the person either: the page then does not send them to one (T-252). */
const QUIET_META = 'project-pm/quiet'
const quietly = (key: string) => ({ _meta: { [PROJECT_META]: key, ...(key ? {} : { [QUIET_META]: true }) } })
/** Beside the chat, in the one tab both tools share. */
const ASIDE = { type: 'aux_pane', title: TITLE, tabKey: 'resourceUri' }
/** The page's questions are far shorter: anything longer is not one of them. */
const MAX_ASKED = 4_096
const FIELDS: Record<string, readonly string[]> = { projects: ['ask', 'project'], board: ['ask', 'project', 'done', 'tag'] }

const words = (text: string, isError = false): Json => ({ content: [{ type: 'text', text }], isError })
const data = (status: number, body: unknown, tag = ''): Json => words(JSON.stringify({ status, tag, body }))

/** Whether these are a question of the page's: known fields only, each of its own kind. */
function isAsked(input: Json): boolean {
  const fields = typeof input.ask === 'string' && Object.hasOwn(FIELDS, input.ask) ? FIELDS[input.ask]! : null
  if (!fields || JSON.stringify(input).length > MAX_ASKED) return false

  return Object.entries(input).every(([name, value]) => fields.includes(name) && typeof value === (name === 'done' ? 'boolean' : 'string'))
}

export function antigravityApp(more: { tools: () => Json[]; call: (ctx: Ctx, name: string, input: Json) => Promise<ToolResult | null>; aside: string[]; news?: (ctx: Ctx) => Promise<string> } = { tools: () => [], call: async () => null, aside: [] }): Extension {
  /** The project the chat last named: what a board opened by hand shows first. In memory only. */
  let current: string | null = null

  const boardTool = async (ctx: Ctx, input: Json): Promise<Json> => {
    if (!isAsked(input)) return data(400, { error: 'not_asked' })
    const looking: Ctx = { ...ctx, isReadOnly: true }
    const key = (input.project as string | undefined) || null
    if (input.ask === 'projects') return data(200, { ...(await projectsData(looking, key)), current: current ?? (await latestProject(looking)) })
    const board = await boardData(looking, key, input.done === true)
    if (board.status !== 200) return data(board.status, board.body)

    return board.tag === input.tag ? data(304, null, board.tag) : words(`{"status":200,"tag":${JSON.stringify(board.tag)},"body":${board.text}}`)
  }

  const showBoard = async (ctx: Ctx, input: Json): Promise<Json> => {
    const path = typeof input.project === 'string' ? input.project.trim() : ''
    if (!path) return words(ct('antigravity.shownAny'))
    const asked = await projectOf(ctx, { project: path })
    if (asked.is === 'unknown') {
      // No git that works is told from a folder that is gone by what git says of itself.
      const git = isNoGit(asked) ? await askGit(ctx.run) : asked
      if (git.is === 'unknown') return words(await gitNoAnswer(git, path), true)
      if (git.is === 'none') return words(ct('antigravity.noGit'))
    }
    const ref = asked.is === 'value' ? asked.value : null
    const isKept = !!ref && (await allProjects(ctx.env)).kept.some(p => p.key === ref.key)
    if (!isKept) return words(ct('antigravity.shownNone', { path }))
    current = ref.key

    return { ...words(ct('antigravity.shown', { project: ref.name })), structuredContent: { project: ref.key } }
  }

  /** One of the core's own tools, for the project named; its answer about Git in words the person can act on. */
  const ownTool = async (ctx: Ctx, name: string, input: Json, own: Tool): Promise<Json> => {
    const isPm = name === 'pm'
    // Opened by hand from the app's menu, the PM's tool comes with nothing at all: the board then, and no more (T-229).
    if (isPm && !Object.keys(input).length) return words(ct('antigravity.shownAny'))
    const isAll = input.scope === 'all'
    const path = typeof input.project === 'string' ? input.project.trim() : ''
    // A question to put to the user is no failure: the app would show it under an error (T-230).
    if (!path && !isAll) return { ...words(ct('antigravity.needsProject')), ...(isPm ? quietly('') : {}) }
    const isClaim = isPm && input.action === 'claim'
    // The role stays with the chat the person talks to: a subagent of it has an id of its own (T-224).
    if (isClaim && ctx.isSubagent) return { ...words(ct('antigravity.subagentClaim'), true), ...quietly(await keptKey(ctx, path)) }
    // The PM already: who it is and its rules once more, and nothing is written (T-230).
    const mine = isClaim ? await ownProject(ctx, path) : null
    const from = typeof input.handover_from === 'string' ? input.handover_from.trim() : ''
    const ref = path ? await toldProject(ctx, path) : null
    // `takeOver: true`, the user's yes, is for the PM this chat's last claim was refused for, and for no other (T-252).
    const agreed = input.takeOver === true && !from && ref ? refusedFor(ctx, ref) : undefined
    const ran = await own(ctx, mine ? { action: 'status', project: path } : isPm ? { ...input, take_over_from: agreed, by_mod: undefined } : input)
    // Another chat keeps the role until the user agreed: a question, and no failure (T-230).
    const out = ran.structured.error === 'has_pm' ? { ...ran, isError: false } : ran
    if (out.structured.error === 'not_git' || out.structured.error === 'no_git') {
      const [hasGit, isThere] = [out.structured.error === 'not_git', await isFolder(ctx, path)]

      // Turning Git on is the one question among these.
      return { ...words(hasGit ? ct('antigravity.notGit', { path }) : ct('antigravity.noGit'), !isThere), ...(!isPm ? {} : hasGit && isThere ? NO_BOARD : quietly('')) }
    }
    const found = isAll || out.isError ? null : (ref?.key ?? null)
    // The pm tool's page is told of its project whether the call worked or not: else it may go on showing another (T-250).
    const key = isPm && !isAll ? await keptKey(ctx, path) : found
    current = key || current
    // For the page alone: some clients give the model structuredContent instead of the words, and the PM's rules are words.
    const answer = (parts: (string | undefined)[]): Json => ({ ...words(parts.filter(Boolean).join('\n\n'), out.isError === true), ...(isPm && key !== null ? quietly(key) : {}) })
    if (!isPm) return answer([out.text])
    const text = plainText(ctx, out, input.action, from)
    if (out.isError || out.structured.pmId !== ctx.actor) return answer([text])
    if (!isClaim) return answer([text, ct('antigravity.youArePm')])
    const said = mine ? `${text}\n\n${ct('antigravity.youArePm')}\n\n${roleText(mine, ctx.actor, ctx.app)}` : text

    // Antigravity asks the person about each tool once: taking the PM role also says where things stand (T-203).
    const progress = await progressOf(ctx, { project: path }).catch(() => null)
    const news = await more.news?.(ctx)
    if (progress && !progress.isError) return answer([said, progress.text, news])

    // The role is taken all the same: what stopped the reading would say that nothing was saved (T-208).
    const [taken, unread] = [ct('antigravity.justClaimed'), ct('antigravity.claimedNoProgress')]

    return answer([said.includes(taken) ? said.replace(taken, () => unread) : `${said}\n\n${unread}`, news])
  }

  return {
    capabilities: { resources: {} },
    tools: own => [
      ...own.map(tool => {
        const input = tool.inputSchema as { properties: Json; required?: string[] }
        const { take_over_from: _, ...given } = input.properties
        const properties = { ...given, project: { type: 'string', description: ct('antigravity.project') } }
        const shown = { ...tool, inputSchema: { ...tool.inputSchema, properties, required: [...(input.required ?? []), 'project'] } }
        if (tool.name !== 'pm') return shown

        // The PM's tool carries the board itself, so taking the role brings it with no second question (T-229).
        return {
          ...shown,
          description: ct('antigravity.pm'),
          inputSchema: { ...shown.inputSchema, properties: { ...properties, action: { ...(properties as { action?: Json }).action, description: ct('antigravity.pmAction') }, takeOver: { type: 'boolean', description: ct('antigravity.takeOver') } } },
          _meta: { ui: { resourceUri: BOARD_URI }, 'com.google.antigravity/ui': { entrypoints: [ASIDE] } },
        }
      }),
      {
        name: 'show_board',
        description: ct('antigravity.showBoard'),
        inputSchema: { type: 'object', properties: { project: { type: 'string', description: ct('antigravity.showBoardProject') } } },
        annotations: { readOnlyHint: true, openWorldHint: false },
        _meta: { ui: { resourceUri: BOARD_URI }, 'com.google.antigravity/ui': { entrypoints: [ASIDE, { type: 'global', title: TITLE }] } },
      },
      {
        name: 'board_data',
        description: ct('antigravity.boardData'),
        inputSchema: { type: 'object', properties: { ask: { type: 'string', enum: Object.keys(FIELDS) }, project: { type: 'string' }, done: { type: 'boolean' }, tag: { type: 'string' } }, required: ['ask'], additionalProperties: false },
        annotations: { readOnlyHint: true, openWorldHint: false },
        _meta: { ui: { visibility: ['app'] } },
      },
      ...more.tools(),
    ],
    call: async (ctx, name, input, own) => {
      if (name === 'show_board') return showBoard(ctx, input)
      if (name === 'board_data') return boardTool(ctx, input)
      const out = await more.call(ctx, name, input)
      if (out) return words(out.text, out.isError === true)

      return own ? ownTool(ctx, name, input, own) : null
    },
    method: (method, params) => {
      if (method === 'resources/list') return { resources: [{ uri: BOARD_URI, name: 'Project PM board', mimeType: PAGE_TYPE }] }
      if (method === 'resources/templates/list') return { resourceTemplates: [] }
      if (method !== 'resources/read') return undefined
      if (params.uri !== BOARD_URI) throw new RpcError(-32002, 'Resource not found')

      return { contents: [{ uri: BOARD_URI, mimeType: PAGE_TYPE, text: boardPage(), _meta: { ui: { prefersBorder: false } } }] }
    },
    aside: new Set(['board_data', ...more.aside]),
  }
}

/** The project worked on last, by its work items: shown first where the chat has named none yet. */
async function latestProject(ctx: Ctx): Promise<string | null> {
  const { kept } = await allProjects(ctx.env)
  const at = (p: (typeof kept)[number]) => Math.max(0, ...p.ledger.map(item => Number(item.updatedAt) || 0))

  return kept.length ? kept.reduce((last, p) => (at(p) > at(last) ? p : last)).key : null
}

/** A PM's id as the user reads it (T-224). */
function chatName(ctx: Ctx, id: string): string {
  if (id === ctx.actor) return ct('antigravity.thisChat')
  if (id.startsWith('local_') || id.startsWith('claude-code:')) return ct('antigravity.claudeChat')

  return ct(id.startsWith('antigravity') ? 'antigravity.otherChat' : 'antigravity.toolChat')
}

/** The pm tool's words with no id in them; the ids stay in what the core returns beside them. */
function plainText(ctx: Ctx, out: ToolResult, action: unknown, from: string): string {
  const { error, pmId, before, project } = out.structured as { error?: string; pmId?: string | null; before?: string | null; project?: string }
  const pm = pmId ? chatName(ctx, pmId) : ct('pm.nobody')
  if (error === 'has_pm') return ct('antigravity.hasPm', { project: project!, pm })
  // A release that was refused: its words carry the caller's id, as the one that says it is done does not.
  if (action === 'release' && out.text.includes(ctx.actor)) return ct('antigravity.notPm', { pm })
  let text = out.text
  if (before !== undefined) {
    const old = before && before !== ctx.actor ? before : null
    const said = old ? ct('pm.tookOver', { actor: ctx.actor, project: project!, before: old }) : ct('pm.claimed', { actor: ctx.actor, project: project! })
    text = text.replace(said, () => (old ? ct('antigravity.tookOver', { project: project!, before: chatName(ctx, old) }) : ct('antigravity.claimed', { project: project! })))
  }
  // Too short to be an id: not to be looked for in a sentence.
  for (const id of [ctx.actor, pmId, from]) if (id && id.length >= 8) text = text.replaceAll(id, () => chatName(ctx, id))

  return text
}

/** The project in `path` where git tells it; null where there is none, or no answer: the tool called beside this says which (T-287). */
async function toldProject(ctx: Ctx, path: string): Promise<ProjectRef | null> {
  const asked = await projectOf(ctx, { project: path })

  return asked.is === 'value' ? asked.value : null
}

/** The project in `path` for the page where it has a record, else '': the page can show no other (T-250). */
async function keptKey(ctx: Ctx, path: string): Promise<string> {
  const key = (await toldProject(ctx, path))?.key

  return key && (await allProjects(ctx.env)).kept.some(p => p.key === key) ? key : ''
}

/** Whether `path` names a folder that is there: only then is "no Git yet" a question rather than a failure. */
async function isFolder(ctx: Ctx, path: string): Promise<boolean> {
  const plain = plainLocalPath(path, ctx.cwd)

  return plain !== null && (await localRealpath(plain).then(real => stat(real!)).then(found => found.isDirectory(), () => false))
}

/** The project in `path` when the calling chat is its PM already, or null (also where that cannot be read: the claim then says why). */
async function ownProject(ctx: Ctx, path: string): Promise<ProjectRef | null> {
  const ref = await toldProject(ctx, path)
  const project = ref && (await loadProject(ref, ctx.env).catch(() => null))

  return ref && project?.pmId === ctx.actor && !project.isDismissed ? ref : null
}
