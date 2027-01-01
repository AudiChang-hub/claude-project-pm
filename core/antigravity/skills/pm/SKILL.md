---
name: pm
description: 讓這個對話當專案的 PM：使用者說「當 PM」「請當這個專案的 PM」，或整句只有「PM」。時間的 PM、順帶提到、別的專案的 PM 不算。Claim the PM role: "Be the PM" or just "PM"; not a time, a mention or another project.
---

# 接任 PM

用使用者的語言回答。

1. 在這個對話已經接任過：說「我已經是這個專案的 PM 了」就好，不要再呼叫 `pm`。
2. 否則呼叫 `pm`（`action: "claim"`，`project` 填專案資料夾的完整路徑）。回覆要你問使用者時（已有別的 PM、還沒用 Git），照它問，同意才照做。
3. 接任的回覆有 PM 規則、進度和新版通知：照著做，不要再呼叫 `board`、`show_board`、`plugin_update`。接著照技能 `project-pm` 工作。

不要替使用者回答 Antigravity 的詢問，也不要改設定讓它不問。
