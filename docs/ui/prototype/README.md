# Bản mẫu giao diện web (A2UI v1.0)

Bản mẫu bấm thử được của hướng **Heo đất Bi**, dùng làm tài liệu sống cho giao diện. **Không phải code production** — dữ liệu là giả trong bộ nhớ, không gọi API.

Nguồn thiết kế: [`../design-direction.md`](../design-direction.md).

- File chạy sẵn: [`billbox-web-a2ui-v1.html`](billbox-web-a2ui-v1.html) (mở bằng trình duyệt; cần mạng để tải font Google Fonts, mất mạng sẽ dùng font hệ thống).
- Thêm `#receipts`, `#transactions`, `#settings` sau địa chỉ để mở thẳng từng màn.

## Chạy lại / sửa

Cần Node 20+. Chạy trong thư mục này (nằm ngoài `web/` và `backend/`, không ảnh hưởng build chính):

```powershell
npm.cmd install
npm.cmd run all      # typecheck + kiểm thử luồng A2UI + build + đóng gói HTML
```

`npm.cmd run pack` ghi `billbox-web-a2ui-v1.html` ngay trong thư mục này (đặt `PROTOTYPE_OUT_DIR` để ghi nơi khác). Mỗi lần đổi giao diện, chạy lại và commit file HTML mới.

## Cấu trúc

```text
src/
  a2ui/controller.ts       # Message processor, các action, dữ liệu mẫu đi qua updateDataModel
  a2ui/components/         # BillBoxShell, Overview, Receipts, Ledger, Settings, Mascot (Bi), Icons
  data/mockBillBox.ts      # Dữ liệu mẫu tiếng Việt khớp GLOSSARY.md / SPEC.md
  types/billbox.ts         # Kiểu dữ liệu (số tiền VND nguyên dương)
  styles.css               # Token màu, chữ, hình khối (tiền tố --bb-*)
scripts/                   # build-bundle, pack-html (1 file HTML nén gzip), smoke-test
```

## Giới hạn đã biết

- Chưa dùng được ở khổ điện thoại (xem mục mobile trong `design-direction.md`).
- Chỉ có Bi `hello` / `happy` / `sleep`.
- Mở khung "A2UI v1.0" để xem thông điệp protocol; đây là công cụ cho dev, bản thật có thể bỏ.
