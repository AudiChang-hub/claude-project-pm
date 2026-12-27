/**
 * T-92, the PM's band as a creature you raise, as the desktop app draws it: the Svg leaf (hooks/organism.ts, as
 * renderBand() gives it) in the app's sandboxed frame, in a real headless Edge or Chrome (without one these tests are
 * skipped and say so). Acme data only (docs/demo/board.html's project).
 *
 * Every word is measured where the browser drew it (getBBox), in the host's own fonts and again with Verdana forced
 * (as wide as DejaVu Sans, the Linux fallback): each must stay inside the box the band laid it out in (ASC, DESC,
 * wideMost), off every other word and every organ, at 11 px or more, in a picture no taller than 220 px.
 */
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, test } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'

import type { CosmosInput, CosmosItem, CosmosSession } from '../../hooks/galaxy'
import { conditionOf } from '../../hooks/condition'
import { setLang } from '../../hooks/messages'
import { LIST_ROWS, bandHeight, growthOf, kardashevOf, organismBand, stageOf } from '../../hooks/organism'
import type { Growth, LaidBox, OrganismLeaf } from '../../hooks/organism'
import { bandWidth } from '../../hooks/sky'
import type { Meter } from '../../types'
import { browserPath, openBrowser } from './browser'

const DAY = 86_400_000
const NOW = Date.UTC(2026, 10, 30, 12)
const BORN = NOW - 240 * DAY

const session = (ref: string, status: CosmosSession['status']): CosmosSession => ({ ref, name: `Acme ${ref}`, status, isHandoff: false, background: 0, said: '', next: '', time: '', codes: [] })
const item = (code: string, kind: CosmosItem['kind'], owner: string | null): CosmosItem => ({ uid: `acme:${code}`, code, title: `Acme ${code}`, kind, owner, ownerName: owner ?? 'Nobody yet', said: '' })
/** board.html's Acme: five sessions, three agents (one done), five open items, six of eleven done. */
const acme = (): CosmosInput => ({
  sessions: [session('s1', 'asking'), session('s2', 'failed'), session('s3', 'open'), session('s4', 'unreleased'), session('s5', 'running')],
  agents: [
    { ref: 'a1', name: 'T-13 Add alt text to product images', state: 'running', said: '', time: '' },
    { ref: 'a2', name: 'T-14 Fix the typo in order emails', state: 'verify', said: '', time: '' },
    { ref: 'a3', name: 'T-15 Find pages without meta descriptions', state: 'done', said: '', time: '' },
  ],
  items: [item('T-06', 'normal', 's2'), item('T-07', 'normal', 's1'), item('T-11', 'qaAwaiting', 's4'), item('T-13', 'normal', 'agent:a1'), item('T-14', 'qaAwaiting', 'agent:a2')],
  done: 6,
  ratio: 6 / 11,
})
/** board.html's history (240 days, six done, v0.1.0 to v0.8.0), moved to experience X. */
function growthAt(X: number): Growth {
  const ledger = [
    ...[10, 35, 90, 150, 215, 236].map((d, i) => ({ id: i + 1, status: 'done', createdAt: BORN + (d - 3) * DAY, updatedAt: BORN + d * DAY, closedAt: BORN + d * DAY })),
    ...[6, 7, 11, 13, 14].map((id, i) => ({ id, status: 'open', createdAt: BORN + (225 + i) * DAY, updatedAt: BORN + (225 + i) * DAY })),
  ]
  ledger[0]!.createdAt = BORN
  const g = growthOf(ledger, [20, 50, 80, 110, 140, 170, 200, 230].map((d, i) => ({ tag: `v0.${i + 1}.0`, at: BORN + d * DAY })), ['a1', 'a2', 'a3'], [], NOW)

  return X < 0 ? g : { ...g, D: Math.max(0, Math.round(X - 65)), X, K: kardashevOf(X), stage: stageOf(X) }
}
/** The stages to draw: Acme now (X ≈ 71, an organism), each other life stage, each Kardashev type, a tier past III, and X 10⁶. */
const XS = [-1, 5, 30, 200, 600, 2000, 10_000, 1e6]

type Leaf = OrganismLeaf & { boxes: LaidBox[] }
/** The leaves as the desktop app frames them, in a box `slot` px wide, under one another. */
function page(leaves: Leaf[], slot: number): string {
  const frameDoc = (svg: string) =>
    `<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src 'none'; font-src 'none'; script-src 'none'; form-action 'none'"><style>:root{color-scheme:light dark}html,body{margin:0;height:100%;background:transparent;overflow:hidden}body>svg{display:block;width:100%;height:100%}</style>${svg}`

  return `<!doctype html><html><head><meta charset="utf-8"><style>body{margin:0}#slot{width:${slot}px;display:flex;flex-direction:column;align-items:center;row-gap:6px}</style></head><body><div id="slot"></div><script>
    const leaves = ${JSON.stringify(leaves.map(leaf => ({ doc: frameDoc(leaf.source), style: `display:block;max-width:100%;border:0;width:${leaf.width}px;height:${leaf.height}px`, alt: leaf.alt, boxes: leaf.boxes })))}
    window.boxes = leaves.map(leaf => leaf.boxes)
    let left = leaves.length
    for (const leaf of leaves) {
      const frame = document.createElement('iframe')
      frame.setAttribute('sandbox', 'allow-same-origin')
      frame.setAttribute('title', leaf.alt)
      frame.setAttribute('style', leaf.style)
      frame.onload = () => { left--; if (!left) window.framed = true }
      frame.setAttribute('srcdoc', leaf.doc)
      document.getElementById('slot').appendChild(frame)
    }
  </script></body></html>`
}

type Seen = { overflow: number; frames: { w: number; h: number; scale: number; smallest: number; faults: string[]; running: number; texts: number }[] }
/**
 * Each frame, measured twice: in the host's fonts, then with Verdana forced. Each word's drawn box (getBBox) against the
 * box it was laid out in (the one of its words whose box holds its centre), against every other word, and against each
 * organ and bud.
 */
const MEASURE = `(async () => {
  await document.fonts.ready
  const frames = [...document.querySelectorAll('#slot iframe')]
  const out = frames.map((frame, k) => {
    const r = frame.getBoundingClientRect()
    const doc = frame.contentDocument
    const svg = doc.querySelector('body > svg')
    const laid = window.boxes[k].filter(b => b[5])
    const faults = []
    let smallest = Infinity
    let count = 0
    for (const font of ['', 'Verdana']) {
      const texts = [...svg.querySelectorAll('text')].filter(t => t.textContent !== 'PM')
      if (font) texts.forEach(t => t.setAttribute('font-family', font))
      const drawn = texts.map(t => { const b = t.getBBox(); return { text: t.textContent, box: [b.x, b.y, b.x + b.width, b.y + b.height], px: t.getScreenCTM().a * parseFloat(t.getAttribute('font-size')) } })
      count = drawn.length
      for (const d of drawn) {
        smallest = Math.min(smallest, d.px)
        const cx = (d.box[0] + d.box[2]) / 2, cy = (d.box[1] + d.box[3]) / 2
        const own = laid.find(b => b[4] === d.text && b[0] <= cx && b[2] >= cx && b[1] <= cy && b[3] >= cy)
        if (!own) { faults.push((font || 'stack') + ': "' + d.text + '" has no laid-out box'); continue }
        const over = Math.max(own[0] - d.box[0], d.box[2] - own[2], own[1] - d.box[1], d.box[3] - own[3])
        if (over > 0.5) faults.push((font || 'stack') + ': "' + d.text + '" out of its box by ' + over.toFixed(2) + ' px')
        if (d.box[0] < 0 || d.box[1] < 0 || d.box[2] > r.width || d.box[3] > r.height) faults.push((font || 'stack') + ': "' + d.text + '" cut off')
      }
      const meet = (a, b, g) => Math.min(a[2], b[2]) - Math.max(a[0], b[0]) > -g && Math.min(a[3], b[3]) - Math.max(a[1], b[1]) > -g
      for (let i = 0; i < drawn.length; i++) for (let j = i + 1; j < drawn.length; j++) if (meet(drawn[i].box, drawn[j].box, 1)) faults.push((font || 'stack') + ': "' + drawn[i].text + '" on "' + drawn[j].text + '"')
      // An organ's or a bud's shapes: not its halo (a glow) nor its spreading distress rings (they fade as they spread).
      const marks = [...svg.querySelectorAll('[data-form] > :not(title):not(defs), [data-bud] > :not(title)')].filter(n => !/url\\(#og-halo/.test(n.getAttribute('fill') || '') && !n.classList.contains('og-ring')).map(n => { const b = n.getBoundingClientRect(); return [b.left, b.top, b.right, b.bottom] })
      for (const d of drawn) for (const m of marks) if (meet(d.box, m, 0)) { faults.push((font || 'stack') + ': "' + d.text + '" on an organ'); break }
    }
    return { w: r.width, h: r.height, scale: svg.getScreenCTM().a, smallest, faults: [...new Set(faults)], running: doc.getAnimations().filter(a => a.playState === 'running').length, texts: count }
  })
  return { overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth, frames: out }
})()`

/**
 * The same where the creature is moved up as a whole, to make room for its body's figures (T-160): getBBox gives a word's
 * place within the part that was moved, so that part's own shift is added.
 */
const BBOX = 'const b = t.getBBox();'
assert.ok(MEASURE.includes(BBOX))
const MEASURE_MOVED = MEASURE.replace(BBOX, 'const own = t.getBBox(), at = t.getCTM(), b = new DOMRect(own.x + at.e, own.y + at.f, own.width, own.height);')

/** The conversation column widths asked for, the band's room in each (its padding and [-]) and its cells at 8 px. */
const COLUMNS = [1000, 760, 600] as const
const bandBox = (column: number) => column - 56
const cellsOf = (box: number) => Math.floor(box / 8)

const withBrowser = async (t: { skip: (why: string) => void }, run: (b: Awaited<ReturnType<typeof openBrowser>>, dir: string) => Promise<void>) => {
  const exe = browserPath()
  if (!exe) return t.skip('no Edge or Chrome here: set PROJECT_PM_BROWSER to run it')
  const dir = mkdtempSync(join(tmpdir(), 'pm-organism-'))
  const browser = await openBrowser(exe)
  try {
    await run(browser, dir)
  } finally {
    await browser.close()
    rmSync(dir, { recursive: true, force: true })
  }
}

describe('the creature in the PM\'s band as the desktop app draws it (T-92)', () => {
  for (const lang of ['en', 'zh-TW'] as const)
    test(`at columns 1000, 760 and 600 px, light and dark, every stage to X 10⁶: within 220 px, words 11 px and more, each in its laid-out box and off every other and every organ, in the host's fonts and in Verdana (${lang})`, async t => {
      setLang(lang)
      const bands = COLUMNS.map(column => ({
        column,
        leaves: XS.map(X => {
          const band = organismBand(acme(), growthAt(X), 'acme-storefront', 'Acme Storefront', bandWidth(cellsOf(bandBox(column))))
          return { ...band.leaf, boxes: band.boxes }
        }),
      }))
      setLang('en')
      await withBrowser(t, async (browser, dir) => {
        const faults: string[] = []
        for (const { column, leaves } of bands) {
          const file = join(dir, `organism-${column}.html`)
          writeFileSync(file, page(leaves, bandBox(column)))
          for (const scheme of ['light', 'dark'] as const) {
            const seen = await browser.evaluate<Seen>(pathToFileURL(file).href, 'window.framed === true', MEASURE, { width: column, scheme })
            if (seen.overflow) faults.push(`${column} ${scheme}: the page scrolls ${seen.overflow} px`)
            seen.frames.forEach((f, i) => {
              const where = `${lang} column ${column} ${scheme} X ${XS[i]}`
              t.diagnostic(`${where}: ${f.w}×${f.h}, ${f.texts} words, smallest ${f.smallest.toFixed(1)} px, ${f.running} motions`)
              if (f.scale !== 1) faults.push(`${where}: scaled ${f.scale}`)
              if (f.h > 220) faults.push(`${where}: ${f.h} px tall`)
              if (f.w > bandBox(column)) faults.push(`${where}: ${f.w} px in ${bandBox(column)}`)
              if (f.smallest < 11) faults.push(`${where}: a word at ${f.smallest.toFixed(1)} px`)
              if (!f.running) faults.push(`${where}: nothing moves`)
              for (const fault of f.faults) faults.push(`${where}: ${fault}`)
            })
          }
        }
        assert.deepEqual(faults, [])
      })
    })

  for (const lang of ['en', 'zh-TW'] as const)
    test(`with the open items' progress, at columns 1000, 760, 600 and 375 px: no taller than its list allows, every word of 11 px and more in its laid-out box, off every other and every organ and ring (T-116, ${lang})`, async t => {
      setLang(lang)
      const steps = [[50, 'ciFailed'], [25, 'asking'], [70, 'waitingQa'], [25, 'started'], [70, 'waitingQa']] as const
      const input = acme()
      input.items = input.items.map((one, i) => ({ ...one, title: i % 2 ? '訂單匯出要包含稅額欄位和幣別' : 'Checkout total ignores the coupon', progress: { percent: steps[i]![0], step: steps[i]![1] } }))
      input.items.push({ ...item('T-16', 'unassigned', null), progress: { percent: 0, step: 'unassigned' } })
      const bands = [1000, 760, 600, 375].map(column => ({
        column,
        leaves: ['acme-storefront', 'nimbus-notes-web', 'orbit-ledger-34'].map(key => {
          const band = organismBand(input, growthAt(-1), key, 'Acme Storefront', bandWidth(cellsOf(bandBox(column))))
          return { ...band.leaf, boxes: band.boxes }
        }),
      }))
      setLang('en')
      await withBrowser(t, async (browser, dir) => {
        const faults: string[] = []
        for (const { column, leaves } of bands) {
          const file = join(dir, `progress-${column}.html`)
          writeFileSync(file, page(leaves, Math.max(bandBox(column), leaves[0]!.width)))
          const seen = await browser.evaluate<Seen>(pathToFileURL(file).href, 'window.framed === true', MEASURE, { width: Math.max(column, leaves[0]!.width) })
          seen.frames.forEach((f, i) => {
            const where = `${lang} column ${column} picture ${i + 1}`
            if (f.scale !== 1) faults.push(`${where}: scaled ${f.scale}`)
            if (f.h > bandHeight(LIST_ROWS)) faults.push(`${where}: ${f.h} px tall`)
            if (f.smallest < 11) faults.push(`${where}: a word at ${f.smallest.toFixed(1)} px`)
            for (const fault of f.faults) faults.push(`${where}: ${fault}`)
          })
        }
        assert.deepEqual(faults, [])
      })
    })

  // One browser and twelve pictures for both languages: this runs on every push.
  test('with the body\'s figures under it, well, asleep, and short of food and hot, wide and at its narrowest: no taller than its list allows, every word of 11 px and more in its laid-out box, off every other and every organ, in both languages (T-160)', async t => {
    const well: Meter = { limits: [{ kind: 'five_hour', percent: 38, resetsAt: NOW + 9_000_000 }], limitsAt: NOW, battery: { percent: 86, isPluggedIn: true }, lookedAt: NOW, cpu: 12, isSaving: true, isHeld: false, passedAt: null, rows: [], why: null, isReading: false }
    const states: [string, Meter][] = [
      ['well', well],
      ['asleep', { ...well, battery: { percent: 42, isPluggedIn: false }, isHeld: true }],
      ['short of food and hot', { ...well, limits: [{ ...well.limits[0]!, percent: 88 }], cpu: 71 }],
    ]
    const steps = [[50, 'ciFailed'], [50, 'asking'], [70, 'waitingQa'], [25, 'started'], [70, 'waitingQa']] as const
    const input = acme()
    input.items = input.items.map((one, i) => ({ ...one, progress: { percent: steps[i]![0], step: steps[i]![1] } }))
    const pictures = [1000, 375].flatMap(column =>
      (['en', 'zh-TW'] as const).flatMap(lang =>
        states.map(([state, meter]) => {
          setLang(lang)
          const band = organismBand(input, growthAt(-1), 'acme-storefront', 'Acme Storefront', bandWidth(cellsOf(bandBox(column))), { condition: conditionOf(meter, NOW) })

          return { where: `${lang} column ${column} ${state}`, leaf: { ...band.leaf, boxes: band.boxes } }
        }),
      ),
    )
    setLang('en')
    for (const { where, leaf } of pictures) assert.equal(leaf.source.match(/data-cell=/g)?.length, 3, `${where}: not all three figures`)
    await withBrowser(t, async (browser, dir) => {
      const file = join(dir, 'body.html')
      writeFileSync(file, page(pictures.map(one => one.leaf), 1000))
      const seen = await browser.evaluate<Seen>(pathToFileURL(file).href, 'window.framed === true', MEASURE_MOVED, { width: 1000 })
      const faults = seen.frames.flatMap((f, i) => [
        ...(f.scale !== 1 ? [`scaled ${f.scale}`] : []),
        ...(f.h > bandHeight(LIST_ROWS) ? [`${f.h} px tall`] : []),
        ...(f.smallest < 11 ? [`a word at ${f.smallest.toFixed(1)} px`] : []),
        ...f.faults,
      ].map(fault => `${pictures[i]!.where}: ${fault}`))
      assert.equal(seen.frames.length, pictures.length)
      assert.deepEqual(faults, [])
    })
  })

  test('with reduce motion nothing in the band moves, the evolution moment and a finished item\'s pulse included (T-92)', async t => {
    setLang('en')
    const leaves = [organismBand(acme(), growthAt(-1), 'acme-storefront', 'Acme Storefront', 849, { evolve: { from: 1, age: 0.3 }, pulse: { codes: ['T-15'], age: 0.2 } }), organismBand(acme(), growthAt(1e6), 'acme-storefront', 'Acme Storefront', 489)].map(b => ({ ...b.leaf, boxes: b.boxes }))
    await withBrowser(t, async (browser, dir) => {
      const file = join(dir, 'still.html')
      writeFileSync(file, page(leaves, 1000))
      const moving = await browser.evaluate<Seen>(pathToFileURL(file).href, 'window.framed === true', MEASURE, { width: 1000 })
      assert.ok(moving.frames.every(f => f.running > 10), `motions: ${moving.frames.map(f => f.running).join(', ')}`)
      const still = await browser.evaluate<Seen>(pathToFileURL(file).href, 'window.framed === true', MEASURE, { width: 1000, reducedMotion: true })
      assert.deepEqual(
        still.frames.map(f => f.running),
        [0, 0],
      )
    })
  })
})

// T-92 QA: each whole K is where 1 + X/216 triples (X_next = 3·X + 432: 432, 1,728 (×4), 5,616 (×3.25)), not three times
// the X before it. The docs and the module's own comment say so, in English and in Chinese.
test('how-it-works and hooks/organism.ts say how far each whole K is: X_next = 3·X + 432 (T-92 QA)', () => {
  const read = (path: string) => readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8')
  for (const path of ['../../docs/how-it-works.md', '../../docs/how-it-works.zh-TW.md', '../../hooks/organism.ts']) {
    const text = read(path)
    assert.ok(text.includes('3·X + 432'), `${path} does not give X_next = 3·X + 432`)
    assert.doesNotMatch(text, /three times the X|前一級的三倍/, path)
  }
})
