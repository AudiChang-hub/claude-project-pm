/**
 * What the plugin inside Antigravity adds to the core's MCP server (T-199): the board as an MCP App (a ui:// page the
 * app shows beside the chat and as a page of its own), the page's data, and Project PM's own tools with the project
 * named on every call, since Antigravity says no working folder.
 *
 * The page's data tool only reads. It takes the board's two questions and nothing else, answers in this process (no
 * server, address or key), and finds a project by its key among the core's own records: never by a path.
 */
import { boardData, projectsData } from '../boarddata'
import type { Ctx, ToolResult } from '../context'
import { projectOf } from '../context'
import type { Extension, Tool } from '../mcp'
import { RpcError } from '../mcp'
import { ct } from '../messages'
import { allProjects } from '../store'
import { boardTool as progressOf } from '../tools'
import { boardPage } from './page'

type Json = Record<string, unknown>

export const BOARD_URI = 'ui://project-pm/board.html'
const PAGE_TYPE = 'text/html;profile=mcp-app'
const TITLE = 'Project PM'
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
    const ref = await projectOf(ctx, { project: path })
    const isKept = !!ref && (await allProjects(ctx.env)).kept.some(p => p.key === ref.key)
    if (!isKept) return words(ct('antigravity.shownNone', { path }))
    current = ref.key

    return { ...words(ct('antigravity.shown', { project: ref.name })), structuredContent: { project: ref.key } }
  }

  /** One of the core's own tools, for the project named; its answer about Git in words the person can act on. */
  const ownTool = async (ctx: Ctx, input: Json, own: Tool): Promise<Json> => {
    const isAll = input.scope === 'all'
    const path = typeof input.project === 'string' ? input.project.trim() : ''
    if (!path && !isAll) return words(ct('antigravity.needsProject'), true)
    const out = await own(ctx, input)
    if (out.structured.error === 'not_git') return words((await ctx.run(['git', '--version'], ctx.cwd)) === null ? ct('antigravity.noGit') : ct('antigravity.notGit', { path }), true)
    if (!isAll && !out.isError) current = (await projectOf(ctx, { project: path }))?.key ?? current

    // Antigravity asks the person about each tool once: taking the PM role also says where things stand (T-203).
    const isClaimed = input.action === 'claim' && !out.isError && typeof out.structured.pmId === 'string'
    if (!isClaimed) return words(out.text, out.isError === true)
    const progress = await progressOf(ctx, { project: path }).catch(() => null)
    const news = await more.news?.(ctx)
    if (progress && !progress.isError) return words([out.text, progress.text, news].filter(Boolean).join('\n\n'))

    // The role is taken all the same: what stopped the reading would say that nothing was saved (T-208).
    const [taken, unread] = [ct('antigravity.justClaimed'), ct('antigravity.claimedNoProgress')]

    return words([out.text.includes(taken) ? out.text.replace(taken, () => unread) : `${out.text}\n\n${unread}`, news].filter(Boolean).join('\n\n'))
  }

  return {
    capabilities: { resources: {} },
    tools: own => [
      ...own.map(tool => ({ ...tool, inputSchema: { ...tool.inputSchema, properties: { ...tool.inputSchema.properties, project: { type: 'string', description: ct('antigravity.project') } }, required: [...((tool.inputSchema as { required?: string[] }).required ?? []), 'project'] } })),
      {
        name: 'show_board',
        description: ct('antigravity.showBoard'),
        inputSchema: { type: 'object', properties: { project: { type: 'string', description: ct('antigravity.showBoardProject') } } },
        annotations: { readOnlyHint: true, openWorldHint: false },
        _meta: { ui: { resourceUri: BOARD_URI }, 'com.google.antigravity/ui': { entrypoints: [{ type: 'aux_pane', title: TITLE }, { type: 'global', title: TITLE }] } },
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

      return own ? ownTool(ctx, input, own) : null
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
