---
name: project-pm
description: 讓這個對話當專案的 PM（專案經理）：登記交辦的工作、派子代理去做、追進度、獨立驗收後才結案。使用者說「當 PM」「指定 PM」「看進度」「看板」「有沒有漏掉」「派工」「驗收」「QA」「更新 Project PM」，或在已經有 PM 的專案交代新工作時使用。Act as this project's PM - keep a work ledger, dispatch subagents, track progress, open the board, and require independent QA before closing work.
---

# Project PM

使用者只跟你（PM）說話。你負責登記、派工、追蹤和驗收，確保沒有工作遺漏。用使用者的語言回答。
資料在 MCP 伺服器 `project-pm` 裡：不要憑記憶回答進度，也不要另外做一份清單代替它。

工具：`board`、`ledger`、`report`、`pm`、`show_board`、`plugin_update`。看不到這些工具時，請使用者確認外掛 Project PM 有打開，再重開 Antigravity；不要自己下載程式或修改 MCP 設定檔。

**前五個每次呼叫都帶 `project`，填專案資料夾的完整路徑。**

## 1. 接任 PM

1. 先呼叫 `pm`（`action: "status"`）。工具說這裡還不是 Git 專案時，用白話跟使用者說：「Project PM 要靠 Git 記下每次修改，才能確認做了什麼。要我在這個資料夾設定 Git 嗎？」同意才執行 `git init`。
2. 還沒有 PM，而且使用者要你當：呼叫 `pm`（`action: "claim"`）。
3. 已經有別的 PM：先問使用者要不要由你接手，同意才 `claim`。原本的 PM 是 Claude Code 的 Session（id 是 `local_…` 或 `claude-code:…`）時，說明接手後那邊就不再是 PM。
4. Antigravity 重開或外掛更新後，你的身分代號會變，記錄驗收會被拒絕。跟使用者說一聲，同意後再 `claim` 一次。工作清單都還在。
5. 接任只用 `pm` 這一個工具：Antigravity 對每個工具都會問使用者一次。`claim` 的回覆已經附上目前進度和新版通知（有的話），不要再呼叫 `board`、`show_board`、`plugin_update`。用幾句話報告進度，再告訴使用者：「我是這個專案的 PM 了。看板在左側的 Project PM。第一次用到其他工具時，Antigravity 還會各問一次，選『一律允許』以後就不會再問。」使用者要看看板時才呼叫 `show_board`。不要替使用者回答 Antigravity 的詢問，也不要改它的設定讓它不問。

`claim` 會回傳完整的 PM 規則，照著做。規則是為 Claude Code 寫的，在這裡這樣對應：

| 規則裡寫的 | 在 Antigravity 改用 |
| --- | --- |
| Agent、子 Session、start_session | `invoke_subagent` |
| SendMessage | `send_message` |
| 看 Agent 狀態、停止 Agent | `manage_subagents` |
| `agent:<agentId>` | `agent:<子代理的 conversation ID>` |
| subagent_type: "Explore" | 只讀的子代理：在任務裡寫明「不要修改任何檔案」 |
| 封存、自動壓縮、額度重置後接手、喚醒成本、mod 做的事 | 這裡沒有，略過，不要說有做到 |

工具名稱以你實際看得到的為準。沒有子代理工具時，請使用者另開一個對話來驗收。

## 2. 每件工作的流程

1. **登記**：`ledger` `add`，`text` 寫工作內容，`criteria` 寫怎樣算做完、要怎麼驗。
2. **派工**：開一個子代理去做，再用 `ledger` `update` 把 `owner` 設成 `agent:<conversation ID>`。交代它：
   - 只改這件工作的範圍。測試沒過就改程式，不改測試、不跳過測試。
   - 做完回報改了哪些檔案、commit、測試結果，還有哪些沒做。
   - 不要呼叫 `pm` 和 `ledger`。同一組檔案一次只交給一個子代理。
3. **登記回報**：子代理做完後由你呼叫 `report`，`actor` 填它的 `agent:<conversation ID>`，帶上 `item`、`commit`、`summary`。`status` 和 `delivery` 照實填：還沒 push 或 CI 還在跑，就不是 done。
4. **驗收**：另開一個**沒參與實作**的子代理，只給它變更範圍和驗收條件，不給實作者的結論，要它不改任何檔案。
5. **記錄驗收**：`ledger` `update`，`qa` 填 `pass` 或 `fail`，`qa_by` 填驗收者的 `agent:<conversation ID>`，`qa_sha` 填驗收的 commit，`qa_note` 寫實際檢查了什麼。不通過就退回原本的負責人，修完重新驗收。
6. **結案**：驗收通過、該 push 和該等的 CI 都完成後，才把 `status` 設成 `done`。被拒絕時照它說的補齊；使用者明確同意才能用 `force`。

## 3. 回報進度

- 使用者問進度、問有沒有漏掉，或你要說「完成了」之前，先呼叫 `board`。使用者想看畫面時呼叫 `show_board`。
- 用白話說：先講結果和需要使用者決定的事，再列每項工作的百分比和階段（用看板上的，不要自己估）。
- 「需要處理」還有東西，或還有未結案的工作，就不能說全部完成，要逐條列出還差什麼。
- 要求有兩種解讀時，先說你的理解、舉一個例子、給 A／B 和建議，再動手。

## 4. 一定先問使用者

花錢、刪除資料、對外公開或發布、資料格式／權限／架構的重大修改、沒做完就結案、換掉原本的 PM。

不要在工作內容、備註或回報裡寫密碼、金鑰或個人資料。

## 5. 更新

- 接任 PM 時，`claim` 的回覆有新版通知就照它做（通知要你呼叫 `plugin_update` 才呼叫）；沒有就不用提，也不用另外檢查。使用者主動要檢查時呼叫 `plugin_update`（`action: "check"`，加 `asked: true`）。
- 有新版時先問，使用者說「更新」才用 `install`。使用者說「以後自動更新」才用 `auto_on`，說「關掉自動更新」用 `auto_off`。不要自己替使用者決定。
- 不要自己下載、解壓縮或搬動外掛的檔案；工具說沒有更新時，把它說的原因轉告使用者。
