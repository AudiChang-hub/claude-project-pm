/**
 * A stand-in for an app that shows MCP Apps, as Antigravity does (T-199): a page with the board in an iframe, whose
 * messages it hands to the plugin's server. `isOpen`: the frame can be looked into from the page around it (tests);
 * without it the frame is as closed as in the app: no origin of its own, so no storage either.
 */
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'

import { BOARD_URI } from '../src/antigravity/apps'
import type { JsonRpc, McpSession } from '../src/mcp'

export type AppHost = { url: (options?: { theme?: 'light' | 'dark'; width?: number; project?: string }) => string; asked: () => string[]; setDown: (isDown: boolean) => void; close: () => Promise<void> }

const page = (isOpen: boolean) => `<!doctype html><meta charset="utf-8"><title>host</title><style>body{margin:0}iframe{border:0;width:100vw;height:100vh;display:block}</style><iframe${isOpen ? '' : ' sandbox="allow-scripts"'}></iframe><script>
const options = new URLSearchParams(location.search), frame = document.querySelector('iframe')
if (options.get('width')) frame.style.width = options.get('width') + 'px'
window.tell = message => frame.contentWindow.postMessage({ jsonrpc: '2.0', ...message }, '*')
window.heard = []
addEventListener('message', async event => {
  const m = event.data
  heard.push(m.method || 'answer')
  if (m.method === 'ui/initialize') tell({ id: m.id, result: { protocolVersion: '2026-01-26', hostInfo: { name: 'stand-in' }, hostCapabilities: {}, hostContext: { theme: options.get('theme') || 'dark' } } })
  else if (m.method === 'ui/notifications/initialized' && options.get('project')) tell({ method: 'ui/notifications/tool-result', params: { content: [], structuredContent: { project: options.get('project') } } })
  else if (m.method === 'tools/call') {
    const answer = await (await fetch('/rpc', { method: 'POST', body: JSON.stringify(m) })).json()
    tell({ id: m.id, result: answer.result, error: answer.error })
  }
})
fetch('/page').then(got => got.text()).then(text => (frame.srcdoc = text))
</script>`

export async function appHost(session: McpSession, { isOpen = false } = {}): Promise<AppHost> {
  let isDown = false
  const asked: string[] = []
  const server = createServer((req, res) => {
    void (async () => {
      const chunks: Buffer[] = []
      for await (const chunk of req) chunks.push(chunk as Buffer)
      if (req.url === '/page') {
        const read = await session.handle({ jsonrpc: '2.0', id: 1, method: 'resources/read', params: { uri: BOARD_URI } })
        res.end((read!.result as { contents: { text: string }[] }).contents[0]!.text)
      } else if (req.url === '/rpc') {
        const message = JSON.parse(Buffer.concat(chunks).toString('utf8')) as JsonRpc
        asked.push(JSON.stringify(message.params?.arguments))
        res.end(JSON.stringify(isDown ? { jsonrpc: '2.0', id: message.id, error: { code: -32000, message: 'the server has stopped' } } : await session.handle(message)))
      } else {
        res.setHeader('Content-Type', 'text/html; charset=utf-8')
        res.end(page(isOpen))
      }
    })()
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo

  return {
    url: (options = {}) => `http://127.0.0.1:${port}/?${new URLSearchParams(Object.entries(options).map(([key, value]) => [key, String(value)]))}`,
    asked: () => asked,
    setDown: value => (isDown = value),
    close: async () => {
      server.closeAllConnections()
      await new Promise(resolve => server.close(resolve))
    },
  }
}
