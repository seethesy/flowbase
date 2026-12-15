// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createApp } from "../../worker/app";
import { resetPlacesState } from "../../worker/routes/events/places";
import type { Actor } from "../../shared/access";
import { PLACES_RATE_LIMIT } from "../../shared/places";

// The Google Places proxy behind the address boxes. Google is mocked;
// no request leaves the test.
const actor: Actor = { userId: "69600000-0000-4000-8000-000000000001", role: "admin" };
const signedIn = createApp({ resolveActor: async () => actor });
const signedOut = createApp({ resolveActor: async () => null });
const env = { ASSETS: { fetch }, GOOGLE_MAPS_API_KEY: "test-key" };
const noKey = { ASSETS: { fetch } };
const session = "6f0e3a52-8a9c-4b1d-9e2f-0a1b2c3d4e5f";

const google = vi.fn<typeof fetch>();
beforeEach(() => {
  resetPlacesState();
  google.mockReset();
  vi.stubGlobal("fetch", google);
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const prediction = (placeId: string, main: string, secondary: string) => ({
  placePrediction: { placeId, text: { text: `${main}, ${secondary}` }, structuredFormat: { mainText: { text: main }, secondaryText: { text: secondary } } },
});

it("lists up to 5 suggestions, passing the session token and key to Google", async () => {
  google.mockResolvedValue(Response.json({
    suggestions: Array.from({ length: 7 }, (_, i) => prediction(`p${i}`, `${120 + i} Oak St`, "Springfield, IL, USA")),
  }));
  const response = await signedIn.request(`/api/places/autocomplete?q=120%20Oak&session=${session}`, {}, env);
  expect(response.status).toBe(200);
  const body = await response.json();
  expect(body.suggestions).toHaveLength(5);
  expect(body.suggestions[0]).toEqual({ placeId: "p0", main: "120 Oak St", secondary: "Springfield, IL, USA" });
  const [url, init] = google.mock.calls[0];
  expect(String(url)).toBe("https://places.googleapis.com/v1/places:autocomplete");
  expect((init?.headers as Record<string, string>)["X-Goog-Api-Key"]).toBe("test-key");
  const sent = JSON.parse(String(init?.body));
  expect(sent).toMatchObject({ input: "120 Oak", sessionToken: session, includedRegionCodes: ["us"] });
});

it("caches identical queries for a short while", async () => {
  google.mockImplementation(async () => Response.json({ suggestions: [prediction("p1", "120 Oak St", "Springfield")] }));
  await signedIn.request(`/api/places/autocomplete?q=120%20Oak&session=${session}`, {}, env);
  await signedIn.request(`/api/places/autocomplete?q=120%20oak&session=${session}`, {}, env);
  expect(google).toHaveBeenCalledTimes(1);
});

it("asks nothing for fewer than 3 characters", async () => {
  const response = await signedIn.request("/api/places/autocomplete?q=12", {}, env);
  expect(await response.json()).toEqual({ suggestions: [] });
  expect(google).not.toHaveBeenCalled();
});

it("returns the place's formatted address with the session token", async () => {
  google.mockResolvedValue(Response.json({ formattedAddress: "120 Oak St, Springfield, IL 62701, USA", location: { latitude: 39.8, longitude: -89.6 } }));
  const response = await signedIn.request(`/api/places/details/p1?session=${session}`, {}, env);
  expect(await response.json()).toEqual({ address: "120 Oak St, Springfield, IL 62701, USA", location: { latitude: 39.8, longitude: -89.6 } });
  const [url, init] = google.mock.calls[0];
  expect(String(url)).toBe(`https://places.googleapis.com/v1/places/p1?sessionToken=${session}`);
  expect((init?.headers as Record<string, string>)["X-Goog-FieldMask"]).toBe("formattedAddress,location");
});

it("with no key, answers empty and no request leaves the Worker", async () => {
  const list = await signedIn.request("/api/places/autocomplete?q=120%20Oak", {}, noKey);
  expect(await list.json()).toEqual({ suggestions: [] });
  const details = await signedIn.request("/api/places/details/p1", {}, noKey);
  expect(await details.json()).toEqual({ address: null, location: null });
  expect(google).not.toHaveBeenCalled();
  // Logged once, not per request.
  expect(console.warn).toHaveBeenCalledTimes(1);
});

it("when Google fails, answers empty with no error", async () => {
  google.mockResolvedValue(new Response("quota", { status: 429 }));
  const response = await signedIn.request("/api/places/autocomplete?q=120%20Oak", {}, env);
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ suggestions: [] });
});

it("refuses a signed-out request with 401", async () => {
  const response = await signedOut.request("/api/places/autocomplete?q=120%20Oak", {}, env);
  expect(response.status).toBe(401);
  expect((await signedOut.request("/api/places/details/p1", {}, env)).status).toBe(401);
  expect(google).not.toHaveBeenCalled();
});

it("answers 429 to the 61st request in a minute", async () => {
  for (let i = 0; i < PLACES_RATE_LIMIT; i++)
    expect((await signedIn.request("/api/places/autocomplete?q=12", {}, noKey)).status).toBe(200);
  const over = await signedIn.request("/api/places/autocomplete?q=12", {}, noKey);
  expect(over.status).toBe(429);
  expect((await over.json()).error.code).toBe("RATE_LIMITED");
});
