// A project's data file as the core and the desktop mod both judge it (T-113): what one copy holds, whether there is
// anything to go on with, and how a damaged one is kept. Pure: the core reads its files through Node, the mod through
// the engine (hooks/actions.ts), and both go by these rules.

import { t } from './messages'

/**
 * How long to wait before each further look at a file that does not hold a project: the mod's own writes are not made
 * in one step (the engine writes over the file in place), so one read in the middle of a write is whole a moment later.
 */
export const LOOK_AGAIN_MS: readonly number[] = [50, 150, 300]

/** What a project file's text holds: a JSON object, or why it is not one. */
export function projectIn(text: string): { value: object } | { reason: string } {
  try {
    const value = JSON.parse(text.replace(/^\uFEFF/, '')) as unknown

    return value && typeof value === 'object' && !Array.isArray(value) ? { value } : { reason: 'not a JSON object' }
  } catch (err) {
    return { reason: err instanceof Error ? err.message : String(err) }
  }
}

/** One copy of a project: there is none; sound; damaged (read, more than once, and not a project); or it cannot be opened right now. */
export type Copy = { state: 'none' } | { state: 'sound'; file: object } | { state: 'damaged'; text: string } | { state: 'closed'; reason: string }

/** Why a project cannot be read: its damaged files, or the one that cannot be opened. */
export type Blocked = { why: 'damaged'; files: string[] } | { why: 'closed'; file: string; reason: string }

/** A damaged file that a sound copy (`used`) stood in for; `kept`: the name it was put aside under, null while it is in its place. */
export type DamagedFile = { file: string; used: string; kept: string | null; isMods: boolean }

type Placed = { path: string; copy: Copy }

/**
 * Whether a project's two copies, the core's and the mod's, give nothing to go on with, and why; null when they do.
 * No copy at all is a project nobody has claimed. A copy of the core's that cannot be opened may be sound, and so may
 * the mod's when the core has none: neither is passed over. A mod's copy without its list does not stand in for a
 * damaged one of the core's.
 */
export function blockedBy(core: Placed, mods: Placed): Blocked | null {
  if (core.copy.state === 'sound') return null
  if (core.copy.state === 'closed') return { why: 'closed', file: core.path, reason: core.copy.reason }
  if (mods.copy.state === 'closed') return { why: 'closed', file: mods.path, reason: mods.copy.reason }
  const isCoreDamaged = core.copy.state === 'damaged'
  const isStandIn = mods.copy.state === 'sound' && Array.isArray((mods.copy.file as { ledger?: unknown }).ledger)
  const files = [...(isCoreDamaged ? [core.path] : []), ...(mods.copy.state === 'damaged' ? [mods.path] : [])]

  return files.length === 0 || (isCoreDamaged && isStandIn) ? null : { why: 'damaged', files }
}

/** Why a project cannot be read, and what the person can do about it. */
export function blockedText(project: string, blocked: Blocked): string {
  return blocked.why === 'closed'
    ? t('data.closed', { project, file: blocked.file, reason: blocked.reason })
    : t('data.unreadable', { project, files: blocked.files.join(t('data.and')) })
}

/** The board's line on a damaged file a sound copy stood in for. */
export function damagedText({ file, used, kept, isMods }: DamagedFile): string {
  return t(isMods ? 'data.damagedMods' : 'data.damaged', { file, used, kept: kept ? t('data.damagedKept', { kept }) : t('data.damagedInPlace') })
}

/** What comes after a damaged file's name when it is kept, before the time it was put aside. */
const DAMAGED = '.damaged-'

/** How long the board says that a damaged file was put aside. */
const DAMAGED_SHOWN_MS = 7 * 24 * 60 * 60 * 1000

/** The name a damaged file is kept under, beside where it was: `<file>.damaged-<time>-<six hex digits>`. */
export function damagedName(file: string, now: number, hex: string): string {
  return `${file}${DAMAGED}${now}-${hex}`
}

/** Of a folder's names, those the project file `base` was put aside under in the last week, the oldest first. */
export function keptNames(names: Iterable<string>, base: string, now: number): string[] {
  const start = `${base}${DAMAGED}`

  return [...names].filter(name => name.startsWith(start) && now - (Number.parseInt(name.slice(start.length), 10) || 0) < DAMAGED_SHOWN_MS).sort()
}
