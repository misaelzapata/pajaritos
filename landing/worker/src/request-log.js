// One structured log line per page view and per sign-up, for Cloudflare's Workers Logs (searchable by field in the
// dashboard). What was asked, from where, and how it was answered: never an email or an IP address.

/** The facts about a request that Cloudflare and the browser give for free. */
export function requestFacts(request) {
  const url = new URL(request.url);
  const cf = request.cf ?? {};
  const utm = Object.fromEntries([...url.searchParams].filter(([name]) => name.startsWith("utm_")));
  return {
    method: request.method,
    path: url.pathname,
    referrer: hostOf(request.headers.get("Referer")),
    utm: Object.keys(utm).length ? utm : null,
    country: cf.country ?? null,
    region: cf.region ?? null,
    city: cf.city ?? null,
    colo: cf.colo ?? null,
    asn: cf.asn ?? null,
    network: cf.asOrganization ?? null,
    language: (request.headers.get("Accept-Language") ?? "").split(",")[0] || null,
    userAgent: request.headers.get("User-Agent")?.slice(0, 200) ?? null,
    httpProtocol: cf.httpProtocol ?? null,
  };
}

/** Writes one JSON line; Workers Logs indexes its fields. */
export function logEvent(event, fields) {
  console.log(JSON.stringify({ event, ...fields }));
}

function hostOf(address) {
  if (!address) {
    return null;
  }
  try {
    return new URL(address).host;
  } catch {
    return null;
  }
}
