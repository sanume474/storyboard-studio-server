param(
  [string]$Message = ""
)

$ErrorActionPreference = 'Stop'
$env:Path = "C:\Program Files\Git\cmd;C:\Program Files\GitHub CLI;$env:Path"

$ServerRoot = Split-Path $PSScriptRoot -Parent
Set-Location $ServerRoot

$pkg = Get-Content (Join-Path $ServerRoot 'package.json') -Raw | ConvertFrom-Json
$ver = $pkg.version
$tag = "v$ver"
if (-not $Message) { $Message = "Release $tag" }

Write-Host "=== 1. Type-checking Storyboard Studio Server ($tag) ==="
& .\node_modules\.bin\tsc.cmd --noEmit
if ($LASTEXITCODE -ne 0) { throw "TypeScript check failed" }

Write-Host "=== 2. Packaging Windows & Cloudflare Release Zips ==="
$stage = Join-Path $env:TEMP "sbs_stage_server_$ver"
$zipOut = Join-Path $env:TEMP "StoryboardStudioServer-win-x64.zip"
$cfStage = Join-Path $env:TEMP "sbs_stage_cf_$ver"
$cfZipOut = Join-Path $env:TEMP "StoryboardStudioServer-cloudflare.zip"
foreach ($p in $stage,$cfStage) { if (Test-Path $p) { Remove-Item $p -Recurse -Force } }
foreach ($z in $zipOut,$cfZipOut) { if (Test-Path $z) { Remove-Item $z -Force } }
New-Item -ItemType Directory -Path $stage -Force | Out-Null
New-Item -ItemType Directory -Path $cfStage -Force | Out-Null

foreach ($item in 'electron','standalone','src','node_modules') {
  $src = Join-Path $ServerRoot $item
  if (Test-Path $src) {
    robocopy $src (Join-Path $stage $item) /E /MT:8 /NFL /NDL /NJH /NJS | Out-Null
    if ($LASTEXITCODE -gt 7) { throw "robocopy failed for $item ($LASTEXITCODE)" }
  }
}
foreach ($file in 'package.json','tsconfig.json','wrangler.toml','README.md') {
  $src = Join-Path $ServerRoot $file
  if (Test-Path $src) {
    Copy-Item -Path $src -Destination (Join-Path $stage $file) -Force
  }
}

# Lightweight Cloudflare Workers source bundle (no Electron / local node_modules)
Copy-Item -Path (Join-Path $ServerRoot 'src') -Destination (Join-Path $cfStage 'src') -Recurse -Force
New-Item -ItemType Directory -Path (Join-Path $cfStage 'scripts') -Force | Out-Null
Copy-Item -Path (Join-Path $ServerRoot 'scripts\deploy-cloudflare.ps1') -Destination (Join-Path $cfStage 'scripts\deploy-cloudflare.ps1') -Force
foreach ($file in 'package.json','tsconfig.json','wrangler.toml','README.md') {
  $src = Join-Path $ServerRoot $file
  if (Test-Path $src) {
    Copy-Item -Path $src -Destination (Join-Path $cfStage $file) -Force
  }
}

Add-Type -AssemblyName System.IO.Compression.FileSystem
[System.IO.Compression.ZipFile]::CreateFromDirectory($stage, $zipOut, [System.IO.Compression.CompressionLevel]::Optimal, $false)
[System.IO.Compression.ZipFile]::CreateFromDirectory($cfStage, $cfZipOut, [System.IO.Compression.CompressionLevel]::Optimal, $false)

Write-Host "=== 3. Git commit & push ($tag) ==="
git add -A
if ($LASTEXITCODE -ne 0) { throw "git add failed" }
$status = git status --porcelain
if ($status) {
  git commit -m $Message
  if ($LASTEXITCODE -ne 0) { throw "git commit failed" }
}
git push -u origin main
if ($LASTEXITCODE -ne 0) { throw "git push failed" }

Write-Host "=== 4. Publishing GitHub Pre-release ($tag) ==="
$exists = $false
try { gh release view $tag *> $null; if ($LASTEXITCODE -eq 0) { $exists = $true } } catch {}
if ($exists) {
  gh release upload $tag $zipOut $cfZipOut --clobber
} else {
  gh release create $tag $zipOut $cfZipOut --prerelease --title "Storyboard Studio Server $tag" --notes "Pre-release $tag (Windows Local Server + Cloudflare Workers Package)"
}

Remove-Item $stage,$zipOut,$cfStage,$cfZipOut -Recurse -Force -ErrorAction SilentlyContinue
Write-Host "Done: https://github.com/sanume474/storyboard-studio-server/releases/tag/$tag"
