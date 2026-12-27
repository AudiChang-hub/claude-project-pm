// Whether git still runs the push check init put in, as the core and the desktop mod both judge it (T-107, T-150): which
// record is a project's own, what a hook's text says of the check, and the words for the person. Pure: the core reads
// the hooks through Node (core/src/prepush.ts), the mod through the engine (hooks/pushcheck.ts).

import type { LostCheck } from '../types'
import { t } from './messages'

/** The line that marks a git hook as init's (core/src/install.ts writes it, SH_START). */
export const HOOK_MARKER = '# project-pm:start v1'

/** A project's own record of its pre-push hook, as init keeps it. */
export type HookRecord = { kind?: string; project?: string; file?: string; at?: number; existed?: boolean; baseline?: string[] }

/**
 * The pre-push hooks init put in, each project's own (T-140). Several projects may share a hooks folder (core.hooksPath),
 * and `entries` holds one entry of each file, that of the project set up last: older cores write it so, over any other
 * project's. `kept` (the log's projectHooks) has one of each project besides, which those cores leave as it is; one of a
 * project they have taken out since, with no entry left, counts no more.
 */
export function hookRecords<T extends HookRecord>(entries: T[], kept: T[] = []): T[] {
  const isSame = (a: T, b: T) => a.project === b.project && a.file === b.file
  const own = kept.filter(one => one.kind === 'prepush' && entries.some(e => !!one.project && e.project === one.project))
  const rows = entries.filter(e => e.kind === 'prepush' && e.project)
  // An older core gives its entry the remote branches another project had; that someone's hook was moved aside is so for all.
  const whole = rows.map(row => {
    const one = own.find(k => isSame(k, row))

    return one ? { ...row, baseline: one.baseline, existed: !!(row.existed || one.existed) } : row
  })

  return [...whole, ...own.filter(one => !rows.some(row => isSame(one, row)))]
}

/** Whether a hook's text is init's, or calls the check itself (the program by its path, or the alias). */
const runsCheck = (text: string | null) => !!text && (text.includes(HOOK_MARKER) || /(?:project-pm|\bgit\s+pm\b)[^\n]*\bcheck\s+pre-push\b/.test(commandsOf(text)))

/** A script's lines without its comments. */
const commandsOf = (text: string) => text.split('\n').filter(line => !/^\s*#/.test(line)).join('\n')

/** `folder`: where git takes its hooks from; `file`: its pre-push; `above`: the one a folder up, where husky runs `folder`; `installed`: where init wrote the hook. */
type HookPlaces = { folder: string; file: string; above: string | null; installed: string | null }

/**
 * Whether the hook in `file` runs the push check: null when it does, or goes on to one that does; `missing` when there is
 * none git would run; `unsure` when it is another program's and nothing shows that it runs ours. `read` gives a hook's
 * text, null where git would run none, and throws where that cannot be told.
 */
export async function lostCheckIn({ folder, file, above, installed }: HookPlaces, read: (file: string) => Promise<string | null>): Promise<LostCheck | null> {
  const isOurs = (other: string) => read(other).then(runsCheck, () => false)
  try {
    const text = await read(file)
    if (text === null) return { state: 'missing', folder }
    if (runsCheck(text)) return null
    const commands = commandsOf(text)
    // The hooks this one goes on to: one beside it by its name; pre-commit's, which it runs without naming; husky's, one
    // folder up from its own; the repository's own from a folder elsewhere.
    if (commands.includes('pre-push.local') && (await isOurs(`${file}.local`))) return null
    if ((commands.includes('pre-push.legacy') || /\bpre-commit\b/.test(commands)) && (await isOurs(`${file}.legacy`))) return null
    if (above && (await isOurs(above))) return null
    if (installed && /(?:^|[\s/"'])hooks\/pre-push(?![\w.-])/m.test(commands) && (await isOurs(installed))) return null
  } catch {
    // There, but not to be read.
  }

  return { state: 'unsure', file }
}

/** The board's line on it. */
export const lostCheckText = (lost: LostCheck): string => (lost.state === 'missing' ? t('board.pushCheckMissing', { folder: lost.folder }) : t('board.pushCheckUnsure', { file: lost.file }))
