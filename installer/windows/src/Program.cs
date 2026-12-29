using System;
using System.IO;
using System.Threading;
using System.Windows;

namespace ProjectPm.Setup
{
    static class Program
    {
        [STAThread]
        static int Main()
        {
            var texts = Texts.ForWindows();
            bool first;
            // A second window would only be in the way; the one that is open comes to the front.
            using (var show = new EventWaitHandle(false, EventResetMode.AutoReset, @"Local\project-pm-antigravity-setup-window", out first))
            {
                if (!first) { AllowSetForegroundWindow(-1); show.Set(); return 0; }
                byte[] zip;
                using (var from = typeof(Program).Assembly.GetManifestResourceStream("plugin.zip"))
                using (var all = new MemoryStream()) { from.CopyTo(all); zip = all.ToArray(); }
                var version = System.Diagnostics.FileVersionInfo.GetVersionInfo(typeof(Program).Assembly.Location).ProductVersion;
                var app = new Application();
                var window = new Wizard(new Engine(Places.Real()), zip, version, texts, Wizard.TextScale());
                var waiting = ThreadPool.RegisterWaitForSingleObject(show, (_, late) => window.Dispatcher.BeginInvoke(new Action(() =>
                {
                    if (window.WindowState == WindowState.Minimized) window.WindowState = WindowState.Normal;
                    window.Activate();
                })), null, Timeout.Infinite, false);
                window.Loaded += (_, e) => window.Begin();
                app.Run(window);
                waiting.Unregister(null);
            }
            return 0;
        }

        [System.Runtime.InteropServices.DllImport("user32.dll")]
        static extern bool AllowSetForegroundWindow(int process);
    }
}
