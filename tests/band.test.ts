// The PM's band as a small creature with two lines of words, and the large one it opens to (T-179). Its picture is
// organism.ts's own, still grown from the project's key and what is going on. Made-up Acme data only.
import { expect, test } from 'claude-code/testing'

import { bandLines, bodyRows, clipCells } from '../hooks/bandwords'
import { clockTime, conditionOf } from '../hooks/condition'
import type { CosmosInput, CosmosItem, CosmosSession } from '../hooks/galaxy'
import { setLang, t } from '../hooks/messages'
import { EVOLVE_S, PULSE_S, SMALL, growthOf, organismBand } from '../hooks/organism'
import type { ProgressStep } from '../hooks/progress'
import type { Meter } from '../types'
import { DAY, HOUR, KEY, NOW, acmeState, item, pretend } from './acme'

const LANGS = ['zh-TW', 'en'] as const
type Status = CosmosSession['status']
const chat = (i: number, status: Status): CosmosSession => ({ ref: `s${i}`, name: `Acme chat ${i}`, status, isHandoff: false, background: 0, said: '', next: '', time: '', codes: [] })
const work = (i: number, step: ProgressStep, percent = 25): CosmosItem => ({ uid: `acme:${i}`, code: `T-${i}`, title: `Acme item ${i}`, kind: 'inProgress' as CosmosItem['kind'], owner: `s${i}`, ownerName: '', said: '', progress: { percent, step } })
const scene = (sessions: CosmosSession[], agents: CosmosInput['agents'] = [], items: CosmosItem[] = []): CosmosInput => ({ sessions, agents, items, done: 6, ratio: 0.46 })
const releases = (n: number) => Array.from({ length: n }, (_, i) => ({ tag: `v0.${i + 1}.0`, at: NOW - (n - i) * DAY }))
const grown = (n = 8) => growthOf([item(1, 'Acme', null, { status: 'done', closedAt: NOW - DAY })], releases(n), ['a1'], [], NOW)
const small = (input: CosmosInput, key = 'acme-storefront', more: object = {}, growth = grown()) => organismBand(input, growth, key, 'Acme Storefront', 0, { view: 'small', ...more })
const organs = (source: string) => [...source.matchAll(/data-form="(?!spores)(\w+)"/g)].map(m => m[1]!)
const meterAt = (more: Partial<Meter>): Meter => ({ ...(acmeState().meter as Meter), ...more })
const held = meterAt({ battery: { percent: 42, isPluggedIn: false }, isSaving: true, isHeld: true })

// ── The small creature ──

test('small, it is a third as tall and has no words; its look is still its genome\'s, its stage\'s and what goes on (T-179)', () => {
  const now = scene([chat(1, 'running'), chat(2, 'asking')])
  const one = small(now).leaf
  expect([one.width, one.height]).toEqual([SMALL.width, SMALL.height])
  expect(one.height * 2.5).toBeLessThan(216)
  expect(one.source).not.toContain('<text')
  expect(organs(one.source).sort()).toEqual(['distress', 'running'])
  // Another project, another stage and another state are each another picture.
  const keys = ['acme-storefront', 'acme-warehouse', 'acme-payroll', 'acme-returns', 'acme-mobile']
  expect(new Set(keys.map(key => small(now, key).leaf.source)).size).toBe(keys.length)
  expect(small(now, KEY, {}, grown(1)).leaf.source).not.toBe(small(now, KEY).leaf.source)
  expect(small(scene([chat(1, 'running'), chat(2, 'running')])).leaf.source).not.toBe(one.source)
  // And the same again is the same.
  expect(small(now).leaf.source).toBe(one.source)
})

for (const view of ['small', 'big'] as const)
  test(`organs that do not fit are counted, never drawn over each other, those that need the person kept (T-179, ${view})`, () => {
    for (const key of ['acme-storefront', 'acme-warehouse', 'acme-payroll', 'acme-returns', 'acme-mobile', 'acme-a', 'acme-b'])
      for (const count of [0, 1, 3, 6, 10, 20, 40]) {
        const sessions = Array.from({ length: count }, (_, i) => chat(i, i === count - 1 ? 'asking' : i % 3 ? 'done' : 'running'))
        const band = organismBand(scene(sessions), grown(), key, 'Acme', 330, { view })
        const { source, alt } = band.leaf
        const shown = organs(source)
        expect(`${key} ${count}: ${shown.length + band.hidden}`).toBe(`${key} ${count}: ${count}`)
        expect(source.includes(`>+${band.hidden}</text>`)).toBe(band.hidden > 0)
        if (count) expect(shown).toContain('distress')
        // Each one is named to who hears it, drawn or not.
        for (const one of sessions) expect(alt).toContain(one.name)
        // Apart from each other, and inside the picture.
        const at = [...source.matchAll(/translate\((-?[\d.]+) (-?[\d.]+)\)" data-form="(?!spores)/g)].map(m => [Number(m[1]), Number(m[2])] as const)
        const [w, h] = view === 'small' ? [SMALL.width * SMALL.zoom, SMALL.height * SMALL.zoom] : [330, 216]
        at.forEach(([x, y], i) => {
          expect(x > 0 && x < w && y > 0 && y < h).toBe(true)
          for (const [x2, y2] of at.slice(i + 1)) expect(Math.hypot(x - x2, y - y2)).toBeGreaterThan(10)
        })
      }
    // Few of them all fit.
    expect(organismBand(scene([chat(1, 'running'), chat(2, 'asking'), chat(3, 'done')]), grown(), 'acme-storefront', 'Acme', 330, { view }).hidden).toBe(0)
  })

for (const view of ['small', 'big'] as const)
  test(`its evolution, a finished item, its sleep and less motion are drawn as before (T-179, ${view})`, () => {
    const now = scene([chat(1, 'running')])
    const draw = (more: object) => organismBand(now, grown(), 'acme-storefront', 'Acme', 330, { view, ...more }).leaf
    expect(draw({ evolve: { from: 1, age: 0.4 } }).source).toContain('og-evolve')
    expect(draw({ evolve: { from: 1, age: EVOLVE_S } }).source).not.toContain('og-evolve"')
    expect(draw({ pulse: { codes: ['T-07'], age: 0.4 } }).source).toContain('class="og-pulse"')
    expect(draw({ pulse: { codes: ['T-07'], age: PULSE_S } }).source).not.toContain('class="og-pulse"')
    const asleep = draw({ condition: conditionOf(held, NOW) })
    for (const part of ['og-asleep', 'data-part="asleep"', 'data-part="dim"']) expect(asleep.source).toContain(part)
    expect(asleep.alt).toContain(t('body.sleep'))
    expect(draw({}).source).not.toContain('data-part="asleep"')
    for (const one of [asleep, draw({})]) expect(one.source).toContain('prefers-reduced-motion')
    // What the words beside it say is not in the picture again.
    for (const part of ['data-part="progress"', 'body-figures', 'og-ecg-clip']) expect(draw({ condition: conditionOf(held, NOW) }).source).not.toContain(part)
  })

test('large, its organs have their words again (T-179)', () => {
  setLang('zh-TW')
  const big = organismBand(scene([chat(1, 'running'), chat(2, 'asking')]), grown(), 'acme-storefront', 'Acme', 330, { view: 'big' })
  expect(big.leaf.source).toContain(`>${t('organism.word.asking')}</text>`)
  expect(big.overlaps).toEqual([])
})

// ── The two lines ──

for (const lang of LANGS)
  test(`the two lines: how much goes on, and the one thing to look at (T-179, ${lang})`, () => {
    setLang(lang)
    const items = [work(1, 'started'), work(2, 'waitingQa'), work(3, 'asking'), work(4, 'unassigned', 0)]
    const lines = (asks: { key: string; title: string }[], more: Partial<Meter> = {}, of = items) => {
      const meter = meterAt(more)
      const said = bandLines(of, asks, conditionOf(meter, NOW), meter, NOW)

      return [said.lead.map(one => one.text).join(''), said.title + said.what.text]
    }
    const ask = { key: 'ask:s3', title: 'Acme?' }
    const free = items.filter(one => one.progress!.step !== 'asking')
    expect(lines([ask])).toEqual([t('band.doing', { n: 1 }) + t('band.joiner') + t('band.waiting', { n: 1 }), `Acme item 3${t('band.of', { what: t('work.step.asking') })}`])
    expect(lines([], {}, free)).toEqual([t('band.doing', { n: 1 }), t('band.nothing')])
    expect(lines([], {}, [])).toEqual([t('band.idle'), t('band.nothing')])
    // One that asks without an item, then the quota and the processor, then the rest that needs a look.
    const limit = (percent: number) => ({ limits: [{ kind: 'five_hour' as const, percent, resetsAt: NOW + HOUR }] })
    expect(lines([ask], limit(95), free)[1]).toBe('Acme?')
    expect(lines([{ key: 'new-version', title: 'Acme new' }], limit(95), free)[1]).toBe(t('band.foodLow', { percent: 5 }))
    expect(lines([], limit(100), free)[1]).toBe(t('band.foodOutUntil', { time: clockTime(NOW + HOUR) }))
    expect(lines([], { cpu: 71 }, free)[1]).toBe(t('band.hot', { percent: 71 }))
    expect(lines([{ key: 'new-version', title: 'Acme new' }], {}, free)[1]).toBe('Acme new')
    expect(lines([], {}, [work(1, 'started'), work(2, 'qaFailed')])[1]).toBe(`Acme item 2${t('band.of', { what: t('work.step.qaFailed') })}`)
    // Asleep: that no new work is started, until when, and that something waits all the same.
    expect(lines([{ key: 'power:held', title: '' }], held, free)).toEqual([t('band.asleep'), t('band.asleepUntil', { percent: 42 })])
    expect(lines([ask, { key: 'power:held', title: '' }], held)[0]).toBe(t('band.asleep') + t('band.joiner') + t('band.waiting', { n: 1 }))
  })

test('only what someone is at work on counts as in progress (T-179)', () => {
  setLang('zh-TW')
  const lead = (...steps: ProgressStep[]) => bandLines(steps.map((step, i) => work(i, step)), [], null, meterAt({}), NOW).lead.map(one => one.text).join('')
  expect(lead('started', 'committed', 'waitingQa')).toBe('2 件正在做')
  for (const step of ['unassigned', 'assigned', 'waitingQa', 'qaPassed', 'qaSkipped', 'waitingCi', 'ciPassed', 'closed', 'qaFailed', 'ciFailed', 'stopped', 'limit', 'asking'] as const)
    expect(`${step}: ${lead(step)}`).toBe(`${step}: 現在沒有工作在做`)
})

test('in English the creature does not say "in progress", which the board counts otherwise (T-183)', () => {
  setLang('en')
  const lead = (items: ReturnType<typeof work>[]) => bandLines(items, [], null, meterAt({}), NOW).lead.map(one => one.text).join('')
  expect([lead([work(1, 'started'), work(2, 'asking')]), lead([work(1, 'started'), work(2, 'started'), work(3, 'waitingQa')]), lead([])]).toEqual(['1 being worked on', '2 being worked on', 'Nothing being worked on'])
})

for (const lang of LANGS)
  test(`a low battery is the second line when nothing waits, with power saving off too (T-179, ${lang})`, () => {
    setLang(lang)
    const second = (battery: Meter['battery'], more: Partial<Meter> = {}, asks: { key: string; title: string }[] = []) => {
      const meter = meterAt({ battery, isSaving: false, isHeld: false, ...more })
      const said = bandLines([work(1, 'started')], asks, conditionOf(meter, NOW), meter, NOW)

      return said.title + said.what.text
    }
    const low = t('band.batteryLow', { percent: 42 })
    expect(low).toContain('42%')
    expect(second({ percent: 42, isPluggedIn: false })).toBe(low)
    expect(second({ percent: 42, isPluggedIn: false }, { isSaving: true })).toBe(low)
    // As the opened band has it: not on its way up, and not from the threshold on.
    expect(second({ percent: 42, isPluggedIn: true })).toBe(t('band.nothing'))
    expect(second({ percent: 50, isPluggedIn: false })).toBe(t('band.nothing'))
    // One that asks comes first; a look that is too old says nothing of now.
    expect(second({ percent: 42, isPluggedIn: false }, {}, [{ key: 'ask:s3', title: 'Acme?' }])).toBe('Acme?')
    expect(second({ percent: 42, isPluggedIn: false }, { lookedAt: NOW - DAY })).toBe(t('band.nothing'))
  })

for (const lang of LANGS)
  test(`opened, it says how it has grown and how it is, in words (T-179, ${lang})`, () => {
    setLang(lang)
    const meter = meterAt({ limits: [{ kind: 'five_hour', percent: 90, resetsAt: NOW + HOUR }] })
    const rows = bodyRows(scene([chat(1, 'failed')]), grown(), 'acme-storefront', conditionOf(meter, NOW))
    expect(rows.map(one => one.key)).toEqual(['growth', 'mutation', 'mood', 'energy', 'food', 'heat', 'age'])
    for (const one of rows) expect(`${one.key} ${/[{}]|undefined|NaN/.test(one.name + one.text)}`).toBe(`${one.key} false`)
    expect(rows.find(one => one.key === 'growth')!.text).toContain(t('organism.stage.2'))
    expect(rows.find(one => one.key === 'mood')).toMatchObject({ color: 'error' })
    expect(rows.find(one => one.key === 'food')).toMatchObject({ color: 'warning' })
    // Nothing read of the computer: those rows are left out, not guessed.
    expect(bodyRows(scene([]), grown(), 'acme-storefront', null).map(one => one.key)).toEqual(['growth', 'mutation', 'mood', 'age'])
  })

// ── As it is drawn ──

for (const bodyColumns of [42, 90])
  test(`it opens and closes with one press, and says how much is done either way (T-179, ${bodyColumns} cells)`, async () => {
    setLang('zh-TW')
    const p = pretend()
    const closed = await p.band({ bodyColumns })
    expect(closed.words('band:head')).toContain('1 件正在做，1 件等你')
    expect(closed.words('band:head')).toContain('停用 v1 優惠券欄位：等你回覆')
    expect(closed.words('band:done')).toContain('46% 完成')
    expect(closed.has('band:about')).toBe(false)
    await closed.press('band:toggle')
    const open = await p.band({ bodyColumns })
    expect(open.has('band:about')).toBe(true)
    expect(open.words('band:head')).toContain('46% 完成')
    const width = (one: typeof open) => Number(one.all.find(each => each.type === 'Svg' && String(each.props?.source).includes('class="og'))?.props?.width)
    expect(width(open)).toBeGreaterThan(width(closed))
    // Never wider than the band.
    expect(width(open)).toBeLessThan(bodyColumns * 7.5)
    await open.press('band:toggle')
    expect((await p.band({ bodyColumns })).has('band:about')).toBe(false)
  })

test('the terminal keeps the words it had (T-179)', async () => {
  setLang('zh-TW')
  const band = await pretend({ ...acmeState(), meter: held }).band({ surface: 'terminal' })
  expect(band.words()).toContain(t('body.sleep'))
  expect([band.has('pm:body'), band.has('pm:sky'), band.has('band:toggle')]).toEqual([true, false, false])
})

test('the band and the board count the same things as waiting for the person (T-179)', async () => {
  setLang('zh-TW')
  const p = pretend({ ...acmeState(), newVersion: { latest: '1.12.0', current: '1.11.0' }, paneTab: 'usage' })
  expect((await p.pane()).words('tab:work')).toContain('2')
  expect((await p.band()).words('band:head')).toContain(t('band.waiting', { n: 2 }))
})

for (const lang of LANGS)
  test(`in a narrow band the second line wraps: a long title is cut, what of it is said whole (T-179, ${lang})`, async () => {
    setLang(lang)
    const state = acmeState()
    const { ledger } = (state.projects as Record<string, { ledger: { id: number; text: string }[] }>)[KEY]!
    ledger.find(one => one.id === 7)!.text = '會用很長很長的名稱來描述的一件工作 with a name that goes on and on and on'
    const band = await pretend(state).band({ bodyColumns: 42 })
    const said = band.words('band:what')
    expect(said).toMatch(/^會用很長很長.*…/)
    expect(said.endsWith(t('band.of', { what: t('work.step.asking') }))).toBe(true)
    // Nothing of it is on one line that may run out of the card.
    expect(JSON.stringify(band.find('band:lines'))).not.toContain('truncate')
  })

test('a title is cut by the room its characters take, a wide one being two cells (T-179)', () => {
  expect([clipCells('Acme', 4), clipCells('Acme shop', 6), clipCells('結帳稅額', 8), clipCells('結帳稅額', 7), clipCells('', 5)]).toEqual(['Acme', 'Acme…', '結帳稅額', '結帳稅…', ''])
})
