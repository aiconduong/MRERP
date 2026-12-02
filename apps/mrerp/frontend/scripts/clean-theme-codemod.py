"""UI overhaul phase 1 (user approved 02/12/2026, mockup output/mockups/ui-stripe-linear.html).

Idempotent codemod over `src/**/*.css`: warm greys and the yellow signal become the neutral clean theme, and the
display fonts (Barlow Condensed, Manrope, DM Sans) become `var(--font)`. Run it on the shared tree and, at deploy
time, on the temp copy that matches production, so no other session's files are copied over.

Usage: python scripts/clean-theme-codemod.py <src-dir> [--check]
"""
import re
import sys
from pathlib import Path

NEUTRAL = {
    '#deded7': '#e6e6ea', '#d5d5ce': '#dcdce1', '#e3e1d8': '#e6e6ea', '#d6d4cb': '#dcdce1',
    '#686863': '#6f727a', '#62625a': '#6f727a', '#6b6a61': '#6f727a', '#8a887d': '#9a9ca3',
    '#11110f': '#1b1c1f', '#171714': '#1b1c1f', '#090909': '#1b1c1f', '#16150f': '#1b1c1f', '#17221d': '#1b1c1f',
    '#f5f5f1': '#f4f4f6', '#f0f0eb': '#f4f4f6', '#edf0eb': '#efeff2', '#edf0ea': '#efeff2', '#eeece5': '#ececef',
    '#fbfbf8': '#fcfcfd', '#fafbf8': '#fcfcfd', '#fafaf7': '#fafafb', '#f7f8f4': '#fcfcfd', '#f2f4ef': '#fcfcfd',
    '#816100': '#45474d', '#715900': '#45474d',
}
YELLOW = ('#ffc400', '#e8b200', '#ffd23f', '#ffcf33')
FONT = re.compile(r"""font-family\s*:\s*[^;}]*?(Barlow Condensed|Manrope|DM Sans)[^;}]*""", re.I)
SHORTHAND_FONT = re.compile(r"""(font\s*:[^;}]*?)(['"]?(?:Barlow Condensed|Manrope|DM Sans)['"]?(?:\s*,\s*[^;}]+)?)""", re.I)
PALE = re.compile(r'#ff([0-9a-f]{2})([0-9a-f]{2})\b', re.I)
BG_YELLOW = re.compile(r'(background(?:-color)?\s*:\s*)(?:var\(--(?:thread|yellow|lime)\)|#ffc400|#e8b200)', re.I)


def pale(m):
    g, b = int(m[1], 16), int(m[2], 16)
    return '#f4f4f6' if g >= 0xe8 and g - b >= 0x18 else m[0]


DARK_BG = re.compile(r'(background(?:-color)?\s*:\s*)(?:var\(--carbon\)|#090909|#11110f|#171714)(\s*!important)?', re.I)
THREAD_TEXT = re.compile(r'(?<![-\w])(color\s*:\s*)(?:var\(--thread\)|#ffc400)', re.I)
WHITE_TEXT = re.compile(r'(?<![-\w])(color\s*:\s*)(?:#fff\b|#ffffff\b|white\b)', re.I)
BLOCK = re.compile(r'([^{}]+)\{([^{}]*)\}')


def block(m):
    sel, decls = m[1], m[2]
    if DARK_BG.search(decls):
        if THREAD_TEXT.search(decls):
            # Yellow Thread "selected" = carbon fill + yellow text; the clean theme selects with a light fill.
            decls = DARK_BG.sub(lambda d: d[1] + 'var(--sel-bg)' + (d[2] or ''), decls)
            decls = THREAD_TEXT.sub(lambda d: d[1] + 'var(--ink)', decls)
        elif 'thead' in sel and WHITE_TEXT.search(decls):
            # Dark table headers become the light header row of the mockup.
            decls = DARK_BG.sub(lambda d: d[1] + 'var(--head-bg)' + (d[2] or ''), decls)
            decls = WHITE_TEXT.sub(lambda d: d[1] + 'var(--muted)', decls)
    return sel + '{' + decls + '}'


def convert(text):
    text = BLOCK.sub(block, text)
    text = BG_YELLOW.sub(lambda m: m[1] + 'var(--sel-bg)', text)
    for old in YELLOW:
        text = re.sub(re.escape(old) + r'\b', 'var(--thread)', text, flags=re.I)
    text = PALE.sub(pale, text)
    for old, new in NEUTRAL.items():
        text = re.sub(re.escape(old) + r'\b', new, text, flags=re.I)
    text = FONT.sub('font-family:var(--font)', text)
    text = SHORTHAND_FONT.sub(lambda m: m[1] + 'var(--font)', text)
    return text


def main():
    root = Path(sys.argv[1])
    check = '--check' in sys.argv
    changed = []
    for path in sorted(root.rglob('*.css')):
        if path.name == 'clean.css':
            continue
        before = path.read_text(encoding='utf-8')
        after = convert(before)
        if after != before:
            changed.append(path)
            if not check:
                path.write_text(after, encoding='utf-8', newline='')
    print(('would change' if check else 'changed'), len(changed), 'files')
    for p in changed:
        print(' ', p.relative_to(root))
    return 1 if check and changed else 0


if __name__ == '__main__':
    sys.exit(main())
