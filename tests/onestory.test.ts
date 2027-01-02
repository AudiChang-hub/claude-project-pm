// The strip above the PM's input box, the board's list and the creature, from one world each (T-286): they say who is at
// work in the same breath, so each case asks all three together. Made-up Acme data only.
import { expect, test } from 'claude-code/testing'

import { forgetPmSeen } from '../hooks/band'
import { forgetContinue } from '../hooks/continue'
import { setLang, t } from '../hooks/messages'
import type { MessageKey } from '../hooks/messages'
import type { AgentRecord, LedgerItem, ProjectFile, Session, Track } from '../types'
import { HOUR, KEY, MINUTE, NOW, PATH, acmeState, agent, item, pretend, track } from './acme'

const LANGS = ['zh-TW', 'en'] as const
const chat = (id: string, minutes: number, isRunning = false): Session => ({ id, title: `Acme ${id}`, cwd: PATH, isRunning, lastActivityAt: new Date(NOW - minutes * MINUTE).toISOString(), isPinned: false, hasOpenPr: false })
type World = { ledger?: LedgerItem[]; agents?: AgentRecord[]; chats?: Session[]; tracks?: Record<string, Track>; pm?: Partial<Track>; meter?: object; isUnsure?: boolean; isWorking?: boolean }

/** What the list may say in place of rows (a Text's key is not kept when drawn, so by its words). */
const EMPTY: MessageKey[] = ['work.empty', 'work.none', 'work.unread', 'band.pm', 'band.ci', 'band.unsure']

/** What the three say of one world: the strip's first lines, the list's count, rows and words, and the creature's mood. */
async function told({ ledger = [item(9, 'Acme shop')], agents = [], chats = [], tracks = {}, pm = {}, meter = {}, isUnsure = false, isWorking = false }: World) {
  forgetContinue()
  forgetPmSeen()
  const state = acmeState()
  const project = (state.projects as Record<string, ProjectFile>)[KEY]!
  const p = pretend({
    ...state,
    projects: { [KEY]: { ...project, ledger } },
    sessions: { list: [chat('local_pm', 10), ...chats], fetchedAt: NOW, error: null },
    tracks: { local_pm: track('local_pm', 'PM', 10, pm), ...tracks },
    agents,
    isAgentsUnsure: isUnsure,
    meter: { ...(state.meter as object), limits: [], ...meter },
  })
  const site = { isWorking } as never
  const band = await p.band(site)
  const pane = await p.pane()
  const alt = String(band.all.find(one => String(one.props?.source).includes('class="og'))!.props!.alt)
  await band.press('band:toggle')
  const mood = (await p.band(site)).words('band:mood')
  const rows = pane.keys('item:').concat(pane.keys('work:')).map(key => pane.words(key))

  return {
    p, pane, alt, mood, rows,
    lead: band.words('band:lead'), doing: band.words('band:doing'), button: band.has('band:continue'),
    doingCount: pane.words(`h:doing:${KEY}`), none: EMPTY.map(key => t(key)).find(words => pane.words(`section:${KEY}`).includes(words)) ?? '',
    waiting: pane.has('fold:waiting'), others: pane.words('fold:others'), list: pane.words(`section:${KEY}`),
  }
}

const qa = (result: 'fail' | 'pass') => ({ qa: { result, by: 'agent:q', at: NOW - HOUR, note: '' } })
const delivered = (id: string) => ({ chats: [chat(id, 5)], tracks: { [id]: track(id, 'Acme', 5, { report: { status: 'done', summary: 'ok', delivery: 'not_needed' } as never, reportAt: NOW - 5 * MINUTE }) } })
const left = (minutes: number) => ({ background: [{ id: 'b1', label: 'npm test', at: NOW - minutes * MINUTE }] })
const running = (id: string) => ({ chats: [chat(id, 0, true)], tracks: { [id]: track(id, 'Acme', 30, { turnStartedAt: NOW - 5 * MINUTE }) } })
const plain = () => t('work.step.started')

// ── Somebody is at work: how many, and what each row says ──

const AT_WORK: [string, World, number, (() => string)[]][] = [
  ['an agent on an item without an owner', { agents: [agent('a', 'T-9 shop', 9)] }, 1, [plain]],
  ['an agent without an item', { ledger: [], agents: [agent('a', 'Tidy the Acme pages', null)] }, 1, [plain]],
  ['an agent without an item beside open work', { agents: [agent('a', 'Tidy the Acme pages', null)] }, 1, [plain]],
  ['an agent without a name', { ledger: [], agents: [agent('a', '', null)] }, 1, [plain]],
  ['an agent on an item that is closed', { ledger: [], agents: [agent('a', 'T-9 shop', 9)] }, 1, [plain]],
  ['a chat, an agent and a check on one item', { ledger: [item(9, 'Acme shop', 's1')], ...running('s1'), agents: [agent('a', 'T-9 shop', 9, { startedAt: NOW - 9 * MINUTE }), agent('q', 'T-9 QA', 9)] }, 1, [() => t('band.checking', { what: 'T-09' })]],
  ['two agents on one item', { agents: [agent('a', 'T-9 shop', 9), agent('b', 'T-9 words', 9)] }, 1, [plain]],
  ['two agents on two items', { ledger: [item(9, 'shop'), item(12, 'cart')], agents: [agent('a', 'T-9 shop', 9), agent('b', 'T-12 cart', 12)] }, 2, [plain, plain]],
  ['an owner chat', { ledger: [item(9, 'shop', 's1')], ...running('s1') }, 1, [plain]],
  ['a chat without an item', { ledger: [], ...running('s1') }, 1, [plain]],
  ['a command an owner chat left running', { ledger: [item(9, 'shop', 's1')], chats: [chat('s1', 10)], tracks: { s1: track('s1', 'Acme', 10, left(5)) } }, 1, [plain]],
  ['a failed check redone by its owner', { ledger: [item(9, 'shop', 'agent:a', qa('fail'))], agents: [agent('a', 'T-9 redo', 9)] }, 1, [() => t('band.redoing', { what: 'T-09' })]],
  ['a failed check redone by another', { ledger: [item(9, 'shop', 'agent:old', qa('fail'))], agents: [agent('a', 'T-9 redo', 9)] }, 1, [() => t('band.redoing', { what: 'T-09' })]],
  ['finished work that is checked', { ledger: [item(9, 'shop', 's1')], ...delivered('s1'), agents: [agent('q', 'T-9 QA', 9)] }, 1, [() => t('band.checking', { what: 'T-09' })]],
  ['a check of two items', { ledger: [item(9, 'shop'), item(12, 'cart')], agents: [agent('q', 'T-9 T-12 QA', 9)] }, 2, [() => t('band.checking', { what: 'T-09' }), () => t('band.checking', { what: 'T-12' })]],
  // Work at no open item is one piece, and one row, by itself, whatever number it names.
  ['two agents at an item that is closed', { ledger: [], agents: [agent('a', 'T-9 shop', 9), agent('b', 'T-9 words', 9)] }, 2, [plain, plain]],
  ['one check of two items that are not known', { agents: [agent('q', 'T-101, T-102 QA', 101)] }, 1, [() => t('band.checking', { what: 'T-101、T-102' }).split('T-101')[0]!]],
  ['a check of an open item and a closed one', { agents: [agent('q', 'T-9, T-102 QA', 9)] }, 1, [() => t('band.checking', { what: 'T-09' })]],
  ['two at a closed item beside one at an open item', { agents: [agent('a', 'T-8 shop', 8), agent('b', 'T-8 words', 8), agent('c', 'T-9 cart', 9)] }, 3, [plain, plain, plain]],
  ['an independent check', { agents: [agent('q', 'Independent QA of T-9', null)] }, 1, [() => t('band.checking', { what: 'T-09' })]],
  ['work on the checks themselves', { agents: [agent('q', 'QA-tool for T-9', null)] }, 1, [plain]],
  ['[T-9] before the name', { agents: [agent('a', '[T-9] fix', null)] }, 1, [plain]],
  ['QA before the number', { agents: [agent('a', 'QA T-9', null)] }, 1, [() => t('band.checking', { what: 'T-09' })]],
  ['the number at the end', { agents: [agent('a', 'Fix for T-9', null)] }, 1, [plain]],
  ['work while it rests for the battery', { agents: [agent('a', 'T-9 shop', 9)], meter: { battery: { percent: 42, isPluggedIn: false }, isSaving: true, isHeld: true } }, 1, [plain]],
]
for (const lang of LANGS)
  for (const [name, world, n, words] of AT_WORK)
    test(`one story, at work: ${name} (T-286, ${lang})`, async () => {
      setLang(lang)
      const said = await told(world)
      // Resting, the strip says that first, with what it finishes below.
      if (world.meter) expect([said.lead.startsWith(t('band.asleep')), said.doing.startsWith('T-09')]).toEqual([true, true])
      else expect(said.lead).toBe(t('band.doing', { n }))
      expect(said.button).toBe(false)
      expect([said.doingCount, said.none]).toEqual([`${t('work.doing')}${n}`, ''])
      expect(said.rows.length).toBe(n)
      words.forEach((word, i) => expect(said.rows[i]).toContain(word()))
      expect(said.mood).toContain(t('band.mood.thriving', { n }))
      expect(said.alt).toContain(t('organism.why.thriving', { n }))
      // Each is said once: of the other chats only the PM's own is left.
      expect(said.others).toContain(t('work.count', { n: 1 }))
      expect(said.others).not.toContain(t('work.count', { n: 2 }))
      for (const step of ['qaFailed', 'waitingQa'] as const) {
        expect(said.list).not.toContain(t(`work.step.${step}` as MessageKey))
        expect(said.alt).not.toContain(t(`progress.step.${step}` as MessageKey))
      }
    })

// ── Nobody is, or it is the PM, GitHub, or not known ──

const OUT = { limits: [{ kind: 'five_hour', percent: 100, resetsAt: NOW + 2 * HOUR }], limitsAt: NOW }
const CI = { report: { status: 'waiting_ci', summary: 'pushed', commit: 'abc1234' } as never, reportAt: NOW - 5 * MINUTE }
type Quiet = { lead: () => string; button?: boolean; none?: () => string; rows?: (() => string)[]; mood: () => string }
const sleepy = () => t('band.mood.sleepy')
const awake = () => t('band.mood.awake')
const NOT: [string, World, Quiet][] = [
  ['nothing at all', { ledger: [] }, { lead: () => t('band.idle'), none: () => t('work.empty'), mood: sleepy }],
  ['open work that nobody does', {}, { lead: () => t('band.stalled', { n: 1 }), button: true, none: () => t('work.none'), mood: sleepy }],
  ['a command the PM left on for an hour', { pm: left(60) }, { lead: () => t('band.stalled', { n: 1 }), button: true, none: () => t('work.none'), mood: sleepy }],
  ['a command the PM left a moment ago', { pm: left(5) }, { lead: () => t('band.pm'), none: () => t('band.pm'), mood: awake }],
  ['the PM itself', { isWorking: true, pm: { turnStartedAt: NOW - MINUTE } }, { lead: () => t('band.pm'), none: () => t('band.pm'), mood: awake }],
  ['the tests on GitHub', { ledger: [item(9, 'shop', 's1', qa('pass'))], chats: [chat('s1', 5)], tracks: { s1: track('s1', 'Acme', 5, CI) } }, { lead: () => t('band.ci'), rows: [() => t('work.step.waitingCi')], mood: awake }],
  ['the tests on GitHub, and its check is still to come', { ledger: [item(9, 'shop', 's1')], chats: [chat('s1', 5)], tracks: { s1: track('s1', 'Acme', 5, CI) } }, { lead: () => t('band.ci'), rows: [() => t('work.step.waitingQa')], mood: awake }],
  ['an item waits for the person', { ledger: [item(9, 'shop', 's1')], chats: [chat('s1', 5)], tracks: { s1: track('s1', 'Acme', 5, { ask: 'Acme?' }) } }, { lead: () => `${t('band.idle')}${t('band.joiner')}${t('band.waiting', { n: 1 })}`, rows: [() => t('work.step.asking')], mood: () => t('band.mood.restless', { n: 1 }) }],
  ['the quota is used up', { meter: OUT }, { lead: () => t('band.idle'), none: () => t('work.none'), mood: sleepy }],
  ['an agent that was cut off', { ledger: [item(9, 'shop', 'agent:a')], agents: [agent('a', 'T-9 shop', 9, { state: 'lost', endedAt: NOW - 20 * MINUTE })] }, { lead: () => t('band.stalled', { n: 1 }), button: true, rows: [() => t('work.step.stopped')], mood: () => t('band.mood.sick', { n: 1 }) }],
  ['a server an owner chat left on', { ledger: [item(9, 'shop', 's1')], chats: [chat('s1', 90)], tracks: { s1: track('s1', 'Acme', 90, left(90)) } }, { lead: () => t('band.stalled', { n: 1 }), button: true, rows: [() => t('work.step.begun')], mood: sleepy }],
  ['just reopened, an item without an owner', { isUnsure: true, agents: [agent('a', 'T-9 shop', 9)] }, { lead: () => t('band.unsure'), none: () => t('band.unsure'), mood: () => t('band.unsure') }],
  ['just reopened, an item of an agent', { isUnsure: true, ledger: [item(9, 'shop', 'agent:a')], agents: [agent('a', 'T-9 shop', 9)] }, { lead: () => t('band.unsure'), rows: [() => t('work.step.begun')], mood: () => t('band.unsure') }],
  ['just reopened, no open item', { isUnsure: true, ledger: [], agents: [agent('a', 'Tidy', null)] }, { lead: () => t('band.unsure'), none: () => t('band.unsure'), mood: () => t('band.unsure') }],
]
for (const lang of LANGS)
  for (const [name, world, of] of NOT)
    test(`one story, not at work: ${name} (T-286, ${lang})`, async () => {
      setLang(lang)
      const said = await told(world)
      const rows = of.rows ?? []
      expect([said.lead, said.doing, said.button]).toEqual([of.lead(), '', !!of.button])
      expect([said.doingCount, said.none, said.rows.length]).toEqual([`${t('work.doing')}${rows.length}`, of.none?.() ?? '', rows.length])
      rows.forEach((word, i) => expect(said.rows[i]).toContain(word()))
      // No row says that somebody is at it, in the words of those that do.
      for (const row of said.rows) expect(row).not.toContain(`${plain()}${t('items.joiner')}`)
      expect(said.mood).toContain(of.mood())
      expect(said.alt).not.toContain(t('organism.mood.thriving'))
      if (world.isUnsure) for (const words of [said.lead, said.list, said.mood, said.alt]) for (const no of [t('band.idle'), t('work.none'), t('organism.why.sleepy'), t('organism.agent.running')]) expect(words).not.toContain(no)
    })

test('the row of one without an item opens to what it is at, and an item\'s to all that are at it (T-286)', async () => {
  setLang('zh-TW')
  const one = await told({ ledger: [], agents: [agent('a', 'Tidy the Acme pages', null)] })
  await one.pane.press('row:agent:a')
  expect((await one.p.pane()).has('agent:a')).toBe(true)
  const two = await told({ agents: [agent('a', 'T-9 shop', 9), agent('b', 'T-9 words', 9)] })
  await two.pane.press(`ledger:${KEY}:9`)
  const open = await two.p.pane()
  expect([open.has('agent:a'), open.has('agent:b')]).toEqual([true, true])
})

test('in a narrow band the percent and its word stay in one piece (T-286)', async () => {
  setLang('en')
  const part = (await pretend().band({ bodyColumns: 30 })).find('band:percent')
  expect([part?.props?.flexShrink, JSON.stringify(part).includes('"truncate-end"')]).toEqual([0, true])
})

test('a number named only to compare with is not what is worked on (T-286)', async () => {
  setLang('en')
  const said = await told({ agents: [agent('a', 'Tidy the cart as T-9 did', null)] })
  expect(said.doing).toContain('Tidy the cart')
  expect(said.waiting).toBe(true)
})
