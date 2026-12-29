// What search engines find: every page people reach answers at one clean address, names it as its canonical address,
// declares its language and links each of its other languages, which link it back. The app's files and Multivista's
// tool page stay out of the index, robots.txt blocks nothing a page needs, and the sitemap lists exactly the pages.
import { exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { release } from "../../site/js/release-config.js";

const SITE = "https://pajaritos.app";
const request = (path) => exports.default.fetch("https://landing.test" + path, { redirect: "manual" });
// Each section of the presentation in each language; the app has one address for every language.
const SECTIONS = release.downloads ? ["info/", "downloads/"] : ["info/"];
const LANGUAGES = { es: "/", en: "/en/" };
const PRESENTATION = SECTIONS.flatMap((section) => Object.values(LANGUAGES).map((home) => home + section));
const PAGES = ["/", ...PRESENTATION];

function head(html) {
  const part = html.slice(0, html.indexOf("</head>") > 0 ? html.indexOf("</head>") : html.length);
  const links = (rel) => [...part.matchAll(new RegExp(`<link rel="${rel}"([^>]*)>`, "g"))].map((match) => match[1]);
  return {
    lang: html.match(/<html\b[^>]*\blang="([^"]+)"/)?.[1],
    title: part.match(/<title>([^<]+)<\/title>/)?.[1],
    description: part.match(/<meta\s+name="description"\s+content="([^"]+)"/)?.[1],
    robots: part.match(/<meta name="robots" content="([^"]+)"/)?.[1] ?? null,
    canonical: links("canonical").map((attributes) => attributes.match(/href="([^"]+)"/)[1]),
    alternates: Object.fromEntries(
      links("alternate").map((attributes) => [
        attributes.match(/hreflang="([^"]+)"/)[1],
        attributes.match(/href="([^"]+)"/)[1],
      ]),
    ),
  };
}

const read = async (path) => {
  const response = await request(path);
  return { response, head: head(await response.text()) };
};

// Google's reading of a Disallow rule: a path prefix in which * stands for any characters and a final $ ends the path.
function disallows(rule, path) {
  const anchored = rule.endsWith("$");
  const body = anchored ? rule.slice(0, -1) : rule;
  const pattern = body
    .split("*")
    .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&"))
    .join(".*");
  return new RegExp("^" + pattern + (anchored ? "$" : "")).test(path);
}

describe("search engines", () => {
  it("find each page at its own address, which it names as its one canonical address, with no noindex", async () => {
    for (const path of PAGES) {
      const { response, head: page } = await read(path);
      expect(response.status, path).toBe(200);
      expect(response.headers.get("X-Robots-Tag"), path).toBeNull();
      expect(page.robots, path).toBeNull();
      expect(page.canonical, path).toEqual([SITE + path]);
      expect(page.title, path).toBeTruthy();
      expect(page.description, path).toBeTruthy();
    }
  });

  it("find every language of a presentation page from each of them, and each language at its own address", async () => {
    for (const section of SECTIONS) {
      const pages = Object.entries(LANGUAGES).map(([code, home]) => [code, SITE + home + section]);
      const expected = Object.fromEntries(pages);
      expected["x-default"] = expected.es;
      const titles = new Set();
      for (const [code, home] of Object.entries(LANGUAGES)) {
        const { head: page } = await read(home + section);
        expect(page.alternates, home + section).toEqual(expected);
        expect(page.canonical).toEqual([expected[code]]);
        expect(page.lang.split("-")[0], home + section).toBe(code);
        titles.add(page.title);
      }
      expect(titles.size, section).toBe(Object.keys(LANGUAGES).length);
    }
  });

  it("find the app at the root, one address for every language, which no other language page claims", async () => {
    const { head: app } = await read("/");
    expect(app.alternates).toEqual({});
    for (const path of PRESENTATION) {
      const { head: page } = await read(path);
      expect(Object.values(page.alternates), path).not.toContain(SITE + "/");
    }
  });

  it("leave Multivista's tool page and the app's files out of the index", async () => {
    const viewer = await read("/multivista/");
    expect(viewer.response.headers.get("X-Robots-Tag")).toBe("noindex");
    expect(viewer.head.robots).toBe("noindex");
    expect(viewer.head.canonical).toEqual([SITE + "/multivista/"]);
    for (const path of ["/app/manifest.json", "/app/sw.js", "/app/licencias", "/app/multivista/_art/wordmark.svg"]) {
      expect((await request(path)).headers.get("X-Robots-Tag"), path).toBe("noindex");
    }
  });

  it("read a sitemap of exactly the pages and their languages, named by a robots.txt that hides no page's file", async () => {
    const sitemap = await (await request("/sitemap.xml")).text();
    const robots = await (await request("/robots.txt")).text();
    const listed = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((match) => match[1]);
    expect(listed.sort()).toEqual(PAGES.map((path) => SITE + path).sort());
    expect(sitemap).not.toMatch(/\/app\/|multivista/);
    for (const path of PRESENTATION) {
      const { head: page } = await read(path);
      for (const [code, address] of Object.entries(page.alternates)) {
        expect(sitemap, path).toContain(`<xhtml:link rel="alternate" hreflang="${code}" href="${address}" />`);
      }
    }
    expect(robots).toContain("Sitemap: https://pajaritos.app/sitemap.xml");
    const blocked = [...robots.matchAll(/^Disallow: (\S+)/gm)].map((match) => match[1]);
    const open = [
      "/", "/app/", "/app/sw.js", "/multivista/", "/css/landing.css", "/img/share/visits.es.png",
      "/app/locales/es.js", "/app/v150.7/locales/es.js", "/app/v1.0.0-rc.1/locales/es.js",
    ];
    for (const path of open) {
      expect(blocked.some((rule) => disallows(rule, path)), path).toBe(false);
    }
    for (const path of ["/app/locales/", "/app/v1.0.0-rc.1/locales/", "/app/v150.7/locales/", "/app/v149.10/locales/"]) {
      expect(blocked.some((rule) => disallows(rule, path)), path).toBe(true);
    }
  });
});
