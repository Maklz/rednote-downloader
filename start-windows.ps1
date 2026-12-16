[CmdletBinding()]
param(
    [switch]$SkipTests
)

$ErrorActionPreference = "Stop"

function Stop-WithError([string]$Message) {
    Write-Error $Message
    exit 1
}

$node = Get-Command node -ErrorAction SilentlyContinue
if (-not $node) {
    Stop-WithError "Node.js is not installed or is not available in PATH. Install Node.js 22 LTS, reopen PowerShell, and try again."
}

$nodeVersionText = (& node --version).Trim().TrimStart("v")
try {
    $nodeVersion = [version]$nodeVersionText
} catch {
    Stop-WithError "Could not read the Node.js version: $nodeVersionText"
}

if ($nodeVersion.Major -notin @(20, 22, 24)) {
    Stop-WithError "Use a tested Node.js release: 20, 22, or 24. Detected: v$nodeVersionText"
}

$npm = Get-Command npm.cmd -ErrorAction SilentlyContinue
if (-not $npm) {
    Stop-WithError "npm.cmd was not found. Repair the Node.js installation and reopen PowerShell."
}

Set-Location $PSScriptRoot

$dataRoot = Join-Path $env:USERPROFILE "RedNoteMedia"
$downloads = Join-Path $dataRoot "downloads"
$config = Join-Path $dataRoot "config"

$env:HOST = "127.0.0.1"
$env:PORT = "3000"
$env:DOWNLOAD_DIR = $downloads
$env:APP_CONFIG_PATH = Join-Path $config "app-config.json"
$env:APP_STATE_PATH = Join-Path $config "app-state.json"
$env:JOB_STORE_PATH = Join-Path $config "jobs.json"
$env:MEDIA_LIBRARY_STORE_PATH = Join-Path $config "media-library.json"
$env:MEDIA_THUMBNAIL_DIR = Join-Path $config "thumbnails"
$env:BACKUP_DIR = Join-Path $config "backups"
$env:DOUYIN_INTERNAL_DOWNLOADER_ENABLED = "false"

@($downloads, $config, $env:MEDIA_THUMBNAIL_DIR, $env:BACKUP_DIR) | ForEach-Object {
    New-Item -ItemType Directory -Force -Path $_ | Out-Null
}

if ([string]::IsNullOrWhiteSpace($env:REDNOTE_ADMIN_TOKEN)) {
    $bytes = New-Object byte[] 32
    $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
    try { $rng.GetBytes($bytes) } finally { $rng.Dispose() }
    $env:REDNOTE_ADMIN_TOKEN = [Convert]::ToBase64String($bytes).TrimEnd("=").Replace("+", "-").Replace("/", "_")
    [Array]::Clear($bytes, 0, $bytes.Length)
}

Write-Host ""
Write-Host "RedNote Downloader — Windows local mode" -ForegroundColor Cyan
Write-Host "Node.js: v$nodeVersionText"
Write-Host "Data:    $dataRoot"
Write-Host "URL:     http://127.0.0.1:3000/"
Write-Host ""
Write-Host "Admin token for this PowerShell session:" -ForegroundColor Yellow
Write-Host $env:REDNOTE_ADMIN_TOKEN -ForegroundColor Yellow
Write-Host "Keep this token private. It is generated per session and is not saved to disk."
Write-Host ""

if (-not $SkipTests) {
    Write-Host "Running syntax checks..." -ForegroundColor Cyan
    & npm.cmd run check:syntax
    if ($LASTEXITCODE -ne 0) { Stop-WithError "JavaScript syntax checks failed." }

    Write-Host "Running test suite..." -ForegroundColor Cyan
    & npm.cmd test
    if ($LASTEXITCODE -ne 0) { Stop-WithError "Tests failed. The server was not started." }
}

$ffmpeg = Get-Command ffmpeg -ErrorAction SilentlyContinue
if (-not $ffmpeg) {
    Write-Warning "FFmpeg was not found. Video thumbnails will be unavailable until FFmpeg is installed and added to PATH."
}

Write-Host "Starting server. Keep this window open; press Ctrl+C to stop." -ForegroundColor Green
& npm.cmd start
exit $LASTEXITCODE
