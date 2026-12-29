using System;
using System.IO;

namespace ProjectPm.Setup.Tests
{
    static class Program
    {
        [STAThread]
        static int Main(string[] args)
        {
            Console.OutputEncoding = System.Text.Encoding.UTF8;
            if (args.Length > 0 && args[0] == "--child") return Test.Child(args);
            if (args.Length == 2 && args[0] == "--make-zip") { File.WriteAllBytes(args[1], Test.New); return 0; }
            if (args.Length == 2 && args[0] == "--check-zip")
            {
                var got = Package.Open(File.ReadAllBytes(args[1]));
                Console.WriteLine(got.Manifest.Version + ", " + got.Files.Count + " files");
                return 0;
            }
            if (args.Length == 2 && args[0] == "--render") return WizardTests.Render(args[1]);
            return Test.Run(args.Length > 0 ? args[0] : null);
        }
    }
}
