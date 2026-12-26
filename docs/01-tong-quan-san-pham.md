# 01 — Tổng quan sản phẩm

## MRERP là gì

**Đã chốt.** MRERP là điểm vào và không gian làm việc chung cho toàn bộ nhân sự MRE: một danh tính đăng nhập, một nguồn chuẩn về nhân sự, giao diện nhất quán, các product liên kết qua API, event, snapshot và UUID. Thống nhất không có nghĩa gom mọi code và database vào một ứng dụng.

Vấn đề cần giải quyết: việc, thông báo và quy trình nằm rải ở tin nhắn và bảng tính; dữ liệu nhân sự dễ bị tạo lặp; quyền khác nhau theo hành động, bản ghi, phạm vi và trường chứ không chỉ theo menu.

## Dành cho ai

**Đã chốt.** Mọi nhân sự MRE có tài khoản. Có tài khoản không tự cấp quyền vào CRM, ASSETCONTROL, Kanban hay quản trị.

| Người dùng | Phạm vi |
|---|---|
| Staff | Không gian cá nhân, việc được giao, công và phép, quyền lợi |
| Captain | Staff, thêm điều phối nhóm nhỏ theo capability |
| Leader | Quản lý Team, giao việc, theo dõi, duyệt trong phạm vi được giao |
| CEO | Toàn công ty |
| HR | Nhân sự, nghỉ phép, tuyển dụng theo capability |
| Sales, Marketing/Ads | CRM theo shop, kênh, Team và field policy |
| Kế toán | Giá, phí, thanh toán, đối soát; chỉ nhận PII cần thiết |

**Chưa quyết định.** Ranh giới Captain/Leader/Manager và người được vào Admin Panel.

## Các product

| Thành phần | Sở hữu | Trạng thái |
|---|---|---|
| MRERP Core | Employee, Team, employment status, capability, Task, phê duyệt, nghỉ phép và chấm công, ghi nhận và thưởng, tuyển dụng, tài liệu | **Đã chốt** |
| MRECRM | Customer, Order, Product, Channel, connector, FFM, đối soát, báo cáo | **Đã chốt** về ranh giới |
| ASSETCONTROL | Resource, Grant, Vault, audit tài nguyên; repository riêng | **Đã chốt** |
| MKTLogin | Công cụ bên ngoài chạy tài khoản Marketing; không clone, không đưa MKT City vào | Đích tích hợp **Đã chốt** (ADR-0014), contract **Chưa quyết định** |
| MREKANBAN | Board và view cho Task của MRERP, tham chiếu `task_uuid` | Chuyển tiếp **Đã chốt**; tương lai **Chưa quyết định** |
| Identity | Credential và đăng nhập | ERP và CRM dùng đăng nhập chung của ERP (ADR-0069); Identity Provider ngoài **Chưa quyết định** |

**Đã chốt.** Hiện chỉ CEO và Leader được cấp quyền ASSETCONTROL. Không gửi password, cookie, token, OTP, khóa hay nội dung Vault sang MRERP.

## Năm nguyên tắc

1. MRERP là nguồn chuẩn của Employee, Team và Task.
2. Product sở hữu dữ liệu tự kiểm quyền ở máy chủ.
3. Product không đọc database của nhau.
4. Dashboard không gọi CRM hay ASSETCONTROL khi tải trang.
5. Prototype chỉ minh họa giao diện.

Tiếp theo: [02 — Yêu cầu sản phẩm](02-yeu-cau-san-pham.md). Thuật ngữ: [glossary](glossary.md).
