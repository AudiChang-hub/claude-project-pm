// The board says when a newer version of this plugin itself is out (T-169). It asks GitHub's public API for the number of
// the latest release, at most once a day for the whole computer, and only while a board is open. It informs and no more:
// nothing is downloaded or run, and a question that is not answered (offline, refused, a limit, words that are no
// version) is neither said nor asked again that day. An older core is another matter: autoupdate.ts and setup.ts.

import type { EngineInterface, RenderSurface } from 'claude-code'
import { atom, read, update } from 'claude-code'

import type { NewVersion, UpdateSteps } from '../types'
import { PANE } from './actions'
import { t } from './messages'
import { saveOption, savedSwitch } from './options'
import { REPO, isOlderVersion, modVersion } from './setup'

const newVersion = atom({ plugin: 'project-pm', key: 'newVersion' } as const, null as NewVersion | null)
const updateSteps = atom({ plugin: 'project-pm', key: 'updateSteps' } as const, null as UpdateSteps | null)

/** The mod's store, one for every project and window of the computer: the last question (Asked), and the version that is not to be told of again. */
const ASKED_KEY = 'newVersionAsked'
const HIDDEN_KEY = 'newVersionHidden'
const LATEST_URL = `https://api.github.com/repos/${REPO}/releases/latest`
const DAY_MS = 24 * 60 * 60_000
/** How long a window waits before it asks: of several that began at the same moment, the one that wrote last alone goes on. */
const SETTLE_MS = 1_500

/** `at`: when GitHub was last asked, answered or not; `by`: which window's question it was; `latest`: the last version it named. */
type Asked = { at: number; by: string; latest: string | null }

let isOn = false
/** The mod's store had the last word (options.ts). */
let isByStore = false
/** Turned off since this copy was loaded, in a `/config` row another window changed. */
let isOffElsewhere = false
/** A round of this copy of the module is under way. */
let isBusy = false

/** The `newVersionNotice` option as this copy of the module was loaded with it (the engine fills the default in): anything but true is off. */
export function setNewVersionNotice(value: unknown) {
  isOn = value === true
  isOffElsewhere = false
  isByStore = false
}

/** Whether it is on, as last looked at: what the board's switch shows (T-179). */
export const isNewVersionNoticeOn = () => isOn && !isOffElsewhere

/**
 * Whether it is on now, by what is saved: another window may have changed it since this copy was loaded. The store's word
 * goes first (options.ts); without one, an engine that does not list the `/config` row leaves it at what it was at the
 * last look. Rejects where the store cannot be read: then nothing is asked.
 */
export async function isNoticeNowOn($: EngineInterface): Promise<boolean> {
  const saved = await savedSwitch($, 'newVersionNotice')
  if (!saved) return isNewVersionNoticeOn()
  // What the store said is taken back by the row both ways; else a row alone turns nothing on.
  if (saved.by === 'row' && !isByStore) {
    isOffElsewhere = !saved.isOn

    return isNewVersionNoticeOn()
  }
  setNewVersionNotice(saved.isOn)
  isByStore = saved.by === 'store'

  return isOn
}

/** `/pm new-version on|off`; alone, it says how it stands. */
export async function changeNewVersionNotice($: EngineInterface, wanted: string): Promise<string> {
  const value = /^(on|開|開啟)$/i.test(wanted) ? true : /^(off|關|關閉)$/i.test(wanted) ? false : null
  if (value === null) return t('version.usage', { now: t((await isNoticeNowOn($).catch(() => false)) ? 'auto.nowOn' : 'auto.nowOff') })
  const failure = await saveOption($, 'newVersionNotice', value)
  if (failure !== null) return t('version.notSaved', { reason: failure })
  setNewVersionNotice(value)
  if (!value) await show($, null)

  return t(value ? 'version.turnedOn' : 'version.turnedOff')
}

/** The page of a release: made from its number here, never taken from the answer. */
export const releasePage = (version: string) => `https://github.com/${REPO}/releases/tag/v${version}`

/** The version a release's answer names (`v1.2.0`), or null for anything else. */
export function versionOfRelease(text: string): string | null {
  try {
    const tag = (JSON.parse(text) as { tag_name?: unknown } | null)?.tag_name

    return typeof tag === 'string' ? (/^v?(\d{1,6}\.\d{1,6}\.\d{1,6})$/.exec(tag)?.[1] ?? null) : null
  } catch {
    return null
  }
}

/** GitHub's answer; null for none, whatever the reason. The request carries nothing of the person's: no token, no project. */
async function askGithub($: EngineInterface): Promise<string | null> {
  try {
    const got = await $.http.fetch(LATEST_URL, { headers: { accept: 'application/vnd.github+json' } })

    return got.ok ? versionOfRelease(got.text) : null
  } catch {
    return null
  }
}

async function askedBefore($: EngineInterface): Promise<Asked> {
  const kept = (await $.store.get(ASKED_KEY)) as Partial<Asked> | null | undefined

  return { at: typeof kept?.at === 'number' ? kept.at : -Infinity, by: typeof kept?.by === 'string' ? kept.by : '', latest: typeof kept?.latest === 'string' ? kept.latest : null }
}

/** Puts the card on the board, or takes it off, its steps with it. */
async function show($: EngineInterface, next: NewVersion | null) {
  const now = await read($, newVersion)
  if (now?.latest !== next?.latest || now?.current !== next?.current) await update($, newVersion, () => next)
  if (!next && (await read($, updateSteps))) await update($, updateSteps, () => null)
}

/** What the card says of `latest`: null where it is not newer than the version in use, or the person wants no word of it. */
async function newsOf($: EngineInterface, latest: string | null): Promise<NewVersion | null> {
  const current = latest === null ? null : await modVersion($)
  if (latest === null || current === null || !isOlderVersion(current, latest)) return null
  const hidden = await $.store.get(HIDDEN_KEY)

  return typeof hidden === 'string' && !isOlderVersion(hidden, latest) ? null : { latest, current }
}

/**
 * One round, beside the board's own and never waited for by it. What is known already is shown at once; GitHub is asked
 * only where `mayAsk` (the poll's rounds, so a board opened for a moment asks nothing), while the board is on screen, and
 * when nobody on this computer asked within a day. The question is written down before it is made: one that fails, or that
 * a closed window never finished, counts too. A store that cannot be read or written asks nothing.
 */
export async function newVersionRound($: EngineInterface, mayAsk: boolean): Promise<void> {
  if (isBusy) return
  isBusy = true
  try {
    if (!(await isNoticeNowOn($))) return await show($, null)
    const isShown = (await $.ui.panes()).some(pane => pane.id === PANE && pane.isPlaced && pane.isShown)
    // A card drawn before the plugin was updated goes, whether the board is on screen or not.
    if (!isShown && !(await read($, newVersion))) return
    const before = await askedBefore($)
    await show($, await newsOf($, before.latest))
    const now = await $.clock.now()
    // A clock that was set back does not hold the question for longer than a day.
    if (!mayAsk || !isShown || Math.abs(now - before.at) < DAY_MS) return
    const by = `${now}-${Math.floor(Math.random() * 0x100000000).toString(16)}`
    await $.store.set(ASKED_KEY, { at: now, by, latest: before.latest } satisfies Asked)
    await $.clock.sleep(SETTLE_MS)
    if ((await askedBefore($)).by !== by || !(await isNoticeNowOn($))) return
    const latest = await askGithub($)
    if (latest === null) return
    await $.store.set(ASKED_KEY, { at: now, by, latest } satisfies Asked)
    // Turned off while GitHub was answering: nothing is put on the board.
    if (await isNoticeNowOn($)) await show($, await newsOf($, latest))
  } finally {
    isBusy = false
  }
}

/** The person wants no more word of this version, in any project on this computer; a newer one is told of again. */
export async function hideNewVersion($: EngineInterface, latest: string) {
  await $.store.set(HIDDEN_KEY, latest)
  await show($, null)
}

/** 怎麼更新, and 收起. */
export async function toggleUpdateSteps($: EngineInterface, isOpen: boolean) {
  await update($, updateSteps, () => (isOpen ? { copied: null, isCopied: false } : null))
}

/** The two commands, in order: the first renews the list of versions, without which the second finds nothing new. */
export const UPDATE_COMMANDS = ['claude plugin marketplace update claude-project-pm', 'claude plugin update project-pm@claude-project-pm'].join('\n')

/** What the person pastes to Claude: for those with the desktop app alone, who have no `claude` command. */
export const updateAsk = () => t('version.ask', { commands: UPDATE_COMMANDS })

/** Copies one of the two texts on the surface the press came from; where it cannot, the card says to select it. */
export async function copySteps($: EngineInterface, what: 'ask' | 'commands', surface: RenderSurface) {
  const text = what === 'ask' ? updateAsk() : UPDATE_COMMANDS
  let isCopied = false
  try {
    isCopied = (await $.ui.copy({ text, surface })).isCopied
  } catch {
    // An engine or a surface without a copy: the text is there to be selected.
  }
  await update($, updateSteps, steps => (steps ? { copied: what, isCopied } : steps))
}
