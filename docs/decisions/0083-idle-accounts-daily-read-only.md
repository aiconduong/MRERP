# ADR-0083: Tài khoản quảng cáo không chạy chỉ được đọc một lần mỗi ngày

- Status: `Accepted`
- Date: `2026-11-17`
- Deciders: Người dùng chốt ngày 17/11/2026: tài khoản không chạy chỉ đọc 1 lần/ngày; tài khoản chạy lại phải tự quay về nhóm đang chạy.
- Related source of truth: [Facebook campaigns contract](../architecture/facebook-campaigns-contract.md), [ADR-0061](0061-selective-cpqc-five-slots.md), [ADR-0078](0078-cpqc-request-budget.md)
- Related open decision: `Không có`
- Supersedes: `Không có`
- Superseded by: `Không có`
- Status rationale: Team EDU có 129 tài khoản nhưng chỉ khoảng 16 tài khoản có chi tiêu. Trong 13–16/11, 951/1.462 lượt đọc Meta (65%) dành cho tài khoản không chạy; 451 lượt trong đó là lượt "kiểm tra lại hôm qua", lặp lại việc lượt xoay vòng đã làm.

## Decision

- Tài khoản ở nhóm `rotation` (đủ 7 ngày có số đã công bố và không có chi tiêu trong 7 ngày) không còn nằm trong lượt `daily_audit` đọc lại hôm qua.
- Nhóm này vẫn được đọc mỗi ngày đúng một lần ở khung xoay vòng của nó. Lượt đó đọc cả hôm qua và hôm nay, nên không mất chi phí phát sinh muộn của hôm qua.
- Khi lượt xoay vòng thấy có chi tiêu, `inventory` xếp tài khoản sang nhóm `recent_spend`. Từ lượt sau, tài khoản được đọc ở mọi khung giờ và được kiểm tra lại hôm qua như trước.
- Tài khoản `unknown_history` và `recent_spend` giữ nguyên cách đọc cũ.

## Consequences

- Giảm khoảng 30% tổng số lượt đọc Meta (theo số liệu 13–16/11). Lượt lấy số ngắn hơn và ít chạm giới hạn hơn.
- Một tài khoản cũ bắt đầu chạy lại được phát hiện chậm tối đa khoảng một ngày (đến khung xoay vòng kế tiếp của nó). Chi phí không mất, nhưng có thể về muộn tối đa một ngày.
- Rollback: đặt lại image worker trước đó.
