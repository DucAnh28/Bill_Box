<#
.SYNOPSIS
    Builds the BillBox Android APK on the Windows Laptop and optionally publishes a GitHub Release.
.DESCRIPTION
    Laptop-only release helper (uses JAVA_HOME and ANDROID_HOME). Never run on HomeServer.
    Computes VersionCode = Major*10000 + Minor*100 + Patch unless overridden, embeds the version
    into Gradle, copies a named release APK inside the ignored build output folder, prints SHA-256,
    and optionally uploads to GitHub Releases via gh release create so phones & HomeServer auto-detect it.
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)]
    [ValidatePattern('^\d+\.\d+(\.\d+)?$')]
    [string]$VersionName,

    [int]$VersionCode = 0,

    [string]$Notes = '',

    [switch]$Publish,

    [switch]$SkipWebBuild
)

$ErrorActionPreference = 'Stop'

$repoRoot = Split-Path -Parent $PSScriptRoot
$webDir = Join-Path $repoRoot 'web'
$androidDir = Join-Path $webDir 'android'

if ($VersionCode -le 0) {
    $parts = $VersionName.Split('.')
    $major = [int]$parts[0]
    $minor = [int]$parts[1]
    $patch = if ($parts.Length -ge 3) { [int]$parts[2] } else { 0 }
    $VersionCode = $major * 10000 + $minor * 100 + $patch
}

if ([string]::IsNullOrWhiteSpace($Notes)) {
    $Notes = "Cập nhật BillBox Android v$VersionName"
}

if (-not $env:JAVA_HOME) {
    $env:JAVA_HOME = Join-Path $env:USERPROFILE '.jdks\jbr-21.0.11'
}
if (-not $env:ANDROID_HOME) {
    $env:ANDROID_HOME = 'D:\Programs\SDK'
}

if (-not (Test-Path $env:JAVA_HOME)) {
    throw "JAVA_HOME not found at '$env:JAVA_HOME'."
}
if (-not (Test-Path $env:ANDROID_HOME)) {
    throw "ANDROID_HOME not found at '$env:ANDROID_HOME'."
}
if (-not (Test-Path $androidDir)) {
    throw "Android project missing at '$androidDir'."
}

Write-Host "Building BillBox Android APK v$VersionName (versionCode=$VersionCode)..." -ForegroundColor Cyan

if (-not $SkipWebBuild) {
    Push-Location $repoRoot
    try {
        pnpm.cmd --dir web install
        if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
        pnpm.cmd --dir web run typecheck
        if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
        pnpm.cmd --dir web run build
        if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    } finally {
        Pop-Location
    }
}

Push-Location $webDir
try {
    npx.cmd cap sync android
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
} finally {
    Pop-Location
}

Push-Location $androidDir
try {
    & .\gradlew.bat assembleDistribution "-PbillboxVersionCode=$VersionCode" "-PbillboxVersionName=$VersionName"
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
} finally {
    Pop-Location
}

$rawApkPath = Join-Path $androidDir 'app\build\outputs\apk\distribution\app-distribution.apk'
if (-not (Test-Path $rawApkPath)) {
    throw "Expected APK not found at '$rawApkPath'."
}

$releaseApkDir = Split-Path -Parent $rawApkPath
$releaseApkPath = Join-Path $releaseApkDir "billbox-v$VersionName.apk"
Copy-Item -Path $rawApkPath -Destination $releaseApkPath -Force

$fileInfo = Get-Item $releaseApkPath
$hash = (Get-FileHash -Path $releaseApkPath -Algorithm SHA256).Hash.ToLowerInvariant()
Write-Host ("APK ready: {0} ({1} bytes, sha256={2})" -f $releaseApkPath, $fileInfo.Length, $hash) -ForegroundColor Green

if ($Publish) {
    $tagName = "v$VersionName"
    $tempNotesPath = Join-Path $env:TEMP ("billbox-release-notes-{0}.md" -f $tagName)
    $releaseBody = @(
        "VersionCode: $VersionCode"
        ""
        $Notes
        ""
        "- **SHA-256:** $hash"
        "- **File:** billbox-v$VersionName.apk"
    ) -join "`n"

    $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
    [System.IO.File]::WriteAllText($tempNotesPath, $releaseBody, $utf8NoBom)

    Push-Location $repoRoot
    try {
        gh release create $tagName $releaseApkPath --title "BillBox Android $tagName" --notes-file $tempNotesPath
        if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    } finally {
        Pop-Location
        Remove-Item -Path $tempNotesPath -ErrorAction SilentlyContinue
    }
}
