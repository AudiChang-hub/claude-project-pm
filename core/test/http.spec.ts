/**
 * `project-pm serve`: the web board's API and Streamable HTTP MCP, and the rules that keep them to the person
 * (docs/design/v1-core.md 4.2). Requests are made the way a browser or another program on the machine would.
 */
import assert from 'node:assert/strict'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { request } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, test } from 'node:test'

import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'

import { setLang } from '../../hooks/messages'
import type { Served } from '../src/http'
import { boardAddress, runningServer, serve } from '../src/http'
import { ct } from '../src/messages'
import { isBadPort } from '../src/ports'
import { paths } from '../src/store'
import { projectRefOf } from '../src/project'
import { resolveProject } from './helpers'
import { boardOf, ledgerTool, pmTool } from '../src/tools'
import type { World } from './helpers'
import { LANGS, NOW, hostWith, world } from './helpers'

type Raw = { status: number; headers: Record<string, string | string[] | undefined>; body: string }

/** A raw request, so headers a browser would never let a page set (Host) can be forged. */
function raw(port: number, path: string, headers: Record<string, string>, method = 'GET', body?: string): Promise<Raw> {
  return new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port, path, method, headers }, res => {
      let text = ''
      res.setEncoding('utf8')
      res.on('data', chunk => (text += chunk))
      res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: text }))
    })
    req.on('error', reject)
    if (body) req.write(body)
    req.end()
  })
}

for (const lang of LANGS) {
  describe(`serve (${lang})`, () => {
    let w: World
    let served: Served
    let port: number
    let token: string
    const host = () => ({ Host: `127.0.0.1:${port}` })
    const auth = () => ({ ...host(), Authorization: `Bearer ${token}` })
    let projectFile: string
    beforeEach(async () => {
      w = world(lang)
      projectFile = paths(w.env).project((await resolveProject(w.repo))!)
      served = await serve({ port: 0, env: w.env, ctx: { run: hostWith(), cwd: w.repo } })
      port = served.info.port
      token = served.info.token
      await pmTool(w.ctx(), { action: 'claim' })
      await ledgerTool(w.ctx(), { action: 'add', text: 'Acme coupon field' })
    })
    afterEach(async () => {
      await served.close()
      w.done()
    })

    test('it listens on 127.0.0.1 only and keeps its token in server.json', async () => {
      const address = served.server.address()
      assert.equal(typeof address === 'object' && address?.address, '127.0.0.1')
      const kept = JSON.parse(readFileSync(paths(w.env).server, 'utf8'))
      assert.equal(kept.token, token)
      assert.equal(kept.port, port)
      assert.ok(token.length >= 43)
      assert.deepEqual(await runningServer(w.env), kept)
      assert.equal(boardAddress(kept, 'k'), `http://127.0.0.1:${port}/#t=${token}&p=k`)
    })

    test('the page\'s key only reads: every writing route refuses it, and the programs\' own key is another one the page never gets (T-114 C)', async () => {
      const json = { ...auth(), 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' }
      const hello = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'acme', version: '1' } } })
      assert.equal((await raw(port, '/mcp', json, 'POST', hello)).status, 401)
      const kept = JSON.parse(readFileSync(paths(w.env).server, 'utf8')) as { token: string; mcpToken: string }
      assert.ok(kept.mcpToken.length >= 43)
      assert.notEqual(kept.mcpToken, token)
      const before = readFileSync(projectFile, 'utf8')
      // A session a program opened with its own key does not let the page's key in either.
      const opened = await raw(port, '/mcp', { ...json, Authorization: `Bearer ${kept.mcpToken}` }, 'POST', hello)
      assert.equal(opened.status, 200)
      const session = { 'Mcp-Session-Id': String(opened.headers['mcp-session-id']) }
      const close = JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'ledger', arguments: { action: 'update', id: 1, status: 'done', force: true, note: 'x', project: w.repo } } })
      for (const [method, headers, body] of [['POST', json, hello], ['POST', { ...json, ...session }, close], ['GET', json, undefined], ['DELETE', { ...json, ...session }, undefined]] as const) {
        const answer = await raw(port, '/mcp', headers, method, body)
        assert.equal(answer.status, 401, `${method} ${body}`)
        assert.ok(!answer.body.includes(kept.mcpToken) && !answer.body.includes(token))
      }
      for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) for (const path of ['/api/projects', '/api/board', '/api/ledger']) assert.equal((await raw(port, path, json, method, method === 'DELETE' ? undefined : close)).status, 405, `${method} ${path}`)
      assert.equal(readFileSync(projectFile, 'utf8'), before)
      // Nothing the page gets, and nothing the tools say, holds the programs' key; and that key does not open the page's API.
      const got = [...(await Promise.all(['/', '/app.js', '/app.css', '/api/projects', '/api/board', '/nothing'].map(path => raw(port, path, auth())))).map(one => one.body + JSON.stringify(one.headers)), JSON.stringify(await pmTool(w.ctx(), { action: 'status' })), JSON.stringify(await boardOf(w.ctx(), (await resolveProject(w.repo))!, false)), boardAddress(served.info, 'k')]
      for (const one of got) assert.ok(!one.includes(kept.mcpToken))
      assert.equal((await raw(port, '/api/board', { ...host(), Authorization: `Bearer ${kept.mcpToken}` })).status, 401)
      for (const query of [`?token=${kept.mcpToken}`, `?t=${kept.mcpToken}`]) assert.equal((await raw(port, `/mcp${query}`, { ...host(), 'Content-Type': 'application/json' }, 'POST', hello)).status, 401)
    })

    test('a server an earlier version started (one key for all) is not handed out: open starts this version\'s beside it (T-114 C)', async () => {
      const file = paths(w.env).server
      const kept = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>
      const { mcpToken, ...older } = kept
      assert.ok(mcpToken)
      writeFileSync(file, JSON.stringify(older))
      assert.equal(await runningServer(w.env), null)
      assert.equal((await boardOf(w.ctx(), (await resolveProject(w.repo))!, false)).json.boardUrl, null)
      const status = (await pmTool(w.ctx(), { action: 'status' })).text
      assert.ok(status.includes(ct('pm.noBoardUrl')) && !status.includes(token), status)
      // The one started now takes server.json; the earlier one, stopping later, leaves it alone.
      const now = await serve({ port: 0, env: w.env, ctx: { run: hostWith(), cwd: w.repo } })
      try {
        await served.close()
        assert.equal((await runningServer(w.env))?.port, now.info.port)
        assert.equal((await raw(now.info.port, '/api/projects', { Host: `127.0.0.1:${now.info.port}`, Authorization: `Bearer ${now.info.token}` })).status, 200)
      } finally {
        await now.close()
      }
    })

    test('without the token the API and MCP answer 401', async () => {
      assert.equal((await raw(port, '/api/board', host())).status, 401)
      assert.equal((await raw(port, '/api/board', { ...host(), Authorization: 'Bearer wrong' })).status, 401)
      assert.equal((await raw(port, '/mcp', host(), 'POST', '{}')).status, 401)
    })

    test('a forged Host is refused (DNS rebinding)', async () => {
      assert.equal((await raw(port, '/api/board', { ...auth(), Host: `evil.example:${port}` })).status, 403)
      assert.equal((await raw(port, '/', { Host: 'evil.example' })).status, 403)
    })

    test('a foreign Origin is refused on /mcp and /api', async () => {
      assert.equal((await raw(port, '/mcp', { ...auth(), Origin: 'https://evil.example', 'Content-Type': 'application/json' }, 'POST', '{}')).status, 403)
      assert.equal((await raw(port, '/api/board', { ...auth(), Origin: 'https://evil.example' })).status, 403)
      assert.equal((await raw(port, '/api/board', { ...auth(), Origin: `http://127.0.0.1:${port}` })).status, 200)
    })

    test('the page is served with a strict CSP, nosniff and no CORS', async () => {
      const page = await raw(port, '/', host())
      assert.equal(page.status, 200)
      assert.match(String(page.headers['content-security-policy']), /default-src 'self'.*frame-ancestors 'none'/)
      assert.equal(page.headers['x-content-type-options'], 'nosniff')
      assert.equal(page.headers['access-control-allow-origin'], undefined)
      assert.ok(page.body.includes('/app.js'))
      assert.ok(!/<script>[^<]/.test(page.body), 'no inline script')
    })

    test('the board answers JSON, and 304 while nothing changed', async () => {
      const first = await raw(port, '/api/board', auth())
      assert.equal(first.status, 200)
      const board = JSON.parse(first.body)
      assert.equal(board.lang, lang)
      assert.equal(board.items[0].text, 'Acme coupon field')
      const tag = String(first.headers.etag)
      assert.equal((await raw(port, '/api/board', { ...auth(), 'If-None-Match': tag })).status, 304)
      await ledgerTool(w.ctx(), { action: 'add', text: 'Shipping rates' })
      assert.equal((await raw(port, '/api/board', { ...auth(), 'If-None-Match': tag })).status, 200)
    })

    test('GET /mcp is 405; a request without a session is 400', async () => {
      const program = { ...host(), Authorization: `Bearer ${served.info.mcpToken}` }
      assert.equal((await raw(port, '/mcp', program)).status, 405)
      const res = await raw(port, '/mcp', { ...program, 'Content-Type': 'application/json' }, 'POST', JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }))
      assert.equal(res.status, 400)
    })

    test('MCP over Streamable HTTP, through the official client', { timeout: 30_000 }, async () => {
      const transport = new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${served.info.mcpToken}` } } })
      const client = new Client({ name: 'codex', version: '1.0' })
      await client.connect(transport)
      try {
        const { tools } = await client.listTools()
        assert.deepEqual(tools.map(tool => tool.name).sort(), ['board', 'ledger', 'pm', 'report'])
        const out = (await client.callTool({ name: 'ledger', arguments: { action: 'list', project: w.repo } })) as { content: { text: string }[] }
        assert.ok(out.content[0]!.text.includes('Acme coupon field'))
      } finally {
        await client.close()
      }
    })
  })
}

for (const lang of LANGS) {
  describe(`the web board for a project only the desktop mod has used (T-47, ${lang})`, () => {
    let w: World
    let served: Served
    let port: number
    let token: string
    beforeEach(async () => {
      w = world(lang, { legacy: true })
      const ref = (await resolveProject(w.repo))!
      // The mod's ledger alone (v1.0, the desktop app): the core has never written this project.
      writeFileSync(paths(w.env).legacyProject(ref), JSON.stringify({ key: ref.key, name: ref.name, path: ref.path, pmId: 'local_pm', isDismissed: false, nextId: 3, ledger: [
        { id: 1, text: 'Acme coupon field', owner: null, status: 'open', note: '', createdAt: NOW - 3_600_000, updatedAt: NOW - 3_600_000 },
        { id: 2, text: 'Acme order emails', owner: null, status: 'done', note: '', createdAt: NOW - 3_600_000, updatedAt: NOW - 1_800_000 },
      ] }))
      served = await serve({ port: 0, env: w.env, ctx: { run: hostWith(), cwd: w.repo, now: () => NOW } })
      port = served.info.port
      token = served.info.token
    })
    afterEach(async () => {
      await served.close()
      w.done()
    })

    test('it lists the project, and the address open gives (its folder\'s key) shows its ledger as the board does', async () => {
      const auth = { Host: `127.0.0.1:${port}`, Authorization: `Bearer ${token}` }
      const ref = (await resolveProject(w.repo))!
      const projects = JSON.parse((await raw(port, '/api/projects', auth)).body) as { projects: { key: string; open: number }[] }
      assert.deepEqual(projects.projects.map(p => [p.key, p.open]), [[ref.key, 1]])
      const board = await raw(port, `/api/board?p=${encodeURIComponent(ref.key)}`, auth)
      assert.equal(board.status, 200)
      const json = JSON.parse(board.body) as { items: { text: string }[] }
      const { json: expected } = await boardOf(w.ctx('local_pm'), ref, false)
      assert.deepEqual(json.items.map(i => i.text), expected.items.map(i => i.text))
      assert.ok(json.items.some(i => i.text === 'Acme coupon field'))
      // Read only: the web board writes nothing into the core's folder.
      assert.equal(existsSync(paths(w.env).project(ref)), false)
    })

    test('a project whose data file cannot be read is named with what to do, and never swapped for another one (T-113)', async () => {
      // The server read the system's language when it started.
      setLang(lang)
      const auth = { Host: `127.0.0.1:${port}`, Authorization: `Bearer ${token}` }
      const ref = (await resolveProject(w.repo))!
      const file = paths(w.env).legacyProject(ref)
      writeFileSync(file, '')
      const other = projectRefOf(join(w.root, 'acme-blog'))
      writeFileSync(paths(w.env).legacyProject(other), JSON.stringify({ key: other.key, name: other.name, path: other.path, pmId: null, isDismissed: false, nextId: 1, ledger: [] }))
      const projects = JSON.parse((await raw(port, `/api/projects?p=${encodeURIComponent(ref.key)}`, auth)).body) as { projects: { key: string }[]; unreadable: { key: string; name: string }[] }
      assert.deepEqual(projects.projects.map(p => p.key), [other.key])
      assert.deepEqual(projects.unreadable, [{ key: ref.key, name: 'acme-shop' }])
      const board = await raw(port, `/api/board?p=${encodeURIComponent(ref.key)}`, auth)
      const said = JSON.parse(board.body) as { error: string; message: string }
      assert.deepEqual([board.status, said.error], [500, 'unreadable'])
      assert.ok(said.message.includes(file), said.message)
      assert.match(said.message, lang === 'en' ? /What to do:/ : /可以這樣做：/)
      // Without a key asked for, it goes by the name its file has, which the board answers to as well.
      const [named] = (JSON.parse((await raw(port, '/api/projects', auth)).body) as { unreadable: { key: string }[] }).unreadable
      assert.equal(named!.key, ref.file)
      assert.equal((JSON.parse((await raw(port, `/api/board?p=${named!.key}`, auth)).body) as { error: string }).error, 'unreadable')
      assert.equal(readFileSync(file, 'utf8'), '')
    })

    test('the empty states say what to do next in plain words, in both languages', async () => {
      const app = (await raw(port, '/app.js', { Host: `127.0.0.1:${port}` })).body
      const empties = [...app.matchAll(/(noPm|noProject|noSessions|readonly): (\[[^\]]*\]|'[^']*')/g)].map(m => m[2]!)
      assert.equal(empties.length, 8)
      for (const text of empties) {
        assert.ok(!/claim|action|pm tool|pm 工具|AI 工具|AI tool/i.test(text), text)
        assert.ok(/Claude Code/.test(text), text)
      }
    })
  })
}

test('serve never listens on a port browsers refuse to open, which the system may pick for 0 (T-86)', async () => {
  // 6665 to 6669 are bad ports (Chrome and Edge: ERR_UNSAFE_PORT): asked for the first, it moves past them as past a port in use.
  const w = world('en')
  const served = await serve({ port: 6665, env: w.env, ctx: { run: hostWith(), cwd: w.repo } })
  try {
    assert.equal(isBadPort(served.info.port), false, `the board is served on ${served.info.port}, a port browsers refuse`)
    assert.ok(served.info.port >= 6670, String(served.info.port))
    assert.equal((served.server.address() as AddressInfo).port, served.info.port)
  } finally {
    await served.close()
    w.done()
  }
})

for (const lang of LANGS) {
  test(`Windows does not close server.json to other accounts: the board says so in one line, while that server runs (T-113, ${lang})`, { skip: process.platform === 'win32' ? false : 'only Windows closes it with a program (icacls)' }, async () => {
    const w = world(lang)
    const user = process.env.USERNAME
    // An account that is not there: icacls refuses it.
    process.env.USERNAME = 'acme-nobody'
    let served: Served | null = null
    try {
      const ref = projectRefOf(w.repo)
      const line = ct('board.serverNotClosed', { file: paths(w.env).server })
      const times = async () => (await boardOf(w.ctx(), ref, false)).text.split(line).length - 1
      served = await serve({ port: 0, env: w.env, ctx: { run: hostWith(), cwd: w.repo } })
      setLang(lang)
      assert.equal(await times(), 1)
      assert.ok(await runningServer(w.env))
      await served.close()
      assert.equal(await times(), 0)
      process.env.USERNAME = user
      served = await serve({ port: 0, env: w.env, ctx: { run: hostWith(), cwd: w.repo } })
      setLang(lang)
      assert.equal(await times(), 0)
    } finally {
      await served?.close()
      if (user === undefined) delete process.env.USERNAME
      else process.env.USERNAME = user
      w.done()
    }
  })
}
