## project-pm {{VERSION}}

**Fixed: Remove setup, and a false warning.** On Windows, Remove setup now finishes while a Claude session is still open. After it, the board downloads nothing by itself until you press **Set up**. And the board no longer says that the push check is missing in projects where it is in place. **If you are on 1.10.0 or older:** the setup card finds out before it downloads anything whether the computer has git and whether the folder is a git project, and gives you a sentence to paste to Claude, or where to get git. Where your computer does not let the program run, it says so, instead of only telling you to try again. The install guides say the same, and to delete a program you downloaded by hand from your project's folder before you commit. **If you are on 1.9.1 or older, new:** the PM's board now shows your account's 5-hour and 7-day quota, the computer's battery, how much of its processor Claude uses, and an estimate of which work took your last 7 days of tokens. What can't be read is left out. With **power-saving mode** on, the PM starts no new work on battery power below 50% until the battery is back at 75%; work already running goes on. It is off until you turn it on. The creature above the prompt has a body now: stamina is the battery, food your 5-hour quota, heat the processor, and it sleeps while new work is held. **If you are on 1.9.0 or older:** a first Set up asks too before it writes over your changes, whatever is replaced is copied to a backup folder first, and projects that share one git hooks folder each keep their push check. **If you are on 1.8.0 or older:** if an update would replace something you changed yourself, the setup card lists it by name and changes nothing until you press **Update anyway**. The PM also has its role on one page: what it decides by itself, and what it always asks you first (trade-offs, major changes, spending, deleting data, publishing). Asked how things stand, it gives the board's percent for each work item. If you are on 1.7.3 or older, automatic updates are new to you too: they stay off until you press **Turn on automatic updates** on the setup card. Update the mod from the marketplace as before. Everything that changed: [CHANGELOG.md](https://github.com/AudiChang-hub/claude-project-pm/blob/{{TAG}}/CHANGELOG.md).

**修正：移除設定，還有一個誤報。** 在 Windows 上，就算 Claude 的 Session 還開著，也能完成移除設定。移除後看板不會自己下載東西，等你按**設定**才動。推送檢查明明裝好了，看板也不會再說沒有。**如果你從 1.10.0 或更早的版本升級：** 設定卡片會在下載之前，先看電腦有沒有 git、資料夾是不是 git 專案；缺了什麼，就給你一句可以貼給 Claude 的話，或告訴你去哪裡下載 git。電腦不讓程式執行時也會直接說明，不再只叫你再試一次。安裝說明也補上這些，並提醒：自己下載的程式放在專案資料夾時，設定完成後先刪掉再 commit。**如果你從 1.9.1 或更早的版本升級，還有這些新功能：** PM 的看板會顯示帳號的 5 小時和 7 天額度、電腦電量、Claude 用掉多少處理器，以及最近 7 天的 token 大概花在哪些工作上（估計值）；讀不到的數字不顯示。打開**省電模式**後，沒接電源而且電量低於 50% 時，PM 不派新工作，充到 75% 才恢復，正在做的會做完；預設關閉，由你打開。輸入框上方的生命體也有了身體狀況：體力是電量，糧食是 5 小時額度，體溫是處理器，暫停派工時它會休眠。**如果你從 1.9.0 或更早的版本升級：** 第一次按設定也會先問，不會直接蓋掉你改過的東西，換掉之前一定先備份；共用同一個 git hooks 資料夾的專案，各自保留推送檢查。**如果你從 1.8.0 或更早的版本升級：** 如果更新要換掉你自己改過的設定，設定卡片會逐項列出名稱，等你按**仍要更新**才動手。另外有一頁寫清楚 PM 的角色：它自己決定什麼，什麼一定先問你（取捨、重大修改、花錢、刪資料、發布）。問它進度時，它會照看板回答每個工作項目的百分比。如果你從 1.7.3 或更早的版本升級，自動更新對你也是新的：預設關閉，在設定卡片按**開啟自動更新**才會啟用。mod 照原本的方式從 marketplace 更新。

You only need the files below to set the core up by hand (the CLI without the desktop app). 只有要自己手動安裝核心時（只用 CLI、沒有桌面版），才需要下面的檔案。

Download the file for your computer below, then follow the install guide: [English](https://github.com/AudiChang-hub/claude-project-pm/blob/{{TAG}}/core/README.md) · [中文](https://github.com/AudiChang-hub/claude-project-pm/blob/{{TAG}}/core/README.zh-TW.md).

| Computer | File |
| --- | --- |
| Windows | `project-pm-windows-x64.exe` |
| Mac, Apple chip | `project-pm-macos-arm64` |
| Mac, Intel chip | `project-pm-macos-x64` |
| Linux | `project-pm-linux-x64`, `project-pm-linux-arm64` |

`node-v…-LICENSE.txt` is the license of Node.js, which is inside the programs. 這是程式裡附帶的 Node.js 的授權條款。

Check the file against `SHA256SUMS` before you run it. There is no npm version yet; it comes in a later release. 目前沒有 npm 版，之後的版本才提供。

### Known limits / 已知限制

- **Not code-signed / 沒有程式碼簽章.** Windows and macOS warn the first time; the install guide shows how to allow it. With Windows **Smart App Control** on, the program may be blocked with no way to allow it, and for now there is no other way to run it: the npm version comes later. 第一次執行時 Windows、macOS 會警告，安裝說明有放行步驟；Windows 開著「智慧型應用程式控制」時可能直接擋下，目前沒有其他方式可以執行，npm 版之後才推出。
- **Windows: the steps to allow a program downloaded from the web were not checked / Windows 從網路下載後的放行步驟還沒實際驗證.** The program, built on Windows, was run there; the SmartScreen steps for a download were not tried. 程式本身在 Windows 上建置後實際執行過，但從網路下載後 SmartScreen 的放行流程還沒試過。
- **macOS: the steps to allow the program were not checked on a real Mac / macOS 的放行步驟未在實機驗證.** The Mac programs were built and tested on GitHub's macOS runners. Mac 版程式本身有在 GitHub 的 macOS 機器上建置並跑過測試。
