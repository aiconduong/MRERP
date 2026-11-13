"""Install an already reviewed local static JD; never publish or edit an opening.

Snapshot/root and backup contain real public HR content and must stay out of Git.
After installation restart the frontend to load the registry. No database writes.
"""
import argparse
from datetime import datetime, timezone
import hashlib
import json
from pathlib import Path
import re
import shutil
from urllib.parse import urlsplit
from urllib.request import urlopen

FILES = ('index.html', 'jd.css', 'apply.js', 'cover.webp', 'logo.webp')


def install(args):
    if not re.fullmatch(r'[a-z0-9]+(?:-[a-z0-9]+)*', args.slug):
        raise ValueError('Invalid opening slug')
    target = urlsplit(args.api_target)
    if target.scheme not in {'http', 'https'} or target.username or target.password:
        raise ValueError('Invalid ERP API target')
    with urlopen(f'{args.api_target.rstrip("/")}/api/v1/public/recruitment/openings/{args.slug}/', timeout=10) as response:
        opening = json.load(response)
    if opening.get('slug') != args.slug or not opening.get('jd_url'):
        raise ValueError('Opening is not public or its JD is not company-visible')
    source = urlsplit(opening['jd_url'])
    if source.scheme != 'https' or source.username or source.password or not source.hostname.endswith('.larksuite.com'):
        raise ValueError('JD source is not supported by this local slice')
    blobs = {name: (args.snapshot / name).read_bytes() for name in FILES}
    page = blobs['index.html'].decode('utf-8')
    if f'data-opening="{args.slug}"' not in page:
        raise ValueError('Snapshot does not belong to this opening')
    if '<iframe' in page or '/@vite' in page:
        raise ValueError('Expected the reviewed standalone JD')
    base = f'/careers/{args.slug}/assets/'
    for name in FILES[1:]:
        page = page.replace(f'"./{name}"', f'"{base}{name}"')
    page = page.replace('href="http://127.0.0.1:4173/careers"', 'href="/careers"')
    blobs['index.html'] = page.encode('utf-8')
    root = args.root.resolve()
    output = root / args.slug
    root.mkdir(parents=True, exist_ok=True)
    if output.exists() and (output.is_symlink() or output.resolve().parent != root):
        raise ValueError('Unsafe snapshot destination')
    registry_path = root / 'registry.json'
    registry = json.loads(registry_path.read_text('utf-8')) if registry_path.exists() else {'version': 1, 'openings': []}
    if registry.get('version') not in (1, 2) or not isinstance(registry.get('openings'), list):
        raise ValueError('Invalid registry')
    if registry_path.exists() or output.exists():
        backup = args.backup / datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%S%fZ')
        backup.mkdir(parents=True)
        if registry_path.exists():
            shutil.copyfile(registry_path, backup / 'registry.json')
        if output.exists():
            shutil.copytree(output, backup / args.slug)
    output.mkdir(exist_ok=True)
    for name, body in blobs.items():
        destination = output / name
        if destination.is_symlink():
            raise ValueError('Unsafe asset destination')
        destination.write_bytes(body)
    entry = {'slug': args.slug, 'source_url': opening['jd_url'],
             'files': {name: hashlib.sha256(body).hexdigest() for name, body in blobs.items()}}
    registry['openings'] = [item for item in registry['openings'] if item['slug'] != args.slug] + [entry]
    temporary = root / 'registry.json.tmp'
    temporary.write_text(json.dumps(registry, ensure_ascii=False, indent=2), encoding='utf-8')
    temporary.replace(registry_path)
    print(json.dumps({'installed': args.slug, 'bytes': sum(map(len, blobs.values())), 'files': len(blobs)}, ensure_ascii=False))


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--snapshot', type=Path, required=True)
    parser.add_argument('--root', type=Path, required=True)
    parser.add_argument('--backup', type=Path, required=True)
    parser.add_argument('--slug', required=True)
    parser.add_argument('--api-target', default='http://127.0.0.1:8000')
    install(parser.parse_args())
