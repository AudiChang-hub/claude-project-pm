using System;
using System.Collections.Generic;
using System.IO;
using System.Threading;

namespace ProjectPm.Setup
{
    /// <summary>One thing in a folder, by its path from there with "/".</summary>
    public class Item
    {
        public string Path;
        public bool Folder;
        /// <summary>A junction or a symbolic link: never followed, never deleted.</summary>
        public bool Link;
        /// <summary>A folder with nothing in it.</summary>
        public bool Empty;
    }

    /// <summary>The disk operations, with paths of any length, and patience for a file that is held open.</summary>
    public class Disk
    {
        /// <summary>How long a file that is held open is waited for.</summary>
        public int PatienceMs = 6000;

        /// <summary>The form of a path that has no length limit and is taken literally.</summary>
        public static string Long(string path)
        {
            if (path.StartsWith(@"\\?\")) return path;
            path = Path.GetFullPath(path);
            return path.StartsWith(@"\\") ? @"\\?\UNC\" + path.Substring(2) : @"\\?\" + path;
        }

        /// <summary>The form a person knows.</summary>
        public static string Shown(string path)
        {
            if (path.StartsWith(@"\\?\UNC\")) return @"\\" + path.Substring(8);
            return path.StartsWith(@"\\?\") ? path.Substring(4) : path;
        }

        public static string Join(string folder, string relative) { return folder + "\\" + relative.Replace('/', '\\'); }

        /// <summary>The attributes, or null when there is nothing by that name. A link answers for itself.</summary>
        public static FileAttributes? Attributes(string path)
        {
            try { return File.GetAttributes(path); }
            catch (FileNotFoundException) { return null; }
            catch (DirectoryNotFoundException) { return null; }
        }

        public static bool IsFolder(string path)
        {
            var a = Attributes(path);
            return a != null && (a.Value & FileAttributes.Directory) != 0;
        }

        public static bool IsLink(string path)
        {
            var a = Attributes(path);
            return a != null && (a.Value & FileAttributes.ReparsePoint) != 0;
        }

        /// <summary>Everything in a folder; links are named and not entered.</summary>
        public static List<Item> Walk(string root)
        {
            var all = new List<Item>();
            Walk(root, "", all);
            return all;
        }

        static void Walk(string folder, string prefix, List<Item> all)
        {
            foreach (var info in new DirectoryInfo(folder).GetFileSystemInfos())
            {
                var item = new Item { Path = prefix + info.Name, Folder = (info.Attributes & FileAttributes.Directory) != 0, Link = (info.Attributes & FileAttributes.ReparsePoint) != 0 };
                all.Add(item);
                if (!item.Folder || item.Link) continue;
                var before = all.Count;
                Walk(folder + "\\" + info.Name, item.Path + "/", all);
                item.Empty = all.Count == before;
            }
        }

        public static string HashOf(string path)
        {
            using (var file = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete)) return Package.Hash(file);
        }

        /// <summary>A new file, on the disk itself before this returns: a power cut after the swap finds it whole.</summary>
        public static void Write(string path, byte[] bytes)
        {
            Directory.CreateDirectory(path.Substring(0, path.LastIndexOf('\\')));
            using (var file = new FileStream(path, FileMode.CreateNew, FileAccess.Write, FileShare.None))
            {
                file.Write(bytes, 0, bytes.Length);
                file.Flush(true);
            }
        }

        /// <summary>Does it, and again for a while as long as something is held open.</summary>
        public void Patiently(Action act)
        {
            var until = DateTime.UtcNow.AddMilliseconds(PatienceMs);
            for (;;)
            {
                try { act(); return; }
                catch (Exception e)
                {
                    if (!MayPass(e) || DateTime.UtcNow >= until) throw;
                }
                Thread.Sleep(150);
            }
        }

        static bool MayPass(Exception e)
        {
            var code = Code(e);
            // Access denied is also what Windows says about a folder with an open file in it.
            return code == 5 || code == 32 || code == 33 || code == 145;
        }

        public static int Code(Exception e)
        {
            if (e is UnauthorizedAccessException) return 5;
            return (uint)e.HResult >> 16 == 0x8007 ? e.HResult & 0xffff : 0;
        }

        public void Move(string from, string to) { Patiently(() => Directory.Move(from, to)); }

        public void DeleteFile(string path)
        {
            Patiently(() =>
            {
                var a = Attributes(path);
                if (a == null) return;
                if ((a.Value & FileAttributes.ReadOnly) != 0) File.SetAttributes(path, a.Value & ~FileAttributes.ReadOnly);
                File.Delete(path);
            });
        }

        /// <summary>Only a folder with nothing in it: Windows itself refuses the others.</summary>
        public bool DeleteIfEmpty(string path)
        {
            if (!IsFolder(path) || IsLink(path) || Directory.GetFileSystemEntries(path).Length > 0) return false;
            Patiently(() =>
            {
                var a = Attributes(path);
                if (a == null) return;
                if ((a.Value & FileAttributes.ReadOnly) != 0) File.SetAttributes(path, a.Value & ~FileAttributes.ReadOnly);
                Directory.Delete(path, false);
            });
            return true;
        }
    }
}
