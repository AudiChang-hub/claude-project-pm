/**
 * Starts the test browser once and closes it, before the tests (T-79; core.yml and release.yml run it on Linux). On a
 * new Linux runner Chrome's first start waits on a cost that machine pays once, and every start made meanwhile waits
 * with it, then all go on at the same moment: 16 s, 32 s and over 70 s on the three ubuntu runs of v1.4.0's tests,
 * where the three tests that start a browser first ran out of their 30 s, while every later start took 1 to 3 s.
 * Paid here, that cost is not counted against a test. It says how long the start took and what the browser said (on
 * Linux each line carries its time), and never fails: a browser that does not start is for the tests to report.
 */
import { browserPath, openBrowser } from './browser'

/** How long the first start may take here: the slowest seen in CI took over 70 s. */
const FIRST_START_MS = 180_000

const exe = browserPath()
if (!exe) console.log('no Edge or Chrome here: no browser to start')
else {
  const started = Date.now()
  const page = await openBrowser(exe, { startTimeoutMs: FIRST_START_MS }).catch((err: Error) => {
    console.log(`::warning::the test browser did not start (${exe}) after ${Date.now() - started} ms: ${err.message}`)
  })
  if (page) {
    const said = page.said().trim()
    console.log(`the test browser said where it listens after ${Date.now() - started} ms (${exe})${said ? `; it said:\n${said}` : ''}`)
    await page.close().catch((err: Error) => console.log(`::warning::${err.message}`))
  }
}
