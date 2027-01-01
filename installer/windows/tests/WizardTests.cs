using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Windows;
using System.Windows.Automation;
using System.Windows.Automation.Peers;
using System.Windows.Automation.Provider;
using System.Windows.Controls;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using System.Windows.Threading;

namespace ProjectPm.Setup.Tests
{
    /// <summary>The window itself, off the screen and without taking the focus, pressed the way a screen reader presses it.</summary>
    class Shown : IDisposable
    {
        public readonly Wizard Window;
        public readonly List<string> Opened = new List<string>();

        public Shown(Engine engine, byte[] zip, string version)
        {
            Window = new Wizard(engine, zip, version, new Texts(true), 1) { ShowInTaskbar = false, ShowActivated = false, WindowStartupLocation = WindowStartupLocation.Manual, Left = -20000, Top = -20000 };
            Window.Open = Opened.Add;
            Window.Show();
            Window.Begin();
        }

        public static void Pump(Func<bool> until)
        {
            var end = DateTime.UtcNow.AddSeconds(10);
            while (!until())
            {
                Test.True(DateTime.UtcNow < end, "waited too long");
                Dispatcher.CurrentDispatcher.Invoke(DispatcherPriority.ApplicationIdle, new Action(() => { }));
                System.Threading.Thread.Sleep(5);
            }
        }

        public void Comes(params string[] screens)
        {
            Pump(() => screens.Contains(Window.Screen) || (Window.Screen == "failed" && !screens.Contains("failed")));
            Test.True(screens.Contains(Window.Screen), Window.Screen + ": " + Says());
        }

        public string Says() { return string.Join("\n", Wizard.Under(Window).OfType<TextBlock>().Select(one => one.Text)); }

        public void Press(string name)
        {
            var button = Window.Buttons().Single(one => one.Name == name);
            Test.True(AutomationProperties.GetName(button).Length > 0, name);
            ((IInvokeProvider)new ButtonAutomationPeer(button).GetPattern(PatternInterface.Invoke)).Invoke();
            Dispatcher.CurrentDispatcher.Invoke(DispatcherPriority.ApplicationIdle, new Action(() => { }));
        }

        public void Dispose() { Window.Close(); }
    }

    static class WizardTests
    {
        [Test] static void TheWindowInstallsUpdatesAndRemoves()
        {
            using (var home = new Home())
            {
                var rest = home.Rest();
                using (var one = new Shown(home.Make(), Test.Old, "1.13.0"))
                {
                    one.Comes("start");
                    Test.True(one.Says().Contains("版本 1.13.0") && one.Says().Contains("沒找到 Git"), one.Says());
                    one.Press("GetGit");
                    one.Press("Install");
                    one.Comes("done");
                    Test.Holds(home, "1.13.0");
                    one.Press("Start");
                    Test.Names(one.Opened, "https://git-scm.com/download/win", home.Path + @"\AppData\Local\Programs\antigravity\antigravity.exe");
                }
                using (var one = new Shown(home.Make(), Test.New, "1.14.0"))
                {
                    one.Comes("update");
                    one.Press("Install");
                    one.Comes("done");
                    Test.Holds(home, "1.14.0");
                }
                using (var one = new Shown(home.Make(), Test.Old, "1.13.0")) one.Comes("newer");
                File.WriteAllText(home.Target + @"\mine.txt", "mine");
                using (var one = new Shown(home.Make(), Test.New, "1.14.0"))
                {
                    one.Comes("repair");
                    one.Press("Remove");
                    one.Comes("confirm");
                    Test.True(one.Window.Buttons().All(button => !button.IsDefault), "Enter alone must not remove");
                    Test.Holds(home, "1.14.0", "mine.txt");
                    one.Press("Cancel");
                    one.Comes("repair");
                    one.Press("Remove");
                    one.Press("RemoveNow");
                    one.Comes("removed");
                    Test.True(one.Says().Contains("mine.txt"), one.Says());
                }
                Test.Names(Directory.GetFileSystemEntries(home.Target).Select(Path.GetFileName), "mine.txt");
                Test.Same(rest, home.Rest());
            }
        }

        [Test] static void TheWindowSaysWhatWentWrongAndTriesAgain()
        {
            using (var home = new Home())
            {
                home.Engine.Install(Test.Old);
                using (var one = new Shown(home.Make(), Test.New, "1.14.0"))
                {
                    one.Comes("update");
                    using (new FileStream(home.Target + @"\server\main.cjs", FileMode.Open, FileAccess.Read, FileShare.Read))
                    {
                        one.Press("Install");
                        one.Comes("failed");
                        Test.True(one.Says().Contains("請關閉 Antigravity") && one.Says().Contains("原本的東西都還在"), one.Says());
                        Test.Holds(home, "1.13.0");
                    }
                    one.Press("Again");
                    one.Comes("done");
                    Test.Holds(home, "1.14.0");
                }
            }
        }

        [Test] static void WithoutAntigravityTheWindowOffersItsPageAndLooksAgain()
        {
            using (var home = new Home(antigravity: false, config: false))
            using (var one = new Shown(home.Make(), Test.New, "1.14.0"))
            {
                one.Comes("missing");
                Test.True(one.Window.Buttons().All(button => button.Name != "Install"));
                one.Press("GetAntigravity");
                Test.Names(one.Opened, "https://antigravity.google/download");
                home.Put(@"AppData\Local\Programs\antigravity\antigravity.exe", "not really");
                one.Press("CheckAgain");
                one.Comes("start");
            }
        }

        [Test] static void TheLastPageLeadsWithTheBoardAndLeavesTheSentenceForLater()
        {
            using (var home = new Home())
            using (var one = new Shown(home.Make(), Test.New, "1.14.0"))
            {
                one.Comes("start");
                one.Press("Install");
                one.Comes("done");
                var says = one.Says();
                var board = says.IndexOf("點左側的「Project PM」", StringComparison.Ordinal);
                var later = says.IndexOf("之後再做也可以", StringComparison.Ordinal);
                var sentence = says.IndexOf("請當這個專案的 PM", StringComparison.Ordinal);
                Test.True(board >= 0 && board < later && later < sentence, says);
                Test.True(says.Contains("有新版會先問你") && !says.Contains("沒找到程式本身"), says);
                Test.Same("Be the PM for this project", new Texts(false).Sentence);
                Test.True(one.Window.Buttons().Any(button => button.Name == "Copy"));
            }
        }

        [Test] static void TheLastPageWithoutTheProgramSaysToInstallItAndOffersNoOpening()
        {
            using (var home = new Home(antigravity: false))
            using (var one = new Shown(home.Make(), Test.New, "1.14.0"))
            {
                one.Comes("start");
                one.Press("Install");
                one.Comes("done");
                Test.True(one.Says().Contains("沒找到程式本身") && one.Says().Contains("請當這個專案的 PM"), one.Says());
                Test.True(one.Window.Buttons().All(button => button.Name != "Start"));
                one.Press("Done");
                Test.Same("0", one.Opened.Count.ToString());
            }
        }

        /// <summary>Text size 200% leaves the window half the room, on a laptop less than its content needs.</summary>
        [Test] static void AtTwiceTheTextSizeTheButtonsStayAndEveryWordOfTheFirstScreenCanBeReached()
        {
            foreach (var chinese in new[] { true, false })
                foreach (var area in new[] { new Size(1280, 672), new Size(1093, 574) })
                    using (var home = new Home())
                    {
                        var window = new Wizard(home.Make(), Test.New, "1.14.0", new Texts(chinese), 2) { ShowInTaskbar = false, ShowActivated = false, WindowStartupLocation = WindowStartupLocation.Manual, Left = -20000, Top = -20000 };
                        window.Width = Math.Min(900, area.Width);
                        window.Height = Math.Min(908, area.Height);
                        window.Show();
                        try
                        {
                            window.Begin();
                            Shown.Pump(() => window.Screen == "start");
                            window.UpdateLayout();
                            var frame = (FrameworkElement)window.Content;
                            var whole = new Rect(0, 0, frame.ActualWidth * 2, frame.ActualHeight * 2);
                            Func<FrameworkElement, Visual, Rect> at = (one, of) => one.TransformToAncestor(of).TransformBounds(new Rect(0, 0, one.ActualWidth, one.ActualHeight));
                            var scroll = Wizard.Under(window).OfType<ScrollViewer>().Single();
                            var inside = Wizard.Under(scroll).OfType<TextBlock>().ToList();
                            foreach (var button in window.Buttons().Where(one => one.Name == "Install" || one.Name == "Cancel"))
                                Test.True(button.ActualHeight > 20 && whole.Contains(at(button, frame.Parent as Visual ?? window)), button.Name + " " + at(button, window) + " in " + whole);
                            Test.True(scroll.ScrollableWidth < 1, "wider than the window");
                            Test.True(scroll.ScrollableHeight < 1 || scroll.ComputedVerticalScrollBarVisibility == Visibility.Visible, "no scroll bar");
                            Test.True(scroll.ViewportHeight > 60, "no room to read: " + scroll.ViewportHeight);
                            Test.True(inside.Count > 5, "only " + inside.Count);
                            foreach (var text in inside)
                            {
                                var top = at(text, (Visual)scroll.Content).Top;
                                scroll.ScrollToVerticalOffset(top);
                                window.UpdateLayout();
                                var seen = at(text, scroll);
                                Test.True(seen.Left >= -1 && seen.Right <= scroll.ViewportWidth + 1 && seen.Top >= -1 && seen.Bottom <= scroll.ViewportHeight + 1, text.Text + " " + seen);
                            }
                        }
                        finally { window.Close(); }
                    }
        }

        // ---- Pictures of every screen, without the desktop

        public static int Render(string folder)
        {
            Directory.CreateDirectory(folder);
            var places = new Places { Home = @"C:\Users\Acme", LocalAppData = @"C:\Users\Acme\AppData\Local", GitFolders = () => new string[0] };
            Func<Installed, string, bool, Found> found = (state, version, git) => new Found { Antigravity = "x", AntigravityVersion = "2.43.1", Config = true, Git = git, State = state, Version = version };
            var renamed = new Outcome();
            var kept = new Outcome();
            kept.Kept.AddRange(new[] { "my-notes.txt", "skills/project-pm/SKILL.md" });
            var screens = new Dictionary<string, Action<Wizard>> {
                { "1-start", w => w.First(found(Installed.Nothing, null, true)) },
                { "1-start-no-git", w => w.First(found(Installed.Nothing, null, false)) },
                { "1-no-antigravity", w => w.First(new Found()) },
                { "2-working", w => { w.Working(); w.At(0, 1); w.At(1, 1); } },
                { "2-failed", w => w.Failed(new SetupException(Problem.InUse, ""), () => { }) },
                { "2-not-ours", w => w.Failed(new SetupException(Problem.NotOurs, @"C:\Users\Acme\.gemini\config\plugins\project-pm"), () => { }) },
                { "3-done", w => { w.First(found(Installed.Nothing, null, true)); w.Done(renamed); } },
                { "3-done-no-program", w => { w.First(new Found { Config = true, Git = true }); w.Done(renamed); } },
                { "4-update", w => w.First(found(Installed.Older, "1.13.0", true)) },
                { "4-repair", w => w.First(found(Installed.Same, "1.14.0", true)) },
                { "4-newer", w => w.First(found(Installed.Newer, "1.15.0", true)) },
                { "4-damaged", w => w.First(new Found { Config = true, Git = true, State = Installed.Same, Version = "1.14.0", Incomplete = true }) },
                { "4-damaged-old-file", w => w.First(new Found { Config = true, Git = true, State = Installed.Newer, Version = "1.15.0", Incomplete = true, Unlisted = true }) },
                { "5-confirm", w => w.Confirm() },
                { "5-removed", w => w.Removed(kept) },
            };
            foreach (var chinese in new[] { true, false })
                foreach (var screen in screens) Picture(folder, screen.Key + (chinese ? "-zh" : "-en"), places, chinese, screen.Value, 1, false, 1.5);
            foreach (var name in new[] { "1-start-no-git", "3-done", "5-confirm" })
            {
                Picture(folder, name + "-zh-text150", places, true, screens[name], 1.5, false, 1);
                Picture(folder, name + "-en-text200", places, false, screens[name], 2, false, 1);
                Picture(folder, name + "-zh-contrast", places, true, screens[name], 1, true, 1.5);
            }
            // The first screen on a 1920x1080 laptop at 150%, by text size, in the dark look and in a light contrast theme.
            foreach (var percent in new[] { 100, 200 })
                foreach (var light in new[] { false, true })
                {
                    var name = "first-text" + percent + (light ? "-light" : "-dark");
                    Picture(folder, name + "-zh", places, true, screens["1-start-no-git"], percent / 100.0, light, 1, new Size(1280, 672));
                    Picture(folder, name + "-en", places, false, screens["1-start-no-git"], percent / 100.0, light, 1, new Size(1280, 672));
                }
            return 0;
        }

        static void Picture(string folder, string name, Places places, bool chinese, Action<Wizard> screen, double text, bool contrast, double dots, Size? area = null)
        {
            var window = new Wizard(new Engine(places), Test.New, "1.14.0", new Texts(chinese), text);
            window.Colours(contrast);
            screen(window);
            var top = (FrameworkElement)window.Content;
            if (area != null) { window.Width = Math.Min(450 * text, area.Value.Width); window.Height = Math.Min(454 * text, area.Value.Height); }
            var size = new Size(window.Width, window.Height);
            top.Measure(size);
            top.Arrange(new Rect(size));
            top.UpdateLayout();
            var picture = new RenderTargetBitmap((int)Math.Ceiling(size.Width * dots), (int)Math.Ceiling(size.Height * dots), 96 * dots, 96 * dots, PixelFormats.Pbgra32);
            picture.Render(top);
            var png = new PngBitmapEncoder();
            png.Frames.Add(BitmapFrame.Create(picture));
            using (var file = File.Create(Path.Combine(folder, name + ".png"))) png.Save(file);
            window.Close();
        }
    }
}
