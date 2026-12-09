# ADR: Hybrid Client-WebP + 90-Day NVMe Hot Cache + Google Drive Cold Storage

- **Date:** 2026-12-09
- **Status:** Accepted
- **Decision Maker:** Anh Đức Anh

## Decision

On 2026-12-09, anh Đức Anh decided to implement a hybrid three-stage storage lifecycle for uploaded bank transfer screenshots and paper receipts:
1. **Client-Side WebP Compression:** The React/Capacitor client resizes and encodes receipt images to WebP before uploading to `POST /api/v1/receipts/upload`.
2. **90-Day HomeServer NVMe Hot Cache (`hot_local` → `synced`):** Uploaded images land immediately in `UPLOAD_DIR` on HomeServer NVMe for low-latency viewing and AI extraction, while a background job syncs each file to Google Drive (`GDRIVE_ROOT_FOLDER=BillBox`) via `gog drive`.
3. **Cold Archival & Transparent Reload (`cold_drive_only`):** Once a file is `synced` and older than `HOT_RETENTION_DAYS` (default `90`), its local NVMe copy is purged to reclaim SSD space. Subsequent authenticated requests to `GET /api/v1/attachments/{id}/file` transparently stream the image from Google Drive after verifying `attachment.user_id == caller`.

## Rationale

- **Zero server-side CGO image libraries:** Compressing to WebP on the client eliminates `libwebp` / `libvips` C bindings in Go, preserving the `CGO_ENABLED=0` constraint and low server memory profile.
- **Fast UX for active months without unbounded SSD growth:** Almost all receipt reviews happen within 90 days; keeping 90 days hot on NVMe delivers instant loading while Google Drive absorbs multi-year historical archives.
- **Zero extra cloud object-storage billing:** Reusing the existing authenticated `gog drive` CLI on HomeServer avoids S3/R2 account management and egress complexity.

## Consequences

- `attachments` tracks explicit `storage_state` (`hot_local` | `synced` | `cold_drive_only`), `local_rel_path`, `drive_file_id`, `synced_at`, and `purged_local_at`.
- Drive sync and cold reload are isolated behind a `DriveSyncer` interface so unit tests verify state transitions without calling live Google Drive.
