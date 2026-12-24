/** The program's entry: every command, then exit with its code (an MCP server or `serve` keeps running until closed). */
import { main } from './cli'
import './commands'
import { StoreError } from './store'

main(process.argv.slice(2)).then(
  code => {
    process.exitCode = code
  },
  err => {
    // A data file that cannot be read or written says so in the person's own words, with what to do: no stack trace.
    process.stderr.write(`project-pm: ${err instanceof StoreError ? err.message : err instanceof Error ? (err.stack ?? err.message) : String(err)}\n`)
    process.exitCode = 1
  },
)
