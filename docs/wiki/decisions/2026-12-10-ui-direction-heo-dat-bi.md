# 2026-12-10 — Hướng giao diện "Heo đất Bi" (chỉ sáng) cho web, rồi mobile

## Bối cảnh

Bản khung Phase 0 (`web/src/App.tsx`) chỉ là khung tối màu với thẻ health lớn. Cần một hướng giao diện chung cho web và Android (Capacitor), nhẹ nhàng như app B4 Badminton nhưng vẫn rõ ràng ở màn tiền.

## Đã xem xét

- Tham khảo app tài chính web: Monarch Money, Ramp, Lunch Money, Actual Budget, Wise → lấy ý: hàng đợi cần xử lý, chia đôi duyệt hóa đơn cạnh ảnh, bảng số liệu đều hàng.
- 4 hướng "bay bổng" dựng bản mẫu: **A** Heo đất Bi (cam đào, mascot, nút nổi 3D), **B** Sổ tay dán (giấy kẻ ô, phiếu dán), **C** Bento pop (ô màu, viền đậm), **D** Nhiệm vụ & chuỗi ngày (cấp độ, XP).
- Bản đầu tiên tông xanh thông có giao diện tối → bị đánh giá chưa hợp ý.

## Quyết định

- Chọn **A**. Giữ **D** (chuỗi ngày, nhiệm vụ nhẹ) làm khả năng bổ sung sau, chưa làm.
- **Chỉ giao diện sáng**, bỏ hẳn giao diện tối.
- Chữ **Be Vietnam Pro** (nội dung, số) + **Baloo 2** (tiêu đề, số lớn); bỏ font đơn cách ở số tiền; chữ thân ≥ 15px, nhãn ≥ 12px.
- Chữ trên nền cam đào dùng màu mực, không dùng chữ trắng (không đủ tương phản).
- Màn tiền giữ phẳng; mascot Bi chỉ ở lời chào, trạng thái trống, nhắc nhở.
- Mobile là cùng app React trong vỏ Capacitor, làm responsive (bottom nav, bottom sheet), không viết riêng.

## Hệ quả

- Spec chi tiết ở `docs/ui/design-direction.md`; bản mẫu chạy được ở `docs/ui/prototype/`.
- Bản mẫu mới kiểm tra ở khổ web; ở 390px còn tràn ngang, đã liệt kê trong tài liệu để làm khi tới bản mobile.
- Chưa quyết có dùng A2UI trong `web/` thật hay không (bản mẫu dùng A2UI v1.0 để thử). Token và bố cục không phụ thuộc quyết định này.
