# Compiles C# with the compiler that is in every Windows 10 and 11 (.NET Framework 4.8): nothing to download.
# Used by build.ps1 (the installer) and test.ps1 (its tests).
param(
  [Parameter(Mandatory = $true)][string]$Out,
  [Parameter(Mandatory = $true)][string[]]$Sources,
  [Parameter(Mandatory = $true)][ValidateSet('winexe', 'exe')][string]$Target,
  [string]$Version = '0.0.0',
  [string[]]$More = @()
)
$ErrorActionPreference = 'Stop'
$net = Join-Path $env:windir 'Microsoft.NET\Framework64\v4.0.30319'
$csc = Join-Path $net 'csc.exe'
if (-not (Test-Path $csc)) { throw "No C# compiler at $csc" }

# The framework this is made for decides how paths, screens and touch behave; without it, .NET acts as 4.0 did.
$numbers = ($Version -split '-')[0]
$about = "$Out.about.cs"
@"
using System.Reflection;
[assembly: System.Runtime.Versioning.TargetFramework(".NETFramework,Version=v4.8", FrameworkDisplayName = ".NET Framework 4.8")]
[assembly: AssemblyTitle("Project PM installer for Antigravity")]
[assembly: AssemblyProduct("Project PM")]
[assembly: AssemblyDescription("Project PM installer for Antigravity")]
[assembly: AssemblyCopyright("MIT License")]
[assembly: AssemblyVersion("$numbers.0")]
[assembly: AssemblyFileVersion("$numbers.0")]
[assembly: AssemblyInformationalVersion("$Version")]
"@ | Set-Content -LiteralPath $about -Encoding UTF8

$here = $PSScriptRoot
$refs = 'System.dll', 'System.Core.dll', 'System.Xml.dll', 'System.Xaml.dll', 'System.IO.Compression.dll', 'System.Web.Extensions.dll', 'WPF\WindowsBase.dll', 'WPF\PresentationCore.dll', 'WPF\PresentationFramework.dll', 'WPF\UIAutomationProvider.dll', 'WPF\UIAutomationTypes.dll'
$say = @('/nologo', '/noconfig', '/codepage:65001', '/platform:x64', '/optimize+', '/warn:4', '/warnaserror+', '/debug-', "/target:$Target", "/out:$Out", "/win32manifest:$here\src\setup.manifest")
$say += $refs | ForEach-Object { "/reference:$(Join-Path $net $_)" }
$say += $More
$say += $about
$say += $Sources
& $csc @say
if ($LASTEXITCODE -ne 0) { throw "csc ended with $LASTEXITCODE" }
Remove-Item -LiteralPath $about
