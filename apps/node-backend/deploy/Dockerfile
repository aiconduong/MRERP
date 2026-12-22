# Một image cho mọi dịch vụ Node (ADR-0140/0143): erp-api, crm-api, workers và ba bộ đọc (Facebook, Google, Shopee).
# Mỗi container chọn dịch vụ bằng `command:` trong compose (xem compose.node.yaml).
# Build từ thư mục apps/node-backend:
#   docker build -f deploy/Dockerfile -t mrerp-node:<tag> .
FROM node:24-bookworm-slim

ENV NODE_ENV=production \
    TZ=Asia/Ho_Chi_Minh \
    NPM_CONFIG_UPDATE_NOTIFIER=false \
    NPM_CONFIG_FUND=false

WORKDIR /srv

# Cài thư viện trước để lớp này được cache khi chỉ đổi mã nguồn.
COPY package.json package-lock.json ./
COPY packages/core/package.json packages/core/
COPY packages/erp/package.json packages/erp/
COPY packages/crm/package.json packages/crm/
COPY services/erp-api/package.json services/erp-api/
COPY services/crm-api/package.json services/crm-api/
COPY services/workers/package.json services/workers/
COPY services/facebook-reader/package.json services/facebook-reader/
COPY services/google-ads-reader/package.json services/google-ads-reader/
COPY services/shopee-reader/package.json services/shopee-reader/
# tsx nằm ở devDependencies và cần lúc chạy, nên cài đủ (không --omit=dev).
RUN npm ci --no-audit --include=dev && npm cache clean --force

COPY tsconfig.json ./
COPY packages packages
COPY services services
COPY tools tools

# Kiểm tsx chạy được và file mã nguồn đọc được bởi người dùng không phải root (container chạy --user 1001 / 65532).
RUN chmod -R a+rX /srv && node_modules/.bin/tsx --version

# tsx ghi cache biên dịch vào thư mục tạm; container read_only cần tmpfs /tmp (đã có trong compose).
ENV TSX_DISABLE_CACHE=1

EXPOSE 8000
CMD ["node_modules/.bin/tsx", "services/erp-api/src/main.ts"]
