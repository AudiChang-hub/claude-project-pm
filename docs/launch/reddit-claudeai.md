# r/ClaudeAI draft

A first-person share by a solo maker, not a pitch. Written for v1.9.0 on 2026-12-27; every claim is
backed by the README, its platform table, the CHANGELOG or [the PM's role](../pm-role.md).

**Before posting:**

- Post only after v1.9.0 is on the [Releases page](https://github.com/AudiChang-hub/claude-project-pm/releases).
- **[Last check after the release]** `docs/images/overview.png` still says "v1.8.0" at the top. Use
  the picture the release updates, and check that the *Limits* below still match the README's
  platform table.
- Replace the two `[In your own words: …]` spots, brackets included. Example answers are in the
  Chinese copy below.
- Check the subreddit's rules first (next section).

## Check the rules first

Tried again on 2026-12-27: Reddit refuses automated reading, and a web search found no current copy
of the rules, so **nothing here about r/ClaudeAI's rules is verified**. The owner looks at
https://www.reddit.com/r/ClaudeAI/about/rules and the subreddit's sidebar for:

1. **Showing your own project:** is it allowed, and only on some days or in a pinned thread?
2. **Flair:** which one fits a project you built? "Built with Claude" was used for
   [a contest in 2025](https://support.anthropic.com/en/articles/12003471-built-with-claude-contest-official-rules);
   whether it still exists is not known.
3. **Disclosure:** must the post say that you made it, that Claude helped, or what it costs? (The
   first paragraph says all three.)
4. **AI-written text:** is a post drafted with an AI allowed, or does it need a note?
5. **Account:** is there a minimum age or karma?
6. **Links and images:** may the post hold a GitHub link, and may a text post hold an image?

If a rule and this draft disagree, the rule wins.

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

[In your own words: one sentence on why you made this.]

**What it does.** Project PM turns one session into the PM, and you talk to that one. It:

- keeps a list of everything you ask for and hands the work to other sessions or background agents
- shows a board with whatever is waiting on you first
- sends a separate QA agent to check changes before a release (it checks very small fixes itself), and won't close unchecked work unless you agree
- shows each item's progress in percent, counted from steps it has passed, not a guess at time left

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

---

## 繁中對照（給自己看，不發）

### 標題（選一個）

- 我請 Claude Code 做了一個 PM Session，幫我盯其他 Claude Code Session，確認「完成」是不是真的完成
- 同時開好幾個 Claude Code Session 嗎？我做了一個免費、開源的 PM 來掌握它們

### 內文

我是獨立製作者，這個工具是我用 Claude Code 做的。免費、開源（MIT），不用註冊。

**問題。** 同一個專案開了好幾個 Claude Code Session，工作就會漏掉。有的問了問題就停在那裡；有的還剩幾步就停了；有的說「CI 在跑，之後我再部署」，卻沒有人回頭確認。每個 Session 都會把自己的清單勾完，不管工作做完了沒，所以如果你不是工程師，很難判斷「完成」是什麼意思。

[用你自己的話（第 1 處）：一句話說你為什麼做這個。]

> **範例，不是你的真實經驗，請改成自己的話：**
> - 「我不想再一個一個點開 Session，看誰做完了。」
> - 「我看不懂程式碼，所以想要有人先幫我檢查。」
> - 「我想只跟一個對象說話，其他的交給它安排。」

**它做什麼。** Project PM 讓其中一個 Session 當 PM，你只跟它說話。它會：

- 把你交代的每件事記成清單，再把工作交給其他 Session 或背景 Agent
- 顯示一個看板，正在等你的事排最前面
- 發布前派另一個驗收 Agent 檢查改動（很小的修正由它自己檢查）；沒檢查過的工作，除非你同意，否則不會結案
- 用百分比顯示每一項的進度，依已經走完的步驟計算，不是猜還要多久

**實際使用後學到的兩件事**

- 「CI 還在跑」以前會被算成完成。現在一定要先通過。
- 被用量上限中斷的 Session 以前會顯示成「已結束」，所以沒有人回去接手。現在會列在需要處理的事項裡。

**限制**

- 只支援 Claude Code，而且桌面版的功能最完整。終端機版有清單、驗收關卡和瀏覽器裡的看板，但要自己動手設定、不會查 CI 結果，對各 Session 在做什麼也看得比較少。
- 自動更新預設關閉，要在桌面版打開。
- 終端機版的下載檔沒有程式碼簽章，Windows 或 macOS 可能會跳出警告。
- PM 和它的 Agent 用的是你自己的 Claude 用量，而且 Agent 做的驗收還是可能有漏。

[用你自己的話（第 2 處）：一件還讓你困擾的事，或工作方式有什麼改變。]

> **範例，不是你的真實經驗，請改成自己的話：**
> - 「第一次設定的步驟，我覺得還可以更簡單。」
> - 「我現在會先看等我回覆的那幾項，再決定要做什麼。」
> - 「看板上的資訊有點多，我還在想哪些可以拿掉。」

專案網址：https://github.com/AudiChang-hub/claude-project-pm

如果你也同時開好幾個 Session，你怎麼確認「完成」是真的完成？

---

## 怎麼發

1. 先確認 [Releases 頁面](https://github.com/AudiChang-hub/claude-project-pm/releases)最上面是 v1.9.0。還不是就先不要發。
2. 用自己的帳號登入 Reddit，打開 https://www.reddit.com/r/ClaudeAI/about/rules ，照上面「Check the rules first」的六點看一遍：能不能分享自己的作品、用哪個標籤（flair）、要不要揭露是自己做的、能不能用 AI 幫忙寫、帳號有沒有門檻、能不能放連結和圖片。規則和草稿不同時，照規則改。
3. 把兩處 `[In your own words: …]` 換成自己的話，方括號也要刪掉。可以先寫中文，再請 Claude 翻成英文，自己確認意思沒變。
4. 打開 https://www.reddit.com/r/ClaudeAI/submit ，選文字貼文。（Reddit 的畫面沒辦法事先確認，按鈕名稱可能和這裡寫的不同。）
5. 標題欄（Title）：從「Title」的兩個標題選一個貼上。
6. 內文欄（Body）：貼上「Body」方框裡的英文。如果畫面上直接出現 `**` 這種符號，把編輯器切換成 Markdown 模式再貼一次。
7. 圖片：附上 `docs/images/overview.png`（要用 1.9.0 發布後的那一張）。文字貼文不能放圖就不放，專案網址裡看得到。
8. 選好標籤（flair），從頭讀一遍，再按發布（Post）。
9. 發出後：
   - **機器人留言**：照它說的做，例如補標籤。貼文被自動移除時，不要馬上重發，先看它寫的原因。
   - **版主說違規**：照他說的修改或刪文。不清楚就用「Message the mods」禮貌詢問一次，不要換標題再發。
   - **有人提問**：用自己的話回答。不知道就說不知道；回報問題的，請他到專案的 Issues 頁面留言。
   - 不要請人按讚或投票，也不要用別的帳號留言。
