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
 *
 * Unless that folder is the one in use again (T-143): `inUse` says which hook git runs and which settings Claude Code
 * reads now, and where the log has an entry of that file, that one counts, a git hook another project set up there too.
 */
export function installedCoreVersion(log: unknown, projectKey: string, inUse: InUse = {}): string | null {
  const { version, entries } = recordOf(log)
  const found: string[] = []
  const setUpAt = (entry: Entry) => (typeof entry.at === 'number' ? entry.at : 0)
  const inPlace = entries.filter(entry => (entry.kind === 'prepush' && isSamePath(entry.file, inUse.hook)) || (entry.kind === 'hooks' && isSamePath(entry.file, inUse.settings)))
  const ours = entries.filter(entry => entry.kind !== 'copy' && (entry.project === undefined || entry.project === projectKey) && !inPlace.some(one => one.kind === entry.kind))
  const counting = [...ours, ...inPlace]
  for (const entry of counting) {
    if (counting.some(other => other.kind === entry.kind && setUpAt(other) > setUpAt(entry))) continue
    found.push(...programsOf(entry))
  }
  if (found.length) return found.reduce((oldest, one) => (isOlderVersion(one, oldest) ? one : oldest))

  return typeof version === 'string' && versionParts(version) ? version : null
}

/** The files in use now: the `pre-push` in the folder git takes its hooks from, and Claude Code's settings.json. Null or left out: not known. */
export type InUse = { hook?: string | null; settings?: string | null }

type Entry = Record<string, unknown>

function recordOf(log: unknown): { version?: unknown; entries: Entry[] } {
  const record = log && typeof log === 'object' ? (log as { version?: unknown; entries?: unknown }) : null

  return { version: record?.version, entries: Array.isArray(record?.entries) ? (record.entries as Entry[]).filter(entry => !!entry && typeof entry === 'object') : [] }
}

/** The versions of the programs an entry starts. */
const programsOf = (entry: Entry) => [...JSON.stringify([entry.command, entry.value]).matchAll(/project-pm-(\d+\.\d+\.\d+)/g)].map(m => m[1]!)

/** Whether two paths are of the same file: with either slash, and on Windows' drives in any case. */
function isSamePath(a: unknown, b: unknown): boolean {
  if (typeof a !== 'string' || typeof b !== 'string') return false
  const plain = (path: string) => path.replace(/\\/g, '/').replace(/^[A-Za-z]:\/.*$/, whole => whole.toLowerCase())

  return plain(a) === plain(b)
}

/**
 * Whether which hooks folder git uses now may change what installedCoreVersion says (T-143): a pre-push somewhere starts an
 * older program than what counts without that. Only then is git worth asking.
 */
export function hookMayTell(log: unknown, projectKey: string): boolean {
  const now = installedCoreVersion(log, projectKey)

  return now !== null && recordOf(log).entries.some(entry => entry.kind === 'prepush' && programsOf(entry).some(one => isOlderVersion(one, now)))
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
