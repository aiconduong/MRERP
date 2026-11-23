---
name: verification-before-completion
description: Verify evidence before declaring an MRERP/MRECRM implementation or bug fix complete. Kiểm bằng chứng trước khi báo xong. Use at handoff of changed work, not for ordinary questions or read-only exploration.
---

# Kiểm bằng chứng trước khi báo xong (MRERP)

Bản chuyển thể từ Superpowers (MIT, xem `LICENSE`). Bằng chứng phải đỡ đúng câu mình khẳng định.
Điều kiện đạt/không đạt ở `docs/04-tieu-chi-nghiem-thu.md`; chiến lược test ở
`docs/testing/test-strategy.md`. Chỉ đọc phần liên quan, không đọc lại toàn bộ tài liệu.

## Chọn điều cần chứng minh

1. Hành vi nào đã đổi, tiêu chí nghiệm thu nào nằm trong phạm vi.
2. Tách riêng: code, test tự động, kiểm trên trình duyệt, đo hiệu năng.
3. Chọn phép kiểm nhỏ nhất có thể bác bỏ từng khẳng định.
4. Dùng lại bằng chứng nếu nó đã chạy trên code và môi trường cuối cùng.
5. Chạy lại khi có sửa sau đó, có lỗi, hoặc đổi môi trường.

## Đối chiếu loại thay đổi

| Thay đổi | Bằng chứng cần có |
|---|---|
| Sửa hành vi | Test hồi quy liên quan + đường lỗi gốc |
| Giao diện (React) | `npm run build` đạt + mở bằng preview (`.claude/launch.json`), thao tác và xem kết quả |
| Ghi dữ liệu | Đọc lại kết quả đã lưu + hành vi khi lỗi |
| Quyền / endpoint nhạy cảm | Được phép, thiếu capability, ngoài scope, redaction, account/employment không hợp lệ |
| Luồng duyệt (approval_domain) | Đúng thứ tự bước, đúng người ở mỗi bước, bước bị bỏ qua có lý do |
| Hiệu năng | Đo trước/sau cùng dữ liệu, cùng môi trường |
| Tài liệu, ADR, skill | `python scripts/check_docs.py`, link, metadata, diff |

Đọc [evidence boundaries](references/evidence.md) khi bằng chứng chỉ một phần, từ lần chạy trước,
hoặc khác môi trường đang khẳng định.

## Thu bằng chứng

- Chạy lệnh tới hết; đọc exit code và tóm tắt.
- Đọc lỗi, test bị skip, cảnh báo ảnh hưởng kết luận.
- Server khởi động được không phải là kết quả đạt.
- Ảnh chụp chỉ chứng minh thứ đang hiện, không chứng minh dữ liệu đã lưu.
- HTTP 200 không chứng minh bàn phím hay cuộn trang chạy đúng.
- Lỗi do tương tác người dùng thì kiểm lại đúng tương tác đó trên trình duyệt.
- Chỉ dùng dữ liệu giả hoặc DB QA riêng; không thử trên dữ liệu production.

## Xem trạng thái cuối

- `git diff --check` và xem lại diff so với phạm vi được giao.
- Tách thay đổi có sẵn từ trước (worktree đang có nhiều file đã sửa) khỏi thay đổi của task này.
- Không reset/revert việc của task khác để có kết quả sạch.
- Nêu rõ giới hạn còn lại, không giấu trong con số test đạt.

## Bàn giao (tiếng Việt, ngắn)

Nêu thay đổi, mục đích, phép kiểm đã chạy thật, và chỗ còn hở. Dùng số liệu thật, không bịa.
Phân biệt rõ:

- Đã làm và đã kiểm trong phạm vi nói trên.
- Đã làm, còn phép kiểm X chưa chạy được / bị chặn.
- Chỉ điều tra, chưa sửa.

Không tự commit, push, mở PR khi người dùng chưa yêu cầu (xem `CONTRIBUTING.md`).
Skill này không lặp lại quy trình TDD, đo trình duyệt hay load test; chỉ gọi các skill đó khi task cần.
