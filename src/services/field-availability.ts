import { fieldAvailabilitySchema, setFieldAvailability, type FieldAvailability } from "../../shared/field-availability";
import { request } from "./core";

// Company settings › Setup › Events › Fields. A save also applies the setting in this browser.
export const fieldAvailabilityApi = {
  get: () => request(fieldAvailabilitySchema, "/api/settings/fields"),
  save: async (value: FieldAvailability) => {
    const saved = await request(fieldAvailabilitySchema, "/api/settings/fields", "PUT", value);
    setFieldAvailability(saved);
    return saved;
  },
};
