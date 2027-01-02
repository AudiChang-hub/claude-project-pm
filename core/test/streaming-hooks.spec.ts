/**
 * A hook on an event that streams (`turn.step`, `process.spawn`) is a generator, and a `.catch` on it that calls `next`
 * sends the whole request again: paid twice, its text there twice, in every chat with the mod (T-304). Its own code is
 * guarded by itself instead. Read from the source, so that no such hook comes back.
 */
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

const hooks = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'hooks')
const STREAMS = new Set(['turn.step', 'process.spawn'])

/** The streaming hooks of a source, and the lines of those whose `.catch` calls `next`, or may: one not written in place. */
function streaming(name: string, text: string): { hooks: number; again: string[] } {
  const source = ts.createSourceFile(name, text, ts.ScriptTarget.Latest, true, name.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS)
  const isGenerator = (node: ts.Node | undefined) => !!node && ts.isFunctionExpression(node) && !!node.asteriskToken
  const found = { hooks: 0, again: [] as string[] }
  const isStreaming = (call: ts.Expression): boolean => {
    if (!ts.isCallExpression(call) || !ts.isIdentifier(call.expression) || call.expression.text !== 'on') return false
    const event = call.arguments[0]

    return (!!event && ts.isStringLiteralLike(event) && STREAMS.has(event.text)) || isGenerator(call.arguments.at(-1))
  }
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node) && isStreaming(node)) found.hooks += 1
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === 'catch') {
      const handler = node.arguments[0]
      if (handler && (isStreaming(node.expression.expression) || isGenerator(handler)) && mayCallNext(handler)) found.again.push(`${name}:${source.getLineAndCharacterOfPosition(handler.getStart()).line + 1}`)
    }
    ts.forEachChild(node, visit)
  }
  visit(source)

  return found
}

/** A handler written in place that takes no third argument, and not all of them, cannot call `next`; any other may. */
function mayCallNext(handler: ts.Expression): boolean {
  if (!ts.isArrowFunction(handler) && !ts.isFunctionExpression(handler)) return true
  const next = handler.parameters[2]
  if (!next) return handler.parameters.some(one => one.dotDotDotToken) || (ts.isFunctionExpression(handler) && /\barguments\b/.test(handler.body.getText()))
  if (!ts.isIdentifier(next.name)) return true
  const name = next.name.text
  const calls = (node: ts.Node): boolean => (ts.isIdentifier(node) && node.text === name && !(ts.isPropertyAccessExpression(node.parent) && ['error', 'called'].includes(node.parent.name.text))) || !!ts.forEachChild(node, calls)

  return calls(handler.body)
}

test('no streaming hook of the mod has a .catch that calls next', () => {
  const files = (readdirSync(hooks, { recursive: true }) as string[]).filter(name => /\.tsx?$/.test(name))
  const all = files.map(name => streaming(name, readFileSync(join(hooks, name), 'utf8')))
  assert.deepEqual(all.flatMap(one => one.again), [])
  // That it reads them at all: the mod has one today.
  assert.ok(all.reduce((sum, one) => sum + one.hooks, 0) > 0)
})

test('what the check above sees, and what it leaves alone', () => {
  const again = (text: string) => streaming('acme.tsx', text).again.length
  const step = `on('turn.step', async function* ($, e, next) { return yield* next(e) })`
  for (const bad of [
    `${step}.catch(async function* ($, e, next) { return yield* next(e) })`,
    `${step}.catch(async function* ($, e, rest) { for await (const one of rest(e)) yield one })`,
    `${step}.catch(($, e, next) => next(e))`,
    `${step}.catch(($, e, next) => next.to('x', e))`,
    `${step}.catch(passOn)`,
    `${step}.catch((...all) => all[2](all[1]))`,
    `on('process.spawn', { command: 'acme' }, watch).catch(($, e, next) => next(e))`,
    `on(event, async function* ($, e, next) { yield* next(e) }).catch(($, e, next) => (next.called ? next(e) : undefined))`,
  ]) assert.equal(again(bad), 1, bad)
  for (const good of [
    step,
    `${step}.catch(() => undefined)`,
    `${step}.catch(async function* ($, e, next) { log(next.error.message) })`,
    `on('tool.call', async ($, e, next) => next(e)).catch(($, e, next) => next(e))`,
    `run().catch(error => error)`,
  ]) assert.equal(again(good), 0, good)
})
