# ADR-0044: Công phép P và giới hạn công tháng

- Status: `Accepted`
- Date: `2026-10-22`
- Deciders: Người sở hữu sản phẩm, yêu cầu P là ngày phép được tính 1 công và tổng không vượt công tối đa tháng.
- Supplements: ADR-0039, ADR-0043.
- Related source of truth: [Yêu cầu](../product/leave-attendance-requirements.md), [Contract](../architecture/leave-attendance-contract.md).

## Decision

**Đã chốt:** với mẫu HR tháng, ký hiệu P (không phân biệt hoa thường) là ngày phép tính 1 công. Cột K của mẫu đã tính phép, cột M đã gồm K; không cộng số P lần nữa vào M. Giữ nguyên giá trị M nhập để truy vết. Công hiệu lực bằng min(tổng HR đã gồm phép, Công chuẩn B2). Không tự trừ ngày phép khỏi cột số nghỉ P của bảng, không đổi muộn/sớm hoặc giờ quẹt.

Đọc giới hạn theo từng workbook/tháng từ giá trị cache B2, không cố định 26 hoặc dùng công dự kiến loại ngày lễ. B2 phải là số lớn hơn 0 và không vượt số ngày trong tháng; thiếu/sai/chưa có cache thì từ chối preview, không đoán. Phạm vi này không quy định lại P/2, K/2, hạn mức phép, chế độ lương hoặc mẫu Chi Tiet cũ.

Xem trước và kết quả đã nhập cùng áp dụng giới hạn. Khi HR sửa tổng công, API từ chối giá trị vượt giới hạn; các chỉ số khác giữ validation cũ. Override được lưu riêng và giữ khi nhập lại; nếu giới hạn nguồn mới thấp hơn override cũ, kết quả hiển thị vẫn kẹp giới hạn nhưng giữ số đã sửa và audit để đối chiếu. Trả về nguồn HR dùng số sau giới hạn.

## Rollout và kiểm chứng

Không migration. Thêm metadata giới hạn vào snapshot và record đầu tháng cho nguồn đã kiểm tra theo SHA-256/dòng tổng đã ghép, backup trước cập nhật và audit, tăng version để ngăn ghi đè từ form cũ. Không tự ghép/import người còn thiếu. Nguồn Excel, M gốc và giờ quẹt giữ nguyên. Nguồn cũ chưa bổ sung metadata giữ cách đọc cũ cho đến khi đọc lại đúng workbook; không suy đoán giới hạn.

Test phép đã bao gồm không cộng trùng, nguồn vượt trần, giới hạn khác nhau theo file, B2 thiếu/sai, override/reset/nhập lại và API authorization hiện hành. UI giải thích P, hiển thị giới hạn, input max và kiểm desktop/mobile.
