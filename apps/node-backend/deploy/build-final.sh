#!/usr/bin/env bash
# Build image Node cuối cho ngày đổi bản (RUNBOOK "Trước ngày đổi"): một lệnh, gắn tag theo ngày, in container cần lên.
# Chạy trên VPS trong thư mục mã đã chép từ checkout đã duyệt (cùng cách chép với rehearse.sh). Cần người dùng duyệt.
#   ./deploy/build-final.sh                 # tag node-YYYYMMDD
#   TAG=node-20261208b ./deploy/build-final.sh
# Không chạy, không dừng container nào; không ghi đè tag đã có.
set -euo pipefail
cd "$(dirname "$0")/.."
TAG=${TAG:-node-$(date +%Y%m%d)}
IMAGE=mrerp-node:$TAG
docker image inspect "$IMAGE" >/dev/null 2>&1 && { echo "$IMAGE đã có, chọn TAG khác"; exit 1; }
[[ -f deploy/compose.node.yaml && -f package-lock.json && -d services && -d packages ]] || { echo "Không phải thư mục mã node-backend"; exit 1; }

# Dấu vết mã: băm từng file nguồn, để biết image build từ đúng bản đã duyệt (VPS không có git).
SUM=deploy/build-$TAG.sha256
find package.json package-lock.json tsconfig.json packages services schema deploy/Dockerfile -type f \
  ! -path '*/node_modules/*' ! -name '*.test.ts' -print0 | sort -z | xargs -0 sha256sum > "$SUM"
echo "Mã: $(sha256sum "$SUM" | cut -c1-16) ($(wc -l < "$SUM") file) → $SUM"

docker build -f deploy/Dockerfile -t "$IMAGE" .
# Như prod: chạy với user không phải root (1001 cho app, 65532 cho bộ đọc) phải đọc được mã.
for u in 1001:1001 65532:65532; do
  docker run --rm --user "$u" --entrypoint sh "$IMAGE" -c \
    'test -r services/erp-api/src/main.ts && test -r services/workers/src/main.ts && test -x node_modules/.bin/tsx' \
    && echo "đọc được với $u" || { echo "user $u không đọc được mã trong $IMAGE"; exit 1; }
done
docker image inspect "$IMAGE" --format "Image: $IMAGE {{.Id}} {{.Size}}"

echo
echo "Container sẽ lên (deploy/compose.node.yaml):"
awk '/^services:/{s=1;next} s && /^  [a-z][a-z-]*:$/{gsub(/[ :]/,"");print "  - "$0}' deploy/compose.node.yaml
echo "  (worker, beat của ERP vẫn tắt như prod)"
echo
echo "Ngày đổi bản dùng: NODE_VPS_IMAGE=$IMAGE"
