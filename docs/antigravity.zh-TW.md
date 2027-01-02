# 在 Antigravity 使用 Project PM

[English](antigravity.md)

讓一個對話當你專案的 PM：登記你交代的工作、派子代理去做、追進度，做完由另一個代理驗收才算完成。看板就在對話旁邊，隨時看得到做到哪裡。

Project PM 以 Claude Code 為優先：新功能會先在那裡做好、測過，這個版本再盡量跟上。[目前各自能用到什麼](../README.zh-TW.md#支援平台)

這裡沒有的：在 Claude Code 桌面版，PM 派出的 Agent 啟動時不帶工作用不到的工具，也可以用比較便宜的模型。在 Antigravity，子代理啟動時帶什麼、用哪個模型由 Antigravity 決定，Project PM 不去改它。

## 需要準備

- Antigravity。
- [Git](https://git-scm.com)。專案資料夾還沒有用 Git 的話，PM 會問你要不要設定。

## 安裝

**Windows，用安裝程式：** 從[最新版本](https://github.com/AudiChang-hub/claude-project-pm/releases/latest)下載 `project-pm-antigravity-setup.exe`，按兩下打開。安裝程式**沒有數位簽章**，Windows 可能會顯示「Windows 已保護您的電腦」和「不明的發行者」。確定是從上面那一頁下載的，才按「其他資訊」→「仍要執行」；同一頁的 `SHA256SUMS` 列出每個檔案的核對碼。

**自己放，任何系統都可以：**

1. 從[最新版本](https://github.com/AudiChang-hub/claude-project-pm/releases/latest)下載 `project-pm-antigravity.zip`。
2. 在你的家目錄建立資料夾 `.gemini/config/plugins/project-pm`，把 zip 解壓縮到裡面。`plugin.json` 要直接在這個資料夾裡。
3. Antigravity 幾秒內就會讀到，不用重開。

用過先前試用版的話，請把 `~/.gemini/config/mcp_config.json` 裡的 `project-pm` 拿掉，不然工具會出現兩份。

## 開始使用

1. 打開 Antigravity，點左側的 **Project PM**：看板就在這裡。
2. 想讓 AI 幫你管進度（之後再做也可以）：在你的專案開一個新對話，說「**當 PM**」。看板會出現在對話的右邊。
3. 之後要做什麼都跟這個對話說，想知道進度就問它「現在進度怎麼樣？」。

也可以輸入 `/pm`，或照自己的說法講，例如「請當這個專案的 PM」。已經有別的對話在當 PM 時，Project PM 會先拒絕，並請 AI 問你要不要換手。你怎麼回答，Project PM 自己看不到，要靠 AI 照你的意思做。

Antigravity 關掉再打開，同一個對話還是 PM。從 1.15.1 或更舊的版本更新上來，可能會再問你一次要不要接任：說好就可以，工作清單都還在。

外掛沒有辦法替對話改名。想快點找到 PM，可以自己把對話改名。

## Antigravity 問你要不要允許工具時

外掛的工具第一次被使用前，Antigravity 會問你，每個工具各問一次。這是 Antigravity 自己的安全詢問：Project PM 不會替你回答，也不會改任何設定讓它不問。選「一律允許」（Always allow），這個工具以後就不再問；選其他答案可能下次還會問。實際的用字由 Antigravity 決定。

- 接任 PM 只問一次（`pm`），看板、目前進度和新版通知會一起出現。
- 第一次交代工作時會再問 `ledger`；其他工具（`report`、`board`、`show_board`、`plugin_update`）第一次用到時各問一次。

## 看板

- **開在對話旁邊：** 對話接任 PM 時會自己打開。不想看可以關掉，想看時說「打開看板」。
- **整頁顯示：** 點左側的 **Project PM**。

看板先列要你處理的事，再來是工作進度，會自己更新。有好幾個專案時，在最上面選。看板只能看，要改什麼就在對話裡跟 PM 說。

## 更新

接任 PM 時，有新版會一起告訴它，**先問你，同意才更新**。一天查一次；連不上 GitHub，或開了自動更新但新版還沒裝好時，每次接任都再查（大改版除外）。可隨時叫它查。回答可以是「更新」「先不要」或「以後自動更新」。開了自動更新，大改版還是先問。說「關掉自動更新」就改回先問。

更新只會換掉外掛自己的資料夾，中途失敗會保留原本的版本。你改過外掛的檔案時，更新會停下來，告訴你是哪些檔案。

## 移除

刪除家目錄裡的 `.gemini/config/plugins/project-pm` 資料夾，或再打開一次 Windows 安裝程式，選擇移除。

你的紀錄會留在家目錄的 `.project-pm` 資料夾。確定不要了才刪它：Claude Code 裡的 Project PM 也用同一份紀錄。

## 你的資料

資料都在你的電腦上。外掛只有在向 GitHub 查詢和下載新版時會連網；你有用 GitHub 的 `gh` 程式時，也會用它看檢查有沒有通過，以及讀取你的 GitHub 帳號名稱，記在這台電腦的工作紀錄裡。

## 還沒有測試過的

- 用安裝程式裝進 Windows 11 的 Antigravity 2.43.1，實際打開過看板。macOS、Linux 和 Windows 10 還沒有在 Antigravity 裡實際試過。
- 從來沒裝過 Node.js 的電腦。我們自己用 Antigravity 附的 Node.js 啟動外掛，可以正常執行，但還沒看過 Antigravity 自動這樣做。看不到 Project PM 時，請安裝 [Node.js](https://nodejs.org) 20 以上的版本，再重開 Antigravity。
- Antigravity 開著的時候更新。更新後看板沒有回應的話，關掉 Antigravity 再打開。
- Session 交接、自動整理對話、額度重置後接手，只有 Claude Code 有。
