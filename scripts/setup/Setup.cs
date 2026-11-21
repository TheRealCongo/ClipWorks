// ClipWorks Setup: a small installer that downloads the newest release and hands over to the app's own install window.
// It reads manifest.json from the release, downloads the runtime, ffmpeg and app parts (checking each against its SHA-256),
// unpacks them into a temporary folder, runs ClipWorks.exe from there (which shows the install window, or installs
// without one when given --install-to=...), then removes the temporary folder.
// Built by scripts/release.js with Windows' own C# compiler (C# 5, .NET Framework 4.x), so it needs nothing installed.
// --source=<url> reads the release from another place (tests use a local server); other arguments go to the install.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Net;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Forms;

static class Program {
  [DllImport("user32.dll")] static extern bool SetProcessDPIAware();

  [STAThread]
  static int Main(string[] args) {
    try { SetProcessDPIAware(); } catch (Exception) { }
    ServicePointManager.SecurityProtocol = SecurityProtocolType.Tls12; // GitHub needs TLS 1.2
    Application.EnableVisualStyles();
    var form = new SetupForm(args);
    Application.Run(form);
    return form.ExitCode;
  }
}

class Part {
  public string Name, File, Sha256; public long Size;
}

class SetupForm : Form {
  static readonly Color Bg = Color.FromArgb(11, 13, 16), Fg = Color.FromArgb(230, 237, 242), Dim = Color.FromArgb(108, 120, 132),
    Rule = Color.FromArgb(37, 44, 52), Amber = Color.FromArgb(217, 137, 43), Bad = Color.FromArgb(224, 70, 60);
  readonly string[] args; readonly string source;
  readonly Button button = new Button();
  string status = "Starting...", detail = ""; double progress = 0; bool failed;
  volatile bool cancelled; string stage;
  public int ExitCode = 0;

  public SetupForm(string[] args) {
    this.source = Config.Base;
    var pass = new List<string>();
    foreach (var a in args) { if (a.StartsWith("--source=")) source = a.Substring(9).TrimEnd('/') + "/"; else pass.Add(a); }
    this.args = pass.ToArray();
    Text = "ClipWorks Setup";
    try { Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath); } catch (Exception) { }
    FormBorderStyle = FormBorderStyle.FixedSingle; MaximizeBox = false; StartPosition = FormStartPosition.CenterScreen;
    BackColor = Bg; ForeColor = Fg; DoubleBuffered = true; Font = new Font("Segoe UI", 9f);
    ClientSize = new Size(520, 210);
    button.Text = "CANCEL"; button.FlatStyle = FlatStyle.Flat; button.FlatAppearance.BorderColor = Rule; button.BackColor = Bg; button.ForeColor = Fg;
    button.Font = new Font("Segoe UI Semibold", 9f); button.Size = new Size(96, 30); button.Location = new Point(ClientSize.Width - 96 - 20, ClientSize.Height - 30 - 16);
    button.Click += delegate { if (failed) Close(); else { cancelled = true; button.Enabled = false; Say("Cancelling...", ""); } };
    Controls.Add(button);
    Shown += delegate { new Thread(Work) { IsBackground = true }.Start(); };
  }

  void Say(string s, string d) { status = s; detail = d; if (IsHandleCreated) BeginInvoke((MethodInvoker)Invalidate); }

  protected override void OnPaint(PaintEventArgs e) {
    var g = e.Graphics; g.SmoothingMode = SmoothingMode.AntiAlias; g.TextRenderingHint = System.Drawing.Text.TextRenderingHint.ClearTypeGridFit;
    using (var f = new Font("Segoe UI Semibold", 13f)) TextRenderer.DrawText(g, "CLIPWORKS", f, new Point(18, 20), Fg);
    using (var f = new Font("Segoe UI", 9f)) TextRenderer.DrawText(g, "SETUP", f, new Point(20, 44), Dim);
    using (var p = new Pen(Rule)) g.DrawLine(p, 0, 74, ClientSize.Width, 74);
    using (var f = new Font("Segoe UI", 10f)) TextRenderer.DrawText(g, status, f, new Rectangle(20, 90, ClientSize.Width - 40, 22), failed ? Bad : Fg, TextFormatFlags.EndEllipsis);
    using (var f = new Font("Consolas", 9f)) TextRenderer.DrawText(g, detail, f, new Rectangle(20, 112, ClientSize.Width - 40, 18), Dim, TextFormatFlags.EndEllipsis);
    var bar = new Rectangle(20, 138, ClientSize.Width - 40, 6);
    using (var b = new SolidBrush(Rule)) g.FillRectangle(b, bar);
    using (var b = new SolidBrush(failed ? Bad : Amber)) g.FillRectangle(b, bar.X, bar.Y, (int)(bar.Width * Math.Max(0, Math.Min(1, progress))), bar.Height);
  }

  void Work() {
    try {
      Say("Finding the newest version...", source);
      var wc = new WebClient(); wc.Headers.Add("User-Agent", "ClipWorksSetup"); wc.Encoding = System.Text.Encoding.UTF8;
      var m = (Dictionary<string, object>)new JavaScriptSerializer().DeserializeObject(wc.DownloadString(source + "manifest.json"));
      string version = (string)m["version"];
      var parts = new List<Part>();
      foreach (var key in new[] { "runtime", "ffmpeg", "app" }) {
        var p = (Dictionary<string, object>)m[key];
        parts.Add(new Part { Name = key, File = (string)p["file"], Sha256 = ((string)p["sha256"]).ToLowerInvariant(), Size = Convert.ToInt64(p["size"]) });
      }
      stage = Path.Combine(Path.GetTempPath(), "ClipWorksSetup", version);
      if (Directory.Exists(stage)) Directory.Delete(stage, true);
      string dl = Path.Combine(stage, "download"), app = Path.Combine(stage, "ClipWorks");
      Directory.CreateDirectory(dl); Directory.CreateDirectory(app);
      long total = parts.Sum(p => p.Size), done = 0;
      foreach (var p in parts) {
        string file = Path.Combine(dl, Path.GetFileName(p.File)), label = p.Name == "app" ? "ClipWorks" : p.Name == "ffmpeg" ? "ffmpeg" : "the runtime";
        string hash = Download(source + p.File, file, delegate(long got) {
          progress = (done + got) / (double)total * 0.9;
          Say("Downloading " + label + " (version " + version + ")...", string.Format("{0:0} of {1:0} MB", (done + got) / 1048576.0, total / 1048576.0));
        });
        if (hash != p.Sha256) throw new Exception("The download of " + label + " was damaged. Please run Setup again.");
        done += p.Size;
      }
      Say("Unpacking...", ""); progress = 0.92;
      Unzip(Path.Combine(dl, Path.GetFileName(parts[0].File)), app);
      Unzip(Path.Combine(dl, Path.GetFileName(parts[1].File)), app);
      string appDir = Path.Combine(app, "resources", "app");
      Unzip(Path.Combine(dl, Path.GetFileName(parts[2].File)), appDir);
      string root = Path.Combine(appDir, "_root"); // the readme and user guide sit beside the exe
      if (Directory.Exists(root)) { foreach (var f in Directory.GetFiles(root)) File.Copy(f, Path.Combine(app, Path.GetFileName(f)), true); Directory.Delete(root, true); }
      Directory.Delete(dl, true);
      if (cancelled) throw new OperationCanceledException();
      progress = 1; Say("Opening the installer...", "");
      var psi = new ProcessStartInfo(Path.Combine(app, "ClipWorks.exe"), string.Join(" ", args.Select(Quote))) { WorkingDirectory = app, UseShellExecute = false };
      var child = Process.Start(psi);
      BeginInvoke((MethodInvoker)Hide);
      child.WaitForExit();
      ExitCode = child.ExitCode;
      Cleanup();
      BeginInvoke((MethodInvoker)Close);
    } catch (Exception ex) {
      Cleanup();
      if (cancelled) { ExitCode = 2; BeginInvoke((MethodInvoker)Close); return; }
      ExitCode = 1; failed = true;
      if (args.Any(a => a.StartsWith("--install-to="))) { BeginInvoke((MethodInvoker)Close); return; } // scripted: no one to read it, so exit with code 1
      string msg = ex is WebException ? "Couldn't download ClipWorks. Check the internet connection and run Setup again." : ex.Message;
      Say(msg, ex is WebException ? ex.Message : "");
      BeginInvoke((MethodInvoker)delegate { button.Text = "CLOSE"; button.Enabled = true; });
    }
  }

  static string Quote(string a) { return a.Contains(" ") && !a.Contains("\"") ? "\"" + a + "\"" : a; }

  // Streams the file to disk while hashing it; reports progress in bytes.
  string Download(string url, string file, Action<long> onProgress) {
    var req = (HttpWebRequest)WebRequest.Create(url);
    req.UserAgent = "ClipWorksSetup"; req.AllowAutoRedirect = true; req.Timeout = 60000; req.ReadWriteTimeout = 60000;
    using (var res = (HttpWebResponse)req.GetResponse())
    using (var src = res.GetResponseStream())
    using (var dst = File.Create(file))
    using (var sha = SHA256.Create()) {
      var buf = new byte[1 << 16]; long got = 0, last = 0; int n;
      while ((n = src.Read(buf, 0, buf.Length)) > 0) {
        if (cancelled) throw new OperationCanceledException();
        dst.Write(buf, 0, n); sha.TransformBlock(buf, 0, n, null, 0); got += n;
        if (got - last > (1 << 20)) { last = got; onProgress(got); }
      }
      sha.TransformFinalBlock(buf, 0, 0); onProgress(got);
      return BitConverter.ToString(sha.Hash).Replace("-", "").ToLowerInvariant();
    }
  }

  // Unpacks a zip, refusing any entry that would land outside the folder.
  static void Unzip(string zip, string dir) {
    string full = Path.GetFullPath(dir).TrimEnd('\\') + "\\";
    using (var z = ZipFile.OpenRead(zip)) {
      foreach (var e in z.Entries) {
        string dest = Path.GetFullPath(Path.Combine(full, e.FullName.Replace('/', '\\')));
        if (!dest.StartsWith(full, StringComparison.OrdinalIgnoreCase)) throw new Exception("The download holds an unsafe path: " + e.FullName);
        if (e.FullName.EndsWith("/")) { Directory.CreateDirectory(dest); continue; }
        Directory.CreateDirectory(Path.GetDirectoryName(dest));
        e.ExtractToFile(dest, true);
      }
    }
  }

  // The temporary copy: its processes can hold files for a moment after the installer closes, so this retries.
  void Cleanup() {
    if (stage == null) return;
    for (int i = 0; i < 20 && Directory.Exists(stage); i++) { try { Directory.Delete(stage, true); } catch (Exception) { Thread.Sleep(500); } }
    try { string parent = Path.GetDirectoryName(stage); if (Directory.Exists(parent) && Directory.GetFileSystemEntries(parent).Length == 0) Directory.Delete(parent); } catch (Exception) { }
  }
}
