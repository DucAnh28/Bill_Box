# BillBox Android Debug Build Guide (`docs/ANDROID_DEBUG_GUIDE.md`)

> **Machine Boundary:** Android APK builds are **strictly Laptop Windows-only**. Never install Android SDK, JDK, or Gradle on HomeServer.

---

## 1. Prerequisites on Windows Laptop

Verified local toolchain paths on the Windows Laptop:
- **JDK 21:** `$env:USERPROFILE\.jdks\jbr-21.0.11`
- **Android SDK:** `D:\Programs\SDK`
- **Node / pnpm:** Invoked via `pnpm.cmd` in PowerShell 5.1
- **USB Debugging:** Enable *Developer Options → USB Debugging* on the Android device (or start an Android Emulator via SDK tools) and verify visibility with `adb devices`.

---

## 2. Phase Status Note

- **Phase 0 (Foundation):** `web/capacitor.config.ts` (`appId: 'app.ducanh.billbox'`, `appName: 'BillBox'`, `webDir: 'dist'`) and `@capacitor/core` are configured, and `scripts/build-apk-debug.ps1` is ready. Native `web/android/` is intentionally **not** generated yet in Phase 0.
- **Phase 4 (Android Native Packaging — Implemented):** `web/android/` is scaffolded with Capacitor 7 (`@capacitor/android`, `@capacitor/camera`, `@capacitor/local-notifications`) and wired with:
  - **PiggyBi APK Icon & Light Theme:** Adaptive VectorDrawable (`res/drawable/ic_launcher_foreground.xml` + `ic_launcher_background.xml`), 5-density legacy PNG mipmaps (`mdpi`–`xxxhdpi`), monochrome status-bar icon (`ic_stat_billbox.xml`), and `#FFF7EC` warm cream theme.
  - **Android Share Target:** `ACTION_SEND` (`image/*`) intent filter + `ShareIntentPlugin.java` (10 MiB bounded stream read, atomic read-and-clear, live `shareReceived` event) so users can tap *Share → BillBox* directly from banking apps or the Gallery.
  - **Camera Capture:** `@capacitor/camera` for paper receipts inside *Duyệt AI*.
  - **Daily Local Reminders:** `@capacitor/local-notifications` (ID `7001`, configurable in *Cài đặt*) for offline-capable daily logging reminders without Firebase/FCM.
  - **Debug-Only Cleartext HTTP:** `web/android/app/src/debug/res/xml/network_security_config.xml` allows HTTP testing (`127.0.0.1:8095` via `adb reverse` or LAN IP) exclusively in `debug` builds; `release` stays strictly HTTPS.

---

## 3. Building & Installing Debug APK (Laptop Only)

Run from the repository root in PowerShell 5.1:

```powershell
# 1. Build web bundle, sync Capacitor Android project, and assemble debug APK
.\scripts\build-apk-debug.ps1
```

What `scripts/build-apk-debug.ps1` does:
1. Sets `$env:JAVA_HOME = "$env:USERPROFILE\.jdks\jbr-21.0.11"` if unset.
2. Sets `$env:ANDROID_HOME = "D:\Programs\SDK"` if unset.
3. Runs `pnpm.cmd --dir web run build` to produce `web/dist/`.
4. Verifies `web/android` exists (exits cleanly with guidance if Phase 4 has not initialized `web/android` yet).
5. Runs `npx cap sync android` inside `web/`.
6. Runs `.\gradlew.bat assembleDebug` inside `web/android/`.

### Installing via `adb`

```powershell
# Verify connected device
& "$env:ANDROID_HOME\platform-tools\adb.exe" devices

# Install debug APK (replaces existing debug build while keeping app data)
& "$env:ANDROID_HOME\platform-tools\adb.exe" install -r web\android\app\build\outputs\apk\debug\app-debug.apk
```

---

## 4. Configuring the API Endpoint for Android Testing

The Capacitor WebView loads bundled static assets from `web/dist/` and talks to the BillBox Go API over HTTP/HTTPS:

| Mode | API Base URL | When to Use |
| :--- | :--- | :--- |
| **Production / HomeServer** | `https://billbox.ducanhdev2k.dpdns.org` | Default for daily phone usage via Cloudflare Zero Trust Tunnel. |
| **Local Laptop Dev (LAN / Tailscale)** | `http://<laptop-lan-or-tailscale-ip>:8095` | Testing unreleased backend changes running locally on the Laptop. |
| **USB Port Forward (`adb reverse`)** | `http://127.0.0.1:8095` | After running `adb reverse tcp:8095 tcp:8095` over USB cable. |

For local HTTP testing against a non-HTTPS LAN endpoint during debug builds, configure Android network security only in the debug build variant — keep production builds strictly HTTPS.

---

## 5. Publishing Updates & In-App Self-Updater

BillBox Android checks `GET /api/v1/app/version` silently on startup and inside **Cài đặt -> Cập nhật ứng dụng**. The backend resolves the latest APK from:
1. Runtime overrides (`ANDROID_LATEST_VERSION_CODE`, `ANDROID_LATEST_VERSION_NAME`, `ANDROID_APK_DOWNLOAD_URL`, `ANDROID_RELEASE_NOTES`), or
2. Latest non-draft GitHub Release in `ANDROID_GITHUB_REPO` (default `DucAnh28/Bill_Box`, cached 10 minutes), reading `VersionCode: <n>` from release notes or computing `Major*10000 + Minor*100 + Patch` from tag `vX.Y.Z`.

### Automatic signed releases

Change `web/android/VERSION` in a PR, for example from `1.0.0` to `1.0.1`. Use three numeric components. Minor and patch range from 0 to 99 so the updater's version codes increase. CI checks the version against the base commit and tests the release rules.

The **BillBox Android Release** Windows task checks GitHub every ten minutes while the build account is signed in. It fetches only `main` into its own clone and waits for a successful **BillBox CI** push run on that exact commit. It builds the current version, signs the release APK and verifies its package, version and signature. It uploads to a draft, checks the uploaded SHA-256 and publishes the release tagged at the verified commit. Ordinary merges with an already published version skip the build. After laptop downtime the task checks the current version on `main`.

Install or update the task from a reviewed checkout on the build laptop:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts/install-android-release-task.ps1
Get-ScheduledTaskInfo -TaskName 'BillBox Android Release'
```

The task runs as the current Windows account and uses its GitHub CLI login with release write access. Node, pnpm, Git, GitHub CLI, the laptop's JBR 21 and Android SDK must be installed. PR jobs run on GitHub-hosted runners. The first install creates a release keystore under `%LOCALAPPDATA%\BillBox\android-release\signing`; the password in `key.xml` is protected for this Windows account with DPAPI. Back up the keystore **and its password in a password manager** before moving to a different Windows account or machine. Keep the same signing identity for every update. Existing debug-signed installs require a one-time reinstall to switch signing identities.

For a local build, use `scripts/publish-apk-release.ps1 -VersionName 1.0.0`. To check for a verified release immediately, run `Start-ScheduledTask -TaskName 'BillBox Android Release'`. Disable polling with `Disable-ScheduledTask -TaskName 'BillBox Android Release'`.
