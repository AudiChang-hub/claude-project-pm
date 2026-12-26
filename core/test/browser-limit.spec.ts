/**
 * Every step with the test browser has a limit (T-132). A core run on macOS stood still for 29 minutes, until GitHub
 * cancelled it, with one browser left open and no word of what was waited for: a browser that listens and then does not
 * answer was waited on for ever. Past the limit the step fails, says what it waited for, and the browser is ended. A
 * stand-in browser (Node) answers DevTools as far as each test lets it, on this computer's 127.0.0.1 only.
 */
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, describe, test } from 'node:test'

import { parse } from 'yaml'

import { openBrowser, processesUsing, STEP_LIMIT_MS } from './browser'

/** Plays a browser that says where it listens and answers every step but one: `stuck` is a path, `connection`, a DevTools method or an expression. Every value is `true`. */
const STAND_IN = `
import { createHash } from 'node:crypto'
import { createServer } from 'node:http'
const [stuck] = process.argv.slice(2)
const server = createServer((req, res) => {
  if (!req.url.startsWith(stuck)) res.end(JSON.stringify({ webSocketDebuggerUrl: 'ws://127.0.0.1:' + server.address().port + '/devtools/acme' }))
})
server.on('upgrade', (req, socket) => {
  if (stuck === 'connection') return
  const accept = createHash('sha1').update(req.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64')
  socket.write('HTTP/1.1 101 Switching Protocols\\r\\nUpgrade: websocket\\r\\nConnection: Upgrade\\r\\nSec-WebSocket-Accept: ' + accept + '\\r\\n\\r\\n')
  socket.on('error', () => {})
  let got = Buffer.alloc(0)
  socket.on('data', chunk => {
    got = Buffer.concat([got, chunk])
    // One masked frame at a time, its length in 7 or 16 bits.
    while (got.length >= 8) {
      const long = (got[1] & 127) === 126
      const start = long ? 8 : 6
      const end = start + (long ? got.readUInt16BE(2) : got[1] & 127)
      if (got.length < end) return
      const text = (got[0] & 15) === 1 ? got.subarray(start, end).map((byte, i) => byte ^ got[start - 4 + (i % 4)]).toString() : ''
      got = got.subarray(end)
      if (!text) continue
      const { id, method, params } = JSON.parse(text)
      if (method === stuck || params?.expression === stuck) continue
      if (method === 'Browser.close') process.exit()
      const answer = Buffer.from(JSON.stringify({ id, result: { result: { value: true } } }))
      socket.write(Buffer.concat([Buffer.from([0x81, answer.length]), answer]))
    }
  })
})
server.listen(0, '127.0.0.1', () => process.stderr.write('DevTools listening on ws://127.0.0.1:' + server.address().port + '/devtools/browser/acme\\n[stand-in] the last made-up words\\n'))
`

describe('every step with the test browser has a limit (T-132)', () => {
  let dir: string
  let standIn: string
  before(() => {
    dir = mkdtempSync(join(tmpdir(), 'pm-stand-in-'))
    standIn = join(dir, 'stand-in.mjs')
    writeFileSync(standIn, STAND_IN)
  })
  after(() => rmSync(dir, { recursive: true, force: true }))

  const start = (stuck: string) => openBrowser(process.execPath, { before: [standIn, stuck], stepTimeoutMs: 1_000 })
  const gone = async (profile: string) => {
    assert.deepEqual(await processesUsing(profile), [], 'a process with the test profile is still running')
    assert.equal(existsSync(profile), false, 'the profile folder is still there')
  }

  test('a browser that answers every step gives the value', async () => {
    const page = await start('nothing')
    try {
      assert.equal(await page.evaluate('http://127.0.0.1:9/acme#t=secret', '1 === 1', '6 * 7'), true)
    } finally {
      await page.close()
    }
    await gone(page.profile)
  })

  for (const [stuck, waited] of [
    ['/json/new', 'a new page (/json/new)'],
    ['connection', 'the connection to the page'],
    ['Emulation.setDeviceMetricsOverride', 'Emulation.setDeviceMetricsOverride'],
    ['Page.navigate', 'Page.navigate'],
    ['1 === 1', 'Runtime.evaluate: 1 === 1'],
    ['6 * 7', 'Runtime.evaluate: 6 * 7'],
  ] as const)
    test(`a browser that never answers ${stuck}: the step fails at its limit and names it, and the browser is ended`, async () => {
      const page = await start(stuck)
      try {
        const err = await page.evaluate('http://127.0.0.1:9/acme#t=secret', '1 === 1', '6 * 7').then(
          () => assert.fail('the stand-in answered'),
          (e: Error) => e,
        )
        // The address without its fragment, which holds the board's token.
        assert.equal(err.message.split('; it said:')[0], `the browser did not answer within 1 s, on http://127.0.0.1:9/acme, waiting for ${waited}`)
        assert.match(err.message, /\[stand-in\] the last made-up words$/)
        // Ended by the limit itself, not only by the test's close().
        await gone(page.profile)
      } finally {
        await page.close()
      }
    })

  for (const stuck of ['/json/version', 'Browser.close'])
    test(`a browser that never answers ${stuck} is ended by close() all the same`, async () => {
      const page = await start(stuck)
      await page.close()
      await gone(page.profile)
    })

  test('without a limit of its own a step has one, and a test that hangs elsewhere is named before GitHub cancels the job', () => {
    assert.ok(STEP_LIMIT_MS > 0 && STEP_LIMIT_MS <= 120_000, String(STEP_LIMIT_MS))
    const { scripts } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { scripts: { test: string } }
    const limit = Number(/ --test-timeout=(\d+) /.exec(scripts.test)?.[1])
    for (const [file, job] of [
      ['core.yml', 'test'],
      ['release.yml', 'build'],
    ] as const) {
      const flow = parse(readFileSync(new URL(`../../.github/workflows/${file}`, import.meta.url), 'utf8')) as { jobs: Record<string, { 'timeout-minutes': number }> }
      // Twice over: the test that hangs may start late in the run.
      assert.ok(limit * 2 <= flow.jobs[job]!['timeout-minutes'] * 60_000, `${file}: ${scripts.test}`)
    }
  })
})
