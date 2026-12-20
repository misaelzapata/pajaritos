"""Build the isolated scanner page and a synthetic 1080p camera video from a connection QR.

No camera, private data, model or network is used. ffmpeg is needed only to encode
an MP4 for WebKit and a short looping Y4M camera file for Chromium.
"""
import json
import pathlib
import re
import struct
import subprocess
import zlib


def scanner_page(html):
    """Use the app's layout while leaving models, updates and joining idle."""
    # Deferred sheets remain print-only unless their load listener runs before the links.
    html = re.sub(r'<script\b(?![^>]*\sid="secondary-styles")[^>]*>[\s\S]*?</script>', '', html)
    return re.sub(r'<link\b[^>]*rel="modulepreload"[^>]*>', '', html)


def make_fixture(folder, fixture_json=None, side=630):
    folder = pathlib.Path(folder)
    folder.mkdir(parents=True, exist_ok=True)
    fixture_json = fixture_json or pathlib.Path(__file__).resolve().parents[1] / "fixtures" / "qr_codes.json"
    data = json.loads(pathlib.Path(fixture_json).read_text())
    code = data["codes"][1]
    rows, width, height = code["rows"], 1920, 1080
    pixels = bytearray([108]) * (width * height)
    left, top, count = (width - side) // 2, (height - side) // 2, len(rows) + 8
    for y in range(top, top + side):
        start = y * width + left
        pixels[start:start + side] = bytes([255]) * side
    for y, row in enumerate(rows):
        for x, value in enumerate(row):
            if value != "1":
                continue
            x0 = left + (x + 4) * side // count
            x1 = left + (x + 5) * side // count
            y0 = top + (y + 4) * side // count
            y1 = top + (y + 5) * side // count
            for target_y in range(y0, y1):
                start = target_y * width + x0
                pixels[start:start + x1 - x0] = bytes(x1 - x0)

    def chunk(kind, content):
        return struct.pack(">I", len(content)) + kind + content + struct.pack(">I", zlib.crc32(kind + content) & 0xffffffff)

    raw = b"".join(b"\0" + pixels[y * width:(y + 1) * width] for y in range(height))
    png = (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", width, height, 8, 0, 0, 0, 0))
           + chunk(b"IDAT", zlib.compress(raw)) + chunk(b"IEND", b""))
    picture = folder / "qr.png"
    picture.write_bytes(png)
    video = folder / "qr.mp4"
    webm = folder / "qr.webm"
    camera = folder / "qr.y4m"
    frame = folder / "qr-frame.png"
    common = ["ffmpeg", "-nostdin", "-v", "error", "-y", "-loop", "1", "-i", str(picture), "-r", "30"]
    subprocess.run(common + ["-t", "1", "-an", "-c:v", "libx264", "-preset", "ultrafast", "-crf", "10",
                             "-pix_fmt", "yuv420p", "-movflags", "+faststart", str(video)], check=True)
    subprocess.run(common + ["-t", "1", "-an", "-c:v", "libvpx", "-deadline", "realtime", "-cpu-used", "8",
                             "-pix_fmt", "yuv420p", str(webm)], check=True)
    subprocess.run(common + ["-frames:v", "3", "-pix_fmt", "yuv420p", str(camera)], check=True)
    subprocess.run(["ffmpeg", "-nostdin", "-v", "error", "-y", "-i", str(video), "-frames:v", "1", str(frame)], check=True)
    return {"text": code["text"], "video": video, "camera": camera, "picture": picture}
