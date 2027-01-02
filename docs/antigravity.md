# Project PM in Antigravity

[繁體中文](antigravity.zh-TW.md)

One conversation becomes your project's PM: it lists the work you ask for, hands it to subagents, follows it, and has it checked by someone else before anything counts as done. The board shows where everything stands, beside the chat.

Project PM puts Claude Code first: new features are built and tested there, and this version follows as closely as Antigravity allows. [What works where today](../README.md#platform-support)

Not here: in the Claude Code desktop app the PM's agents start without the tools their work does not need, and may run on a cheaper model. In Antigravity, what a subagent starts with and the model it runs on are up to Antigravity, and Project PM leaves it as it is.

## You need

- Antigravity.
- [Git](https://git-scm.com). If your project folder does not use Git yet, the PM asks whether to set it up.

## Install

**Windows, with the installer:** download `project-pm-antigravity-setup.exe` from the [latest release](https://github.com/AudiChang-hub/claude-project-pm/releases/latest) and double-click it. The installer is **not signed**, so Windows may say "Windows protected your PC" and "Unknown publisher". Go on (More info > Run anyway) only if you downloaded it from that page; `SHA256SUMS` there lists the checksum of every file.

**By hand, on any system:**

1. Download `project-pm-antigravity.zip` from the [latest release](https://github.com/AudiChang-hub/claude-project-pm/releases/latest).
2. Make the folder `.gemini/config/plugins/project-pm` in your home folder, and unpack the zip into it. `plugin.json` must be directly in that folder.
3. Antigravity picks it up within seconds, without a restart.

If you used the earlier trial, also take `project-pm` out of `~/.gemini/config/mcp_config.json`, or the tools show up twice.

## Start

1. Open Antigravity and click **Project PM** on the left: the board is there.
2. To have the AI keep track of progress, now or later: in your project, open a new chat and say "**Be the PM**". The board opens on the right of the chat.
3. From then on, tell that chat what you want done, and ask it "how is it going?" whenever you like.

You can also type `/pm`, or ask in your own words, such as "Be the PM for this project". If another chat is the PM already, Project PM refuses the first time and has the AI ask you. Project PM cannot see your answer itself: from there on it relies on the AI to go by it.

Close Antigravity, open it again, and the same chat is still the PM. After an update from 1.15.1 or older, it may ask to take the role once more: say yes, your list of work is still there.

A plugin has no way to rename a chat. To find the PM quickly, rename the chat yourself.

## When Antigravity asks to use a tool

Antigravity asks you before the plugin's tools are used for the first time, once for each tool. These are Antigravity's own safety questions: Project PM does not answer them for you, and changes no setting to avoid them. Choose **Always allow** to stop being asked about that tool; the other answers may bring the question back. The exact wording is Antigravity's.

- Taking the PM role asks once, for `pm`. It brings the board, the progress and any new-version notice with it.
- The first work item you hand over brings a question for `ledger`, and the others (`report`, `board`, `show_board`, `plugin_update`) each ask when first used.

## The board

- **Beside the chat:** it opens when a chat becomes the PM. Close it if you like, and say "open the board" to have it back.
- **As a full page:** click **Project PM** on the left.

It first shows what waits for you, then the work, and keeps itself up to date. With more than one project, choose at the top. The board only shows: to change something, tell the PM in the chat.

## Updates

When it takes the role, the PM is told of a new version and **asks before it updates**. It looks once a day; if GitHub is unreachable, or automatic updates are on and the new version is not in yet (major ones aside), it looks again each time it takes the role. You can ask it to check any time. Answer "update", "not now", or "update automatically from now on". Still, a major new version is asked about first. "Turn off automatic updates" goes back to asking.

An update replaces only the plugin's folder. If a step fails, the version you had stays. If you changed one of the plugin's own files, the update stops and tells you which.

## Remove

Delete the folder `.gemini/config/plugins/project-pm` in your home folder, or open the Windows installer again and choose to remove.

Your records stay in the `.project-pm` folder of your home folder. Delete that too only if you want them gone for good: Project PM in Claude Code uses the same records.

## Your data

Everything stays on your computer. The plugin goes online only to look for and download updates from GitHub, and, if you use GitHub's `gh` program, to see whether your checks passed and to read your GitHub user name for the records on this computer.

## Not tested yet

- Installed with the setup window and opened in the real Antigravity 2.43.1 on Windows 11. macOS, Linux and Windows 10 have not been tried in the app.
- A computer that never had Node.js. The plugin runs with the Node.js inside Antigravity when we start it that way ourselves, but we have not watched Antigravity do so. If Project PM does not show up, install [Node.js](https://nodejs.org) 20 or later and reopen Antigravity.
- An update while Antigravity is running. If the board does not answer afterwards, close Antigravity and open it again.
- Handing sessions over, compacting by itself and picking up work after a limit resets exist only in Claude Code.
