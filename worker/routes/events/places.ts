import { Hono } from "hono";
import { requireActor, requireAnyPermission, type ResolveActor } from "../../auth";
import { fail, runDb, type AppContext, type AppEnv, type RunWithDb } from "../../hono";
import { getCachedSettings } from "../../records/settings/settings";
import {
  PLACES_MAX_LENGTH,
  PLACES_MAX_SUGGESTIONS,
  PLACES_MIN_LENGTH,
  PLACES_RATE_LIMIT,
  placesSessionSchema,
  type PlaceDetails,
  type PlaceSuggestion,
} from "../../../shared/places";

// Address autofill, mounted at /api/places:
//   GET /api/places/autocomplete?q=<text>&session=<token>  → { suggestions }
//   GET /api/places/details/:placeId?session=<token>       → { address, location }
// Proxies Google Places API (New) with the GOOGLE_MAPS_API_KEY Worker secret.
// Without the key, or when Google fails, it answers empty (no suggestions, a
// null address) so the address box stays a plain text box; that is logged once
// per isolate. Signed-in users who can edit an event or a venue only, PLACES_RATE_LIMIT requests a minute each.

const GOOGLE = "https://places.googleapis.com/v1";
const CACHE_TTL_MS = 5 * 60_000;
const CACHE_MAX = 500;
const WINDOW_MS = 60_000;
// Suggestions lean towards places within this distance of the company address.
const BIAS_RADIUS_M = 50_000;

type LatLng = { latitude: number; longitude: number };
type Cached<T> = { at: number; value: T };

// Per-isolate state. Each isolate counts and caches on its own, which is close
// enough for one business's traffic.
const answers = new Map<string, Cached<unknown>>();
const requests = new Map<string, { start: number; count: number }>();
const biasFor = new Map<string, LatLng | null>();
const logged = new Set<string>();

export function resetPlacesState() {
  answers.clear();
  requests.clear();
  biasFor.clear();
  logged.clear();
}

const logOnce = (key: string, detail: string) => {
  if (logged.has(key)) return;
  logged.add(key);
  console.warn(JSON.stringify({ event: "places_unavailable", reason: key, detail }));
};

function cached<T>(key: string, now: number): T | undefined {
  const hit = answers.get(key);
  if (!hit) return undefined;
  if (now - hit.at > CACHE_TTL_MS) {
    answers.delete(key);
    return undefined;
  }
  return hit.value as T;
}
function remember(key: string, value: unknown, now: number) {
  if (answers.size >= CACHE_MAX) answers.delete(answers.keys().next().value as string);
  answers.set(key, { at: now, value });
}

// true when the user is over the limit for this minute.
function limited(userId: string, now: number) {
  const entry = requests.get(userId);
  if (!entry || now - entry.start >= WINDOW_MS) {
    requests.set(userId, { start: now, count: 1 });
    return false;
  }
  entry.count++;
  return entry.count > PLACES_RATE_LIMIT;
}

async function google(key: string, path: string, init: RequestInit & { fieldMask: string }) {
  const { fieldMask, ...rest } = init;
  const response = await fetch(`${GOOGLE}/${path}`, {
    ...rest,
    headers: { "Content-Type": "application/json", "X-Goog-Api-Key": key, "X-Goog-FieldMask": fieldMask },
  });
  if (!response.ok) throw new Error(`Google Places ${response.status}`);
  return response.json() as Promise<Record<string, unknown>>;
}

// Where the business is: the company address (Company settings › Company), looked up
// once per isolate and address. Without one, suggestions are US-wide.
async function businessArea(c: AppContext, key: string, withDb?: RunWithDb): Promise<LatLng | null> {
  let address: string;
  try {
    address = (await runDb(withDb, c, (db) => getCachedSettings(db))).company.address.trim();
  } catch {
    return null;
  }
  if (!address) return null;
  if (biasFor.has(address)) return biasFor.get(address) ?? null;
  let found: LatLng | null = null;
  try {
    const json = await google(key, "places:searchText", {
      method: "POST",
      fieldMask: "places.location",
      body: JSON.stringify({ textQuery: address.replace(/\s+/g, " "), regionCode: "us", pageSize: 1 }),
    });
    const place = (json.places as { location?: LatLng }[] | undefined)?.[0];
    found = place?.location ?? null;
  } catch (error) {
    logOnce("bias_failed", error instanceof Error ? error.message : String(error));
  }
  biasFor.set(address, found);
  return found;
}

type PredictionText = { text?: string };
type Prediction = {
  placeId?: string;
  text?: PredictionText;
  structuredFormat?: { mainText?: PredictionText; secondaryText?: PredictionText };
};

export function placesRoutes(options: { withDb?: RunWithDb; resolveActor?: ResolveActor }) {
  const routes = new Hono<AppEnv>();
  routes.use("*", requireActor(options.resolveActor));
  // Whoever can edit an event's or a venue's address.
  const guard = requireAnyPermission("events.write", "venues.write");
  routes.use("*", async (c, next) => {
    if (limited(c.get("actor").userId, Date.now()))
      return fail(c, 429, "RATE_LIMITED", "Too many address lookups. Try again in a minute.");
    await next();
  });

  routes.get("/autocomplete", guard, async (c) => {
    const empty = { suggestions: [] as PlaceSuggestion[] };
    const q = (c.req.query("q") ?? "").trim().slice(0, PLACES_MAX_LENGTH);
    const session = placesSessionSchema.safeParse(c.req.query("session"));
    if (q.length < PLACES_MIN_LENGTH) return c.json(empty);
    const key = c.env?.GOOGLE_MAPS_API_KEY;
    if (!key) {
      logOnce("no_key", "GOOGLE_MAPS_API_KEY is not set");
      return c.json(empty);
    }
    const now = Date.now();
    const cacheKey = `q:${q.toLowerCase()}`;
    const hit = cached<typeof empty>(cacheKey, now);
    if (hit) return c.json(hit);
    try {
      const center = await businessArea(c, key, options.withDb);
      const json = await google(key, "places:autocomplete", {
        method: "POST",
        fieldMask:
          "suggestions.placePrediction.placeId,suggestions.placePrediction.text.text,suggestions.placePrediction.structuredFormat",
        body: JSON.stringify({
          input: q,
          includedRegionCodes: ["us"],
          regionCode: "us",
          ...(session.success ? { sessionToken: session.data } : {}),
          ...(center ? { locationBias: { circle: { center, radius: BIAS_RADIUS_M } } } : {}),
        }),
      });
      const suggestions = ((json.suggestions as { placePrediction?: Prediction }[] | undefined) ?? [])
        .map((entry) => entry.placePrediction)
        .filter((p): p is Prediction & { placeId: string } => Boolean(p?.placeId))
        .slice(0, PLACES_MAX_SUGGESTIONS)
        .map((p) => ({
          placeId: p.placeId,
          main: p.structuredFormat?.mainText?.text ?? p.text?.text ?? "",
          secondary: p.structuredFormat?.secondaryText?.text ?? "",
        }));
      const answer = { suggestions };
      remember(cacheKey, answer, now);
      return c.json(answer);
    } catch (error) {
      logOnce("google_failed", error instanceof Error ? error.message : String(error));
      return c.json(empty);
    }
  });

  routes.get("/details/:placeId", guard, async (c) => {
    const empty: PlaceDetails = { address: null, location: null };
    const placeId = c.req.param("placeId");
    if (!/^[A-Za-z0-9_-]{1,300}$/.test(placeId)) return fail(c, 400, "VALIDATION_FAILED", "Unknown place.");
    const key = c.env?.GOOGLE_MAPS_API_KEY;
    if (!key) {
      logOnce("no_key", "GOOGLE_MAPS_API_KEY is not set");
      return c.json(empty);
    }
    const now = Date.now();
    const cacheKey = `p:${placeId}`;
    const hit = cached<PlaceDetails>(cacheKey, now);
    if (hit) return c.json(hit);
    const session = placesSessionSchema.safeParse(c.req.query("session"));
    try {
      const json = await google(
        key,
        `places/${encodeURIComponent(placeId)}${session.success ? `?sessionToken=${session.data}` : ""}`,
        { method: "GET", fieldMask: "formattedAddress,location" },
      );
      const location = json.location as LatLng | undefined;
      const answer: PlaceDetails = {
        address: typeof json.formattedAddress === "string" ? json.formattedAddress : null,
        location:
          location && typeof location.latitude === "number" && typeof location.longitude === "number"
            ? { latitude: location.latitude, longitude: location.longitude }
            : null,
      };
      remember(cacheKey, answer, now);
      return c.json(answer);
    } catch (error) {
      logOnce("google_failed", error instanceof Error ? error.message : String(error));
      return c.json(empty);
    }
  });
  return routes;
}
