# Phần chung của nhan-prod.sh, ghi-nhan.sh, chay-sql.sh. Hướng dẫn: docs/guides/len-prod.md
H=${LEN_PROD_HOME:-/home/admin/prod/len-prod}
REL=${LEN_PROD_RELEASE:-/home/admin/prod/release}
SITE=${LEN_PROD_SITE:-https://mrecom.vn/}
WAIT=${LEN_PROD_WAIT:-120}      # giây chờ một dịch vụ khỏe
SETTLE=${LEN_PROD_SETTLE:-20}   # giây theo dõi thêm, bắt việc nền chạy lên rồi chết
export COMPOSE_ANSI=never BUILDKIT_PROGRESS=plain
cd "$H"

# Dịch vụ trong một nhóm luôn chạy cùng một image. Dịch vụ đầu nhóm được đổi và chờ khỏe trước.
GROUPS_=(erp crm frontend)
declare -A SVC=(
  [erp]="backend worker beat"
  [crm]="crm-backend crm-worker crm-beat google-sync-worker report-warmer shopee-sync-worker webcake-history-worker webcake-webhook-worker"
  [frontend]="frontend"
)

die() { echo "DỪNG: $*" >&2; exit 1; }
box() { echo "mrerp-prod-$1-1"; }
image_of() { docker inspect -f '{{.Config.Image}}' "$(box "$1")"; }
log() { echo "$(date '+%F %T') $*" >> nhat-ky.log; }

# Trạng thái: mỗi dòng "<nhóm> <commit> <image>". Nhóm reader chỉ để so mã, image là "-".
load() {
  declare -gA CM=() IMG=(); local g c i
  [[ -f $1 ]] || die "$2"
  while read -r g c i; do CM[$g]=$c; IMG[$g]=$i; done < "$1"
  for g in "${GROUPS_[@]}" reader; do [[ ${CM[$g]:-} =~ ^[0-9a-f]{40}$ && -n ${IMG[$g]:-} ]] || die "trạng thái thiếu nhóm $g, quản trị chạy ghi-nhan.sh"; done
}
save() { local g; for g in "${GROUPS_[@]}" reader; do echo "$g ${CM[$g]} ${IMG[$g]}"; done > "$1.moi"; mv "$1.moi" "$1"; }
# In ra dịch vụ đang chạy image khác bản đã ghi nhận.
drift() { local g s i; for g in "${GROUPS_[@]}"; do for s in ${SVC[$g]}; do i=$(image_of "$s") || i=không-có; [[ $i == "${IMG[$g]}" ]] || echo "$s=$i"; done; done; }
