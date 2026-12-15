import { z } from "zod";

// Address autofill: the Worker proxies Google Places API (New), so the
// browser only ever calls /api/places and the key stays a Worker secret.

// Fewer characters match too much to be worth a billed request.
export const PLACES_MIN_LENGTH = 3;
export const PLACES_MAX_LENGTH = 200;
export const PLACES_MAX_SUGGESTIONS = 5;
// Requests per signed-in user per minute, across both routes.
export const PLACES_RATE_LIMIT = 60;

// One typing session: the token Google bills one pick against. A UUID fits
// Google's limit (URL-safe base64, up to 36 characters).
export const placesSessionSchema = z.string().regex(/^[A-Za-z0-9_-]{1,36}$/);

export const placeSuggestionSchema = z.object({
  placeId: z.string(),
  main: z.string(),
  secondary: z.string(),
});
export type PlaceSuggestion = z.infer<typeof placeSuggestionSchema>;

export const placeSuggestionsSchema = z.object({
  suggestions: placeSuggestionSchema.array(),
});

export const placeDetailsSchema = z.object({
  // null when the key isn't set or Google failed: keep what was typed.
  address: z.string().nullable(),
  location: z.object({ latitude: z.number(), longitude: z.number() }).nullable(),
});
export type PlaceDetails = z.infer<typeof placeDetailsSchema>;
