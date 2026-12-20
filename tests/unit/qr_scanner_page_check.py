"""The scanner fixture preserves the app's stylesheet activation without starting the app."""
from pathlib import Path
import re
import sys

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "tests" / "e2e"))
from qr_scanner_fixture import scanner_page

app = (ROOT / "app" / "index.html").read_text()
page = scanner_page(app)
sheet = re.search(r'<link\b[^>]*href="css/qr-scanner.css"[^>]*>', app)[0]
assert sheet in page, "the scanner stylesheet must keep its original media and path"
if 'media="print"' in sheet:
    loader = re.search(r'<script\b[^>]*id="secondary-styles"[^>]*>[\s\S]*?</script>', app)[0]
    assert loader in page[:page.index(sheet)], "the style loader must run before the deferred scanner sheet"
assert all('id="secondary-styles"' in tag for tag in re.findall(r'<script\b[^>]*>', page))
assert 'rel="modulepreload"' not in page
print("PASS isolated QR scanner keeps stylesheet activation and excludes app startup")
