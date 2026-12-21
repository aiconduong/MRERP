# ADR-0159: Sao một ví một số dư: mở ví 100 sao, mỗi tháng +50; "Ngôi sao tháng"

- Status: `Accepted`
- Date: `2026-12-16`
- Deciders: Người dùng, 16/12/2026: "nhận + tặng = 100 sao, mỗi cái 50 (nhưng tại sao không làm chỉ có 1 ví thôi, số là chung, như kiểu ngân hàng ấy)"; chọn "Mỗi tháng cộng thêm 50 sao" và đổi "Ghi nhận nhiều nhất" thành "Ngôi sao tháng" theo số sao nhận trong tháng.
- Related source of truth: [ADR-0151](0151-two-star-wallets-and-bill-redemption.md), [ADR-0158](0158-feed-rail-newest-codes-top3-stars.md)
- Related open decision: `Không có`
- Supersedes: phần hai ví (ví tặng 50 sao/tháng về đủ, ví nhận) của ADR-0151. Luồng đổi quà bằng bill của ADR-0151 giữ nguyên.
- Superseded by: `Không có`
- Status rationale: Người dùng yêu cầu trực tiếp. Không đổi quyền: ai đang có quyền Đổi thưởng vẫn dùng như cũ.

## Decision

1. **Một ví, một số dư**:
   - Mỗi người có một ví sao. Số dư là tổng sổ sao.
   - Tặng sao chuyển sao từ số dư của mình sang người nhận: sổ ghi `gift_sent` (âm) cho người tặng và `gift` (dương) cho người nhận.
   - Đổi quà giữ sao từ cùng số dư đó, như ADR-0151.
   - Mỗi lần vẫn tặng tối đa `max_per_gift` sao (5). Không tặng quá số dư.
2. **Sao mở ví và sao hằng tháng**:
   - Mở ví được cộng một lần `opening_stars` (100).
   - Mỗi tháng sau tháng mở ví được cộng `monthly_give` (50).
   - Chỉ người đang làm việc (Thử việc/Chính thức) được cộng.
   - Ví mở khi người đó vào màn Đổi thưởng, tặng sao, đổi quà, hoặc khi HR/CEO xem danh sách ví.
   - Lệnh `grant_star_allowance --commit` mở sẵn ví cho mọi người đang làm. Lệnh chạy lúc deploy.
   - Tháng nào chưa cộng thì lần mở sau cộng bù. Mỗi dòng sổ có khóa riêng nên không cộng trùng.
3. **Cài đặt** (HR/CEO): Sao mở ví, Cộng mỗi tháng, Tối đa mỗi lần tặng, 1 sao bằng (đ).
4. **"Ngôi sao tháng"**:
   - Khối cột phải Bảng tin đổi tên từ "Ghi nhận nhiều nhất".
   - Xếp 3 người nhận nhiều sao nhất trong tháng, gồm sao đồng nghiệp tặng và sao HR/CEO thưởng.
   - Không tính sao mở ví và sao hằng tháng.
   - Vẫn bỏ MRE0/MRE001/MRE002.

## Consequences

- Bảng mới `rewards_domain_starwallet` (tháng mở ví) và cột `opening_stars` (`schema/erp-star-one-wallet.sql`).
- Trước ngày 16/12/2026, prod chưa có dòng sổ sao nào. Không phải chuyển số dư cũ.
- ERP backend: `rewards_domain/wallets.ts`, `redemption.ts`, `models.ts`, lệnh `grant_star_allowance`. Frontend: `StarWallets.tsx`, `RewardsWorkspace.tsx`, `FeedWorkspace.tsx`.
- API `rewards/wallet/` trả `wallet` (số dư, đang giữ, tiền, cộng mỗi tháng, ngày cộng tới). `receive`/`give` giữ tạm cho màn cũ.
