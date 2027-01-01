/**
 * The Antigravity plugin (T-199): its server adds the board as an app page and the page's data, and every other client
 * of the core gets what it got before. The data tool only reads, and answers nothing but the board's own questions.
 */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, test } from 'node:test'

import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { build } from 'esbuild'

import { setLang, t } from '../../hooks/messages'
import { BOARD_URI, antigravityApp } from '../src/antigravity/apps'
import { boardPage } from '../src/antigravity/page'
import { projectKey } from '../../hooks/sessions'
import { projectRefOf } from '../src/project'
import { paths } from '../src/store'
import { McpSession, toolDefinitions } from '../src/mcp'
import { serve } from '../src/http'
import type { World } from './helpers'
import { LANGS, git, hostWith, world } from './helpers'

type Answer = { content: { text: string }[]; isError?: boolean; structuredContent?: { project?: string } }
type Data = { status: number; tag: string; body: Record<string, unknown> }

const UI = { extensions: { 'io.modelcontextprotocol/ui': { mimeTypes: ['text/html;profile=mcp-app'] } } }

/** Every file under `dir` with its content's hash. */
function treeOf(dir: string): Record<string, string> {
  if (!existsSync(dir)) return {}

  return Object.fromEntries(
    (readdirSync(dir, { recursive: true }) as string[])
      .filter(name => statSync(join(dir, name)).isFile())
      .map(name => [name, createHash('sha256').update(readFileSync(join(dir, name))).digest('hex')])
      .sort(),
  ) as Record<string, string>
}

describe('every other client gets what it got before', () => {
  let w: World
  beforeEach(() => {
    w = world('en')
  })
  afterEach(() => w.done())

  for (const name of ['claude-code', 'claude-ai', 'antigravity-client'])
    test(`${name}, even one that says it shows app pages: the same capabilities, tools and refusals`, async () => {
      const session = new McpSession({ cwd: w.repo, env: w.env, run: hostWith() })
      const first = await session.handle({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25', clientInfo: { name }, capabilities: UI } })
      assert.deepEqual((first!.result as { capabilities: unknown }).capabilities, { tools: { listChanged: false } })
      const listed = await session.handle({ jsonrpc: '2.0', id: 2, method: 'tools/list' })
      assert.deepEqual(listed!.result, { tools: toolDefinitions(w.env) })
      assert.deepEqual((listed!.result as { tools: { name: string }[] }).tools.map(tool => tool.name), ['board', 'ledger', 'report', 'pm'])
      assert.ok(!JSON.stringify(listed).includes('_meta'))
      for (const [method, params] of [['resources/list', {}], ['resources/read', { uri: BOARD_URI }], ['resources/templates/list', {}]] as const)
        assert.deepEqual((await session.handle({ jsonrpc: '2.0', id: 3, method, params }))!.error, { code: -32601, message: `Method not found: ${method}` })
      for (const tool of ['show_board', 'board_data']) assert.equal(((await session.handle({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: tool, arguments: {} } }))!.error as { code: number }).code, -32602)
    })

  test('their claim answers as before: the rules and no more, with no progress behind them (T-203)', async () => {
    const session = new McpSession({ cwd: w.repo, env: w.env, run: hostWith() })
    const call = async (name: string, args: Record<string, unknown>) => ((await session.handle({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name, arguments: args } }))!.result as Answer).content[0]!.text
    await session.handle({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25', clientInfo: { name: 'claude-code' } } })
    await call('ledger', { action: 'add', text: 'Add the Acme coupon field' })
    const claimed = await call('pm', { action: 'claim' })
    assert.ok(claimed.endsWith(t('role.justClaimed', { board: 'mcp__project-pm__board' })), claimed)
    assert.ok(!claimed.includes('Add the Acme coupon field'))
  })
})

for (const lang of LANGS)
  describe(`the plugin's server (${lang})`, () => {
    let w: World
    let session: McpSession
    const call = async (name: string, args: Record<string, unknown>) => {
      const out = await session.handle({ jsonrpc: '2.0', id: 9, method: 'tools/call', params: { name, arguments: args } })
      assert.equal(out!.error, undefined, JSON.stringify(out!.error))

      return out!.result as Answer
    }
    const ask = async (args: Record<string, unknown>) => JSON.parse((await call('board_data', args)).content[0]!.text) as Data
    beforeEach(async () => {
      w = world(lang)
      // Antigravity starts it in the plugin's folder and names no other.
      session = new McpSession({ cwd: w.home, env: { ...w.env, PROJECT_PM_LANG: lang }, run: hostWith(), app: 'antigravity' }, antigravityApp())
      await session.handle({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25', clientInfo: { name: 'antigravity-client' } } })
      setLang(lang)
    })
    afterEach(() => w.done())

    test('its tools: the core\'s four with the project required, the board to open, and the page\'s own data', async () => {
      const { tools } = (await session.handle({ jsonrpc: '2.0', id: 2, method: 'tools/list' }))!.result as { tools: { name: string; inputSchema: { required?: string[] }; _meta?: Record<string, unknown> }[] }
      assert.deepEqual(tools.map(tool => tool.name), ['board', 'ledger', 'report', 'pm', 'show_board', 'board_data'])
      for (const tool of tools.slice(0, 4)) assert.ok(tool.inputSchema.required!.includes('project'), tool.name)
      const shown = tools[4]!._meta as { ui: { resourceUri: string }; 'com.google.antigravity/ui': { entrypoints: { type: string }[] } }
      assert.equal(shown.ui.resourceUri, BOARD_URI)
      assert.deepEqual(shown['com.google.antigravity/ui'].entrypoints.map(one => one.type), ['aux_pane', 'global'])
      assert.deepEqual(tools[5]!._meta, { ui: { visibility: ['app'] } })
    })

    test('the board page is there to read, whole: nothing in it is loaded from elsewhere', async () => {
      const { resources } = (await session.handle({ jsonrpc: '2.0', id: 2, method: 'resources/list' }))!.result as { resources: { uri: string; mimeType: string }[] }
      assert.deepEqual(resources.map(one => [one.uri, one.mimeType]), [[BOARD_URI, 'text/html;profile=mcp-app']])
      const { contents } = (await session.handle({ jsonrpc: '2.0', id: 3, method: 'resources/read', params: { uri: BOARD_URI } }))!.result as { contents: { text: string }[] }
      const page = contents[0]!.text
      assert.equal(page, boardPage())
      const markup = page.replace(/<script>[\s\S]*?<\/script>/g, '').replace(/<style>[\s\S]*?<\/style>/g, '')
      assert.doesNotMatch(markup, /\ssrc=|<link|href="(?!#)/)
      const style = /<style>([\s\S]*?)<\/style>/.exec(page)![1]!
      assert.deepEqual([/@import/.test(style), [...style.matchAll(/url\(["']?([\w#-]+:?)/g)].filter(m => m[1] !== 'data:').map(m => m[0])], [false, []])
      // One source with the web board: its own script and style stand in it word for word.
      for (const file of ['app.js', 'app.css']) assert.ok(page.includes(readFileSync(fileURLToPath(new URL(`../src/web/${file}`, import.meta.url)), 'utf8')), file)
      for (const uri of ['ui://project-pm/other.html', 'file:///etc/passwd', `${BOARD_URI}/../x`]) assert.ok((await session.handle({ jsonrpc: '2.0', id: 4, method: 'resources/read', params: { uri } }))!.error, uri)
    })

    test('a call without the project does nothing and says so; outside Git it says how to go on', async () => {
      const none = await call('ledger', { action: 'add', text: 'Add the Acme coupon field' })
      // A question, not a failure (T-230).
      assert.equal(none.isError, false)
      assert.deepEqual(treeOf(w.env.PROJECT_PM_HOME!), {})
      const outside = await call('pm', { action: 'status', project: w.home })
      assert.equal(outside.isError, false)
      assert.match(outside.content[0]!.text, /git init/)
    })

    test('claim and status speak of this app, not of a terminal or a web address', async () => {
      const claimed = (await call('pm', { action: 'claim', project: w.repo })).content[0]!.text
      assert.ok(claimed.includes('Antigravity'))
      assert.ok(!claimed.includes('mcp__project-pm__'))
      const status = (await call('pm', { action: 'status', project: w.repo })).content[0]!.text
      assert.match(status, /show_board/)
      assert.doesNotMatch(status, /git pm|127\.0\.0\.1/)
    })

    test('the data is the web board\'s own, without a server, and nothing is written for it', async () => {
      await call('pm', { action: 'claim', project: w.repo })
      await call('ledger', { action: 'add', text: 'Add the Acme coupon field', project: w.repo })
      // A release the project's file does not hold yet: the core would write it down by itself.
      git(w.repo, 'tag', 'v0.1.0')
      const before = treeOf(w.env.PROJECT_PM_HOME!)
      const key = projectKey(w.repo)
      const projects = await ask({ ask: 'projects' })
      assert.equal(projects.status, 200)
      assert.equal(projects.body.current, key)
      assert.deepEqual((projects.body.projects as { key: string }[]).map(p => p.key), [key])
      const board = await ask({ ask: 'board', project: key })
      assert.equal(board.status, 200)
      assert.equal((board.body.items as { text: string }[])[0]!.text, 'Add the Acme coupon field')
      assert.deepEqual(await ask({ ask: 'board', project: key, tag: board.tag }).then(one => [one.status, one.body]), [304, null])
      assert.deepEqual(treeOf(w.env.PROJECT_PM_HOME!), before, 'the data tool wrote something')
      assert.ok(!existsSync(join(w.env.PROJECT_PM_HOME!, 'server.json')))
      // The same questions over HTTP: the same project, items and words (but the text that names the app).
      const served = await serve({ port: 0, env: { ...w.env, PROJECT_PM_LANG: lang }, ctx: { run: hostWith() } })
      try {
        const res = await fetch(`http://127.0.0.1:${served.info.port}/api/board?p=${encodeURIComponent(key)}`, { headers: { Authorization: `Bearer ${served.info.token}` } })
        const web = (await res.json()) as Record<string, unknown>
        for (const part of ['project', 'items', 'attention', 'progress', 'pane']) assert.deepEqual(board.body[part], web[part], part)
      } finally {
        await served.close()
      }
    })

    test('anything but the board\'s questions is refused, and finds nothing', async () => {
      await call('pm', { action: 'claim', project: w.repo })
      const key = projectKey(w.repo)
      const refused: Record<string, unknown>[] = [
        {}, { ask: 'files' }, { ask: 'constructor' }, { ask: '__proto__' }, { ask: ['board'] }, { path: '/api/board' }, { ask: 'board', path: '../../secret' }, { ask: 'board', project: key, write: true },
        { ask: 'projects', done: true }, { ask: 'board', project: 7 }, { ask: 'board', project: key, done: 'yes' }, { ask: 'board', project: { key } }, { ask: 'board', project: 'x'.repeat(5_000_000) }, { ask: 'board', tag: 'y'.repeat(5_000) },
      ]
      for (const args of refused) assert.equal((await ask(args)).status, 400, JSON.stringify(args).slice(0, 80))
      const unknown = ['../', '../../etc/passwd', '..\\..\\Windows', `${key}/../other`, w.home, 'no-such-project', '\\\\host\\share\\x', '//host/share', `${key}\0`]
      for (const project of unknown) assert.deepEqual([(await ask({ ask: 'board', project })).status, (await ask({ ask: 'board', project })).body.error], [404, 'no_project'], project)
    })

    test('a project whose folder is gone still shows its records', async () => {
      await call('ledger', { action: 'add', text: 'Add the Acme coupon field', project: w.repo })
      const key = projectKey(w.repo)
      renameSync(w.repo, `${w.repo}-moved`)
      const board = await ask({ ask: 'board', project: key })
      assert.equal(board.status, 200)
      assert.equal((board.body.items as unknown[]).length, 1)
    })

    test('show_board opens on the project the chat is about; opened by hand, on that one too', async () => {
      assert.equal((await call('show_board', {})).structuredContent, undefined)
      assert.equal((await ask({ ask: 'projects' })).body.current, null)
      await call('ledger', { action: 'add', text: 'Add the Acme coupon field', project: w.repo })
      const key = projectKey(w.repo)
      assert.equal((await call('show_board', { project: w.repo })).structuredContent!.project, key)
      assert.equal((await call('show_board', { project: join(w.root, 'nowhere') })).structuredContent, undefined)
      assert.equal((await ask({ ask: 'projects' })).body.current, key)
    })
  })

test('the program itself, bundled as it ships, over stdio: it leaves the folder it was started in, and serves the page and the data', { timeout: 60_000 }, async () => {
  const w = world('en')
  const client = new Client({ name: 'antigravity-client', version: '2.43.1' }, { capabilities: UI as never })
  try {
    const plugin = join(w.root, 'plugin')
    const main = join(plugin, 'server.cjs')
    await build({ entryPoints: [fileURLToPath(new URL('../src/antigravity/main.ts', import.meta.url))], outfile: main, bundle: true, platform: 'node', format: 'cjs', logLevel: 'error' })
    await client.connect(new StdioClientTransport({ command: process.execPath, args: [main], cwd: plugin, env: { ...(w.env as Record<string, string>), PROJECT_PM_LANG: 'en' }, stderr: 'pipe' }))
    assert.deepEqual(client.getServerCapabilities(), { tools: { listChanged: false }, resources: {} })
    const read = await client.readResource({ uri: BOARD_URI })
    assert.equal((read.contents[0] as { text: string }).text, boardPage())
    await client.callTool({ name: 'ledger', arguments: { action: 'add', text: 'Add the Acme coupon field', project: w.repo } })
    const out = (await client.callTool({ name: 'board_data', arguments: { ask: 'projects' } })) as unknown as Answer
    assert.equal((JSON.parse(out.content[0]!.text) as Data).body.current, projectKey(w.repo))
    // Windows refuses this while a program works in the folder.
    renameSync(plugin, `${plugin}-moved`)
  } finally {
    await client.close()
    w.done()
  }
})

/** Loaded into the program under test: its questions to GitHub go to TEST_GITHUB, on this computer. */
const AWAY = `const real = globalThis.fetch
globalThis.fetch = (url, init) => real(String(url).replace(/^https:\\/\\/(api\\.)?github\\.com/, process.env.TEST_GITHUB), init)
`

for (const [github, lang] of [['newer', 'en'], ['newer', 'zh-TW'], ['offline', 'en'], ['404', 'en'], ['very slow', 'en']] as const)
  test(`taking the role takes the one tool, over the protocol (${lang}; GitHub: ${github}) (T-203)`, { timeout: 120_000 }, async () => {
    const w = world(lang)
    let asked = 0
    const server = createServer((_, res) => {
      asked++
      if (github === 'newer') res.end(JSON.stringify({ tag_name: 'v9.0.0' }))
      else if (github === '404') res.writeHead(404).end()
      // Very slow: the answer begins and never ends.
      else res.writeHead(200).write('{')
    })
    await new Promise<void>(done => server.listen(0, '127.0.0.1', done))
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
    if (github === 'offline') await new Promise(done => server.close(done))
    const client = new Client({ name: 'antigravity-client', version: '2.43.1' }, { capabilities: UI as never })
    try {
      const plugin = join(w.root, 'plugin')
      const main = join(plugin, 'server.cjs')
      await build({ entryPoints: [fileURLToPath(new URL('../src/antigravity/main.ts', import.meta.url))], outfile: main, bundle: true, platform: 'node', format: 'cjs', logLevel: 'error' })
      writeFileSync(join(plugin, 'files.json'), JSON.stringify({ version: '1.14.0', files: {} }))
      writeFileSync(join(w.root, 'away.cjs'), AWAY)
      await client.connect(new StdioClientTransport({ command: process.execPath, args: ['--require', join(w.root, 'away.cjs'), main], cwd: plugin, env: { ...(w.env as Record<string, string>), PROJECT_PM_LANG: lang, TEST_GITHUB: base }, stderr: 'pipe' }))
      const call = async (name: string, args: Record<string, unknown>) => (await client.callTool({ name, arguments: args })) as unknown as Answer
      const said = async (name: string, args: Record<string, unknown>) => (await call(name, args)).content[0]!.text
      await call('ledger', { action: 'add', text: 'Add the Acme coupon field', project: w.repo })
      // Refused: no Git there, or a hand-over that is not this one's to take.
      for (const args of [{ project: w.home }, { project: w.repo, handover_from: 'local_acme' }]) {
        const refused = await said('pm', { action: 'claim', ...args })
        assert.ok(!refused.includes('Add the Acme coupon field') && !refused.includes('v9.0.0'), refused)
      }
      assert.ok(!(await said('pm', { action: 'status', project: w.repo })).includes('Add the Acme coupon field'))
      assert.equal(asked, 0)
      const from = Date.now()
      const claimed = await call('pm', { action: 'claim', project: w.repo })
      const text = claimed.content[0]!.text
      assert.notEqual(claimed.isError, true, text)
      assert.ok(Date.now() - from < 30_000, `${Date.now() - from} ms`)
      assert.ok(text.includes('Add the Acme coupon field') && text.includes('T-01'), text)
      assert.ok(text.includes(lang === 'en' ? 'Always allow' : '一律允許'), text)
      assert.equal(text.includes('v9.0.0'), github === 'newer', text)
      assert.equal(asked, github === 'offline' ? 0 : 1)
      // The other two still answer when called on their own.
      assert.equal((await call('show_board', { project: w.repo })).structuredContent!.project, projectKey(w.repo))
      if (github === 'newer') assert.match(await said('plugin_update', { action: 'check', asked: true }), /v9\.0\.0/)
    } finally {
      await client.close()
      server.closeAllConnections()
      server.close()
      w.done()
    }
  })

for (const lang of LANGS)
  test(`the role is taken but the progress cannot be read: the answer says both, and to call board again (${lang}) (T-208)`, async () => {
    const w = world(lang)
    setLang(lang)
    try {
      // The project's file turns unreadable the moment the role is in it: taking it worked, reading the progress does not.
      const file = paths(w.env).project(projectRefOf(w.repo))
      const host = hostWith()
      let taken = ''
      const run: typeof host = (...args) => {
        if (!taken && existsSync(file) && readFileSync(file, 'utf8').includes('"pmId": "')) {
          taken = readFileSync(file, 'utf8')
          writeFileSync(file, '{ not json')
        }

        return host(...args)
      }
      const session = new McpSession({ app: 'antigravity', env: { ...w.env, PROJECT_PM_LANG: lang }, run }, antigravityApp({ tools: () => [], call: async () => null, aside: [] }))
      const claimed = (await session.handle({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'pm', arguments: { action: 'claim', project: w.repo } } }))!.result as Answer
      const text = claimed.content[0]!.text
      assert.ok(taken, 'the role was never written')
      assert.notEqual(claimed.isError, true, text)
      assert.match(text, lang === 'en' ? /the PM role is yours.*progress cannot be read right now.*`board` again/is : /已經接任.*現在讀不到目前進度.*再呼叫一次 board/s)
      assert.doesNotMatch(text, lang === 'en' ? /saved|progress is below|need not be called/i : /沒有存|沒存|附在下面|不用再呼叫/)
    } finally {
      w.done()
    }
  })

test('the program\'s start puts right what a killed update left, before it serves (T-202)', { timeout: 60_000 }, async () => {
  const w = world('en')
  const client = new Client({ name: 'antigravity-client', version: '2.43.1' }, { capabilities: UI as never })
  try {
    const plugin = join(w.root, 'plugins', 'project-pm')
    const main = join(plugin, 'server.cjs')
    await build({ entryPoints: [fileURLToPath(new URL('../src/antigravity/main.ts', import.meta.url))], outfile: main, bundle: true, platform: 'node', format: 'cjs', logLevel: 'error' })
    const hash = (text: string) => createHash('sha256').update(text).digest('hex')
    const work = join(w.root, 'plugins', '.project-pm-update-abc123')
    mkdirSync(join(work, 'new'), { recursive: true })
    writeFileSync(join(plugin, 'plugin.json'), 'before')
    writeFileSync(join(work, 'new', 'plugin.json'), 'after')
    writeFileSync(join(work, 'owner.json'), JSON.stringify({ pid: 0 }))
    writeFileSync(join(work, 'plan.json'), JSON.stringify({ from: { 'plugin.json': hash('before') }, to: { 'plugin.json': hash('after') } }))
    await client.connect(new StdioClientTransport({ command: process.execPath, args: [main], cwd: plugin, env: { ...(w.env as Record<string, string>), PROJECT_PM_LANG: 'en' }, stderr: 'pipe' }))
    assert.equal(readFileSync(join(plugin, 'plugin.json'), 'utf8'), 'after')
    assert.deepEqual(readdirSync(join(w.root, 'plugins')), ['project-pm'])
  } finally {
    await client.close()
    w.done()
  }
})
