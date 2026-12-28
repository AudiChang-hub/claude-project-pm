// Has the mod draw the made-up project (acme.ts) and writes what it drew to drawn.js, which board.html, hero.html and
// overview.html show. capture.ps1 runs it first; to look at the pages in a browser, run it yourself from the repository
// root: node docs/demo/draw.mjs [version]   (needs core's dev dependencies: npm ci in core/)
import { readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const here = file => fileURLToPath(new URL(file, import.meta.url))
const { build } = createRequire(here('../../core/package.json'))('esbuild')
const { outputFiles } = await build({
  entryPoints: [here('acme.ts')],
  bundle: true,
  write: false,
  format: 'esm',
  platform: 'node',
  alias: { 'claude-code': here('engine.ts') },
  inject: [here('engine.ts')],
  jsx: 'transform',
  jsxFactory: 'h',
  jsxFragment: 'Fragment',
  tsconfigRaw: {},
})
const { drawAll } = await import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].contents).toString('base64')}`)
const version = process.argv[2] ?? JSON.parse(await readFile(here('../../.claude-plugin/plugin.json'), 'utf8')).version
const drawn = await drawAll(version)
await writeFile(here('drawn.js'), `// Written by draw.mjs from what hooks/ draws: not kept in git.\nwindow.DRAWN = ${JSON.stringify(drawn)}\n`)
for (const [lang, { bandAlt }] of Object.entries(drawn)) console.log(`${lang}: ${bandAlt}`)
