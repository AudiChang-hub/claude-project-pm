# r/ClaudeAI draft

A first-person share by a solo maker, not a pitch. Written for v1.9.0 on 2026-12-27; every claim is
backed by the README, its platform table, the CHANGELOG or [the PM's role](../pm-role.md).

**Before posting:**

- Post only after v1.9.0 is on the [Releases page](https://github.com/AudiChang-hub/claude-project-pm/releases).
- **[Last check after the release]** `docs/images/overview.png` still says "v1.8.0" at the top. Use
  the picture the release updates, and check that the *Limits* below still match the README's
  platform table.
- Replace the one `[In your own words: …]` spot left, brackets included, or delete it. Example
  answers are in the Chinese copy below.
- Check the account's karma: it decides between a post and a comment (next section).

## What the rules say

Read on 2026-12-27 from the text of the subreddit's rules page and its pinned weekly thread, which
the owner copied. If the rules have changed by the time of posting, the rules win.

| Rule | This draft |
| --- | --- |
| Showing your own project is encouraged when you built it with Claude, or for Claude | First paragraph |
| Describe what was built, what it does, and in detail how Claude helped | "What it does", "How Claude helped" |
| Free to try, and the post says so | First paragraph |
| Little promotional language, no referral links (a link to the project is fine) | One plain link, a *Limits* section |
| **A post on the feed needs an account with more than 100 karma** | The owner checks this |
| Use the flair that fits | "Built with Claude" |
| Never ask for or arrange upvotes: an immediate permanent ban | See the steps |

The rules don't mention text drafted with an AI, a minimum account age, or images.

**With 100 karma or less:** don't post on the feed. Leave the short comment below in the pinned
weekly thread "Show us what you've created with Claude!", which is meant for this. The karma line
speaks of posts on the feed; whether comments have a limit of their own is not stated.

---

## Title (pick one)

```
I had Claude Code build a PM session that watches my other Claude Code sessions and checks whether "done" is really done
```

```
Running several Claude Code sessions at once? I made a free, open-source PM that keeps track of them
```

## Body

```
I'm a solo maker, and I built this with Claude Code. It's free, open source (MIT), and there's no sign-up.

**The problem.** With several Claude Code sessions open on one project, work slips. One asks a question and sits there. One stops with steps left. One says "CI is running, I'll deploy after," and nobody checks. Each ticks off its own checklist whether the work is finished or not, so if you're not an engineer, it's hard to tell what "done" means.

I wanted someone to check the work for me.

**What it does.** Project PM turns one session into the PM, and you talk to that one. It:

- keeps a list of everything you ask for and hands the work to other sessions or background agents
- shows a board with whatever is waiting on you first
- sends a separate QA agent to check changes before a release (it checks very small fixes itself), and won't close unchecked work unless you agree
- shows each item's progress in percent, counted from steps it has passed, not a guess at time left

**How Claude helped.** Claude Code wrote the code, the tests and the docs. I decide what to build, choose between the options it gives me, and try the result in the desktop app. The project also runs on itself: one session is its PM, other sessions and agents make the changes, and a separate agent checks them before a release.

**Two things real use taught me**

- "CI is still running" used to count as done. Now it has to pass first.
- A session cut off by its usage limit used to show as "ended," so nobody went back to it. Now it's listed as needing attention.

**Limits**

- It's for Claude Code only, and the desktop app gets the most. The terminal version has the list, the QA gate and a board in your browser, but you set it up by hand, it doesn't check CI results, and it sees less of what sessions are doing.
- Automatic updates are off by default, and you turn them on in the desktop app.
- The terminal download isn't code-signed, so Windows or macOS may warn you.
- The PM and its agents use your own Claude usage, and QA by an agent can still miss things.

[In your own words: one thing that still bugs you, or that changed in how you work.]

Repo: https://github.com/AudiChang-hub/claude-project-pm

If you run several sessions, how do you check that "done" is really done?
```

## Short comment for the weekly thread

```
I built Project PM with Claude Code, for people who run several Claude Code sessions on one project. It's free and open source (MIT).

One session becomes the PM, and you talk to that one. It keeps a list of everything you ask for, hands the work to other sessions, shows what's waiting on you, and has a separate agent check changes before a release. I made it because I wanted someone to check the work for me.

Claude Code wrote the code, the tests and the docs. I decide what to build and try the result.

It's for Claude Code only, works best in the desktop app, and uses your own Claude usage.

https://github.com/AudiChang-hub/claude-project-pm

If you run several sessions, how do you check that "done" is really done?
```

---

## 繁中對照（給自己看，不發）

### 標題（選一個）

- 我請 Claude Code 做了一個 PM Session，幫我盯其他 Claude Code Session，確認「完成」是不是真的完成
- 同時開好幾個 Claude Code Session 嗎？我做了一個免費、開源的 PM 來掌握它們

### 內文

我是獨立製作者，這個工具是我用 Claude Code 做的。免費、開源（MIT），不用註冊。

**問題。** 同一個專案開了好幾個 Claude Code Session，工作就會漏掉。有的問了問題就停在那裡；有的還剩幾步就停了；有的說「CI 在跑，之後我再部署」，卻沒有人回頭確認。每個 Session 都會把自己的清單勾完，不管工作做完了沒，所以如果你不是工程師，很難判斷「完成」是什麼意思。

我想有人幫我檢查。

**它做什麼。** Project PM 讓其中一個 Session 當 PM，你只跟它說話。它會：

- 把你交代的每件事記成清單，再把工作交給其他 Session 或背景 Agent
- 顯示一個看板，正在等你的事排最前面
- 發布前派另一個驗收 Agent 檢查改動（很小的修正由它自己檢查）；沒檢查過的工作，除非你同意，否則不會結案
- 用百分比顯示每一項的進度，依已經走完的步驟計算，不是猜還要多久

**Claude 怎麼幫忙。** 程式、測試和文件都是 Claude Code 寫的。我決定要做什麼、在它給的選項裡選一個，再到桌面版實際試用。這個專案也用自己管理自己：一個 Session 當 PM，其他 Session 和 Agent 動手改，發布前再由另一個 Agent 檢查。

**實際使用後學到的兩件事**

- 「CI 還在跑」以前會被算成完成。現在一定要先通過。
- 被用量上限中斷的 Session 以前會顯示成「已結束」，所以沒有人回去接手。現在會列在需要處理的事項裡。

**限制**

- 只支援 Claude Code，而且桌面版的功能最完整。終端機版有清單、驗收關卡和瀏覽器裡的看板，但要自己動手設定、不會查 CI 結果，對各 Session 在做什麼也看得比較少。
- 自動更新預設關閉，要在桌面版打開。
- 終端機版的下載檔沒有程式碼簽章，Windows 或 macOS 可能會跳出警告。
- PM 和它的 Agent 用的是你自己的 Claude 用量，而且 Agent 做的驗收還是可能有漏。

[用你自己的話：一件還讓你困擾的事，或工作方式有什麼改變。]

> **範例，不是你的真實經驗，請改成自己的話：**
> - 「第一次設定的步驟，我覺得還可以更簡單。」
> - 「我現在會先看等我回覆的那幾項，再決定要做什麼。」
> - 「看板上的資訊有點多，我還在想哪些可以拿掉。」

專案網址：https://github.com/AudiChang-hub/claude-project-pm

如果你也同時開好幾個 Session，你怎麼確認「完成」是真的完成？

### 每週置頂文用的短版留言

我用 Claude Code 做了 Project PM，給同一個專案同時開好幾個 Claude Code Session 的人用。免費、開源（MIT）。

其中一個 Session 當 PM，你只跟它說話。它把你交代的每件事記成清單、把工作交給其他 Session、顯示哪些事在等你，並在發布前請另一個 Agent 檢查改動。我做這個，是因為想有人幫我檢查。

程式、測試和文件都是 Claude Code 寫的。我決定要做什麼，並實際試用。

只支援 Claude Code，桌面版最完整，用的是你自己的 Claude 用量。

（專案網址，和一句提問：你怎麼確認「完成」是真的完成？）

---

## 怎麼發

1. 先確認 [Releases 頁面](https://github.com/AudiChang-hub/claude-project-pm/releases)最上面是 v1.9.0。還不是就先不要發。
2. 登入 Reddit，點右上角的頭像，進自己的個人檔案看 Karma。
   - **超過 100**：照第 3 步以後發一篇貼文。
   - **100 以下**：不要發貼文。打開 r/ClaudeAI 置頂的「Show us what you've created with Claude!」（每週會換一篇新的），把「Short comment for the weekly thread」方框裡的英文貼成留言，然後跳到第 9 步。
3. 把剩下那一處 `[In your own words: …]` 換成自己的話，或整行刪掉。可以先寫中文，再請 Claude 翻成英文，自己確認意思沒變。
4. 打開 https://www.reddit.com/r/ClaudeAI/submit ，選文字貼文。（Reddit 的畫面沒辦法事先確認，按鈕名稱可能和這裡寫的不同。）
5. 標題欄（Title）：從「Title」的兩個標題選一個貼上。
6. 內文欄（Body）：貼上「Body」方框裡的英文。如果畫面上直接出現 `**` 這種符號，把編輯器切換成 Markdown 模式再貼一次。
7. 圖片：附上 `docs/images/overview.png`（要用 1.9.0 發布後的那一張）。文字貼文不能放圖就不放，專案網址裡看得到。
8. 標籤（flair）選「Built with Claude」，從頭讀一遍，再按發布（Post）。
9. 發出後：
   - **機器人留言**：照它說的做，例如補標籤。貼文被自動移除時，不要馬上重發，先看它寫的原因。
   - **版主說違規**：照他說的修改或刪文。不清楚就用「Message the mods」禮貌詢問一次，不要換標題再發。
   - **有人提問**：用自己的話回答。不知道就說不知道；回報問題的，請他到專案的 Issues 頁面留言。
   - 不要請人按讚或投票，也不要用別的帳號留言。這個版的規則寫明，操縱投票會立刻永久停權。
