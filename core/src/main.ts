/** The program's entry: every command, then exit with its code (an MCP server or `serve` keeps running until closed). */
import { main } from './cli'
import './commands'
import { StoreError } from './store'

/**
 * `board` waits only so long for git and GitHub, and answers without the slower checks (T-200). Those still run, and
 * would hold the process for as long as they take, though nothing is left that reads their answers: they only read, and
 * what they find is kept in memory alone. So the process ends once all it wrote is out.
 */
const endOnceWritten = (code: number) => process.stdout.write('', () => process.stderr.write('', () => process.exit(code)))

main(process.argv.slice(2)).then(
  code => {
    process.exitCode = code
    if (process.argv[2] === 'board') endOnceWritten(code)
  },
  err => {
    // A data file that cannot be read or written says so in the person's own words, with what to do: no stack trace.
    process.stderr.write(`project-pm: ${err instanceof StoreError ? err.message : err instanceof Error ? (err.stack ?? err.message) : String(err)}\n`)
    process.exitCode = 1
  },
)
