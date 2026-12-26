# Nền thư viện cho máy chủ Node trên web thật; nhan-prod.sh chỉ dựng lại khi package.json hoặc package-lock.json đổi.
FROM node:24-bookworm-slim
ENV NODE_ENV=production TZ=Asia/Ho_Chi_Minh NPM_CONFIG_UPDATE_NOTIFIER=false NPM_CONFIG_FUND=false TSX_DISABLE_CACHE=1
WORKDIR /srv
COPY . ./
RUN npm ci --no-audit --include=dev && npm cache clean --force
EXPOSE 8000
CMD ["node_modules/.bin/tsx", "services/erp-api/src/main.ts"]
