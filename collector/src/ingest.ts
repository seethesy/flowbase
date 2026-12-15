/// <reference types="node" />
import { createHash } from "node:crypto";
import type { CollectedLead, CollectorRun } from "../../shared/collector.ts";

// Posts to the Worker's machine ingestion endpoints with the collector's
// service token: POST /api/ingest/leads, one lead per request (the endpoint stores
// one receipt per record), and POST /api/ingest/collector-runs.
export type Ingest = {
  // Optional preflight; see httpIngest.
  check?: () => Promise<void>;
  // How many of the leads the Worker already had (the same record id
  // again); undefined when the sender can't tell.
  postLeads: (leads: CollectedLead[]) => Promise<void | { duplicates: number }>;
  postRun: (run: CollectorRun) => Promise<void>;
};

// Names this version of the lead: unchanged leads repeat the id (the Worker ignores
// them), changed ones get a new one.
export function leadRecordId(site: string, sourceLeadId: string, details: unknown) {
  const hash = createHash("sha256").update(JSON.stringify(details)).digest("hex");
  return `${site}:${sourceLeadId}:${hash.slice(0, 16)}`.slice(0, 200);
}

export function httpIngest(options: {
  baseUrl: string;
  token: string;
  collectorToken?: string;
  fetch?: typeof fetch;
}): Ingest {
  const send = options.fetch ?? fetch;
  const tokenFor = (path: string) => path.endsWith("/collector-runs") ? options.collectorToken || options.token : options.token;
  const post = async (path: string, body: unknown) => {
    for (let attempt = 1; ; attempt += 1) {
      const response = await send(new URL(path, options.baseUrl), {
        method: "POST",
        headers: {
          Authorization: `Bearer ${tokenFor(path)}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(body),
      });
      if (response.ok) {
        // The endpoint answers 200 { duplicate: true } for a record it already has.
        const body = (await response.json().catch(() => ({}))) as { duplicate?: unknown };
        return body?.duplicate === true;
      }
      // One retry for a Worker or network hiccup; anything else is a real failure.
      if (response.status < 500 || attempt >= 2)
        throw new Error(`POST ${path} answered ${response.status}.`);
    }
  };
  return {
    // Before a browser opens: proves FLOWBASE_URL reaches the Worker and the token
    // is accepted. An empty body passes authentication and then answers 400 with
    // nothing stored; a wrong token answers 401.
    check: async () => {
      const path = "/api/ingest/collector-runs";
      for (let attempt = 1; ; attempt += 1) {
        let status: number;
        try {
          const response = await send(new URL(path, options.baseUrl), {
            method: "POST",
            headers: {
              Authorization: `Bearer ${tokenFor(path)}`,
              "Content-Type": "application/json",
            },
            body: "{}",
            signal: AbortSignal.timeout(15_000),
          });
          status = response.status;
        } catch (error) {
          if (attempt < 2) continue;
          throw new Error(
            `Flowbase at ${new URL(options.baseUrl).origin} could not be reached (${(error as Error).message}). Check FLOWBASE_URL.`,
            { cause: error },
          );
        }
        if (status === 400 || (status >= 200 && status < 300)) return;
        if (status === 401 || status === 403)
          throw new Error(
            "Flowbase rejected INGEST_TOKEN_COLLECTOR (or fallback INGEST_TOKEN_LEADS). It must match the corresponding Worker secret.",
          );
        if (status >= 500 && attempt < 2) continue;
        throw new Error(
          `POST ${path} answered ${status}. Check FLOWBASE_URL points at the Flowbase Worker.`,
        );
      }
    },
    postLeads: async (leads) => {
      let duplicates = 0;
      for (const lead of leads) if (await post("/api/ingest/leads", lead)) duplicates += 1;
      return { duplicates };
    },
    postRun: async (run) => {
      await post("/api/ingest/collector-runs", run);
    },
  };
}
