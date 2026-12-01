using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using Map = System.Collections.Generic.Dictionary<string, object>;

internal sealed class LinkedFiles
{
    internal const string Prefix = "/linked/";
    readonly string registry;
    readonly object gate = new object();
    Map entries;

    internal LinkedFiles(string projects) { registry = Path.Combine(projects, ".linked-files.json.gz"); }

    internal static bool IsUnder(string path, string directory)
    {
        return Path.GetFullPath(path).StartsWith(Path.GetFullPath(directory).TrimEnd('\\') + "\\", StringComparison.OrdinalIgnoreCase);
    }

    internal static string Url(string project, string token, string relative)
    {
        return Prefix + project + "/" + token + "/" + String.Join("/", relative.Split('\\').Select(Uri.EscapeDataString));
    }

    internal void Add(Map additions)
    {
        if (additions.Count == 0) return;
        lock (gate) {
            Load();
            var next = new Map(entries);
            foreach (var entry in additions) next.Add(entry.Key, entry.Value);
            Data.WriteCompressed(registry, Data.Encode(next));
            entries = next;
        }
    }

    void Load() { if (entries == null) entries = Data.ReadBackup(registry, true) ?? new Map(); }

    internal string Resolve(string url, string project = null, bool primaryOnly = false)
    {
        var parts = url.Split('/');
        if (parts.Length < 5 || parts[0] != "" || parts[1] != "linked" || !Data.Id(parts[2]) || !Data.Id(parts[3]) || (project != null && parts[2] != project)) return null;
        string relative = Data.PartPath(String.Join("/", parts.Skip(4)), true);
        lock (gate) {
            Load();
            var entry = Data.Object(Data.Get(entries, parts[3]));
            if (Data.Text(entry, "project") != parts[2]) return null;
            string source = Data.Text(entry, "source");
            if (String.Equals(relative, Path.GetFileName(source), StringComparison.OrdinalIgnoreCase)) return source;
            if (primaryOnly || !Data.Items(Data.Get(entry,"files")).OfType<string>().Contains(relative, StringComparer.OrdinalIgnoreCase)) return null;
            return Data.Inside(Path.GetDirectoryName(source), relative);
        }
    }

    internal string[] Dependencies(string url, string project)
    {
        string source = Resolve(url,project,true);
        if (source == null) return new string[0];
        lock (gate) {
            var entry = Data.Object(Data.Get(entries,url.Split('/')[3]));
            return Data.Items(Data.Get(entry,"files")).OfType<string>()
                .Select(file => Data.Inside(Path.GetDirectoryName(source),file)).ToArray();
        }
    }
}
