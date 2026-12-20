// The presentation as the Worker serves it at /info/: one page per language, the same form in both, the security
// headers, the v129 addresses that keep working, and the worker that retires v129's copy of the app at the root.
import { exports } from "cloudflare:workers";
import { release } from "../../site/js/release-config.js";
import { describe, expect, it } from "vitest";

async function page(path) {
  const response = await exports.default.fetch(`https://landing.test${path}`, { redirect: "manual" });
  const asset = response.headers.get("content-type")?.startsWith("image/");
  if (asset) await response.arrayBuffer();
  return { response, html: asset ? "" : await response.text() };
}

// The ids and field names a page's script and the worker rely on, in order.
function formShape(html) {
  return Array.from(html.matchAll(/\b(?:id|name|for)="([^"]+)"/g), (match) => match[1]);
}

describe("the site", () => {
  it("serves package availability separately from the app and analytics", async () => {
    const { response, html } = await page("/downloads/available.json");
    if (!release.downloads) return expect(response.status).toBe(404);
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toContain("application/json");
    expect(response.headers.get("Cache-Control")).toContain("no-store");
    expect(JSON.parse(html).files).toBeInstanceOf(Array);
    expect(html).not.toMatch(/sha256|\bkey\b|signup|gtm|analytics/i);
  });

  it("serves localized information at /info/ and /en/info/", async () => {
    const spanish = await page("/info/");
    const english = await page("/en/info/");

    expect(spanish.response.status).toBe(200);
    expect(spanish.html).toContain('<html lang="es-AR">');
    expect(spanish.html).toContain('name="language" value="es"');
    expect(english.response.status).toBe(200);
    expect(english.html).toContain('<html lang="en">');
    expect(english.html).toContain('name="language" value="en"');
  });

  it("keeps showing the pages at their v129 addresses, /info/ and /en/info/", async () => {
    const spanish = (await page("/info/")).html;
    const english = (await page("/en/info/")).html;
    for (const [path, html] of [["/info", spanish], ["/info/", spanish], ["/en/info", english], ["/en/info/", english]]) {
      const moved = await page(path);
      expect(moved.response.status).toBe(200);
      expect(moved.html).toBe(html);
    }
  });

  it("sends the v129 addresses of the pages' files to the root, where they are again", async () => {
    const response = (await page("/info/css/landing.css?v=1")).response;
    expect(response.status).toBe(302);
    expect(response.headers.get("Location")).toBe("https://landing.test/css/landing.css?v=1");
    expect((await page("/css/landing.css")).response.status).toBe(200);
  });

  it("loads the app-link script before anything else in both languages", async () => {
    for (const path of ["/info/", "/en/info/"]) {
      const { html } = await page(path);
      const head = html.slice(html.indexOf("<head>"), html.indexOf("</head>"));
      const loads = [...head.matchAll(/<(?:script|link)\b[^>]*>/g)].map((match) => match[0]);
      expect(loads[0]).toBe('<script src="/js/app-links.js">');
    }
    const script = await page("/js/app-links.js");
    expect(script.response.status).toBe(200);
    expect(script.response.headers.get("Content-Type")).toContain("javascript");
  });

  it("has the same form, honeypot and status messages in both languages", async () => {
    const spanish = await page("/info/");
    const english = await page("/en/info/");

    expect(formShape(english.html)).toEqual(formShape(spanish.html));
    expect(formShape(spanish.html)).toEqual(
      expect.arrayContaining(["signup-form", "choice", "email", "web", "signup-done", "signup-invalid"]),
    );
  });

  it("makes the app at the root the primary action and keeps hash links to every product", async () => {
    for (const [path, label, countries] of [
      ["/info/", "Abrir la app", "Países"],
      ["/en/info/", "Open the app", "Countries"],
    ]) {
      const { html } = await page(path);
      expect(html).toContain(`class="watch-action" href="/">▶︎ ${label}</a>`);
      expect(html).toContain('href="#modelos">' + countries + "</a>");
      expect(html).not.toContain("species-search");
      const links = [...html.matchAll(/id="tab-[a-z]+" href="#([a-z]+)"/g)].map((match) => match[1]);
      expect(links).toEqual(["navegador", "escritorio", "multivista", "modelos"]);
      for (const id of links) expect(html).toContain(`id="${id}" class="product-panel page-width"`);
      expect(html.indexOf('class="watch-action"')).toBeLessThan(html.indexOf("data-tabs"));
      expect(html).toContain('action="/api/signup" method="post"');
      expect(html).toContain('<script src="/js/tag-manager.js"></script>');
      expect(html).not.toContain("googletagmanager.com/gtm.js");
    }
  });

  it("explains what the web app does and shows the Visits preview in both languages", async () => {
    for (const [path, language, promises] of [
      ["/info/", "es", ["Apuntá el celular", "sin instalar nada", "saca una foto, graba un video", "Todo queda en casa"]],
      ["/en/info/", "en", ["Point your phone", "nothing to install", "takes a photo, records a video", "Everything stays at home"]],
    ]) {
      const { html } = await page(path);
      const positions = promises.map((promise) => html.indexOf(promise, html.indexOf("<main>")));
      expect(positions).not.toContain(-1);
      expect(positions).toEqual([...positions].sort((a, b) => a - b));
      expect(html).toMatch(new RegExp(`src="/img/screens/visits\\.${language}\\.webp"[^>]+alt="[^"]+"`));
      expect((await page(`/img/screens/visits.${language}.webp`)).response.status).toBe(200);
    }
  });

  it("names only files that the site serves", async () => {
    for (const path of ["/info/", "/en/info/"]) {
      const { html } = await page(path);
      const files = [...html.matchAll(/(?:href|src)="(\/[^"#?]*\.[a-z]+)"/g)].map((match) => match[1]);
      expect(files.length).toBeGreaterThan(10);
      for (const file of new Set(files)) expect([file, (await page(file)).response.status]).toEqual([file, 200]);
      for (const file of files) expect(file).not.toMatch(/^\/info\//);
    }
  });

  it("puts the hero ahead of the sign-up on both presentation pages", async () => {
    for (const path of ["/info/", "/en/info/"]) {
      const { html } = await page(path);
      const positions = ['class="watch-action"', 'id="navegador"', 'id="signup-form"'].map((marker) => html.indexOf(marker));
      expect(positions).not.toContain(-1);
      expect(positions).toEqual([...positions].sort((a, b) => a - b));
    }
  });

  it("keeps the presentation preview separate from retired credited hero assets", async () => {
    for (const path of ["/info/", "/en/info/"]) {
      const { html } = await page(path);
      expect(html).not.toContain("/img/photos/");
      for (const [, credit] of html.matchAll(/class="photo-credit">([^<]*)</g)) {
        expect(credit).toMatch(/ · CC(?:&nbsp;| )BY$/);
      }
    }
  });

  it("hides the private repository, pending links and technical copy", async () => {
    for (const [path, made] of [["/info/", "Hecho en Córdoba"], ["/en/info/", "Made in Córdoba"]]) {
      const { html } = await page(path);
      expect(html).not.toMatch(/data-pending|data-release-link|Coming soon|Próximamente/i);
      expect(html.includes(release.source)).toBe(release.published);
      expect(html.includes("Fork me")).toBe(release.published);
      expect(html).toContain("/img/cordoba-arch.webp");
      expect(html).toContain(made);
      expect(html).toContain("Google Analytics");
      expect(html).toContain("cookies");
      expect(html).toContain('class="brand-pole"');
      expect(html).not.toMatch(/DEIM|COCO-SSD|ONNX|WASM|GPU|BirdTrace|Hugging Face|Colab|Drive|CC BY|Apache-|licen[sc]|milisegundos|milliseconds|\d+ MB/i);
      expect(html.replace(/<[^>]*>/g, "")).not.toMatch(/modelos?|models?|finders?|buscadores?|species count/i);
    }
    expect((await page("/js/release-config.js")).response.status).toBe(404);
  });

  it("links the viewer and the matching downloads page without changing the product anchors", async () => {
    for (const [path, downloads] of [["/info/", "/downloads/"], ["/en/info/", "/en/downloads/"]]) {
      const { html } = await page(path);
      const desktop = html.slice(html.indexOf('<section id="escritorio"'), html.indexOf('<section id="multivista"'));
      expect(desktop).toContain('href="/app/multivista/"');
      expect(desktop.includes('href="' + downloads + '"')).toBe(release.downloads);
      expect(html.slice(0, html.indexOf("<main>")).includes('href="' + downloads + '"')).toBe(release.downloads);
      if (!release.downloads) expect(html).not.toContain("/downloads/");
    }
  });

  it("lists the five countries with local names in both languages", async () => {
    for (const [path, countries] of [
      ["/info/", ["Argentina", "Estados Unidos", "Irlanda", "Japón", "Reino Unido"]],
      ["/en/info/", ["Argentina", "United States", "Ireland", "Japan", "United Kingdom"]],
    ]) {
      const { html } = await page(path);
      const list = html.match(/<ul class="country-list">([\s\S]*?)<\/ul>/)[1];
      expect([...list.matchAll(/<li>([^<]+)<\/li>/g)].map((match) => match[1])).toEqual(countries);
    }
  });

  it("keeps presentation analytics and denies camera access in both languages", async () => {
    for (const [path, canonical] of [["/info/", "/info/"], ["/en/info/", "/en/info/"]]) {
      const { response, html } = await page(path);
      const policy = response.headers.get("Content-Security-Policy");
      expect(policy).toContain("default-src 'none'");
      expect(policy).toContain("https://*.googletagmanager.com");
      expect(policy).toContain("https://static.cloudflareinsights.com");
      expect(policy).not.toContain("'wasm-unsafe-eval'");
      expect(response.headers.get("Cache-Control")).not.toContain("no-transform");
      expect(response.headers.get("Set-Cookie")).toBeNull();
      expect(response.headers.get("Permissions-Policy")).toBe("camera=(), microphone=(), geolocation=()");
      expect(response.headers.get("Referrer-Policy")).toBe("no-referrer");
      expect(html).toContain(`rel="canonical" href="https://pajaritos.app${canonical}"`);
      expect(html).toContain('hreflang="es" href="https://pajaritos.app/info/"');
      expect(html).toContain('hreflang="en" href="https://pajaritos.app/en/info/"');
      expect(html).toContain('hreflang="x-default" href="https://pajaritos.app/info/"');
    }
    const tagManager = await page("/js/tag-manager.js");
    expect(tagManager.response.status).toBe(200);
    expect(tagManager.html).toContain('"https://www.googletagmanager.com/gtm.js?id=GTM-5FP7QCNB"');
  });

  it("shares each page with its own language's wide and square images", async () => {
    for (const [language, base] of [["es", "/"], ["en", "/en/"]]) {
      for (const section of release.downloads ? ["info/", "downloads/"] : ["info/"]) {
        const { html } = await page(base + section);
        for (const name of ["visits", "square"]) {
          const url = `https://pajaritos.app/img/share/${name}.${language}.png`;
          expect(html).toContain(`property="og:image" content="${url}"`);
          if (name === "visits") expect(html).toContain(`name="twitter:image" content="${url}"`);
        }
      }
    }
  });

  it("serves both sizes for each released country and keeps Australia out of the site", async () => {
    for (const [name, height] of [["visits", 630], ["square", 1200]]) {
      for (const locale of ["es", "en", "en-GB", "en-IE", "ja"]) {
        const response = await exports.default.fetch(`https://landing.test/img/share/${name}.${locale}.png`);
        expect(response.status).toBe(200);
        expect(response.headers.get("Content-Type")).toBe("image/png");
        const bytes = new DataView(await response.arrayBuffer());
        expect(bytes.getUint32(16)).toBe(1200);
        expect(bytes.getUint32(20)).toBe(height);
      }
      expect((await page(`/img/share/${name}.en-AU.png`)).response.status).toBe(404);
    }
  });

  it("serves the worker that retires the app's old copy at the root, not the app's worker", async () => {
    const { response, html } = await page("/sw.js");
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toContain("javascript");
    expect(html).toContain("self.registration.unregister()");
    expect(html).not.toMatch(/'pajaritos-v\d+'/);
    expect((await page("/manifest.json")).response.status).toBe(404);
  });

  it("lists both presentation pages and the app, and excludes the test area from crawling", async () => {
    const { html: sitemap } = await page("/sitemap.xml");
    const { html: robots } = await page("/robots.txt");

    const { html } = await page("/info/");
    const homes = [...html.matchAll(/<link rel="alternate" hreflang="[a-z]+" href="([^"]+)"/g)].map((match) => match[1]);
    expect(homes).toEqual(expect.arrayContaining(["https://pajaritos.app/info/", "https://pajaritos.app/en/info/"]));
    expect([...sitemap.matchAll(/<loc>([^<]+)/g)].map((match) => match[1])).toEqual([
      ...homes,
      ...(release.downloads ? homes.map((home) => new URL("../downloads/", home).href) : []),
      "https://pajaritos.app/",
    ]);
    expect(sitemap).toContain('hreflang="es" href="https://pajaritos.app/info/"');
    expect(sitemap).toContain('hreflang="en" href="https://pajaritos.app/en/info/"');
    expect(robots).toContain("Disallow: /_/");
    expect(robots).toContain("Disallow: /api/");
    expect(robots).toContain("Disallow: /downloads/files/");
    expect(robots).toContain("Sitemap: https://pajaritos.app/sitemap.xml");
  });
});
