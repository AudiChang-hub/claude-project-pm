/**
 * A git before 2.31 (T-168). It does not know --path-format, and `git rev-parse` prints a word it does not know as it
 * is, so the option stands above a path that is not a full one. Stood in for by this machine's git, asked with an option
 * no git knows. All in a made-up home folder.
 */
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { afterEach, beforeEach, describe, test } from 'node:test'

import type { Run } from '../src/host'
import type { InstallEnv } from '../src/install'
import { init, readLog, uninstall } from '../src/install'
import { pushCheckGone } from '../src/prepush'
import { resolveProject } from '../src/project'
import type { World } from './helpers'
import { fakeClaude, git, hostWith, world } from './helpers'

const KNOWN = '--path-format=absolute'
const UNKNOWN = '--acme-format=absolute'
const oldGit: Run = async (argv, cwd, ms) => (await hostWith()(argv.map(word => (word === KNOWN ? UNKNOWN : word)), cwd, ms))?.replace(UNKNOWN, KNOWN) ?? null

describe('git before 2.31, which does not know --path-format (T-168)', () => {
  let w: World
  beforeEach(() => {
    w = world('en')
  })
  afterEach(() => w.done())
  const isSame = (a: string | undefined | null, b: string) => assert.equal(relative(a ?? '', b), '', `${a} is not ${b}`)

  test('it stands in for one: the option comes back, and a path that is not a full one', async () => {
    assert.equal(await oldGit(['git', 'rev-parse', KNOWN, '--git-path', 'hooks'], w.repo), `${KNOWN}\n.git/hooks`)
  })

  test('the project is found from its folder, one below it, and a linked worktree', async () => {
    const below = join(w.repo, 'docs', 'plans')
    mkdirSync(below, { recursive: true })
    const tree = join(w.root, 'acme-tree')
    git(w.repo, 'worktree', 'add', '-q', tree)
    const { key } = (await resolveProject(w.repo))!
    for (const folder of [w.repo, below, tree]) {
      const ref = await resolveProject(folder, oldGit)
      isSame(ref?.path, w.repo)
      assert.equal(ref!.key, key)
    }
    assert.equal(await resolveProject(w.home, oldGit), null)
  })

  for (const [what, hooksPath, folder] of [
    ['the repository\'s own hooks folder', null, ['acme-shop', '.git', 'hooks']],
    ['one in the working tree', '.husky', ['acme-shop', '.husky']],
    ['one outside it', '../acme-hooks', ['acme-hooks']],
  ] as const) {
    test(`the push check goes into ${what}, nothing says it is gone, and uninstall takes it out`, async () => {
      if (hooksPath) git(w.repo, 'config', 'core.hooksPath', hooksPath)
      const hook = join(w.root, ...folder, 'pre-push')
      const ref = (await resolveProject(w.repo, oldGit))!
      const ie: InstallEnv = { env: w.env, run: fakeClaude(w.home, oldGit), home: w.home, self: [join(w.root, 'project-pm-1.11.0.exe')], exe: null, now: Date.now() }
      assert.deepEqual((await init(ref, ie, { yes: true, ci: false }, () => undefined)).failed, [])
      assert.ok(readFileSync(hook, 'utf8').includes('check pre-push'))
      const entry = (await readLog(w.env)).entries.find(e => e.kind === 'prepush')
      isSame(entry && 'file' in entry ? entry.file : null, hook)
      assert.equal(await pushCheckGone(ref, oldGit, hook), null)
      await uninstall(ref, ie, { yes: true, hooksOnly: false }, () => undefined)
      assert.ok(!existsSync(hook))
    })
  }
})
