# Builds the installer's tests and runs them, in a new folder every time. The exit code is the result.
# Everything is tried in made-up user folders under the temp folder, never in the real one.
param([string]$Only = '')
$ErrorActionPreference = 'Stop'
$out = Join-Path ([IO.Path]::GetTempPath()) ('pm-setup-build-' + [Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $out | Out-Null
$code = 1
try {
  $exe = Join-Path $out 'setup-tests.exe'
  $sources = @(Get-ChildItem -LiteralPath "$PSScriptRoot\src", "$PSScriptRoot\tests" -Filter *.cs | Where-Object { $_.Name -ne 'Program.cs' -or $_.Directory.Name -eq 'tests' } | ForEach-Object { $_.FullName })
  & "$PSScriptRoot\compile.ps1" -Out $exe -Sources $sources -Target exe -More '/define:TESTS'
  if ($Only) { & $exe $Only } else { & $exe }
  $code = $LASTEXITCODE
}
finally { Remove-Item -LiteralPath $out -Recurse -Force -ErrorAction SilentlyContinue }
exit $code
