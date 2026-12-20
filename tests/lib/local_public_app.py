"""Serve the public app from local files only, for isolated browser journeys."""
import mimetypes
from urllib.parse import unquote, urlsplit

ORIGIN = "https://pajaritos.test/app/"


def local_copy(folder, blocked, origin=ORIGIN):
    """Map GETs under the selected app origin to the app folder and record every disallowed request."""
    folder = folder.resolve()
    site = urlsplit(origin)
    local_blob = f"blob:{site.scheme}://{site.netloc}/"

    def send(route):
        request = route.request
        # WebKit routes media and previews from the page's own in-memory object URLs.
        if request.method == "GET" and request.url.startswith(local_blob):
            route.continue_()
            return
        if not request.url.startswith(origin) or request.method != "GET":
            blocked.append((request.method, request.url))
            route.abort()
            return
        name = unquote(urlsplit(request.url).path[len(site.path):]) or "index.html"
        file = (folder / name).resolve()
        if not file.is_relative_to(folder) or not file.is_file():
            route.fulfill(status=404, body="")
            return
        mime = mimetypes.guess_type(str(file))[0] or "application/octet-stream"
        if file.suffix in [".js", ".mjs"]:
            mime = "text/javascript"
        route.fulfill(path=file, content_type=mime)
    return send
