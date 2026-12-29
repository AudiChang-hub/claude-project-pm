# Builds project-pm-antigravity-setup.exe with the plugin's zip inside it. Its version is the one in the zip's files.json.
#   npm run antigravity        (in core/, makes the zip)
#   installer\windows\build.ps1 -Zip core\dist\antigravity\project-pm-antigravity.zip -Out <folder>
param([Parameter(Mandatory = $true)][string]$Zip, [Parameter(Mandatory = $true)][string]$Out)
$ErrorActionPreference = 'Stop'
$Zip = (Resolve-Path -LiteralPath $Zip).ProviderPath
New-Item -ItemType Directory -Force -Path $Out | Out-Null
$Out = (Resolve-Path -LiteralPath $Out).ProviderPath

Add-Type -AssemblyName System.IO.Compression, System.IO.Compression.FileSystem
$archive = [IO.Compression.ZipFile]::OpenRead($Zip)
try {
  $entry = $archive.GetEntry('files.json')
  if (-not $entry) { throw "$Zip has no files.json" }
  $reader = New-Object IO.StreamReader($entry.Open(), [Text.Encoding]::UTF8)
  try { $version = ($reader.ReadToEnd() | ConvertFrom-Json).version } finally { $reader.Dispose() }
}
finally { $archive.Dispose() }
if ($version -notmatch '^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$') { throw "files.json has the version '$version'" }

$exe = Join-Path $Out 'project-pm-antigravity-setup.exe'
$src = Join-Path $PSScriptRoot 'src'
$sources = @(Get-ChildItem -LiteralPath $src -Filter *.cs | ForEach-Object { $_.FullName })
& "$PSScriptRoot\compile.ps1" -Out $exe -Sources $sources -Target winexe -Version $version -More "/win32icon:$src\setup.ico", "/resource:$src\Look.xaml,Look.xaml", "/resource:$Zip,plugin.zip"
Write-Output "$exe  $version  $([Math]::Round((Get-Item -LiteralPath $exe).Length / 1KB)) KiB"
