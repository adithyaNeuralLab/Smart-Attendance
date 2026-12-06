using System;
using System.Diagnostics;
using System.IO;
using System.Reflection;

namespace SmartAttendanceSetup
{
    class Program
    {
        static int Main(string[] args)
        {
            Console.Title = "Smart Attendance Monitoring System v3.0.0 - Setup";
            bool quiet = false;
            foreach (string a in args)
            {
                if (a.Equals("/Q", StringComparison.OrdinalIgnoreCase) ||
                    a.Equals("--quiet", StringComparison.OrdinalIgnoreCase))
                {
                    quiet = true;
                }
            }

            string installDir = Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "SmartAttendance"
            );

            Console.ForegroundColor = ConsoleColor.Cyan;
            Console.WriteLine("==========================================================");
            Console.WriteLine("  Smart Attendance Monitoring System v3.0.0 - Installer");
            Console.WriteLine("==========================================================");
            Console.ResetColor();
            Console.WriteLine("Install location: " + installDir);

            if (!quiet)
            {
                Console.Write("\nProceed with installation? [Y/n]: ");
                string answer = Console.ReadLine();
                if (!string.IsNullOrEmpty(answer) &&
                    !answer.Trim().StartsWith("y", StringComparison.OrdinalIgnoreCase))
                {
                    Console.WriteLine("Installation cancelled.");
                    return 0;
                }
            }

            string tempDir = Path.Combine(Path.GetTempPath(), "SmartAttendanceSetup_" + Guid.NewGuid().ToString("N"));
            Directory.CreateDirectory(tempDir);

            try
            {
                ExtractResource("app-payload.zip", Path.Combine(tempDir, "app-payload.zip"));
                string ps1Path = Path.Combine(tempDir, "install.ps1");
                ExtractResource("install.ps1", ps1Path);

                string psArgs = "-NoProfile -ExecutionPolicy Bypass -File \"" + ps1Path + "\"";
                if (quiet)
                {
                    psArgs += " -NoLaunch";
                }

                ProcessStartInfo psi = new ProcessStartInfo
                {
                    FileName = "powershell.exe",
                    Arguments = psArgs,
                    WorkingDirectory = tempDir,
                    UseShellExecute = false
                };

                Process proc = Process.Start(psi);
                proc.WaitForExit();
                return proc.ExitCode;
            }
            catch (Exception ex)
            {
                Console.ForegroundColor = ConsoleColor.Red;
                Console.WriteLine("Installation failed: " + ex.Message);
                Console.ResetColor();
                if (!quiet)
                {
                    Console.WriteLine("Press any key to exit...");
                    Console.ReadKey();
                }
                return 1;
            }
            finally
            {
                try { Directory.Delete(tempDir, true); } catch { }
            }
        }

        static void ExtractResource(string resourceName, string outputPath)
        {
            Assembly asm = Assembly.GetExecutingAssembly();
            using (Stream stream = asm.GetManifestResourceStream(resourceName))
            {
                if (stream == null)
                {
                    throw new FileNotFoundException("Embedded resource missing: " + resourceName);
                }
                using (FileStream fs = new FileStream(outputPath, FileMode.Create, FileAccess.Write))
                {
                    stream.CopyTo(fs);
                }
            }
        }
    }
}
