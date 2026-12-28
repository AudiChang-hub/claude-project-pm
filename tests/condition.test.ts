import { expect, mock, test as kitTest } from 'claude-code/testing'
import type { TestBody, TestOptions } from 'claude-code/testing'
import type { On } from 'claude-code'

import { FOOD_LOW, HOT_AT, clockTime, conditionOf } from '../hooks/condition'
import type { Condition } from '../hooks/condition'
import type { CosmosInput, CosmosItem, CosmosSession } from '../hooks/galaxy'
import { MESSAGES, setLang, t } from '../hooks/messages'
import { TURN_LOOK_MS } from '../hooks/meter'
import { BODY_HUE, HUE, ORGANISM_H, SLEEP_DIM, SLEEP_WORDS, SPACE, bandHeight, growthOf, organismBand } from '../hooks/organism'
import type { Growth } from '../hooks/organism'
import type { ProgressStep } from '../hooks/progress'
import { keyFile, projectKey } from '../hooks/sessions'
import type { Status } from '../hooks/sessions'
import { bandWidth } from '../hooks/sky'
import type { Meter } from '../types'

// T-160: the creature's body in the PM's band (stamina, food, heat) and its sleep while power-saving mode holds new
// work. First what is said and how it is drawn, then the PM's own session. Made-up Acme data only.
const NOW = Date.UTC(2026, 11, 1, 12)
const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR
const FIVE = NOW + 2.5 * HOUR
const LANGS = ['zh-TW', 'en'] as const

const test = (name: string, options: TestOptions, body: TestBody) => kitTest(name, { timeoutMs: 15_000, ...options }, body)
const ZH = { options: { language: 'zh-TW' } } as const
const SAVING = { options: { language: 'zh-TW', powerSaving: true } } as const
/** Turned off by the person: with a battery the mode is on by itself where nobody chose (T-181). */
const OFF_CHOSEN = { options: { language: 'zh-TW', powerSaving: false } } as const

const meter = (o: Partial<Meter> = {}): Meter => ({
  limits: [{ kind: 'five_hour', percent: 62, resetsAt: FIVE }, { kind: 'seven_day', percent: 38, resetsAt: NOW + 50 * HOUR }],
  limitsAt: NOW,
  battery: { percent: 82, isPluggedIn: true },
  lookedAt: NOW,
  cpu: 12.4,
  isSaving: true,
  isHeld: false,
  passedAt: null,
  rows: [],
  why: null,
  isReading: false,
  ...o,
})
const low = { battery: { percent: 47, isPluggedIn: false } }
const cell = (c: Condition | null, key: string) => c?.cells.find(one => one.key === key)
const keys = (c: Condition | null) => c?.cells.map(one => one.key) ?? null

// ── What is said ──

test('the three figures say in words what they are, in both languages (T-160)', {}, async () => {
  setLang('zh-TW')
  const zh = conditionOf(meter(low), NOW)
  expect(zh!.cells.map(one => `${one.name} ${one.value}：${one.details[0]}`)).toEqual([
    '體力 47%：電腦電量偏低，沒有接電源',
    `糧食 剩 38%：5 小時額度，${clockTime(FIVE)} 補滿`,
    '體溫 正常：Claude 用掉 12% 處理器',
  ])
  expect(cell(conditionOf(meter(), NOW), 'energy')!.details[0]).toBe('電腦電量，已接電源')
  setLang('en')
  expect(conditionOf(meter(low), NOW)!.cells.map(one => `${one.name} ${one.value}: ${one.details[0]}`)).toEqual([
    'Stamina 47%: Battery low, not plugged in',
    `Food 38% left: 5-hour quota, refills ${clockTime(FIVE)}`,
    'Heat normal: Claude uses 12% of the processor',
  ])
  // The same words in both, with the same placeholders.
  const names = (text: string) => [...text.matchAll(/\{(\w+)/g)].map(m => m[1]).sort().join()
  const own = (Object.keys(MESSAGES.en) as (keyof typeof MESSAGES.en)[]).filter(key => key.startsWith('body.'))
  expect(own.length).toBeGreaterThan(20)
  for (const key of own) expect(`${key} ${names(MESSAGES['zh-TW'][key])}`).toBe(`${key} ${names(MESSAGES.en[key])}`)
})

test('low stamina, food nearly out and running hot begin where they should, and say so in words (T-160)', {}, async () => {
  setLang('zh-TW')
  const energy = (percent: number, isPluggedIn: boolean | null = false) => cell(conditionOf(meter({ battery: { percent, isPluggedIn } }), NOW), 'energy')!
  expect([energy(50).isLow, energy(49).isLow, energy(49, true).isLow]).toEqual([false, true, false])
  // Plugged in it is no warning, as on the board, whatever the charge; where the system does not say, it is one.
  expect(energy(9, true).details).toEqual(['電腦電量，已接電源', '已接電源'])
  expect(energy(49, null).details[0]).toBe('電腦電量偏低')
  expect(energy(80, null).details).toEqual(['電腦電量'])
  const food = (percent: number, resetsAt: number | null = FIVE) => cell(conditionOf(meter({ limits: [{ kind: 'five_hour', percent, resetsAt }] }), NOW), 'food')!
  expect([food(99 - FOOD_LOW).isLow, food(100 - FOOD_LOW).isLow]).toEqual([false, true])
  expect(food(91).details[0]).toBe(`5 小時額度快用完，${clockTime(FIVE)} 補滿`)
  expect(food(103).value).toBe('剩 0%')
  expect(food(103).details[0]).toContain('用完了')
  expect(food(50, null).details).toEqual(['5 小時額度'])
  const heat = (cpu: number) => cell(conditionOf(meter({ cpu }), NOW), 'heat')!
  expect([heat(HOT_AT - 1).value, heat(HOT_AT).value]).toEqual(['正常', '偏高'])
  // Measured between two looks, it is never said to be 0.
  expect(heat(0.2).details[0]).toBe('Claude 用掉 <1% 處理器')
})

test('what cannot be read, or is too old, is left out; with nothing left there is nothing (T-160)', {}, async () => {
  setLang('zh-TW')
  expect(keys(conditionOf(meter({ battery: null }), NOW))).toEqual(['food', 'heat'])
  expect(keys(conditionOf(meter({ limits: [] }), NOW))).toEqual(['energy', 'heat'])
  expect(keys(conditionOf(meter({ limits: [{ kind: 'seven_day', percent: 38, resetsAt: null }] }), NOW))).toEqual(['energy', 'heat'])
  expect(keys(conditionOf(meter({ cpu: null }), NOW))).toEqual(['energy', 'food'])
  expect(conditionOf(meter({ battery: null, cpu: null, limits: [] }), NOW)).toBe(null)
  // Each by its own time: a look at the computer says nothing of when the quota was read, nor the other way round.
  const old = NOW - 31 * MINUTE
  expect(keys(conditionOf(meter({ lookedAt: NOW - 30 * MINUTE }), NOW))).toEqual(['energy', 'food', 'heat'])
  expect(keys(conditionOf(meter({ lookedAt: old }), NOW))).toEqual(['food'])
  expect(keys(conditionOf(meter({ limitsAt: old }), NOW))).toEqual(['energy', 'heat'])
  expect(conditionOf(meter({ limitsAt: old, lookedAt: old, isHeld: true }), NOW)).toBe(null)
  // The window has started over since it was read, or the clock was set back.
  expect(keys(conditionOf(meter({ limits: [{ kind: 'five_hour', percent: 62, resetsAt: NOW }] }), NOW))).toEqual(['energy', 'heat'])
  expect(conditionOf(meter({ limitsAt: NOW + HOUR, lookedAt: NOW + HOUR }), NOW)).toBe(null)
})

test('it sleeps only while new work is held, says why and until when, and wakes by a pass (T-160)', {}, async () => {
  for (const [lang, below, still] of [
    ['zh-TW', '休眠中：電量低於 50%，先不派新工作，充到 75% 會自己醒來', '電量還沒充到 75%'],
    ['en', 'Asleep: battery below 50%, so no new work is started. It wakes by itself at 75%.', 'battery not yet at 75%'],
  ] as const) {
    setLang(lang)
    expect(conditionOf(meter(low), NOW)!.sleep).toBe(null)
    expect(conditionOf(meter({ ...low, isHeld: true }), NOW)!.sleep!.text).toBe(below)
    for (const percent of [50, 60, 74]) {
      const sleep = conditionOf(meter({ battery: { percent, isPluggedIn: true }, isHeld: true }), NOW)!.sleep!
      expect(sleep.text).toContain(still)
      for (const words of [sleep.text, sleep.short]) expect(words).not.toContain('50%')
    }
    expect(conditionOf(meter({ ...low, isHeld: true, passedAt: NOW }), NOW)!.sleep).toBe(null)
    expect(conditionOf(meter({ ...low, isHeld: true, lookedAt: NOW - 31 * MINUTE }), NOW)!.sleep).toBe(null)
  }
})

// ── How it is drawn ──

const BORN = NOW - 240 * DAY
const growth: Growth = growthOf(
  [10, 35, 90, 150, 215, 236].map((d, i) => ({ id: i + 1, status: 'done', createdAt: BORN + (i ? d - 3 : 0) * DAY, updatedAt: BORN + d * DAY, closedAt: BORN + d * DAY })),
  [20, 50, 80, 110, 140, 170, 200, 230].map((d, i) => ({ tag: `v0.${i + 1}.0`, at: BORN + d * DAY })),
  ['a1', 'a2', 'a3'],
  [],
  NOW,
)
const one = (ref: string, status: Status): CosmosSession => ({ ref, name: `Acme ${ref}`, status, isHandoff: false, background: status === 'waiting' ? 1 : 0, said: '', next: '', time: '', codes: [] })
const item = (code: string, owner: string, percent: number, step: ProgressStep): CosmosItem => ({ uid: `acme:${code}`, code, title: `Acme ${code} on the home page`, kind: 'normal', owner, ownerName: owner, said: '', progress: { percent, step } })
const ITEMS = [item('T-07', 's1', 20, 'asking'), item('T-06', 's2', 80, 'ciFailed'), item('T-11', 's4', 70, 'waitingQa'), item('T-12', 's5', 40, 'started'), item('T-13', 's3', 40, 'started'), item('T-14', 's5', 40, 'started')]
const scene = (items: number): CosmosInput => ({ sessions: [one('s1', 'asking'), one('s2', 'failed'), one('s3', 'open'), one('s4', 'unreleased'), one('s5', 'running'), one('s6', 'waiting')], agents: [], items: ITEMS.slice(0, items), done: 6, ratio: 0.5 })
const draw = (condition: Condition | null, width = 849, items = 6) => organismBand(scene(items), growth, 'acme-storefront', 'Acme Storefront', width, { condition })
const part = (source: string, key: string) => new RegExp(`<g data-cell="${key}">.*?</g>`).exec(source)?.[0] ?? ''
const asleep = (o: Partial<Meter> = {}) => conditionOf(meter({ ...low, isHeld: true, ...o }), NOW)

test('each figure is drawn with its words in its color, amber where it is low, hot or nearly out (T-160)', {}, async () => {
  setLang('zh-TW')
  const fine = draw(conditionOf(meter(), NOW)).leaf
  for (const [key, value] of [['energy', '82%'], ['food', '剩 38%'], ['heat', '正常']] as const) expect(part(fine.source, key)).toMatch(new RegExp(`fill="${BODY_HUE[key]}"[^>]*>${value}</text>`))
  const poor = draw(conditionOf(meter({ ...low, cpu: 71, limits: [{ kind: 'five_hour', percent: 91, resetsAt: FIVE }] }), NOW)).leaf
  for (const [key, value, words] of [['energy', '47%', '偏低'], ['food', '剩 9%', '快用完'], ['heat', '偏高', 'Claude 用掉 71%']] as const) {
    const said = part(poor.source, key)
    expect(said).toMatch(new RegExp(`fill="${HUE.ask}"[^>]*>${value}</text>`))
    expect(said.replace(/<title>.*?<\/title>/, '')).toContain(words)
  }
  const charging = draw(conditionOf(meter({ battery: { percent: 47, isPluggedIn: true } }), NOW)).leaf
  expect(part(charging.source, 'energy')).toMatch(new RegExp(`fill="${BODY_HUE.energy}"[^>]*>47%</text>`))
  expect(part(charging.source, 'energy') + charging.alt).not.toContain('偏低')
  // Those who hear the band get all of it.
  expect(poor.alt).toContain('體力 47%（電腦電量偏低，沒有接電源）')
  // One left out: the others take its place, evenly.
  const two = draw(conditionOf(meter({ battery: null }), NOW)).leaf.source
  expect(part(two, 'energy')).toBe('')
  expect([...two.matchAll(/data-cell="(\w+)"/g)].map(m => m[1])).toEqual(['food', 'heat'])
  expect(part(two, 'food')).toMatch(/<text x="16" /)
})

test('with nothing to say the band is the one it always was, to the letter (T-160)', {}, async () => {
  for (const lang of LANGS) {
    setLang(lang)
    for (const width of [360, 849])
      for (const items of [0, 1, 6]) {
        const plain = organismBand(scene(items), growth, 'acme-storefront', 'Acme Storefront', width).leaf
        expect(draw(null, width, items).leaf).toEqual(plain)
        expect(plain.source).not.toContain('body-figures')
        expect([ORGANISM_H, bandHeight(1), bandHeight(2)]).toContain(plain.height)
      }
  }
})

test('at every width, in both languages, awake and asleep: no taller than the list alone made it, no word on another, off the picture or cut (T-160)', {}, async () => {
  const faults: string[] = []
  const full = { battery: { percent: 100, isPluggedIn: false }, limits: [{ kind: 'five_hour' as const, percent: 0, resetsAt: FIVE }] }
  const hard = { ...low, cpu: 71, limits: [{ kind: 'five_hour' as const, percent: 100, resetsAt: FIVE }] }
  const states: [string, Condition | null][] = []
  for (const lang of LANGS) {
    setLang(lang)
    states.length = 0
    for (const [name, o] of [['well', {}], ['full', full], ['hard', hard], ['no battery', { battery: null }], ['quota alone', { battery: null, cpu: null }], ['asleep', { ...low, isHeld: true }], ['asleep, hard', { ...hard, isHeld: true }], ['asleep at 60', { battery: { percent: 60, isPluggedIn: true }, isHeld: true }]] as const) states.push([name, conditionOf(meter(o as Partial<Meter>), NOW)])
    for (const [name, condition] of states)
      for (const width of [50, 56, 68, 80, 95, 97, 98, 118, 150, 170].map(bandWidth))
        for (const items of [0, 1, 3, 6]) {
          const where = `${lang} ${name} at ${width} with ${items}`
          const { leaf, boxes, overlaps } = draw(condition, width, items)
          if (leaf.height > bandHeight(2)) faults.push(`${where}: ${leaf.height} px tall`)
          for (const two of overlaps) faults.push(`${where}: ${two}`)
          for (const [x0, y0, x1, y1, what, isText] of boxes) if (isText && (x0 < 0 || y0 < 0 || x1 > width || y1 > leaf.height)) faults.push(`${where}: "${what}" off the picture`)
          // Every figure, and why it sleeps, whole: a word that has no room is left out, never cut.
          const figures = leaf.source.slice(leaf.source.indexOf('data-part="body-figures"'), items ? leaf.source.indexOf('data-part="progress"') : undefined)
          for (const c of condition!.cells) for (const word of [c.name, c.value]) if (!figures.includes(`>${word}</text>`)) faults.push(`${where}: no "${word}"`)
          if (figures.replace(/<g data-part="tendrils".*/, '').includes('…')) faults.push(`${where}: a word cut`)
          if (condition!.sleep && ![condition!.sleep.text, condition!.sleep.short].some(words => figures.includes(`>${words}</text>`))) faults.push(`${where}: no reason`)
          if (items && !leaf.source.includes('data-item="T-07"')) faults.push(`${where}: no list`)
          if (leaf.source.length >= 131_072) faults.push(`${where}: ${leaf.source.length} bytes`)
        }
  }
  setLang('en')
  expect(faults).toEqual([])
})

test('asleep it is dimmed, its eyes shut, z\'s over it, with less motion than awake and none for reduce motion (T-160)', {}, async () => {
  setLang('zh-TW')
  const awake = draw(conditionOf(meter(low), NOW)).leaf
  const sleeping = draw(asleep()).leaf
  expect(awake.source).not.toMatch(/data-part="(asleep|dim|sleep)"/)
  for (const sign of ['data-part="dim"', 'data-part="asleep"', 'class="og og-asleep"', t('body.sleep')]) expect(sleeping.source).toContain(sign)
  expect(sleeping.alt).toContain(t('body.sleep'))
  // The dim lies over the creature, and under the z's and the words.
  const at = (sign: string) => sleeping.source.indexOf(sign)
  expect(at('data-part="body"')).toBeLessThan(at('data-part="dim"'))
  expect(at('data-part="organs"')).toBeLessThan(at('data-part="dim"'))
  expect(at('data-part="dim"')).toBeLessThan(at('data-part="asleep"'))
  // Shut: no eyeball on its rim; awake it has them.
  const body = (source: string) => source.slice(source.indexOf('data-part="body"'), source.indexOf('data-part="organs"'))
  expect(body(awake.source)).toContain('fill="#eaf8ff"')
  expect(body(sleeping.source)).not.toContain('fill="#eaf8ff"')
  // Of the loops that run awake, one is left, and it steps once a second.
  const loops = (source: string) => [...source.matchAll(/animation:og-[\w-]+ [^}]*infinite/g)].map(m => m[0])
  expect(loops(awake.source).length).toBeGreaterThan(10)
  expect(loops(sleeping.source)).toEqual(['animation:og-zz 4s steps(4) infinite'])
  for (const { source } of [awake, sleeping]) {
    expect(source).toContain('@media (prefers-reduced-motion: reduce){.og *{animation:none!important}')
    expect(source).not.toMatch(/<script|<animate|<set /)
  }
})

test('the figures\' words, and the organs\' while it sleeps, are 4.5:1 on what is behind them (T-160)', {}, async () => {
  setLang('en')
  const rgb = (hex: string) => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16))
  const lum = (color: number[]) => {
    const [r, g, b] = color.map(v => v / 255).map(v => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))

    return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!
  }
  const space = rgb(SPACE)
  /** The contrast of `hex` on the space, `part` of it left. */
  const contrast = (hex: string, left = 1) => (lum(rgb(hex).map((v, i) => v * left + space[i]! * (1 - left))) + 0.05) / (lum(space) + 0.05)
  for (const hex of [...Object.values(BODY_HUE), HUE.ask]) expect(contrast(hex)).toBeGreaterThanOrEqual(4.5)
  const { source } = draw(asleep()).leaf
  const words = source.slice(source.indexOf(`<g opacity="${SLEEP_WORDS}">`))
  const hues = [...words.matchAll(/<text [^>]*fill="(#[0-9a-f]{6})"/g)].map(m => m[1]!)
  expect(hues.length).toBeGreaterThan(4)
  for (const hex of [...hues, ...Object.values(HUE).filter(hue => hue !== HUE.dorm)]) expect(`${hex} ${contrast(hex, SLEEP_WORDS) >= 4.5}`).toBe(`${hex} true`)
  // "PM" on its body, under the dim.
  expect(contrast('#e8f7ff', 1 - SLEEP_DIM)).toBeGreaterThanOrEqual(4.5)
})

// ── In the PM's session ──

const PROJECT = '/work/acme-storefront'
const HOME = '/home/dev'
const DIR = `${HOME}/.claude/project-pm`
type World = { power: string | null; looks: number; five: { percentUsed: number; resetsAt: string } | null; isOpen: boolean; pmId: string }
const computer = (percent: number | null, status: string, cpu = '00:01:00') => `${percent === null ? '' : `supply|Battery|||${percent}|${status}\n`}cores 8\n  4312 Tue Dec  1 09:12:44 2026 ${cpu} claude\n`

function world(on: On, w: Partial<World> = {}): World {
  const made: World = { power: computer(82, 'Charging'), looks: 0, five: { percentUsed: 62, resetsAt: new Date(FIVE).toISOString() }, isOpen: false, pmId: 'local_pm', ...w }
  const files = new Map<string, string>()
  const ledger = [{ id: 6, text: 'Fix the checkout tax rounding', owner: null, status: 'open', note: '', createdAt: NOW - 50 * HOUR, updatedAt: NOW - 50 * HOUR }]
  files.set(`${DIR}/projects/${keyFile(projectKey(PROJECT))}.json`, JSON.stringify({ key: projectKey(PROJECT), name: 'Acme Storefront', path: PROJECT, pmId: made.pmId, isDismissed: false, ledger, nextId: 7 }))
  const norm = (path: string) => path.replace(/\\/g, '/').replace(/^.*?(?=\/(?:home\/dev|work)\/)/, '')
  mock.env(on, { HOME })
  mock.store(on)
  on('session.start', ($, e) => ({ cwd: e.cwd }))
  on('session.cwd', () => ({ value: PROJECT }))
  on('session.id', () => ({ value: 'recpm' }))
  on('session.info', () => ({ value: { transcriptPath: `${HOME}/.claude/projects/-work-acme-storefront/recpm.jsonl`, platform: 'linux' } }) as never)
  on('session.usage', () => ({ value: { startedAt: NOW, context: {}, rateLimits: made.five ? [{ kind: 'five_hour', ...made.five }] : [] } }) as never)
  on('command.register', ($, e) => ({ value: { command: e.name } }))
  on('tool.register', ($, e) => ({ value: { tool: `mcp__project-pm__${e.name}` } }))
  on('tool.list', () => ({ value: [] }))
  on('ui.open', () => ({ value: { isPlaced: made.isOpen } }) as never)
  on('ui.panes', () => ({ value: made.isOpen ? [{ id: 'project-pm', title: 'PM', isShown: true, isFocused: false, isPlaced: true }] : [] }))
  on('ui.toast', () => ({ value: undefined }) as never)
  on('config.set', ($, e) => ({ value: e.value }) as never)
  on('config.list', () => ({ value: [] }) as never)
  on('turn.complete', () => ({ text: '' }))
  on('process.run', ($, e) => {
    if (!e.argv.join(' ').includes('power_supply')) throw new Error('command not found')
    made.looks += 1
    if (made.power === null) throw new Error('timed out')

    return { value: { exitCode: 0, stdout: made.power, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  on('fs.exists', ($, e) => ({ value: files.has(norm(e.path)) }))
  on('fs.stat', ($, e) => {
    const text = files.get(norm(e.path))
    if (text === undefined) throw new Error('ENOENT')

    return { value: { kind: 'file' as const, size: text.length, mtimeMs: NOW, isLink: false, version: 1 } } as never
  })
  on('fs.read', ($, e) => {
    const text = files.get(norm(e.path))
    if (text === undefined) throw new Error('ENOENT')

    return { value: text }
  })
  on('fs.write', ($, e) => {
    files.set(norm(e.path), e.text)

    return { value: undefined }
  })
  on('fs.list', () => ({ value: [] }))
  on('mcp.call', ($, e) => {
    const text = (value: unknown) => ({ value: { content: [{ type: 'text' as const, text: JSON.stringify(value) }], isError: false } })
    if (e.tool === 'get_session') return text({ sessionId: 'local_pm', title: 'PM', cwd: PROJECT })
    if (e.tool === 'list_sessions') return text([])

    return { value: { content: [{ type: 'text' as const, text: 'unknown' }], isError: true } }
  })
  on('tool.call', { tool: 'Agent' }, () => ({ result: { status: 'async_launched', isAsync: true, agentId: 'a1' } }) as never)

  return made
}

const START = { cwd: PROJECT, surface: 'desktop', isInteractive: true } as const
type Engine = Parameters<TestBody>[0]
type Clock = ReturnType<typeof mock.clock>
const mount = ($: Engine, surface: 'desktop' | 'terminal' = 'desktop') =>
  $.ui.mount({ plugin: 'project-pm', surface, component: 'AbovePrompt', props: { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 12, bodyColumns: 118, scroll: { offset: 0, bodyRows: 11 } } } as never)
type Band = Awaited<ReturnType<typeof mount>>
const picture = async (ui: Band) => String((await ui.findAll({ type: 'Svg' }))[0]?.props.source ?? '')
/** The picture's words for those who hear it: how it is, and why it sleeps. */
const alt = async (ui: Band) => String((await ui.findAll({ type: 'Svg' }))[0]?.props.alt ?? '')
/** The opened band has its body in rows of words beside the picture (T-179): what `energy`, `food` or `heat` says, '' where there is none. */
const row = async (ui: Band, key: string) => String((await ui.find({ key: `band:${key}` }))?.text ?? '')
const rowsOf = async (ui: Band) => {
  const found: string[] = []
  for (const key of ['energy', 'food', 'heat']) if (await ui.find({ key: `band:${key}` })) found.push(key)

  return found
}
const open = async ($: Engine) => {
  const ui = await mount($)
  await ui.press({ key: 'band:toggle' })

  return ui
}
/** A turn of the main conversation ends, and what it left running has settled. */
const endTurn = async ($: Engine, clock: Clock) => {
  await $.turn.complete({ answer: 'ok', durationMs: 1, isAborted: false, turnId: 't', reason: 'answer' } as never)
  await clock.advance(1_000)
}
const dispatch = async ($: Engine) => (await $.tool.call({ tool: 'Agent', tool_use_id: 'call', description: 'T-06 Look', prompt: 'Look', subagent_type: 'Explore' } as never)) as { deny?: string }

test('with the board closed the band is read anew as a turn of the PM\'s ends, once in ten minutes, and never while it is idle (T-160)', ZH, async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  const w = world(on)
  await $.session.start(START)
  await clock.advance(20 * MINUTE)
  expect(w.looks).toBe(0)
  const ui = await open($)
  expect(await rowsOf(ui)).toEqual([])
  await endTurn($, clock)
  expect(w.looks).toBe(1)
  expect(await row(ui, 'energy')).toContain('82%')
  expect(await row(ui, 'food')).toContain('剩 38%')
  // One look alone cannot say how much of the processor went since: no heat.
  expect(await rowsOf(ui)).toEqual(['energy', 'food'])
  // Another turn soon after starts no program; the quota is the engine's to say, and is as of now.
  w.power = computer(60, 'Discharging')
  w.five = { percentUsed: 70, resetsAt: new Date(FIVE).toISOString() }
  await clock.advance(5 * MINUTE)
  await endTurn($, clock)
  expect(w.looks).toBe(1)
  expect(await row(ui, 'energy')).toContain('82%')
  expect(await row(ui, 'food')).toContain('剩 30%')
  await clock.advance(TURN_LOOK_MS)
  expect(w.looks).toBe(1)
  await endTurn($, clock)
  expect(w.looks).toBe(2)
  expect(await row(ui, 'energy')).toContain('60%')
  // Idle: no look, and what was read goes once it is too old, though nothing else draws the band again.
  await clock.advance(29 * MINUTE)
  expect(await rowsOf(ui)).not.toEqual([])
  await clock.advance(3 * MINUTE)
  expect(w.looks).toBe(2)
  expect(await rowsOf(ui)).toEqual([])
  await ui.unmount()
})

test('a session that is not the PM looks at nothing as its turn ends (T-160)', ZH, async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  const w = world(on, { pmId: 'local_other' })
  await $.session.start(START)
  await clock.advance(2_000)
  await endTurn($, clock)
  expect(w.looks).toBe(0)
})

test('a computer that answers nothing is asked again after half an hour, and the food alone is shown (T-160)', ZH, async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  const w = world(on, { power: null })
  await $.session.start(START)
  await clock.advance(2_000)
  const ui = await open($)
  await endTurn($, clock)
  await clock.advance(15 * MINUTE)
  await endTurn($, clock)
  expect(w.looks).toBe(1)
  expect(await rowsOf(ui)).toEqual(['food'])
  await clock.advance(16 * MINUTE)
  await endTurn($, clock)
  expect(w.looks).toBe(2)
  await ui.unmount()
})

test('with the board open the band has the board\'s figures, heat among them (T-160)', ZH, async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  const w = world(on, { isOpen: true })
  await $.session.start(START)
  await clock.advance(2_000)
  // 27 s more of processor time in the 29.2 s since the first look, on 8 cores.
  w.power = computer(82, 'Charging', '00:01:27')
  await clock.advance(30_000)
  const ui = await open($)
  expect(await rowsOf(ui)).toEqual(['energy', 'food', 'heat'])
  expect(await row(ui, 'heat')).toContain('Claude 用掉 12% 處理器')
  await ui.unmount()
})

test('it falls asleep as new work is held, wakes for a pass, sleeps again once that is taken, and wakes at 75% (T-160)', SAVING, async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  const w = world(on, { power: computer(47, 'Discharging') })
  await $.session.start(START)
  await clock.advance(2_000)
  setLang('zh-TW')
  const ui = await mount($)
  const isAsleep = async () => (await picture(ui)).includes('og-asleep')
  expect(await isAsleep()).toBe(false)
  expect((await dispatch($)).deny).toBeDefined()
  expect(await isAsleep()).toBe(true)
  expect(await alt(ui)).toContain(t('body.sleep'))
  expect(String((await ui.find({ key: 'band:lines' }))?.text)).toContain(t('band.asleep'))
  await $.command.run({ command: 'pm', args: 'power once' } as never)
  expect(await isAsleep()).toBe(false)
  expect((await dispatch($)).deny).toBeUndefined()
  expect(await isAsleep()).toBe(true)
  // Charging, between 50 and 75: held still, and said rightly.
  w.power = computer(60, 'Charging')
  await clock.advance(11 * MINUTE)
  await endTurn($, clock)
  expect(await isAsleep()).toBe(true)
  expect(await alt(ui)).toContain(t('body.sleepStill'))
  expect(await alt(ui)).not.toContain(t('body.sleep'))
  w.power = computer(75, 'Charging')
  await clock.advance(11 * MINUTE)
  await endTurn($, clock)
  expect(await isAsleep()).toBe(false)
  // And turned off while it sleeps, the mode holds nothing: awake at once.
  w.power = computer(30, 'Discharging')
  await clock.advance(11 * MINUTE)
  await endTurn($, clock)
  expect(await isAsleep()).toBe(true)
  await $.command.run({ command: 'pm', args: 'power off' } as never)
  expect(await isAsleep()).toBe(false)
  await ui.unmount()
})

test('with the mode off a low battery never puts it to sleep (T-160)', OFF_CHOSEN, async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  world(on, { power: computer(10, 'Discharging') })
  await $.session.start(START)
  await clock.advance(2_000)
  expect((await dispatch($)).deny).toBeUndefined()
  await endTurn($, clock)
  const ui = await open($)
  expect(await row(ui, 'energy')).toContain('10%')
  expect(`${await picture(ui)}${await alt(ui)}${String((await ui.find({ key: 'band:lines' }))?.text)}`).not.toMatch(/og-asleep|休眠|休息中/)
  await ui.unmount()
})

for (const language of LANGS)
  test(`the terminal has it in words, and nothing where there is nothing (T-160, ${language})`, { options: { language, powerSaving: true } }, async ($, on) => {
    const clock = mock.clock(on, { now: NOW })
    world(on, { power: computer(47, 'Discharging') })
    await $.session.start({ ...START, surface: 'terminal' })
    await clock.advance(2_000)
    setLang(language)
    const before = await mount($, 'terminal')
    expect(await before.findAll({ key: 'pm:body' })).toEqual([])
    await before.unmount()
    await endTurn($, clock)
    const ui = await mount($, 'terminal')
    const words = (await ui.findAll({ type: 'Text' })).map(found => String(found.text))
    expect(words).toContain(`${t('body.energy')} 47% ${t('body.and', { a: t('body.batteryLow'), b: t('usage.onBattery') })}`)
    expect(words).toContain(`${t('body.food')} ${t('body.left', { percent: 38 })} ${t('body.and', { a: t('body.quota'), b: t('body.refill', { time: clockTime(FIVE) }) })}`)
    expect(words).toContain(`zzZ ${t('body.sleep')}`)
    const amber = (await ui.findAll({ type: 'Text' })).filter(found => found.props.color === 'warning').map(found => String(found.text))
    expect(amber).toContain('47%')
    // Wrapped, never cut.
    for (const found of await ui.findAll({ type: 'Text' })) expect(String(found.props.wrap ?? 'wrap')).toBe('wrap')
    await ui.unmount()
  })
