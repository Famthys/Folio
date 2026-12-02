using System;
using System.Collections.Generic;
using System.IO;
using System.Net;
using Map = System.Collections.Generic.Dictionary<string, object>;

internal static class ReleaseUpdates
{
    const string Repository = "Famthys/Folio";
    const string Releases = "https://github.com/" + Repository + "/releases";
    const string LatestApi = "https://api.github.com/repos/" + Repository + "/releases/latest";

    internal static Map Check()
    {
        Version installed = Normalize(typeof(ReleaseUpdates).Assembly.GetName().Version);
        var result = new Map { ["current"] = installed.ToString(3), ["url"] = Releases, ["status"] = "unavailable" };
        var request = (HttpWebRequest)WebRequest.Create(LatestApi);
        request.Accept = "application/vnd.github+json";
        request.UserAgent = "Folio/" + installed.ToString(3);
        request.Timeout = 7500;
        request.ReadWriteTimeout = 7500;
        request.AllowAutoRedirect = false;
        try {
            using (var response = (HttpWebResponse)request.GetResponse())
            using (var reader = new StreamReader(response.GetResponseStream(), Data.Utf8)) {
                Map release = Data.Object(Data.Decode(reader.ReadToEnd()));
                string tag = Data.Text(release, "tag_name");
                Version version;
                if (!Version.TryParse(tag.TrimStart('v', 'V'), out version)) return result;
                Version published = Normalize(version);
                result["latest"] = published.ToString(3);
                result["url"] = Releases + "/tag/" + Uri.EscapeDataString(tag);
                result["status"] = published > installed ? "available" : published < installed ? "local-newer" : "current";
            }
        } catch (WebException error) {
            using (var response = error.Response as HttpWebResponse) {
                if (response?.StatusCode == HttpStatusCode.NotFound) result["status"] = "unpublished";
                else if (error.Status == WebExceptionStatus.Timeout) result["status"] = "timeout";
            }
        } catch (IOException) { }
        return result;
    }

    static Version Normalize(Version version)
    {
        return new Version(version.Major, version.Minor, Math.Max(0, version.Build));
    }
}
