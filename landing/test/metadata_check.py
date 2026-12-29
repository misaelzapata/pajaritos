"""Parse the built HTML, sitemap and local images. No network or browser is needed."""

import argparse
import json
import re
import struct
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import urljoin, urlsplit
from xml.etree import ElementTree

ORIGIN = "https://pajaritos.app"
LANDING = Path(__file__).resolve().parents[1]


class Head(HTMLParser):
    def __init__(self, html):
        super().__init__()
        self.meta, self.links, self.title, self.schema = {}, [], "", ""
        self.capture = None
        self.feed(html.partition("</head>")[0])

    def handle_starttag(self, tag, attrs):
        fields = dict(attrs)
        if tag == "meta":
            key = fields.get("property") or fields.get("name")
            if key:
                self.meta.setdefault(key, []).append(fields["content"])
        if tag == "link":
            self.links.append(fields)
        if tag == "title" or (tag == "script" and fields.get("type") == "application/ld+json"):
            self.capture = tag

    def handle_endtag(self, tag):
        if self.capture == tag:
            self.capture = None

    def handle_data(self, data):
        if self.capture == "title":
            self.title += data
        elif self.capture == "script":
            self.schema += data


def png_size(path):
    with path.open("rb") as image:
        header = image.read(24)
    assert header[:8] == b"\x89PNG\r\n\x1a\n", path
    return struct.unpack(">II", header[16:24])


def app_dictionaries(site):
    page = (site / "app/index.html").read_text()
    # a release folder of either numbering: v150.7/ or v1.0.0-rc.1/
    entry = re.search(r'src="((?:v\d+(?:\.\d+(?:\.\d+(?:-rc\.\d+)?)?)?/)?)js/main\.js"', page)
    assert entry, "the app must load its entry module"
    return site / "app" / entry[1] / "locales"


def app_locales(site):
    # Extra dictionaries such as ja-birds.js belong to a language, not to a separate install manifest.
    return sorted(file for file in app_dictionaries(site).glob("*.js") if re.fullmatch("[a-z]{2,3}", file.stem))


# `path` is the page's folder, against which its relative links resolve; `canonical` is its public address when that
# differs, as for the app, whose page the site shows at its root.
def check_head(site, path, head, language, title, description, alt, alternates, canonical=None):
    canonical = canonical or ORIGIN + path
    assert head.title == title and 0 < len(title) <= 60, (path, title)
    assert 0 < len(description) <= 160 and alt.strip()
    assert [link["href"] for link in head.links if link["rel"] == "canonical"] == [canonical]
    links = [(link["hreflang"], link["href"]) for link in head.links if link["rel"] == "alternate"]
    assert sorted(links) == sorted(alternates.items()), (path, links)
    has_cards = all((site / f"img/share/{name}.{language}.png").is_file() for name in ("visits", "square"))
    artwork = language if has_cards or language in ("es", "en") else "en"
    images = [f"{ORIGIN}/img/share/{name}.{artwork}.png" for name in ("visits", "square")]
    expected = {
        "description": [description], "og:title": [title], "og:type": ["website"], "og:site_name": ["Pajaritos"],
        "og:url": [canonical], "og:description": [description], "og:image": images,
        "og:image:width": ["1200", "1200"], "og:image:height": ["630", "1200"],
        "og:image:type": ["image/png"] * 2, "og:image:alt": [alt, alt],
        "twitter:card": ["summary_large_image"], "twitter:title": [title], "twitter:description": [description],
        "twitter:image": images[:1], "twitter:image:alt": [alt],
    }
    for key, values in expected.items():
        assert head.meta.get(key) == values, (path, key, head.meta.get(key), values)
    if path == "/app/":
        assert head.meta["theme-color"] in (["#fff8ec"], ["#0d0d0d"])
    else:
        assert head.meta["theme-color"] == ["#fff8ec", "#0d0d0d"]
    assert head.meta["og:locale"][0].startswith(language + "_")
    available = set(alternates) - {"x-default"} or {file.stem for file in app_locales(site)}
    others = head.meta["og:locale:alternate"]
    assert sorted(value.split("_")[0] for value in others) == sorted(available - {language})
    for image, height in zip(images, [630, 1200]):
        assert png_size(site / urlsplit(image).path.lstrip("/")) == (1200, height)
    icons = {link["sizes"]: link for link in head.links if link["rel"] in ("icon", "apple-touch-icon")}
    assert icons["180x180"]["rel"] == "apple-touch-icon"
    assert {"16x16 32x32 48x48", "96x96", "192x192"} <= icons.keys()
    for size, link in icons.items():
        file = site / urljoin(path, link["href"]).lstrip("/")
        assert file.is_file()
        if file.suffix == ".png":
            assert png_size(file) == tuple(map(int, size.split("x")))
    schema = json.loads(head.schema)
    assert schema["@context"] == "https://schema.org"
    website, *apps = schema["@graph"]
    assert website["@type"] == "WebSite" and website["url"] == ORIGIN + "/"
    assert apps[0]["operatingSystem"] == "Web" and apps[0]["url"] == ORIGIN + "/"
    if path != "/app/" and (site / "downloads/index.html").exists():
        assert apps[1]["operatingSystem"] == ["macOS", "Windows", "Linux"]
        assert apps[1]["url"] == urljoin(alternates[language], "../downloads/")
    for app in apps:
        assert app["@type"] == "SoftwareApplication" and app["offers"]["price"] == 0 and app["isAccessibleForFree"]


def messages(file):
    return json.loads(file.read_text().split("export default ", 1)[1].rstrip(";\n"))


def manifest_name(code):
    return "manifest.json" if code == "es" else f"manifest.{code}.json"


def check_app_head(site, head, code):
    words = messages(app_dictionaries(site) / f"{code}.js")
    name = manifest_name(code)
    manifest = json.loads((site / "app" / name).read_text())
    links = [link for link in head.links if link["rel"] == "manifest"]
    assert [link["href"] for link in links] == [name]
    supported = {file.stem for file in app_locales(site)
                 if all((site / f"img/share/{shape}.{file.stem}.png").is_file() for shape in ("visits", "square"))}
    assert set(links[0]["data-card-languages"].split()) == supported
    assert head.meta["og:locale"] == [manifest["lang"].replace("-", "_")]
    assert json.loads(head.schema)["@graph"][1]["description"] == words["sharing.description"]
    check_head(site, "/app/", head, code, words["sharing.title"], words["sharing.description"],
               words["sharing.imageAlt"], {}, canonical=ORIGIN + "/")


def check(site):
    locales = {file.stem: json.loads(file.read_text()) for file in (LANDING / "locales").glob("*.json")}
    sitemap = ElementTree.parse(site / "sitemap.xml")
    urls = {}
    for entry in sitemap.getroot():
        url = entry.findtext("{*}loc")
        assert url not in urls
        urls[url] = {link.get("hreflang"): link.get("href") for link in entry.findall("{*}link")}
    for section in ["info/", "downloads/"] if (site / "downloads/index.html").is_file() else ["info/"]:
        downloads = section == "downloads/"
        links = {code: ORIGIN + ("/" if code == "es" else f"/{code}/") + section for code in locales}
        links["x-default"] = links["es"]
        for code, words in locales.items():
            path = links[code].removeprefix(ORIGIN)
            html = (site / path.lstrip("/") / "index.html").read_text()
            assert urls.pop(links[code]) == links
            assert html.index("app-links.js") < html.index("tag-manager.js")
            check_head(site, path, Head(html), code, words["downloadTitle" if downloads else "title"],
                       words["downloadDescription" if downloads else "description"], words["shareAlt"], links)
            print("PASS", path)
    assert urls == {ORIGIN + "/": {}}
    page = site / "app/index.html"
    if page.is_file() and "data-version=" in (html := page.read_text()):
        assert "googletagmanager" not in html and "tag-manager.js" not in html
        assert '<base href="/app/" />' in html, "the page shown at the root must load its files from /app/"
        for file in app_locales(site):
            labels = messages(file)
            name = manifest_name(file.stem)
            manifest = json.loads((site / "app" / name).read_text())
            assert manifest["lang"].split("-")[0] == file.stem
            assert manifest["name"] == manifest["short_name"] == "Pajaritos"
            assert manifest["description"] == labels["sharing.description"]
            assert manifest["id"] == "./" and manifest["scope"] == manifest["start_url"] == "/"
            icons = manifest["icons"]
            assert {(icon["sizes"], icon.get("purpose", "any")) for icon in icons} == {
                ("192x192", "any"), ("512x512", "any"), ("512x512", "maskable")}
            for icon in icons:
                assert png_size(site / "app" / icon["src"]) == tuple(map(int, icon["sizes"].split("x")))
        check_app_head(site, Head(html), "es")
        print("PASS /app/")
    # Multivista's page, shown at /multivista/: one address and no search results, its release files named from the
    # app's folder so they load the same there (worker/scripts/viewer-page.mjs).
    viewer = site / "app/multivista/index.html"
    if viewer.is_file() and "data-version=" in page.read_text():
        text = viewer.read_text()
        head = Head(text)
        assert [link["href"] for link in head.links if link["rel"] == "canonical"] == [ORIGIN + "/multivista/"]
        assert head.meta.get("robots") == ["noindex"]
        assert not re.search(r"[\"']\.\./", text), "Multivista's page must name the app's files from the app's folder"
        print("PASS /multivista/")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--site", type=Path, default=LANDING / "dist")
    check(parser.parse_args().site)
