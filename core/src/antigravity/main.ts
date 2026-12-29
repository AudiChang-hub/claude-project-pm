/** The program of the Antigravity plugin (T-199): Project PM's MCP server over stdio, with the board as a page of the app. */
import { homedir } from 'node:os'

import { McpSession, serveStdio } from '../mcp'
import { initLang } from '../messages'
import { closeHome } from '../store'
import { antigravityApp } from './apps'

// Out of the plugin's folder, where Antigravity starts it: Windows does not let a folder a program works in be replaced.
process.chdir(homedir())
initLang()
closeHome()
  .then(() => serveStdio(new McpSession({ app: 'antigravity' }, antigravityApp())))
  .catch((err: unknown) => {
    process.stderr.write(`project-pm: ${err instanceof Error ? err.message : String(err)}\n`)
    process.exitCode = 1
  })
