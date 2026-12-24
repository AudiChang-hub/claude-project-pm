# How Project PM works

[README](../README.md) · **English** | [繁體中文](how-it-works.zh-TW.md)

The details behind the README: what each status means, how the PM decides whether work is delivered, the commands and tools, development guidelines, language, and what the mod keeps on your machine. Changes by version are in the [CHANGELOG](../CHANGELOG.md).

## Features


**One board per project.** A pane that lists the project's sessions, most urgent first, each with a rune for its status (its shape, word and color each tell it; it moves its own way), its steps round a sweep ring with "3/7" in it, the step it is on, and its latest recap or question.

| Status | Shown when |
| --- | --- |
| Waiting on you (待回覆) | The session ended its turn with a question for you. |
| CI failed (CI 失敗) | Its last words left CI running, and GitHub reports that run failed. |
| Usage limit · resumes after *time* (額度用完・*time* 後可續) | A usage limit ended its last turn midway, read from the turn's error in the transcript, never from the model's words. The PM picks it up once the limit resets. |
| Unfinished (未完成) | It stopped with steps of its task list still open, or with its own report, or the delivery line it ended with, saying the work is in progress or blocked, and nothing it waits on is still running. When only its report calls the work unfinished, every step ticked, the board's attention line says so with the report's words, not a count of steps; when *unfinished* is only held while its transcript is read again (see *Only the latest turn counts*), with no step left and no report that says so, the line says just that it stopped and is being read again. Or an error other than a usage limit (an API error, an overload) ended its last turn midway, whatever its task list or report says. The board's attention line then gives the error's words, and such a session never shows as *Ended*. Once its work items have all left it (handed over or closed), the error no longer decides: its status, the board's line and the PM's notice go by its task list and report. |
| Not released (待發布) | Work is left to deliver, judged facts first (see *How delivery is judged* below): a commit or push git shows is left, a release the session declared pending, or, with neither to go on, words that say the work is still to come. A fully ticked task list does not override it (`wrap_up` ticks every step). |
| Waiting on CI (等待 CI) | Its last words say CI has not finished, and GitHub has not said it passed. |
| Running (執行中) | The session is working right now. |
| In the background (背景執行) | A command or an agent it started in the background (`run_in_background`, or moved there) has not reported back yet, for up to 6 hours; or, for a turn that ended with neither a `report` nor a `wrap_up` recap, it said work goes on in the background (for up to 45 minutes). Open steps on its task list do not make it *Unfinished* meanwhile. A session that called `report` with *done* after it started the program is not held by it: the report counts, and its card still says the program is running. A report made before the program was started, or one that says CI or a release is still to come, does not end the wait. |
| Ended (已結束) / Idle (長期閒置) | Nothing left; idle for more than 3 days. Hidden behind a toggle. |

<p align="center">
  <img src="images/how-states.png" alt="Session cards in the desktop app's board pane for a demo project, most urgent first: Waiting on you with its question, CI failed, Usage limit · resumes after 3pm, Unfinished with the step it stopped on, Not released, and Waiting on CI." width="420">
</p>

The PM's core is drawn as a galaxy seen from above, at the top of the web board. (In the desktop app the PM's band above the prompt shows the project as a creature instead: see *The creature in the band* below.) Every body in it stands for a real state, told apart by its shape and the way it moves, so it reads without color:
- The black hole in the middle is the PM. Its accretion disk is lit as far as the work is done, and the wireframe shell round it turns faster the more is being worked on. The asteroid belt round it is the closed work items: more closed, more dots.
- Each session and each of the PM's agents is a body of its own. What is working orbits fast: a running session is a main-sequence star on the inner ring (a red giant once it reaches its hand-over threshold, a red dwarf with satellites while it runs in the background), and a running agent is a comet with a tail. Everything else drifts slowly round the outer ring: a beacon star with rings spreading out is waiting on you (or an agent needs a decision), a shaking supernova remnant is CI failed (or an agent failed or was lost), a pulsar with turning beams is waiting on CI, a white dwarf is not released (or an agent waits to be verified), and a brown dwarf is unfinished or out of usage.
- An open work item is a planet going round the session that owns it: ringed and blinking while QA is due, cracked and shaking when QA failed. Its tooltip and card say how far along its steps it is, in the percent and words of the band's list (*Progress of a work item* below). The unassigned ones gather in one blinking stellar nursery, their number beside it.
- With too many bodies, the ones that do not need you fold into clusters. With none, a single breathing singularity is left. The first work item opened plays a big bang once, and the last one closed a big crunch.
- On the web board, click a body, or Tab to it and press Enter, to read its card.

**The cosmic timeline.** The bodies show the work now; behind them and under them on the web board is the project's whole history, read as the universe's. It moves on with the work: items done, releases and the project's age move it forward, and closing the last item does not move it back (the galaxy collapses to its singularity, the history keeps its place). It goes back only when the data does: reopening a done item lowers D, and R counts the tags reachable from the HEAD of the project's main folder, so checking out an older commit or deleting a tag lowers R. Every figure comes from the project's data:

| Symbol | What it is | Where it comes from |
| --- | --- | --- |
| D | work items done (dropped ones do not count) | the ledger |
| R | releases: git tags `vX.Y.Z` (annotated or lightweight) reachable from `HEAD` | the core reads them with git when it draws the board and keeps them in the project file, so the desktop app and the web board agree; without git, or with no such tag, R = 0 |
| A | the project's age in whole days, from the first work item created | the ledger |
| S | done items closed at or before the latest release's date | the ledger's close times |

- **Experience** X = D + 6·R + min(A, 365)/14: a release weighs six done items, age a point a fortnight, capped at a year (a stalled project does not mature by waiting).
- **Redshift** ln(1+z) = ln(1090) / (1 + (X/26)^1.5): z = 1089 with no history (recombination, the last scattering of the cosmic microwave background, *first light*), falling toward 0 (today) without reaching it. The scale factor is a = 1/(1+z).
- **CMB temperature** T = 2.7255 K × (1+z): exact for a blackbody in an expanding universe (T ∝ 1/a; T₀ = 2.7255 K, Fixsen 2009).
- **Metallicity** [Fe/H]: −∞ before the first release (Population III, metal-free: nothing shipped has enriched the gas yet), then −4·exp(−(G−1)/3) with G = R + S/30, from −4 at the first release toward 0, the Sun's. Population II while [Fe/H] ≤ −1, Population I above (Baade's populations; Beers & Christlieb 2005).
- **Cosmic time** under the timeline, small: t(z) for flat ΛCDM with radiation and Planck 2018's parameters (H₀ 67.66, Ωm 0.3111): 0.37 million years at z = 1089, 13.8 billion today.
- **Epochs** by redshift: first light z ≥ 1089 (Planck 2018: z* ≈ 1090); Dark Ages 1089–30; Cosmic Dawn 30–15, the first stars (Bromm & Larson 2004); Reionization 15–6, ending near z ≈ 6 (Fan et al. 2006; Bosman et al. 2022); Galaxy assembly 6–3 (our grouping of the build-up after reionization, not a formal name); Cosmic Noon 3–1, the peak of star formation (Madau & Dickinson 2014); then the late universe from Planck 2018's Ωm: the late matter era 1–0.64 (still decelerating), Acceleration 0.64–0.30 (q = 0 where Ωm(1+z)³ = 2ΩΛ), and the Dark-energy era below 0.30 (dark energy's density passes matter's).

What each element means:
- **The timeline** runs from the Big Bang (a cap before first light, on no scale) to today on a log(1+z) scale. Epochs lived through are solid, those ahead outlined and hatched. A ◆ marks each release where the project was when it shipped; the lime needle and the ▲ lamp mark the project now, with a photon running from first light to it. Above it: z and T (the web board shows the epoch and [Fe/H] as text beside it); and **1+z in alien numerals**: base 12, each digit a dial whose hand points at its value (0 is a dashed ring with a dot), a ◆ as the point. 1+z is how far hydrogen's 21 cm line is stretched, the one number any civilization would read the same: z is not a unit of time.
- **Behind the galaxy**: the microwave background, warm amber at first light, deep red by reionization and a faint violet today, its spots growing with the scale factor; the **cosmic web**, its filaments appearing shortest first (structure forms bottom up) as far as the history has come, over a faint scaffold of dark matter, halos lit at the well-joined nodes, matter flowing along them; and a **star for every done item** in the disk, shaped by the population it was born in (the releases before it closed): ✦ Population III, • Population II, ☉ Population I.
- Everything moves on the galaxy's own half-second steps (no animation of its own between them); with reduced motion, or the web board's motion switch off, it is one still frame.

**The creature in the band** (desktop app, T-92). Above the PM's prompt the project is one living creature you raise, as wide as the conversation (the band's [-] folds it away). Its parts stand for real states, told apart by shape and motion, so it reads without color; with reduced motion it is one still frame.
- **The body** is the PM, its heart beating. Each session and each of the PM's agents is an organ on a tendril (agents are smaller ganglia with spiky dendrites): running, a cell that beats with energy beads running along its tendril; handing over, a cell dividing in two; in the background, a breathing cell with vesicles orbiting it; waiting on you (or an agent needs a decision), rings spreading out round a "!"; CI failed (or an agent failed or was lost), a flickering jagged lesion on a red tendril; waiting on CI, a cocoon of threads; not released (or an agent waits to be verified), a ripe pod; unfinished or out of usage, a still, dashed, dormant cell. The organs that need you sit nearest the body and are always named where the band has room (a narrow band leaves the calm ones' words out; each organ's tooltip and the band's alt name them all).
- Open work items are buds by their owner's organ (ringed while QA is due, crossed red when QA failed); unassigned ones are drifting spores. When an item is done its energy flows back to the body once.
- **Progress of a work item** (T-116). Round each bud, and each spore, a ring fills clockwise with the item's percent, its number and percent beside it where there is room. Under the creature a short list gives an item a row: its number, title, a bar, the percent and the step it is at in words. It is at most two rows, in two columns when the band is wide and one when it is narrow, so the band stays short enough for the app to show it whole; the items that most need someone come first and the rest fold into *+N more*, whose tooltip names them. With no open item there is no list and the band is as tall as before. The percent says how many of its steps are behind an item, **not how much time is left**, and is worked out from what is already stored, never estimated:

  | Percent | Step | Evidence |
  | --- | --- | --- |
  | 0 | unassigned | no owner |
  | 10 | assigned | an owner |
  | 25 | in progress | the owner is an agent, or a session that is running or was active after the item was made |
  | 50 | committed | a commit the core recorded on the item, or one the owner reported |
  | 70 | waiting for QA | the owner has delivered, by the board's own rule for *awaiting QA* |
  | 85 | QA passed | a pass, or a skip with its reason |
  | 95 | CI passed | after QA, GitHub's answer for the CI the owner's session left running (an agent has no such answer, so its items go from 85 to 100) |
  | 100 | closed | closed in the ledger, and only then |

  The highest step with evidence counts. A failed QA goes back to 50, and so does a failed CI unless QA has passed (85). An owner that stopped, ran out of usage or waits on you keeps the step it had reached. Each says so in words, and a failed or stopped one has a broken ring and bar as well as its color.
- **Vital signs** (right, or the top of a narrow band): the heartbeat in bpm and an ECG (40, 60, 80, 96 or 120 bpm for 0, 1, 2–3, 4–5, 6 or more active organs), energy (the share of work items done), active organs (running, in the background, running agents), waiting on you, and lesions (CI failed, failed agents, failed QA).
- **Its mood** comes from the states now, in this order: sick (any lesion: half-lidded eyes, a fevered membrane), restless (anything waiting on you: darting eyes), thriving (anything active), sleepy (nothing running: closed eyes, rising z's).
- **Every project grows a different creature.** Its genome is drawn from a hash of the project's key and never changes: its symmetry (radial, bilateral, spiral), palette, membrane pattern, limbs, how many eyes it is born with and its glyphs. Its history grows traits on it: a carapace plate for each release (an eye every fourth), a spine for each done item, armour over each scar (a dropped item or a failed QA verdict; the core keeps no CI history yet, so fixed CI failures do not count), a symbiote for every three agents the PM has run, a segmented body when releases come in bursts, and size with age. The raising panel (left, or under the vital signs) says the last mutation and what earned it.
- **How it evolves: the Kardashev scale.** Kardashev (1964, *Transmission of Information by Extraterrestrial Civilizations*, Soviet Astronomy 8, 217) ranked civilizations by the power they command: Type I planetary (about 4×10¹² W in his own figure), Type II stellar (about 4×10²⁶ W), Type III galactic (about 4×10³⁷ W). Sagan (1973, *The Cosmic Connection*) made it continuous: **K = (log₁₀ P − 6) / 10**, P in watts, so Type I is 10¹⁶ W, II 10²⁶ W, III 10³⁶ W (Earth today is about K 0.73). The project's power is **our own analogy**, not a measurement: from its experience X (above), **P = 1 MW × (1 + X/216)^(10 / log₁₀ 3)**, so **K = log₃(1 + X/216)**: K 0 with no history, rising with X without end. Each whole K is where 1 + X/216 has tripled, so the next one starts at 3·X + 432 of the one before: 432, 1,728, 5,616, 17,280 (four times, then 3.25, nearing three).
- **Its forms.** Below Type I (K < 1) the creature lives its life before a civilization, in the project's own grouping (not Kardashev's): a spore (one cell, the PM its nucleus) from X 0, a colony (cells in one envelope, a ring of it per release) from X 12, an organism (a carapace of release plates, eyes, spines, armour) from X 48, a hive-mind (sub-minds joined into one nervous system) from X 144. Then Kardashev's types: **Type I**, planetary, from X 432 (K 1): its nervous network wraps a small world, a city light per done item, a satellite per release; **Type II**, stellar, from X 1,728 (K 2): the PM a star in a Dyson swarm of collectors, its old world on an outer orbit; **Type III**, galactic, from X 5,616 (K 3): spiral arms from its genome, a star per done item, a Dyson node per release. Past Type III the scale goes on (Kardashev defined only I to III, so these tiers are our extension): **Type III+ · K n** from X = 216·(3ⁿ − 1), each tier one more dwarf galaxy on its orbit and every third a halo ring. No tier is the last.
- **The raising panel** shows the stage, K with two decimals beside a bar of the way to the next form, the next form and what it takes (*73 items or 13 releases*), the last mutation, the mood, and its age; wide, its genome too. When the stage rises the band plays the evolution moment once (about 2 s: the old body shrinks away, a burst, the new one grows in; with reduced motion the new body at once). What the band last showed of a project is kept in `organisms/` beside the project files, so a reload does not play it again, and a band that never showed the project starts there without playing it.

At the top of the pane are the completion and three counters (running, waiting on you, not finished: unfinished, waiting on CI, CI failed or not released). Switch between **this project** and **all projects**.

**A ledger of what you asked for.** Every request you give the PM is recorded as T-01, T-02, … with the session that owns it. Project progress is counted from the ledger, not from the sessions' own checklists. An owner working from another project's folder (a session fixing a shared library, say) is still shown with its title and status; the item is flagged only when its owner is archived or gone.

**CI is not done until GitHub says so.** When a session's latest words say CI is still running, or that it will deploy once checks pass, the session is held at *Waiting on CI*, however long ago it stopped. Quoted words (a status named 「等待 CI」) and sentences about a rule or an example do not count. The PM then runs `gh` in that session's folder: the runs and commits the words name, nearest their own CI words first, a commit only when it is in that repository (a hash quoted from another project or an example is skipped), and when none of them answers, the folder's `HEAD` (only if it was committed before the words). A pass clears the status, a failure turns it into *CI failed*. Answers are cached: a pass for good, a failure for 5 minutes, a running or unknown result for 1 minute. Without `gh`, or outside GitHub, the words decide.

**The ledger will not close unfinished work.** Marking an item done is refused while its owner is running, waiting on you, unfinished, waiting on CI, failed CI, not released, stopped midway by a usage limit or still working in the background (with no report of *done* made since that work started), unless you confirm it explicitly and the PM records why in a note. It is also refused while the owner's transcript is being read again: the status the boards keep for it meanwhile is what they last showed, not where it stands, so neither an item's close nor its *awaiting QA* goes by it.

**QA before a work item closes.** A work item can carry acceptance criteria and a QA verdict. The ledger will not mark an item done without a passed QA, or a skip with its reason, and whoever checks it may not be its owner. Before a code change is pushed, the PM starts an independent QA agent given only the diff and the criteria. *Needs attention* lists items awaiting QA (their owner has delivered and there is no verdict) and items that failed QA, and each work item shows its QA. In the CLI, a git pre-push hook also holds commits no QA passed.

When the project has a PM, only the PM records a QA verdict (pass, fail or skip). From any other session, the item's owner included, the call is refused and nothing in it is written; that session asks the PM. Without a PM, any session records one. For a push that needs no check, `git pm skip "<reason>"` is yours to run, in your own terminal, and is recorded as your decision; in a Claude Code session it is refused, and the PM can record the skip instead. This guards against ordinary misuse, not against a program set on getting around it.

<p align="center">
  <img src="images/how-qa.png" alt="The CLI's web board for a demo project: Needs attention lists T-08 as QA failed, with the checker's note, and T-12 as awaiting QA; the work items show QA passed, QA failed and Awaiting QA." width="640">
</p>

**Recaps that admit work is left.** A recap that says something is "not yet deployed", "not committed", "still needs…" (in English or Chinese) is flagged for follow-up. A Chinese double negative such as 沒有任何未提交的修改 ("there are no uncommitted changes") is not.

**Only the latest turn counts.** A recap belongs to the turn that wrote it; a later turn that ends without its own recap clears it. If a session's record has missed later turns, its transcript's last message is used instead. A transcript the PM's round could not read is read again in the next rounds (up to three reads in all) without waiting for the session to do more; until then the PM is not told of its status, and the boards keep the status they last showed for it (the PM's mod remembers it while it runs: right after the mod is loaded or reloaded, or for a session new to the list, there is nothing to keep yet, and the session shows as its unread transcript leaves it). If those reads all fail, it is read again from time to time (a quarter of an hour after its last read, then at twice the wait each time, up to two hours), so a session is not left unread until it does more; a round still reads no more transcripts than before.

**A PM that behaves like one.** The PM reads the board before every report, hands implementation to other sessions instead of editing code itself, relays sub-sessions' questions to you word for word, asks before archiving anything, and will not say "all done" while anything needs attention. It gets a notification when a session starts waiting on you, fails CI, stops at a usage limit (with when it resets), is interrupted by another error (with its words), or stops with steps left or with work its own report calls unfinished. A turn that ended in an error is announced only once its transcript says which error it was (read up to three times), so a usage limit is never told as a stop with steps left; meanwhile the boards keep the status they last showed for it, where they have one (see *Only the latest turn counts*), and do not show it as interrupted by an error that "could not be read" while it is still being read. If it still does not say, the PM is told an error interrupted it, and the transcript is read again from time to time: a usage limit found then is told then.

**The PM hears at once.** When a session enters a state the PM has to act on (work done and waiting for QA, stuck or waiting on the user's decision, hand-over notes written), its mod sends the PM a one-line update (`$.session.send`), once per entry. Every other change waits for the board's next round. The PM's mod takes the update in (`session.receive`) before it reaches the PM's conversation: the board is redrawn within a moment, without starting a turn or spending tokens. Only a PM whose mod can take the update in is sent one, and a PM whose mod let one through to its conversation is sent no more until its mod runs again; the 30-second poll stays as the fallback.

**Housekeeping.** Archive a finished session from its card (hover to reveal, then confirm; the confirm warns about open steps, an open PR or a pin). In a project with no PM yet, a band above the prompt offers to start a PM session or make the current one the PM.


## Sessions or agents


The PM hands each piece of work to a session or to an agent; you still talk only to the PM. Work it will follow up on, that commits, pushes, waits on CI or releases, or that takes long goes to a session. Work that ends when it is done, read-only questions and changes of a few minutes go to an agent (the Agent tool). The PM puts quota first: a session already open takes the work only if it was active within the last hour and has not run many turns (measured at about 18,000 input-equivalent tokens, the cheapest). Waking a session idle for over an hour, or a large one, writes its whole context into the cache again (a 650,000-token context measured at about 840,000), so a small thing then goes to a new session (about 70,000) or an agent (about 60,000 for a read-only Explore agent, 120,000 to 150,000 for one that writes files). To change course mid-way, tell the PM; it passes your words on to the agent.

For the PM's own Agent calls the mod:

- runs the agent in the background, so the PM goes on and you can keep talking to it;
- puts an agent that may write in a git worktree of its own (`isolation: "worktree"`), where it commits for the PM to verify and merge; `Explore`, `Plan` and `claude-code-guide` only read and stay in the folder; outside a git repository an agent that may write is refused;
- adds a brief to its prompt: report in one line (`[status, commit] summary`), write the full account to a detail file, do not push or release, and your development guidelines;
- cuts the agent's reply in the notification the PM reads to that first line and the detail file's path, and keeps the rest on disk;
- lets an agent read the ledger but not change it;
- takes an agent the PM sends a message with `SendMessage` (the person's answer to its question, say) as running again from that moment, whatever it ended as, until its next notification says where it stands; that reply replaces the last one on disk, unless the agent wrote its detail file again itself.

Each agent is tracked in the PM's record: running, done, *to verify* (it committed on its worktree branch and the PM has not merged it yet), *needs decision*, failed, *interrupted* (the PM's process ended while it ran), or *dropped* (its work items were dropped after it ended, or no branch holds its commit any more). An agent whose reply begins with an error's own words in the app's own form (its first line is "API Error: …" with the colon, or a usage limit's message whose first clause is the limit's words and nothing more) was cut off: it counts as failed, also when its notification says completed. A report that only starts with similar words is not taken for one. A work item's owner can be an agent (`agent:<agentId>`); the ledger closes it only once the agent is done, a commit counting once it is merged into the project's branch. When an agent's report names no commit, Project PM looks at the branch and the worktree it left: commits not merged into the project's branch yet make it *to verify* and its work item *awaiting QA*, and changes left without a commit show as *changes not committed*; both hold the close until they are merged, or the PM marks the agent dropped (`agent_done`, below). While git gives no answer the agent shows as *not checked yet* and is looked at again. An agent that changed nothing closes as before. The board has an *Agents* section; in the galaxy each agent is a body of its own, as sessions are (a comet while it runs, then a beacon star, a supernova remnant or a white dwarf, as above; a done or dropped one leaves it), and its card says *Agent (sent by the PM)*. An agent that failed, needs a decision, waits to be verified or was interrupted shows under *Needs attention*. The design and its tests: [docs/design/agents.md](design/agents.md).

Besides the two ways to *dropped* above, an ended agent is also handled, and leaves *Needs attention*, when:

- it waited on a decision and the PM has since started another agent on the same work item (the T-xx its description starts with): it shows as dropped and folds away after an hour, even while that item is still open. While it still owns the item, the ledger still will not close it.
- the PM marks it with the ledger's `agent_done` (`agent`: its id; `status`: `done` or `dropped`, `done` by default). Only the PM can mark, and only its own agents that have ended: a wrong id, a running agent or another session is refused with the reason, and nothing is written. The mark is kept in the project's file; an agent woken again that ends later goes by its new result.

The web board, the board tool and the desktop pane all read this the same way.

## How delivery is judged


Facts first, words last:

1. **Git, for commit and push.** For each session of its own project the PM reads the session's folder, read-only and without fetching. A folder with no uncommitted changes has nothing left to commit. The commit the report names as its own (commit 是 3fa1c2e, 提交為 3fa1c2e, amended into 3fa1c2e), or a clean folder's HEAD, on a remote branch has nothing left to push; a named commit on no remote branch has its push left, whatever the words say. A commit cherry-picked or rebased onto a remote branch counts as pushed, though its SHA differs: the PM looks for it on the remote's default branch and the four branches updated last, cheapest check first: the same patch (`git cherry`), then a commit of the same title that adds at least 95% of its lines (a conflict resolved on the way), then the same file contents (a squash). Git only settles or confirms what it can check: a folder shared with other sessions may hold their changes, so a dirty folder alone adds nothing.
2. **The session's own report, for where the work stands.** In a project with a PM, the other sessions get a `report` tool (`mcp__project-pm__report`) and are asked to call it whenever they finish, pause or get stuck: a `status` (`done`, `in_progress`, `blocked`, `waiting_user`, `waiting_ci`, `waiting_release`), a one-sentence `summary`, and, when they apply, the `commit`, the `ci` run still going, the `delivery` (`not_needed`, `released`, `pending`) and a `detail`: the full account, which the mod saves to `~/.claude/project-pm/reports/<session id>/<time>.md`. The PM reads only the report's one line and the file's path; the board's card has a *Detail* button that opens the file for you. The sessions are also asked to keep their messages to the PM (SendMessage, the wrap_up recap, the final answer) to the same short form, about 300 characters: status, commit, a one-line summary and the detail file's path. The board goes by those fields, never by the summary's wording; git (step 1) and GitHub still check the commit and the CI run it names. A report holds for the turn that made it. `released` means nothing is left, commit and push included, however the commit reached the release; the board quotes the report itself (`[done, released, 3fa1c2e] …`) beside its verdict. A session that cannot call the tool ends its recap with one line instead: `交付：不需要部署`, `交付：已部署（…）` or `交付：待部署（等…）` (`Delivery: not needed`, `deployed (…)`, `pending (…)`), or the one the project's CLAUDE.md and the skill ask for: `交付狀態：完成`, `進行中` or `卡住` (`Delivery: done`, `in progress` or `stuck`). A line that opens with *done* says the work is done, never that it was released: what git, CI or its words show is left still counts, and so does a release it calls pending. One that opens with *deployed* says it is released; only a commit the answer names that git finds on no remote branch is still left to push. For this an answer is kept up to 8,000 characters, with a delivery line or without; a longer one is cut in the middle, and what only that part says is not read. *In progress* and *stuck* are *Unfinished*. The last such line stands; of several right under one another, or several items on one line, the least finished counts. One that is quoted, in a code block, or explains the format (all three states in a row) is none. Sessions of projects without a PM are told nothing.
3. **Words, only where neither answers.** A report leaves work only when it says the work is still to come: not yet (還沒, 尚未, 未, not yet), what comes next (之後再部署, I'll push after review), a wait (等 PM 放行後部署), or work still sitting here (只在本機，沒有 push). A plain "not done" (沒有打標籤也沒有部署, didn't push) does not count: as often as not it means this time needed none. Rules, examples, quoted words, someone else's work and descriptions of the board are set aside first.

Closing a work item settles it: once every item a session owns is done, a verdict read from its report (not released, steps left) no longer lists it under *Needs attention*, until the session reports again. Once every item a session was on is closed (done or dropped) after it last spoke, it is not waiting on you or unfinished either. That covers the items it owns in any project, those its last report names by code (T-12) in its own project, and those handed over from it. The ledger records when each item was closed, and later edits do not move that time. What is happening (running, CI, background work) still shows. When the board is unsure, the session stays: when no work item ties to it, when an item was closed before the ledger kept that time, or when its report names a code its project's ledger does not hold.

The board leaves out the desktop sessions the app no longer lists. An archived session is left out of the counts and *Needs attention*, however its last report ended, so the web board, the board tool and the pane count the same sessions. A hand-over to start leaves *Needs attention* once another session of its title has done something since, or once the work items its title and brief name were all closed after it. The session it comes from does not count as that other session: the PM records it with the hand-over when it can tell which session that is. A hand-over settled either way, or waiting for 7 days or longer, is dropped from the PM's list, and a start that went through without a local id (a cloud session, say) is not held as one to start.

What this lets through: a plain "沒有 commit" of changes that really are uncommitted, or "沒有部署" of a release that really is due, from a session that neither declared it nor named a commit of its own. A declaration, a commit named in the report, or the open steps of its task list bring those back.

## Usage


| Command | What it does |
| --- | --- |
| `/pm` | Makes this session the project's PM and opens the board. |
| `/pm off` | Steps down as PM. The ledger stays with the project for the next PM. |
| `/board` | Opens or closes the board in any session. |
| `/pm lang en` · `/pm lang zh-TW` · `/pm lang auto` | Switches the language of the board, the PM and its tools at once, and saves it as the `language` option. `auto` follows the system. |
| `/pm guidelines <file>` · `/pm guidelines off` | Sets or clears your development guidelines (see below). `/pm guidelines` alone shows the file in use and whether it reads. |

The PM has two tools of its own, which you do not call directly:

- `mcp__project-pm__board`: the project status report (what needs attention, the ledger, every session). Pass `scope: "all"` for every project, `include_done: true` to list finished sessions and items too.
- `mcp__project-pm__ledger`: `add`, `update` (owner, status `open` / `done` / `dropped`, note) and `list` the work items, and `agent_done` to mark one of the PM's own ended agents as handled (see *Sessions or agents*). `add` and `update` answer with the one item they changed; `list` shows the open items, `include_done: true` every item, and an `id` one item with its text and note in full. In a list each text and note is cut to one short line, so a ledger of hundreds of items costs the PM a few hundred characters a call.

A project is the folder a session works in; a git worktree under `.claude/worktrees/` or `.worktrees/` counts as its repository.

### Web board (CLI)

Two boards, one for each way in. In the Claude Code desktop app the board is the pane beside your conversation (`/board`; its cards are shown under *Features* above). In Claude Code's CLI the board is this web page, which looks different. Install the core first (download it, then run it with `init` in your project's folder). Then press **Open in browser** at the bottom of the desktop pane, or run `git pm open` in your project's folder (`init` adds this git alias), or ask the PM for "the board link": each starts its server when needed and opens it in your browser. `project-pm serve` runs the server in the terminal. It is read only, listens on your own computer only (127.0.0.1), and stops after 30 minutes unused. It opens only from the link Project PM gives you, which carries a private key: typing `127.0.0.1:47130` alone shows an error page, so other programs on your computer cannot read the board. That key only reads: the server's `/mcp` address, which can change your work items, takes a second key that only programs reading `~/.project-pm/server.json` get (`mcpToken`), and that key is never in a link, on the page or in a message. A server an earlier version left running has one key for both: `git pm open` or the pane's button starts the new version's beside it, and the old one stops by itself after 30 minutes unused (close its browser tab). It shows progress, what needs attention, the work items with their QA, and each session with the tool it runs in. `git pm board` (in your project's folder) prints the same board in the terminal, each session by name; `--json` gives the web board's JSON.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/web-board-dark.png">
  <img src="images/web-board-light.png" alt="The CLI's web board in a browser, for a demo project: 6 of 12 work items done; Needs attention lists waiting on you, CI failed, unfinished, not released and awaiting QA; the work items below, and each session's status beside them." width="100%">
</picture>

### Development guidelines

Point the `guidelines` option at a Markdown file of your own rules (how to commit, when to ask before a schema change, what counts as done), and the PM and every other session of a project with a PM get it in their system prompt each turn. The PM is also told to carry out what the rules leave to a coordinator (version numbers, the order of pushes and deployments, the definition of done) and to point out a session that breaks one.

- **A request against the rules is asked about first.** The session says which rule the request breaks and asks whether to make an exception this time, and goes ahead only on a clear yes.
- **An exception is one-off.** Once that request is done the rules apply again, and a similar request later is asked about again. The PM notes each approved exception on its work item.
- **The rules change only when you ask.** An edit to the guidelines file is refused unless the message of yours that the turn answers asks about the guidelines (it mentions 準則, 守則 or "guideline"); a turn that something else starts afterwards, such as an agent finishing, is locked again. The refusal tells the session to ask you first.
- **A change you did not agree to is warned about** (CLI). If the guidelines file or setting changes in a turn where you did not agree to a guidelines change, the board lists it under *Needs attention* for a week: when, which session noticed it, and how to undo it yourself (a read-only copy of what the file held when you last spoke, and `git log -p` for a project's file). Project PM never puts the file back.

<p align="center">
  <img src="images/how-guidelines.png" alt="Needs attention on the CLI's web board for a demo project: the guidelines file docs/GUIDELINES.md was changed without your agreement, with the time, the session that noticed it, where the read-only copy is, and the git log command to see its history." width="640">
</p>

- The path may be absolute, `~/…`, or relative to each project's folder (`docs/GUIDELINES.md`), so every project can keep its own.
- The file is read on every turn: an edit reaches each session's next turn with no reload. Its text stays on your machine; a file over 24,000 characters is cut, with a note to read the rest.
- Set it with `/pm guidelines <file>` or the `project-pm.guidelines` row in `/config`. Sessions of projects without a PM are not given it.

## Language


The board, the band above the prompt, the commands' replies, the notifications, the PM's instructions and its tools speak **English** or **Traditional Chinese**.

- **By default it follows the system language** (on Windows, the display language): any Chinese locale shows Traditional Chinese, everything else English. Simplified Chinese locales show Traditional Chinese too; run `/pm lang en` if you would rather read English.
- **To choose one**, set the plugin's `language` option to `auto`, `en` or `zh-TW` (the `project-pm.language` row in `/config`, stored under `pluginConfigs` in `settings.json`), or type `/pm lang en`, `/pm lang zh-TW` or `/pm lang auto` in any session. The command takes effect at once and saves the option.
- Reading what sessions report works in both languages whichever one the board speaks, so sessions can work in English or Chinese.

Every string lives in [`hooks/messages.ts`](../hooks/messages.ts), one table per language.

## Data and privacy


- Each session writes only its own record: `~/.claude/project-pm/sessions/<session id>.json` (its task list, last recap, open question, latest prompt and last answer, clipped, and whether you left its board open).
- Each project has one file for its PM and ledger: `~/.claude/project-pm/projects/<project>-<hash>.json`.
- The PM's band keeps what it last showed of each project's creature (its stage, and when the last done item flowed back) in `~/.claude/project-pm/organisms/<project>-<hash>.json`, so its evolution moment plays once.
- A board keeps its last round (the sessions listed, their last messages, what git and GitHub said) in `~/.claude/project-pm/rounds/<session id>.json`, and `~/.claude/project-pm/transcripts.json` says which session each transcript belongs to, so a resumed session draws its board at once.
- The mod itself sends nothing anywhere. Listing, reading and archiving sessions go through the desktop app's built-in tools. To check CI and delivery it runs `git` and `gh` in the session's folder, read-only (`git status` without refreshing the index, `branch -r --contains`, `rev-parse`; no fetch), so `gh` contacts GitHub with your own login, as it would if you ran it yourself.
- In a project with a PM, the other sessions get one short instruction each turn and the `report` tool: report where the work stands, or end the recap with a delivery line (see *How delivery is judged*). They send the PM a one-line update naming themselves when they report or end a turn. Sessions of other projects get nothing.
- Sessions opened before the install keep no record; the board shows their last message, read from the transcript.
- When the engine drops the PM's `board` and `ledger` tools (after `/reload-plugins`, or when the mod's folder changed and a command of it such as `/board` reloads it), they come back on the PM's next turn (your next message or a notification) or within 30 seconds while the PM is idle; no need to restart the session.
- The core does not update with the mod. When the core this project's settings start is older than the mod, the setup card at the top of the board offers **Update** (更新): nothing is downloaded before you press it; then it downloads the core of the mod's version from GitHub, checks it against `SHA256SUMS` and runs its `init --yes`. A download that fails, a SHA that does not match or an `init` that fails says why and can be tried again, and `init` puts every change of that run back, so the older core's setup still works. `init` also records, once, when this project's work items that an older core closed without it were closed (their last update), after backing the project up to `~/.project-pm/backups/<time>/`; other projects get theirs when `init` runs there (their own Update).
- A session opened before the update (the PM too) keeps the old core for its `project-pm` tools and board, which `/reload-plugins` does not replace; reopen the session to use the new one. From this version on, when the core answering is older than the one the settings start, the board tool, `git pm board` and the web board say so at the top of *Needs attention* and ask you to reopen the session.
- The board stays as you leave it: `/board` or `/pm` opens it, `/board` or the pane's close closes it. When the desktop app stops an idle session to free memory and resumes it later, or the engine drops the pane, a board you left open comes back as the session resumes, drawn from its last round.
- The desktop app stops every session idle for a minute or more whenever free memory falls under 5%, counting Windows' commit limit (memory plus page file) as well as free memory. A board that keeps disappearing usually means the commit limit runs short: a larger page file, or fewer heavy processes, keeps sessions running. The mod itself adds about 40 MB of commit per session; each PM asks git and GitHub only about its own project (every project while the board shows them all), asks again about CI GitHub knows nothing of every ten minutes, and redraws the board only when something changed or while it is on screen.

## Development


```bash
claude plugin validate .
claude plugin test .
```

The tests (`tests/pm.test.ts`) run against Claude Code's plugin test host with an in-memory desktop app, disk and `gh`; they need no login or API key. CI runs the same two commands on every push and pull request.

`docs/demo/board.html` draws the README images from made-up data; see [docs/demo/README.md](demo/README.md).

Changes are listed in [CHANGELOG.md](../CHANGELOG.md).
