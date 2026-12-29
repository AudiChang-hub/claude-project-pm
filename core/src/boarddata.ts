/**
 * What the board's page asks for, answered in this process: the projects the core keeps, and one project's board. The web
 * board (http.ts) hands it on over HTTP, the board inside Antigravity (antigravity/apps.ts) over MCP; both show the same.
 */
import { createHash } from 'node:crypto'

import { getLang } from '../../hooks/messages'
import { keyFile } from '../../hooks/sessions'
import type { Ctx } from './context'
import { projectRefOf } from './project'
import { allProjects } from './store'
import { boardOf } from './tools'
import type { CoreProject } from './types'
import { VERSION } from './version'

/**
 * Every project the core keeps, and those whose data cannot be read (T-113), each of these under the key asked about
 * (`key`) when that one's file is it, else under its file's name: which project it is stands in the file itself.
 */
async function projectsKept(ctx: Ctx, key: string | null): Promise<{ kept: CoreProject[]; unreadable: { key: string; name: string; message: string }[] }> {
  const { kept, unreadable } = await allProjects(ctx.env)

  return { kept, unreadable: unreadable.map(({ file, name, message }) => ({ key: key && keyFile(key) === file ? key : file, name, message })) }
}

/** The projects to choose from; `key`: the one the page has open. */
export async function projectsData(ctx: Ctx, key: string | null) {
  const { kept, unreadable } = await projectsKept(ctx, key)

  return { lang: getLang(), version: VERSION, unreadable: unreadable.map(({ key, name }) => ({ key, name })), projects: kept.map(p => ({ key: p.key, name: p.name, path: p.path, revision: p.revision ?? 0, open: p.ledger.filter(i => i.status === 'open').length })) }
}

/** A board as JSON text with its tag (the same while nothing changed), or why there is none. `key` null: the first project. */
export type BoardData = { status: 200; text: string; tag: string } | { status: 404 | 500; body: Record<string, unknown> }

/** The board of the project the core keeps under `key`: only a project of its own records, never a path to look at. */
export async function boardData(ctx: Ctx, key: string | null, isIncludingDone: boolean): Promise<BoardData> {
  const { kept, unreadable } = await projectsKept(ctx, key)
  const chosen = kept.find(p => p.key === key) ?? (key ? undefined : kept[0])
  const bad = chosen ? undefined : unreadable.find(p => p.key === key) ?? (key ? undefined : unreadable[0])
  if (bad) return { status: 500, body: { error: 'unreadable', message: bad.message, lang: getLang() } }
  if (!chosen) return { status: 404, body: { error: 'no_project', lang: getLang() } }
  const { json: board } = await boardOf(ctx, projectRefOf(chosen.path), isIncludingDone)
  const text = JSON.stringify({ ...board, lang: getLang() })

  return { status: 200, text, tag: `"${createHash('sha1').update(text).digest('base64url')}"` }
}
