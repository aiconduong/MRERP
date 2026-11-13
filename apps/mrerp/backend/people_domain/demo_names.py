"""Invented names for local demo records, never names inferred for real staff."""

DEMO_ACCOUNT_NAMES = {
    "ceo.demo": "Nguyễn Hoàng Nam",
    "hr.demo": "Trần Thu Trang",
    "leader.demo": "Lê Quốc Huy",
    "staff.demo": "Nguyễn Minh Anh",
    "other.demo": "Phạm Ngọc Mai",
}
PROBATION_DEMO_NAME = "Đỗ Tuấn Kiệt"

SAMPLE_NAMES = tuple(
    f"{surname} {given}"
    for surname in ("Nguyễn", "Trần", "Lê", "Phạm", "Hoàng", "Vũ", "Đỗ", "Bùi")
    for given in (
        "Quốc Bảo", "Thu Hà", "Đức Long", "Thanh Tâm", "Gia Huy",
        "Minh Khang", "Khánh Linh", "Bảo Ngọc", "Anh Tuấn", "Hải Yến",
        "Đức Minh", "Phương Thảo", "Tuấn Anh", "Ngọc Lan", "Trung Kiên",
        "Hoài An", "Quang Hưng", "Thùy Dung", "Duy Khánh", "Mai Chi",
    )
)
