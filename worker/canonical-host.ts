// Custom domain. Production answers on three hosts: the address the
// app lives at, plus the others, whose pages 301 there with path and query kept
// (the browser keeps the `#/…` part itself). `/api/*` is never redirected on any
// host: webhooks POST there, and a 301 would turn the POST into a GET.
//
// The address the app lives at is APP_URL's host, so the switch from the old
// workers.dev address to acecrm.cloud happens when the cutover sets
// APP_URL, together with every link and callback that APP_URL builds (email
// links, the Google Calendar callback whose binding cookie belongs to the host
// the app runs on). Putting APP_URL back undoes it. Hosts outside this
// list (dev, local, tests) and an unset APP_URL redirect nothing.
export const PRODUCTION_HOSTS = [
  "acecrm.cloud",
  "www.acecrm.cloud",
  "flowbase.sybertechlabs.workers.dev",
] as const;

const productionHost = (host: string) =>
  (PRODUCTION_HOSTS as readonly string[]).includes(host.toLowerCase());

const isApiPath = (path: string) => path === "/api" || path.startsWith("/api/");

// Where a page request belongs, as an origin, or null when this host serves it.
export function canonicalOrigin(url: URL, appUrl: string | undefined): string | null {
  if (isApiPath(url.pathname) || !productionHost(url.hostname) || !appUrl) return null;
  let target: URL;
  try {
    target = new URL(appUrl);
  } catch {
    return null;
  }
  if (target.protocol !== "https:" || !productionHost(target.hostname)) return null;
  if (target.hostname === url.hostname.toLowerCase()) return null;
  return target.origin;
}

// The 301 for a page request on a host the app has moved from, or null.
export function canonicalRedirect(url: URL, appUrl: string | undefined): Response | null {
  const origin = canonicalOrigin(url, appUrl);
  if (!origin || url.pathname === "/sw.js") return null;
  return new Response(null, {
    status: 301,
    headers: { Location: `${origin}${url.pathname}${url.search}` },
  });
}

// A browser that used the old address keeps its offline service worker,
// which answers page loads from its cache without asking the Worker.
// The browser still fetches /sw.js to look for a new version (on each visit and
// from src/app/appUpdate.ts), and a redirect there would fail that check, so
// the old host answers it with this replacement instead. It waits like any new
// version until the open app applies it (SKIP_WAITING, never over
// unsaved edits), or until every tab is closed; then it empties the old caches
// and unregisters, and the reload the app does on the switch reaches the Worker,
// which redirects to the new address.
export const RETIRED_SERVICE_WORKER = `// Flowbase moved: retire this address's offline copy.
self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "SKIP_WAITING") self.skipWaiting();
});
self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.map((key) => caches.delete(key))))
      .then(() => self.registration.unregister()),
  );
});
`;

export function retiredServiceWorker(): Response {
  return new Response(RETIRED_SERVICE_WORKER, {
    headers: {
      "Content-Type": "text/javascript; charset=utf-8",
      "Cache-Control": "no-cache",
    },
  });
}

// The page files that must be revalidated on every load, so a deploy is found
// on the next check (public/_headers). The Worker now sees these
// requests first, and Cloudflare does not promise to apply _headers to what the
// Worker returns, so it sets the header itself.
const NO_CACHE_PATHS = new Set(["/", "/index.html", "/sw.js"]);

export function withPageCaching(path: string, response: Response): Response {
  if (path.startsWith("/assets/") && response.ok &&
      !(response.headers.get("Content-Type") ?? "").startsWith("text/html")) {
    const copy = new Response(response.body, response);
    copy.headers.set("Cache-Control", "public, max-age=31536000, immutable");
    return copy;
  }
  const html = (response.headers.get("Content-Type") ?? "").startsWith("text/html");
  if (!NO_CACHE_PATHS.has(path) && !html) return response;
  const copy = new Response(response.body, response);
  copy.headers.set("Cache-Control", "no-cache");
  return copy;
}
