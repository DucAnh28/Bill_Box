## Làm gì & Cập nhật ra sao

<!-- Giải thích đầy đủ, rõ ràng từng phần thay đổi (Backend / DB / Web / Mobile / Docs).
     Khi cập nhật hành vi hoặc giao diện có sẵn, nêu rõ: Trước như thế nào -> Sau cập nhật ra sao. -->

- **Trước:** ...
- **Sau:** ...

## Vì sao

<!-- Bối cảnh, lỗi gốc cần xử lý, hoặc dẫn chiếu tới docs/SPEC.md / docs/ui/design-direction.md / issue -->

## Kiểm chứng

<!-- Chỉ tick những lệnh/bước đã chạy thật sau lần sửa cuối và ghi kèm kết quả quan sát được. -->

- [ ] `node scripts/check-branch-name.mjs` — tên nhánh đúng chuẩn (`feature/`, `bugfix/`, `hotfix/`, `release/`, `chore/`)
- [ ] `node scripts/check-text-encoding.mjs --commit HEAD` — message commit chuẩn UTF-8 tiếng Việt, không lỗi font/encoding
- [ ] `node scripts/check-text-encoding.mjs --pr <số-PR>` — tiêu đề & mô tả PR không lỗi font/mojibake/ký tự điều khiển
- [ ] `pnpm.cmd --dir web run typecheck` — 0 lỗi TypeScript
- [ ] `pnpm.cmd --dir web run build` — build production thành công
- [ ] `$env:CGO_ENABLED='0'; go -C backend test -v ./...` — pass toàn bộ Go unit tests
- [ ] `$env:CGO_ENABLED='0'; go -C backend build ./cmd/billbox` — biên dịch thuần Go thành công (đã xóa `backend/billbox.exe` tạm)
- [ ] Nếu đổi UI: font chữ (`Be Vietnam Pro` / `Baloo 2`), độ tương phản ≥ 4.5:1 và layout 390px khớp `docs/ui/design-direction.md`
- [ ] Đã kiểm tra luồng người dùng thực tế (ghi rõ kịch bản & kết quả, hoặc ghi lý do nếu chưa chạy)

## Ảnh chụp / Hình ảnh mẫu (bắt buộc nếu đổi UI)

<!-- Nếu PR có thay đổi giao diện (Web hoặc Mobile):
     1. Lưu ảnh vào docs/screens/<nhóm-hoặc-pr>/ hoặc đính kèm trực tiếp lên GitHub.
     2. Nhúng hiển thị ảnh thật bằng Markdown URL ?raw=true (không chỉ ghi tên file).
     3. Nếu sửa giao diện đang có, đặt bảng Trước | Sau và giải thích điểm thay đổi.
     4. Nếu không đổi UI, xóa khung mẫu bên dưới và ghi: "Không đổi UI." -->

| Trước | Sau |
| :---: | :---: |
| ![Trước khi sửa](https://github.com/DucAnh28/Bill_Box/blob/<sha>/docs/screens/<before>.png?raw=true) | ![Sau khi sửa](https://github.com/DucAnh28/Bill_Box/blob/<sha>/docs/screens/<after>.png?raw=true) |

## Rủi ro & Rollback

<!-- Ghi rõ có migration DB, biến môi trường mới, hay thay đổi ảnh hưởng HomeServer không; cách hoàn tác khi cần. -->
