# BillBox — Design direction (chốt 2026-12-10)

> Hướng giao diện đã chốt cho web, làm tiền đề để làm tiếp bản mobile (Android qua Capacitor).
> **File này là bản chính.** Sửa ở đây rồi commit. Bản mẫu chạy được nằm ở [`prototype/`](prototype/README.md); ảnh chụp ở [`../screens/`](../screens/).
> Quyết định và lý do: [`wiki/decisions/2026-12-10-ui-direction-heo-dat-bi.md`](../wiki/decisions/2026-12-10-ui-direction-heo-dat-bi.md).

## Tinh thần: "Heo đất Bi" — thân thiện, có kiểm soát

- Cùng họ với B4 Badminton (đầu bo cong, mascot nói chuyện, nút mềm) nhưng đổi sang tông **cam đào + kem** để không lẫn với app kia.
- **Dễ thương chỉ ở chỗ cảm xúc:** lời chào, hàng đợi trống, duyệt xong. **Màn tiền (Sổ giao dịch, Cài đặt) giữ phẳng, nghiêm túc**, không họa tiết.
- **Chỉ giao diện sáng.** Không làm giao diện tối (đã bỏ có chủ đích 2026-12-10).
- Ưu tiên đọc được: cỡ chữ và độ tương phản ở mục "Chữ" và "Màu" bên dưới là mức **tối thiểu**, không giảm khi làm mobile.

## Màu

Bảng màu **"Kem sữa"** (chốt 2026-12-10, thay bản cam đào bão hòa cao cũ vì nhói mắt): giữ các vai trò cũ, hạ độ bão hòa, nền kem trung tính hơn, chữ mực dịu hơn.

| Token | Hex | Dùng cho |
| --- | --- | --- |
| canvas | `#FAF7F2` | Nền app |
| sidebar | `#F3EDE4` | Thanh bên (web), nền thanh điều hướng |
| surface | `#FFFFFF` | Card, bảng, ô nhập |
| surface-muted | `#F5F0E8` | Nền phụ trong card, chip trung tính |
| border / border-strong | `#EAE2D6` / `#DDD2C3` | Viền thẻ, viền ô nhập |
| ink | `#3A3142` | Chữ chính (mực tím xám) |
| ink-2 | `#4E4557` | Chữ nhãn, chữ phụ đậm |
| muted | `#6B6175` | Chữ phụ, placeholder (đủ ≥ 4.5:1 trên canvas, sidebar, surface-muted) |
| peach | `#E9B8A6` | Mảng đầu trang bo cong, thanh tiến độ, cột "Thu" |
| accent (đất nung) | `#B0574C` (hover `#964A40`) | Chip đang chọn, chữ nhấn trong bong bóng, viền chọn. Chữ trắng trên accent ≥ 4.5:1 |
| accent-soft | `#F6E3DC` | Hàng đang chọn, nền nhấn nhạt |
| sun (vàng bơ) | `#F1D592` (hover `#F5DDA3`), cạnh nút `#D8BC74` | **Hành động chính** (nút primary). Chữ trên nền vàng luôn là mực `#3A3142` |
| income | `#2F7559` / nền `#E2F0E8` (viền `#C5DFD1`) | Khoản thu, `confirmed`, đồng bộ xong |
| expense | `#A8475B` / nền `#F7E6EA` | Khoản chi, lỗi |
| draft | `#86592A` / nền `#F5EAD4` | `draft_ai`, đang chờ duyệt, `hot_local` |
| drive | `#45609F` / nền `#E7ECF6` | `cold_drive_only`, Google Drive |
| bar-expense | `#8C7AA3` | Cột "Chi" trong biểu đồ dòng tiền |

Màu heo Bi (mục Mascot) và màu riêng của từng danh mục giữ nguyên, không theo bảng này.

Quy tắc:
- Màu trạng thái chỉ biểu thị trạng thái (draft / confirmed / failed / drive), không trang trí.
- **Không** chữ trắng trên nền cam đào hoặc nền vàng. Đầu trang cam đào dùng chữ mực.
- Danh mục tự chọn màu riêng (chấm 8px), không dùng làm màu giao diện.

## Chữ

Hai họ chữ, không thêm.

| Vai trò | Font | Cỡ / đậm |
| --- | --- | --- |
| Nội dung, nhãn, số liệu | **Be Vietnam Pro** | thân 15px / dòng 1.55; nhãn 13–13.5px; chip 12px đậm 700 (**không nhỏ hơn 12px**) |
| Tiêu đề, số lớn (KPI) | **Baloo 2** | 700; tiêu đề màn 21–22px; KPI 20–22px |

- **Không dùng font đơn cách** cho tiền, ngày, trạng thái (đã bỏ JetBrains Mono, chữ `₫` trông lạ). Số dùng `font-variant-numeric: tabular-nums` để thẳng hàng. Font mono chỉ dùng cho JSON trong khung kiểm tra A2UI.
- Tiền: số nguyên VND, dấu chấm hàng nghìn, kèm ` ₫`. Dấu `+` / `-` do loại giao dịch quyết định, số tiền luôn dương (xem `GLOSSARY.md`).
- Tiêu đề dùng `text-wrap: balance`, đoạn văn `text-wrap: pretty`. Tiêu đề cột bảng viết thường, không HOA nhỏ.

## Hình khối

- Card (panel, KPI, banner): bo **24px**, không viền, bóng mềm `0 1px 2px rgba(58,49,66,.04), 0 12px 24px -18px rgba(58,49,66,.2)`.
- Thẻ trong danh sách (hàng đợi): bo 18px, bóng `0 1px 2px rgba(58,49,66,.05)`; thẻ đang chọn viền 2.5px peach.
- Nút: **pill (999px)**. Primary vàng bơ nổi nhẹ `box-shadow: 0 2px 0 #D8BC74`, nhấn thì lún xuống. Secondary nền trắng, bóng `0 1px 2px`.
- Ô nhập: bo 12px, viền `border-strong`. Ô tìm kiếm và chip: pill. Segmented (Chi/Thu): pill, mục đang chọn nền vàng.
- Đầu trang Tổng quan: nền peach, bo cong dưới **44px**, hai vòng tròn trắng mờ 14% làm họa tiết; card đầu tiên đè lên khoảng 44px.
- Icon: nét tròn 1.75–2px, vẽ SVG một bộ thống nhất. Không dùng emoji làm icon.
- Chuyển động 150–250ms, chỉ để báo trạng thái. Bi lắc nhẹ khi `hello`, tắt khi `prefers-reduced-motion`.

## Mascot — Bi (heo đất)

Vẽ bằng SVG trong [`prototype/src/a2ui/components/Mascot.tsx`](prototype/src/a2ui/components/Mascot.tsx) (`PiggyBi`). Viền mực `#3B2A4A` dày 2.4 đều mọi mảng.

Màu: thân `#FFB3A1`, tai/mõm `#FF9A85`, chân `#FF6F55`, má `#FF7A66` (55%), xu `#FFC94D` có dấu `₫`.

| Tâm trạng | Dùng ở | Trạng thái |
| --- | --- | --- |
| `hello` | Tổng quan khi còn hóa đơn chờ duyệt | Đã làm |
| `happy` | Tổng quan khi hàng đợi sạch | Đã làm |
| `sleep` | Hàng đợi Duyệt AI trống | Đã làm |
| `sad` | Biên lai lỗi OCR (`failed`) | Chưa làm |
| `celebrate` | Vừa duyệt xong hết hàng đợi, đạt chuỗi | Chưa làm |
| `coin` | Nhắc ghi sổ hằng ngày nhẹ nhàng | Chưa làm |

Giọng của Bi: xưng "mình", gọi "bạn". Chỉ xuất hiện ở lời chào, trạng thái trống và nhắc nhở. **Không** xuất hiện ở bảng giao dịch hay cài đặt.

## Màn hình (web)

Ảnh chụp: [`web-overview.png`](../screens/web-overview.png), [`web-receipts.png`](../screens/web-receipts.png), [`web-transactions.png`](../screens/web-transactions.png), [`web-settings.png`](../screens/web-settings.png).

| Màn | Mục đích | Cấu trúc chính |
| --- | --- | --- |
| **Tổng quan** | Trả lời "mình ổn không?" trong 3 giây | Đầu trang peach + Bi + bong bóng → banner hàng đợi → 4 KPI (dòng tiền ròng, thu, chi, tỷ lệ giữ lại) → biểu đồ 6 tháng + chi theo danh mục → 5 giao dịch gần nhất → thanh hệ thống gọn |
| **Duyệt AI** | Duyệt `draft_ai` bằng 1 chạm | Lọc trạng thái + nút giả lập tải ảnh → trái: hàng đợi `ReceiptJob`; phải: ảnh chứng từ cạnh form (Chi/Thu, số tiền, danh mục, đối tác, thời gian, ghi chú) → "Xác nhận vào sổ (1 chạm)". Lỗi OCR: nút thử lại / nhập tay. Trống: Bi ngủ |
| **Sổ giao dịch** | Tra cứu, sửa | Tìm kiếm + lọc loại/trạng thái/danh mục → "Ghi giao dịch" mở form ngay tại chỗ (không modal) → bảng → chọn dòng mở khung chi tiết bên phải (sửa, xóa, xem chứng từ, nạp lại ảnh từ Drive nếu `cold_drive_only`) |
| **Cài đặt** | Danh mục cá nhân, kho ảnh, Zero-Peek | Danh mục (thêm/xóa, chọn màu) · vòng đời `hot_local → synced → cold_drive_only` + health · lời mời 48h và tài khoản (admin chỉ thấy lời mời/trạng thái, **không** thấy giao dịch) |

Quy tắc nội dung (khớp `SPEC.md`):
- Tổng chi/thu/giữ lại **chỉ tính `confirmed`**. Tổng `draft_ai` hiện riêng, ghi rõ "chưa cộng vào báo cáo".
- Mọi số liệu là của chính người dùng (tenant isolation). Bản mẫu có nhãn "Dữ liệu mẫu · Tháng 12/2026".
- Danh mục bị xóa: giao dịch giữ `category_id = NULL`, hiện "Chưa phân loại".

## Bản đồ A2UI của bản mẫu

Protocol **A2UI v1.0** (`@a2ui/web_core` + `@a2ui/react` 0.17.0). Catalog riêng `https://billbox.ducanhdev2k.dpdns.org/catalogs/billbox/v1/catalog.json` gồm `basicCatalog` + 5 component: `BillBoxShell`, `BillBoxOverview`, `BillBoxReceipts`, `BillBoxLedger`, `BillBoxSettings`.

- **Data model** (`prototype/src/types/billbox.ts`, `BillBoxDataModel`): `activeTab`, `receiptFilter`, `selectedReceiptId`, `selectedTransactionId`, `transactions`, `receiptJobs`, `attachments`, `categories`, `users`, `invites`, `health`…
- **Action** (`prototype/src/a2ui/controller.ts`): `switch_tab`, `select_receipt`, `set_receipt_filter`, `confirm_draft`, `discard_draft`, `simulate_upload`, `retry_receipt_job`, `convert_failed_to_manual`, `add_transaction`, `update_transaction`, `delete_transaction`, `restore_cold_attachment`, `add_category`, `delete_category`, `create_invite`, `revoke_invite`, `toggle_user_status`.
- Khung "A2UI v1.0" ở góc trên phải mở bảng xem các thông điệp `createSurface` / `updateComponents` / `updateDataModel`.

**Lưu ý khi đưa vào `web/` thật:**
- Bản mẫu dùng dữ liệu giả trong bộ nhớ. Bản thật phải gọi `/api/v1/*` (xem `SPEC.md` mục 5) và JWT; hành động `confirm_draft` tương ứng `PATCH /api/v1/transactions/{id}` (`draft_ai` → `confirmed`).
- Chưa quyết: dùng A2UI trong `web/` thật hay viết thẳng React + Tailwind theo token ở trên. Phần **token, bố cục và hành vi** ở file này áp dụng cho cả hai cách. Nếu dùng A2UI, cài gói theo skill `a2ui` (đừng viết theo trí nhớ, đọc README gói đã cài).
- Bản mẫu đóng gói 1 file HTML nên dùng `process.env.NODE_ENV` định nghĩa lúc build; `web/` thật dùng Vite nên bỏ qua bước đó.

## Bản mobile (Android, Capacitor) — việc cần làm tiếp

Mobile là **cùng React app `web/` trong vỏ Capacitor** (`app.ducanh.billbox`), nên làm responsive chứ không viết lại. Bản mẫu đã có sẵn thanh điều hướng đáy (≤ 720px) nhưng **chưa dùng được ở khổ điện thoại**. Chụp ở 390px cho thấy: [`web-at-390px-overview-gap.png`](../screens/web-at-390px-overview-gap.png), [`web-at-390px-ledger-gap.png`](../screens/web-at-390px-ledger-gap.png).

Lỗi đã thấy ở 390px (cần sửa khi làm mobile):
1. Bong bóng của Bi, lưới 4 KPI và banner hàng đợi **tràn ngang** (nội dung rộng hơn màn hình).
2. Bảng Sổ giao dịch bị cắt cột Danh mục / Số tiền.
3. Thanh công cụ (tìm kiếm, chip, nút "Ghi giao dịch") bị đẩy tràn.

Thiết kế mobile đề xuất (chưa dựng, cần xác nhận khi bắt tay làm):

| Phần | Web hiện tại | Mobile đề xuất |
| --- | --- | --- |
| Điều hướng | Sidebar 228px | Thanh tab đáy 4 mục + nút nổi vàng "Quét hóa đơn" (chụp/chọn ảnh) |
| Tổng quan | Đầu peach + 4 KPI một hàng | Đầu peach cố định chiều cao; Bi nhỏ hơn, bong bóng xuống dưới Bi; KPI xếp 2 cột, "Dòng tiền ròng" chiếm cả hàng |
| Duyệt AI | Hai cột (hàng đợi / chi tiết) | Danh sách thẻ → chạm mở **bottom sheet** (bo trên 28px): ảnh chứng từ phía trên, form phía dưới, nút "Xác nhận" dính đáy; vuốt để sang phiếu kế |
| Sổ giao dịch | Bảng + khung chi tiết bên phải | Danh sách thẻ (đối tác, danh mục, số tiền bên phải); chi tiết là bottom sheet; bộ lọc gọn vào một nút "Lọc" |
| Cài đặt | Hai cột | Một cột, các nhóm gập được |
| Mật độ | Hover, bảng | Vùng chạm ≥ 44px, không phụ thuộc hover |

Việc riêng của mobile (từ `SPEC.md`):
- **Android Share Target** (US-08): chia sẻ ảnh chuyển khoản vào BillBox, ảnh mở thẳng vào hàng đợi Duyệt AI.
- Chụp camera / chọn thư viện và nén WebP phía client (US-09, US-10).
- Nhắc ghi sổ hằng ngày bằng thông báo cục bộ (`@capacitor/local-notifications`), lời nhắc dùng Bi `coin`.
- `env(safe-area-inset-*)` cho tai thỏ và thanh điều hướng hệ thống.
- Bổ sung Bi `sad`, `celebrate`, `coin`.

## Kiểm tra trước khi merge giao diện

- Chữ thân ≥ 15px, nhãn ≥ 12px, tương phản chữ thường ≥ 4.5:1 (chữ trắng chỉ trên `accent`/ nền đậm).
- Không có cuộn ngang ở 390px, 768px, 1280px.
- Mỗi nút/ô có trạng thái hover, focus, disabled, loading, lỗi; có trạng thái trống.
- Chạy công cụ kiểm tra của skill `impeccable` (`impeccable detect --json <file>`) không còn cảnh báo chưa giải thích.
- Dùng được bằng bàn phím; focus nhìn thấy rõ.
