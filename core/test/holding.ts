/** A program that holds a file as the tests tell it to (Windows), for the specs about files in use. */
import { spawn } from 'node:child_process'
import { join } from 'node:path'

/**
 * The environment for a PowerShell a test starts: it notes the commands it knows under the home folder's AppData, and
 * where a test has none that is beside the sources (T-273).
 */
export const shellEnv = (root: string): NodeJS.ProcessEnv => ({ ...process.env, PSModuleAnalysisCachePath: join(root, 'powershell-cache') })

/** Opens a file and lets others do no more with it than `share` says (None, Read, Delete …), until `free`. */
export async function gate(root: string) {
  const script = `while ($l = [Console]::In.ReadLine()) { $p = $l.Split('|'); if ($p[0] -eq 'free') { if ($f) { $f.Close() }; $f = $null } else { $f = [IO.File]::Open($p[0], 'Open', 'Read', $p[1]) }; 'done' }`
  const child = spawn('powershell', ['-NoProfile', '-Command', script], { stdio: ['pipe', 'pipe', 'inherit'], env: shellEnv(root) })
  const ask = (line: string) => new Promise(next => (child.stdout.once('data', next), child.stdin.write(`${line}\n`)))

  return { hold: (file: string, share = 'None') => ask(`${file}|${share}`), free: () => ask('free'), end: () => new Promise(done => (child.on('close', done), child.stdin.end())) }
}
