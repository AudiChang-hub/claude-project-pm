# Project PM 運作方式

[README](../README.zh-TW.md) · [English](how-it-works.md) | **繁體中文**

README 背後的細節：每個狀態的意思、PM 怎麼判斷工作有沒有交付、指令和工具、開發準則、介面語言，以及 Mod 在你電腦上留下哪些資料。各版本的變更見 [CHANGELOG](../CHANGELOG.md)。

## 功能


**每個專案一個看板。** 面板列出專案裡的 Session，最需要處理的排最前面；每張卡片有狀態符文（形狀、文字、顏色都能分辨狀態，各自有動態）、繞成一圈的步驟環（中間寫「3/7」）、目前進行的步驟，以及最新的收尾摘要或問題。

| 狀態 | 何時出現 |
| --- | --- |
| 待回覆 | Session 這一輪以問題結束，等你決定。 |
| CI 失敗 | 最後回報說 CI 在跑，而 GitHub 上那次執行失敗。 |
| 額度用完・*時間* 後可續 | 最後一輪被用量上限打斷，停在半途。看的是對話紀錄裡那一輪的錯誤，不看模型說的話。額度重置後 PM 會接手。 |
| 未完成 | 已停止，任務清單仍有未完成步驟，而且沒有它在等的作業還在跑。 |
| 待發布 | 還有工作沒交付，判斷時事實優先（見下方〈交付怎麼判斷〉）：git 顯示還沒 commit 或 push、Session 宣告還要部署，或兩者都沒有時，回報明確說工作還沒做、還要做。任務清單全部打勾也不會蓋過它（`wrap_up` 會把每一步都勾掉）。 |
| 等待 CI | 最後回報說 CI 還沒跑完，GitHub 也還沒確認通過。 |
| 執行中 | Session 正在工作。 |
| 背景執行 | 它在背景啟動的指令或 Agent（`run_in_background`，或被移到背景的）還沒回報結束（最多 6 小時）；最後一輪既沒有 `report` 也沒有 `wrap_up` 摘要時，才看回報有沒有說作業在背景繼續跑（45 分鐘內）。這段期間任務清單有未完成步驟，也不會標成「未完成」。 |
| 已結束／長期閒置 | 沒有待辦；超過 3 天沒活動為長期閒置。預設收合。 |

<p align="center">
  <img src="images/how-states-zh-TW.png" alt="桌面版看板面板上的 Session 卡片（示範專案），最需要處理的在最前面：待回覆（附上問題）、CI 失敗、額度用完・3pm 後可續、未完成（附上停在哪一步）、待發布、等待 CI。" width="420">
</p>

上方是 PM 的「核心」，畫成從上方看的星系，每個天體都對應一個真實狀態，靠形狀和動法區分，不必靠顏色：
- 中間的黑洞是 PM：吸積盤亮到哪裡就是完成率，外面的線框球轉得越快，代表正在做的越多；周圍的小行星帶是已結案的工作項目，結案越多點越多。
- 每個 Session 和 PM 的 Agent 各是一個天體。正在做的繞得快：執行中是內圈的主序星（到交接門檻時變成紅巨星，背景執行是帶衛星的紅矮星），執行中的 Agent 是拖著尾巴的彗星。其他的都在外圈慢慢漂：待回覆或 Agent 待決定是光環往外擴的信標星，CI 失敗或 Agent 失敗、失聯是會抖的超新星殘骸，等待 CI 是光束旋轉的脈衝星，待發布或 Agent 待驗收是白矮星，未完成或額度用完是棕矮星。
- 未結案的工作項目是繞著負責 Session 轉的行星：待 QA 時有會閃的環，QA 不通過時裂開並抖動；還沒指派的聚成一團會閃的恆星育成雲，旁邊寫數量。
- 天體太多時，不需要你處理的會收成星團。沒有任何天體時只剩一個在呼吸的奇點；第一個工作項目開立時播一次大爆炸，最後一個結案時播一次大坍縮。
- 桌面面板在星系下方為每個天體列一個按鈕（先列 7 個，按「全部列出」看全部），按下就顯示它的工作內容；網頁看板直接點天體，或 Tab 到它再按 Enter。

下面是完成率與三項指標（執行中、待回覆、尚未完成：未完成、等待 CI、CI 失敗、待發布），可切換「本專案／全部」。

**工作項目清單。** 你交代 PM 的每件事都以 T-01、T-02… 編號登記，並指派負責的 Session。專案進度以工作項目計算，而不是看各 Session 自己的勾選清單。負責的 Session 可以在別的專案資料夾工作（例如修共用函式庫的 Session），看板一樣會顯示它的標題和狀態；只有封存或找不到時才標「負責人失聯」。

**CI 沒跑完就不算完成。** Session 最後一輪的回報如果說 CI 還在跑、或要等 CI 通過才部署，狀態會標成「等待 CI」，不管停了多久都不會變成「已結束」。引號裡的字（例如引用的狀態名稱「等待 CI」）和描述規則、舉例的句子不算。這時 PM 會在該 Session 的資料夾用 `gh` 查實際結果：回報裡提到的 run 和 commit，離回報本身講 CI 的地方越近越先查；commit 必須存在於該 repo 才查（引用自其他專案或範例的 hash 會跳過）；都查不到時，改查資料夾當時的 `HEAD`（只限在回報之前就提交的）。通過就不再標「等待 CI」，失敗則標成「CI 失敗」。查詢結果會快取：通過的不再重查，失敗的 5 分鐘後重查，還在跑或查不到的 1 分鐘後重查。沒裝 `gh` 或不在 GitHub 時，照文字判斷。

**未完成的工作不能結案。** 負責 Session 還在執行中、待回覆、未完成、等待 CI、CI 失敗、待發布或背景執行時，ledger 會拒絕把工作項目標成完成；除非使用者明確確認，並由 PM 在備註寫明。

**結案前要過 QA。** 工作項目可以附上驗收條件和 QA 結果。沒有 QA 通過，或沒有寫明原因的略過，ledger 就不讓它結案；驗收的人不能是負責人自己。程式改動 push 之前，PM 會派一個獨立的 QA Agent，只給它 diff 和驗收條件。「需要處理」會列出待 QA（負責人已交付、還沒有驗收紀錄）和 QA 不通過的工作項目，每個工作項目也會標出 QA 狀態。在 CLI 裡，git 的 pre-push hook 也會擋下沒過 QA 的 commit。

<p align="center">
  <img src="images/how-qa-zh-TW.png" alt="CLI 的網頁看板（示範專案）：「需要處理」列出 T-08 QA 不通過（附驗收者的說明）和 T-12 待 QA；工作項目分別標著 QA 通過、QA 不通過、待 QA。" width="640">
</p>

**收尾摘要的未完成事項。** 摘要寫到「尚未部署」「還沒提交」「not yet deployed」「still needs」這類字眼時列為「需追蹤」；「沒有任何未提交的修改」這種表示已經做完的雙重否定不算。

**只看最新一輪。** 收尾摘要只算寫下它的那一輪；之後沒有重新收尾的回合，舊摘要就不再算數。紀錄檔如果漏記了後面的回合，改用對話紀錄的最後一則訊息判斷。

**像 PM 一樣做事。** PM 回報前一定先看看板；實作交給子 Session，自己不改程式碼；把子 Session 的問題原文轉述給你；封存前先問你；「需要處理」還沒清空之前，不會說「都完成了」。子 Session 開始等你回覆、CI 失敗、或中途停下時，PM 會跳出通知。

**PM 立刻知道。** Session 進入 PM 要處理的狀態時（做完待驗收、卡住或等使用者決定、寫好交接筆記），它的 Mod 會傳一行更新給 PM（`$.session.send`），每次進入只傳一次。其他變化等看板下一次輪詢。PM 的 Mod 在這則更新進到 PM 對話之前就把它攔下（`session.receive`）：看板馬上重畫，不會讓 PM 多跑一輪，也不花 token。只有 Mod 能攔下更新的 PM 才會收到；PM 的 Mod 若讓更新進了對話，在它的 Mod 恢復運作之前不會再收到。每 30 秒的輪詢保留作為備援。

**整理 Session。** 卡片上的封存按鈕要滑過才會出現，按下後還需再確認一次（會提醒未完成步驟、開啟中的 PR 或已釘選）。還沒有 PM 的專案，輸入框上方會出現「建立 PM Session」或「由此 Session 擔任」的選項。


## Session 還是 Agent


PM 派工時，每件事會交給 Session 或 Agent；你仍然只跟 PM 說話。之後會追問、要 commit／push／等 CI／發布、或要做比較久的，交給 Session。做完就結束、唯讀查詢、或幾分鐘內的小改動，交給 Agent（Agent 工具）。PM 以額度為優先：已經開著的 Session，要 1 小時內有活動、而且還沒做很多輪，才交給它（實測約 1.8 萬等值 tokens，最省）。閒置超過 1 小時、或已經做很多輪的大 Session，喚醒時要把整段上下文重新寫進快取（實測 65 萬上下文約 84 萬），這時小事改開新 Session（約 7 萬）或 Agent（唯讀的 Explore 約 6 萬，會寫檔的約 12～15 萬）。要中途調整，告訴 PM，PM 會轉達給 Agent。

PM 自己呼叫 Agent 時，mod 會：

- 讓 Agent 在背景執行，PM 不會被卡住，你可以繼續跟 PM 說話；
- 把會寫檔的 Agent 放進自己的 git worktree（`isolation: "worktree"`），在那裡 commit，交給 PM 驗收和合併；`Explore`、`Plan`、`claude-code-guide` 只讀，留在原資料夾；不是 git repo 的專案，會寫檔的 Agent 會被拒絕；
- 在它的指示後面附上說明：回覆只寫一行（`[狀態, commit] 摘要`）、完整內容寫進詳細檔、不要 push 或發布，以及你的開發準則；
- 把 PM 收到的結束通知裡的回覆，縮成第一行加詳細檔路徑，其餘內容存在檔案裡；
- 讓 Agent 可以讀 ledger，但不能修改。

每個 Agent 都記在 PM 的紀錄裡：執行中、已完成、待驗收（它在 worktree 分支上 commit 了，PM 還沒合併）、待決定、失敗，已中斷（PM 的程序結束時它還在執行），或已捨棄（它結束後工作項目被捨棄，或它的 commit 已不在任何分支上）。工作項目的負責人可以是 Agent（`agent:<agentId>`）；Agent 完成後 ledger 才能結案，有 commit 的要等合併進專案分支才算完成。看板有 Agents 區塊；星系裡每個 Agent 和 Session 一樣各是一個天體（執行中是彗星，之後是信標星、超新星殘骸或白矮星，見上方；已完成或已捨棄的就離開星系），卡片寫「Agent（PM 派的）」。Agent 失敗、需要決定、待驗收或已中斷時，會列在「需要處理」。設計和實測：[docs/design/agents.md](design/agents.md)。

除了上面兩種「已捨棄」，結束的 Agent 在下面兩種情況也算處理掉，不再列進「需要處理」：

- 待決定的 Agent 結束後，PM 在同一個工作項目（description 開頭的 T-xx）又派了新的 Agent：前一個算已捨棄，一小時後收起，工作項目還沒結案也一樣。它如果還是工作項目的負責人，ledger 照樣不能結案。
- PM 用 ledger 的 `agent_done` 自己標記（`agent` 填 Agent 的 id，`status` 填 `done` 或 `dropped`，預設 `done`）。只有 PM 能標記，而且只能標記自己已結束的 Agent；打錯 id、Agent 還在執行，或不是 PM 呼叫，都會被拒絕並說明原因，什麼都不寫入。標記存在專案檔裡；Agent 之後又被喚醒、再次結束時，以它最新的結果為準。

網頁看板、看板工具和桌面版面板都用同一套判斷。

## 交付怎麼判斷


事實優先，文字最後：

1. **commit 和 push 看 git。** PM 會讀自己專案每個 Session 的資料夾，只讀、不 fetch。資料夾沒有未提交的修改，就沒有要 commit 的。回報說是自己的 commit（commit 是 3fa1c2e、提交為 3fa1c2e、amend 成 3fa1c2e），或乾淨資料夾的 HEAD 已經在遠端分支上，就沒有要 push 的；回報說是自己的 commit 卻不在任何遠端分支上，不管文字怎麼寫，都算還沒 push。cherry-pick 或 rebase 到遠端分支的 commit，SHA 雖然不同，也算已 push：PM 會在遠端的預設分支和最近更新的四條分支上找，由便宜到貴依序比對：同一個 patch（`git cherry`）、標題相同且至少包含它 95% 新增行的 commit（中途解過衝突也認得）、檔案內容相同（squash）。git 只用來確認或解除：共用資料夾可能有別的 Session 的修改，所以資料夾有修改本身不會多算一項。
2. **工作狀態看 Session 自己的回報。** 有 PM 的專案，其他 Session 會多一個 `report` 工具（`mcp__project-pm__report`），並被要求在完成、暫停或卡住時呼叫：填 `status`（`done`、`in_progress`、`blocked`、`waiting_user`、`waiting_ci`、`waiting_release`）、一句話的 `summary`，有的話再填 `commit`、還在跑的 `ci`、`delivery`（`not_needed`、`released`、`pending`），以及 `detail`：完整說明，mod 會存成 `~/.claude/project-pm/reports/<session id>/<時間>.md`。PM 只讀回報的那一行和檔案路徑；看板卡片上的「詳細」按鈕可以直接打開這個檔案給你看。各 Session 給 PM 的訊息（SendMessage、wrap_up 摘要、最後的回答）也被要求用同樣的短格式，約 300 字以內：狀態、commit、一行摘要，以及詳細檔的路徑。看板只看這些欄位，不讀摘要的文字；回報裡的 commit 和 CI run 仍會用 git（第 1 點）和 GitHub 查證。回報只代表做出回報的那一輪。`released`（或「交付：已部署」）代表什麼都不剩，commit 和 push 也算完成，不管 commit 是用什麼方式進到發布的版本；看板引用的是回報本身（`[done, released, 3fa1c2e] …`），和判斷理由放在一起。無法呼叫工具的 Session，改在收尾摘要最後加一行：`交付：不需要部署`、`交付：已部署（…）` 或 `交付：待部署（等…）`（英文是 `Delivery: not needed`、`deployed (…)`、`pending (…)`）。沒有 PM 的專案，Session 不會收到任何指示。
3. **兩者都沒有時，才看文字。** 只有明確說工作還沒做、還要做，才算沒交付：還沒、尚未、未、not yet；接下來要做的（之後再部署、I'll push after review）；在等的（等 PM 放行後部署）；或還留在這裡的（只在本機，沒有 push）。單純的否定（沒有打標籤也沒有部署、didn't push）不算，因為它常常是「這次不需要」的意思。描述規則或舉例的句子、引號裡的字、別人的工作、描述看板的句子，都會先排除。

工作項目結案就算定案：一個 Session 負責的工作項目全部完成後，從回報讀出的判斷（待發布、還有步驟）就不再列進「需要處理」，直到它再次回報。一個 Session 經手的工作項目在它最後一次發言之後全部結案（完成或捨棄）時，它也不算待回覆或未完成。經手的工作項目包括它在任何專案負責的、它最後一次回報在自己專案以代號 T-12 提到的，以及從它交接出去的。ledger 會記下每個項目結案的時間，之後再修改項目不會改動這個時間。正在發生的狀態（執行中、CI、背景執行）照常顯示。看板無法確定時，Session 照常列出：沒有任何工作項目對得上、項目在 ledger 開始記結案時間之前就已結案，或回報提到的代號在自己專案的 ledger 裡找不到。

桌面版清單上已經沒有的 Session（已封存）不計入看板。已封存的 Session 不論最後回報是什麼，都不計入數字和「需要處理」，所以網頁看板、看板工具和面板算的是同一批 Session。「待開交接」在之後有同名的 Session 有動作，或交接標題與說明提到的工作項目在之後全部結案時，就不再列出。交接出去的原 Session 不算這個同名 Session：PM 能判斷是哪個 Session 時，會把它和交接一起記下。這兩種情況已成立，或已經等了 7 天以上的交接，會從 PM 的清單移除；開新 Session 成功但沒有 local id（例如雲端 Session）時，也不會記成待開交接。

這樣會放過的情況：Session 沒有宣告、也沒寫出自己的 commit，只寫「沒有 commit」但其實真的沒提交，或只寫「沒有部署」但其實該部署。宣告、回報寫出自己的 commit，或任務清單還沒完成的步驟，都能把這些情況補回來。

## 使用方式


| 指令 | 作用 |
| --- | --- |
| `/pm` | 指定目前的 Session 為這個專案的 PM，並開啟專案看板 |
| `/pm off` | 卸任 PM（工作項目會保留，由下一任 PM 接手） |
| `/board` | 在任何 Session 開啟或收合專案看板 |
| `/pm lang en`・`/pm lang zh-TW`・`/pm lang auto` | 立即切換看板、PM 與工具的語言，並存成 `language` 選項；`auto` 跟隨系統 |
| `/pm guidelines <檔案>`・`/pm guidelines off` | 設定或取消開發準則（見下方）；只打 `/pm guidelines` 會顯示目前用的檔案和讀不讀得到 |

PM 有兩個專屬工具（不需要你自己呼叫）：

- `mcp__project-pm__board`：專案狀態報告（需要處理的事項、工作項目、所有 Session）。`scope: "all"` 看所有專案，`include_done: true` 一併列出已結束的 Session 與已完成的工作項目。
- `mcp__project-pm__ledger`：工作項目的 `add`、`update`（負責人、狀態 `open`／`done`／`dropped`、備註）與 `list`，以及把 PM 自己已結束的 Agent 標成已處理的 `agent_done`（見〈Session 還是 Agent〉）。`add` 和 `update` 只回傳被改的那一項；`list` 預設只列未結案的，`include_done: true` 列出全部，指定 `id` 會顯示那一項的完整內容和備註。清單裡每項的內容和備註都截成一行，所以就算有幾百項，PM 每次呼叫也只讀幾百字。

專案以 Session 的工作資料夾區分；`.claude/worktrees/` 或 `.worktrees/` 底下的 git worktree 算在它所屬的 repository。

### 網頁看板（CLI）

兩種看板，各配一種用法：Claude Code 桌面版的看板是對話旁邊的面板（`/board`，卡片的樣子見上方〈功能〉）；Claude Code CLI 的看板則是這個網頁，長得不一樣。先安裝核心（下載後在專案資料夾用 `init` 執行），再按桌面版面板最下面的 **在瀏覽器開啟**、在專案資料夾執行 `git pm open`（`init` 會加上這個 git alias），或問 PM「看板網址」：都會在需要時啟動伺服器，並用瀏覽器打開。`project-pm serve` 則在終端機裡執行伺服器。看板只能看，只在你自己的電腦上（127.0.0.1）提供，閒置 30 分鐘會自動停止。它只能用 Project PM 給的連結打開，連結裡有一把私密金鑰：只輸入 `127.0.0.1:47130` 會看到錯誤頁，電腦上其他程式也就讀不到看板。上面有進度、需要處理的事、工作項目和它們的 QA，以及每個 Session 和它用的工具。`git pm board`（在專案資料夾）會在終端機印出同一份看板，Session 以名稱顯示；加 `--json` 則印出網頁看板用的 JSON。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/web-board-dark-zh-TW.png">
  <img src="images/web-board-light-zh-TW.png" alt="CLI 在瀏覽器打開的網頁看板（示範專案）：12 項工作完成 6 項；「需要處理」列出待回覆、CI 失敗、未完成、待發布和待 QA；下方是工作項目，旁邊是每個 Session 的狀態。" width="100%">
</picture>

### 開發準則

把 `guidelines` 選項指向一份你自己寫的 Markdown 準則（怎麼提交、改 schema 前要不要先問、做到哪裡才算完成），PM 和有 PM 的專案裡的其他 Session，每一輪都會在系統提示裡讀到它。PM 另外會被要求執行準則中交給協調者的事（版號、推版和部署的順序、完成定義），子 Session 違反準則時也要指出來。

- **不符合準則的要求先問。** Session 會說明這個要求違反哪一條、問這次是否要例外執行，得到明確同意才做。
- **例外只算一次。** 做完就回到準則，之後類似的要求會再問一次。PM 會把核准的例外記在對應工作項目的備註。
- **準則只有你要求時才改。** 除非你在那個 Session 的最新一則訊息提到準則（含「準則」、「守則」或 guideline），否則修改準則檔會被擋下，並提示 Session 先問你。
- **沒經你同意的修改會被警告**（CLI）。某一輪你沒有同意改準則，準則檔或準則設定卻變了，看板的「需要處理」會列出來，保留一週：什麼時候、哪個工作階段發現的，以及怎麼自己還原（你上一次說話時的唯讀備份，專案裡的準則檔另附 `git log -p` 指令）。Project PM 不會自動還原。

<p align="center">
  <img src="images/how-guidelines-zh-TW.png" alt="CLI 網頁看板（示範專案）的「需要處理」：準則檔 docs/GUIDELINES.md 在你沒有同意的情況下被改了，列出時間、發現的工作階段、唯讀備份的位置，以及查看 git 歷史的指令。" width="640">
</p>

- 路徑可以是絕對路徑、`~/…`，或相對於各專案資料夾的路徑（例如 `docs/GUIDELINES.md`），讓每個專案各用自己的準則。
- 每一輪都重新讀檔：改了檔案，各 Session 的下一輪就生效，不用重新載入。內容只留在你的電腦上；超過 24,000 字的部分會截掉，並提示去讀原檔。
- 用 `/pm guidelines <檔案>` 或 `/config` 裡的 `project-pm.guidelines` 設定。沒有 PM 的專案，Session 不會收到準則。

## 介面語言


看板、輸入框上方的提示列、指令的回覆、通知、PM 的指示與工具，都有**英文**與**繁體中文**兩種介面。

- **預設跟隨系統語言**（Windows 為顯示語言）：任何中文語系都顯示繁體中文，其他語系顯示英文。簡體中文語系也會顯示繁體中文；想看英文可以執行 `/pm lang en`。
- **指定語言**：把 Plugin 的 `language` 選項設為 `auto`、`en` 或 `zh-TW`（即 `/config` 裡的 `project-pm.language`，存在 `settings.json` 的 `pluginConfigs`），或在任何 Session 輸入 `/pm lang en`、`/pm lang zh-TW`、`/pm lang auto`。指令會立即生效，並存成選項。
- 不論看板顯示哪種語言，狀態判斷都讀得懂中文與英文的回報，子 Session 用哪種語言工作都可以。

所有介面文字都在 [`hooks/messages.ts`](../hooks/messages.ts)，每種語言一份。

## 運作方式與資料


- 每個 Session 只寫自己的紀錄檔：`~/.claude/project-pm/sessions/<session id>.json`（任務清單、最後的收尾摘要、待決策問題、最新指令與最後回報，皆有截斷，以及看板是否開著）。
- 每個專案一份檔案，記錄 PM 與工作項目：`~/.claude/project-pm/projects/<專案>-<hash>.json`。
- 看板會把上一輪的結果（列出的 Session、它們的最後訊息、git 與 GitHub 的回答）存在 `~/.claude/project-pm/rounds/<session id>.json`，並用 `~/.claude/project-pm/transcripts.json` 記錄每份對話紀錄屬於哪個 Session，讓恢復的 Session 能立刻畫出看板。
- Mod 本身不會把資料傳到任何地方。Session 清單、紀錄讀取與封存，都是透過桌面版內建的工具完成。查 CI 與交付狀態時，會在該 Session 的資料夾以唯讀方式執行 `git` 與 `gh`（`git status` 不更新索引、`branch -r --contains`、`rev-parse`，不會 fetch），`gh` 會用你自己的登入向 GitHub 查詢，和你手動執行一樣。
- 有 PM 的專案，其他 Session 每一輪會收到一段簡短指示和 `report` 工具：回報工作狀態，或在收尾加一行交付宣告（見〈交付怎麼判斷〉）。它們回報或結束一輪時，會傳一行只寫自己 id 的更新給 PM。其他專案的 Session 不會收到任何指示。
- Mod 安裝前就開著的 Session 沒有追蹤紀錄，看板只會顯示它們最後一則訊息。
- PM 的 `board`／`ledger` 工具被引擎移除時（執行 `/reload-plugins` 後，或 Mod 資料夾有變動、執行 `/board` 這類指令時被重新載入），會在 PM 的下一輪（下一則訊息或通知叫醒）重新註冊，PM 閒置時也會在 30 秒內補回，不必重開 Session。
- 核心不會跟著 mod 自動更新。這個專案設定啟動的核心比 mod 舊時，看板上方的設定卡片會顯示「更新」：按下之前什麼都不下載；按下後從 GitHub 下載 mod 版本的核心，核對 `SHA256SUMS`，再用它執行 `init --yes`。下載失敗、SHA 不符或 `init` 失敗時，卡片會說明原因並可以重試，`init` 會把這次的每一項改動還原，舊版的設定照常可以用。`init` 也會替這個專案在舊核心結案、沒有記下結案時間的工作項目，用最後更新時間補上一次，寫入前先備份到 `~/.project-pm/backups/<時間>/`；其他專案等各自執行 `init`（按「更新」）時再補。
- 更新之前就開著的 Session（包括 PM）會一直用舊核心回答 `project-pm` 工具和看板，`/reload-plugins` 不會換掉它，要重新開啟 Session 才會用新版。從這一版開始，回答看板的核心比設定啟動的舊時，看板工具、`git pm board` 和網頁看板都會在「需要處理」最上面提醒你重新開啟這個 Session。
- 看板會維持你留下的狀態：`/board` 或 `/pm` 會開啟，`/board` 或面板的關閉鈕會收合。桌面版為了釋放記憶體暫停閒置的 Session、之後再恢復，或引擎收掉面板時，原本開著的看板會在 Session 恢復時，以上一輪的結果立刻畫出來。
- 可用記憶體低於 5% 時，桌面版會暫停所有閒置一分鐘以上的 Session；除了可用記憶體，也會看 Windows 的認可上限（記憶體加分頁檔）。看板常常消失，通常是認可上限不夠用：加大分頁檔，或減少吃記憶體的程式，Session 就不會被暫停。這個 Mod 本身每個 Session 約增加 40 MB 的認可記憶體；每個 PM 只向 git 與 GitHub 詢問自己專案的狀態（看板切到全部專案時才問全部），GitHub 查不到的 CI 每十分鐘才再問一次，看板也只在有變化或顯示在畫面上時才重畫。

## 開發


```bash
claude plugin validate .
claude plugin test .
```

測試（`tests/pm.test.ts`）在 Claude Code 的 plugin 測試環境中執行，桌面版、磁碟與 `gh` 都以記憶體模擬，不需要登入或 API key。CI 會在每次 push 與 pull request 執行這兩個指令。

`docs/demo/board.html` 用虛構資料繪製 README 的截圖，說明見 [docs/demo/README.md](demo/README.md)。

變更紀錄見 [CHANGELOG.md](../CHANGELOG.md)。
