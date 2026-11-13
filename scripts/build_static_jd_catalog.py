"""Build a reviewed, source-keyed JD catalog from formatted browser clipboard exports.

No database writes, no publishing and no Lark credentials. Raw copies, downloaded
images and output must remain outside Git and outside frontend/public.
"""
import argparse
from concurrent.futures import ThreadPoolExecutor
import hashlib
import html
from html.parser import HTMLParser
import io
import json
from pathlib import Path
import re
import shutil
from urllib.parse import urlsplit
from urllib.request import urlopen

from PIL import Image, ImageOps
from build_static_jd_trial import CleanJD

MARKER = '__MRERP_OPENING_SLUG__'


class SourceHTML(HTMLParser):
    def __init__(self):
        super().__init__()
        self.images = []
        self.text = []
        self.table_widths = []

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if tag == 'img':
            self.images.append(attrs)
        widths = attrs.get('data-ace-table-col-widths', '')
        if tag == 'table' and re.fullmatch(r'\d+(;\d+)*', widths):
            self.table_widths.append(sum(map(int, widths.split(';'))))

    def handle_data(self, data):
        self.text.append(data)


def text(html_source):
    parser = SourceHTML()
    parser.feed(html_source)
    return re.sub(r'\s+', '', ''.join(parser.text))


def checksum_files(directory):
    return {p.name: hashlib.sha256(p.read_bytes()).hexdigest() for p in sorted(directory.iterdir()) if p.is_file()}


def build_one(directory, output):
    metadata = json.loads((directory / 'metadata.json').read_text('utf-8'))
    clipboard = json.loads((directory / 'clipboard.json').read_text('utf-8'))
    source = next(e['text'] for i in clipboard for e in i['entries'] if e['mimeType'] == 'text/html')
    parser = SourceHTML()
    parser.feed(source)
    if len(parser.images) != 1:
        raise ValueError(f'{metadata["title"]}: map additional images before export')
    cleaner = CleanJD()
    cleaner.feed(source)
    body = cleaner.output()
    if text(body) != text(source):
        raise ValueError(f'{metadata["title"]}: copied text changed')
    original = directory / 'inline-original.bin'
    if not original.exists():
        url = parser.images[0]['src']
        parsed = urlsplit(url)
        if parsed.scheme != 'https' or not (parsed.hostname or '').endswith('.larksuite.com') or parsed.username or parsed.password:
            raise ValueError('Unexpected copied-image URL')
        with urlopen(url, timeout=30) as response:
            image_bytes = response.read(32 * 1024 * 1024 + 1)
        if len(image_bytes) > 32 * 1024 * 1024:
            raise ValueError('Unexpectedly large source image')
        Image.open(io.BytesIO(image_bytes)).verify()
        original.write_bytes(image_bytes)
    previous = json.loads((output / 'registry.json').read_text('utf-8'))
    key = metadata['uuid']
    if any(e['key'] == key and e['source_url'] != metadata['external_url'] for e in previous.get('templates', [])):
        key += '-' + hashlib.sha256(metadata['external_url'].encode()).hexdigest()[:12]
    target = output / key
    target.mkdir(parents=True, exist_ok=True)
    for name, source_path, width in [('logo', original, 200), ('cover', Path(metadata['cover_path']), 1600)]:
        with Image.open(source_path) as image:
            image = ImageOps.exif_transpose(image).convert('RGB')
            image.thumbnail((width, width * 2), Image.Resampling.LANCZOS)
            image.save(target / f'{name}.webp', 'WEBP', quality=86, method=6)
    templates = Path(__file__).resolve().parents[1] / 'apps/mrerp/frontend/jd-static'
    for name in ('jd.css', 'apply.js'):
        shutil.copyfile(templates / name, target / name)
    css = (target / 'jd.css').read_text('utf-8')
    css += '\n.cover{height:var(--jd-cover-height,260px)}\n.jd{width:min(var(--jd-width,817px),calc(100% - 48px))}\n@media(max-width:600px){.cover{height:min(180px,var(--jd-cover-height,260px))}.jd{width:calc(100% - 32px)}}\n'
    (target / 'jd.css').write_text(css, encoding='utf-8')
    title = html.escape(metadata['title'])
    page = (templates / 'template.html').read_text('utf-8')
    page = re.sub(r'\{\{(TITLE|SLUG|JD)\}\}', lambda m: {'TITLE': title, 'SLUG': MARKER, 'JD': body}[m[1]], page)
    for filename in ('jd.css', 'apply.js', 'cover.webp', 'logo.webp'):
        page = page.replace(f'"./{filename}"', f'"/careers/{MARKER}/assets/{filename}"')
    page = page.replace('href="http://127.0.0.1:4173/careers"', 'href="/careers"')
    page = page.replace('<nav class="toolbar"', '<!--MRERP_TOOLBAR_START--><nav class="toolbar"').replace('</nav>', '</nav><!--MRERP_TOOLBAR_END-->', 1)
    page = page.replace('<section class="application"', '<!--MRERP_APPLICATION_START--><section class="application"').replace('</section></main>', '</section><!--MRERP_APPLICATION_END--></main>')
    alignment = metadata['title_style']['text-align']
    if alignment not in ('center', 'left', 'right', 'start', 'end'):
        raise ValueError('Unexpected title alignment')
    page = page.replace('<h1 id="jd-title">', f'<h1 id="jd-title" style="text-align:{alignment};font-weight:{int(metadata["title_style"]["font-weight"])}">')
    cover_height = min(600, max(100, round(metadata.get('cover_height', 260))))
    position = metadata.get('cover_position', '50% 50%')
    if not re.fullmatch(r'50% \d+(?:\.\d+)?%', position):
        raise ValueError('Unexpected cover crop')
    page = page.replace('class="cover"', f'class="cover" style="--jd-cover-height:{cover_height}px;object-position:{position}"')
    width = min(1200, max(parser.table_widths or [817]))
    page = page.replace('<article class="jd"', f'<article class="jd" style="--jd-width:{width}px"')
    (target / 'index.html').write_text(page, encoding='utf-8')
    plain = next(e['text'] for i in clipboard for e in i['entries'] if e['mimeType'] == 'text/plain')
    if plain.startswith('[Image]\n'):
        plain = plain[len('[Image]\n'):]
    return {'key': key, 'title': metadata['title'], 'source_url': metadata['external_url'], 'content': plain,
            'files': checksum_files(target)}


def main(args):
    if args.output.exists():
        raise ValueError('Use a new staging output, never build over live data')
    shutil.copytree(args.existing, args.output)
    registry = json.loads((args.existing / 'registry.json').read_text('utf-8'))
    raw = sorted(p for p in args.raw.iterdir() if (p / 'clipboard.json').is_file())
    with ThreadPoolExecutor(max_workers=4) as pool:
        entries = list(pool.map(lambda directory: build_one(directory, args.output), raw))
    if len({entry['source_url'] for entry in entries}) != len(entries):
        raise ValueError('Duplicate JD source URL requires explicit mapping')
    # Preserve the first approved layout on the initial v1 -> v2 conversion.
    for opening in registry.get('openings', []) if registry['version'] == 1 else []:
        entry = next((e for e in entries if e['source_url'] == opening['source_url']), None)
        if entry:
            target = args.output / entry['key']
            for filename in opening['files']:
                source = args.existing / opening['slug'] / filename
                if filename == 'index.html':
                    content = source.read_text('utf-8').replace(opening['slug'], MARKER)
                    content = content.replace('<nav class="toolbar"', '<!--MRERP_TOOLBAR_START--><nav class="toolbar"').replace('</nav>', '</nav><!--MRERP_TOOLBAR_END-->', 1)
                    content = content.replace('<section class="application"', '<!--MRERP_APPLICATION_START--><section class="application"').replace('</section></main>', '</section><!--MRERP_APPLICATION_END--></main>')
                    (target / filename).write_text(content, encoding='utf-8')
                else:
                    shutil.copyfile(source, target / filename)
            entry['files'] = checksum_files(target)
    combined = {entry['source_url']: entry for entry in registry.get('templates', [])}
    combined.update({entry['source_url']: entry for entry in entries})
    registry = {'version': 2, 'openings': registry.get('openings', []), 'templates': list(combined.values())}
    (args.output / 'registry.json').write_text(json.dumps(registry, ensure_ascii=False, indent=2), encoding='utf-8')
    files = [p for p in args.output.rglob('*') if p.is_file()]
    print(json.dumps({'templates': len(entries), 'files': len(files), 'bytes': sum(p.stat().st_size for p in files)}, ensure_ascii=False))


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--raw', type=Path, required=True)
    parser.add_argument('--existing', type=Path, required=True)
    parser.add_argument('--output', type=Path, required=True)
    main(parser.parse_args())
