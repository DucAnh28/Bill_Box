# ADR: Strict 2-Machine Boundary (Windows Laptop vs HomeServer)

- **Date:** 2026-12-09
- **Status:** Accepted
- **Decision Maker:** Anh Đức Anh

## Decision

On 2026-12-09, anh Đức Anh decided to enforce a strict operational boundary between two machines:
1. **Windows Laptop (`D:\Workspace\PersonalProject\Bill_Box`):** Primary development workstation, unit/integration testing environment, PR authoring host, and the **exclusive** machine for building Android `.apk` debug packages using local `JAVA_HOME=$env:USERPROFILE\.jdks\jbr-21.0.11` and `ANDROID_HOME=D:\Programs\SDK`.
2. **HomeServer (`/home/ducanh/.openclaw/workspace/projects-github/Bill_Box`):** Dedicated production runtime executing the `CGO_ENABLED=0` Go Docker container bound to `127.0.0.1:8095`, exposed via Cloudflare Zero Trust Tunnel (`billbox.ducanhdev2k.dpdns.org`), and integrating with local `9router` (`:20128`) and `gog` (`gmail` + `drive`).

## Rationale

- **Keep HomeServer lean and stable:** Android SDK, Gradle caches, and JDK toolchains consume gigabytes of disk and RAM during builds, which would degrade always-on HomeServer services.
- **Faster mobile debugging loop:** The Windows Laptop connects directly to physical Android devices over USB (`adb install`) and already hosts the required JDK 21 and Android SDK.
- **Clear security perimeter:** Production credentials (`.env`, `DB_SCHEMA=billbox_prod`, `gog` tokens, Cloudflare Tunnel) live exclusively on HomeServer, while local development uses `billbox_test`.

## Consequences

- `scripts/build-apk-debug.ps1` and `docs/ANDROID_DEBUG_GUIDE.md` target Windows PowerShell 5.1 exclusively and assume `pnpm.cmd`.
- `Dockerfile` and `docker-compose.yml` build and run only the web SPA + Go backend on HomeServer and never include Android tooling.
- `AGENTS.md` codifies this boundary so future contributors and AI agents never attempt to install Android SDK or Gradle on HomeServer.
