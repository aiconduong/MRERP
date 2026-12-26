# MRERP Platform

Nền tảng làm việc chung của MRE: MRERP Core và MRECRM trong cùng repository, ranh giới riêng.

Repository: [aiconduong/MRERP](https://github.com/aiconduong/MRERP)

## Cấu trúc

```text
apps/mrerp/frontend   Giao diện ERP + CRM (React, Vite, TypeScript)
apps/node-backend     Máy chủ ERP, CRM, việc nền, bộ đọc (Node, Fastify)
apps/*/backend        Django cũ, không còn chạy
docs/                 Tài liệu và quyết định
ops/, scripts/        Đưa lên máy chủ, kiểm tra
```

## Bắt đầu

- Luật và phạm vi: [AGENTS.md](AGENTS.md). Cách làm, lệnh, đưa lên web: [CLAUDE.md](CLAUDE.md).
- Tra tài liệu theo việc: [docs/README.md](docs/README.md).
- Đóng góp: [CONTRIBUTING.md](CONTRIBUTING.md).

Cần Node 24 trở lên:

```powershell
npm ci --prefix apps/node-backend
npm ci --prefix apps/mrerp/frontend
```

## Nguyên tắc

- Mỗi product tự kiểm tra quyền tại máy chủ.
- MRERP là nguồn chuẩn của nhân sự, cơ cấu tổ chức và Task.
- CRM và ASSETCONTROL giữ dữ liệu riêng; không đọc database chéo product.
- Không tự quyết mục đánh dấu **Chưa quyết định**.
