/**
 * Branches for testing only (T-267), as the mod asks git about them: what only `try/<something>` on the remote holds is
 * not pushed. The core's tests ask a real git (core/test/try-branch.spec.ts).
 */
import { expect, test } from 'claude-code/testing'

import { isPushedContent } from '../hooks/sessions'
import { isOnRemote, newerTips } from '../hooks/trybranch'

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
