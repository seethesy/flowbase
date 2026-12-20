import type { Bindings } from "./bindings";

// Origins come from the same deployment bindings as Auth and storage.
const originOf = (value?: string) => {
  try {
    const url = new URL(value ?? "");
    return url.protocol === "https:" ? url.origin : undefined;
  } catch { return undefined; }
};

const INQUIRY_PATHS = new Set(["/inquiry.html", "/inquiry"]);

// The production address and its www alias, which redirects to it.
const hstsHosts = new Set(["acecrm.cloud", "www.acecrm.cloud"]);

export function securityHeaders(url: URL, env: Partial<Bindings> = {}) {
  const auth = originOf(env.SUPABASE_URL);
  const storage = [originOf(env.SUPABASE_S3_ENDPOINT)].filter(Boolean);
  const connect = ["'self'", auth, auth?.replace("https:", "wss:"), ...storage,
    originOf(env.SENTRY_DSN), "blob:"].filter(Boolean).join(" ");
  // Static assets answer /inquiry.html with a redirect to /inquiry (html_handling
  // "auto-trailing-slash"), so both paths are the public, embeddable form.
  const inquiry = INQUIRY_PATHS.has(url.pathname);
  const policy = [
    "default-src 'self'", "base-uri 'self'", "form-action 'self'",
    `script-src 'self'${inquiry ? " https://challenges.cloudflare.com" : ""}`,
    // Tiptap, Excalidraw, FullCalendar and the live layout editor set inline styles.
    "style-src 'self' 'unsafe-inline'",
    `connect-src ${connect}${inquiry ? " https://challenges.cloudflare.com" : ""}`,
    `img-src 'self' data: blob: ${[auth, ...storage].filter(Boolean).join(" ")}`,
    // The content library plays videos straight from storage.
    `media-src 'self' blob: ${storage.join(" ")}`,
    "font-src 'self' data:",
    "worker-src 'self' blob:",
    `frame-src 'self' blob: ${storage.join(" ")}${inquiry ? " https://challenges.cloudflare.com" : ""}`,
    "object-src 'self' blob:",
    `frame-ancestors ${inquiry ? "*" : "'none'"}`,
  ].join("; ");
  const headers = new Headers({
    "Content-Security-Policy": policy,
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "X-Content-Type-Options": "nosniff",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=()",
  });
  if (!inquiry) headers.set("X-Frame-Options", "DENY");
  if (hstsHosts.has(url.hostname))
    headers.set("Strict-Transport-Security", "max-age=31536000");
  return headers;
}
