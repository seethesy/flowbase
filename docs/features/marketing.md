## Marketing

The Marketing heading (E19: to 792): Overview, Socials, Influencers, Content, Partners, Events, Orders, SEO, Website and Analytics. Marketing is not its own area in `tests/e2e/areas.json`: its screens, routes and records live in the `home` area (`src/features/home/`, `worker/routes/home/`, `worker/records/home/`), and its posters, partners and orders reuse the events and inventory records. The Content tab is the content library, documented in [Attachments](attachments.md); the Notes card on every tab is the area notes of [Notes](notes.md).

| Where | What |
| --- | --- |
| `src/features/home/heading-overview.tsx` | Every Marketing tab's page (`MarketingOverview`, `MarketingSocials`, `MarketingEvents`, …): its `PageGrid` blocks, the Notes card and the Canva designs card |
| `src/features/home/influencers.tsx`, `influencer-page.tsx` | Influencers list with the Social leads view; one influencer's page |
| `src/features/home/marketing-events.tsx`, `marketing-partners.tsx`, `marketing-orders.tsx`, `marketing-cards.tsx` | The Events, Partners and Orders tables; social buttons and Canva designs cards |
| `src/features/events/event-influencers.tsx`, `poster-card.tsx` | The event page's Influencers card and poster |
| `worker/routes/home/marketing.ts` (`/api/marketing`), `worker/routes/home/influencers.ts` (`/api/influencers`, and `/api/events/<id>/influencers`) | API |
| `worker/records/home/marketing-socials.ts`, `canva-designs.ts`, `marketing-events.ts`, `marketing-orders.ts`, `influencers.ts` | Rules and queries |
| `shared/marketing.ts`, `shared/marketing-events.ts`, `shared/marketing-orders.ts`, `shared/influencers.ts` | Schemas shared by app and API |
| `worker/db/schema/marketing.ts` | `influencers`, `influencer_channels`, `event_influencers`, `influencer_posts`, `influencer_activity` |
| `worker/db/schema/events.ts`, `worker/db/schema/inventory.ts` | `canva_designs`, `marketing_orders`; `events.marketing`, `events.poster_attachment_id`, `events.social_handle`; `vendors.handles`, `vendors.marketing_status` |

**Access** (seeded defaults in `shared/policy.ts`; the Admin can change them in Roles and permissions). Every role reads Marketing (`marketing.read` is in every role's grants). `marketing.write` (add, edit, star, archive, tag, set statuses) is seeded for Admin, Technical, Sales Manager, Salesperson and Marketing. An influencer's email and phone follow `contacts.read`; the Revenue column follows who may see an event's payments (`canSeePayments`).

**Tabs and rules**

- **Tab visibility** (`shared/nav-visibility.ts`): Socials, SEO and Website start hidden for every role (`marketingTabsHiddenByDefault`); Events starts visible. Movies and Other Events were merged into Events; their old addresses redirect.
- **Socials**: one link per built-in channel (`socialChannels` in `shared/marketing.ts`), https only, saved together in the `settings` row `socials` (`GET`/`PUT /api/marketing/socials`). The first saved link takes the Socials tab off every role's hidden list.
- **Canva designs**: a card on every tab (and on the event page when it has designs) lists linked designs with an inline preview picture (PNG, JPEG or WebP data URL, 480 px, at most 150,000 characters: `MAX_PREVIEW_LENGTH`). Designs are rows of `canva_designs`, not attachments (`/api/marketing/designs`).
- **Influencers**: people with one or more social channels, starred favorites first, archived instead of deleted. An influencer is linked to events through `event_influencers` (any event, internal ones too), with posts per link; the event page shows them on its Influencers card. The influencer email uses the email templates with an influencer as its target. **Social leads** is a switch on the Influencers tab: leads whose source is a social channel (`socialLeadSources` in `shared/leads.ts`), with their Handle (`events.social_handle`); they stay ordinary leads.
- **Events**: only events whose "Show on Marketing › Events" flag (`events.marketing`) is on, within the viewer's normal event scope (`GET /api/marketing/events`). An event's poster is one of its own files (`PUT /api/events/<id>/poster`, `events.write` or `marketing.write`, `worker/routes/core/records.ts`).
- **Partners**: vendors whose type is a partner type (`partnerVendorTypes` in `shared/vendors.ts`: photographer, videographer, event partner), with a marketing status and social handles. `marketing.write` may create and edit only partner-type vendors (`requireVendorWrite`); `vendors.write` edits any.
- **Orders**: things ordered for marketing and tracked by hand (a UPS tracking number becomes a link). Statuses: not placed, placed, ready, picked up, canceled. Writers edit everything; the person named to pick an order up may only mark it picked up. Naming that person, and marking an order ready, notifies them (`marketing.pickup_assigned`, `marketing.pickup_ready`).
- **Overview, SEO, Website, Analytics**: the Notes card, the pinned note on Overview and the Canva designs card; no records of their own.

**Known gaps (observed in code):** Tickets sold on influencer rows stays empty until ticket sales are linked (`shared/influencers.ts`). The Instagram lookup is not built; it waits for the Meta app setup. `ROUTE_AREAS` in `worker/realtime.ts` has no rule for `/api/marketing`, `/api/influencers` or `/api/content`, and their handlers call no `touches`, so a Marketing save pings without areas and every open screen refetches (the documented fallback, [Architecture › ADR-11 freshness](../architecture.md#adr-11-freshness)).

**Tests:** `tests/home/influencers.test.ts`, `tests/home/marketing-links.test.ts`, `tests/db/home/influencers.test.ts`, `tests/db/home/marketing.test.ts`, `tests/db/home/marketing-lists.test.ts`, and the `tests/e2e/home/` specs `influencers`, `marketing-tabs`, `marketing-lists`, `marketing-documents` and `content-library`.
