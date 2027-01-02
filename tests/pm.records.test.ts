// The mod's tests on closing items and on the setup card where a record cannot be read or is not loaded. The others are
// in the other pm*.test.ts.
import { expect, mock } from 'claude-code/testing'

import { projectKey } from '../hooks/sessions'
import { handoverMarker, withAutoCompact } from '../hooks/context'
import { ZH, PROJECT, test, NOW, DIR, track, norm, quotaWorld, START, SOUND, A_ITEM, PROJECT_FILE, damagedWorld, HOUR, during, CORE_DIR, world, wholeBoard, howMany, WITH_PM, PANE_PROPS } from './pm.shared'
import type { Files, Counts } from './pm.shared'

// ── T-126 (12): a settings.local.json that is not UTF-8 ──

for (const [lang, opts] of [['zh', ZH], ['en', { options: { language: 'en' } }]] as const) {
  const SETTINGS = `${PROJECT.replace(/\\/g, '/')}/.claude/settings.local.json`
  // "Acme 規則" in Big5 and in UTF-16, and as the engine's fs reads each as text: U+FFFD where the bytes are no UTF-8.
  const big5 = '{\n  "note": "Acme \xb3\x57\xab\x68"\n}\n'
  const utf16 = `\xff\xfe${[...'{\n  "note": "Acme"\n}\n'].map(c => `${c}\0`).join('')}`
  const asText = (bytes: string) => bytes.replace(/[\x80-\xff]/g, '\uFFFD')
  const words = lang === 'zh' ? /(.+?) 不是用 UTF-8 編碼存的.*沒有改它.*另存新檔.*再按一次/ : /(\S+) is not saved as UTF-8 .*left as it is.*"Save as".*press the button again/
  const pane = { plugin: 'project-pm', surface: 'desktop', component: 'Pane', requestId: 'project-pm', props: { title: 'PM', isFocused: false, bodyColumns: 60, placement: 'dock', scroll: { offset: 0, bodyRows: 120 } } }

  for (const [name, bytes] of [['Big5', big5], ['UTF-16', utf16]] as const) {
    for (const use of ['set', 'undo'] as const) {
      test(`T-126 (${lang}): the compaction button writes nothing (${use}) where settings.local.json is ${name}, and says what to do`, opts, async ($, on) => {
        const before = '{\n  "note": "Acme"\n}\n'
        const mineNow = use === 'set' ? { selfHandoff: { tokens: 320_000, askedAt: NOW - 60_000, failedAt: NOW - 30_000 } } : { autoCompactSet: { path: SETTINGS, before, at: NOW - 60_000 } }
        const files: Files = new Map([[SETTINGS, asText(bytes)], [`${DIR}/sessions/local_pm.json`, JSON.stringify(track('local_pm', mineNow))]])
        const counts: Counts = { reads: 0, calls: [], writes: [], read: e => (norm(e.path) === SETTINGS && (e as { as?: string }).as === 'bytes' ? { base64: btoa(bytes) } : undefined) }
        const { clock, mine } = quotaWorld($, on, 'local_pm', files, { counts })
        await $.session.start(START)
        await clock.advance(400)
        const ui = await $.ui.mount(pane as never)
        if (use === 'undo') await ui.press({ key: 'tab:settings' })
        await ui.press({ key: `autocompact:${use}` })
        const said = (await ui.findAll({ type: 'Text' })).map(one => String(one.text ?? '')).join('\n')
        expect(said).toMatch(words)
        expect(said).toContain(SETTINGS)
        expect(counts.writes!.map(norm)).not.toContain(SETTINGS)
        expect(files.get(SETTINGS)).toBe(asText(bytes))
        expect(!!mine().autoCompactSet).toBe(use === 'undo')
        await ui.unmount()
      })
    }
  }

  test(`T-126 (${lang}): the sign U+FFFD itself, in a settings.local.json that is UTF-8, does not stop the button`, opts, async ($, on) => {
    const whole = '{\n  "note": "Acme \uFFFD 規則"\n}\n'
    const files: Files = new Map([[SETTINGS, whole], [`${DIR}/sessions/local_pm.json`, JSON.stringify(track('local_pm', { selfHandoff: { tokens: 320_000, askedAt: NOW - 60_000, failedAt: NOW - 30_000 } }))]])
    const utf8 = unescape(encodeURIComponent(whole))
    const { clock } = quotaWorld($, on, 'local_pm', files, { counts: { reads: 0, calls: [], read: e => (norm(e.path) === SETTINGS && (e as { as?: string }).as === 'bytes' ? { base64: btoa(utf8) } : undefined) } })
    await $.session.start(START)
    await clock.advance(400)
    const ui = await $.ui.mount(pane as never)
    await ui.press({ key: 'autocompact:set' })
    expect(JSON.parse(files.get(SETTINGS)!)).toEqual({ note: 'Acme \uFFFD 規則', autoCompactWindow: 300_000 })
    await ui.unmount()
  })
}

// ── T-120: what the QA of 1.7.1 left to follow ──

for (const [lang, opts] of [['zh', ZH], ['en', { options: { language: 'en' } }]] as const) {
  const SETTINGS = `${PROJECT.replace(/\\/g, '/')}/.claude/settings.local.json`
  const before = '{\n  "permissions": {\n    "allow": ["Bash(npm test)"]\n  }\n}\n'
  const set = withAutoCompact(before, 300_000)!
  for (const [name, bytes, words] of [
    ['cannot be opened', set, lang === 'zh' ? /沒有復原：現在打不開 (.+?)（.+?）.*沒有改它.*再按一次/ : /It was not undone: (.+?) cannot be opened right now \(.+?\).*left as it is.*press the button again/],
    ['is cut off', set.slice(0, 40), lang === 'zh' ? /沒有復原：讀不懂 (.+?) 的內容（.*沒有改它.*再按一次/ : /It was not undone: (.+?) cannot be understood \(.*left as it is.*press the button again/],
    ['cannot be written', set, lang === 'zh' ? /沒有復原：.*fs\.write/ : /It was not undone: .*fs\.write/],
  ] as const) {
    test(`T-120 (${lang}): the undo of the compaction button says it undid nothing where settings.local.json ${name}, and can be tried again`, opts, async ($, on) => {
      const files: Files = new Map([[SETTINGS, bytes]])
      files.set(`${DIR}/sessions/local_pm.json`, JSON.stringify(track('local_pm', { autoCompactSet: { path: SETTINGS, before, at: NOW - 60_000 } })))
      let isHeld = true
      const counts: Counts = {
        reads: 0,
        calls: [],
        writes: [],
        read: e => {
          if (isHeld && name === 'cannot be opened' && norm(e.path) === SETTINGS) throw new Error('EBUSY: resource busy')

          return undefined
        },
      }
      const put = files.set.bind(files)
      Object.defineProperty(files, 'set', {
        value: (path: string, text: string) => {
          if (isHeld && name === 'cannot be written' && path === SETTINGS) throw new Error('ENOSPC: no space left')

          return put(path, text)
        },
      })
      const { clock, mine } = quotaWorld($, on, 'local_pm', files, { counts })
      await $.session.start(START)
      await clock.advance(400)
      const ui = await $.ui.mount({ plugin: 'project-pm', surface: 'desktop', component: 'Pane', requestId: 'project-pm', props: { title: 'PM', isFocused: false, bodyColumns: 60, placement: 'dock', scroll: { offset: 0, bodyRows: 120 } } } as never)
      await ui.press({ key: 'tab:settings' })
      await ui.press({ key: 'autocompact:undo' })
      const said = (await ui.findAll({ type: 'Text' })).map(one => String(one.text ?? '')).join('\n')
      expect(said).toMatch(words)
      if (name !== 'cannot be written') expect(norm(words.exec(said)![1]!)).toBe(SETTINGS)
      // Said as what went wrong, in the pane's color for it.
      expect((await ui.find({ key: 'notice' }))!.props).toMatchObject({ borderColor: 'error' })
      expect(files.get(SETTINGS)).toBe(bytes)
      expect(mine().autoCompactSet).toMatchObject({ path: SETTINGS, before })
      // It can be read and written again: the file is back, byte for byte.
      isHeld = false
      files.set(SETTINGS, set)
      await clock.advance(400)
      await ui.press({ key: 'autocompact:undo' })
      expect(files.get(SETTINGS)).toBe(before)
      expect(mine().autoCompactSet).toBeUndefined()
      await ui.unmount()
    })
  }

  test(`T-120 (${lang}): the undo of the compaction button is done where settings.local.json is gone`, opts, async ($, on) => {
    const files: Files = new Map([[`${DIR}/sessions/local_pm.json`, JSON.stringify(track('local_pm', { autoCompactSet: { path: SETTINGS, before: null, at: NOW - 60_000 } }))]])
    const { clock, mine } = quotaWorld($, on, 'local_pm', files)
    await $.session.start(START)
    await clock.advance(400)
    const ui = await $.ui.mount({ plugin: 'project-pm', surface: 'desktop', component: 'Pane', requestId: 'project-pm', props: { title: 'PM', isFocused: false, bodyColumns: 60, placement: 'dock', scroll: { offset: 0, bodyRows: 120 } } } as never)
    await ui.press({ key: 'tab:settings' })
    await ui.press({ key: 'autocompact:undo' })
    expect((await ui.findAll({ type: 'Text' })).map(one => String(one.text ?? '')).join('\n')).toContain(lang === 'zh' ? '已復原' : 'Undone')
    expect(files.has(SETTINGS)).toBe(false)
    expect(mine().autoCompactSet).toBeUndefined()
    await ui.unmount()
  })
}

for (const [lang, opts] of [['zh', ZH], ['en', { options: { language: 'en' } }]] as const) {
  const MINE = `${DIR}/sessions/local_pm.json`
  const agent = (state: string) => ({ id: 'a1', description: 'T-01 Acme coupon field', item: 1, type: 'general-purpose', isolated: true, state, startedAt: NOW - 600_000 })
  const own = JSON.stringify(track('local_pm', { agents: [agent('running')] }))
  const PROJECT_WITH = JSON.stringify({ ...JSON.parse(SOUND), pmId: 'local_pm', nextId: 2, ledger: [{ ...A_ITEM, status: 'open' }] })
  const CLOSE = { action: 'update', id: 1, status: 'done', qa: 'pass', qa_by: 'agent:q1' }
  const statusNow = (files: Files) => JSON.parse(files.get(PROJECT_FILE)!).ledger[0].status

  test(`T-120 (${lang}): an agent's item is not closed while the PM's own record cannot be opened, and why is said`, opts, async ($, on) => {
    const files: Files = new Map([[PROJECT_FILE, PROJECT_WITH], [MINE, JSON.stringify(track('local_pm', { agents: [agent('done')] }))]])
    let isShut = true
    const { clock, start, tool } = damagedWorld($, on, files, {
      read: e => {
        if (isShut && norm(e.path) === MINE) throw new Error('EBUSY: resource busy')

        return undefined
      },
    })
    await start()
    await clock.advance(2_000)
    expect(await tool('ledger', CLOSE)).toMatch(lang === 'zh' ? /無法將 T-01 標記為完成：無法確認負責的 Agent（a1）交付了沒有：.*local_pm\.json 現在打不開（.*fs\.read）.*再試/ : /Cannot mark T-01 done: whether its agent \(a1\) has delivered cannot be told: .*local_pm\.json, cannot be opened right now \(.*fs\.read\).*Try again/)
    expect(statusNow(files)).toBe('open')
    // It opens again: the agent is found done, and the close goes through.
    isShut = false
    await tool('ledger', CLOSE)
    expect(statusNow(files)).toBe('done')
  })

  for (const [name, bytes] of [['empty', ''], ['cut off', own.slice(0, 150)]] as const) {
    test(`T-120 (${lang}): an agent's item is not closed where the PM's own record was damaged (${name}), unless the person has it forced`, opts, async ($, on) => {
      const files: Files = new Map([[PROJECT_FILE, PROJECT_WITH], [MINE, bytes]])
      const { clock, start, tool, kept } = damagedWorld($, on, files)
      await start()
      await clock.advance(2_000)
      expect(kept().length).toBe(1)
      const words = lang === 'zh' ? /無法將 T-01 標記為完成：無法確認負責的 Agent（a1）交付了沒有：.*壞掉過.*local_pm\.json\.damaged-/ : /Cannot mark T-01 done: whether its agent \(a1\) has delivered cannot be told: .*was damaged.*local_pm\.json\.damaged-/
      expect(await tool('ledger', CLOSE)).toMatch(words)
      expect(statusNow(files)).toBe('open')
      await tool('ledger', { ...CLOSE, force: true, note: 'Acme said it is merged' })
      expect(statusNow(files)).toBe('done')
    })
  }

  test(`T-136 (${lang}): a close refused over the PM's own damaged record says what to do once its work was looked at`, opts, async ($, on) => {
    const files: Files = new Map([[PROJECT_FILE, PROJECT_WITH], [MINE, own.slice(0, 150)]])
    const { clock, start, tool } = damagedWorld($, on, files)
    await start()
    await clock.advance(2_000)
    expect(await tool('ledger', CLOSE)).toContain(lang === 'zh' ? '看成果是不是已經合併進專案，再把負責人（owner）改成另一個 Session 或 Agent，或在使用者同意後強制結案。' : 'to see whether its work is merged into the project, then name another session or agent as its owner, or force the close once the user agrees.')
  })

  test(`T-120 (${lang}): an agent's item is not closed while the damaged record cannot be kept either`, opts, async ($, on) => {
    const files: Files = new Map([[PROJECT_FILE, PROJECT_WITH], [MINE, own.slice(0, 150)]])
    const set = files.set.bind(files)
    Object.defineProperty(files, 'set', {
      value: (path: string, text: string) => {
        if (path.includes('.damaged-')) throw new Error('ENOSPC: no space left')

        return set(path, text)
      },
    })
    const { clock, start, tool, kept } = damagedWorld($, on, files)
    await start()
    await clock.advance(2_000)
    expect(await tool('ledger', CLOSE)).toMatch(lang === 'zh' ? /壞掉過.*local_pm\.json/ : /was damaged.*local_pm\.json/)
    expect(kept()).toEqual([])
    expect(statusNow(files)).toBe('open')
  })

  test(`T-120 (${lang}): an agent's item is not closed where the PM's own record was damaged a month ago`, opts, async ($, on) => {
    const aside = `${MINE}.damaged-${NOW - 30 * 24 * HOUR}-0a1b2c`
    const files: Files = new Map([[PROJECT_FILE, PROJECT_WITH], [MINE, JSON.stringify(track('local_pm', {}))], [aside, own.slice(0, 150)]])
    const { clock, start, tool } = damagedWorld($, on, files)
    await start()
    await clock.advance(2_000)
    expect(await tool('ledger', CLOSE)).toContain(aside)
    expect(statusNow(files)).toBe('open')
  })

  test(`T-120 (${lang}): an agent let go of a sound record still does not hold the close`, opts, async ($, on) => {
    const files: Files = new Map([[PROJECT_FILE, PROJECT_WITH], [MINE, JSON.stringify(track('local_pm', {}))]])
    const { clock, start, tool } = damagedWorld($, on, files)
    await start()
    await clock.advance(2_000)
    await tool('ledger', CLOSE)
    expect(statusNow(files)).toBe('done')
  })

  for (const [name, bytes] of [['cannot be opened', JSON.stringify(track('local_pm', { selfHandoff: { at: NOW, tokens: 320_000, to: 'local_new' } }))], ['is damaged', own.slice(0, 150)]] as const) {
    test(`T-120 (${lang}): a hand-over says so where the old PM's record ${name}, and what to do`, opts, async ($, on) => {
      const files: Files = new Map([[MINE, bytes]])
      const toasts: string[] = []
      on('ui.toast', ($, e) => {
        toasts.push(e.text)

        return { value: undefined }
      })
      const { clock } = quotaWorld($, on, 'local_new', files, {
        counts: {
          reads: 0,
          calls: [],
          read: e => {
            if (name === 'cannot be opened' && norm(e.path) === MINE) throw new Error('EBUSY: resource busy')

            return undefined
          },
        },
      })
      await during(clock, $.session.start(START))
      await during(clock, $.prompt.submit({ text: `${handoverMarker('local_pm')} 你是「Acme 商店後台」的 PM，先讀交接筆記。` } as never) as Promise<unknown>)
      await clock.advance(20_000)
      expect(toasts).toEqual([])
      for (let i = 0; i < 6; i++) await clock.advance(10_000)
      expect(toasts.length).toBe(1)
      expect(toasts[0]).toContain('sessions/local_pm.json')
      expect(toasts[0]).toMatch(lang === 'zh' ? /交接沒有完成.*(現在打不開（.*fs\.read）|壞掉了).*\/pm/ : /The hand-over .*did not go through.*(cannot be opened right now \(.*fs\.read\)|is damaged).*\/pm/)
      expect(JSON.parse(files.get(PROJECT_FILE)!).pmId).toBe('local_pm')
      expect(files.get(MINE)).toBe(bytes)
    })
  }
}

// ── An agent's item closed by another session than the PM that started it (T-122) ──

for (const [lang, opts] of [['zh', ZH], ['en', { options: { language: 'en' } }]] as const) {
  const MINE = `${DIR}/sessions/local_pm.json`
  const HELD = `${DIR}/sessions/local_boss.json`
  const agent = (more: object) => ({ id: 'a1', description: 'T-01 Acme coupon field', item: 1, type: 'general-purpose', isolated: true, startedAt: NOW - 600_000, ...more })
  const heldBy = (...agents: object[]) => JSON.stringify(track('local_boss', { agents }))
  const RUNNING = heldBy(agent({ state: 'running' }))
  const DONE = heldBy(agent({ state: 'done', endedAt: NOW - 60_000 }))
  /** An item of the agent's that has passed its QA, in a project whose PM is `pmId`. */
  const projectOf = (pmId: string | null, more: object = {}) =>
    JSON.stringify({ ...JSON.parse(SOUND), pmId, nextId: 2, ledger: [{ ...A_ITEM, status: 'open', qa: { result: 'pass', by: 'agent:q1', at: NOW - 30_000, note: '' } }], ...more })
  const CLOSE = { action: 'update', id: 1, status: 'done' }
  const statusNow = (files: Files) => JSON.parse(files.get(PROJECT_FILE)!).ledger[0].status
  const isRunning = lang === 'zh' ? /無法將 T-01 標記為完成：負責的 Agent「T-01 Acme coupon field」執行中/ : /Cannot mark T-01 done: its agent "T-01 Acme coupon field" is Running/

  test(`T-122 (${lang}): a session that is not the PM does not close an agent's item the PM's record says is running`, opts, async ($, on) => {
    const files: Files = new Map([[PROJECT_FILE, projectOf('local_boss')], [HELD, RUNNING]])
    const { clock, start, tool } = damagedWorld($, on, files)
    await start()
    await clock.advance(2_000)
    expect(await tool('ledger', CLOSE)).toMatch(isRunning)
    expect(statusNow(files)).toBe('open')
    files.set(HELD, DONE)
    await tool('ledger', CLOSE)
    expect(statusNow(files)).toBe('done')
  })

  for (const [name, bytes, aside] of [['cannot be opened', RUNNING, null], ['is cut off', RUNNING.slice(0, 120), null], ['was damaged once', heldBy(), `${HELD}.damaged-${NOW - 30 * 24 * HOUR}-0a1b2c`]] as const) {
    test(`T-122 (${lang}): nor where the PM's record ${name}, and it says which file`, opts, async ($, on) => {
      const files: Files = new Map([[PROJECT_FILE, projectOf('local_boss')], [HELD, bytes]])
      if (aside) files.set(aside, RUNNING.slice(0, 120))
      const { clock, start, tool } = damagedWorld($, on, files, {
        read: e => {
          if (name === 'cannot be opened' && norm(e.path) === HELD) throw new Error('EBUSY: resource busy')

          return undefined
        },
      })
      await start()
      await clock.advance(2_000)
      const said = await tool('ledger', CLOSE)
      expect(said).toMatch(lang === 'zh' ? /無法將 T-01 標記為完成：無法確認負責的 Agent（a1）交付了沒有：/ : /Cannot mark T-01 done: whether its agent \(a1\) has delivered cannot be told: /)
      expect(said).toContain(aside ?? 'local_boss.json')
      expect(statusNow(files)).toBe('open')
      expect(files.get(HELD)).toBe(bytes)
    })
  }

  // Sound JSON that names no session holds nothing of the PM's either: what it held is lost.
  for (const bytes of ['{}', '{"title":"Acme PM"}']) {
    for (const pmId of ['local_pm', 'local_boss'] as const) {
      test(`T-127 (${lang}): an agent's item is not closed where the record of a desktop PM holds nothing of it, ${bytes}, and it says which file (PM: ${pmId})`, opts, async ($, on) => {
        const file = `${DIR}/sessions/${pmId}.json`
        const files: Files = new Map([[PROJECT_FILE, projectOf(pmId)], [file, bytes]])
        const { clock, start, tool, toasts, kept } = damagedWorld($, on, files)
        await start()
        await clock.advance(2_000)
        const said = await tool('ledger', CLOSE)
        expect(said).toMatch(lang === 'zh' ? /無法將 T-01 標記為完成：無法確認負責的 Agent（a1）交付了沒有：.*壞掉過/ : /Cannot mark T-01 done: whether its agent \(a1\) has delivered cannot be told: .*was damaged/)
        expect(said).toContain(file)
        expect(statusNow(files)).toBe('open')
        // Its own session keeps it under another name, says so and begins a new one; another's only reads it.
        expect(kept().map(path => files.get(path))).toEqual(pmId === 'local_pm' ? [bytes] : [])
        expect(toasts.filter(text => text.includes(file)).length).toBe(pmId === 'local_pm' ? 1 : 0)
        if (pmId === 'local_pm') expect(JSON.parse(files.get(file)!).id).toBe('local_pm')
        else expect(files.get(file)).toBe(bytes)
        expect([...files.keys()].filter(path => path.endsWith('/undefined.json'))).toEqual([])
      })
    }
  }

  // One of a desktop PM's with an id but no list of steps is no whole record: the agents it held are not known (T-135).
  for (const pmId of ['local_pm', 'local_boss'] as const) {
    test(`T-135 (${lang}): an agent's item is not closed where the record of a desktop PM holds an id alone, and it says which file (PM: ${pmId})`, opts, async ($, on) => {
      const file = `${DIR}/sessions/${pmId}.json`
      const files: Files = new Map([[PROJECT_FILE, projectOf(pmId)], [file, JSON.stringify({ id: pmId })]])
      const { clock, start, tool } = damagedWorld($, on, files)
      await start()
      await clock.advance(2_000)
      const said = await tool('ledger', CLOSE)
      expect(said).toMatch(lang === 'zh' ? /無法將 T-01 標記為完成：無法確認負責的 Agent（a1）交付了沒有：.*壞掉過/ : /Cannot mark T-01 done: whether its agent \(a1\) has delivered cannot be told: .*was damaged/)
      expect(said).toContain(file)
      expect(statusNow(files)).toBe('open')
    })
  }

  for (const pmId of ['local_boss', 'claude-code:acme', null]) {
    test(`T-122 (${lang}): an agent nobody has a record of holds nothing, whoever closes its item (PM: ${pmId})`, opts, async ($, on) => {
      const files: Files = new Map([[PROJECT_FILE, projectOf(pmId)], [HELD, heldBy(agent({ id: 'a2', state: 'running' }))]])
      const { clock, start, tool } = damagedWorld($, on, files)
      await start()
      await clock.advance(2_000)
      await tool('ledger', CLOSE)
      expect(statusNow(files)).toBe('done')
    })
  }

  // The PM works in a terminal: its record is the core's.
  const BOSS = `${CORE_DIR}/actors/${encodeURIComponent('claude-code:boss')}.json`
  const actorWith = (...agents: object[]) => JSON.stringify({ id: 'claude-code:boss', tool: 'claude-code', title: 'Acme PM', cwd: PROJECT, lastSeenAt: NOW, agents })
  const RUNS = actorWith(agent({ state: 'running' }))
  for (const [name, bytes] of [['cannot be opened', RUNS], ['is cut off', RUNS.slice(0, 80)], ['is empty', ''], ['holds nothing of it', '{}']] as const) {
    test(`T-126 (${lang}): an agent's item is not closed where the record of a PM in a terminal ${name}, and it says which file`, opts, async ($, on) => {
      const files: Files = new Map([[PROJECT_FILE, projectOf('claude-code:boss')], [BOSS, bytes]])
      let isShut = name === 'cannot be opened'
      const { clock, start, tool } = damagedWorld($, on, files, {
        read: e => {
          if (isShut && norm(e.path) === BOSS) throw new Error('EBUSY: resource busy')

          return undefined
        },
      })
      await start()
      await clock.advance(2_000)
      const said = await tool('ledger', CLOSE)
      expect(said).toMatch(lang === 'zh' ? /無法將 T-01 標記為完成：無法確認負責的 Agent（a1）交付了沒有：/ : /Cannot mark T-01 done: whether its agent \(a1\) has delivered cannot be told: /)
      expect(said).toContain(BOSS)
      expect(said).toMatch(isShut ? (lang === 'zh' ? /現在打不開（.*fs\.read/ : /cannot be opened right now \(.*fs\.read/) : lang === 'zh' ? /壞掉過.*worktree 或分支/ : /was damaged.*worktree or branch/)
      expect(statusNow(files)).toBe('open')
      expect(files.get(BOSS)).toBe(bytes)
      // It reads, and has the agent: the close goes by that.
      isShut = false
      files.set(BOSS, RUNS)
      expect(await tool('ledger', CLOSE)).toMatch(isRunning)
      expect(statusNow(files)).toBe('open')
      files.set(BOSS, actorWith(agent({ state: 'done', endedAt: NOW - 60_000 })))
      await tool('ledger', CLOSE)
      expect(statusNow(files)).toBe('done')
    })
  }

  test(`T-126 (${lang}): a damaged record of a PM in a terminal, kept beside one that reads, holds no agent's item`, opts, async ($, on) => {
    const files: Files = new Map([[PROJECT_FILE, projectOf('claude-code:boss')], [BOSS, actorWith()], [`${BOSS}.damaged-${NOW}-0a1b2c`, RUNS.slice(0, 80)]])
    const { clock, start, tool } = damagedWorld($, on, files)
    await start()
    await clock.advance(2_000)
    await tool('ledger', CLOSE)
    expect(statusNow(files)).toBe('done')
  })

  test(`T-126 (${lang}): another session's damaged record of the core's holds no agent's item of a PM in a terminal`, opts, async ($, on) => {
    const other = `${CORE_DIR}/actors/${encodeURIComponent('claude-code:boss2')}.json`
    const files: Files = new Map([[PROJECT_FILE, projectOf('claude-code:boss')], [BOSS, actorWith()], [other, RUNS.slice(0, 80)], [`${other}.damaged-${NOW}-0a1b2c`, '']])
    const { clock, start, tool } = damagedWorld($, on, files)
    await start()
    await clock.advance(2_000)
    await tool('ledger', CLOSE)
    expect(statusNow(files)).toBe('done')
  })

  test(`T-122 (${lang}): the PM after a hand-over does not close the item of an agent the PM before it left running, unless the person has it forced`, opts, async ($, on) => {
    const files: Files = new Map([[PROJECT_FILE, projectOf('local_pm')], [HELD, RUNNING]])
    const { clock, start, tool } = damagedWorld($, on, files)
    await start()
    await clock.advance(2_000)
    const said = await tool('ledger', CLOSE)
    expect(said).toMatch(isRunning)
    expect(said).toMatch(lang === 'zh' ? /前一位 PM 的紀錄.*worktree 或分支/ : /the record of the PM before this one.*worktree or branch/)
    expect(statusNow(files)).toBe('open')
    await tool('ledger', { ...CLOSE, force: true, note: 'Acme said it is merged' })
    expect(statusNow(files)).toBe('done')
  })

  test(`T-122 (${lang}): the PM after a hand-over closes the item of an agent that was done, and of one whose commit is merged since`, opts, async ($, on) => {
    const files: Files = new Map([[PROJECT_FILE, projectOf('local_pm')], [HELD, heldBy(agent({ state: 'verify', commit: '3fa1c2e', endedAt: NOW - 60_000 }))]])
    let isMerged = false
    const clock = mock.clock(on, { now: NOW })
    world(on, 'local_pm', files, [], argv => (argv[1] === 'merge-base' ? { exitCode: isMerged && argv.includes('3fa1c2e') ? 0 : 1, stdout: '' } : argv[1] === 'cherry' ? { exitCode: 0, stdout: '+ 3fa1c2e' } : null))
    await during(clock, $.session.start(START))
    const close = async () => String(((await during(clock, $.tool.call({ tool: 'mcp__project-pm__ledger', ...CLOSE } as never))) as { result?: unknown }).result)
    expect(await close()).toMatch(lang === 'zh' ? /負責的 Agent「T-01 Acme coupon field」待驗收。這是前一位 PM 的紀錄/ : /its agent "T-01 Acme coupon field" is To verify, by the record of the PM before this one/)
    expect(statusNow(files)).toBe('open')
    isMerged = true
    await close()
    expect(statusNow(files)).toBe('done')
    files.set(PROJECT_FILE, projectOf('local_pm'))
    files.set(HELD, DONE)
    isMerged = false
    await close()
    expect(statusNow(files)).toBe('done')
  })

  const SOUND_MINE = JSON.stringify(track('local_pm', {}))
  // [what is there, the PM's own record, the old PM's, is the item awaiting QA, what the board says of it]
  const CASES = [
    ["the PM's own record was damaged", RUNNING.slice(0, 120), null, false, /local_pm\.json\.damaged-/],
    ['the PM before it left the agent running', SOUND_MINE, RUNNING, false, lang === 'zh' ? /前一位 PM 的紀錄/ : /the PM before this one/],
    ['the PM before it left a commit to merge', SOUND_MINE, heldBy(agent({ state: 'verify', commit: '3fa1c2e', endedAt: NOW - 60_000 })), true, lang === 'zh' ? /前一位 PM 的紀錄/ : /the PM before this one/],
    ['the PM before it left the agent done', SOUND_MINE, DONE, true, null],
    ['nobody has a record of the agent', SOUND_MINE, null, true, null],
  ] as const
  for (const [name, mine, held, isAwaiting, says] of CASES) {
    test(`T-122 (${lang}): the board and the pane count an agent's item as ${isAwaiting ? 'awaiting QA' : 'not delivered'} where ${name}`, opts, async ($, on) => {
      const files: Files = new Map([[PROJECT_FILE, projectOf('local_pm', { ledger: [{ ...A_ITEM, status: 'open' }] })], [MINE, mine], ...(held ? [[HELD, held] as const] : [])])
      const { clock, start, tool } = damagedWorld($, on, files)
      await start()
      await clock.advance(2_000)
      const board = await tool('board', {})
      const lines = board.split('\n').filter(line => line.startsWith(lang === 'zh' ? '- [Agent 待確認] 工作項目 T-01「Acme coupon field」：' : '- [Agent to check] Work item T-01 "Acme coupon field": '))
      expect(lines.length).toBe(says ? 1 : 0)
      if (says) expect(lines[0]).toMatch(says)
      expect(board.includes(lang === 'zh' ? '- [待 QA] T-01' : '- [Awaiting QA] T-01')).toBe(isAwaiting)
      const ui = await $.ui.mount({ plugin: 'project-pm', surface: 'desktop', component: 'Pane', requestId: 'project-pm', props: { title: 'PM', isFocused: false, bodyColumns: 44, placement: 'dock', scroll: { offset: 0, bodyRows: 60 } } } as never)
      const { all: texts, rows } = await wholeBoard(ui)
      await ui.unmount()
      expect(texts).toContain('Acme coupon field')
      expect([howMany(rows, lang === 'zh' ? '待 QA' : 'awaiting QA'), texts.includes(lang === 'zh' ? '等待驗收' : 'Waiting for QA')]).toEqual([isAwaiting ? 1 : 0, isAwaiting])
    })
  }
}

// ── The undo of the compaction button where this session's own record is not loaded (T-122) ──

for (const [lang, opts] of [['zh', ZH], ['en', { options: { language: 'en' } }]] as const) {
  test(`T-122 (${lang}): the undo of the compaction button says it undid nothing while this session's own record cannot be opened, and can be tried again`, opts, async ($, on) => {
    const MINE = `${DIR}/sessions/local_pm.json`
    const SETTINGS = `${PROJECT.replace(/\\/g, '/')}/.claude/settings.local.json`
    const before = '{\n  "model": "opus"\n}\n'
    const set = withAutoCompact(before, 300_000)!
    const files: Files = new Map([[SETTINGS, set], [MINE, JSON.stringify(track('local_pm', { report: { status: 'done', summary: 'Acme' }, reportAt: NOW - 60_000, autoCompactSet: { path: SETTINGS, before, at: NOW - 60_000 } }))]])
    // Which reads of the record another program lets through.
    let isOpen = (_look: number) => false
    let looks = 0
    const counts: Counts = {
      reads: 0,
      calls: [],
      sessions: WITH_PM,
      // The round reads this chat's own record only where the list holds it, as the app's never does (T-298).
      isSelfListed: true,
      read: e => {
        if (norm(e.path) === MINE && !isOpen(++looks)) throw new Error('EBUSY: resource busy')

        return undefined
      },
    }
    const { clock, mine } = quotaWorld($, on, 'local_pm', files, { counts })
    on('ui.log', () => ({ value: undefined }))
    // It is held as this session starts, and at the next poll through the session's own look at it (four reads); the
    // round after that look, which the pane is drawn from, reads it.
    await during(clock, $.session.start(START))
    looks = 0
    isOpen = look => look === 5
    await clock.advance(31_000)
    await clock.advance(2_000)
    const ui = await $.ui.mount({ plugin: 'project-pm', surface: 'desktop', component: 'Pane', requestId: 'project-pm', props: { title: 'PM', isFocused: false, bodyColumns: 60, placement: 'dock', scroll: { offset: 0, bodyRows: 120 } } } as never)
    isOpen = () => false
    await ui.press({ key: 'tab:settings' })
    await during(clock, ui.press({ key: 'autocompact:undo' }))
    const said = (await ui.findAll({ type: 'Text' })).map(one => String(one.text ?? '')).join('\n')
    expect(said).toMatch(lang === 'zh' ? /沒有復原：.*local_pm\.json.*打不開（.*fs\.read.*什麼都沒有改.*再按一次/ : /It was not undone: .*local_pm\.json, which cannot be opened right now \(.*fs\.read.*nothing was changed.*press the button again/)
    expect((await ui.find({ key: 'notice' }))!.props).toMatchObject({ borderColor: 'error' })
    expect(files.get(SETTINGS)).toBe(set)
    isOpen = () => true
    await during(clock, ui.press({ key: 'autocompact:undo' }))
    expect(files.get(SETTINGS)).toBe(before)
    expect(mine().autoCompactSet).toBeUndefined()
    await ui.unmount()
  })
}

// ── An item whose owning session's own record cannot be read (T-126), in the mod as in the core (T-122) ──

for (const [lang, opts] of [['zh', ZH], ['en', { options: { language: 'en' } }]] as const) {
  const MINE = `${DIR}/sessions/local_pm.json`
  const CLOSE = { action: 'update', id: 1, status: 'done' }
  const statusNow = (files: Files) => JSON.parse(files.get(PROJECT_FILE)!).ledger[0].status
  const cannotTell = lang === 'zh' ? /無法確認負責的 Session「.+」做完了沒有：它的紀錄檔/ : /whether the owning session ".+" has finished cannot be told: its record/
  const tag = lang === 'zh' ? '- [負責人待確認] 工作項目 T-01「Acme coupon field」：' : '- [Owner to check] Work item T-01 "Acme coupon field": '
  const projectOf = (pmId: string, owner: string, more: object = {}) => JSON.stringify({ ...JSON.parse(SOUND), pmId, nextId: 2, ledger: [{ ...A_ITEM, owner, ...more }] })
  const qa = { result: 'pass', by: 'agent:q1', at: NOW - 30_000, note: '' }

  for (const owner of ['local_open', 'local_gone'] as const) {
    const OWNERS = `${DIR}/sessions/${owner}.json`
    const whole = JSON.stringify(track(owner, { report: { status: 'done', summary: 'Acme coupons are in.' }, reportAt: NOW - 60_000 }))
    for (const [name, bytes] of [['cannot be opened', whole], ['is damaged', whole.slice(0, 120)]] as const) {
      for (const pmId of ['local_pm', 'local_boss'] as const) {
        test(`T-126 (${lang}): an item is not closed where the record of the session that owns it ${name}, and it says which file (${owner}, PM: ${pmId})`, opts, async ($, on) => {
          const files: Files = new Map([[PROJECT_FILE, projectOf(pmId, owner, { qa })], [MINE, JSON.stringify(track('local_pm', {}))], [OWNERS, whole]])
          let isShut = false
          const { clock, start, tool } = damagedWorld($, on, files, {
            read: e => {
              if (isShut && norm(e.path) === OWNERS) throw new Error('EBUSY: resource busy')

              return undefined
            },
          })
          // Read once while it was whole: what the mod still holds of it does not stand for the record either.
          await start()
          await clock.advance(2_000)
          files.set(OWNERS, bytes)
          isShut = name === 'cannot be opened'
          const said = await tool('ledger', CLOSE)
          expect(said).toMatch(cannotTell)
          expect(said).toContain(OWNERS)
          if (isShut) expect(said).toMatch(lang === 'zh' ? /現在打不開（.*fs\.read/ : /cannot be opened right now \(.*fs\.read/)
          expect(statusNow(files)).toBe('open')
          expect(files.get(OWNERS)).toBe(bytes)
          files.set(OWNERS, whole)
          isShut = false
          await tool('ledger', CLOSE)
          expect(statusNow(files)).toBe('done')
        })
      }
    }

    test(`T-126 (${lang}): the board and the pane say so, and do not count it as awaiting QA (${owner})`, opts, async ($, on) => {
      const files: Files = new Map([[PROJECT_FILE, projectOf('local_pm', owner)], [MINE, JSON.stringify(track('local_pm', {}))], [OWNERS, whole.slice(0, 120)]])
      const { clock, start, tool } = damagedWorld($, on, files)
      await start()
      const see = async () => {
        await clock.advance(31_000)
        await clock.advance(2_000)
        const board = await tool('board', {})
        const ui = await $.ui.mount({ plugin: 'project-pm', surface: 'desktop', component: 'Pane', requestId: 'project-pm', props: { title: 'PM', isFocused: false, bodyColumns: 44, placement: 'dock', scroll: { offset: 0, bodyRows: 60 } } } as never)
        const { rows } = await wholeBoard(ui)
        await ui.unmount()

        return { said: board.split('\n').filter(line => line.startsWith(tag)), isOnBoard: board.includes(lang === 'zh' ? '- [待 QA] T-01' : '- [Awaiting QA] T-01'), isInPane: howMany(rows, lang === 'zh' ? '待 QA' : 'awaiting QA') === 1 }
      }
      const held = await see()
      expect(held.said.length).toBe(1)
      expect(held.said[0]).toMatch(cannotTell)
      expect(held.said[0]).toContain(OWNERS)
      expect([held.isOnBoard, held.isInPane]).toEqual([false, false])
      files.set(OWNERS, whole)
      expect(await see()).toEqual({ said: [], isOnBoard: true, isInPane: true })
    })
  }

  // Sound JSON that names no session is no record of the owner's either: the round and the close went wrong on it.
  for (const owner of ['local_open', 'local_gone'] as const) {
    const OWNERS = `${DIR}/sessions/${owner}.json`
    for (const [name, bytes] of [['{}', '{}'], ['a title alone', '{"title":"Acme coupons"}']] as const) {
      test(`T-134 (${lang}): an item is not closed where the mod's record of the desktop session that owns it holds ${name}, and it says why and what to do (${owner})`, opts, async ($, on) => {
        const files: Files = new Map([[PROJECT_FILE, projectOf('local_pm', owner, { qa })], [MINE, JSON.stringify(track('local_pm', {}))], [OWNERS, bytes]])
        const { clock, start, tool } = damagedWorld($, on, files)
        await start()
        await clock.advance(33_000)
        const words = lang === 'zh' ? /無法確認負責的 Session「.+」做完了沒有：它的紀錄檔壞掉了.*請打開這個 Session/ : /whether the owning session ".+" has finished cannot be told: its record is damaged .*Open that session/
        const said = await tool('ledger', CLOSE)
        expect(said).toMatch(words)
        expect(said).toContain(OWNERS)
        expect(statusNow(files)).toBe('open')
        const board = await tool('board', {})
        expect(board.split('\n').filter(line => line.startsWith(tag)).join('\n')).toMatch(words)
        // Read alone: the session whose record it is keeps it aside, once it is opened.
        expect(files.get(OWNERS)).toBe(bytes)
        files.set(OWNERS, JSON.stringify(track(owner, { report: { status: 'done', summary: 'Acme coupons are in.' }, reportAt: NOW - 60_000, turnAt: NOW - 60_000, planAt: 0 })))
        await tool('ledger', CLOSE)
        expect(statusNow(files)).toBe('done')
      })
    }
  }

  // One with an id but no list of steps (T-135): what was left to do is not known, whatever else it says.
  for (const owner of ['local_open', 'local_gone'] as const) {
    const OWNERS = `${DIR}/sessions/${owner}.json`
    const said = { report: { status: 'done', summary: 'Acme coupons are in.' }, reportAt: NOW - 60_000, turnAt: NOW - 60_000 }
    for (const [name, record] of [['an id alone', { id: owner }], ['no list of steps beside its report', { ...track(owner, said), plan: undefined }], ['a list of steps that is none', { ...track(owner, said), plan: null }]] as const) {
      test(`T-135 (${lang}): the round and the board go on, and an item is not closed, where the mod's record of the session that owns it holds ${name} (${owner})`, opts, async ($, on) => {
        const bytes = JSON.stringify(record)
        const files: Files = new Map([[PROJECT_FILE, projectOf('local_pm', owner, { qa })], [MINE, JSON.stringify(track('local_pm', {}))], [OWNERS, bytes]])
        // Another session's work, which the same round reads.
        files.set(`${DIR}/sessions/local_ask.json`, JSON.stringify(track('local_ask', { ask: 'Which Acme banner goes first?', turnAt: NOW - 60_000 })))
        const { clock, start, tool } = damagedWorld($, on, files)
        await start()
        await clock.advance(33_000)
        const words = lang === 'zh' ? /無法確認負責的 Session「.+」做完了沒有：它的紀錄檔壞掉了.*請打開這個 Session/ : /whether the owning session ".+" has finished cannot be told: its record is damaged .*Open that session/
        const refused = await tool('ledger', CLOSE)
        expect(refused).toMatch(words)
        expect(refused).toContain(OWNERS)
        expect(statusNow(files)).toBe('open')
        const board = await tool('board', {})
        expect(board.split('\n').filter(line => line.startsWith(tag)).join('\n')).toMatch(words)
        expect(board).toContain('Which Acme banner goes first?')
        expect(files.get(OWNERS)).toBe(bytes)
        files.set(OWNERS, JSON.stringify(track(owner, { ...said, planAt: 0 })))
        await tool('ledger', CLOSE)
        expect(statusNow(files)).toBe('done')
      })
    }
  }

  test(`T-135 (${lang}): a session whose own record holds no list of steps keeps it aside and goes on, and its item is held until it reports`, opts, async ($, on) => {
    const bytes = '{"id":"local_pm","title":"Acme PM"}'
    const files: Files = new Map([[PROJECT_FILE, projectOf('local_pm', 'local_pm', { qa })], [MINE, bytes]])
    const { clock, start, tool, kept, toasts } = damagedWorld($, on, files)
    await start()
    await clock.advance(33_000)
    expect(kept().map(path => files.get(path))).toEqual([bytes])
    expect(toasts.filter(text => text.includes(MINE)).length).toBe(1)
    expect(JSON.parse(files.get(MINE)!)).toMatchObject({ id: 'local_pm', plan: [] })
    expect(await tool('ledger', CLOSE)).toContain(kept()[0]!)
    expect(statusNow(files)).toBe('open')
  })

  // What it reported through the core's report tool is in the core's own record of it: a session in a terminal, one of the
  // desktop app's, and one the app no longer lists, whose record of the mod's is older and says done.
  for (const owner of ['claude-code:abc', 'local_open', 'local_gone'] as const) {
    const ACTOR = `${CORE_DIR}/actors/${encodeURIComponent(owner)}.json`
    const actorOf = (status: string, at: number) => JSON.stringify({ id: owner, tool: 'claude-code', title: 'Acme coupons', cwd: PROJECT, lastSeenAt: at, report: { status, summary: 'The Acme coupon table is locked.' }, reportAt: at })
    const whole = actorOf('blocked', NOW - 60_000)
    const held = lang === 'zh' ? /無法確認負責的 Session「.+」做完了沒有：/ : /whether the owning session ".+" has finished cannot be told: /
    const filesOf = (more: object = {}): Files =>
      new Map([[PROJECT_FILE, projectOf('local_pm', owner, more)], [MINE, JSON.stringify(track('local_pm', {}))], ...(owner === 'claude-code:abc' ? [] : [[`${DIR}/sessions/${owner}.json`, JSON.stringify(track(owner, { report: { status: 'done', summary: 'Acme coupons are in.' }, reportAt: NOW - 3_600_000, turnAt: NOW - 3_600_000, planAt: 0 }))] as [string, string]])])

    for (const [name, bytes] of [['cannot be opened', whole], ['is cut off', whole.slice(0, 60)], ['is empty', ''], ['holds nothing of it', '{}']] as const) {
      test(`T-126 (${lang}): an item is not closed where the core's record of the session that owns it ${name}, and it says which file (${owner})`, opts, async ($, on) => {
        const files = filesOf({ qa })
        files.set(ACTOR, bytes)
        // Another session's, that nobody can read either, holds nothing.
        files.set(`${CORE_DIR}/actors/local_other.json`, '{"id": "local_o')
        let isShut = name === 'cannot be opened'
        const { clock, start, tool } = damagedWorld($, on, files, {
          read: e => {
            if (isShut && norm(e.path) === ACTOR) throw new Error('EBUSY: resource busy')

            return undefined
          },
        })
        await start()
        await clock.advance(2_000)
        const said = await tool('ledger', CLOSE)
        expect(said).toMatch(held)
        expect(said).toContain(ACTOR)
        if (isShut) expect(said).toMatch(lang === 'zh' ? /現在打不開（.*fs\.read/ : /cannot be opened right now \(.*fs\.read/)
        else expect(said).toMatch(lang === 'zh' ? /再回報一次.*改成另一個 Session 或 Agent/ : /report once more.*another session or agent as its owner/)
        expect(said).toContain('force: true')
        expect(statusNow(files)).toBe('open')
        expect(files.get(ACTOR)).toBe(bytes)
        // It reads again, the file itself as it was: it is that report the close goes by.
        files.set(ACTOR, whole)
        isShut = false
        expect(await tool('ledger', CLOSE)).toMatch(lang === 'zh' ? /回報工作卡住了/ : /reported its work is blocked/)
        expect(statusNow(files)).toBe('open')
        // The ways out while it stays damaged: another owner, or a new report of that session's, which starts a new record.
        files.set(ACTOR, whole.slice(0, 60))
        await tool('ledger', { ...CLOSE, owner: 'local_new', qa: 'pass', qa_by: 'agent:q1' })
        expect(statusNow(files)).toBe('done')
        await tool('ledger', { action: 'update', id: 1, status: 'open', owner })
        await tool('ledger', { ...CLOSE, qa: 'pass', qa_by: 'agent:q1' })
        expect(statusNow(files)).toBe('open')
        files.set(ACTOR, actorOf('done', NOW + 1_000))
        await tool('ledger', CLOSE)
        expect(statusNow(files)).toBe('done')
      })
    }

    test(`T-126 (${lang}): the board and the pane say so of the core's record too, and do not count it as awaiting QA (${owner})`, opts, async ($, on) => {
      const files = filesOf()
      files.set(ACTOR, whole.slice(0, 60))
      const { clock, start, tool } = damagedWorld($, on, files)
      await start()
      await clock.advance(33_000)
      const board = await tool('board', {})
      const ui = await $.ui.mount({ plugin: 'project-pm', surface: 'desktop', component: 'Pane', requestId: 'project-pm', props: { title: 'PM', isFocused: false, bodyColumns: 44, placement: 'dock', scroll: { offset: 0, bodyRows: 60 } } } as never)
      const { rows } = await wholeBoard(ui)
      await ui.unmount()
      const said = board.split('\n').filter(line => line.startsWith(tag))
      expect(said.length).toBe(1)
      expect(said[0]).toMatch(held)
      expect(said[0]).toContain(ACTOR)
      expect([board.includes(lang === 'zh' ? '- [待 QA] T-01' : '- [Awaiting QA] T-01'), howMany(rows, lang === 'zh' ? '待 QA' : 'awaiting QA')]).toEqual([false, 0])
    })
  }

  // A desktop session's steps are in the mod's record of it: damaged, that began anew without them. The PM is one too.
  for (const owner of ['local_open', 'local_gone', 'local_pm'] as const) {
    const OWNERS = `${DIR}/sessions/${owner}.json`
    const ACTOR = `${CORE_DIR}/actors/${owner}.json`
    const brokenAt = NOW - 3 * HOUR
    const KEPT = `${OWNERS}.damaged-${brokenAt}-0a1b2c`
    const anew = (more: object = {}) => JSON.stringify(track(owner, { turnAt: NOW - 60_000, planAt: 0, ...more }))
    const report = { status: 'done', summary: 'Acme coupons are in.' }
    const reportedToCore = (at: number) => JSON.stringify({ id: owner, tool: 'claude-code', title: 'Acme coupons', cwd: PROJECT, lastSeenAt: at, report, reportAt: at })
    const cannotTell = lang === 'zh' ? /無法確認負責的 Session「.+」做完了沒有：它的紀錄壞掉過，現在的是新開始的/ : /whether the owning session ".+" has finished cannot be told: its record was damaged and began anew/
    const mayMiss = lang === 'zh' ? '- [步驟可能有漏] 工作項目 T-01「Acme coupon field」：' : '- [Steps may be missing] Work item T-01 "Acme coupon field": '
    const filesOf = (record: string, more: [string, string][] = []): Files =>
      new Map([[PROJECT_FILE, projectOf('local_pm', owner, { qa })], [MINE, JSON.stringify(track('local_pm', {}))], [KEPT, '{"id": "local_'], [OWNERS, record], ...more])

    for (const [name, record, more] of [
      ['has said nothing yet', anew(), []],
      ['went on with a plan it no longer holds', anew({ planAt: NOW - 60_000 }), []],
      ['wrapped a turn up', anew({ planAt: NOW - 60_000, recapAt: NOW - 60_000, recap: 'The Acme tests are in.' }), []],
      ['had reported to the core before the damage', anew(), [[ACTOR, reportedToCore(brokenAt - HOUR)]]],
    ] as [string, string, [string, string][]][]) {
      test(`T-134 (${lang}): the steps lost with the mod's damaged record of a session hold its item until it says where it stands, where it ${name} (${owner})`, opts, async ($, on) => {
        const files = filesOf(record, more)
        const { clock, start, tool } = damagedWorld($, on, files)
        await start()
        await clock.advance(33_000)
        const said = await tool('ledger', CLOSE)
        expect(said).toMatch(cannotTell)
        expect(said).toContain(KEPT)
        expect(statusNow(files)).toBe('open')
        const board = await tool('board', {})
        expect(board.split('\n').filter(line => line.startsWith(tag)).join('\n')).toMatch(cannotTell)
        expect(board).not.toContain(mayMiss)
        // It reports, through the core here: the close goes by that, and the board says what it may leave out.
        files.set(ACTOR, reportedToCore(NOW + 1_000))
        const after = (await tool('board', {})).split('\n').filter(line => line.startsWith(tag) || line.startsWith(mayMiss))
        expect(after.length).toBe(1)
        expect(after[0]!.startsWith(mayMiss)).toBe(true)
        expect(after[0]).toContain(KEPT)
        await tool('ledger', CLOSE)
        expect(statusNow(files)).toBe('done')
        expect(files.get(KEPT)).toBe('{"id": "local_')
      })
    }

    for (const [name, record, isSaid] of [
      ['reported through the mod', anew({ report, reportAt: NOW - 60_000 }), true],
      ['wrote its whole list again, all done', anew({ plan: [{ content: 'Wire the field', status: 'completed' }], planAt: NOW - 60_000 }), false],
    ] as const) {
      test(`T-134 (${lang}): the mod's damaged record of a session holds nothing once it ${name} (${owner})`, opts, async ($, on) => {
        const files = filesOf(record)
        const { clock, start, tool } = damagedWorld($, on, files)
        await start()
        await clock.advance(33_000)
        const board = await tool('board', {})
        expect([board.includes(tag), board.includes(mayMiss)]).toEqual([false, isSaid])
        await tool('ledger', CLOSE)
        expect(statusNow(files)).toBe('done')
      })
    }
  }

  // Once it has reported after the damage, that damage holds its items no more, a turn without a report later either.
  for (const owner of ['local_open', 'local_gone', 'claude-code:abc'] as const) {
    const ACTOR = `${CORE_DIR}/actors/${encodeURIComponent(owner)}.json`
    const OWNERS = owner === 'claude-code:abc' ? ACTOR : `${DIR}/sessions/${owner}.json`
    const KEPT = `${OWNERS}.damaged-${NOW - 3 * HOUR}-0a1b2c`
    const mayMiss = lang === 'zh' ? '- [步驟可能有漏] 工作項目 T-01「Acme coupon field」：' : '- [Steps may be missing] Work item T-01 "Acme coupon field": '
    const own = (more: object) => JSON.stringify(track(owner, { turnAt: NOW - 60_000, planAt: 0, ...more }))
    const actor = (at: number) => JSON.stringify({ id: owner, tool: 'claude-code', title: 'Acme coupons', cwd: PROJECT, lastSeenAt: NOW - 60_000, turnAt: NOW - 60_000, state: 'idle', reportAt: at })
    const cases: [string, [string, string][], boolean, boolean][] =
      owner === 'claude-code:abc'
        ? [['reported, then had a turn without a report', [[ACTOR, actor(NOW - HOUR)]], false, true]]
        : [
            ['reported through the mod, then had a turn without a report', [[OWNERS, own({ reportAt: NOW - HOUR })]], false, true],
            ['reported through the core, then had a turn without a report', [[OWNERS, own({})], [ACTOR, actor(NOW - HOUR)]], false, true],
            ['reported through the core before the damage alone', [[OWNERS, own({})], [ACTOR, actor(NOW - 5 * HOUR)]], true, false],
            ['wrote its whole list, an empty one', [[OWNERS, own({ planAt: NOW - 60_000, isListWritten: true })]], false, false],
          ]
    for (const [name, records, isHeld, isNamed] of cases) {
      test(`T-134 (${lang}): a session's damaged record ${isHeld ? 'holds' : 'does not hold'} its item where it ${name} (${owner})`, opts, async ($, on) => {
        const files: Files = new Map([[PROJECT_FILE, projectOf('local_pm', owner, { qa })], [MINE, JSON.stringify(track('local_pm', {}))], [KEPT, '{"id": "'], ...records])
        const { clock, start, tool } = damagedWorld($, on, files)
        await start()
        await clock.advance(33_000)
        const board = await tool('board', {})
        expect([board.includes(tag), board.includes(mayMiss)]).toEqual([isHeld, isNamed])
        await tool('ledger', CLOSE)
        expect(statusNow(files)).toBe(isHeld ? 'open' : 'done')
      })
    }
  }

  // The same, by what the session does, one that works for a PM: its own record is found cut off at its start.
  for (const [name, isHeld, isNamed] of [
    ['reports, then has a turn without a report', false, true],
    ['writes an empty list with TodoWrite', false, false],
    ['writes an empty list with update_plan', false, false],
    ['goes on with a plan its record does not hold, and wraps up', true, false],
  ] as const) {
    test(`T-134 (${lang}): the steps lost with a session's own damaged record ${isHeld ? 'hold' : 'do not hold'} its item where it ${name}`, opts, async ($, on) => {
      const files: Files = new Map([[PROJECT_FILE, projectOf('local_boss', 'local_pm', { qa })], [MINE, JSON.stringify(track('local_pm', { plan: [{ content: 'Wire the Acme field', status: 'pending' }] })).slice(0, 90)]])
      on('tool.call', { tool: 'TodoWrite' }, () => ({ result: 'ok' }))
      on('tool.call', { tool: 'mcp__ccd_turn__update_plan' }, () => ({ result: 'ok' }))
      on('tool.call', { tool: 'mcp__ccd_turn__wrap_up' }, () => ({ result: 'ok' }))
      on('turn.start', (_$: unknown, e: { turnId: string }) => ({ turnId: e.turnId }))
      on('turn.complete', () => ({ text: '' }))
      const { clock, start, tool, kept } = damagedWorld($, on, files)
      await start()
      await clock.advance(33_000)
      expect(await tool('ledger', CLOSE)).toContain(kept()[0]!)
      let n = 0
      const turn = async (work?: () => Promise<unknown>) => {
        const turnId = `t${++n}`
        await during(clock, $.turn.start({ text: '', turnId } as never))
        await work?.()
        await clock.advance(1_000)
        await during(clock, $.turn.complete({ answer: 'You are welcome.', durationMs: 1, isAborted: false, turnId, reason: 'answer' } as never))
      }
      await turn(async () => {
        if (name.startsWith('reports')) await tool('report', { status: 'done', summary: 'Acme coupons are in.' })
        else if (name.includes('TodoWrite')) await during(clock, $.tool.call({ tool: 'TodoWrite', todos: [] } as never))
        else if (name.includes('update_plan')) await during(clock, $.tool.call({ tool: 'mcp__ccd_turn__update_plan', items: [] } as never))
        else {
          await during(clock, $.tool.call({ tool: 'mcp__ccd_turn__update_plan', advance: true } as never))
          await during(clock, $.tool.call({ tool: 'mcp__ccd_turn__wrap_up', recap: 'The Acme tests are in.' } as never))
        }
      })
      await turn()
      await turn()
      expect(JSON.parse(files.get(MINE)!).report).toBeUndefined()
      const board = await tool('board', {})
      expect([board.includes(tag), board.includes(lang === 'zh' ? '- [步驟可能有漏] 工作項目 T-01' : '- [Steps may be missing] Work item T-01')]).toEqual([isHeld, isNamed])
      await tool('ledger', CLOSE)
      expect(statusNow(files)).toBe(isHeld ? 'open' : 'done')
    })
  }

  test(`T-134 (${lang}): the board says how to go on where the record of the session that owns an item names no session`, opts, async ($, on) => {
    const files: Files = new Map([[PROJECT_FILE, projectOf('local_pm', 'local_open', { qa })], [MINE, JSON.stringify(track('local_pm', {}))], [`${DIR}/sessions/local_open.json`, '{}']])
    const { clock, start, tool } = damagedWorld($, on, files)
    await start()
    await clock.advance(33_000)
    const line = (await tool('board', {})).split('\n').find(one => one.startsWith(tag)) ?? ''
    expect(line).toMatch(lang === 'zh' ? /把負責人（owner）改成另一個 Session 或 Agent，或在使用者同意後強制結案/ : /name another session or agent as its owner, or force the close once the user agrees/)
  })

  test(`T-134 (${lang}): the steps lost with a record that is found damaged only now hold the item too`, opts, async ($, on) => {
    // The PM's own session: its record is cut off, and put aside at its start.
    const files: Files = new Map([[PROJECT_FILE, projectOf('local_pm', 'local_pm', { qa })], [MINE, JSON.stringify(track('local_pm', { plan: [{ content: 'Wire the Acme field', status: 'pending' }] })).slice(0, 90)]])
    const { clock, start, tool, kept } = damagedWorld($, on, files)
    await start()
    await clock.advance(33_000)
    expect(kept().length).toBe(1)
    expect(await tool('ledger', CLOSE)).toContain(kept()[0]!)
    expect(statusNow(files)).toBe('open')
  })

  // What a session still had to do was in the core's record of it: damaged, that began anew without its steps. With this mod,
  // a desktop session's are in the mod's own record of it.
  for (const owner of ['claude-code:abc', 'local_open', 'local_gone'] as const) {
    const ACTOR = `${CORE_DIR}/actors/${encodeURIComponent(owner)}.json`
    const KEPT = `${ACTOR}.damaged-${NOW - 40 * 24 * HOUR}-0a1b2c`
    const actorOf = (more: object = {}) => JSON.stringify({ id: owner, tool: 'claude-code', title: 'Acme coupons', cwd: PROJECT, lastSeenAt: NOW - 60_000, turnAt: NOW - 60_000, state: 'idle', ...more })
    const done = { report: { status: 'done', summary: 'Acme coupons are in.' }, reportAt: NOW - 60_000 }
    const cannotTell = lang === 'zh' ? /無法確認負責的 Session「.+」做完了沒有：它的紀錄壞掉過，現在的是新開始的/ : /whether the owning session ".+" has finished cannot be told: its record was damaged and began anew/
    const mayMiss = lang === 'zh' ? '- [步驟可能有漏] 工作項目 T-01「Acme coupon field」：' : '- [Steps may be missing] Work item T-01 "Acme coupon field": '
    const filesOf = (record: string | null, more: object = {}): Files => new Map([[PROJECT_FILE, projectOf('local_pm', owner, more)], [MINE, JSON.stringify(track('local_pm', {}))], [KEPT, '{"id": "'], ...(record === null ? [] : [[ACTOR, record] as [string, string]])])

    for (const [name, record] of [['began anew', actorOf()], ['is not there yet', null], ['holds a step added since', actorOf({ plan: [{ content: 'Say so', status: 'completed' }], planAt: NOW - 60_000, taskIds: ['7'] })]] as const) {
      test(`T-127 (${lang}): the steps lost with a session's damaged record hold its item until it says where it stands, where the new one ${name} (${owner})`, opts, async ($, on) => {
        const files = filesOf(record, { qa })
        const { clock, start, tool } = damagedWorld($, on, files)
        await start()
        await clock.advance(33_000)
        const said = await tool('ledger', CLOSE)
        expect(said).toMatch(cannotTell)
        expect(said).toContain(KEPT)
        expect(statusNow(files)).toBe('open')
        const board = await tool('board', {})
        expect(board.split('\n').filter(line => line.startsWith(tag)).join('\n')).toMatch(cannotTell)
        expect(board).not.toContain(mayMiss)
        files.set(ACTOR, actorOf(done))
        await tool('ledger', CLOSE)
        expect(statusNow(files)).toBe('done')
        expect(files.get(KEPT)).toBe('{"id": "')
      })
    }

    // The core's hooks: each id at its step's place, and '' for what TodoWrite wrote (after the ids where that list was empty).
    for (const taskIds of [['', '7'], ['7', '']]) {
      test(`T-135 (${lang}): a session's damaged record holds nothing once it wrote its whole list, also after a task was added to that (${taskIds.join()}, ${owner})`, opts, async ($, on) => {
        const plan = taskIds[0] ? [{ content: 'Say so', status: 'completed' }] : [{ content: 'Wire the field', status: 'completed' }, { content: 'Say so', status: 'completed' }]
        const files = filesOf(actorOf({ plan, planAt: NOW - 60_000, taskIds }), { qa })
        const { clock, start, tool } = damagedWorld($, on, files)
        await start()
        await clock.advance(33_000)
        const board = await tool('board', {})
        expect([board.includes(tag), board.includes(mayMiss)]).toEqual([false, false])
        await tool('ledger', CLOSE)
        expect(statusNow(files)).toBe('done')
      })
    }

    test(`T-127 (${lang}): once it reports, the board still says which steps that may leave out, until it writes its whole list again (${owner})`, opts, async ($, on) => {
      const files = filesOf(actorOf(done))
      const { clock, start, tool } = damagedWorld($, on, files)
      await start()
      await clock.advance(33_000)
      const see = async () => (await tool('board', {})).split('\n').filter(line => line.startsWith(mayMiss) || line.startsWith(tag))
      const [line, ...more] = await see()
      expect(more).toEqual([])
      expect(line!.startsWith(mayMiss)).toBe(true)
      expect(line).toContain(KEPT)
      files.set(ACTOR, actorOf({ ...done, plan: [{ content: 'Wire the field', status: 'completed' }], planAt: NOW }))
      expect(await see()).toEqual([])
    })

    if (owner !== 'claude-code:abc') {
      test(`T-127 (${lang}): a desktop session whose steps are in the mod's own record holds nothing for the core's (${owner})`, opts, async ($, on) => {
        const files = filesOf(actorOf(), { qa })
        files.set(`${DIR}/sessions/${owner}.json`, JSON.stringify(track(owner, { ...done, turnAt: NOW - 60_000, planAt: 0 })))
        const { clock, start, tool } = damagedWorld($, on, files)
        await start()
        await clock.advance(33_000)
        const board = await tool('board', {})
        expect([board.includes(tag), board.includes(mayMiss)]).toEqual([false, false])
        await tool('ledger', CLOSE)
        expect(statusNow(files)).toBe('done')
      })
    }
  }

  test(`T-126 (${lang}): a session that never had a record still holds nothing`, opts, async ($, on) => {
    const files: Files = new Map([[PROJECT_FILE, projectOf('local_pm', 'local_gone', { qa })], [MINE, JSON.stringify(track('local_pm', {}))]])
    const { clock, start, tool } = damagedWorld($, on, files)
    await start()
    await clock.advance(2_000)
    await tool('ledger', CLOSE)
    expect(statusNow(files)).toBe('done')
  })
}

// ── The compaction button where this session's own record is not loaded (T-126) ──

for (const [lang, opts] of [['zh', ZH], ['en', { options: { language: 'en' } }]] as const) {
  test(`T-126 (${lang}): the compaction button changes nothing while this session's own record cannot be opened, for it could not be undone, and can be pressed again`, opts, async ($, on) => {
    const MINE = `${DIR}/sessions/local_pm.json`
    const SETTINGS = `${PROJECT.replace(/\\/g, '/')}/.claude/settings.local.json`
    const before = '{\n  "model": "opus"\n}\n'
    const failed = { at: NOW - 120_000, tokens: 320_000, failedAt: NOW - 60_000 }
    const files: Files = new Map([[SETTINGS, before], [MINE, JSON.stringify(track('local_pm', { report: { status: 'done', summary: 'Acme' }, reportAt: NOW - 60_000, selfHandoff: failed }))]])
    // Which reads of the record another program lets through.
    let isOpen = (_look: number) => false
    let looks = 0
    const counts: Counts = {
      reads: 0,
      calls: [],
      sessions: WITH_PM,
      // The round reads this chat's own record only where the list holds it, as the app's never does (T-298).
      isSelfListed: true,
      read: e => {
        if (norm(e.path) === MINE && !isOpen(++looks)) throw new Error('EBUSY: resource busy')

        return undefined
      },
    }
    const { clock, mine } = quotaWorld($, on, 'local_pm', files, { counts })
    on('ui.log', () => ({ value: undefined }))
    // As for the undo (T-122): the session's own look at it is refused, the round the pane is drawn from reads it.
    await during(clock, $.session.start(START))
    looks = 0
    isOpen = look => look === 5
    await clock.advance(31_000)
    await clock.advance(2_000)
    const ui = await $.ui.mount({ plugin: 'project-pm', surface: 'desktop', component: 'Pane', requestId: 'project-pm', props: { title: 'PM', isFocused: false, bodyColumns: 60, placement: 'dock', scroll: { offset: 0, bodyRows: 120 } } } as never)
    isOpen = () => false
    await during(clock, ui.press({ key: 'autocompact:set' }))
    expect(files.get(SETTINGS)).toBe(before)
    const said = (await ui.findAll({ type: 'Text' })).map(one => String(one.text ?? '')).join('\n')
    expect(said).toMatch(lang === 'zh' ? /沒有設定成功：.*才能復原.*local_pm\.json.*打不開（.*fs\.read.*什麼都沒有改.*再按一次/ : /That did not work: .*to undo it later.*local_pm\.json, which cannot be opened right now \(.*fs\.read.*nothing was changed.*press the button again/)
    expect((await ui.find({ key: 'notice' }))!.props).toMatchObject({ borderColor: 'error' })
    isOpen = () => true
    await during(clock, ui.press({ key: 'autocompact:set' }))
    expect(files.get(SETTINGS)).toBe(withAutoCompact(before, 300_000)!)
    expect(mine().autoCompactSet).toMatchObject({ path: SETTINGS, before })
    await ui.press({ key: 'tab:settings' })
    await during(clock, ui.press({ key: 'autocompact:undo' }))
    expect(files.get(SETTINGS)).toBe(before)
    await ui.unmount()
  })
}

// ── The setup card where the core's record of what init changed cannot be read (T-126) ──

for (const [lang, opts] of [['zh', ZH], ['en', { options: { language: 'en' } }]] as const) {
  const LOG = 'C:/home/.project-pm/install-log.json'
  const whole = JSON.stringify({ version: '1.2.0', entries: [{ kind: 'text', project: projectKey(PROJECT) }] })
  for (const [name, bytes] of [['cannot be opened', whole], ['is cut off', whole.slice(0, 40)], ['holds no list of changes', '{"version":"1.2.0"}']] as const) {
    test(`T-126 (${lang}): a project is not taken for one not set up, nor anything downloaded, where the install log ${name}; it is said, and Try again looks again`, opts, async ($, on) => {
      const files: Files = new Map([[LOG, bytes]])
      files.set(PROJECT_FILE, JSON.stringify({ key: projectKey(PROJECT), name: 'Acme', path: PROJECT, pmId: 'local_pm', isDismissed: false, ledger: [], nextId: 1 }))
      files.set('C:/Windows/System32/curl.exe', 'MZ')
      let isShut = name === 'cannot be opened'
      const fetched: string[] = []
      on('http.fetch', ($, e) => {
        fetched.push(e.url)

        return { deny: 'getaddrinfo ENOTFOUND github.com' }
      })
      on('session.info', () => ({ value: { platform: 'windows' as const, isHosted: false, transcriptPath: '' } }))
      const clock = mock.clock(on, { now: NOW })
      const read = (e: { path: string }) => {
        if (isShut && norm(e.path) === LOG) throw new Error('EBUSY: resource busy')

        return /\.claude-plugin\/plugin\.json$/.test(e.path.replace(/\\/g, '/')) ? '{"name":"project-pm","version":"1.2.0"}' : undefined
      }
      world(on, 'local_pm', files, [], () => null, [], [], { reads: 0, calls: [], env: { SystemRoot: 'C:\\Windows' }, read })
      await $.session.start(START)
      await clock.advance(400)
      const ui = await $.ui.mount({ plugin: 'project-pm', surface: 'desktop', component: 'Pane', requestId: 'project-pm', props: PANE_PROPS } as never)
      await ui.press({ key: 'tab:settings' })
      const settle = async () => {
        for (let i = 0; i < 30; i++) await clock.advance(100)
      }
      await settle()
      const said = (await ui.findAll({ type: 'Text' })).map(one => String(one.text ?? '')).join('\n')
      expect(said).toMatch(lang === 'zh' ? /不知道這個專案設定過沒有/ : /no telling whether this project is set up/)
      expect(said).toMatch(isShut ? (lang === 'zh' ? /install-log\.json 現在打不開（.*fs\.read/ : /install-log\.json, cannot be opened right now \(.*fs\.read/) : lang === 'zh' ? /install-log\.json 壞掉了.*備份.*\.old/ : /install-log\.json, is damaged.*backup.*\.old/)
      expect(await ui.find({ key: 'setup:apply' })).toBeUndefined()
      expect(fetched).toEqual([])
      expect(files.get(LOG)).toBe(bytes)
      isShut = false
      files.set(LOG, whole)
      await during(clock, ui.press({ key: 'setup:retry' }))
      await settle()
      expect(await ui.find({ key: 'setup:remove' })).toBeDefined()
      expect(fetched).toEqual([])
      await ui.unmount()
    })
  }
}
