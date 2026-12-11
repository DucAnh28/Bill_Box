# Build and verify a signed APK on the Windows laptop.
[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)][string]$VersionName,
    [int]$VersionCode,
    [string]$Notes = '',
    [switch]$Publish,
    [switch]$SkipWebBuild
)

$ErrorActionPreference = 'Stop'
$repoRoot = Split-Path -Parent $PSScriptRoot
$webDir = Join-Path $repoRoot 'web'
$androidDir = Join-Path $webDir 'android'
Push-Location $repoRoot
try {
    $code = node --input-type=module -e "import {versionCode} from './scripts/android-version.mjs'; console.log(versionCode(process.argv[1]))" -- $VersionName
    if ($LASTEXITCODE -ne 0) { throw 'Invalid Android version' }
    if ($VersionCode -and $VersionCode -ne [int]$code) { throw 'VersionCode must match the release version' }
    if ($Publish) {
        node scripts/android-release-watch.mjs $VersionName $Notes
        if ($LASTEXITCODE -ne 0) { throw 'Release check failed' }
        return
    }
    $env:JAVA_HOME = Join-Path $env:USERPROFILE '.jdks\jbr-21.0.11'
    if (!$env:ANDROID_HOME) { $env:ANDROID_HOME = 'D:\Programs\SDK' }
    $env:Path = "$env:JAVA_HOME\bin;$env:Path"
    $tools = Get-ChildItem (Join-Path $env:ANDROID_HOME 'build-tools') -Directory |
        Where-Object { $_.Name -match '^\d+\.\d+\.\d+$' } |
        Sort-Object { [version]$_.Name } -Descending | Select-Object -First 1
    if (!$tools) { throw 'Android SDK build-tools required' }

    $signDir = $env:BILLBOX_SIGNING_DIR
    if (!$signDir) { $signDir = Join-Path $env:LOCALAPPDATA 'BillBox\android-release\signing' }
    $key = Join-Path $signDir 'billbox.p12'
    $credential = Import-Clixml -LiteralPath (Join-Path $signDir 'key.xml')
    if (!(Test-Path -LiteralPath $key -PathType Leaf)) { throw 'Missing BillBox release keystore' }

    if (!$SkipWebBuild) {
        pnpm.cmd --dir web install --frozen-lockfile
        if ($LASTEXITCODE) { throw 'Dependency installation failed' }
        pnpm.cmd --dir web run typecheck
        if ($LASTEXITCODE) { throw 'TypeScript check failed' }
        pnpm.cmd --dir web run build
        if ($LASTEXITCODE) { throw 'Web build failed' }
    }
    pnpm.cmd --dir web exec cap sync android
    if ($LASTEXITCODE) { throw 'Capacitor sync failed' }
    & (Join-Path $androidDir 'gradlew.bat') -p $androidDir assembleRelease "-PbillboxVersionCode=$code" "-PbillboxVersionName=$VersionName"
    if ($LASTEXITCODE) { throw 'Gradle release build failed' }

    $outDir = Join-Path $androidDir 'app\build\outputs\apk\release'
    $apk = Join-Path $outDir "billbox-v$VersionName.apk"
    $signer = Join-Path $tools.FullName 'apksigner.bat'
    try {
        $env:BILLBOX_KEY_PASS = $credential.GetNetworkCredential().Password
        & $signer sign --ks $key --ks-key-alias billbox --ks-pass env:BILLBOX_KEY_PASS --out $apk (Join-Path $outDir 'app-release-unsigned.apk')
        if ($LASTEXITCODE) { throw 'APK signing failed' }
    } finally {
        Remove-Item Env:BILLBOX_KEY_PASS -ErrorAction SilentlyContinue
    }
    & $signer verify --verbose --print-certs $apk
    if ($LASTEXITCODE) { throw 'APK signature verification failed' }
    $manifest = & (Join-Path $tools.FullName 'aapt.exe') dump badging $apk
    if ($LASTEXITCODE -ne 0 -or $manifest -match '^application-debuggable' -or
        !($manifest -match ("^package: name='app\.ducanh\.billbox' versionCode='$code' versionName='" + [regex]::Escape($VersionName) + "'"))) {
        throw 'Unexpected Android package, version or debuggable flag'
    }
    Get-FileHash -Algorithm SHA256 -LiteralPath $apk
} finally {
    Pop-Location
}
