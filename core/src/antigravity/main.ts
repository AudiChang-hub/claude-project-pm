/** The program of the Antigravity plugin (T-199): Project PM's MCP server over stdio, with the board as a page of the app. */
import { homedir } from 'node:os'
import { dirname } from 'node:path'

import { McpSession, serveStdio } from '../mcp'
import { initLang } from '../messages'
import { closeHome } from '../store'
import { antigravityApp } from './apps'
import { updateDefinition, updateTool } from './update'

// Out of the plugin's folder, where Antigravity starts it: Windows does not let a folder a program works in be replaced.
const root = dirname(process.argv[1]!)
process.chdir(homedir())
initLang()
const update = updateTool({ root })
const app = antigravityApp({ tools: () => [updateDefinition()], call: async (ctx, name, input) => (name === 'plugin_update' ? update(ctx, input) : null), aside: ['plugin_update'], news: update.news })
closeHome()
  // An update that was killed is put right before anything else; one that cannot be now does not keep the program down.
  .then(() => update.recover().catch(() => {}))
  .then(() => serveStdio(new McpSession({ app: 'antigravity' }, app)))
  .catch((err: unknown) => {
    process.stderr.write(`project-pm: ${err instanceof Error ? err.message : String(err)}\n`)
    process.exitCode = 1
  })
