import type { EngineInterface } from 'claude-code'

/**
 * The person's development guidelines: a Markdown file named by the `guidelines` option, which the PM and every
 * other session of a project with a PM are given in their system prompt. The file is read on each turn, so an edit
 * reaches the next turn of every session with no reload; its text never leaves the machine.
 */

/** The longest text one turn is given: the rest is cut, with a note saying where to read on. */
export const MAX_CHARS = 24_000

export type Guidelines = { file: string; text: string; isClipped: boolean } | { file: string; error: string }

/**
 * Where a configured path points: `~` is the home folder, and a relative path is the project's own file
 * (`docs/GUIDELINES.md`), so one setting can name a file each project keeps.
 */
export function guidelinesPath(path: string, home: string | null, projectPath: string): string {
  const trimmed = path.trim().replace(/^["']|["']$/g, '')
  if (/^~(?=$|[\\/])/.test(trimmed) && home) return `${home}${trimmed.slice(1)}`
  if (/^([a-z]:[\\/]|[\\/])/i.test(trimmed)) return trimmed

  return `${projectPath.replace(/[\\/]+$/, '')}/${trimmed}`
}

/** Whether two paths name one file on this machine: slashes either way, case ignored (Windows). */
export function isSameFile(a: string, b: string): boolean {
  const norm = (path: string) => path.trim().replace(/\\/g, '/').replace(/\/+/g, '/').replace(/\/$/, '').toLowerCase()

  return norm(a) === norm(b)
}

/**
 * Whether `target` may be the file `file` names, where no more than the two names can be gone by: its last part is the
 * same, or one of Windows' short names (GUIDEL~1.MD), which could be any file's.
 */
export function maybeSameFile(file: string, target: string): boolean {
  const last = (path: string) => path.trim().replace(/\\/g, '/').split('/').pop()!.toLowerCase()

  return last(file) === last(target) || /~\d/.test(last(target))
}

/**
 * Whether `target` may be the file a configured path names while the folder that path starts from (`~`, the project's)
 * is not known: it ends the same.
 */
export function endsLike(path: string, target: string): boolean {
  const norm = (text: string) => `/${text.trim().replace(/^["']|["']$/g, '').replace(/\\/g, '/').replace(/^(?:~|\.)?\/+/, '')}`.toLowerCase()

  return norm(target).endsWith(norm(path))
}

const GUIDELINE_WORDS = /guideline|principle|convention|standard|(?:^|[^a-z])rules?(?![a-z])|polic(?:y|ies)|準則|准则|規範|规范|規則|规则|守則|守则|原則|原则/i

/**
 * Whether a file looks like guidelines by its name, or is a text document in a folder that does: all there is to go by
 * while the setting that says which file they are cannot be read, and never was (T-280).
 */
export const looksLikeGuidelines = (path: string) => GUIDELINE_WORDS.test(path.split(/[\\/]/).at(-1) ?? '') || (/\.(?:mdx?|markdown|txt|rst|adoc)$/i.test(path.trim()) && GUIDELINE_WORDS.test(path))

/** The tools that write a file, and the input field naming it. */
export const WRITING_TOOLS: Readonly<Record<string, string>> = { Edit: 'file_path', MultiEdit: 'file_path', Write: 'file_path', NotebookEdit: 'notebook_path' }

/**
 * Whether the person's own message asks about the guidelines, the one case the guidelines file may be edited in:
 * the guidelines say they change only when the person asks for it.
 */
export function asksForGuidelines(prompt: string): boolean {
  return /準則|守則|guidelines?/i.test(prompt)
}

/** How a prompt the person did not write begins: a notification, another session's message, a schedule, a channel, a plugin. */
const WAKE_UP = /^(?:<(?:task-notification|cross-session-message|teammate-message|agent-message|scheduled-task|channel)\b|\[SYSTEM NOTIFICATION\b|Another Claude session sent a message\b|The \S+ plugin sent a message\b)/

/**
 * What the person themselves wrote in a prompt, without the reminders the program puts beside it; null when something
 * else woke the turn. A message of theirs may well begin with a tag (pasted text), so a leading `<` alone says nothing.
 */
export function ownWords(prompt: string): string | null {
  const words = prompt.replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, '').trim()
  if (WAKE_UP.test(words) || (!words && prompt.trim())) return null

  return words
}

/** Where a submission came from (`prompt.submit`'s origin) when it was not the person speaking in this session. */
const NOT_THE_PERSON: ReadonlySet<string> = new Set(['task-notification', 'scheduled-trigger', 'peer', 'peer-send-message', 'projects-relay', 'channel', 'coordinator', 'observer', 'observer-activity'])

/**
 * The person's own prompt the guidelines file's lock goes by, after a submission (T-107): what they wrote. Anything else
 * that starts a turn (a notification, another session's message, a command, this mod's own wake-up) ends the exception
 * they gave in the last one (''); delivered into the running turn (`turnId`), it leaves that turn as it was. A turn's
 * end does not: a Stop hook may make the same turn go on.
 */
export function promptAfter(last: string, e: { text: string; command?: unknown; isMeta?: boolean; turnId?: string; origin?: { kind?: string; name?: string } }): string {
  const isOther = !!e.command || !!e.isMeta || NOT_THE_PERSON.has(e.origin?.kind ?? '') || (e.origin?.kind === 'plugin' && e.origin.name === 'project-pm')
  const words = isOther ? null : ownWords(e.text)
  if (words !== null) return words

  return e.turnId === undefined ? '' : last
}

/** Where the person's own words come from, as the app says it: no other way a turn begins is one of them, nor one it cannot name. */
const THE_PERSON: ReadonlySet<string> = new Set(['composer', 'bridge', 'sdk', 'slack-ping'])
/** How a message of the desktop app's own begins, which comes as the person's do: `<side-sessions-event>`. */
const APP_TAG = /^<[a-z]+(?:-[a-z]+)+[\s>]/

/**
 * Whether the person surely wrote this in the chat (T-256): a question that waits for them is over then. In doubt, no: the
 * question stays, where promptAfter in doubt takes the words for theirs.
 */
export function isSurelyPersons(e: { text: string; command?: unknown; isMeta?: boolean; origin?: { kind?: string } }): boolean {
  const words = e.command || e.isMeta || !THE_PERSON.has(e.origin?.kind ?? '') ? null : ownWords(e.text)

  return words !== null && !APP_TAG.test(words)
}

/** The guidelines the option names, read now; null when none is set. */
export async function readGuidelines($: EngineInterface, path: string, projectPath: string): Promise<Guidelines | null> {
  if (!path.trim()) return null
  const home = (await $.env.get('USERPROFILE')) ?? (await $.env.get('HOME')) ?? null
  const file = guidelinesPath(path, home, projectPath)
  try {
    const text = (await $.fs.read(file)).replace(/^﻿/, '').trim()
    if (!text) return { file, error: 'empty' }
    if (text.length <= MAX_CHARS) return { file, text, isClipped: false }

    return { file, text: text.slice(0, MAX_CHARS), isClipped: true }
  } catch (err) {
    return { file, error: err instanceof Error ? err.message : String(err) }
  }
}
