# Has the mod draw its made-up project (draw.mjs), then renders docs/demo/overview.html, hero.html and board.html into the
# README and how-it-works images with headless Edge (or Chrome), one at a time, and finishes them (finish.py).
# Usage, from the repository root:  pwsh docs/demo/capture.ps1 [-Version 1.12.0] [image names…]
#   no names: every image; -Version: the release the pictures are for, where plugin.json does not have it yet.
[CmdletBinding(PositionalBinding = $false)]
param([string]$Version, [Parameter(ValueFromRemainingArguments)][string[]]$Only)
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path "$PSScriptRoot/../..").Path
# PROJECT_PM_BROWSER first, as the core's browser tests take it.
$browser = @(
  $env:PROJECT_PM_BROWSER,
  "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe",
  "$env:ProgramFiles\Google\Chrome\Application\chrome.exe"
) | Where-Object { $_ -and (Test-Path $_) } | Select-Object -First 1
if (-not $browser) { throw 'Needs Microsoft Edge or Google Chrome.' }
$userData = Join-Path ([IO.Path]::GetTempPath()) 'project-pm-capture'
node "$PSScriptRoot/draw.mjs" $Version
if ($LASTEXITCODE) { throw 'draw.mjs did not finish (it needs core''s dev dependencies: npm ci in core/).' }
$demo = 'file:///' + ($root -replace '\\', '/') + '/docs/demo'

# Size: the window, larger than the page. Scale: pixels to a CSS px; finish.py brings each to its width.
$shots = @(
  @{ Name = 'overview'; Page = 'overview.html'; Size = '1200,3400'; Scale = 2; Themes = @('') },
  @{ Name = 'hero'; Page = 'hero.html'; Size = '1084,787'; Scale = 2; Themes = @('light', 'dark') },
  @{ Name = 'board'; Page = 'board.html'; Size = '1170,1200'; Scale = 2; Themes = @('light', 'dark') },
  @{ Name = 'how-states'; Page = 'board.html'; Query = '&view=states&theme=light'; Size = '380,1200'; Scale = 3; Themes = @('') }
) | ForEach-Object {
  foreach ($theme in $_.Themes) {
    foreach ($lang in 'en', 'zh-TW') {
      $name = $_.Name + ($theme ? "-$theme" : '') + ($lang -eq 'en' ? '' : "-$lang") + '.png'
      @{ Name = $name; Url = "$($_.Page)?lang=$lang$($_.Query)" + ($theme ? "&theme=$theme" : ''); Size = $_.Size; Scale = $_.Scale }
    }
  }
}
$made = @()
foreach ($shot in $shots) {
  if ($Only -and $shot.Name -notin $Only) { continue }
  $out = Join-Path $root "docs/images/$($shot.Name)"
  # Transparent outside the rounded corners, so GitHub's light or dark page shows through.
  $argv = @('--headless=new', '--disable-gpu', '--hide-scrollbars', "--user-data-dir=$userData", "--force-device-scale-factor=$($shot.Scale)",
    "--window-size=$($shot.Size)", '--virtual-time-budget=10000', '--default-background-color=00000000', "--screenshot=$out", "$demo/$($shot.Url)")
  Start-Process -FilePath $browser -ArgumentList $argv -Wait -NoNewWindow
  $made += $out
}
if ($made) { python -X utf8 "$PSScriptRoot/finish.py" @made }
