/** What every tool call carries: who calls, from where, and the host it runs on (so tests can stand in for git and gh). */
import type { Facts } from './facts'
import { newFacts } from './facts'
import type { Run } from './host'
import { run as hostRun } from './host'
import { localRealpath, plainLocalPath } from './localpath'
import { initLang } from './messages'
import type { Answer } from './asked'
import type { ProjectRef } from './project'
import { askProject } from './project'

export type Ctx = {
  /** The calling session's actor id (1.5). */
  actor: string
  /** Its tool: claude-code, or mcp for a client that does not name itself. */
  tool: string
  /** The folder the connection works in: a tool's `project` overrides it. */
  cwd: string
  env: NodeJS.ProcessEnv
  run: Run
  now: () => number
  facts: Facts
  /** The PM each chat's last claim was refused for, by chat and project (pmTool, T-252); gone with the connection. */
  refused: Map<string, string>
  /** The folders the MCP client says it works in (roots/list), when it says: they come before `cwd` (3.1). */
  roots?: () => Promise<string[]>
  /** The app this program runs in as its plugin (T-199): what is said of Claude Code is said of that app's chat then. */
  app?: 'antigravity'
  /** A subagent's call (T-224): it is never the PM. */
  isSubagent?: boolean
  /** Only looks: what the core would keep up in the data files by itself is left for the next change (T-199). */
  isReadOnly?: boolean
}

/** What a tool answers: the words for the model, the same as JSON for programs, and whether the core itself failed. */
export type ToolResult = { text: string; structured: Record<string, unknown>; isError?: boolean }

export function newCtx(part: Partial<Ctx> & { actor: string; tool: string }): Ctx {
  const run = part.run ?? hostRun
  const now = part.now ?? Date.now
  initLang(part.env ?? process.env)

  return { cwd: process.cwd(), env: process.env, facts: newFacts(run, now), refused: new Map(), ...part, run, now }
}

/**
 * The project a call is about (3.1): its `project` folder; else the first of the client's roots that is in a git
 * repository; else the folder the server runs in. One git gives no answer about is not passed over for the next (T-287).
 */
export async function projectOf(ctx: Ctx, input: Record<string, unknown>): Promise<Answer<ProjectRef>> {
  if (typeof input.project === 'string' && input.project.trim()) {
    // The model writes `project`: git starts only in a plain folder on this machine's disks, reached through no link
    // that leads off them (\\host\share would be connected to before the person allowed anything: localpath.ts).
    // Tools answer any other path with error.remotePath.
    const project = plainLocalPath(input.project.trim(), ctx.cwd)
    if (project === null || !(await localRealpath(project).then(() => true, () => false))) return { is: 'none' }

    return askProject(project, ctx.run)
  }
  for (const folder of (await ctx.roots?.()) ?? []) {
    const asked = await askProject(folder, ctx.run)
    // `isMissing` alone, which a folder that is gone gives too: the next root may be there. A git that started and is only a stand-in (isNoGit) is the same one in every folder.
    if (asked.is === 'value' || (asked.is === 'unknown' && !asked.isMissing)) return asked
  }

  return askProject(ctx.cwd, ctx.run)
}
