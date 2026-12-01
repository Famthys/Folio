$ErrorActionPreference = 'Stop'
$root = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$stage = Join-Path $root 'release-v114/Folio'
New-Item -ItemType Directory -Force -Path $stage | Out-Null
$framework = Join-Path $env:WINDIR 'Microsoft.NET/Framework64/v4.0.30319'
$nuget = Join-Path $env:USERPROFILE '.nuget/packages/microsoft.web.webview2'
$sdk = (Get-ChildItem -LiteralPath $nuget -Directory | Sort-Object { [Version]$_.Name } -Descending | Select-Object -First 1).FullName
$dotnet = Join-Path $env:ProgramFiles 'dotnet'
$compiler = Get-ChildItem -LiteralPath (Join-Path $dotnet sdk) -Directory | Sort-Object { [Version]$_.Name } -Descending | Select-Object -First 1
$csc = Join-Path $compiler.FullName 'Roslyn/bincore/csc.dll'
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem
$web = Join-Path $root 'web-v114.zip'
$app = Join-Path $root 'app'
$raw = [IO.File]::Open($web,[IO.FileMode]::Create)
$zip = [IO.Compression.ZipArchive]::new($raw, [IO.Compression.ZipArchiveMode]::Create, $false)
try {
  Get-ChildItem -LiteralPath $app -File -Recurse | Where-Object {
    $_.Extension -ne '.cjs' -and $_.Name -notin @('app.png','lunar-reference.jpg','lunar-rover.glb') -and $_.FullName -notmatch '(GLTFExporter|draco_encoder)\.js$|[\\/]draco[\\/]draco_' -and $_.FullName -ne (Join-Path $app 'package.json')
  } | ForEach-Object {
    $entry = [IO.Path]::GetRelativePath($app,$_.FullName).Replace('\','/')
    [IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip,$_.FullName,$entry,[IO.Compression.CompressionLevel]::Optimal) | Out-Null
  }
  [IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip,(Join-Path $PSScriptRoot 'bridge.js'),'bridge.js',[IO.Compression.CompressionLevel]::Optimal) | Out-Null
} finally { $zip.Dispose() }
$exe = Join-Path $stage 'Folio.exe'
$png = [IO.File]::ReadAllBytes((Join-Path $app 'assets/folio.png'))
$icon = Join-Path $root 'folio-v114.ico'
$writer = [IO.BinaryWriter]::new([IO.File]::Create($icon))
try {
  $writer.Write([byte[]](0,0,1,0,1,0,$png[19],$png[23],0,0,1,0,32,0))
  $writer.Write([int]$png.Length)
  $writer.Write([int]22)
  $writer.Write($png)
} finally { $writer.Dispose() }
$refs = @('mscorlib','System','System.Core','System.Drawing','System.Windows.Forms','System.Web.Extensions','System.IO.Compression','System.IO.Compression.FileSystem') | ForEach-Object { '/r:'+(Join-Path $framework ($_+'.dll')) }
$refs += @('WindowsBase','PresentationCore') | ForEach-Object { '/r:'+(Join-Path $framework ('WPF/'+$_+'.dll')) }
$refs += @('Core','WinForms') | ForEach-Object { '/r:'+(Join-Path $sdk ('lib/net462/Microsoft.Web.WebView2.'+$_+'.dll')) }
$files = @(Get-ChildItem -LiteralPath $PSScriptRoot -Filter '*.cs' -File | Select-Object -ExpandProperty FullName)
& (Join-Path $dotnet 'dotnet.exe') exec $csc /nologo /optimize+ /target:winexe /platform:x64 /nostdlib+ /codepage:65001 ('/out:'+$exe) ('/resource:'+$web+',Studio.Web') ('/win32manifest:'+(Join-Path $PSScriptRoot 'app.manifest')) ('/win32icon:'+$icon) @refs @files
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'host.config') -Destination ($exe+'.config') -Force
Copy-Item -LiteralPath (Join-Path $sdk 'lib/net462/Microsoft.Web.WebView2.Core.dll'),(Join-Path $sdk 'lib/net462/Microsoft.Web.WebView2.WinForms.dll'),(Join-Path $sdk 'runtimes/win-x64/native/WebView2Loader.dll') -Destination $stage -Force
Copy-Item -LiteralPath (Join-Path $sdk 'LICENSE.txt') -Destination (Join-Path $stage 'WebView2-LICENSE.txt') -Force
Copy-Item -LiteralPath (Join-Path $root '使用说明.txt') -Destination $stage -Force
Get-ChildItem -LiteralPath $stage -File | Select-Object Name,Length
