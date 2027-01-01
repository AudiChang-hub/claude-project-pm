using System;
using System.Globalization;

namespace ProjectPm.Setup
{
    /// <summary>What the window says: Chinese on a Chinese Windows, English on any other.</summary>
    public class Texts
    {
        public readonly bool Chinese;
        public Texts(bool chinese) { Chinese = chinese; }
        public static Texts ForWindows() { return new Texts(CultureInfo.CurrentUICulture.Name.StartsWith("zh", StringComparison.OrdinalIgnoreCase)); }

        public string Say(string chinese, string english) { return Chinese ? chinese : english; }

        public string Title { get { return Say("Project PM 安裝", "Project PM Setup"); } }
        public string Close { get { return Say("關閉", "Close"); } }
        public string Cancel { get { return Say("取消", "Cancel"); } }
        /// <summary>What the person says to Antigravity to begin.</summary>
        public string Sentence { get { return Say("請當這個專案的 PM", "Be the PM for this project"); } }

        /// <summary>What happened, and what to do.</summary>
        public string[] About(SetupException e)
        {
            switch (e.Problem)
            {
                case Problem.InUse:
                    return new[] { Say("外掛的檔案正在使用中，沒辦法更換。", "The plugin's files are in use, so they could not be changed."), Say("請關閉 Antigravity，再按「再試一次」。", "Close Antigravity, then press Try again.") };
                case Problem.Denied:
                    return new[] { Say("Windows 不讓這個程式寫入外掛資料夾。", "Windows did not let this program write to the plugin folder."), Say("請關閉 Antigravity 再試一次；如果有防毒軟體擋住，請先看它的通知。", "Close Antigravity and try again. If your antivirus blocked it, look at its message first.") };
                case Problem.DiskFull:
                    return new[] { Say("磁碟空間不夠。", "The disk is full."), Say("清出一些空間，再按「再試一次」。", "Free some space, then press Try again.") };
                case Problem.Damaged:
                    return new[] { Say("這個安裝檔不完整，可能是下載時斷了。", "This installer is damaged; the download may have been cut short."), Say("請重新下載一次，再打開新的檔案。", "Download it again and open the new file.") };
                case Problem.Linked:
                    return new[] { Say("這個位置是連到別處的捷徑資料夾，為了不動到別處的檔案，沒有繼續：", "This place is a link to another folder. To leave the files there alone, nothing was done:"), e.Detail };
                case Problem.NotOurs:
                    return new[] { Say("已經有一個同名的資料夾，但不是這個安裝程式放的，所以沒有動它：", "There is already a folder by this name that this installer did not make, so it was left alone:"), e.Detail + "\n" + Say("確定不需要它時，把它移到別處或改名，再試一次。", "If you do not need it, move or rename it, then try again.") };
                case Problem.Newer:
                    return new[] { Say("已經裝了比較新的版本 " + e.Detail + "。", "A newer version, " + e.Detail + ", is already installed."), Say("不用做任何事。", "There is nothing to do.") };
                case Problem.NoAntigravity:
                    return new[] { Say("這台電腦上找不到 Antigravity。", "Antigravity was not found on this computer."), Say("先安裝 Antigravity 並打開一次，再回來安裝。", "Install Antigravity and open it once, then come back.") };
                case Problem.Busy:
                    return new[] { Say("另一個安裝視窗或外掛更新正在進行。", "Another installer window, or an update of the plugin, is at work."), Say("等它完成，再按「再試一次」。", "Wait until it is done, then press Try again.") };
                default:
                    return new[] { Say("發生沒有預期的問題：", "Something unexpected happened:") + " " + e.Detail, Say("請再試一次；還是不行的話，關閉 Antigravity 後再試。", "Try again. If it still fails, close Antigravity and try once more.") };
            }
        }
    }
}
