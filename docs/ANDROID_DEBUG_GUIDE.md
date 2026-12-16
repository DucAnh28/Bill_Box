# BillBox Android Debug Build Guide (`docs/ANDROID_DEBUG_GUIDE.md`)

> **Machine Boundary:** Debug builds run on the Windows laptop. GitHub-hosted runners build signed releases. Never install Android SDK, JDK, or Gradle on HomeServer.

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
  - **Android Share Target** accepts `ACTION_SEND` and `ACTION_SEND_MULTIPLE` for images. A single shared image starts a scan automatically when AI is configured and no other images or split are being prepared. A group opens for review as one transaction. Share up to five images totaling 10 MiB before compression, or pick images inside the app for a 10 MiB limit after compression.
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
| **Production / HomeServer** | `https://billbox.example.com` | Default for daily phone usage via Cloudflare Zero Trust Tunnel. |
| **Local Laptop Dev (LAN / Tailscale)** | `http://<laptop-lan-or-tailscale-ip>:8095` | Testing unreleased backend changes running locally on the Laptop. |
| **USB Port Forward (`adb reverse`)** | `http://127.0.0.1:8095` | After running `adb reverse tcp:8095 tcp:8095` over USB cable. |

For local HTTP testing against a non-HTTPS LAN endpoint during debug builds, configure Android network security only in the debug build variant — keep production builds strictly HTTPS.

---

## 5. Publishing Updates & In-App Self-Updater

BillBox Android checks `GET /api/v1/app/version` silently on startup and inside **Cài đặt -> Cập nhật ứng dụng**. The backend resolves the latest APK from:
1. Runtime overrides (`ANDROID_LATEST_VERSION_CODE`, `ANDROID_LATEST_VERSION_NAME`, `ANDROID_APK_DOWNLOAD_URL`, `ANDROID_RELEASE_NOTES`), or
2. Latest non-draft GitHub Release in `ANDROID_GITHUB_REPO` (default `DucAnh28/Bill_Box`, cached 10 minutes), reading `VersionCode: <n>` from release notes or computing `Major*10000 + Minor*100 + Patch` from tag `vX.Y.Z`.

### Automatic signed releases

Change `web/android/VERSION` in a PR (for example, `1.0.0` to `1.0.1`). Use three numeric components and keep minor and patch within 0..99. After merge, **Actions ? Android APK Release** starts when **BillBox CI** succeeds for that push to main. GitHub-hosted Linux runners build the APK and publish it under **Releases ? vX.Y.Z**. A published version is skipped. Changes to the release workflow are also built on PRs without signing credentials.

The `android-release` GitHub environment allows the `main` branch. Its secrets `ANDROID_KEYSTORE_BASE64` (PKCS12 with alias `billbox`) and `ANDROID_KEYSTORE_PASSWORD` supply the release identity; the `ANDROID_SIGNER_SHA256` variable pins the public certificate. Back up the keystore and its password. Signing credentials are used only in the signing step. After checking the signature, package, version and remote asset digest, the workflow promotes its draft to a public release. A failed workflow can be re-run in Actions. Existing debug-signed installs require a one-time reinstall to switch signing identities.
