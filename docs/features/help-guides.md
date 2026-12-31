## Help guides

Help & Resources' **How Do I…** list (`/help`, `src/features/home/help.tsx`) is made of help guides: step-by-step tutorials the Admins write. Each one opens its own page with the steps, and **Try It Out** walks the person through the real page.

- **Data** (`help_guides`, `shared/help-guides.ts`): title (the question), area, the page it is about (an app path), roles that see it (empty = everyone who may open that page), order, Published or Draft, and the ordered `steps` (jsonb). A step has a title, rich text (the SOP editor's tiptap JSON), an optional screenshot (an attachment with record type `help_guide` on the guide, kept out of the Documents library) and an optional **target**: the `data-guide` key of the element the walkthrough rings, with the path it lives on. Saves carry `version` and a stale one answers 409.
- **Who** (`mayReadGuide`): Admins (`help.manage`, outside the Roles & permissions areas) create, edit, reorder, publish and delete. Everyone else reads a published guide when its roles include their role (their stored role or the built-in role it is based on) and they may open its page: `guidePagePermission` maps the page's first path segments to its read action (`/leads` → `leads.read`, `/events/beos` → `beos.read`, `/kitchen` → `recipes.read`, …; an unlisted page has no extra rule). A guide someone may not read answers 404. `readableGuides` in `worker/records/home/help-guides.ts` is the same rule as a query condition, for the list and for the guides' screenshots.
- **API** (`worker/routes/home/help-guides.ts`): `GET /api/help-guides` (Help's list; `?all=true` is Manage Guides', Admins Only, drafts included), `GET /:id`, `POST /`, `PUT /:id`, `POST /reorder` (`{ ids }`), `POST /:id/archive` and `/restore`.
- **Starter guides**: migration `0171_flow_800_starter_guides.sql` turned the five fixed How Do I… lines into published guides with one step each (pointing at the page's main button). `0271_flow_1003_starter_guide_labels.sql` writes the names a step quotes (New Lead, New Order List, My Availability) as the screens do, only in a step that still reads as seeded (`tests/db/home/starter-guide-labels-migration.test.ts`). The migration ending in `_hours_guide.sql` adds Log and Send My Hours for everyone. The Playwright reset runs these files again after its truncate.
- **Guide page** (`/help/guides/:id`, page layout `help.guide`): title, area, step count and last edit; at the top **Go to <area>** (opens the page) and, to its right, **Try It Out**; then the numbered steps with their text and screenshots, and **Show Me** beside each step that points at something.
- **Walkthrough** (`src/features/help/guide-tour.tsx`, state in `guide-state.ts`): Try It Out opens the guide's page and starts at step 1; Show Me starts at its step. Each step rings its target (found by `[data-guide="<key>"]`, visible on screen) and shows a card beside it: Step n of N, title, a short excerpt of the text, Back / Next (Done on the last) / End. A step whose target is on another page navigates there once when it starts. When the target isn't on screen after 2.5 s (hidden for the role, removed, or a key no screen has) the card is centered with "This button isn't on your screen." and Next still works. Esc ends it. At phone width the card sits at the bottom of the screen. The state lives in `sessionStorage`, so it survives the page change; the app shell loads the overlay only while one runs.
- **Manage Guides** (`/help/guides`, Admins; Help's **Manage Guides** button): every guide with Published/Draft, drag (or the arrows) to reorder, Delete (archive), New Guide.
- **Guide editor** (`/help/guides/:id/edit`, `new` for a new guide): title, area, Page It's About (every navigation tab), Who Sees It (roles; none = everyone), Published, and the steps (add, move, delete), each with the rich text editor, a screenshot upload (after the first save, since the picture attaches to the guide) and **Points at** with **Pick on Page**. Pick on Page keeps the unsaved guide in `sessionStorage`, opens the step's page (or the guide's), outlines every `data-guide` element, rings and names the one under the mouse, and a click saves it (key + current path) to the step and returns to the editor. Other clicks work as usual, so the Admin can open another page first; Cancel or Esc returns without a change.

### data-guide keys

A walkthrough finds its button by a stable `data-guide="<area>.<name>"` attribute. `guideTargets` in `shared/help-guides.ts` names the ones the app has, for the editor's "Points at" label; the server accepts any well-formed key. **Renaming or removing a key needs a data migration** that rewrites the stored steps (`help_guides.steps[].target.key`), or those steps fall back to the centered card. `tests/home/help-guides.test.ts` checks each listed key is on its screen and in this list.

| Key | Element | Page |
|---|---|---|
| `leads.new-lead` | New lead button | `/leads` |
| `proposals.new-proposal` | New proposal button | `/proposals` |
| `events.new-event` | New event button | `/events/overview` |
| `beos.new-beo` | New BEO button | `/events/beos` |
| `compensation.add-time` | The line for adding time, or Add Time on a phone | `/compensation/hours` |
| `compensation.submit-hours` | Submit Hours button | `/compensation/hours` |
| `inventory.start-count` | Start Stock Count menu | `/inventory` |
| `inventory.new-order-list` | New Order List button | `/inventory/order` |
| `kitchen.events` | Upcoming events list (opens a kitchen menu) | `/kitchen/overview` |
| `staff.availability` | My Availability card | `/profile` (Settings › Profile), `/staffing/my-schedule` |
