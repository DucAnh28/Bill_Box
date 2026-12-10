# Quy chuẩn Git: Branch, Commit, PR và Kiểm tra UTF-8

Tài liệu này quy định cách đặt tên nhánh, viết commit, mở Pull Request (PR) và kiểm tra bảng mã/font tiếng Việt cho repo **BillBox** (lấy chuẩn từ `badminton-team-management`).

Kiểm tra nhanh trước khi push hoặc mở PR:

```powershell
node scripts/check-branch-name.mjs
node scripts/check-text-encoding.mjs --commit HEAD
node scripts/check-text-encoding.mjs --pr <số-PR>
```

---

## 1. Branch: Conventional Branch 1.1.0

Mọi nhánh mới cắt từ `main` mới nhất (`git fetch origin`) theo cấu trúc:

```text
<type>/<description>
```

| Type | Dùng khi | Ví dụ chuẩn BillBox |
| :--- | :--- | :--- |
| `feature` | Phát triển tính năng mới (từng phase hoặc từng luồng) | `feature/phase1-auth-db`, `feature/receipt-ai-worker` |
| `bugfix` | Sửa lỗi đã phát hiện trên nhánh/môi trường phát triển | `bugfix/ledger-390px-overflow`, `bugfix/jwt-expiry-check` |
| `hotfix` | Vá lỗi khẩn cấp đang chạy trên production HomeServer | `hotfix/drive-sync-timeout` |
| `release` | Chuẩn bị phát hành bản build / APK mới | `release/v0.1.0` |
| `chore` | Tài liệu, quy chuẩn, CI, dependency, refactor, script hạ tầng | `chore/git-pr-conventions` |

Quy tắc đặt tên nhánh:
- **Nhánh gốc:** `main` (luôn ở trạng thái build và chạy được; mọi thay đổi đi vào `main` qua PR, ưu tiên squash merge).
- **Nhánh do AI tạo tự động:** chỉ thêm prefix nguồn khi agent bắt buộc tạo nhánh riêng (`claude/`, `codex/`, `copilot/`, `cursor/`, `ai/`). Khi làm việc theo quy trình chuẩn của BillBox, ưu tiên dùng đúng `feature/` hoặc `bugfix/`.
- **Phần `<description>`:** chỉ dùng chữ thường ASCII `a-z`, số `0-9` và dấu `-` nối từ (tiếng Anh, không dấu); dấu `.` chỉ dùng cho số phiên bản (`release/v1.0.0`); không lặp `--`, không mở đầu hay kết thúc bằng `-` hoặc `.`. Có issue thì đưa vào description (ví dụ `feature/issue-12-invite-email`).
- **Ưu tiên prefix đầy đủ** `feature/` và `bugfix/` cho toàn bộ nhánh tạo mới. Hai alias ngắn `feat/` và `fix/` vẫn được validator chấp nhận để tương thích các nhánh/PR cũ.
- **Rebase trước khi mở PR:** nếu `origin/main` có commit mới, chạy `git fetch origin; git rebase origin/main` trước khi đẩy nhánh hoặc tạo PR.
- **Kiểm tra tên nhánh:** `node scripts/check-branch-name.mjs` (hoặc truyền tên nhánh cụ thể `node scripts/check-branch-name.mjs feature/phase1-auth-db`).

---

## 2. Commit: Conventional Commits 1.0.0

Định dạng commit:

```text
<type>(<scope>): <mô tả ngắn gọn, rõ ràng, không dấu chấm cuối>

[body: giải thích cụ thể — bắt buộc khi sửa lỗi hoặc thay đổi nhiều file]

[footer: BREAKING CHANGE: ..., Refs #12]
```

### Nguyên tắc viết tiêu đề & nội dung theo loại commit

| Type | Nhánh thường dùng | Yêu cầu nội dung |
| :--- | :--- | :--- |
| `feat` | `feature/` | **Phải giải thích rõ** thêm tính năng gì, cho màn hình/luồng hoặc API nào. Nếu chạm nhiều tầng (DB + API + UI), ghi body tóm tắt cách hoạt động mới. |
| `fix` | `bugfix/`, `hotfix/` | **Phải nêu rõ đã sửa được lỗi gì.** Body ghi nguyên nhân gốc và hành vi đúng sau khi sửa. **Cấm** viết chung chung kiểu `fix bug`, `sửa lỗi`, `update code`. |
| `refactor` | mọi nhánh | Tái cấu trúc code giữ nguyên hành vi, nêu rõ gom/tách phần nào. |
| `perf` | `feature/`, `bugfix/`, `chore/` | Tối ưu hiệu năng, ghi rõ truy vấn/luồng nào nhanh hơn ra sao. |
| `test` | mọi nhánh | Thêm hoặc bổ sung kiểm thử (tenant isolation, migration, UI, v.v.). |
| `docs` | `chore/`, `feature/` | Cập nhật tài liệu, SPEC, wiki, design direction, quy chuẩn. |
| `chore`, `build`, `ci`, `style`, `revert` | `chore/`, `release/` | Việc hạ tầng, Dockerfile, script, dependency, revert. |

Quy tắc chung:
- **Scope thường dùng ở BillBox:** `backend`, `web`, `mobile`, `db`, `auth`, `ledger`, `ai`, `storage`, `ui`, `infra`, `docs`, `config`, `deps`.
- **Độ dài tiêu đề:** tối đa **100 ký tự**. Viết tiếng Việt hoặc tiếng Anh đều được, nhưng **nhất quán một ngôn ngữ trong cùng một PR**.
- **Commit nguyên tử:** mỗi commit giải quyết một việc rõ ràng; không gộp nhiều thay đổi rời rạc và không commit `.env`, binary (`backend/billbox.exe`), `web/node_modules/`, `web/dist/`, `*.apk`, hay `graphify-out/`.

Ví dụ chuẩn:

```text
feat(auth): thêm luồng kích hoạt lời mời 48 giờ và đăng nhập JWT cho member
fix(web): sửa tràn ngang bong bóng mascot Bi và bảng Sổ giao dịch ở màn 390px
fix(storage): tránh đọc nhầm file local đã purged khi attachment ở trạng thái cold_drive_only
refactor(backend): tách helper kiểm tra quyền sở hữu user_id dùng chung cho ledger và attachment
docs(conventions): thêm quy chuẩn nhánh feature/bugfix, commit và mẫu PR kèm ảnh UI
```

---

## 3. Pull Request (PR)

- **Tiêu đề PR:** viết đúng chuẩn commit (`<type>(<scope>): <mô tả rõ ràng>`), vì khi squash merge vào `main` GitHub sẽ dùng chính tiêu đề này làm commit message.
- **Nội dung PR:** bắt buộc theo mẫu [`.github/pull_request_template.md`](../../.github/pull_request_template.md) gồm đủ 5 phần:
  1. **Làm gì & Cập nhật ra sao:** giải thích đầy đủ, rõ ràng từng phần đã thêm/sửa; nêu cụ thể **Trước như thế nào → Sau cập nhật ra sao**, không viết sơ sài một câu.
  2. **Vì sao:** bài toán cần giải quyết, hoặc dẫn chiếu tới `docs/SPEC.md` / `docs/ui/design-direction.md` / issue.
  3. **Kiểm chứng:** chạy đầy đủ bộ kiểm tra trong [`AGENTS.md §5`](../../AGENTS.md#5-verification-commands-run-before-opening-or-updating-a-pr) và các script convention, dán kết quả thật (pass/fail) cùng các bước bấm tay đã tự kiểm tra. Chưa chạy được bước nào phải ghi rõ lý do.
  4. **Ảnh chụp / Hình ảnh mẫu (BẮT BUỘC khi có thay đổi UI):**
     - Mọi thay đổi giao diện web hoặc mobile (thêm màn mới, sửa layout, chỉnh token/font/màu, sửa responsive) **phải chụp ảnh màn hình thực tế**, lưu dưới `docs/screens/<nhóm-hoặc-pr>/` (hoặc ảnh mẫu kèm trong PR) và **nhúng hiển thị trực tiếp** trong mô tả PR bằng cú pháp:
       ```markdown
       ![Mô tả ngắn gọn màn hình](https://github.com/DucAnh28/Bill_Box/blob/<commit-sha>/docs/screens/<duong-dan>.png?raw=true)
       ```
     - Khi chỉnh sửa UI đang có, đặt bảng so sánh **Trước | Sau** kèm giải thích rõ từng điểm thay đổi (khoảng cách, cỡ chữ, độ tương phản, bố cục).
     - Khi thay đổi ảnh hưởng mobile hoặc responsive, bắt buộc có ảnh chụp ở khổ **390px** (và nêu rõ thiết bị/khung đã kiểm).
     - Đối chiếu font chữ và tương phản theo [`docs/ui/design-direction.md`](../ui/design-direction.md): `Be Vietnam Pro` cho thân chữ (tối thiểu 15px, nhãn ≥ 12px), `Baloo 2` đậm 800 cho tiêu đề/KPI, không dùng font monospace cho tiền VND.
  5. **Rủi ro & Rollback:** nêu rõ PR có thêm migration DB, biến môi trường mới, hay tác động tới HomeServer (`DB_SCHEMA`, `9router`, `gog`) hay không và cách hoàn tác.
- **Kích thước PR:** giữ PR gọn, tập trung một mục tiêu (ưu tiên < 400 dòng code thay đổi với PR tính năng/sửa lỗi; nếu lớn hơn thì tách thành các PR nối tiếp có lý do rõ).

---

## 4. Kiểm tra font chữ & bảng mã UTF-8 khi tạo commit và PR (Windows PowerShell 5.1)

Trên Windows PowerShell 5.1, truyền trực tiếp chuỗi tiếng Việt qua tham số dòng lệnh (`git commit -m "..."`, `gh pr create --body "..."`, `gh pr edit --title "..."`) rất dễ làm vỡ dấu tiếng Việt (mojibake), biến ký tự thành dấu `?`, hoặc khiến chuỗi chứa `\b` bị biến thành ký tự điều khiển Backspace làm mất/cụt chữ trên GitHub.

Vì vậy, **bắt buộc** thực hiện quy trình sau:

1. **Khi tạo commit có tiếng Việt:**
   - Ghi commit message ra một file UTF-8 (không BOM), kiểm tra file trước bằng `node scripts/check-text-encoding.mjs --file <đường-dẫn-file>`.
   - Commit bằng `git commit -F <đường-dẫn-file>`.
   - Kiểm tra lại commit vừa tạo: `node scripts/check-text-encoding.mjs --commit HEAD` và xem lại `git log -1`.
2. **Khi tạo hoặc cập nhật PR:**
   - Luôn ghi nội dung PR vào file Markdown UTF-8 (không BOM) và truyền qua `--body-file <file.md>`.
   - Nếu tiêu đề PR có dấu tiếng Việt, bật console UTF-8 trong PowerShell (`[Console]::InputEncoding = [Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)`) hoặc cập nhật qua JSON UTF-8 với `gh api repos/DucAnh28/Bill_Box/pulls/<số-PR> -X PATCH --input <title.json>`.
   - Ngay sau khi `gh pr create` / `gh pr edit`, chạy:
     ```powershell
     node scripts/check-text-encoding.mjs --pr <số-PR>
     ```
     và kiểm tra lại bằng `[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false); gh pr view <số-PR>` để chắc chắn tiêu đề, nội dung, dấu tiếng Việt và ảnh mẫu hiển thị nguyên vẹn, không lỗi font/encoding.
