// What a test file says of itself, read from its code (T-305): which files of the repository it reads by a path, and
// how long each of its tests may take. What cannot be worked out is said so, never left out. Pure, as test-changes.mjs.
import { posix } from 'node:path'

import { hasBody, parsed } from './test-changes.mjs'

const walk = (ts, node, see) => {
  see(node)
  ts.forEachChild(node, one => walk(ts, one, see))
}
const calledName = (ts, node) => (ts.isIdentifier(node.expression) ? node.expression.text : ts.isPropertyAccessExpression(node.expression) ? node.expression.name.text : '')

// ------------------------------------------------------------------------------------------------ files it reads

/** Calls that give back the path they are given, as far as which file it is goes. */
const SAME = new Set(['fileURLToPath', 'pathToFileURL', 'realpathSync', 'normalize', 'String', 'toString'])
const JOINS = new Set(['join', 'resolve', 'URL'])
const READS = /^(readFile|readdir|exists|stat|lstat|open|opendir|access|createReadStream|copyFile|cp|watch)(Sync)?$/
const PLACE_IN_TEXT = /import\.meta\.(url|dirname|filename)|__dirname|__filename|process\.cwd\(\)/

/**
 * The files and folders of the repository that `file` reads by a path (not its imports), from the repository's root.
 * `unknown` says why they cannot all be worked out, '' where they can. `cwd` is the folder its tests run in.
 */
export function readsOf(ts, file, text, files, cwd) {
  const { source } = parsed(ts, file, text)
  const paths = new Set()
  let unknown = ''
  const unclear = (node, why) => (unknown ||= `第 ${source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1} 行${why}`)
  const declared = new Map()
  walk(ts, source, node => {
    if ((ts.isVariableDeclaration(node) || ts.isParameter(node) || ts.isBindingElement(node)) && ts.isIdentifier(node.name)) declared.set(node.name.text, [...(declared.get(node.name.text) ?? []), node])
  })
  const isConst = node => ts.isVariableDeclaration(node) && ts.isVariableDeclarationList(node.parent) && (node.parent.flags & ts.NodeFlags.Const) !== 0

  /** { text } for a string, { path } for a place in the repository, undefined for what is known only as it runs. */
  const value = (node, depth = 0) => {
    if (!node || depth > 12) return undefined
    const of = one => value(one, depth + 1)
    if (ts.isStringLiteralLike(node)) return { text: node.text }
    if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isNonNullExpression(node) || ts.isAwaitExpression(node)) return of(node.expression)
    if (ts.isTemplateExpression(node)) {
      const parts = node.templateSpans.map(span => [of(span.expression), span.literal.text])
      if (parts.some(([one]) => !one) || (node.head.text && parts.some(([one]) => one.path !== undefined))) return undefined
      const whole = node.head.text + parts.map(([one, rest]) => (one.path ?? one.text) + rest).join('')

      return parts.some(([one]) => one.path !== undefined) ? { path: posix.normalize(whole) } : { text: whole }
    }
    if (ts.isIdentifier(node)) {
      if (node.text === '__dirname') return { path: `${posix.dirname(file)}/` }
      if (node.text === '__filename') return { path: file }
      const own = declared.get(node.text)

      return own?.length === 1 && isConst(own[0]) ? of(own[0].initializer) : undefined
    }
    if (ts.isPropertyAccessExpression(node)) {
      if (ts.isMetaProperty(node.expression)) return node.name.text === 'dirname' ? { path: `${posix.dirname(file)}/` } : ['url', 'filename'].includes(node.name.text) ? { path: file } : undefined

      return ['href', 'pathname'].includes(node.name.text) ? of(node.expression) : undefined
    }
    if (!ts.isCallExpression(node) && !ts.isNewExpression(node)) return undefined
    const name = calledName(ts, node)
    const args = node.arguments ?? []
    if (name === 'cwd' && node.getText(source) === 'process.cwd()') return { path: `${cwd}/` }
    if (SAME.has(name)) return of(args[0] ?? node.expression.expression)
    if (name === 'dirname') {
      const one = of(args[0])

      return one?.path === undefined ? undefined : { path: `${posix.dirname(one.path)}/` }
    }
    if (name === 'URL') {
      const [to, from] = [of(args[0]), of(args[1])]

      return to?.text === undefined || from?.path === undefined ? undefined : { path: posix.join(from.path.endsWith('/') ? from.path : posix.dirname(from.path), to.text) }
    }
    if (JOINS.has(name) && args.length) {
      const [start, ...rest] = args.map(of)
      if (!start || rest.some(one => one?.text === undefined)) return undefined

      return start.path === undefined ? { text: posix.join(start.text, ...rest.map(one => one.text)) } : { path: posix.join(start.path, ...rest.map(one => one.text)) }
    }

    return undefined
  }

  const add = (node, path) => {
    const clean = posix.normalize(path).replace(/\/$/, '')
    if (clean.startsWith('..')) return
    if (clean === file && !ts.isCallExpression(node.parent)) return
    paths.add(clean === '' ? '.' : clean)
  }
  /** A place in the repository, as far as it is built on: recorded where that can be worked out. */
  const follow = place => {
    let at = place
    while (at.parent && !ts.isVariableDeclaration(at.parent) && value(at.parent)?.path !== undefined) at = at.parent
    const user = at.parent
    if (ts.isVariableDeclaration(user) && isConst(user)) {
      const isShared = user.parent.parent.modifiers?.some(one => one.kind === ts.SyntaxKind.ExportKeyword)
      // Followed from each of its uses, in this file.
      if (!isShared && (declared.get(user.name.text)?.length ?? 0) === 1) return
    }
    if (ts.isCallExpression(user) || ts.isNewExpression(user)) {
      const name = calledName(ts, user)
      if (name === 'createRequire') {
        const own = ts.isVariableDeclaration(user.parent) ? user.parent.name.text : undefined
        walk(ts, source, one => {
          if (!ts.isCallExpression(one) || !(one.expression === user || (own && ts.isIdentifier(one.expression) && one.expression.text === own))) return
          const given = one.arguments[0]
          if (!given || !ts.isStringLiteralLike(given) || given.text.startsWith('.')) unclear(one, '用 require 讀檔，看不出是哪個檔案')
        })

        return
      }
      if (JOINS.has(name) || name === 'relative') return void unclear(at, '的路徑是用變數組的')
      if (value(at).path === file && !READS.test(name) && !SAME.has(name)) return void unclear(at, '把自己的位置交給別的函式')
    } else if (ts.isTemplateSpan(user) || ts.isBinaryExpression(user)) return void unclear(at, '的路徑是用變數組的')
    add(at, value(at).path)
  }
  walk(ts, source, node => {
    if (ts.isStringLiteralLike(node) || ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node)) {
      if (PLACE_IN_TEXT.test(node.text)) unclear(node, '寫出一段自己找位置的程式')
      const isPart = ts.isImportDeclaration(node.parent) || ts.isExportDeclaration(node.parent) || ts.isLiteralTypeNode(node.parent) || (ts.isNewExpression(node.parent) || ts.isCallExpression(node.parent)) && (JOINS.has(calledName(ts, node.parent)) || node.parent.expression.kind === ts.SyntaxKind.ImportKeyword)
      // A path that leads out of its folder, kept in a list or a table: what reads it is not seen from here.
      if (!isPart && /^\.\.?\//.test(node.text)) {
        const places = [posix.join(cwd, node.text), posix.join(posix.dirname(file), node.text)].map(path => path.replace(/\/$/, ''))
        if (places.some(path => files.some(one => one === path || one.startsWith(`${path}/`)))) unclear(node, '把檔案路徑放在變數或清單裡')
      }

      return
    }
    if (ts.isIdentifier(node) && !ts.isPropertyAccessExpression(node.parent) && !declared.get(node.text)?.some(one => one.name === node) && !ts.isPropertyAssignment(node.parent)) {
      const own = declared.get(node.text)
      if (['__dirname', '__filename'].includes(node.text) || (own?.length === 1 && value(node)?.path !== undefined)) follow(node)
      else if (own?.length > 1 && own.some(one => isConst(one) && value(one.initializer)?.path !== undefined)) unclear(node, `的 ${node.text} 有好幾個意思`)
    } else if (ts.isIdentifier(node) && ts.isPropertyAssignment(node.parent) && node.parent.initializer === node && value(node)?.path !== undefined) follow(node)
    if (ts.isPropertyAccessExpression(node) && (ts.isMetaProperty(node.expression) ? value(node) : ts.isIdentifier(node.expression) && value(node.expression)?.path !== undefined)) follow(ts.isMetaProperty(node.expression) ? node : node.expression)
    if (!ts.isCallExpression(node)) return
    const name = calledName(ts, node)
    if (node.getText(source) === 'process.cwd()') follow(node)
    if (/^glob(Sync)?$/.test(name)) unclear(node, '用萬用字元找檔案')
    if (node.expression.kind === ts.SyntaxKind.ImportKeyword && !value(node.arguments[0])) unclear(node, '載入的程式由變數決定')
    const given = READS.test(name) ? value(node.arguments[0])?.text : undefined
    if (given !== undefined && !/^([/\\]|\w:)/.test(given)) add(node, posix.join(cwd, given))
  })

  return { paths: [...paths], unknown }
}

// ------------------------------------------------------------------------------------------------------- limits

/** Claude Code's own limit for a test of a mod, the shortest that holds where none is written. */
export const UNKNOWN_MS = 5000
const escaped = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** The number an expression of constants comes to; undefined where it is known only as the test runs. */
function number(ts, node, constants) {
  if (!node) return undefined
  if (ts.isNumericLiteral(node)) return Number(node.text)
  if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node)) return number(ts, node.expression, constants)
  if (ts.isIdentifier(node)) return constants.get(node.text)
  if (!ts.isBinaryExpression(node)) return undefined
  const [a, b] = [number(ts, node.left, constants), number(ts, node.right, constants)]
  if (a === undefined || b === undefined) return undefined

  return { '+': a + b, '-': a - b, '*': a * b, '/': a / b }[node.operatorToken.getText()]
}

/**
 * The tests of a file and the limit of each. `texts` are the file and what it shares, [{ file, text }]. `titled`: those
 * whose name is written out, by [{ source, pattern, weight, ms }]; `others` the limits of tests named as they run;
 * `suites` the names of suites; `unclear` the limits that cannot be worked out. `usual` holds where none is written.
 */
export function limitsOf(ts, texts, usual) {
  const files = texts.map(one => parsed(ts, one.file, one.text))
  const read = files.map(one => one.source)
  const wrappers = files.flatMap(one => one.wrappers)
  const constants = new Map()
  for (const source of read) walk(ts, source, node => {
    // A limit that a function of the file gives its tests, unless one is told otherwise: seen at that test.
    if ((ts.isVariableDeclaration(node) || (ts.isParameter(node) && /timeout/i.test(node.name.getText(source)))) && ts.isIdentifier(node.name)) {
      const ms = number(ts, node.initializer, constants)
      if (ms !== undefined) constants.set(node.name.text, Math.min(ms, constants.get(node.name.text) ?? Infinity))
    }
  })
  const out = { titled: [], others: [], suites: [], unclear: [] }
  const isTest = node => ts.isCallExpression(node) && (['test', 'it', 'kitTest'].includes(rootOf(ts, node)) || (calledName(ts, node) === 'test' && hasBody(ts, node)) || (ts.isIdentifier(node.expression) && wrappers.some(one => one.name === node.expression.text)))
  const isSuite = node => ts.isCallExpression(node) && ['describe', 'suite'].includes(rootOf(ts, node))
  const written = (source, node) => {
    for (const given of node.arguments) {
      const plain = number(ts, given, constants)
      if (plain >= 1000) return plain
      if (!ts.isObjectLiteralExpression(given)) continue
      const field = given.properties.find(one => /^timeout(Ms)?$/.test(one.name?.text ?? ''))
      if (!field) continue
      const ms = ts.isPropertyAssignment(field) ? number(ts, field.initializer, constants) : constants.get(field.name.text)
      if (ms === undefined) out.unclear.push(`${source.fileName} 第 ${source.getLineAndCharacterOfPosition(field.getStart(source)).line + 1} 行`)

      // Not known: judged by the shortest usual limit there is, so that a slow test is not passed over.
      return ms ?? UNKNOWN_MS
    }

    return undefined
  }
  /** The limit of a test: its own, else that of the function of the file it goes through, else of what it stands in. */
  const limitAt = (source, node, depth = 0) => {
    const own = written(source, node)
    if (own !== undefined || depth > 5) return own
    const name = ts.isIdentifier(node.expression) ? node.expression.text : ''
    const inSight = wrappers.filter(one => one.name === name && !holds(one.node, node))
    const nearest = inSight.filter(one => holds(one.scope, node)).sort((a, b) => b.scope.pos - a.scope.pos)[0]
    const through = (nearest ? [nearest] : inSight.filter(one => one.scope.kind === ts.SyntaxKind.SourceFile)).flatMap(one => {
      const found = []
      walk(ts, one.node, inner => void (isTest(inner) && found.push(limitAt(inner.getSourceFile(), inner, depth + 1))))

      return found
    })
    if (through.length) return Math.min(...through.map(ms => ms ?? usual))
    for (let at = node.parent; at; at = at.parent) if (isTest(at) || isSuite(at)) return limitAt(source, at, depth + 1)

    return undefined
  }
  for (const source of read) walk(ts, source, node => {
    if (!isTest(node) && !isSuite(node)) return
    const title = node.arguments[0]
    const parts = title && ts.isStringLiteralLike(title) ? [title.text] : title && ts.isTemplateExpression(title) ? [title.head.text, ...title.templateSpans.map(span => span.literal.text)] : undefined
    const one = parts?.some(Boolean) ? { source: title.getText(source), pattern: new RegExp(`(^|\\W)${parts.map(escaped).join('[^]*')}$`), weight: parts.join('').length } : undefined
    if (isSuite(node)) return void (one && out.suites.push(one))
    const ms = limitAt(source, node)
    if (one) out.titled.push({ ...one, ms: ms ?? usual })
    else if (ms !== undefined) out.others.push(ms)
  })
  out.usual = Math.min(usual, ...out.others)

  return out
}
const holds = (outer, node) => outer.getSourceFile() === node.getSourceFile() && outer.pos <= node.pos && node.end <= outer.end
const rootOf = (ts, node) => {
  let at = node.expression
  while (ts.isPropertyAccessExpression(at) || ts.isElementAccessExpression(at) || ts.isCallExpression(at)) at = at.expression

  return ts.isIdentifier(at) ? at.text : ''
}
/** Of entries with a pattern, the one that says most of `name`; of two that say the same, the lower limit. */
export const bestFor = (entries, name) => entries.filter(one => one.pattern.test(name)).sort((a, b) => b.weight - a.weight || (a.ms ?? 0) - (b.ms ?? 0))[0]
