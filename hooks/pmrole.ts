// Taking the PM role as the person asks for it (T-230): what they say for it, whom it would be taken from, whether the
// project can have a PM at all, and the chat's name while it is the PM.
import { atom, read, update } from 'claude-code'
import type { EngineInterface } from 'claude-code'

import type { Me, ProjectFile, Track } from '../types'
import { MGMT, changeMine, dataDir, getMine, isSelf, readJson, textOf } from './actions'
import { t } from './messages'
import { sessionName, shortId } from './sessions'

const me = atom({ plugin: 'project-pm', key: 'me' } as const, null as Me | null)
const projects = atom({ plugin: 'project-pm', key: 'projects' } as const, {} as Record<string, ProjectFile>)

// ── What the person says ──

const ZH = /^(?:請|请|麻煩|麻烦)?[你妳您]?[來来]?[當当](?:[這这]?[個个]?(?:專案|专案|項目|项目)的?)?pm吧?$/
const EN = /^(?:please )?(?:be|become) (?:the|my|our|this project's) (?:pm|project manager)(?: (?:for|of) (?:this|the|my|our) project)?(?:,? please)?$/

/** Whether a whole message asks this chat to be the PM: 「當 PM」, "Be the PM" and the like, and nothing else in it. */
export function asksToBePm(words: string): boolean {
  const plain = words
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[‘’]/g, "'")
    .replace(/^[\s「『"“]+|[\s」』"”。.!~]+$/g, '')
    .replace(/\s+/g, ' ')

  return ZH.test(plain.replace(/ /g, '')) || EN.test(plain)
}

/** Whether a whole message is "PM" alone. It may as well be the answer to "morning or afternoon?": see isFirstWord. */
export function isPmAlone(words: string): boolean {
  return words.trim().toLowerCase() === 'pm'
}

/** Whether nothing was said in this chat before: then "PM" alone answers no question. Unknown is no. */
export async function isFirstWord($: EngineInterface): Promise<boolean> {
  try {
    const said = await $.session.messages()

    return Array.isArray(said) && said.length === 0
  } catch {
    return false
  }
}

// ── Whom it is taken from, and whether it can be ──

/** A chat as the app has it now (`ask`: its id, or `self`), or null where the app does not say. */
async function chatOf($: EngineInterface, ask: string, id: string): Promise<{ title: string; label: unknown } | null> {
  try {
    const result = await $.mcp.call(MGMT, 'get_session', { session_id: ask })
    const one = result.isError ? null : (JSON.parse(textOf(result)) as Record<string, unknown>)

    return one?.sessionId === id && typeof one.title === 'string' ? { title: one.title, label: one.label } : null
  } catch {
    return null
  }
}

/** A chat's title as the app has it now, or null. */
async function titleOf($: EngineInterface, ask: string, id: string): Promise<string | null> {
  return (await chatOf($, ask, id))?.title ?? null
}

/** Another chat's record, or null. */
async function trackOf($: EngineInterface, id: string): Promise<Track | null> {
  return readJson<Track>($, `${await dataDir($)}/sessions/${id}.json`).catch(() => null)
}

/** A PM as the person knows it: its chat's title, or the tool it is in; never an id. */
export async function pmName($: EngineInterface, id: string): Promise<string> {
  if (id.startsWith('antigravity')) return t('claim.inAntigravity')
  if (id.startsWith('claude-code:')) return t('claim.inClaude')
  if (!id.startsWith('local_')) return t('claim.inOther')
  const name = sessionName({ id, title: await titleOf($, id, id) }, await trackOf($, id))

  return name === shortId(id) ? t('claim.inClaude') : t('claim.chat', { title: name })
}

/**
 * Asks the person, once, whether this chat takes over from `pm`. Only the button is a yes. No, a closed dialog and
 * nobody to ask are all no; words of their own are no too, whatever they say, but the person is told so (T-252).
 */
export async function mayTakeOver($: EngineInterface, project: string, pm: string): Promise<'yes' | 'no' | 'typed'> {
  const [yes, no] = [t('claim.yes'), t('claim.no')]
  try {
    const said: unknown = await $.ui.ask(t('claim.ask', { project, pm }), { header: 'PM', options: [yes, no] })
    if (said === yes) return 'yes'

    return said === no || typeof said !== 'string' || !said.trim() ? 'no' : 'typed'
  } catch {
    return 'no'
  }
}

/** Why a folder without Git has no PM yet, in plain words; null where it has Git, and where Git does not say. */
export async function gitMissing($: EngineInterface, path: string): Promise<string | null> {
  try {
    // LC_ALL: its words are read, so they have to be the English ones.
    const { exitCode, stderr } = await $.process.run(['git', 'rev-parse', '--git-dir'], { cwd: path, env: { LC_ALL: 'C' }, timeoutMs: 10_000 })
    if (exitCode === 0) return null
    if (/^xcode-select: .*no developer tools|^xcrun: error: invalid active developer path/im.test(stderr)) return t('claim.noGit')

    return /^fatal: not a git repository \(or any/m.test(stderr) ? t('claim.notGit') : null
  } catch (err) {
    // Where the folder itself is gone, git does not start either, by the same code.
    return /\bfailed to start: ENOENT\b/.test(String(err)) && (await $.fs.exists(path).catch(() => false)) ? t('claim.noGit') : null
  }
}

// ── The chat's name ──

const nameFor = (project: string) => `${project} · PM`

/** How long the app may take to rename a chat: it may ask the person first. The claim never waits longer. */
const RENAME_MS = 20_000

/**
 * Who gave a chat its name, read from the app's label: `"<name>" (title set by an agent), ...`, `(auto-generated title)`,
 * nothing for the person's own, or `untitled, ...`. Only what follows the name is read: a name may hold any of these.
 */
function namedBy(label: unknown, title: string): 'person' | 'notPerson' | 'unknown' {
  if (typeof label !== 'string') return 'unknown'
  if (!title && label.startsWith('untitled, ')) return 'notPerson'
  // The app shows the quotes of a name as single ones: where the name is not there as it is, the next quote closes it.
  const end = label.startsWith(`"${title}"`) ? title.length + 1 : label.startsWith('"') ? label.indexOf('"', 1) : -1
  if (end < 1) return 'unknown'
  const rest = label.slice(end + 1)
  if (/^ \((?:title set by an agent|auto-generated title)\), /.test(rest)) return 'notPerson'

  return /^, (?:folder|worktree) /.test(rest) ? 'person' : 'unknown'
}

/**
 * Whether this chat is in bypass mode, where the app renames a chat the person named without asking them (T-252); in any
 * other mode it asks by itself. Yes too where this chat cannot be read.
 */
async function isBypass($: EngineInterface): Promise<boolean> {
  try {
    const result = await $.mcp.call(MGMT, 'get_session', { session_id: 'self' })

    return result.isError === true || (JSON.parse(textOf(result)) as Record<string, unknown>).permissionMode === 'bypassPermissions'
  } catch {
    return true
  }
}

/** Renames a chat and looks whether it took; false too where the app has not answered in time. */
async function rename($: EngineInterface, ask: string, id: string, title: string, kept: () => Promise<unknown>): Promise<boolean> {
  const work = (async () => {
    const result = await $.mcp.call(MGMT, 'set_session_title', { session_id: ask, title })
    if (result.isError) return false
    const now = await titleOf($, ask, id)
    if (now !== null && now !== title) return false
    await kept()

    return true
  })().catch(() => false)

  return Promise.race([work, new Promise<boolean>(done => void $.clock.after(RENAME_MS, () => done(false)))])
}

/** What is kept once this chat has another name. */
async function keepName($: EngineInterface, title: string, pmTitle: Track['pmTitle']) {
  await changeMine($, one => ({ ...one, title, pmTitle }))
  await update($, me, one => (one ? { ...one, title } : one))
}

/** Names this chat after its role, once, as it takes it. What to tell the person; '' where it has the name already. */
export async function namePm($: EngineInterface, self: Me): Promise<string> {
  const title = nameFor(self.projectName)
  const { id } = self
  if (!id) return t('claim.nameIt', { title })
  const chat = await chatOf($, 'self', id)
  if (chat?.title === title) return ''
  // A name the person gave is left as it is (T-252); so is one that may be theirs, where the app would not ask them.
  const by = chat ? namedBy(chat.label, chat.title) : null
  if (by === 'person') return t('claim.nameKept')
  if (!chat || (by === 'unknown' && (await isBypass($)))) return t('claim.notNamed', { title })
  const before = chat.title
  const isNamed = await rename($, 'self', id, title, () => keepName($, title, { set: title, before }))

  return isNamed ? t('claim.named', { title }) : t('claim.notNamed', { title })
}

/**
 * A chat that is the PM no more loses the name it got for it: back to the one it had, or the project's alone. A name the
 * person gave it since stays. `isMine`: this chat's own. What to tell the person where it kept the name, else ''.
 */
export async function unnamePm($: EngineInterface, id: string | null, project: string, isMine: boolean): Promise<string> {
  if (!id?.startsWith('local_')) return ''
  const ask = isMine ? 'self' : id
  const given = (isMine ? getMine() : await trackOf($, id))?.pmTitle
  const chat = await chatOf($, ask, id)
  const now = chat?.title ?? null
  const isGiven = now !== null && now === given?.set
  const isDone = () => (isMine && given ? changeMine($, one => ({ ...one, pmTitle: null })) : Promise.resolve())
  // One the mod started as the PM was given the name at its start, which no record says.
  if (now === null || (!isGiven && now !== nameFor(project))) {
    if (now !== null) await isDone()

    return ''
  }
  // The person may have given it this very name themselves (T-252).
  const by = namedBy(chat!.label, now)
  if (by === 'person') {
    await isDone()

    return ''
  }
  if (by === 'unknown' && (await isBypass($))) return t('claim.keptName', { title: now })
  const title = isGiven && given?.before && given.before !== now ? given.before : project
  const isBack = await rename($, ask, id, title, () => (isMine ? keepName($, title, null) : Promise.resolve()))

  return isBack ? '' : t('claim.keptName', { title: now })
}

/**
 * This chat lost the role while it was closed, or to a tool that renames no chat: its name follows. Only where another
 * PM is known: a project that cannot be read right now names none.
 */
export async function unnameIfReplaced($: EngineInterface) {
  const self = await read($, me)
  const pm = self && (await read($, projects))[self.projectKey]?.pmId
  if (self && pm && !isSelf(pm, self) && getMine()?.pmTitle) await unnamePm($, self.id, self.projectName, true)
}
