# Install under the current Windows login. The laptop does not accept GitHub Actions jobs.
[CmdletBinding()]
param()
$ErrorActionPreference = 'Stop'
$root = Join-Path $env:LOCALAPPDATA 'BillBox\android-release'
$signDir = Join-Path $root 'signing'
$key = Join-Path $signDir 'billbox.p12'
$passwordFile = Join-Path $signDir 'key.xml'
$exists = Test-Path -LiteralPath $signDir
if (!$exists) {
    # Refuse to mint a replacement identity once an APK release exists.
    $released = gh api --paginate 'repos/DucAnh28/Bill_Box/releases?per_page=100' --jq '.[] | select(any(.assets[]; .name | endswith(".apk"))) | .tag_name'
    if ($LASTEXITCODE) { throw 'Could not check existing releases' }
    if ($released) { throw 'An APK already exists. Restore the original signing key before setup.' }
    New-Item -Path $signDir -ItemType Directory -Force | Out-Null
    $sid = [System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value
    icacls.exe $signDir /inheritance:r /grant:r "*${sid}:(OI)(CI)F" | Out-Null
    if ($LASTEXITCODE) { throw 'Cannot restrict signing directory to the current account' }
    $rng = [Security.Cryptography.RandomNumberGenerator]::Create()
    try {
        $bytes = New-Object byte[] 32
        $rng.GetBytes($bytes)
        $env:BILLBOX_KEY_PASS = [Convert]::ToBase64String($bytes)
        $jdk = Join-Path $env:USERPROFILE '.jdks\jbr-21.0.11'
        & (Join-Path $jdk 'bin\keytool.exe') -genkeypair -alias billbox -dname 'CN=BillBox Android' -keyalg RSA -keysize 3072 -validity 10000 -storetype PKCS12 -keystore $key -storepass:env BILLBOX_KEY_PASS
        if ($LASTEXITCODE) { throw 'Keystore creation failed' }
        $secure = ConvertTo-SecureString $env:BILLBOX_KEY_PASS -AsPlainText -Force
        (New-Object Management.Automation.PSCredential('billbox',$secure)) | Export-Clixml -LiteralPath $passwordFile
    } finally {
        $rng.Dispose()
        Remove-Item Env:BILLBOX_KEY_PASS -ErrorAction SilentlyContinue
    }
} elseif (!(Test-Path -LiteralPath $key) -or !(Test-Path -LiteralPath $passwordFile)) {
    throw 'Signing directory is incomplete. Restore the existing key and password before setup.'
}
foreach ($name in @('android-version.mjs','android-release-watch.mjs')) {
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot $name) -Destination (Join-Path $root $name)
}
$script = Join-Path $root 'android-release-watch.mjs'
$node = (Get-Command node.exe).Source
$action = New-ScheduledTaskAction -Execute $node -Argument ('"' + $script + '"') -WorkingDirectory $root
$trigger = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) -RepetitionInterval (New-TimeSpan -Minutes 10)
$settings = New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Hours 1)
$login = [System.Security.Principal.WindowsIdentity]::GetCurrent().Name
Register-ScheduledTask -TaskName 'BillBox Android Release' -Action $action -Trigger $trigger -Settings $settings -User $login -RunLevel Limited -Force | Select-Object TaskName,State
