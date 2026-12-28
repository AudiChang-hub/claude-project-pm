# Project PM for Claude Code

**English** | [繁體中文](README.zh-TW.md)

[![CI](https://github.com/AudiChang-hub/claude-project-pm/actions/workflows/ci.yml/badge.svg)](https://github.com/AudiChang-hub/claude-project-pm/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

**Run many Claude Code sessions and agents at once. You talk to one PM, and nothing slips.**

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/hero-dark.png">
  <img src="docs/images/hero-light.png" alt="Claude Code's desktop app with demo data: asked what is being worked on and what needs you, the PM reads the board and answers: one question waits on you, two work items are being worked on, one failed its QA, one waits for QA and one has passed. Above the prompt is the project's small creature, beside the words “2 being worked on, 1 waiting on you” and the item that waits for your reply, with 46% done. On the right, the board's Work page: Needs you with the question and a Reply button, then each work item once, with its percent, a bar and its state in words." width="100%">
</picture>

<p align="center">
  <img src="docs/images/overview.png" alt="Project PM v1.13.0 at a glance: you talk to the PM from the Claude Code desktop app or the CLI, both on one shared core; the PM hands work to sessions or agents; a QA gate before anything closes or is pushed; new in v1.6, a creature in the PM's band: the project as an alien organism you raise, the PM its beating body and each session and agent an organ; it evolves on the Kardashev scale, K = log₃(1 + X/216), from spore, colony, organism and hive-mind to Type I planetary, II stellar, III galactic and III+ without end; and every project has a genome of its own, growing traits from its history. What you see: the small creature above the prompt, beside two lines that say how much is being worked on, how much waits on you and what matters most; Open shows it large, with its growth, its mood and its body: stamina (the battery), food (the 5-hour quota) and heat (the processor Claude uses); the board has three pages: Work, with what needs you on top and each piece of work once with its percent and state; Usage, with your quota, this computer and where the tokens went; and Settings, with the setup, automatic updates, power saving and the web board, which keeps the galaxy and the cosmic timeline. New: on a laptop, power saving is on by itself: below 50% and falling, even plugged in, no new work starts until 75%. Last, the measured cost of each hand-off." width="100%">
</p>

## Why

With several sessions open on one project, work slips: a question waits an hour for you, a session stops with steps left, "CI is running, I'll deploy after" never gets checked, and every session ticks its own checklist done whether the work is or not.

Project PM makes one session the project's PM. It keeps a live board of every session and agent and a ledger of everything you asked for, and it won't call work done while anything is waiting on you, unfinished, waiting on CI, or not yet pushed or released.

## New in v1.10

- **See what the work costs.** In the PM's chat, the board's **Usage** page shows your account's 5-hour and 7-day quota and when each resets, the computer's battery, how much of its processor Claude uses, and an estimate of which work took your last 7 days of tokens. What can't be read is left out, never shown as 0.
- **Power saving, on by itself on a laptop.** Below 50%, on battery power or when the charge falls though it is plugged in, the PM starts no new work until the battery is back at 75%. Turn it off on the board's **Settings** page and it stays off. Work already running goes on, and **Start this one anyway**, under **Needs you** on the **Work** page, lets one through.
- **The creature has a body.** Stamina is the battery, food what is left of your 5-hour quota, heat the processor Claude uses. While power-saving mode holds new work, it sleeps. Press **Open** beside the creature to see all three.

## New in v1.9

- **Update asks before it writes over your changes.** If it would replace something you changed yourself, the board's **Settings** page lists it by name and changes nothing until you press **Update anyway**. An automatic update (new in v1.8, off by default) asks too, and so does the first **Set up** of another project (from v1.9.1).
- **You know what the PM decides and what it asks.** It handles who does the work, the order and QA by itself. It asks you first about trade-offs, major changes, spending money, deleting data and publishing. [The PM's role](docs/pm-role.md) is one page.
- **Ask how far along things are, and the PM answers with the board's percent** and step for each work item, not an estimate of its own.

## New in v1.7

- **How far along every work item is, in percent.** In the desktop app the board's **Work** page gives each item a bar, its percent and the step it is at ("Waiting for QA"). Press **Open** beside the creature, and each open item there has a ring that shows it too. The web board shows the percent too. The percent counts the steps an item has really passed, from assigned to closed; it is not a guess at the time left.
- **Harder to close work that isn't done.** An agent that left code without a commit, and an owner that was archived before it finished, now hold the close, and the board says what to do.
- **Your list survives a crash.** A data file damaged by a power cut is kept under another name instead of being written over, and the board tells you.

## New in v1.6

- **A creature you raise, above the prompt.** In the desktop app the PM's band is now a living alien organism. The PM is its beating core, and each session and agent is an organ whose shape and motion say what it is doing: a cell beating while it runs, a distress ring while it waits on you, a flashing lesion where CI failed. Energy flows along its tendrils, and two lines beside it say how much is being worked on, how much waits on you and what matters most.
- **It evolves along the Kardashev scale.** Done work, releases and the project's age raise its Kardashev index, K = log₃(1 + X/216), from Sagan's formula. The creature grows from spore to colony, organism and hive mind, then becomes a Type I planetary civilization, then Type II stellar and Type III galactic, and keeps going as Type III+ with no final form. Press **Open** to see it large, with K, the next form, how far off it is, and its mood. Each evolution plays once. The formulas and their sources: [How it works](docs/how-it-works.md).
- **No two projects grow alike.** Each project has a genome of its own that sets its symmetry, colors, markings and eyes, and its history adds traits: a plate for each release and a spine for each done item.

The web board keeps the galaxy and the cosmic timeline. v1.5 (the cosmic timeline) and earlier: [CHANGELOG](CHANGELOG.md)

## Install

**First, git.** Your computer needs [git](https://git-scm.com), and your project's folder has to be a git project (git keeps the history of your files).

- **Not sure?** Open a session in your project's folder and ask Claude: "Is git installed on this computer, and is this folder a git project?"
- **No git:** get it from [git-scm.com](https://git-scm.com), install it, then quit Claude completely and open it again. Without it, installing stops with `Command 'git' not found`.
- **Not a git project yet:** ask Claude in that session: "Make this folder a git project." Until then the board tells you so, and downloads nothing.

**Claude Code desktop app** (Code tab):

```
/plugin install project-pm --marketplace AudiChang-hub/claude-project-pm
```

If the app doesn't take that command, run this in a terminal instead (it needs Claude Code 2.1.292 or later there), then open a new session in the app, which reads the same plugins:

```
claude plugin install project-pm --marketplace AudiChang-hub/claude-project-pm
```

To see it, turn it off or remove it later in the app: **+** next to the prompt box → **Plugins** → **Manage plugins**. If the menu has **Add plugins** instead, choose that.

Then open a new session in your project and make it the PM (the button above the prompt box, or `/pm`). On the board, open the **Settings** (設定) page and press **Set up** (設定). That's all: the page lists what will change first, and **Remove setup** (移除設定), at the bottom of the same page, undoes it. Until then, *Needs you* on the **Work** page reminds you, with a button to **Settings**. If you're offline, or the download fails, the board says so and offers **Try again**. Opening the board in a git project that was never set up starts the core's download (about 100 MB) on its own; nothing changes until you press **Set up**. If you had set up another project before and changed Project PM's settings since, the page lists what would be written over and asks for **Set up anyway** (仍要設定).

To keep it updated: Claude Code does not update a plugin like this one by itself until you turn that on. In a terminal, start `claude`, type `/plugin`, go to the **Marketplaces** tab, select `claude-project-pm` and turn auto-update on; then quit and reopen the desktop app. To update once by hand, run `claude plugin marketplace update claude-project-pm` in a terminal, then `claude plugin update project-pm@claude-project-pm`, and open a new session. The first command is needed: without it the second may say that you already have the latest version when you do not. When the core is older than the mod, the board's **Settings** page offers **Update** (更新), and nothing is downloaded until you press it. If the update would write over something you changed yourself, the page lists it and waits for **Update anyway** (仍要更新). To skip that press, switch on **Automatic updates** (自動更新) on the same page and confirm with **Turn on** (開啟): from then on, every project already set up on this computer gets the new core by itself. It is downloaded in the background, checked by SHA256 and applied while the project is idle; one that fails is put back, and you are asked first before it changes a setting you never agreed to, or one you edited yourself. It is off by default. After any update there is no hurry. Once the work under way is finished, quit Claude completely (closing the window is not enough: on Windows quit from the Claude icon in the system tray, at the bottom right; on a Mac from the menu), open it again and click back into the same chat, where everything still is. `/reload-plugins` does not replace the core. A chat opened before the update goes on with the older core until then; the core's own board (`git pm board` and the web board) says so at the top of *Needs attention*.

**Claude Code CLI** (no desktop app): download the file for your computer from [Releases](https://github.com/AudiChang-hub/claude-project-pm/releases) and run it with `init` in your project's folder. It changes nothing until you add `--yes`. Or put the file in your project's folder and double-click it: it lists what will change, sets up when you press Enter, and opens the board once set up. Once it is set up, delete the file from your project's folder before you commit; setup has copied the program to `~/.project-pm/bin`. Left there, it gets into your git history, and the Mac and Linux files are over GitHub's limit of 100 MB for one file, so GitHub refuses your push. An npm version (`npx`) comes in a later release.

Step by step, and what to do when Windows or macOS warns you (those steps are not yet checked on a real download): [core/README.md](core/README.md).

## Platform support

✅ available · ◐ partial · — not offered

| Feature | Claude Code desktop | Claude Code CLI¹ |
| --- | :-: | :-: |
| One-click setup | ✅ | — |
| Automatic updates⁵ | ✅ | — |
| Notice of new versions⁷ | ✅ | — |
| Board | ✅ | ✅ |
| Web board² | ✅ | ✅ |
| Ledger, shared by both³ | ✅ | ✅ |
| QA gate, shared by both³ | ✅ | ✅ |
| Delivery check (git, CI) | ✅ | ◐ |
| Live session tracking | ✅ | ◐ |
| Agent hand-off | ✅ | ◐ |
| Usage and power, power-saving mode⁶ | ✅ | — |
| Development guidelines | ✅ | ✅ |
| CI template⁴ | ✅ | ✅ |

¹ Tested with Claude Code 2.1.326. The board is the web board and `git pm board`. Partial: CI status (git is checked), sessions seen only through hooks, and no automatic agent set-up.
² Needs the core: **Set up** on the desktop board's **Settings** page, or the CLI step above. In the desktop app: **Open the board in your browser** on the same page.
³ Once set up; before that, the desktop app keeps its own.
⁴ GitHub Actions, run in your repository on every push and pull request.
⁵ Off until you turn them on, on the board's **Settings** page. They update the core, which the CLI uses too.
⁶ On the board's **Usage** page, in the PM's chat; the web board does not have it. A figure your computer or account does not give is left out. Power-saving mode needs a battery: with one it is on until you turn it off, on the **Settings** page.
⁷ Of the plugin itself, under *Needs you* on the board's **Work** page. On by default, with a switch on **Settings**: it asks GitHub for the latest version number at most once a day, and downloads nothing.

As of v1.13.0. Updated with every release.

## What the PM guards

- **Waiting on you comes first**, with the question quoted.
- **CI isn't done until GitHub says so**: in the desktop app the PM checks the run with `gh`. The CLI checks git but not CI results.
- **Not shipped isn't done**: git decides what is committed and pushed, and a session's report says what is released.
- **The ledger won't close unfinished or unchecked work** unless you say so.
- **You see what it costs**: the board's **Usage** page shows your Claude quota, the computer's battery and processor, and an estimate of where the last 7 days of tokens went. Power-saving mode (on by itself on a laptop) holds new work while the battery is low.
- **You see how it feels, too**: the creature above the prompt has stamina (the battery), food (what is left of your 5-hour quota) and heat (the processor Claude uses), shown when you press **Open**, and sleeps while power-saving mode holds new work.

<details>
<summary><b>See the board</b> (demo data)</summary>
<br>
<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/board-dark.png">
    <img src="docs/images/board-light.png" alt="The three pages of the Project PM board for a demo project, 6 of 13 work items done. Work: Needs you with one question and a Reply button, then six items in progress, each with its percent and its state: waiting for your reply, QA failed, waiting for QA, in progress twice and QA passed; items not started and other chats are folded. Usage: the 5-hour and 7-day quota, the battery, the processor Claude uses, and where the last 7 days of tokens went. Settings: Project PM is set up; switches for automatic updates, power saving and the new version notice; Open the board in your browser; Remove setup." width="100%">
  </picture>
</p>
</details>

Every status, how delivery is judged, development guidelines and what the mod keeps on disk: [How it works](docs/how-it-works.md).

## Commands (desktop app)

| Command | What it does |
| --- | --- |
| `/pm` | Makes this session the project's PM and opens the board. What it decides, and what it asks you first: [The PM's role](docs/pm-role.md). |
| `/pm off` | Steps down. The ledger stays for the next PM. |
| `/board` | Opens or closes the board in any session. |
| `/pm lang en` · `zh-TW` · `auto` | Board and PM language; `auto` follows your system. |
| `/pm auto-update on` · `off` | Automatic updates of the core, for every project set up on this computer. |
| `/pm power on` · `off` · `once` | Power-saving mode: below 50%, on battery power or when the charge falls though plugged in, the PM starts no new work until 75%. `once` lets one through. |
| `/pm new-version on` · `off` | The board's notice of a newer Project PM (see [Requirements](#requirements)). On by default. |
| `/pm guidelines <file>` · `off` | Gives the PM and its sessions your development rules. |

**Two boards.** Claude Code desktop: the board is the pane on the right (the image at the top), in three pages: **Work**, **Usage** and **Settings**. The web board shows the same work in your browser, for the CLI or a second screen:

- **Set up first:** press **Set up** on the desktop board's **Settings** page (or, without the desktop app, the CLI step above).
- **Open it:** in the desktop app, go to the board's **Settings** page and press **Open** next to *Open the board in your browser*. In a terminal, run `git pm open` in your project's folder. Or ask the PM for "the board link".
- **Typing `127.0.0.1:47130` alone shows an error page.** The board opens only from the link Project PM gives you, which carries a private key, so other programs on your computer cannot read it.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/web-board-dark.png">
  <img src="docs/images/web-board-light.png" alt="The CLI's web board in a browser, demo data: 6 of 12 work items done; a galaxy with a body for each session, agent and open work item; under it the cosmic timeline with eight releases and its readouts: redshift z 2.55, CMB 9.66 K, Cosmic Noon, [Fe/H] −0.37, Population I; Needs attention lists waiting on you, CI failed, unfinished, not released and awaiting QA; each session's status beside it." width="100%">
</picture>

<details>
<summary><b>See it in the CLI</b> (demo data)</summary>
<br>
In a terminal, the PM reads the board and tells you what needs you:
<img src="docs/images/cli-chat.png" alt="Claude Code in a terminal, demo data: asked whether anything is slipping, the PM calls the project-pm board tool and answers: two things wait on you, three are being handled, 6 of 12 work items done." width="100%">
<code>git pm board</code> prints the same board, sessions by name:
<img src="docs/images/cli-board.png" alt="git pm board in a terminal, demo data: the project's status line, Needs attention (waiting on you, CI failed, stopped, not released, awaiting QA) and the open work items with their owners." width="100%">
</details>

## Requirements

- [git](https://git-scm.com), and a project folder that is a git project (see [Install](#install)).
- The Claude Code desktop app (mod, tested with 2.1.328; v1.2's one-click setup needs 2.1.328 or later), or Claude Code's CLI (core, tested with 2.1.326).
- One-click setup downloads with your system's own `curl` (in Windows 10 and 11, macOS and most Linux).
- It uses the OS `curl` because a mod's API can't write binary files. It asks GitHub for `SHA256SUMS` through Claude Code first, so your organization's network rules still apply, and it runs the program only after its SHA256 matches.
- While a board is open, Project PM asks GitHub's public API (`api.github.com`) for the number of its latest release, at most once a day for the whole computer. When it is newer than yours, *Needs you* on the board's **Work** page says so, and **How to update** there shows the steps; it downloads nothing. The request holds no project content, account or token; like any request, it shows GitHub your internet address. To turn it off: **New version notice** on the **Settings** page, or `/pm new-version off`. It is then never asked.
- Optional: the [GitHub CLI](https://cli.github.com/), signed in, so the PM can check CI.
- Agents that change files need a git repository. In the desktop app they run inside the PM's process, so restarting Claude Code interrupts them; the board marks them *interrupted*.

## License

[MIT](LICENSE). Tests: `claude plugin test .` and, in `core/`, `npm test`.
