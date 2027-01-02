# Project PM：Claude Code 的專案 PM

[English](README.md) | **繁體中文** | [介紹網頁](https://audichang-hub.github.io/claude-project-pm/zh-TW/)

[![CI](https://github.com/AudiChang-hub/claude-project-pm/actions/workflows/ci.yml/badge.svg)](https://github.com/AudiChang-hub/claude-project-pm/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

**同時開很多個 Claude Code Session 和 Agent，你只跟一個 PM 說話，一件工作也不漏。**

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/hero-dark-zh-TW.png">
  <img src="docs/images/hero-light-zh-TW.png" alt="Claude Code 桌面版（示範資料）：問 PM 哪些正在做、哪些在等你，PM 讀看板後回答：一個問題等你回覆、兩件正在做、一件驗收沒過、一件等待驗收、一件驗收通過。輸入框上方是專案的小隻生命體，旁邊寫著「2 件正在做，1 件等你」和等你回覆的那一件，完成 46%。右邊是看板的「工作」頁：最上面「要你處理」有那個問題和「去回覆」按鈕，下面每件工作只出現一次，附上百分比、進度條和狀態。" width="100%">
</picture>

## 解決什麼問題

同一個專案開了好幾個 Session，工作就會漏掉：問題等你等了一小時、Session 還剩幾步就停了、說好「CI 跑完再部署」卻沒人回頭確認，而且每個 Session 收尾時都會把自己的清單全勾掉，不管事情做完了沒。

Project PM 讓專案裡的一個 Session 擔任 PM。它即時掌握每個 Session 和 Agent 的狀態，記下你交辦的每件事；只要還有事在等你、沒做完、等 CI，或還沒 push、還沒發布，它就不會說「都完成了」。

## 安裝

**先準備 git。** 電腦要裝好 [git](https://git-scm.com)，專案的資料夾也要是 git 專案（git 會保存檔案的修改紀錄）。

- **不確定有沒有？** 在專案的資料夾開一個 Session，問 Claude：「這台電腦有裝 git 嗎？這個資料夾是 git 專案嗎？」
- **沒有 git：** 到 [git-scm.com](https://git-scm.com) 下載並安裝，然後完全關閉 Claude 再重新開啟。沒有 git 的話，安裝會停在 `Command 'git' not found`。
- **還不是 git 專案：** 在那個 Session 跟 Claude 說：「請把這個資料夾變成 git 專案。」在那之前，看板會告訴你，也不會下載任何東西。

**Claude Code 桌面版**（Code 分頁）：

```
/plugin install project-pm --marketplace AudiChang-hub/claude-project-pm
```

如果桌面版不接受這個指令，改在終端機執行下面這一行（終端機的 Claude Code 要 2.1.292 以上），再到桌面版開一個新的 Session；兩邊讀的是同一份外掛設定：

```
claude plugin install project-pm --marketplace AudiChang-hub/claude-project-pm
```

之後要在桌面版查看、停用或移除：點提示框旁的 **+** → **Plugins** → **Manage plugins**。選單裡如果是 **Add plugins**，就選它。

接著在專案裡開一個新對話，說「**當 PM**」，看板會在旁邊打開。切到看板的「**設定**」頁，按**設定**，就完成了。改任何東西之前，這一頁會先列出會改哪些地方；按同一頁最下面的**移除設定**可以全部還原。還沒設定時，「工作」頁的「要你處理」也會提醒，按**到「設定」頁看**就會過去。沒有網路或下載失敗時，看板會說明原因，並提供**重試**按鈕。在從來沒設定過的 git 專案打開看板時，會自動開始下載核心（約 100 MB）；按**設定**之前不會改任何東西。如果你之前在別的專案設定過、後來又改過 Project PM 的設定，「設定」頁會先列出會被蓋掉的改動，等你按**仍要設定**。

保持更新：這類外掛要你自己打開自動更新，Claude Code 才會替你更新。在終端機執行 `claude`，輸入 `/plugin`，切到 **Marketplaces** 分頁，選 `claude-project-pm`，把自動更新（auto-update）打開，然後完全關閉桌面版再重新開啟。只想手動更新一次的話，在終端機先執行 `claude plugin marketplace update claude-project-pm`，再執行 `claude plugin update project-pm@claude-project-pm`，然後開新的 Session。第一行不能省：少了它，第二行可能會說已經是最新版，其實不是。核心比 mod 舊時，看板的「**設定**」頁會顯示**更新**，按下才下載。如果更新會蓋掉你自己改過的東西，這一頁會先列出來，等你按**仍要更新**。不想每次都按，可以在同一頁打開**自動更新**的開關，再按**開啟**確認：之後這台電腦上每個已經設定好的專案都會自己換成新核心，在背景下載、核對 SHA256，等準備更新的那個對話做完這一輪就套用，不等其他對話或 Agent；失敗會還原，要改你沒同意過、或你自己改過的設定時，會先問你。預設是關閉的。不論哪一種更新，完成後都不用急。等進行中的工作做完，再完全結束 Claude（只關視窗不算：Windows 從右下角系統匣的 Claude 圖示結束，Mac 從選單結束），重新打開後點回同一個對話，內容都還在。`/reload-plugins` 不會換掉核心。更新前就開著的對話，在那之前會繼續用舊的核心；核心自己的看板（`git pm board` 和網頁看板）會在「需要處理」最上面提醒。

**Claude Code CLI**（沒有桌面版時）：從 [Releases](https://github.com/AudiChang-hub/claude-project-pm/releases) 下載你電腦用的檔，在專案資料夾裡加上 `init` 執行。沒加 `--yes` 之前不會改任何東西。也可以把檔案放進專案資料夾後按兩下：它會列出會改哪些地方，按 Enter 才設定；設定好之後再按兩下會打開看板。設定完成後，請先把這個檔案從專案資料夾刪掉，再 commit；程式已經複製到 `~/.project-pm/bin`。不刪的話，它會進 git 紀錄，而且 Mac 和 Linux 的檔案超過 GitHub 單檔 100 MB 的上限，push 會被拒。npm 版（`npx`）之後的版本才提供。

**Google Antigravity**（Windows）：從 [Releases](https://github.com/AudiChang-hub/claude-project-pm/releases) 下載 `project-pm-antigravity-setup.exe`，打開後按**安裝**。接著在 Antigravity 開一個新對話，跟它說：「當 PM」，看板就會在對話旁邊打開（還沒說之前，點左側的 **Project PM** 也看得到）。這個檔案沒有簽章，Windows 可能會說「不明的發行者」。其他電腦怎麼裝、怎麼更新和移除：[在 Antigravity 使用 Project PM](docs/antigravity.zh-TW.md)。

逐步說明，以及 Windows 或 macOS 跳出警告時怎麼辦（放行步驟還沒實際驗證）：[core/README.zh-TW.md](core/README.zh-TW.md)。

## 一頁圖解

<p align="center">
  <img src="docs/images/overview-zh-TW.png" alt="Project PM v1.20.0 一頁圖解：你從 Claude Code 桌面版、CLI 或 Antigravity 跟 PM 說話，都用同一個共用核心；PM 把工作交給 Session 或 Agent；結案和 push 前都要過 QA 關卡；v1.6 新增輸入框上方的生命體：專案是一個你養大的外星生物，PM 是跳動的身體，每個 Session 和 Agent 是一個器官；它照卡達舍夫指數演化，K = log₃(1 + X/216)，從孢子、菌落、生物體、群體意識，到第一型行星、第二型恆星、第三型星系文明和第三型+，沒有盡頭；每個專案有自己的基因，特徵隨歷史長出來。畫面上看到什麼：小生命體在輸入框上方，旁邊兩行字說有幾件正在做、幾件等你，還有現在最重要的一件；按「展開」看大隻的，有成長、心情和身體狀況：體力是電腦電量，糧食是 5 小時額度，體溫是 Claude 用掉的處理器；看板分成三頁：「工作」頁最上面是要你處理的，下面每件工作只出現一次，附上百分比和狀態；「用量」頁看額度、這台電腦，以及用量花在哪裡；「設定」頁有專案設定、自動更新、省電模式和網頁看板，網頁看板保留星系和宇宙年表。跨年畫面：12 月 31 日和 1 月 1 日，小生命體會戴上派對帽，並說這一年完成了幾件工作。最後是每次派工的實測成本。" width="100%">
</p>

## 最近更新

- **v1.20：PM 派出去的 Agent 精簡啟動。** 在 Claude Code 桌面版，不帶這件工作用不到的工具；查找和小修可以用比較便宜的模型。PM 自己問你的事，看板上也看得到。
- **v1.19：在 Claude Code 桌面版，直接在卡片上回答問題。** 一句白話的問題，每個選項寫出選了會怎樣，按一下就送出。會刪資料、花錢或公開的，先放進輸入框，由你看過再送。
- **v1.18：輸入框上方會說現在誰在做。** 正在做什麼、做了多久，停著時也說為什麼；還有工作卻沒人在做時，按一下「**叫 PM 繼續**」就好。
- **v1.17：在 Claude Code 也說「當 PM」就好**：看板在旁邊打開，對話改名為「專案名 · PM」，你自己取過的名稱不會動。已經有別的 PM 時，會先問你再換手。
- **v1.16：在 Antigravity 說「當 PM」**，看板就在對話旁邊打開。Antigravity 關掉再打開，同一個對話還是 PM。
- **v1.15：跨年畫面。** 12 月 31 日和 1 月 1 日，小生命體會戴上派對帽，並說這一年完成了幾件工作。設定裡可以關掉。
- **v1.14：Google 的 Antigravity 也能用了**（Windows），有安裝精靈，看板就在對話旁邊。[使用方法](docs/antigravity.zh-TW.md)
- **v1.13：筆電會自動開啟省電模式。** 電量低於 50%，而且沒接電源或接著電源仍在掉電時，不派新工作，充到 75% 才恢復。正在做的會做完。
- **v1.12：看板分成三頁**，「**工作**」「**用量**」「**設定**」；生命體縮成小小一隻，按**展開**看大的。
- **v1.11：有新版 Project PM 時，看板會提醒你**，並說明怎麼更新。
- **v1.7：每個工作項目都看得到進度百分比**，依實際走完的步驟計算。
- **v1.6：輸入框上方有一隻跟著專案長大的生命體**，依卡達舍夫指數演化，每個專案長得都不一樣。[運作方式](docs/how-it-works.zh-TW.md)

每一版的完整內容：[CHANGELOG](CHANGELOG.md)

## 支援平台

**以 Claude Code 為優先。** Project PM 是為 Claude Code 設計的，新功能會先在那裡做好、測過。Antigravity 版會跟上，在 Antigravity 允許的範圍內盡量做到一樣。目前各自能用到什麼，看下表。

✅ 可用 · ◐ 部分 · — 不提供

| 功能 | Claude Code 桌面版 | Claude Code CLI¹ | Antigravity⁸ |
| --- | :-: | :-: | :-: |
| 一鍵設定 | ✅ | — | ✅ |
| 自動更新⁵ | ✅ | — | ◐ |
| 新版提醒⁷ | ✅ | — | ◐ |
| 看板 | ✅ | ✅ | ✅ |
| 網頁看板² | ✅ | ✅ | — |
| 交辦清單，三邊共用³ | ✅ | ✅ | ✅ |
| QA 關卡，三邊共用³ | ✅ | ✅ | ◐ |
| 交付判斷（git、CI） | ✅ | ◐ | ◐ |
| 即時追蹤 Session | ✅ | ◐ | — |
| Agent 派工 | ✅ | ◐ | ◐ |
| 用量與耗能、省電模式⁶ | ✅ | — | — |
| Agent 跑長指令時，很少要為讀過的內容重新付費 | ✅ | — | — |
| 開發準則 | ✅ | ✅ | — |
| CI 範本⁴ | ✅ | ✅ | — |

¹ 在 Claude Code 2.1.326 實測。看板是網頁看板和 `git pm board`。部分支援的地方：CI 狀態（git 有檢查）、只看得到裝了 hook 的 Session、不會自動設定 Agent。
² 要先有核心：在桌面版看板的「**設定**」頁按**設定**，或上面 CLI 的步驟。桌面版在同一頁的**在瀏覽器開啟看板**打開。
³ 設定好之後；設定之前，桌面版用自己的一份。
⁴ GitHub Actions，在你的 repo 每次 push 和 pull request 時執行。
⁵ 預設關閉，由你在看板的「**設定**」頁打開。更新的是核心，CLI 用的也是同一個。
⁶ 在 PM 對話裡看板的「**用量**」頁，網頁看板沒有。電腦或帳號沒提供的數字不會顯示。省電模式要有電池才用得到：有電池的電腦會自動開啟，可以在「**設定**」頁關掉。
⁷ 提醒的是外掛本身的新版，顯示在看板「**工作**」頁的「要你處理」。預設開啟，開關在「**設定**」頁：一天最多向 GitHub 問一次最新的版本號，不會下載任何東西。
⁸ Windows，在 Antigravity 2.43.1 實測。一鍵設定是指安裝精靈。部分支援的地方：新版由 AI 檢查並問你、裝了 GitHub 的 `gh` 並登入時才查得到 CI、外掛不會裝 push 前的檢查。

這張表是 v1.20.0 的狀態，每次推版都會更新。

## PM 幫你守住什麼

- **等你回覆的排最前面**，附上原本的問題。
- **CI 要 GitHub 說通過才算**：桌面版的 PM 用 `gh` 查實際結果；CLI 只檢查 git，不查 CI 結果。
- **沒上線就不算完成**：有沒有 commit、push 由 git 判斷，有沒有發布看 Session 的回報。
- **沒做完、沒驗收的工作不能結案**，除非你明確同意。
- **花了多少看得到**：看板的「**用量**」頁顯示 Claude 額度、電腦的電量和處理器，以及最近 7 天的 Token 大約花在哪裡。省電模式（筆電自動開啟）會在電量低時先不派新工作。
- **派出去的 Agent 精簡啟動**：在 Claude Code 桌面版，PM 的 Agent 不帶這件工作用不到的連接器、瀏覽器工具和 Skill，額度多花在工作本身。查找和小修可以用比較便宜的模型；PM 不會自己挑比你這個對話更貴的。要更強的，把這個對話換成那個模型就好。
- **它累不累也看得到**：輸入框上方的生命體有體力（電腦電量）、糧食（5 小時額度還剩多少）和體溫（Claude 用掉的處理器），按**展開**就看得到；省電模式暫停派工時，它會休眠。

<details>
<summary><b>看看板長什麼樣</b>（示範資料）</summary>
<br>
<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/board-dark-zh-TW.png">
    <img src="docs/images/board-light-zh-TW.png" alt="示範專案的 Project PM 看板三頁，13 項工作完成 6 項。「工作」頁：「要你處理」有一個問題和「去回覆」按鈕，下面六件進行中的工作各有百分比和狀態：等你回覆、驗收沒過、等待驗收、兩件正在做、驗收通過；還沒開始的和其他對話收合起來。「用量」頁：5 小時和 7 天額度、電量、Claude 用掉的處理器，以及最近 7 天用量花在哪裡。「設定」頁：已經設定好；自動更新、省電模式、新版提醒三個開關；在瀏覽器開啟看板；移除設定。" width="100%">
  </picture>
</p>
</details>

每個狀態的意思、交付怎麼判斷、開發準則，以及 Mod 在你電腦上留下哪些資料：[運作方式](docs/how-it-works.zh-TW.md)。

## 指令（桌面版）

| 指令 | 作用 |
| --- | --- |
| `/pm` | 和說「當 PM」一樣：讓目前的對話當 PM，並打開看板。它自己決定什麼、什麼一定先問你：[PM 的角色](docs/pm-role.zh-TW.md) |
| `/pm off` | 卸任 PM；交辦清單留給下一任 |
| `/board` | 在任何 Session 打開或收合看板 |
| `/pm lang en`・`zh-TW`・`auto` | 看板和 PM 的語言；`auto` 跟隨系統 |
| `/pm auto-update on`・`off` | 核心的自動更新，這台電腦上已設定的專案都適用 |
| `/pm power on`・`off`・`once` | 省電模式：電量低於 50%，而且沒接電源或接著電源仍在掉電時，PM 先不派新工作，充到 75% 恢復；`once` 放行一件 |
| `/pm new-version on`・`off` | 看板上的 Project PM 新版提醒（見[需求](#需求)），預設開啟 |
| `/pm guidelines <檔案>`・`off` | 讓 PM 和各 Session 遵守你的開發準則 |

**兩種看板。** Claude Code 桌面版：看板在右側面板（最上面那張圖），分成「**工作**」「**用量**」「**設定**」三頁。網頁看板在瀏覽器裡顯示同一份工作，給 CLI 或第二個螢幕用：

- **先設定：** 在桌面版看板的「**設定**」頁按**設定**（沒有桌面版時，用上面 Claude Code CLI 那一步）。
- **打開：** 桌面版到看板的「**設定**」頁，按「在瀏覽器開啟看板」右邊的**開啟**；終端機在專案資料夾執行 `git pm open`；或直接問 PM「看板網址」。
- **只輸入 `127.0.0.1:47130` 會看到錯誤頁。** 看板只能用 Project PM 給的連結打開，連結裡有一把私密金鑰，電腦上其他程式才讀不到。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/web-board-dark-zh-TW.png">
  <img src="docs/images/web-board-light-zh-TW.png" alt="CLI 的網頁看板（示範資料）：12 項完成 6 項；星系裡每個 Session、Agent 和進行中的工作項目各是一個天體；星系下方是標出 8 次發布的宇宙年表和讀數：紅移 z 2.55、宇宙背景溫度 9.66 K、宇宙正午、[Fe/H] −0.37、第一星族；「需要處理」列出待回覆、CI 失敗、未完成、待發布和待 QA。" width="100%">
</picture>

<details>
<summary><b>在 CLI 裡的樣子</b>（示範資料）</summary>
<br>
在終端機裡，PM 讀取看板，告訴你哪些在等你：
<img src="docs/images/cli-chat-zh-TW.png" alt="終端機裡的 Claude Code（示範資料）：問有沒有漏掉的工作，PM 呼叫 project-pm 的 board 工具後回答：兩件在等你、三件有人在處理、12 項工作完成 6 項。" width="100%">
<code>git pm board</code> 印出同一份看板，Session 以名稱顯示：
<img src="docs/images/cli-board-zh-TW.png" alt="終端機裡的 git pm board（示範資料）：專案狀態、需要處理（待回覆、CI 失敗、中斷、待發布、待 QA）和進行中的工作項目與負責人。" width="100%">
</details>

## 需求

- [git](https://git-scm.com)，而且專案的資料夾是 git 專案（見[安裝](#安裝)）。
- Claude Code 桌面版（Mod，已在 2.1.328 測試；v1.2 的一鍵設定需要 2.1.328 以上），或 Claude Code 的 CLI（核心，已在 2.1.326 測試）。
- 一鍵設定用系統內建的 `curl` 下載（Windows 10 和 11、macOS、大部分的 Linux 都有）。
- 用系統的 `curl` 是因為 Mod 的 API 不能寫二進位檔。它會先透過 Claude Code 向 GitHub 取 `SHA256SUMS`，所以公司的網路規定一樣有效；SHA256 核對相符後才會執行程式。
- 看板開著時，Project PM 會向 GitHub 的公開 API（`api.github.com`）問最新一版的版本號，整台電腦一天最多一次。比你用的新，看板「**工作**」頁的「要你處理」才會出現提醒，按**怎麼更新**會列出步驟；它不會下載任何東西。這個請求不含專案內容、帳號或 token；和任何連線一樣，GitHub 會看到你的網路位址。要關閉：在「**設定**」頁關掉**新版提醒**，或輸入 `/pm new-version off`；關閉後完全不問。
- 選用：已登入的 [GitHub CLI](https://cli.github.com/)，讓 PM 能查 CI。
- 會改檔案的 Agent 需要 git repo。在桌面版，Agent 跑在 PM 的程序裡，重開 Claude Code 會中斷它們，看板會標成「已中斷」。

## 授權

[MIT](LICENSE)。測試：`claude plugin test .`，以及在 `core/` 裡執行 `npm test`。
