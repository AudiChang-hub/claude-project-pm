/**
 * The plugin's own update (T-199): it asks first, takes only what the release says it is, and whatever goes wrong the
 * version in place stays or comes back. Nothing here reaches the network: the releases are made up.
 */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, watch, writeFileSync } from 'node:fs'
import fsp from 'node:fs/promises'
import { syncBuiltinESMExports } from 'node:module'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, mock, test } from 'node:test'
import { deflateRawSync } from 'node:zlib'

import type { Fetch } from '../src/antigravity/update'
import { ASSET, updateTool } from '../src/antigravity/update'
import { isPlainName, readZip } from '../src/antigravity/zip'
import { renameOver } from '../src/store'
import type { World } from './helpers'
import { world } from './helpers'

const sha = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex')
const DIR = Buffer.from('PK\x01\x02', 'latin1')

/** A zip as scripts/antigravity.mjs writes one; `mode`: the Unix mode an entry claims. */
function zipOf(files: [name: string, text: string, mode?: number][]): Buffer {
  const parts: Buffer[] = []
  const list: Buffer[] = []
  let at = 0
  for (const [name, text, mode = 0] of files) {
    const bytes = Buffer.from(text)
    const packed = deflateRawSync(bytes)
    const label = Buffer.from(name)
    const common = Buffer.alloc(26)
    common.writeUInt16LE(20, 0)
    common.writeUInt16LE(8, 4)
    common.writeUInt32LE(packed.length, 14)
    common.writeUInt32LE(bytes.length, 18)
    common.writeUInt16LE(label.length, 22)
    parts.push(Buffer.from('PK\x03\x04', 'latin1'), common, label, packed)
    const tail = Buffer.alloc(14)
    tail.writeUInt32LE((mode << 16) >>> 0, 6)
    tail.writeUInt32LE(at, 10)
    list.push(DIR, Buffer.from([20, 0]), common, tail, label)
    at += 30 + label.length + packed.length
  }
  const listed = Buffer.concat(list)
  const end = Buffer.alloc(22)
  end.write('PK\x05\x06', 0, 'latin1')
  end.writeUInt16LE(files.length, 8)
  end.writeUInt16LE(files.length, 10)
  end.writeUInt32LE(listed.length, 12)
  end.writeUInt32LE(at, 16)

  return Buffer.concat([...parts, listed, end])
}

type Files = Record<string, string>
const filesOf = (version: string, more: Files = {}): Files => ({ 'plugin.json': JSON.stringify({ name: 'project-pm', version }), 'server.cjs': `// ${version}\n`, 'skills/project-pm/SKILL.md': `# ${version}\n`, ...more })
const withList = (version: string, files: Files): Files => ({ ...files, 'files.json': JSON.stringify({ version, files: Object.fromEntries(Object.entries(files).map(([name, text]) => [name, sha(text)])) }) })

const treeOf = (dir: string): Files => Object.fromEntries((readdirSync(dir, { recursive: true }) as string[]).filter(name => statSync(join(dir, name)).isFile()).map(name => [name.replaceAll('\\', '/'), readFileSync(join(dir, name), 'utf8')]).sort())

describe('the plugin\'s update', () => {
  let w: World
  let plugins: string
  let root: string
  let asked: string[]
  /** What GitHub answers: the latest version, its zip, and its SHA256SUMS (made from the zip unless given). */
  let latest: string
  let zip: Buffer
  let sums: string | null
  let isOffline: boolean
  const get: Fetch = async url => {
    asked.push(url)
    if (isOffline) throw new Error('no network')
    if (url.startsWith('https://api.github.com/')) return new Response(JSON.stringify({ tag_name: `v${latest}` }))
    if (url.endsWith('/SHA256SUMS')) return new Response(sums ?? `${'0'.repeat(64)}  project-pm-windows-x64.exe\n${sha(zip)}  ${ASSET}\n`)
    if (url.endsWith(`/v${latest}/${ASSET}`)) return new Response(new Uint8Array(zip))

    return new Response('', { status: 404 })
  }
  const release = (version: string, files = withList(version, filesOf(version))) => {
    latest = version
    zip = zipOf(Object.entries(files))
  }
  const put = (files: Files, dir = root) => {
    for (const [name, text] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, name)), { recursive: true })
      writeFileSync(join(dir, name), text)
    }
  }
  const update = (input: Record<string, unknown>, rename?: typeof renameOver) => updateTool({ root, fetch: get, rename })(w.ctx('antigravity-client:1'), input)
  /** The folder is the old version still, and nothing was left beside it. */
  const isUntouched = (more: Files = {}) => {
    assert.deepEqual(treeOf(root), Object.fromEntries(Object.entries({ ...withList('1.14.0', filesOf('1.14.0', { 'old.txt': 'old' })), ...more }).sort()))
    assert.deepEqual(readdirSync(plugins), ['project-pm'])
  }
  beforeEach(() => {
    w = world('en')
    plugins = join(w.root, 'plugins')
    root = join(plugins, 'project-pm')
    asked = []
    sums = null
    isOffline = false
    put(withList('1.14.0', filesOf('1.14.0', { 'old.txt': 'old' })))
    release('1.15.0')
  })
  afterEach(() => w.done())

  test('it asks first; once a day; "not now" is remembered; a check never installs by itself', async () => {
    const first = await update({ action: 'check' })
    assert.match(first.text, /v1\.15\.0 \(now v1\.14\.0\)/)
    isUntouched()
    asked = []
    assert.match((await update({ action: 'check' })).text, /No update/)
    assert.deepEqual(asked, [])
    assert.match((await update({ action: 'check', asked: true })).text, /v1\.15\.0/)
    await update({ action: 'later', version: '1.15.0' })
    w.advance(86_400_000)
    assert.match((await update({ action: 'check' })).text, /No update/)
    release('1.16.0')
    w.advance(86_400_000)
    assert.match((await update({ action: 'check' })).text, /v1\.16\.0/)
    isUntouched()
  })

  test('what taking the PM role says of a new version: once a day, never installed, and nothing when it cannot be known (T-203)', async () => {
    const tool = updateTool({ root, fetch: get })
    const news = () => tool.news(w.ctx('antigravity-client:1'))
    isOffline = true
    assert.equal(await news(), '')
    isOffline = false
    assert.match(await news(), /v1\.15\.0 \(now v1\.14\.0\)/)
    assert.equal(asked.filter(url => url.includes('/download/')).length, 0)
    isUntouched()
    asked = []
    assert.equal(await news(), '')
    assert.deepEqual(asked, [])
  })

  test('taking the role: a version put off is not told again; a major one is asked about; with automatic updates it only asks for the check (T-203)', async () => {
    const tool = updateTool({ root, fetch: get })
    const news = () => tool.news(w.ctx('antigravity-client:1'))
    await update({ action: 'later', version: '1.15.0' })
    assert.equal(await news(), '')
    await update({ action: 'auto_on' })
    writeFileSync(join(w.env.PROJECT_PM_HOME!, 'antigravity-plugin.json'), JSON.stringify({ autoUpdate: true }))
    assert.match(await news(), /plugin_update \(action: "check"\)/)
    isUntouched()
    assert.match((await update({ action: 'check' })).text, /from v1\.14\.0 to v1\.15\.0/)
    release('2.0.0')
    writeFileSync(join(w.env.PROJECT_PM_HOME!, 'antigravity-plugin.json'), JSON.stringify({ autoUpdate: true }))
    assert.match(await news(), /major new version, v2\.0\.0/)
    assert.equal(JSON.parse(readFileSync(join(root, 'files.json'), 'utf8')).version, '1.15.0')
  })

  test('after a yes: the new version is in place whole, what it no longer has is gone, and only our own files were written', async () => {
    const home = treeOf(w.home)
    const out = await update({ action: 'install', version: '1.15.0' })
    assert.equal(out.isError, false, out.text)
    assert.deepEqual(treeOf(root), Object.fromEntries(Object.entries(withList('1.15.0', filesOf('1.15.0'))).sort()))
    assert.deepEqual(readdirSync(plugins), ['project-pm'])
    assert.deepEqual(treeOf(w.home), home)
    assert.match((await update({ action: 'install', version: '1.15.0' })).text, /latest version, v1\.15\.0/)
  })

  test('a skill an older version did not have, in a folder of its own, is put in place (T-230)', async () => {
    release('1.15.0', withList('1.15.0', filesOf('1.15.0', { 'skills/pm/SKILL.md': '# pm\n' })))
    assert.match((await update({ action: 'install', version: '1.15.0' })).text, /1\.15\.0/)
    assert.equal(readFileSync(join(root, 'skills/pm/SKILL.md'), 'utf8'), '# pm\n')
    // The installer and the next update go by this list: the skill is in it, so it is taken away with the rest.
    assert.ok(Object.hasOwn((JSON.parse(readFileSync(join(root, 'files.json'), 'utf8')) as { files: Files }).files, 'skills/pm/SKILL.md'))
  })

  test('only after "from now on" does a check update by itself, and never to a major version', async () => {
    await update({ action: 'auto_on' })
    release('2.0.0')
    assert.match((await update({ action: 'check' })).text, /major new version/)
    isUntouched()
    release('1.15.0')
    assert.match((await update({ action: 'check', asked: true })).text, /updated from v1\.14\.0 to v1\.15\.0/)
    release('1.16.0')
    await update({ action: 'auto_off' })
    assert.match((await update({ action: 'check', asked: true })).text, /Nothing was updated yet/)
    assert.deepEqual(Object.keys(JSON.parse(readFileSync(join(w.env.PROJECT_PM_HOME!, 'antigravity-plugin.json'), 'utf8')) as object).sort(), ['autoUpdate', 'checkedOn'])
  })

  test('another version than the person agreed to, an older one, no network: nothing changes', async () => {
    assert.equal((await update({ action: 'install', version: '1.14.5' })).isError, true)
    for (const input of [{ action: 'install' }, { action: 'install', version: '../1.15.0' }, { action: 'delete', version: '1.15.0' }, {}]) assert.equal((await update(input)).isError, true, JSON.stringify(input))
    isOffline = true
    assert.match((await update({ action: 'install', version: '1.15.0' })).text, /cannot be reached/)
    isOffline = false
    release('1.13.0')
    assert.match((await update({ action: 'install', version: '1.13.0' })).text, /latest version, v1\.14\.0/)
    isUntouched()
  })

  test('a download that is not what was released is thrown away', async () => {
    const good = withList('1.15.0', filesOf('1.15.0'))
    const tries: [string, () => void][] = [
      ['another checksum', () => (sums = `${sha('x')}  ${ASSET}\n`)],
      ['no checksum', () => (sums = `${sha(zip)}  other-${ASSET}\n`)],
      ['two checksums', () => (sums = `${sha(zip)}  ${ASSET}\n${sha('x')}  ${ASSET}\n`)],
      ['a file not listed', () => release('1.15.0', { ...good, 'more.txt': 'x' })],
      ['a file changed', () => release('1.15.0', { ...good, 'server.cjs': 'x' })],
      ['a file missing', () => release('1.15.0', Object.fromEntries(Object.entries(good).filter(([name]) => name !== 'server.cjs')))],
      ['another version inside', () => release('1.15.0', withList('1.14.9', filesOf('1.14.9')))],
      ['another plugin', () => release('1.15.0', withList('1.15.0', { ...filesOf('1.15.0'), 'plugin.json': '{"name":"other"}' }))],
      ['not a zip', () => (zip = Buffer.from('nothing'))],
    ]
    for (const name of ['../out.txt', '..\\out.txt', '/out.txt', 'C:/out.txt', 'a/../../out.txt', '//host/share/x', 'NUL', 'skills/aux.md', 'a.', 'a/./b'])
      tries.push([name, () => (zip = zipOf([...Object.entries(good), [name, 'x']]))])
    tries.push(['a link', () => (zip = zipOf([...Object.entries(good), ['link', '../..', 0o120777]]))], ['one name twice', () => (zip = zipOf([...Object.entries(good), ['SERVER.cjs', 'x']]))])
    for (const [what, make] of tries) {
      sums = null
      release('1.15.0')
      make()
      const out = await update({ action: 'install', version: '1.15.0' })
      assert.equal(out.isError, true, `${what}: ${out.text}`)
      isUntouched()
    }
    assert.ok(!existsSync(join(plugins, 'out.txt')) && !existsSync(join(w.root, 'out.txt')))
  })

  test('files no version shipped move along; one of ours that was changed, or one in the new version\'s way, stops it', async () => {
    put({ 'mine/notes.txt': 'kept' })
    assert.equal((await update({ action: 'install', version: '1.15.0' })).isError, false)
    assert.equal(readFileSync(join(root, 'mine', 'notes.txt'), 'utf8'), 'kept')
    release('1.16.0', withList('1.16.0', filesOf('1.16.0', { 'mine/notes.txt': 'theirs' })))
    const clash = await update({ action: 'install', version: '1.16.0' })
    assert.match(clash.text, /mine\/notes\.txt/)
    release('1.17.0')
    put({ 'skills/project-pm/SKILL.md': 'my own words' })
    assert.match((await update({ action: 'install', version: '1.17.0' })).text, /skills\/project-pm\/SKILL\.md/)
    assert.equal(readFileSync(join(root, 'skills/project-pm/SKILL.md'), 'utf8'), 'my own words')
    assert.equal(readFileSync(join(root, 'mine', 'notes.txt'), 'utf8'), 'kept')
  })

  test('a folder that is a link, holds one, or has no list of files is left alone', async t => {
    const real = join(w.root, 'checkout')
    put(withList('1.14.0', filesOf('1.14.0')), real)
    const before = treeOf(real)
    const link = join(plugins, 'linked')
    symlinkSync(real, link, 'junction')
    const run = (at: string) => updateTool({ root: at, fetch: get })(w.ctx('antigravity-client:1'), { action: 'install', version: '1.15.0' })
    assert.match((await run(link)).text, /is a link/)
    symlinkSync(real, join(root, 'inner'), 'junction')
    assert.match((await run(root)).text, /is a link/)
    assert.deepEqual(treeOf(real), before)
    const bare = join(plugins, 'bare')
    put({ 'plugin.json': '{}' }, bare)
    assert.match((await run(bare)).text, /no sound list/)
    assert.deepEqual(treeOf(bare), { 'plugin.json': '{}' })
    t.diagnostic(process.platform)
  })

  test('whichever rename fails, the old version is back', async () => {
    for (const code of ['EIO', 'EPERM']) {
      // The folder's own two renames, then (EPERM: a folder Windows holds) each file's.
      for (let failing = 1; failing <= (code === 'EIO' ? 2 : 5); failing++) {
        let n = 0
        const rename: typeof renameOver = async (from, to) => {
          n++
          if (n === failing || (code === 'EPERM' && n === 1)) throw Object.assign(new Error(`${code} at ${n}`), { code })
          await renameOver(from, to)
        }
        // Only the first refused is no failure: the files are changed one by one then (the next test).
        if (code === 'EPERM' && failing === 1) continue
        const out = await update({ action: 'install', version: '1.15.0' }, rename)
        assert.equal(out.isError, true, `${code} ${failing}: ${out.text}`)
        isUntouched()
      }
    }
  })

  test('the replacing of every file fails once, each in turn, and the old version is back', async () => {
    const names = Object.keys(withList('1.15.0', filesOf('1.15.0')))
    for (const code of ['EIO', 'EPERM']) {
      for (const name of names) {
        let refused = 0
        const out = await update({ action: 'install', version: '1.15.0' }, async (from, to) => {
          if (to === join(root, name) && !refused++) throw Object.assign(new Error(`${code} at ${name}`), { code })
          await renameOver(from, to)
        })
        assert.ok(refused > 0, `${name} was never replaced`)
        assert.equal(out.isError, true, `${code} ${name}: ${out.text}`)
        isUntouched()
      }
    }
  })

  test('read-only files are updated too', async () => {
    for (const name of Object.keys(treeOf(root))) chmodSync(join(root, name), 0o444)
    const out = await update({ action: 'install', version: '1.15.0' })
    assert.equal(out.isError, false, out.text)
    assert.deepEqual(treeOf(root), Object.fromEntries(Object.entries(withList('1.15.0', filesOf('1.15.0'))).sort()))
    assert.deepEqual(readdirSync(plugins), ['project-pm'])
  })

  /** As on another system than Windows, which has no installer. */
  const on = async <T>(platform: NodeJS.Platform, act: () => Promise<T>): Promise<T> => {
    const real = Object.getOwnPropertyDescriptor(process, 'platform')!
    Object.defineProperty(process, 'platform', { ...real, value: platform })
    try {
      return await act()
    } finally {
      Object.defineProperty(process, 'platform', real)
    }
  }
  /** An update that was killed with plugin.json replaced, and what it took from is gone. */
  const leaveBroken = () => {
    const work = join(plugins, '.project-pm-update-abc123')
    const hashes = (version: string) => Object.fromEntries(Object.entries(withList(version, filesOf(version))).map(([name, text]) => [name, sha(text)]))
    put({ 'plugin.json': filesOf('1.15.0')['plugin.json']! })
    put({ 'plan.json': JSON.stringify({ from: hashes('1.14.0'), to: hashes('1.15.0') }), 'owner.json': '{"pid":0}' }, work)
  }

  test('half of each version: said as it is, not as files the person changed', async () => {
    leaveBroken()
    const out = await on('win32', () => update({ action: 'install', version: '1.15.0' }))
    assert.equal(out.isError, true)
    assert.match(out.text, /neither .*complete.*installer/i)
    assert.doesNotMatch(out.text, /were changed|whole at/)
  })

  test('where there is no installer, none is spoken of', async () => {
    const fail: typeof renameOver = async () => {
      throw Object.assign(new Error('EIO'), { code: 'EIO' })
    }
    await on('linux', async () => {
      const said = [(await update({ action: 'install', version: '1.15.0' }, async (from, to) => (to.endsWith('server.cjs') ? fail(from, to) : renameOver(from, to)))).text]
      let n = 0
      said.push((await update({ action: 'install', version: '1.15.0' }, async (from, to) => (++n > 1 ? fail(from, to) : renameOver(from, to)))).text)
      rmSync(plugins, { recursive: true })
      put(withList('1.14.0', filesOf('1.14.0')))
      leaveBroken()
      said.push((await update({ action: 'install', version: '1.15.0' })).text)
      rmSync(plugins, { recursive: true })
      put({ 'plugin.json': '{}' })
      said.push((await update({ action: 'install', version: '1.15.0' })).text)
      for (const text of said) {
        assert.doesNotMatch(text, /installer/i)
        assert.match(text, /project-pm-antigravity\.zip/)
      }
    })
  })

  test('a half done update that a held file stops: it is not said that the old version works (T-202)', async () => {
    leaveBroken()
    const work = join(plugins, '.project-pm-update-abc123')
    put(withList('1.14.0', filesOf('1.14.0')), join(work, 'old'))
    put(withList('1.15.0', filesOf('1.15.0')), join(work, 'new'))
    const real = fsp.readFile
    mock.method(fsp, 'readFile', (async (path: string, ...rest: unknown[]) => {
      if (String(path) === join(root, 'server.cjs')) throw Object.assign(new Error('EBUSY'), { code: 'EBUSY' })

      return (real as (...all: unknown[]) => Promise<unknown>)(path, ...rest)
    }) as typeof fsp.readFile)
    syncBuiltinESMExports()
    try {
      const out = await on('win32', () => update({ action: 'install', version: '1.15.0' }))
      assert.equal(out.isError, true)
      assert.doesNotMatch(out.text, /still works/)
      assert.match(out.text, /mix of the old and the new.*installer/)
    } finally {
      mock.restoreAll()
      syncBuiltinESMExports()
    }
  })

  test('half of each version is said when the role is taken and at a check, not only to stderr (T-202)', async () => {
    const tool = updateTool({ root, fetch: get })
    leaveBroken()
    for (let n = 0; n < 2; n++) assert.match(await tool.news(w.ctx('antigravity-client:1')), /neither .*complete/)
    const out = await update({ action: 'check' })
    assert.equal(out.isError, true)
    assert.match(out.text, /neither .*complete/)
  })

  /** As `leaveBroken`, with both copies there but for `lost`, and a plan that says nothing. */
  const leaveTorn = (text: string, lost: string[] = []) => {
    const work = join(plugins, '.project-pm-update-abc123')
    put(withList('1.14.0', filesOf('1.14.0', { 'old.txt': 'old' })), join(work, 'old'))
    put(withList('1.15.0', filesOf('1.15.0', { 'skills/pm/SKILL.md': '# pm\n' })), join(work, 'new'))
    put({ 'plan.json': text, 'owner.json': '{"pid":0}' }, work)
    for (const name of ['plugin.json', 'skills/pm/SKILL.md']) {
      put({ [name]: readFileSync(join(work, 'new', name), 'utf8') })
      rmSync(join(work, 'new', name))
    }
    for (const name of lost) rmSync(join(work, name))
  }
  const again = () => {
    rmSync(plugins, { recursive: true })
    put(withList('1.14.0', filesOf('1.14.0', { 'old.txt': 'old' })))
  }

  test('half of each version and a damaged plan: a check, taking the role and an install all say so, in both languages (T-202)', async () => {
    const zh = world('zh-TW')
    try {
      for (const text of ['', '{bad', '{}']) {
        for (const version of ['1.14.0', '1.15.0']) {
          again()
          release(version)
          leaveTorn(text, ['old/plugin.json', 'new/server.cjs'])
          const before = treeOf(plugins)
          for (const [one, wanted] of [[w, /neither the old version nor the new one is complete.*installer/], [zh, /舊版和新版都湊不完整.*安裝程式/]] as const) {
            const tool = updateTool({ root, fetch: get })
            const ctx = () => one.ctx('antigravity-client:1')
            await on('win32', async () => {
              const said = [await tool.news(ctx())]
              for (const input of [{ action: 'check' }, { action: 'check', asked: true }, { action: 'install', version }]) {
                const out = await tool(ctx(), input)
                assert.equal(out.isError, true, `${text} ${version} ${input.action}: ${out.text}`)
                said.push(out.text)
              }
              for (const line of said) {
                assert.match(line, wanted, `${text} ${version}`)
                assert.doesNotMatch(line, /latest version|were changed|最新版 v|被改過/)
              }
            })
          }
          assert.deepEqual(treeOf(plugins), before)
        }
      }
    } finally {
      zh.done()
    }
  })

  test('a damaged plan with one version all there: it is back whole, and the update then goes on as ever (T-202)', async () => {
    for (const lost of [[], ['old/plugin.json'], ['new/server.cjs'], ['new/files.json']]) {
      again()
      release('1.15.0', withList('1.15.0', filesOf('1.15.0', { 'skills/pm/SKILL.md': '# pm\n' })))
      leaveTorn('', lost)
      const out = await update({ action: 'install', version: '1.15.0' })
      assert.equal(out.isError, false, `${lost.join()}: ${out.text}`)
      // Without the new version's list, what it put in place cannot be known to be ours: kept beside.
      const beside: Files = lost.includes('new/files.json') ? { 'plugin.json.yours': filesOf('1.15.0')['plugin.json']! } : {}
      assert.deepEqual(treeOf(root), Object.fromEntries(Object.entries({ ...withList('1.15.0', filesOf('1.15.0', { 'skills/pm/SKILL.md': '# pm\n' })), ...beside }).sort()), lost.join())
      assert.deepEqual(readdirSync(plugins), ['project-pm'], lost.join())
    }
  })

  test('a whole version and a damaged plan beside it: nothing of it is said (T-202)', async () => {
    for (const text of ['', '{bad', '{}']) {
      again()
      const work = join(plugins, '.project-pm-update-abc123')
      put({ 'plan.json': text, 'owner.json': '{"pid":0}', 'new/server.cjs': '// 1.15', 'old/server.cjs': '// 1.14.0\n' }, work)
      release('1.14.0')
      const out = await update({ action: 'check', asked: true })
      assert.equal(out.isError, false, out.text)
      assert.match(out.text, /latest version, v1\.14\.0/)
      isUntouched()
    }
  })

  test('with automatic updates, a yes to a version that is no longer the latest leaves nothing noted (T-208)', async () => {
    const tool = updateTool({ root, fetch: get })
    await update({ action: 'auto_on' })
    release('1.14.0')
    await update({ action: 'check' })
    release('1.16.0')
    assert.equal(await tool.news(w.ctx('antigravity-client:1')), '', 'looked up today')
    assert.match((await update({ action: 'install', version: '1.15.0' })).text, /latest is now v1\.16\.0/)
    assert.match(await tool.news(w.ctx('antigravity-client:1')), /plugin_update \(action: "check"\)/)
  })

  test('with automatic updates, looked up today with nothing new, and then an install that did not happen: told again (T-208)', async () => {
    let isNoFile = false
    const tool = updateTool({ root, fetch: async (url, init) => (isNoFile && url.endsWith(ASSET) ? new Response('', { status: 503 }) : get(url, init)) })
    const ctx = () => w.ctx('antigravity-client:1')
    await update({ action: 'auto_on' })
    for (const fail of ['the file', 'the network']) {
      w.advance(86_400_000)
      release('1.14.0')
      await tool(ctx(), { action: 'check' })
      release('1.15.0')
      assert.equal(await tool.news(ctx()), '', 'looked up today')
      isNoFile = fail === 'the file'
      isOffline = !isNoFile
      assert.equal((await tool(ctx(), { action: 'install', version: '1.15.0' })).isError, true, fail)
      isNoFile = isOffline = false
      assert.match(await tool.news(ctx()), /plugin_update \(action: "check"\)/, fail)
      isUntouched()
    }
  })

  test('installed, and only the note of it cannot be written: that is no failed update', async () => {
    await update({ action: 'auto_on' })
    const choice = join(w.env.PROJECT_PM_HOME!, 'antigravity-plugin.json')
    let isBlocked = false
    const out = await update({ action: 'check' }, async (from, to) => {
      if (!isBlocked) {
        isBlocked = true
        rmSync(choice)
        mkdirSync(choice)
      }
      await renameOver(from, to)
    })
    assert.equal(out.isError, false, out.text)
    assert.match(out.text, /from v1\.14\.0 to v1\.15\.0/)
  })

  test('"from now on" after today\'s look, and the install did not happen: the next role is told again (T-208)', async () => {
    const tool = updateTool({ root, fetch: async (url, init) => (url.endsWith(ASSET) ? new Response('', { status: 503 }) : get(url, init)) })
    const ctx = () => w.ctx('antigravity-client:1')
    // It failed first, and "from now on" came after.
    await update({ action: 'check' })
    assert.equal((await tool(ctx(), { action: 'install', version: '1.15.0' })).isError, true)
    await update({ action: 'auto_on' })
    assert.match(await tool.news(ctx()), /plugin_update \(action: "check"\)/)
    // A newer one came out between the question and the install.
    await update({ action: 'auto_off' })
    w.advance(86_400_000)
    await update({ action: 'check' })
    await update({ action: 'auto_on' })
    release('1.16.0')
    assert.match((await update({ action: 'install', version: '1.15.0' })).text, /latest is now v1\.16\.0/)
    assert.match(await tool.news(ctx()), /plugin_update \(action: "check"\)/)
  })

  test('a failed update is told in plain words, with the technical cause last, in both languages', async () => {
    const fail = async () => {
      throw Object.assign(new Error('EIO: a cause'), { code: 'EIO' })
    }
    const first = await on('win32', () => update({ action: 'install', version: '1.15.0' }, async (from, to) => (to.endsWith('server.cjs') ? fail() : renameOver(from, to))))
    assert.match(first.text, /^Not updated\. .*still works.*installer.*\(Cause: EIO: a cause\)$/)
    const zh = world('zh-TW')
    try {
      const out = await on('win32', () => updateTool({ root, fetch: get, rename: async (from, to) => (to.endsWith('server.cjs') ? fail() : renameOver(from, to)) })(zh.ctx('antigravity-client:1'), { action: 'install', version: '1.15.0' }))
      assert.match(out.text, /^更新沒有成功.*舊版.*安裝程式.*（原因：EIO: a cause）$/)
    } finally {
      zh.done()
    }
  })

  test('with automatic updates, one that failed is not today\'s look: it is looked up and told again (T-208)', async () => {
    const broken: Fetch = async (url, init) => (url.endsWith(ASSET) ? new Response('', { status: 503 }) : get(url, init))
    const tool = updateTool({ root, fetch: broken })
    const ctx = () => w.ctx('antigravity-client:1')
    for (const earlier of [false, true]) {
      // `earlier`: looked up today already, then "from now on" and the install it asks for.
      if (earlier) {
        await update({ action: 'auto_off' })
        w.advance(86_400_000)
        await update({ action: 'check' })
      }
      await update({ action: 'auto_on' })
      const out = await tool(ctx(), earlier ? { action: 'install', version: '1.15.0' } : { action: 'check' })
      assert.equal(out.isError, true, out.text)
      assert.match(await tool.news(ctx()), /plugin_update \(action: "check"\)/, String(earlier))
      assert.equal((await tool(ctx(), { action: 'check' })).isError, true, String(earlier))
      isUntouched()
    }
    assert.match((await update({ action: 'check' })).text, /from v1\.14\.0 to v1\.15\.0/)
    asked = []
    assert.match((await update({ action: 'check' })).text, /No update/)
    assert.deepEqual(asked, [])
  })

  test('the old folder cannot even go back: it is kept whole, and where is said', async () => {
    let n = 0
    const out = await update({ action: 'install', version: '1.15.0' }, async (from, to) => {
      if (++n > 1) throw Object.assign(new Error('EIO'), { code: 'EIO' })
      await renameOver(from, to)
    })
    assert.equal(out.isError, true)
    const [left] = readdirSync(plugins)
    assert.ok(out.text.includes(join(plugins, left!, 'old')), out.text)
    assert.deepEqual(treeOf(join(plugins, left!, 'old')), Object.fromEntries(Object.entries(withList('1.14.0', filesOf('1.14.0', { 'old.txt': 'old' }))).sort()))
  })

  test('a program that watches a folder inside it does not stop the update (Windows holds the folder then)', async () => {
    put({ 'mine/notes.txt': 'kept' })
    const watcher = watch(join(root, 'skills'), () => {})
    try {
      const out = await update({ action: 'install', version: '1.15.0' })
      assert.equal(out.isError, false, out.text)
    } finally {
      watcher.close()
    }
    assert.deepEqual(treeOf(root), Object.fromEntries(Object.entries({ ...withList('1.15.0', filesOf('1.15.0')), 'mine/notes.txt': 'kept' }).sort()))
    assert.deepEqual(readdirSync(plugins), ['project-pm'])
  })
})

test('names: only plain ones stay in a folder on every system', () => {
  for (const name of ['server.cjs', 'skills/project-pm/SKILL.md', 'LICENSE', '_a-b.c']) assert.ok(isPlainName(name), name)
  for (const name of ['', '.', '..', '.hidden', 'a//b', 'a/', '/a', 'a\\b', 'a:b', 'a b', 'com1.txt', 'x/NUL', 'a.', 'é', 'a\0'])  assert.ok(!isPlainName(name), name)
  assert.throws(() => readZip(Buffer.alloc(0)))
})
