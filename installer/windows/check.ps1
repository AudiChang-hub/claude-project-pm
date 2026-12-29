# Looks at a built installer without starting it: a window program (no console), its version, and the very zip inside.
param([Parameter(Mandatory = $true)][string]$Exe, [Parameter(Mandatory = $true)][string]$Zip, [string]$Version = '')
$ErrorActionPreference = 'Stop'
$bytes = [IO.File]::ReadAllBytes((Resolve-Path -LiteralPath $Exe).ProviderPath)
$pe = [BitConverter]::ToInt32($bytes, 0x3c)
$subsystem = [BitConverter]::ToUInt16($bytes, $pe + 24 + 68)
if ($subsystem -ne 2) { throw "not a window program: subsystem $subsystem" }
$sha = [Security.Cryptography.SHA256]::Create()
$from = [Reflection.Assembly]::Load($bytes).GetManifestResourceStream('plugin.zip')
$inside = [BitConverter]::ToString($sha.ComputeHash($from))
$given = [BitConverter]::ToString($sha.ComputeHash([IO.File]::ReadAllBytes((Resolve-Path -LiteralPath $Zip).ProviderPath)))
if ($inside -ne $given) { throw 'another zip is inside the installer' }
$said = (Get-Item -LiteralPath $Exe).VersionInfo.ProductVersion
if ($Version -and $said -ne $Version) { throw "the installer has the version $said, not $Version" }
Write-Output "good: $said"
