// The options of plugin.json (`userConfig`): where a change of one is saved, and what the person last said (T-170).
// `/config` holds them where it lists them. The desktop app lists no plugin's option there, and `$.config.set` refuses
// each ("no /config row with key …"), so the mod's own store then keeps the value: one for every project and window of
// this computer. What the store holds goes before what the mod was loaded with. A row an organization holds (`isLocked`)
// goes before both. That is known only where the row is listed: the desktop app shows no lock, and a value it keeps in
// the store counts there even against the organization's. The person's settings.json is never written to.

import type { EngineInterface } from 'claude-code'

import { t } from './messages'
import { keepNotice, unsay } from './notice'

export type OptionName = 'language' | 'guidelines' | 'context' | 'autoUpdate' | 'powerSaving' | 'newVersionNotice' | 'newYear'
export type OptionValue = string | boolean
export const OPTIONS: readonly OptionName[] = ['language', 'guidelines', 'context', 'autoUpdate', 'powerSaving', 'newVersionNotice', 'newYear']
const SWITCHES: ReadonlySet<OptionName> = new Set(['autoUpdate', 'powerSaving', 'newVersionNotice', 'newYear'])

/** The option's row in `/config`, and its key in the mod's store. */
export const rowOf = (name: OptionName) => `project-pm.${name}`
const keyOf = (name: OptionName) => `option.${name}`

/** The store's answer for a key it does not hold. */
const isNothing = (kept: unknown): kept is null | undefined => kept === undefined || kept === null

/** What the store keeps for it: undefined for nothing. A switch is on only by `true`. Rejects where the store cannot be read. */
export async function keptOption($: EngineInterface, name: OptionName): Promise<OptionValue | undefined> {
  const kept = await $.store.get(keyOf(name))
  if (isNothing(kept)) return undefined
  if (SWITCHES.has(name)) return kept === true

  return typeof kept === 'string' ? kept : undefined
}

/** What the store says of an option (T-280): a value, that it keeps none, or no answer, which is not the same. */
export type Kept = { is: 'value'; value: OptionValue } | { is: 'none' } | { is: 'unknown'; why: unknown }

async function askKept($: EngineInterface, name: OptionName): Promise<Kept> {
  try {
    const value = await keptOption($, name)

    return value === undefined ? { is: 'none' } : { is: 'value', value }
  } catch (why) {
    return { is: 'unknown', why }
  }
}

/** Whether the store keeps any option at all: one question for all of them. Yes, where that cannot be told. */
export async function keepsOptions($: EngineInterface): Promise<boolean> {
  return (await $.store.keys().catch(() => [keyOf('language')])).some(key => key.startsWith('option.'))
}

/** What is saved of a switch, and where: a row an organization holds, else the store's word, else the `/config` row's. */
export type SavedSwitch = { by: 'lock' | 'store' | 'row'; isOn: boolean }

/** Null where nothing says anything: a row that is not listed, or cannot be told. Rejects where the store cannot be read and would count. */
export async function savedSwitch($: EngineInterface, name: OptionName): Promise<SavedSwitch | null> {
  const row = (await $.config.list().catch(() => [])).find(one => one.key === rowOf(name))
  if (row?.isLocked) return { by: 'lock', isOn: row.value === true }
  const kept = await keptOption($, name)
  if (kept !== undefined) return { by: 'store', isOn: kept === true }

  return row ? { by: 'row', isOn: row.value === true } : null
}

/** Whether a switch is on by what is saved; false where nothing says so. */
export async function isSavedOn($: EngineInterface, name: OptionName): Promise<boolean> {
  return (await savedSwitch($, name).catch(() => null))?.isOn === true
}

/**
 * Power saving turned on in a `/config` row: a window that lists no rows (the desktop app) cannot see that, nor tell it
 * from a switch nobody ever touched. So each time leaves a word of its own here, which only such a window goes by
 * (meter.ts modeNow). Off needs none: its `false` stays in the store.
 */
const ROW_ON_KEY = 'option.powerSaving.row'
export async function rowTurnedOn($: EngineInterface): Promise<unknown> {
  return (await $.store.get(ROW_ON_KEY)) ?? null
}

/**
 * Leaves that word; answers whether it could, which is no failure (the row is saved all the same), and what takes it back
 * for a change that was refused, unless another terminal has left its own since.
 */
async function sayRowOn($: EngineInterface, name: OptionName, value: unknown): Promise<{ isSaid: boolean; takeBack: () => Promise<void> }> {
  if (name !== 'powerSaving' || value !== true) return { isSaid: true, takeBack: async () => undefined }
  const before = await rowTurnedOn($).catch(() => null)
  const word = Math.random().toString(16).slice(2)
  const isSaid = await $.store.set(ROW_ON_KEY, word).then(() => true, () => false)
  const takeBack = async () => {
    if ((await rowTurnedOn($).catch(() => null)) !== word) return
    await (before === null ? $.store.delete(ROW_ON_KEY) : $.store.set(ROW_ON_KEY, before as string)).catch(() => undefined)
  }

  return { isSaid, takeBack }
}

/** What went wrong, for the log; the person is told in plain words what to do. */
function logWhy($: EngineInterface, name: OptionName, err: unknown) {
  $.ui.log(`project-pm: option ${name}: ${err instanceof Error ? err.message : String(err)}`)
}

/** What `$.config.set`, or the menu's own change, answers. */
type Answer = { value?: unknown; deny?: string }

/** Whether the store's `a` and `b` say the same: nothing kept is null or undefined. */
const isSame = (a: unknown, b: unknown) => a === b || (isNothing(a) && isNothing(b))

async function put($: EngineInterface, name: OptionName, value: unknown) {
  await (isNothing(value) ? $.store.delete(keyOf(name)) : $.store.set(keyOf(name), value))
}

/** What the store holds under an option's key, and the version it stands at; null for an engine that gives none. */
type Shelved = { value: unknown; version: number | null }

async function shelved($: EngineInterface, name: OptionName): Promise<Shelved> {
  try {
    const got = (await $.store.get(keyOf(name), { isVersioned: true })) as Partial<Shelved> | null | undefined
    if (typeof got?.version === 'number') return { value: got.value, version: got.version }
  } catch {
    // It may write to give the key its version, and that fail where a plain read does not.
  }

  return { value: await $.store.get(keyOf(name)), version: null }
}

/**
 * Puts `value` there only while the key still stands as `from` says: how it stands then, or null where another window
 * has saved meanwhile. Without versions, one that saved the very same cannot be told apart.
 */
async function swap($: EngineInterface, name: OptionName, from: Shelved, value: unknown): Promise<Shelved | null> {
  const isRemoval = isNothing(value)
  if (from.version === null) {
    if (!isSame(await $.store.get(keyOf(name)), from.value)) return null
    await put($, name, value)

    return { value, version: null }
  }
  if (isRemoval && isNothing(from.value)) return from
  const on = { ifVersion: from.version }
  if (isRemoval) {
    const { isDeleted, version } = await $.store.delete(keyOf(name), on)

    return isDeleted ? { value: undefined, version } : null
  }
  const { isSet, version } = await $.store.set(keyOf(name), value, on)

  return isSet ? { value, version } : null
}

/**
 * What the store keeps of an option once `/config` holds `value` for it. A switch turned off leaves its `false` there too:
 * a window of the desktop app that is open sees no row, and would go on. All else is taken away, so that the row counts.
 */
const besideRow = (name: OptionName, value: unknown) => (SWITCHES.has(name) && value !== true ? false : undefined)

/** What `/config` shows for it now: another terminal may have saved it meanwhile. */
async function rowNow($: EngineInterface, name: OptionName): Promise<unknown> {
  return (await $.config.list()).find(one => one.key === rowOf(name))?.value
}

/**
 * Has `/config` written to by `save`, `was` in its row before, and the store brought in line with it, so that the last
 * change counts. The store goes first: the engine loads the mod anew once a row has changed, and what would come after
 * that may never run. Not saved, what the store kept is put back, unless another window has saved since: its word is the
 * later one. Rejects, with nothing written, where an older value would go on counting.
 */
async function withRow<T extends Answer>($: EngineInterface, name: OptionName, value: unknown, was: unknown, save: () => Promise<T>): Promise<T> {
  const left = besideRow(name, value)
  let kept: Shelved | null = null
  /** How the store stands by this change; null where it was left as it was. */
  let ours: Shelved | null = null
  /** The store takes the word that windows of the desktop app go by. */
  let isTold = true
  try {
    kept = await shelved($, name)
  } catch (err) {
    // There may be one. A switch said to be off could come on again by it; the others are saved as ever.
    if (SWITCHES.has(name)) throw err
    await put($, name, left).catch(shut => logWhy($, name, shut))
  }
  try {
    // Another window that saves at this very moment came first: its value is the older one then. An "off" is written also
    // where there is one: that one may be another window's that is refused yet, and goes with it.
    for (let tries = 0; kept && !ours && !(isNothing(left) && isNothing(kept.value)); tries++) {
      if (tries === 5) throw new Error('other windows keep changing it')
      ours = await swap($, name, kept, left)
      if (!ours) kept = await shelved($, name)
    }
  } catch (err) {
    if (!isNothing(kept?.value) && !isSame(kept?.value, left)) throw err
    // Nothing older is known there that says otherwise: the row is what this window and the next ones go by.
    logWhy($, name, err)
    isTold = isSame(kept?.value, left)
  }
  const rowOn = await sayRowOn($, name, value)
  const putBack = async () => {
    await rowOn.takeBack()
    if (!ours || !kept) return
    // What another terminal turned on or wrote meanwhile may be in the row alone: then what the store kept is the older one.
    const now = await rowNow($, name).catch(() => was)
    if (isSame(now, was) || isSame(now, kept.value)) await swap($, name, ours, kept.value).catch(err => logWhy($, name, err))
  }
  let result: T
  try {
    result = await save()
  } catch (err) {
    await putBack()
    throw err
  }
  if (result.deny !== undefined) await putBack()
  else if (SWITCHES.has(name)) {
    // Windows of the desktop app that are open see no row: they go on as they were (T-174).
    if (!isTold || !rowOn.isSaid) $.ui.toast(t('option.desktopUntold'))
    await settle($, name, value, typeof result.value === 'boolean' ? result.value : value).catch(err => logWhy($, name, err))
  }

  return result
}

/**
 * The switch was asked to be `asked` and `/config` holds `held` now. Another plugin may have had something else written;
 * and another window that turned it on in between took the "off" away that belongs beside the row. One that turned it on
 * only after this was saved is the later one: the row says so.
 */
async function settle($: EngineInterface, name: OptionName, asked: unknown, held: unknown) {
  if (held !== asked) return put($, name, besideRow(name, held))
  if (held === true) return
  const now = await shelved($, name)
  if (isNothing(now.value) && (await rowNow($, name).catch(() => held)) !== true) await swap($, name, now, false)
}

/** How long the reload that a changed row brings may take: it mostly comes at once. */
const RELOAD_MS = 60_000

/** Saves a `/config` row, `was` before it: a changed one has the engine load the mod anew, and what the board says is still open stays through that (T-178). */
async function throughReload<T extends Answer>($: EngineInterface, name: OptionName, save: () => Promise<T>, was: unknown): Promise<T> {
  const keep = (isKept: boolean) => keepNotice($, name, isKept).catch(err => logWhy($, name, err))
  await keep(true)
  let result: T
  try {
    result = await save()
  } catch (err) {
    await keep(false)
    throw err
  }
  if (result.deny !== undefined || result.value === was) await keep(false)
  // Where none comes, the next one is the person's own, or an update.
  else $.clock.after(RELOAD_MS, () => void keep(false))

  return result
}

/** What `saveOption` is having written right now: where the mod's own `config.set` hook hears of it, it is the same change. */
const saving = new Map<OptionName, unknown>()

/**
 * Saves an option: null, or why it was not, in words for the person. `/config` is asked first, always: another plugin's
 * refusal comes from there and is never got round, nor an organization's where the row is listed. Only where it fails
 * and lists no such row is the store used: the desktop app, which does not say whether an organization holds the option.
 */
export async function saveOption($: EngineInterface, name: OptionName, value: OptionValue): Promise<string | null> {
  const failure = await writeOption($, name, value)
  if (failure === null) await unsay($, topicOf(name))

  return failure
}

/** What the board says of an option (notice.ts): gone once it is saved, wherever that was (T-178). */
export const topicOf = (name: OptionName) => `option:${name}`

async function writeOption($: EngineInterface, name: OptionName, value: OptionValue): Promise<string | null> {
  const rows = await $.config.list().catch(() => null)
  const row = rows?.find(one => one.key === rowOf(name))
  const isListed = !!row
  const save = async () => {
    saving.set(name, value)
    try {
      return await throughReload($, name, () => $.config.set({ key: rowOf(name), value }) as Promise<Answer>, row?.value)
    } finally {
      saving.delete(name)
    }
  }
  let result: Answer
  if (row?.isLocked) {
    // The engine's to refuse, in its own words. The store is left alone: it does not count here.
    try {
      return (await save()).deny || null
    } catch (err) {
      logWhy($, name, err)

      return t('option.locked')
    }
  }
  try {
    result = isListed ? await withRow($, name, value, row?.value, save) : await save()
  } catch (err) {
    if (!rows || isListed) {
      logWhy($, name, err)

      return t('option.failed')
    }
    try {
      await $.store.set(keyOf(name), value)

      return null
    } catch (shut) {
      logWhy($, name, shut)

      return t('option.failed')
    }
  }
  if (result.deny) return result.deny
  if (!isListed) {
    // Saved though it was not listed: the store is brought in line only now, as it was not known before.
    const kept = await $.store.get(keyOf(name)).catch(() => undefined)
    const left = besideRow(name, value)
    await sayRowOn($, name, value)
    try {
      if (!isSame(kept, left)) await put($, name, left)
    } catch (err) {
      logWhy($, name, err)
      if (!isNothing(kept)) return t('option.failed')
    }
  }

  return null
}

/** A change made in the `/config` menu, on its way to `value` (the `config.set` hook): the store goes along with it, unless it is refused. */
export async function menuSaves<T extends Answer>($: EngineInterface, name: OptionName, save: () => Promise<T>, value: unknown): Promise<T | { deny: string; value?: undefined }> {
  // Of the store `saveOption` takes care itself.
  if (saving.has(name) && saving.get(name) === value) return save()
  const row = (await $.config.list().catch(() => [])).find(one => one.key === rowOf(name))
  if (row?.isLocked) return save()
  let hasBegun = false
  try {
    return await withRow($, name, value, row?.value, () => ((hasBegun = true), throughReload($, name, save, row?.value)))
  } catch (err) {
    if (hasBegun) throw err
    logWhy($, name, err)

    // The old value could not be taken away and would go on counting: better not changed than said to be.
    return { deny: t('option.failed') }
  }
}

/** What this copy of the module last saw in the store. */
const seen = new Map<OptionName, OptionValue>()

/** The options the store gave no answer about when it was last asked: what this copy goes by may be out of date, or nothing (T-280). */
const unanswered = new Set<OptionName>()
export const isUnanswered = (name: OptionName) => unanswered.has(name)

/**
 * What the store keeps of `names` and this copy has not seen yet: at the start, all of it; then what another window
 * saved. One an organization holds is as its row says.
 */
export async function newlyKept($: EngineInterface, names: readonly OptionName[]): Promise<[OptionName, OptionValue][]> {
  const found: [OptionName, OptionValue][] = []
  const rows = await $.config.list().catch(() => [])
  for (const name of names) {
    const lock = rows.find(one => one.key === rowOf(name) && one.isLocked)
    const kept: Kept = !lock ? await askKept($, name) : typeof lock.value === 'string' ? { is: 'value', value: lock.value } : { is: 'none' }
    if (kept.is === 'unknown') unanswered.add(name)
    else unanswered.delete(name)
    if (kept.is !== 'value' || seen.get(name) === kept.value) continue
    seen.set(name, kept.value)
    found.push([name, kept.value])
  }

  return found
}
