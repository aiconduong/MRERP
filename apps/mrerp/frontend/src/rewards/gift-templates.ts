export type GiftIconName = 'food' | 'travel' | 'leave' | 'coffee' | 'ticket' | 'book' | 'learning' | 'sport' | 'device' | 'gift'

export type GiftTemplate = {
  id: string
  title: string
  category: string
  description: string
  icon: GiftIconName
  featured?: boolean
}

// Suggestions carry no star price, stock or entitlement. HR configures a real gift before opening redemption.
export const giftTemplates: GiftTemplate[] = [
  { id: 'food-voucher', title: 'Voucher giảm giá đồ ăn', category: 'Ăn uống', icon: 'food', featured: true,
    description: 'Ưu đãi cho bữa ăn yêu thích. Giá trị voucher, nơi sử dụng và hạn dùng được HR xác nhận khi mở đổi.' },
  { id: 'travel', title: 'Chuyến đi du lịch', category: 'Du lịch', icon: 'travel', featured: true,
    description: 'Một chuyến đi để nghỉ ngơi và khám phá. HR xác nhận điểm đến, lịch trình và phần chi phí được hỗ trợ khi mở đổi.' },
  { id: 'day-off', title: 'Một ngày nghỉ', category: 'Nghỉ ngơi', icon: 'leave', featured: true,
    description: 'Thêm thời gian dành cho bản thân. Lịch nghỉ và điều kiện sử dụng cần thống nhất với Leader và HR.' },
  { id: 'coffee', title: 'Đồ uống tự chọn', category: 'Ăn uống', icon: 'coffee', featured: true,
    description: 'Chọn cà phê, trà hoặc đồ uống bạn thích. HR xác nhận giá trị và nơi nhận khi mở đổi.' },
  { id: 'movie', title: 'Vé xem phim', category: 'Giải trí', icon: 'ticket', featured: true,
    description: 'Một buổi xem phim sau giờ làm. HR xác nhận số vé, rạp áp dụng và thời hạn sử dụng khi mở đổi.' },
  { id: 'book', title: 'Sách tự chọn', category: 'Học tập', icon: 'book', featured: true,
    description: 'Chọn một cuốn sách bạn muốn đọc. HR xác nhận phạm vi lựa chọn và cách nhận khi mở đổi.' },
  { id: 'lunch', title: 'Bữa trưa yêu thích', category: 'Ăn uống', icon: 'food',
    description: 'Một bữa trưa theo sở thích. HR xác nhận giá trị và nơi sử dụng khi mở đổi.' },
  { id: 'dining', title: 'Voucher ăn uống', category: 'Ăn uống', icon: 'food',
    description: 'Dùng tại địa điểm ăn uống được công ty lựa chọn. HR xác nhận giá trị, nơi áp dụng và hạn dùng khi mở đổi.' },
  { id: 'sport', title: 'Voucher thể thao', category: 'Sức khỏe', icon: 'sport',
    description: 'Dành thời gian cho vận động. HR xác nhận dịch vụ áp dụng và điều kiện sử dụng khi mở đổi.' },
  { id: 'course', title: 'Khóa học chuyên môn', category: 'Học tập', icon: 'learning',
    description: 'Học thêm kỹ năng phục vụ công việc. Khóa học và phạm vi hỗ trợ được thống nhất với Leader và HR.' },
  { id: 'certificate', title: 'Hỗ trợ lệ phí chứng chỉ', category: 'Học tập', icon: 'learning',
    description: 'Hỗ trợ lệ phí một chứng chỉ phù hợp với công việc. HR xác nhận chứng chỉ và mức hỗ trợ khi mở đổi.' },
  { id: 'mouse', title: 'Chuột làm việc', category: 'Thiết bị', icon: 'device',
    description: 'Một chiếc chuột cho góc làm việc. HR xác nhận mẫu thiết bị và cách nhận khi mở đổi.' },
  { id: 'keyboard', title: 'Bàn phím', category: 'Thiết bị', icon: 'device',
    description: 'Nâng cấp bàn phím làm việc. HR xác nhận mẫu thiết bị và cách nhận khi mở đổi.' },
  { id: 'headphones', title: 'Tai nghe', category: 'Thiết bị', icon: 'device',
    description: 'Tai nghe cho công việc và giải trí. HR xác nhận mẫu thiết bị và cách nhận khi mở đổi.' },
  { id: 'equipment', title: 'Hỗ trợ nâng cấp thiết bị', category: 'Thiết bị', icon: 'device',
    description: 'Cải thiện thiết bị phục vụ công việc. HR xác nhận loại thiết bị và phạm vi hỗ trợ khi mở đổi.' },
]

export function giftIconFor(title: string, category: string): GiftIconName {
  const text = `${title} ${category}`.toLocaleLowerCase('vi')
  const template = giftTemplates.find(item => item.title.toLocaleLowerCase('vi') === title.toLocaleLowerCase('vi'))
  if (template) return template.icon
  if (/du lịch|chuyến đi|nghỉ dưỡng/.test(text)) return 'travel'
  if (/ngày nghỉ|nghỉ ngơi|nửa ngày/.test(text)) return 'leave'
  if (/đồ uống|cà phê|trà sữa/.test(text)) return 'coffee'
  if (/phim|giải trí/.test(text)) return 'ticket'
  if (/sách/.test(text)) return 'book'
  if (/khóa học|chứng chỉ|học tập/.test(text)) return 'learning'
  if (/thể thao|sức khỏe/.test(text)) return 'sport'
  if (/thiết bị|bàn phím|chuột|tai nghe/.test(text)) return 'device'
  // Whole words only: "kỹ năng" contains "ăn" but is not food.
  if (/(^|\s)(ăn|bữa|đồ ăn|ăn uống)(\s|$)/.test(text)) return 'food'
  return 'gift'
}

// User 04/12/2026: gift cards show a real product photo (CC0 photographs from StockSnap via Openverse, credits in
// public/gifts/SOURCES.md), served from this app. A gift HR created gets its template's photo when the title
// matches, otherwise the photo of its kind.
const photoByIcon: Record<GiftIconName, string> = {
  food: 'food-voucher', travel: 'travel', leave: 'day-off', coffee: 'coffee', ticket: 'movie', book: 'book',
  learning: 'course', sport: 'sport', device: 'equipment', gift: 'gift',
}
export function giftPhotoFor(title: string, category: string): string {
  const template = giftTemplates.find(item => item.title.toLocaleLowerCase('vi') === title.toLocaleLowerCase('vi'))
  return `/gifts/${template ? template.id : photoByIcon[giftIconFor(title, category)]}.webp`
}
