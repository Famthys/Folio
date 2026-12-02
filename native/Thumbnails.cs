using System;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text.RegularExpressions;
using System.Windows.Media;
using System.Windows.Media.Imaging;

internal sealed class Thumbnails
{
    const int MaxEdge = 512;
    const string UrlRoot = "/thumbnails/";
    readonly object gate = new object();
    readonly ProjectStore store;
    readonly string directory;

    internal Thumbnails(ProjectStore store, string runtime)
    {
        this.store = store;
        directory = Path.Combine(runtime, "Thumbnails-v1");
    }

    internal string LocalPath(string url)
    {
        if (!Regex.IsMatch(url, @"^/thumbnails/[0-9A-F]{40}\.png$")) return null;
        return Path.Combine(directory, url.Substring(UrlRoot.Length));
    }

    internal static double? ImageAspect(string path)
    {
        try {
            using (var stream = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete)) {
                var frame = BitmapDecoder.Create(stream, BitmapCreateOptions.DelayCreation, BitmapCacheOption.None).Frames[0];
                if (frame.PixelWidth <= 0 || frame.PixelHeight <= 0) return null;
                int orientation = Orientation(frame);
                return orientation >= 5 && orientation <= 8
                    ? (double)frame.PixelHeight / frame.PixelWidth
                    : (double)frame.PixelWidth / frame.PixelHeight;
            }
        } catch (Exception error) when (error is NotSupportedException || error is FileFormatException ||
            error is IOException || error is UnauthorizedAccessException || error is ArgumentException ||
            error is System.Runtime.InteropServices.COMException) { return null; }
    }

    internal string Get(string url)
    {
        if (!url.StartsWith("/workspaces/", StringComparison.Ordinal) && !url.StartsWith(LinkedFiles.Prefix,StringComparison.Ordinal)) return null;
        string source = store.LocalAsset(url);
        if (source == null || !File.Exists(source) || Path.GetExtension(source).Equals(".svg", StringComparison.OrdinalIgnoreCase)) return null;
        var info = new FileInfo(source);
        string key = String.Join("\n", source, info.Length.ToString(CultureInfo.InvariantCulture), info.LastWriteTimeUtc.Ticks.ToString(CultureInfo.InvariantCulture));
        string name;
        using (var hash = SHA256.Create()) name = BitConverter.ToString(hash.ComputeHash(Data.Utf8.GetBytes(key)), 0, 20).Replace("-", "") + ".png";
        string target = Path.Combine(directory, name);
        lock (gate) {
            if (File.Exists(target)) return UrlRoot + name;
            string temporary = target + ".tmp";
            try {
                using (var stream = File.OpenRead(source)) {
                    var frame = BitmapDecoder.Create(stream, BitmapCreateOptions.DelayCreation, BitmapCacheOption.None).Frames[0];
                    if (Math.Max(frame.PixelWidth, frame.PixelHeight) <= MaxEdge) return null;
                    int orientation = Orientation(frame);
                    stream.Position = 0;
                    var scaled = new BitmapImage();
                    scaled.BeginInit();
                    scaled.CacheOption = BitmapCacheOption.OnLoad;
                    scaled.StreamSource = stream;
                    if (frame.PixelWidth >= frame.PixelHeight) scaled.DecodePixelWidth = MaxEdge;
                    else scaled.DecodePixelHeight = MaxEdge;
                    scaled.EndInit();
                    var image = BitmapFrame.Create(Orient(scaled, orientation));
                    var encoder = new PngBitmapEncoder();
                    encoder.Frames.Add(image);
                    Directory.CreateDirectory(directory);
                    using (var output = File.Create(temporary)) encoder.Save(output);
                }
                File.Move(temporary, target);
                return UrlRoot + name;
            } catch (NotSupportedException) { return null; }
            catch (FileFormatException) { return null; }
            finally { if (File.Exists(temporary)) File.Delete(temporary); }
        }
    }

    static int Orientation(BitmapFrame frame)
    {
        var metadata = frame.Metadata as BitmapMetadata;
        if (metadata == null) return 1;
        foreach (string query in new[] { "/app1/ifd/{ushort=274}", "/ifd/{ushort=274}" }) {
            object value;
            try { value = metadata.GetQuery(query); } catch (NotSupportedException) { continue; }
            if (value is ushort) return (ushort)value;
        }
        return 1;
    }

    static BitmapSource Orient(BitmapSource bitmap, int orientation)
    {
        var transform = new TransformGroup();
        if (new[] { 2, 5, 7 }.Contains(orientation)) transform.Children.Add(new ScaleTransform(-1, 1));
        if (orientation == 4) transform.Children.Add(new ScaleTransform(1, -1));
        if (orientation == 3) transform.Children.Add(new RotateTransform(180));
        if (orientation == 5 || orientation == 8) transform.Children.Add(new RotateTransform(270));
        if (orientation == 6 || orientation == 7) transform.Children.Add(new RotateTransform(90));
        return transform.Children.Count == 0 ? bitmap : new TransformedBitmap(bitmap, transform);
    }
}
