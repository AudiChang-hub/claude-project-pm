/** `project-pm board` as a program of its own ends once the board is out, whatever it was still asking git (T-200). */
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'

import { ledgerTool, reportTool } from '../src/tools'
import { serverCommand, world } from './helpers'

/** How long the slow git runs, far longer than the board waits for it. */
const SLOW_MS = 30_000

/** Loaded before the program: its `git rev-list`, which looks the reported commit up, takes SLOW_MS, as many slow checks one after another would. */
const SLOW_GIT = `
const cp = require('node:child_process')
const real = cp.execFile
cp.execFile = function (file, args, options, done) {
  if (!args.includes('rev-list')) return real.apply(cp, arguments)
  process.stderr.write('SLOW\\n')
  return real.call(cp, process.execPath, ['-e', 'setTimeout(() => {}, ${SLOW_MS})'], { ...options, cwd: require('node:os').tmpdir(), timeout: ${SLOW_MS} }, done)
}
require('node:module').syncBuiltinESMExports()
`

const bin = process.env.PROJECT_PM_BIN
const skip = !!bin && !/\.c?js$/.test(bin) && 'the single executable takes no --require'

for (const args of [['board'], ['board', '--json']]) {
  test(`${args.join(' ')}: the program ends within 3 s of printing, and all of it arrives through a pipe (T-200)`, { skip, timeout: 120_000 }, async () => {
    const w = world('en')
    try {
      // More than a pipe holds, so that ending too early would cut it off.
      for (let i = 1; i <= 60; i++) await ledgerTool(w.ctx(), { action: 'add', text: `Acme item ${i} ${'checkout '.repeat(400)}` })
      await reportTool(w.ctx('claude-code:dev1'), { status: 'done', summary: 'Acme coupon field added', commit: '3fa1c2e' })
      const preload = join(w.root, 'slow-git.cjs')
      writeFileSync(preload, SLOW_GIT)
      const program = serverCommand(...args)
      const child = spawn(program.command, ['--require', preload, ...program.args], { cwd: w.repo, env: w.env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, timeout: 90_000 })
      const out: Buffer[] = []
      let err = ''
      let printedAt = 0
      let exitedAt = 0
      child.stderr.on('data', chunk => (err += chunk))
      child.stdout.on('data', chunk => {
        out.push(chunk)
        if (printedAt) return
        printedAt = Date.now()
        // A reader that takes its time.
        child.stdout.pause()
        setTimeout(() => child.stdout.resume(), 500)
      })
      child.on('exit', () => (exitedAt = Date.now()))
      const code = await new Promise(done => child.on('close', done))
      assert.equal(code, 0, err)
      assert.match(err, /SLOW/, 'the slow check was not asked for')
      assert.ok(printedAt, err)
      assert.ok(exitedAt - printedAt < 3_000, `ended ${exitedAt - printedAt} ms after printing`)
      const text = Buffer.concat(out).toString('utf8')
      assert.ok(text.length > 100_000, `${text.length}`)
      assert.ok(text.endsWith('\n'))
      if (args.includes('--json')) assert.equal((JSON.parse(text) as { items: unknown[] }).items.length, 60)
      else assert.match(text, /Acme item 60 /)
    } finally {
      w.done()
    }
  })
}
