# project-pm

[English](README.md)

給 Claude Code 用的 PM：一份交辦清單、結案和 push 之前的驗收檢查，以及一張看得到每個 Session 進度的看板。它是一個 MCP server（MCP 是 Claude Code 接上額外工具的方式）。

這份說明是給 **Claude Code 命令列版**的（要用 Antigravity 請看[這裡](../docs/antigravity.zh-TW.md)）。不需要 Node.js：下載一個程式，執行一次就好。

## 安裝

開始之前：電腦要裝好 [git](https://git-scm.com)，專案的資料夾也要是 git 專案（git repo）。還不是的話，在那個資料夾裡跟 Claude Code 說：「請把這個資料夾變成 git 專案。」

### 1. 下載

到專案的 [Releases 頁面](https://github.com/AudiChang-hub/claude-project-pm/releases)，下載符合你電腦的檔案：

| 電腦 | 檔案 |
| --- | --- |
| Windows | `project-pm-windows-x64.exe` |
| Apple 晶片的 Mac（M1 以後） | `project-pm-macos-arm64` |
| Intel 晶片的 Mac | `project-pm-macos-x64` |
| Linux | `project-pm-linux-x64` 或 `project-pm-linux-arm64` |

只從這個頁面下載。要確認檔案是真的，把它的 SHA-256 和同一頁 `SHA256SUMS` 裡對應的那一行比對：

- Windows（PowerShell）：`Get-FileHash .\project-pm-windows-x64.exe`
- Mac：`shasum -a 256 project-pm-macos-arm64`
- Linux：`sha256sum project-pm-linux-x64`

程式裡包含 Node.js；Node.js 的授權條款在同一頁的 `node-v<版本>-LICENSE.txt`。

### 2. 第一次執行時放行

**為什麼電腦會警告：** 這個程式沒有程式碼簽章。簽章憑證每年都要付費，這個專案免費，所以沒有買。警告不代表程式有問題，只代表系統不知道是誰做的；所以第 1 步的比對很重要。

- **Windows：** 瀏覽器可能說這個檔案「不常下載」，請選「保留」。從檔案總管點兩下時若出現「Windows 已保護您的電腦」，按「其他資訊」→「仍要執行」。從終端機執行不一定會跳出這個視窗。*Windows 從網路下載後的放行步驟還沒實際驗證過；程式本身已經在 Windows 上執行過。*
  - 如果開著「**智慧型應用程式控制**」（Smart App Control），Windows 可能直接擋下、沒有放行按鈕。目前沒有其他方式可以執行：可以替代的 npm 版還沒推出（見下面）。不需要為此關掉這項保護。
- **Mac：** 可能出現「無法打開，因為 Apple 無法檢查是否包含惡意軟體」。打開「系統設定」→「隱私權與安全性」，捲到最下面按「仍要打開」。或在終端機執行 `xattr -d com.apple.quarantine project-pm-macos-arm64`，這一行只是拿掉這個檔案「從網路下載」的標記。*Mac 的放行步驟還沒有在實機上驗證過。*
- **Linux：** 不會警告，但檔案還不能執行：`chmod +x project-pm-linux-x64`。

### 3. 設定專案

把下載的檔案放進專案的資料夾（要是 git repo），在那個資料夾打開終端機，執行：

```
./project-pm-windows-x64.exe init
```

（換成你的檔名）。它會列出打算改的每個檔，**但不會改**。如果你在之前設定過之後（不論在這個專案還是別的專案）改過 Project PM 自己的設定，例如替 `project-pm` MCP 伺服器加了 `env` 或參數、改了它的 hook 的 `timeout`，清單最後會列出哪些改動會被蓋掉，以及備份在哪裡。確認沒問題後，加上 `--yes` 再執行一次，這也代表同意蓋掉那些改動。加 `--ci` 會一併加入 GitHub Actions 的品質檢查。

**設定完成後，請先把下載的檔案從專案資料夾刪掉，再 commit。** 不刪的話，它會進 git 紀錄，而且 Mac 和 Linux 的檔案超過 GitHub 單檔 100 MB 的上限，push 會被拒。這個檔案已經用不到了：`init --yes` 會把程式複製到 `~/.project-pm/bin/`，所有設定都指向那份複本。`init` 不改 PATH、不安裝其他東西，也不需要系統管理員權限。

要把舊版設定好的專案更新到新版：在同一個資料夾執行新版的 `init --yes`（桌面版看板的**更新**按鈕做的就是這件事）。任何一步失敗，這次的每一項改動都會還原，舊版的設定照常可以用。更新後請重新開啟已經開著的 Claude Code Session：重新開啟之前它們還是用舊版核心，看板會在「需要處理」最上面提醒。

## 會改哪些東西

- Claude Code 的 MCP 設定（`claude mcp add --scope user project-pm`），以及 `~/.claude/settings.json` 裡的 hook（hook 是 Claude Code 在固定時機自動執行的指令，例如你送出訊息時；這幾個是讓看板知道每個 Session 做到哪裡）。
- 專案 `CLAUDE.md` 的一個段落（沒有就建立）。v1.0 裝的會寫在 `AGENTS.md`，下次執行 `init` 時搬進 `CLAUDE.md`；不論哪一版裝的，`uninstall` 都會把兩個檔還原。
- Skill：`~/.claude/skills/project-pm/SKILL.md`。
- git 的 `pre-push` hook（每次 `git push` 之前 git 會先執行的檢查）：commit 驗收過才能 push。在你自己的終端機執行 `git pm skip "<理由>"` 可以明確略過這一次，理由會記在看板上。這個指令在 Claude Code 的 Session 裡會被拒絕；也可以請 PM 記錄略過。
- 選填（`--ci`）：`.github/workflows/project-pm-qa.yml`。
- 每個專案一次：舊版核心結案、沒有記下結案時間的工作項目，用最後更新時間補上，寫入前先把專案檔備份到 `~/.project-pm/backups/<時間>/`。只補這個專案，其他專案等在那裡執行 `init` 時再補。這一項不記在下面的 install-log，`uninstall` 也不會改回；要還原請用備份。

如果你在 GitHub 上設了分支保護，要求檢查通過才能 merge，請把這份 workflow 加的**兩個**檢查都設成必要：**Project PM 品質檢查**和**不能公開的詞**（掃描你放在 `BLOCKED_TERMS` secret 裡的詞）。這是兩個分開的檢查，只把第一個設成必要的話，詞的掃描沒過還是能 merge。（workflow 是英文版時，名稱是 **Project PM QA** 和 **Words that must stay private**。）

每一項都記在 `~/.project-pm/install-log.json`。

## 移除

請在專案的資料夾裡執行，也就是當初執行 `init` 的那個資料夾：

```
~/.project-pm/bin/project-pm-1.1.0 uninstall --yes
```

（Windows 是 `project-pm-1.1.0.exe`；檔名帶的是你安裝的版號）。每個檔都會回到安裝前的樣子。`uninstall --hooks` 只移除 git hook。好幾個專案共用同一個 git hooks 資料夾（`core.hooksPath`）時，hook 會留到最後一個用它的專案移除為止，`uninstall` 會寫出來；已經移除的專案，push 不會再被它檢查。

## npm 版（之後提供）

給有 Node.js 20 以上的開發者用的 npm 版已經規劃，但**還沒推出**：目前沒有任何版本發到 npm。如果在 npm 上看到名叫 `project-pm` 的套件，那不是我們的，請不要安裝，也不要用 `npx` 執行。目前請用上面的執行檔。`init` 不會把 `npx` 指令寫進你的設定，一律寫程式的完整路徑。

## 已知限制

- 程式沒有程式碼簽章（見上面）。Windows 開著「智慧型應用程式控制」時可能直接擋下，目前沒有其他方式可以執行；npm 版要之後的版本才推出。
- Project PM 還沒有發到 npm。
- 開發準則檔會擋住 AI 用編輯工具去改。繞過這道擋的修改（用指令改、其他 Session 改、你自己用編輯器改），以及準則設定被改（`git rm` 準則檔、改了 `.project-pm.json`、關掉準則），只會在事後被發現，列在看板的「需要處理」；Project PM 不會自動把檔案改回去。要還原的話，警告裡會附上 `~/.project-pm/guidelines/copies/` 裡的唯讀備份，是你上一次說話時這個檔的內容，請 AI 把它複製回去。抓不到的情況：故意繞過偵測的修改，以及背景指令在一輪結束後、你下一次說話前做的修改。
- Windows 從網路下載後的放行步驟（SmartScreen）還沒實際驗證過。程式本身在 Windows 上建置後實際執行過。
- Mac 的放行步驟沒有在實機驗證過。Mac 版程式本身有在 GitHub 的 Mac 機器上建置並跑過測試。
- 好幾個專案共用一個 git hooks 資料夾（`core.hooksPath`）時：最後一個專案移除設定，檢查才會拿掉；資料夾可能只是磁碟沒接上的專案，也算在內。以下情況分不出是磁碟沒接上，還是專案已經刪除：專案直接放在 `/mnt`、`/media`、`/run/media` 或 `/Volumes` 底下、在 Linux 上 autofs 連不上的網路磁碟裡，或紀錄的路徑經過 `/Volumes/Macintosh HD`。這時檢查可能會為了已經不在的專案留著。要拿掉的話，先接上磁碟；或在原來的位置建一個同名的資料夾，在裡面執行 `git init`，再執行 `project-pm uninstall --yes`，然後刪掉那個資料夾。
- Linux 上，路徑只差大小寫的兩個專案資料夾（例如 `Acme` 和 `acme`）會被當成同一個專案：共用同一份交辦清單、PM 和驗收紀錄；移除其中一個的設定，兩個的設定會一起拿掉，另一個的 push 也不再檢查。請把資料夾取成大小寫以外也不同的名字。如果兩個的設定已經一起被移除，在還要用的那個資料夾重新設定就好。
