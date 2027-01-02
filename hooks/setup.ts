// One-click setup (T-51): a person who installed only the mod sets a project up with one button, and types no command.
// The mod gets the core's program of its own version from the project's GitHub release, checks it against the
// release's SHA256SUMS, shows what `init` would change, and runs `init --yes` on 設定; 移除設定 runs `uninstall --yes`.
//
// The mod's own `$.http.fetch` hands a body over as text and `$.fs.write` writes text only, so neither can carry a
// 100 MB program. The download goes through the system's own curl (by its full path: System32 on Windows, /usr/bin on
// macOS and Linux), one hop at a time: every address on the way must be https on one of GitHub's own hosts (GITHUB_HOSTS),
// so a redirect elsewhere stops it. Nothing is run before its SHA-256 matches; a file that does not match is emptied.
// What the core prints is never shown whole: only the list of changes and its notes, from `--json`.

import type { EngineInterface } from 'claude-code'
import { atom, read, update } from 'claude-code'

import type { AutoUpdate, LostCheck, Me, Setup, SetupError } from '../types'
import { readCopy } from './actions'
import { CORE_SERVER, coreHome, forgetCore, markSetUpHere } from './core'
import { getLang, t } from './messages'
import { say, unsay } from './notice'
import { hookMayTell, installedCoreVersion, isAllPutBack, isNews, isOlderVersion } from './coreversion'
import { isTakenOut } from './pushhook'
import { Sha256, fromBase64 } from './sha256'
import { isPlainProgram } from './webboard'

export { installedCoreVersion, isOlderVersion }

/** Setup before it is checked. */
export const NO_SETUP: Setup = { phase: 'unknown', project: '', changes: [], notes: [], error: null, failed: [] }
const me = atom({ plugin: 'project-pm', key: 'me' } as const, null as Me | null)
const setup = atom({ plugin: 'project-pm', key: 'setup' } as const, NO_SETUP)
const lostChecks = atom({ plugin: 'project-pm', key: 'lostChecks' } as const, {} as Record<string, LostCheck>)
const auto = atom({ plugin: 'project-pm', key: 'autoUpdate' } as const, null as AutoUpdate | null)

/** What stopped a version's automatic update for a project (autoupdate.ts), kept for every window and the next start: they all go by it. */
export const recordKey = (project: string) => `autoUpdate:${project}`
/**
 * The last version a card said the project was updated to, and when an automatic update applied it (0: a person did).
 * Kept so that a card that follows does not call a person's own update that, and so that where the project is older
 * again, every window knows that an update to this version was made (T-144): it is not made again by itself.
 */
export const appliedKey = (project: string) => `appliedByItself:${project}`

/** Says that the project was updated to `to`: by itself at `at`, or by a person (0), who leaves it as it is where this version was said already. */
export async function markApplied($: EngineInterface, project: string, to: string, at = 0) {
  if (!at && (await isApplied($, project, to))) return
  await $.store.set(appliedKey(project), { to, at }).catch(() => undefined)
}

/** Whether a card said, in any window, that the project was updated to `to` (markApplied). */
export async function isApplied($: EngineInterface, project: string, to: string): Promise<boolean> {
  const applied = (await $.store.get(appliedKey(project)).catch(() => null)) as { to?: unknown } | null | undefined

  return applied?.to === to
}

/** The last version whose 已更新 card the person answered with 知道了 (T-285): no card says it again, in any window or after a restart. */
export const seenKey = (project: string) => `seenUpdate:${project}`

export async function isSeen($: EngineInterface, project: string, version: string): Promise<boolean> {
  return (await $.store.get(seenKey(project)).catch(() => null)) === version
}

/**
 * 知道了 on the card of an update that is done. The card is put away with what it said, so not by changeCard, which would
 * hand its notes to the next one.
 */
export async function seeUpdate($: EngineInterface, project: string) {
  const { upgrade } = await read($, setup)
  if (upgrade) await $.store.set(seenKey(project), upgrade.to).catch(() => undefined)
  await update($, setup, (s): Setup => (s.phase === 'done' && s.project === project && !s.needsRestart ? { ...NO_SETUP, phase: 'set', project, ...(s.upgrade ? { version: s.upgrade.to } : {}) } : s))
}

/**
 * Kept once a project is seen set up (T-167): when it is not any more, its setup was removed, and nothing is got ready for
 * it before the person asks for that.
 */
const wasSetUpKey = (project: string) => `wasSetUp:${project}`

async function wasSetUp($: EngineInterface, project: string): Promise<boolean> {
  return (await $.store.get(wasSetUpKey(project)).catch(() => null)) === true
}

export async function markWasSetUp($: EngineInterface, project: string) {
  if (!(await wasSetUp($, project))) await $.store.set(wasSetUpKey(project), true).catch(() => undefined)
}

/** What the store keeps of a project's automatic updates, or null. */
export async function recordOf($: EngineInterface, project: string): Promise<AutoUpdate | null> {
  const kept = (await $.store.get(recordKey(project)).catch(() => null)) as AutoUpdate | null | undefined

  return kept && typeof kept === 'object' && kept.project === project && typeof kept.to === 'string' && Array.isArray(kept.lines) ? kept : null
}

/**
 * Nothing is kept of automatic updates of a project that is not set up: set up anew, it would speak of what was before
 * (T-125). Where something of the person's is kept goes on the card first (T-144).
 */
export async function forgetAuto($: EngineInterface, project: string) {
  const held = await read($, auto)
  await keepOnCard($, project, notesOf(leftOf(await recordOf($, project)), leftOf(held?.project === project ? held : null)))
  for (const key of [recordKey(project), appliedKey(project), seenKey(project)]) await $.store.delete(key).catch(() => undefined)
  await update($, auto, () => null)
}

/** Whether the card says of a press that it did not work: that is the press's until the person acts, or it is no longer so (T-125). */
export const isPressFailure = (s: Setup) => s.phase === 'failed' && s.error !== 'log'

/** `lines` as something said before, below what is said now: each once. */
const asBefore = (lines: string[]) => (lines.length ? [t('auto.saidBefore'), ...new Set(lines)] : [])

/** What a card's notes still hold of what was said before (T-137): a question of 更新 puts it there. */
export function saidIn(notes: string[]): string[] {
  const at = notes.indexOf(t('auto.saidBefore'))

  return at < 0 ? [] : notes.slice(at)
}

/** Several cards' notes as one's: what each says now, then what was said before, each line once. */
export function notesOf(...lists: string[][]): string[] {
  const now = new Set(lists.flatMap(notes => notes.slice(0, notes.length - saidIn(notes).length)))
  const before = lists.flatMap(notes => saidIn(notes).slice(1)).filter(line => !now.has(line))

  return [...now, ...asBefore(before)]
}

/**
 * What a card says that the next one must not lose (T-144): init's own words on what a press of 設定 or 更新 could not
 * put back, or uninstall's on what 移除設定 left, for they alone say where something of the person's is kept; and what it
 * says of that from before.
 */
function leftOfCard(s: Setup): string[] {
  const own = s.phase !== 'failed' || isAllPutBack(s.failed) ? [] : s.error === 'remove' ? [t('setup.error.remove'), ...s.failed] : s.error === 'init' ? s.failed : []

  return notesOf(asBefore(own), saidIn(s.notes))
}

/** `next` with `lines` (as said before) among its notes, but for what it says itself as a failure. A card of a project set up before has no place for notes: it is the other one then. */
function withKept(next: Setup, lines: string[]): Setup {
  const said = next.phase === 'failed' ? asBefore(lines.slice(1).filter(line => ![t(`setup.error.${next.error ?? 'download'}`), ...next.failed].includes(line))) : lines
  if (!said.length || said.every(line => next.notes.includes(line))) return next

  return { ...next, notes: notesOf(next.notes, said), phase: next.phase === 'set' ? 'done' : next.phase }
}

/**
 * The one way the card changes (T-144): whatever takes its place goes on saying, once, where something of the person's is
 * kept. So no step has to hand that on, and none can lose it; only another project's card starts without it.
 */
export async function changeCard($: EngineInterface, change: (s: Setup) => Setup) {
  await update($, setup, (s): Setup => {
    const next = change(s)
    if (next === s) return s
    const lines = !next.project || !s.project || next.project === s.project ? leftOfCard(s) : []

    return withKept(lines.length && !next.project ? { ...next, project: s.project } : next, lines)
  })
}

/** Puts on the project's card where something of the person's is kept (`lines`, as leftOf gives them): what held it so far, the record of an automatic update, is about to go (T-144). */
export async function keepOnCard($: EngineInterface, project: string, lines: string[]) {
  if (lines.length) await changeCard($, s => (s.project === project || s.phase === 'unknown' ? withKept({ ...s, project }, lines) : s))
}

/**
 * The card without the question a press of 更新 put on it, as the person said not now, or something newer is asked. What a
 * first setup asks is part of its list, and stays with it (T-141).
 */
export const withoutAsks = (card: Setup): Setup => {
  const { asks, ...s } = card

  return asks && s.upgrade ? { ...s, notes: saidIn(s.notes) } : card
}

/**
 * The same of an automatic update that failed, for the next one's question or failure, or a success, takes that one's
 * place. That it put back all of its own says nothing of what an earlier one had left: that stays (T-138).
 */
export function leftOf(held: AutoUpdate | null): string[] {
  if (!held) return []
  const at = held.lines.indexOf(t('auto.saidBefore'))
  const own = at < 0 ? held.lines : held.lines.slice(0, at)
  const isLeft = held.error === 'init' && !own.some(line => isAllPutBack([line]))

  return asBefore([...(isLeft ? own.filter(line => line !== t('auto.noAnswer')) : []), ...(at < 0 ? [] : held.lines.slice(at + 1))])
}

/** What the store goes on keeping of a question or a failure that no longer counts: where something of the person's is kept, for the next try, which is due at once; null where there is no such thing. */
export function restOf(record: AutoUpdate | null): AutoUpdate | null {
  const lines = leftOf(record)

  return record && lines.length ? { ...record, state: 'failed', error: 'offline', lines, tries: 0, nextAt: 0 } : null
}

/** The release the program comes from. */
export const REPO = 'AudiChang-hub/claude-project-pm'
/** The only hosts a download may reach: the release's address, and the two GitHub serves its files from. */
export const GITHUB_HOSTS = ['github.com', 'objects.githubusercontent.com', 'release-assets.githubusercontent.com'] as const
/** The most redirects a download follows (GitHub uses one). */
const MAX_HOPS = 4
/** How long one download may take: the program is about 100 MB. */
const DOWNLOAD_MS = 9 * 60_000
/**
 * How long the core's program may take at `init`, `update` or `uninstall`, pressed for or not: each command it asks
 * Claude Code for has a limit of its own, and putting all of it back takes as many again (T-135). The most
 * `$.process.run` gives.
 */
export const INSTALL_MS = 10 * 60_000
/**
 * Whether `at` is less than `ms` from `now`, before it or after it. A time further ahead was kept before the clock was
 * put back, and says nothing any more (T-251); one a little ahead still counts, or a small change of the clock would
 * begin a second of what is under way.
 */
export function isWithin(now: number, at: number, ms: number): boolean {
  return Math.abs(now - at) < ms
}
/** How much of the program one read takes: `$.fs.read`'s most. */
const CHUNK = 4 * 1024 * 1024
/** The most a download may bring: the program (about 100 MB today), and SHA256SUMS (a few hundred bytes). */
export const MAX_PROGRAM_BYTES = 200 * 1024 * 1024
export const MAX_SUMS_BYTES = 64 * 1024

/** Whether `url` is https on one of GitHub's own hosts: no user part, no other port, nothing a shell would read. */
export function isGithubUrl(url: string): boolean {
  const at = /^https:\/\/([a-z0-9.-]+)(?::443)?(?:[/?#][^\s"'`<>\\]*)?$/i.exec(url)

  return !!at && (GITHUB_HOSTS as readonly string[]).includes(at[1]!.toLowerCase())
}

/** The release file of the program for this computer, or null where the release has none. */
export function assetFor(platform: string | undefined, machine: string): string | null {
  const arm = /^(arm64|aarch64)$/i.test(machine.trim())
  if (platform === 'windows') return 'project-pm-windows-x64.exe'
  if (platform === 'macos') return arm ? 'project-pm-macos-arm64' : 'project-pm-macos-x64'
  if (platform === 'linux' || platform === 'wsl') return arm ? 'project-pm-linux-arm64' : /^(x86_64|amd64)$/i.test(machine.trim()) ? 'project-pm-linux-x64' : null

  return null
}

/** The SHA-256 SHA256SUMS gives for `asset` (sha256sum's lines: `<hex>  <name>`), or null. */
export function sumFor(sums: string, asset: string): string | null {
  for (const line of sums.split(/\r?\n/)) {
    const at = /^([0-9a-f]{64}) [ *](\S+)$/i.exec(line.trim())
    if (at && at[2] === asset) return at[1]!.toLowerCase()
  }

  return null
}

/** What curl's exit code means for the person: it could not reach the network, or the download failed. */
export function curlFailure(exitCode: number): SetupError {
  // 5, 6: no name lookup (offline); 7: no connection; 28: timed out; 35, 56: the connection broke. 63 (over
  // --max-filesize) and the rest: the download failed.
  return [5, 6, 7, 28, 35, 56].includes(exitCode) ? 'offline' : 'download'
}

/** The JSON line `init --json` or `uninstall --json` printed last, or null. */
export function jsonOf(stdout: string): Record<string, unknown> | null {
  const line = stdout.trim().split(/\r?\n/).at(-1) ?? ''
  try {
    const value = JSON.parse(line) as unknown

    return value && typeof value === 'object' ? (value as Record<string, unknown>) : null
  } catch {
    return null
  }
}

/** What the core lists in its answers, each a list of texts where it is there. */
const LISTS = ['changes', 'notes', 'asks', 'failed', 'lines'] as const
const isTexts = (value: unknown) => Array.isArray(value) && value.every(one => typeof one === 'string')

/**
 * The core's answer, where it makes sense: each of its lists is one, and where it is to say how something went, it has
 * `tells`, which does. Null for any other, whatever the exit code (T-251).
 */
export function answerOf(stdout: string, tells?: 'failed' | 'state'): Record<string, unknown> | null {
  const out = jsonOf(stdout)
  if (!out || Array.isArray(out)) return null
  if (tells && (tells === 'state' ? typeof out.state !== 'string' : !isTexts(out[tells]))) return null

  return LISTS.every(list => out[list] === undefined || isTexts(out[list])) ? out : null
}

export const texts = (value: unknown): string[] => (Array.isArray(value) ? value.filter((x): x is string => typeof x === 'string') : [])

/**
 * Whether the core's install log records a change init made for this project (its key, as the core and the mod share it).
 * One whose push check was taken out, while the hook stays for others (T-140), is not set up, whatever else is left of
 * it: only setting it up again has its pushes checked.
 */
export function isProjectSetUp(log: unknown, projectKey: string): boolean {
  const entries = log && typeof log === 'object' ? (log as { entries?: unknown }).entries : null

  return Array.isArray(entries) && entries.some(entry => !!entry && typeof entry === 'object' && (entry as { project?: unknown }).project === projectKey) && !isTakenOut(log, projectKey)
}

async function homeOf($: EngineInterface): Promise<string> {
  return ((await $.env.get('USERPROFILE')) ?? (await $.env.get('HOME')) ?? '.').replace(/\\/g, '/')
}

/** This mod's version: the core's release of the same number is the one it gets. */
export async function modVersion($: EngineInterface): Promise<string | null> {
  try {
    const { version } = JSON.parse(await $.fs.read(`${$.plugin.root}/.claude-plugin/plugin.json`)) as { version?: unknown }

    return typeof version === 'string' && /^\d+\.\d+\.\d+$/.test(version) ? version : null
  } catch {
    return null
  }
}

/** The system's own curl, by its full path, or null. */
async function curlOf($: EngineInterface, platform: string | undefined): Promise<string | null> {
  if (platform === 'windows') {
    const root = (await $.env.get('SystemRoot'))?.trim()
    const file = root && isPlainProgram(root) ? `${root.replace(/[\\/]+$/, '')}\\System32\\curl.exe` : null

    return file && (await $.fs.exists(file)) ? file : null
  }

  return (await $.fs.exists('/usr/bin/curl')) ? '/usr/bin/curl' : null
}

/** Asks again what gave no answer: once is chance. Null where there is none the second time either. */
async function askTwice<T>(ask: () => Promise<T>): Promise<T | null> {
  for (let nth = 0; nth < 2; nth++) {
    try {
      return await ask()
    } catch {
      // Asked once more, or given up on.
    }
  }

  return null
}

/** This computer's processor, as uname names it (Windows: its program is x64, which ARM runs too); null where uname does not say. */
async function machineOf($: EngineInterface, platform: string | undefined): Promise<string | null> {
  if (platform === 'windows') return 'x86_64'

  return askTwice(async () => {
    const { exitCode, stdout } = await $.process.run(['/usr/bin/uname', '-m'], { timeoutMs: 10_000 })
    if (exitCode !== 0 || !stdout.trim()) throw new Error(`uname: exit code ${exitCode}`)

    return stdout.trim()
  })
}

/**
 * Downloads `url` to `file` with curl, one hop at a time: each address must be https on GitHub's hosts, and only a
 * 200 answer is kept, of at most `maxBytes` (curl stops past it, and what arrived is measured again). `--globoff`: an
 * address's [] and {} are taken as they are, never as a set of addresses. Null when it arrived; else what went wrong.
 */
export async function download($: EngineInterface, curl: string, url: string, file: string, maxBytes: number, onHop: () => Promise<boolean> = async () => true): Promise<SetupError | null> {
  let at = url
  for (let hop = 0; hop <= MAX_HOPS; hop++) {
    if (!isGithubUrl(at) || !(await onHop())) return 'download'
    const argv = [curl, '--proto', '=https', '--tlsv1.2', '--silent', '--show-error', '--max-redirs', '0', '--connect-timeout', '20', '--max-time', String(DOWNLOAD_MS / 1000), '--max-filesize', String(maxBytes), '--create-dirs', '--output', file, '--write-out', '%{http_code} %{redirect_url}', '--globoff', at]
    const ran = await $.process.run(argv, { timeoutMs: DOWNLOAD_MS + 30_000 }).catch(() => null)
    if (!ran) return 'download'
    if (ran.exitCode !== 0) return curlFailure(ran.exitCode)
    const [code = '', next = ''] = ran.stdout.trim().split(/\s+/)
    if (code === '404') return 'notReady'
    if (code === '200') {
      const there = await askTwice(() => $.fs.stat(file))
      // It came, and something holds it by now (T-251).
      if (!there && (await $.fs.exists(file).catch(() => true))) return 'unread'

      return there && there.size <= maxBytes ? null : 'download'
    }
    if (!/^30[12378]$/.test(code) || !next) return 'download'
    at = next
  }

  return 'download'
}

/** What a refusal of `$.http.fetch` means: the host's network policy refused it, or the network is not there. */
export function fetchFailure(error: unknown): SetupError {
  return /polic|refus|denied|forbidden|not allowed|blocked/i.test(error instanceof Error ? error.message : String(error)) ? 'blocked' : 'offline'
}

/**
 * The release's SHA256SUMS, through the host's own `$.http.fetch`, before curl runs at all: the organization's web-fetch
 * policy is over `$.http.fetch` and not over curl, so when the host refuses the release, or cannot reach it, the mod
 * runs no curl (SetupError 'blocked' or 'offline'). A redirect is followed only to GitHub's hosts, one hop at a time.
 */
export async function sumsByHost($: EngineInterface, url: string): Promise<string | SetupError> {
  let at = url
  for (let hop = 0; hop <= MAX_HOPS; hop++) {
    if (!isGithubUrl(at)) return 'download'
    let got: Awaited<ReturnType<EngineInterface['http']['fetch']>>
    try {
      // `manual`: the engine itself would follow it anywhere. A Claude Code before that option does (2.1.328).
      got = await $.http.fetch(at, { redirect: 'manual' })
    } catch (error) {
      return fetchFailure(error)
    }
    if (got.ok) return got.text.length <= MAX_SUMS_BYTES ? got.text : 'download'
    if (got.status === 403) return 'blocked'
    if (got.status === 404) return 'notReady'
    const next = got.headers.location ?? ''
    if (!/^30[12378]$/.test(String(got.status)) || !next) return 'download'
    at = next
  }

  return 'download'
}

/** The size the release lists for `asset`, through `$.http.fetch` (GitHub's API), or null when it does not say. */
async function releaseSizeOf($: EngineInterface, version: string, asset: string): Promise<number | null> {
  try {
    const got = await $.http.fetch(`https://api.github.com/repos/${REPO}/releases/tags/v${version}`, { headers: { accept: 'application/vnd.github+json' } })
    const assets = got.ok ? (JSON.parse(got.text) as { assets?: unknown }).assets : null
    const one = Array.isArray(assets) ? (assets as { name?: unknown; size?: unknown }[]).find(a => a?.name === asset) : null

    return typeof one?.size === 'number' && one.size > 0 ? one.size : null
  } catch {
    return null
  }
}

/** The SHA-256 of `file`, read in ranges (`$.fs.read` hands over 4 MiB at most). */
export async function sha256Of($: EngineInterface, file: string): Promise<string> {
  const { size } = await $.fs.stat(file)
  const hash = new Sha256()
  const decode = (Uint8Array as unknown as { fromBase64?: (text: string) => Uint8Array }).fromBase64 ?? fromBase64
  for (let offset = 0; offset < size; offset += CHUNK) {
    const piece = await $.fs.read(file, { as: 'bytes', offset, length: Math.min(CHUNK, size - offset) })
    hash.update(decode(piece.base64))
  }

  return hash.hex()
}

/** A program checked against SHA256SUMS, kept in the store by its path, size and time, so it is not read again. */
type CheckedFile = { size: number; mtimeMs: number; sha: string }
/** Null: a window found that the file is not to be trusted. One that is not there says less: two windows that write at once lose one's word. */
type Checked = Record<string, CheckedFile | null>
const CHECKED_KEY = 'coreChecked'

/**
 * The same as this window last had it, by path (T-206), for when the store cannot be read, or did not keep what was
 * written: `one` holds for as long as the store says one of `over`, and is null for a file that is not to be trusted any
 * more. Once the store says something else of the file (another window has checked it anew, or trusts it no more), that
 * goes before it. Once it says nothing of it any more, or again what it `was` before this window wrote, another window
 * wrote from what it had read earlier (`isLost`): the file is not taken for checked as something begins, but what has
 * begun goes on by `one`, whose SHA-256 is read afresh all the same. `over` is null while what the store has is not
 * known: what it is then first found to have is what `one` came after. Not let go of as forgetUnsaved does: a press may
 * be between its check and its start then.
 */
const ownChecks = new Map<string, { one: CheckedFile | null; over: string[] | null; was?: string; isLost?: boolean }>()

/** What the store says of `file`, to be compared; of one that it does not have, NO_WORD. */
const NO_WORD = ''
function wordOn(kept: Checked, file: string): string {
  return file in kept ? JSON.stringify(kept[file]) : NO_WORD
}

/** What the store has of it, which this window goes by from then on; null where it cannot be read. */
async function keptChecks($: EngineInterface): Promise<Checked | null> {
  let kept: Checked
  try {
    const said = await $.store.get(CHECKED_KEY)
    // What makes no sense says nothing of any file (T-251).
    kept = said && typeof said === 'object' && !Array.isArray(said) ? (said as Checked) : {}
  } catch {
    return null
  }
  for (const [file, own] of ownChecks) {
    const now = wordOn(kept, file)
    own.isLost = !!own.over && !own.over.includes(now)
    if (!own.isLost) own.over = [now]
    else if (now !== NO_WORD && now !== own.was) ownChecks.delete(file)
  }
  for (const [file, one] of Object.entries(kept)) if (!ownChecks.has(file)) ownChecks.set(file, { one, over: [wordOn(kept, file)] })

  return kept
}

/** Keeps `one` of `file`, or (null) that it is not to be trusted any more: in this window, and in the store. */
async function keepChecked($: EngineInterface, file: string, one: CheckedFile | null) {
  const before = await keptChecks($)
  const was = before ? wordOn(before, file) : undefined
  // What was written may not be there, though the store took it: it is as before then, or another window's write took its place.
  ownChecks.set(file, { one, over: was === undefined ? null : [was, JSON.stringify(one), NO_WORD], was })
  // Where it cannot be read, nothing is written: that would take what it has of the other files away.
  if (!before) return
  await $.store.set(CHECKED_KEY, { ...before, [file]: one }).catch(() => undefined)
  // Which of them it is: from here on, anything else is another window's word.
  await keptChecks($)
}

export async function isStillChecked($: EngineInterface, file: string): Promise<boolean> {
  await keptChecks($)
  const own = ownChecks.get(file)
  if (!own?.one || own.isLost) return false
  const { one } = own
  const now = await $.fs.stat(file).catch(() => null)

  return !!now && now.kind === 'file' && now.size === one.size && now.mtimeMs === one.mtimeMs
}

/**
 * Null where `file` still has the SHA-256 it was checked with, read afresh (about 3 s for the program) right before it
 * changes anything; else why it is not to be run. When it has another one, it is forgotten as checked, and (the mod's own
 * download) is emptied. One that cannot be read now may be the same all the same (T-251): it stays as it is, for the next
 * time.
 */
export async function whyNotRun($: EngineInterface, file: string, places: Places): Promise<'checksum' | 'unread' | null> {
  await keptChecks($)
  const sha = ownChecks.get(file)?.one?.sha
  if (sha) {
    const now = await sha256Of($, file).catch(() => null)
    if (now === null) {
      await noteUnread($, places, file)

      return 'unread'
    }
    if (now === sha) return null
  }
  await keepChecked($, file, null)
  if (file === places.downloaded) await $.fs.write(file, '').catch(() => undefined)

  return 'checksum'
}

async function markChecked($: EngineInterface, file: string, sha: string) {
  const { size, mtimeMs } = await $.fs.stat(file)
  await keepChecked($, file, { size, mtimeMs, sha })
}

/**
 * The mod's own downloads that could not be read (T-251), each told by a small file beside it: so that the next try, of
 * any window and after any restart, and also where the store takes nothing, reads what is there before it gets 100 MB
 * once more. It says nothing of whether the program is the published one: that is found out each time. Kept here where
 * the folder does not take it.
 */
const UNREAD_MARK = '.unread'
const unreadHere = new Set<string>()
/** A download, by the name of its mark: a press's own, or an automatic update's (autoupdate.ts downloadOf). */
const MARKED = /^((?:auto-[\w-]*-)?project-pm-\d+\.\d+\.\d+(?:\.exe)?)\.unread$/

/** `file` cannot be read now: the card says which one, and the mod's own is read before it is got anew. */
async function noteUnread($: EngineInterface, places: Places, file: string) {
  places.unread = file
  if (file === places.installed) return
  await $.fs.write(`${file}${UNREAD_MARK}`, 'unread').catch(() => unreadHere.add(file))
}

async function forgetUnread($: EngineInterface, file: string) {
  unreadHere.delete(file)
  await $.fs.write(`${file}${UNREAD_MARK}`, '').catch(() => undefined)
}

/** This version's downloads that could not be read, this window's own first. */
async function unreadOnes($: EngineInterface, places: Places): Promise<string[]> {
  const folder = await downloadFolder($)
  const marks = await $.fs.list(folder).catch(() => [])
  const marked = marks.flatMap(({ name, size }) => (size ? (MARKED.exec(name)?.[1] ?? []) : [])).map(name => `${folder}/${name}`)
  const program = places.installed.replace(/^.*\//, '')
  // One that came, and that cannot even be looked at now, was not marked where that is so for the first time.
  const isShut = (await $.fs.exists(places.downloaded).catch(() => false)) && !(await askTwice(() => $.fs.stat(places.downloaded)))
  const ones = new Set([...unreadHere, ...marked, ...(isShut ? [places.downloaded] : [])].filter(file => file.endsWith(program)))

  return [...(ones.delete(places.downloaded) ? [places.downloaded] : []), ...ones]
}

/** What there is to do about a program that cannot be read, for the card, below that it cannot. */
export function unreadHow(places: Places): string[] {
  const { unread, installed, platform } = places
  if (!unread) return []

  return [t(unread === installed ? 'setup.unreadInstalled' : 'setup.unreadDownload', { file: platform === 'windows' ? unread.replace(/\//g, '\\') : unread })]
}

/**
 * Where things are: the core's installed program (init's ~/.project-pm/bin), and where the mod downloads its own.
 * `isJustRead`: programOf has read the whole program and found that it matches, so it need not be read again at once.
 * `unread`: the one that could not be read (unreadHow).
 */
export type Places = { version: string; asset: string; installed: string; downloaded: string; curl: string | null; platform: string | undefined; isJustRead?: boolean; unread?: string }

/** The folder of the mod's own downloads. Told without starting a program. */
export async function downloadFolder($: EngineInterface): Promise<string> {
  const data = (await $.process.hookEnv().catch(() => ({}) as Record<string, string>)).CLAUDE_PLUGIN_DATA

  return `${(data || `${await homeOf($)}/.claude/plugins/data/project-pm`).replace(/\\/g, '/').replace(/\/+$/, '')}/core`
}

export async function placesOf($: EngineInterface): Promise<Places | SetupError> {
  const version = await modVersion($)
  // What cannot be told is no word of this computer, and may be tried again (T-251): the version, its system, its processor.
  if (!version) return 'download'
  const info = await askTwice(() => $.session.info())
  if (!info) return 'download'
  const { platform } = info
  if (info.isHosted) return 'platform'
  const machine = await machineOf($, platform)
  if (machine === null) return 'download'
  const asset = assetFor(platform, machine)
  if (!asset) return 'platform'
  const ext = platform === 'windows' ? '.exe' : ''

  return {
    version,
    asset,
    installed: `${await coreHome($)}/bin/project-pm-${version}${ext}`,
    downloaded: `${await downloadFolder($)}/project-pm-${version}${ext}`,
    curl: await curlOf($, platform),
    platform,
  }
}

// ── A release whose files GitHub does not have yet (T-206) ──
//
// main may name a version before its release is out. That is no failure: it is asked again every 10 minutes, 18 times in
// all (about 3 hours). Then it is given up on: the automatic update looks once a day, and without it only a press does.
// Kept for every window and every later start, each version by itself: two windows may run two of them.
// Anything else that comes of asking ends the waiting (`trouble`): it is said, and spaced, as it is without one. The
// count stays, so that files found missing again go on from it.

const NOT_READY_KEY = 'coreNotReady'
const NOT_READY_MS = 10 * 60_000
/** A poll's worth: one due in 10 minutes is not left for the round after it. */
const NOT_READY_SLACK_MS = 30_000
const MAX_NOT_READY = 18
/** How long after that the automatic update looks again. */
const GIVEN_UP_MS = 24 * 60 * 60_000
/** How long the card says that a press has just looked. */
const ASKED_MS = 60_000
/** What asking may come to, but for the files not being there. */
const TROUBLES = ['offline', 'blocked', 'download', 'checksum', 'unread'] as const
type NotReady = { version: string; checks: number; nextAt: number; trouble?: SetupError }
/** As the store has it: the last version asked for, and all others: one left out would be counted from nothing again. */
type KeptNotReady = NotReady & { others?: NotReady[] }

/**
 * What the store did not take, by version: it holds for this window, in place of what the store had then (`over`), for
 * as long as the store still has that. Without it GitHub would be asked at every poll.
 */
const unsaved = new Map<string, { one: NotReady | null; over: string }>()
/** As the module has it when it is loaded anew, which a change of the automatic update in `/config` does. */
export const forgetUnsaved = () => unsaved.clear()

/** All that the store has, the last one asked for first; what makes no sense in it is left out. */
async function keptNotReady($: EngineInterface): Promise<NotReady[]> {
  const kept = (await $.store.get(NOT_READY_KEY).catch(() => null)) as KeptNotReady | null | undefined
  if (!kept || typeof kept !== 'object') return []
  const { others, ...last } = kept

  return [last, ...(Array.isArray(others) ? others : [])].flatMap(one => {
    if (typeof one?.version !== 'string' || !Number.isInteger(one.checks) || one.checks < 0 || typeof one.nextAt !== 'number') return []
    const { version, checks, nextAt, trouble } = one

    // A word this version does not know is told as any download that did not finish.
    return [{ version, checks, nextAt, ...(trouble ? { trouble: TROUBLES.find(known => known === trouble) ?? 'download' } : {}) }]
  })
}

const asKept = (one: NotReady | null | undefined) => JSON.stringify(one ?? null)

export async function notReadyOf($: EngineInterface, version: string): Promise<NotReady | null> {
  const one = (await keptNotReady($)).find(each => each.version === version) ?? null
  const own = unsaved.get(version)

  return own && own.over === asKept(one) ? own.one : one
}

/** Keeps `one` of `version`, or (null) nothing of it any more. */
async function keepNotReady($: EngineInterface, version: string, one: NotReady | null) {
  const others = (await keptNotReady($)).filter(each => each.version !== version)
  const [last, ...more] = one ? [one, ...others] : others
  await (last ? $.store.set(NOT_READY_KEY, more.length ? { ...last, others: more } : last) : $.store.delete(NOT_READY_KEY)).catch(() => undefined)
  const now = (await keptNotReady($)).find(each => each.version === version)
  if (asKept(now) === asKept(one)) unsaved.delete(version)
  else unsaved.set(version, { one, over: asKept(now) })
}

const isGivenUp = (one: NotReady | null) => !!one && one.checks >= MAX_NOT_READY

/** Whether `version`'s files were not there when it was last asked for. */
export const isAwaited = (one: NotReady | null) => !!one && !one.trouble

const waitMs = (checks: number) => (checks >= MAX_NOT_READY ? GIVEN_UP_MS : NOT_READY_MS)

/**
 * Whether the release is not to be asked for by itself now: it was a moment ago, or often enough. `isByItself`: for the
 * automatic update, which goes on once a day. A time further off than any that is set here (the clock was put back, say)
 * is none: it is asked now, and the time set anew.
 */
export const isHeldBack = (one: NotReady | null, now: number, isByItself = false) => {
  if (!one || !isAwaited(one)) return false
  if (isGivenUp(one) && (!isByItself || one.nextAt <= 0)) return true

  return now < one.nextAt - NOT_READY_SLACK_MS && one.nextAt - now <= waitMs(one.checks) + NOT_READY_SLACK_MS
}

/** One more time the release was asked for and was not there. */
async function noteNotReady($: EngineInterface, version: string) {
  const checks = ((await notReadyOf($, version))?.checks ?? 0) + 1
  await keepNotReady($, version, { version, checks, nextAt: (await $.clock.now()) + waitMs(checks) })
}

/** Given up on with no word of when to look again: a day from now. */
export async function spaceNotReady($: EngineInterface, one: NotReady | null) {
  if (one && isAwaited(one) && isGivenUp(one) && one.nextAt <= 0) await keepNotReady($, one.version, { ...one, nextAt: (await $.clock.now()) + GIVEN_UP_MS })
}

/** Asking for `version` came to something else than its files not being there: it is not waited for any more. */
async function endWaiting($: EngineInterface, version: string, trouble: SetupError) {
  const one = await notReadyOf($, version)
  if (one) await keepNotReady($, version, { ...one, trouble })
}

async function forgetNotReady($: EngineInterface, version: string) {
  await keepNotReady($, version, null)
}

/** What a card says of it: `version`'s files are not there (yet). */
async function notReadyFacts($: EngineInterface, version: string): Promise<NonNullable<Setup['notReady']>> {
  return { version, isGivenUp: isGivenUp(await notReadyOf($, version)) }
}

/** The card of a project while `version`'s files are not there; `upgrade`: what an older core's project waits for. */
async function notReadyCard($: EngineInterface, project: string, version: string, upgrade?: Setup['upgrade']): Promise<Setup> {
  return { ...NO_SETUP, phase: 'failed', project, error: 'notReady', notReady: await notReadyFacts($, version), ...(upgrade ? { upgrade } : {}) }
}

/** A card the person put off stays so, whatever it comes to say. */
const putOff = (s: Setup): Pick<Setup, 'isHidden'> => (s.isHidden ? { isHidden: true } : {})
const isSameWait = (a: Setup['notReady'], b: Setup['notReady']) => a?.version === b?.version && a?.isGivenUp === b?.isGivenUp

/** Has the card of an offered update say instead that its files are not there yet (the automatic update's look). */
export async function showNotReady($: EngineInterface, project: string, upgrade: { from: string; to: string }) {
  const card = await notReadyCard($, project, upgrade.to, upgrade)
  await changeCard($, s => (s.project !== project || !(s.phase === 'ready' || s.error === 'notReady') || (s.error === 'notReady' && isSameWait(s.notReady, card.notReady)) ? s : { ...card, ...putOff(s) }))
}

/** The files are there, or (`trouble`) something else stands in the way: a card that waited for them offers the update again, to `to` where the mod is another version by now. */
export async function endNotReady($: EngineInterface, project: string, to?: string, trouble?: SetupError) {
  await changeCard($, s => (s.project === project && s.error === 'notReady' && s.upgrade ? { ...NO_SETUP, phase: 'ready', project, upgrade: to ? { ...s.upgrade, to } : s.upgrade, ...putOff(s), ...(trouble ? { trouble } : {}) } : s))
}

const releaseUrl = (version: string) => `https://github.com/${REPO}/releases/download/v${version}`

/** Whether the release's files can be got now, without getting the program: its SHA256SUMS, and the head of the program's file. */
async function askRelease($: EngineInterface, places: Places): Promise<SetupError | null> {
  const base = releaseUrl(places.version)
  const sums = await sumsByHost($, `${base}/SHA256SUMS`)
  if (sums === 'offline' || sums === 'blocked' || sums === 'download' || sums === 'notReady') return sums
  if (!places.curl || !sumFor(sums, places.asset)) return 'download'
  const argv = [places.curl, '--proto', '=https', '--tlsv1.2', '--silent', '--show-error', '--head', '--max-redirs', '0', '--connect-timeout', '20', '--max-time', '30', '--write-out', '\n%{http_code}', '--globoff', `${base}/${places.asset}`]
  const ran = await $.process.run(argv, { timeoutMs: 40_000 }).catch(() => null)
  if (!ran) return 'download'
  if (ran.exitCode !== 0) return curlFailure(ran.exitCode)
  const code = ran.stdout.trim().split(/\s+/).at(-1) ?? ''

  return code === '404' ? 'notReady' : /^(200|30[12378])$/.test(code) ? null : 'download'
}

/** A card that waited says what stands in the way now instead; one that was put off stays so: an update is offered again, and both say it once they are called back. */
async function showTrouble($: EngineInterface, project: string, trouble: SetupError) {
  if ((await read($, setup)).isHidden) return endNotReady($, project, undefined, trouble)
  await changeCard($, s => (s.project === project && s.error === 'notReady' ? { ...s, error: trouble, notReady: undefined } : s))
}

/** A card that waits for an update's files asks again: once they are there it offers 更新; nothing is downloaded or installed. */
async function askAgain($: EngineInterface, project: string) {
  const places = await placesOf($)
  if (typeof places === 'string') return
  const trouble = await askRelease($, places)
  if (!trouble) {
    await forgetNotReady($, places.version)

    return endNotReady($, project, places.version)
  }
  if (trouble !== 'notReady') {
    await endWaiting($, places.version, trouble)

    return showTrouble($, project, trouble)
  }
  await noteNotReady($, places.version)
  await followWait($, project, places.version)
}

/** A card that waits says how it stands by now, whichever window asked last, and of the version the mod is by now. */
async function followWait($: EngineInterface, project: string, version: string) {
  const notReady = await notReadyFacts($, version)
  await changeCard($, s => (s.project !== project || s.error !== 'notReady' || isSameWait(s.notReady, notReady) ? s : { ...s, notReady, ...(s.upgrade ? { upgrade: { ...s.upgrade, to: version } } : {}) }))
}

/** When a press last looked, on a card that still waits; null takes it off. */
async function markAsked($: EngineInterface, project: string, askedAt: number | null) {
  await changeCard($, s => {
    if (s.project !== project || !s.notReady || (askedAt ?? undefined) === s.notReady.askedAt) return s
    const { askedAt: _, ...notReady } = s.notReady

    return { ...s, notReady: askedAt === null ? notReady : { ...notReady, askedAt } }
  })
}

/** 再檢查一次, on a card that was given up on, and 重試 on a removal that found no files: one look, by the press, and the card says that it was made. */
export async function checkRelease($: EngineInterface, projectPath: string, projectKey: string) {
  const card = await read($, setup)
  if (card.project !== projectKey || (card.error !== 'notReady' && card.error !== 'notReadyRemove')) return
  await markAsked($, projectKey, null)
  if (card.error === 'notReadyRemove') await removeSetup($, projectPath, projectKey)
  else if (!card.upgrade) await checkSetup($, projectPath, projectKey, true)
  else await askAgain($, projectKey)
  await markAsked($, projectKey, await $.clock.now())
}

let isAsking = false

/**
 * The poll's part: a card that waits for a release asks again when it is due. `isByItself`: the automatic update is on
 * and will get this update, so it does the asking (autoupdate.ts).
 */
export async function notReadyRound($: EngineInterface, isByItself: () => Promise<boolean>) {
  const card = await read($, setup)
  if (isAsking || card.phase !== 'failed' || !card.notReady) return
  const self = await read($, me)
  const version = await modVersion($)
  if (!self || self.projectKey !== card.project || !version) return
  const now = await $.clock.now()
  const { askedAt } = card.notReady
  if (askedAt !== undefined && Math.abs(now - askedAt) >= ASKED_MS) await markAsked($, card.project, null)
  // A removal is made again by a press alone.
  if (card.error !== 'notReady') return
  const one = await notReadyOf($, version)
  // A first setup is not the automatic update's: it waits for the person's list and press.
  const isLeft = !!card.upgrade && (await isByItself())
  // Another window, or a download, found something else meanwhile: nothing is asked for from here.
  if (one?.trouble) return isLeft ? endNotReady($, card.project, version) : showTrouble($, card.project, one.trouble)
  // The mod is another version by now, which was not asked for yet: the automatic update does that next.
  if (isLeft && !one && card.notReady.version !== version) return endNotReady($, card.project, version)
  await followWait($, card.project, version)
  // A first setup that was put off is not got ready behind the person's back.
  if (isLeft || isHeldBack(one, now) || (card.isHidden && !card.upgrade)) return
  isAsking = true
  try {
    // A first setup: as when it was first looked at, which lists its changes once the program is here.
    if (!card.upgrade) return await checkSetup($, self.projectPath, card.project, true)
    await askAgain($, card.project)
  } finally {
    isAsking = false
  }
}

/**
 * The program to run, checked: the installed one when it is there, else the downloaded one, downloaded now when it is
 * not there yet. Each is run only once its SHA-256 matches the release's SHA256SUMS. `onDownload` is told as each hop
 * of the download begins; once it answers false, none does, and the file is left as it is (T-135). A download that could
 * not be read is read first (T-251), and is `places.downloaded` from then on: it is got anew only where it is gone, or
 * another file.
 */
export async function programOf($: EngineInterface, places: Places, onDownload: (bytes: number | null) => Promise<boolean | void> = async () => undefined): Promise<string | SetupError> {
  for (const file of [places.installed, places.downloaded]) if (await isStillChecked($, file)) return file
  const ended = async (error: SetupError) => {
    await endWaiting($, places.version, error)

    return error
  }
  if (!places.curl) return ended('download')
  const base = releaseUrl(places.version)
  const notOut = async () => {
    await noteNotReady($, places.version)

    return 'notReady' as const
  }
  // The host is asked first: when it refuses the release or cannot reach it, no curl runs.
  const sums = await sumsByHost($, `${base}/SHA256SUMS`)
  if (sums === 'notReady') return notOut()
  if (sums === 'offline' || sums === 'blocked' || sums === 'download') return ended(sums)
  const expected = sumFor(sums, places.asset)
  if (!expected) return ended('download')
  // The installed program (init copied it from a download of its own) is taken when it matches; else ours.
  if ((await $.fs.exists(places.installed)) && (await askTwice(() => sha256Of($, places.installed))) === expected) {
    await markChecked($, places.installed, expected)
    places.isJustRead = true
    await forgetNotReady($, places.version)

    return places.installed
  }
  /** A download cannot be read now: never run, and the next try reads it first. */
  const heldUp = async (file: string) => {
    await noteUnread($, places, file)

    return ended('unread')
  }
  /** `places.downloaded`, just read, is the published one: from here on it may be run. */
  const take = async () => {
    if (places.platform !== 'windows') {
      const made = await $.process.run(['/bin/chmod', '755', places.downloaded], { timeoutMs: 10_000 }).catch(() => null)
      if (made?.exitCode !== 0) return ended('download')
    }
    try {
      await markChecked($, places.downloaded, expected)
    } catch {
      return heldUp(places.downloaded)
    }
    places.isJustRead = true
    await forgetNotReady($, places.version)

    return places.downloaded
  }
  let held: string | null = null
  for (const file of await unreadOnes($, places)) {
    const sha = (await $.fs.exists(file).catch(() => true)) ? await askTwice(() => sha256Of($, file)) : ''
    if (sha === expected) {
      places.downloaded = file

      return take()
    }
    if (sha === null) held ??= file
    else await forgetUnread($, file)
  }
  // Another 100 MB would fare no better: what holds the one holds the next.
  if (held) return heldUp(held)
  // Said at once ("about 100 MB"), then with the size the release lists, once GitHub has said it.
  let isWanted = (await onDownload(null)) !== false
  const size = isWanted ? await releaseSizeOf($, places.version, places.asset) : null
  const onHop = async () => (isWanted &&= (await onDownload(size)) !== false)
  const got = await download($, places.curl, `${base}/${places.asset}`, places.downloaded, MAX_PROGRAM_BYTES, onHop)
  if (!isWanted) return 'download'
  const sha = got ? null : await askTwice(() => sha256Of($, places.downloaded))
  if (got === 'unread' || (!got && sha === null)) return heldUp(places.downloaded)
  if (got) {
    // Whatever part of it came is never run (it is not checked), and is emptied.
    await $.fs.write(places.downloaded, '').catch(() => undefined)

    return got === 'notReady' ? notOut() : ended(got)
  }
  if (sha !== expected) {
    // Never run, and nothing left that could be: what came is emptied.
    await $.fs.write(places.downloaded, '').catch(() => undefined)

    return ended('checksum')
  }

  return take()
}

/** Why a command did not start, by the code in the engine's own words (`… failed to start: EPERM: …`); null where it did start (its time was up, say). */
const startFailure = (error: unknown): string | null => /\bfailed to start: (E[A-Z]+|UNKNOWN)\b/.exec(error instanceof Error ? error.message : String(error))?.[1] ?? null

/**
 * Runs the core as runCore does, and says apart that the system would not let it start (T-164): Windows' Smart App
 * Control, an antivirus or a policy. Trying again does not help there, as it may where the program was only in use.
 *
 * An antivirus may also take the program away as it is started: Windows then gives an exit code like any other, so that
 * it said nothing and its file is gone tells. Not where the core's install lock is there: it was at work by then, and
 * may have changed something.
 */
async function startCore($: EngineInterface, program: string, args: string[], projectPath: string) {
  try {
    const ran = await $.process.run([program, ...args], { cwd: projectPath, env: { PROJECT_PM_LANG: getLang() }, timeoutMs: INSTALL_MS })
    const isThere = async (file: string) => $.fs.exists(file).catch(() => true)
    const isRefused = ran.exitCode !== 0 && !jsonOf(ran.stdout) && !(await isThere(program)) && !(await isThere(`${await coreHome($)}/install-log.json.lock`))

    return { ran, isRefused }
  } catch (error) {
    return { ran: null, isRefused: /^(EPERM|EACCES|E?UNKNOWN|ENOEXEC)$/.test(startFailure(error) ?? '') }
  }
}

/** Runs the core with `args`, in the project's folder and the mod's language. */
export async function runCore($: EngineInterface, program: string, args: string[], projectPath: string) {
  return (await startCore($, program, args, projectPath)).ran
}

/**
 * What git says that stands in the way of a setup here, asked before anything is downloaded (T-164): `noGit` where this
 * computer has none that works, `notGit` where the folder is in no git project. Null where it is in one, and where git
 * did not say (too slow, an owner it does not trust): setup goes on then, and the core asks for itself.
 */
async function gitTrouble($: EngineInterface, projectPath: string): Promise<'noGit' | 'notGit' | null> {
  try {
    // LC_ALL: its words are read, so they have to be the English ones.
    const { exitCode, stderr } = await $.process.run(['git', 'rev-parse', '--git-dir'], { cwd: projectPath, env: { LC_ALL: 'C' }, timeoutMs: 10_000 })
    if (exitCode === 0) return null
    // A Mac without Apple's developer tools has a `git` that only asks to install them.
    if (/^xcode-select: .*no developer tools|^xcrun: error: invalid active developer path/im.test(stderr)) return 'noGit'

    return /^fatal: not a git repository \(or any/m.test(stderr) ? 'notGit' : null
  } catch (error) {
    // Where the folder itself is gone, git does not start either, by the same code.
    return startFailure(error) === 'ENOENT' && (await $.fs.exists(projectPath).catch(() => false)) ? 'noGit' : null
  }
}

export const busyPhases = new Set<Setup['phase']>(['fetching', 'applying', 'removing'])

/**
 * A check under way. Set before the first await: the phase in the state says 'fetching' only some awaits later, so two
 * refreshes (or two presses of 重試) at once would both pass and run two downloads into the same file.
 */
let isChecking = false

/** Whether this copy of the module is at a press of 設定, 更新 or 移除設定: a copy loaded since does not hold it, and goes by the card's `run`. */
let isPressedHere = false
/** How long the core's install lock may go without a sign, one every 2 s, before init or uninstall is taken to have ended (or not to have begun). */
const SIGN_MS = 60_000

/**
 * Whether what the card shows under way is over though the card does not say so (T-135): the mod was loaded anew
 * meanwhile, and the copy that waited for it is gone. Never while it may still run: not while init or uninstall (this or
 * another one) holds the core's install lock, nor, where that says nothing, before the time the engine gives a step has
 * passed. Asked by checkSetup alone, one at a time: a `fetching` of this copy's own is a check's, or a press's.
 */
async function isLeftOver($: EngineInterface, card: Setup): Promise<boolean> {
  if (!busyPhases.has(card.phase) || isPressedHere) return false
  const now = await $.clock.now()
  if (!card.run) {
    // Begun by an older copy of the mod, which did not say when: it counts from now.
    await changeCard($, s => (s.phase === card.phase && !s.run ? { ...s, run: { id: now, at: now } } : s))

    return false
  }
  if (isWithin(now, card.run.at, card.run.isInit ? SIGN_MS : INSTALL_MS)) return false
  const lock = `${await coreHome($)}/install-log.json.lock`
  const sign = (await $.fs.exists(lock)) ? await $.fs.stat(lock).catch(() => null) : null

  return !sign || !isWithin(now, sign.mtimeMs, SIGN_MS)
}

/**
 * Puts on the card what this copy of the mod now begins (T-135). It is this one's until a copy loaded since has given it
 * up (isLeftOver): from then on `mine` and `stop` change nothing, and `step`, said as each step begins, answers false:
 * nothing more is begun.
 */
async function begin($: EngineInterface, projectKey: string, start: (s: Setup) => Setup) {
  const id = await $.clock.now()
  await changeCard($, s => ({ ...start(s), run: { id, at: id } }))
  const isMine = async () => (await read($, setup)).run?.id === id
  const mine = async (change: (s: Setup) => Setup) => {
    await changeCard($, s => (s.run?.id === id ? change(s) : s))
  }
  /** How far it has come: what is said of it where something fails that no step foresees (seeThrough), or, once the core has done it, what ends it. */
  const at = { error: 'download' as SetupError, failed: [] as string[], finish: null as (() => Promise<void>) | null }
  const stop = async (error: SetupError, failed: string[] = []) => {
    Object.assign(at, { error, failed })
    const version = error === 'notReady' || error === 'notReadyRemove' ? await modVersion($) : null
    const notReady = version ? await notReadyFacts($, version) : undefined
    await mine(s => ({ ...s, phase: 'failed', project: projectKey, error, failed, notReady }))
  }
  const step = async (more: Partial<Setup> = {}, isInit = false) => {
    const now = await $.clock.now()
    await mine(s => ({ ...s, ...more, run: { id, at: now, ...(isInit ? { isInit } : {}) } }))

    return isMine()
  }

  return { isMine, mine, stop, step, at }
}
type Begun = Awaited<ReturnType<typeof begin>>

/** How often the card is told how it ended, where the telling fails too. */
const END_TRIES = 3

/** Goes through the steps of what `begin` put on the card. What fails there and no step foresees (the disk or the engine gives no answer, say) ends it too: the card never stays as if it went on (T-206), not even where saying so fails at first (T-251). */
async function seeThrough($: EngineInterface, { stop, at }: Begun, steps: () => Promise<void>) {
  try {
    await steps()
  } catch (error) {
    for (let nth = 0; nth < END_TRIES; nth++) {
      try {
        await (at.finish ? at.finish() : stop(at.error, at.failed))
        break
      } catch {
        // Tried again.
      }
    }
    $.ui.log(`project-pm: setup: ${error instanceof Error ? error.message : String(error)}`)
  }
}

/**
 * The core's log of what init changed; null where there is none, or why it cannot be read, in words (T-126): that is no
 * project without a setup (the core's readLog, which init and uninstall stop at).
 */
export async function readInstallLog($: EngineInterface): Promise<{ log: object | null } | { unread: string }> {
  const file = `${await coreHome($)}/install-log.json`
  const copy = await readCopy($, file)
  if (copy.state === 'none') return { log: null }
  if (copy.state === 'closed') return { unread: t('setup.logShut', { file, reason: copy.reason }) }
  const entries = copy.state === 'sound' ? (copy.file as { entries?: unknown }).entries : null
  if (copy.state === 'damaged' || !Array.isArray(entries) || !entries.every(one => !!one && typeof one === 'object')) return { unread: t('setup.logDamaged', { file }) }

  return { log: copy.file }
}

/** What git last said of a project's hooks folder, and when. */
const foldersSaid = new Map<string, { folder: string | null; at: number }>()

/** The null device as git writes it: `/dev/null`, or `//./NUL` on Windows. */
const NULL_DEVICE = /^(?:\/dev\/null|\/\/\.\/nul)$/i

/** `path` as one full path without `.` and `..`: from the folder `base` where it is not a full path itself, and on its drive where it names none, as git for Windows takes `/hooks`. */
export function fullPath(path: string, base: string): string {
  const drive = /^[\\/](?![\\/])/.test(path) ? (/^[a-z]:/i.exec(base)?.[0] ?? '') : ''
  const whole = (/^(?:[a-z]:)?[\\/]/i.test(path) ? `${drive}${path}` : `${base}/${path}`).replace(/\\/g, '/')
  const root = /^(?:[a-z]:\/|\/{1,2})/i.exec(whole)?.[0] ?? ''
  const parts: string[] = []
  for (const part of whole.slice(root.length).split('/')) {
    if (part === '..') parts.pop()
    else if (part && part !== '.') parts.push(part)
  }

  return `${root}${parts.join('/')}`
}

type Git = (...args: string[]) => Promise<string | null>

/**
 * A folder of the project as `git rev-parse` names it, as a full path; the null device as it is. A git before 2.31 does not know
 * `--path-format`: it prints that back, and a path from the project's folder after it (as core/src/project.ts gitFolder).
 */
export async function gitFolder(git: Git, projectPath: string, ...which: string[]): Promise<string | null> {
  const option = '--path-format=absolute'
  const said = (await git('rev-parse', option, ...which))?.trim()
  if (!said?.startsWith(option)) return said || null
  const path = said.slice(option.length).trim()
  if (!path) return null

  return /^(?:[a-z]:)?[\\/]/i.test(path) ? path : fullPath(path, projectPath)
}

/**
 * The hooks folder by git's own settings (T-167). Claude Code runs git for a mod with the repository's hooks off: it sets
 * core.hooksPath to the null device on the command line, so that git names that as the folder, whatever a person's own
 * git uses. What the files of git's settings say is asked instead, and where they say nothing it is the repository's own.
 */
async function configuredHooksFolder(git: Git, projectPath: string): Promise<string | null> {
  // A git before 2.26 has no scopes: the file each value is from says as much.
  const listed = (await git('config', '--show-scope', '--null', '--type=path', '--get-all', 'core.hooksPath')) ?? (await git('config', '--show-origin', '--null', '--path', '--get-all', 'core.hooksPath'))
  if (listed === null) return null
  // Scope (or origin) and value in turn, the one that counts last.
  const told = listed.split('\0')
  let path: string | null = null
  for (let i = 0; i + 1 < told.length; i += 2) if (told[i] !== 'command' && told[i] !== 'command line:') path = told[i + 1]!
  if (path) {
    if (NULL_DEVICE.test(path.replace(/\\/g, '/'))) return path
    const top = /^(?:[a-z]:)?[\\/]/i.test(path) ? projectPath : await gitFolder(git, projectPath, '--show-toplevel')

    return top === null ? null : fullPath(path, top)
  }
  const own = await gitFolder(git, projectPath, '--git-common-dir')

  return own ? `${own}/hooks` : null
}

/** The folder git takes a project's hooks from, or null where it does not say. An answer no older than `maxAge` ms is taken as it is. */
export async function hooksFolder($: EngineInterface, projectPath: string, maxAge = 0): Promise<string | null> {
  const now = await $.clock.now()
  const said = foldersSaid.get(projectPath)
  if (said && isWithin(now, said.at, maxAge)) return said.folder
  const git = async (...args: string[]) => {
    const asked = await $.process.run(['git', ...args], { cwd: projectPath, timeoutMs: 10_000 }).catch(() => null)

    return asked?.exitCode === 0 ? asked.stdout : null
  }
  const named = await gitFolder(git, projectPath, '--git-path', 'hooks')
  const folder = named && NULL_DEVICE.test(named.replace(/\\/g, '/')) ? await configuredHooksFolder(git, projectPath) : named
  foldersSaid.set(projectPath, { folder, at: now })

  return folder
}

/**
 * The core's version this project's settings start now: the log's (installedCoreVersion), by the hooks folder git uses and
 * the settings folder Claude Code does, as the core judges it (core/src/install.ts installedVersion, T-143). Git is asked
 * only where its answer may matter.
 */
export async function coreVersionNow($: EngineInterface, log: unknown, projectPath: string, projectKey: string): Promise<string | null> {
  const folder = ((await $.env.get('CLAUDE_CONFIG_DIR'))?.trim() || `${await homeOf($)}/.claude`).replace(/[\\/]+$/, '')
  const hooksDir = hookMayTell(log, projectKey) ? await hooksFolder($, projectPath) : null

  return installedCoreVersion(log, projectKey, { hook: hooksDir ? `${hooksDir}/pre-push` : null, settings: `${folder}/settings.json` })
}

/**
 * Where setup stands for this project: set up (init's log names it), or not, and then the program is got and init's
 * list read, so the pane can show what 設定 would change; where it was set up before, that waits for a press. Asked again
 * for another project, or with `isRetry`: a press.
 */
export async function checkSetup($: EngineInterface, projectPath: string, projectKey: string, isRetry = false): Promise<void> {
  if (isChecking) return
  isChecking = true
  try {
    let now = await read($, setup)
    /** What was left over, once this copy has taken its card: what is on disk says how it ended. */
    let left: Setup | null = null
    if (await isLeftOver($, now)) {
      left = now
      const { run } = now
      // Only as it was looked at: a copy that is still at it has said so meanwhile, and goes on.
      await changeCard($, s => (s.phase === left?.phase && s.run?.id === run?.id && s.run?.at === run?.at ? NO_SETUP : s))
      forgetCore()
      now = await read($, setup)
    }
    if (busyPhases.has(now.phase)) return
    if (!isRetry && now.project === projectKey && now.phase !== 'unknown') return
    const card = left ?? now
    const kept = await readInstallLog($)
    if ('unread' in kept) {
      await changeCard($, () => ({ phase: 'failed', project: projectKey, changes: [], notes: [], error: 'log', failed: [kept.unread] }))

      return
    }
    const { log } = kept
    if (isProjectSetUp(log, projectKey)) {
      await markWasSetUp($, projectKey)
      // Set up by an older core (T-74): 更新 gets this version's program and runs its init, as 設定 does. Nothing is
      // downloaded before the press.
      const from = await coreVersionNow($, log, projectPath, projectKey)
      const to = await modVersion($)
      if (from && to && isOlderVersion(from, to)) {
        const upgrade = { from, to }
        // Its files were not there: the card goes on saying so, and offers 更新 only once they are (T-206).
        const one = await notReadyOf($, to)
        // Given up on, and then something else in the way: 重試 asks for the release once, by this press.
        const isOnceMore = isRetry && !!one?.trouble && isGivenUp(one)
        const next: Setup = isAwaited(one) || isOnceMore ? await notReadyCard($, projectKey, to, upgrade) : { ...NO_SETUP, phase: 'ready', project: projectKey, upgrade }
        await changeCard($, () => next)
        if (isOnceMore) await askAgain($, projectKey)

        return
      }
      const isDone = card.project === projectKey && (left?.phase === 'applying' || !!leftOfCard(card).length)
      // A first setup that was cut off as it was applied, and worked (T-285).
      const needsRestart = isDone && !card.upgrade && (left?.phase === 'applying' || !!card.needsRestart)
      await changeCard($, () => ({ phase: isDone ? 'done' : 'set', project: projectKey, changes: [], notes: [], error: null, failed: [], ...(from ? { version: from } : {}), ...(isDone && card.upgrade ? { upgrade: card.upgrade } : {}), ...(needsRestart ? { needsRestart } : {}) }))

      return
    }
    // Its setup was removed: the program is got, and its list read, only at a press (T-167).
    if (!isRetry && (await wasSetUp($, projectKey))) return await changeCard($, () => removedCard(projectKey))
    // A release that is not there, asked for a moment ago or given up on, is not asked for by opening this (T-206).
    const version = await modVersion($)
    if (!isRetry && version && isHeldBack(await notReadyOf($, version), await $.clock.now())) {
      const next = await notReadyCard($, projectKey, version)

      return await changeCard($, () => next)
    }
    await preview($, projectPath, projectKey)
  } finally {
    isChecking = false
  }
}

/** The card of a project whose setup was removed (T-167). */
const removedCard = (project: string): Setup => ({ ...NO_SETUP, phase: 'removed', project })

/** What init asks about first, for the card: nothing of it where there is nothing (T-141). */
const asksOf = (lines: string[]): Pick<Setup, 'asks'> => (lines.length ? { asks: lines } : {})

/** Gets the program and reads what init would change (`init --json`, which changes nothing), with what of the person's own it would write over (T-141). */
async function preview($: EngineInterface, projectPath: string, projectKey: string) {
  const card = await begin($, projectKey, () => ({ phase: 'fetching', project: projectKey, changes: [], notes: [], error: null, failed: [] }))
  await seeThrough($, card, () => previewSteps($, projectPath, projectKey, card))
}

async function previewSteps($: EngineInterface, projectPath: string, projectKey: string, { mine, stop, step, at }: Begun) {
  const places = await placesOf($)
  if (typeof places === 'string') return stop(places)
  const trouble = await gitTrouble($, projectPath)
  if (trouble) return stop(trouble)
  if (!(await step())) return
  // While curl downloads, the card says so: from where, about how big, and with what.
  const program = await programOf($, places, bytes => step({ download: { version: places.version, bytes } }))
  if (program !== places.installed && program !== places.downloaded) return stop(program as SetupError, unreadHow(places))
  // As before whatever else the core is run for: not one that changed since its check, though it only looks here.
  const why = places.isJustRead ? null : await whyNotRun($, program, places)
  if (why) return stop(why, unreadHow(places))
  if (!(await step())) return
  at.error = 'init'
  const { ran, isRefused } = await startCore($, program, ['init', '--json'], projectPath)
  // Git was asked before the download, and did not say that: the core only got no answer from it.
  if (ran && jsonOf(ran.stdout)?.error === 'notGit') return stop('gitUnclear')
  const out = ran ? answerOf(ran.stdout) : null
  if (!out) return stop(isRefused ? 'cannotRun' : 'init')
  const bytes = (await $.fs.stat(program).catch(() => null))?.size ?? null
  const checked = { version: places.version, bytes }
  await mine(() => ({ phase: 'ready', project: projectKey, changes: texts(out.changes), notes: texts(out.notes), error: null, failed: [], checked, ...asksOf(texts(out.asks)) }))
}

/**
 * 設定: runs `init --yes`. The core's MCP server joins sessions started after it; this one keeps the mod's own tools.
 * `upgrade`: the update a card offers below what an earlier press said (T-125).
 *
 * 更新 has the core look first whether it would write over anything the person changed or never agreed to (T-137):
 * `project-pm update`, which makes the update itself where there is nothing to ask. Else the card lists it, and only a
 * press with that list on the card, whoever put it there (an earlier press, or the automatic update), makes it. 設定 does
 * the same with `init --json` (T-141), whose list is on the card before the first press.
 *
 * `listed` is that list as the card that was pressed has it drawn: what is only kept somewhere, and not on the card, is
 * no list the person saw. Where it is not given, the card's own question alone counts.
 */
export async function applySetup($: EngineInterface, projectPath: string, projectKey: string, upgrade?: Setup['upgrade'], listed?: string[]): Promise<void> {
  const now = await read($, setup)
  if (!(now.phase === 'ready' || (now.phase === 'failed' && upgrade)) || now.project !== projectKey || isPressedHere) return
  isPressedHere = true
  try {
    const to = (upgrade ?? now.upgrade)?.to
    if (!to) {
      // Set up since its list was read, in another window say: that list is no longer what init would write over, and the
      // card is looked at anew instead (T-137). A log that cannot be read stops init itself.
      const kept = await readInstallLog($)
      if (!('unread' in kept) && isProjectSetUp(kept.log, projectKey)) return await checkSetup($, projectPath, projectKey, true)
    }
    // What an automatic update left, and says beside this card: a success of this press is no reason to take it away (T-138).
    const held = await read($, auto)
    await keepOnCard($, projectKey, notesOf(leftOf(await recordOf($, projectKey)), leftOf(held?.project === projectKey ? held : null)))
    await applyRun($, projectPath, projectKey, { to: to ?? now.checked?.version, lines: listed ?? now.asks ?? [] }, upgrade)
  } finally {
    isPressedHere = false
  }
}

/** `listed`: what the card already lists for the person to agree to, who pressed all the same, and the version it is of. */
async function applyRun($: EngineInterface, projectPath: string, projectKey: string, listed: { to?: string; lines: string[] }, upgrade?: Setup['upgrade']): Promise<void> {
  const card = await begin($, projectKey, ({ asks: _asks, download: _download, isRemoval: _isRemoval, trouble: _trouble, ...s }) => ({ ...s, phase: 'applying', error: null, failed: [], ...(upgrade ? { upgrade } : {}) }))
  await seeThrough($, card, () => applySteps($, projectPath, projectKey, listed, card))
}

async function applySteps($: EngineInterface, projectPath: string, projectKey: string, listed: { to?: string; lines: string[] }, { isMine, mine, stop, step, at }: Begun): Promise<void> {
  const places = await placesOf($)
  if (typeof places === 'string') return stop(places)
  // The mod may be a newer one than the card was drawn for: the card names what is made now, and another version's list is not this one's.
  await mine(s => (s.upgrade && s.upgrade.to !== places.version ? { ...s, upgrade: { ...s.upgrade, to: places.version } } : s))
  const agreed = listed.to === places.version ? listed.lines : []
  const isAgreed = (lines: string[]) => lines.every(line => agreed.includes(line))
  // An update (T-74) gets the program only now: the card says so while curl downloads.
  const program = await programOf($, places, bytes => step({ download: { version: places.version, bytes } }))
  if (program !== places.installed && program !== places.downloaded) return stop(program as SetupError, unreadHow(places))
  /** Runs the core; null where it is not to be run (the card says why, or is another copy's). */
  const run = async (args: string[]) => {
    // Checked once more right before it changes anything: a file changed since its check is never run.
    const why = await whyNotRun($, program, places)
    if (why) {
      await stop(why, unreadHow(places))

      return null
    }
    if (!(await step({}, true))) return null
    at.error = 'init'
    // A look alone sets nothing up.
    if (args[0] === 'update' || args.includes('--yes')) markSetUpHere()
    const { ran, isRefused } = await startCore($, program, args, projectPath)
    forgetCore()
    if (isRefused) {
      await stop('cannotRun')

      return null
    }

    return { out: ran ? answerOf(ran.stdout, args[0] === 'update' ? 'state' : args.includes('--yes') ? 'failed' : undefined) : null, exitCode: ran?.exitCode }
  }
  let isUpdated = false
  /** What the core has to say of an update that worked: something it left alone, say. */
  let news: string[] = []
  if ((await read($, setup)).upgrade) {
    const first = await run(['update'])
    if (!first) return
    const { state, isLocked } = first.out ?? {}
    const lines = texts(first.out?.lines)
    isUpdated = state === 'updated' || state === 'current'
    if (state === 'ask' && !(lines.length && isAgreed(lines))) {
      return mine(s => ({ ...s, phase: 'ready', isHidden: false, asks: lines, notes: texts(first.out?.notes) }))
    }
    if (state === 'notSetUp') {
      // Setup was removed meanwhile, in another window say: the card is looked at anew. This is a press, and the program is
      // there: what 設定 would change is listed (T-167).
      if (!(await isMine())) return
      await forgetAuto($, projectKey)

      return preview($, projectPath, projectKey)
    }
    // A record that cannot be read holds an automatic update up, not the person's own; the core says so only once there is
    // nothing to ask about. Another window at the settings is no such thing: nothing was looked at yet.
    // Nor is a push that runs (T-257): what to do about that is in the notes.
    if (!isUpdated && state !== 'ask' && !(state === 'busy' && !isLocked)) return stop('init', isLocked ? [...lines, ...texts(first.out?.notes)] : lines)
    if (isUpdated) news = texts(first.out?.notes)
  } else {
    // A first setup writes over what the person changed of what every project shares (T-141): looked at once more, as the
    // list on the card may be hours old.
    const look = await run(['init', '--json'])
    if (!look) return
    const failed = texts(look.out?.failed)
    if (!look.out || failed.length) return stop('init', failed)
    const { changes, notes, asks } = look.out
    if (!isAgreed(texts(asks))) {
      const bytes = (await $.fs.stat(program).catch(() => null))?.size ?? null

      return mine(s => ({ ...s, phase: 'ready', isHidden: false, changes: texts(changes), notes: texts(notes), checked: { version: places.version, bytes }, ...asksOf(texts(asks)) }))
    }
  }
  if (!isUpdated) {
    // An update that fails takes its changes back itself (core init, T-74): the older core's setup still stands.
    const second = await run(['init', '--yes', '--json'])
    if (!second) return
    const failed = texts(second.out?.failed)
    if (!second.out || failed.length || second.exitCode !== 0) return stop('init', failed)
    news = texts(second.out.notes)
  }
  // As the automatic update does (T-137). What a first setup's card said before the press is not said again: only what came up since (T-151).
  const finish = () => mine(s => ({ phase: 'done', project: projectKey, changes: [], notes: news.filter(note => isNews(note) && (!!s.upgrade || !s.notes.includes(note))), error: null, failed: [], ...(s.upgrade ? { upgrade: s.upgrade } : { needsRestart: true }) }))
  at.finish = finish
  await markWasSetUp($, projectKey)
  if ((await read($, setup)).upgrade) await markApplied($, projectKey, places.version)
  await finish()
  // Set up again after 移除設定: that it was removed is no longer so (T-178).
  await unsay($, 'setup')
  // Claude Code may take the new server into this session too; when it does not, new sessions have it.
  await $.mcp.connect(CORE_SERVER).catch(() => undefined)
}

/** 移除設定: runs `uninstall --yes` with the installed program, which undoes everything init recorded for this project. */
export async function removeSetup($: EngineInterface, projectPath: string, projectKey: string): Promise<void> {
  const now = await read($, setup)
  if (busyPhases.has(now.phase) || isPressedHere) return
  isPressedHere = true
  try {
    await removeRun($, projectPath, projectKey)
  } finally {
    isPressedHere = false
  }
}

async function removeRun($: EngineInterface, projectPath: string, projectKey: string): Promise<void> {
  // An update the card spoke of is not what is under way, or did not finish, from here on (T-251).
  const card = await begin($, projectKey, ({ upgrade: _upgrade, trouble: _trouble, ...s }) => ({ ...s, phase: 'removing', project: projectKey, error: null, failed: [], isRemoval: true }))
  await seeThrough($, card, () => removeSteps($, projectPath, projectKey, card))
}

async function removeSteps($: EngineInterface, projectPath: string, projectKey: string, { isMine, mine, stop, step, at }: Begun): Promise<void> {
  const places = await placesOf($)
  if (typeof places === 'string') return stop(places)
  // The downloaded copy when it is checked (Windows does not let a running program delete itself), else as setup gets one.
  const program = (await isStillChecked($, places.downloaded)) ? places.downloaded : await programOf($, places, () => step())
  // Nothing waits to remove it later: it says so, and the press is the person's to make again.
  if (program !== places.installed && program !== places.downloaded) return stop(program === 'notReady' ? 'notReadyRemove' : (program as SetupError), unreadHow(places))
  // As before 設定: checked once more right before it changes anything, and never run when it changed since its check.
  const why = await whyNotRun($, program, places)
  if (why) return stop(why, unreadHow(places))
  if (!(await step({}, true))) return
  at.error = 'remove'
  const { ran, isRefused } = await startCore($, program, ['uninstall', '--yes', '--json'], projectPath)
  const out = ran ? answerOf(ran.stdout, 'failed') : null
  forgetCore()
  if (isRefused) return stop('cannotRun')
  const left = texts(out?.failed)
  // The core's notes say why something was not undone and what to do, or what else there is to know (T-126).
  const notes = texts(out?.notes)
  if (!out || left.length) return stop('remove', notes.length ? notes : left)
  // Not set up any more. Nothing is got ready, or downloaded, before the person presses 設定 (T-167). What the core said
  // of it is told whatever comes in between (T-251): on the card itself where the notice cannot be shown.
  const finish = async () => {
    if (!(await isMine())) return
    const isSaid = await say($, 'setup', 'good', notes.length ? [t('setup.removedBut'), ...notes].join('\n') : t('setup.removed')).then(
      () => true,
      () => false,
    )
    await mine(() => ({ ...removedCard(projectKey), notes: isSaid ? [] : notes }))
  }
  at.finish = finish
  await markWasSetUp($, projectKey)
  await forgetAuto($, projectKey)
  // Its pushes are not checked any more, as the person asked: a warning of before says nothing now (T-167).
  await update($, lostChecks, ({ [projectKey]: _, ...rest }) => rest)
  const { folder, names } = await leftPrograms($)
  if (names.length) {
    await $.store.set(PROGRAM_LEFT_KEY, true).catch(() => undefined)
    notes.push(t('setup.programLater', { folder: folder.replace(/\//g, '\\') }))
  }
  await finish()
}

/** Kept while a program that was in use as setup was removed may still lie in the core's folder (T-167). */
const PROGRAM_LEFT_KEY = 'programLeft'
/** What the core calls such a program (core/src/install.ts MOVED_ASIDE); nothing in it means anything to cmd.exe. */
const LEFT_PROGRAM = /^project-pm-\d+\.\d+\.\d+\.exe\.old-[0-9a-f]{8}$/

/** The names in the core's folder of programs; none where it is not there; null where that cannot be told: its drive is not there now, or it cannot be read. */
async function programFiles($: EngineInterface, home: string): Promise<string[] | null> {
  const namesIn = (folder: string) => $.fs.list(folder).then(list => list.map(entry => entry.name), () => null)
  const all = await namesIn(home)
  if (all) return all.includes('bin') ? namesIn(`${home}/bin`) : []
  const drive = /^(?:\/\/[^/]+\/[^/]+|[a-z]:|)(?=\/)/i.exec(home)?.[0]
  const isThere = (path: string) => $.fs.exists(path).catch(() => null)

  return drive !== undefined && (await isThere(`${drive}/`)) && (await isThere(home)) === false ? [] : null
}

/** The programs moved aside in the core's folder, and how much else lies there; `isRead`: whether it could be told. */
async function leftPrograms($: EngineInterface): Promise<{ folder: string; names: string[]; others: number; isRead: boolean }> {
  const home = await coreHome($)
  const all = await programFiles($, home)
  const names = (all ?? []).filter(name => LEFT_PROGRAM.test(name))

  return { folder: `${home}/bin`, names, others: (all?.length ?? 0) - names.length, isRead: !!all }
}

/**
 * A folder on the network whose path cmd.exe takes as one, and as it is: letters and digits of any script, and what is
 * named here. Nothing puts quotes round a path but for a space or a tab in it, and cmd.exe cuts one at other blanks too
 * (an ideographic space, a no-break space): the first half may be a folder of the person's, whose files `del` would
 * delete. So what is not known to be safe is not run (T-174).
 */
const PLAIN_FOR_CMD = /^[\p{L}\p{M}\p{N}\\/ ._$-]+$/u

/**
 * Deletes what Windows would not as setup was removed, a program still in use then (T-167): at the start of a session,
 * for the one that used it has mostly ended by then. What is still in use stays for the next time. By cmd.exe's own `del`,
 * run in that folder: not every Claude Code the mod runs in lets it delete a file. cmd.exe cannot be in a folder on the
 * network, and would take a bare name from Windows' own: there it is given the full path, if that is plain (PLAIN_FOR_CMD).
 * Where the folder cannot be read now, the next session looks again. Claude Code (2.1.328 and 2.1.358, as measured) lets a mod
 * read none by a `\\server\share` path, so there it stays; one by a drive's letter is cleared as any other.
 */
export async function clearLeftPrograms($: EngineInterface): Promise<void> {
  if ((await $.store.get(PROGRAM_LEFT_KEY).catch(() => null)) !== true) return
  const root = (await $.env.get('SystemRoot'))?.trim()
  if (!root || !isPlainProgram(root)) return
  const cmd = `${root.replace(/[\\/]+$/, '')}\\System32\\cmd.exe`
  const { folder, names, isRead } = await leftPrograms($)
  const isRemote = /^[\\/]{2}/.test(folder)
  if (!isRead || (names.length && isRemote && !PLAIN_FOR_CMD.test(folder))) return
  const full = (name: string) => `${folder}/${name}`.replace(/\//g, '\\')
  const run = (args: string[], cwd: string) => $.process.run([cmd, '/d', '/c', ...args], { cwd: isRemote ? root : cwd, timeoutMs: 10_000 }).catch(() => null)
  if (names.length) await run(['del', '/f', '/q', ...(isRemote ? names.map(full) : names)], folder)
  const now = await leftPrograms($)
  if (!now.isRead || now.names.length) return
  // An empty folder only: rmdir takes no other.
  if (names.length && !now.others) await run(['rmdir', isRemote ? folder.replace(/\//g, '\\') : 'bin'], folder.slice(0, folder.lastIndexOf('/')))
  await $.store.delete(PROGRAM_LEFT_KEY).catch(() => undefined)
}
