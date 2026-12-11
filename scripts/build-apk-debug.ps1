<#
.SYNOPSIS
    Laptop-only Android debug APK build script for BillBox (PowerShell 5.1 safe).
.DESCRIPTION
    Configures JAVA_HOME and ANDROID_HOME if unset, builds the web bundle via pnpm.cmd,
    syncs Capacitor Android assets, and runs gradlew.bat assembleDebug.
    Never run this script on HomeServer.
#>
$ErrorActionPreference = 'Stop'

$RepoRoot = Resolve-Path (Join-Path $PSScriptRoot '..')
$WebDir = Join-Path $RepoRoot 'web'
$AndroidDir = Join-Path $WebDir 'android'

if (-not $env:JAVA_HOME) {
    $env:JAVA_HOME = Join-Path $env:USERPROFILE '.jdks\jbr-21.0.11'
}
if (-not $env:ANDROID_HOME) {
    $env:ANDROID_HOME = 'D:\Programs\SDK'
}

Write-Host "[BillBox Android] JAVA_HOME    = $env:JAVA_HOME" -ForegroundColor Cyan
Write-Host "[BillBox Android] ANDROID_HOME = $env:ANDROID_HOME" -ForegroundColor Cyan

if (-not (Test-Path $env:JAVA_HOME)) {
    Write-Error "JAVA_HOME directory not found at '$env:JAVA_HOME'. Install JDK 21 or set JAVA_HOME before building APK."
    exit 1
}
if (-not (Test-Path $env:ANDROID_HOME)) {
    Write-Error "ANDROID_HOME directory not found at '$env:ANDROID_HOME'. Verify Android SDK path on this Windows Laptop."
    exit 1
}

$env:Path = "$env:JAVA_HOME\bin;$env:ANDROID_HOME\platform-tools;$env:Path"

Write-Host '[BillBox Android] Step 1/3: Building web SPA via pnpm.cmd...' -ForegroundColor Cyan
& pnpm.cmd --dir $WebDir run build
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

if (-not (Test-Path $AndroidDir)) {
    Write-Host ''
    Write-Host '[BillBox Android] web/android has not been initialized yet.' -ForegroundColor Yellow
    Write-Host 'Native Capacitor Android project scaffolding is scheduled for Phase 4.' -ForegroundColor Yellow
    Write-Host 'When Phase 4 begins on this Windows Laptop, run:' -ForegroundColor Yellow
    Write-Host '  pnpm.cmd --dir web add @capacitor/android @capacitor/cli' -ForegroundColor White
    Write-Host '  Push-Location web; npx.cmd cap add android; Pop-Location' -ForegroundColor White
    exit 1
}

Write-Host '[BillBox Android] Step 2/3: Syncing Capacitor Android project...' -ForegroundColor Cyan
Push-Location $WebDir
try {
    & npx.cmd cap sync android
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
} finally {
    Pop-Location
}

Write-Host '[BillBox Android] Step 3/3: Assembling debug APK via gradlew.bat...' -ForegroundColor Cyan
Push-Location $AndroidDir
try {
    $apkVersion = (Get-Content -Raw -LiteralPath (Join-Path $AndroidDir 'VERSION')).Trim()
    $apkCode = & node --input-type=module -e "import {versionCode} from '../../scripts/android-version.mjs'; console.log(versionCode(process.argv[1]))" -- $apkVersion
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    & .\gradlew.bat assembleDebug "-PbillboxVersionName=$apkVersion" "-PbillboxVersionCode=$apkCode"
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
} finally {
    Pop-Location
}

$apkPath = Join-Path $AndroidDir 'app\build\outputs\apk\debug\app-debug.apk'
Write-Host "[BillBox Android] Build succeeded: $apkPath" -ForegroundColor Green
