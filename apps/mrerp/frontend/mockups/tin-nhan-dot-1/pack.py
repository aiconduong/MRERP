# LOCAL ONLY: fold the built page, its JS, its CSS and the logo into one HTML file that opens without a server.
import base64, pathlib, re, sys
src, out = pathlib.Path(sys.argv[1]), pathlib.Path(sys.argv[2])
page = src / 'mockups/tin-nhan-dot-1'
html = (page / 'index.html').read_text(encoding='utf-8')
logo = 'data:image/png;base64,' + base64.b64encode((src / 'brand/mr-ecom-logo.png').read_bytes()).decode()
read = lambda rel: (page / rel).resolve().read_text(encoding='utf-8')
def pics(css):  # the login pictures, wherever the build points at them
    return re.sub(r"url\(['\"]?[^)'\"]*brand/(login-\w+\.webp)['\"]?\)", lambda m: 'url(data:image/webp;base64,' + base64.b64encode((src / 'brand' / m.group(1)).read_bytes()).decode() + ')', css)
def js(m):
    code = read(m.group(1)).replace('/brand/mr-ecom-logo.png', logo)
    return '<script type="module">' + code.replace('</script', '<' + chr(92) + '/script') + '</script>'
html = re.sub(r'<script type="module" crossorigin src="([^"]+)"></script>', js, html)
html = re.sub(r'<link rel="stylesheet" crossorigin href="([^"]+)">', lambda m: '<style>' + pics(read(m.group(1))) + '</style>', html)
gifts = '{' + ','.join('"/gifts/%s":"data:image/webp;base64,%s"' % (f.name, base64.b64encode(f.read_bytes()).decode()) for f in sorted((src / 'gifts').glob('*.webp'))) + '}'
html = html.replace('<div id="root">', '<script>window.__GIFTS=' + gifts + '</script><div id="root">', 1)
assert not re.search(r'<(script|link)[^>]+(src|href)="\.', html)
out.parent.mkdir(parents=True, exist_ok=True)
out.write_text(html, encoding='utf-8')
print(out, round(out.stat().st_size / 1e6, 2), 'MB')
