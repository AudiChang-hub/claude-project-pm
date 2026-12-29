# Builds the installer's tests and runs them, in a new folder every time. The exit code is the result.
# -Render <folder> draws every screen of the window to PNG files there instead.
# -Zip <file> also reads the real plugin's zip, and builds the installer with it.
# Everything is tried in made-up user folders under the temp folder, never in the real one.
param([string]$Only = '', [string]$Render = '', [string]$Zip = '')
$ErrorActionPreference = 'Stop'
$out = Join-Path ([IO.Path]::GetTempPath()) ('pm-setup-build-' + [Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $out | Out-Null
$code = 1
try {
  $exe = Join-Path $out 'setup-tests.exe'
  $sources = @(Get-ChildItem -LiteralPath "$PSScriptRoot\src", "$PSScriptRoot\tests" -Filter *.cs | Where-Object { $_.Name -ne 'Program.cs' -or $_.Directory.Name -eq 'tests' } | ForEach-Object { $_.FullName })
  & "$PSScriptRoot\compile.ps1" -Out $exe -Sources $sources -Target exe -More '/define:TESTS', "/resource:$PSScriptRoot\src\Look.xaml,Look.xaml"
  if ($Render) { & $exe --render $Render } elseif ($Only) { & $exe $Only } else { & $exe }
  $code = $LASTEXITCODE

  # The installer itself, as it is released: built, and its parts looked at without starting it.
  if ($code -eq 0 -and -not $Render -and -not $Only) {
    $code = 1
    if (-not $Zip) { $Zip = Join-Path $out 'stand-in.zip'; & $exe --make-zip $Zip; if ($LASTEXITCODE -ne 0) { throw 'no stand-in zip' } }
    & $exe --check-zip $Zip
    if ($LASTEXITCODE -ne 0) { throw "the installer would refuse $Zip" }
    $release = Join-Path $out 'release'
    & "$PSScriptRoot\build.ps1" -Zip $Zip -Out $release
    & "$PSScriptRoot\check.ps1" -Exe (Join-Path $release 'project-pm-antigravity-setup.exe') -Zip $Zip
    $code = 0
  }
}
finally { Remove-Item -LiteralPath $out -Recurse -Force -ErrorAction SilentlyContinue }
exit $code
