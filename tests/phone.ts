import { vi } from "vitest";
import { PHONE_QUERY } from "../src/components/shared/use-phone";

// The rest of the test runs at a phone's width.
export const onAPhone = () =>
  vi.stubGlobal("matchMedia", (media: string) => ({
    media, matches: media === PHONE_QUERY, addEventListener: () => undefined, removeEventListener: () => undefined,
  }));
