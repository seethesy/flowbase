import { placeDetailsSchema, placeSuggestionsSchema } from "../../shared/places";
import { query, request } from "./core";

// Client for address autofill: the Worker's Google Places proxy.
export const placesApi = {
  autocomplete: (q: string, session: string) =>
    request(placeSuggestionsSchema, `/api/places/autocomplete${query({ q, session })}`),
  details: (placeId: string, session: string) =>
    request(placeDetailsSchema, `/api/places/details/${encodeURIComponent(placeId)}${query({ session })}`),
};
