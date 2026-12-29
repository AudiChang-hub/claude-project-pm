// The band on the two days of the New Year (T-210): which days they are, what the year saw done, the hat and the
// fireworks that never lie over anything, and the switch. Every other day is as it was. Made-up Acme data only.
import { expect, test } from 'claude-code/testing'

import type { CosmosInput, CosmosSession } from '../hooks/galaxy'
import { setLang, t } from '../hooks/messages'
import { doneIn, newYearDay, newYearLine } from '../hooks/newyear'
import type { DoneItem, Local } from '../hooks/newyear'
import { setNewYear } from '../hooks/newyearswitch'
import { SPACE, growthOf, organismBand } from '../hooks/organism'
import type { OrganismOptions } from '../hooks/organism'
import type { LedgerItem, Meter, Notice, ProjectFile } from '../types'
import { DAY, HOUR, KEY, NOW, acmeState, every, item, pretend } from './acme'
import type { Drawn } from './acme'

const LANGS = ['zh-TW', 'en'] as const
/** The calendar of a place `hours` ahead of UTC, whatever this machine's is. */
const zone = (hours: number): Local => at => {
  const when = new Date(at + hours * HOUR)

  return { year: when.getUTCFullYear(), month: when.getUTCMonth() + 1, day: when.getUTCDate() }
}
const utc = zone(0)
const done = (closedAt: number | undefined, more: Partial<DoneItem> = {}): DoneItem => ({ status: 'done', createdAt: Date.UTC(2020, 0, 1), closedAt, ...more })

// ── The day and the count ──

test('it is New Year on December 31 and January 1 alone, to the minute (T-210)', () => {
  const at = (...when: [number, number, number, number, number]) => newYearDay(Date.UTC(...when), utc)
  expect(at(2026, 11, 30, 23, 59)).toBeNull()
  expect(at(2026, 11, 31, 0, 0)).toEqual({ day: 'eve', year: 2026 })
  expect(at(2026, 11, 31, 23, 59)).toEqual({ day: 'eve', year: 2026 })
  expect(at(2027, 0, 1, 0, 0)).toEqual({ day: 'first', year: 2027 })
  expect(at(2027, 0, 1, 23, 59)).toEqual({ day: 'first', year: 2027 })
  expect(at(2027, 0, 2, 0, 0)).toBeNull()
  expect(at(2026, 0, 31, 12, 0)).toBeNull()
  expect(at(2026, 11, 1, 12, 0)).toBeNull()
})

test('the computer\'s own calendar counts, on whichever side of the date line it is (T-210)', () => {
  const now = Date.UTC(2026, 11, 31, 10, 30)
  expect(newYearDay(now, zone(14))).toEqual({ day: 'first', year: 2027 })
  expect(newYearDay(now, zone(-11))).toBeNull()
  expect(newYearDay(now + 2 * HOUR, zone(-11))).toEqual({ day: 'eve', year: 2026 })
  // Without one given, it is this machine's.
  expect(newYearDay(new Date(2026, 11, 31, 0, 0).getTime())).toEqual({ day: 'eve', year: 2026 })
  expect(newYearDay(new Date(2027, 0, 1, 23, 59).getTime())).toEqual({ day: 'first', year: 2027 })
  expect(newYearDay(new Date(2027, 0, 2, 0, 0).getTime())).toBeNull()
})

test('an item counts in the year it was closed in on this computer, not in UTC (T-210)', () => {
  // 23:30 on December 31, 2026, ten hours behind UTC and eight ahead of it.
  const behind = done(Date.UTC(2027, 0, 1, 9, 30))
  expect([doneIn([behind], 2026, zone(-10)), doneIn([behind], 2027, zone(-10)), doneIn([behind], 2026, utc)]).toEqual([1, 0, 0])
  const ahead = done(Date.UTC(2025, 11, 31, 16, 30))
  expect([doneIn([ahead], 2026, zone(8)), doneIn([ahead], 2025, utc)]).toEqual([1, 1])
})

test('only what is done counts; without a close time, its last change does (T-210)', () => {
  const [last, now] = [Date.UTC(2025, 5, 1), Date.UTC(2026, 5, 1)]
  const ledger = [done(now), done(last), done(undefined, { updatedAt: now }), done(undefined, { updatedAt: last }), done(last, { updatedAt: now }), { ...done(now), status: 'open' }, { ...done(now), status: 'dropped' }]
  expect(doneIn(ledger, 2026, utc)).toBe(2)
  expect(doneIn(ledger, 2025, utc)).toBe(3)
})

test('the line says none, one or many as people do, in both languages (T-210)', () => {
  const many = (n: number) => Array.from({ length: n }, () => done(Date.UTC(2026, 5, 1)))
  const said = (day: 'eve' | 'first', n: number) => newYearLine({ day, year: day === 'eve' ? 2026 : 2027 }, many(n), utc)
  setLang('zh-TW')
  expect([said('eve', 0), said('eve', 1), said('eve', 183)]).toEqual(['', '今年最後一天，一起完成了 1 件工作', '今年最後一天，一起完成了 183 件工作'])
  expect([said('first', 0), said('first', 183)]).toEqual(['2027 新年快樂！', '2027 新年快樂！去年一起完成了 183 件工作'])
  setLang('en')
  expect([said('eve', 0), said('eve', 1), said('eve', 183)]).toEqual(['', 'Last day of the year: 1 work item done together', 'Last day of the year: 183 work items done together'])
  expect([said('first', 0), said('first', 1), said('first', 183)]).toEqual(['Happy New Year 2027!', 'Happy New Year 2027! We got 1 work item done together last year', 'Happy New Year 2027! We got 183 work items done together last year'])
})

// ── The picture ──

const STATUSES: CosmosSession['status'][] = ['running', 'asking', 'done', 'failed', 'open', 'unreleased', 'ci', 'waiting']
const crowd = (count: number, turn: number): CosmosInput => ({
  sessions: Array.from({ length: count }, (_, i) => ({ ref: `s${i}`, name: `Acme chat ${i}`, status: STATUSES[(i * 3 + turn) % STATUSES.length]!, isHandoff: false, background: 0, said: '', next: '', time: '', codes: [] })),
  agents: count > 4 ? [{ ref: 'a1', name: 'T-13 Acme agent', state: 'running', said: '', time: '' }] : [],
  items: [],
  done: 6,
  ratio: 0.46,
})
/** From a spore to a galaxy. */
const AGES = [[0, 0], [6, 2], [6, 8], [40, 20], [450, 30], [2000, 60], [6000, 80]] as const
const grown = ([items, releases]: readonly [number, number]) =>
  growthOf(Array.from({ length: items }, (_, i) => item(i, 'Acme', null, { status: 'done', closedAt: NOW - ((i % 90) + 1) * DAY })), Array.from({ length: releases }, (_, i) => ({ tag: `v0.${i}.0`, at: NOW - (releases - i) * 3 * DAY })), ['a1'], [], NOW)
const asleep = { cells: [], sleep: { text: t('body.sleep'), short: t('body.sleepShort') } } as unknown as OrganismOptions['condition']
const draw = (input: CosmosInput, growth: ReturnType<typeof grown>, key: string, o: OrganismOptions) => organismBand(input, growth, key, 'Acme', 330, { view: 'small', ...o })

type Dot = { x: number; y: number; r: number }
/** Where the hat's outline is, by its own transform. */
function hatDots(source: string): Dot[] {
  const at = /data-part="hat" transform="translate\((-?[\d.]+) (-?[\d.]+)\) rotate\((-?[\d.]+)\) scale\(([\d.]+)\)"/.exec(source)
  if (!at) return []
  const [x, y, turn, k] = at.slice(1).map(Number) as [number, number, number, number]
  const a = (turn * Math.PI) / 180
  const edge = [...Array.from({ length: 16 }, (_, i) => [-6.5 * (1 - i / 15), -i]), ...Array.from({ length: 16 }, (_, i) => [6.5 * (1 - i / 15), -i]), ...Array.from({ length: 14 }, (_, i) => [i - 6.5, 0]), [0, -5], [0, -9]] as [number, number][]
  const put = ([dx, dy]: [number, number], r: number): Dot => ({ x: x + (dx * Math.cos(a) - dy * Math.sin(a)) * k, y: y + (dx * Math.sin(a) + dy * Math.cos(a)) * k, r: r * k })

  return [...edge.map(one => put(one, 0)), put([0, -15.4], 2.3)]
}
/** Each firework's sparks. */
const sparks = (source: string): Dot[][] => [...source.matchAll(/<g data-part="firework".*?<\/g>/g)].map(m => [...m[0].matchAll(/cx="(-?[\d.]+)" cy="(-?[\d.]+)" r="([\d.]+)"/g)].map(c => ({ x: Number(c[1]), y: Number(c[2]), r: Number(c[3]) })))
/** Each organ's circle, without its faint glow. */
const circles = (source: string): Dot[] => [...source.matchAll(/translate\((-?[\d.]+) (-?[\d.]+)\)" data-form="(?!spores)(\w+)"/g)].map(m => ({ x: Number(m[1]), y: Number(m[2]), r: m[3] === 'distress' ? 27 : 15.3 }))

test('neither hat nor fireworks lie over a session, a word, the z\'s, the face or each other, however many there are (T-210)', { timeoutMs: 60_000 }, () => {
  setLang('en')
  const wrong: string[] = []
  let hats = 0
  let bursts = 0
  let all = 0
  for (const age of AGES) {
    const growth = grown(age)
    for (const [k, key] of ['acme-storefront', 'acme-warehouse', 'acme-payroll'].entries())
      for (const count of [0, 1, 3, 6, 10, 40])
        for (const condition of [null, asleep]) {
          const { leaf: { source }, boxes } = draw(crowd(count, k), growth, key, { newYear: 'first', condition })
          const what = `${age} ${key} ${count} ${condition ? 'asleep' : 'awake'}`
          const hat = hatDots(source)
          const fire = sparks(source)
          all++
          hats += hat.length ? 1 : 0
          bursts += fire.length
          const drawn = [...hat, ...fire.flat()]
          for (const one of drawn) if (one.x - one.r < 0 || one.y - one.r < 0 || one.x + one.r > 208 || one.y + one.r > 168) wrong.push(`${what}: outside`)
          for (const o of circles(source)) if (drawn.some(d => Math.hypot(d.x - o.x, d.y - o.y) < o.r + d.r)) wrong.push(`${what}: over a session`)
          for (const [x0, y0, x1, y1, words, isText] of boxes) if ((isText || /^zz/i.test(words)) && drawn.some(d => d.x + d.r > x0 && d.x - d.r < x1 && d.y + d.r > y0 && d.y - d.r < y1)) wrong.push(`${what}: over ${words}`)
          // The nucleus, in the middle, and its eyes, drawn on it as balls (open) of 3 px or so.
          if (drawn.some(d => Math.hypot(d.x - 104, d.y - 84) < 10 + d.r)) wrong.push(`${what}: over the nucleus`)
          const eyes = [.../<g data-part="body".*?<g data-part="organs">/.exec(source)![0].matchAll(/<circle cx="(-?[\d.]+)" cy="(-?[\d.]+)" r="([\d.]+)" fill="#eaf8ff"/g)].map(m => ({ x: 104 + Number(m[1]), y: 84 + Number(m[2]), r: Number(m[3]) }))
          // A hive-mind's eyes are in its sub-minds, each moved on its own: those are left to the picture.
          if (age[0] !== 40) for (const eye of eyes) if (drawn.some(d => Math.hypot(d.x - eye.x, d.y - eye.y) < eye.r + d.r)) wrong.push(`${what}: over an eye`)
          for (const [i, one] of fire.entries())
            for (const other of [hat, ...fire.slice(i + 1)]) if (one.some(a => other.some(b => Math.hypot(a.x - b.x, a.y - b.y) < a.r + b.r))) wrong.push(`${what}: over each other`)
        }
  }
  expect(wrong.slice(0, 5)).toEqual([])
  // And they are mostly there: a hat nearly always, all three fireworks where few sessions are.
  expect(hats / all).toBeGreaterThan(0.95)
  expect(bursts / all).toBeGreaterThan(2)
  expect(sparks(draw(crowd(1, 0), grown([6, 8]), 'acme-storefront', { newYear: 'first' }).leaf.source).length).toBe(3)
})

test('the hat comes on the eve, the fireworks with the new year; nothing of it moves, and the large creature has neither (T-210)', () => {
  setLang('en')
  const [input, growth] = [crowd(3, 0), grown([6, 8])]
  const plain = draw(input, growth, 'acme-storefront', {}).leaf
  const eve = draw(input, growth, 'acme-storefront', { newYear: 'eve' }).leaf
  const first = draw(input, growth, 'acme-storefront', { newYear: 'first' }).leaf
  const parts = (source: string) => [source.includes('data-part="hat"'), source.includes('data-part="firework"')]
  expect([parts(plain.source), parts(eve.source), parts(first.source)]).toEqual([[false, false], [true, false], [true, true]])
  // Taken out again, what is left is the ordinary picture, to the character.
  const without = (source: string) => source.replace(/<g data-part="(hat|firework)".*?<\/g>/g, '')
  expect(without(eve.source)).toBe(plain.source)
  expect(without(first.source)).toBe(plain.source)
  for (const part of first.source.match(/<g data-part="(hat|firework)".*?<\/g>/g)!) expect(part).not.toMatch(/class=|animat|style=/)
  expect(draw(input, growth, 'acme-storefront', { view: 'big', newYear: 'first' }).leaf.source).toBe(draw(input, growth, 'acme-storefront', { view: 'big' }).leaf.source)
  // Asleep, the hat stays on and is dimmed with it.
  const sleeping = draw(input, growth, 'acme-storefront', { newYear: 'eve', condition: asleep }).leaf.source
  expect(sleeping.indexOf('data-part="hat"')).toBeGreaterThan(0)
  expect(sleeping.indexOf('data-part="hat"')).toBeLessThan(sleeping.indexOf('data-part="dim"'))
})

// ── As the band draws it ──

/** Acme at `at`, every time of its data moved along with it. */
function acmeAt(at: number, more: Record<string, unknown> = {}) {
  const moved = (value: unknown): unknown => {
    if (typeof value === 'number' && Math.abs(value - NOW) < 400 * DAY) return value + at - NOW
    if (Array.isArray(value)) return value.map(moved)
    if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, one]) => [key, moved(one)]))

    return value
  }
  const p = pretend({ ...(moved(acmeState()) as Record<string, unknown>), ...more })
  p.w.now = at

  return p
}
const EVE = new Date(2026, 11, 31, 12, 0).getTime()
const FIRST = new Date(2027, 0, 1, 12, 0).getTime()
type Band = Awaited<ReturnType<ReturnType<typeof pretend>['band']>>
const picture = (band: Band) => String(band.all.find(one => one.type === 'Svg' && String(one.props?.source).includes('class="og'))?.props?.source)

/** The words' props of a box that holds one text. */
const textProps = (box: Drawn | undefined) => every(box?.children).find(one => one.type === 'Text')?.props
/** As JSON, without the number each drawing gives a button anew. */
const plainly = (one: unknown) => JSON.stringify(one).replace(/"handle":\d+/g, '')
/** All the band says and offers but the New Year's line. */
const rest = (band: Band) => {
  const lines = band.find('band:lines')!.children as Drawn[]

  return plainly([lines.filter(one => one?.props?.key !== 'band:new-year'), band.find('band:done')])
}

for (const lang of LANGS)
  for (const bodyColumns of [42, 55, 90, 140])
    test(`the line comes last, in gold and whole, and all the rest is as ever (T-210, ${lang}, ${bodyColumns} cells)`, async () => {
      setLang(lang)
      setNewYear(true)
      const ordinary = await acmeAt(EVE - 2 * DAY).band({ bodyColumns })
      expect(ordinary.has('band:new-year')).toBe(false)
      for (const [at, words] of [[EVE, t('newYear.eve', { n: 6 })], [FIRST, t('newYear.first', { year: 2027, n: 6 })]] as const) {
        const band = await acmeAt(at).band({ bodyColumns })
        expect(band.words('band:new-year')).toBe(words)
        expect(textProps(band.find('band:new-year'))).toEqual({ size: 'footnote', color: '#f2cd7a', wrap: 'wrap' })
        expect(rest(band)).toBe(rest(ordinary))
        // Last of the lines.
        expect(band.words('band:lines')).toBe(ordinary.words('band:lines') + words)
      }
    })

test('from the last minute before to the first after, the band is the ordinary one (T-210)', async () => {
  setLang('en')
  setNewYear(true)
  const at = async (...when: [number, number, number, number, number]) => {
    const band = await acmeAt(new Date(...when).getTime()).band()

    return [picture(band).includes('data-part="hat"'), picture(band).includes('data-part="firework"'), band.has('band:new-year')]
  }
  expect(await at(2026, 11, 30, 23, 59)).toEqual([false, false, false])
  expect(await at(2026, 11, 31, 0, 0)).toEqual([true, false, true])
  expect(await at(2026, 11, 31, 23, 59)).toEqual([true, false, true])
  expect(await at(2027, 0, 1, 0, 0)).toEqual([true, true, true])
  expect(await at(2027, 0, 1, 23, 59)).toEqual([true, true, true])
  expect(await at(2027, 0, 2, 0, 0)).toEqual([false, false, false])
})

test('opened, or in the terminal, it is as on any day; so is a year with nothing done, but for the hat (T-210)', async () => {
  setLang('en')
  setNewYear(true)
  const open = await acmeAt(FIRST, { isBandOpen: true }).band()
  expect(open.has('band:about')).toBe(true)
  expect(open.has('band:new-year')).toBe(false)
  expect(picture(open)).not.toMatch(/data-part="(hat|firework)"/)
  expect(JSON.stringify((await acmeAt(FIRST).band({ surface: 'terminal' })).tree)).not.toContain('New Year')
  const idle = (at: number) => {
    const p = acmeAt(at)
    const projects = p.get('projects') as Record<string, ProjectFile>
    p.put('projects', { [KEY]: { ...projects[KEY]!, ledger: projects[KEY]!.ledger.filter((one: LedgerItem) => one.status !== 'done') } })

    return p.band()
  }
  const eve = await idle(EVE)
  expect([picture(eve).includes('data-part="hat"'), eve.has('band:new-year')]).toEqual([true, false])
  expect((await idle(FIRST)).words('band:new-year')).toBe('Happy New Year 2027!')
})

test('what is said of the battery, the quota and power saving stays whole beside it (T-210)', async () => {
  setLang('en')
  setNewYear(true)
  const usage = acmeState().meter as Meter
  for (const more of [
    { battery: { percent: 42, isPluggedIn: false }, isSaving: true, isHeld: true },
    { battery: { percent: 15, isPluggedIn: false } },
    { limits: [{ kind: 'five_hour', percent: 95, resetsAt: EVE + 3 * HOUR }], limitsAt: EVE },
  ] as Partial<Meter>[])
    for (const bodyColumns of [42, 90]) {
      const said = async (at: number) => {
        const p = acmeAt(at, { meter: { ...usage, limitsAt: EVE, lookedAt: at, ...more } })
        const track = p.get('tracks') as Record<string, unknown>
        p.put('tracks', { local_pm: track.local_pm })

        return p.band({ bodyColumns })
      }
      setNewYear(false)
      const off = await said(EVE)
      setNewYear(true)
      const on = await said(EVE)
      expect(on.has('band:new-year')).toBe(true)
      expect(rest(on)).toBe(rest(off))
    }
})

/** How far apart two colors are in light (WCAG 2): 4.5 and more is easy to read. */
function contrast(a: string, b: string): number {
  const light = (hex: string) => {
    const [r, g, bl] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(c => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)) as [number, number, number]

    return 0.2126 * r + 0.7152 * g + 0.0722 * bl
  }
  const [x, y] = [light(a), light(b)].sort((p, q) => q - p) as [number, number]

  return (x + 0.05) / (y + 0.05)
}

for (const bodyColumns of [42, 90])
  test(`the gold reads in a light theme too: it has the picture's dark ground, no wider than the words (T-210, ${bodyColumns} cells)`, async () => {
    setLang('en')
    setNewYear(true)
    const band = await acmeAt(FIRST).band({ bodyColumns })
    // A row gives what is in it its own width; that one may shrink, so that the words wrap inside their ground.
    const row = band.find('band:new-year')!
    expect(row.props).toEqual({ key: 'band:new-year', flexDirection: 'row' })
    const [ground, ...others] = [row.children].flat() as Drawn[]
    expect([ground!.type, ground!.props, others.length]).toEqual(['Box', { flexShrink: 1, paddingX: 'xs', backgroundColor: SPACE }, 0])
    const words = textProps(row)!
    expect([words.wrap, words.dimColor]).toEqual(['wrap', undefined])
    // Both are fixed colors, so no theme changes how far apart they are.
    expect(contrast(String(words.color), String(ground!.props!.backgroundColor))).toBeGreaterThan(4.5)
    expect(Math.round(contrast('#ffffff', '#000000'))).toBe(21)
    // And it is the creature's own ground.
    expect(picture(band)).toContain(`fill="${SPACE}" stroke="#2c3a57"`)
  })

// ── The switch ──

test('its switch is on the settings page, on until it is turned off, and off is as any other day (T-210)', async () => {
  setLang('en')
  setNewYear(true)
  const p = acmeAt(FIRST, { paneTab: 'settings' })
  const label = async () => String((await p.pane()).find('new-year:switch')?.props?.label)
  expect(await label()).toContain(t('settings.on'))
  await (await p.pane()).press('new-year:switch')
  expect(await label()).toContain(t('settings.off'))
  expect(p.w.store.get('option.newYear')).toBe(false)
  expect((p.get('notice') as Notice).topic).toBe('option:newYear')
  const off = await p.band()
  expect(off.has('band:new-year')).toBe(false)
  expect(picture(off)).not.toMatch(/data-part="(hat|firework)"/)
  await (await p.pane()).press('new-year:switch')
  expect(await label()).toContain(t('settings.on'))
  expect((await p.band()).has('band:new-year')).toBe(true)
  // Turned off in another window meanwhile: the next drawing goes by it.
  p.w.store.set('option.newYear', false)
  expect((await p.band()).has('band:new-year')).toBe(false)
  // Not saved, it stays as it is, and says so.
  p.w.isStoreOpen = false
  await (await p.pane()).press('new-year:switch')
  expect(await label()).toContain(t('settings.off'))
  expect((await p.pane()).find('notice')?.props?.borderColor).toBe('error')
  setNewYear(true)
})

test('on every other day the switch is not even asked for, and turned on or off the band is the same (T-210)', async () => {
  setLang('en')
  const draws: string[] = []
  for (const isOn of [true, false]) {
    setNewYear(isOn)
    // After the days the tests above drew: a finished item's pulse plays from the moment it was first seen.
    const p = acmeAt(FIRST + 4 * DAY)
    let asked = 0
    const get = p.$.store.get
    p.$.store.get = (async (key: string) => {
      if (key === 'option.newYear') asked++

      return get(key as never)
    }) as never
    draws.push(plainly((await p.band()).tree))
    expect(asked).toBe(0)
  }
  expect(draws[0]).toBe(draws[1])
  setNewYear(true)
})
