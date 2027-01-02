/**
 * Branches for testing only (T-267), as the mod asks git about them: what only `try/<something>` on the remote holds is
 * not pushed. The core's tests ask a real git (core/test/try-branch.spec.ts).
 */
import { expect, mock, test } from 'claude-code/testing'

import { isPushedContent, projectKey } from '../hooks/sessions'
import { isOnRemote, newerTips } from '../hooks/trybranch'
import { DIR, NOW, PROJECT, PROJECT_FILE, START, TEST_MS, ZH, track, world } from './pm.shared'
import type { Files } from './pm.shared'

const SHA = '3fa1c2e'
/** A git whose remote branches (by `git branch -r --contains`) are these, with the remotes' fetch settings. */
const gitWith = (holders: string, settings = 'remote.origin.fetch +refs/heads/*:refs/remotes/origin/*') => async (args: string[]) => {
  if (args[0] === 'config') return settings || null
  if (args[0] === 'branch') return holders
  if (args[0] === 'for-each-ref' && args.includes('refs/remotes')) return holders.split('\n').map(name => (args[1] === '--contains' ? `${name.length} refs/remotes/${name.trim()}` : name.trim())).join('\n')

  return null
}

test('a commit on try/ only is not pushed; on another branch it is', async () => {
  for (const holders of ['  origin/try/x', '  origin/HEAD -> origin/try/x\n  origin/try/x', '  origin/Try/x', '']) {
    expect(await isOnRemote(gitWith(holders), SHA)).toBe(false)
    expect(await isPushedContent(gitWith(holders), SHA)).toBe(false)
  }
  for (const holders of ['  origin/main', '  origin/try/x\n  origin/main', '  origin/tryout', '  origin/my/try/x']) expect(await isPushedContent(gitWith(holders), SHA)).toBe(true)
  // Without the remote's settings, by its name.
  expect(await isOnRemote(gitWith('  acme/try/x', ''), SHA)).toBe(false)
  expect(await isOnRemote(gitWith('  acme/main', ''), SHA)).toBe(true)
})

test('the newer tips asked about a commit\'s CI are none of try/', async () => {
  expect(await newerTips(gitWith('origin/try/x\norigin/main'), SHA)).toEqual([String('origin/main'.length)])
  expect(await newerTips(gitWith('origin/try/x'), SHA)).toEqual([])
})

test('a fetch that takes only branches with one ending (T-271)', async () => {
  const settings = 'remote.origin.fetch +refs/heads/*/x:refs/remotes/origin/*/x'
  for (const name of ['origin/try/x', 'origin/try/acme/x']) expect(await isOnRemote(gitWith(`  ${name}`, settings), SHA)).toBe(false)
  for (const name of ['origin/acme/x', 'origin/my/try/x', 'origin/tryout/x']) expect(await isOnRemote(gitWith(`  ${name}`, settings), SHA)).toBe(true)
})

test('the tests tried by hand on try/… are no CI of their commit; a project\'s own check called Try is (T-271)', { ...ZH, timeoutMs: TEST_MS }, async ($, on) => {
  const at = Date.parse('2026-10-17T11:50:00.000Z')
  const FULL = '3fa1c2e9d84b07a6c5e1f2039b8d7c6a5e4f3d21'
  const files: Files = new Map([[PROJECT_FILE, JSON.stringify({ key: projectKey(PROJECT), name: 'Acme 商店後台', path: PROJECT, pmId: 'local_pm', isDismissed: false, ledger: [], nextId: 1 })]])
  const tried = (conclusion: string, more: object = {}) => ({ workflowName: 'Try', status: 'completed', conclusion, event: 'workflow_dispatch', headBranch: 'try/coupon', path: '.github/workflows/try.yml', ...more })
  const ci = { workflowName: 'CI', status: 'completed', conclusion: 'success', event: 'push', headBranch: 'main', path: '.github/workflows/ci.yml' }
  let runs: ReturnType<typeof tried>[] = []
  const asked: string[] = []
  const clock = mock.clock(on, { now: NOW })
  world(on, 'local_pm', files, [], argv => {
    if (argv[1] === 'rev-parse') return { exitCode: 0, stdout: FULL }
    if (argv[0] !== 'gh') return null
    asked.push(argv.slice(0, 3).join(' '))
    const named = (one: object, names: string[]) => Object.fromEntries(Object.entries(one).filter(([name]) => names.includes(name)))
    if (argv[1] === 'api') return { exitCode: 0, stdout: JSON.stringify(argv[2]!.includes('/123456789') ? [runs[0]] : runs) }
    const fields = argv.at(-1)!.split(',')

    return { exitCode: 0, stdout: JSON.stringify(argv[2] === 'view' ? { ...named(runs[0]!, fields), headSha: FULL } : runs.map(one => named(one, fields))) }
  })
  await $.session.start(START)
  let said = 0
  const board = async (words: string, now: typeof runs) => {
    runs = now
    files.set(`${DIR}/sessions/local_open.json`, JSON.stringify(track('local_open', { lastAnswer: `${words}${' '.repeat(++said)}`, turnAt: at, planAt: at })))
    await clock.advance(61_000)

    return String(((await $.tool.call({ tool: 'mcp__project-pm__board' } as never)) as { result?: unknown }).result)
  }
  const isWaiting = /\[等待 CI・未完成\] 「商品列表頁」/
  const isFailed = /CI 失敗・需處理\] 「商品列表頁」/
  for (const words of ['已推上 `3fa1c2e`，CI 還在跑。', 'run 123456789 還在跑，等 CI。']) {
    // Not known yet: the words stand.
    for (const conclusion of ['success', 'failure']) {
      const shown = await board(words, [tried(conclusion)])
      expect(shown).toMatch(isWaiting)
      expect(shown).not.toMatch(isFailed)
    }
    const passed = await board(words, [tried('failure'), ci])
    expect(passed).not.toMatch(isWaiting)
    expect(passed).not.toMatch(isFailed)
    for (const more of [{ event: 'push' }, { headBranch: 'main' }, { path: '.github/workflows/verify.yml' }]) expect(await board(words, [tried('failure', more), ci])).toMatch(isFailed)
  }
  const before = asked.length
  await board('已推上 `3fa1c2e`，CI 還在跑。', [ci])
  expect(asked.slice(before)).toEqual(['gh run list'])
})
