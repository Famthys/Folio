using System;
using System.Collections;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Text;
using System.Text.RegularExpressions;
using System.Web.Script.Serialization;
using Map = System.Collections.Generic.Dictionary<string, object>;

internal static class Data
{
    internal static readonly Encoding Utf8 = new UTF8Encoding(false);
    private static JavaScriptSerializer Json() { return new JavaScriptSerializer { MaxJsonLength = int.MaxValue, RecursionLimit = 256 }; }
    internal static string Encode(object value) { return Json().Serialize(value); }
    internal static object Decode(string text) { return Json().DeserializeObject(text); }
    internal static Map Object(object value) { return value as Map ?? new Map(); }
    internal static object Get(Map map, string key) { object value; return map.TryGetValue(key, out value) ? value : null; }
    internal static string Text(Map map, string key) { return Get(map, key) as string ?? ""; }
    internal static IEnumerable<object> Items(object value)
    {
        var list = value as IList;
        return list == null ? Enumerable.Empty<object>() : list.Cast<object>();
    }
    internal static bool Id(string value) { Guid id; return Guid.TryParseExact(value, "D", out id); }
    internal static string NextId() { return Guid.NewGuid().ToString("D"); }
    internal static bool Bool(object value) { return value is bool && (bool)value; }
    internal static string Inside(string directory, string relative)
    {
        string root = Path.GetFullPath(directory).TrimEnd(Path.DirectorySeparatorChar) + Path.DirectorySeparatorChar;
        string file = Path.GetFullPath(Path.Combine(root, relative));
        if (!file.StartsWith(root, StringComparison.OrdinalIgnoreCase)) throw new InvalidDataException("文件路径不在工作区内。");
        return file;
    }
    internal static string PartPath(string value, bool unescape)
    {
        var parts = value.Split('/').Select(item => unescape ? Uri.UnescapeDataString(item) : item).ToArray();
        if (parts.Any(item => item.Length == 0 || item == "." || item == ".." || item.EndsWith(".") || item.EndsWith(" ") ||
            item.IndexOfAny(Path.GetInvalidFileNameChars()) >= 0 || Regex.IsMatch(item, @"^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)", RegexOptions.IgnoreCase)))
            throw new InvalidDataException("文件路径无效。");
        return Path.Combine(parts);
    }
    internal static void Replace(string temporary, string target, string backup = null)
    {
        if (File.Exists(target)) File.Replace(temporary, target, backup, true);
        else File.Move(temporary, target);
    }
    internal static Map Read(string file, bool compressed)
    {
        using (var input = File.OpenRead(file))
        using (var stream = compressed ? (Stream)new GZipStream(input, CompressionMode.Decompress) : input)
        using (var reader = new StreamReader(stream, Utf8)) return Object(Decode(reader.ReadToEnd()));
    }
    internal static Map ReadBackup(string file, bool compressed, bool repair = false)
    {
        Exception last = null;
        foreach (var candidate in new[] { file, file + ".bak" })
        {
            if (!File.Exists(candidate)) continue;
            Map recovered;
            try { recovered = Read(candidate, compressed); }
            catch (Exception error) { last = error; continue; }
            if (repair && compressed && candidate != file) {
                try { WriteCompressed(file, Encode(recovered), false); }
                catch (IOException) { }
                catch (UnauthorizedAccessException) { }
            }
            return recovered;
        }
        if (last != null) throw new InvalidDataException("工作区数据无法读取。", last);
        return null;
    }
    internal static void WriteCompressed(string path, string json, bool keepBackup = true)
    {
        Directory.CreateDirectory(Path.GetDirectoryName(path));
        string temporary = path + "." + NextId() + ".tmp";
        try {
            using (var file = File.Create(temporary)) {
                using (var gzip = new GZipStream(file, CompressionLevel.Optimal, true))
                using (var writer = new StreamWriter(gzip, Utf8)) writer.Write(json);
                file.Flush(true);
            }
            Replace(temporary, path, keepBackup ? path + ".bak" : null);
        } finally { if (File.Exists(temporary)) File.Delete(temporary); }
    }
    internal static void CopyFolder(string source, string destination)
    {
        Directory.CreateDirectory(destination);
        foreach (string entry in Directory.GetFiles(source)) File.Copy(entry, Path.Combine(destination, Path.GetFileName(entry)));
        foreach (string entry in Directory.GetDirectories(source))
            if ((File.GetAttributes(entry) & FileAttributes.ReparsePoint) == 0) CopyFolder(entry, Path.Combine(destination, Path.GetFileName(entry)));
    }
}

internal sealed class ProjectStore
{
    internal const string CanvasName = "画布.json.gz";
    internal readonly string Root;
    internal readonly LinkedFiles Links;
    readonly string indexPath;
    readonly object sync = new object();
    readonly ConcurrentDictionary<string, string> folders = new ConcurrentDictionary<string, string>(StringComparer.OrdinalIgnoreCase);
    readonly Dictionary<string, string> lastSaved = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
    internal ProjectStore(string root)
    {
        Root = root;
        indexPath = Path.Combine(root, "index.json.gz");
        Links = new LinkedFiles(root);
        Directory.CreateDirectory(root);
    }

    internal string Folder(string project)
    {
        string folder;
        if (!folders.TryGetValue(project, out folder)) throw new InvalidDataException("请先新建或连接工程。");
        return folder;
    }

    string NamedFolder(Map project)
    {
        string id = Data.Text(project, "id");
        string title = Regex.Replace(String.Concat(Data.Text(project, "name").Select(ch => Path.GetInvalidFileNameChars().Contains(ch) ? '-' : ch)), @"[\s·]+", "-").Trim(' ', '.', '-');
        if (title.Length == 0) title = "Project";
        if (title.Length > 60) title = title.Substring(0, Char.IsHighSurrogate(title[59]) ? 59 : 60).TrimEnd(' ', '.', '-');
        string name = title + "--";
        for (int length = 8; length <= id.Length; length += 4) {
            string candidate = Data.Inside(Root, name + id.Substring(0, length));
            if (!Directory.Exists(candidate) && !File.Exists(candidate)) return candidate;
        }
        return Data.Inside(Root, name + id + "-" + Data.NextId().Substring(0, 8));
    }

    static string Prefix(string project) { return "/workspaces/" + project + "/"; }

    internal string LocalAsset(string url)
    {
        if (url.StartsWith(LinkedFiles.Prefix, StringComparison.Ordinal)) return Links.Resolve(url);
        var elements = url.Split('/');
        if (elements.Length < 6 || elements[0] != "" || elements[1] != "workspaces" || elements[3] != "files" || !Data.Id(elements[2]) || !Data.Id(elements[4])) return null;
        string assets = Data.Inside(Folder(elements[2]), "files/" + elements[4]);
        return Data.Inside(assets, Data.PartPath(String.Join("/", elements.Skip(5)), true));
    }

    internal Map ReadProject(string id)
    {
        lock (sync) {
            var project = SavedCanvas(id);
            ExpandUrls(project, id);
            return project;
        }
    }

    Map SavedCanvas(string id)
    {
        return Data.ReadBackup(Path.Combine(Folder(id), CanvasName), true) ?? throw new FileNotFoundException("找不到已保存的工程。");
    }

    internal Map[] Versions(string id)
    {
        lock (sync) return new ProjectVersions(Folder(id)).List();
    }

    internal IEnumerable<Map> ReadVersions(string id)
    {
        var versions = new ProjectVersions(Folder(id));
        foreach (var entry in versions.List()) {
            var canvas = versions.Read(Data.Text(entry,"id"));
            ExpandUrls(canvas,id);
            yield return canvas;
        }
    }

    internal Map[] SaveVersion(string id)
    {
        lock (sync) {
            var versions = new ProjectVersions(Folder(id));
            versions.Capture(SavedCanvas(id), ProjectVersions.Manual);
            return versions.List();
        }
    }

    internal Map RestoreVersion(string id, string version)
    {
        lock (sync) {
            var versions = new ProjectVersions(Folder(id));
            string canvas = Path.Combine(Folder(id), CanvasName);
            var target = versions.Read(version);
            if (ValidateProject(target) != id) throw new InvalidDataException("此版本不属于当前工程。");
            var current = SavedCanvas(id);
            if (Data.Encode(current) == Data.Encode(target)) return null;
            ExpandUrls(target, id);
            var missing = new HashSet<string>();
            VisitAssets(target, asset => MapUrls(asset, url => {
                if ((url.StartsWith("/workspaces/", StringComparison.Ordinal) || url.StartsWith(LinkedFiles.Prefix, StringComparison.Ordinal)) && !File.Exists(LocalAsset(url)))
                    missing.Add(Uri.UnescapeDataString(url.Substring(url.LastIndexOf('/') + 1)));
                return url;
            }));
            if (missing.Count != 0) throw new InvalidDataException("找不到版本所需的素材\n" + String.Join("、", missing.Take(5)) + (missing.Count > 5 ? "等" : ""));
            string raw = Data.Encode(target);
            RelativizeUrls(target, id);
            versions.Capture(current, ProjectVersions.BeforeRestore);
            Data.WriteCompressed(canvas, Data.Encode(target));
            lastSaved[id] = raw;
            ExpandUrls(target, id);
            return target;
        }
    }

    internal void CaptureBeforeCopy(string id, Map before, Map[] changes)
    {
        lock (sync) {
            var local = changes.ToDictionary(change => Data.Text(change,"old"), change => change, StringComparer.Ordinal);
            var byPath = new Dictionary<string,Map>(StringComparer.OrdinalIgnoreCase);
            foreach (var change in changes) {
                string original = LocalAsset(Data.Text(change,"old"));
                if (original != null) byPath[original] = change;
            }
            Func<Map,bool> rebase = canvas => {
                bool changed = false;
                VisitAssets(canvas, asset => {
                    for (Map item=asset; item!=null; item=Data.Get(item,"photo") as Map) {
                        string old = Data.Text(item,"url");
                        Map change;
                        if (!local.TryGetValue(old,out change)) {
                            if (!old.StartsWith(LinkedFiles.Prefix,StringComparison.Ordinal)) continue;
                            string source = Links.Resolve(old,id,true);
                            if (source == null || !byPath.TryGetValue(source,out change)) continue;
                        }
                        item["url"] = change["url"];
                        string mtl = Data.Text(change,"mtl");
                        if (mtl.Length == 0) item.Remove("mtl"); else item["mtl"] = mtl;
                        changed = true;
                    }
                });
                if (changed) RelativizeUrls(canvas,id);
                return changed;
            };
            var versions = new ProjectVersions(Folder(id));
            versions.Rewrite(rebase);
            rebase(before);
            RelativizeUrls(before,id);
            versions.Capture(before, ProjectVersions.BeforeCopy);
            // Atomic-save recovery also needs the copies after the original files are recycled.
            string backup = Path.Combine(Folder(id),CanvasName + ".bak");
            if (File.Exists(backup)) Data.WriteCompressed(backup,Data.Encode(before),false);
        }
    }

    static void MapUrls(Map asset, Func<string, string> mapper)
    {
        foreach (string key in new[] { "url", "mtl" }) {
            string value = Data.Text(asset, key);
            if (value.Length != 0) asset[key] = mapper(value);
        }
        if (Data.Get(asset, "photo") is Map) MapUrls(Data.Object(asset["photo"]), mapper);
    }

    static void VisitAssets(Map project, Action<Map> action)
    {
        foreach (var item in Data.Items(Data.Get(project, "assets"))) action(Data.Object(item));
    }

    internal Map Load()
    {
        lock (sync) {
            Map index = Data.ReadBackup(indexPath, true, repair: true);
            if (index == null) return null;
            Map registered = Data.Object(Data.Get(index, "folders"));
            var projects = new List<Map>();
            foreach (var id in Data.Items(Data.Get(index,"projects")).OfType<string>().Where(Data.Id).Distinct(StringComparer.OrdinalIgnoreCase)) {
                string name = Data.Text(registered, id);
                if (name.Length == 0 || name != Path.GetFileName(name) || name == "." || name == "..") continue;
                string folder = Data.Inside(Root, name);
                var item = Data.ReadBackup(Path.Combine(folder, CanvasName), true, repair: true);
                if (item == null) continue;
                if (Data.Text(item, "id") != id) throw new InvalidDataException("工程的目录编号与画布编号不一致。");
                folders[id] = folder;
                ExpandUrls(item, id);
                projects.Add(item);
                lastSaved[id] = Data.Encode(item);
            }
            var result = new Map(index);
            result.Remove("folders");
            result["version"] = 2;
            result["projects"] = projects.ToArray();
            if (!projects.Any(item => Data.Text(item,"id") == Data.Text(result,"active"))) result["active"] = projects.Count == 0 ? null : Data.Text(projects[0], "id");
            return result;
        }
    }

    static void ExpandUrls(Map project, string id)
    {
        VisitAssets(project, asset => MapUrls(asset, url => url.StartsWith("files/", StringComparison.Ordinal) ? Prefix(id) + url : url));
    }

    static void RelativizeUrls(Map project, string id)
    {
        string prefix = Prefix(id);
        VisitAssets(project, asset => MapUrls(asset, url => url.StartsWith(prefix, StringComparison.Ordinal) ? url.Substring(prefix.Length) : url));
    }

    static string ValidateProject(Map project)
    {
        string id = Data.Text(project,"id");
        if (!Data.Id(id) || Data.Text(project,"name").Trim().Length == 0 || !(Data.Get(project,"assets") is IList) || !(Data.Get(project,"cards") is IList))
            throw new InvalidDataException("工程的画布数据无效。");
        return id;
    }

    internal Map Connect(string source)
    {
        lock (sync) {
            source = Path.GetFullPath(source).TrimEnd(Path.DirectorySeparatorChar);
            var project = Data.ReadBackup(Path.Combine(source, CanvasName), true) ?? Data.ReadBackup(Path.Combine(source, "画布.json"), false);
            if (project == null) throw new InvalidDataException("请选择含有画布文件的单个作品台工程目录。");
            string id = ValidateProject(project), existing;
            if (folders.TryGetValue(id, out existing)) {
                if (!String.Equals(source, existing, StringComparison.OrdinalIgnoreCase)) throw new InvalidDataException("同一个工程已连接。可通过导入工程包创建副本。");
                ExpandUrls(project, id);
                return project;
            }
            RelativizeUrls(project, id);
            string parent = Path.GetDirectoryName(source);
            string destination = NamedFolder(project);
            if (String.Equals(parent, Root, StringComparison.OrdinalIgnoreCase) && File.Exists(Path.Combine(source, CanvasName)) &&
                Path.GetFileName(source).EndsWith("--" + id.Substring(0, 8), StringComparison.OrdinalIgnoreCase)) {
                destination = source;
            } else {
                Install(project, destination, temporary => {
                    foreach (var subfolder in new[] { "files", "versions" }) {
                        string original = Path.Combine(source,subfolder);
                        if (Directory.Exists(original)) Data.CopyFolder(original,Path.Combine(temporary,subfolder));
                    }
                });
            }
            folders[id] = destination;
            ExpandUrls(project, id);
            return project;
        }
    }

    void Install(Map project, string destination, Action<string> copyAssets)
    {
        string temporary = Data.Inside(Root, ".import-" + Data.NextId());
        try {
            Directory.CreateDirectory(temporary);
            copyAssets(temporary);
            Data.WriteCompressed(Path.Combine(temporary, CanvasName), Data.Encode(project));
            Directory.Move(temporary, destination);
        } finally { if (Directory.Exists(temporary)) Directory.Delete(temporary,true); }
    }

    internal void Save(Map state)
    {
        lock (sync) {
            var ids = new List<string>();
            foreach (var item in Data.Items(Data.Get(state,"projects"))) {
                Map project = Data.Object(item);
                string id = Data.Text(project,"id");
                if (!Data.Id(id)) throw new InvalidDataException("工作区编号无效。");
                if (!folders.ContainsKey(id)) folders[id] = NamedFolder(project);
                ids.Add(id);
                string raw = Data.Encode(project), previous;
                if (lastSaved.TryGetValue(id, out previous) && previous == raw) continue;
                RelativizeUrls(project, id);
                string folder = Folder(id);
                Data.WriteCompressed(Path.Combine(folder, CanvasName), Data.Encode(project));
                lastSaved[id] = raw;
                try { new ProjectVersions(folder).Auto(project); }
                catch (InvalidDataException error) { System.Diagnostics.Debug.WriteLine(error); }
                catch (IOException error) { System.Diagnostics.Debug.WriteLine(error); }
                catch (UnauthorizedAccessException error) { System.Diagnostics.Debug.WriteLine(error); }
            }
            var index = new Map(state) { ["version"] = 2, ["projects"] = ids.ToArray(),
                ["folders"] = ids.ToDictionary(id => id, id => Path.GetFileName(Folder(id))) };
            string json = Data.Encode(index), cached;
            if (!lastSaved.TryGetValue("index", out cached) || cached != json) {
                Data.WriteCompressed(indexPath, json);
                lastSaved["index"] = json;
            }
        }
    }

    internal void Pack(string project, string file)
    {
        lock (sync) {
            string folder = Folder(project);
            string temporary = file + "." + Data.NextId() + ".tmp";
            var buckets = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            var current = Data.ReadBackup(Path.Combine(folder,CanvasName),true);
            if (current == null) throw new FileNotFoundException("找不到已保存的工程。");
            VisitAssets(current, asset => MapUrls(asset, url => {
                if (url.StartsWith(LinkedFiles.Prefix,StringComparison.Ordinal) ||
                    (url.StartsWith("/workspaces/",StringComparison.Ordinal) && !url.StartsWith(Prefix(project),StringComparison.Ordinal)))
                    throw new InvalidDataException("请先将外部文件复制到工程，再导出。");
                string value = url.StartsWith(Prefix(project),StringComparison.Ordinal) ? url.Substring(Prefix(project).Length) : url;
                var parts = value.Split('/');
                if (parts.Length>=3 && parts[0]=="files" && Data.Id(parts[1])) buckets.Add(Data.Inside(folder,"files/"+parts[1]));
                return url;
            }));
            string[] files = buckets.Where(Directory.Exists).SelectMany(bucket => Directory.GetFiles(bucket,"*",SearchOption.AllDirectories)).ToArray();
            try {
                using (var zip = ZipFile.Open(temporary, ZipArchiveMode.Create)) {
                    using (var entry = zip.CreateEntry(CanvasName, CompressionLevel.NoCompression).Open())
                    using (var gzip = new GZipStream(entry, CompressionLevel.Optimal))
                    using (var writer = new StreamWriter(gzip, Data.Utf8)) writer.Write(Data.Encode(current));
                    foreach (var source in files) {
                        if (String.Equals(Path.GetFullPath(source), Path.GetFullPath(file), StringComparison.OrdinalIgnoreCase) ||
                            Path.GetFileName(source) == ".blend-source.json" || Path.GetFileName(source).Contains(".tmp.")) continue;
                        string entry = source.Substring(folder.Length + 1).Replace('\\','/');
                        zip.CreateEntryFromFile(source, entry, CompressionLevel.Optimal);
                    }
                }
                Data.Replace(temporary, file);
            } finally { if (File.Exists(temporary)) File.Delete(temporary); }
        }
    }

    internal Map Unpack(string file)
    {
        lock (sync) {
            using (var zip = ZipFile.OpenRead(file)) {
                var canvas = zip.GetEntry(CanvasName);
                if (canvas == null) throw new InvalidDataException("请选择作品台导出的工程 ZIP。");
                Map project;
                using (var input = canvas.Open())
                using (var gzip = new GZipStream(input, CompressionMode.Decompress))
                using (var reader = new StreamReader(gzip, Data.Utf8)) project = Data.Object(Data.Decode(reader.ReadToEnd()));
                string id = ValidateProject(project);
                RelativizeUrls(project, id);
                if (folders.ContainsKey(id)) { id = Data.NextId(); project["id"] = id; project["name"] = Data.Text(project,"name") + "（副本）"; }
                string destination = NamedFolder(project);
                Install(project, destination, temporary => {
                    foreach (var entry in zip.Entries) {
                        if (!entry.FullName.StartsWith("files/", StringComparison.Ordinal) || entry.Name.Length == 0 || entry.Name == ".blend-source.json") continue;
                        var slices = entry.FullName.Split('/');
                        if (slices.Length < 3 || !Data.Id(slices[1])) throw new InvalidDataException("工程包的素材路径无效。");
                        string target = Data.Inside(temporary, Data.PartPath(entry.FullName, false));
                        Directory.CreateDirectory(Path.GetDirectoryName(target));
                        entry.ExtractToFile(target);
                    }
                });
                folders[id] = destination;
                ExpandUrls(project, id);
                return project;
            }
        }
    }
}
