---
name: test-driven-development
description: Use before implementing new behavior or fixing a behavioral bug in MRERP Core or MRECRM that needs a regression test (Django backend, React frontend, Playwright). Viết test hồi quy trước khi sửa lỗi hoặc thêm hành vi. Excludes ordinary questions, source exploration, and documentation-only edits.
---

# Test-driven development cho MRERP

Bản chuyển thể từ Superpowers (MIT, xem `LICENSE`). Chứng minh lỗi bằng test trước, rồi mới sửa.
Quy tắc dự án ở `AGENTS.md`; điều kiện đạt ở `docs/04-tieu-chi-nghiem-thu.md`;
chiến lược test ở `docs/testing/test-strategy.md`. Skill này không thay hai tài liệu đó.

## Chọn đúng test hồi quy

1. Xác định product sở hữu dữ liệu (MRERP Core, MRECRM…) trước khi chọn chỗ đặt test.
2. Đọc code bị ảnh hưởng và test hiện có của module (`<domain>/tests.py`, `test_*.py`, `apps/mrerp/frontend/e2e/*.spec.ts`).
3. Gọi tên lỗi người dùng thấy, hoặc hành vi mới được duyệt (ADR, source of truth).
4. Gọi tên lỗi production nào sẽ làm test này đỏ.
5. Chọn tầng thấp nhất chạm tới lỗi thật:
   - Quy tắc nghiệp vụ, luồng duyệt, quyền: test Django ở backend.
   - Hiển thị, focus, bàn phím, deep link: Playwright E2E.
6. Dùng fixture/dữ liệu giả có sẵn; test kết quả quan sát được, không test thứ tự gọi hàm nội bộ.

## Endpoint nhạy cảm (bắt buộc theo AGENTS.md §7)

Tối thiểu có test cho: được phép; thiếu capability; ngoài scope (Team khác); field bị ẩn (redaction);
account/employment không hợp lệ (khoá, nghỉ việc). Server phải fail-closed; frontend không phải hàng rào.

## Đỏ

- Viết test trước khi sửa code production; chạy và đọc lý do đỏ.
- Thiếu thư viện, fixture hỏng, lỗi cú pháp không tính là đỏ.
- Test đã xanh sẵn: kiểm lại xem nó có chạm tới lỗi được báo không.
- Không nới assertion đúng để code hiện tại qua.

## Xanh

- Sửa nhỏ nhất đủ đạt hành vi, trong phạm vi được duyệt.
- Chạy lại test hồi quy và test liên quan của cùng module.
- Chỉ mock ranh giới ngoài (Meta, Google, Webcake, Identity Provider, WhatsApp), không mock hành vi đang test.
- Không thêm nhánh production chỉ để chiều mock.

## Lệnh thường dùng

```powershell
.venv\Scripts\python.exe apps/mrerp/backend/manage.py test approval_domain
```

```powershell
.venv\Scripts\python.exe apps/mrecrm/backend/manage.py test crm_domain
```

```powershell
cd apps/mrerp/frontend; npm run build; npx playwright test e2e/official-requests.spec.ts
```

Đổi tên module/spec theo task. Kiểm lại lệnh trong `docs/testing/test-strategy.md` nếu môi trường khác.

## Code đã có sẵn hoặc đang sửa song song

- Không xoá code của người dùng để làm đúng nghi thức test-first.
- Nếu code đã viết trước, nói rõ test được viết sau.
- Không revert checkout dùng chung để dựng lại trạng thái đỏ.

Đọc [test design](references/test-design.md) khi cần chọn tầng, xử lý mock hoặc đường lỗi dữ liệu/UI.

## Giới hạn

- Sửa tài liệu thì chạy `python scripts/check_docs.py`, không cần TDD ứng dụng.
- Không cài thêm test runner; dùng Django test và Playwright có sẵn.
- Tái hiện lỗi không cho phép đổi quy tắc nghiệp vụ hay quyền chưa chốt.
- Không chạy được môi trường test thì nói rõ đỏ/xanh chưa kiểm được.
- Không ghi quan sát tay là kết quả test tự động.

## Bàn giao

Nêu test hồi quy, vì sao nó đỏ, và kết quả cuối. Bước verification-before-completion dùng lại bằng chứng này.
