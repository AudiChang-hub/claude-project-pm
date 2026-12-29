using System;
using System.Collections;
using System.Collections.Generic;
using System.IO;
using System.IO.Compression;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Web.Script.Serialization;

namespace ProjectPm.Setup
{
    /// <summary>What went wrong, for the window to say in the person's language.</summary>
    public enum Problem { Damaged, NoAntigravity, NotOurs, Newer, Linked, InUse, DiskFull, Denied, Busy, Other }

    public class SetupException : Exception
    {
        public readonly Problem Problem;
        /// <summary>The path or the reason, as it is; never the only thing that is said.</summary>
        public readonly string Detail;
        /// <summary>False when what was there before could not be put back at once: the next run does it.</summary>
        public bool Restored = true;

        public SetupException(Problem problem, string detail, Exception inner = null) : base(problem + ": " + detail, inner)
        {
            Problem = problem;
            Detail = detail;
        }
    }

    /// <summary>files.json: the version, and the SHA-256 of every shipped file but itself.</summary>
    public class Manifest
    {
        public const string Name = "files.json";
        public string Version;
        /// <summary>Relative path with "/" to SHA-256. Windows does not tell case apart, so neither does this.</summary>
        public Dictionary<string, string> Files;

        static readonly Regex VersionShape = new Regex(@"^\d{1,6}\.\d{1,6}\.\d{1,6}(-[0-9A-Za-z.-]{1,40})?\z");
        static readonly Regex HashShape = new Regex(@"^[0-9a-f]{64}\z");

        /// <summary>Null, with the reason, for anything that is not exactly the agreed shape.</summary>
        public static Manifest Parse(byte[] bytes, out string why)
        {
            why = null;
            try
            {
                var json = new JavaScriptSerializer { MaxJsonLength = 16 * 1024 * 1024 };
                var text = new UTF8Encoding(false, true).GetString(bytes).TrimStart('\uFEFF');
                var root = json.DeserializeObject(text) as Dictionary<string, object>;
                object version = null, files = null;
                if (root == null || !root.TryGetValue("version", out version) || !root.TryGetValue("files", out files)) { why = "no version or files"; return null; }
                var said = version as string;
                var listed = files as Dictionary<string, object>;
                if (said == null || !VersionShape.IsMatch(said) || listed == null || listed.Count == 0) { why = "version or files is not of the agreed shape"; return null; }

                var all = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
                foreach (var one in listed)
                {
                    var hash = one.Value as string;
                    var bad = SafePath.Why(one.Key);
                    if (bad != null) { why = bad; return null; }
                    if (hash == null || !HashShape.IsMatch(hash)) { why = "no SHA-256 for " + one.Key; return null; }
                    if (string.Equals(one.Key, Name, StringComparison.OrdinalIgnoreCase)) { why = Name + " lists itself"; return null; }
                    if (all.ContainsKey(one.Key)) { why = "listed twice: " + one.Key; return null; }
                    all.Add(one.Key, hash);
                }
                // A name cannot be both a file and a folder.
                foreach (var path in all.Keys)
                    foreach (var folder in SafePath.Folders(path))
                        if (all.ContainsKey(folder) || string.Equals(folder, Name, StringComparison.OrdinalIgnoreCase)) { why = "both a file and a folder: " + folder; return null; }
                if (!all.ContainsKey("plugin.json")) { why = "no plugin.json"; return null; }

                return new Manifest { Version = said, Files = all };
            }
            catch (Exception e)
            {
                if (!(e is ArgumentException || e is InvalidOperationException || e is DecoderFallbackException)) throw;
                why = "not JSON";
                return null;
            }
        }

        /// <summary>Below 0: a is older than b. A pre-release is older than its release.</summary>
        public static int Compare(string a, string b)
        {
            string[] x = a.Split(new[] { '-' }, 2), y = b.Split(new[] { '-' }, 2);
            string[] p = x[0].Split('.'), q = y[0].Split('.');
            for (var i = 0; i < 3; i++)
            {
                var c = int.Parse(p[i]).CompareTo(int.Parse(q[i]));
                if (c != 0) return c;
            }
            if (x.Length != y.Length) return x.Length > y.Length ? -1 : 1;
            return x.Length == 1 ? 0 : string.CompareOrdinal(x[1], y[1]);
        }
    }

    /// <summary>Whether a relative path from a zip or a files.json stays inside the folder it is put in, on Windows.</summary>
    public static class SafePath
    {
        static readonly Regex Reserved = new Regex(@"^(con|prn|aux|nul|conin\$|conout\$|com[0-9\u00b9\u00b2\u00b3]|lpt[0-9\u00b9\u00b2\u00b3])\s*(\.|\z)", RegexOptions.IgnoreCase);

        /// <summary>Why the path is refused, or null when it is good.</summary>
        public static string Why(string path)
        {
            if (string.IsNullOrEmpty(path) || path.Length > 400) return "a path that is empty or too long";
            foreach (var c in path)
                if (c < 32 || c == '\\' || c == ':' || c == '<' || c == '>' || c == '"' || c == '|' || c == '?' || c == '*') return "a path with a character that is not allowed: " + path;
            foreach (var part in path.Split('/'))
            {
                if (part.Length == 0 || part == "." || part == "..") return "a path that leaves the folder: " + path;
                if (part.Length > 200 || part.EndsWith(".") || part.EndsWith(" ") || part.StartsWith(" ")) return "a name Windows would change: " + path;
                if (Reserved.IsMatch(part)) return "a name Windows keeps for itself: " + path;
            }
            return null;
        }

        /// <summary>a/b/c gives a, a/b.</summary>
        public static IEnumerable<string> Folders(string path)
        {
            for (var at = path.IndexOf('/'); at > 0; at = path.IndexOf('/', at + 1)) yield return path.Substring(0, at);
        }
    }

    /// <summary>The plugin's zip, read and checked as a whole before anything is written to the disk.</summary>
    public class Package
    {
        const long MostBytes = 256L * 1024 * 1024;
        const int MostFiles = 20000;

        public Manifest Manifest;
        /// <summary>Every shipped file but files.json.</summary>
        public Dictionary<string, byte[]> Files;
        public byte[] ManifestBytes;

        public static Package Open(byte[] zip)
        {
            var got = new Dictionary<string, byte[]>(StringComparer.OrdinalIgnoreCase);
            var names = new List<string>();
            try
            {
                using (var archive = new ZipArchive(new MemoryStream(zip, false), ZipArchiveMode.Read))
                {
                    if (archive.Entries.Count > MostFiles) throw Bad("too many files");
                    long total = 0;
                    foreach (var entry in archive.Entries)
                    {
                        var name = entry.FullName;
                        var folder = name.EndsWith("/");
                        var why = SafePath.Why(folder ? name.Substring(0, name.Length - 1) : name);
                        if (why != null) throw Bad(why);
                        if (folder)
                        {
                            if (entry.Length != 0) throw Bad("a folder with content: " + name);
                            continue;
                        }
                        if (got.ContainsKey(name)) throw Bad("twice in the zip: " + name);
                        using (var from = entry.Open())
                        using (var to = new MemoryStream())
                        {
                            var part = new byte[81920];
                            int n;
                            while ((n = from.Read(part, 0, part.Length)) > 0)
                            {
                                total += n;
                                if (total > MostBytes) throw Bad("too large");
                                to.Write(part, 0, n);
                            }
                            got.Add(name, to.ToArray());
                            names.Add(name);
                        }
                    }
                }
            }
            catch (Exception e)
            {
                if (e is SetupException) throw;
                if (e is InvalidDataException || e is IOException || e is NotSupportedException || e is ArgumentException) throw new SetupException(Problem.Damaged, e.Message, e);
                throw;
            }

            byte[] manifestBytes;
            if (!got.TryGetValue(Manifest.Name, out manifestBytes)) throw Bad("no " + Manifest.Name);
            string reason;
            var manifest = Manifest.Parse(manifestBytes, out reason);
            if (manifest == null) throw Bad(Manifest.Name + ": " + reason);
            // The names must be the same to the letter, case included.
            var listed = new HashSet<string>(manifest.Files.Keys, StringComparer.Ordinal) { Manifest.Name };
            foreach (var name in names)
                if (!listed.Remove(name)) throw Bad("not in " + Manifest.Name + ": " + name);
            foreach (var missing in listed) throw Bad("missing: " + missing);
            got.Remove(Manifest.Name);
            foreach (var one in got)
                if (Hash(one.Value) != manifest.Files[one.Key]) throw Bad("another content: " + one.Key);

            return new Package { Manifest = manifest, Files = got, ManifestBytes = manifestBytes };
        }

        static SetupException Bad(string why) { return new SetupException(Problem.Damaged, why); }

        public static string Hash(byte[] bytes)
        {
            using (var sha = SHA256.Create()) return Hex(sha.ComputeHash(bytes));
        }

        public static string Hash(Stream stream)
        {
            using (var sha = SHA256.Create()) return Hex(sha.ComputeHash(stream));
        }

        static string Hex(byte[] bytes)
        {
            var text = new StringBuilder(bytes.Length * 2);
            foreach (var b in bytes) text.Append(b.ToString("x2"));
            return text.ToString();
        }
    }
}
