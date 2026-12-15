import type { GmailCredentials } from "./email/gmail.ts";
import { siteDefinitions, type SiteDefinition } from "./sites/index.ts";
import type { SiteContext, SiteModule } from "./types.ts";

// Reads the collector's configuration from the environment (the ops repo's Actions
// secrets, collector/README.md) and reports every problem at once, so one run
// shows everything left to set instead of failing on one name at a time. GitHub
// passes a secret that does not exist as an empty string, so blank means unset.
export type Env = Record<string, string | undefined>;

// The production address. Not a secret; FLOWBASE_URL overrides it.
export const DEFAULT_FLOWBASE_URL = "https://acecrm.cloud";

// A COLLECTOR_<SITE>_BASE_URL with one of these values turns that site off.
const OFF = new Set(["off", "false", "disabled", "none", "0"]);

export type ConfiguredSite = {
  module: SiteModule;
  origin: string;
  // Where the origin came from: the site's BASE_URL secret or the built-in one.
  originFrom: "env" | "default";
  hasCredentials: boolean;
};

// The lead mailbox: read when all three COLLECTOR_GMAIL_* secrets are set.
export type EmailConfig = {
  credentials: GmailCredentials;
  // COLLECTOR_GMAIL_QUERY; empty uses the built-in lead-site senders.
  query: string;
  lookbackDays: number;
  // Set only for the one-time import of past lead emails
  // (COLLECTOR_GMAIL_IMPORT=on): the first day to import, YYYY-MM-DD.
  importSince: string | null;
};

export type CollectorConfig = {
  flowbaseUrl: string;
  ingestToken: string;
  collectorToken?: string;
  // Empty when no browser site runs.
  stateKey: string;
  email: EmailConfig | null;
  stateDir: string;
  artifactsDir: string;
  sites: ConfiguredSite[];
  credentials: (site: string) => SiteContext["credentials"];
  // Not fatal, but worth reading in the run log.
  warnings: string[];
};

export class CollectorConfigError extends Error {
  readonly problems: string[];
  constructor(problems: string[]) {
    super(
      `The collector is not configured: ${problems.join(" ")} ` +
        "Set these as Actions secrets in the ops repo (collector/README.md, Ops repo setup).",
    );
    this.name = "CollectorConfigError";
    this.problems = problems;
  }
}

const read = (env: Env, name: string) => env[name]?.trim() ?? "";

// The origin of an http(s) URL; a bare host gets https://. A path is dropped,
// because each site module adds its own paths to the origin.
export function originOf(value: string, name: string): { origin: string; droppedPath: boolean } {
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(value) ? value : `https://${value}`;
  let url: URL;
  try {
    url = new URL(withScheme);
  } catch {
    throw new Error(`${name} is not a valid URL.`);
  }
  if (url.protocol !== "https:" && url.protocol !== "http:")
    throw new Error(`${name} must start with https://.`);
  if (!url.hostname) throw new Error(`${name} has no host name.`);
  return { origin: url.origin, droppedPath: url.pathname.replace(/\/+$/, "") !== "" };
}

const credentialPrefix = (site: string) =>
  `COLLECTOR_${site.toUpperCase().replace(/[^A-Z0-9]/g, "_")}`;

export function credentialsFrom(env: Env) {
  return (site: string): SiteContext["credentials"] => {
    const prefix = credentialPrefix(site);
    const username = read(env, `${prefix}_USERNAME`);
    const password = read(env, `${prefix}_PASSWORD`);
    return username && password ? { username, password } : undefined;
  };
}

// A site runs when its login is set or its BASE_URL is; BASE_URL=off turns it off.
function configureSite(
  definition: SiteDefinition,
  env: Env,
  problems: string[],
  warnings: string[],
): ConfiguredSite | undefined {
  const urlName = `COLLECTOR_${definition.env}_BASE_URL`;
  const userName = `COLLECTOR_${definition.env}_USERNAME`;
  const passName = `COLLECTOR_${definition.env}_PASSWORD`;
  const baseUrl = read(env, urlName);
  const username = read(env, userName);
  const password = read(env, passName);
  if (OFF.has(baseUrl.toLowerCase())) return undefined;
  if (Boolean(username) !== Boolean(password))
    warnings.push(
      `${username ? passName : userName} is not set, so ${definition.site} can only use a saved session.`,
    );
  const hasCredentials = Boolean(username && password);
  if (!baseUrl && !hasCredentials) return undefined;
  let origin = definition.origin;
  if (baseUrl) {
    try {
      const parsed = originOf(baseUrl, urlName);
      origin = parsed.origin;
      if (parsed.droppedPath) warnings.push(`${urlName} has a path; only ${origin} is used.`);
    } catch (error) {
      problems.push((error as Error).message);
      return undefined;
    }
  }
  return {
    module: definition.create(origin),
    origin,
    originFrom: baseUrl ? "env" : "default",
    hasCredentials,
  };
}

const ON = new Set(["on", "true", "enabled", "yes", "1"]);

function configureEmail(env: Env, problems: string[], now: Date): EmailConfig | null {
  const names = [
    "COLLECTOR_GMAIL_CLIENT_ID",
    "COLLECTOR_GMAIL_CLIENT_SECRET",
    "COLLECTOR_GMAIL_REFRESH_TOKEN",
  ] as const;
  const [clientId, clientSecret, refreshToken] = names.map((name) => read(env, name));
  const set = [clientId, clientSecret, refreshToken].filter(Boolean).length;
  if (set === 0) return null;
  if (set < 3) {
    problems.push(
      `${names.filter((_, index) => ![clientId, clientSecret, refreshToken][index]).join(", ")} ` +
        "not set; the lead mailbox needs all three COLLECTOR_GMAIL_* settings.",
    );
    return null;
  }
  const lookbackText = read(env, "COLLECTOR_GMAIL_LOOKBACK_DAYS");
  const lookbackDays = lookbackText ? Number(lookbackText) : 3;
  if (!Number.isInteger(lookbackDays) || lookbackDays < 1 || lookbackDays > 365) {
    problems.push("COLLECTOR_GMAIL_LOOKBACK_DAYS must be a whole number of days from 1 to 365.");
    return null;
  }
  let importSince: string | null = null;
  if (ON.has(read(env, "COLLECTOR_GMAIL_IMPORT").toLowerCase())) {
    const sinceText = read(env, "COLLECTOR_GMAIL_IMPORT_SINCE");
    importSince = sinceText || defaultImportSince(now);
    const parsed = new Date(`${importSince}T00:00:00Z`);
    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(importSince) ||
      Number.isNaN(parsed.getTime()) ||
      parsed.toISOString().slice(0, 10) !== importSince ||
      parsed.getTime() > now.getTime()
    ) {
      problems.push("COLLECTOR_GMAIL_IMPORT_SINCE must be a past date written YYYY-MM-DD (empty: two years back).");
      return null;
    }
  }
  return {
    credentials: { clientId, clientSecret, refreshToken },
    query: read(env, "COLLECTOR_GMAIL_QUERY"),
    lookbackDays,
    importSince,
  };
}

// The past-email import starts two years back unless told otherwise.
export function defaultImportSince(now: Date) {
  const since = new Date(now);
  since.setUTCFullYear(since.getUTCFullYear() - 2);
  return since.toISOString().slice(0, 10);
}

export function readCollectorConfig(
  env: Env,
  definitions: SiteDefinition[] = siteDefinitions,
  now = new Date(),
): CollectorConfig {
  const problems: string[] = [];
  const warnings: string[] = [];
  const required = (name: string) => {
    const value = read(env, name);
    if (!value) problems.push(`${name} is not set.`);
    return value;
  };

  let flowbaseUrl = DEFAULT_FLOWBASE_URL;
  const flowbaseSetting = read(env, "FLOWBASE_URL");
  if (flowbaseSetting) {
    try {
      flowbaseUrl = originOf(flowbaseSetting, "FLOWBASE_URL").origin;
    } catch (error) {
      problems.push((error as Error).message);
    }
  }
  const ingestToken = required("INGEST_TOKEN_LEADS");
  const email = configureEmail(env, problems, now);

  // The browser scrapers are blocked by every site, so they
  // run only when COLLECTOR_BROWSER_SITES=on; saved logins alone no longer start them.
  const browserOn = ON.has(read(env, "COLLECTOR_BROWSER_SITES").toLowerCase());
  const sites = browserOn
    ? definitions.flatMap((definition) => configureSite(definition, env, problems, warnings) ?? [])
    : [];
  if (!browserOn) {
    const withLogins = definitions.filter((definition) =>
      read(env, `COLLECTOR_${definition.env}_USERNAME`),
    );
    if (withLogins.length)
      warnings.push(
        `Browser sites are off (COLLECTOR_BROWSER_SITES is not on), so the logins for ${withLogins
          .map((definition) => definition.site)
          .join(", ")} are not used.`,
      );
  }
  const stateKey = sites.length > 0 ? required("COLLECTOR_STATE_KEY") : read(env, "COLLECTOR_STATE_KEY");
  if (browserOn && sites.length === 0)
    problems.push(
      "COLLECTOR_BROWSER_SITES is on but no browser site is enabled. Set COLLECTOR_<SITE>_USERNAME and " +
        `COLLECTOR_<SITE>_PASSWORD (or COLLECTOR_<SITE>_BASE_URL) for at least one of ${definitions.map((d) => d.env).join(", ")}.`,
    );
  if (!email && sites.length === 0 && !browserOn && !problems.some((p) => p.includes("COLLECTOR_GMAIL")))
    problems.push(
      "No lead source is enabled. Set COLLECTOR_GMAIL_CLIENT_ID, COLLECTOR_GMAIL_CLIENT_SECRET and " +
        "COLLECTOR_GMAIL_REFRESH_TOKEN to read the lead mailbox.",
    );
  if (problems.length > 0) throw new CollectorConfigError(problems);

  return {
    flowbaseUrl,
    ingestToken,
    collectorToken: read(env, "INGEST_TOKEN_COLLECTOR") || ingestToken,
    stateKey,
    email,
    stateDir: read(env, "COLLECTOR_STATE_DIR") || ".collector-state",
    artifactsDir: read(env, "COLLECTOR_ARTIFACTS_DIR") || "collector-artifacts",
    sites,
    credentials: credentialsFrom(env),
    warnings,
  };
}
