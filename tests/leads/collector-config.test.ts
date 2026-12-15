// @vitest-environment node
import type { Browser } from "@playwright/test";
import { describe, expect, it, vi } from "vitest";
import {
  CollectorConfigError,
  DEFAULT_FLOWBASE_URL,
  originOf,
  readCollectorConfig,
} from "../../collector/src/config.ts";
import { httpIngest } from "../../collector/src/ingest.ts";
import { runCollector } from "../../collector/src/run.ts";
import type { SiteModule } from "../../collector/src/types.ts";

// The collector's configuration and the failures it should survive or explain.
// Browser sites run only with COLLECTOR_BROWSER_SITES=on.
const base = {
  INGEST_TOKEN_LEADS: "ingest-value",
  COLLECTOR_STATE_KEY: "state-value",
  COLLECTOR_BROWSER_SITES: "on",
};
const gmail = {
  COLLECTOR_GMAIL_CLIENT_ID: "client-id",
  COLLECTOR_GMAIL_CLIENT_SECRET: "client-secret",
  COLLECTOR_GMAIL_REFRESH_TOKEN: "refresh-token",
};
const logins = Object.fromEntries(
  ["BARK", "PERFECT_VENUE", "WEDDINGPRO", "EVENTECTIVE"].flatMap((site) => [
    [`COLLECTOR_${site}_USERNAME`, `${site.toLowerCase()}-user`],
    [`COLLECTOR_${site}_PASSWORD`, `${site.toLowerCase()}-pass`],
  ]),
);
const problemsOf = (env: Record<string, string | undefined>) => {
  try {
    readCollectorConfig(env);
  } catch (error) {
    expect(error).toBeInstanceOf(CollectorConfigError);
    return (error as CollectorConfigError).problems;
  }
  return [];
};

describe("collector configuration", () => {
  it("runs every site with a login on its built-in origin when no URL secrets exist", () => {
    // The ops repo's secrets: logins, token and state key; no BASE_URLs or
    // FLOWBASE_URL, which GitHub passes as empty strings.
    const config = readCollectorConfig({
      ...base,
      ...logins,
      FLOWBASE_URL: "",
      COLLECTOR_BARK_BASE_URL: "",
    });
    expect(config.flowbaseUrl).toBe(DEFAULT_FLOWBASE_URL);
    expect(DEFAULT_FLOWBASE_URL).toBe("https://acecrm.cloud");
    expect(config.sites.map(({ module, origin, originFrom }) => [module.site, origin, originFrom]))
      .toEqual([
        ["bark", "https://www.bark.com", "default"],
        ["perfect_venue", "https://app.perfectvenue.com", "default"],
        ["weddingpro", "https://www.weddingpro.com", "default"],
        ["eventective", "https://www.eventective.com", "default"],
      ]);
    expect(config.credentials("perfect_venue")).toEqual({
      username: "perfect_venue-user",
      password: "perfect_venue-pass",
    });
    expect(config.warnings).toEqual([]);
  });

  it("uses a BASE_URL override as an origin, adding https:// and dropping a path", () => {
    const config = readCollectorConfig({
      ...base,
      COLLECTOR_BARK_BASE_URL: "  www.bark.com/sellers/my-barks/ ",
      COLLECTOR_EVENTECTIVE_BASE_URL: "https://www.eventective.com/",
      FLOWBASE_URL: "https://flowbase.example/api/",
    });
    expect(config.flowbaseUrl).toBe("https://flowbase.example");
    expect(config.sites.map(({ module, origin, originFrom, hasCredentials }) => ({
      site: module.site,
      origin,
      originFrom,
      hasCredentials,
    }))).toEqual([
      { site: "bark", origin: "https://www.bark.com", originFrom: "env", hasCredentials: false },
      {
        site: "eventective",
        origin: "https://www.eventective.com",
        originFrom: "env",
        hasCredentials: false,
      },
    ]);
    expect(config.warnings).toEqual([
      "COLLECTOR_BARK_BASE_URL has a path; only https://www.bark.com is used.",
    ]);
  });

  it("turns a site off with BASE_URL=off even when its login is set", () => {
    const config = readCollectorConfig({ ...base, ...logins, COLLECTOR_WEDDINGPRO_BASE_URL: "off" });
    expect(config.sites.map((site) => site.module.site)).toEqual([
      "bark",
      "perfect_venue",
      "eventective",
    ]);
  });

  it("warns about half a login and leaves that site off without a BASE_URL", () => {
    const config = readCollectorConfig({
      ...base,
      COLLECTOR_BARK_USERNAME: "bark-user",
      COLLECTOR_EVENTECTIVE_USERNAME: "eventective-user",
      COLLECTOR_EVENTECTIVE_PASSWORD: "eventective-pass",
    });
    expect(config.sites.map((site) => site.module.site)).toEqual(["eventective"]);
    expect(config.credentials("bark")).toBeUndefined();
    expect(config.warnings).toEqual([
      "COLLECTOR_BARK_PASSWORD is not set, so bark can only use a saved session.",
    ]);
  });

  it("reports every missing setting in one error", () => {
    expect(problemsOf({ FLOWBASE_URL: "", INGEST_TOKEN_LEADS: " " })).toEqual([
      "INGEST_TOKEN_LEADS is not set.",
      expect.stringContaining("No lead source is enabled."),
    ]);
    expect(problemsOf({ INGEST_TOKEN_LEADS: "x", COLLECTOR_BROWSER_SITES: "on" })).toEqual([
      expect.stringContaining("COLLECTOR_BROWSER_SITES is on but no browser site is enabled."),
    ]);
    expect(
      problemsOf({ INGEST_TOKEN_LEADS: "x", COLLECTOR_BROWSER_SITES: "on", ...logins }),
    ).toEqual(["COLLECTOR_STATE_KEY is not set."]);
    const error = (() => {
      try {
        readCollectorConfig({});
      } catch (caught) {
        return caught as Error;
      }
    })();
    expect(error?.message).toContain("collector/README.md");
  });

  it("names a malformed URL setting instead of failing later", () => {
    expect(
      problemsOf({ ...base, ...logins, FLOWBASE_URL: "ftp://x", COLLECTOR_BARK_BASE_URL: "http://" }),
    ).toEqual(["FLOWBASE_URL must start with https://.", "COLLECTOR_BARK_BASE_URL is not a valid URL."]);
    expect(originOf("app.perfectvenue.com", "X")).toEqual({
      origin: "https://app.perfectvenue.com",
      droppedPath: false,
    });
  });
});

describe("lead mailbox configuration", () => {
  it("reads the mailbox without browser sites or a state key", () => {
    const config = readCollectorConfig({ INGEST_TOKEN_LEADS: "x", ...gmail });
    expect(config.email).toEqual({
      credentials: { clientId: "client-id", clientSecret: "client-secret", refreshToken: "refresh-token" },
      query: "",
      lookbackDays: 3,
      importSince: null,
    });
    expect(config.sites).toEqual([]);
    expect(config.warnings).toEqual([]);
  });

  it("leaves the scrapers off when only their logins are saved", () => {
    const config = readCollectorConfig({ INGEST_TOKEN_LEADS: "x", ...gmail, ...logins });
    expect(config.sites).toEqual([]);
    expect(config.warnings).toEqual([
      "Browser sites are off (COLLECTOR_BROWSER_SITES is not on), so the logins for bark, perfect_venue, weddingpro, eventective are not used.",
    ]);
    const both = readCollectorConfig({ ...base, ...gmail, ...logins });
    expect(both.email).not.toBeNull();
    expect(both.sites).toHaveLength(4);
  });

  it("names the missing Gmail settings and a bad look-back", () => {
    expect(
      problemsOf({ INGEST_TOKEN_LEADS: "x", COLLECTOR_GMAIL_CLIENT_ID: "id" }),
    ).toEqual([
      "COLLECTOR_GMAIL_CLIENT_SECRET, COLLECTOR_GMAIL_REFRESH_TOKEN not set; the lead mailbox needs all three COLLECTOR_GMAIL_* settings.",
    ]);
    expect(
      problemsOf({ INGEST_TOKEN_LEADS: "x", ...gmail, COLLECTOR_GMAIL_LOOKBACK_DAYS: "0" }),
    ).toEqual(["COLLECTOR_GMAIL_LOOKBACK_DAYS must be a whole number of days from 1 to 365."]);
    expect(
      readCollectorConfig({
        INGEST_TOKEN_LEADS: "x",
        ...gmail,
        COLLECTOR_GMAIL_LOOKBACK_DAYS: "30",
        COLLECTOR_GMAIL_QUERY: "to:leads@example.com",
      }).email,
    ).toMatchObject({ lookbackDays: 30, query: "to:leads@example.com" });
  });
});

describe("ingest preflight", () => {
  const checkWith = (respond: () => Response | Promise<Response>) => {
    const fetchStub = vi.fn(async () => respond());
    const ingest = httpIngest({
      baseUrl: "https://flowbase.example",
      token: "t0ken",
      fetch: fetchStub as unknown as typeof fetch,
    });
    return { check: () => ingest.check!(), fetchStub };
  };

  it("passes when the token is accepted and the empty body is refused", async () => {
    const { check, fetchStub } = checkWith(() => new Response("{}", { status: 400 }));
    await expect(check()).resolves.toBeUndefined();
    const [url, init] = fetchStub.mock.calls[0] as unknown as [URL, RequestInit];
    expect(String(url)).toBe("https://flowbase.example/api/ingest/collector-runs");
    expect(init.body).toBe("{}");
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer t0ken");
  });

  it("names the token when the Worker rejects it", async () => {
    await expect(checkWith(() => new Response(null, { status: 401 })).check()).rejects.toThrow(
      "Flowbase rejected INGEST_TOKEN_COLLECTOR",
    );
  });

  it("names FLOWBASE_URL when the Worker can't be reached or isn't Flowbase", async () => {
    const unreachable = checkWith(() => Promise.reject(new Error("getaddrinfo ENOTFOUND")));
    await expect(unreachable.check()).rejects.toThrow(
      "Flowbase at https://flowbase.example could not be reached (getaddrinfo ENOTFOUND). Check FLOWBASE_URL.",
    );
    expect(unreachable.fetchStub).toHaveBeenCalledTimes(2);
    await expect(checkWith(() => new Response(null, { status: 404 })).check()).rejects.toThrow(
      "Check FLOWBASE_URL",
    );
  });
});

describe("runs that would otherwise lose work", () => {
  const fakeBrowser = (options: { rejectSavedSession?: boolean } = {}) => {
    const newContext = vi.fn(async (init?: { storageState?: unknown }) => {
      if (init?.storageState && options.rejectSavedSession) throw new Error("bad storage state");
      return {
        newPage: async () => ({ goto: vi.fn(), screenshot: vi.fn(), content: async () => "" }),
        storageState: async () => ({ cookies: [], origins: [] }),
        close: async () => undefined,
      };
    });
    return { newContext, close: vi.fn(async () => undefined) };
  };
  const module = (readLead: SiteModule["readLead"]): SiteModule => ({
    site: "fake",
    source: "Fake",
    checkLogin: async () => true,
    listLeads: async () => [{ id: "1" }, { id: "2" }, { id: "3" }],
    readLead,
  });

  it("stops reading at the time limit, keeps what it read and leaves the rest for next run", async () => {
    let clock = Date.parse("2026-12-01T15:00:00Z");
    const posted: string[] = [];
    const saved = vi.fn(async () => undefined);
    const result = await runCollector({
      modules: [
        module(async (_site, id) => {
          clock += 4 * 60_000;
          return { sourceLeadId: id, name: `Lead ${id}` };
        }),
      ],
      ingest: {
        postLeads: async (leads) => void posted.push(...leads.map((lead) => lead.sourceLeadId ?? "")),
        postRun: async () => undefined,
      },
      state: { load: async () => ({ lastSuccessAt: "2026-11-30T15:00:00.000Z" }), save: saved },
      launch: async () => fakeBrowser() as unknown as Browser,
      now: () => new Date(clock),
      anyTime: true,
      stopReadingMs: 6 * 60_000,
      log: () => undefined,
    });
    expect(posted).toEqual(["1", "2"]);
    expect(result.runs[0]).toMatchObject({
      status: "ok",
      leadsFound: 2,
      message: "Time limit reached; 1 leads left for the next run.",
    });
    // The last successful run stays put, so lead 3 is read next time.
    expect(saved).toHaveBeenCalledWith("fake", expect.objectContaining({
      lastSuccessAt: "2026-11-30T15:00:00.000Z",
    }));
  });

  it("delivers the leads read before a site fails", async () => {
    const posted: string[] = [];
    const result = await runCollector({
      modules: [
        module(async (_site, id) => {
          if (id === "3") throw new Error("layout changed");
          return { sourceLeadId: id };
        }),
      ],
      ingest: {
        postLeads: async (leads) => void posted.push(...leads.map((lead) => lead.sourceLeadId ?? "")),
        postRun: async () => undefined,
      },
      state: { load: async () => ({}), save: async () => undefined },
      launch: async () => fakeBrowser() as unknown as Browser,
      anyTime: true,
      log: () => undefined,
    });
    expect(posted).toEqual(["1", "2"]);
    expect(result.runs[0]).toMatchObject({ status: "error", leadsFound: 2 });
  });

  it("starts signed out when the saved session can't be used, instead of stopping the run", async () => {
    const browser = fakeBrowser({ rejectSavedSession: true });
    const result = await runCollector({
      modules: [module(async (_site, id) => ({ sourceLeadId: id }))],
      ingest: { postLeads: async () => undefined, postRun: async () => undefined },
      state: {
        load: async () => ({ storageState: { cookies: "damaged" } }),
        save: async () => undefined,
      },
      launch: async () => browser as unknown as Browser,
      anyTime: true,
      log: () => undefined,
    });
    expect(browser.newContext).toHaveBeenCalledTimes(2);
    expect(result.runs[0]).toMatchObject({ status: "ok", leadsFound: 3 });
  });
});
