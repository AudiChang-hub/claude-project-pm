// Which core a project's settings start, and how versions compare (T-74). Pure: the mod's setup card and the core's
// board both read it, the core in its own process (it imports no engine).

/** A version's numbers (1.2.0 → [1, 2, 0]), or null for anything else. */
function versionParts(version: string): number[] | null {
  const at = /^(\d+)\.(\d+)\.(\d+)$/.exec(version.trim())

  return at ? at.slice(1).map(Number) : null
}

/** Whether version `a` comes before `b` (both x.y.z); false when either is not one. */
export function isOlderVersion(a: string, b: string): boolean {
  const x = versionParts(a)
  const y = versionParts(b)
  if (!x || !y) return false
  const at = x.findIndex((n, i) => n !== y[i])

  return at >= 0 && x[at]! < y[at]!
}

/**
 * The core's version this project's settings start (T-74): the oldest program (`project-pm-1.2.0.exe`) the MCP server,
 * Claude Code's hooks and this project's git hook and alias name, as the install log records them; else the log's own
 * version (a core before 1.3.3 kept the first one's there); null when the log names none.
 *
 * Of each of these only what was set up last counts (T-125). A git hook in a folder git has left since (core.hooksPath),
 * or Claude Code's hooks in a settings folder no longer used, stays recorded beside the new one, for uninstall, with the
 * older program: no update reaches it, so the project would be older for good.
 */
export function installedCoreVersion(log: unknown, projectKey: string): string | null {
  const record = log && typeof log === 'object' ? (log as { version?: unknown; entries?: unknown }) : null
  const entries = Array.isArray(record?.entries) ? (record.entries as Record<string, unknown>[]) : []
  const found: string[] = []
  const ours = entries.filter(entry => !!entry && typeof entry === 'object' && entry.kind !== 'copy' && (entry.project === undefined || entry.project === projectKey))
  const setUpAt = (entry: Record<string, unknown>) => (typeof entry.at === 'number' ? entry.at : 0)
  for (const entry of ours) {
    if (ours.some(other => other.kind === entry.kind && setUpAt(other) > setUpAt(entry))) continue
    for (const m of JSON.stringify([entry.command, entry.value]).matchAll(/project-pm-(\d+\.\d+\.\d+)/g)) found.push(m[1]!)
  }
  if (found.length) return found.reduce((oldest, one) => (isOlderVersion(one, oldest) ? one : oldest))

  return typeof record?.version === 'string' && versionParts(record.version) ? record.version : null
}

/**
 * The core's version Claude Code's settings start as the MCP server (the install log's mcp entry names its program,
 * `project-pm-1.3.3.exe`), or null when the log names none: a session started since has that one; one started before
 * keeps the program it started with, whatever /reload-plugins reloads (T-74).
 */
export function serverCoreVersion(log: unknown): string | null {
  const entries = log && typeof log === 'object' ? (log as { entries?: unknown }).entries : null
  const mcp = Array.isArray(entries) ? (entries as Record<string, unknown>[]).find(entry => !!entry && typeof entry === 'object' && entry.kind === 'mcp') : undefined
  const at = mcp ? /project-pm-(\d+\.\d+\.\d+)/.exec(JSON.stringify(mcp.command)) : null

  return at ? at[1]! : null
}

/** How init's last word on an update that failed begins where every change of it was put back (core/src/messages.ts `init.rolledBack`), in both languages. */
const ALL_PUT_BACK = ['這次的每一項改動都已還原', 'Every change of this run was put back']

/** How init's note begins that the desktop mod uses the core (core/src/messages.ts `init.modOnCore`), in both languages. */
const MOD_ON_CORE = ['這台電腦裝了 Project PM 的桌面版 mod（1.1 以上）', 'Project PM\'s desktop mod (1.1 or later) is installed here']

/** Whether a note of init's says anything new beside an update made from the mod: that the mod is there does not, and `project-pm update` leaves it out itself (T-137). */
export const isNews = (note: string) => !MOD_ON_CORE.some(words => note.startsWith(words))

/** Whether init said that a failed update was put back whole (T-125): `failed` is its list. Anything else, or nothing, does not say so. */
export function isAllPutBack(failed: string[]): boolean {
  const last = failed.at(-1)

  return last !== undefined && ALL_PUT_BACK.some(words => last.startsWith(words))
}
