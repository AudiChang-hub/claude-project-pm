# Project PM：Claude Code 的專案 PM

[English](README.md) | **繁體中文**

[![CI](https://github.com/AudiChang-hub/claude-project-pm/actions/workflows/ci.yml/badge.svg)](https://github.com/AudiChang-hub/claude-project-pm/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

**同時開很多個 Claude Code Session 和 Agent，你只跟一個 PM 說話，一件工作也不漏。**

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/hero-dark-zh-TW.png">
  <img src="docs/images/hero-light-zh-TW.png" alt="Claude Code 桌面版（示範資料）：問 PM 有沒有漏掉的工作，PM 讀看板後列出等你回覆的、CI 失敗的、沒做完的和待 QA 的；輸入框上方是 PM 的生命體：專案畫成一個外星生物，PM 是跳動的身體，每個 Session 和 Agent 是觸手末端的器官，標著待回覆、執行中、待發布、待驗收、未完成和 CI 失敗；旁邊是生命徵象（心跳 80 bpm 和心電圖、能量 55%、活躍 2/7、等你 1、病灶 1）和養成欄：生物體、K 0.26、下一個形態是群體意識，再 73 項或 13 次發布、最近的突變 v0.8.0 → 第 3 隻眼、心情生病 · 1 個病灶；下方是身體狀況（體力 86%、糧食剩 62%、體溫正常），以及最需要有人處理的兩個工作項目和進度；右邊是看板面板：工作項目完成 55%、進行中的工作項目和 Agent。" width="100%">
</picture>

<p align="center">
  <img src="docs/images/overview-zh-TW.png" alt="Project PM v1.11.0 一頁圖解：你從 Claude Code 桌面版或 CLI 跟 PM 說話，兩邊用同一個共用核心；PM 把工作交給 Session 或 Agent；結案和 push 前都要過 QA 關卡；v1.6 新增輸入框上方的生命體：專案是一個你養大的外星生物，PM 是跳動的身體，每個 Session 和 Agent 是一個器官；它照卡達舍夫指數演化，K = log₃(1 + X/216)，從孢子、菌落、生物體、群體意識，到第一型行星、第二型恆星、第三型星系文明和第三型+，沒有盡頭；每個專案有自己的基因，特徵隨歷史長出來；桌面版示意圖：生命體和它的生命徵象、養成欄（形態、K、下一個形態、還差多少、心情）在輸入框上方，v1.7 新增每個工作項目的進度圓環和進度條，v1.10 新增身體狀況：體力是電腦電量，糧食是 5 小時額度，體溫是 Claude 用掉的處理器，省電模式暫停派工時會休眠；右邊面板只放看板，網頁看板保留星系和宇宙年表；v1.10 起看板看得到額度、電量、Claude 用掉的處理器，以及哪些工作用掉你的 token，另有省電模式，預設關閉；v1.11.0 新增：Project PM 有新版時看板會提醒，桌面版也存得住設定；以及每次派工的實測成本。" width="100%">
</p>

## 解決什麼問題

同一個專案開了好幾個 Session，工作就會漏掉：問題等你等了一小時、Session 還剩幾步就停了、說好「CI 跑完再部署」卻沒人回頭確認，而且每個 Session 收尾時都會把自己的清單全勾掉，不管事情做完了沒。

Project PM 讓專案裡的一個 Session 擔任 PM。它即時掌握每個 Session 和 Agent 的狀態，記下你交辦的每件事；只要還有事在等你、沒做完、等 CI，或還沒 push、還沒發布，它就不會說「都完成了」。

## v1.10 新功能

- **看得到工作花了多少。** PM 的看板會顯示帳號的 5 小時和 7 天額度與重置時間、電腦電量、Claude 用掉多少處理器，以及最近 7 天的 token 大概花在哪些工作上（估計值）。讀不到的數字整項不顯示，不會寫成 0。
- **省電模式，預設關閉。** 打開後，沒接電源而且電量低於 50% 時，PM 不派新工作，充到 75% 才恢復。正在做的會做完，也可以按**這次照樣派工**放行一件。
- **生命體有了身體狀況。** 體力是電腦電量，糧食是 5 小時額度還剩多少，體溫是 Claude 用掉的處理器。省電模式暫停派工時，它會休眠。

## v1.9 新功能

- **更新前會先問，不會直接蓋掉你改過的東西。** 如果要換掉你自己改過的設定，設定卡片會逐項列出名稱，等你按**仍要更新**才動手。自動更新（v1.8 新增，預設關閉）也一樣會先問；從 v1.9.1 起，在另一個專案第一次按**設定**也是。
- **PM 自己決定什麼、什麼一定先問你，寫得清清楚楚。** 派給誰、先後順序和驗收由它處理；取捨、重大修改、花錢、刪資料和發布，它會先問你。一頁看完：[PM 的角色](docs/pm-role.zh-TW.md)。
- **問 PM 進度，它會照看板回答**每個工作項目的百分比和走到哪一步，不是自己估的。

## v1.7 新功能

- **每個工作項目都看得到進度百分比。** 桌面版的生命體上，每個未結案的項目外圍有一圈進度環；下方的清單列出編號、進度條、百分比和走到哪一步（例如「待 QA」）。網頁看板也看得到百分比。百分比依實際走完的步驟計算，從已指派到已結案，不是預估還要多久。
- **沒做完的工作更難被誤結案。** Agent 改了程式卻沒提交，或負責人還沒做完就被封存，都會擋下結案，看板也會寫出該怎麼做。
- **當機也不會弄丟工作清單。** 資料檔因斷電損壞時，會另外保留原檔，不會被蓋掉，看板也會告訴你。

## v1.6 新功能

- **輸入框上方養著一隻外星生命體。** 桌面版 PM 輸入框上方的 band，現在畫的是一個活的外星有機體。PM 是會跳動的核心，每個 Session 和 Agent 都是一個器官，看形狀和動態就知道它在做什麼：執行中是跟著心跳的細胞，等你回覆時會冒出求救環，CI 失敗的地方是會閃的病灶。能量沿著觸手流動，旁邊的生命徵象讀數顯示心跳、能量、進行中的工作和等你處理的事。
- **依卡達肖夫指數演化。** 完成的工作、發布次數和專案年齡會提高卡達肖夫指數，K = log₃(1 + X/216)，由薩根的公式換算而來。生命體從孢子、菌落、生物體長到群體意識，接著成為第一型行星文明、第二型恆星文明、第三型星系文明，之後是沒有終點的第三型+。養成面板顯示 K、下一個形態、還差多少，以及它的心情。每次進化只播一次。公式和出處：[運作方式](docs/how-it-works.zh-TW.md)。
- **每個專案長得都不一樣。** 每個專案有自己的基因，決定對稱方式、配色、紋路和眼睛數量；專案的歷史也會長出特徵：每次發布一片甲殼，每完成一項長一根棘。

網頁看板仍然是星系和宇宙年表。v1.5（宇宙年表）和更早的版本：[CHANGELOG](CHANGELOG.md)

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

接著在專案裡新開一個 Session，讓它當 PM（按提示框上方的按鈕，或輸入 `/pm`），在看板最上面按**設定**，就完成了。改任何東西之前，看板會先列出會改哪些地方；按**移除設定**可以全部還原。沒有網路或下載失敗時，看板會說明原因，並提供**重試**按鈕。在從來沒設定過的 git 專案打開看板時，會自動開始下載核心（約 100 MB）；按**設定**之前不會改任何東西。如果你之前在別的專案設定過、後來又改過 Project PM 的設定，看板會先列出會被蓋掉的改動，等你按**仍要設定**。

保持更新：這類外掛要你自己打開自動更新，Claude Code 才會替你更新。在終端機執行 `claude`，輸入 `/plugin`，切到 **Marketplaces** 分頁，選 `claude-project-pm`，把自動更新（auto-update）打開，然後完全關閉桌面版再重新開啟。只想手動更新一次的話，在終端機先執行 `claude plugin marketplace update claude-project-pm`，再執行 `claude plugin update project-pm@claude-project-pm`，然後開新的 Session。第一行不能省：少了它，第二行可能會說已經是最新版，其實不是。核心比 mod 舊時，看板的設定卡片會顯示**更新**，按下才下載。如果更新會蓋掉你自己改過的東西，卡片會先列出來，等你按**仍要更新**。不想每次都按，可以在同一張卡片選**開啟自動更新**：之後這台電腦上每個已經設定好的專案都會自己換成新核心，在背景下載、核對 SHA256，等專案閒置時套用；失敗會還原，要改你沒同意過、或你自己改過的設定時，會先問你。預設是關閉的。不論哪一種更新，完成後請重新開啟已經開著的 Session（包括 PM），`/reload-plugins` 不會換掉核心；在那之前，看板（從這一版起）會在「需要處理」最上面提醒。

**Claude Code CLI**（沒有桌面版時）：從 [Releases](https://github.com/AudiChang-hub/claude-project-pm/releases) 下載你電腦用的檔，在專案資料夾裡加上 `init` 執行。沒加 `--yes` 之前不會改任何東西。也可以把檔案放進專案資料夾後按兩下：它會列出會改哪些地方，按 Enter 才設定；設定好之後再按兩下會打開看板。設定完成後，請先把這個檔案從專案資料夾刪掉，再 commit；程式已經複製到 `~/.project-pm/bin`。不刪的話，它會進 git 紀錄，而且 Mac 和 Linux 的檔案超過 GitHub 單檔 100 MB 的上限，push 會被拒。npm 版（`npx`）之後的版本才提供。

逐步說明，以及 Windows 或 macOS 跳出警告時怎麼辦（放行步驟還沒實際驗證）：[core/README.zh-TW.md](core/README.zh-TW.md)。

## 支援平台

✅ 可用 · ◐ 部分 · — 不提供

| 功能 | Claude Code 桌面版 | Claude Code CLI¹ |
| --- | :-: | :-: |
| 一鍵設定 | ✅ | — |
| 自動更新⁵ | ✅ | — |
| 新版提醒⁷ | ✅ | — |
| 看板 | ✅ | ✅ |
| 網頁看板² | ✅ | ✅ |
| 交辦清單，兩邊共用³ | ✅ | ✅ |
| QA 關卡，兩邊共用³ | ✅ | ✅ |
| 交付判斷（git、CI） | ✅ | ◐ |
| 即時追蹤 Session | ✅ | ◐ |
| Agent 派工 | ✅ | ◐ |
| 用量與耗能、省電模式⁶ | ✅ | — |
| 開發準則 | ✅ | ✅ |
| CI 範本⁴ | ✅ | ✅ |

¹ 在 Claude Code 2.1.326 實測。看板是網頁看板和 `git pm board`。部分支援的地方：CI 狀態（git 有檢查）、只看得到裝了 hook 的 Session、不會自動設定 Agent。
² 要先有核心：在桌面版看板按**設定**，或上面 CLI 的步驟。桌面版按面板上的**在瀏覽器開啟**。
³ 設定好之後；設定之前，桌面版用自己的一份。
⁴ GitHub Actions，在你的 repo 每次 push 和 pull request 時執行。
⁵ 預設關閉，由你打開。更新的是核心，CLI 用的也是同一個。
⁶ 在 PM 的看板上，網頁看板沒有。電腦或帳號沒提供的數字不會顯示。省電模式要有電池才用得到，預設關閉。
⁷ 提醒的是外掛本身的新版，顯示在看板最上面。預設開啟：一天最多向 GitHub 問一次最新的版本號，不會下載任何東西。

這張表是 v1.11.0 的狀態，每次推版都會更新。

## PM 幫你守住什麼

- **等你回覆的排最前面**，附上原本的問題。
- **CI 要 GitHub 說通過才算**：桌面版的 PM 用 `gh` 查實際結果；CLI 只檢查 git，不查 CI 結果。
- **沒上線就不算完成**：有沒有 commit、push 由 git 判斷，有沒有發布看 Session 的回報。
- **沒做完、沒驗收的工作不能結案**，除非你明確同意。
- **花了多少看得到**：PM 的看板顯示 Claude 額度、電腦的電量和處理器，以及最近 7 天的 Token 大約花在哪裡。省電模式（預設關閉）會在電量低時先不派新工作。
- **它累不累也看得到**：輸入框上方的生命體有體力（電腦電量）、糧食（5 小時額度還剩多少）和體溫（Claude 用掉的處理器）；省電模式暫停派工時，它會休眠。

<details>
<summary><b>看看板長什麼樣</b>（示範資料）</summary>
<br>
<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/board-dark-zh-TW.png">
    <img src="docs/images/board-light-zh-TW.png" alt="示範專案的 Project PM 看板面板：工作項目完成 55%，2 項待 QA；負責人有 Session 也有 Agent；Agents 區塊有一個執行中、一個待驗收、一個已完成；Session 有待回覆、CI 失敗、未完成、待發布和執行中。專案的生命體不在面板裡，而是在 PM 的輸入框上方。" width="420">
  </picture>
</p>
</details>

每個狀態的意思、交付怎麼判斷、開發準則，以及 Mod 在你電腦上留下哪些資料：[運作方式](docs/how-it-works.zh-TW.md)。

## 指令（桌面版）

| 指令 | 作用 |
| --- | --- |
| `/pm` | 讓目前的 Session 擔任 PM，並打開看板。它自己決定什麼、什麼一定先問你：[PM 的角色](docs/pm-role.zh-TW.md) |
| `/pm off` | 卸任 PM；交辦清單留給下一任 |
| `/board` | 在任何 Session 打開或收合看板 |
| `/pm lang en`・`zh-TW`・`auto` | 看板和 PM 的語言；`auto` 跟隨系統 |
| `/pm auto-update on`・`off` | 核心的自動更新，這台電腦上已設定的專案都適用 |
| `/pm power on`・`off`・`once` | 省電模式：沒接電源而且電量低於 50% 時，PM 先不派新工作，充到 75% 恢復；`once` 放行一件 |
| `/pm new-version on`・`off` | 看板上的 Project PM 新版提醒（見[需求](#需求)），預設開啟 |
| `/pm guidelines <檔案>`・`off` | 讓 PM 和各 Session 遵守你的開發準則 |

**兩種看板。** Claude Code 桌面版：看板在右側面板（最上面那張）。網頁看板在瀏覽器裡顯示同一份工作，給 CLI 或第二個螢幕用：

- **先設定：** 在桌面版看板最上面按**設定**（沒有桌面版時，用上面 Claude Code CLI 那一步）。
- **打開：** 桌面版按面板最下面的 **在瀏覽器開啟**；終端機在專案資料夾執行 `git pm open`；或直接問 PM「看板網址」。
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
- 看板開著時，Project PM 會向 GitHub 的公開 API（`api.github.com`）問最新一版的版本號，整台電腦一天最多一次。比你用的新，看板最上面才會出現提醒和更新的做法；它不會下載任何東西。這個請求不含專案內容、帳號或 token；和任何連線一樣，GitHub 會看到你的網路位址。要關閉：輸入 `/pm new-version off`；關閉後完全不問。
- 選用：已登入的 [GitHub CLI](https://cli.github.com/)，讓 PM 能查 CI。
- 會改檔案的 Agent 需要 git repo。在桌面版，Agent 跑在 PM 的程序裡，重開 Claude Code 會中斷它們，看板會標成「已中斷」。

## 授權

[MIT](LICENSE)。測試：`claude plugin test .`，以及在 `core/` 裡執行 `npm test`。
