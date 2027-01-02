## project-pm {{VERSION}}

**The strip above the prompt now says who is at work.** It names what is being done and for how long, also while finished work is checked or redone, and says why when nothing moves. When open work is left and nobody is on it, press **Ask PM to continue**. After an update there is nothing more for you to do: the board no longer asks you to close and reopen Claude. Setting up, updating and removing wait a moment when another program has a file open, and no longer take "no answer" for "not set up". The package check for GitHub names what it did not check, and fails on packages known to be malicious. If you use Antigravity: tell your PM *Update Project PM*, then close Antigravity and open it again; an update that was cut off halfway is now put right at the next start. Everything in this version: [CHANGELOG](https://github.com/AudiChang-hub/claude-project-pm/blob/{{TAG}}/CHANGELOG.md).

**Project PM for Google's Antigravity (Windows)** is installed as before. Download `project-pm-antigravity-setup.exe` below, open it and press **Install**. It adds one plugin folder and changes nothing else; Antigravity needs no restart. Then open a new chat and say: *Be the PM.* The board is in Antigravity's left bar and beside the chat, on the same records as Claude Code on this computer. The plugin asks before it updates; open the setup file again to remove it. The guide: [Project PM in Antigravity](https://github.com/AudiChang-hub/claude-project-pm/blob/{{TAG}}/docs/antigravity.md).

**輸入框上方現在會說誰在做。** 正在做什麼、做了多久都看得到，驗收中和重修中也算；停著時會說為什麼。還有工作卻沒人在做時，按一下「**叫 PM 繼續**」就好。更新完不用再做任何事，看板不再叫你關掉重開 Claude。設定、更新和移除時，遇到別的程式正在用檔案會先等一下，也不再把「沒有回答」當成「沒有設定」。GitHub 的套件檢查會列出哪些沒檢查到，遇到已知的惡意套件就不讓它通過。使用 Antigravity 的人：跟 PM 說「更新 Project PM」，再把 Antigravity 關掉重開；更新到一半被中斷時，下次啟動就會修好。這一版的完整內容：[CHANGELOG](https://github.com/AudiChang-hub/claude-project-pm/blob/{{TAG}}/CHANGELOG.md)。

**Google 的 Antigravity 版（Windows）** 安裝方式不變。下載下面的 `project-pm-antigravity-setup.exe`，打開後按**安裝**。它只會新增一個外掛資料夾，不動其他東西，也不用重開 Antigravity。接著開一個新對話，跟它說「當 PM」。看板在 Antigravity 左側和對話旁邊，和這台電腦上的 Claude Code 用同一份紀錄。更新前會先問你；再打開一次安裝檔就能移除。使用說明：[在 Antigravity 使用 Project PM](https://github.com/AudiChang-hub/claude-project-pm/blob/{{TAG}}/docs/antigravity.zh-TW.md)。

For the Claude Code desktop app you need none of these files. They are for Antigravity, or to set the core up by hand (the CLI without the desktop app). 用 Claude Code 桌面版的話，不需要下載這裡的檔案。這些檔案是給 Antigravity 用的，或是要自己手動安裝核心時用（只用 CLI、沒有桌面版）。

Download the file for your computer below, then follow the install guide: [English](https://github.com/AudiChang-hub/claude-project-pm/blob/{{TAG}}/core/README.md) · [中文](https://github.com/AudiChang-hub/claude-project-pm/blob/{{TAG}}/core/README.zh-TW.md).

| Computer | File |
| --- | --- |
| Windows | `project-pm-windows-x64.exe` |
| Mac, Apple chip | `project-pm-macos-arm64` |
| Mac, Intel chip | `project-pm-macos-x64` |
| Linux | `project-pm-linux-x64`, `project-pm-linux-arm64` |
| Antigravity on Windows | `project-pm-antigravity-setup.exe` |
| Antigravity, by hand | `project-pm-antigravity.zip` |

`node-v…-LICENSE.txt` is the license of Node.js, which is inside the programs. 這是程式裡附帶的 Node.js 的授權條款。

Check the file against `SHA256SUMS` before you run it. There is no npm version yet; it comes in a later release. 目前沒有 npm 版，之後的版本才提供。

### Known limits / 已知限制

- **Not code-signed / 沒有程式碼簽章.** Windows and macOS warn the first time; the install guide shows how to allow it. With Windows **Smart App Control** on, the program may be blocked with no way to allow it, and for now there is no other way to run it: the npm version comes later. 第一次執行時 Windows、macOS 會警告，安裝說明有放行步驟；Windows 開著「智慧型應用程式控制」時可能直接擋下，目前沒有其他方式可以執行，npm 版之後才推出。
- **Windows: the steps to allow a program downloaded from the web were not checked / Windows 從網路下載後的放行步驟還沒實際驗證.** The program, built on Windows, was run there; the SmartScreen steps for a download were not tried. 程式本身在 Windows 上建置後實際執行過，但從網路下載後 SmartScreen 的放行流程還沒試過。
- **macOS: the steps to allow the program were not checked on a real Mac / macOS 的放行步驟未在實機驗證.** The Mac programs were built and tested on GitHub's macOS runners. Mac 版程式本身有在 GitHub 的 macOS 機器上建置並跑過測試。
