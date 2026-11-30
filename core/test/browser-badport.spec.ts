/**
 * The test browser is reached on any port it listens on (T-75). With --remote-debugging-port=0 the system picks its
 * DevTools port, and Windows may hand out one the Fetch standard calls a bad port (its dynamic range can start at
 * 1024, which holds 6000, 6665-6669, 10080 and others): Node's fetch and WebSocket refuse those ("fetch failed",
 * cause "bad port"), so a webview test failed now and then. A real browser here is asked for such a port on purpose.
 */
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { createServer } from 'node:net'
import { describe, test } from 'node:test'

import { browserPath, isBadPort, openBrowser, processesUsing } from './browser'

/** The bad ports, copied from the Fetch standard's port blocking table (https://fetch.spec.whatwg.org/#port-blocking). */
const SPEC_BAD_PORTS = [
  0, 1, 7, 9, 11, 13, 15, 17, 19, 20, 21, 22, 23, 25, 37, 42, 43, 53, 69, 77, 79, 87, 95, 101, 102, 103, 104, 109, 110, 111, 113, 115, 117, 119, 123, 135, 137, 139, 143, 161, 179, 389, 427, 465, 512, 513, 514, 515, 526, 530, 531,
  532, 540, 548, 554, 556, 563, 587, 601, 636, 989, 990, 993, 995, 1719, 1720, 1723, 2049, 3659, 4045, 4190, 5060, 5061, 6000, 6566, 6665, 6666, 6667, 6668, 6669, 6679, 6697, 10080,
]

/** A bad port no one listens on here (above 1024, so no system rights are needed to take it), or null. */
async function freeBadPort(): Promise<number | null> {
  for (const port of SPEC_BAD_PORTS.filter(p => p > 1024).reverse()) {
    const free = await new Promise<boolean>(resolve => {
      const server = createServer()
      server.once('error', () => resolve(false))
      server.listen(port, '127.0.0.1', () => server.close(() => resolve(true)))
    })
    if (free) return port
  }

  return null
}

describe('the test browser is reached on a bad port too (T-75)', () => {
  test('the bad ports are the Fetch standard’s, and Node’s fetch refuses each of them', async () => {
    for (const port of SPEC_BAD_PORTS) assert.equal(isBadPort(port), true, `${port} is a bad port`)
    for (const port of [2, 8, 80, 443, 1024, 6001, 6664, 6670, 9222, 10081, 49152, 65535]) assert.equal(isBadPort(port), false, `${port} is not a bad port`)
    for (const port of SPEC_BAD_PORTS.filter(p => p > 0)) {
      const err = await fetch(`http://127.0.0.1:${port}/`).then(
        () => null,
        (e: Error & { cause?: Error }) => e,
      )
      assert.equal(err?.cause?.message, 'bad port', `Node's fetch does not refuse ${port}`)
    }
  })

  test('a real browser whose DevTools port is a bad one still evaluates a page and closes', async t => {
    const exe = browserPath()
    if (!exe) return t.skip('no Edge or Chrome here: set PROJECT_PM_BROWSER to run it')
    const port = await freeBadPort()
    if (port === null) return t.skip('every bad port above 1024 is taken here')
    const page = await openBrowser(exe, { port })
    try {
      assert.equal(await page.evaluate<number>('about:blank', 'true', '6 * 7'), 42)
    } finally {
      await page.close()
    }
    assert.deepEqual(await processesUsing(page.profile), [], 'a process with the test profile is still running')
    assert.equal(existsSync(page.profile), false, 'the profile folder is still there')
  })
})
