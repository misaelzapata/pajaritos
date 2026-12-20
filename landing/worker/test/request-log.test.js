// The log lines: what a request says about itself, never an email or an IP address.
import { describe, expect, it } from "vitest";
import { requestFacts } from "../src/request-log.js";

describe("requestFacts", () => {
  const request = new Request("https://pajaritos.app/en/?utm_source=instagram&utm_campaign=benteveo&email=x@y.z", {
    headers: {
      Referer: "https://l.instagram.com/some/path?u=1",
      "CF-Connecting-IP": "203.0.113.7",
      "Accept-Language": "es-AR,es;q=0.9",
      "User-Agent": "Mozilla/5.0 (iPhone)",
    },
    cf: { country: "AR", city: "Córdoba", colo: "EZE", asn: 7303, asOrganization: "Telecom Argentina" },
  });
  const facts = requestFacts(request);

  it("keeps the page, the referrer's host, the campaign and Cloudflare's place", () => {
    expect(facts.path).toBe("/en/");
    expect(facts.referrer).toBe("l.instagram.com");
    expect(facts.utm).toEqual({ utm_source: "instagram", utm_campaign: "benteveo" });
    expect(facts.country).toBe("AR");
    expect(facts.city).toBe("Córdoba");
    expect(facts.network).toBe("Telecom Argentina");
    expect(facts.language).toBe("es-AR");
  });

  it("never carries the IP address or other query values", () => {
    const line = JSON.stringify(facts);
    expect(line).not.toContain("203.0.113.7");
    expect(line).not.toContain("x@y.z");
  });
});

