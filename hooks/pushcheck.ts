// The desktop board's warning that git no longer runs the push check, or that this cannot be told (T-150): what the
// core's boards say (core/src/tools.ts), by the same rules (pushhook.ts). The core is not started for it: its program is
// 100 MB. Looked at every five minutes, and as soon as the record of the setup changed; a few git calls a project at most.

import type { EngineInterface } from 'claude-code'
import { atom, read, update } from 'claude-code'

import type { LostCheck, Me, Scope, Sessions } from '../types'
import { PANE } from './actions'
import { coreHome } from './core'
import type { HookRecord } from './pushhook'
import { hookRecords, lostCheckIn } from './pushhook'
import { groupProjects } from './sessions'
import { hooksFolder, isProjectSetUp, markWasSetUp, readInstallLog } from './setup'
import { isPlainProgram } from './webboard'

const me = atom({ plugin: 'project-pm', key: 'me' } as const, null as Me | null)
const sessions = atom({ plugin: 'project-pm', key: 'sessions' } as const, { list: [], fetchedAt: 0, error: null } as Sessions)
const scope = atom({ plugin: 'project-pm', key: 'scope' } as const, 'project' as Scope)
const lostChecks = atom({ plugin: 'project-pm', key: 'lostChecks' } as const, {} as Record<string, LostCheck>)

const LOOK_MS = 5 * 60_000
/** How old git's answer may be, where the setup card asked just before. */
const FRESH_MS = 60_000

/** When a project was last looked at, and the record of the setup then. */
const seen = new Map<string, { at: number; log: number | null }>()

/** A link in the project's own folder, which is not followed: nothing is known of the hook then. */
class LinkError extends Error {}

/** Whether something on the way from the project's folder to `file` is a link: nothing of it is followed. */
async function hasLink($: EngineInterface, project: string, file: string): Promise<boolean> {
  const plain = (path: string) => path.replace(/\\/g, '/').replace(/\/+$/, '')
  let at = plain(project)
  if (!plain(file).toLowerCase().startsWith(`${at.toLowerCase()}/`)) return false
  for (const name of plain(file).slice(at.length + 1).split('/')) {
    const one = (await $.fs.list(at)).find(entry => entry.name.toLowerCase() === name.toLowerCase())
    if (!one) return false
    if (one.isLink) return true
    at = `${at}/${name}`
  }

  return false
}

/**
 * A hook's text where git would run it; null where there is none, or it may not be executed (git then skips it). Throws
 * where it cannot be read, or is not to be looked up: not on this computer's own disks, or, on Windows, a link in the
 * project's own folder, which whoever wrote the repository may have led to another computer (core/src/localpath.ts).
 */
async function hookText($: EngineInterface, project: string, file: string): Promise<string | null> {
  const isWindows = /^[a-z]:/i.test(file)
  if (!isPlainProgram(file)) throw new Error('not looked up')
  if (isWindows && (await hasLink($, project, file))) throw new LinkError('not looked up')
  if (!(await $.fs.exists(file))) return null
  if ((await $.fs.stat(file)).kind !== 'file') return null
  if (!isWindows) {
    const { exitCode } = await $.process.run(['/bin/sh', '-c', 'test -x "$1"', 'sh', file], { timeoutMs: 10_000 })
    if (exitCode !== 0) return null
  }

  return $.fs.read(file)
}

/**
 * Whether git still runs the check in the project; undefined where that cannot be asked now, which leaves it as it was.
 * A hook behind a link that was not followed gives no warning: it may well run the check, and the warning would never go
 * away. The core's own boards look there, link by link (localpath.ts).
 */
async function lostCheckOf($: EngineInterface, key: string, path: string): Promise<LostCheck | null | undefined> {
  const kept = await readInstallLog($)
  if ('unread' in kept) return undefined
  // Every board reads the record here, automatic updates on or off, and soon after it changed: the setup card looks no
  // more once it says how things stand, so that a removal in a terminal later is known for one (T-167).
  if (isProjectSetUp(kept.log, key)) await markWasSetUp($, key)
  const { entries = [], projectHooks } = (kept.log ?? {}) as { entries?: HookRecord[]; projectHooks?: unknown }
  const own = hookRecords(entries, Array.isArray(projectHooks) ? (projectHooks as HookRecord[]) : []).find(one => one.project === key)
  if (typeof own?.at !== 'number') return null
  const said = await hooksFolder($, path, FRESH_MS)
  if (!said) return null
  // Said as the core says it: with the system's own separator.
  const sep = /^(?:[a-z]:|\/\/|\\)/i.test(said) ? '\\' : '/'
  const folder = said.replace(/[\\/]/g, sep)
  const at = folder.lastIndexOf(sep)

  let isBehindLink = false
  const lost = await lostCheckIn({ folder, file: `${folder}${sep}pre-push`, above: folder.slice(at + 1) === '_' ? `${folder.slice(0, at)}${sep}pre-push` : null, installed: own.file ?? null }, file =>
    hookText($, path, file).catch(err => {
      isBehindLink ||= err instanceof LinkError
      throw err
    }),
  )

  return lost?.state === 'unsure' && isBehindLink ? null : lost
}

/** When the record of the setup was last written; null where there is none. */
async function recordTime($: EngineInterface): Promise<number | null> {
  return (await $.fs.stat(`${await coreHome($)}/install-log.json`).catch(() => null))?.mtimeMs ?? null
}

/** The poll's part of it, where a board is kept: the PM's session, or one with the pane open. */
export async function pushCheckRound($: EngineInterface): Promise<void> {
  const self = await read($, me)
  if (!self?.id || self.isScratch) return
  const isOpen = (await $.ui.panes()).some(pane => pane.id === PANE)
  if (!self.isPm && !isOpen) return
  const now = await $.clock.now()
  const log = await recordTime($)
  const others = isOpen && (await read($, scope)) === 'all' ? groupProjects((await read($, sessions)).list).filter(one => one.key !== self.projectKey) : []
  for (const { key, path } of [{ key: self.projectKey, path: self.projectPath }, ...others]) {
    const last = seen.get(key)
    if (last && last.log === log && now - last.at < LOOK_MS) continue
    seen.set(key, { at: now, log })
    const lost = await lostCheckOf($, key, path)
    // The record of the setup changed meanwhile, as when setup is removed (T-167): the next round looks at what it says now.
    if (lost && (await recordTime($)) !== log) continue
    if (lost === undefined || JSON.stringify((await read($, lostChecks))[key] ?? null) === JSON.stringify(lost)) continue
    await update($, lostChecks, all => {
      const { [key]: _, ...rest } = all

      return lost ? { ...rest, [key]: lost } : rest
    })
  }
}
