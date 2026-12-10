# BillBox Architecture & Decision Wiki (`docs/wiki/index.md`)

Chronological record of architectural decisions for BillBox. Every entry is dated and preserves the context and trade-offs evaluated at decision time.

## Architecture Decision Records

- [2026-12-09 — Go + React/Capacitor + Supabase Multi-Schema Stack](decisions/2026-12-09-stack-go-react-supabase.md) — Selected a pure-Go (`CGO_ENABLED=0`) single binary with embedded React 19/Vite/Capacitor SPA and Supabase PostgreSQL schema isolation (`billbox_test` / `billbox_prod`).
- [2026-12-09 — Hybrid Client-WebP + 90-Day NVMe + Google Drive Storage](decisions/2026-12-09-hybrid-webp-drive-storage.md) — Selected client-side WebP compression paired with a 90-day HomeServer NVMe hot cache and `gog drive` cold archival.
- [2026-12-09 — Strict 2-Machine Boundary (Windows Laptop vs HomeServer)](decisions/2026-12-09-machine-boundary-laptop-homeserver.md) — Separated Windows Laptop dev/Android APK builds from HomeServer production Docker runtime.

- [2026-12-10 — Hướng giao diện Heo đất Bi (chỉ sáng)](decisions/2026-12-10-ui-direction-heo-dat-bi.md) — Chốt tông cam đào + kem, mascot Bi, chữ Be Vietnam Pro + Baloo 2, mobile làm responsive trong vỏ Capacitor.

## Related Reference Docs

- [Product & Technical Specification](../SPEC.md) — User stories, PostgreSQL DDL, REST API contracts, AI JSON schema, and testing seams.
- [Git, Commit, PR & UTF-8 Conventions](../conventions/git.md) — Quy chuẩn đặt tên nhánh (`feature/`, `bugfix/`, ...), commit, mẫu PR kèm ảnh chụp UI và kiểm tra font/UTF-8.
- [UI Design Direction](../ui/design-direction.md) — Token màu/chữ, mascot Bi, đặc tả 4 màn web, kế hoạch mobile; bản mẫu chạy được ở [../ui/prototype/](../ui/prototype/README.md).
- [Android Debug Guide](../ANDROID_DEBUG_GUIDE.md) — Laptop-only APK build workflow and API endpoint switching.
- [HomeServer Deployment Guide](../DEPLOYMENT_HOMESERVER.md) — Production Docker Compose, `9router`, `gog`, and Cloudflare Zero Trust Tunnel setup.
