# Bật bộ đọc Shopee trên prod (ADR-0149)

Làm một lần trên VPS, trong thư mục prod (nơi có `deploy.env` và các file compose). Cần quyền admin VPS; `len-prod` không tự làm các bước này vì nó chỉ đổi `frontend`, `backend`, `crm-backend`.

Thứ tự: dựng lại image nền → chứng chỉ và thư mục khóa → bảng CSDL → bật container → kiểm tra → Leader nhập khóa và uỷ quyền shop.

## 1. Image Node có bộ đọc Shopee

`deploy/Dockerfile` đã thêm `services/shopee-reader/package.json` (thiếu file này thì `npm ci` hỏng vì package-lock có workspace Shopee). Dựng lại image nền rồi đặt `NODE_VPS_IMAGE` trỏ vào nó:

```bash
cd apps/node-backend && docker build -f deploy/Dockerfile -t mrerp-node:<tag> .
```

Image nền `len-prod` (`mrerp-node:len-prod-nen-crm`) cũng phải dựng lại từ image này, nếu không lần `len` sau sẽ không có mã `services/shopee-reader`.

## 2. Chứng chỉ mTLS và thư mục khóa

```bash
D=.secrets/shopee-reader-tls; mkdir -p $D/server $D/client .secrets/shopee-source
openssl req -x509 -newkey rsa:3072 -nodes -days 825 -subj "/CN=shopee-reader-ca" -keyout ca.key -out $D/ca.crt
openssl req -newkey rsa:3072 -nodes -subj "/CN=shopee-reader" -keyout $D/server/server.key -out server.csr
openssl x509 -req -in server.csr -CA $D/ca.crt -CAkey ca.key -CAcreateserial -days 825 \
  -extfile <(printf "subjectAltName=DNS:shopee-reader\nextendedKeyUsage=serverAuth") -out $D/server/server.crt
openssl req -newkey rsa:3072 -nodes -subj "/CN=crm" -keyout $D/client/client.key -out client.csr
openssl x509 -req -in client.csr -CA $D/ca.crt -CAkey ca.key -CAcreateserial -days 825 \
  -extfile <(printf "extendedKeyUsage=clientAuth") -out $D/client/client.crt
cp $D/ca.crt $D/server/ && cp $D/ca.crt $D/client/ && rm -f server.csr client.csr $D/ca.srl
sudo chown -R 65532:65532 $D/server .secrets/shopee-source && sudo chmod 700 .secrets/shopee-source
sudo chown -R ${VPS_CONFIG_UID:-1001}:${VPS_CONFIG_GID:-1001} $D/client && chmod 600 $D/*/*.key
```

Cất `ca.key` ra ngoài VPS (hoặc xóa). Không đưa thư mục `.secrets/` vào git.

## 3. Bảng CSDL CRM

`schema/crm-shopee.sql` chạy lại nhiều lần không sao (`IF NOT EXISTS`):

```bash
docker exec -i mrerp-prod-crm-db-1 psql -q -U mrecrm -d mrecrm_node -v ON_ERROR_STOP=1 < apps/node-backend/schema/crm-shopee.sql
```

## 4. Bật container

Thêm `-f compose.shopee.yaml` (trước `compose.node.yaml`) và `--profile shopee` vào lệnh compose của prod (RUNBOOK T+0:30):

```bash
docker compose -p mrerp-prod --env-file deploy.env <các -f prod> -f compose.shopee.yaml \
  -f apps/node-backend/deploy/compose.node.yaml --profile google-sync --profile webcake-history \
  --profile webhook-test --profile shopee config >/dev/null   # kiểm trước
docker compose ... --profile shopee up -d shopee-reader shopee-sync-worker crm-backend
```

Không có `--profile shopee` thì hai container Shopee không lên. Các worker khác giữ nguyên.

## 5. Kiểm tra

- `docker ps` có `mrerp-prod-shopee-reader-1`, `mrerp-prod-shopee-sync-worker-1`, đang chạy, không restart.
- `docker logs --since 10m mrerp-prod-shopee-reader-1` không có lỗi đọc chứng chỉ.
- Vào CRM → Cấu hình kết nối → Team → CPQC → Shopee Ads: màn hiện được (không báo bộ đọc không trả lời).

## 6. Leader nhập khóa và uỷ quyền

Cần app `baocaoads` đã Go-Live (có `partner_id`/`partner_key` Live). Leader hoặc CEO nhập khóa, bấm uỷ quyền bằng tài khoản chính, gắn từng shop cho nhân sự. Worker sẽ tự đọc từ 01 của tháng (không sớm hơn 01/12/2026) ở khung giờ kế tiếp.
