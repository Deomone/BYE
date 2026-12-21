using System;
using System.IO;
using System.IO.Pipes;
using System.Text;
using System.Text.RegularExpressions;
using System.Diagnostics;
using System.Threading;
using System.Web.Script.Serialization;
using System.Collections.Generic;
using Microsoft.Win32;

class Bridge {
    const string Name = "com.bye.discord";
    static readonly Encoding Utf8 = new UTF8Encoding(false);
    static readonly string Folder = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "BYE-Discord");
    static readonly string Config = Path.Combine(Folder, Name + ".json");
    static readonly string Exe = Path.Combine(Folder, "Bridge.exe");
    static readonly string[] Roots = { @"Software\Google\Chrome\NativeMessagingHosts\", @"Software\Microsoft\Edge\NativeMessagingHosts\" };
    static readonly Stream Output = Console.OpenStandardOutput();
    static readonly object OutputLock = new object();
    static readonly object PipeLock = new object();
    static readonly int Pid = Process.GetCurrentProcess().Id;
    static NamedPipeClientStream pipe;
    static readonly AutoResetEvent Ready = new AutoResetEvent(false);
    static volatile bool accepted;
    static volatile string pending;
    static volatile bool closing;
    static Timer timeout;

    static int Setup(bool remove) {
        if (remove) {
            foreach (string root in Roots) {
                using (var key = Registry.CurrentUser.OpenSubKey(root + Name))
                    if (key == null || !Config.Equals(key.GetValue("") as string, StringComparison.OrdinalIgnoreCase)) continue;
                Registry.CurrentUser.DeleteSubKey(root + Name, false);
            }
            File.Delete(Config);
            File.Delete(Exe);
            Console.WriteLine("BYE Discord bridge removed.");
            return 0;
        }
        Console.WriteLine("Open BYE > discord.conf and copy the extension ID.");
        Console.Write("BYE extension ID (32 letters): ");
        string id = (Console.ReadLine() ?? "").Trim().ToLowerInvariant();
        if (!Regex.IsMatch(id, @"^[a-p]{32}$")) throw new Exception("Invalid extension ID.");
        Directory.CreateDirectory(Folder);
        File.Copy(typeof(Bridge).Assembly.Location, Exe, true);
        File.WriteAllText(Config, Json(new {
            name = Name, description = "BYE YouTube Discord Rich Presence",
            path = Exe, type = "stdio", allowed_origins = new [] { "chrome-extension://" + id + "/" }
        }), Utf8);
        foreach (string root in Roots)
            using (var key = Registry.CurrentUser.CreateSubKey(root + Name)) key.SetValue("", Config);
        Console.WriteLine("Installed for this Windows account. Open Discord and enable RPC in BYE.");
        return 0;
    }

    static string Json(object value) { return new JavaScriptSerializer().Serialize(value); }
    static Dictionary<string, object> Parse(byte[] bytes) {
        return new JavaScriptSerializer { RecursionLimit = 32 }.Deserialize<Dictionary<string, object>>(Utf8.GetString(bytes));
    }
    static string Field(Dictionary<string, object> obj, string key) {
        object value;
        return obj.TryGetValue(key, out value) ? value as string ?? "" : "";
    }
    static bool Flag(Dictionary<string, object> obj, string key) {
        return obj.ContainsKey(key) && Object.Equals(obj[key], true);
    }
    static string Label(string raw, string fallback) {
        string s = Regex.Replace(raw, @"[\s\p{Cc}]+", " ").Trim();
        if (s.Length == 0) return fallback;
        if (s.Length == 1) return s + " ·";
        if (s.Length <= 128) return s;
        return s.Substring(0, Char.IsHighSurrogate(s[126]) ? 126 : 127) + "…";
    }
    static byte[] Packet(BinaryReader reader) {
        int count = reader.ReadInt32();
        if (count < 0 || count > 1048576) throw new InvalidDataException();
        byte[] bytes = reader.ReadBytes(count);
        if (bytes.Length != count) throw new EndOfStreamException();
        return bytes;
    }
    static void Write(Stream stream, byte[] data) { stream.Write(data, 0, data.Length); }
    static void Report(string status) {
        byte[] data = Utf8.GetBytes(Json(new { status = status }));
        lock (OutputLock) {
            Write(Output, BitConverter.GetBytes(data.Length));
            Write(Output, data);
            Output.Flush();
        }
    }
    static void Discord(int op, byte[] data) {
        lock (PipeLock) {
            Write(pipe, BitConverter.GetBytes(op));
            Write(pipe, BitConverter.GetBytes(data.Length));
            Write(pipe, data);
            pipe.Flush();
        }
    }
    static void Listen() {
        try {
            var reader = new BinaryReader(pipe);
            while (true) {
                int op = reader.ReadInt32();
                byte[] data = Packet(reader);
                if (op == 3) { Discord(4, data); continue; }
                if (op == 2) { Report(accepted ? "offline" : "invalid"); return; }
                if (op != 1) continue;
                var message = Parse(data);
                string evt = Field(message, "evt");
                if (evt == "READY") { accepted = true; Ready.Set(); continue; }
                if (evt == "ERROR") { Report(accepted ? "rejected" : "invalid"); return; }
                if (Field(message, "cmd") == "SET_ACTIVITY" && Field(message, "nonce") == pending) {
                    timeout.Change(Timeout.Infinite, Timeout.Infinite);
                    Report(closing ? "cleared" : "active");
                    if (closing) return;
                }
            }
        } catch { try { Report("offline"); } catch {} }
        finally { Environment.Exit(0); }
    }
    static bool Connect(string clientId) {
        for (int i = 0; i < 10; i++) {
            pipe = new NamedPipeClientStream(".", "discord-ipc-" + i, PipeDirection.InOut,
                PipeOptions.Asynchronous, System.Security.Principal.TokenImpersonationLevel.Identification);
            try { pipe.Connect(120); break; }
            catch (TimeoutException) { pipe.Dispose(); pipe = null; }
            catch (IOException) { pipe.Dispose(); pipe = null; }
        }
        if (pipe == null) return false;
        Discord(0, Utf8.GetBytes(Json(new { v = 1, client_id = clientId })));
        new Thread(Listen) { IsBackground = true }.Start();
        return Ready.WaitOne(6000) && accepted;
    }
    static void Update(object activity) {
        closing = activity == null;
        pending = Guid.NewGuid().ToString();
        timeout.Change(8000, Timeout.Infinite);
        Discord(1, Utf8.GetBytes(Json(new {
            cmd = "SET_ACTIVITY", args = new { pid = Pid, activity = activity }, nonce = pending
        })));
    }
    static int Run() {
        var input = new BinaryReader(Console.OpenStandardInput());
        timeout = new Timer(delegate { try { Report("offline"); } finally { Environment.Exit(1); } });
        string clientId = null;
        while (true) {
            var request = Parse(Packet(input));
            if (Flag(request, "clear")) {
                if (accepted) { Update(null); Thread.Sleep(1200); }
                return 0;
            }
            string id = Field(request, "id");
            string app = Field(request, "clientId");
            if (!Regex.IsMatch(app, @"^[1-9][0-9]{16,19}$") || !Regex.IsMatch(id, @"^[A-Za-z0-9_-]{11}$") ||
                (clientId != null && app != clientId)) { Report("invalid"); return 1; }
            if (!accepted && !Connect(app)) { Report("offline"); return 1; }
            clientId = app;
            bool music = Flag(request, "music");
            string name = Flag(request, "musicSite") ? "YouTube Music" : "YouTube";
            string title = Label(Field(request, "title"), name);
            string author = Label(Field(request, "author"), name);
            string url = "https://" + (Flag(request, "musicSite") ? "music" : "www") + ".youtube.com/watch?v=" + id;
            Update(new {
                type = music ? 2 : 3, details = title, state = author, details_url = url,
                assets = new { large_image = "https://i.ytimg.com/vi/" + id + "/hqdefault.jpg", large_text = title, large_url = url }
            });
        }
    }
    static int Main(string[] args) {
        if (args.Length == 1 && (args[0] == "--install" || args[0] == "--remove")) {
            try { return Setup(args[0] == "--remove"); }
            catch (Exception ex) { Console.WriteLine(ex.Message); return 1; }
        }
        if (args.Length == 0 || !Regex.IsMatch(args[0], @"^chrome-extension://[a-p]{32}/$")) return 1;
        try { return Run(); }
        catch (EndOfStreamException) { return 0; }
        catch { try { Report("error"); } catch {} return 1; }
    }
}
