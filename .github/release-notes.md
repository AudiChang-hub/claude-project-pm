## project-pm {{VERSION}}

**Fixed: an open board could keep the computer busy.** With finished work that was not pushed yet, or with many QA records, the board in Antigravity and the web board ran git over and over, which could use up the processor on Windows and make the board say that the connection was lost. If you use Antigravity, please update: tell your PM *Update Project PM*, then close Antigravity and open it again. Everything in this version: [CHANGELOG](https://github.com/AudiChang-hub/claude-project-pm/blob/{{TAG}}/CHANGELOG.md).

**Project PM for Google's Antigravity (Windows)** works as before. Download `project-pm-antigravity-setup.exe` below, open it and press **Install**. It adds one plugin folder and changes nothing else; Antigravity needs no restart. Then open a new chat and say: *Be the PM for this project.* The board is in Antigravity's left bar and beside the chat, on the same records as Claude Code on this computer. The plugin asks before it updates; open the setup file again to remove it. The guide: [Project PM in Antigravity](https://github.com/AudiChang-hub/claude-project-pm/blob/{{TAG}}/docs/antigravity.md).

**修正：看板開著時可能讓電腦一直很忙。** 有做完但還沒推送的工作，或驗收紀錄很多時，Antigravity 的看板和網頁看板會不停執行 git，在 Windows 上可能吃光處理器，看板也會反覆顯示連線中斷。使用 Antigravity 的人請更新：跟 PM 說「更新 Project PM」，再把 Antigravity 關掉重開。這一版的完整內容：[CHANGELOG](https://github.com/AudiChang-hub/claude-project-pm/blob/{{TAG}}/CHANGELOG.md)。

**Google 的 Antigravity 版（Windows）** 用法不變。下載下面的 `project-pm-antigravity-setup.exe`，打開後按**安裝**。它只會新增一個外掛資料夾，不動其他東西，也不用重開 Antigravity。接著開一個新對話，跟它說「請當這個專案的 PM」。看板在 Antigravity 左側和對話旁邊，和這台電腦上的 Claude Code 用同一份紀錄。更新前會先問你；再打開一次安裝檔就能移除。使用說明：[在 Antigravity 使用 Project PM](https://github.com/AudiChang-hub/claude-project-pm/blob/{{TAG}}/docs/antigravity.zh-TW.md)。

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
