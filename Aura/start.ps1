# Launches AURA-TRACE backend + built production Investigator UI at http://127.0.0.1:8000
param(
    [switch]$SkipBuild,
    [int]$Port = 8000
)

$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path

if (-not $SkipBuild) {
    if (-not (Test-Path "$Root\frontend\dist\index.html")) {
        Write-Host "Building frontend production bundle..." -ForegroundColor Cyan
        Push-Location "$Root\frontend"
        npm run build
        Pop-Location
    }
}

Write-Host "Starting AURA-TRACE server on http://127.0.0.1:$Port" -ForegroundColor Green
Push-Location "$Root\backend"
python -m uvicorn aura_backend.app:app --host 127.0.0.1 --port $Port
Pop-Location
