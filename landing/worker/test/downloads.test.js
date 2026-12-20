// Exercise real local R2 streams with a tiny package. The production manifest still drives the public routes.
import { env, exports } from "cloudflare:workers";
import { release } from "../../site/js/release-config.js";
import { describe, expect, it, vi } from "vitest";
import { checksumList, downloadCatalog, downloadPrefix } from "../src/download-catalog.js";
import { serveDownload } from "../src/downloads.js";
import manifest from "../src/downloads.json" with { type: "json" };

const origin = "https://landing.test";
const catalog = downloadCatalog(manifest);
const name = "Multivista-142.0.0-darwin-universal.dmg";
const body = "0123456789";
const hash = "84d89877f0d4041efb6bf91a16f0248f2fd573e6af05c19f96bedb9f882f7882";
const fixtures = downloadCatalog({ version: "142.0.0", files: [{ name, bytes: body.length, sha256: hash }] });
const key = fixtures.get(name).key;
const contents = async (response) => new TextDecoder().decode(await response.arrayBuffer());

function read(options = {}, bucket = env.DOWNLOADS) {
  return serveDownload(new Request(origin + downloadPrefix + name, options), bucket, fixtures);
}

describe("the download page", () => {
  it.each([
    ["/downloads/", "/en/downloads/", "Descargar", "Próximamente"],
    ["/en/downloads/", "/downloads/", "Download", "Coming soon"],
  ])("offers only the web app and the listed Go packages at %s", async (path, other, action, pending) => {
    const response = await exports.default.fetch(origin + path);
    if (!release.downloads) {
      expect(response.status).toBe(404);
      return;
    }
    expect(response.status).toBe(200);
    const html = await response.text();
    expect(html).toContain('rel="canonical" href="https://pajaritos.app' + path + '"');
    expect(html).toContain('href="' + other + '"');
    expect(html).toContain('class="watch-action" href="/"');
    expect(html).not.toMatch(/checksums|sha256/i);
    expect(html).not.toMatch(/{{|data-pending|Android|SwiftUI|iPhone|\.apk|\.onnx|\.tflite|huggingface\.co/);
    expect(html.includes(release.source)).toBe(release.published);
    expect(html).toContain("Google Analytics");
    expect(html.indexOf("app-links.js")).toBeLessThan(html.indexOf("tag-manager.js"));
    expect(html).not.toMatch(/product-tabs\.js|signup\.js/);
    for (const os of ["Windows", "Mac", "Linux"]) {
      const row = html.slice(html.indexOf("<h2>" + os + "</h2>")).split("</li>")[0];
      const files = [...catalog.values()].filter((file) => file.platform === os.toLowerCase());
      expect(row.includes(pending)).toBe(!files.length);
      expect(row.includes("href=")).toBe(!!files.length);
      for (const file of files) {
        expect(row).toContain('href="' + downloadPrefix + file.name + '"');
        expect(row).toContain(action);
      }
    }
    expect(html.match(/class="package-link"/g)?.length ?? 0).toBe(catalog.size);
    expect((await exports.default.fetch(origin + "/css/downloads.css")).status).toBe(200);
  });

  it("exposes a checksum list only for a release with files", async () => {
    const url = origin + downloadPrefix + "SHA256SUMS";
    const actual = await exports.default.fetch(url);
    expect(actual.status).toBe(catalog.size ? 200 : 404);
    if (catalog.size) expect(await actual.text()).toBe(checksumList(catalog));
    const expected = checksumList(fixtures);
    const response = await serveDownload(new Request(url), null, fixtures);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toMatch(/^text\/plain/);
    expect(await response.text()).toEqual(expected);
    const head = await serveDownload(new Request(url, { method: "HEAD" }), null, fixtures);
    expect(head.headers.get("content-length")).toBe(String(expected.length));
    expect(await head.text()).toBe("");
  });

  it("refuses other objects and methods, including files present in the bucket", async () => {
    await env.DOWNLOADS.put("private.dmg", body);
    for (const file of ["", "private.dmg", "mobile.apk", "sub/" + name, "%2f" + name, name + ".bak"]) {
      const response = await exports.default.fetch(origin + downloadPrefix + file, { redirect: "manual" });
      expect([file, response.status]).toEqual([file, 404]);
    }
    for (const file of ["SHA256SUMS", ...fixtures.keys()]) {
      const request = new Request(origin + downloadPrefix + file, { method: "POST" });
      const method = await serveDownload(request, env.DOWNLOADS, fixtures);
      expect(method.status).toBe(405);
      expect(method.headers.get("allow")).toBe("GET, HEAD");
    }
  });

  it("never returns a partial upload or a package absent from this release", async () => {
    expect((await read()).status).toBe(404);
    await env.DOWNLOADS.put(key, body.slice(0, 9), { customMetadata: { sha256: hash } });
    expect((await read()).status).toBe(503);
    const file = catalog.values().next().value;
    if (file) await env.DOWNLOADS.put(file.key, body);
    const response = await exports.default.fetch(origin + downloadPrefix + (file?.name ?? name));
    expect(response.status).toBe(file ? 503 : 404);
  });
});

describe("streaming an allowed package from R2", () => {
  it("keeps the body as a stream and sends a filename, verified size, type and validator", async () => {
    await env.DOWNLOADS.put(key, body, { customMetadata: { sha256: hash } });
    const response = await read();
    expect(response.status).toBe(200);
    expect(response.body).toBeInstanceOf(ReadableStream);
    expect(response.headers.get("content-type")).toBe("application/x-apple-diskimage");
    expect(response.headers.get("content-disposition")).toBe('attachment; filename="' + name + '"');
    expect(response.headers.get("accept-ranges")).toBe("bytes");
    expect(response.headers.get("etag")).toBe('"' + hash + '"');
    expect(response.headers.get("content-length")).toBe("10");
    expect(await contents(response)).toBe(body);
  });

  it("uses a metadata-only read for HEAD", async () => {
    await env.DOWNLOADS.put(key, body, { sha256: hash });
    const bucket = { head: vi.fn((path) => env.DOWNLOADS.head(path)), get: vi.fn() };
    const response = await read({ method: "HEAD" }, bucket);
    expect(bucket.get).not.toHaveBeenCalled();
    expect(bucket.head).toHaveBeenCalledWith(key);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-length")).toBe("10");
    expect(await contents(response)).toBe("");
  });

  it.each([
    ["bytes=2-5", "2345", "2-5"],
    ["bytes=7-", "789", "7-9"],
    ["bytes=8-20", "89", "8-9"],
    ["bytes=-3", "789", "7-9"],
    ["bytes=-400", body, "0-9"],
    ["bytes=0-0", "0", "0-0"],
  ])("resumes %s with just the requested bytes", async (range, expected, bounds) => {
    await env.DOWNLOADS.put(key, body, { customMetadata: { sha256: hash } });
    const response = await read({ headers: { Range: range, "If-Range": '"' + hash + '"' } });
    expect(response.status).toBe(206);
    expect(response.headers.get("content-range")).toBe("bytes " + bounds + "/10");
    expect(response.headers.get("content-length")).toBe(String(expected.length));
    expect(await contents(response)).toBe(expected);
  });

  it("starts over for a different If-Range and rejects invalid or unsatisfiable ranges", async () => {
    await env.DOWNLOADS.put(key, body, { customMetadata: { sha256: hash } });
    const full = await read({ headers: { Range: "bytes=3-", "If-Range": '"old"' } });
    expect(full.status).toBe(200);
    expect(await contents(full)).toBe(body);
    for (const value of ["bytes=10-", "bytes=-0", "bytes=4-1", "bytes=1-2,4-5", "bytes=-", "bad"]) {
      const response = await read({ headers: { Range: value } });
      expect([value, response.status]).toEqual([value, 416]);
      expect(response.headers.get("content-range")).toBe("bytes */10");
    }
  });

  it("rejects files with no saved digest or contradictory digests even if their sizes match", async () => {
    await env.DOWNLOADS.put(key, body);
    expect((await read()).status).toBe(503);
    expect((await read({ method: "HEAD" })).status).toBe(503);
    expect((await read({ headers: { Range: "bytes=1-3" } })).status).toBe(503);
    await env.DOWNLOADS.put(key, body, { sha256: hash, customMetadata: { sha256: "0".repeat(64) } });
    expect((await read()).status).toBe(503);
  });

  it("rejects a mismatched checksum or unavailable bucket without leaking internals", async () => {
    await env.DOWNLOADS.put(key, body, { customMetadata: { sha256: "f".repeat(64) } });
    expect((await read()).status).toBe(503);
    expect((await read({}, null)).status).toBe(503);
    const error = await read({}, { get: () => { throw new Error("private key"); } });
    expect(error.status).toBe(503);
    expect(await error.text()).toBe("");
  });
});
