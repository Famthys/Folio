# Folio

Folio 是 Windows x64 桌面创作工作台。可在画布中整理文件和笔记、连接卡片、制作思维导图，并预览图片、音视频、PDF、PPTX 和 3D 模型。

[使用说明](使用说明.txt)

## 构建

需要 Windows x64、PowerShell 7、.NET SDK、.NET Framework 4.8 及 Microsoft Edge WebView2 Runtime。构建脚本从本机 NuGet 缓存读取 `Microsoft.Web.WebView2`。首次构建可在临时项目中下载该包。

```powershell
$dependencyProject = Join-Path $env:TEMP ("folio-deps-" + [guid]::NewGuid().ToString("n"))
dotnet new classlib --output $dependencyProject --no-restore
dotnet add $dependencyProject package Microsoft.Web.WebView2 --version 1.0.4314.35
pwsh -File .\native\build.ps1
```

构建产物位于 `release-v122/Folio/`。运行目录中的 `Folio.exe` 即可打开应用。发布版本可在 [GitHub Releases](https://github.com/Famthys/Folio/releases) 下载，也可从 Folio 菜单检查更新。
