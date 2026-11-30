/**
 * A bad DevTools port taken between the check and the browser's start (T-82). browser-badport.spec.ts checks that a bad
 * port is free and lets it go; the browser binds it only later, and another process may take it in between. The browser
 * then cannot listen there: with 127.0.0.1 and ::1 both taken it says "Cannot start http server for devtools" and keeps
 * running, with only 127.0.0.1 taken it listens on [::1] instead. Either way it never said it listens on 127.0.0.1, and
 * the start failed after 30 s ("did not say where it listens"). Here the port is held on purpose from before the start.
 */
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import type { Server } from 'node:net'
import { createServer } from 'node:net'
import { describe, test } from 'node:test'

import { browserPath, isBadPort, openBrowser, processesUsing } from './browser'

/** The bad ports above 1024 (no system rights needed to take one), from the Fetch standard's port blocking table. */
const BAD_ABOVE_1024 = [1719, 1720, 1723, 2049, 3659, 4045, 4190, 5060, 5061, 6000, 6566, 6665, 6666, 6667, 6668, 6669, 6679, 6697, 10080]

const listen = (port: number, host: string) =>
  new Promise<Server | null>(resolve => {
    const server = createServer(socket => socket.on('error', () => {}))
    server.once('error', () => resolve(null))
    server.listen(port, host, () => resolve(server))
  })

/** Takes a free bad port on 127.0.0.1, and on ::1 too when `both` (where this machine has ::1), as the process that comes in between would; null when every one is taken. */
async function holdBadPort(both: boolean): Promise<{ port: number; release: () => Promise<void> } | null> {
  for (const port of BAD_ABOVE_1024) {
    const held = [await listen(port, '127.0.0.1')]
    if (!held[0]) continue
    if (both) {
      const v6 = await listen(port, '::1')
      // ::1 is taken by someone else: that is no help here, as the browser would fail on it in the same way
      if (v6) held.push(v6)
    }

    return { port, release: () => Promise.all(held.map(s => new Promise<void>(ok => s!.close(() => ok())))).then(() => {}) }
  }

  return null
}

async function openOnHeld(both: boolean, t: { skip: (reason: string) => void }) {
  const exe = browserPath()
  if (!exe) return t.skip('no Edge or Chrome here: set PROJECT_PM_BROWSER to run it')
  const held = await holdBadPort(both)
  if (!held) return t.skip('every bad port above 1024 is taken here')
  try {
    const page = await openBrowser(exe, { port: held.port })
    try {
      assert.equal(await page.evaluate<number>('about:blank', 'true', '6 * 7'), 42)
      assert.notEqual(page.port, held.port, 'the browser says it listens on the port another process holds')
      assert.equal(isBadPort(page.port), true, `the browser listens on ${page.port}, not a bad port: the relay (T-75) was not used`)
    } finally {
      await page.close()
    }
    assert.deepEqual(await processesUsing(page.profile), [], 'a process with the test profile is still running')
    assert.equal(existsSync(page.profile), false, 'the profile folder is still there')
  } finally {
    await held.release()
  }
}

describe('a bad DevTools port another process takes before the browser binds it (T-82)', () => {
  test('taken on 127.0.0.1 and ::1: the browser cannot start its DevTools server, and another bad port is used', t => openOnHeld(true, t))
  test('taken on 127.0.0.1 only: the browser listens on [::1] instead, and another bad port is used', t => openOnHeld(false, t))
})
