/**
 * The core's own words, in both languages. The words the core shares with the desktop mod (the board, the ledger,
 * the QA gate, the PM's instructions) stay in hooks/messages.ts and are read through its `t`; the language is set
 * once for both (`initLang`).
 */
import { MESSAGES, getLang, resolveLang, setLang, systemLocale } from '../../hooks/messages'
import type { Lang } from '../../hooks/messages'

const zhTW = {
  'error.notGit': '這個資料夾（{path}）不在 git repo 裡，沒有交辦清單。請在專案的 git 資料夾裡使用，或先執行 git init。',
  'error.noGit': '這台電腦找不到可以用的 git，而 Project PM 需要它。請到 https://git-scm.com 下載並安裝（Mac 如果跳出安裝視窗，按「安裝」就好），裝完後開一個新的終端機視窗，再執行一次。',
  'error.remotePath': '這個路徑（{path}）不是這台電腦磁碟上的一般路徑（可能是網路位置、裝置路徑、磁碟機相對路徑、資料流、保留名稱，或經由連結指到這些地方）。Project PM 不會去開這種路徑：網路位置一開，Windows 就會連到那台主機並送出使用者的登入憑證。請用專案在這台電腦上的資料夾（以磁碟代號開頭的完整路徑，例如 C:\\…）。',
  'error.cannotWrite': 'Project PM 寫不進資料檔（{reason}），這次的內容沒有存下來。',
  'error.corrupt': 'Project PM 的資料檔 {file} 無法讀取（{reason}）。檔案沒有被改動；請備份後修正或刪除它。',
  'error.unknownTool': '沒有名為 {name} 的工具。',
  'report.noPmYet': '已記錄：{status}。這個專案還沒有 PM，PM 上任後會在看板看到這份回報。',
  'report.recorded': '已回報給 PM：{status}。',
  'report.recordedDetail': '已回報給 PM：{status}。詳細內容已存到 {path}，給 PM 的訊息附上這個路徑即可。',
  'ledger.keptChanging': '{code} 一直有人在改，沒有檢查完它的負責人，這次什麼都沒有更新。請看一下它現在的內容，再試一次。',
  'report.itemMissing': '（找不到工作項目 id {id}，commit 沒有記到工作項目上。）',
  'pm.claimed': '此 Session（{actor}）已擔任「{project}」的 PM。',
  'pm.tookOver': '此 Session（{actor}）已接任「{project}」的 PM（原 PM：{before}）。',
  'pm.inTerminal': '你在終端機裡：沒有 mod 的自動壓縮，也沒有 start_session 工具。規則要你開新 Session 時，請使用者自己開一個，並給他要貼上的第一句話。',
  'pm.notPm': '此 Session（{actor}）目前不是「{project}」的 PM（PM：{pm}）。',
  'pm.released': '此 Session 已卸任「{project}」的 PM；工作項目保留，由下一任 PM 接手。',
  'pm.status': '專案「{project}」（{path}）\nPM：{pm}\n工作項目：{open} 項未結案，共 {total} 項\n看板：{url}',
  'pm.nobody': '（沒有）',
  'pm.noBoardUrl': '網頁看板沒有在執行（在專案資料夾執行 git pm open 打開）',
  'pm.noBoardUrlOwn': '網頁看板沒有在執行（在專案資料夾執行 {command} 打開；這個專案的 git alias pm 是使用者自己的，不能用它打開看板）',
  'pm.badAction': 'action 要是 claim、release 或 status。',
  'pm.handoverNotPm': '不能接手：{from} 不是「{project}」現在的 PM。',
  'pm.handoverNotStarted': '不能接手：{from} 沒有開這個 Session（{actor}）來交接 PM。',
  'pm.handoverUnreadable': '不能接手：無法確認 {from} 有沒有開這個 Session（{actor}）來交接 PM，因為讀不到它的紀錄。{why}排除之後再試一次；不等的話，請使用者決定要不要直接由這個 Session 擔任 PM（claim，不帶 handover_from）。',
  'tool.pm.handoverFrom': 'claim 時選填：PM 自己交接時，舊 PM 的 Session id。只有舊 PM 開的那個 Session 能用它接手。',
  'board.noSessionsRead': '（讀不到 Session 紀錄：{error}；交辦清單照常列出）',
  'board.ciChecking': '（CI 狀態查詢中，稍後再看一次看板）',
  'board.serverNotClosed': '[看板鑰匙沒有鎖好] Windows 沒能把 {file} 設成只有你能讀。裡面是網頁看板的鑰匙，拿到的人能打開看板、改工作清單。這台電腦只有你一個人用的話，可以不用處理；有其他人的帳號時，請對這個檔案按右鍵 →「內容」→「安全性」，確認只有你和系統管理員能讀。看板的伺服器停止後，這把鑰匙就失效。',
  'board.coreOutdated': '[核心是舊版] 已經更新到 v{configured}，但這個對話是更新前開的，還在用 v{running}。不用急，舊版照常能用，等進行中的工作做完再換：完全結束 Claude（只關視窗不算：Windows 從右下角系統匣的 Claude 圖示結束，Mac 從選單結束），再打開 Claude，點回同一個對話，紀錄都還在。',
  // What the board looks through for something to warn of, when it cannot be read (T-122).
  'board.installLogUnread': '[讀不到安裝紀錄] init 的紀錄檔 {file} 讀不到（{reason}），所以看板現在說不出 push 前的檢查有沒有裝好、有沒有 push 跳過檢查，以及這個核心是不是舊版。{next}',
  'board.pushProblemsUnread': '[讀不到 push 的提醒] {file} 讀不到（{reason}）。裡面記著最近沒檢查到的 push，看板可能少列了這些提醒。{next}',
  'board.alertsUnread': '[讀不到準則檔的提醒] {file} 讀不到（{reason}）。裡面記著最近沒經過你同意的準則檔改動，看板可能少列了這些提醒。{next}',
  'board.unreadShut': '請過一會兒再看一次看板；如果一直這樣，請看是不是別的程式（例如備份或防毒軟體）正在使用它，以及你的帳號能不能讀取它。',
  'board.unreadLogDamaged': '有備份的話，請把備份放回原位；沒有的話，請把它改名保留（例如在檔名後面加上 .old），再執行一次 init。',
  'board.unreadListDamaged': '請把它改名保留（例如在檔名後面加上 .old），之後會重新記錄。',
  'board.dataDamaged': MESSAGES['zh-TW']['data.damaged'],
  'board.dataDamagedInPlace': MESSAGES['zh-TW']['data.damagedInPlace'],
  'board.dataDamagedKept': MESSAGES['zh-TW']['data.damagedKept'],
  'board.noPush': '[push 時跳過了檢查] 遠端的 {branch} 有 {n} 個 commit 沒有驗收紀錄（最新的是 {sha}）。請派驗收，或請 PM 記錄略過，或在你自己的終端機用 git pm skip 補上理由。',
  'board.pushCheckMissing': MESSAGES['zh-TW']['board.pushCheckMissing'],
  'board.pushCheckUnsure': MESSAGES['zh-TW']['board.pushCheckUnsure'],
  'tool.pm.description': '擔任或卸任這個專案的 PM，或查看目前誰是 PM 和網頁看板的網址。claim 會附上 PM 的工作指示。',
  'tool.pm.action': 'claim：擔任 PM；release：卸任；status：目前的 PM、工作項目數和看板網址。',
  'tool.project': '專案資料夾的路徑（選填）。沒給時用這個工具連線的工作資料夾。',
  'tool.ledger.qaSha': '這次驗收的 commit（選填）。沒給時用專案目前的 HEAD。',
  'tool.ledger.commit': '把這個 commit 記到工作項目上（update 時，選填），push 前的檢查用它找對應的工作項目。',
  'tool.report.actor': '這個 Session 的 id（選填）。hook 給過 Session id 時帶上，看板才對得起來。',
  'tool.report.item': '這份回報對應的工作項目 id（選填）。有給又帶 commit 時，commit 會記到該項目。',
  'tool.report.title': '這個 Session 在看板上的名稱（選填）。',
  'hook.pmRules': '你是「{project}」專案的 PM。看不到 PM 規則時（例如對話壓縮之後），用 {tool}（action: "claim"）重讀。',
  'hook.actorHint': '呼叫 report 時，actor 填 {actor}。',
  'error.recordShut': '現在打不開這個 Session 的紀錄檔 {file}（{reason}），檔案沒有被改動。請看是不是別的程式（例如備份或防毒軟體）正在使用它，以及你的帳號能不能讀取它。',
  'error.recordUnwritten': '現在寫不進這個 Session 的紀錄檔 {file}（{reason}），原有的內容沒有遺失。請看是不是別的程式（例如備份或防毒軟體）正在使用它、你的帳號能不能寫入它，以及磁碟還有沒有空間。',
  'error.recordStuck': '這個 Session 的紀錄檔 {file} 壞掉了，現在也沒辦法換個檔名保留它（{reason}），檔案沒有被改動。請看是不是別的程式（例如備份或防毒軟體）正在使用它，以及你的帳號能不能改它的檔名。',
  'owner.roundShut': '無法確認負責的 Session「{title}」做完了沒有：這裡沒有它自己的紀錄，而 PM 存下桌面版的 Session 清單的檔案 {file} 現在打不開（{reason}）。請過一會兒再試；如果一直這樣，請看是不是別的程式（例如備份或防毒軟體）正在使用它，以及你的帳號能不能讀取它。',
  'owner.roundDamaged': '無法確認負責的 Session「{title}」做完了沒有：這裡沒有它自己的紀錄，而 PM 存下桌面版的 Session 清單的檔案壞掉了（{file}）。請在桌面版打開 PM 的 Session，它過幾分鐘就會自己寫一份新的，到時候再試。',
  'report.notKept': '這次的回報沒有記下來。{why}排除之後，請再回報一次。',
  'hook.recordShut': '{why}\n排除之前，這個 Session 的進度和回報都不會記下來；使用者在這段期間同意改開發準則也記不住，準則檔不會因此解鎖。其他照常。請在回覆裡告訴使用者這件事和可以怎麼做；不要自己修改、改名或刪除這個檔案，除非使用者要求。',
  'hook.projectUnreadable': '{why}\n修好之前，開發準則檔維持鎖定。請在回覆裡把這件事和可以怎麼做告訴使用者，由使用者決定；不要自己修改、改名或刪除這個資料檔，除非使用者要求。',
  'cli.usage': `用法：project-pm <指令>

  mcp                         MCP server（stdio），各 AI 工具的 MCP 設定都寫這個
  serve                       網頁看板和 Streamable HTTP 的 MCP（只綁 127.0.0.1）
  open                        需要時啟動 serve，在瀏覽器打開看板
  board [--all] [--done] [--json] 在終端機印出文字看板（--json：同一份 JSON）
  init [--yes] [--ci]         設定 Claude Code（預設只列出要改的內容）
  uninstall [--yes] [--hooks] 還原 init 改過的每個檔
  update                      給桌面版的自動更新呼叫：把已設定的專案換成這一版，要先問你的就不做
  hook claude-code <事件>     給 Claude Code 的 hook 呼叫
  check pre-push              給 git 的 pre-push hook 呼叫
  skip "<理由>"               明確略過這次 push 的驗收（在你自己的終端機執行），理由會記在看板上
  --version                   版本`,
  'cli.unknown': '不認得的指令：{command}',
  'cli.skipInSession': 'git pm skip 不能在 Claude Code 的 Session 裡執行，這次什麼都沒有記錄。它記的是使用者自己的決定：請使用者在自己的終端機（不是 Claude Code 開的）執行，或請 PM 用 ledger 記錄略過（qa: "skip"，qa_note 寫理由）。',
  'cli.skipInSessionNoPm': 'git pm skip 不能在 Claude Code 的 Session 裡執行，這次什麼都沒有記錄。它記的是使用者自己的決定：請使用者在自己的終端機（不是 Claude Code 開的）執行。這個專案目前沒有 PM，所以使用者要你記的話，也可以由這個 Session 用 ledger 記錄略過（qa: "skip"，qa_note 寫使用者給的理由）。',
  'cli.skipNeedsReason': '請寫理由，例如：git pm skip "只改說明文字"',
  // A double-click on the program (T-52): its console window waits for Enter before it closes.
  'click.ask': '\n按 Enter 開始設定，關掉視窗取消',
  'click.close': '\n按 Enter 關閉',
  'click.setUp': 'Project PM 已經設定好，正在打開看板…',
  'click.notGit': '要設定 Project PM，請在 Claude Code 桌面版的看板按「設定」。沒有桌面版的話，可以把這個程式放進專案的資料夾（git repo）裡再按兩下。',
  // Set up from a downloaded program: the copy in ~/.project-pm/bin is the one that runs, so no one commits the download.
  'click.copied': '程式已經複製到 {folder}，這個下載的檔案可以刪掉了（別把它提交進專案）。',
  'click.failed': '出了問題，沒能做完：{reason}',
  'push.blocked': `✋ 這次 push 先擋下來了（Project PM）

還沒驗收的改動：
{lines}

為什麼要擋：沒有檢查過就上傳，壞掉的程式可能直接影響使用的人。

接下來可以：
  1. 請 AI 驗收：{ask}，通過後再 push 一次。
  2. 這次確定不用驗收（例如只改說明文字），在你自己的終端機執行：
       git pm skip "只改說明文字"
     然後再 push。理由會記在看板上。
     Claude Code 的 Session 不能執行這個指令：請使用者執行，或請 PM 記錄略過。`,
  'push.askItem': '對 PM 說「驗收 {code}」',
  'push.askNone': '對 PM 說「把剛才的改動登記成工作項目並驗收」',
  'push.lineItem': '  • {code}「{text}」：{n} 個 commit，最新的是 {sha}',
  'push.lineNone': '  • 沒有對應的工作項目：{n} 個 commit，最新的是 {sha}',
  'push.unregistered': '未登記的 push：{branch}（{sha}）',
  'push.checkFailed': 'Project PM 這次沒辦法檢查（{reason}），先讓 push 通過。看板之後會標出沒驗收的 commit。',
  'push.gitFailed': 'git 沒辦法列出 {ref} 要上傳的 commit',
  'push.noProject': 'Project PM 判斷不出這是哪個專案（git 沒有回答，或回答得太慢），這次 push 沒有檢查就通過了，看板上也不會記錄。請確認這次上傳的改動有沒有驗收。',
  'push.notChecked': 'Project PM 這次沒辦法完整檢查（{reason}），先讓 push 通過。',
  // After it: whether the board's list of these pushes could take it in (T-120).
  'push.listed': '看板會把這件事列在「需要處理」，請確認這次上傳的改動有沒有驗收。',
  'push.unlisted': '這件事現在寫不進看板的清單，看板上不會列出來，請記得確認這次上傳的改動有沒有驗收。',
  'board.pushNotChecked': '[push 時沒檢查到] {when} 的 push，Project PM 沒辦法檢查（{reason}），改動直接上傳了。請確認它們有沒有驗收。',
  'board.guidelinesAlert': '[準則檔被改了，你沒有同意] {when}，開發準則檔 {file} {what}，但這一輪你沒有同意改準則。這是在工作階段 {by} 發現的，可能是這個工作階段、其他工作階段或你自己改的。Project PM 只提醒，沒有動這個檔。{fix}',
  'guidelines.alert': '開發準則檔（{file}）{what}，但使用者這一輪沒有同意改準則。可能是你、其他工作階段或使用者自己改的。Project PM 不會自動還原，已經列在看板的「需要處理」。請在回覆裡告訴使用者這件事，由使用者決定要不要還原；不要再改準則檔，也不要自己還原，除非使用者要求。{fix}',
  'guidelines.alertUnlisted': '開發準則檔（{file}）{what}，但使用者這一輪沒有同意改準則。可能是你、其他工作階段或使用者自己改的。Project PM 不會自動還原。請在回覆裡告訴使用者這件事，由使用者決定要不要還原；不要再改準則檔，也不要自己還原，除非使用者要求。{fix}',
  // After the warning, where the board's list of them could not be written (T-120): for the model, and for the person.
  'guidelines.unlisted': '不過這則提醒現在寫不進看板的清單，看板上還看不到，所以請一定要在回覆裡告訴使用者。',
  'board.guidelinesUnlisted': '這則提醒現在寫不進看板的清單，看板上看不到，所以直接在這裡告訴你。請看磁碟是不是滿了，以及你的帳號能不能寫入 ~/.project-pm 資料夾。',
  'board.guidelinesSettingAlert': '[準則設定被改了，你沒有同意] {when}，開發準則的設定從「{was}」變成「{now}」，但這一輪你沒有同意改準則。這是在工作階段 {by} 發現的，可能是這個工作階段、其他工作階段或你自己改的（例如 git rm、git mv 準則檔，或改了 .project-pm.json、~/.project-pm/config.json）。Project PM 只提醒，沒有改任何東西。{fix}',
  'guidelines.settingAlert': '開發準則的設定從「{was}」變成「{now}」，但使用者這一輪沒有同意改準則。可能是你、其他工作階段或使用者自己改的（例如 git rm、git mv 準則檔，或改了 .project-pm.json）。Project PM 不會改回去，已經列在看板的「需要處理」。請在回覆裡告訴使用者這件事，由使用者決定要不要改回去；不要自己改，除非使用者要求。{fix}',
  'guidelines.settingAlertUnlisted': '開發準則的設定從「{was}」變成「{now}」，但使用者這一輪沒有同意改準則。可能是你、其他工作階段或使用者自己改的（例如 git rm、git mv 準則檔，或改了 .project-pm.json）。Project PM 不會改回去。請在回覆裡告訴使用者這件事，由使用者決定要不要改回去；不要自己改，除非使用者要求。{fix}',
  'guidelines.setting.project': '專案 .project-pm.json 指定的 {file}',
  'guidelines.setting.user': '你自己在 ~/.project-pm/config.json 指定的 {file}',
  'guidelines.setting.none': '沒有設定準則',
  'guidelines.setting.unreadable': '讀不到的設定（{reason}）',
  'guidelines.reason.git': 'git 沒有回答準則檔在不在 git 裡',
  'guidelines.reason.corrupt': '設定檔讀不到，或不是正確的 JSON',
  'guidelines.reason.notPlain': '.project-pm.json 不是這台電腦磁碟上的一般路徑',
  'guidelines.fix.setting': '要改回來：在 {repo} 用 git status 看準則檔和 .project-pm.json 有沒有被移除、改名或修改，也檢查 ~/.project-pm/config.json。',
  'guidelines.what.changed': '的內容被改了',
  'guidelines.what.emptied': '被清空了',
  'guidelines.what.deleted': '被刪除了',
  'guidelines.what.linked': '被換成連結，或連結改指到別的地方了',
  'guidelines.what.unplain': '變成網路路徑或經由連結指到網路上，Project PM 不會去讀它',
  'guidelines.what.unreadable': '讀不到了',
  'guidelines.fix.copy': '你上一次說話時（或之後你同意修改時）的內容，有一份唯讀備份在 {copy}。要還原，請 AI 把它的內容複製回 {file}，或用編輯器打開它，把內容貼回去。',
  'guidelines.fix.copyLater': '這個檔是這一輪中途才開始被監看的（準則改指定它，或 Project PM 這時才開始看），那時的內容有一份唯讀備份在 {copy}，但不一定是你同意過的內容。要還原，請 AI 把它的內容複製回 {file}，或用編輯器打開它，把內容貼回去。',
  'guidelines.fix.noCopy': '沒有可以用來還原這個檔的備份：你上一次說話時（或它開始被監看時），它不存在、讀不到、太大，或指到專案外面。請從你自己的備份找舊的內容。',
  'guidelines.fix.history': '要看它在 git 裡的歷史：在 {repo} 執行 git log -p -- "{rel}"。',
  'guidelines.fix.historyPlain': '要看它在 git 裡的歷史，請用 git log -p 查看這個檔（檔名有特殊字元，這裡不附可以直接執行的指令）。',
  'guidelines.fix.settingCopy': '原本的準則檔 {file} 在你上一次說話時（或之後你同意修改時）的內容，有一份唯讀備份在 {copy}。',
  'guidelines.fix.settingCopyLater': '原本的準則檔 {file} 是這一輪中途才開始被監看的，那時的內容有一份唯讀備份在 {copy}，但不一定是你同意過的內容。',
  'skip.recorded': '已記錄：{code} 在 {sha} 略過驗收，理由「{reason}」。現在可以 push 了，看板上會顯示這筆略過。',
  'skip.recordedNew': '已記錄：新增 {code}（未登記的 push），在 {sha} 略過驗收，理由「{reason}」。現在可以 push 了，看板上會顯示這筆略過。',
  'claude.section': `## Project PM

這個專案由 Project PM 管理交辦和驗收。在這個專案工作的每個 Claude Session 都請照做：

- 完成、暫停、卡住或需要使用者決定時，用 project-pm 的 \`report\` 工具（\`{tool}\`）回報，附一句摘要。沒有這個工具時，在最後的摘要寫一行「交付狀態：完成／進行中／卡住」。
- 程式改完要先驗收才能 push。push 前會檢查每個 commit 有沒有驗收紀錄，沒有就擋下：請 PM 派驗收，通過後再 push。只有 PM 能記錄驗收結果。
- 確定不需要驗收時（例如只改說明文字），請使用者在自己的終端機執行 \`git pm skip "<理由>"\`（在 Session 裡執行會被拒絕），或請 PM 記錄略過，理由會記在看板上。不要用 \`git push --no-verify\` 繞過檢查。
- 細節見 Skill \`project-pm\`。`,
  'skill.description': '在有 Project PM 的專案裡怎麼工作：回報狀態、push 前先驗收、必要時明確略過驗收。',
  'skill.body': `# Project PM

## 回報
- 完成、暫停、卡住、等使用者決定、等 CI、等發版時，呼叫 project-pm 的 \`report\` 工具（\`{tool}\`）：status 填狀態，summary 寫一句白話摘要。
- 有 commit 時帶上 commit；知道對應的工作項目時帶上 item，push 前的檢查才找得到它。
- 沒有這個工具時，在最後的摘要寫一行「交付狀態：完成／進行中／卡住」。

## 驗收
- 結案前要有驗收：由不是負責人的 Session 或 Agent 檢查。
- 只有 PM 能記錄驗收結果，用 \`ledger\` 的 update（qa、qa_by、qa_note）；其他 Session 記錄會被拒絕，請把結果告訴 PM，由 PM 記錄。專案沒有 PM 時，任何 Session 都能記錄。
- 驗收紀錄記的是當時的 commit。驗收之後又改了程式，要再驗收一次。

## push
- push 前，git 的 pre-push hook 會檢查每個要上傳的 commit 有沒有驗收紀錄，沒有就擋下並列出對應的工作項目。
- 確定不用驗收時，請使用者在自己的終端機執行 \`git pm skip "<理由>"\`，或請 PM 記錄略過，再 push 一次。理由會記在看板上。你自己在 Session 裡執行會被拒絕。
- 不要用 \`git push --no-verify\`。它會跳過檢查，看板之後仍會標出「push 時跳過了檢查」。`,
  'init.heading': 'Project PM 的設定：專案「{project}」（{path}）\n\n會做的改動：',
  'init.copy': '• 複製執行檔到 {file}（各設定都寫這個路徑，等於釘選版本）',
  'init.mcp': '• Claude Code 加入 MCP server：{command}',
  'init.text': '• {file} 加入這一段：\n{lines}',
  'init.whole': '• 建立 {file}',
  'init.retire': '• {file}：拿掉 v1.0 寫的 project-pm 段落（v1.1 起段落直接寫在 CLAUDE.md）',
  'init.hooks': '• {file}：在 {events} 事件呼叫 {command}',
  'init.prepush': '• git 的 pre-push hook：{file}（已有的 hook 改名為 pre-push.local，兩個都會跑）',
  // Added to init.prepush when git's hooks folder is not the repository's own .git/hooks (T-107).
  'init.prepushInTree': '\n    這個專案設定了 git 的 core.hooksPath，所以會寫進 {folder}，不是 .git/hooks。這個資料夾在專案的工作目錄裡：git status 會列出這個檔案，commit 時可能一起上傳。',
  'init.prepushOutside': '\n    git 設定了 core.hooksPath，所以會寫進 {folder}，不是 .git/hooks。這個資料夾在專案外面，其他專案可能也在用。',
  // Added to a file's line when it is a link (T-113).
  'init.link': '\n    {file} 是連結，實際會改的是它指到的 {target}；連結本身不變。',
  'init.linkOutside': '\n    {file} 是連結，實際會改的是它指到的 {target}。這個檔案在這個專案外面，其他地方可能也在用；連結本身不變。',
  'link.broken': '{file} 是連結，但它指到的 {target} 不存在，或不是檔案',
  'link.unread': '{file} 是連結，但是它指到的 {target} 現在看不到（{reason}），所以不知道那個檔案在不在、裡面有什麼。先停在這裡，連結和檔案都沒有被改動。請看你的帳號有沒有權限打開它所在的資料夾，以及它所在的磁碟有沒有接上，然後再試一次。',
  'init.brokenLink': '{reason}。這次什麼都沒有改。請先修好或刪掉這個連結，再執行一次 init。',
  'init.alias': '• 這個專案的 git alias pm：{value}（讓 git pm skip 在你自己的任何終端機都能用）',
  'init.noClaude': '這台電腦找不到 claude 指令，所以沒有把 Project PM 的工具加進 Claude Code，其他設定不受影響。只用 Claude Code 桌面版、也裝了 Project PM 外掛的話，不用處理：外掛有自己的看板、交辦清單和驗收，push 前的檢查讀的也是同一份資料；要看網頁看板，請在終端機的專案資料夾執行 git pm open。要在終端機用 Claude Code 的話，請先裝好它，再執行一次 init。',
  'init.modInstalled': '這台電腦裝了 1.1 以前的 Project PM 桌面版 mod，它自己提供同名的工具和 hook；為了不重複，init 不加 MCP 設定和 Claude Code 的 hook。把 mod 更新到 1.1 以上再執行一次 init，桌面版和 CLI 就會共用同一份交辦清單和 QA 關卡。',
  'init.modOnCore': '這台電腦裝了 Project PM 的桌面版 mod（1.1 以上）：它會改用這裡加入的核心工具，桌面版和 CLI 共用同一份交辦清單和 QA 關卡；桌面版的 Session 由 mod 記錄，Claude Code 的 hook 在那裡不重複記。',
  'init.mcpTaken': 'Claude Code 已經有一個不是 init 加的 project-pm MCP 設定，init 不改它。要換成這一版，先執行 claude mcp remove --scope user project-pm 再跑一次 init。',
  'init.skillTaken': '{file} 已經有別的內容，init 不覆蓋。',
  'init.hookTaken': '{file} 和 {aside} 都已經有內容。init 會把原本的 hook 改名為 pre-push.local，但這個名字已經有人用了，改名會蓋掉它，所以兩個都沒有動，push 前的檢查也沒有裝上。要裝的話，請把兩個檔案的內容合併成一個，留下 pre-push 就好，再執行一次 init。',
  'init.hookRunsLocal': '{file} 自己會執行 pre-push.local，改成那個名字就會一直呼叫自己，所以沒有動它，push 前的檢查也沒有裝上。要裝的話，請拿掉它執行 pre-push.local 的那幾行，再執行一次 init。',
  'init.rolledBackPartly': '這次的改動沒有全部還原，下面這些沒有放回去，請照後面的說明處理：\n{left}',
  'init.notPutBack': '• {what}：{reason}。{how}',
  'init.asideStuck': '你原本的 pre-push hook 現在在 {aside}，沒辦法改回原名（{reason}），所以 push 時不會執行它。請把它改名成 {file}。',
  'init.otherHook': '那裡現在是另一個 hook',
  'init.hookAppeared': '{file} 是 init 執行到一半時才出現的，所以沒有動它，push 前的檢查也沒有裝上。請再執行一次 init：這個 hook 會保留，兩個都會跑。',
  'init.howCopy': '原本的內容在 {copy}，請用它蓋掉 {file}。',
  'init.howNoCopy': '另存一份原本的內容也沒有成功。',
  'init.howMadeNow': '這個檔案是這次才建立的，可以自己刪除 {file}。',
  'init.howRun': '請在終端機執行 {command}。',
  'init.gitRefused': 'git config 沒有成功',
  'init.mcpNotBack': 'Claude Code 沒有照原樣存回去',
  'init.howMcp': '原本的內容在 {copy}，請把它放回 {file} 裡 mcpServers 的 project-pm。',
  'init.howMcpUnset': '看不出它原本設定了什麼，舊版的設定也沒有放回去。請讓它執行 {command}；如果你改過它，請再改一次。',
  'init.howMcpUnread': '看不出它原本設定了什麼，現在設成執行 {command}。如果你改過它，請再改一次。',
  'init.howMcpSaid': 'Claude Code 原本怎麼說它的，留在 {copy}。',
  'init.howAlias': '原本的值在 {copy}，請在專案資料夾的終端機用 git config --local alias.pm 設回去。',
  'init.partChanged': '{file} 裡 project-pm 的部分和 init 紀錄的不一樣，可能是你改過，也可能是別的版本寫的。分不出哪些是你寫的，所以沒有動這個檔案。要換成新版的話：先把你寫的複製到別的地方，刪除這個檔案，再執行一次 init，最後把你寫的加在 {end} 那一行的後面。',
  'init.skillRewritten': '{file} 裡已經有 project-pm 的標記，但沒有 init 的紀錄，分不出裡面有沒有你寫的，所以整份換成了新的。原本的內容在 {backup}；裡面如果有你寫的，請複製回來，加在 {end} 那一行的後面。',
  'init.hookChanged': '{file} 是 init 寫的 hook，但檢查那一行被改過，init 認不出來，所以沒有動這個檔案。要更新的話，請讓它執行這一行：{line}',
  'init.gitignoreHint': '這個專案裡有 .project-pm/ 資料夾，但 .gitignore 沒有排除它，下次 commit 可能把它一起上傳。Project PM 的資料不放在這裡；如果裡面有交辦內容或真實資料，請在 .gitignore 加一行 .project-pm/（init 不會幫你改）。',
  'init.aliasTaken': '這個專案已經有別的 git alias，名稱是 pm，init 不覆蓋。想看它的內容，請在專案資料夾的終端機執行 git config --local --get alias.pm。要略過驗收時，請在你自己的終端機改打：{command}',
  'init.ciTaken': '{file} 已經有別的內容，init 不覆蓋。',
  'init.asks': '\n下面這些是你後來改過的，執行之後會換成 Project PM 的寫法（只列出改了什麼，不寫內容）：',
  'init.dryRun': '\n以上只是列出，沒有改任何檔。確認沒問題後執行：project-pm init --yes',
  'init.done': '\n完成，改了 {n} 項。每一項都記在 install-log.json，執行 project-pm uninstall --yes 可以全部還原。',
  'init.partly': '\n改了 {n} 項，但下面這些沒有成功：\n{failed}',
  'init.mcpFailed': 'claude mcp add 沒有成功',
  'init.mcpNotListed': 'claude mcp list 看不到 project-pm，已經撤回 MCP 設定。',
  'init.npxCache': '這次什麼都沒有改。這個程式是用 npx 執行的，放在 npx 的暫存資料夾裡，那裡隨時可能被清掉，設定不能指向它。Project PM 也還沒有發到 npm，那裡同名的套件不是我們的。請到 https://github.com/AudiChang-hub/claude-project-pm/releases 下載你的作業系統用的程式，再用它執行 init。',
  'init.programInUse': '{file} 正在使用中，換不成新的（{reason}），原本的程式沒有動。請關掉正在使用它的程式（例如其他還開著的 Claude Code Session），再執行一次。',
  'init.programGone': '這次什麼都沒有改。Project PM 的程式檔不見了：{file}。多半是另一個專案剛好在移除設定，把它一起刪掉了。請再設定一次：在桌面版的看板按「重試」；在終端機的話，請重新下載程式，再用它執行 init --yes。',
  'init.rolledBack': '這次的每一項改動都已還原成執行前的樣子，原本的設定照舊可以用。',
  'init.fillClosedAt': '• 補上結案時間：這個專案的 {items} 個已結案工作項目，以最後更新時間當作結案時間，只做一次；寫入前先備份到 {backups}。其他專案等各自執行 init（按「更新」）時再補',
  'init.filledClosedAt': '已補上這個專案 {items} 個工作項目的結案時間。',
  'init.fillFailed': '結案時間沒有補上（{reason}），工作項目維持原樣。',
  'install.logUnread': '讀不到 init 改過哪些設定的紀錄檔 {file}（{reason}）。沒有它就不知道改過什麼、怎麼還原，所以先停在這裡，這個檔案也沒有被改動。請過一會兒再試，並看是不是別的程式（例如備份或防毒軟體）正在使用它。如果它壞掉了，請把備份放回原位；沒有備份就把它改名保留（例如在檔名後面加上 .old），再執行一次 init：之後會重新記錄，之前改過的設定要從舊檔裡查。',
  'install.logDamaged': '檔案壞掉了，通常是寫入時剛好斷電或當機',
  'install.mcpSlow': 'Claude Code 沒有在 {seconds} 秒內回答',
  'install.mcpUnseen': 'Claude Code 說有 project-pm 這個 MCP server，但是在 {file} 裡找不到',
  'install.busy': '另一個視窗正在設定、更新或移除 Project PM，這次先不動任何東西。請等它完成後再試一次。',
  // ── update (T-125) ──
  'update.unsure': '有一份 Session 紀錄讀不到（{reason}），看不出有沒有人在工作',
  'update.atWork': '「{title}」還在工作，或剛剛才結束',
  'update.unsureHow': '怎麼處理：那個 Session 如果還在用，它下次工作時通常會自己重建這份紀錄；如果已經不用了，請把這個檔案移到別的資料夾。處理好之後大約一小時內會自動再試，也可以現在按「更新」。',
  'update.checkLine': '執行檢查的那一行',
  'update.ask': '{what}（{why}）',
  'update.askNew': '這個專案還沒同意過這一項',
  'update.askGone': '之前設定過，但現在已經不在了，可能是有人拿掉的',
  'update.askEdited': '內容後來被改過，繼續的話會蓋掉它',
  'update.askChanged': '後來被改過，繼續的話會蓋掉這些改動：{what}',
  'update.askUnread': '看不出它現在的內容有沒有被改過：{reason}',
  'update.askLink': '這個檔案現在是連結，會改到專案以外的檔案',
  'update.askEvents': '這些事件目前沒有 Project PM 的 hook：{events}',
  'update.askLeft': '這次更新換不到這一項，它會繼續用舊版',
  'update.keptFirst': '你改過的部分不會保留。換掉之前，會先把原本的內容備份到 {backups}（檔名結尾是 {what}）；備份沒有成功，就不會換掉。需要的話，請從備份複製回來。',
  'install.fileUnread': '{file} 在，但是讀不到內容（{reason}）。現在寫入可能會蓋掉裡面原本的內容，所以先停在這裡，這個檔案沒有被改動。請看是不是別的程式（例如編輯器、備份或防毒軟體）正在使用它，以及你的帳號有沒有讀取它的權限，然後再試一次。',
  'init.mcpNotOut': 'claude mcp list 看不到 project-pm，要撤回 MCP 設定也沒有成功：{reason}。',
  'install.notUtf8': '{file} 不是用 UTF-8 編碼存的（可能是 Big5 或 UTF-16），寫入會讓裡面的文字變成亂碼，所以先停在這裡，這個檔案沒有被改動。請用編輯器打開它，確認文字顯示正常，再「另存新檔」並把編碼選成 UTF-8（記事本的編碼選單在存檔按鈕旁邊），然後再試一次。',
  'install.settingsDamaged': '讀不懂 {file} 的內容（檔案不完整或不是 JSON：{reason}）。這樣看不出裡面設定了什麼，寫入還可能弄丟原本的設定，所以先停在這裡，這個檔案沒有被改動。請打開它修正（常見的原因是少了括號或多了逗號），或把備份放回原位，然後再試一次。',
  'uninstall.nothing': '沒有 init 的紀錄，沒有東西要還原。',
  'uninstall.item': '• 還原：{what}',
  'uninstall.dryRun': '\n以上只是列出，沒有改任何檔。確認沒問題後執行：project-pm uninstall --yes',
  'uninstall.done': '\n完成，還原了 {n} 項。',
  'uninstall.failed': '沒能還原：{what}（{reason}）。這一項還留在紀錄裡，之後再執行一次 uninstall --yes 會再試。',
  'uninstall.failedFile': '沒能還原：{what}（{reason}）。這一項還留在紀錄裡：關掉正在使用 {file} 的程式後，再執行一次 uninstall --yes，或手動刪除它。',
  'uninstall.partly': '\n還原了 {n} 項，還有 {left} 項沒能還原，原因和做法在下面。',
  'uninstall.failedHand': '沒能還原：{what}（{reason}）。照著做完之後，再執行一次 uninstall --yes，紀錄才會清掉。',
  'uninstall.failedPart': '沒能還原：{what}（{reason}）。這一項還留在紀錄裡：關掉正在使用 {file} 的程式後，再執行一次 uninstall --yes；或打開這個檔案，只刪掉 project-pm 的部分，不要刪掉整個檔案。',
  'uninstall.mcpLeft': 'Claude Code 沒有拿掉這個 MCP server。請在終端機執行 {command}；如果已經不用 Claude Code，可以不管這一項',
  'uninstall.aliasLeft': 'git 沒有改掉這個設定。請在專案資料夾的終端機執行 {command}',
  'uninstall.aliasNotBack': 'git 沒有把 alias.pm 改回 init 之前的值。{how}',
  'uninstall.marksBroken': '{file} 裡找不到 init 那一段完整的開頭和結尾，不知道要刪到哪裡，所以沒有動這個檔案。請打開它，自己刪掉那一段和 {start}、{end} 這兩個標記',
  'uninstall.backupGone': '{file} 在 init 之前就有內容，但那份備份 {backup} 不見了，沒辦法放回去，只拿掉了 init 寫的。',
  'uninstall.leftChanged': '{file} 在 init 之後被改過，分不出哪些是你寫的，所以整份留著，裡面還有 init 寫的部分。不需要這個檔案的話，可以自己刪除。',
  'uninstall.heldBefore': 'init 之前的內容在 {backup}。',
  'uninstall.asideGone': 'init 把原本的 pre-push hook 改名為 {aside}，但這個檔案已經不見了，所以沒辦法放回去。',
  'uninstall.asideLeft': '{aside} 留在原處，內容沒有改動。push 前的檢查拿掉之後，push 時不會再執行它。如果它原本是你的 pre-push hook，請把它改名成 {file}。',
  'uninstall.asideStays': '原本的 pre-push hook 還在 {aside}，沒有改回原名，因為 {file} 現在是另一個 hook。要用哪一個，請自己決定後改名。',
  'uninstall.putBackChanged': '{file} 已放回上次執行 init 之前的內容。那份內容裡已經有 project-pm 的文字，可能是你改過，也可能是舊版寫的，分不出來，所以整份留著；不需要的話，可以自己刪除這個檔案。',
  'uninstall.addedKept': '{file} 裡有你加的內容，所以沒有刪掉這個檔案，只拿掉 init 寫的部分。不需要它的話，可以自己刪除。',
  'uninstall.partLeft': '裡面 init 寫的部分被改過，分不出哪些是你寫的，所以沒有動這個檔案。請打開它，刪掉 init 寫的文字和 {start}、{end} 這兩個標記，留下你自己的；全部都不需要的話，刪除整個檔案就好',
  'uninstall.ciNeeded': '你在這個檔案加了內容，那些內容要靠 init 寫的部分才能執行，所以整份留著，照常可以用。要移除的話，請先把你加的部分搬到另一個 workflow 檔，再刪除這個檔案',
  'uninstall.hookShared': 'push 前的檢查留在 {file}：其他專案（{projects}）也用這個 git hooks 資料夾。它不再檢查這個專案的 push。最後一個用它的專案移除設定時，才會拿掉。',
  'uninstall.hookSharedOlder': 'push 前的檢查留在 {file}：其他專案（{projects}）也用這個 git hooks 資料夾。它執行的 Project PM 比 1.9.1 舊，或看不出是哪一版，所以這個專案的 push 可能還是會被它擋下，要到那些專案之一更新之後才不會。最後一個用它的專案移除設定時，才會拿掉。',
  'uninstall.hookKept': '{file} 裡有你後來加的內容，所以沒有刪掉這個檔案，只拿掉 init 寫的檢查。不需要它的話，可以自己刪除。',
  'uninstall.hookChanged': '檢查那一行被改過，認不出來，所以沒有動這個檔案。請打開它，刪掉執行 check pre-push 的那一行；不刪的話，程式移除之後 git push 會失敗',
  'uninstall.deleteLater': '這次移除是由程式檔 {file} 自己執行的，Windows 不讓程式刪除自己，所以先改了名字，之後不會再啟動它，移除結束後會在背景自動刪除。如果還有開著的 Claude Session 也在用它，它可能會留下來；把 Claude 全部關掉之後，就可以刪除這個資料夾：{folder}',
  'uninstall.deleteByHand': '這次移除是由程式檔 {file} 自己執行的，Windows 不讓程式刪除自己，所以先改了名字，之後不會再啟動它。這台電腦現在沒辦法在背景自動刪除它，請在移除結束後自己刪除這個資料夾：{folder}。如果刪不掉，先把 Claude 全部關掉再刪。',
  'uninstall.programInUse': '程式檔 {file} 還在使用中（多半是還開著的 Claude Session），Windows 現在不讓它刪除，所以先改了名字留著，之後不會再啟動它。把 Claude 全部關掉之後，就可以刪除這個資料夾：{folder}',
  'uninstall.deleteFailed': 'Project PM 解除安裝後，試了一分鐘還是沒能刪除這個檔案，因為它還在被使用：\r\n\r\n{file}\r\n\r\n請關掉正在使用它的程式（例如還開著的 AI 工具），再手動刪除這個檔案。\r\n',
  'ci.name': 'Project PM 品質檢查',
  'ci.summaryTitle': '## Project PM 品質檢查',
  'ci.summaryHead': '| 項目 | 結果 | 發生什麼事 | 為什麼重要 | 怎麼修 |',
  'ci.pass': '✅ 通過',
  'ci.fail': '❌ 沒通過',
  'ci.skip': '⏭️ 略過',
  'ci.tests.step': '自動測試',
  'ci.tests.passed': '自動測試都通過了。',
  'ci.tests.failed': '自動測試有沒通過的。',
  'ci.tests.none': '這個專案還沒有自動測試。',
  'ci.tests.why': '自動測試在每次改動後確認原本能用的功能沒有壞掉。',
  'ci.tests.fix': '打開這一步的紀錄，把錯誤訊息貼給 AI，請它修好並補上測試。',
  'ci.tests.fixNone': '請 AI 為主要功能加上自動測試。',
  'ci.secrets.step': '密碼和金鑰掃描',
  'ci.secrets.passed': '沒有找到像是密碼或金鑰的東西。',
  'ci.secrets.failed': '找到像是密碼或金鑰的東西，位置標在這次執行的錯誤裡。',
  'ci.secrets.hit': '這一行有像是密碼或金鑰的東西。',
  'ci.secrets.why': '金鑰外流後，別人可以用你的帳號、花你的錢。',
  'ci.secrets.fix': '請到該服務把這把金鑰作廢、換新的，並改成從環境變數讀取；只刪掉這一行不夠，舊的還在 git 歷史裡。',
  'ci.terms.step': '不能公開的詞',
  'ci.terms.passed': '沒有找到不能公開的詞。',
  'ci.terms.failed': '有 %s 行出現你列為不能公開的詞（詞本身不顯示）。',
  'ci.terms.hit': '這一行有你列為不能公開的詞（詞本身不顯示）。請把它換成假資料。',
  'ci.terms.none': '沒有設定不能公開的詞（repo 的 Settings → Secrets and variables → Actions 新增 BLOCKED_TERMS，一行一個詞）。',
  'ci.terms.why': '真實的姓名、地址、帳號一旦公開就收不回來。',
  'ci.terms.fix': '把那幾行的真實資料換成假資料（例如 Acme）。',
  'ci.deps.step': '套件安全檢查',
  'ci.deps.passed': '沒有找到高風險的已知漏洞。',
  'ci.deps.failed': '有用到的套件帶有高風險的已知漏洞。',
  'ci.deps.hit': '套件 %s %s 有已知的高風險安全漏洞（%s）。請 AI 把它升到修好的版本並跑測試。',
  'ci.deps.low': '另有 %s 個中低風險的漏洞，不擋，列出供參考：%s',
  'ci.deps.none': '沒有找到套件清單（lockfile），這一步略過。',
  'ci.deps.why': '有漏洞的套件可能讓別人入侵你的程式或偷走資料。',
  'ci.deps.fix': '請 AI 執行套件升級（例如 npm audit fix、更新 requirements.txt），再跑一次測試。',
} as const

type CoreKey = keyof typeof zhTW

const en: Record<CoreKey, string> = {
  'error.notGit': 'This folder ({path}) is not in a git repository, so it has no ledger. Use Project PM in the project\'s git folder, or run git init first.',
  'error.noGit': 'No working git was found on this computer, and Project PM needs it. Get it from https://git-scm.com and install it (if your Mac shows a window that offers to, just press Install), then open a new terminal window and run this again.',
  'error.remotePath': 'This path ({path}) is not a plain path on this computer\'s own disks (it may be a network location, a device path, a drive-relative path, a stream, a reserved name, or a link to one of these). Project PM does not open such a path: opening a network location makes Windows connect to that host and send the user\'s sign-in credentials. Use the project\'s folder on this computer (a full path starting with a drive letter, such as C:\\…).',
  'error.cannotWrite': 'Project PM could not write its data file ({reason}); nothing from this call was saved.',
  'error.corrupt': 'Project PM cannot read its data file {file} ({reason}). The file was left as it is; back it up, then fix or delete it.',
  'error.unknownTool': 'There is no tool named {name}.',
  'report.noPmYet': 'Recorded: {status}. This project has no PM yet; the PM will see this report on the board once there is one.',
  'report.recorded': 'Reported to the PM: {status}.',
  'report.recordedDetail': 'Reported to the PM: {status}. The full account is saved at {path}; a message to the PM only needs that path.',
  'ledger.keptChanging': '{code} kept changing while its owner was being checked, so nothing was updated. Look at it as it is now and try again.',
  'report.itemMissing': '(There is no work item with id {id}; the commit was not recorded on one.)',
  'pm.claimed': 'This session ({actor}) is now the PM of "{project}".',
  'pm.tookOver': 'This session ({actor}) took over as the PM of "{project}" (from {before}).',
  'pm.inTerminal': "You are in a terminal: there is no automatic compaction by the mod, and no start_session tool. Where the rules have you start a new session, ask the user to open one, and give them the first message to paste into it.",
  'pm.notPm': 'This session ({actor}) is not the PM of "{project}" (the PM is {pm}).',
  'pm.released': 'This session is no longer the PM of "{project}"; the work items stay for the next PM.',
  'pm.status': 'Project "{project}" ({path})\nPM: {pm}\nWork items: {open} open of {total}\nBoard: {url}',
  'pm.nobody': '(nobody)',
  'pm.noBoardUrl': 'the web board is not running (run git pm open in the project folder)',
  'pm.noBoardUrlOwn': 'the web board is not running (run {command} in the project folder; this project\'s git alias pm is the person\'s own, and does not open the board)',
  'pm.badAction': 'action must be claim, release or status.',
  'pm.handoverNotPm': 'Cannot take over: {from} is not the PM of "{project}" now.',
  'pm.handoverNotStarted': 'Cannot take over: {from} did not start this session ({actor}) to hand the PM over.',
  'pm.handoverUnreadable': 'Cannot take over: whether {from} started this session ({actor}) to hand the PM over cannot be told, because its record cannot be read. {why} Once that is settled, try again; or ask the user whether this session should become the PM without waiting (claim without handover_from).',
  'tool.pm.handoverFrom': 'Optional with claim: the old PM\'s session id, when the PM hands itself over. Only the session the old PM started can take over with it.',
  'board.noSessionsRead': '(The session records could not be read: {error}; the ledger is listed as usual.)',
  'board.ciChecking': '(Still asking GitHub about CI; look at the board again shortly.)',
  'board.serverNotClosed': '[web board key not closed] Windows did not let Project PM make {file} readable by you alone. It holds the key to the web board: whoever has it can open the board and change the work list. If nobody else has an account on this computer, there is nothing to do. If someone does, right-click the file, choose Properties, then Security, and check that only you and the administrators can read it. The key stops working when the board\'s server stops.',
  'board.coreOutdated': '[old core] Project PM was updated to v{configured}, but this chat was opened before that and still uses v{running}. No hurry, the old one goes on working. Once the work under way is finished, change over: quit Claude completely (closing the window is not enough: on Windows quit from the Claude icon in the system tray, at the bottom right; on a Mac quit from the menu), open it again and click back into the same chat. Everything in it is still there.',
  'board.installLogUnread': "[init's record cannot be read] The record of what init changed, {file}, cannot be read ({reason}), so the board cannot tell now whether the push check is in place, whether a push went past it, or whether this core is an old one. {next}",
  'board.pushProblemsUnread': '[push warnings cannot be read] {file} cannot be read ({reason}). It lists the latest pushes that were not checked, so the board may be missing some of these warnings. {next}',
  'board.alertsUnread': '[guidelines warnings cannot be read] {file} cannot be read ({reason}). It lists the latest changes to the guidelines file you had not agreed to, so the board may be missing some of these warnings. {next}',
  'board.unreadShut': 'Look at the board again in a moment. If it keeps happening, check whether another program (a backup or an antivirus, say) is using the file, and whether your account may read it.',
  'board.unreadLogDamaged': 'If you have a backup, put it back in its place; if not, rename the file to keep it (add .old to its name, say) and run init again.',
  'board.unreadListDamaged': 'Rename the file to keep it (add .old to its name, say): a new list starts.',
  'board.dataDamaged': MESSAGES.en['data.damaged'],
  'board.dataDamagedInPlace': MESSAGES.en['data.damagedInPlace'],
  'board.dataDamagedKept': MESSAGES.en['data.damagedKept'],
  'board.noPush': '[pushed without the check] {n} commit(s) on the remote {branch} have no QA record (the latest is {sha}). Send them to QA, have the PM record a skip, or give a reason with git pm skip in your own terminal.',
  'board.pushCheckMissing': MESSAGES.en['board.pushCheckMissing'],
  'board.pushCheckUnsure': MESSAGES.en['board.pushCheckUnsure'],
  'tool.pm.description': 'Become or stop being this project\'s PM, or see who the PM is and the web board\'s address. claim also returns the PM\'s instructions.',
  'tool.pm.action': 'claim: become the PM; release: step down; status: the current PM, the work item count and the board\'s address.',
  'tool.project': 'The project folder (optional). Without it, the folder this connection works in.',
  'tool.ledger.qaSha': 'The commit this verdict checked (optional). Without it, the project\'s HEAD.',
  'tool.ledger.commit': 'Record this commit on the work item (on update, optional); the pre-push check finds the item by it.',
  'tool.report.actor': 'This session\'s id (optional). Give it when a hook gave you a session id, so the board can match the two.',
  'tool.report.item': 'The work item this report is about (optional). With a commit, the commit is recorded on that item.',
  'tool.report.title': 'This session\'s name on the board (optional).',
  'hook.pmRules': 'You are the PM of the "{project}" project. When you cannot see the PM\'s rules (after the conversation was compacted, say), read them again with {tool} (action: "claim").',
  'hook.actorHint': 'When you call report, set actor to {actor}.',
  'error.recordShut': "This session's record, {file}, cannot be opened right now ({reason}), and was left as it is. Check whether another program (a backup or an antivirus, say) is using it, and whether your account may read it.",
  'error.recordUnwritten': "This session's record, {file}, cannot be written right now ({reason}); nothing it held was lost. Check whether another program (a backup or an antivirus, say) is using it, whether your account may write it, and whether the disk has room.",
  'error.recordStuck': "This session's record, {file}, is damaged and cannot be put aside under another name right now ({reason}); it was left as it is. Check whether another program (a backup or an antivirus, say) is using it, and whether your account may rename it.",
  'owner.roundShut': 'whether the owning session "{title}" has finished cannot be told: the desktop app\'s session list as the PM keeps it, {file}, cannot be opened right now ({reason}), and there is no record of that session\'s own here. Try again in a moment. If it keeps happening, check whether another program (a backup or an antivirus, say) is using it, and whether your account may read it.',
  'owner.roundDamaged': 'whether the owning session "{title}" has finished cannot be told: the desktop app\'s session list as the PM keeps it is damaged ({file}), and there is no record of that session\'s own here. Open the PM\'s session in the desktop app: it writes a new list by itself within a few minutes. Then try again.',
  'report.notKept': 'This report was not kept. {why} Once that is settled, report again.',
  'hook.recordShut': "{why}\nUntil that is settled, this session's progress and reports are not recorded, and neither is an agreement the user gives meanwhile to change the development guidelines, which therefore does not unlock that file. Everything else goes on. Tell the user this in your reply, with what they can do; do not change, rename or delete the file yourself unless the user asks.",
  'hook.projectUnreadable': '{why}\nUntil it is fixed, the development guidelines file stays locked. Tell the user this in your reply, with what they can do, and let them decide; do not change, rename or delete the data file yourself unless the user asks.',
  'cli.usage': `Usage: project-pm <command>

  mcp                         MCP server (stdio): every AI tool's MCP settings run this
  serve                       The web board and Streamable HTTP MCP (127.0.0.1 only)
  open                        Start serve when needed and open the board in the browser
  board [--all] [--done] [--json] Print the text board in the terminal (--json: the same as JSON)
  init [--yes] [--ci]         Set up Claude Code (by default only lists what would change)
  uninstall [--yes] [--hooks] Undo every file init changed
  update                      Called by the desktop app's automatic update: brings a project already set up to this version, unless you have to be asked
  hook claude-code <event>    Called by Claude Code's hooks
  check pre-push              Called by git's pre-push hook
  skip "<reason>"             Skip QA for this push on purpose (in your own terminal); the reason shows on the board
  --version                   The version`,
  'cli.unknown': 'Unknown command: {command}',
  'cli.skipInSession': 'git pm skip does not run in a Claude Code session, and nothing was recorded. It records the person\'s own decision: ask them to run it in their own terminal (not one Claude Code started), or ask the PM to record the skip in the ledger (qa: "skip", the reason in qa_note).',
  'cli.skipInSessionNoPm': 'git pm skip does not run in a Claude Code session, and nothing was recorded. It records the person\'s own decision: ask them to run it in their own terminal (not one Claude Code started). This project has no PM, so if they tell you to, this session can also record the skip in the ledger (qa: "skip", the reason they give in qa_note).',
  'cli.skipNeedsReason': 'Give a reason, for example: git pm skip "docs only"',
  'click.ask': '\nPress Enter to set up, or close this window to cancel',
  'click.close': '\nPress Enter to close',
  'click.setUp': 'Project PM is already set up. Opening the board…',
  'click.notGit': 'To set up Project PM, press Set up on the board in the Claude Code desktop app. Without the desktop app, put this program in your project\'s folder (its git repo) and double-click it there.',
  'click.copied': 'The program is now copied to {folder}, so you can delete this downloaded file (don\'t commit it to your project).',
  'click.failed': 'Something went wrong, so this did not finish: {reason}',
  'push.blocked': `✋ This push is on hold (Project PM)

Changes nobody has checked yet:
{lines}

Why: uploading work nobody checked can put broken code in front of the people who use it.

What you can do:
  1. Ask the AI to check it: {ask}, then push again once it passes.
  2. This change needs no check (say, only the docs changed). In your own terminal, run:
       git pm skip "docs only"
     then push again. The reason shows on the board.
     A Claude Code session cannot run it: ask the person to, or ask the PM to record the skip.`,
  'push.askItem': 'tell the PM "QA {code}"',
  'push.askNone': 'tell the PM "put the latest changes on the work list and QA them"',
  'push.lineItem': '  • {code} "{text}": {n} commit(s), the latest is {sha}',
  'push.lineNone': '  • No work item: {n} commit(s), the latest is {sha}',
  'push.unregistered': 'Unregistered push: {branch} ({sha})',
  'push.checkFailed': 'Project PM could not check this push ({reason}), so it goes through. The board will name any commit nobody checked.',
  'push.gitFailed': 'git could not list the commits {ref} would push',
  'push.noProject': 'Project PM could not tell which project this is (git did not answer, or not in time), so this push went through unchecked, and the board will not show it. Make sure what was pushed got checked.',
  'push.notChecked': 'Project PM could not fully check this push ({reason}), so it goes through.',
  'push.listed': ' The board lists it under Needs attention: make sure what was pushed got checked.',
  'push.unlisted': ' It cannot be added to the board\'s list right now, so the board will not show it: make sure what was pushed got checked.',
  'board.pushNotChecked': '[push not checked] Project PM could not check the push of {when} ({reason}); the changes went up as they were. Make sure they got checked.',
  'board.guidelinesAlert': '[guidelines file changed, not agreed] At {when} the development guidelines file {file} {what}, but you had not agreed to a guidelines change this turn. Session {by} noticed it; this session, another session or you yourself may have changed it. Project PM only warns: it did not touch the file. {fix}',
  'guidelines.alert': 'The development guidelines file ({file}) {what}, but the user had not agreed to a guidelines change this turn. You, another session or the user may have changed it. Project PM does not put it back; it is listed under Needs attention on the board. Tell the user in your reply and let them decide whether to restore it; do not change the guidelines file again, and do not restore it yourself unless the user asks. {fix}',
  'guidelines.alertUnlisted': 'The development guidelines file ({file}) {what}, but the user had not agreed to a guidelines change this turn. You, another session or the user may have changed it. Project PM does not put it back. Tell the user in your reply and let them decide whether to restore it; do not change the guidelines file again, and do not restore it yourself unless the user asks. {fix}',
  'guidelines.unlisted': ' However, this warning cannot be added to the board\'s list right now, so the board does not show it yet: be sure to tell the user in your reply.',
  'board.guidelinesUnlisted': ' This warning cannot be added to the board\'s list right now, so the board does not show it, and you are told here instead. Check whether the disk is full, and whether your account may write to the ~/.project-pm folder.',
  'board.guidelinesSettingAlert': '[guidelines setting changed, not agreed] At {when} the development guidelines setting went from "{was}" to "{now}", but you had not agreed to a guidelines change this turn. Session {by} noticed it; this session, another session or you yourself may have changed it (git rm or git mv of the file, an edit of .project-pm.json or ~/.project-pm/config.json). Project PM only warns: it changed nothing. {fix}',
  'guidelines.settingAlert': 'The development guidelines setting went from "{was}" to "{now}", but the user had not agreed to a guidelines change this turn. You, another session or the user may have changed it (git rm or git mv of the file, an edit of .project-pm.json). Project PM does not change it back; it is listed under Needs attention on the board. Tell the user in your reply and let them decide whether to change it back; do not change it yourself unless the user asks. {fix}',
  'guidelines.settingAlertUnlisted': 'The development guidelines setting went from "{was}" to "{now}", but the user had not agreed to a guidelines change this turn. You, another session or the user may have changed it (git rm or git mv of the file, an edit of .project-pm.json). Project PM does not change it back. Tell the user in your reply and let them decide whether to change it back; do not change it yourself unless the user asks. {fix}',
  'guidelines.setting.project': 'the file {file} named in the project\'s .project-pm.json',
  'guidelines.setting.user': 'your own file {file} named in ~/.project-pm/config.json',
  'guidelines.setting.none': 'no guidelines set',
  'guidelines.setting.unreadable': 'a setting that cannot be read ({reason})',
  'guidelines.reason.git': 'git did not answer whether the guidelines file is in git',
  'guidelines.reason.corrupt': 'a settings file cannot be read, or is not valid JSON',
  'guidelines.reason.notPlain': '.project-pm.json is not a plain path on this computer\'s own disks',
  'guidelines.fix.setting': 'To change it back, run git status in {repo} to see whether the guidelines file or .project-pm.json was removed, renamed or changed, and check ~/.project-pm/config.json.',
  'guidelines.what.changed': 'was changed',
  'guidelines.what.emptied': 'was emptied',
  'guidelines.what.deleted': 'was deleted',
  'guidelines.what.linked': 'was made a link, or its link now leads elsewhere',
  'guidelines.what.unplain': 'now is, or leads through a link to, a network path, which Project PM does not read',
  'guidelines.what.unreadable': 'can no longer be read',
  'guidelines.fix.copy': 'A read-only copy of what it held when you last spoke (or later agreed to a change) is at {copy}. To restore it, ask the AI to copy its contents back into {file}, or open it in an editor and paste its contents back.',
  'guidelines.fix.copyLater': 'This file was only watched from partway through this turn (the guidelines were set to it, or Project PM only then started looking); a read-only copy of what it held then is at {copy}, but that is not necessarily something you agreed to. To restore it, ask the AI to copy its contents back into {file}, or open it in an editor and paste its contents back.',
  'guidelines.fix.noCopy': 'There is no copy to restore this file from: when you last spoke (or when it started being watched) it was missing, unreadable, too large, or led out of the project. Look for its old text in your own backups.',
  'guidelines.fix.history': ' To see its history in git, run git log -p -- "{rel}" in {repo}.',
  'guidelines.fix.historyPlain': ' To see its history in git, look at this file with git log -p (its name has special characters, so no command to run is given here).',
  'guidelines.fix.settingCopy': ' A read-only copy of what the old guidelines file {file} held when you last spoke (or later agreed to a change) is at {copy}.',
  'guidelines.fix.settingCopyLater': ' The old guidelines file {file} was only watched from partway through this turn; a read-only copy of what it held then is at {copy}, but that is not necessarily something you agreed to.',
  'skip.recorded': 'Recorded: {code} skips QA at {sha}, because "{reason}". You can push now; the board shows the skip.',
  'skip.recordedNew': 'Recorded: added {code} (an unregistered push), skipping QA at {sha}, because "{reason}". You can push now; the board shows the skip.',
  'claude.section': `## Project PM

Project PM keeps this project's work list and its QA. Every Claude session working in this project:

- Reports when it finishes, pauses, gets stuck or needs the person to decide, with project-pm's \`report\` tool (\`{tool}\`) and a one-line summary. Without the tool, ends its summary with a line "Delivery: done / in progress / stuck".
- Gets changes checked before they are pushed. Before a push, every commit needs a QA record or the push is stopped: ask the PM for QA, then push again once it passes. Only the PM records the result.
- When a change needs no check (say, only the docs changed), asks the person to run \`git pm skip "<reason>"\` in their own terminal (a session that runs it is refused), or asks the PM to record the skip; the reason shows on the board. Never goes around the check with \`git push --no-verify\`.
- More in the \`project-pm\` skill.`,
  'skill.description': 'How to work in a project with Project PM: report where the work stands, get changes checked before a push, and skip the check on purpose when it is not needed.',
  'skill.body': `# Project PM

## Reporting
- When you finish, pause, get stuck, wait for the person, for CI or for a release, call project-pm's \`report\` tool (\`{tool}\`): status says which, summary says it in one plain sentence.
- Give the commit when there is one, and the item when you know the work item, so the pre-push check finds it.
- Without the tool, end your summary with a line "Delivery: done / in progress / stuck".

## QA
- Work is checked before it closes, by a session or agent that is not its owner.
- Only the PM records the verdict, with \`ledger\` update (qa, qa_by, qa_note). Any other session is refused: tell the PM the result, and it records it. While the project has no PM, any session may.
- The verdict records the commit it checked. Change the code after it, and it needs checking again.

## Pushing
- Before a push, git's pre-push hook checks that every commit going out has a QA record; it stops the push otherwise and names the work items.
- When a change needs no check, ask the person to run \`git pm skip "<reason>"\` in their own terminal, or ask the PM to record the skip, then push again. The reason shows on the board. Run in a session, the command is refused.
- Never use \`git push --no-verify\`. It skips the check, and the board names the push as "pushed without the check" anyway.`,
  'init.heading': 'Project PM setup for "{project}" ({path})\n\nWhat would change:',
  'init.copy': '• Copy the program to {file} (every setting points at it, which pins this version)',
  'init.mcp': '• Add the MCP server to Claude Code: {command}',
  'init.text': '• Add this section to {file}:\n{lines}',
  'init.whole': '• Create {file}',
  'init.retire': '• {file}: take out the project-pm section v1.0 wrote (from v1.1 on, the section is in CLAUDE.md)',
  'init.hooks': '• {file}: on {events}, run {command}',
  'init.prepush': '• git\'s pre-push hook: {file} (a hook already there becomes pre-push.local, and both run)',
  'init.prepushInTree': '\n    This project sets git\'s core.hooksPath, so it goes into {folder}, not .git/hooks. That folder is in the project\'s working tree: git status lists the file, and a commit may take it along.',
  'init.prepushOutside': '\n    git\'s core.hooksPath is set, so it goes into {folder}, not .git/hooks. That folder is outside the project, and other projects may use it too.',
  'init.link': '\n    {file} is a link: the file it leads to is the one changed, {target}. The link itself stays as it is.',
  'init.linkOutside': '\n    {file} is a link: the file it leads to is the one changed, {target}. That file is outside this project, and may be used elsewhere too. The link itself stays as it is.',
  'link.broken': '{file} is a link, but what it leads to, {target}, is not there or is not a file',
  'link.unread': '{file} is a link, but what it leads to, {target}, cannot be looked at ({reason}), so there is no telling whether that file is there or what is in it. It stops here, and neither the link nor the file was changed. Check whether your account may open the folder it is in, and whether the disk it is on is connected, then try again.',
  'init.brokenLink': '{reason}. Nothing was changed. Fix the link or delete it, then run init again.',
  'init.alias': '• This project\'s git alias pm: {value} (so git pm skip works in any terminal of your own)',
  'init.noClaude': 'The claude command was not found on this computer, so Project PM\'s tools were not added to Claude Code; the rest of the setup is not affected. If you only use the Claude Code desktop app, with the Project PM plugin in it, there is nothing to do: the plugin has its own board, work list and QA, and the check before a push reads the same data. To see the web board, run git pm open in a terminal, in your project\'s folder. To use Claude Code in a terminal, install it first, then run init again.',
  'init.modInstalled': 'A Project PM desktop mod older than 1.1 is installed here and serves the same tools and hooks itself; to avoid running both, init adds neither the MCP server nor Claude Code\'s hooks. Update the mod to 1.1 or later and run init again, and the desktop app and the CLI share one ledger and one QA gate.',
  'init.modOnCore': 'Project PM\'s desktop mod (1.1 or later) is installed here: it uses the core\'s tools added here, so the desktop app and the CLI share one ledger and one QA gate. The mod keeps the desktop sessions\' records, and Claude Code\'s hooks do not record them twice.',
  'init.mcpTaken': 'Claude Code already has a project-pm MCP server that init did not add, and init leaves it alone. To switch to this version, run claude mcp remove --scope user project-pm, then init again.',
  'init.skillTaken': '{file} holds something else; init leaves it alone.',
  'init.hookTaken': 'Both {file} and {aside} hold something already. init moves the hook that is there to pre-push.local, but that name is taken and moving it would write over that file, so neither was touched, and the check before a push was not put in. To have it, put what is in the two files together in one, keep only pre-push, and run init again.',
  'init.hookRunsLocal': '{file} runs pre-push.local itself, and under that name it would call itself over and over, so it was not touched, and the check before a push was not put in. To have it, take out the lines that run pre-push.local, and run init again.',
  'init.rolledBackPartly': 'Not every change of this run was put back. These were not; do what is said after each:\n{left}',
  'init.notPutBack': '• {what}: {reason}. {how}',
  'init.asideStuck': 'The pre-push hook you had is now at {aside}. It could not be given its name back ({reason}), so a push does not run it. Rename it to {file}.',
  'init.otherHook': 'another hook is there now',
  'init.hookAppeared': '{file} appeared while init was at work, so it was not touched, and the check before a push was not put in. Run init again: that hook is kept, and both run.',
  'init.howCopy': 'What it held before is in {copy}: put that in the place of {file}.',
  'init.howNoCopy': 'A copy of what it held before could not be saved either.',
  'init.howMadeNow': 'This run made the file, so you can delete {file} yourself.',
  'init.howRun': 'Run {command} in a terminal.',
  'init.gitRefused': 'git config did not work',
  'init.mcpNotBack': 'Claude Code did not keep it as it was',
  'init.howMcp': 'What it held before is in {copy}: put that at project-pm under mcpServers in {file}.',
  'init.howMcpUnset': 'There is no telling what it held before, and the older version\'s setting was not put back either. Have it start {command}. If you had changed it, change it again.',
  'init.howMcpUnread': 'There is no telling what it held before; it starts {command} now. If you had changed it, change it again.',
  'init.howMcpSaid': ' What Claude Code said of it before is in {copy}.',
  'init.howAlias': 'What it was before is in {copy}: set it back with git config --local alias.pm, in a terminal in the project folder.',
  'init.partChanged': 'The part of project-pm in {file} is not what init has on record: you may have changed it, or another version may have written it. There is no telling which part is yours, so the file was not touched. To have the new version: copy what you wrote somewhere else, delete the file, run init again, then add what you wrote after the line {end}.',
  'init.skillRewritten': '{file} had the marks of project-pm in it but init has no record of it, so there was no telling whether any of it is yours, and all of it was written anew. What it held is in {backup}; if some of that is yours, copy it back, after the line {end}.',
  'init.hookChanged': '{file} is the hook init wrote, but the line that runs the check was changed and init cannot tell it any more, so the file was not touched. To update it, have it run this line: {line}',
  'init.gitignoreHint': 'This project has a .project-pm/ folder that .gitignore does not leave out, so a commit may upload it. Project PM keeps nothing there; if it holds work notes or real data, add a line .project-pm/ to .gitignore (init does not change it for you).',
  'init.aliasTaken': 'This project already has another git alias named pm; init leaves it alone. To see what it is, run git config --local --get alias.pm in a terminal in the project folder. To skip QA, type this in your own terminal instead: {command}',
  'init.ciTaken': '{file} holds something else; init leaves it alone.',
  'init.asks': '\nYou changed these since, and init writes its own over them (what was changed is named, not what it holds):',
  'init.dryRun': '\nNothing was changed; this is only the list. When it looks right, run: project-pm init --yes',
  'init.done': '\nDone: {n} change(s). Each is recorded in install-log.json; project-pm uninstall --yes undoes them all.',
  'init.partly': '\n{n} change(s) made, but these did not work:\n{failed}',
  'init.mcpFailed': 'claude mcp add did not work',
  'init.mcpNotListed': 'claude mcp list does not show project-pm, so the MCP setting was taken back out.',
  'init.npxCache': 'Nothing was changed. This program was run by npx, from npx\'s own cache folder, which can be cleared at any time, so no setting can point at it. Project PM is not on npm yet either: a package of that name there is not ours. Download the program for your system from https://github.com/AudiChang-hub/claude-project-pm/releases and run init with it.',
  'init.programInUse': '{file} is in use and could not be replaced ({reason}); the program there was left as it is. Close whatever is using it (other Claude Code sessions still open, say), then run this again.',
  'init.programGone': 'Nothing was changed. Project PM\'s program file is gone: {file}. Most likely another project had its setup removed at the same moment, and the program went with it. Set up again: press Try again on the board in the desktop app; in a terminal, download the program again and run init --yes with it.',
  'init.rolledBack': 'Every change of this run was put back as it was before, so the setup you had still works.',
  'init.fillClosedAt': '• Record when work was closed: {items} closed work item(s) in this project get their last update as the time they closed, once; backed up to {backups} first. Other projects get theirs when init runs there (their Update)',
  'init.filledClosedAt': 'Recorded when {items} work item(s) in this project were closed.',
  'init.fillFailed': 'When work was closed was not recorded ({reason}); the work items are as they were.',
  'install.logUnread': 'The record of what init changed, {file}, cannot be read ({reason}). Without it there is no telling what was changed or how to undo it, so it stops here, and the file was left as it is. Try again in a moment, and check whether another program (a backup or an antivirus, say) is using it. If it is damaged, put a backup back in its place; with none, rename it to keep it (add .old to its name, say) and run init again: a new record starts, and what was changed before has to be looked up in the old file.',
  'install.logDamaged': 'the file is damaged, usually by a power cut or a crash while it was being written',
  'install.mcpSlow': 'Claude Code did not answer within {seconds} seconds',
  'install.mcpUnseen': 'Claude Code says it has the MCP server project-pm, but it is not in {file}',
  'install.busy': 'Another window is setting up, updating or removing Project PM right now, so nothing was touched. Wait for it to finish, then try again.',
  // ── update (T-125) ──
  'update.unsure': 'A session\'s record cannot be read ({reason}), so there is no telling whether anyone is at work',
  'update.atWork': '"{title}" is still at work, or has only just finished',
  'update.unsureHow': 'What to do: if that session is still in use, it usually begins the record anew when it next works; if it is not, move the file to another folder. Once that is done it is tried again within about an hour, or press Update now.',
  'update.checkLine': 'the line that runs the check',
  'update.ask': '{what} ({why})',
  'update.askNew': 'not agreed to for this project yet',
  'update.askGone': 'it was set up before and is no longer there; someone may have taken it out',
  'update.askEdited': 'it was edited since, and going on would write over that',
  'update.askChanged': 'it was changed since, and going on would write over this: {what}',
  'update.askUnread': 'there is no telling whether it was changed since: {reason}',
  'update.askLink': 'this file is a link now, so a file outside the project would change',
  'update.askEvents': 'these events have no Project PM hook now: {events}',
  'update.askLeft': 'this update cannot change it, so it would keep the older version',
  'update.keptFirst': 'Your changes are not kept. What is there now is first copied to {backups} (the names end in {what}); what cannot be copied is not replaced. Copy back from there what you need.',
  'install.fileUnread': '{file} is there but cannot be read ({reason}). Writing it now could lose what is in it, so it stops here, and the file was left as it is. Check whether another program (an editor, a backup or an antivirus, say) is using it, and whether your account may read it, then try again.',
  'init.mcpNotOut': 'claude mcp list does not show project-pm, and the MCP setting could not be taken back out: {reason}.',
  'install.notUtf8': '{file} is not saved as UTF-8 (it may be Big5 or UTF-16), and writing it would garble the text in it, so it stops here, and the file was left as it was. Open it in an editor, check that the text looks right, then use "Save as" with the encoding set to UTF-8 (in Notepad it is beside the Save button), and try again.',
  'install.settingsDamaged': '{file} cannot be understood (it is cut off or is not JSON: {reason}). There is no telling what is set in it, and writing it could lose that, so it stops here, and the file was left as it was. Open it and correct it (a missing bracket or a comma too many, most often), or put a backup back in its place, then try again.',
  'uninstall.nothing': 'There is no record of init, so there is nothing to undo.',
  'uninstall.item': '• Undo: {what}',
  'uninstall.dryRun': '\nNothing was changed; this is only the list. When it looks right, run: project-pm uninstall --yes',
  'uninstall.done': '\nDone: {n} change(s) undone.',
  'uninstall.failed': 'Could not undo: {what} ({reason}). It stays in the record; running uninstall --yes again tries it again.',
  'uninstall.failedFile': 'Could not undo: {what} ({reason}). It stays in the record: close whatever is using {file}, then run uninstall --yes again, or delete it by hand.',
  'uninstall.partly': '\n{n} change(s) undone, {left} not: why, and what to do, is below.',
  'uninstall.failedHand': 'Could not undo: {what} ({reason}). Once that is done, run uninstall --yes again to clear it from the record.',
  'uninstall.failedPart': 'Could not undo: {what} ({reason}). It stays in the record: close whatever is using {file}, then run uninstall --yes again; or open the file and delete only the part of project-pm, not the whole file.',
  'uninstall.mcpLeft': 'Claude Code did not take this MCP server out. Run {command} in a terminal; if you no longer use Claude Code, you can leave it',
  'uninstall.aliasLeft': 'git did not change this setting. Run {command} in a terminal, in the project folder',
  'uninstall.aliasNotBack': 'git did not set alias.pm back to what it was before init. {how}',
  'uninstall.marksBroken': 'the start and end of the section init wrote cannot both be found in {file}, so there is no telling how far to delete, and the file was not touched. Open it and delete that section yourself, with the marks {start} and {end}',
  'uninstall.backupGone': '{file} held something before init, but the copy of it, {backup}, is gone, so it could not be put back; only what init wrote was taken out.',
  'uninstall.leftChanged': '{file} was changed after init, and there is no telling which part is yours, so all of it was kept, with what init wrote still in it. Delete the file yourself if you do not need it.',
  'uninstall.heldBefore': 'What it held before init is in {backup}.',
  'uninstall.asideGone': 'init moved the pre-push hook that was there to {aside}, but that file is gone, so it could not be put back.',
  'uninstall.asideLeft': '{aside} was left where it is, unchanged. With the push check taken out, a push does not run it any more. If it was your pre-push hook before, rename it to {file}.',
  'uninstall.asideStays': 'The pre-push hook that was there before is still at {aside}. It was not given its name back, because {file} is another hook now. Rename the one you want to use.',
  'uninstall.putBackChanged': '{file} is back as it was before init last ran. It held text of project-pm by then, which you may have changed or an older version may have written; that cannot be told, so all of it was kept. Delete the file yourself if you do not need it.',
  'uninstall.addedKept': '{file} holds what you added, so the file was not deleted: only what init wrote was taken out. Delete the file yourself if you do not need it.',
  'uninstall.partLeft': 'what init wrote in it was changed, and there is no telling which part is yours, so the file was not touched. Open it and delete the text init wrote, with the marks {start} and {end}, and keep your own; if you need none of it, delete the whole file',
  'uninstall.ciNeeded': 'you added to this file, and what you added only runs together with what init wrote, so all of it was kept and works as before. To remove it, move what you added to another workflow file first, then delete this one',
  'uninstall.hookShared': 'The push check stays in {file}: other projects ({projects}) use this git hooks folder too. It no longer checks this project\'s pushes. It goes when the last of them has its setup removed.',
  'uninstall.hookSharedOlder': 'The push check stays in {file}: other projects ({projects}) use this git hooks folder too. The Project PM it runs is older than 1.9.1, or its version cannot be told, so it may still stop this project\'s pushes until one of those projects is updated. It goes when the last of them has its setup removed.',
  'uninstall.hookKept': '{file} holds lines you added since, so the file was not deleted: only the check init wrote was taken out. Delete the file yourself if you do not need it.',
  'uninstall.hookChanged': 'the line that runs the check was changed and cannot be told any more, so the file was not touched. Open it and delete the line that runs check pre-push: with the program gone, git push would fail there',
  'uninstall.deleteLater': 'The program file {file} did this removal itself, and Windows does not let a program delete itself. So it was renamed, nothing starts it any more, and it is deleted in the background once the removal has ended. If a Claude session that is still open uses it too, it may be left there: once Claude is closed completely, you can delete this folder: {folder}',
  'uninstall.deleteByHand': 'The program file {file} did this removal itself, and Windows does not let a program delete itself. So it was renamed, and nothing starts it any more. This computer could not start its deletion in the background: once the removal has ended, delete this folder yourself: {folder}. If that does not work, close Claude completely first.',
  'uninstall.programInUse': 'The program file {file} is still in use, most likely by a Claude session that is still open, and Windows does not let it be deleted now. So it was renamed and left there, and nothing starts it any more. Once Claude is closed completely, you can delete this folder: {folder}',
  'uninstall.deleteFailed': 'After uninstalling Project PM, this file still could not be deleted after a minute of trying, because something is still using it:\r\n\r\n{file}\r\n\r\nClose whatever is using it (an AI tool still open, say), then delete the file by hand.\r\n',
  'ci.name': 'Project PM QA',
  'ci.summaryTitle': '## Project PM QA',
  'ci.summaryHead': '| Check | Result | What happened | Why it matters | How to fix it |',
  'ci.pass': '✅ Passed',
  'ci.fail': '❌ Failed',
  'ci.skip': '⏭️ Skipped',
  'ci.tests.step': 'Automated tests',
  'ci.tests.passed': 'Every automated test passed.',
  'ci.tests.failed': 'Some automated tests failed.',
  'ci.tests.none': 'This project has no automated tests yet.',
  'ci.tests.why': 'Automated tests check, after every change, that what worked before still works.',
  'ci.tests.fix': 'Open this step\'s log, paste the error to the AI, and ask it to fix the code and add a test.',
  'ci.tests.fixNone': 'Ask the AI to add automated tests for the main features.',
  'ci.secrets.step': 'Passwords and keys',
  'ci.secrets.passed': 'Nothing that looks like a password or a key.',
  'ci.secrets.failed': 'Something that looks like a password or a key was found; the errors of this run say where.',
  'ci.secrets.hit': 'This line holds something that looks like a password or a key.',
  'ci.secrets.why': 'With a leaked key, others can use your account and spend your money.',
  'ci.secrets.fix': 'Revoke the key at its service, make a new one, and read it from an environment variable; deleting the line is not enough, since the old key stays in the git history.',
  'ci.terms.step': 'Words that must stay private',
  'ci.terms.passed': 'None of the private words was found.',
  'ci.terms.failed': '%s line(s) hold a word you listed as private (the word itself is not shown).',
  'ci.terms.hit': 'This line holds a word you listed as private (not shown). Replace it with made-up data.',
  'ci.terms.none': 'No private words are set (add BLOCKED_TERMS under the repository\'s Settings → Secrets and variables → Actions, one word per line).',
  'ci.terms.why': 'Real names, addresses and accounts cannot be taken back once they are public.',
  'ci.terms.fix': 'Replace the real data on those lines with made-up data (Acme, say).',
  'ci.deps.step': 'Package security',
  'ci.deps.passed': 'No known high-risk vulnerability in the packages.',
  'ci.deps.failed': 'A package in use has a known high-risk vulnerability.',
  'ci.deps.hit': 'The package %s %s has a known high-risk vulnerability (%s). Ask the AI to upgrade it to a fixed version and run the tests.',
  'ci.deps.low': '%s more of medium or low risk, not blocking, listed for reference: %s',
  'ci.deps.none': 'No package list (lockfile) was found, so this step was skipped.',
  'ci.deps.why': 'A vulnerable package can let others break into your program or take its data.',
  'ci.deps.fix': 'Ask the AI to upgrade the packages (npm audit fix, or newer versions in requirements.txt), then run the tests again.',
}

const CORE: Record<Lang, Record<CoreKey, string>> = { 'zh-TW': zhTW, en }

/** A core message in the language set for both the core and the mod's shared words. */
export function ct(key: CoreKey, params: Record<string, string | number> = {}): string {
  return CORE[getLang()][key].replace(/\{(\w+)\}/g, (whole, name: string) => (params[name] === undefined ? whole : String(params[name])))
}

/** The language: PROJECT_PM_LANG (en, zh-TW) when it names one, else the system's (any Chinese reads Traditional Chinese). */
export function initLang(env: NodeJS.ProcessEnv = process.env): Lang {
  const lang = resolveLang(env.PROJECT_PM_LANG, systemLocale())
  setLang(lang)

  return lang
}

export { getLang, setLang }
export type { Lang, CoreKey }
export const CORE_MESSAGES = CORE
