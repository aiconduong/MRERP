---
name: "MRERP"
description: "Giao diện sáng kiểu phần mềm doanh nghiệp cho MRERP và MRECRM."
colors:
  primary: "#0F766E"
  primary-hover: "#0C6760"
  canvas: "#F3F5F8"
  surface: "#FFFFFF"
  surface-2: "#F9FAFB"
  ink: "#101828"
  ink-2: "#475467"
  ink-3: "#98A2B3"
  line: "#EAECF0"
  line-2: "#D0D5DD"
  success: "#059669"
  warning: "#D97706"
  danger: "#B91C1C"
  info: "#0EA5E9"
typography:
  body:
    fontFamily: "Geist, system-ui, sans-serif"
    fontSize: "14px"
    lineHeight: 1.5
rounded:
  control: "8px"
  card: "12px"
components:
  button-primary:
    backgroundColor: "{colors.primary}"
    textColor: "#FFFFFF"
    rounded: "{rounded.control}"
    height: "36px"
---

# Design System: MRERP

Nguồn chuẩn là mã trong `apps/mrerp/frontend/src`. Tài liệu này tóm tắt; khi lệch, theo mã.

## Overview

Công cụ làm việc hằng ngày: dễ quét, nhiều dữ liệu, ít trang trí. Chữ trên màn hình là tiếng Việt, ngắn; màn hình chỉ có số và nhãn, không viết đoạn giải thích.

## Colors

Số ở trên là giao diện **Basic**, sáng. Người dùng tự chọn ở nút bánh răng:

| Lựa chọn | Giá trị | Nơi định nghĩa |
|---|---|---|
| Kiểu | Basic, Invenza, Nexora | `theme/appearance.ts`, `theme/skins.css` |
| Màu | Gốc, Vàng đen (`#FEC90A`), Xanh biển (`#2563EB`) | như trên |
| Nền | Sáng, Tối, theo hệ thống | `theme/tailwind.css`, `theme/skins.css` |

- Màn hình mới dùng token (`canvas`, `surface`, `ink`, `line`, `primary`…), không tự chọn mã hex.
- Màu trạng thái luôn đi kèm chữ.
- Hiệu ứng theo mùa (`components/effect.ts`, `theme/winter.css`) là lớp phủ, không phải màu của hệ thống.

## Typography

Geist, nội dung 14px. Invenza dùng Inter. Tiêu đề chữ thường, đậm vừa; không dùng chữ nén hay in hoa toàn bộ.

## Layout

- Menu trái 242px, thu gọn 56px; thanh trên 56px (48px trên điện thoại).
- Dưới 768px có thanh tab ở đáy; 768px và 1024px là hai mốc chính (`App.tsx`).
- Cài được như ứng dụng (PWA) trên điện thoại.

## Shapes

Nút và ô nhập bo 8px, thẻ 12px. Invenza 10/16px, Nexora 8/14px.

## Components

Dùng lại đồ có sẵn trước khi viết mới:

| Cần | Dùng |
|---|---|
| Nút, thẻ, tiêu đề trang, số liệu, nhãn, avatar, chuyển đoạn, trạng thái trống, thông báo | `ui/kit.tsx` |
| Ô chọn, menu thả | `ui/select.tsx` |
| Ô chọn có tìm | `ui/combobox.tsx` |
| Thẻ lọc | `ui/FilterCards.tsx` |
| Icon | `components/AppIcon.tsx` |

- Nút: cao 28, 32, 36 (mặc định), 40px; kiểu `primary`, `dark`, `secondary`, `ghost`, `danger`, `danger-soft`.
- Khung chi tiết là lớp phủ bên phải, có nền mờ.
- Stack: Tailwind v4, Preline, Radix Select, Base UI Combobox, Tiptap.

## Do's and Don'ts

- Có đủ trạng thái đang tải, trống, bị từ chối, lỗi.
- Giữ tên truy cập và focus bằng bàn phím.
- Không vẽ lại logo MR ECOM.
- Ẩn nút không phải là chặn quyền.
- Đổi giao diện: cho người dùng xem trước rồi mới làm tiếp.
