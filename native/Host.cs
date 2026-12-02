using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;
using Map = System.Collections.Generic.Dictionary<string,object>;

[assembly: AssemblyTitle("Folio")]
[assembly: AssemblyProduct("Folio")]
[assembly: AssemblyVersion("1.22.0.0")]
[assembly: AssemblyFileVersion("1.22.0.0")]

internal static class Program
{
    [STAThread]
    static void Main()
    {
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        string path = AppDomain.CurrentDomain.BaseDirectory;
        string key;
        using (var hash = SHA256.Create()) key = BitConverter.ToString(hash.ComputeHash(Data.Utf8.GetBytes(path.ToUpperInvariant()))).Replace("-", "").Substring(0,24);
        bool first;
        using (var instance = new Mutex(true, @"Local\Zuopintai-" + key, out first)) {
            if (!first) return;
            string runtime = Environment.GetEnvironmentVariable("ZUOPINTAI_NATIVE_QA_PORT") == null ? null : Environment.GetEnvironmentVariable("ZUOPINTAI_NATIVE_QA_RUNTIME");
            runtime = runtime ?? Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"ZuopintaiRuntime",key);
            try {
                using (var host = new StudioWindow(path,runtime)) Application.Run(host);
            } catch (Exception error) {
                MessageBox.Show("Folio 无法启动。\n" + error.Message, "Folio", MessageBoxButtons.OK, MessageBoxIcon.Error);
            }
        }
    }
}

internal sealed class StudioWindow : Form
{
    const string Origin = "https://studio.workspace";
    const string HomePage = Origin + "/index.html";
    readonly ZipArchive bundle;
    readonly ProjectStore store;
    readonly Assets assets;
    readonly AssetMigration migration;
    readonly Thumbnails thumbnails;
    readonly string runtime;
    readonly WebView2 browser = new WebView2();
    readonly SemaphoreSlim saveGate = new SemaphoreSlim(1,1);
    Task<Map> startupState;
    bool closeConfirmed, didLoad;
    bool? reportedMaximized;
    Color frameTitle = Color.FromArgb(37,43,40);
    Color frameLine = Color.FromArgb(65,75,68);

    internal StudioWindow(string home, string runtime)
    {
        this.runtime = runtime;
        bundle = new ZipArchive(typeof(StudioWindow).Assembly.GetManifestResourceStream("Studio.Web"), ZipArchiveMode.Read);
        store = new ProjectStore(Path.Combine(home,"Projects"));
        assets = new Assets(store,runtime,ReadAsset);
        migration = new AssetMigration(store,assets);
        thumbnails = new Thumbnails(store,runtime);
        Text = "Folio";
        Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        BackColor = Color.FromArgb(32,37,35);
        FormBorderStyle = FormBorderStyle.None;
        MinimumSize = new Size(860,560);
        ClientSize = new Size(1460,910);
        Padding = new Padding(5);
        StartPosition = FormStartPosition.CenterScreen;
        if (Environment.GetEnvironmentVariable("ZUOPINTAI_NATIVE_QA_PORT") != null) {
            ShowInTaskbar = false;
            StartPosition = FormStartPosition.Manual;
            Location = new Point(-17000,-17000);
        }
        browser.DefaultBackgroundColor = BackColor;
        browser.Dock = DockStyle.Fill;
        Controls.Add(browser);
        Shown += Initialize;
        Resize += ResizeWindow;
        FormClosing += RequestClose;
    }

    protected override CreateParams CreateParams
    {
        get {
            var value = base.CreateParams;
            // Keep normal Windows minimize, maximize, taskbar and resize behavior with a custom title bar.
            value.Style |= 0x00020000 | 0x00010000 | 0x00040000 | 0x00080000;
            return value;
        }
    }

    protected override void WndProc(ref Message message)
    {
        if (message.Msg == 0x83 && message.WParam != IntPtr.Zero) { message.Result = IntPtr.Zero; return; }
        base.WndProc(ref message);
        if (message.Msg != 0x84 || WindowState == FormWindowState.Maximized || message.Result.ToInt32() != 1) return;
        long position = message.LParam.ToInt64();
        Point pt = PointToClient(new Point((short)(position & 0xFFFF),(short)((position >> 16) & 0xFFFF)));
        bool left = pt.X <= 5, right = pt.X >= ClientSize.Width-5, top = pt.Y <= 5, bottom = pt.Y >= ClientSize.Height-5;
        if (top) message.Result = (IntPtr)(left ? 13 : right ? 14 : 12);
        else if (bottom) message.Result = (IntPtr)(left ? 16 : right ? 17 : 15);
        else if (left || right) message.Result = (IntPtr)(left ? 10 : 11);
    }

    byte[] ReadAsset(string part)
    {
        lock (bundle) {
            var file = bundle.GetEntry(part);
            if (file == null) return null;
            using (var input = file.Open()) using (var output = new MemoryStream()) { input.CopyTo(output); return output.ToArray(); }
        }
    }

    async void Initialize(object sender, EventArgs args)
    {
        startupState = Task.Run(() => store.Load());
        try {
            var options = new CoreWebView2EnvironmentOptions();
            int port;
            bool debug = Int32.TryParse(Environment.GetEnvironmentVariable("ZUOPINTAI_NATIVE_QA_PORT"), out port) && port > 1024 && port < 65536;
            if (debug) options.AdditionalBrowserArguments = "--remote-debugging-port=" + port;
            var environment = await CoreWebView2Environment.CreateAsync(null,Path.Combine(runtime,"WebView2"),options);
            await browser.EnsureCoreWebView2Async(environment);
            var core = browser.CoreWebView2;
            core.Settings.AreDefaultContextMenusEnabled = false;
            core.Settings.AreDevToolsEnabled = debug;
            core.Settings.AreHostObjectsAllowed = false;
            core.Settings.IsStatusBarEnabled = false;
            core.Settings.IsZoomControlEnabled = false;
            core.Settings.IsGeneralAutofillEnabled = false;
            core.Settings.IsPasswordAutosaveEnabled = false;
            core.Settings.AreBrowserAcceleratorKeysEnabled = false;
            core.Settings.IsNonClientRegionSupportEnabled = true;
            core.AddWebResourceRequestedFilter(Origin + "/*",CoreWebView2WebResourceContext.All,CoreWebView2WebResourceRequestSourceKinds.All);
            core.WebResourceRequested += Respond;
            core.NavigationStarting += (source, item) => { if (item.Uri != HomePage) item.Cancel = true; };
            core.NewWindowRequested += (source,item) => item.Handled = true;
            core.PermissionRequested += (source,item) => item.State = CoreWebView2PermissionState.Deny;
            core.WebMessageReceived += Receive;
            core.NavigationCompleted += (source,item) => { didLoad = item.IsSuccess; ResizeWindow(null,EventArgs.Empty); };
            await core.AddScriptToExecuteOnDocumentCreatedAsync(Data.Utf8.GetString(ReadAsset("bridge.js")));
            core.Navigate(HomePage);
        } catch (Exception error) {
            string message = error is WebView2RuntimeNotFoundException ? "请安装 Microsoft Edge WebView2 Evergreen Runtime 后重试。" : "无法打开画布。";
            MessageBox.Show(this,message + "\n" + error.Message,"Folio",MessageBoxButtons.OK,MessageBoxIcon.Error);
            closeConfirmed = true;
            Close();
        }
    }

    void ResizeWindow(object sender, EventArgs args)
    {
        bool maximized = WindowState == FormWindowState.Maximized;
        Padding = new Padding(maximized ? 0 : 5);
        if (didLoad && browser.CoreWebView2 != null && reportedMaximized != maximized) {
            reportedMaximized = maximized;
            Send(new Map { ["event"]="maximized",["value"]=maximized });
        }
    }

    protected override void OnPaint(PaintEventArgs args)
    {
        base.OnPaint(args);
        if (Padding.Left == 0 || ClientSize.Width < 2 || ClientSize.Height < 2) return;
        using (var fill = new SolidBrush(frameTitle))
            args.Graphics.FillRectangle(fill, 0, 0, ClientSize.Width, Padding.Top);
        using (var line = new Pen(frameLine))
            args.Graphics.DrawRectangle(line, 0, 0, ClientSize.Width - 1, ClientSize.Height - 1);
    }

    void SetWindowTheme(string theme)
    {
        switch (theme) {
            case "paper":
                BackColor = Color.FromArgb(234,232,226);
                frameTitle = Color.FromArgb(238,236,231);
                frameLine = Color.FromArgb(205,203,193);
                break;
            case "blue":
                BackColor = Color.FromArgb(34,39,47);
                frameTitle = Color.FromArgb(40,46,55);
                frameLine = Color.FromArgb(69,81,95);
                break;
            default:
                BackColor = Color.FromArgb(32,37,35);
                frameTitle = Color.FromArgb(37,43,40);
                frameLine = Color.FromArgb(65,75,68);
                break;
        }
        Invalidate();
    }

    void RequestClose(object sender, FormClosingEventArgs args)
    {
        if (closeConfirmed || !didLoad || browser.CoreWebView2 == null || args.CloseReason == CloseReason.WindowsShutDown) return;
        args.Cancel = true;
        Send(new Map { ["event"]="flush" });
    }

    void Send(Map message)
    {
        if (!IsDisposed && browser.CoreWebView2 != null) browser.CoreWebView2.PostWebMessageAsJson(Data.Encode(message));
    }

    async void Receive(object sender, CoreWebView2WebMessageReceivedEventArgs received)
    {
        if (received.Source != HomePage) return;
        int id = 0;
        try {
            var msg = Data.Object(Data.Decode(received.WebMessageAsJson));
            id = Convert.ToInt32(Data.Get(msg,"id"));
            var args = Data.Items(Data.Get(msg,"args")).ToArray();
            string kind = Data.Text(msg,"method");
            var dropped = kind == "asset:drop" ? received.AdditionalObjects.OfType<CoreWebView2File>().Select(file => file.Path).ToArray() : new string[0];
            // Native dialogs and window close must run after the WebView callback returns.
            await Task.Yield();
            object result = await Dispatch(kind,args,dropped);
            if (id != 0) Send(new Map { ["id"]=id,["value"]=result });
        } catch (Exception error) {
            if (id != 0) Send(new Map { ["id"]=id,["error"]=error.Message });
        }
    }

    async Task<object> Dispatch(string name, object[] args, string[] dropped)
    {
        Func<int,string> text = i => i < args.Length ? args[i] as string ?? "" : "";
        switch (name) {
            case "state:load":
                var pending = startupState;
                startupState = null;
                return await (pending ?? Task.Run(() => store.Load()));
            case "state:save":
                await saveGate.WaitAsync();
                try { await Task.Run(() => store.Save(Data.Object(args[0]))); }
                finally { saveGate.Release(); }
                return null;
            case "workspace:reveal": Open(store.Folder(text(0))); return null;
            case "workspace:root": Open(store.Root); return null;
            case "workspace:versions": return await Task.Run(() => store.Versions(text(0)));
            case "app:check-update": return await Task.Run(ReleaseUpdates.Check);
            case "workspace:version-save":
            case "workspace:version-restore":
                await saveGate.WaitAsync();
                try {
                    if (name == "workspace:version-save") return await Task.Run(() => store.SaveVersion(text(0)));
                    return await Task.Run(() => store.RestoreVersion(text(0),text(1)));
                } finally { saveGate.Release(); }
            case "workspace:connect":
                using (var folder = new FolderBrowserDialog { Description="选择包含画布文件的工程文件夹", ShowNewFolderButton=false }) {
                    if (folder.ShowDialog(this) != DialogResult.OK) return null;
                    return await Task.Run(() => store.Connect(folder.SelectedPath));
                }
            case "workspace:pack":
                using (var save = new SaveFileDialog { Title="导出工程包", Filter="Folio 工程包|*.zip", DefaultExt="zip", AddExtension=true,
                    FileName=CleanName(text(1)) + ".zip", RestoreDirectory=true }) {
                    if (save.ShowDialog(this) != DialogResult.OK) return false;
                    await Task.Run(() => store.Pack(text(0),save.FileName));
                    return true;
                }
            case "workspace:unpack":
                using (var open = new OpenFileDialog { Title="导入工程包", Filter="Folio 工程包|*.zip", RestoreDirectory=true }) {
                    if (open.ShowDialog(this) != DialogResult.OK) return null;
                    return await Task.Run(() => store.Unpack(open.FileName));
                }
            case "asset:external:list": return await Task.Run(() => migration.List(text(0)));
            case "asset:external:migrate":
                await saveGate.WaitAsync();
                try { return await Task.Run(() => migration.Run(Data.Object(args[0]),text(1),Data.Items(args[2]).OfType<string>(),Data.Bool(args[3]))); }
                finally { saveGate.Release(); }
            case "asset:pick":
            case "asset:pick-linked":
                object scope = args.Length > 1 ? args[1] : null;
                bool link = name == "asset:pick-linked";
                using (var dialog = new OpenFileDialog { Title=link ? "引用文件" : "导入文件", Filter=Assets.Filter(scope),
                    Multiselect=!Data.Bool(scope), RestoreDirectory=true }) {
                    string[] files = dialog.ShowDialog(this) == DialogResult.OK ? dialog.FileNames : new string[0];
                    return await Task.Run(() => assets.Import(text(0),files,scope,link));
                }
            case "asset:pick-folder":
                using (var dialog = new FolderBrowserDialog { Description="选择要导入的文件夹", ShowNewFolderButton=false }) {
                    string[] paths = dialog.ShowDialog(this) == DialogResult.OK ? new[] { dialog.SelectedPath } : new string[0];
                    return await Task.Run(() => assets.Import(text(0),paths,null,true));
                }
            case "asset:import": return await Task.Run(() => assets.Import(text(0),Data.Items(args[1]).OfType<string>(),args.Length>2?args[2]:null));
            case "asset:drop": return await Task.Run(() => assets.Import(text(0),dropped,args.Length>1?args[1]:null,args.Length>2 && Data.Bool(args[2])));
            case "asset:copy": return await Task.Run(() => assets.Clone(text(0),text(1),Data.Object(args[2])));
            case "asset:reveal":
                string file = store.LocalAsset(text(0));
                if (file != null && File.Exists(file)) Process.Start(new ProcessStartInfo("explorer.exe","/select," + Assets.Quote(file)) {UseShellExecute=true});
                return null;
            case "asset:edit": return EditFile(text(0));
            case "preview:blend": return await Task.Run(() => assets.Preview(text(0)));
            case "preview:image": return await Task.Run(() => thumbnails.Get(text(0)));
            case "action:web":
                Uri url;
                if (!Uri.TryCreate(text(0),UriKind.Absolute,out url) || !(url.Scheme == "https" || url.Scheme == "http")) throw new InvalidOperationException("请输入 HTTP 或 HTTPS 链接。");
                Open(url.AbsoluteUri); return null;
            case "action:export":
                using (var export = new SaveFileDialog { Title="导出写作内容", Filter="Markdown|*.md|纯文本|*.txt", DefaultExt="md", AddExtension=true,
                    FileName=CleanName(Path.GetFileNameWithoutExtension(text(0)))+".md", RestoreDirectory=true }) {
                    if (export.ShowDialog(this)!=DialogResult.OK) return false;
                    await Task.Run(() => File.WriteAllText(export.FileName,text(1),Data.Utf8));
                    return true;
                }
            case "window:theme": SetWindowTheme(text(0)); return null;
            case "window:command":
                if (text(0)=="minimize") WindowState=FormWindowState.Minimized;
                if (text(0)=="maximize") WindowState=WindowState==FormWindowState.Maximized?FormWindowState.Normal:FormWindowState.Maximized;
                if (text(0)=="close") { closeConfirmed=true; Close(); }
                return null;
            default: throw new InvalidOperationException("操作无效。");
        }
    }

    static void Open(string path) { Process.Start(new ProcessStartInfo(path) { UseShellExecute=true }); }

    [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)]
    struct OpenWithInfo
    {
        internal string File;
        internal string FileClass;
        internal uint Flags;
    }

    [DllImport("shell32.dll", ExactSpelling=true, CharSet=CharSet.Unicode)]
    static extern int SHOpenWithDialog(IntPtr owner, ref OpenWithInfo info);

    bool EditFile(string url)
    {
        string file = store.LocalAsset(url);
        if (file == null || !File.Exists(file)) throw new FileNotFoundException("源文件已移动或不存在。");
        string extension = Path.GetExtension(file);
        if (ExecutableAssetExtensions.Contains(extension)) throw new InvalidOperationException("此文件类型无法通过卡片打开编辑。");
        var start = new ProcessStartInfo(file) { UseShellExecute=true, ErrorDialogParentHandle=Handle };
        if (start.Verbs.Any(verb => verb.Equals("edit", StringComparison.OrdinalIgnoreCase))) {
            start.Verb = "edit";
            if (TryOpenAssociated(start)) return true;
        }
        start.Verb = "open";
        if (TryOpenAssociated(start)) return true;
        const uint ExecuteSelection = 4;
        const int Cancelled = unchecked((int)0x800704C7);
        var info = new OpenWithInfo { File=file, Flags=ExecuteSelection };
        int result = SHOpenWithDialog(Handle, ref info);
        if (result == Cancelled || result == 1) return false;
        if (result < 0) Marshal.ThrowExceptionForHR(result);
        return true;
    }

    static bool TryOpenAssociated(ProcessStartInfo start)
    {
        try { using (var process = Process.Start(start)) return true; }
        catch (Win32Exception error) when (error.NativeErrorCode == 2 || error.NativeErrorCode == 3 ||
            error.NativeErrorCode == 31 || error.NativeErrorCode == 1155) { return false; }
    }

    static readonly HashSet<string> ExecutableAssetExtensions = new HashSet<string>(StringComparer.OrdinalIgnoreCase) {
        ".exe", ".com", ".bat", ".cmd", ".msi", ".msp", ".scr", ".cpl", ".ps1", ".psm1", ".vbs", ".vbe",
        ".js", ".jse", ".wsf", ".wsh", ".hta", ".lnk", ".url", ".appref-ms", ".reg"
    };

    static string CleanName(string name)
    {
        string value = String.Concat(name.Select(ch => Path.GetInvalidFileNameChars().Contains(ch) ? '-' : ch)).Trim().TrimEnd('.');
        return value.Length == 0 ? "Folio 工程" : value.Substring(0,Math.Min(value.Length,110));
    }

    static readonly Dictionary<string,string> Types = new Dictionary<string,string>(StringComparer.OrdinalIgnoreCase) {
        [".html"]="text/html; charset=utf-8",[".mjs"]="text/javascript; charset=utf-8",[".js"]="text/javascript; charset=utf-8",
        [".css"]="text/css; charset=utf-8",[".json"]="application/json",[".wasm"]="application/wasm",[".pdf"]="application/pdf",
        [".glb"]="model/gltf-binary",[".gltf"]="model/gltf+json",[".png"]="image/png",[".jpg"]="image/jpeg",[".jpeg"]="image/jpeg",
        [".webp"]="image/webp",[".gif"]="image/gif",[".svg"]="image/svg+xml",[".avif"]="image/avif",[".ico"]="image/x-icon",[".bmp"]="image/bmp",
        [".mp4"]="video/mp4",[".m4v"]="video/mp4",[".webm"]="video/webm",[".ogv"]="video/ogg",[".mov"]="video/quicktime",[".mkv"]="video/x-matroska",
        [".mp3"]="audio/mpeg",[".m4a"]="audio/mp4",[".wav"]="audio/wav",[".oga"]="audio/ogg",[".ogg"]="audio/ogg",[".opus"]="audio/ogg",
        [".aac"]="audio/aac",[".flac"]="audio/flac",[".weba"]="audio/webm",[".ttf"]="font/ttf",[".woff2"]="font/woff2"
    };

    void Respond(object sender, CoreWebView2WebResourceRequestedEventArgs item)
    {
        var env = browser.CoreWebView2.Environment;
        Func<int,string,CoreWebView2WebResourceResponse> empty = (code,message) => env.CreateWebResourceResponse(null,code,message,"");
        Stream file = null;
        try {
            var request = item.Request;
            string url = new Uri(request.Uri).AbsolutePath;
            string method = request.Method;
            if (method != "GET" && method != "HEAD") { item.Response=empty(405,"Method Not Allowed"); return; }
            bool linkedModel = url.StartsWith("/linked-models/",StringComparison.Ordinal);
            bool userFile = url.StartsWith("/workspaces/",StringComparison.Ordinal) || url.StartsWith(LinkedFiles.Prefix,StringComparison.Ordinal) || linkedModel;
            string mimePath = url;
            bool thumbnail = url.StartsWith("/thumbnails/", StringComparison.Ordinal);
            if (userFile || thumbnail) {
                string local = thumbnail ? thumbnails.LocalPath(url) : linkedModel ? assets.LinkedPreviewPath(url) : store.LocalAsset(url);
                if (local == null || !File.Exists(local)) { item.Response=empty(404,"Not Found"); return; }
                if (Path.GetFileName(local)==".blend-source.json") { item.Response=empty(403,"Forbidden"); return; }
                mimePath=local;
                file = new FileStream(local,FileMode.Open,FileAccess.Read,FileShare.ReadWrite | FileShare.Delete);
            } else {
                string part = url.Length==1 ? "index.html" : Data.PartPath(url.Substring(1),true).Replace('\\','/');
                if (part=="bridge.js" || part=="export-blend.py") { item.Response=empty(404,"Not Found"); return; }
                byte[] data = ReadAsset(part);
                if (data == null) { item.Response=empty(404,"Not Found"); return; }
                file = new MemoryStream(data,false);
            }
            string mime;
            if (!Types.TryGetValue(Path.GetExtension(mimePath),out mime)) mime="application/octet-stream";
            if (userFile && (mime.StartsWith("text/html") || mime.StartsWith("text/javascript") || mime.StartsWith("text/css"))) mime="application/octet-stream";
            long total=file.Length,start=0,end=total-1;
            string headers="Content-Type: "+mime+"\r\nX-Content-Type-Options: nosniff\r\nAccept-Ranges: bytes\r\n";
            if (!userFile) headers += "Cache-Control: public, max-age=3600\r\n";
            bool partial=request.Headers.Contains("Range");
            if (partial) {
                var part=System.Text.RegularExpressions.Regex.Match(request.Headers.GetHeader("Range"),@"^bytes=(\d*)-(\d*)$", System.Text.RegularExpressions.RegexOptions.IgnoreCase);
                long first,last;
                bool match=part.Success && (part.Groups[1].Length>0 || part.Groups[2].Length>0);
                if (match && part.Groups[1].Length>0) { match=Int64.TryParse(part.Groups[1].Value,out first); start=first; }
                if (match && part.Groups[2].Length>0) {
                    match=Int64.TryParse(part.Groups[2].Value,out last);
                    if (part.Groups[1].Length==0) start=Math.Max(0,total-last); else end=Math.Min(end,last);
                }
                if (!match || start> end || start>=total) {
                    file.Dispose(); file=null; item.Response=env.CreateWebResourceResponse(null,416,"Range Not Satisfiable",headers+"Content-Range: bytes */"+total+"\r\n"); return;
                }
                headers+="Content-Range: bytes "+start+"-"+end+"/"+total+"\r\n";
            }
            long length=Math.Max(0,end-start+1);
            headers+="Content-Length: "+length+"\r\n";
            if (method=="HEAD" || length==0) { file.Dispose(); file=null; }
            else if (partial) file = new Substream(file,start,length);
            item.Response=env.CreateWebResourceResponse(file,partial?206:200,partial?"Partial Content":"OK",headers);
            file=null;
        } catch { if (file!=null) file.Dispose(); item.Response=empty(404,"Not Found"); }
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing) { browser.Dispose(); bundle.Dispose(); }
        base.Dispose(disposing);
    }
}

internal sealed class Substream : Stream
{
    readonly Stream file;
    readonly long start,length;
    long offset;
    internal Substream(Stream file,long start,long length) { this.file=file; this.start=start; this.length=length; file.Position=start; }
    public override bool CanRead { get { return true; } }
    public override bool CanSeek { get { return true; } }
    public override bool CanWrite { get { return false; } }
    public override long Length { get { return length; } }
    public override long Position { get { return offset; } set { Seek(value,SeekOrigin.Begin); } }
    public override long Seek(long value,SeekOrigin origin)
    {
        long position=origin==SeekOrigin.Begin?value:origin==SeekOrigin.Current?offset+value:length+value;
        if (position<0) throw new IOException("Invalid seek");
        file.Position=start+position; offset=position; return offset;
    }
    public override int Read(byte[] buffer,int index,int count)
    {
        int consumed=file.Read(buffer,index,(int)Math.Min(count,Math.Max(0,length-offset))); offset+=consumed; return consumed;
    }
    public override void Flush() {}
    public override void SetLength(long value) { throw new NotSupportedException(); }
    public override void Write(byte[] buffer,int index,int count) { throw new NotSupportedException(); }
    protected override void Dispose(bool disposing) { if (disposing) file.Dispose(); base.Dispose(disposing); }
}
