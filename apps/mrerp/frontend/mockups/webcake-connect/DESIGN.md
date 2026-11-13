---
name: Webcake Connect Mockup
description: Luồng gắn cấu hình có sẵn cho page; danh sách CRM chỉ đọc.
colors:
  primary: "#ffce00"
  canvas: "#fcfcf9"
  surface: "#ffffff"
  ink: "#20211d"
  border: "#dedfd7"
  muted: "#62665b"
typography:
  headline:
    fontFamily: "Lexend, sans-serif"
    fontSize: "30px"
    lineHeight: 1.3
    letterSpacing: "-0.03em"
  body:
    fontFamily: "Lexend, sans-serif"
    fontSize: "13px"
rounded:
  control: "5px"
spacing:
  control-y: "8px"
  control-x: "12px"
components:
  button-primary:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.ink}"
    rounded: "{rounded.control}"
    padding: "8px 12px"
---

# Design System: Webcake Connect Mockup

## Overview

**Creative North Star: "CRM Operate đơn giản"**

Màn hình Webcake minh họa việc tạo page và gắn cấu hình có sẵn của nhân sự, với điều kiện Hoàn thành form / Tất cả form. Shell CRM Operate dùng nền trắng ngà, điểm nhấn vàng và danh sách trang chỉ đọc. Tài liệu này chỉ áp dụng cho mockup Webcake Connect; không thiết lập nhận diện mới cho MRERP.

**Key Characteristics:**

- Danh sách là nội dung chính.
- Vàng đánh dấu hành động và mục đang chọn.
- Page gắn cấu hình API đã thiết lập sẵn.

## Colors

Vàng tươi dành cho nút chính và điều hướng đang chọn. Nền trắng ngà, mặt bảng trắng, chữ tối và đường phân cách nhạt giữ mật độ thông tin rõ ràng. Xanh, vàng nhạt và đỏ nhạt phân biệt trạng thái đã ghi nhận, cần kiểm tra và bị loại.

## Typography

Lexend với fallback sans-serif. Nội dung chính 13px; nhãn bảng và chú thích 11px. Tiêu đề trang giảm từ 30px xuống 25px trên mobile. Số trong bảng dùng tabular numerals.

## Layout

Desktop có header 66px, sidebar 190px và vùng nội dung padding 30px 32px. Breakpoint 750px chuyển sidebar thành dải điều hướng ngang, header 52px và nội dung padding 22px 14px. Bảng kết nối vừa chiều rộng mobile bằng cách ẩn cột thao tác cuối; bảng đơn hàng giữ vùng cuộn ngang. Drawer rộng tối đa 490px và không vượt viewport.

## Elevation & Depth

Các mặt phẳng phân cách bằng viền, không dùng shadow trang trí. Backdrop drawer dùng lớp phủ `#171d1a55` để giữ ngữ cảnh phía sau.

## Shapes

Control và khung bảng bo nhẹ; drawer cạnh thẳng áp sát cạnh phải. Trạng thái là nhãn chữ nhỏ có nền dịu, không chỉ dựa vào màu.

## Components

Nút chính vàng, control tối thiểu cao 38px; nút điều hướng cao 44px. Focus có outline 2px màu `#826400`, offset 3px. Bảng là thành phần cấu trúc chính; không có hệ card độc lập. Drawer chỉ chứa chi tiết đơn hoặc preview trang. Màn hình đầu tạo page và gắn cấu hình có sẵn; đơn đầu tiên làm page xuất hiện trong Trang nhận đơn. CRM có Thống kê và Quản lý đơn hàng. Tài liệu này không thay thế CSS của `CRMAdsLedger` được tái sử dụng.

## Do's and Don'ts

### Do

- Giữ tên và nội dung thao tác bằng tiếng Việt.
- Giữ focus bàn phím rõ và số liệu dạng tabular.
- Giữ nhãn mô phỏng và phân biệt màn hình Webcake đề xuất với sản phẩm thật.

### Don’t

- Không trình bày mô phỏng như tích hợp production.
- Không mở rộng các token này thành quy chuẩn toàn MRERP.
