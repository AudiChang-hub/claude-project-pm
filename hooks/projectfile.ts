// A project's data file as the core and the desktop mod both judge it (T-113): what one copy holds, whether there is
// anything to go on with, and how a damaged one is kept. Pure: the core reads its files through Node, the mod through
// the engine (hooks/actions.ts), and both go by these rules.

import type { DamagedFile, ProjectBlocked } from '../types'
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

type Placed = { path: string; copy: Copy }

/**
 * Whether a project's two copies, the core's and the mod's, give nothing to go on with, and why; null when they do.
 * No copy at all is a project nobody has claimed. A copy of the core's that cannot be opened may be sound, and so may
 * the mod's when the core has none: neither is passed over. A mod's copy without its list does not stand in for a
 * damaged one of the core's.
 */
export function blockedBy(core: Placed, mods: Placed): ProjectBlocked | null {
  if (core.copy.state === 'sound') return null
  if (core.copy.state === 'closed') return { why: 'closed', file: core.path, reason: core.copy.reason }
  if (mods.copy.state === 'closed') return { why: 'closed', file: mods.path, reason: mods.copy.reason }
  const isCoreDamaged = core.copy.state === 'damaged'
  const isStandIn = mods.copy.state === 'sound' && Array.isArray((mods.copy.file as { ledger?: unknown }).ledger)
  const files = [...(isCoreDamaged ? [core.path] : []), ...(mods.copy.state === 'damaged' ? [mods.path] : [])]

  return files.length === 0 || (isCoreDamaged && isStandIn) ? null : { why: 'damaged', files }
}

/** Why a project cannot be read, and what the person can do about it. */
export function blockedText(project: string, blocked: ProjectBlocked): string {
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

  return allKeptNames(names, base).filter(name => now - (Number.parseInt(name.slice(start.length), 10) || 0) < DAMAGED_SHOWN_MS)
}

/**
 * Whether what a desktop session's file of the mod's holds is its record: it names its session, and has its list of steps
 * (T-135), which the mod always wrote, an empty one too. Without the list, what it had left to do is not known.
 */
export function isTrack(file: object): boolean {
  const { id, plan } = file as { id?: unknown; plan?: unknown }

  return typeof id === 'string' && Array.isArray(plan)
}

/**
 * Whether a session's record of the core's has had the whole task list written (TodoWrite), and not only tasks added one
 * by one: these leave their ids, and '' stands among them for what TodoWrite wrote before (T-135).
 */
export function hasWholeList(record: { planAt?: unknown; taskIds?: unknown } | null): boolean {
  const ids = record?.taskIds

  return !!record?.planAt && (!ids || (Array.isArray(ids) && ids.includes('')))
}

/**
 * What went with a session's record of the core's, the file `base`, that was damaged and began anew as `record` (T-127):
 * the steps it had left are in the damaged one alone, `kept`. Null where none was, or the session has written its whole
 * task list since (hasWholeList). `hasReported`: it has said since where it stands, in this turn or an earlier one: a
 * later turn drops the report and leaves when it was made (T-134).
 */
export function stepsLost(names: Iterable<string>, base: string, record: { planAt?: unknown; taskIds?: unknown; report?: unknown; reportAt?: unknown } | null): { kept: string; hasReported: boolean } | null {
  const kept = allKeptNames(names, base).at(-1)
  if (!kept || hasWholeList(record)) return null

  return { kept, hasReported: !!record?.report || !!record?.reportAt }
}

/**
 * The same of a desktop session's record of the mod's (T-134). That one holds a step only once the session has written
 * its whole list since: to a list it does not hold, a plan's progress and wrap_up add none. An empty list written so is
 * marked (isListWritten), for those two change `planAt` as well. `actor`: the core's record of the session, with when it
 * reported through the core's tool, which counts where that came after the damage.
 */
export function modStepsLost(names: Iterable<string>, base: string, record: { plan?: unknown; isListWritten?: unknown; report?: unknown; reportAt?: unknown } | null, actor: { reportAt?: number } | null): { kept: string; hasReported: boolean } | null {
  const kept = allKeptNames(names, base).at(-1)
  if (!kept || record?.isListWritten === true || (Array.isArray(record?.plan) && record.plan.length > 0)) return null
  const at = Number.parseInt(kept.slice(`${base}${DAMAGED}`.length), 10) || 0

  return { kept, hasReported: !!record?.report || !!record?.reportAt || (actor?.reportAt ?? 0) >= at }
}

/** Of a folder's names, those the file `base` was ever put aside under, the oldest first (T-120). */
export function allKeptNames(names: Iterable<string>, base: string): string[] {
  return [...names].filter(name => name.startsWith(`${base}${DAMAGED}`)).sort()
}
