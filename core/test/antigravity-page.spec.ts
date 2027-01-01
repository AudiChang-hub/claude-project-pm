/**
 * The board inside an app (T-199), drawn by a real browser in a stand-in for the app: the same page as the web board,
 * with its data over the app's messages, the app's theme, the work before the galaxy where it is one column, and a word
 * when the connection is lost. Skipped where there is no Edge or Chrome, as the web board's own browser tests are.
 */
import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { after, before, describe, test } from 'node:test'

import { projectKey } from '../../hooks/sessions'
import { setLang } from '../../hooks/messages'
import { antigravityApp } from '../src/antigravity/apps'
import { McpSession } from '../src/mcp'
import type { AppHost } from './app-host'
import { appHost } from './app-host'
import type { Browser } from './browser'
import { browserPath, openBrowser } from './browser'
import type { World } from './helpers'
import { git, hostWith, world } from './helpers'

const exe = browserPath()
const IN = `document.querySelector('iframe').contentDocument`
const DRAWN = `${IN}?.getElementById('board')?.hidden === false`

describe('the board inside an app', { skip: exe ? false : 'no Edge or Chrome here' }, () => {
  let w: World
  let browser: Browser
  let host: AppHost
  before(async () => {
    w = world('zh-TW')
    const session = new McpSession({ cwd: w.home, env: { ...w.env, PROJECT_PM_LANG: 'zh-TW' }, run: hostWith(), app: 'antigravity' }, antigravityApp())
    await session.handle({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { clientInfo: { name: 'antigravity-client' } } })
    setLang('zh-TW')
    for (const args of [{ action: 'add', text: 'Add the Acme coupon field' }, { action: 'add', text: '<img src=x onerror=alert(1)>' }]) await session.handle({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'ledger', arguments: { ...args, project: w.repo } } })
    host = await appHost(session, { isOpen: true })
    browser = await openBrowser(exe!)
  })
  after(async () => {
    await browser?.close()
    await host?.close()
    w?.done()
  })

  for (const [width, scheme] of [[400, 'dark'], [600, 'light'], [900, 'dark'], [1440, 'light']] as const)
    test(`${width} px, ${scheme}: the app's theme, nothing wider than the panel, text no smaller than the web board's, and the work in its place`, { timeout: 120_000 }, async () => {
      const seen = await browser.evaluate<Record<string, unknown>>(
        host.url({ theme: scheme }), DRAWN,
        `(() => { const d = ${IN}, win = d.defaultView
          const follows = (a, b) => !!(d.querySelector(a).compareDocumentPosition(d.querySelector(b)) & 4)
          const sizes = [...d.querySelectorAll('#board *')].filter(n => n.getClientRects().length && !n.closest('svg') && [...n.childNodes].some(c => c.nodeType === 3 && c.nodeValue.trim())).map(n => parseFloat(win.getComputedStyle(n).fontSize))
          return { theme: d.documentElement.dataset.theme, wide: d.documentElement.scrollWidth - win.innerWidth, smallest: Math.min(...sizes), zoom: win.getComputedStyle(d.getElementById('board')).zoom,
            isWorkFirst: follows('#attention', '#galaxy') && follows('#items', '#galaxy') && follows('#galaxy', '#sessions'), isGalaxyDrawn: !!d.querySelector('#galaxy svg'),
            themeButton: win.getComputedStyle(d.getElementById('theme')).display, readonly: d.querySelector('.readonly').textContent, items: d.querySelectorAll('.item').length, injected: d.querySelectorAll('#items img').length } })()`,
        { width, scheme: scheme === 'dark' ? 'light' : 'dark' },
      )
      const { smallest, readonly, wide, ...rest } = seen as { smallest: number; readonly: string; wide: number }
      assert.deepEqual(rest, { theme: scheme, zoom: '1', isWorkFirst: width < 1040, isGalaxyDrawn: true, themeButton: 'none', items: 2, injected: 0 })
      assert.ok(wide <= 0, `${wide} px too wide`)
      assert.ok(smallest >= 12, `${smallest} px`)
      assert.ok(!readonly.includes('Claude') && readonly.includes('對話'), readonly)
    })

  test('a narrow pane with two projects: the whole header inside it, the button on one line, no sideways scroll (T-229)', { timeout: 120_000 }, async () => {
    const other = join(w.root, 'Anti測試用專案 (1)')
    mkdirSync(other)
    git(other, 'init')
    const session = new McpSession({ cwd: w.home, env: { ...w.env, PROJECT_PM_LANG: 'zh-TW' }, run: hostWith(), app: 'antigravity' }, antigravityApp())
    await session.handle({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'ledger', arguments: { action: 'add', text: 'Add the Acme coupon field', project: other } } })
    for (const width of [420, 385, 365, 340, 280]) {
      const seen = await browser.evaluate<{ over: number; wide: number; height: number; listed: number }>(
        host.url({ width, project: projectKey(other) }), DRAWN,
        `(() => { const d = ${IN}, client = d.documentElement.clientWidth, shown = [...d.querySelectorAll('.top *')].filter(n => n.getClientRects().length && !n.closest('.visually-hidden') && n.tagName !== 'OPTION')
          return { over: Math.max(...shown.map(n => n.getBoundingClientRect().right)) - client, wide: d.documentElement.scrollWidth - client, height: d.getElementById('motion').getBoundingClientRect().height, listed: d.querySelectorAll('#project option').length } })()`,
      )
      assert.ok(seen.over <= 0 && seen.wide <= 0 && seen.height < 44 && seen.listed === 2, `${width} px: ${JSON.stringify(seen)}`)
    }
  })

  test('a pane about 320 px wide: the outlines of the three figures are inside their card; wider, they are as large as ever (T-202)', { timeout: 120_000 }, async () => {
    for (const [width, size] of [[300, 88], [320, 88], [328, 88], [335, 88], [336, 112], [375, 112]] as const) {
      const seen = await browser.evaluate<{ size: number; left: number; right: number; wide: number }>(
        host.url({ width }), DRAWN,
        `(() => { const d = ${IN}, cells = [...d.querySelectorAll('.metric')].map(n => n.getBoundingClientRect()), card = d.querySelector('.hero__deck').getBoundingClientRect()
          return { size: cells[0].width, left: cells[0].left - card.left, right: card.right - cells.at(-1).right, wide: d.documentElement.scrollWidth - d.documentElement.clientWidth } })()`,
      )
      assert.ok(seen.size === size && seen.left >= 1 && seen.right >= 1 && seen.wide <= 0, `${width} px: ${JSON.stringify(seen)}`)
    }
  })

  test('the theme follows the app while it is open, and the project the chat names is the one shown', { timeout: 120_000 }, async () => {
    const theme = await browser.evaluate<string>(host.url({ theme: 'dark', project: projectKey(w.repo) }), DRAWN, `(async () => { tell({ method: 'ui/notifications/host-context-changed', params: { theme: 'light' } }); await new Promise(r => setTimeout(r, 300)); return ${IN}.documentElement.dataset.theme })()`)
    assert.equal(theme, 'light')
    assert.ok(host.asked().at(-1)!.includes(JSON.stringify(projectKey(w.repo))))
  })

  for (const scheme of ['dark', 'light'] as const)
    test(`385 px, ${scheme}: a pm call with no board yet shows that in place of the first project, until one is named (T-250)`, { timeout: 120_000 }, async () => {
      // The app hands over the tool's answer as soon as the page says it is ready, or after the page has drawn.
      for (const ready of [`window.heard?.includes('ui/notifications/initialized')`, DRAWN]) {
        const seen = await browser.evaluate<{ said: string; isHidden: boolean; isPicker: boolean; wide: number; isBack: boolean }>(
          host.url({ width: 385, theme: scheme }), ready,
          `(async () => { const say = key => tell({ method: 'ui/notifications/tool-result', params: { content: [], _meta: { 'project-pm/project': key } } })
            const until = async test => { for (let i = 0; i < 150 && !test(); i++) await new Promise(r => setTimeout(r, 100)); return !!test() }
            say('')
            await until(() => ${IN}?.getElementById('state')?.textContent.includes('看板'))
            // Past the next round of questions: nothing brings the other project back.
            await new Promise(r => setTimeout(r, 6000))
            const d = ${IN}, shown = n => n.getClientRects().length > 0
            const first = { said: shown(d.getElementById('state')) ? d.getElementById('state').textContent : '', isHidden: !shown(d.getElementById('board')), isPicker: shown(d.getElementById('project')), wide: d.documentElement.scrollWidth - d.documentElement.clientWidth }
            say(${JSON.stringify(projectKey(w.repo))})
            return { ...first, isBack: await until(() => !d.getElementById('board').hidden && d.getElementById('state').hidden) } })()`,
        )
        assert.deepEqual(seen, { said: '這個專案還沒有看板回答左邊的問題後，就會出現在這裡。', isHidden: true, isPicker: false, wide: 0, isBack: true }, ready)
      }
    })

  test('folded away it asks for nothing; opened again it asks at once', { timeout: 120_000 }, async () => {
    const counts = await browser.evaluate<number[]>(
      host.url(), DRAWN,
      `(async () => { const calls = () => heard.filter(m => m === 'tools/call').length, wait = ms => new Promise(r => setTimeout(r, ms)), f = document.querySelector('iframe')
        f.style.display = 'none'; await wait(300); const from = calls(); await wait(11000); const away = calls() - from
        f.style.display = 'block'; await wait(1800); return [away, calls() - from] })()`,
    )
    assert.equal(counts[0], 0)
    assert.ok(counts[1]! >= 1, String(counts))
  })

  test('reduced motion is respected', { timeout: 120_000 }, async () => {
    const motion = await browser.evaluate<string>(host.url(), DRAWN, `${IN}.documentElement.dataset.motion`, { reducedMotion: true })
    assert.equal(motion, 'off')
  })

  test('a server that stopped: the board stays, said to be as it was, and carries on by itself; with no board yet, what to do', { timeout: 120_000 }, async () => {
    const lost = `${IN}.querySelector('.lost')`
    const poll = `const until = async test => { for (let i = 0; i < 400 && !test(); i++) await new Promise(r => setTimeout(r, 100)); return test() }`
    setTimeout(() => host.setDown(true), 3_000)
    const stopped = browser.evaluate<{ text: string; isKept: boolean; isBack: boolean }>(host.url(), DRAWN, `(async () => { ${poll}
      await until(() => ${lost} && !${lost}.hidden); const text = ${lost}.textContent, isKept = !${IN}.getElementById('board').hidden
      return { text, isKept, isBack: await until(() => ${lost}.hidden) } })()`)
    setTimeout(() => host.setDown(false), 30_000)
    const said = await stopped
    assert.match(said.text, /連線中斷/)
    assert.deepEqual([said.isKept, said.isBack], [true, true])
    host.setDown(true)
    try {
      const { down, isZh } = await browser.evaluate<{ down: string; isZh: boolean }>(host.url(), `${IN}?.querySelector('#state.is-error')`, `({ down: ${IN}.getElementById('state').textContent, isZh: /^zh/i.test(navigator.language) })`)
      // Nothing has told the page the board's language yet, so it speaks the computer's own: GitHub's are English.
      assert.match(down, isZh ? /Project PM 沒有回應/ : /Project PM does not answer/)
      assert.doesNotMatch(down, /git pm|Claude/)
    } finally {
      host.setDown(false)
    }
  })
})
