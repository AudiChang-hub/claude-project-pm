using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Web.Script.Serialization;

namespace ProjectPm.Setup.Tests
{
    /// <summary>
    /// The plugin's own update (core/src/antigravity/swap.ts) leaves a work folder when it is killed. The steps here are
    /// its steps, one by one, so that the installer can be opened after any of them.
    /// </summary>
    static class UpdateTests
    {
        const string Work = ".project-pm-update-Ab12Cd";

        static Dictionary<string, string> All(string version)
        {
            var files = Test.Plugin(version);
            var hashes = files.ToDictionary(one => one.Key, one => Package.Hash(Test.Bytes(one.Value)));
            files.Add("files.json", new JavaScriptSerializer().Serialize(new Dictionary<string, object> { { "version", version }, { "files", hashes } }));
            return files;
        }

        static string In(string root, string name) { return Disk.Join(root, name); }

        static void Write(string path, string text)
        {
            Directory.CreateDirectory(path.Substring(0, path.LastIndexOf('\\')));
            File.WriteAllText(path, text);
        }

        /// <summary>As the update does it: a read-only mark does not stop it.</summary>
        static void Delete(string path)
        {
            File.SetAttributes(path, FileAttributes.Normal);
            File.Delete(path);
        }

        static void Over(string from, string to)
        {
            Directory.CreateDirectory(to.Substring(0, to.LastIndexOf('\\')));
            if (File.Exists(to)) Delete(to);
            File.Move(from, to);
        }

        static Home Installed()
        {
            var home = new Home();
            foreach (var one in All("1.13.0")) Write(In(home.Target, one.Key), one.Value);
            Write(home.Target + @"\mine.txt", "mine");
            return home;
        }

        static string Owner(int pid) { return "{\"pid\":" + pid + "}"; }

        /// <summary>Everything the update does to the disk, in its order.</summary>
        static List<Action> Steps(Home home, int pid)
        {
            Dictionary<string, string> from = All("1.13.0"), to = All("1.14.0");
            var work = home.Plugins + "\\" + Work;
            var steps = new List<Action> { () => Directory.CreateDirectory(work), () => Write(work + @"\owner.json", Owner(pid)) };
            foreach (var one in to) { var file = one; steps.Add(() => Write(In(work + @"\new", file.Key), file.Value)); }
            foreach (var one in from) { var file = one; steps.Add(() => Write(In(work + @"\old", file.Key), file.Value)); }
            Func<Dictionary<string, string>, Dictionary<string, string>> hashed = files => files.ToDictionary(one => one.Key, one => Package.Hash(Test.Bytes(one.Value)));
            steps.Add(() => Write(work + @"\plan.json", new JavaScriptSerializer().Serialize(new Dictionary<string, object> { { "from", hashed(from) }, { "to", hashed(to) } })));
            foreach (var one in to.Keys.OrderBy(name => name == "files.json" ? 1 : 0))
            {
                var name = one;
                if (!from.ContainsKey(name) || from[name] != to[name]) steps.Add(() => Over(In(work + @"\new", name), In(home.Target, name)));
            }
            foreach (var one in from.Keys.Where(name => !to.ContainsKey(name))) { var name = one; steps.Add(() => Delete(In(home.Target, name))); }
            foreach (var one in new[] { "new", "old" }) { var folder = one; steps.Add(() => Directory.Delete(work + "\\" + folder, true)); }
            steps.Add(() => File.Delete(work + @"\plan.json"));
            steps.Add(() => File.Delete(work + @"\owner.json"));
            return steps;
        }

        static readonly string[] Clean = { ".project-pm-setup-mine", "acme", "project-pm" };

        static string Whole(Home home, string why)
        {
            var version = File.ReadAllText(home.Target + @"\plugin.json").Contains("1.14.0") ? "1.14.0" : "1.13.0";
            Test.Holds(home, version, "mine.txt");
            Test.Same("mine", File.ReadAllText(home.Target + @"\mine.txt"), why);
            Test.Same(string.Join(", ", Clean), string.Join(", ", home.InPlugins()), why);
            return version;
        }

        /// <summary>A number no process has: one that just ended could be another's a moment later.</summary>
        static int Dead() { return 999999999; }

        static int Mid(Home home, int pid)
        {
            var steps = Steps(home, pid);
            var n = 0;
            while (!File.Exists(home.Target + @"\plugin.json") || !File.ReadAllText(home.Target + @"\plugin.json").Contains("1.14.0")) steps[n++]();
            return n;
        }

        [Test] static void AnUpdateKilledAtAnyStepIsPutRightWhenTheInstallerOpens()
        {
            var seen = new HashSet<string>();
            var pid = Dead();
            int count;
            using (var home = Installed()) count = Steps(home, pid).Count;
            for (var n = 0; n <= count; n++)
                using (var home = Installed())
                {
                    var steps = Steps(home, pid);
                    for (var i = 0; i < n; i++) steps[i]();
                    home.Engine.Recover();
                    seen.Add(Whole(home, "step " + n));
                }
            Test.Names(seen.OrderBy(one => one), "1.13.0", "1.14.0");
        }

        [Test] static void ThePuttingRightCanBeKilledAtAnyStepToo()
        {
            var pid = Dead();
            for (var at = 1; ; at++)
                using (var home = Installed())
                {
                    Mid(home, pid);
                    var n = 0;
                    home.Engine.OnMoment = name => { if (++n == at) throw new InvalidOperationException("killed"); };
                    var killed = false;
                    try { home.Engine.Recover(); }
                    catch (SetupException) { killed = true; }
                    home.Make().Recover();
                    Whole(home, "step " + at);
                    if (!killed) { Test.True(at > 5, "only " + at + " steps"); break; }
                }
        }

        [Test] static void WithoutTheNewFilesTheOldVersionComesBack()
        {
            using (var home = Installed())
            {
                Mid(home, Dead());
                Directory.Delete(home.Plugins + "\\" + Work + @"\new", true);
                home.Engine.Recover();
                Test.Same("1.13.0", Whole(home, "no new/"));
            }
        }

        [Test] static void AFileChangedSinceTheKillIsKeptBesideOurs()
        {
            using (var home = Installed())
            {
                Mid(home, Dead());
                File.WriteAllText(home.Target + @"\server\main.cjs", "my own");
                home.Engine.Recover();
                Test.Holds(home, "1.14.0", "mine.txt", "server/main.cjs.yours");
                Test.Same("my own", File.ReadAllText(home.Target + @"\server\main.cjs.yours"));
            }
        }

        [Test] static void WhatTheVersionBeforeLeftWithTheFolderMovedAsideIsBroughtBack()
        {
            using (var home = Installed())
            {
                var work = home.Plugins + "\\" + Work;
                foreach (var one in All("1.14.0")) Write(In(work + @"\new", one.Key), one.Value);
                Write(work + @"\new\mine.txt", "mine");
                Directory.Move(home.Target, work + @"\old");
                home.Engine.Recover();
                Test.Same("1.13.0", Whole(home, "moved aside"));
            }
        }

        [Test] static void WhatTheVersionBeforeLeftHalfChangedIsFinished()
        {
            using (var home = Installed())
            {
                var work = home.Plugins + "\\" + Work;
                foreach (var one in All("1.13.0")) Write(In(work + @"\old", one.Key), one.Value);
                foreach (var one in All("1.14.0")) Write(In(work + @"\new", one.Key), one.Value);
                Over(work + @"\new\plugin.json", home.Target + @"\plugin.json");
                home.Engine.Recover();
                Test.Same("1.14.0", Whole(home, "half changed"));
            }
        }

        [Test] static void AnUpdateThatIsRunningIsLeftToIt()
        {
            using (var home = Installed())
            {
                Mid(home, Process.GetCurrentProcess().Id);
                var before = Home.Snapshot(home.Path);
                home.Engine.Recover();
                Test.Fails(Problem.Busy, () => home.Engine.Install(Test.New));
                Test.Fails(Problem.Busy, () => home.Engine.Remove());
                Test.Same(before, Home.Snapshot(home.Path));
            }
        }

        [Test] static void ALinkInAWorkFolderIsNotFollowedAndNothingIsDeletedThroughIt()
        {
            foreach (var where in new[] { "old", "new", null })
                using (var home = Installed())
                {
                    var away = home.Path + @"\away";
                    foreach (var one in All("1.13.0")) Write(In(away, one.Key), one.Value);
                    var work = home.Plugins + "\\" + Work;
                    if (where == null) Test.Junction(work, away);
                    else
                    {
                        Mid(home, Dead());
                        Directory.Delete(work + "\\" + where, true);
                        Test.Junction(work + "\\" + where, away);
                    }
                    var before = Home.Snapshot(home.Path);
                    home.Engine.Recover();
                    Test.Same(before, Home.Snapshot(home.Path), where ?? "the folder");
                }
        }

        /// <summary>Marked read-only, as a folder copied from a disc or a backup is.</summary>
        static void Lock(Home home)
        {
            foreach (var item in Disk.Walk(home.Target).Where(one => !one.Folder)) File.SetAttributes(Disk.Join(home.Target, item.Path), FileAttributes.ReadOnly);
        }

        [Test] static void WithReadOnlyFilesAnUpdateKilledAtAnyStepIsPutRight()
        {
            var seen = new HashSet<string>();
            var pid = Dead();
            int count;
            using (var home = Installed()) count = Steps(home, pid).Count;
            for (var n = 0; n <= count; n++)
                using (var home = Installed())
                {
                    Lock(home);
                    var steps = Steps(home, pid);
                    for (var i = 0; i < n; i++) steps[i]();
                    home.Engine.Recover();
                    seen.Add(Whole(home, "step " + n));
                }
            Test.Names(seen.OrderBy(one => one), "1.13.0", "1.14.0");
        }

        [Test] static void WhenItCannotBeFinishedTheOldVersionComesBack()
        {
            using (var home = Installed())
            {
                Mid(home, Dead());
                var program = In(home.Target, "server/main.cjs");
                // The steps replace it after plugin.json: put the old one back where they did not.
                File.WriteAllText(program, All("1.13.0")["server/main.cjs"]);
                Write(In(home.Plugins + "\\" + Work + @"\new", "server/main.cjs"), All("1.14.0")["server/main.cjs"]);
                // Open like this it can be read, and nothing can take its place.
                using (new FileStream(program, FileMode.Open, FileAccess.Read, FileShare.Read)) home.Engine.Recover();
                Test.Same("1.13.0", Whole(home, "held"));
            }
        }

        [Test] static void WithNeitherVersionCompleteInstallingPutsAWholeOneAndKeepsThePersonsFiles()
        {
            using (var home = Installed())
            {
                Mid(home, Dead());
                File.Delete(In(home.Plugins + "\\" + Work + @"\new", "server/main.cjs"));
                File.Delete(In(home.Plugins + "\\" + Work + @"\old", "plugin.json"));
                home.Engine.Recover();
                Test.Same(ProjectPm.Setup.Installed.Older, home.Engine.Look("1.14.0").State);
                home.Engine.Install(Test.New);
                home.Engine.Recover();
                foreach (var one in Test.Plugin("1.14.0")) Test.Same(Package.Hash(Test.Bytes(one.Value)), Disk.HashOf(In(home.Target, one.Key)), one.Key);
                Test.Same("mine", File.ReadAllText(home.Target + @"\mine.txt"));
                // The update's work folder is gone. The installer may keep one of its own: only copies of what is in place.
                var left = home.InPlugins().Where(name => !Clean.Contains(name)).ToList();
                Test.True(left.All(name => name.StartsWith(".project-pm-setup-")), string.Join(", ", left));
                foreach (var folder in left.Select(name => home.Plugins + "\\" + name + @"\old"))
                    foreach (var item in Disk.Walk(folder).Where(one => !one.Folder))
                        Test.Same(Disk.HashOf(In(home.Target, item.Path)), Disk.HashOf(In(folder, item.Path)), item.Path);
            }
        }

        [Test] static void AnotherWholeVersionPutThereAfterTheKillStays()
        {
            using (var home = Installed())
            {
                Mid(home, Dead());
                foreach (var one in All("1.15.0")) Write(In(home.Target, one.Key), one.Value);
                home.Engine.Recover();
                Test.Same("1.15.0", File.ReadAllText(home.Target + @"\plugin.json").Contains("1.15.0") ? "1.15.0" : "another");
                Test.Holds(home, "1.15.0", "mine.txt");
                Test.Same(string.Join(", ", Clean), string.Join(", ", home.InPlugins()));
            }
        }

        // ---- A folder that is not one whole version

        static void Repairs(Home home, string why)
        {
            using (var one = new Shown(home.Make(), Test.New, "1.14.0"))
            {
                one.Comes("damaged");
                Test.True(one.Says().Contains("不齊") && one.Says().Contains("修復") && !one.Says().Contains("已經裝好了") && !one.Says().Contains("✓"), why + ": " + one.Says());
                one.Press("Install");
                one.Comes("done");
                Test.True(!one.Says().Contains("你改過的"), one.Says());
            }
            foreach (var file in Test.Plugin("1.14.0")) Test.Same(Package.Hash(Test.Bytes(file.Value)), Disk.HashOf(In(home.Target, file.Key)), why + ": " + file.Key);
            Test.Same("mine", File.ReadAllText(home.Target + @"\mine.txt"), why);
        }

        [Test] static void AFolderLeftWithNeitherVersionCompleteSaysSoAndIsRepaired()
        {
            using (var home = Installed())
            {
                Mid(home, Dead());
                File.Delete(In(home.Plugins + "\\" + Work + @"\new", "server/main.cjs"));
                File.Delete(In(home.Plugins + "\\" + Work + @"\old", "plugin.json"));
                Repairs(home, "neither");
            }
        }

        [Test] static void AFolderThatLostItsListOfFilesIsRepairedNotRefused()
        {
            foreach (var broken in new[] { null, "not a list" })
                using (var home = Installed())
                {
                    Delete(home.Target + @"\files.json");
                    if (broken != null) File.WriteAllText(home.Target + @"\files.json", broken);
                    File.WriteAllText(home.Target + @"\plugin.json", "{\"name\":\"project-pm\",\"version\":\"1.13.0\"}");
                    Repairs(home, broken ?? "no list");
                }
        }

        [Test] static void AFolderThatLostItsListIsNeverPutBackToAnOlderVersion()
        {
            using (var home = Installed())
            {
                Delete(home.Target + @"\files.json");
                File.WriteAllText(home.Target + @"\plugin.json", "{\"name\":\"project-pm\",\"version\":\"1.15.0\"}");
                var before = Home.Snapshot(home.Path);
                using (var one = new Shown(home.Make(), Test.New, "1.14.0"))
                {
                    one.Comes("damaged");
                    Test.True(one.Says().Contains("最新版"), one.Says());
                    one.Press("GetLatest");
                    Test.Names(one.Opened, "https://github.com/AudiChang-hub/claude-project-pm/releases/latest");
                }
                Test.Fails(Problem.Newer, () => home.Engine.Install(Test.New));
                Test.Same(before, Home.Snapshot(home.Path));
            }
        }

        // ---- A plan that says nothing

        /// <summary>Cut off, zeros after a power cut, or JSON of another shape.</summary>
        static readonly string[] Torn = { "one file", "", "{bad", "\0\0\0\0", "null", "{}", "[]", "{\"from\":{},\"to\":{}}", "{\"from\":[],\"to\":[]}", "{\"from\":{\"plugin.json\":\"" + "00000000000000000000000000000000" + "00000000000000000000000000000000" + "\"},\"to\":{}}", "{\"from\":{\"files.json\":1},\"to\":{\"files.json\":2}}" };

        /// <summary>Ended before the first change ("before"), half done ("mid") or with the new version in place ("after").</summary>
        static void TornAt(Home home, string stage, string plan, params string[] lost)
        {
            var work = home.Plugins + "\\" + Work;
            var steps = Steps(home, Dead());
            if (stage == "mid") { var n = 0; while (!File.ReadAllText(home.Target + @"\plugin.json").Contains("1.14.0")) steps[n++](); }
            else
            {
                // The plan's own step, or the last one before new/ and old/ go.
                var n = 0;
                while (!File.Exists(work + @"\plan.json")) steps[n++]();
                if (stage == "after") while (n < steps.Count - 4) steps[n++]();
            }
            File.WriteAllText(work + @"\plan.json", plan == "one file" ? new JavaScriptSerializer().Serialize(new[] { "1.13.0", "1.14.0" }.Select((version, at) => new { at, version }).ToDictionary(one => one.at == 0 ? "from" : "to", one => new Dictionary<string, string> { { "server/main.cjs", Package.Hash(Test.Bytes(Test.Plugin(one.version)["server/main.cjs"])) } })) : plan);
            foreach (var name in lost) if (File.Exists(In(work, name))) Delete(In(work, name));
        }

        static string Version(Home home) { return new JavaScriptSerializer().Deserialize<Dictionary<string, object>>(File.ReadAllText(home.Target + @"\files.json"))["version"].ToString(); }

        [Test] static void WithADamagedPlanTheVersionThatIsAllThereComesBack()
        {
            const string noOld = "old/plugin.json", noNew = "new/server/main.cjs";
            var cases = new[]
            {
                new[] { "before", "" }, new[] { "before", "", noOld }, new[] { "before", "1.13.0", noNew }, new[] { "before", "1.13.0", noOld, noNew },
                new[] { "mid", "" }, new[] { "mid", "1.14.0", noOld }, new[] { "mid", "1.13.0", noNew },
                new[] { "after", "1.14.0" }, new[] { "after", "1.14.0", noOld },
                new[] { "mid", "1.14.0", "old/files.json" }, new[] { "mid", "1.13.0", "new/files.json" }, new[] { "mid", "1.13.0", "old/files.json", "new/files.json" },
            };
            foreach (var plan in Torn)
                foreach (var one in cases)
                    using (var home = Installed())
                    {
                        var why = plan + " " + string.Join(" ", one);
                        TornAt(home, one[0], plan, one.Skip(2).ToArray());
                        home.Engine.Recover();
                        Test.True(!home.Engine.Look("1.14.0").Incomplete, why);
                        if (one[1] != "") Test.Same(one[1], Version(home), why);
                        foreach (var file in Test.Plugin(Version(home))) Test.Same(file.Value, File.ReadAllText(In(home.Target, file.Key)), why + ": " + file.Key);
                        Test.Same("mine", File.ReadAllText(home.Target + @"\mine.txt"), why);
                        Test.Same(string.Join(", ", Clean), string.Join(", ", home.InPlugins()), why);
                    }
        }

        [Test] static void WithADamagedPlanThePuttingRightCanBeKilledAtAnyStepToo()
        {
            foreach (var stage in new[] { "before", "mid", "after" })
                for (var at = 1; ; at++)
                    using (var home = Installed())
                    {
                        TornAt(home, stage, "");
                        var n = 0;
                        home.Engine.OnMoment = name => { if (++n == at) throw new InvalidOperationException("killed"); };
                        var killed = false;
                        try { home.Engine.Recover(); }
                        catch (SetupException) { killed = true; }
                        home.Make().Recover();
                        Whole(home, stage + " " + at);
                        if (!killed) break;
                    }
        }

        [Test] static void WithADamagedPlanAFileChangedSinceIsKept()
        {
            foreach (var stage in new[] { "before", "mid", "after" })
                using (var home = Installed())
                {
                    TornAt(home, stage, "");
                    File.WriteAllText(home.Target + @"\server\main.cjs", "my own");
                    home.Engine.Recover();
                    Test.True(!home.Engine.Look("1.14.0").Incomplete, stage);
                    Test.Holds(home, Version(home), "mine.txt", "server/main.cjs.yours");
                    Test.Same("my own", File.ReadAllText(home.Target + @"\server\main.cjs.yours"), stage);
                }
        }

        [Test] static void WithADamagedPlanACopyThatIsNoVersionsIsKeptAndNotSpokenOfLater()
        {
            using (var home = Installed())
            {
                TornAt(home, "mid", "");
                var copy = home.Plugins + "\\" + Work + @"\old\server\main.cjs";
                File.WriteAllText(copy, "my own");
                home.Engine.Recover();
                Test.Holds(home, "1.14.0", "mine.txt");
                Test.Same("my own", File.ReadAllText(copy));
                Test.Names(Directory.GetFileSystemEntries(home.Plugins + "\\" + Work).Select(Path.GetFileName), "old");
                File.WriteAllText(home.Target + @"\plugin.json", "{\"name\":\"project-pm\",\"changed\":true}");
                home.Engine.Recover();
                Test.True(!home.Engine.Look("1.14.0").Incomplete);
            }
        }

        [Test] static void WithADamagedPlanAndNeitherVersionCompleteItSaysSoAndNothingIsLeftAfterTheRepair()
        {
            foreach (var plan in new[] { "", "{bad", "{}" })
                using (var home = Installed())
                {
                    TornAt(home, "mid", plan, "new/server/main.cjs", "old/plugin.json");
                    var before = Home.Snapshot(home.Path);
                    home.Engine.Recover();
                    Test.Same(before, Home.Snapshot(home.Path), plan);
                    Repairs(home, "torn " + plan);
                    Test.True(!home.InPlugins().Contains(Work), plan + ": " + string.Join(", ", home.InPlugins()));
                    // A file of the plugin that the person changes later is just that.
                    File.WriteAllText(home.Target + @"\mcp_config.json", "{\"mine\":1}");
                    home.Engine.Recover();
                    Test.True(!home.Engine.Look("1.14.0").Incomplete, plan);
                }
        }

        [Test] static void WithADamagedPlanAndNoListAnywhereNothingIsTouched()
        {
            foreach (var plan in Torn)
                using (var home = Installed())
                {
                    TornAt(home, "mid", plan, "old/files.json", "new/files.json");
                    File.WriteAllText(home.Target + @"\files.json", "");
                    var before = Home.Snapshot(home.Path);
                    home.Engine.Recover();
                    Test.Same(before, Home.Snapshot(home.Path), plan);
                    Test.True(home.Engine.Look("1.14.0").Incomplete, plan);
                }
        }

        [Test] static void WithADamagedPlanAndAnotherVersionsListThatIsNotWholeItIsNotPutBackToAnOlderOne()
        {
            using (var home = Installed())
            {
                TornAt(home, "mid", "");
                File.WriteAllText(home.Target + @"\files.json", All("1.12.0")["files.json"]);
                var before = Home.Snapshot(home.Path);
                home.Engine.Recover();
                Test.Same(before, Home.Snapshot(home.Path));
                Test.True(home.Engine.Look("1.14.0").Incomplete);
            }
        }

        [Test] static void TheRepairLeavesAFolderThatIsNotAnUpdates()
        {
            using (var home = Installed())
            {
                var theirs = home.Plugins + @"\.project-pm-update-of-mine";
                Write(theirs + @"\plan.json", "");
                Write(theirs + @"\old\note.txt", "mine");
                home.Engine.Install(Test.New);
                Test.Same("mine", File.ReadAllText(theirs + @"\old\note.txt"));
                Test.True(File.Exists(theirs + @"\plan.json"));
            }
        }

        // ---- What a removal left

        static Home Removed()
        {
            var home = new Home();
            home.Engine.Install(Test.Old);
            Write(home.Target + @"\mine.txt", "mine");
            Write(home.Target + @"\skills\mine\SKILL.md", "mine too");
            File.WriteAllText(home.Target + @"\plugin.json", "{\"name\":\"project-pm\",\"changed\":true}");
            home.Engine.Remove();
            return home;
        }

        [Test] static void AfterARemovalThatKeptThePersonsFilesItCanBeInstalledAgain()
        {
            using (var home = Removed())
            {
                Test.Same(ProjectPm.Setup.Installed.Nothing, home.Engine.Look("1.14.0").State);
                Test.Same(0, home.Engine.Remove().Kept.Count);
                home.Engine.Install(Test.New);
                Test.Holds(home, "1.14.0", "mine.txt", "skills/mine/SKILL.md", "plugin.json.yours");
                Test.Same("mine", File.ReadAllText(home.Target + @"\mine.txt"));
                Test.Same("mine too", File.ReadAllText(home.Target + @"\skills\mine\SKILL.md"));
                Test.Names(home.Engine.Remove().Kept, "mine.txt", "plugin.json.yours", "skills/mine/SKILL.md");
                Test.Same(ProjectPm.Setup.Installed.Nothing, home.Engine.Look("1.14.0").State);
            }
        }

        [Test] static void AnotherProgramsFolderOfThatNameIsStillRefused()
        {
            // One that never was ours, with no plugin.json either; one that another program took over after a removal.
            foreach (var over in new[] { false, true })
                using (var home = over ? Removed() : new Home())
                {
                    if (over) File.WriteAllText(home.Target + @"\plugin.json", "{\"name\":\"someone else's\"}");
                    else Write(home.Target + @"\data.bin", "theirs");
                    var before = Home.Snapshot(home.Path);
                    Test.Same(ProjectPm.Setup.Installed.NotOurs, home.Engine.Look("1.14.0").State);
                    Test.Fails(Problem.NotOurs, () => home.Engine.Install(Test.New));
                    Test.Fails(Problem.NotOurs, () => home.Engine.Remove());
                    Test.Same(before, Home.Snapshot(home.Path));
                }
        }
    }
}
