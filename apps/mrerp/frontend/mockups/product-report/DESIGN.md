---
name: MRECRM product report mockup
description: Isolated proposal preserving the incumbent CRM ledger design
colors:
  ink: "#11110f"
  muted: "#686863"
  line: "#deded7"
  yellow: "#ffc400"
  paper: "#fbfbf8"
  mineral: "#f5f5f1"
  unassigned-ink: "#725300"
  mapping-status: "#fff4c2"
typography:
  headline:
    fontFamily: "Barlow Condensed, sans-serif"
    fontSize: "32px"
  body:
    fontFamily: "DM Sans, sans-serif"
    fontSize: "14px"
    lineHeight: 1.5
  order-detail:
    fontFamily: "DM Sans, sans-serif"
    fontSize: "12px"
rounded:
  control: "5px"
  dialog: "6px"
spacing:
  compact: "8px"
  control: "12px"
---

# Design System: Product report mockup

## Overview

**Creative North Star: "Operate"**

Đề xuất cục bộ giữ hệ CRM hiện có: thanh thương hiệu đen, điểm nhấn vàng và bảng số liệu dày. Tài liệu mô tả implementation mockup, chưa phê duyệt hệ thiết kế production. Nguồn token: `../../src/crm/crm-app.css`; điều chỉnh cục bộ: `style.css`.

## Colors

Vàng đánh dấu điều hướng đang chọn; paper và mineral phân biệt bề mặt và vùng lọc. Ink dùng cho dữ liệu, muted cho nhãn phụ, line cho đường phân cách. Màu tỷ lệ CPQC kế thừa bảng CRM và chỉ minh họa trong bản mẫu.

Amber unassigned-ink đánh dấu đơn chưa gán sản phẩm; mapping-status làm nền thông báo sau thao tác gán, đi kèm chữ mô tả để trạng thái không chỉ phụ thuộc màu.

## Typography

Barlow Condensed dành cho tiêu đề; DM Sans cho thao tác và bảng. Nhãn bộ lọc nhỏ, số liệu thẳng cột; giữ định dạng số tiếng Việt và đơn vị VND.

## Layout

Desktop dùng sidebar 180px và nội dung linh hoạt. Mỗi sản phẩm gồm bốn dòng chỉ số; cột định danh, chỉ số và tổng kỳ đứng trước các ngày. Bảng cuộn trong vùng riêng. Dưới 700px, sidebar nhường chỗ cho hai nút Thống kê / Quảng cáo; bộ lọc chia hai cột, tab cuộn ngang và bảng giữ cấu trúc sổ số liệu.

## Elevation & Depth

Bề mặt chính dùng nền và đường viền mảnh. Dialog dùng backdrop tối để tách chi tiết khỏi bảng; không thêm hiệu ứng trang trí cho số liệu.

## Shapes

Điều khiển và khung bảng bo nhẹ theo token control; dialog dùng token dialog. Tab phẳng với gạch chân vàng cho trạng thái chọn.

## Components

Ba tab là Tổng hợp MKT, Tổng hợp sản phẩm và Xếp hạng & hiệu suất. Quảng cáo là điều hướng riêng đến bảng chi phí cũ. Không bổ sung một bộ “Cách xem” trùng lặp.

Giữ nguyên `CRMAdsLedger` và `CRMProductCosts`. Ô có thể mở chi tiết dùng gạch chân chấm; hover chuyển thành nét liền. Focus dùng viền rõ; dialog trả focus về phần tử mở khi đóng. Nhãn dữ liệu minh họa luôn hiện trong chrome.

Chọn số đơn/doanh số mở dialog đơn nguồn với 20 đơn/trang. Bảng chi tiết dùng cỡ chữ order-detail, giữ cột sản phẩm/combo, PHP, ship và VND trong vùng cuộn ngang trên mobile. Nhóm chưa gán đứng cuối ledger; thao tác tìm/chọn/áp dụng sản phẩm nằm tại đơn cần xử lý. Việc gán chỉ tồn tại trong bộ nhớ mockup và không đổi tổng hay CPQC.

## Do's and Don'ts

- **Do** giữ logo MR ECOM, màu và mật độ bảng của CRM hiện có.
- **Do** giữ đường đến Quảng cáo trên cả desktop và mobile.
- **Don't** coi fixture, màu tỷ lệ hoặc tương tác mẫu là policy nghiệp vụ production.
- **Don't** áp dụng tài liệu cục bộ này làm hệ thiết kế toàn MRERP.
