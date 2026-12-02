using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text.RegularExpressions;
using Map = System.Collections.Generic.Dictionary<string, object>;

internal sealed class Assets
{
    static readonly string[] Images = "png jpg jpeg webp gif avif bmp svg ico".Split(' ');
    static readonly string[] Videos = "mp4 m4v webm ogv mov mkv".Split(' ');
    static readonly string[] Audio = "mp3 wav m4a aac ogg oga opus flac weba".Split(' ');
    static readonly string[] Models = "blend glb gltf obj stl ply".Split(' ');
    static readonly string[] Writing = "md markdown txt csv json log".Split(' ');
    readonly ProjectStore store;
    readonly Func<string,byte[]> bundled;
    readonly string runtime;
    readonly object convertGate = new object();

    internal Assets(ProjectStore store, string runtime, Func<string,byte[]> bundled)
    { this.store = store; this.runtime = runtime; this.bundled = bundled; }

    internal static string Filter(object scope)
    {
        if (Data.Bool(scope)) return "图片|" + Pattern(Images);
        if ((scope as string) == "media") return "视频与音频|" + Pattern(Videos.Concat(Audio));
        return "所有文件|*.*";
    }

    static string Pattern(IEnumerable<string> ext) { return String.Join(";", ext.Select(item => "*." + item)); }

    static string Type(string ext, long size)
    {
        if (Images.Contains(ext)) return "image";
        if (Videos.Contains(ext)) return "video";
        if (Audio.Contains(ext)) return "audio";
        if (Models.Contains(ext)) return "model";
        if (ext == "pdf") return "pdf";
        if (ext == "pptx") return "deck";
        return Writing.Contains(ext) && size <= 3 * 1024 * 1024 ? "text" : "file";
    }

    internal Map Import(string project, IEnumerable<string> paths, object scope, bool linked = false)
    {
        var assets = new List<Map>();
        var issues = new List<string>();
        var links = linked ? new Map() : null;
        var files = linked && !Data.Bool(scope) && scope as string != "media" ? ExpandPaths(paths, issues) : paths;
        foreach (var file in files) {
            try { assets.Add(ImportFile(project, file, scope, links)); }
            catch (Exception error) { issues.Add(Path.GetFileName(file) + "：" + error.Message); }
        }
        if (links != null) store.Links.Add(links);
        return new Map { ["assets"] = assets.ToArray(), ["issues"] = issues.ToArray() };
    }

    static IEnumerable<string> ExpandPaths(IEnumerable<string> paths, List<string> issues)
    {
        var pending = new Stack<string>(paths.Reverse());
        var visited = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        while (pending.Count != 0) {
            string path = Path.GetFullPath(pending.Pop());
            if (!visited.Add(path)) continue;
            if (!Directory.Exists(path)) { yield return path; continue; }
            try {
                if ((File.GetAttributes(path) & FileAttributes.ReparsePoint) != 0) continue;
                foreach (string child in Directory.GetFileSystemEntries(path).OrderByDescending(name => name, StringComparer.OrdinalIgnoreCase))
                    pending.Push(child);
            } catch (IOException error) { issues.Add(path + "：" + error.Message); }
            catch (UnauthorizedAccessException error) { issues.Add(path + "：" + error.Message); }
        }
    }

    internal Map ImportFile(string project, string path, object scope = null, Map links = null)
    {
        var info = new FileInfo(path);
        if (!info.Exists) throw new FileNotFoundException("文件无法读取。");
        string name = info.Name, ext = info.Extension.ToLowerInvariant().TrimStart('.'), id = Data.NextId(), type = Type(ext, info.Length);
        if (Data.Bool(scope) && type != "image") throw new InvalidDataException("请为设计卡选择图片。");
        if ((scope as string) == "media" && type != "video" && type != "audio") throw new InvalidDataException("请选择视频或音频文件。");
        string folder = store.Folder(project);
        string target = Data.Inside(folder, "files/" + id);
        string staging = target + ".pending";
        var asset = new Map { ["id"] = id, ["name"] = name, ["ext"] = ext, ["type"] = type, ["size"] = info.Length,
            ["url"] = AssetUrl(project, id, Uri.EscapeDataString(name)), ["added"] = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() };
        if (type == "image" && ext != "svg" && !Data.Bool(scope)) {
            double? aspect = Thumbnails.ImageAspect(info.FullName);
            if (aspect.HasValue) asset["imageAspect"] = aspect.Value;
        }
        if (links != null && !LinkedFiles.IsUnder(info.FullName, folder)) {
            var relative = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            string material = ModelDependencies(info, ext, (file, origin) => {
                string pathInside = Relative(file);
                if (pathInside == null) return null;
                string dependency = Data.Inside(origin, pathInside);
                if (!File.Exists(dependency)) throw new FileNotFoundException("找不到模型依赖 " + file);
                relative.Add(dependency.Substring(info.DirectoryName.TrimEnd('\\').Length + 1));
                return pathInside;
            });
            if (type == "text") asset["text"] = File.ReadAllText(info.FullName, Data.Utf8).TrimStart('\ufeff');
            links.Add(id, new Map { ["project"] = project, ["source"] = info.FullName, ["files"] = relative.ToArray() });
            asset["url"] = LinkedFiles.Url(project, id, name);
            if (material != null) asset["mtl"] = LinkedFiles.Url(project, id, material);
            return asset;
        }
        try {
            Directory.CreateDirectory(staging);
            File.Copy(info.FullName, Path.Combine(staging, name));
            if (type == "text") asset["text"] = File.ReadAllText(info.FullName, Data.Utf8).TrimStart('\ufeff');
            if (ext == "blend") File.WriteAllText(Path.Combine(staging, ".blend-source.json"), Data.Encode(new Map { ["source"] = info.FullName }), Data.Utf8);
            string material = ModelDependencies(info, ext, (file, origin) => {
                string subfolder = origin.Substring(info.DirectoryName.Length).TrimStart('\\');
                return CopyRelative(file, origin, Path.Combine(staging, subfolder));
            });
            if (material != null) asset["mtl"] = AssetUrl(project, id, String.Join("/",material.Split('\\').Select(Uri.EscapeDataString)));
            Directory.Move(staging, target);
            return asset;
        } finally { if (Directory.Exists(staging)) Directory.Delete(staging, true); }
    }

    static string AssetUrl(string project, string id, string file) { return "/workspaces/" + project + "/files/" + id + "/" + file; }
    static string Relative(string value)
    {
        return value.StartsWith("data:", StringComparison.OrdinalIgnoreCase) || value.StartsWith("blob:", StringComparison.OrdinalIgnoreCase)
            ? null : Data.PartPath(value, true);
    }
    static string CopyRelative(string rel, string original, string staging)
    {
        string child = Relative(rel);
        if (child == null) return null;
        string source = Data.Inside(original, child), target = Data.Inside(staging, child);
        Directory.CreateDirectory(Path.GetDirectoryName(target));
        if (!File.Exists(target)) File.Copy(source, target);
        return child;
    }

    static string ModelDependencies(FileInfo original, string ext, Func<string,string,string> use)
    {
        if (ext == "gltf") {
            var data = Data.Object(Data.Decode(File.ReadAllText(original.FullName, Data.Utf8)));
            foreach (string uri in Data.Items(Data.Get(data,"buffers")).Concat(Data.Items(Data.Get(data,"images")))
                .Select(value => Data.Text(Data.Object(value),"uri")).Where(value => value.Length != 0).Distinct()) use(uri, original.DirectoryName);
        }
        if (ext == "obj") {
            var match = Regex.Match(File.ReadAllText(original.FullName, Data.Utf8), @"^\s*mtllib\s+([^\r\n]+)$", RegexOptions.Multiline);
            if (match.Success) {
                string material = use(match.Groups[1].Value.Trim(), original.DirectoryName);
                if (material == null) return null;
                string folder = Path.GetDirectoryName(material) ?? "";
                string text = File.ReadAllText(Data.Inside(original.DirectoryName, material), Data.Utf8);
                foreach (Match texture in Regex.Matches(text, @"^\s*(?:map_\S+|bump|disp|norm)\s+([^\r\n]+)$", RegexOptions.Multiline | RegexOptions.IgnoreCase)) {
                    string file = texture.Groups[1].Value.Trim();
                    if (file.StartsWith("-", StringComparison.Ordinal)) file = Regex.Split(file, @"\s+").Last();
                    use(file, folder.Length == 0 ? original.DirectoryName : Path.Combine(original.DirectoryName, folder));
                }
                return material;
            }
        }
        return null;
    }

    internal Map Clone(string source, string target, Map original)
    {
        store.Folder(source);
        store.Folder(target);
        var asset = new Map(original) { ["id"] = Data.NextId() };
        if (Data.Get(original,"photo") is Map) asset["photo"] = Clone(source, target, Data.Object(original["photo"]));
        string url = Data.Text(asset,"url"), prefix = "/workspaces/" + source + "/files/";
        if (url.StartsWith(LinkedFiles.Prefix, StringComparison.Ordinal)) {
            string linked = store.Links.Resolve(url, source, true);
            if (linked == null) throw new FileNotFoundException("找不到引用的本地文件。");
            var copy = ImportFile(target, linked);
            asset["url"] = copy["url"];
            asset.Remove("mtl");
            if (copy.ContainsKey("mtl")) asset["mtl"] = copy["mtl"];
            return asset;
        }
        if (url.StartsWith("/workspaces/", StringComparison.Ordinal) && !url.StartsWith(prefix, StringComparison.Ordinal))
            throw new InvalidDataException("素材所属工作区不匹配。");
        if (!url.StartsWith(prefix, StringComparison.Ordinal)) return asset;
        string local = store.LocalAsset(url);
        if (local == null || !File.Exists(local)) throw new FileNotFoundException("找不到素材文件。");
        string folderKey = url.Substring(prefix.Length).Split('/')[0];
        string oldDirectory = Data.Inside(store.Folder(source), "files/" + folderKey);
        string newDirectory = Data.Inside(store.Folder(target), "files/" + Data.Text(asset,"id"));
        string temporary = newDirectory + ".pending";
        try { Data.CopyFolder(oldDirectory, temporary); Directory.Move(temporary,newDirectory); }
        finally { if (Directory.Exists(temporary)) Directory.Delete(temporary,true); }
        string filePrefix = prefix + folderKey + "/";
        foreach (string key in new[] { "url", "mtl" }) {
            string value = Data.Text(asset,key);
            if (value.StartsWith(filePrefix, StringComparison.Ordinal)) asset[key] = AssetUrl(target,Data.Text(asset,"id"),value.Substring(filePrefix.Length));
        }
        return asset;
    }

    internal static string Digest(string path)
    {
        using (var input = File.OpenRead(path)) using (var hash = SHA256.Create()) return BitConverter.ToString(hash.ComputeHash(input)).Replace("-", "").ToLowerInvariant();
    }

    internal string Preview(string url)
    {
        string local = store.LocalAsset(url);
        if (local == null || !File.Exists(local) || !Path.GetExtension(local).Equals(".blend",StringComparison.OrdinalIgnoreCase))
            throw new InvalidDataException("请选择工作区中的 BLEND 文件。");
        lock (convertGate) {
            bool linked = url.StartsWith(LinkedFiles.Prefix, StringComparison.Ordinal);
            string digest = Digest(local), directory = linked ? Path.Combine(runtime,"LinkedModels", url.Split('/')[3]) : Path.GetDirectoryName(local);
            string name = ".studio-preview-" + digest.Substring(0,32) + ".glb";
            string output = Path.Combine(directory,name), temporary = output + ".tmp." + Data.NextId() + ".glb";
            string previewUrl = linked ? "/linked-models/" + url.Split('/')[3] + "/" + name : url.Substring(0, url.LastIndexOf('/') + 1) + name;
            if (File.Exists(output) && new FileInfo(output).Length > 20) return previewUrl;
            string input = local;
            try {
                string original = Data.Text(Data.Read(Path.Combine(directory,".blend-source.json"),false),"source");
                if (File.Exists(original) && Path.GetExtension(original).Equals(".blend",StringComparison.OrdinalIgnoreCase) && Digest(original) == digest) input = original;
            } catch { /* The project copy remains usable when a prior device's path is absent. */ }
            string executable = FindBlender();
            string script = Path.Combine(runtime,"export-blend.py");
            Directory.CreateDirectory(directory);
            Directory.CreateDirectory(runtime);
            File.WriteAllBytes(script, bundled("export-blend.py"));
            try {
                string command = "--background --factory-startup --disable-autoexec --threads 2 " + Quote(input) +
                    " --python-exit-code 11 --python " + Quote(script) + " -- " + Quote(temporary);
                using (var process = Process.Start(new ProcessStartInfo(executable,command) { UseShellExecute = false, CreateNoWindow = true,
                    RedirectStandardOutput = true, RedirectStandardError = true, WindowStyle = ProcessWindowStyle.Hidden })) {
                    process.BeginOutputReadLine();
                    process.BeginErrorReadLine();
                    if (!process.WaitForExit(150000)) { process.Kill(); throw new TimeoutException("模型转换超时。"); }
                    if (process.ExitCode != 0 || !File.Exists(temporary) || new FileInfo(temporary).Length <= 20)
                        throw new InvalidDataException("Blender 没有生成可用的三维预览。");
                }
                File.Move(temporary,output);
            } finally { if (File.Exists(temporary)) File.Delete(temporary); }
            return previewUrl;
        }
    }

    internal string LinkedPreviewPath(string url)
    {
        if (!Regex.IsMatch(url, @"^/linked-models/[0-9a-f-]{36}/\.studio-preview-[0-9a-f]{32}\.glb$")) return null;
        return Data.Inside(Path.Combine(runtime,"LinkedModels"), url.Substring("/linked-models/".Length));
    }

    static string FindBlender()
    {
        var roots = new[] { Environment.GetEnvironmentVariable("ProgramW6432"), Environment.GetEnvironmentVariable("ProgramFiles") };
        foreach (string root in roots.Where(value => !String.IsNullOrWhiteSpace(value)).Distinct()) {
            string directory = Path.Combine(root,"Blender Foundation");
            if (!Directory.Exists(directory)) continue;
            foreach (string install in Directory.GetDirectories(directory,"Blender *").OrderByDescending(path => BlenderVersion(Path.GetFileName(path)))) {
                string binary = Path.Combine(install,"blender.exe");
                if (File.Exists(binary)) return binary;
            }
        }
        throw new InvalidOperationException("可安装 Blender 后生成预览，或导入 GLB 直接查看。");
    }

    static Version BlenderVersion(string name)
    { Version result; return Version.TryParse(name.Substring(8), out result) ? result : new Version(0,0); }

    internal static string Quote(string value) { return "\"" + value + "\""; }
}
