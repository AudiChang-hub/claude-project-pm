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

**The desktop app's board and creature are never drawn by hand** (since T-179). The mod's own `renderPane()` and
`renderBand()` draw them of made-up data, and a page shows what they drew. So when `hooks/` changes what it draws, the
pictures only have to be taken again.

- `acme.ts` is the made-up data, in both languages, and what is drawn of it: the board's three pages, the PM's band small
  and opened, and a row for every state a work item under way can show. The engine it is drawn with is the tests' own
  (`tests/acme.ts`, `pretend()`). Its items, history and commits are `webboard.mts`'s where both have them: the project
  began 240 days ago, its six done items were closed on days 10, 35, 90, 150, 215 and 236, and a release was made every 30
  days from day 20 (`v0.1.0` to `v0.8.0`). Its figures of the quota and the computer are made up too.
- `draw.mjs` bundles it with the esbuild in `core/`, with `engine.ts` in the place of `claude-code`, runs it, and writes
  the result to `drawn.js`, which git ignores. It prints the creature's own alt text in both languages. It takes the
  version the Settings page shows from `.claude-plugin/plugin.json`, or from its argument.
- `html.ts` turns a drawn tree into HTML, and `pane.css` gives it the desktop app's look, near enough for a picture. An
  element or a prop `html.ts` does not know stops it with an error: teach it there what the mod draws now.
- `board.html` shows the three pages side by side, or the rows of every state (`view=states`), or the band small and
  opened (`view=band`, for looking only).
- `hero.html` is a schematic Claude Code desktop window: the person asks the PM what is being worked on and what needs
  them, and the PM answers. Above the prompt is the PM's band, and beside the conversation the board's Work page, both as
  drawn. Only the question and the answer are written in the page; keep them in step with `acme.ts`.
- `overview.html` is the v1.19.0 one-page overview: the three ways in (the desktop app through the mod, which uses the core
  from v1.1 on, the CLI through the core's MCP server and hooks, and Antigravity through a plugin) on one shared core and one ledger, the
  v0.8.0 sessions-and-agents diagram, the QA layer (`docs/design/qa.md`) with the pre-push hook, and v1.6's three pieces
  of the creature (T-92): the project as an alien organism you raise, its evolution on the Kardashev scale
  (K = log₃(1 + X/216)), and a genome of its own per project. Under them is what you see in the desktop app since v1.12.0
  (T-179): the small creature and the board's Work page, both as drawn, with notes on them and on the other two pages, and
  one line on what else is new (Antigravity, T-199). Its four costs are the T-30 quota measurements in input-equivalent tokens (PM
  rule 10 in `hooks/messages.ts`, which the core's PM gets too). For a release, change its version, its notes and its line.
- `rows.js` keeps only the rows that fit whole where the Work page is taller than its place (hero, overview), so that no
  words are cut in two.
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
  made-up release tags `v0.1.0` to `v0.8.0`, dated as `acme.ts`'s history, and the board scene's done
  items carry that history's times), so every word on
  the page is the core's, with one exception: the project's folder. Since T-47 the web board takes in
  only plain absolute folders, so the project is kept at a made-up one (`C:\code\acme-storefront`,
  never read) and the script shows it, in the page's text and in the CLI output, as
  `~/code/acme-storefront`. Each session carries a made-up context size (T-48), as the core's Stop
  hook records it. A shot fails if the page still shows that folder's real spelling or a full session
  id.

To take them again (Windows, with Edge or Chrome, Node, and Python with Pillow), from the repository root:

```powershell
cd core; npm ci; cd ..        # once: draw.mjs uses core's esbuild
pwsh docs/demo/capture.ps1    # draws, takes every page's pictures one by one, crops and reduces them
```

- Name images to take only those: `pwsh docs/demo/capture.ps1 hero-dark.png`.
- Before a release's version is in `plugin.json`, give it: `pwsh docs/demo/capture.ps1 -Version 1.14.0`.
- To look at a page first, run `node docs/demo/draw.mjs` and open it in a browser.

`capture.ps1` leaves the pictures transparent outside their rounded corners, so GitHub's light or dark page shows through.
`finish.py`, which it runs last, crops each to its content, brings it to its width (overview 2400 px, hero and board 1600,
how-states 1000) and reduces it to 256 colors. Then look at every picture: no words cut off or on top of each other, and
readable at the width the README shows it at.

The web board's and the terminal's images come from the core, with its dev dependencies:

```powershell
cd core; npm ci; node scripts/web-assets.mjs; node --import tsx ../docs/demo/webboard.mts; cd ..
```

Its web board shots are rectangles: round their corners (radius 28 px for the README ones, 24 px for the how-it-works
crops), scale them to 1600 px (README) or 1100 px (crops) wide, and reduce them to 256 colors as `finish.py` does. The
README ones end on a clean break, below the first work item past the Sessions column, so no fade is needed (a fade reduced
to 256 colors shows as grey bands); when the Sessions column is the longer one, as now, the whole page is kept. The
how-it-works crops stop their top padding short of the element above, so no sliver of its border shows.
