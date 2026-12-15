"""Create a self-contained copy of the book without changing its text."""

import base64
import mimetypes
from pathlib import Path
import re
import sys

project = Path(__file__).resolve().parent
dist = project / "dist"
destination = Path(sys.argv[1]) if len(sys.argv) > 1 else project / "book.html"


def data_url(relative):
    asset = dist / relative
    mime = mimetypes.guess_type(asset.name)[0] or "application/octet-stream"
    return "data:" + mime + ";base64," + base64.b64encode(asset.read_bytes()).decode("ascii")


css = (dist / "style.css").read_text(encoding="utf-8")


def embed_css_asset(match):
    value = next(group for group in match.groups() if group is not None)
    if value.startswith(("data:", "#")):
        return match.group(0)
    return "url('" + data_url(value) + "')"


css = re.sub(r'''url\((?:"([^"]*)"|'([^']*)'|([^)]*))\)''', embed_css_asset, css)
html = (dist / "index.html").read_text(encoding="utf-8")
html = html.replace('href="assets/favicon.svg"', 'href="' + data_url("assets/favicon.svg") + '"')
html = re.sub(r'  <link rel="preload"[^>]+>\s*', "", html)
html = html.replace('<link rel="stylesheet" href="style.css">', "<style>" + css + "</style>")
scripts = []
for filename in ("content.js", "app.js"):
    html = html.replace(f'  <script defer src="{filename}"></script>\n', "")
    source = (dist / filename).read_text(encoding="utf-8")
    source = re.sub(r"</script", r"<\\/script", source, flags=re.IGNORECASE)
    scripts.append("<script>" + source + "</script>")
html = html.replace("</body>", "\n".join(scripts) + "\n</body>")
destination.parent.mkdir(parents=True, exist_ok=True)
destination.write_text(html, encoding="utf-8")
print(f"Saved {destination} ({destination.stat().st_size:,} bytes)")
