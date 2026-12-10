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
- **Phase 4 (Android Native Packaging):** Initializes `web/android/` (`npx cap add android`) and wires native Android capabilities:
  - **Android Share Target:** `ACTION_SEND` intent filter for `image/*` so users can tap *Share → BillBox* directly from banking apps or the Gallery.
  - **Camera Capture:** `@capacitor/camera` for paper receipts.
  - **Daily Local Reminders:** `@capacitor/local-notifications` for offline-capable daily logging reminders without Firebase/FCM.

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
