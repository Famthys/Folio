using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Text.RegularExpressions;
using Map = System.Collections.Generic.Dictionary<string, object>;

internal sealed class ProjectVersions
{
    internal const string Automatic = "auto", Manual = "manual", BeforeRestore = "restore", BeforeCopy = "copy";
    const int AutomaticLimit = 20;
    static readonly TimeSpan Interval = TimeSpan.FromMinutes(15);
    static readonly Regex VersionName = new Regex(@"\A([0-9]{19})-(auto|manual|restore|copy)-([0-9]+)-[0-9a-f]{32}\z", RegexOptions.CultureInvariant);
    const string Extension = ".json.gz";
    readonly string directory;

    internal ProjectVersions(string projectFolder) { directory = Path.Combine(projectFolder, "versions"); }

    sealed class Entry
    {
        internal string Id, Path, Reason;
        internal DateTimeOffset Time;
        internal int Cards;
        internal Map Describe() { return new Map { ["id"] = Id, ["time"] = Time.ToUnixTimeMilliseconds(), ["reason"] = Reason, ["cards"] = Cards }; }
    }

    IEnumerable<Entry> Entries()
    {
        if (!Directory.Exists(directory)) yield break;
        foreach (string file in Directory.EnumerateFiles(directory,"*" + Extension).OrderByDescending(path => path,StringComparer.Ordinal)) {
            var name = Path.GetFileName(file);
            if (!name.EndsWith(Extension,StringComparison.Ordinal)) continue;
            string id = name.Substring(0, name.Length - Extension.Length);
            var match = VersionName.Match(id);
            long ticks;
            int cards;
            if (!match.Success || !Int64.TryParse(match.Groups[1].Value,out ticks) || ticks > DateTime.MaxValue.Ticks ||
                !Int32.TryParse(match.Groups[3].Value,out cards)) continue;
            yield return new Entry { Id=id, Path=file, Reason=match.Groups[2].Value, Cards=cards, Time=new DateTimeOffset(ticks,TimeSpan.Zero) };
        }
    }

    internal Map[] List() { return Entries().Select(entry => entry.Describe()).ToArray(); }

    internal Map Read(string version)
    {
        if (!VersionName.IsMatch(version)) throw new InvalidDataException("版本编号无效。");
        return Data.ReadBackup(Path.Combine(directory, version + Extension), true) ?? throw new FileNotFoundException("找不到此版本。");
    }

    static string CanvasContent(Map project)
    {
        var copy = new Map(project);
        copy.Remove("camera");
        copy["assets"] = Data.Items(Data.Get(project, "assets")).Select(item => {
            var asset = Data.Object(item);
            var canvas = Data.Get(asset, "canvas") as Map;
            if (Data.Text(asset, "type") != "workspace" || canvas == null) return item;
            var snapshot = new Map(canvas);
            snapshot.Remove("camera");
            return new Map(asset) { ["canvas"] = snapshot };
        }).ToArray();
        return Data.Encode(copy);
    }

    static int CardCount(Map project)
    {
        var workspaces = new Dictionary<string, Map>();
        foreach (var item in Data.Items(Data.Get(project, "assets"))) {
            var asset = Data.Object(item);
            var canvas = Data.Get(asset, "canvas") as Map;
            if (Data.Text(asset, "type") == "workspace" && canvas != null) workspaces[Data.Text(asset, "id")] = canvas;
        }
        var pending = new Stack<Map>();
        pending.Push(project);
        int count = 0;
        while (pending.Count != 0) {
            foreach (var item in Data.Items(Data.Get(pending.Pop(), "cards"))) {
                count++;
                string id = Data.Text(Data.Object(item), "asset");
                Map child;
                if (!workspaces.TryGetValue(id, out child)) continue;
                workspaces.Remove(id);
                pending.Push(child);
            }
        }
        return count;
    }

    internal void Auto(Map project)
    {
        var latest = Entries().FirstOrDefault();
        if (latest != null) {
            if (DateTimeOffset.UtcNow - latest.Time < Interval) return;
            if (CanvasContent(project) == CanvasContent(Read(latest.Id))) return;
        }
        Capture(project, Automatic);
        foreach (var old in Entries().Where(entry => entry.Reason == Automatic).Skip(AutomaticLimit)) {
            File.Delete(old.Path);
            File.Delete(old.Path + ".bak");
        }
    }

    internal void Capture(Map project, string reason)
    {
        string time = DateTimeOffset.UtcNow.UtcDateTime.Ticks.ToString("D19",CultureInfo.InvariantCulture);
        string count = CardCount(project).ToString(CultureInfo.InvariantCulture);
        string name = time + "-" + reason + "-" + count + "-" + Guid.NewGuid().ToString("N");
        Data.WriteCompressed(Path.Combine(directory,name + Extension),Data.Encode(project));
    }

    internal void Rewrite(Func<Map,bool> rebase)
    {
        foreach (var entry in Entries()) {
            var project = Read(entry.Id);
            if (rebase(project)) Data.WriteCompressed(entry.Path, Data.Encode(project), false);
        }
    }
}
