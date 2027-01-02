// Whether a range of commits may have made its tests weaker (T-305). It knows no list of bad changes: a change that
// cannot be shown to be harmless is an item, and each item needs its own reason. Harmless are spacing, line breaks,
// comments, a whole test that only moved, a lower time limit, and a test that is completely new.
// Pure: trees of text come in ({ files, read(file) }), items go out; the TypeScript and YAML parsers are handed in.
import { createHash } from 'node:crypto'
import { posix } from 'node:path'

const CODE = /\.(tsx?|jsx?|mjs|cjs|mts|cts)$/
/** In a folder of tests, or called a test. */
const AMONG_TESTS = /(^|\/)(tests?|__tests__|specs?)\/|\.(test|spec)\.[^/.]+$|(^|\/)test\.[^/.]+$/
const WORKFLOW = /^\.github\/workflows\/[^/]+\.ya?ml$/
const TEST = new Set(['test', 'it', 'kitTest'])
const SUITE = new Set(['describe', 'suite'])
const HOOK = new Set(['before', 'after', 'beforeEach', 'afterEach', 'beforeAll', 'afterAll'])
const OFF = new Set(['skip', 'only', 'todo', 'skipIf', 'runIf', 'fails', 'runOnly'])

export const isAmongTests = file => AMONG_TESTS.test(file)
const oneLine = (text, most = 220) => {
  const line = text.replace(/\s+/g, ' ').trim()

  return line.length > most ? `${line.slice(0, most)}…（共 ${line.length} 字）` : line
}
/** An id that stays the same as long as the change does, wherever its lines have moved to. */
const idOf = (...parts) => createHash('sha1').update(parts.join('\0')).digest('hex').slice(0, 6)
export const item = (file, head, lines = [], ...same) => ({ id: idOf(file, head, ...(same.length ? same : lines)), file, head, lines })

// ------------------------------------------------------------------------------------------ which files are run

const asPattern = glob => new RegExp(`^${glob.split(/(\*\*\/|\*)/).map(part => (part === '**/' ? '(.*/)?' : part === '*' ? '[^/]*' : part.replace(/[.+?^${}()|[\]\\]/g, '\\$&'))).join('')}$`)

/** The patterns of test files that the package scripts and the workflows name, as [{ group, pattern }]. */
export function runPatterns(at) {
  const found = new Map()
  const add = (folder, glob) => {
    const path = posix.join(folder, glob)
    found.set(path, { group: posix.dirname(path.split('*')[0] + 'x'), pattern: asPattern(path) })
  }
  const globs = text => [...text.matchAll(/[\w./-]*\*[\w.*/-]*\.(?:test|spec)\.\w+/g)].map(m => m[0])
  for (const file of at.files) {
    if (/(^|\/)package\.json$/.test(file) && !file.includes('node_modules/')) {
      for (const glob of globs(JSON.stringify(json(at.read(file)).scripts ?? {}))) add(posix.dirname(file), glob)
    } else if (WORKFLOW.test(file)) for (const glob of globs(at.read(file).replace(/^\s*#.*$/gm, ''))) add('.', glob)
  }

  return [...found.values()]
}
const json = text => {
  try {
    return JSON.parse(text) ?? {}
  } catch {
    return {}
  }
}
/** The group of tests that `file` is run with; null where nothing runs it. */
const groupOf = (file, patterns) => patterns.find(one => one.pattern.test(file))?.group ?? null

// ------------------------------------------------------------------------------------------------ code as tokens

/** What is called: `test.skip` and `test['skip']` are ['test', 'skip']. */
function calleeOf(ts, call) {
  const names = []
  let at = call.expression
  while (at) {
    if (ts.isIdentifier(at)) return [at.text, ...names]
    if (ts.isPropertyAccessExpression(at)) names.unshift(at.name.text)
    else if (ts.isElementAccessExpression(at) && ts.isStringLiteralLike(at.argumentExpression)) names.unshift(at.argumentExpression.text)
    else if (!ts.isCallExpression(at) && !ts.isParenthesizedExpression(at) && !ts.isNonNullExpression(at)) return []
    at = at.expression
  }

  return []
}
/** `t.test('title', …)` is given what to do; `/x/.test(text)` of a pattern is given one text, and is no test. */
export const hasBody = (ts, call) => call.arguments.length > 1 || call.arguments.some(one => ts.isArrowFunction(one) || ts.isFunctionExpression(one) || ts.isSpreadElement(one))
const isTestCall = (ts, node, wrappers = []) => {
  if (!ts.isCallExpression(node)) return false
  const [root, ...rest] = calleeOf(ts, node)

  return TEST.has(root) || (!rest.length && wrappers.some(one => one.name === root)) || (rest.at(-1) === 'test' && hasBody(ts, node))
}
const isSuiteCall = (ts, node) => ts.isCallExpression(node) && SUITE.has(calleeOf(ts, node)[0])

/** The number in `timeout: 60_000` of a test's own options, where `node` is that number. */
function isOwnLimit(ts, node) {
  const field = node.parent
  const call = field?.parent?.parent

  return ts.isPropertyAssignment(field) && field.initializer === node && /^timeout(Ms)?$/.test(field.name.text ?? '') && ts.isObjectLiteralExpression(field.parent) && ts.isCallExpression(call) && call.arguments.includes(field.parent) && (isTestCall(ts, call) || isSuiteCall(ts, call))
}

/** Functions of a file that make a test of what they are given, such as `two('title', …)`: [{ name, node, scope }]. */
function wrappersIn(ts, source) {
  const functions = []
  const visit = node => {
    const body = ts.isVariableDeclaration(node) ? node.initializer : node
    if (node.name && ts.isIdentifier(node.name) && body && (ts.isFunctionDeclaration(body) || ((ts.isArrowFunction(body) || ts.isFunctionExpression(body)) && ts.isVariableDeclaration(node)))) functions.push({ name: node.name.text, node: body, scope: ts.isFunctionDeclaration(node) ? node.parent : node.parent.parent.parent })
    ts.forEachChild(node, visit)
  }
  visit(source)
  const found = []
  for (let more = true; more; ) {
    const next = functions.filter(one => !found.includes(one) && first(ts, one.node, child => isTestCall(ts, child, found)))
    found.push(...next)
    more = next.length > 0
  }

  return found
}

/** A file, parsed: its tree, the constants that are nothing but limits of tests, and whether it can be read at all. */
export function parsed(ts, file, text) {
  const source = ts.createSourceFile(file, text.replaceAll('\r\n', '\n'), ts.ScriptTarget.Latest, true, /x$/.test(file) ? ts.ScriptKind.TSX : /\.[cm]?js$/.test(file) ? ts.ScriptKind.JS : ts.ScriptKind.TS)
  const uses = new Map()
  const visit = node => {
    if (ts.isIdentifier(node)) uses.set(node.text, [...(uses.get(node.text) ?? []), node])
    ts.forEachChild(node, visit)
  }
  visit(source)
  const limits = new Set()
  for (const [name, nodes] of uses) {
    const [own, ...others] = nodes
    const declared = own.parent
    if (ts.isVariableDeclaration(declared) && declared.name === own && declared.initializer && ts.isNumericLiteral(declared.initializer) && others.length && others.every(one => isOwnLimit(ts, one)) && !declared.parent.parent.modifiers) limits.add(name)
  }

  return { ts, source, limits, wrappers: wrappersIn(ts, source), isBroken: source.parseDiagnostics.length > 0 }
}

const ENDS = ['VariableStatement', 'ExpressionStatement', 'ReturnStatement', 'ThrowStatement', 'BreakStatement', 'ContinueStatement', 'DoStatement', 'ImportDeclaration', 'ExportDeclaration', 'ImportEqualsDeclaration', 'ExportAssignment', 'TypeAliasDeclaration', 'PropertyDeclaration', 'PropertySignature', 'MethodSignature', 'DebuggerStatement']

/**
 * The code of a node without comments and spacing: [{ text, pos, end, limit? }]. What a line break can change stays:
 * each statement ends with a `;`, written or not, so `return` on a line of its own is not `return x`.
 */
function tokens({ ts, source, limits }, root, leaveOut) {
  const out = []
  const visit = node => {
    if (node === leaveOut || (node.kind >= ts.SyntaxKind.FirstJSDocNode && node.kind <= ts.SyntaxKind.LastJSDocNode)) return
    const children = node.getChildren(source)
    if (children.length) {
      children.forEach(visit)
      if (ENDS.some(name => ts.SyntaxKind[name] === node.kind)) {
        if ([';', ','].includes(out.at(-1)?.text)) out.pop()
        out.push({ text: ';', pos: node.end, end: node.end })
      }

      return
    }
    const pos = node.getStart(source)
    if (pos === node.end) return
    const one = { text: source.text.slice(pos, node.end), pos, end: node.end }
    if (ts.isStringLiteral(node)) one.text = `'${JSON.stringify(node.text)}`
    else if (ts.isNumericLiteral(node)) {
      one.text = node.text
      if (isOwnLimit(ts, node) || (ts.isVariableDeclaration(node.parent) && limits.has(node.parent.name.text))) one.limit = Number(node.text)
    }
    // A comma before a closing bracket comes and goes with the wrapping; [,] and [1,,] are longer lists, not wrapping.
    if (/^[)\]}]$/.test(one.text) && out.at(-1)?.text === ',' && !['[', ',', undefined].includes(out.at(-2)?.text)) out.pop()
    out.push(one)
  }
  visit(root)

  return out
}
const keyOf = toks => toks.map(one => one.text).join('\u0001')
const looseKey = toks => toks.map(one => (one.limit === undefined ? one.text : '#')).join('\u0001')
const noHigher = (old, now) => old.every((one, i) => one.limit === undefined || (now[i].limit > 0 && now[i].limit <= one.limit))

// ------------------------------------------------------------------------------------------------ units of a file

const first = (ts, node, wanted) => {
  let found
  const visit = one => {
    if (found) return
    if (wanted(one)) found = one
    else ts.forEachChild(one, visit)
  }
  visit(node)

  return found
}
const all = (ts, node, wanted, out = []) => {
  if (wanted(node)) out.push(node)
  ts.forEachChild(node, one => void all(ts, one, wanted, out))

  return out
}

/** The names a statement declares. */
function declares(ts, node) {
  if (ts.isVariableStatement(node)) return node.declarationList.declarations.flatMap(one => all(ts, one.name, ts.isIdentifier).map(id => id.text))
  if (ts.isImportDeclaration(node)) return node.importClause ? all(ts, node.importClause, ts.isIdentifier).map(id => id.text) : []

  return node.name && ts.isIdentifier(node.name) ? [node.name.text] : []
}

const lazily = (one, name, make) => Object.defineProperty(one, name, { configurable: true, get: () => (one[name] = make()), set: value => void Object.defineProperty(one, name, { value, writable: true }) })

/**
 * One statement of a file, or of a suite in it: { kind: test | suite | head | outside, title, toks, names, … }. `chain`
 * are the suites around it, outermost first; a loop over tests is one too. What a suite with more than a title says (its
 * `label`) counts as part of each unit in it.
 */
function unit(home, node, chain) {
  const { ts, source } = home.code
  const call = ts.isExpressionStatement(node) ? (ts.isAwaitExpression(node.expression) || ts.isVoidExpression(node.expression) ? node.expression.expression : node.expression) : undefined
  const one = { home, node, chain, names: declares(ts, node), kind: 'outside', title: '', written: node.getText(source) }
  // Worked out only where it is asked for: most units are the same as before, word for word.
  lazily(one, 'toks', () => tokens(home.code, node))
  lazily(one, 'key', () => keyOf(one.toks))
  const body = call && isSuiteCall(ts, call) ? call.arguments.at(-1) : undefined
  const isLoop = ts.isForOfStatement(node) || ts.isForStatement(node) || ts.isForInStatement(node) || (call && ts.isCallExpression(call) && ts.isPropertyAccessExpression(call.expression) && call.expression.name.text === 'forEach')
  const inner = call || isLoop || ts.isIfStatement(node) || ts.isBlock(node) ? first(ts, node, child => isTestCall(ts, child, home.code.wrappers)) : undefined
  if (body && (ts.isArrowFunction(body) || ts.isFunctionExpression(body)) && ts.isBlock(body.body)) {
    one.kind = 'suite'
    one.statements = body.body.statements
    lazily(one, 'head', () => tokens(home.code, node, body.body))
    one.isPlain = ts.isIdentifier(call.expression) && call.arguments.length === 2 && ts.isStringLiteralLike(call.arguments[0]) && !body.parameters.length
    one.title = call.arguments[0]?.getText(source) ?? ''
  } else if (isLoop && inner && ts.isBlock(loopBody(ts, node, call) ?? node)) {
    const block = loopBody(ts, node, call)
    Object.assign(one, { kind: 'suite', statements: block.statements, isPlain: false, title: source.text.slice(node.getStart(source), block.getStart(source)).trim() })
    lazily(one, 'head', () => tokens(home.code, node, block))
  } else if (inner) {
    one.kind = 'test'
    one.title = inner.arguments[0]?.getText(source) ?? ''
    // Anything else around a test, an `if` say, may keep it from running.
    one.isSimple = isLoop || inner === call
  }

  if (one.kind === 'suite') lazily(one, 'label', () => (one.isPlain ? '' : keyOf(one.head)))

  return one
}
/** What a loop goes through: the body of `for (…) { }`, or of the function given to forEach. */
const loopBody = (ts, node, call) => (call ? call.arguments[0]?.body : node.statement)
const unitsIn = (home, statements, chain = []) => statements.map(node => unit(home, node, chain))
const around = one => one.chain.map(suite => suite.label).filter(Boolean).join('\u0002')

/** Where tests are turned off, or others with them (`only`), in a piece of code. */
function turnedOff({ ts, source, wrappers }, root) {
  const found = all(ts, root, node => {
    if (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) {
      const name = ts.isPropertyAccessExpression(node) ? node.name.text : node.argumentExpression.text
      if (!OFF.has(name) || !ts.isIdentifier(node.expression)) return false
      const owner = node.expression.text

      return TEST.has(owner) || SUITE.has(owner) || (ts.isCallExpression(node.parent) && node.parent.expression === node && isContext(ts, node.expression, wrappers))
    }
    const list = node.parent
    if (!(ts.isPropertyAssignment(node) || ts.isShorthandPropertyAssignment(node)) || !OFF.has(node.name.text) || !ts.isCallExpression(list.parent) || !list.parent.arguments.includes(list)) return false

    return (isTestCall(ts, list.parent, wrappers) || isSuiteCall(ts, list.parent)) && node.initializer?.kind !== ts.SyntaxKind.FalseKeyword
  })

  return found.map(node => `第 ${source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1} 行：${oneLine((ts.isPropertyAssignment(node) ? node : node.parent).getText(source), 120)}`)
}
/** A name that is the first parameter of a test's own function: `t` in test('…', t => …). */
function isContext(ts, id, wrappers) {
  for (let at = id.parent; at; at = at.parent) if ((ts.isArrowFunction(at) || ts.isFunctionExpression(at)) && at.parameters[0]?.name.text === id.text) return ts.isCallExpression(at.parent) && isTestCall(ts, at.parent, wrappers)

  return false
}

// ------------------------------------------------------------------------------------------------ what moved

/** What a name means where a unit stands: the key of its declaration, and the names that one uses in turn. */
function meaning(one, name) {
  const { ts } = one.home.code
  const inside = list => list.find(other => other.names.includes(name))
  const found = [...one.chain].reverse().map(suite => inside(suite.children ??= unitsIn(suite.home, suite.statements, [...suite.chain, suite]))).find(Boolean) ?? inside(one.home.top)
  if (!found) return undefined
  if (!ts.isImportDeclaration(found.node)) return { key: found.key, from: found }
  const path = found.node.moduleSpecifier.text

  return { key: `import ${keyOf(tokens(one.home.code, found.node.importClause))} ${path.startsWith('.') ? posix.join(posix.dirname(one.home.file), path) : path}` }
}
const usedBy = one => new Set(all(one.home.code.ts, one.node, one.home.code.ts.isIdentifier).map(id => id.text))
const hooksOf = one => [one.home.top, ...one.chain.map(suite => (suite.children ??= unitsIn(suite.home, suite.statements, [...suite.chain, suite])))].flat().filter(other => HOOK.has(other.toks[0]?.text)).map(other => other.key).join('\u0002')

/** What is different for a test that moved from `old` to `now`: names that mean something else there, other hooks. */
function changedAround(old, now) {
  const out = []
  const seen = new Set()
  const look = (from, to) => {
    for (const name of usedBy(from)) {
      if (seen.has(name)) continue
      seen.add(name)
      const [was, is] = [meaning(from, name), meaning(to, name)]
      // Not there any more: the test fails by itself.
      if (!is) continue
      if (was?.key !== is.key) out.push(`${name} 在新的地方是別的東西：${oneLine(was ? was.key.replaceAll('\u0001', ' ') : '（原本沒有）', 90)} → ${oneLine(is.key.replaceAll('\u0001', ' '), 90)}`)
      else if (was.from) look(was.from, is.from)
    }
  }
  look(old, now)
  if (hooksOf(old) !== hooksOf(now)) out.push('前後執行的 before／after 不一樣')

  return out
}

// ------------------------------------------------------------------------------------------- what is different

/** The stretches in which two lists differ, as [from, to, from, to]. */
function stretches(a, b) {
  let start = 0
  let [i, j] = [a.length, b.length]
  while (start < i && start < j && a[start] === b[start]) start++
  while (i > start && j > start && a[i - 1] === b[j - 1]) [i, j] = [i - 1, j - 1]
  const [n, m] = [i - start, j - start]
  if (!n && !m) return []
  // Too long to compare piece by piece: all of it is shown as one.
  if (n * m > 4e6) return [[start, i, start, j]]
  const best = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1))
  for (let x = n - 1; x >= 0; x--) for (let y = m - 1; y >= 0; y--) best[x][y] = a[start + x] === b[start + y] ? best[x + 1][y + 1] + 1 : Math.max(best[x + 1][y], best[x][y + 1])
  const out = []
  for (let x = 0, y = 0; x < n || y < m; ) {
    if (x < n && y < m && a[start + x] === b[start + y]) [x, y] = [x + 1, y + 1]
    else {
      const goes = y >= m || (x < n && best[x + 1][y] >= best[x][y + 1])
      const last = out.at(-1)
      // Two stretches with next to nothing between them read as one.
      if (last && start + x - last[1] < 4 && start + y - last[3] < 4) [last[1], last[3]] = [start + x + (goes ? 1 : 0), start + y + (goes ? 0 : 1)]
      else out.push([start + x, start + x + (goes ? 1 : 0), start + y, start + y + (goes ? 0 : 1)])
      if (goes) x++
      else y++
    }
  }

  return out
}

const lineAt = (text, pos) => text.slice(0, pos).split('\n').length
/** Each difference between two pieces of code on a line of its own, with what stands around it. */
function differences(old, now, oldText, newText) {
  const keys = list => list.map(one => one.text)

  return stretches(keys(old), keys(now)).map(([a, b, c, d]) => {
    const cut = (text, list, from, to) => (from < to ? oneLine(text.slice(list[from].pos, list[to - 1].end)) : '')
    const before = a ? oneLine(oldText.slice(Math.max(old[0].pos, old[a - 1].end - 40), old[a - 1].end), 60) : ''
    const [gone, come] = [cut(oldText, old, a, b) || (a < b ? ';' : ''), cut(newText, now, c, d) || (c < d ? ';' : '')]

    return `${a < b ? `舊 ${lineAt(oldText, old[a].pos)} 行` : `新 ${lineAt(newText, now[c].pos)} 行`}：${before ? `…${before} ` : ''}${gone ? `【拿掉】${gone}` : ''}${come ? `【加上】${come}` : ''}`
  })
}
/** The same for a file no parser here reads, line by line. */
function lineDifferences(old, now) {
  const [a, b] = [old, now].map(text => text.replaceAll('\r\n', '\n').split('\n'))

  return stretches(a, b).map(([from, to, c, d]) => `${from < to ? `舊 ${from + 1} 行` : `新 ${c + 1} 行`}：${from < to ? `【拿掉】${oneLine(a.slice(from, to).join(' ⏎ '))}` : ''}${c < d ? `【加上】${oneLine(b.slice(c, d).join(' ⏎ '))}` : ''}`)
}

// ---------------------------------------------------------------------------------------------- the code of tests

/** How much of two units is the same, from 0 to 1. */
function likeness(old, now) {
  const count = new Map()
  for (const { text } of old.toks) count.set(text, (count.get(text) ?? 0) + 1)
  let same = 0
  for (const { text } of now.toks) {
    if (!count.get(text)) continue
    same++
    count.set(text, count.get(text) - 1)
  }

  return same / Math.max(old.toks.length, now.toks.length)
}

/** The items of the files in `pairs`: [{ from, file, old, now, group, groupNow }], null for a side that is not there. */
function codeItems(ts, pairs) {
  const items = []
  const olds = []
  const news = []
  for (const pair of pairs) {
    for (const [side, text, file, group, list] of [['before', pair.old, pair.from, pair.group, olds], ['after', pair.now, pair.file, pair.groupNow, news]]) {
      if (text === null) continue
      const code = pair.code[side]
      const home = (pair[side] = { pair, file, group, text: code.source.text, code })
      home.top = unitsIn(home, home.code.source.statements)
      list.push(...home.top)
    }
  }
  const taken = new Map()
  let [restOld, restNew] = [olds, news]
  const lowered = new Map()
  const match = (keyOfUnit, fits = () => true) => {
    const waiting = new Map()
    for (const one of restNew) if (keyOfUnit(one) !== null) waiting.set(keyOfUnit(one), [...(waiting.get(keyOfUnit(one)) ?? []), one])
    restOld = restOld.filter(old => {
      const list = waiting.get(keyOfUnit(old)) ?? []
      const at = list.findIndex(now => fits(old, now))
      if (at < 0) return true
      const [now] = list.splice(at, 1)
      taken.set(now, old)

      return false
    })
    restNew = restNew.filter(now => !taken.has(now))
  }
  const freshNames = pair => new Set(restNew.filter(one => one.home.pair === pair).flatMap(one => one.names))
  const where = one => `${one.home.pair.from ?? one.home.pair.file}\u0003`
  const ends = one => `\u0003${around(one)}\u0003${one.home.group ?? ''}\u0003${one.kind}`
  const heads = []
  for (;;) {
    match(one => where(one) + one.written + ends(one))
    match(one => where(one) + one.key + ends(one))
    match(one => where(one) + looseKey(one.toks) + ends(one), (old, now) => noHigher(old.toks, now.toks))
    match(one => (['test', 'suite'].includes(one.kind) && one.home.group ? one.key + ends(one) : null))
    // A helper that went to another file; not where its old file now has something else under that name.
    match(one => (one.kind === 'outside' && one.names.length && !ts.isImportDeclaration(one.node) ? one.key + ends(one) : null), old => !old.names.some(name => freshNames(old.home.pair).has(name)))
    if (![...restOld, ...restNew].some(one => one.kind === 'suite')) break
    const open = list => list.flatMap(one => {
      if (one.kind !== 'suite') return [one]
      heads.push(one)
      one.children ??= unitsIn(one.home, one.statements, [...one.chain, one])

      return one.children
    })
    const [suitesOld, suitesNew] = [restOld, restNew].map(list => list.filter(one => one.kind === 'suite' && !one.partner))
    const pairUp = same => {
      for (const old of suitesOld) {
        const now = old.partner ? undefined : suitesNew.find(one => !one.partner && one.home.pair === old.home.pair && same(old, one))
        // What is different between their heads is listed once, not again for each test in them.
        if (now) [old.partner, now.partner, now.label] = [now, old, old.label]
      }
    }
    pairUp((old, now) => keyOf(old.head) === keyOf(now.head))
    pairUp((old, now) => old.title === now.title)
    pairUp((old, now) => likeness(old, now) > 0.6)
    ;[restOld, restNew] = [open(restOld), open(restNew)]
  }
  for (const [now, old] of taken) {
    const chain = one => `${one.home.pair.file}\u0003${one.chain.map(suite => keyOf(suite.head)).join('\u0003')}`
    if (now.kind !== 'outside' && chain(now) !== chain(old)) lowered.set(now, changedAround(old, now))
  }
  for (const [now, lines] of lowered) if (lines.length) items.push(item(now.home.file, `測試 ${now.title} 搬了地方，周圍不一樣`, lines))

  // Files that are gone, or that nothing runs any more.
  for (const pair of pairs) {
    if (pair.old === null || (pair.now !== null && (pair.group === null || pair.groupNow !== null))) continue
    const left = restOld.filter(one => one.home.pair === pair)
    const tests = left.filter(one => one.kind === 'test')
    if (tests.length || pair.group === null) items.push(item(pair.from, pair.now === null ? '整個測試檔刪掉了' : pair.from === pair.file ? '這個測試檔不再被執行' : `改名成 ${pair.file}，不再被執行`, tests.map(one => `沒有搬到別處的測試：${oneLine(one.title)}`), ...left.map(one => one.key)))
    restOld = restOld.filter(one => one.home.pair !== pair)
  }

  // What is left on both sides, put together so that only the difference is shown. All of the old side is listed.
  const couples = new Map()
  const couple = same => {
    for (const old of restOld) {
      if (couples.has(old)) continue
      const now = restNew.find(one => one.home.pair === old.home.pair && one.kind === old.kind && ![...couples.values()].includes(one) && same(old, one))
      if (now) couples.set(old, now)
    }
  }
  const specifier = one => (ts.isImportDeclaration(one.node) ? one.node.moduleSpecifier.text : null)
  couple((old, now) => old.kind === 'test' && old.title === now.title)
  couple((old, now) => specifier(old) !== null && specifier(old) === specifier(now))
  couple((old, now) => old.names.some(name => now.names.includes(name)) && specifier(old) === null && specifier(now) === null)
  couple((old, now) => likeness(old, now) > 0.6)
  const renamed = new Map()
  for (const old of restOld) {
    const now = couples.get(old)
    const named = old.kind === 'test' ? `測試 ${oneLine(old.title, 100)}` : `測試以外的程式 ${old.names.slice(0, 3).join('、') || oneLine(old.node.getText(old.home.code.source), 50)}`
    if (!now) {
      items.push(item(old.home.file, `${named} 拿掉了`, [`舊 ${lineAt(old.home.text, old.toks[0].pos)} 行起：${oneLine(old.node.getText(old.home.code.source))}`], old.key))
      continue
    }
    if (old.title !== now.title) renamed.set(now.title, { file: now.home.file, old: old.title })
    const lines = differences(old.toks, now.toks, old.home.text, now.home.text)
    if (around(old) !== around(now)) lines.push(`外面包的 describe 從 ${oneLine(around(old).replaceAll('\u0001', ' ') || '（沒有條件）')} 變成 ${oneLine(around(now).replaceAll('\u0001', ' ') || '（沒有條件）')}`)
    items.push(item(now.home.file, `${named} 改了`, lines, ...lines.map(line => line.replace(/^\S+ \d+ 行/, ''))))
  }

  // Suites that say something else than before. A plain one put around tests, or taken away, changes nothing by itself.
  for (const [now, old] of taken) {
    if (now.home.pair !== old.home.pair || now.chain.length !== old.chain.length) continue
    now.chain.forEach((suite, i) => {
      if (!suite.partner && !old.chain[i].partner) [suite.partner, old.chain[i].partner] = [old.chain[i], suite]
    })
  }
  const isOld = one => one.home === one.home.pair.before
  for (const old of heads.filter(one => isOld(one) && one.partner && one.home.pair.now !== null)) {
    const now = old.partner
    if (looseKey(old.head) === looseKey(now.head) && noHigher(old.head, now.head)) continue
    items.push(item(now.home.file, `測試群組 ${oneLine(old.title, 100)} 改了`, differences(old.head, now.head, old.home.text, now.home.text), keyOf(old.head), keyOf(now.head)))
  }

  // What is new: tests only where something turns them off, anything else where there were tests before.
  const paired = new Set(couples.values())
  const holdsOld = suite => news.length > 0 && [...taken.keys(), ...paired].some(one => one.kind !== 'outside' && one.chain.includes(suite))
  for (const now of restNew.filter(one => !paired.has(one))) {
    const isNewPlace = now.home.pair.old === null || (now.home.pair.group !== null && now.home.pair.groupNow === null) || now.chain.some(suite => !holdsOld(suite))
    const text = `新 ${lineAt(now.home.text, now.toks[0].pos)} 行起：${oneLine(now.written)}`
    const off = turnedOff(now.home.code, now.node)
    if (now.kind !== 'test' && !isNewPlace) items.push(item(now.home.file, `測試以外的程式 ${now.names.slice(0, 3).join('、') || oneLine(now.node.getText(now.home.code.source), 50)} 是新加的`, [text], now.key))
    else if (off.length) items.push(item(now.home.file, `新的${now.kind === 'test' ? `測試 ${oneLine(now.title, 100)}` : '程式'} 有 skip／only／todo`, off, now.key))
    // In a new suite of a file with tests: what it needs is part of the new tests, what it does at once may reach the others.
    else if (now.kind === 'outside' && now.home.pair.old !== null && now.home.pair.groupNow !== null && !now.names.length && !HOOK.has(now.toks[0]?.text)) items.push(item(now.home.file, `新的測試群組裡直接執行的程式 ${oneLine(now.written, 50)}`, [text], now.key))
    else if (now.kind === 'test' && !now.isSimple) items.push(item(now.home.file, `新的測試 ${oneLine(now.title, 100)} 只在某個條件下才跑`, [text], now.key))
  }
  for (const head of heads.filter(one => !isOld(one) && !one.partner && !one.isPlain)) {
    const off = turnedOff(head.home.code, head.node.expression).filter((_, i) => i === 0 && /\b(skip|only|todo)/.test(head.head.map(one => one.text).join(' ')))
    if (off.length) items.push(item(head.home.file, `新的測試群組 ${oneLine(head.title, 100)} 有 skip／only／todo`, off, keyOf(head.head)))
  }

  return { items, renamed }
}

// --------------------------------------------------------------------------------- commands that run the tests

const SAYS_TEST = /\btests?\b|test[\\/:.]|spec\b|typecheck|validate/i
/** A command without its comments and spacing, and the limit in it apart. */
const command = text => {
  const plain = text.includes('<<') ? text : text.replace(/^\s*#.*$/gm, '')
  const limits = []

  return { text: plain.replace(/--test-timeout[= ](\d+)/g, (_, ms) => (limits.push(Number(ms)), '--test-timeout=#')).replace(/[ \t]+/g, ' ').replace(/\s*\n\s*/g, '\n').trim(), limits }
}
const isSameCommand = (a, b) => {
  const [old, now] = [command(a), command(b)]

  return old.text === now.text && old.limits.every((ms, i) => now.limits[i] > 0 && now.limits[i] <= ms)
}

/** The package scripts that a test run goes through: those about tests, what they call, and what comes before them. */
function testScripts(scripts) {
  const names = new Set(Object.keys(scripts).filter(name => SAYS_TEST.test(name) || SAYS_TEST.test(String(scripts[name]))))
  for (const name of names) for (const next of [`pre${name}`, `post${name}`, ...[...String(scripts[name]).matchAll(/\b(?:npm run|npm|pnpm|yarn|bun run) ([\w:-]+)/g)].map(m => m[1])]) if (next in scripts) names.add(next)

  return names
}
function packageItems(file, old, now) {
  const [before, after] = [old, now].map(text => json(text).scripts ?? {})
  const names = new Set([...testScripts(before), ...testScripts(after)])

  return [...names].flatMap(name => {
    if (before[name] === after[name] || (before[name] && after[name] && isSameCommand(before[name], after[name]))) return []

    return [item(file, `測試指令 ${name} 改了`, [`【拿掉】${before[name] ?? '（沒有）'}`, `【加上】${after[name] ?? '（沒有）'}`])]
  })
}

const sorted = value => (Array.isArray(value) ? value.map(sorted) : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1)).map(([key, one]) => [key, sorted(one)])) : value)
const said = value => (value === undefined ? '（沒有）' : typeof value === 'string' ? value : JSON.stringify(sorted(value)))

function workflowItems(yaml, file, old, now) {
  let before
  let after
  try {
    ;[before, after] = [old, now].map(text => yaml.parse(text, { merge: true }) ?? {})
  } catch {
    return [item(file, '執行測試的 workflow 改了，而且讀不懂', lineDifferences(old, now))]
  }
  const items = []
  const fields = (place, was, is, leave = []) => {
    for (const key of new Set([...Object.keys(was ?? {}), ...Object.keys(is ?? {})])) {
      const [a, b] = [was?.[key], is?.[key]]
      if (leave.includes(key) || said(a) === said(b)) continue
      if (key === 'timeout-minutes' && typeof a === 'number' && typeof b === 'number' && b > 0 && b < a) continue
      if (key === 'run' && typeof a === 'string' && typeof b === 'string') {
        if (isSameCommand(a, b)) continue
        items.push(item(file, `${place} 的 ${key} 改了`, lineDifferences(a, b)))
      } else items.push(item(file, `${place} 的 ${key} 改了`, [`【拿掉】${said(a)}`, `【加上】${said(b)}`]))
    }
  }
  fields('workflow', before, after, ['jobs'])
  const jobs = [before, after].map(one => one.jobs ?? {})
  for (const name of new Set(jobs.flatMap(one => Object.keys(one)))) {
    const [was, is] = jobs.map(one => one[name])
    if (!was || !is) {
      items.push(item(file, `工作 ${name} ${is ? '是新加的' : '拿掉了'}`, [oneLine(said(was ?? is))], said(was ?? is)))
      continue
    }
    fields(`工作 ${name}`, was, is, ['steps'])
    const [from, to] = [was.steps ?? [], is.steps ?? []]
    const called = step => step.name ?? step.uses?.replace(/@.*/, '') ?? oneLine(String(step.run ?? ''), 60)
    const pairs = new Map()
    for (const same of [(a, b) => said(a) === said(b), (a, b) => called(a) === called(b)]) for (const step of from) if (!pairs.has(step)) {
      const next = to.find(one => ![...pairs.values()].includes(one) && same(step, one))
      if (next) pairs.set(step, next)
    }
    for (const step of from) {
      if (pairs.has(step)) fields(`工作 ${name} 的步驟「${called(step)}」`, step, pairs.get(step))
      else items.push(item(file, `工作 ${name} 的步驟「${called(step)}」拿掉了`, [oneLine(said(step))], said(step)))
    }
    for (const step of to) if (![...pairs.values()].includes(step)) items.push(item(file, `工作 ${name} 的步驟「${called(step)}」是新加的`, [oneLine(said(step))], said(step)))
    const places = from.filter(step => pairs.has(step)).map(step => to.indexOf(pairs.get(step)))
    if (places.some((place, i) => i && place < places[i - 1])) items.push(item(file, `工作 ${name} 的步驟換了順序`, [to.map(called).join(' → ')]))
  }

  return items
}

/** The scripts that the commands which run tests start: what they leave out is not run. */
function runners(at) {
  const words = new Set()
  const add = (text, folders) => {
    for (const [word] of text.matchAll(/[\w./-]+\.(?:mjs|cjs|js|ts|ps1|sh|py)\b/g)) for (const folder of folders) words.add(posix.normalize(posix.join(folder, word)))
  }
  const packages = at.files.filter(file => /(^|\/)package\.json$/.test(file))
  for (const file of packages) {
    const scripts = json(at.read(file)).scripts ?? {}
    for (const name of testScripts(scripts)) add(String(scripts[name]), [posix.dirname(file)])
  }
  for (const file of at.files.filter(one => WORKFLOW.test(one))) for (const line of at.read(file).split('\n')) if (SAYS_TEST.test(line) && !/^\s*#/.test(line)) add(line, ['.', ...packages.map(one => posix.dirname(one))])

  return new Set(at.files.filter(file => words.has(file)))
}

// -------------------------------------------------------------------------------------------------- all of it

/**
 * `before` and `after` are the two ends of the range, `changed` its files as [{ status, from, file }]. `items`: what
 * needs a reason, each its own; `notChecked`: new test data that no check here can read; `stop`: why nothing can be
 * said; `renamed`: new title to { file, old }, for the limits.
 */
export function testChanges({ ts, yaml }, before, after, changed) {
  const [ranBefore, ranAfter] = [runPatterns(before), runPatterns(after)]
  const stop = ranBefore.length ? [] : ['package.json 和 workflow 都讀不出會執行哪些測試檔，無法判斷測試有沒有少掉']
  const items = []
  const notChecked = []
  const pairs = []
  const has = new Set(after.files)
  const starts = new Set([...runners(before), ...runners(after)])
  const touched = new Set()
  for (const { status, from, file } of changed) {
    const isNew = status === 'A' || status === 'C'
    const [old, now] = [isNew ? null : before.read(from), status === 'D' ? null : after.read(file)]
    touched.add(from)
    if (/(^|\/)package\.json$/.test(from) || /(^|\/)package\.json$/.test(file)) {
      if (!isNew && !isAmongTests(from)) items.push(...packageItems(from, old, now ?? ''))
    } else if (WORKFLOW.test(from) || WORKFLOW.test(file)) {
      if (!isNew && SAYS_TEST.test(old)) items.push(...(now === null || !WORKFLOW.test(file) ? [item(from, '執行測試的 workflow 拿掉了')] : workflowItems(yaml, file, old, now)))
    }
    if (![from, file].some(one => isAmongTests(one) || starts.has(one) || groupOf(one, ranBefore) || groupOf(one, ranAfter))) continue
    const isCode = [old === null ? file : from, now === null ? from : file].every(one => CODE.test(one))
    const code = isCode ? { before: old === null ? null : parsed(ts, from, old), after: now === null ? null : parsed(ts, file, now) } : {}
    if (isCode && !code.before?.isBroken && !code.after?.isBroken) pairs.push({ code, from: isNew ? null : from, file, old, now, group: isNew ? null : groupOf(from, ranBefore), groupNow: now === null ? null : groupOf(file, ranAfter) })
    else if (isNew) notChecked.push(file)
    else if (now === null) items.push(item(from, '測試用的檔案刪掉了', [], old))
    else if (old !== now || from !== file) {
      const isBinary = [old, now].some(text => text.includes('\0'))
      items.push(item(file, `測試用的檔案改了${from === file ? '' : `（原本是 ${from}）`}，這裡讀不懂它的程式`, isBinary ? ['不是文字檔'] : lineDifferences(old, now), old, now))
    }
  }
  // Nothing in the file changed, but what picks it up did.
  for (const file of before.files) if (!touched.has(file) && has.has(file) && groupOf(file, ranBefore) && !groupOf(file, ranAfter)) items.push(item(file, '這個測試檔不再被執行', ['執行測試的指令不再包含它']))
  const code = codeItems(ts, pairs)
  items.push(...code.items)
  // Two changes that are alike in every word still are two items.
  const seen = new Map()
  for (const one of items) {
    const count = (seen.get(one.id) ?? 0) + 1
    seen.set(one.id, count)
    if (count > 1) one.id = `${one.id}-${count}`
  }

  items.sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : 0))

  return { items, notChecked, stop, renamed: code.renamed }
}
