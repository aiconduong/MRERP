"""Kiểm và sinh cầu nối skill cho Claude Code trong MRERP.

Nội dung thật của mỗi skill nằm một bản ở `.agents/skills/<tên>/` (Codex đọc thẳng).
Claude Code chỉ tìm `.claude/skills/<tên>/SKILL.md`, nên script sinh ở đó một tệp cầu nối:
frontmatter `name`/`description` chép y nguyên để Claude tự chọn skill, thân tệp chỉ bảo đọc
tệp thật. Không chép nội dung, không symlink.

    python scripts/sync_skills.py            # chỉ kiểm (mặc định)
    python scripts/sync_skills.py --write    # sinh lại cầu nối rồi kiểm

Chỉ dùng thư viện chuẩn. Không gọi mạng, không đụng Git, ứng dụng hay database.
"""
import argparse
import json
from pathlib import Path
import re
import sys

CANONICAL = ".agents/skills"
BRIDGE_ROOT = ".claude/skills"
MANIFEST = ".agents/skill-sources.json"
BRIDGE_BODY = """\
Cầu nối cho Claude Code, sinh bởi `python scripts/sync_skills.py --write`. Đừng sửa tay:
sửa ở nguồn rồi chạy lại lệnh đó.

Nội dung thật của skill này nằm ở `{folder}/SKILL.md`. Đọc tệp đó và làm đúng theo nó.
Mọi đường dẫn tương đối trong đó (`reference/`, `references/`, `scripts/`, `agents/`)
tính từ thư mục `{folder}/`. Quy tắc dự án ở `AGENTS.md` đứng trên skill.
"""


def metadata(path):
    text = path.read_text(encoding="utf-8")
    front = re.match(r"\A---\r?\n(.*?)\r?\n---", text, re.S)
    if not front:
        raise ValueError(f"Missing frontmatter: {path}")
    values = {}
    for key in ("name", "description"):
        match = re.search(rf"^{key}: (.+)$", front[1], re.M)
        if not match:
            raise ValueError(f"Expected single-line {key}: {path}")
        value = match[1].strip()
        if value.startswith('"'):
            value = json.loads(value)
        values[key] = value
    return values


def bridge_text(name, description):
    folder = f"{CANONICAL}/{name}"
    return ("---\n" f"name: {name}\n" f"description: {json.dumps(description, ensure_ascii=False)}\n" "---\n\n"
            + BRIDGE_BODY.format(folder=folder))


def load_manifest(root):
    manifest = json.loads((root / MANIFEST).read_text(encoding="utf-8"))
    if manifest.get("schema_version") != 1 or manifest.get("canonical_root") != CANONICAL:
        raise ValueError("Unsupported manifest or canonical root")
    return manifest


def write_bridges(root, manifest):
    written = []
    for item in manifest["skills"]:
        meta = metadata(root / CANONICAL / item["name"] / "SKILL.md")
        target = root / BRIDGE_ROOT / item["name"] / "SKILL.md"
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(bridge_text(meta["name"], meta["description"]), encoding="utf-8", newline="\n")
        written.append(target.relative_to(root).as_posix())
    return written


def check(root, manifest):
    errors = []
    names = [item["name"] for item in manifest["skills"]]
    if len(set(names)) != len(names):
        errors.append("Duplicate skill names in manifest")
    present = {p.name for p in (root / CANONICAL).iterdir() if p.is_dir()}
    for extra in sorted(present - set(names)):
        errors.append(f"Skill folder not in manifest: {CANONICAL}/{extra}")
    for item in manifest["skills"]:
        base = root / CANONICAL / item["name"]
        entry = base / "SKILL.md"
        if not entry.is_file():
            errors.append(f"Missing {entry.relative_to(root).as_posix()}")
            continue
        meta = metadata(entry)
        if meta["name"] != item["name"]:
            errors.append(f"Metadata name mismatch: {item['name']}")
        if not (base / "LICENSE").is_file():
            errors.append(f"Missing LICENSE: {item['name']}")
        if not item.get("repository") or not item.get("license"):
            errors.append(f"Missing provenance: {item['name']}")
        bridge = root / BRIDGE_ROOT / item["name"] / "SKILL.md"
        if not bridge.is_file():
            errors.append(f"Missing bridge: {BRIDGE_ROOT}/{item['name']}/SKILL.md; run --write")
        elif bridge.read_text(encoding="utf-8").replace("\r\n", "\n") != bridge_text(meta["name"], meta["description"]):
            errors.append(f"Bridge out of date: {BRIDGE_ROOT}/{item['name']}/SKILL.md; run --write")
    bridge_root = root / BRIDGE_ROOT
    if bridge_root.is_dir():
        for orphan in sorted({p.name for p in bridge_root.iterdir() if p.is_dir()} - set(names)):
            errors.append(f"Orphan bridge without a source skill: {BRIDGE_ROOT}/{orphan}")
    return errors


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--write", action="store_true", help="Sinh lại cầu nối rồi kiểm")
    args = parser.parse_args()
    root = Path(__file__).resolve().parents[1]
    try:
        manifest = load_manifest(root)
        if args.write:
            for rel in write_bridges(root, manifest):
                print("WROTE:", rel)
        errors = check(root, manifest)
    except (ValueError, OSError, KeyError) as exc:
        errors = [str(exc)]
    for error in errors:
        print("FAIL:", error)
    if errors:
        return 1
    print(f"PASS: {len(manifest['skills'])} skills in {CANONICAL} have metadata, LICENSE, provenance and current bridges.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
