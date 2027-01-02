/** One of the person's sessions, as the desktop app lists it. */
export type Session = {
  id: string
  title: string
  cwd: string
  isRunning: boolean
  lastActivityAt: string
  isPinned: boolean
  hasOpenPr: boolean
}

export type Sessions = {
  list: Session[]
  fetchedAt: number
  error: string | null
  /** Kept by the process before this one (loadRound): the app was not asked yet, so it does not say who runs now (T-286). */
  isOld?: true
}

/** This chat's last turn that began in this process, whether it still runs, and when it began or ended (T-286, hooks/turns.ts). */
export type TurnNow = { id: string; isOn: boolean; at: number }

/** Where a session's transcript left off, read from list_events for a session that keeps no track. */
export type LastWord = {
  said: string
  isAsking: boolean
  isWaiting: boolean
  /**
   * They end the transcript, no tool call and no prompt after them, and close on a plain delivery line that says done
   * (T-118). Absent when they do not, or nobody looked.
   */
  isDone?: boolean
  /** The session's lastActivityAt when this was read: a newer one reads again. */
  activity: string
  error: string | null
  /** The transcript ends on a turn that ended in error (its `[result] error` line): `said` is then the error's words. */
  isError?: boolean
  /**
   * The status the boards keep for the session while its transcript is read again (T-100): the one they last showed,
   * held by the PM's round for the session's `activity`, as of `at` (the last round that held it). Set by the round
   * alone, and gone once the transcript says or the reads are used up. Only shown: nothing is decided by it.
   */
  held?: { status: string; activity: string; at: number }
}

export type StepStatus = 'pending' | 'in_progress' | 'completed'

export type Step = { content: string; status: StepStatus }

/**
 * A hand-over the PM holds as one to start (Track.pendingHandoffs): `from`, the session it comes from; `others`, the
 * sessions started since that may be for it, which the PM is told of; and `sources`, the sessions known not to be: those
 * there when it was held, and where others of its title come from. Neither settles it by its activity; and once one was
 * started whose id nobody named (`?` in either), no session's does (T-159).
 */
export type PendingHandoff = { title: string; prompt: string; at: number; from?: string; others?: string[]; sources?: string[] }

/** A question of the PM's that is not in the form a card can show (T-308), with what there is to choose: `message` is what a button of wrap_up's would say, `follows` what stands behind a choice in a list. */
export type Asked = {
  text: string
  options: { label: string; message?: string; follows?: string; isRecommended?: boolean }[]
  at: number
  /** Read from its last words, not asked by a tool: one that was asked for sure is never replaced by it. */
  isGuess?: boolean
  /** It stands in the app's own question window, which is open. */
  isInWindow?: boolean
  /** What was open before that window: open again once it closes. */
  waited?: Asked | null
}

/** What a session writes about itself after each change: its task list, its last recap and question. */

export type Track = {
  id: string
  title: string
  cwd: string
  plan: Step[]
  recap: string | null
  ask: string | null
  /**
   * What the PM asks the person in words of its own (T-308): kept over the turns that are not the person's, as its
   * question for a card is in `lastAnswer`. Null while it asks nothing; absent in a record of an older version, and in
   * that of a chat that is not the PM.
   */
  asked?: Asked | null
  lastPrompt: string
  lastAnswer: string
  /** When the last turn ended, ms. */
  turnAt: number
  /**
   * When the last turn that did not end started, ms (T-114): gone once it ends; absent in a track an older mod wrote.
   * Whether it still runs is not said here: a process that was closed leaves it behind (hooks/turns.ts, T-286).
   */
  turnStartedAt?: number
  /** The PM asked with a form no card can show (T-256): it is told with its next turn, once. */
  isFormOff?: boolean
  /** When the task list last changed, ms. */
  planAt: number
  /**
   * The session wrote its whole list into this record (TodoWrite, update_plan's items), if only an empty one (T-134);
   * absent where it has not, or an older mod took it in.
   */
  isListWritten?: boolean
  /** When wrap_up last wrote the recap, ms: a turn that ends after it without its own wrap_up drops it. */
  recapAt?: number
  /** Background commands the session started and has not been notified of yet. */
  background?: BackgroundTask[]
  /** Whether the person left this session's board open (/board, the pane's close): absent while they have not said. */
  isBoardOpen?: boolean
  /** The agents this session (the PM) has handed work to, the latest last. */
  agents?: AgentRecord[]
  /** What the session last reported through the report tool: the board goes by it over the session's words. */
  report?: Report
  /** When the session last reported, ms: a turn that ends after it without its own report drops `report`, not this (T-134). */
  reportAt?: number
  /** The version of the update messages this session's mod takes in (session.receive); absent before it could. */
  inbox?: number
  /**
   * Where the session last stood as far as its PM must hear at once (keyStateOf, T-57): the PM is sent an update only
   * when this enters one of the key states. `turnId`: the turn whose report set it, so that turn's end keeps it and
   * any other turn's end (one after a process that ended mid-turn included) leaves it; absent in a track an older mod
   * wrote.
   */
  keyState?: { state: KeyState | null; turnId?: string }
  /** The name this chat was given as it became the PM, and the one it had (T-230): taken back when it is the PM no more. */
  pmTitle?: { set: string; before: string | null } | null
  /**
   * Whether the last turn ended on an error (turn.complete's reason `error`: a usage limit, an API error), set at every
   * turn's end; absent in a track an older mod wrote. The error's words are in the transcript, not in `lastAnswer`.
   */
  endedInError?: boolean
  /** This chat's last turn ended in error with the plan's quota used up (T-308): when that resets, null where it is not said. */
  outUntil?: number | null
  /** The context its last main-loop turn read (turn.complete's usage), and when: what waking it rewrites (T-48). */
  context?: { tokens: number; at: number }
  /** The size the last compaction left (any trigger: the PM's, /compact, Claude Code's idle compaction), and when. */
  compactedTo?: number
  compactedAt?: number
  /** The PM's last compaction as its card shows it: before, and the context of the first turn after it. */
  compacted?: { before: number; after: number; at: number; isMeasured?: boolean }
  /** The context at which compacting the PM failed every way: not tried again before RETRY_AFTER more. */
  compactFailedAt?: number
  /** The PM was told to hand itself over (compaction failed): when, at what context, and the new PM once it started. */
  selfHandoff?: {
    at: number
    tokens: number
    /** The new PM session, once start_session started it. */
    to?: string
    /** When the PM was first told to hand over (a turn of the person's own: start_session works only there). */
    shownAt?: number
    /** That turn ended without a new PM: the pane's button is the last way left. */
    failedAt?: number
  }
  /** The pane's button wrote `autoCompactWindow` to this settings file: its text before, for an exact undo. */
  autoCompactSet?: { path: string; before: string | null; at: number }
  /** The sessions the PM was woken to ask for hand-over notes, and when (once each). */
  handoffAsked?: Record<string, number>
  /**
   * Hand-overs the app would not start in the turn they came up in: started at the user's next message. `from`: the
   * session the hand-over comes from, when it could be told (T-60); absent in an entry an older mod wrote.
   */
  pendingHandoffs?: PendingHandoff[]
}

/**
 * The states a PM hears of the moment a session enters one (T-57): `verify` work done, waiting for QA (待驗收);
 * `blocked` stuck, or waiting on the user's decision (卡住); `handover` hand-over notes written (交接).
 */
export type KeyState = 'verify' | 'blocked' | 'handover'

/** Where a session's work stands, as it says itself. */
export type ReportStatus = 'done' | 'in_progress' | 'blocked' | 'waiting_user' | 'waiting_ci' | 'waiting_release'

/** A session's own report of its work (the report tool): fields, not words to read. */
export type Report = {
  status: ReportStatus
  summary: string
  delivery?: 'not_needed' | 'released' | 'pending'
  commit?: string
  ci?: string
  next?: string
  /** The file the report's full telling was written to (report tool's `detail`), read by people, not by the PM. */
  detail?: string
}

/**
 * Where an agent's work stands: running; done; verify (it committed in its own worktree, and the PM has not merged
 * the commit yet); decide (it stopped to ask the person something); failed (it failed or was stopped); lost (the PM's
 * process ended while it ran, and it with it); dropped (its work was let go: its work items were dropped after it
 * ended, or the commit it left is gone or on no branch any more).
 */
export type AgentState = 'running' | 'done' | 'verify' | 'decide' | 'failed' | 'lost' | 'dropped'

/**
 * The owner of an open work item that cannot be counted as delivered for want of its record (T-122): why, and whether what
 * is left (an agent's record by the PM before this one) says it handed its work over.
 */
export type HeldOwner = { why: string; hasDelivered: boolean }

/** An agent the PM started with the Agent tool, as the PM's mod follows it (hooks/agents.ts). */
export type AgentRecord = {
  /** The engine's agent id: SendMessage reaches it by this while it runs. */
  id: string
  /** The Agent call's description, led by the work item's code (T-12 …). */
  description: string
  /** The work item it does, from that code; null without one. */
  item: number | null
  /** Its agent type (subagent_type). */
  type: string
  /** The level of the model it runs on (haiku, sonnet, opus, fable), as the engine said; absent in older records (T-182). */
  model?: string
  /** It works in a git worktree of its own. */
  isolated: boolean
  state: AgentState
  startedAt: number
  /**
   * When the PM's SendMessage last set it going again after it had ended (T-96): its current round runs from here, and
   * a detail file not written since is an older round's.
   */
  resumedAt?: number
  endedAt?: number
  /** Its final reply's first line, clipped. */
  result?: string
  /** The file its full account is in: the one it was asked to write, else its final reply saved by the mod. */
  detail?: string
  /** The commit its first line names; else the one found on the branch it left (`isCommitFound`). */
  commit?: string
  /**
   * Its report named no commit, so `commit` was looked for in what it left (T-114): true while that holds commits not
   * merged yet, false once they are. Absent when the report named it, until that commit is merged and changes stay
   * uncommitted beside it: false then.
   */
  isCommitFound?: boolean
  /** How many changes it left in its worktree without a commit (T-114); absent for none, or where git did not say. */
  uncommitted?: number
  /** The worktree it worked in, from its notification. */
  worktree?: { path: string; branch: string }
  tokens?: number
  tools?: number
  durationMs?: number
}

/** What git says of the commit and push a session's words leave: facts stand over words (leftOf). */
export type PushCheck = {
  /** The words it was checked for: other words check again. */
  words: string
  /** The commit the words name, or empty when the folder's HEAD was asked about. */
  sha: string
  /** The named commit, or a clean folder's HEAD, is on a remote branch: nothing left to push. */
  isPushed: boolean
  /** The folder has no uncommitted changes (`git status --porcelain` empty): nothing left to commit. */
  isClean?: boolean
  /** `sha` is the words' own commit (commit 是 …) and is in this repository: on no remote branch, its push is left. */
  isOwn?: boolean
  checkedAt: number
}

/** A command a session runs in the background (run_in_background, or moved there), until its task-notification. */
export type BackgroundTask = {
  id: string
  /** What it runs: the command's description, else the command. */
  label: string
  /** When it started, ms. */
  at: number
}

/** What GitHub says about the CI a session's words left running. */
export type CiCheck = {
  /** The words it was checked for: other words check again. */
  words: string
  /** What was asked: `run 123`, `commit <sha>`; empty when nothing could be named. */
  target: string
  state: 'pending' | 'success' | 'failure' | 'unknown'
  checkedAt: number
}

/** Something the person asked the PM for, kept until it is done. */
export type LedgerItem = {
  id: number
  text: string
  /** The session it was handed to, a `local_…` id, or null while nobody has it. */
  owner: string | null
  status: 'open' | 'done' | 'dropped'
  note: string
  createdAt: number
  updatedAt: number
  /** How it is checked done: what to verify, and how. Absent on items written before QA (docs/design/qa.md). */
  criteria?: string
  /** Its latest QA verdict; a new one replaces it. Absent until one is recorded. */
  qa?: QaRecord
  /** The sessions or agents it was handed over from, oldest first: a session stopped mid-work that gave it up is not waited on. */
  formerOwners?: string[]
  /**
   * When it was last closed (done or dropped), ms; absent while it is open, and on items closed before T-59 kept the
   * time. Edits to a closed item move `updatedAt`, never this.
   */
  closedAt?: number
}

/** One QA verdict on a work item: who checked it (never its owner), when, and why it failed or was skipped. */
export type QaRecord = {
  result: 'pass' | 'fail' | 'skipped'
  /** `agent:<agentId>`, a `local_…` session id, or `user`. */
  by: string
  at: number
  note: string
  /** The project's HEAD commit (short) when the verdict was given, to trace what was checked; absent outside git. */
  commit?: string
}

/** A project's PM and ledger, one file per project. */
export type ProjectFile = {
  key: string
  name: string
  path: string
  pmId: string | null
  isDismissed: boolean
  ledger: LedgerItem[]
  nextId: number
  /** The PM's word on its ended agents (T-74, the ledger's agent_done): one per agent, the latest. */
  agentMarks?: AgentMark[]
  /** The galaxy's phase (T-73): written by every write of the ledger, read by the pane and the web board. */
  cosmos?: Cosmos
  /**
   * The project's releases (T-80): its git tags vX.Y.Z reachable from HEAD, each with its date (ms; a tag's own, else
   * its commit's), oldest first. The core writes them when it draws the board; the pane and the web board read them.
   */
  releases?: { tag: string; at: number }[]
}

/** Why a project cannot be read (T-113): its damaged files, or the one that cannot be opened right now. */
export type ProjectBlocked = { why: 'damaged'; files: string[] } | { why: 'closed'; file: string; reason: string }

/** A damaged project file that a sound copy (`used`) stood in for; `kept`: the name it was put aside under, null while it is in its place. */
export type DamagedFile = { file: string; used: string; kept: string | null; isMods: boolean }

/** What is wrong with a project's data files, for the band and the pane to say (hooks/projectfile.ts words it). */
export type ProjectTrouble = { blocked: ProjectBlocked | null; damaged: DamagedFile[] }

/** A session's status as the boards read it (hooks/sessions.ts statusOf). */
export type Status = 'running' | 'asking' | 'failed' | 'limit' | 'open' | 'unreleased' | 'ci' | 'waiting' | 'done' | 'stale'

/** What is kept of a session the app no longer lists: its record and its last word, as they were when it was last seen. */
export type GoneSession = {
  session: Session
  track: Track | undefined
  word: LastWord | undefined
  /** What it was in the middle of and never said was done: a turn, or work of its own in the background (their names). */
  cut?: { by: 'turn' } | { by: 'background'; tasks: string[] }
}
/** The same with where it stood: the status its record, its words, git and GitHub give; `cut` only where that decides it. */
export type GoneOwner = GoneSession & { status: Status; ci?: CiCheck; push?: PushCheck }

/** The PM marked one of its ended agents done or dropped, at `at` (T-74). */
export type AgentMark = { id: string; state: 'done' | 'dropped'; at: number }

/**
 * The phase of a project's galaxy (T-73): a galaxy while any work item is open, else the singularity. `since`: when it
 * began (0: not known); `lastOpen`: how many items were open on the galaxy's side (after the bang, before the crunch).
 */
export type Cosmos = { phase: 'singularity' | 'galaxy'; since: number; lastOpen: number }

/** This session: its desktop id, its project, whether it is that project's PM. */
export type Me = {
  id: string | null
  title: string
  projectKey: string
  projectName: string
  projectPath: string
  isScratch: boolean
  isPm: boolean
}

/** What a press on the board came to. `topic`: what it is about, so that it goes once that stands otherwise (hooks/notice.ts); absent in one an older mod left. */
export type Outcome = { text: string; topic?: string }
/**
 * The board's one box for them. A failure stays until it is resolved: `others` are the earlier ones still open, `done` what
 * worked since. `isKept`: the mod's own saving is about to load it anew, and what is open stays through that.
 */
export type Notice = Outcome & { tone: 'good' | 'bad'; others?: Outcome[]; done?: Outcome; isKept?: boolean }

export type Scope = 'project' | 'all'

/**
 * Why one-click setup stopped (hooks/setup.ts): offline, the host's network policy refused the release, the download
 * failed (or was too big), the file did not match SHA256SUMS, no program for this computer, not a git project, init or
 * uninstall did not finish. T-164: no git that works here, git did not say whether this is a git project, this computer
 * would not let the checked program run.
 */
export type SetupError = 'offline' | 'blocked' | 'notReady' | 'notReadyRemove' | 'download' | 'checksum' | 'unread' | 'platform' | 'notGit' | 'noGit' | 'gitUnclear' | 'cannotRun' | 'init' | 'remove' | 'log'

/**
 * One-click setup for this session's project (T-51): unknown until checked; fetching (getting and checking the core's
 * program, then reading init's list); ready (the list is shown, 設定 waits); applying (init --yes); done (set up in this
 * session); set (set up before); removing (uninstall --yes); removed (set up once, and not any more: nothing is got
 * ready before a press, T-167); failed.
 */
export type Setup = {
  phase: 'unknown' | 'fetching' | 'ready' | 'applying' | 'done' | 'set' | 'removing' | 'removed' | 'failed'
  /** The project (its key) it stands for. */
  project: string
  /** What init would change, one line each, and its notes, as `init --json` lists them. */
  changes: string[]
  notes: string[]
  error: SetupError | null
  /**
   * With error 'notReady' or 'notReadyRemove' (T-206): the version whose files GitHub does not have yet, whether it was
   * asked for often enough, and, for a minute, when a press last looked.
   */
  notReady?: { version: string; isGivenUp: boolean; askedAt?: number }
  /** What init or uninstall could not do, as it says it. */
  failed: string[]
  /** It is 移除設定 that is under way, or that did not finish (T-251), whatever `error` says of why. */
  isRemoval?: boolean
  /** The person hid the card for this session. */
  isHidden?: boolean
  /** While curl downloads the program: its version, and its size as the release lists it (null: not known). */
  download?: { version: string; bytes: number | null }
  /** Once ready: the checked program's version and size. */
  checked?: { version: string; bytes: number | null }
  /** A first setup is done in this window: its tools are there once Claude was quit and opened again (T-285). */
  needsRestart?: boolean
  /** Set up by an older core than this mod (T-74): 更新 gets `to`'s program and runs its init. */
  upgrade?: { from: string; to: string }
  /** What stood in the way of `upgrade` when it was last asked for, while the card was put off (T-251): said once it is called back. */
  trouble?: SetupError
  /**
   * What the person has to agree to before `upgrade` is made, as `project-pm update` lists it (T-137): shown until 仍要更新
   * or 先不要. Without `upgrade`: what of the person's own a first setup writes over, as `init --json` lists it (T-141).
   */
  asks?: string[]
  /** What is under way while `fetching`, `applying` or `removing` (T-135): `id` names it, `at` is when its last step began, `isInit` whether that is init (or uninstall) itself. */
  run?: { id: number; at: number; isInit?: boolean }
  /** `upgrade` was made by the automatic update (T-125), not by a press. */
  isAuto?: boolean
  /** Once set up before: the core's version its settings start. */
  version?: string
}

/**
 * An automatic update of this session's project (T-125, hooks/autoupdate.ts): downloading; waiting (checked, until this
 * chat's turn has ended, or what `lines` say is over); applying; ask (the person has to agree to `lines` first); failed.
 * applying, ask and failed are kept in the mod's store, for every window.
 */
export type AutoUpdate = {
  project: string
  from: string
  to: string
  state: 'downloading' | 'waiting' | 'applying' | 'ask' | 'failed'
  /** `waiting` for what `lines` say (a record that cannot be read, say), and not for this chat's turn to end. */
  isHeld?: true
  /** `isHeld` by what ends by itself (another window at the setup, a push that runs): nobody has to see to it. */
  isPassing?: true
  /** When it began, ms. */
  at: number
  /** Why it failed; null for one that ran while the project is older by the log all the same: it is not run again for this version. */
  error: SetupError | null
  lines: string[]
  /** How many tries of this version did not work, and when the next is due. */
  tries: number
  nextAt: number
  /** The download's size, as the release lists it (null: not known). */
  bytes: number | null
}

/**
 * What the board's "Usage and power" area says (T-159, hooks/meter.ts): facts alone, for whatever draws them. What could
 * not be read is null, or missing from its list; never 0.
 */
export type Meter = {
  /** The account's quota windows (`five_hour`, `seven_day`): the percent used, and when each resets, ms. */
  limits: { kind: 'five_hour' | 'seven_day'; percent: number; resetsAt: number | null }[]
  /** When they were last read, ms (to within ten minutes: hooks/meter.ts): the band draws them long after the board closed. */
  limitsAt: number | null
  /** The battery's charge, and whether the computer is plugged in (null: it does not say). */
  battery: { percent: number; isPluggedIn: boolean | null } | null
  /** Which way the charge went over the last `minutes`, by how many percent (power.ts trendOf); null, or missing: not known. */
  trend?: { kind: 'falling' | 'rising' | 'steady'; change: number; minutes: number } | null
  /** When the computer was last looked at, ms: what is said of it holds for a while alone (power.ts isRecent). */
  lookedAt: number | null
  /** How much of the whole processor Claude's processes used between the last two looks, 0 to 100. */
  cpu: number | null
  /** Power-saving mode (the person's choice, else on where there is a battery), whether it holds new dispatches now, and when the person let the next one through (null: not). */
  isSaving: boolean
  isHeld: boolean
  passedAt: number | null
  /** Where the project's last 7 days went, an estimate: whole percents, `reread` the share spent reading the context again. */
  rows: { kind: 'item' | 'pm' | 'other'; id?: number; percent: number; reread: number }[]
  /** What the records prove of why the largest is the largest; null for nothing. */
  why: { kind: 'item' | 'pm'; id?: number; fails: number; reread: number } | null
  /** The records are being read for the first time. */
  isReading: boolean
}

/** A newer version of this plugin is out (T-169, hooks/newversion.ts): `latest`, and `current`, the one in use. */
export type NewVersion = { latest: string; current: string }

/** Its update steps are open on the card: which of the two texts was copied last (null: neither yet), and whether that worked. */
export type UpdateSteps = { copied: 'ask' | 'commands' | null; isCopied: boolean }

/** Git no longer runs the push check init put in (T-107): no hook where it takes them from, or another program's, of which that cannot be told. */
export type LostCheck = { state: 'missing'; folder: string } | { state: 'unsure'; file: string }

declare module 'claude-code' {
  interface PluginState {
    'project-pm': {
      me: Me | null
      sessions: Sessions
      tracks: Record<string, Track>
      lastWords: Record<string, LastWord>
      ciChecks: Record<string, CiCheck>
      pushChecks: Record<string, PushCheck>
      projects: Record<string, ProjectFile>
      /** What is wrong with a project's data files, by project (T-113); none for a sound one. */
      troubles: Record<string, ProjectTrouble>
      /** The projects where git no longer runs the push check, or that cannot be told (T-150); none where it does. */
      lostChecks: Record<string, LostCheck>
      /** The records of the agents are an earlier process's and were not looked at yet (T-286). */
      isAgentsUnsure: boolean
      /** When the person last asked the PM to carry on (T-286); 0 for never. */
      continueAt: number
      /** This chat's last turn in this process (T-286); null before its first. */
      turnNow: TurnNow | null
      /** When this process began (T-286); 0 where that is not known. */
      processAt: number
      /** The owners of open work items the app no longer lists, as they last stood (T-114). */
      goneOwners: Record<string, GoneOwner>
      scope: Scope
      confirm: string | null
      busy: string | null
      notice: Notice | null
      isBandHidden: boolean
      /** The board's page on show: `work`, `usage` or `settings` (T-179); anything else is read as `work`. */
      paneTab: string
      /** The folded lists that are open, each `waiting:` or `others:` and its project's key (T-179); closed at first. */
      openFolds: string[]
      /** The one row that is open to its details: a work item, a session or an agent (T-179). */
      openRow: string | null
      /** The PM's band shows the creature large, with its growth and its body (T-179); small at first. */
      isBandOpen: boolean
      /** A report's detail file shown open on its card: the session and the file's text. */
      detailShown: { id: string; text: string } | null
      /** The PM's agents, as its track holds them: drawn on its board. */
      agents: AgentRecord[]
      /** The owners of open work items whose record is missing, or cannot be read, yet that may not have delivered (T-122, T-126), by heldKey. */
      heldOwners: Record<string, HeldOwner>
      /** The pane's "Open in browser" button is at work (T-45). */
      webOpening: boolean
      /** The core is not installed: the pane shows how to install it (T-45). */
      webHelp: boolean
      /** The desktop app's live context of running sessions (get_usage), by session id (T-48). */
      liveContext: Record<string, { tokens: number; at: number }>
      /** The sessions this one started of late, for the hand-overs it holds of the same titles (T-159). */
      startedLately: { title: string; id: string }[]
      /** One-click setup of the core for this project (T-51). */
      setup: Setup
      /** Its automatic update, where one is under way or stopped (T-125). */
      autoUpdate: AutoUpdate | null
      /** The board's usage and power (T-159). */
      meter: Meter
      /** A newer version of this plugin, to be told of at the top of the board (T-169); null for none. */
      newVersion: NewVersion | null
      /** How to update to it, open on that card; null while closed. */
      updateSteps: UpdateSteps | null
      /** What was pressed on a question's card, by the question as it was drawn (hooks/askcard.tsx). */
      presses: Record<string, { label: string; isFailed: boolean }>
    }
  }
}
