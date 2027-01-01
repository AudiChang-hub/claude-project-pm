using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Web.Script.Serialization;
using Microsoft.Win32.SafeHandles;

namespace ProjectPm.Setup
{
    /// <summary>
    /// What the plugin's own update (core/src/antigravity/swap.ts, the same rules) leaves when it is killed, and the
    /// mark a removal leaves on a folder that still holds the person's files.
    /// </summary>
    public partial class Engine
    {
        static readonly Regex UpdateShape = new Regex(@"^\.project-pm-update-[A-Za-z0-9]{6,}\z");

        class Plan
        {
            public Dictionary<string, string> From, To;
        }

        /// <summary>True when an update is running now: nothing of it was touched.</summary>
        bool RecoverUpdates()
        {
            var busy = false;
            foreach (var root in Directory.GetDirectories(plugins, ".project-pm-update-*"))
            {
                if (!UpdateShape.IsMatch(Path.GetFileName(root))) continue;
                try
                {
                    if (Disk.IsLink(root) || Disk.Walk(root).Any(one => one.Link)) continue;
                    if (AtWork(root)) { busy = true; continue; }
                    RecoverUpdate(root);
                }
                // What is held open is done another time.
                catch (Exception e) { if (!(e is IOException || e is UnauthorizedAccessException)) throw; }
            }
            return busy;
        }

        static bool AtWork(string work)
        {
            var file = work + @"\owner.json";
            if (Disk.Attributes(file) == null || DateTime.UtcNow - File.GetLastWriteTimeUtc(file) > TimeSpan.FromMinutes(10)) return false;
            var pid = Regex.Match(File.ReadAllText(file), "\"pid\":\\s*(\\d{1,9})\\b");
            if (!pid.Success || pid.Groups[1].Value == "0") return false;
            try { using (var one = Process.GetProcessById(int.Parse(pid.Groups[1].Value))) return !one.HasExited; }
            catch (ArgumentException) { return false; }
            catch (InvalidOperationException) { return false; }
            // Another account's: there.
            catch (Win32Exception) { return true; }
        }

        void RecoverUpdate(string work)
        {
            // Version 1.15.1 moved the whole folder aside first: ended there, nothing is in its place.
            if (Disk.Attributes(target) == null)
            {
                if (!Whole(work + @"\old")) return;
                Disk.Move(work + @"\old", target);
                ClearUpdate(work, null);
                return;
            }
            if (!Disk.IsFolder(target)) return;
            var owned = Disk.Attributes(work + @"\owner.json") != null;
            var planned = Disk.Attributes(work + @"\plan.json") != null;
            var plan = planned ? PlanIn(work + @"\plan.json") : owned ? null : PlanOfOld(work);
            if (plan != null) Settle(work, plan);
            // Ended before the first file of the folder was to change.
            else if (!planned && owned) ClearUpdate(work, null);
            else Disk.DeleteIfEmpty(work);
        }

        /// <summary>An update that was left unfinished, with the folder not one whole version.</summary>
        bool LeftHalfDone()
        {
            try
            {
                return Directory.GetDirectories(plugins, ".project-pm-update-*").Any(work => UpdateShape.IsMatch(Path.GetFileName(work)) && !Disk.IsLink(work) && !AtWork(work)
                    && (Disk.Attributes(work + @"\plan.json") != null || Disk.IsFolder(work + @"\old") && Disk.IsFolder(work + @"\new"))) && !Whole(target);
            }
            // A file of it is held: it cannot be shown to be whole.
            catch (Exception e)
            {
                if (!(e is IOException || e is UnauthorizedAccessException)) throw;
                return true;
            }
        }

        static bool Whole(string folder)
        {
            if (!Disk.IsFolder(folder)) return false;
            var manifest = ManifestIn(folder);
            return manifest != null && manifest.Files.All(one => HashAt(Disk.Join(folder, one.Key)) == one.Value);
        }

        /// <summary>The hash of the file, "" for something that is not a file, null for nothing.</summary>
        static string HashAt(string path)
        {
            var a = Disk.Attributes(path);
            if (a == null) return null;
            return (a.Value & (FileAttributes.Directory | FileAttributes.ReparsePoint)) != 0 ? "" : Disk.HashOf(path);
        }

        static Plan PlanIn(string path)
        {
            try
            {
                var said = (Dictionary<string, object>)new JavaScriptSerializer { MaxJsonLength = int.MaxValue }.DeserializeObject(File.ReadAllText(path, Encoding.UTF8));
                Func<string, Dictionary<string, string>> part = name => ((Dictionary<string, object>)said[name]).ToDictionary(one => one.Key, one => (string)one.Value, StringComparer.Ordinal);
                var plan = new Plan { From = part("from"), To = part("to") };
                return plan.From.Keys.Concat(plan.To.Keys).All(name => SafePath.Why(name) == null) ? plan : null;
            }
            catch (Exception e)
            {
                if (e is IOException || e is UnauthorizedAccessException) throw;
                return null;
            }
        }

        /// <summary>What version 1.15.1 was doing where it changed the files one by one and the folder is half changed.</summary>
        Plan PlanOfOld(string work)
        {
            Manifest old = Disk.IsFolder(work + @"\old") ? ManifestIn(work + @"\old") : null, next = Disk.IsFolder(work + @"\new") ? ManifestIn(work + @"\new") : null;
            if (old == null || next == null || Whole(target)) return null;
            Func<Manifest, string, Dictionary<string, string>> all = (manifest, folder) => new Dictionary<string, string>(manifest.Files, StringComparer.Ordinal) { { Manifest.Name, Disk.HashOf(Disk.Join(work + folder, Manifest.Name)) } };
            return new Plan { From = all(old, @"\old"), To = all(next, @"\new") };
        }

        bool ClearWay(string name)
        {
            return SafePath.Folders(name).All(folder => !Disk.IsLink(Disk.Join(target, folder)));
        }

        /// <summary>Finishes the change a plan speaks of, or undoes it; with neither possible, everything stays.</summary>
        void Settle(string work, Plan plan)
        {
            var names = plan.From.Keys.Union(plan.To.Keys).ToList();
            if (!names.All(ClearWay)) return;
            // A whole version that is neither of this change's: the person's choice since. What this change left goes.
            if (Whole(target))
            {
                string list = HashAt(Disk.Join(target, Manifest.Name)), before, after;
                plan.From.TryGetValue(Manifest.Name, out before);
                plan.To.TryGetValue(Manifest.Name, out after);
                if (list != before && list != after)
                {
                    var theirs = ManifestIn(target).Files.Keys.Concat(new[] { Manifest.Name }).ToList();
                    foreach (var name in names.Where(name => !theirs.Any(other => Clashes(name, other))))
                    {
                        string hash;
                        if (plan.From.TryGetValue(name, out hash)) Drop(name, hash);
                        if (plan.To.TryGetValue(name, out hash)) Drop(name, hash);
                    }
                    Finish(work, plan);
                    return;
                }
            }
            Func<Dictionary<string, string>, string, bool> every = (hashes, folder) => hashes.All(one => HashAt(Disk.Join(target, one.Key)) == one.Value || HashAt(Disk.Join(work + folder, one.Key)) == one.Value);
            var forward = every(plan.To, @"\new");
            if (!forward && !every(plan.From, @"\old")) return;
            // Neither the old nor the new: written since, by the person. Kept beside ours.
            foreach (var name in names)
            {
                string at = Disk.Join(target, name), now = HashAt(at), was, will;
                plan.From.TryGetValue(name, out was);
                plan.To.TryGetValue(name, out will);
                if (string.IsNullOrEmpty(now) || now == was || now == will) continue;
                var aside = at + ".yours";
                for (var n = 2; HashAt(aside) != null && HashAt(aside) != now; n++) aside = at + ".yours" + n;
                if (HashAt(aside) == null) File.Copy(at, aside);
            }
            var gone = plan.From.Keys.Where(name => !plan.To.ContainsKey(name)).ToList();
            if (forward)
            try
            {
                // First what is in the way of a new one: a file where a folder comes, or the other way round.
                foreach (var name in gone) if (plan.To.Keys.Any(other => Clashes(name, other))) Drop(name, plan.From[name]);
                foreach (var name in plan.To.Keys.OrderBy(Rank))
                {
                    var at = Disk.Join(target, name);
                    if (HashAt(at) == plan.To[name]) continue;
                    Directory.CreateDirectory(at.Substring(0, at.LastIndexOf('\\')));
                    Replace(Disk.Join(work + @"\new", name), at);
                    Moment("update put");
                }
                foreach (var name in gone) Drop(name, plan.From[name]);
            }
            // It cannot be finished: back to the old one, where that is all there.
            catch (Exception e)
            {
                if (!(e is IOException || e is UnauthorizedAccessException) || !every(plan.From, @"\old")) throw;
                forward = false;
            }
            if (!forward)
            {
                foreach (var name in plan.To.Keys.Where(name => !plan.From.ContainsKey(name))) Drop(name, plan.To[name]);
                foreach (var one in plan.From)
                {
                    var at = Disk.Join(target, one.Key);
                    if (HashAt(at) == one.Value) continue;
                    var temp = work + @"\tmp";
                    Directory.CreateDirectory(at.Substring(0, at.LastIndexOf('\\')));
                    // Whole beside it first, then in its place: a kill in between leaves no half of a file.
                    // One left from before may be read-only, and could not be written over.
                    Disk.DeleteFile(temp);
                    File.Copy(Disk.Join(work + @"\old", one.Key), temp, true);
                    Replace(temp, at);
                    Moment("update restored");
                }
            }
            Finish(work, plan);
        }

        void Finish(string work, Plan plan)
        {
            // Something in old/ is the person's: the folder stays, and nothing is to act on it.
            if (plan.From.Any(one => { var now = HashAt(Disk.Join(work + @"\old", one.Key)); return now != null && now != one.Value; }))
            {
                Disk.DeleteFile(work + @"\owner.json");
                Disk.DeleteFile(work + @"\plan.json");
                return;
            }
            ClearUpdate(work, plan);
        }

        static bool Clashes(string a, string b)
        {
            const StringComparison any = StringComparison.OrdinalIgnoreCase;
            return a.Equals(b, any) || a.StartsWith(b + "/", any) || b.StartsWith(a + "/", any);
        }

        /// <summary>The program late and the list of files last.</summary>
        static int Rank(string name) { return name == Manifest.Name ? 2 : name == "server.cjs" ? 1 : 0; }

        void Drop(string name, string hash)
        {
            var at = Disk.Join(target, name);
            if (HashAt(at) != hash) return;
            Disk.DeleteFile(at);
            Moment("update gone");
            foreach (var folder in SafePath.Folders(name).Reverse()) Disk.DeleteIfEmpty(Disk.Join(target, folder));
        }

        [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
        static extern bool MoveFileEx(string from, string to, int flags);

        /// <summary>One rename over what is there: the old file or the new one, never a part.</summary>
        void Replace(string from, string to)
        {
            Disk.Patiently(() =>
            {
                // Windows lets nothing take the place of a file marked read-only: the mark goes first.
                var a = Disk.Attributes(to);
                if (a != null && (a.Value & FileAttributes.ReadOnly) != 0) File.SetAttributes(to, a.Value & ~FileAttributes.ReadOnly);
                if (!MoveFileEx(from, to, 1)) throw new IOException(to, unchecked((int)(0x80070000u | (uint)Marshal.GetLastWin32Error())));
            });
        }

        /// <summary>Takes away the files the update wrote, by their content; who is at work and the plan go last.</summary>
        void ClearUpdate(string work, Plan plan)
        {
            foreach (var part in new[] { "new", "old" })
            {
                var folder = work + "\\" + part;
                if (!Disk.IsFolder(folder)) continue;
                var own = ManifestIn(folder);
                foreach (var item in Disk.Walk(folder).Where(one => !one.Folder && !one.Link && !one.Path.Equals(Manifest.Name, StringComparison.OrdinalIgnoreCase)))
                {
                    var path = Disk.Join(folder, item.Path);
                    var hash = Disk.HashOf(path);
                    string listed = null, planned = null;
                    if (own != null) own.Files.TryGetValue(item.Path, out listed);
                    if (plan != null) (part == "new" ? plan.To : plan.From).TryGetValue(item.Path, out planned);
                    // Ended while new/ or old/ was being filled, with no list or plan yet: the program's own work folder.
                    var unplanned = plan == null && Disk.Attributes(work + @"\owner.json") != null;
                    if (unplanned || hash == listed || hash == planned || hash == HashAt(Disk.Join(target, item.Path))) Disk.DeleteFile(path);
                }
                if (own != null || plan != null) Disk.DeleteFile(Disk.Join(folder, Manifest.Name));
                else if (Disk.Attributes(work + @"\owner.json") != null) Disk.DeleteFile(Disk.Join(folder, Manifest.Name));
                ClearFolders(folder);
                Moment("update cleaned");
            }
            foreach (var name in new[] { "tmp", "plan.json", "owner.json" })
            {
                Disk.DeleteFile(work + "\\" + name);
                Moment("update cleaned");
            }
            Disk.DeleteIfEmpty(work);
        }

        // ---- The mark of a removal

        const string RemovedMark = ":project-pm-removed";

        [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
        static extern SafeFileHandle CreateFile(string path, uint access, int share, IntPtr security, int creation, int flags, IntPtr template);

        /// <summary>
        /// Written on the folder itself (an NTFS stream): no file appears among the person's. A disk without streams
        /// takes none, and the folder is then refused as one that is not ours.
        /// </summary>
        static void MarkRemoved(string folder)
        {
            using (var handle = CreateFile(folder + RemovedMark, 0x40000000, 7, IntPtr.Zero, 2, 0x80, IntPtr.Zero)) { }
        }

        /// <summary>A removal left this folder, and no other program has since made it its own.</summary>
        bool RemovedFromHere()
        {
            using (var handle = CreateFile(target + RemovedMark, 0x80000000, 7, IntPtr.Zero, 3, 0x80, IntPtr.Zero))
                if (handle.IsInvalid) return false;
            if (Disk.Attributes(Disk.Join(target, Manifest.Name)) != null) return false;
            string version;
            return Disk.Attributes(Disk.Join(target, "plugin.json")) == null || OurPlugin(out version);
        }

        /// <summary>plugin.json names this plugin; its version, where it says a sound one.</summary>
        bool OurPlugin(out string version)
        {
            version = null;
            var plugin = Disk.Join(target, "plugin.json");
            if (Disk.Attributes(plugin) == null || HashAt(plugin) == "" || new FileInfo(plugin).Length > 1024 * 1024) return false;
            try
            {
                var said = new JavaScriptSerializer().DeserializeObject(File.ReadAllText(plugin)) as Dictionary<string, object>;
                object name, number;
                if (said == null || !said.TryGetValue("name", out name) || !"project-pm".Equals(name)) return false;
                if (said.TryGetValue("version", out number) && number is string && Regex.IsMatch((string)number, @"^\d{1,6}\.\d{1,6}\.\d{1,6}\z")) version = (string)number;
                return true;
            }
            catch (ArgumentException) { return false; }
        }
    }
}
