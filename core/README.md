# project-pm

[中文說明](README.zh-TW.md)

A PM for Claude Code sessions: a list of the work you asked for, a QA check before work closes and before it is pushed, and a board of where every session stands. It runs as an MCP server (MCP is how Claude Code plugs in extra tools like this one).

This guide is for **Claude Code's command line** (for Antigravity, see [here](../docs/antigravity.md)). It needs no Node.js: you download one program and run it once.

## Install

Before you start: your computer needs [git](https://git-scm.com), and your project's folder has to be a git project (a git repository). If it is not one yet, ask Claude Code in that folder: "Make this folder a git project."

### 1. Download

From the project's [Releases page](https://github.com/AudiChang-hub/claude-project-pm/releases), download the file for your computer:

| Computer | File |
| --- | --- |
| Windows | `project-pm-windows-x64.exe` |
| Mac with Apple chip (M1 and later) | `project-pm-macos-arm64` |
| Mac with Intel chip | `project-pm-macos-x64` |
| Linux | `project-pm-linux-x64` or `project-pm-linux-arm64` |

Download it only from that page. To make sure the file is the real one, compare its SHA-256 with the line for it in `SHA256SUMS` on the same page:

- Windows (PowerShell): `Get-FileHash .\project-pm-windows-x64.exe`
- Mac: `shasum -a 256 project-pm-macos-arm64`
- Linux: `sha256sum project-pm-linux-x64`

The program contains Node.js; Node.js's license is on the same page, in `node-v<version>-LICENSE.txt`.

### 2. Let it run the first time

**Why your computer warns you:** the program has no code-signing certificate. Those cost money every year, and this project is free, so we do not buy one. The warning does not mean the program is harmful; it means the system does not know who made it. That is why step 1 matters.

- **Windows.** Your browser may say the file "isn't commonly downloaded": choose **Keep**. If you open it from File Explorer and see "Windows protected your PC", click **More info**, then **Run anyway**. Running it from a terminal may not show this at all. *These Windows steps have not been tried yet with a file downloaded from the web; the program itself has been run on Windows.*
  - If **Smart App Control** is on, Windows may block the program with no button to allow it. For now there is no other way to run it: the npm version, which would be one, is not published yet (see below). Do not turn Smart App Control off for this.
- **Mac.** You may see that Apple "cannot check it for malicious software". Open **System Settings → Privacy & Security**, scroll down, and click **Open Anyway**. Or, in Terminal, run `xattr -d com.apple.quarantine project-pm-macos-arm64`, which removes the "downloaded from the internet" mark from that one file. *These Mac steps have not been tried on a real Mac yet.*
- **Linux.** There is no warning, but the file is not executable yet: `chmod +x project-pm-linux-x64`.

### 3. Set up your project

Put the downloaded file in your project's folder (a git repository), open a terminal in that folder and run:

```
./project-pm-windows-x64.exe init
```

(use your file's name). It lists every file it would change and **changes nothing**. If you changed something of Project PM's own since an earlier setup, in this project or another (an `env` or an argument of the `project-pm` MCP server, a `timeout` of its hook, say), the end of the list names what would be written over and where a copy goes. When the list looks right, run it again with `--yes`: that agrees to those too. Add `--ci` to also get the QA workflow for GitHub Actions.

**Once it is set up, delete the downloaded file from your project's folder before you commit.** Left there, it gets into your git history, and the Mac and Linux files are over GitHub's limit of 100 MB for one file, so GitHub refuses your push. You do not need it any more: `init --yes` copied the program to `~/.project-pm/bin/`, and every setting points at that copy. `init` does not change your PATH, install anything else, or need administrator rights.

To update a project set up by an older version, run the new version's `init --yes` in the same folder (in the desktop app, the board's **Update** does this). If any step fails, every change of that run is put back and the older setup still works. Then reopen the Claude Code sessions already open: they keep the old core until you do, and the board says so at the top of *Needs attention*.

## What it changes

- Claude Code's MCP setting (`claude mcp add --scope user project-pm`), and its hooks in `~/.claude/settings.json` (a hook is a command Claude Code runs on its own at set moments, such as when you send a message; these ones tell the board where each session stands).
- A section in your project's `CLAUDE.md` (made if there is none). An install by v1.0, which wrote it into `AGENTS.md`, moves it there the next time you run `init`; `uninstall` puts both files back either way.
- The skill `~/.claude/skills/project-pm/SKILL.md`.
- A git `pre-push` hook (a check git runs before every `git push`): a push waits until its commits are checked. `git pm skip "<reason>"`, run in your own terminal, lets a push through on purpose; the reason shows on the board. In a Claude Code session the command is refused; the PM can record a skip instead.
- Optional (`--ci`): `.github/workflows/project-pm-qa.yml`.
- Once per project: work items of this project that an older core closed without recording when get their last update as that time, after the project's file is backed up to `~/.project-pm/backups/<time>/`. Other projects are left alone until `init` runs there. This one is not in the install log below, and `uninstall` does not undo it; the backup does.

If you protect a branch on GitHub so that a pull request merges only when its checks pass, make **both** checks this workflow adds required: **Project PM QA** and **Words that must stay private** (the scan for words you keep in the `BLOCKED_TERMS` secret). They are separate checks, so requiring only the first still lets a pull request through when the word scan fails. (If the workflow was written in Chinese, the checks are called **Project PM 品質檢查** and **不能公開的詞**.)

Every change is recorded in `~/.project-pm/install-log.json`.

## Uninstall

Run it in your project's folder, the same one where you ran `init`:

```
~/.project-pm/bin/project-pm-1.1.0 uninstall --yes
```

(on Windows, `project-pm-1.1.0.exe`; the file name carries the version you installed). Every file goes back to how it was. `uninstall --hooks` removes only the git hook. Where several projects share one git hooks folder (`core.hooksPath`), the hook stays until the last project that uses it is uninstalled, and `uninstall` says so. It no longer checks the pushes of the project you uninstalled.

## npm version (later)

An npm version for developers with Node.js 20 or later is planned but **not published yet**: no version is on npm. If you find a package named `project-pm` there, it is not ours: do not install it or run it with `npx`. Use the program above for now. `init` never writes an `npx` command into your settings; it always writes the full path of the program.

## Known limits

- The programs are not code-signed (see above). With Windows Smart App Control on, the program may be blocked, and there is no other way to run it yet: the npm version comes in a later release.
- Project PM is not on npm yet.
- The development guidelines file is locked against the AI's edit tools. A change that gets past the lock (a shell command, another session, you in your editor), or a change of which file the guidelines are (`git rm`, an edit of `.project-pm.json`, turning them off), is only noticed afterwards and listed on the board under *Needs attention*; Project PM never puts the file back. To undo one, the warning names a read-only copy in `~/.project-pm/guidelines/copies/` of what the file held when you last spoke: ask the AI to copy it back. Not caught: a change made on purpose to get past the check, and a change a background command makes after a turn ends and before you speak again.
- The Windows steps to allow a program downloaded from the web (SmartScreen) have not been checked yet. The program itself, built on Windows, has been run there.
- The Mac steps to allow the program have not been checked on a real Mac. The Mac programs themselves are built and tested on GitHub's Mac machines.
- Several projects that share a git hooks folder (`core.hooksPath`): the check stays there until the last of them has its setup removed, and one whose folder may only be on a drive that is not connected counts as one of them. That cannot be told from a deleted project where the project lay directly in `/mnt`, `/media`, `/run/media` or `/Volumes`, on a Linux network drive that autofs could not connect, or was recorded by a path through `/Volumes/Macintosh HD`. The check may then stay for a project that is gone. To take it out, connect the drive first; or make a folder of the same name in the same place, run `git init` in it, then `project-pm uninstall --yes`, and delete the folder.
- On Linux, two project folders whose paths differ only in capital letters (`Acme` and `acme`) are taken for one project. They share one work list, PM and QA record, and removing the setup of one removes that of both: pushes from the other are no longer checked either. Give the folders names that differ in more than capitals. If the setup of both went, set up again in the one you still use.
