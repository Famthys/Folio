using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using Map = System.Collections.Generic.Dictionary<string, object>;

internal sealed class AssetMigration
{
    readonly ProjectStore store;
    readonly Assets assets;
    readonly Action<string> recycle;

    internal AssetMigration(ProjectStore store, Assets assets, Action<string> recycle = null)
    {
        this.store = store;
        this.assets = assets;
        this.recycle = recycle ?? RecycleBin.Move;
    }

    static IEnumerable<Map> Files(Map project)
    {
        foreach (var item in Data.Items(Data.Get(project,"assets")).Select(Data.Object)) {
            Map asset = item;
            while (asset != null) {
                if (Data.Text(asset,"url").Length != 0) yield return asset;
                asset = Data.Get(asset,"photo") as Map;
            }
        }
    }

    string Source(Map asset, string id)
    {
        string url = Data.Text(asset,"url");
        try {
            if (url.StartsWith(LinkedFiles.Prefix,StringComparison.Ordinal)) return store.Links.Resolve(url,id,true);
            if (url.StartsWith("/workspaces/",StringComparison.Ordinal)) return store.LocalAsset(url);
        } catch (InvalidDataException) { }
        return null;
    }

    IEnumerable<IGrouping<string, Map>> Candidates(Map project)
    {
        string id = Data.Text(project,"id"), folder = store.Folder(id);
        return Files(project).Select(asset => new { asset, path = Source(asset,id) })
            .Where(item => item.path != null && !LinkedFiles.IsUnder(item.path,folder))
            .GroupBy(item => item.path, item => item.asset, StringComparer.OrdinalIgnoreCase);
    }

    internal Map[] List(string id)
    {
        return Candidates(store.ReadProject(id)).Select(group => new Map {
            ["path"] = group.Key, ["name"] = Path.GetFileName(group.Key), ["available"] = File.Exists(group.Key),
            ["urls"] = group.Select(asset => Data.Text(asset,"url")).Distinct().ToArray()
        }).ToArray();
    }

    internal Map Run(Map state, string id, IEnumerable<string> urls, bool removeOriginals)
    {
        var projects = Data.Items(Data.Get(state,"projects")).Select(Data.Object).ToArray();
        var project = projects.FirstOrDefault(item => Data.Text(item,"id") == id);
        if (project == null) throw new InvalidDataException("找不到当前工程。");
        var before = store.ReadProject(id);
        var selected = new HashSet<string>(urls,StringComparer.Ordinal);
        var changes = new Dictionary<string, Map>(StringComparer.Ordinal);
        var issues = new List<string>();
        var originals = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        var shared = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        int migrated = 0, removed = 0;
        if (removeOriginals) {
            try {
                foreach (var canvas in projects) {
                    string owner = Data.Text(canvas,"id");
                    if (owner != id) ProtectPaths(canvas,owner,shared,true);
                    foreach (var version in store.ReadVersions(owner)) ProtectPaths(version,owner,shared,owner != id);
                }
            } catch (Exception error) {
                issues.Add("未能检查其他版本，已保留原件。" + error.Message);
                removeOriginals = false;
            }
        }
        foreach (var files in Candidates(project).Where(group => group.Any(asset => selected.Contains(Data.Text(asset,"url")))).ToArray()) {
            string path = files.Key, name = Path.GetFileName(path);
            try {
                var copy = assets.ImportFile(id,path);
                string url = Data.Text(copy,"url"), mtl = Data.Text(copy,"mtl"), destination = store.LocalAsset(url);
                if (!File.Exists(destination)) throw new IOException("工程中的副本不可用。");
                if (removeOriginals) {
                    string notice = null;
                    if (LinkedFiles.IsUnder(path,store.Root) || shared.Contains(path)) notice = "另一个工程可能使用此文件，已保留原件。";
                    else if (Path.GetExtension(path).Equals(".blend",StringComparison.OrdinalIgnoreCase)) {
                        try {
                            string preview = assets.Preview(url);
                            if (!File.Exists(store.LocalAsset(preview))) notice = "三维预览尚未保存，已保留原件。";
                        } catch { notice = "无法验证三维预览，已保留原件。"; }
                    }
                    if (notice == null) originals.Add(path,destination);
                    else issues.Add(name + "：" + notice);
                }
                foreach (var file in files) {
                    string old = Data.Text(file,"url");
                    changes[old] = new Map { ["old"] = old, ["url"] = url, ["mtl"] = mtl };
                    file["url"] = url;
                    if (mtl.Length == 0) file.Remove("mtl"); else file["mtl"] = mtl;
                }
                migrated++;
            } catch (Exception error) { issues.Add(name + "：" + error.Message); }
        }

        if (migrated != 0) {
            store.Save(state);
            try { store.CaptureBeforeCopy(id, before, changes.Values.ToArray()); }
            catch (Exception error) {
                issues.Add("未能更新工程版本，已保留原件。" + error.Message);
                originals.Clear();
            }
            foreach (var item in originals) {
                try {
                    if (!File.Exists(item.Key) || Assets.Digest(item.Key) != Assets.Digest(item.Value)) throw new IOException("原文件在迁入时发生变化，已保留。");
                    recycle(item.Key);
                    removed++;
                } catch (Exception error) { issues.Add(Path.GetFileName(item.Key) + "：" + error.Message); }
            }
        }
        return new Map { ["changes"] = changes.Values.ToArray(), ["migrated"] = migrated, ["removed"] = removed, ["issues"] = issues.ToArray() };
    }

    void ProtectPaths(Map canvas, string id, HashSet<string> shared, bool includePrimary)
    {
        foreach (var asset in Files(canvas)) {
            string url = Data.Text(asset,"url");
            if (includePrimary) {
                string source = Source(asset,id);
                if (source != null) shared.Add(source);
            }
            if (url.StartsWith(LinkedFiles.Prefix,StringComparison.Ordinal)) shared.UnionWith(store.Links.Dependencies(url,id));
        }
    }

}
