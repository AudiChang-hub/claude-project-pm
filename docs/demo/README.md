# README images

The README and how-it-works images are drawn from made-up data ("Acme Storefront"). Nothing here reads a real
session, `~/.claude/project-pm/` or `~/.project-pm/`.

| Source | Images | Used in |
| --- | --- | --- |
| `overview.html?lang=en` · `?lang=zh-TW` | `overview.png` · `overview-zh-TW.png` | The top of each README |
| `hero.html?lang=…&theme=light` · `&theme=dark` | `hero-light.png`, `hero-dark.png` and their `-zh-TW` versions | The first screen of each README (`<picture>`) |
| `board.html?lang=…&theme=light` · `&theme=dark` | `board-light.png`, `board-dark.png` and their `-zh-TW` versions | *See the board*, chosen by GitHub's light or dark theme (`<picture>`) |
| `board.html?lang=…&theme=light&view=states` | `how-states.png` · `how-states-zh-TW.png` | The status table in docs/how-it-works*.md |
| `webboard.mts` (the real web board) | `web-board-light.png`, `web-board-dark.png` and their `-zh-TW` versions; `how-qa*.png`, `how-guidelines*.png` | The CLI part of each README; docs/how-it-works*.md |
| `webboard.mts` with `terminal.html` (the core's real output) | `cli-chat.png`, `cli-board.png` and their `-zh-TW` versions | *See it in the CLI* in each README |

- `overview.html` is the v1.9.1 one-page overview: the two ways in (the desktop app through the mod,
  which uses the core from v1.1 on, and the CLI through the core's MCP server and hooks) on one shared
  core and one ledger, the v0.8.0 sessions-and-agents diagram, the QA layer (`docs/design/qa.md`) with
  the pre-push hook, and v1.6's three new pieces, all of the creature in the PM's band (T-92): the project as
  an alien organism you raise; its evolution on the Kardashev scale (K = log₃(1 + X/216), spore to hive-mind,
  then Type I, II, III and III+ without end); and a genome of its own per project, its traits grown from its
  history. Under them, the sketch of the desktop window (T-88, redrawn for T-92): the creature with its vital
  signs and growth panel in the PM's band above the prompt, the pane on the right the board alone, the web
  board keeping the galaxy and the timeline. Under the sketch, one line with two of v1.9.1's fixes
  (T-141, T-140): a first Set up asks before it writes over what you changed, and projects that share a git
  hooks folder each keep their push check. The
  sketch also has v1.7's progress (T-116): rings round the buds and four bars under the creature, without numbers.
  Under those are the three figures of the creature's body (T-160), a bar each, with a note beside the sketch. That note
  carries no version yet: give it one when it is released.
  It does not show T-48 (the PM managing its own context) yet. Its four costs
  are the T-30 quota measurements in input-equivalent tokens (PM rule 10 in `hooks/messages.ts`, which
  the core's PM gets too); it shows no other number.
- `board.html` is the PM's pane for a made-up project ("Acme Storefront"). Its pictures and
  colors are copied from `hooks/view.tsx` and `hooks/sessions.ts`. The status runes and the sweep
  rings are `hooks/scifi.ts` itself (T-58, T-63), compiled with `npx esbuild ../hooks/scifi.ts
  --format=esm` from `core/`, its closing `export { … }` list turned into the `return { … }` the page
  reads, and pasted between the page's `scifi:begin` and `scifi:end` markers. The galaxy (T-73) is
  `hooks/galaxy.ts` itself, compiled the same way (`npx esbuild ../hooks/galaxy.ts --format=esm`), its two
  `import` lines dropped, between `galaxy:begin` and `galaxy:end`; it takes `t()` from the page and
  `isSameId` and `isAgentId` as copied from `hooks/qa.ts`. The page feeds it as `renderPane()`'s model feeds
  `cosmosScene()`. Since T-88 the pane draws no galaxy, no timeline, no legend and no button per body, and
  since T-92 the PM's band above the prompt draws the project as a creature, `organismBand()` in
  `hooks/organism.ts` (the history, `hooks/cosmic.ts`, `hooks/sky.ts`, organism.ts and, since T-160,
  `hooks/condition.ts` are compiled into the same block), fed the same sessions, agents and items, and the history below with the genome of the key
  `acme-storefront`. `view=band` shows the band in a conversation column `&col=` px wide (1000 when not
  given), the picture drawn as the desktop app draws a live Svg (`leafFrame`: a sandboxed frame at the leaf's
  width and height); `&evolve=1` and `&pulse=1` play its evolution moment and T-15's pulse once.
  Under the creature are the items' progress (T-116, the page's `PROGRESS`) and its body (T-160: battery 86%, 62% of the
  5-hour quota left, refilled at 14:30, Claude at 12% of the processor, all made up); `&asleep=1` shows it asleep, with the
  battery at 42%. The web
  board keeps the galaxy and the timeline, and its bodies still open their cards.
  Its words are from `hooks/messages.ts` (only the keys the pane uses; every `galaxy.*`, `organism.*`, `progress.*` and `body.*` key,
  `list.joiner`, `qa.awaiting`, `usage.pluggedIn` and `usage.onBattery` word for word between the `words:en` and `words:zh-TW` markers), and its layout
  follows `renderPane()`. `&w=360` draws the pane at that width (500 when not given). The history is fed a made-up history, the same as `webboard.mts`'s so the pane and the web board show the
  same stage: the project began 240 days ago, its six done items closed on days 10, 35, 90, 150, 215 and 236 (the last, T-15),
  and a release every 30 days from day 20 (`v0.1.0` to `v0.8.0`), which puts it at Cosmic Noon (z 2.55,
  Population I) on the web board and makes the band's creature an organism (X ≈ 71, K 0.26). The band picture's alt text, as the band gives it, is on `#app`'s `data-alt`. The line under the progress counts the open items by kind as
  `openBreakdown` in `hooks/qa.ts` does (T-42: "5 open: 2 awaiting QA · 3 on track"), each item once,
  in `OPEN_COLOR`'s colors. Each session card has its context line as `contextLine` in
  `hooks/context.ts` writes it (T-48: "context 118k · idle 12m · wake ≈12k"), from the page's
  `CONTEXT` figures, which `webboard.mts` seeds too, all under the 200k hand-over threshold so
  *Needs attention* holds no hand-over. When those change, update this page to match. `view=states` shows
  only the session cards of the statuses under *Needs attention*, with a usage limit (whose words are
  Claude Code's own error, in English in either language) and a session waiting on CI added.
- `hero.html` is a schematic Claude Code desktop window: the person asks the PM whether anything is
  slipping, and the PM answers from what the board pane beside it (`board.html` in an iframe) shows.
  Above its prompt is the PM's band (since T-88): `board.html?view=band&bare=1&col=596`, the band's box alone at
  the conversation column's width (its narrow layout), which tells the page how tall it is. The window is
  870 px tall so the pane ends below a whole card. Keep its answer in step with `board.html`'s fixture.
- `terminal.html` is a schematic terminal (T-46), dark in both of GitHub's themes. `webboard.mts` fills it
  with the core's own output for the board scene: `cli-chat` shows the first lines of what the board tool
  answers the model, and `cli-board` what `project-pm board` prints for people (`git pm board`, the alias
  init adds), down to its work items. Only the question and the PM's answer are written in the page; keep
  the answer in step with the board scene's data. `node --import tsx ../docs/demo/webboard.mts --cli-text`
  (and `--zh`) prints that output to check against. The shots are scaled to 1600 px wide and reduced like
  the others.
- `webboard.mts` takes its pictures of the core's own web board: it writes made-up data into a
  temporary `PROJECT_PM_HOME` (and a temporary home folder), starts `serve()` from
  `core/src/http.ts` on it, and captures the page with headless Edge or Chrome over the DevTools
  protocol. Only git and gh are answered by the script (gh says the CI run failed; git knows only the
  made-up release tags `v0.1.0` to `v0.8.0`, dated as `board.html`'s history, and the board scene's done
  items carry that history's times), so every word on
  the page is the core's, with one exception: the project's folder. Since T-47 the web board takes in
  only plain absolute folders, so the project is kept at a made-up one (`C:\code\acme-storefront`,
  never read) and the script shows it, in the page's text and in the CLI output, as
  `~/code/acme-storefront`. Each session carries a made-up context size (T-48), as the core's Stop
  hook records it. A shot fails if the page still shows that folder's real spelling or a full session
  id.

To regenerate (Windows, with Edge or Chrome), from the repository root:

```powershell
pwsh docs/demo/capture.ps1
```

Name images to redraw only those (`pwsh docs/demo/capture.ps1 overview.png`). The web board's images
come from the core, with its dev dependencies (from the repository root):

```powershell
cd core; npm ci; node scripts/web-assets.mjs; node --import tsx ../docs/demo/webboard.mts; cd ..
```

Every page shot is transparent outside its rounded corners, so GitHub's light or dark page shows
through. Then crop each to its content and reduce it to 256 colors, keeping the transparency:

```bash
python -c "from PIL import Image; [(lambda p: (lambda im: im.crop(im.getchannel('A').getbbox()).quantize(256, method=Image.Quantize.FASTOCTREE, dither=Image.Dither.FLOYDSTEINBERG).save(p, optimize=True))(Image.open(p).convert('RGBA')))(f'docs/images/{n}.png') for n in ('overview', 'overview-zh-TW', 'board-light', 'board-dark', 'board-light-zh-TW', 'board-dark-zh-TW')]"
```

The hero images are scaled to 1600 px wide and `how-states*.png` kept at 1000 px before reducing. The
web board's shots are rectangles: round their corners (radius 28 px for the README ones, 24 px for
the how-it-works crops), scale them to 1600 px (README) or 1100 px (crops) wide, then reduce them the
same way. The README ones end on a clean break, below the first work item past the Sessions column,
so no fade is needed (a fade reduced to 256 colors shows as grey bands); when the Sessions column is
the longer one, as now, the whole page is kept. The how-it-works crops stop their top padding short
of the element above, so no sliver of its border shows.
