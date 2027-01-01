using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Web.Script.Serialization;
using Microsoft.Win32;

namespace ProjectPm.Setup
{
    /// <summary>Where things are on this computer. The released program only ever asks Windows.</summary>
    public class Places
    {
        public string Home;
        public string LocalAppData;
        /// <summary>Folders that may hold git.exe.</summary>
        public Func<IEnumerable<string>> GitFolders;

        public static Places Real()
        {
            return new Places
            {
                Home = Environment.GetFolderPath(Environment.SpecialFolder.UserProfile),
                LocalAppData = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                GitFolders = RealGitFolders,
            };
        }

        /// <summary>From the registry too: a Git installed a minute ago is not yet in this program's own PATH.</summary>
        static IEnumerable<string> RealGitFolders()
        {
            foreach (var target in new[] { EnvironmentVariableTarget.Process, EnvironmentVariableTarget.User, EnvironmentVariableTarget.Machine })
            {
                string path = null;
                try { path = Environment.GetEnvironmentVariable("Path", target); }
                catch (System.Security.SecurityException) { }
                foreach (var folder in (path ?? "").Split(';')) yield return folder;
            }
            foreach (var hive in new[] { RegistryHive.CurrentUser, RegistryHive.LocalMachine })
            {
                string folder = null;
                try
                {
                    using (var root = RegistryKey.OpenBaseKey(hive, RegistryView.Registry64))
                    using (var key = root.OpenSubKey(@"SOFTWARE\GitForWindows"))
                        folder = key == null ? null : key.GetValue("InstallPath") as string;
                }
                catch (Exception e) { if (!(e is System.Security.SecurityException || e is UnauthorizedAccessException || e is IOException)) throw; }
                if (folder != null) yield return folder + @"\cmd";
            }
        }
    }

    public enum Installed { Nothing, Older, Same, Newer, NotOurs }

    /// <summary>What the first screen says.</summary>
    public class Found
    {
        /// <summary>antigravity.exe, or null.</summary>
        public string Antigravity;
        public string AntigravityVersion;
        /// <summary>Its settings folder is there: the plugin can be put in, whether or not the program was found.</summary>
        public bool Config;
        public bool Git;
        public Installed State;
        public string Version;
        /// <summary>Installed, but not one whole version: an unfinished update, or the list of files is lost.</summary>
        public bool Incomplete;
        /// <summary>The list of files is lost: which ones are the plugin's is not known, so it cannot be removed.</summary>
        public bool Unlisted;
    }

    public class Outcome
    {
        /// <summary>The person's files that were changed or in the way of a new one: from "/"-path to the name they have now.</summary>
        public Dictionary<string, string> Renamed = new Dictionary<string, string>();
        /// <summary>What stays after a removal, by its path in the plugin's folder.</summary>
        public List<string> Kept = new List<string>();
        /// <summary>A folder left aside with something in it that this program did not make, or null.</summary>
        public string LeftIn;
    }

    /// <summary>
    /// Puts the plugin into Antigravity's plugin folder and takes it out again; no window here, so tests can run it.
    ///
    /// Everything is made ready in a work folder beside the plugin's (`.project-pm-setup-…`, which has no plugin.json, so
    /// Antigravity does not take it for a plugin), checked there, and put in place by renaming. The old folder stays whole
    /// in the work folder until the new one has been read back in its place. Whatever stops this program in between, the
    /// next start finds the work folder and puts the old one back, or finishes. Nothing is deleted by folder: only files
    /// this program knows by their content or wrote itself, one by one.
    /// </summary>
    public partial class Engine
    {
        const string Mark = "Made by the Project PM installer for Antigravity. It is cleaned up the next time the installer is opened.\r\n";
        const string MarkName = "made-by-project-pm-setup.txt";
        const string PlanName = "plan.json";
        static readonly Regex WorkShape = new Regex(@"^\.project-pm-setup-[0-9a-f]{32}\z");

        public readonly Places Places;
        public readonly Disk Disk = new Disk();
        readonly string config, plugins, target;

        /// <summary>The step (0, 1, 2) and how much of it is done, 0 to 1.</summary>
        public Action<int, double> Progress = delegate { };

        public Engine(Places places)
        {
            if (string.IsNullOrEmpty(places.Home) || !Path.IsPathRooted(places.Home)) throw new SetupException(Problem.Other, "no user folder");
            Places = places;
            config = Disk.Long(Path.Combine(places.Home, ".gemini", "config"));
            plugins = config + @"\plugins";
            target = plugins + @"\project-pm";
        }

        public string Target { get { return Disk.Shown(target); } }

        /// <summary>Only the tests' program listens here, to fail or to end at a named moment.</summary>
        internal Action<string> OnMoment = null;

        [Conditional("TESTS")]
        void Moment(string name) { if (OnMoment != null) OnMoment(name); }

        // ---- What is there

        public Found Look(string offered)
        {
            var found = new Found { State = Installed.Nothing };
            var program = string.IsNullOrEmpty(Places.LocalAppData) ? null : Path.Combine(Places.LocalAppData, "Programs", "antigravity", "antigravity.exe");
            if (program != null && File.Exists(program))
            {
                found.Antigravity = program;
                var info = FileVersionInfo.GetVersionInfo(program);
                var version = Regex.Match(info.ProductVersion ?? info.FileVersion ?? "", @"^\d+\.\d+(\.\d+)?");
                found.AntigravityVersion = version.Success ? version.Value : null;
            }
            found.Config = Disk.IsFolder(config);
            found.Git = HasGit();
            string version2;
            found.State = State(offered, out version2);
            found.Version = version2;
            if (found.State != Installed.Nothing && found.State != Installed.NotOurs)
            {
                found.Unlisted = ManifestIn(target) == null;
                found.Incomplete = found.Unlisted || LeftHalfDone();
            }
            return found;
        }

        bool HasGit()
        {
            foreach (var folder in Places.GitFolders())
            {
                var clean = Environment.ExpandEnvironmentVariables(folder ?? "").Trim().Trim('"');
                try { if (clean.Length > 0 && Path.IsPathRooted(clean) && File.Exists(Path.Combine(clean, "git.exe"))) return true; }
                catch (ArgumentException) { }
            }
            return false;
        }

        Installed State(string offered, out string version)
        {
            version = null;
            var there = Disk.Attributes(target);
            if (there == null) return Installed.Nothing;
            if ((there.Value & FileAttributes.Directory) == 0 || (there.Value & FileAttributes.ReparsePoint) != 0) return Installed.NotOurs;
            if (Directory.GetFileSystemEntries(target).Length == 0) return Installed.Nothing;
            var manifest = ManifestIn(target);
            // Only the person's files, left by a removal: installing again keeps them.
            if (manifest == null)
            {
                if (RemovedFromHere()) return Installed.Nothing;
                // Ours by its own name, with the list of files lost: it can be repaired, never put back to an older one.
                if (!OurPlugin(out version)) return Installed.NotOurs;
                return version != null && Manifest.Compare(version, offered) > 0 ? Installed.Newer : Installed.Same;
            }
            version = manifest.Version;
            var order = Manifest.Compare(version, offered);
            return order < 0 ? Installed.Older : order == 0 ? Installed.Same : Installed.Newer;
        }

        static Manifest ManifestIn(string folder)
        {
            var path = Disk.Join(folder, Manifest.Name);
            var a = Disk.Attributes(path);
            if (a == null || (a.Value & (FileAttributes.Directory | FileAttributes.ReparsePoint)) != 0 || new FileInfo(path).Length > 16 * 1024 * 1024) return null;
            string why;
            using (var file = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete))
            using (var all = new MemoryStream())
            {
                file.CopyTo(all);
                return Manifest.Parse(all.ToArray(), out why);
            }
        }

        // ---- One at a time

        T Alone<T>(Func<T> act)
        {
            var name = @"Global\project-pm-antigravity-setup-" + Package.Hash(Encoding.UTF8.GetBytes(target.ToUpperInvariant())).Substring(0, 32);
            Mutex one = null;
            var mine = false;
            try
            {
                try { one = new Mutex(false, name); }
                catch (UnauthorizedAccessException e) { throw new SetupException(Problem.Busy, name, e); }
                // Another one that was ended in the middle: what it left is dealt with by Recover.
                try { mine = one.WaitOne(0); }
                catch (AbandonedMutexException) { mine = true; }
                if (!mine) throw new SetupException(Problem.Busy, name);
                return act();
            }
            catch (Exception e)
            {
                if (e is SetupException) throw;
                throw Said(e);
            }
            finally
            {
                if (mine) one.ReleaseMutex();
                if (one != null) one.Dispose();
            }
        }

        static SetupException Said(Exception e)
        {
            var known = e as SetupException;
            if (known != null) return known;
            var code = Disk.Code(e);
            var problem = code == 32 || code == 33 ? Problem.InUse : code == 5 ? Problem.Denied : code == 112 || code == 39 ? Problem.DiskFull : Problem.Other;
            return new SetupException(problem, e.Message, e);
        }

        /// <summary>No folder on the way from the person's own folder may be a link: what is behind it is not ours to change.</summary>
        void NoLinks()
        {
            foreach (var path in new[] { Path.GetDirectoryName(config), config, plugins, target })
            {
                var a = Disk.Attributes(path);
                if (a == null) continue;
                if ((a.Value & FileAttributes.ReparsePoint) != 0) throw new SetupException(Problem.Linked, Disk.Shown(path));
                if ((a.Value & FileAttributes.Directory) == 0) throw new SetupException(path == target ? Problem.NotOurs : Problem.Other, Disk.Shown(path));
            }
        }

        // ---- The work folder

        class Work
        {
            public string Root;
            public string New { get { return Root + @"\new"; } }
            public string Old { get { return Root + @"\old"; } }
            public string Leaving { get { return Root + @"\leaving"; } }
            /// <summary>Every path written under new, before the first is.</summary>
            public List<string> Files = new List<string>();
            /// <summary>The person's files and folders that go along: path in the old folder, path in the new.</summary>
            public Dictionary<string, string> Carried = new Dictionary<string, string>();
        }

        Work Begin(List<string> files, Dictionary<string, string> carried)
        {
            var work = new Work { Root = plugins + @"\.project-pm-setup-" + Guid.NewGuid().ToString("N"), Files = files, Carried = carried };
            try
            {
                Directory.CreateDirectory(work.Root);
                Moment("work folder");
                Disk.Write(Disk.Join(work.Root, MarkName), Encoding.ASCII.GetBytes(Mark));
                Moment("mark");
                var json = new JavaScriptSerializer { MaxJsonLength = int.MaxValue };
                Disk.Write(Disk.Join(work.Root, PlanName), Encoding.UTF8.GetBytes(json.Serialize(new Dictionary<string, object> { { "files", files }, { "carried", carried } })));
                Moment("plan");
            }
            catch
            {
                try { End(work); }
                catch (Exception e) { if (!(e is IOException || e is UnauthorizedAccessException)) throw; }
                throw;
            }
            return work;
        }

        /// <summary>The work folder as this program made it, or null when that cannot be shown.</summary>
        static Work Proven(string root)
        {
            if (Disk.IsLink(root) || !Disk.IsFolder(root)) return null;
            var known = new HashSet<string>(StringComparer.OrdinalIgnoreCase) { MarkName, PlanName, "new", "old", "leaving" };
            var there = new DirectoryInfo(root).GetFileSystemInfos();
            // Ended before the mark was written.
            if (there.Length == 0) return new Work { Root = root };
            foreach (var one in there)
            {
                var folder = (one.Attributes & FileAttributes.Directory) != 0;
                if ((one.Attributes & FileAttributes.ReparsePoint) != 0 || !known.Contains(one.Name) || folder == (one.Name == MarkName || one.Name == PlanName)) return null;
            }
            var mark = Disk.Join(root, MarkName);
            if (Disk.Attributes(mark) == null) return null;
            var text = Encoding.ASCII.GetString(File.ReadAllBytes(mark));
            // Ended while the mark was being written: a beginning of it, or zeros after a power cut, and nothing else there.
            if (text != Mark) return there.Length == 1 && (Mark.StartsWith(text, StringComparison.Ordinal) || text.Trim('\0').Length == 0) ? new Work { Root = root } : null;
            var work = new Work { Root = root };
            var plan = Disk.Join(root, PlanName);
            if (Disk.Attributes(plan) == null) return there.Length == 1 ? work : null;
            try
            {
                var json = new JavaScriptSerializer { MaxJsonLength = int.MaxValue };
                var said = (Dictionary<string, object>)json.DeserializeObject(Encoding.UTF8.GetString(File.ReadAllBytes(plan)));
                foreach (var one in (object[])said["files"]) work.Files.Add((string)one);
                foreach (var one in (Dictionary<string, object>)said["carried"]) work.Carried.Add(one.Key, (string)one.Value);
            }
            catch (Exception e)
            {
                if (e is IOException || e is UnauthorizedAccessException) throw;
                // Half a plan: nothing was written after it, so nothing else may be there.
                return there.Length == 2 ? new Work { Root = root } : null;
            }
            return work;
        }

        /// <summary>Takes away what this program wrote under new, by the plan; anything else stays.</summary>
        void ClearNew(Work work)
        {
            if (!Disk.IsFolder(work.New)) return;
            var planned = new HashSet<string>(work.Files, StringComparer.OrdinalIgnoreCase);
            foreach (var item in Disk.Walk(work.New))
                if (!item.Folder && !item.Link && planned.Contains(item.Path)) Disk.DeleteFile(Disk.Join(work.New, item.Path));
            ClearFolders(work.New);
        }

        void ClearFolders(string root)
        {
            foreach (var item in Disk.Walk(root).Where(one => one.Folder && !one.Link).OrderByDescending(one => one.Path.Length)) Disk.DeleteIfEmpty(Disk.Join(root, item.Path));
            Disk.DeleteIfEmpty(root);
        }

        /// <summary>
        /// Takes away the old folder after the new one is in place: the files that were shipped and are unchanged, and the
        /// person's that are in the new folder with the same content. Anything else stays where it is.
        /// </summary>
        void ClearOld(Work work)
        {
            if (!Disk.IsFolder(work.Old)) return;
            var manifest = ManifestIn(work.Old);
            foreach (var item in Disk.Walk(work.Old))
            {
                if (item.Folder || item.Link || string.Equals(item.Path, Manifest.Name, StringComparison.OrdinalIgnoreCase)) continue;
                var path = Disk.Join(work.Old, item.Path);
                string shipped = null, now;
                if (manifest != null) manifest.Files.TryGetValue(item.Path, out shipped);
                var hash = Disk.HashOf(path);
                var known = hash == shipped;
                if (!known && work.Carried.TryGetValue(item.Path, out now) && Disk.Attributes(Disk.Join(target, now)) != null) known = Disk.HashOf(Disk.Join(target, now)) == hash;
                if (known) Disk.DeleteFile(path);
                Moment("old file gone");
            }
            if (manifest != null) Disk.DeleteFile(Disk.Join(work.Old, Manifest.Name));
            ClearFolders(work.Old);
        }

        /// <summary>The work folder itself, once new, old and leaving are gone. The mark goes last.</summary>
        bool End(Work work)
        {
            if (Disk.Attributes(work.Root) == null) return true;
            if (Disk.Attributes(work.New) != null || Disk.Attributes(work.Old) != null || Disk.Attributes(work.Leaving) != null) return false;
            Disk.DeleteFile(Disk.Join(work.Root, PlanName));
            Moment("plan gone");
            Disk.DeleteFile(Disk.Join(work.Root, MarkName));
            Moment("mark gone");
            return Disk.DeleteIfEmpty(work.Root);
        }

        /// <summary>
        /// What an earlier run left when it was ended in the middle: the old folder goes back when none is in its place, a
        /// removal is finished, and the rest is cleaned up. A folder that this program cannot show to be its own is not touched.
        /// </summary>
        public void Recover() { Alone(() => { NoLinks(); RecoverAlone(); return 0; }); }

        /// <summary>True when the plugin's own update is running now.</summary>
        bool RecoverAlone()
        {
            if (!Disk.IsFolder(plugins)) return false;
            foreach (var root in Directory.GetDirectories(plugins, ".project-pm-setup-*"))
            {
                if (!WorkShape.IsMatch(Path.GetFileName(root))) continue;
                var work = Proven(root);
                if (work == null) continue;
                if (Disk.IsFolder(work.Old) && Disk.Attributes(target) == null) Disk.Move(work.Old, target);
                Moment("put back");
                if (Disk.IsFolder(work.Leaving)) FinishRemoval(work, new Outcome());
                // What is held open now is cleaned up another time; it is in nobody's way.
                try
                {
                    ClearNew(work);
                    ClearOld(work);
                    End(work);
                }
                catch (Exception e) { if (!(e is IOException || e is UnauthorizedAccessException)) throw; }
            }
            return RecoverUpdates();
        }

        // ---- Installing, updating, repairing

        public Outcome Install(byte[] zip)
        {
            return Alone(() =>
            {
                Progress(0, 0);
                var package = Package.Open(zip);
                Progress(0, 1);
                NoLinks();
                if (RecoverAlone()) throw new SetupException(Problem.Busy, Target);
                var found = Look(package.Manifest.Version);
                if (found.Antigravity == null && !found.Config) throw new SetupException(Problem.NoAntigravity, Disk.Shown(config));
                if (found.State == Installed.NotOurs) throw new SetupException(Problem.NotOurs, Target);
                if (found.State == Installed.Newer) throw new SetupException(Problem.Newer, found.Version);

                var made = new List<string>();
                foreach (var folder in new[] { Path.GetDirectoryName(config), config, plugins })
                    if (Disk.Attributes(folder) == null) { Directory.CreateDirectory(folder); made.Add(folder); }
                // Over whatever is there, if only the files a removal left.
                Outcome outcome;
                try { outcome = Put(package, Disk.IsFolder(target) && Directory.GetFileSystemEntries(target).Length > 0); }
                catch
                {
                    made.Reverse();
                    foreach (var folder in made)
                        try { Disk.DeleteIfEmpty(folder); }
                        catch (Exception e) { if (!(e is IOException || e is UnauthorizedAccessException)) throw; }
                    throw;
                }
                // What is held open now, the next start cleans: the version in place is whole.
                try { ClearUpdates(); }
                catch (Exception e) { if (!(e is IOException || e is UnauthorizedAccessException)) throw; }
                return outcome;
            });
        }

        Outcome Put(Package package, bool over)
        {
            var outcome = new Outcome();
            var carried = new Dictionary<string, string>();
            var folders = new List<string>();
            if (over) Carry(package, outcome, carried, folders);

            var files = package.Files.Keys.Concat(new[] { Manifest.Name }).Concat(carried.Values).ToList();
            var work = Begin(files, carried);
            bool oldAside = false, newIn = false;
            try
            {
                Directory.CreateDirectory(work.New);
                var done = 0;
                foreach (var one in package.Files)
                {
                    Disk.Write(Disk.Join(work.New, one.Key), one.Value);
                    Moment("file written");
                    Progress(1, 0.8 * ++done / files.Count);
                }
                Disk.Write(Disk.Join(work.New, Manifest.Name), package.ManifestBytes);
                foreach (var one in carried)
                {
                    string from = Disk.Join(target, one.Key), to = Disk.Join(work.New, one.Value);
                    Directory.CreateDirectory(to.Substring(0, to.LastIndexOf('\\')));
                    Disk.Patiently(() => File.Copy(from, to, false));
                    if (Disk.HashOf(from) != Disk.HashOf(to)) throw new SetupException(Problem.InUse, Disk.Shown(from));
                    Moment("carried");
                    Progress(1, 0.8 * ++done / files.Count);
                }
                foreach (var folder in folders) Directory.CreateDirectory(Disk.Join(work.New, folder));
                Check(work.New, package, carried.Values);
                Moment("ready");

                NoLinks();
                if (over)
                {
                    try { Disk.Move(target, work.Old); }
                    catch (Exception e) { throw Held(e, target); }
                    oldAside = true;
                    Moment("old aside");
                }
                else Disk.DeleteIfEmpty(target);
                try { Disk.Move(work.New, target); }
                catch (Exception e) { throw Held(e, target); }
                newIn = true;
                Moment("new in place");
                Progress(1, 1);

                Check(target, package, carried.Values, share => Progress(2, share));
                Moment("read back");
            }
            catch (Exception e)
            {
                var said = Said(e);
                try
                {
                    if (newIn) Disk.Move(target, work.New);
                    if (oldAside) Disk.Move(work.Old, target);
                    ClearNew(work);
                    End(work);
                }
                catch (Exception again)
                {
                    if (!(again is IOException || again is UnauthorizedAccessException)) throw;
                    // The old folder is whole in the work folder, and the next start puts it back.
                    said.Restored = !oldAside || Disk.Attributes(work.Old) == null;
                }
                throw said;
            }

            // The new one is in place and was read back. What cannot be cleaned now, the next start cleans.
            try
            {
                ClearOld(work);
                if (!End(work)) outcome.LeftIn = Disk.Shown(work.Root);
            }
            catch (Exception e) { if (!(e is IOException || e is UnauthorizedAccessException)) throw; }
            Progress(2, 1);
            return outcome;
        }

        static SetupException Held(Exception e, string path)
        {
            var code = Disk.Code(e);
            return code == 5 || code == 32 || code == 33 ? new SetupException(Problem.InUse, Disk.Shown(path), e) : Said(e);
        }

        /// <summary>Which of the old folder's files are the person's, and the name each gets in the new one.</summary>
        void Carry(Package package, Outcome outcome, Dictionary<string, string> carried, List<string> folders)
        {
            var old = ManifestIn(target);
            var taken = new HashSet<string>(package.Files.Keys, StringComparer.OrdinalIgnoreCase) { Manifest.Name };
            var inside = new HashSet<string>(package.Files.Keys.SelectMany(SafePath.Folders), StringComparer.OrdinalIgnoreCase);
            foreach (var item in Disk.Walk(target))
            {
                // Its content is elsewhere and cannot go along as it is: the person decides.
                if (item.Link) throw new SetupException(Problem.Linked, Disk.Shown(Disk.Join(target, item.Path)));
                if (item.Folder)
                {
                    if (item.Empty && !taken.Contains(item.Path) && !SafePath.Folders(item.Path).Any(taken.Contains)) folders.Add(item.Path);
                    continue;
                }
                if (string.Equals(item.Path, Manifest.Name, StringComparison.OrdinalIgnoreCase)) continue;
                string shipped, next;
                var hash = Disk.HashOf(Disk.Join(target, item.Path));
                if (old != null && old.Files.TryGetValue(item.Path, out shipped) && shipped == hash) continue;
                if (package.Manifest.Files.TryGetValue(item.Path, out next) && next == hash) continue;

                var name = Free(item.Path, taken, inside);
                carried.Add(item.Path, name);
                taken.Add(name);
                foreach (var folder in SafePath.Folders(name)) inside.Add(folder);
                if (name != item.Path) outcome.Renamed.Add(item.Path, name);
            }
        }

        /// <summary>The same name, or with .yours where the new version has something by that name.</summary>
        static string Free(string path, HashSet<string> files, HashSet<string> folders)
        {
            foreach (var part in SafePath.Folders(path).Concat(new[] { path }).ToList())
            {
                var whole = part.Length == path.Length;
                if (!files.Contains(part) && !(whole && folders.Contains(part))) continue;
                for (var n = 1; ; n++)
                {
                    var other = part + ".yours" + (n == 1 ? "" : n.ToString());
                    if (!files.Contains(other) && !(whole && folders.Contains(other))) return other + path.Substring(part.Length);
                }
            }
            return path;
        }

        /// <summary>Every file is read from the disk again and compared, and what Antigravity reads first is JSON.</summary>
        static void Check(string folder, Package package, ICollection<string> carried, Action<double> done = null)
        {
            var n = 0;
            foreach (var one in package.Manifest.Files)
            {
                if (Disk.HashOf(Disk.Join(folder, one.Key)) != one.Value) throw new SetupException(Problem.Other, "not as written: " + one.Key);
                if (done != null) done((double)++n / package.Manifest.Files.Count);
            }
            if (ManifestIn(folder) == null) throw new SetupException(Problem.Other, "not as written: " + Manifest.Name);
            foreach (var one in carried)
                if (Disk.Attributes(Disk.Join(folder, one)) == null) throw new SetupException(Problem.Other, "not as written: " + one);
            try { new JavaScriptSerializer().DeserializeObject(File.ReadAllText(Disk.Join(folder, "plugin.json"))); }
            catch (ArgumentException e) { throw new SetupException(Problem.Damaged, "plugin.json", e); }
        }

        // ---- Removing

        public Outcome Remove()
        {
            return Alone(() =>
            {
                NoLinks();
                if (RecoverAlone()) throw new SetupException(Problem.Busy, Target);
                var outcome = new Outcome();
                string version;
                var state = State("0.0.0", out version);
                if (state == Installed.Nothing) return outcome;
                if (state == Installed.NotOurs || ManifestIn(target) == null) throw new SetupException(Problem.NotOurs, Target);
                var work = Begin(new List<string>(), new Dictionary<string, string>());
                try { Disk.Move(target, work.Leaving); }
                catch (Exception e)
                {
                    End(work);
                    throw Held(e, target);
                }
                Moment("leaving");
                FinishRemoval(work, outcome);
                End(work);
                return outcome;
            });
        }

        /// <summary>Deletes the shipped files that are unchanged, and gives back a folder that still has something in it.</summary>
        void FinishRemoval(Work work, Outcome outcome)
        {
            var manifest = ManifestIn(work.Leaving);
            SetupException failed = null;
            if (manifest != null)
            {
                var emptied = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
                foreach (var item in Disk.Walk(work.Leaving))
                {
                    string shipped;
                    if (item.Folder || item.Link || !manifest.Files.TryGetValue(item.Path, out shipped)) continue;
                    var path = Disk.Join(work.Leaving, item.Path);
                    try
                    {
                        if (Disk.HashOf(path) != shipped) continue;
                        Disk.DeleteFile(path);
                    }
                    catch (Exception e)
                    {
                        if (!(e is IOException || e is UnauthorizedAccessException)) throw;
                        failed = Held(e, Disk.Join(target, item.Path));
                        break;
                    }
                    foreach (var folder in SafePath.Folders(item.Path)) emptied.Add(folder);
                    Moment("removed file");
                }
                foreach (var folder in emptied.OrderByDescending(one => one.Length)) Disk.DeleteIfEmpty(Disk.Join(work.Leaving, folder));
                // files.json goes last: with it there, a removal that did not finish can be done again.
                if (failed == null) Disk.DeleteFile(Disk.Join(work.Leaving, Manifest.Name));
            }
            Moment("removed all");
            if (Disk.DeleteIfEmpty(work.Leaving)) return;
            outcome.Kept.AddRange(Disk.Walk(work.Leaving).Where(one => !one.Folder || one.Link || one.Empty).Select(one => one.Path).OrderBy(one => one, StringComparer.OrdinalIgnoreCase));
            // What stays is the person's: the folder says a removal left it, so that installing again is not refused.
            if (failed == null) MarkRemoved(work.Leaving);
            if (Disk.Attributes(target) == null) Disk.Move(work.Leaving, target);
            else outcome.LeftIn = Disk.Shown(work.Leaving);
            if (failed != null)
            {
                failed.Restored = false;
                End(work);
                throw failed;
            }
        }
    }
}
