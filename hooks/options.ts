// The options of plugin.json (`userConfig`): where a change of one is saved, and what the person last said (T-170).
// `/config` holds them where it lists them. The desktop app lists no plugin's option there, and `$.config.set` refuses
// each ("no /config row with key …"), so the mod's own store then keeps the value: one for every project and window of
// this computer. What the store holds goes before what the mod was loaded with. The person's settings.json is never
// written to.

import type { EngineInterface } from 'claude-code'

import { t } from './messages'

export type OptionName = 'language' | 'guidelines' | 'context' | 'autoUpdate' | 'powerSaving' | 'newVersionNotice'
export type OptionValue = string | boolean
export const OPTIONS: readonly OptionName[] = ['language', 'guidelines', 'context', 'autoUpdate', 'powerSaving', 'newVersionNotice']
const SWITCHES: ReadonlySet<OptionName> = new Set(['autoUpdate', 'powerSaving', 'newVersionNotice'])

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

/** Whether the store keeps any option at all: one question for all of them. Yes, where that cannot be told. */
export async function keepsOptions($: EngineInterface): Promise<boolean> {
  return (await $.store.keys().catch(() => [keyOf('language')])).some(key => key.startsWith('option.'))
}

/** What a switch's `/config` row says now; null where that cannot be told, or there is none. */
export async function rowNow($: EngineInterface, name: OptionName): Promise<boolean | null> {
  const row = (await $.config.list().catch(() => [])).find(one => one.key === rowOf(name))

  return row ? row.value === true : null
}

/** Whether a switch is on by what is saved, the store's word first; false where neither says so. */
export async function isSavedOn($: EngineInterface, name: OptionName): Promise<boolean> {
  return ((await keptOption($, name).catch(() => undefined)) ?? (await rowNow($, name))) === true
}

/** What went wrong, for the log; the person is told in plain words what to do. */
function logWhy($: EngineInterface, name: OptionName, err: unknown) {
  $.ui.log(`project-pm: option ${name}: ${err instanceof Error ? err.message : String(err)}`)
}

/**
 * Takes the store's value away while `/config` is written to, so that the last change counts; `save` says whether it
 * was. Not saved, the value is put back. It goes first: the engine loads the mod anew once a row has changed, and what
 * would come after that may never run. Rejects, with nothing written, where the value cannot be taken away.
 */
async function insteadOfKept<T>($: EngineInterface, name: OptionName, save: () => Promise<T>, isSaved: (result: T) => boolean): Promise<T> {
  let kept: unknown
  let isUnread = false
  try {
    kept = await $.store.get(keyOf(name))
  } catch {
    isUnread = true
  }
  if (!isNothing(kept)) await $.store.delete(keyOf(name))
  // Not read, there may be one. A switch said to be off could then come on again by it; the others are saved as ever.
  else if (isUnread) await $.store.delete(keyOf(name)).catch(err => (SWITCHES.has(name) ? Promise.reject(err) : logWhy($, name, err)))
  const putBack = async () => {
    if (!isNothing(kept)) await $.store.set(keyOf(name), kept).catch(err => logWhy($, name, err))
  }
  let result: T
  try {
    result = await save()
  } catch (err) {
    await putBack()
    throw err
  }
  if (!isSaved(result)) await putBack()

  return result
}

/**
 * Saves an option: null, or why it was not, in words for the person. `/config` is asked first, always: another plugin's
 * refusal, or an organization's, comes from there and is never got round. Only where it fails and lists no such row is
 * the store used.
 */
export async function saveOption($: EngineInterface, name: OptionName, value: OptionValue): Promise<string | null> {
  const rows = await $.config.list().catch(() => null)
  const isListed = !!rows?.some(one => one.key === rowOf(name))
  const save = () => $.config.set({ key: rowOf(name), value })
  let result
  try {
    result = isListed ? await insteadOfKept($, name, save, one => !one.deny) : await save()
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
  // Saved though it was not listed: an older value of the store's would still go before it.
  if (!isListed && !isNothing(await $.store.get(keyOf(name)).catch(() => undefined))) {
    try {
      await $.store.delete(keyOf(name))
    } catch (err) {
      logWhy($, name, err)

      return t('option.failed')
    }
  }

  return null
}

/** A change made in the `/config` menu, on its way (the `config.set` hook): the store's value goes with it, unless it is refused. */
export async function menuSaves<T extends { deny?: string }>($: EngineInterface, name: OptionName, save: () => Promise<T>): Promise<T | { deny: string }> {
  let hasBegun = false
  try {
    return await insteadOfKept($, name, () => ((hasBegun = true), save()), result => result.deny === undefined)
  } catch (err) {
    if (hasBegun) throw err
    logWhy($, name, err)

    // The old value could not be taken away and would go on counting: better not changed than said to be.
    return { deny: t('option.failed') }
  }
}

/** What this copy of the module last saw in the store. */
const seen = new Map<OptionName, OptionValue>()

/** What the store keeps of `names` and this copy has not seen yet: at the start, all of it; then what another window saved. */
export async function newlyKept($: EngineInterface, names: readonly OptionName[]): Promise<[OptionName, OptionValue][]> {
  const found: [OptionName, OptionValue][] = []
  for (const name of names) {
    const kept = await keptOption($, name).catch(() => undefined)
    if (kept === undefined || seen.get(name) === kept) continue
    seen.set(name, kept)
    found.push([name, kept])
  }

  return found
}
