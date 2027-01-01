using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Threading;
using System.Windows;
using System.Windows.Automation;
using System.Windows.Automation.Peers;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Interop;
using System.Windows.Markup;
using System.Windows.Media;
using System.Windows.Shapes;
using System.Windows.Shell;
using System.Windows.Threading;
using Microsoft.Win32;
using Path = System.Windows.Shapes.Path;

namespace ProjectPm.Setup
{
    /// <summary>The window. It shows one screen at a time; what is done to the disk is Engine's, on a thread of its own.</summary>
    public class Wizard : Window
    {
        const string GitPage = "https://git-scm.com/download/win";
        const string LatestPage = "https://github.com/AudiChang-hub/claude-project-pm/releases/latest";
        const string AntigravityPage = "https://antigravity.google/download";

        readonly Engine engine;
        readonly byte[] zip;
        readonly string version;
        readonly Texts texts;
        readonly double scale;
        readonly Grid body = new Grid();
        /// <summary>Opens a page or a program; the tests listen here instead.</summary>
        internal Action<string> Open = target => Process.Start(new ProcessStartInfo(target) { UseShellExecute = true });
        /// <summary>The name of the screen that is shown.</summary>
        internal string Screen = "";
        bool working;
        Found found = new Found();
        ProgressBar bar;
        TextBlock[] marks;

        public Wizard(Engine engine, byte[] zip, string version, Texts texts, double textScale)
        {
            this.engine = engine;
            this.zip = zip;
            this.version = version;
            this.texts = texts;
            scale = Math.Max(1, Math.Min(2.25, textScale));
            Title = texts.Title;
            WindowStyle = WindowStyle.None;
            ResizeMode = ResizeMode.CanMinimize;
            WindowStartupLocation = WindowStartupLocation.CenterScreen;
            var area = SystemParameters.WorkArea;
            Width = Math.Min(450 * scale, area.Width);
            Height = Math.Min(454 * scale, area.Height);
            UseLayoutRounding = true;
            FontFamily = new FontFamily("Segoe UI, Microsoft JhengHei UI, Microsoft JhengHei");
            FontSize = 15;
            Language = XmlLanguage.GetLanguage(texts.Chinese ? "zh-TW" : "en-US");
            TextOptions.SetTextFormattingMode(this, TextFormattingMode.Ideal);
            WindowChrome.SetWindowChrome(this, new WindowChrome { CaptionHeight = 36 * scale, ResizeBorderThickness = new Thickness(0), GlassFrameThickness = new Thickness(0, 0, 0, 1), CornerRadius = new CornerRadius(0), UseAeroCaptionButtons = false });
            using (var look = typeof(Wizard).Assembly.GetManifestResourceStream("Look.xaml")) Resources.MergedDictionaries.Add((ResourceDictionary)XamlReader.Load(look));
            Colours(SystemParameters.HighContrast);
            SystemParameters.StaticPropertyChanged += (_, e) => { if (e.PropertyName == "HighContrast") Dispatcher.BeginInvoke(new Action(() => Colours(SystemParameters.HighContrast))); };
            Content = Frame();
            PreviewKeyDown += (_, e) => { if (e.Key == Key.Escape && !working) { e.Handled = true; Close(); } };
            // While files are being changed the window stays: it takes seconds, and closing would only look like stopping.
            Closing += (_, e) => { if (working) e.Cancel = true; };
            SourceInitialized += (_, e) =>
            {
                // Rounded corners where Windows has them (11).
                var round = 2;
                try { DwmSetWindowAttribute(new WindowInteropHelper(this).Handle, 33, ref round, 4); }
                catch (DllNotFoundException) { }
            };
        }

        [DllImport("dwmapi.dll")]
        static extern int DwmSetWindowAttribute(IntPtr window, int attribute, ref int value, int size);

        /// <summary>Settings > Accessibility > Text size, 1 to 2.25.</summary>
        public static double TextScale()
        {
            try
            {
                using (var key = Registry.CurrentUser.OpenSubKey(@"Software\Microsoft\Accessibility"))
                {
                    var said = key == null ? null : key.GetValue("TextScaleFactor");
                    return said is int ? (int)said / 100.0 : 1;
                }
            }
            catch (Exception e)
            {
                if (e is IOException || e is UnauthorizedAccessException || e is System.Security.SecurityException) return 1;
                throw;
            }
        }

        // ---- How it looks

        internal void Colours(bool contrast)
        {
            Action<string, Color, Color> set = (name, colour, system) => Resources[name] = new SolidColorBrush(contrast ? system : colour);
            Func<byte, Color> blue = share => Color.FromArgb(share, 130, 165, 255);
            set("Ink", Color.FromRgb(0xea, 0xf0, 0xff), SystemColors.WindowTextColor);
            set("Soft", Color.FromRgb(0xc6, 0xd0, 0xe9), SystemColors.WindowTextColor);
            set("Dim", Color.FromRgb(0x97, 0xa4, 0xc4), SystemColors.WindowTextColor);
            set("Lime", Color.FromRgb(0xc4, 0xf5, 0x50), SystemColors.HighlightColor);
            set("LimeHover", Color.FromRgb(0xd6, 0xff, 0x6e), SystemColors.HighlightColor);
            set("OnLime", Color.FromRgb(0x10, 0x18, 0x0a), SystemColors.HighlightTextColor);
            set("Violet", Color.FromRgb(0xbb, 0xa6, 0xff), SystemColors.WindowTextColor);
            set("Green", Color.FromRgb(0x4c, 0xd3, 0x87), SystemColors.WindowTextColor);
            set("Amber", Color.FromRgb(0xf5, 0xb4, 0x4a), SystemColors.WindowTextColor);
            set("Line", blue(46), SystemColors.WindowTextColor);
            set("Track", blue(41), SystemColors.GrayTextColor);
            set("Hover", blue(28), SystemColors.WindowColor);
            set("Panel", blue(15), SystemColors.WindowColor);
            set("Back", Color.FromRgb(0x0b, 0x11, 0x20), SystemColors.WindowColor);
            set("Bar", Color.FromRgb(0x07, 0x0b, 0x15), SystemColors.WindowColor);
            Resources["Glow"] = contrast ? Visibility.Collapsed : Visibility.Visible;
        }

        static T Coloured<T>(T element, DependencyProperty property, string brush) where T : FrameworkElement
        {
            element.SetResourceReference(property, brush);
            return element;
        }

        FrameworkElement Frame()
        {
            var all = new Grid();
            all.RowDefinitions.Add(new RowDefinition { Height = new GridLength(36) });
            all.RowDefinitions.Add(new RowDefinition());
            Coloured(all, Panel.BackgroundProperty, "Back");

            foreach (var glow in new[] {
                new { X = 1.0, Y = 0.0, Width = 420.0, Colour = Color.FromArgb(43, 155, 125, 255), H = HorizontalAlignment.Right, V = VerticalAlignment.Top },
                new { X = 0.0, Y = 1.0, Width = 360.0, Colour = Color.FromArgb(23, 63, 224, 255), H = HorizontalAlignment.Left, V = VerticalAlignment.Bottom } })
            {
                var corner = new Point(glow.X, glow.Y);
                var none = Color.FromArgb(0, glow.Colour.R, glow.Colour.G, glow.Colour.B);
                var light = new Rectangle { Width = glow.Width, Height = 200, HorizontalAlignment = glow.H, VerticalAlignment = glow.V, IsHitTestVisible = false, Fill = new RadialGradientBrush(glow.Colour, none) { Center = corner, GradientOrigin = corner, RadiusX = 1, RadiusY = 1 } };
                light.SetResourceReference(VisibilityProperty, "Glow");
                Grid.SetRow(light, 1);
                all.Children.Add(light);
            }

            var bar = Coloured(new DockPanel { LastChildFill = true }, Panel.BackgroundProperty, "Bar");
            var close = new Button { Content = new Path { Data = Geometry.Parse("M0,0 L10,10 M10,0 L0,10"), StrokeThickness = 1.2, Width = 10, Height = 10 }, Padding = new Thickness(15, 0, 15, 0), IsCancel = false, Name = "CloseWindow" };
            ((Path)close.Content).SetResourceReference(Shape.StrokeProperty, "Dim");
            close.SetResourceReference(StyleProperty, "Text");
            close.Click += (_, e) => Close();
            AutomationProperties.SetName(close, texts.Close);
            close.ToolTip = texts.Close;
            KeyboardNavigation.SetTabIndex(close, 100);
            WindowChrome.SetIsHitTestVisibleInChrome(close, true);
            DockPanel.SetDock(close, Dock.Right);
            bar.Children.Add(close);
            bar.Children.Add(Coloured(new TextBlock { Text = texts.Title, FontSize = 12.5, VerticalAlignment = VerticalAlignment.Center, Margin = new Thickness(14, 0, 0, 0) }, TextBlock.ForegroundProperty, "Dim"));
            all.Children.Add(bar);
            Grid.SetRow(body, 1);
            all.Children.Add(body);
            all.LayoutTransform = new ScaleTransform(scale, scale);
            return Coloured(Coloured(new Border { BorderThickness = new Thickness(1), Child = all }, Border.BorderBrushProperty, "Line"), Border.BackgroundProperty, "Back");
        }

        TextBlock Words(string text, string brush = "Ink", double size = 15, bool strong = false)
        {
            return Coloured(new TextBlock { Text = text, FontSize = size, FontWeight = strong ? FontWeights.SemiBold : FontWeights.Normal, TextWrapping = TextWrapping.Wrap }, TextBlock.ForegroundProperty, brush);
        }

        FrameworkElement Logo()
        {
            var logo = new Canvas { Width = 42, Height = 37, HorizontalAlignment = HorizontalAlignment.Left, Margin = new Thickness(0, 0, 0, 14) };
            logo.Children.Add(Coloured(new Path { Data = Geometry.Parse("F0 M10.5,0 L31.5,0 42,18.5 31.5,37 10.5,37 0,18.5Z M12.6,2.96 L2.94,18.5 12.6,34.04 29.4,34.04 39.06,18.5 29.4,2.96Z") }, Shape.FillProperty, "Lime"));
            logo.Children.Add(Coloured(new Path { Data = Geometry.Parse("M21,11 L29,25 13,25Z") }, Shape.FillProperty, "Violet"));
            return logo;
        }

        /// <summary>A line of the list: a mark, what it says, and smaller words or a button under it.</summary>
        FrameworkElement Line(string mark, string brush, string text, bool strong = false, string small = null, params Button[] buttons)
        {
            var row = new Grid { Margin = new Thickness(0, 0, 0, 9) };
            row.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(22) });
            row.ColumnDefinitions.Add(new ColumnDefinition());
            var sign = Words(mark, brush);
            row.Children.Add(sign);
            var right = new StackPanel();
            right.Children.Add(Words(text, "Ink", 15, strong));
            if (small != null) right.Children.Add(Words(small, "Dim", 13));
            if (buttons.Length > 0)
            {
                var side = new WrapPanel { Margin = new Thickness(-8, 2, 0, 0) };
                foreach (var one in buttons) side.Children.Add(one);
                right.Children.Add(side);
            }
            Grid.SetColumn(right, 1);
            row.Children.Add(right);
            return row;
        }

        /// <summary>A step of what to do next: its number in a ring, what to do, and what belongs to it.</summary>
        FrameworkElement Step(string number, params FrameworkElement[] under)
        {
            var row = new Grid { Margin = new Thickness(0, 0, 0, 18) };
            row.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(42) });
            row.ColumnDefinitions.Add(new ColumnDefinition());
            var sign = Words(number, "Lime", 15, true);
            sign.HorizontalAlignment = HorizontalAlignment.Center;
            sign.VerticalAlignment = VerticalAlignment.Center;
            row.Children.Add(Coloured(new Border { Width = 28, Height = 28, CornerRadius = new CornerRadius(14), BorderThickness = new Thickness(1.5), HorizontalAlignment = HorizontalAlignment.Left, VerticalAlignment = VerticalAlignment.Top, Child = sign }, Border.BorderBrushProperty, "Lime"));
            var right = new StackPanel();
            foreach (var one in under) right.Children.Add(one);
            Grid.SetColumn(right, 1);
            row.Children.Add(right);
            return row;
        }

        Button Press(string name, string text, string style, Action act)
        {
            var button = new Button { Name = name, Content = new TextBlock { Text = text }, Margin = new Thickness(style == "Text" ? 0 : 10, 0, 0, 0), IsDefault = style == "Go" };
            button.SetResourceReference(StyleProperty, style);
            AutomationProperties.SetName(button, text);
            button.Click += (_, e) => act();
            return button;
        }

        /// <summary>Shows a screen: the title, what is under it, and the buttons at the foot. The focus goes to `first`, or the last button.</summary>
        void Show(string name, string title, string under, IEnumerable<FrameworkElement> list, string foot, Button first, params Button[] buttons)
        {
            Screen = name;
            var stack = new StackPanel();
            stack.Children.Add(Logo());
            var head = Words(title, "Ink", 23, true);
            head.FontFamily = new FontFamily("Bahnschrift, Microsoft JhengHei UI, Microsoft JhengHei");
            head.Margin = new Thickness(0, 0, 0, 6);
            stack.Children.Add(head);
            if (under != null) stack.Children.Add(Words(under, "Soft"));
            var lines = new StackPanel { Margin = new Thickness(0, 16, 0, 0) };
            foreach (var one in list) lines.Children.Add(one);
            stack.Children.Add(lines);

            var bottom = new DockPanel { Margin = new Thickness(0, 10, 0, 0), LastChildFill = true };
            var row = new StackPanel { Orientation = Orientation.Horizontal };
            foreach (var one in buttons) row.Children.Add(one);
            DockPanel.SetDock(row, Dock.Right);
            bottom.Children.Add(row);
            var left = Words(foot ?? "", "Dim", 13);
            left.VerticalAlignment = VerticalAlignment.Center;
            bottom.Children.Add(left);

            var all = new DockPanel { Margin = new Thickness(28, 26, 28, 24) };
            DockPanel.SetDock(bottom, Dock.Bottom);
            all.Children.Add(bottom);
            all.Children.Add(new ScrollViewer { Content = stack, VerticalScrollBarVisibility = ScrollBarVisibility.Auto, HorizontalScrollBarVisibility = ScrollBarVisibility.Disabled, Focusable = false, Margin = new Thickness(0, 0, -10, 0), Padding = new Thickness(0, 0, 10, 0) });
            body.Children.Clear();
            body.Children.Add(all);
            AutomationProperties.SetName(body, title);
            AutomationProperties.SetLiveSetting(head, AutomationLiveSetting.Assertive);
            Dispatcher.BeginInvoke(DispatcherPriority.Loaded, new Action(() =>
            {
                var to = first ?? buttons.LastOrDefault();
                if (to != null) to.Focus();
                var peer = UIElementAutomationPeer.CreatePeerForElement(head);
                if (peer != null) peer.RaiseAutomationEvent(AutomationEvents.LiveRegionChanged);
            }));
        }

        // ---- The screens

        /// <summary>Puts right what an earlier run left, looks at this computer, and shows what fits.</summary>
        public void Begin()
        {
            Work(() => { engine.Recover(); return engine.Look(version); }, got => { found = got; First(); }, e => Failed(e, Begin));
        }

        internal void First(Found shown = null)
        {
            if (shown != null) found = shown;
            if (found.State == Installed.NotOurs) { Failed(new SetupException(Problem.NotOurs, engine.Target), Begin); return; }
            if (found.State != Installed.Nothing) { Manage(); return; }
            if (found.Antigravity == null && !found.Config) { Missing(); return; }
            var lines = new List<FrameworkElement> { AntigravityLine(), GitLine() };
            lines.Add(Line("＋", "Green", texts.Say("只會新增一個外掛資料夾", "Only one plugin folder is added"), true, texts.Say("你的專案和其他設定都不會動，隨時可以移除", "Your projects and other settings stay as they are. Remove it any time")));
            Show("start", texts.Say("裝進你的 Antigravity", "Add it to your Antigravity"), texts.Say("讓 AI 做的每件事都看得到進度，也有人驗收。", "See the progress of everything the AI does, with someone checking it."), lines, texts.Say("版本 ", "Version ") + version, null,
                Press("Cancel", texts.Cancel, "Button", Close), Press("Install", texts.Say("安裝", "Install"), "Go", Install));
        }

        FrameworkElement AntigravityLine()
        {
            if (found.Antigravity != null) return Line("✓", "Green", texts.Say("找到 Antigravity ", "Found Antigravity ") + found.AntigravityVersion, true);
            return Line("!", "Amber", texts.Say("找到 Antigravity 的設定資料夾", "Found Antigravity's settings folder"), true, texts.Say("沒找到程式本身，外掛會先放好", "Not the program itself; the plugin will be ready for it"));
        }

        FrameworkElement GitLine()
        {
            if (found.Git) return Line("✓", "Green", texts.Say("找到 Git", "Found Git"), true);
            return Line("!", "Amber", texts.Say("沒找到 Git", "Git was not found"), true, texts.Say("驗收和版本紀錄需要它，可以現在或之後安裝", "Checks and version history need it. Install it now or later"),
                Press("GetGit", texts.Say("安裝 Git", "Get Git"), "Text", () => Go(GitPage)), Press("CheckAgain", texts.Say("再檢查一次", "Check again"), "Text", Begin));
        }

        void Missing()
        {
            Show("missing", texts.Say("找不到 Antigravity", "Antigravity was not found"), texts.Say("Project PM 是裝在 Antigravity 裡的外掛，要先有 Antigravity。", "Project PM is a plugin for Antigravity, so Antigravity comes first."),
                new[] { Line("1", "Dim", texts.Say("下載並安裝 Antigravity", "Download and install Antigravity")), Line("2", "Dim", texts.Say("打開它一次", "Open it once")), Line("3", "Dim", texts.Say("回來按「再找一次」", "Come back and press Look again")) },
                texts.Say("還沒有動任何東西", "Nothing was changed"), null, Press("CheckAgain", texts.Say("再找一次", "Look again"), "Button", Begin), Press("GetAntigravity", texts.Say("下載 Antigravity", "Get Antigravity"), "Go", () => Go(AntigravityPage)));
        }

        void Manage()
        {
            var remove = Press("Remove", texts.Say("移除", "Remove"), "Button", Confirm);
            var lines = new List<FrameworkElement>();
            if (found.Incomplete) { Damaged(remove); return; }
            if (found.State == Installed.Newer)
            {
                lines.Add(Line("✓", "Green", texts.Say("已安裝的比這個檔案新", "What is installed is newer than this file"), true, texts.Say("這個檔案是版本 " + version + "，不會蓋掉新的", "This file is version " + version + " and will not replace it")));
                Show("newer", texts.Say("已經裝好了", "Already installed"), texts.Say("目前的版本是 ", "The version now is ") + found.Version + texts.Say("。", "."), lines, null, null, remove, Press("Done", texts.Close, "Go", Close));
                return;
            }
            var older = found.State == Installed.Older;
            lines.Add(older ? Line("✓", "Green", texts.Say("可以更新到 " + version, "Can be updated to " + version), true, texts.Say("你在外掛資料夾裡加的檔案會留著", "Files you added to the plugin folder stay"))
                : Line("✓", "Green", texts.Say("已經是這個檔案的版本", "It is the version of this file"), true, texts.Say("用起來不對的話，修復會把外掛的檔案重新放好", "If something is wrong, Repair puts the plugin's files back")));
            lines.Add(GitLine());
            Show(older ? "update" : "repair", texts.Say("已經裝好了", "Already installed"), texts.Say("目前的版本是 ", "The version now is ") + found.Version + texts.Say("。", "."), lines, null, null,
                remove, Press("Install", older ? texts.Say("更新", "Update") : texts.Say("修復", "Repair"), "Go", Install));
        }

        /// <summary>Not one whole version: said as it is, with the one button that puts it right.</summary>
        void Damaged(Button remove)
        {
            var newer = found.State == Installed.Newer;
            var lines = new[] {
                Line("!", "Amber", texts.Say("外掛的檔案不齊，現在不是完整的一版", "The plugin's files are not complete: this is not one whole version"), true,
                    newer ? texts.Say("這個安裝檔比較舊（" + version + "），修不了。請下載最新版，打開後按「修復」", "This installer is older (" + version + ") and cannot repair it. Get the latest one, open it and press Repair")
                    : texts.Say("按「修復」換上完整的 " + version + " 版。你自己加的檔案會留著", "Press Repair to put the whole version " + version + " in place. Files you added stay")),
                GitLine() };
            var buttons = new List<Button>();
            // Without its list of files, which ones to remove is not known: repair first.
            if (!found.Unlisted) buttons.Add(remove);
            buttons.Add(newer ? Press("GetLatest", texts.Say("下載最新版", "Get the latest"), "Go", () => Go(LatestPage)) : Press("Install", texts.Say("修復", "Repair"), "Go", Install));
            if (newer || found.Unlisted) buttons.Insert(0, Press("Done", texts.Close, "Button", Close));
            Show("damaged", texts.Say("需要修復", "Needs repair"), null, lines, null, null, buttons.ToArray());
        }

        internal void Confirm()
        {
            var back = Press("Cancel", texts.Cancel, "Button", First0);
            Show("confirm", texts.Say("要移除 Project PM 嗎？", "Remove Project PM?"), null, new[] {
                Line("−", "Amber", texts.Say("會刪除：Antigravity 裡的這個外掛", "Goes: this plugin in Antigravity"), true, engine.Target),
                Line("✓", "Green", texts.Say("會留下：你的工作紀錄", "Stays: your work records"), true, texts.Say("在你的使用者資料夾的 .project-pm，重裝後接著用", "In .project-pm in your user folder, for when you install again")),
                Line("✓", "Green", texts.Say("會留下：你的專案，和你自己加的檔案", "Stays: your projects, and files you added"), true) },
                null, back, back, Press("RemoveNow", texts.Say("移除", "Remove"), "Go", Remove));
            // Enter on this screen does what has the focus, never the removal by itself.
            foreach (var one in Buttons()) one.IsDefault = false;
        }

        void First0() { First(); }

        string[] Steps()
        {
            return new[] { texts.Say("檢查檔案完整", "Check that the files are whole"), texts.Say("放進 Antigravity 的外掛資料夾", "Put them into Antigravity's plugin folder"), texts.Say("確認 Antigravity 讀得到", "Make sure Antigravity can read them") };
        }

        internal void Working()
        {
            bar = new ProgressBar { Minimum = 0, Maximum = 1, Margin = new Thickness(0, 6, 0, 18) };
            AutomationProperties.SetName(bar, texts.Say("安裝進度", "Progress"));
            var lines = Steps().Select(one => Line("…", "Dim", one)).ToList();
            marks = lines.Select(one => (TextBlock)((Grid)one).Children[0]).ToArray();
            lines.Insert(0, bar);
            Show("working", texts.Say("安裝中…", "Installing…"), texts.Say("大約幾秒鐘。", "This takes a few seconds."), lines, texts.Say("中途失敗會自動還原", "If it fails, everything is put back"), null);
        }

        internal void At(int step, double share)
        {
            bar.Value = (step + share) / 3;
            for (var n = 0; n < 3; n++)
                if (n < step || (n == step && share >= 1)) { marks[n].Text = "✓"; Coloured(marks[n], TextBlock.ForegroundProperty, "Green"); }
        }

        void Install()
        {
            Working();
            engine.Progress = (step, share) => Dispatcher.BeginInvoke(new Action(() => At(step, share)));
            Work(() => engine.Install(zip), Done, e => Failed(e, Install));
        }

        internal void Done(Outcome outcome)
        {
            var say = new DockPanel();
            var copy = Press("Copy", texts.Say("複製", "Copy"), "Text", null);
            copy.Click += (_, e) =>
            {
                var good = true;
                try { Clipboard.SetDataObject(texts.Sentence, true); }
                catch (ExternalException) { good = false; }
                ((TextBlock)copy.Content).Text = good ? texts.Say("已複製", "Copied") : texts.Say("沒複製成功，再按一次", "Not copied, press again");
                AutomationProperties.SetName(copy, ((TextBlock)copy.Content).Text);
            };
            DockPanel.SetDock(copy, Dock.Right);
            say.Children.Add(copy);
            var sentence = Words(texts.Sentence, "Ink", 15, true);
            sentence.VerticalAlignment = VerticalAlignment.Center;
            say.Children.Add(sentence);
            var box = Coloured(Coloured(new Border { BorderThickness = new Thickness(1), CornerRadius = new CornerRadius(7), Padding = new Thickness(14, 9, 7, 9), Margin = new Thickness(0, 8, 0, 0), Child = say }, Border.BorderBrushProperty, "Line"), Border.BackgroundProperty, "Panel");
            // The board comes first and needs nothing; the sentence is only for having the AI as PM.
            var later = Coloured(new Border { BorderThickness = new Thickness(1), CornerRadius = new CornerRadius(4), Padding = new Thickness(7, 0, 7, 1), Margin = new Thickness(0, 4, 0, 0), HorizontalAlignment = HorizontalAlignment.Left, Child = Words(texts.Say("之後再做也可以", "You can do this later"), "Dim", 12) }, Border.BorderBrushProperty, "Line");
            var lines = new List<FrameworkElement> {
                Step("1", Words(texts.Say("打開 Antigravity，點左側的「Project PM」", "Open Antigravity and click Project PM on the left"), "Ink", 15, true),
                    Words(found.Antigravity != null ? texts.Say("看板就在這裡", "The board is there") : texts.Say("看板就在這裡。這台電腦上沒找到程式本身，還沒裝的話請先安裝", "The board is there. The program itself was not found here; install it first if you have not"), "Dim", 13)),
                Step("2", Words(texts.Say("想讓 AI 幫你管進度，在專案的對話貼上", "To have the AI keep track of progress, paste this in the project's chat"), "Ink", 15, true), later, box) };
            // After a repair, who changed them is not known.
            var kept = found != null && found.Incomplete ? texts.Say("原本在那裡的檔案另外留成 ", "A file that was there is also kept as ") : texts.Say("你改過的檔案留成 ", "Your changed file is kept as ");
            foreach (var one in outcome.Renamed) lines.Add(Line("!", "Amber", kept + one.Value));
            if (outcome.LeftIn != null) lines.Add(Line("!", "Amber", texts.Say("還有不是這個程式放的檔案，留在這裡：", "Files this program did not make were left here:"), false, outcome.LeftIn));
            Show("done", texts.Say("裝好了，可以直接用", "Installed and ready to use"), null, lines, texts.Say("有新版會先問你。再開一次這個檔案就能移除", "New versions ask you first. Open this file again to remove it"), null,
                found.Antigravity == null ? Press("Done", texts.Close, "Go", Close) : Press("Start", texts.Say("打開 Antigravity", "Open Antigravity"), "Go", () => { if (Go(found.Antigravity)) Close(); }));
        }

        void Remove()
        {
            Show("removing", texts.Say("移除中…", "Removing…"), texts.Say("大約幾秒鐘。", "This takes a few seconds."), new FrameworkElement[0], null, null);
            Work(() => engine.Remove(), Removed, e => Failed(e, Remove, true));
        }

        internal void Removed(Outcome outcome)
        {
            var lines = new List<FrameworkElement> { Line("✓", "Green", texts.Say("你的工作紀錄還在", "Your work records are still there"), true, texts.Say("在你的使用者資料夾的 .project-pm，重裝後接著用", "In .project-pm in your user folder, for when you install again")) };
            if (outcome.Kept.Count > 0) lines.Add(Line("!", "Amber", texts.Say("這些是你加的或改過的，留著沒刪：", "You added or changed these, so they stay:"), true, string.Join("\n", outcome.Kept.Take(20)) + (outcome.Kept.Count > 20 ? "\n… +" + (outcome.Kept.Count - 20) : "") + "\n" + (outcome.LeftIn ?? engine.Target)));
            Show("removed", texts.Say("已經移除", "Removed"), texts.Say("Antigravity 裡的 Project PM 已經拿掉了。", "Project PM is no longer in Antigravity."), lines, null, null, Press("Done", texts.Close, "Go", Close));
        }

        internal void Failed(SetupException e, Action again, bool removing = false)
        {
            var said = texts.About(e);
            var lines = new List<FrameworkElement> { Line("!", "Amber", said[0], true), Line("→", "Dim", said[1]) };
            if (e.Problem != Problem.NotOurs && e.Problem != Problem.Linked)
                lines.Add(e.Restored ? Line("✓", "Green", texts.Say("原本的東西都還在，沒有改變", "Everything is as it was before"))
                    : removing ? Line("!", "Amber", texts.Say("只移除了一部分，再試一次會接著移除", "Only a part was removed. Try again to finish"))
                    : Line("!", "Amber", texts.Say("舊版還完整留著，再打開這個檔案就會放回去", "The old version is safe. Open this file again to put it back")));
            var retry = Press("Again", texts.Say("再試一次", "Try again"), "Go", again);
            var close = Press("Done", texts.Close, "Button", Close);
            Show("failed", removing ? texts.Say("沒有移除", "Not removed") : texts.Say("沒有裝好", "Not installed"), null, lines, null, null, e.Problem == Problem.Damaged ? new[] { close } : new[] { close, retry });
        }

        // ---- Doing things

        bool Go(string target)
        {
            try { Open(target); return true; }
            catch (Exception e)
            {
                if (!(e is System.ComponentModel.Win32Exception || e is IOException)) throw;
                MessageBox.Show(this, texts.Say("打不開這個，請自己打開：", "This could not be opened. Please open it yourself:") + "\n" + target, texts.Title);
                return false;
            }
        }

        void Work<T>(Func<T> act, Action<T> then, Action<SetupException> failed)
        {
            if (working) return;
            working = true;
            var thread = new Thread(() =>
            {
                T got = default(T);
                SetupException wrong = null;
                try { got = act(); }
                catch (SetupException e) { wrong = e; }
                catch (Exception e) { wrong = new SetupException(Problem.Other, e.Message, e); }
                Dispatcher.BeginInvoke(new Action(() =>
                {
                    working = false;
                    if (wrong != null) failed(wrong);
                    else then(got);
                }));
            });
            thread.IsBackground = false;
            thread.Start();
        }

        internal IEnumerable<Button> Buttons() { return Under(body).OfType<Button>(); }

        internal static IEnumerable<DependencyObject> Under(DependencyObject top)
        {
            foreach (var one in LogicalTreeHelper.GetChildren(top).OfType<DependencyObject>())
            {
                yield return one;
                foreach (var under in Under(one)) yield return under;
            }
        }
    }
}
