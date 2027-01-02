/**
 * A headless Edge or Chrome for the web board's tests, driven over the DevTools protocol (as docs/demo/webboard.mts
 * does): the page runs its own script and fetches the board, and the test reads what it drew. Started by its full
 * path; on Windows the process tree is ended with System32's taskkill (host.ts systemProgram), never one found by name.
 * Each browser has its own temporary profile (--user-data-dir), which its every process carries on its command line:
 * close() and a failed start wait until none of those runs (ending the ones left, T-55), then remove the profile.
 */
import type { ChildProcess } from 'node:child_process'
import { execFile, spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import type { AddressInfo, Socket } from 'node:net'
import { connect, createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { systemProgram } from '../src/host'
import { badPorts, isBadPort } from '../src/ports'

/**
 * Windows PowerShell: the ids of the processes whose command line holds $env:PM_PROFILE. From PM_GRACE_MS on it ends
 * those still running, each round, and it waits up to PM_LIMIT_MS for none to be left.
 */
const SWEEP_PS = [
  '$path = $env:PM_PROFILE; $grace = [int64]$env:PM_GRACE_MS; $limit = [int64]$env:PM_LIMIT_MS',
  '$watch = [Diagnostics.Stopwatch]::StartNew()',
  'while ($true) {',
  '  $left = @(Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -and $_.CommandLine.IndexOf($path, [StringComparison]::OrdinalIgnoreCase) -ge 0 } | ForEach-Object { $_.ProcessId })',
  '  if ($left.Count -eq 0 -or $watch.ElapsedMilliseconds -ge $limit) { break }',
  '  if ($watch.ElapsedMilliseconds -ge $grace) { foreach ($id in $left) { Stop-Process -Id $id -Force -ErrorAction SilentlyContinue } }',
  '  Start-Sleep -Milliseconds 250',
  '}',
  '$left -join " "',
].join('\n')

/** How long ps may take to list the processes, well over what it needs (T-132). */
const PS_LIMIT_MS = 30_000

const ids = (out: string) => out.split(/\s+/).filter(Boolean).map(Number)

/** The ids of the processes whose command line holds `profile` (ps on macOS and Linux). */
async function posixUsing(profile: string): Promise<number[]> {
  const out = await new Promise<string | null>(resolve => execFile('ps', ['-A', '-ww', '-o', 'pid=,args='], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: PS_LIMIT_MS }, (err, stdout) => resolve(err ? null : stdout)))
  if (out === null) throw new Error('could not list the processes (ps)')

  return out
    .split('\n')
    .filter(line => line.includes(profile))
    .map(line => Number(line.trim().split(/\s+/)[0]))
    .filter(pid => pid !== process.pid)
}

/**
 * Waits up to `limitMs` until no process has `profile` (a browser's own --user-data-dir) on its command line, ending
 * the ones still running from `graceMs` on, and gives the ids of those left. Only processes started with that profile
 * are touched: it is a folder this file made for one browser, so no one else's browser holds it.
 */
async function sweep(profile: string, { graceMs, limitMs }: { graceMs: number; limitMs: number }): Promise<number[]> {
  // An empty profile is on every command line: it would end every process this user runs.
  if (!profile.trim()) throw new Error('no profile to look for')
  if (process.platform === 'win32') {
    const out = await new Promise<string>(resolve =>
      execFile(
        systemProgram(join('WindowsPowerShell', 'v1.0', 'powershell.exe')),
        ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(SWEEP_PS, 'utf16le').toString('base64')],
        { env: { ...REAL_ENV, PM_PROFILE: profile, PM_GRACE_MS: String(graceMs), PM_LIMIT_MS: String(limitMs) }, encoding: 'utf8', windowsHide: true, timeout: limitMs + 60_000 },
        (err, stdout) => resolve(err ? 'unknown' : stdout),
      ),
    )
    if (out === 'unknown') throw new Error('could not list the processes (PowerShell)')

    return ids(out)
  }
  const started = Date.now()
  for (;;) {
    const left = await posixUsing(profile)
    if (!left.length || Date.now() - started >= limitMs) return left
    if (Date.now() - started >= graceMs)
      for (const pid of left)
        try {
          process.kill(pid, 'SIGKILL')
        } catch {
          // already gone
        }
    await sleep(250)
  }
}

/** The ids of the processes running now with `profile` on their command line. */
export function processesUsing(profile: string): Promise<number[]> {
  return sweep(profile, { graceMs: Number.MAX_SAFE_INTEGER, limitMs: 0 })
}

/** A browser that can run headless (PROJECT_PM_BROWSER, else Edge or Chrome where they install), or null. */
export function browserPath(): string | null {
  const named = process.env.PROJECT_PM_BROWSER
  if (named) return existsSync(named) ? named : null

  return (
    [
      join(process.env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)', 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
      join(process.env.ProgramFiles ?? 'C:\\Program Files', 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
      join(process.env.ProgramFiles ?? 'C:\\Program Files', 'Google', 'Chrome', 'Application', 'chrome.exe'),
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/usr/bin/google-chrome',
      '/usr/bin/google-chrome-stable',
      '/usr/bin/chromium',
      '/usr/bin/chromium-browser',
    ].find(path => existsSync(path)) ?? null
  )
}

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

/** The environment as it was when the tests began: the browser needs the person's real home folder to start (a test's world() points HOME and USERPROFILE at a temporary one). */
const REAL_ENV = { ...process.env }

/** Takes the browser's temporary profile out, once none of its processes runs; a file something else still holds (EPERM) leaves it in the temporary folder. */
function removeProfile(profile: string) {
  try {
    rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
  } catch {
    // Windows: a file still open elsewhere (EPERM). It is in the temporary folder.
  }
}

/**
 * Ends the browser and the processes it started, and waits for it: on Windows the tree under its id, elsewhere its
 * process group (it is started as one). A browser that has already ended is left alone: its id may now be another
 * process's, whose tree this must not end. Its helpers, if any outlive it, are found by the profile (sweep).
 */
export function endNow(child: Pick<ChildProcess, 'pid' | 'exitCode' | 'signalCode'>) {
  if (child.exitCode !== null || child.signalCode !== null || !child.pid) return
  if (process.platform === 'win32') spawnSync(systemProgram('taskkill.exe'), ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true, timeout: 30_000 })
  else
    try {
      process.kill(-child.pid!, 'SIGKILL')
    } catch {
      // already gone
    }
}

/**
 * Browsers not closed yet, with their profiles. Ended as the test process ends, whatever ends it first (a test that
 * failed before close(), an uncaught error, and on macOS and Linux Ctrl+C or a SIGTERM, which no longer reach a browser
 * in its own process group), and their profiles removed where nothing holds them any more.
 */
const OPEN = new Map<ChildProcess, string>()
function endOpen() {
  for (const [child, profile] of OPEN) {
    endNow(child)
    try {
      rmSync(profile, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 })
    } catch {
      // a file the ending browser still holds (EPERM): it is in the temporary folder
    }
  }
  OPEN.clear()
}
process.on('exit', endOpen)
if (process.platform !== 'win32')
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    const onSignal = () => {
      endOpen()
      process.removeListener(signal, onSignal)
      // Raised again so the process ends as the signal says; when another listener took it, that one decides.
      if (!process.listenerCount(signal)) process.kill(process.pid, signal)
    }
    process.on(signal, onSignal)
  }

/** Asks the browser to close itself (DevTools Browser.close), so it ends its own processes and lets go of its profile. Whatever fails here, the sweep after it ends them. */
async function askToClose(port: number) {
  try {
    const version = (await (await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(5_000) })).json()) as { webSocketDebuggerUrl: string }
    const ws = new WebSocket(at(version.webSocketDebuggerUrl, port))
    await new Promise((ok, fail) => {
      ws.onopen = ok
      ws.onerror = fail
      setTimeout(fail, 5_000).unref()
    })
    ws.send(JSON.stringify({ id: 1, method: 'Browser.close' }))
  } catch {
    // the sweep ends it
  }
}

export { isBadPort }

/**
 * The port to reach the browser's DevTools on, and how to let it go (T-75). The system may give the browser a bad port
 * (Windows' dynamic range can start at 1024): then a relay on 127.0.0.1, on a port that is not bad, passes every
 * connection through to it. It does not keep the test process running. Closing it takes no new connection; the ones
 * open (as the one that just sent Browser.close) end when the browser does.
 */
async function reach(port: number): Promise<{ port: number; close: () => void }> {
  if (!isBadPort(port)) return { port, close: () => {} }
  const pass = (from: Socket, to: Socket) => {
    from.unref()
    from.pipe(to)
    from.on('error', () => to.destroy())
    from.on('close', () => to.destroy())
  }
  for (let tries = 0; tries < 10; tries++) {
    const relay = createServer(socket => {
      const browser = connect(port, '127.0.0.1')
      pass(socket, browser)
      pass(browser, socket)
    })
    await new Promise<void>((ok, fail) => relay.once('error', fail).listen(0, '127.0.0.1', ok))
    relay.unref()
    const close = () => void relay.close()
    const relayPort = (relay.address() as AddressInfo).port
    if (!isBadPort(relayPort)) return { port: relayPort, close }
    close()
  }
  throw new Error(`no port to reach the browser's DevTools (${port}) on`)
}

/** `url` (a DevTools WebSocket address) at `port` on 127.0.0.1, where the relay may be. */
const at = (url: string, port: number) => Object.assign(new URL(url), { host: `127.0.0.1:${port}` }).href

/** How long a closing browser may take to end its processes before they are ended for it, and how long they may take to be gone. Slow on a busy Windows machine: a browser told to close, or a process ended by force, took from 15 s to over 80 s to be gone there. */
const CLOSE_GRACE_MS = 20_000
const GONE_LIMIT_MS = 180_000

/**
 * How long a browser that listens may take to answer one step: a new page, the connection to it, one DevTools command
 * (an expression's own waiting included). Without one a browser that stopped answering held a macOS run for 29 minutes,
 * until GitHub cancelled it, and nothing said what was waited for (T-132).
 */
export const STEP_LIMIT_MS = 60_000

/** The browser did not answer a step within its limit. */
class NoAnswer extends Error {}

/** `work`, or NoAnswer, naming `step`, once `limitMs` has passed. The timer keeps the test process running until then. */
async function answered<T>(work: Promise<T>, limitMs: number, step: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([work, new Promise<never>((_, fail) => (timer = setTimeout(() => fail(new NoAnswer(`the browser did not answer within ${limitMs / 1000} s, ${step}`)), limitMs)))])
  } finally {
    clearTimeout(timer)
  }
}

export type Browser = {
  /** Opens `url` at `width`, waits until `ready` (a JS expression) holds, and evaluates `expression` there. A step the browser does not answer in time ends the browser and throws, saying which (T-132). The page sees `scheme` (light unless given) and reduced motion only when `reducedMotion` is true, whatever the system says. */
  evaluate: <T>(url: string, ready: string, expression: string, options?: { width?: number; scheme?: 'light' | 'dark'; reducedMotion?: boolean }) => Promise<T>
  close: () => Promise<void>
  /** The browser's own temporary profile (--user-data-dir). */
  profile: string
  /** The port the browser's DevTools listens on, on 127.0.0.1 (reached through a relay when it is a bad port). */
  port: number
  /** What the browser has written to stderr so far: on Linux each line carries its time, so a slow start shows what it waited on (T-79). */
  said: () => string
}

/** The end of what a browser wrote to stderr, for an error that says why it did not start (T-79). */
function lastSaid(said: string): string {
  const text = said.trim()

  return text ? `; it said:\n${text.length > 4_000 ? `…${text.slice(-4_000)}` : text}` : '; it said nothing'
}

/** How long an ended browser's stderr may stay open, held by a helper, before the start fails without the rest of what it says. */
const STDERR_END_MS = 2_000

/** How many bad ports a start may try (T-82): each is checked free just before, so only a port taken in that moment is lost. */
const BAD_PORT_TRIES = 5

/** A bad port above 1024 (no system rights needed to take it) that is free on 127.0.0.1 now and not in `skip`, or null. */
async function freeBadPort(skip: ReadonlySet<number>): Promise<number | null> {
  for (const port of badPorts().filter(p => p > 1024 && !skip.has(p)).reverse()) {
    const free = await new Promise<boolean>(resolve => {
      const server = createServer()
      server.once('error', () => resolve(false))
      server.listen(port, '127.0.0.1', () => server.close(() => resolve(true)))
    })
    if (free) return port
  }

  return null
}

/**
 * `before`: arguments given ahead of the browser's own (the tests' stand-in browser is a script). `startTimeoutMs`: how
 * long it may take to say where it listens. `port`: the DevTools port to ask for (0, the default, lets the system pick
 * one). A failed start throws once none of its processes runs, with the profile it had as `profile`. `stepTimeoutMs`:
 * how long each step after the start may take.
 *
 * A bad port is asked for after it was found free, but the browser binds it only later: another process may take it in
 * between (T-82). The browser cannot hold a port this process hands it, so that start fails at once and another free
 * bad port is tried, up to BAD_PORT_TRIES in all: the browser still listens on a bad port, reached through the relay.
 *
 * A browser the system ended by a signal before it said a word is started once more, and that is said on stderr (T-211): it got
 * to no page, so nothing of ours can have ended it. One that ends by itself, or ends so again, fails.
 */
export async function openBrowser(exe: string, { before = [], startTimeoutMs = 30_000, stepTimeoutMs = STEP_LIMIT_MS, port = 0 }: { before?: string[]; startTimeoutMs?: number; stepTimeoutMs?: number; port?: number } = {}): Promise<Browser> {
  const tried = new Set<number>()
  let isAgain = false
  for (let asked = port; ; ) {
    tried.add(asked)
    try {
      return await startBrowser(exe, { before, startTimeoutMs, stepTimeoutMs, askedPort: asked })
    } catch (err) {
      if ((err as { wasKilled?: boolean }).wasKilled && !isAgain) {
        isAgain = true
        console.error(`the test browser is started once more: ${(err as Error).message}`)
        continue
      }
      if (!(err as { portTaken?: boolean }).portTaken || !isBadPort(asked) || tried.size >= BAD_PORT_TRIES) throw err
      const next = await freeBadPort(tried)
      if (next === null) throw err
      asked = next
    }
  }
}

/** One start of the browser on `askedPort`; when another process holds that port, it fails at once with `portTaken`. */
async function startBrowser(exe: string, { before, startTimeoutMs, stepTimeoutMs, askedPort }: { before: string[]; startTimeoutMs: number; stepTimeoutMs: number; askedPort: number }): Promise<Browser> {
  const profile = mkdtempSync(join(tmpdir(), 'pm-browser-'))
  const child: ChildProcess = spawn(exe, [...before, '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', `--remote-debugging-port=${askedPort}`, `--user-data-dir=${profile}`, 'about:blank'], {
    stdio: ['ignore', 'ignore', 'pipe'],
    windowsHide: true,
    env: REAL_ENV,
    // its own process group on macOS and Linux, so endNow ends its helpers with it
    detached: process.platform !== 'win32',
  })
  OPEN.set(child, profile)
  let said = ''
  const devtools = await new Promise<number>((ok, fail) => {
    child.stderr!.on('data', chunk => {
      said += String(chunk)
      const m = /DevTools listening on ws:\/\/([^/]+):(\d+)\//.exec(said)
      if (m?.[1] === '127.0.0.1') return ok(Number(m[2]))
      // The asked port is held on 127.0.0.1 by another process (T-82): the browser then listens on [::1] instead, or,
      // held there too, says it cannot start its DevTools server and runs on. It cannot be reached at 127.0.0.1 either way.
      if (askedPort && (m || said.includes('Cannot start http server for devtools')))
        fail(Object.assign(new Error(`the browser could not listen on 127.0.0.1:${askedPort}, which another process holds${lastSaid(said)}`), { portTaken: true }))
    })
    // Node may tell of the end before the last of stderr has been read, and a helper the browser started may still
    // write to it: the start fails once stderr has ended, or after STDERR_END_MS when a helper keeps it open (T-79 QA).
    // Not on 'close', which waits for every holder of stderr: a helper left running would hold the failure until the timeout.
    child.on('exit', (code, signal) => {
      const ended = () => fail(Object.assign(new Error(`the browser ended (${code ?? signal}) before it listened${lastSaid(said)}`), { wasKilled: code === null && !said.trim() }))
      if (child.stderr!.readableEnded) return ended()
      child.stderr!.once('end', ended)
      setTimeout(ended, STDERR_END_MS)
    })
    setTimeout(() => fail(new Error(`the browser did not say where it listens within ${startTimeoutMs / 1000} s${lastSaid(said)}`)), startTimeoutMs).unref()
  }).then(async browserPort => ({ ...(await reach(browserPort)), browserPort })).catch(async (err: Error) => {
    // A browser that ended before it listened may have handed over to processes it started, whose parent is now
    // gone (taskkill /T finds no tree under an ended id): they are found by the profile on their command line. endNow
    // ends the tree of one that still runs (it timed out, or its port was taken) and leaves the id of one that ended alone.
    OPEN.delete(child)
    endNow(child)
    const left = await sweep(profile, { graceMs: 0, limitMs: GONE_LIMIT_MS })
    removeProfile(profile)
    // With processes of its own left, it is not started again: they are what has to be looked at.
    throw Object.assign(left.length ? new Error(`${err.message}, and its processes ${left.join(', ')} did not end`) : err, { profile })
  })
  child.stderr!.resume()
  // A browser a test did not close does not keep the test process running: it ends, and the exit hook ends the browser.
  child.unref()
  ;(child.stderr as Socket).unref()

  /** Waits until no process with this browser's profile runs, ending those left from `graceMs` on, and removes the profile; throws when some did not end. */
  const end = async (graceMs: number) => {
    devtools.close()
    const left = await sweep(profile, { graceMs, limitMs: GONE_LIMIT_MS }).catch((err: Error) => {
      // The processes could not be listed: the browser and its own tree are ended without the list.
      endNow(child)
      throw err
    })
    removeProfile(profile)
    if (left.length) throw new Error(`the browser's processes ${left.join(', ')} did not end`)
  }

  const evaluate: Browser['evaluate'] = async (url, ...rest) => {
    try {
      return await evaluateIn(url, ...rest)
    } catch (err) {
      if (!(err instanceof NoAnswer)) throw err
      // A browser that stopped answering is of no more use: it is ended here, whatever the test does next.
      let left = ''
      if (OPEN.delete(child)) {
        endNow(child)
        left = await end(0).then(() => '', (e: Error) => `, and ${e.message}`)
      }
      throw new Error(`${err.message}${left}${lastSaid(said)}`)
    }
  }
  const evaluateIn = async <T>(url: string, ready: string, expression: string, options: { width?: number; scheme?: 'light' | 'dark'; reducedMotion?: boolean } = {}): Promise<T> => {
    // The address without its fragment, which holds the board's token.
    const where = url.split('#')[0]
    const inTime = <R>(work: Promise<R>, step: string) => answered(work, stepTimeoutMs, `on ${where}, waiting for ${step}`)
    const opened = fetch(`http://127.0.0.1:${devtools.port}/json/new?about:blank`, { method: 'PUT' }).then(got => got.json() as Promise<{ webSocketDebuggerUrl: string }>)
    const target = await inTime(opened, 'a new page (/json/new)')
    const ws = new WebSocket(at(target.webSocketDebuggerUrl, devtools.port))
    const connected = new Promise((ok, fail) => {
      ws.onopen = ok
      ws.onerror = fail
    })
    await inTime(connected, 'the connection to the page')
    let next = 0
    const waiting = new Map<number, (message: { result?: unknown; error?: { message: string } }) => void>()
    ws.onmessage = event => {
      const message = JSON.parse(String(event.data)) as { id?: number; result?: unknown; error?: { message: string } }
      if (message.id && waiting.has(message.id)) waiting.get(message.id)!(message)
    }
    const send = (method: string, params: Record<string, unknown> = {}) => {
      const answer = new Promise<Record<string, unknown>>((ok, fail) => {
        const id = ++next
        waiting.set(id, message => (message.error ? fail(new Error(message.error.message)) : ok((message.result ?? {}) as Record<string, unknown>)))
        ws.send(JSON.stringify({ id, method, params }))
      })

      return inTime(answer, typeof params.expression === 'string' ? `${method}: ${params.expression.slice(0, 300)}` : method)
    }
    // A promise is waited on, so an expression can watch the page for a while (T-58 QA: the hidden-tab pause). What the
    // page throws, at once or in that promise, is `thrown`: by value an error comes back as {}, never as a value (T-86).
    const run = async (expr: string) => {
      const { result, exceptionDetails } = (await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true })) as {
        result?: { value?: unknown }
        exceptionDetails?: { text?: string; exception?: { description?: string } }
      }

      return exceptionDetails ? { thrown: exceptionDetails.exception?.description ?? exceptionDetails.text ?? 'an exception' } : { value: result?.value }
    }
    try {
      await send('Emulation.setDeviceMetricsOverride', { width: options.width ?? 1280, height: 900, deviceScaleFactor: 1, mobile: false })
      // Both media features are always set, so a page looks the same on every machine: left unset, the browser takes
      // the system's own (the macOS and Windows CI runners say reduce motion), and "motion on" would depend on the host.
      await send('Emulation.setEmulatedMedia', {
        features: [
          { name: 'prefers-color-scheme', value: options.scheme ?? 'light' },
          { name: 'prefers-reduced-motion', value: options.reducedMotion ? 'reduce' : 'no-preference' },
        ],
      })
      // A page the browser could not open (as one on a bad port: ERR_UNSAFE_PORT) is its error page, not the page (T-86).
      const { errorText } = (await send('Page.navigate', { url })) as { errorText?: string }
      if (errorText) throw new Error(`the browser could not open ${where}: ${errorText}`)
      // The expression runs only once `ready` holds: on a page that is not there yet it reads what is not there (T-86).
      // A `ready` that throws is a page not ready yet.
      let check: { value?: unknown; thrown?: string } = {}
      for (let i = 0; i < 150 && !(check = await run(ready)).value; i++) await sleep(100)
      if (!check.value) throw new Error(`${where} was not ready: ${ready} ${check.thrown ? `threw ${check.thrown}` : `gave ${JSON.stringify(check.value)}`}`)
      await sleep(300)
      const { value, thrown } = await run(expression)
      if (thrown !== undefined) throw new Error(`the page threw: ${thrown}`)

      return value as T
    } finally {
      ws.close()
    }
  }

  return {
    evaluate,
    profile,
    port: devtools.browserPort,
    said: () => said,
    /** Returns once no process with this browser's profile runs and the profile is removed; throws when some did not end. */
    close: async () => {
      if (!OPEN.delete(child)) return
      await askToClose(devtools.port)
      await end(CLOSE_GRACE_MS)
    },
  }
}
