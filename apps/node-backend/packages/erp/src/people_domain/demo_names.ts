// Port of people_domain/demo_names.py: invented names for local demo records, never names inferred for real staff.
export const DEMO_ACCOUNT_NAMES: Record<string, string> = {
  'ceo.demo': 'Nguyễn Hoàng Nam',
  'hr.demo': 'Trần Thu Trang',
  'leader.demo': 'Lê Quốc Huy',
  'staff.demo': 'Nguyễn Minh Anh',
  'other.demo': 'Phạm Ngọc Mai',
}
export const PROBATION_DEMO_NAME = 'Đỗ Tuấn Kiệt'

export const SAMPLE_NAMES: readonly string[] = Object.freeze(
  ['Nguyễn', 'Trần', 'Lê', 'Phạm', 'Hoàng', 'Vũ', 'Đỗ', 'Bùi'].flatMap(surname => [
    'Quốc Bảo', 'Thu Hà', 'Đức Long', 'Thanh Tâm', 'Gia Huy',
    'Minh Khang', 'Khánh Linh', 'Bảo Ngọc', 'Anh Tuấn', 'Hải Yến',
    'Đức Minh', 'Phương Thảo', 'Tuấn Anh', 'Ngọc Lan', 'Trung Kiên',
    'Hoài An', 'Quang Hưng', 'Thùy Dung', 'Duy Khánh', 'Mai Chi',
  ].map(given => `${surname} ${given}`)),
)
