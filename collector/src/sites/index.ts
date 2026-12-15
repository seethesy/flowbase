import type { SiteModule } from "../types.ts";
import { barkModule } from "./bark.ts";
import { eventectiveModule } from "./eventective.ts";
import { perfectVenueModule } from "./perfect-venue.ts";
import { weddingProModule } from "./weddingpro.ts";

// The lead sites the collector knows, in the order it runs them. Each
// site module (Bark, Perfect Venue, WeddingPro, Eventective) adds its entry here. `env` is the secret-name part (COLLECTOR_<env>_USERNAME);
// `origin` is the signed-in site's public origin, used unless
// COLLECTOR_<env>_BASE_URL overrides it. src/config.ts decides which run.
export type SiteDefinition = {
  site: string;
  env: string;
  origin: string;
  create: (origin: string) => SiteModule;
};

export const siteDefinitions: SiteDefinition[] = [
  { site: "bark", env: "BARK", origin: "https://www.bark.com", create: barkModule },
  {
    site: "perfect_venue",
    env: "PERFECT_VENUE",
    origin: "https://app.perfectvenue.com",
    create: perfectVenueModule,
  },
  {
    site: "weddingpro",
    env: "WEDDINGPRO",
    origin: "https://www.weddingpro.com",
    create: weddingProModule,
  },
  {
    site: "eventective",
    env: "EVENTECTIVE",
    origin: "https://www.eventective.com",
    create: eventectiveModule,
  },
];
