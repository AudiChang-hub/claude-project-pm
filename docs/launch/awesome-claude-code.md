# awesome-claude-code submission

List: https://github.com/hesreallyhim/awesome-claude-code

**When:** after v1.9.0 is released. The list's own age rule is already met (below).
**Who:** the repository owner, a person, by hand, in the web form. Not Claude, not a script, not `gh`.

## The list's rules (re-read 2026-12-27)

From its [CONTRIBUTING.md](https://github.com/hesreallyhim/awesome-claude-code/blob/main/CONTRIBUTING.md)
(last changed 2026-08-03), its
[form](https://github.com/hesreallyhim/awesome-claude-code/blob/main/.github/ISSUE_TEMPLATE/recommend-resource.yml)
(last changed 2026-10-18) and the workflow that checks a submission. Neither the guide nor the form
has changed since the last reading on 2026-10-19.

- **Web issue form only.** No pull requests, and not the `gh` CLI. Going round the form can get the
  account temporarily restricted on that repository.
- **A person makes the recommendation.** The resource may be partly or entirely written by a coding
  agent; the recommendation must be created by a human being. The answers below are notes: reword
  the description yourself.
- **Eligibility:** at least 14 days since the first commit on the default branch **and** signs of
  active development after the first day; **or** at least 100 stars. Others are closed automatically.
  - **This repository meets the first one:** its first commit on `main` is 2026-10-17, 71 days before
    2026-12-27, with commits on 23 different days so far.
- **One at a time.** The bot also closes a submission while the same person has another one open.
  AudiChang-hub had none there, open or closed, on 2026-12-27.
- Specific to Claude Code, and not already on the list. **Project PM is not on it** (its README and
  resource table searched 2026-12-27).
- Description: 1–3 sentences, 10–500 characters, one line. It says what the software does, does not
  sell, does not address the reader, and has no emojis.
- A bot finds the license itself (GitHub reads this repository's as MIT). A sign-up or payment would
  be a blocker; there is none.
- The bot checks only the form. The maintainer decides, the list is selective, and no answer is
  guaranteed. The guide says getting listed should not be counted on as promotion, and that its
  Discussions are not a way round for promoting something.

## The form

https://github.com/hesreallyhim/awesome-claude-code/issues/new?template=recommend-resource.yml

The six fields under the title are all required.

| Field | Answer |
| --- | --- |
| Title (of the issue) | `[Resource]: Project PM` |
| Display Name | `Project PM` |
| Category | `Agent Orchestration` |
| Link | `https://github.com/AudiChang-hub/claude-project-pm` |
| Author Name | `AudiChang-hub` |
| Author Link | `https://github.com/AudiChang-hub` |
| Description | below |

**Description**, a starting point to reword (474 characters, one line):

```
A plugin that makes one Claude Code session per project the PM: it keeps a ledger of requested work, hands items to other sessions or background agents, and shows on a board what is waiting on the user, stopped midway or not yet released. Items close only after a QA pass or a recorded skip, unless the user agrees otherwise, and a git pre-push hook holds back unchecked commits. Runs in the desktop app and, with fewer features, the CLI, in English and Traditional Chinese.
```

繁中對照（給自己看，不填進表單）：

> 一個外掛，讓每個專案的其中一個 Claude Code Session 當 PM：它把交辦的工作記成清單，把項目交給其他 Session 或背景 Agent，並在看板上顯示哪些在等使用者、中途停下或還沒發布。項目要驗收通過，或留下略過驗收的紀錄，才會結案，除非使用者另外同意；git 的 pre-push hook 會擋下沒檢查過的 commit。可以在桌面版使用，也可以在 CLI 使用（功能較少），有英文和繁體中文。

**[Last check after the release]** Compare the description's last sentence with the README's platform
table once v1.9.0 is out.

### Why this category

`Agent Orchestration` fits best: the plugin's main job is one session that hands out work and has it
checked, and the list files similar tools there. Second choice:
`Observability & Monitoring > Session Monitors`, which the earlier draft used; the tools there mainly
show the state of sessions. `Mods` describes only the desktop half.

The form's categories on 2026-12-27:

- Start Here
- Documentation, Knowledge & Learning (also: Obsidian, Data Visualization)
- Open Source Contribution & Maintenance
- Research & Scientific Inquiry
- Providers, Runtime & Integration Infrastructure
- Remote Control, Notifications & Voice I/O
- Alternative Clients
- Status Lines
- Mods
- Design & UI/UX
- Writing & Prose Quality
- Creative Media
- Infrastructure & DevOps
- Security
- Agent Orchestration (also: Ralph Wiggum, Dynamic Workflows, SDLC)
- Skills
- Memory & Context Persistence
- Observability & Monitoring (also: Session Monitors, Usage & Cost, Observability)
- Configuration
- Testing
- Linting
- Multi-Purpose
- Lists & Collections

### Checklist

Tick each of the first five boxes only after doing it yourself:

1. You have visited the list with your own eyes, and this resource is distinct enough from what is
   there. The closest entries to look at: **Claude Code PM** and **Agent 007** (both under *Agent
   Orchestration*), and **c9watch** (*Session Monitors*).
2. All links work and are public.
3. The resource is specific to Claude Code.
4. You have read `CONTRIBUTING.md`.
5. You promise you really did these things.

**Leave the sixth box empty.** It says not to check it; it is there to catch people who do not read.

## 怎麼發

這份推薦一定要由你本人填寫和送出，不能請 Claude 代填。

1. 先確認 [Releases 頁面](https://github.com/AudiChang-hub/claude-project-pm/releases)最上面是 v1.9.0 或更新的版本。
2. 打開[清單首頁](https://github.com/hesreallyhim/awesome-claude-code)，搜尋「Project PM」，確認還沒有被收錄；再看一下 Claude Code PM、Agent 007、c9watch 這三個相近的工具，確認你認為 Project PM 和它們不同。
3. 讀一遍 [CONTRIBUTING.md](https://github.com/hesreallyhim/awesome-claude-code/blob/main/CONTRIBUTING.md) 和它連到的行為準則（Code of Conduct），可以用瀏覽器翻譯；同意行為準則才往下做。
4. 用自己的帳號登入 GitHub，打開[推薦表單](https://github.com/hesreallyhim/awesome-claude-code/issues/new?template=recommend-resource.yml)。
5. 照上面「The form」的表格逐欄填：最上面的標題、Display Name、Category（從選單選 `Agent Orchestration`）、Link、Author Name、Author Link。
6. Description：先把上面的英文說明改成自己的說法再填。維持一行、1 到 3 句、500 個字元以內，不要寫推銷的話，也不要用表情符號。
7. 圖片：這份表單沒有圖片欄位，不用附圖（`docs/images/overview.png` 只用在 Reddit）。
8. 勾選清單：前五個都真的做到才勾，**第六個不要勾**。
9. 按送出，然後等機器人留言：
   - **「All validation checks passed」**：格式沒問題，等維護者決定就好，不用催，也可能不會有回覆。
   - **「Validation failed」**：照它列的項目，直接編輯同一則 issue，它會自動重新檢查。不要另開一則。
   - **說不符合條件並自動關閉**：先看 CONTRIBUTING.md 和機器人的留言，不要馬上重送。
   - **維護者要求修改（Changes Requested）**：編輯同一則 issue，再禮貌回覆一句已修改。
   - **維護者拒絕（Submission Rejected）**：看完原因就好，不要爭辯或重複送。
   - **通過（Resource Approved）**：機器人會自己開 pull request，你不用做任何事。
