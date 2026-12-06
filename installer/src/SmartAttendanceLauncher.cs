using System;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Threading;

namespace SmartAttendanceLauncher
{
    class Program
    {
        static Process serverProcess = null;

        static void Main(string[] args)
        {
            Console.Title = "Smart Attendance Monitoring System v2.0.0";
            string baseDir = AppDomain.CurrentDomain.BaseDirectory;
            string nodeExe = Path.Combine(baseDir, "runtime", "node.exe");
            if (!File.Exists(nodeExe))
            {
                nodeExe = "node.exe";
            }

            string serverScript = Path.Combine(baseDir, "server", "server.js");
            if (!File.Exists(serverScript))
            {
                Console.ForegroundColor = ConsoleColor.Red;
                Console.WriteLine("ERROR: Could not locate server\\server.js in: " + baseDir);
                Console.ResetColor();
                Console.WriteLine("Press any key to exit...");
                Console.ReadKey();
                return;
            }

            string envPort = "5050";
            string envFile = Path.Combine(baseDir, ".env");
            if (File.Exists(envFile))
            {
                foreach (string line in File.ReadAllLines(envFile))
                {
                    if (line.StartsWith("PORT="))
                    {
                        string val = line.Substring(5).Trim();
                        if (!string.IsNullOrEmpty(val)) envPort = val;
                    }
                }
            }

            string dataDir = Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "SmartAttendance",
                "data"
            );
            Directory.CreateDirectory(dataDir);

            Console.ForegroundColor = ConsoleColor.Cyan;
            Console.WriteLine("==========================================================");
            Console.WriteLine("  Smart Attendance Monitoring & Analytics System v2.0.0");
            Console.WriteLine("==========================================================");
            Console.ResetColor();
            Console.WriteLine("Starting local server on http://localhost:" + envPort + " ...");

            ProcessStartInfo psi = new ProcessStartInfo
            {
                FileName = nodeExe,
                Arguments = "\"" + serverScript + "\"",
                WorkingDirectory = baseDir,
                UseShellExecute = false,
                RedirectStandardOutput = false,
                RedirectStandardError = false,
                CreateNoWindow = false
            };

            psi.EnvironmentVariables["MONGO_DATA_DIR"] = dataDir;
            psi.EnvironmentVariables["ALLOW_EPHEMERAL_JWT"] = "true";

            Console.CancelKeyPress += (sender, e) =>
            {
                e.Cancel = true;
                StopServer();
                Environment.Exit(0);
            };

            AppDomain.CurrentDomain.ProcessExit += (sender, e) => StopServer();

            try
            {
                serverProcess = Process.Start(psi);
                string healthUrl = "http://localhost:" + envPort + "/api/health";
                string appUrl = "http://localhost:" + envPort + "/login.html";

                bool ready = false;
                for (int i = 0; i < 60; i++)
                {
                    if (serverProcess.HasExited) break;
                    try
                    {
                        HttpWebRequest req = (HttpWebRequest)WebRequest.Create(healthUrl);
                        req.Timeout = 1000;
                        using (HttpWebResponse resp = (HttpWebResponse)req.GetResponse())
                        {
                            if ((int)resp.StatusCode == 200)
                            {
                                ready = true;
                                break;
                            }
                        }
                    }
                    catch { }
                    Thread.Sleep(500);
                }

                if (ready)
                {
                    Console.ForegroundColor = ConsoleColor.Green;
                    Console.WriteLine("\nServer is ready! Opening browser at " + appUrl);
                    Console.ResetColor();
                    Console.WriteLine("Keep this window open while using the application. Press Ctrl+C or close window to stop.");
                    try
                    {
                        Process.Start(new ProcessStartInfo { FileName = appUrl, UseShellExecute = true });
                    }
                    catch { }
                }

                serverProcess.WaitForExit();
            }
            catch (Exception ex)
            {
                Console.ForegroundColor = ConsoleColor.Red;
                Console.WriteLine("Failed to launch server: " + ex.Message);
                Console.ResetColor();
                Console.WriteLine("Press any key to exit...");
                Console.ReadKey();
            }
            finally
            {
                StopServer();
            }
        }

        static void StopServer()
        {
            try
            {
                if (serverProcess != null && !serverProcess.HasExited)
                {
                    serverProcess.Kill();
                }
            }
            catch { }
        }
    }
}
