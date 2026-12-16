$ErrorActionPreference = 'Stop'

$projectRoot = Split-Path -Parent $PSScriptRoot
Set-Location $projectRoot

$nodeCommand = Get-Command node -ErrorAction Stop
$nodeVersion = (& $nodeCommand.Source --version).Trim()
if ($LASTEXITCODE -ne 0 -or $nodeVersion -notmatch '^v(\d+)\.') {
  throw "Unable to determine Node.js version. Install Node.js 20, 22, or 24."
}
$nodeMajor = [int]$Matches[1]
if ($nodeMajor -notin @(20, 22, 24)) {
  throw "Node.js $nodeVersion is not in the tested versions. Install Node.js 20, 22, or 24."
}

$dataRoot = Join-Path $env:LOCALAPPDATA 'RedNoteMediaHub'
$defaults = [ordered]@{
  DOWNLOAD_DIR = Join-Path $dataRoot 'downloads'
  APP_CONFIG_PATH = Join-Path $dataRoot 'config\app-config.json'
  APP_STATE_PATH = Join-Path $dataRoot 'config\app-state.json'
  JOB_STORE_PATH = Join-Path $dataRoot 'config\jobs.json'
  MEDIA_LIBRARY_STORE_PATH = Join-Path $dataRoot 'config\media-library.json'
  MEDIA_THUMBNAIL_DIR = Join-Path $dataRoot 'config\thumbnails'
  BACKUP_DIR = Join-Path $dataRoot 'config\backups'
  HOST = '127.0.0.1'
  PORT = '3000'
}

foreach ($entry in $defaults.GetEnumerator()) {
  $value = [Environment]::GetEnvironmentVariable($entry.Key, 'User')
  if ([string]::IsNullOrWhiteSpace($value)) {
    $value = [string]$entry.Value
    [Environment]::SetEnvironmentVariable($entry.Key, $value, 'User')
  }
  [Environment]::SetEnvironmentVariable($entry.Key, $value, 'Process')
}

$directories = @(
  $env:DOWNLOAD_DIR
  (Split-Path -Parent $env:APP_CONFIG_PATH)
  $env:MEDIA_THUMBNAIL_DIR
  $env:BACKUP_DIR
)
foreach ($directory in $directories) {
  New-Item -ItemType Directory -Force -Path $directory | Out-Null
}

$adminToken = [Environment]::GetEnvironmentVariable('REDNOTE_ADMIN_TOKEN', 'User')
$createdToken = $false
if ([string]::IsNullOrWhiteSpace($adminToken)) {
  $bytes = New-Object byte[] 32
  $random = [System.Security.Cryptography.RandomNumberGenerator]::Create()
  try {
    $random.GetBytes($bytes)
  }
  finally {
    $random.Dispose()
  }
  $adminToken = [Convert]::ToBase64String($bytes).TrimEnd('=').Replace('+', '-').Replace('/', '_')
  [Environment]::SetEnvironmentVariable('REDNOTE_ADMIN_TOKEN', $adminToken, 'User')
  $createdToken = $true
}
$env:REDNOTE_ADMIN_TOKEN = $adminToken

Write-Host ''
Write-Host "RedNote Downloader — Windows launcher" -ForegroundColor Cyan
Write-Host "Node.js: $nodeVersion"
Write-Host "Data directory: $dataRoot"
if ($createdToken) {
  Write-Host 'A unique admin token was generated and saved to your Windows user environment.' -ForegroundColor Green
}
Write-Host 'Admin token (paste this into the web app when prompted):' -ForegroundColor Yellow
Write-Host $adminToken -ForegroundColor Yellow
Write-Host ''

if (-not (Get-Command ffmpeg -ErrorAction SilentlyContinue)) {
  Write-Warning 'FFmpeg was not found in PATH. Video thumbnails will remain unavailable until FFmpeg for Windows is installed.'
}

Write-Host 'Checking JavaScript syntax...' -ForegroundColor Cyan
npm.cmd run check:syntax
if ($LASTEXITCODE -ne 0) {
  throw 'JavaScript syntax check failed. The server was not started.'
}

Write-Host 'Starting the server at http://127.0.0.1:3000/' -ForegroundColor Green
npm.cmd start
if ($LASTEXITCODE -ne 0) {
  throw "RedNote Downloader exited with code $LASTEXITCODE."
}
