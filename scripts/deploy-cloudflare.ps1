$ErrorActionPreference = 'Stop'
$ServerRoot = Split-Path $PSScriptRoot -Parent
Set-Location $ServerRoot

Write-Host '=== Storyboard Studio Server — Cloudflare Workers Deploy ==='
if (-not (Test-Path 'node_modules')) {
  Write-Host 'Installing dependencies...'
  & npm.cmd install
  if ($LASTEXITCODE -ne 0) { throw 'npm install failed' }
}

Write-Host 'Checking Cloudflare login...'
& .\node_modules\.bin\wrangler.cmd whoami *> $null
if ($LASTEXITCODE -ne 0) {
  & .\node_modules\.bin\wrangler.cmd login
  if ($LASTEXITCODE -ne 0) { throw 'wrangler login failed' }
}

Write-Host 'Deploying to Cloudflare Workers...'
& .\node_modules\.bin\wrangler.cmd deploy
if ($LASTEXITCODE -ne 0) { throw 'wrangler deploy failed' }
