#!/bin/bash
# Quản trị chạy trên VPS sau khi đổi bản bằng tay: ghi lại nhóm đó đang chạy commit nào. Khóa của GitHub không gọi được file này.
#   ./ghi-nhan.sh <erp|crm|frontend|reader> <commit đủ 40 ký tự>
set -euo pipefail
. "${LEN_PROD_HOME:-/home/admin/prod/len-prod}/chung.sh"
G=${1:-} C=${2:-}
[[ $G =~ ^(erp|crm|frontend|reader)$ && $C =~ ^[0-9a-f]{40}$ ]] || die "cách dùng: ghi-nhan.sh <erp|crm|frontend|reader> <commit>"
exec 9> khoa; flock -n 9 || die "đang có bản khác được đưa lên"
I=-
if [[ $G != reader ]]; then
  read -ra list <<< "${SVC[$G]}"; I=$(image_of "${list[0]}")
  for s in "${list[@]}"; do i=$(image_of "$s"); [[ $i == "$I" ]] || die "$s chạy $i, khác ${list[0]} ($I). Đưa cả nhóm về một image trước"; done
  [[ $I == *"${C:0:7}"* ]] || echo "Lưu ý: tên image $I không có ${C:0:7}, kiểm lại commit"
fi
touch trang-thai
{ grep -v "^$G " trang-thai || true; echo "$G $C $I"; } > trang-thai.moi; mv trang-thai.moi trang-thai
rm -f trang-thai.truoc # bản trước không còn đúng nữa
log "ghi-nhan $G $C $I"; echo "XONG: $G = ${C:0:7} ($I)"
