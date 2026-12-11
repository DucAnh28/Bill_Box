<#
.SYNOPSIS
    Local Windows development helper for BillBox (PowerShell 5.1 safe).
.DESCRIPTION
    Supports starting the pure-Go backend (CGO_ENABLED=0) and/or Vite dev server,
    or syncing web/dist into backend/webdist for single-binary local testing.
.EXAMPLE
    .\scripts\dev-local.ps1
    .\scripts\dev-local.ps1 -Mode backend
    .\scripts\dev-local.ps1 -Mode web
    .\scripts\dev-local.ps1 -Mode sync-embed
#>
param(
    [ValidateSet('both', 'backend', 'web', 'sync-embed')]
    [string]$Mode = 'both'
)

$ErrorActionPreference = 'Stop'
$RepoRoot = Resolve-Path (Join-Path $PSScriptRoot '..')
$env:CGO_ENABLED = '0'
if ($Mode -in @('backend', 'both')) {
    $uploadDir = if ($env:UPLOAD_DIR) { $env:UPLOAD_DIR } else { 'data\uploads' }
    if (-not [IO.Path]::IsPathRooted($uploadDir)) {
        $env:UPLOAD_DIR = [IO.Path]::GetFullPath((Join-Path $RepoRoot $uploadDir))
    }
}

function Sync-WebDistToEmbed {
    Write-Host '[BillBox] Building web SPA via pnpm.cmd...' -ForegroundColor Cyan
    & pnpm.cmd --dir (Join-Path $RepoRoot 'web') run build
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

    $webDist = Join-Path $RepoRoot 'web\dist'
    $embedDir = Join-Path $RepoRoot 'backend\webdist'

    Get-ChildItem -Path $embedDir -Force | Where-Object {
        $_.Name -notin @('embed.go', 'placeholder.html')
    } | Remove-Item -Recurse -Force

    Copy-Item -Path (Join-Path $webDist '*') -Destination $embedDir -Recurse -Force
    Write-Host '[BillBox] Synced web/dist -> backend/webdist (gitignored except embed.go & placeholder.html).' -ForegroundColor Green
}

switch ($Mode) {
    'sync-embed' {
        Sync-WebDistToEmbed
    }
    'backend' {
        Write-Host '[BillBox] Starting pure-Go backend on http://127.0.0.1:8095 (CGO_ENABLED=0)...' -ForegroundColor Cyan
        & go -C (Join-Path $RepoRoot 'backend') run ./cmd/billbox
        exit $LASTEXITCODE
    }
    'web' {
        Write-Host '[BillBox] Starting Vite dev server on http://127.0.0.1:5173...' -ForegroundColor Cyan
        & pnpm.cmd --dir (Join-Path $RepoRoot 'web') run dev
        exit $LASTEXITCODE
    }
    'both' {
        Write-Host '[BillBox] Starting Go backend (:8095) in background process and Vite (:5173) in foreground...' -ForegroundColor Cyan
        $backendDir = Join-Path $RepoRoot 'backend'
        $backendProc = Start-Process -FilePath 'go' -ArgumentList @('-C', $backendDir, 'run', './cmd/billbox') -PassThru -NoNewWindow
        try {
            & pnpm.cmd --dir (Join-Path $RepoRoot 'web') run dev
            exit $LASTEXITCODE
        } finally {
            if ($backendProc -and -not $backendProc.HasExited) {
                Write-Host '[BillBox] Stopping Go backend process...' -ForegroundColor Yellow
                Stop-Process -Id $backendProc.Id -Force -ErrorAction SilentlyContinue
            }
        }
    }
}
