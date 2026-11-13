"""Build a local JD trial from a formatted clipboard copy; no remote requests.

Real clipboard/JD/assets/output must stay outside Git. This is a one-JD trial,
not an upload endpoint, publication workflow, or automatic Lark connector.
Uses Pillow from the local workspace runtime for responsive image encoding.
"""
import argparse
import hashlib
import html
from html.parser import HTMLParser
import json
from pathlib import Path
import re
import shutil
from urllib.parse import urlsplit


class CleanJD(HTMLParser):
    TAGS = {'div', 'p', 'span', 'strong', 'b', 'em', 'i', 'u', 's', 'br', 'h2', 'h3',
            'h4', 'h5', 'h6', 'ul', 'ol', 'li', 'table', 'colgroup', 'col', 'tbody',
            'thead', 'tr', 'th', 'td', 'a', 'img', 'blockquote'}
    VOID = {'br', 'img', 'col', 'meta', 'link', 'input', 'hr'}
    BLOCKED = {'script', 'style', 'iframe', 'object', 'embed', 'template', 'svg', 'form'}
    CLASSES = {'ace-line', 'ace-table', 'heading-6', 'heading-9', 'callout-block',
               'callout-container', 'zoneType-calloutBlock', 'image-uploaded', 'gallery'}
    STYLES = {'color', 'background-color', 'border', 'border-color', 'border-radius',
              'border-collapse', 'font-size', 'font-weight', 'font-style', 'text-align',
              'text-decoration', 'padding', 'vertical-align', 'white-space', 'table-layout'}

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.result = []
        self.stack = []
        self.skipping = 0
        self.col_widths = []
        self.col_index = 0
        self.image_count = 0

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        blocked = tag in self.BLOCKED or 'lark-record-clipboard' in attrs.get('class', '').split()
        if blocked or self.skipping:
            if tag not in self.VOID:
                self.stack.append((tag, False, True))
                self.skipping += 1
            return
        allowed = tag in self.TAGS
        if tag not in self.VOID:
            self.stack.append((tag, allowed, False))
        if not allowed:
            return
        clean = {}
        classes = [c for c in attrs.get('class', '').split() if c in self.CLASSES]
        if classes:
            clean['class'] = ' '.join(dict.fromkeys(classes))
        style = []
        for item in attrs.get('style', '').split(';'):
            prop, _, value = item.partition(':')
            prop, value = prop.strip().lower(), value.strip()
            if prop in self.STYLES and re.fullmatch(r'[\w#.,%()\s-]+', value) and not re.search(r'url|expression|var\s*\(', value, re.I):
                if prop == 'white-space' and value == 'pre':
                    value = 'pre-wrap'
                style.append(f'{prop}:{value}')
        if tag == 'table':
            raw = attrs.get('data-ace-table-col-widths', '')
            self.col_widths = [int(v) for v in raw.split(';')] if re.fullmatch(r'\d+(;\d+)*', raw) else []
            self.col_index = 0
        if tag == 'col' and self.col_widths and self.col_index < len(self.col_widths):
            style.append(f'width:{100 * self.col_widths[self.col_index] / max(sum(self.col_widths), 1):.3f}%')
            self.col_index += 1
        if style:
            clean['style'] = ';'.join(style)
        if tag in {'td', 'th'}:
            for name in ('rowspan', 'colspan'):
                if attrs.get(name, '').isdigit() and 0 < int(attrs[name]) < 50:
                    clean[name] = attrs[name]
        if tag == 'a':
            url = attrs.get('href', '')
            if urlsplit(url).scheme.lower() in {'https', 'http', 'mailto', 'tel'}:
                clean['href'] = url
                clean['rel'] = 'noopener noreferrer'
                clean['target'] = '_blank'
        if tag == 'img':
            self.image_count += 1
            if self.image_count > 1:
                raise ValueError('Trial supports one inline logo; map additional images explicitly.')
            width = attrs.get('data-width', '104')
            height = attrs.get('data-height', '104')
            if not width.isdigit() or not 0 < int(width) <= 2000:
                width = '104'
            if not height.isdigit() or not 0 < int(height) <= 2000:
                height = '104'
            clean.update(src='./logo.webp', alt='MR ECOM', width=width, height=height, decoding='async')
        rendered = ''.join(f' {key}="{html.escape(value, quote=True)}"' for key, value in clean.items())
        self.result.append(f'<{tag}{rendered}>')

    def handle_endtag(self, tag):
        if tag in self.VOID or not self.stack:
            return
        if self.stack[-1][0] != tag:
            raise ValueError(f'Unexpected closing tag: {tag}')
        _, allowed, skipped = self.stack.pop()
        if skipped:
            self.skipping -= 1
        elif allowed:
            self.result.append(f'</{tag}>')

    def handle_data(self, data):
        if not self.skipping:
            self.result.append(html.escape(data))

    def output(self):
        if self.stack:
            raise ValueError('Unclosed source markup')
        return ''.join(self.result)


def build(args):
    from PIL import Image, ImageOps
    if not re.fullmatch(r'[a-z0-9]+(?:-[a-z0-9]+)*', args.slug):
        raise ValueError('Invalid opening slug')
    clipboard = json.loads(args.clipboard.read_text(encoding='utf-8'))
    source = next(e['text'] for item in clipboard for e in item['entries'] if e['mimeType'] == 'text/html')
    cleaner = CleanJD()
    cleaner.feed(source)
    jd = cleaner.output()
    if cleaner.image_count != 1:
        raise ValueError('Expected the inline logo in the source JD')
    args.output.mkdir(parents=True, exist_ok=True)
    for filename, max_width in [('cover', 1600), ('logo', 200)]:
        with Image.open(getattr(args, filename)) as original:
            image = ImageOps.exif_transpose(original).convert('RGB')
            image.thumbnail((max_width, max_width * 2), Image.Resampling.LANCZOS)
            image.save(args.output / f'{filename}.webp', 'WEBP', quality=86, method=6)
    templates = Path(__file__).resolve().parents[1] / 'apps/mrerp/frontend/jd-static'
    for filename in ('jd.css', 'apply.js'):
        shutil.copyfile(templates / filename, args.output / filename)
    title = html.escape(args.title)
    template = (templates / 'template.html').read_text(encoding='utf-8')
    page = re.sub(r'\{\{(TITLE|SLUG|JD)\}\}', lambda match: {'TITLE': title, 'SLUG': args.slug, 'JD': jd}[match[1]], template)
    (args.output / 'index.html').write_text(page, encoding='utf-8')
    manifest = {p.name: {'bytes': p.stat().st_size, 'sha256': hashlib.sha256(p.read_bytes()).hexdigest()}
                for p in args.output.iterdir() if p.is_file()}
    print(json.dumps({'files': manifest, 'total_bytes': sum(v['bytes'] for v in manifest.values())}, indent=2))


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ('clipboard', 'cover', 'logo', 'output'):
        parser.add_argument(f'--{name}', required=True, type=Path)
    parser.add_argument('--title', required=True)
    parser.add_argument('--slug', required=True)
    build(parser.parse_args())
