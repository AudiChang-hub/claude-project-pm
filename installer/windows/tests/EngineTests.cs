using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Reflection;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;

namespace ProjectPm.Setup.Tests
{
    /// <summary>A made-up person's folder in the temp folder, with things in it that must never change.</summary>
    class Home : IDisposable
    {
        const string Prefix = "pm setup 測試 ";
        public readonly string Root, Path;
        public readonly Engine Engine;
        public readonly Places Places;
        public string Config { get { return Path + @"\.gemini\config"; } }
        public string Plugins { get { return Config + @"\plugins"; } }
        public string Target { get { return Plugins + @"\project-pm"; } }

        public Home(string person = "王 小明", bool antigravity = true, bool config = true)
        {
            Root = Disk.Long(System.IO.Path.Combine(System.IO.Path.GetTempPath(), Prefix + Guid.NewGuid().ToString("N").Substring(0, 8)));
            Path = Root + "\\" + person;
            Directory.CreateDirectory(Path);
            Places = new Places { Home = Path, LocalAppData = Path + @"\AppData\Local", GitFolders = () => new[] { "", "\"" + Path + "\\Git\\cmd\"", "bad|path" } };
            if (config)
            {
                Put(@".gemini\config\mcp_config.json", "{\"mcpServers\":{\"acme\":{}}}");
                Put(@".gemini\config\plugins\acme\plugin.json", "{\"name\":\"acme\"}");
                Put(@".gemini\config\plugins\.project-pm-setup-mine\note.txt", "mine");
                Put(@".gemini\settings.json", "{}");
            }
            Put(@".project-pm\records\T-01.json", "{\"work\":1}");
            if (antigravity) Put(@"AppData\Local\Programs\antigravity\antigravity.exe", "not really");
            Engine = Make();
        }

        public Engine Make()
        {
            var engine = new Engine(Places);
            engine.Disk.PatienceMs = 400;
            return engine;
        }

        public string Put(string relative, string text)
        {
            var path = Path + "\\" + relative;
            Directory.CreateDirectory(path.Substring(0, path.LastIndexOf('\\')));
            File.WriteAllText(path, text);
            return path;
        }

        /// <summary>Everything outside the plugin's folder: the content, the time of writing and the attributes.</summary>
        public string Rest() { return Snapshot(Path, Target); }

        public static string Snapshot(string root, string without = null)
        {
            var lines = new List<string>();
            Action<string> walk = null;
            walk = folder =>
            {
                foreach (var info in new DirectoryInfo(folder).GetFileSystemInfos().OrderBy(one => one.Name, StringComparer.Ordinal))
                {
                    var path = folder + "\\" + info.Name;
                    if (path == without) continue;
                    var isFolder = (info.Attributes & FileAttributes.Directory) != 0;
                    var link = (info.Attributes & FileAttributes.ReparsePoint) != 0;
                    lines.Add(path.Substring(root.Length) + "|" + info.Attributes + "|" + (isFolder ? "" : info.LastWriteTimeUtc.Ticks + "|" + Disk.HashOf(path)));
                    if (isFolder && !link) walk(path);
                }
            };
            walk(root);
            return string.Join("\n", lines);
        }

        public string[] InPlugins() { return Directory.GetFileSystemEntries(Plugins).Select(System.IO.Path.GetFileName).OrderBy(one => one, StringComparer.Ordinal).ToArray(); }

        public void Dispose()
        {
            // Only ever the folder made above; the links in it go first, by themselves.
            Test.True(Root.Contains("\\" + Prefix) && Root.StartsWith(Disk.Long(System.IO.Path.GetTempPath()).TrimEnd('\\') + "\\"), Root);
            foreach (var item in Disk.Walk(Root))
            {
                var path = Disk.Join(Root, item.Path);
                if (item.Link) { if (item.Folder) Directory.Delete(path, false); else File.Delete(path); }
                else File.SetAttributes(path, item.Folder ? FileAttributes.Directory : FileAttributes.Normal);
            }
            for (var n = 0; ; n++)
                try { Directory.Delete(Root, true); return; }
                catch (Exception) { if (n > 20) throw; Thread.Sleep(100); }
        }
    }

    [AttributeUsage(AttributeTargets.Method)]
    class TestAttribute : Attribute { }

    static class Test
    {
        public static void True(bool good, string what = "") { if (!good) throw new Exception("not true: " + what); }
        public static void Same<T>(T want, T got, string what = "")
        {
            if (!EqualityComparer<T>.Default.Equals(want, got)) throw new Exception(what + "\n  want: " + want + "\n  got:  " + got);
        }
        public static void Names(IEnumerable<string> got, params string[] want) { Same(string.Join(", ", want), string.Join(", ", got)); }
        public static SetupException Fails(Problem problem, Action act)
        {
            try { act(); }
            catch (SetupException e) { Same(problem, e.Problem, e.ToString()); return e; }
            throw new Exception("did not fail with " + problem);
        }

        // ---- A plugin of the agreed shape

        public static Dictionary<string, string> Plugin(string version)
        {
            var files = new Dictionary<string, string>
            {
                { "plugin.json", "{\"name\":\"project-pm\",\"version\":\"" + version + "\"}" },
                { "mcp_config.json", "{\"mcpServers\":{\"project-pm\":{\"command\":\"node\"}}}" },
                { "skills/project-pm/SKILL.md", "# Project PM " + version },
                { "server/main.cjs", "// " + version + new string('x', 200000) },
                { "rules/empty.md", "" },
            };
            if (version == "1.14.0") files.Add("server/new.cjs", "// new");
            else files.Add("server/gone.cjs", "// gone in 1.14.0");
            return files;
        }

        public static byte[] Bytes(string text) { return Encoding.UTF8.GetBytes(text); }

        public static byte[] Zip(Dictionary<string, string> files, string version, Func<string, string> manifest = null)
        {
            var hashes = files.ToDictionary(one => one.Key, one => Package.Hash(Bytes(one.Value)));
            var json = new JavaScriptSerializer().Serialize(new Dictionary<string, object> { { "version", version }, { "files", hashes } });
            var all = files.ToList();
            all.Add(new KeyValuePair<string, string>("files.json", manifest == null ? json : manifest(json)));
            return RawZip(all.ToArray());
        }

        public static byte[] RawZip(params KeyValuePair<string, string>[] files)
        {
            using (var to = new MemoryStream())
            {
                using (var zip = new ZipArchive(to, ZipArchiveMode.Create, true, Encoding.UTF8))
                    foreach (var one in files)
                        using (var entry = zip.CreateEntry(one.Key).Open()) entry.Write(Bytes(one.Value), 0, Bytes(one.Value).Length);
                return to.ToArray();
            }
        }

        public static readonly byte[] Old = Zip(Plugin("1.13.0"), "1.13.0"), New = Zip(Plugin("1.14.0"), "1.14.0");

        /// <summary>The folder holds exactly this version, and these besides.</summary>
        public static void Holds(Home home, string version, params string[] besides)
        {
            var want = Plugin(version);
            var there = Disk.Walk(home.Target).Where(one => !one.Folder).Select(one => one.Path).ToList();
            Names(there.OrderBy(one => one, StringComparer.Ordinal), want.Keys.Concat(new[] { "files.json" }).Concat(besides).OrderBy(one => one, StringComparer.Ordinal).ToArray());
            foreach (var one in want) Same(Package.Hash(Bytes(one.Value)), Disk.HashOf(Disk.Join(home.Target, one.Key)), one.Key);
        }

        public static int Run(string only)
        {
            int good = 0, bad = 0;
            var tests = Assembly.GetExecutingAssembly().GetTypes().SelectMany(type => type.GetMethods(BindingFlags.Static | BindingFlags.Public | BindingFlags.NonPublic)).Where(one => one.GetCustomAttributes(typeof(TestAttribute), false).Length > 0);
            foreach (var test in tests)
            {
                if (only != null && test.Name.IndexOf(only, StringComparison.OrdinalIgnoreCase) < 0) continue;
                var clock = Stopwatch.StartNew();
                try
                {
                    test.Invoke(null, null);
                    good++;
                    Console.WriteLine("pass  " + test.Name + "  " + clock.ElapsedMilliseconds + " ms");
                }
                catch (TargetInvocationException e)
                {
                    bad++;
                    Console.WriteLine("FAIL  " + test.Name + "\n" + e.InnerException);
                }
            }
            Console.WriteLine(good + " passed, " + bad + " failed");
            return bad > 0 || good == 0 ? 1 : 0;
        }

        public static void Junction(string link, string to)
        {
            var ran = Process.Start(new ProcessStartInfo("cmd.exe", "/d /c mklink /J \"" + Disk.Shown(link) + "\" \"" + Disk.Shown(to) + "\"") { UseShellExecute = false, CreateNoWindow = true, RedirectStandardOutput = true, RedirectStandardError = true });
            ran.WaitForExit();
            True(Disk.IsLink(link), "no junction: " + link);
        }

        /// <summary>Another process of this program does it, and ends itself at the nth time of a moment, as a power cut would.</summary>
        public static bool EndedAt(Home home, string what, string moment, int nth)
        {
            var zip = home.Root + "\\" + what + ".zip";
            File.WriteAllBytes(zip, New);
            var ran = Process.Start(new ProcessStartInfo(Assembly.GetExecutingAssembly().Location, string.Format("--child {0} \"{1}\" \"{2}\" \"{3}\" {4}", what, Disk.Shown(home.Path), Disk.Shown(zip), moment, nth)) { UseShellExecute = false, CreateNoWindow = true });
            ran.WaitForExit();
            True(ran.ExitCode == 0 || ran.ExitCode == 77, "the child ended with " + ran.ExitCode);
            return ran.ExitCode == 77;
        }

        public static int Child(string[] args)
        {
            var home = args[2];
            var engine = new Engine(new Places { Home = home, LocalAppData = home + @"\AppData\Local", GitFolders = () => new string[0] });
            var left = int.Parse(args[5]);
            engine.OnMoment = name => { if (name == args[4] && --left == 0) { TerminateProcess(new IntPtr(-1), 77); } };
            if (args[1] == "install") engine.Install(File.ReadAllBytes(args[3]));
            else engine.Remove();
            return 0;
        }

        [System.Runtime.InteropServices.DllImport("kernel32.dll")]
        static extern bool TerminateProcess(IntPtr process, uint code);
    }

    static class PackageTests
    {
        static void Refused(byte[] zip) { Test.Fails(Problem.Damaged, () => Package.Open(zip)); }

        [Test] static void AWholeZipIsRead()
        {
            var got = Package.Open(Test.New);
            Test.Same("1.14.0", got.Manifest.Version);
            Test.Same(Test.Plugin("1.14.0").Count, got.Files.Count);
        }

        [Test] static void AZipCutShortAnywhereIsRefused()
        {
            foreach (var length in new[] { 0, 1, 30, Test.New.Length / 2, Test.New.Length - 30, Test.New.Length - 1 }) Refused(Test.New.Take(length).ToArray());
        }

        [Test] static void AZipWithAnyChangedByteIsRefusedOrTheSame()
        {
            var random = new Random(7);
            for (var n = 0; n < 200; n++)
            {
                var bytes = (byte[])Test.New.Clone();
                bytes[random.Next(bytes.Length)] ^= (byte)(1 + random.Next(255));
                Package got;
                try { got = Package.Open(bytes); }
                catch (SetupException e) { Test.Same(Problem.Damaged, e.Problem); continue; }
                // A byte that says nothing (a date): then every file is still the one that was shipped.
                foreach (var one in Test.Plugin("1.14.0")) Test.Same(Package.Hash(Test.Bytes(one.Value)), Package.Hash(got.Files[one.Key]), one.Key);
            }
        }

        [Test] static void ContentThatIsNotTheListedOneIsRefused()
        {
            Refused(Test.Zip(Test.Plugin("1.14.0"), "1.14.0", json => json.Replace(Package.Hash(Test.Bytes("// new")), Package.Hash(Test.Bytes("other")))));
            var files = Test.Plugin("1.14.0");
            var hashes = files.ToDictionary(one => one.Key, one => Package.Hash(Test.Bytes(one.Value)));
            var json2 = new JavaScriptSerializer().Serialize(new Dictionary<string, object> { { "version", "1.14.0" }, { "files", hashes } });
            files.Add("files.json", json2);
            files.Add("extra.js", "not listed");
            Refused(Test.RawZip(files.ToArray()));
            files.Remove("extra.js");
            files.Remove("server/new.cjs");
            Refused(Test.RawZip(files.ToArray()));
            files.Remove("files.json");
            Refused(Test.RawZip(files.ToArray()));
        }

        [Test] static void PathsThatLeaveTheFolderAreRefused()
        {
            foreach (var path in new[] { "../evil.txt", "a/../../evil.txt", "..\\evil.txt", "a\\b.txt", "/evil.txt", "//server/share/evil.txt", "C:/evil.txt", "C:evil.txt", "a/C:/b", "a.txt:stream", "./a.txt", "a//b", "con", "a/NUL.txt", "com1", "lpt\u00b9.log", "aux .txt", "a./b", "a /b", "a.txt.", "a.txt ", "a?b", "a\u0001b", "" })
            {
                Test.True(SafePath.Why(path) != null, path);
                // .NET itself will not write a zip with these; the rule above is what refuses them.
                if (path == "" || path.IndexOfAny(Path.GetInvalidPathChars()) >= 0) continue;
                var files = Test.Plugin("1.14.0");
                files.Add(path, "evil");
                Refused(Test.Zip(files, "1.14.0"));
            }
            foreach (var path in new[] { "a.txt", ".hidden", "a/b.c/d-e_f", "看板/說明 1.md", "console.js", "nullable.ts" }) Test.Same(null, SafePath.Why(path), path);
        }

        [Test] static void NamesThatDifferOnlyInCaseAreRefused()
        {
            var twice = Test.Plugin("1.14.0");
            twice.Add("Plugin.json", "{}");
            Refused(Test.Zip(twice, "1.14.0"));
            // In the zip by another case than in files.json.
            Refused(Test.Zip(Test.Plugin("1.14.0"), "1.14.0", json => json.Replace("\"plugin.json\"", "\"PLUGIN.json\"")));
            var clash = Test.Plugin("1.14.0");
            clash.Add("SERVER", "a file by a folder's name");
            Refused(Test.Zip(clash, "1.14.0"));
        }

        [Test] static void AnotherFilesJsonIsRefused()
        {
            foreach (var json in new[] { "", "[]", "{}", "null", "{\"version\":\"1.14.0\"}", "{\"version\":1,\"files\":{}}", "{\"version\":\"1.14.0\",\"files\":{}}", "{\"version\":\"latest\",\"files\":{\"plugin.json\":\"x\"}}", "{\"version\":\"1.14.0\",\"files\":[\"plugin.json\"]}" }) Refused(Test.Zip(Test.Plugin("1.14.0"), "1.14.0", _ => json));
        }

        [Test] static void VersionsAreComparedAsNumbers()
        {
            Test.True(Manifest.Compare("1.9.0", "1.14.0") < 0);
            Test.True(Manifest.Compare("2.0.0", "1.14.9") > 0);
            Test.True(Manifest.Compare("1.14.0-beta.1", "1.14.0") < 0);
            Test.Same(0, Manifest.Compare("1.14.0", "1.14.0"));
        }
    }

    static class EngineTests
    {
        [Test] static void InstallsUpdatesRepairsAndRemovesAndTouchesNothingElse()
        {
            using (var home = new Home())
            {
                var rest = home.Rest();
                Test.Same(Installed.Nothing, home.Engine.Look("1.14.0").State);
                home.Engine.Install(Test.Old);
                Test.Holds(home, "1.13.0");
                Test.Same(Installed.Older, home.Engine.Look("1.14.0").State);
                var steps = new List<string>();
                home.Engine.Progress = (step, share) => steps.Add(step + ":" + share.ToString("0.0"));
                home.Engine.Install(Test.New);
                Test.Holds(home, "1.14.0");
                Test.True(steps.First() == "0:0.0" && steps.Last() == "2:1.0" && steps.SequenceEqual(steps.OrderBy(one => one[0])), string.Join(" ", steps));
                // Repair: a file gone and one changed.
                File.Delete(home.Target + @"\plugin.json");
                Test.Same(Installed.Same, home.Engine.Look("1.14.0").State);
                home.Engine.Install(Test.New);
                Test.Holds(home, "1.14.0");
                Test.Same(rest, home.Rest(), "the rest");
                Test.Same(0, home.Engine.Remove().Kept.Count);
                Test.True(!Directory.Exists(home.Target));
                Test.Same(rest, home.Rest(), "the rest after removing");
                Test.Same(0, home.Engine.Remove().Kept.Count, "removing nothing");
            }
        }

        [Test] static void WhatThePersonAddedOrChangedGoesAlongAndStays()
        {
            using (var home = new Home())
            {
                home.Engine.Install(Test.Old);
                var rest = home.Rest();
                File.WriteAllText(home.Target + @"\my notes 筆記.txt", "mine");
                File.SetAttributes(home.Target + @"\my notes 筆記.txt", FileAttributes.ReadOnly);
                Directory.CreateDirectory(home.Target + @"\skills\mine");
                File.WriteAllText(home.Target + @"\skills\mine\SKILL.md", "mine too");
                Directory.CreateDirectory(home.Target + @"\empty of mine");
                File.WriteAllText(home.Target + @"\server\new.cjs", "mine, by a name that 1.14.0 has");
                File.WriteAllText(home.Target + @"\skills\project-pm\SKILL.md", "changed by me");
                var got = home.Engine.Install(Test.New);
                Test.Holds(home, "1.14.0", "my notes 筆記.txt", "skills/mine/SKILL.md", "server/new.cjs.yours", "skills/project-pm/SKILL.md.yours");
                Test.Names(got.Renamed.Select(one => one.Key + " > " + one.Value).OrderBy(one => one), "server/new.cjs > server/new.cjs.yours", "skills/project-pm/SKILL.md > skills/project-pm/SKILL.md.yours");
                Test.Same("changed by me", File.ReadAllText(home.Target + @"\skills\project-pm\SKILL.md.yours"));
                Test.True(Directory.Exists(home.Target + @"\empty of mine"));
                Test.True((File.GetAttributes(home.Target + @"\my notes 筆記.txt") & FileAttributes.ReadOnly) != 0);
                Test.Same(null, got.LeftIn);
                Test.Same(rest, home.Rest());

                File.WriteAllText(home.Target + @"\plugin.json", "{\"changed\":true}");
                var kept = home.Engine.Remove().Kept;
                Test.Names(kept, "empty of mine", "my notes 筆記.txt", "plugin.json", "server/new.cjs.yours", "skills/mine/SKILL.md", "skills/project-pm/SKILL.md.yours");
                Test.Names(Disk.Walk(home.Target).Where(one => !one.Folder || one.Empty).Select(one => one.Path).OrderBy(one => one, StringComparer.OrdinalIgnoreCase), kept.ToArray());
                Test.Same("mine", File.ReadAllText(home.Target + @"\my notes 筆記.txt"));
                Test.Same(rest, home.Rest());
            }
        }

        [Test] static void AFolderInTheWayOfANewFileKeepsItsContent()
        {
            using (var home = new Home())
            {
                home.Engine.Install(Test.Old);
                Directory.CreateDirectory(home.Target + @"\server\new.cjs");
                File.WriteAllText(home.Target + @"\server\new.cjs\a.txt", "mine");
                home.Engine.Install(Test.New);
                Test.Holds(home, "1.14.0", "server/new.cjs.yours/a.txt");
            }
        }

        [Test] static void ALinkOnTheWayIsRefusedAndWhatIsBehindItIsUntouched()
        {
            foreach (var link in new[] { @".gemini", @".gemini\config", @".gemini\config\plugins", @".gemini\config\plugins\project-pm" })
                using (var home = new Home(config: link.EndsWith("project-pm")))
                {
                    var behind = home.Root + @"\elsewhere";
                    Directory.CreateDirectory(behind + @"\config\plugins\project-pm");
                    File.WriteAllText(behind + @"\config\plugins\project-pm\x.txt", "x");
                    var path = home.Path + "\\" + link;
                    Directory.CreateDirectory(path.Substring(0, path.LastIndexOf('\\')));
                    Test.Junction(path, behind);
                    var before = Home.Snapshot(home.Root);
                    var said = Test.Fails(Problem.Linked, () => home.Engine.Install(Test.New));
                    Test.Same(Disk.Shown(path), said.Detail);
                    Test.Fails(Problem.Linked, () => home.Engine.Remove());
                    Test.Fails(Problem.Linked, () => home.Engine.Recover());
                    Test.Same(before, Home.Snapshot(home.Root));
                }
        }

        [Test] static void ALinkInsideTheFolderIsNeverFollowed()
        {
            using (var home = new Home())
            {
                home.Engine.Install(Test.Old);
                var behind = home.Root + @"\elsewhere";
                Directory.CreateDirectory(behind);
                foreach (var one in Test.Plugin("1.13.0").Where(one => one.Key.StartsWith("server/"))) File.WriteAllText(behind + "\\" + one.Key.Substring(7), one.Value);
                var before = Home.Snapshot(behind);
                Directory.Delete(home.Target + @"\server", true);
                Test.Junction(home.Target + @"\server", behind);
                Test.Fails(Problem.Linked, () => home.Engine.Install(Test.New));
                Test.True(Disk.IsLink(home.Target + @"\server"));
                // The files behind it have the shipped content and names, and still they are not deleted.
                Test.Names(home.Engine.Remove().Kept, "server");
                Test.Same(before, Home.Snapshot(behind));
            }
        }

        [Test] static void AFileHeldOpenLeavesTheOldVersionWhole()
        {
            using (var home = new Home())
            {
                home.Engine.Install(Test.Old);
                var before = Home.Snapshot(home.Path);
                using (new FileStream(home.Target + @"\server\main.cjs", FileMode.Open, FileAccess.Read, FileShare.Read))
                {
                    Test.True(Test.Fails(Problem.InUse, () => home.Engine.Install(Test.New)).Restored);
                    Test.Same(before, Home.Snapshot(home.Path));
                    Test.True(Test.Fails(Problem.InUse, () => home.Engine.Remove()).Restored);
                    Test.Same(before, Home.Snapshot(home.Path));
                }
                // Let go of within the patience: it goes on by itself.
                var held = new FileStream(home.Target + @"\server\main.cjs", FileMode.Open, FileAccess.Read, FileShare.Read);
                home.Engine.Disk.PatienceMs = 5000;
                using (new Timer(_ => held.Dispose(), null, 500, Timeout.Infinite)) home.Engine.Install(Test.New);
                Test.Holds(home, "1.14.0");
            }
        }

        [Test] static void AProgramWorkingInsideTheFolderLeavesItWhole()
        {
            using (var home = new Home())
            {
                home.Engine.Install(Test.Old);
                var before = Home.Snapshot(home.Path);
                var inside = Process.Start(new ProcessStartInfo("cmd.exe", "/d /k echo ready") { UseShellExecute = false, CreateNoWindow = true, RedirectStandardInput = true, RedirectStandardOutput = true, WorkingDirectory = Disk.Shown(home.Target) });
                try
                {
                    inside.StandardOutput.ReadLine();
                    Test.Fails(Problem.InUse, () => home.Engine.Install(Test.New));
                    Test.Same(before, Home.Snapshot(home.Path));
                    Test.True(!inside.HasExited, "the other program goes on");
                }
                // Its input ends, and so does it. A written "exit" starts with a byte order mark where the console is UTF-8 (GitHub), and is no command then.
                finally { inside.StandardInput.Close(); Test.True(inside.WaitForExit(10000), "the other program ends"); }
                home.Engine.Install(Test.New);
                Test.Holds(home, "1.14.0");
            }
        }

        [Test] static void WritingThatFailsAtAnyMomentPutsEverythingBack()
        {
            foreach (var over in new[] { true, false })
                foreach (var moment in new[] { "work folder", "mark", "plan", "file written", "carried", "ready", "old aside", "new in place", "read back" })
                {
                    if (!over && (moment == "carried" || moment == "old aside")) continue;
                    using (var home = new Home(config: over))
                    {
                        if (over)
                        {
                            home.Engine.Install(Test.Old);
                            File.WriteAllText(home.Target + @"\mine.txt", "mine");
                        }
                        var before = Home.Snapshot(home.Path);
                        var n = 0;
                        home.Engine.OnMoment = name => { if (name == moment && ++n == (moment == "file written" ? 3 : 1)) throw new IOException("There is not enough space on the disk.", unchecked((int)0x80070070)); };
                        var said = Test.Fails(Problem.DiskFull, () => home.Engine.Install(Test.New));
                        Test.True(said.Restored, moment);
                        home.Engine.OnMoment = null;
                        Test.Same(before, Home.Snapshot(home.Path), moment);
                        home.Engine.Install(Test.New);
                        Test.True(home.InPlugins().Contains("project-pm"));
                    }
                }
        }

        [Test] static void EndedAtAnyMomentTheOldOrTheNewIsThereAndTheNextStartCleansUp()
        {
            foreach (var moment in new[] { "work folder", "mark", "plan", "file written", "carried", "ready", "old aside", "new in place", "read back", "old file gone", "plan gone", "mark gone" })
                using (var home = new Home())
                {
                    home.Engine.Install(Test.Old);
                    File.WriteAllText(home.Target + @"\mine.txt", "mine");
                    var rest = home.Rest();
                    Test.True(Test.EndedAt(home, "install", moment, moment == "file written" || moment == "old file gone" ? 2 : 1), "did not come by " + moment);
                    if (moment == "old aside")
                    {
                        // Between the two renames: the old one is whole beside its place, and goes back at the next start.
                        Test.True(!Directory.Exists(home.Target));
                    }
                    else Test.Same("mine", File.ReadAllText(home.Target + @"\mine.txt"));
                    home.Make().Recover();
                    var old = new[] { "work folder", "mark", "plan", "file written", "carried", "ready", "old aside" }.Contains(moment);
                    Test.Holds(home, old ? "1.13.0" : "1.14.0", "mine.txt");
                    Test.Same(rest, home.Rest(), moment);
                    home.Engine.Install(Test.New);
                    Test.Holds(home, "1.14.0", "mine.txt");
                }
        }

        [Test] static void ARemovalEndedInTheMiddleIsFinishedAndGivesThePersonsFilesBack()
        {
            foreach (var moment in new[] { "leaving", "removed file", "removed all" })
                using (var home = new Home())
                {
                    home.Engine.Install(Test.New);
                    File.WriteAllText(home.Target + @"\mine.txt", "mine");
                    var rest = home.Rest();
                    Test.True(Test.EndedAt(home, "remove", moment, 1), moment);
                    home.Make().Recover();
                    Test.Names(Directory.GetFileSystemEntries(home.Target).Select(Path.GetFileName), "mine.txt");
                    Test.Same(rest, home.Rest(), moment);
                }
        }

        [Test] static void AWorkFolderThatIsNotShownToBeOursStays()
        {
            using (var home = new Home())
            {
                // By the right name: with nothing that shows whose it is; with a mark and a stranger's file; with a file in "new" that is in no plan.
                home.Put(@".gemini\config\plugins\.project-pm-setup-" + new string('a', 32) + @"\new\x.txt", "x");
                home.Put(@".gemini\config\plugins\.project-pm-setup-" + new string('b', 32) + @"\made-by-project-pm-setup.txt", "something else");
                Test.True(Test.EndedAt(home, "install", "ready", 1));
                var mine = Directory.GetDirectories(home.Plugins, ".project-pm-setup-*").Single(one => File.Exists(one + @"\plan.json"));
                File.WriteAllText(mine + @"\new\stranger.txt", "x");
                var strangers = home.Rest().Split('\n').Where(one => one.Contains("aaaa") || one.Contains("bbbb") || one.Contains("stranger")).ToArray();
                home.Engine.Install(Test.New);
                Test.Names(home.Rest().Split('\n').Where(one => one.Contains("aaaa") || one.Contains("bbbb") || one.Contains("stranger")), strangers);
                Test.Names(Disk.Walk(mine + @"\new").Select(one => one.Path), "stranger.txt");
                Test.Holds(home, "1.14.0");
            }
        }

        [Test] static void ANewerVersionIsNotReplaced()
        {
            using (var home = new Home())
            {
                home.Engine.Install(Test.New);
                var before = Home.Snapshot(home.Path);
                Test.Same(Installed.Newer, home.Engine.Look("1.13.0").State);
                Test.Same("1.14.0", Test.Fails(Problem.Newer, () => home.Engine.Install(Test.Old)).Detail);
                Test.Same(before, Home.Snapshot(home.Path));
            }
        }

        [Test] static void AFolderOfThatNameThatIsNotOursIsNotTouched()
        {
            foreach (var manifest in new[] { null, "{}", "{\"version\":\"1.0.0\",\"files\":{\"../../mcp_config.json\":\"" + Package.Hash(Test.Bytes("{\"mcpServers\":{\"acme\":{}}}")) + "\",\"plugin.json\":\"" + new string('0', 64) + "\"}}" })
                using (var home = new Home())
                {
                    home.Put(@".gemini\config\plugins\project-pm\plugin.json", "{\"name\":\"someone else's\"}");
                    if (manifest != null) home.Put(@".gemini\config\plugins\project-pm\files.json", manifest);
                    var before = Home.Snapshot(home.Path);
                    Test.Same(Installed.NotOurs, home.Engine.Look("1.14.0").State);
                    Test.Fails(Problem.NotOurs, () => home.Engine.Install(Test.New));
                    Test.Fails(Problem.NotOurs, () => home.Engine.Remove());
                    Test.Same(before, Home.Snapshot(home.Path));
                }
            using (var home = new Home())
            {
                home.Put(@".gemini\config\plugins\project-pm", "a file");
                Test.Fails(Problem.NotOurs, () => home.Engine.Install(Test.New));
                Test.Same("a file", File.ReadAllText(home.Target));
            }
        }

        [Test] static void ReadOnlyFilesAreReplacedAndRemoved()
        {
            using (var home = new Home())
            {
                home.Engine.Install(Test.Old);
                var rest = home.Rest();
                foreach (var item in Disk.Walk(home.Target)) File.SetAttributes(Disk.Join(home.Target, item.Path), File.GetAttributes(Disk.Join(home.Target, item.Path)) | FileAttributes.ReadOnly);
                home.Engine.Install(Test.New);
                Test.Holds(home, "1.14.0");
                foreach (var item in Disk.Walk(home.Target)) File.SetAttributes(Disk.Join(home.Target, item.Path), File.GetAttributes(Disk.Join(home.Target, item.Path)) | FileAttributes.ReadOnly);
                home.Engine.Remove();
                Test.True(!Directory.Exists(home.Target));
                Test.Same(rest, home.Rest());
            }
        }

        [Test] static void AVeryLongProfilePathWorks()
        {
            using (var home = new Home(string.Join("\\", Enumerable.Repeat("很長的 資料夾名稱 " + new string('x', 60), 4))))
            {
                Test.True(Disk.Shown(home.Target).Length > 300);
                home.Engine.Install(Test.Old);
                File.WriteAllText(home.Target + @"\mine.txt", "mine");
                home.Engine.Install(Test.New);
                Test.Holds(home, "1.14.0", "mine.txt");
                Test.Names(home.Engine.Remove().Kept, "mine.txt");
            }
        }

        [Test] static void OnlyOneWorksAtATime()
        {
            using (var home = new Home())
            using (var inside = new ManualResetEvent(false))
            using (var go = new ManualResetEvent(false))
            {
                Exception first = null;
                home.Engine.OnMoment = name => { if (name == "file written") { inside.Set(); go.WaitOne(10000); } };
                var one = new Thread(() => { try { home.Engine.Install(Test.New); } catch (Exception e) { first = e; } });
                one.Start();
                Test.True(inside.WaitOne(10000));
                try
                {
                    Test.Fails(Problem.Busy, () => home.Make().Install(Test.New));
                    Test.Fails(Problem.Busy, () => home.Make().Recover());
                    Test.Fails(Problem.Busy, () => home.Make().Remove());
                }
                finally { go.Set(); one.Join(); }
                Test.Same(null, first);
                Test.Holds(home, "1.14.0");
            }
        }

        [Test] static void WithoutAntigravityNothingIsMadeUnlessItsSettingsFolderIsThere()
        {
            using (var home = new Home(antigravity: false, config: false))
            {
                var before = Home.Snapshot(home.Path);
                Test.Fails(Problem.NoAntigravity, () => home.Engine.Install(Test.New));
                Test.Same(before, Home.Snapshot(home.Path));
            }
            using (var home = new Home(antigravity: false))
            {
                Test.Same(null, home.Engine.Look("1.14.0").Antigravity);
                home.Engine.Install(Test.New);
                Test.Holds(home, "1.14.0");
            }
            using (var home = new Home(config: false))
            {
                home.Engine.Install(Test.New);
                Test.Holds(home, "1.14.0");
            }
        }

        [Test] static void ADamagedZipChangesNothing()
        {
            using (var home = new Home())
            {
                home.Engine.Install(Test.Old);
                var before = Home.Snapshot(home.Path);
                Test.Fails(Problem.Damaged, () => home.Engine.Install(Test.New.Take(Test.New.Length / 2).ToArray()));
                var evil = Test.Plugin("1.14.0");
                evil.Add("../acme/plugin.json", "evil");
                Test.Fails(Problem.Damaged, () => home.Engine.Install(Test.Zip(evil, "1.14.0")));
                Test.Same(before, Home.Snapshot(home.Path));
            }
        }

        [Test] static void GitIsFoundByItsFile()
        {
            using (var home = new Home())
            {
                Test.True(!home.Engine.Look("1.14.0").Git);
                home.Put(@"Git\cmd\git.exe", "");
                Test.True(home.Engine.Look("1.14.0").Git);
            }
        }

        [Test] static void TheRealPlacesAreTheOnesWindowsNames()
        {
            // Read only: what the released program asks, and that a variable in the environment does not lead it elsewhere.
            var was = Environment.GetEnvironmentVariable("USERPROFILE");
            Environment.SetEnvironmentVariable("USERPROFILE", @"C:\elsewhere");
            try { Test.Same(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), Places.Real().Home); Test.True(Places.Real().Home != @"C:\elsewhere"); }
            finally { Environment.SetEnvironmentVariable("USERPROFILE", was); }
        }
    }
}
