# Flowbase v0.1

Flowbase is a catering operations workspace for a team of 15–20 employees. Clients, venues, events, leads, inventory, search, time tracking, attachments, jobs and ingestion use real Worker APIs and Postgres (with Supabase Storage for file content). Google-only, invite-only sign-in protects the workspace. Role home dashboards use permitted live records. Real proposals live on each event's hub and in the sales tracker (see Proposals below).

## Setup

Requires Node.js 22.23.4 (pinned in `.node-version` and `package.json`) and npm. CI and Cloudflare Workers Builds use this pin.

```sh
npm ci
npm run build
npm run dev:worker
```

The Worker serves the built SPA and `/api/*` at `http://localhost:8787`. `GET /api/health` returns `{ ok: true, version, database }`. For frontend hot reload, run `npm run dev` in another terminal; Vite proxies `/api` to the local Worker. Rebuild to update the SPA served by Wrangler. Hash routing supports direct record URLs and browser back/forward without server rewrites. Fonts are bundled locally.

Google sign-in is required to enter the workspace. Follow [Sign-in setup](docs/sign-in-setup.md) to configure Supabase, the allowlist hook, invitation delivery and the first Admin. `.env.example` lists optional Sentry configuration and the disposable CI database URL. Keep later local Worker secrets in ignored `.dev.vars`, and Vite variables in ignored `.env.local`. Never put secrets in `VITE_*`, which are shipped to the browser.

## Explore

- **Dashboard:** role-specific home widgets link to the real task, lead, sales, production, kitchen and operations lists.
- **Clients, Venues, Events:** real records from the API (see [Core records](docs/features/core-records.md#core-records)), with search, show-archived filters, create/edit forms, archive/restore and detail pages. They require an invited Google account.
- **Proposals:** pipeline/table toggle, shared filters, numeric sorting, date filtering, pagination, drag-and-drop cards, and detail/edit drawers. The status selector is the keyboard-accessible alternative to dragging. Lost requires confirmation and a reason. Signed is final; Draft cannot jump straight to Signed. Lost may reopen as Draft.
- **Inventory:** real items from the API (see [Inventory](docs/features/inventory.md#inventory)): rentals, decor, ingredients, bar stock, supplies and services, in three lists (Master inventory, Bar Inventory and Kitchen Ingredients), with per-location stock, the stock ledger (movement history, transfers, counts, receipts, adjustments and corrections) on the item page, count mode, the Order tab, cost history, and Admin-managed locations.
- **Vendors:** the vendor and distributor directory (see [Vendors](docs/features/vendors.md#vendors)): distributors, rental vendors and event partners, how to order from each, and the items they supply.
- **Recipes:** the recipe book (see [Recipe book](docs/features/recipe-book.md#recipe-book)): dishes with ingredient lines, method, yield, cost, allergens and dietary tags, and a scaling tool.
- **Content library and photos:** Marketing › Content is the content library: every photo and video uploaded for posting, kept at full size (originals beside the 320 px and 1600 px copies; videos up to 200 MB with a poster frame drawn in the browser), grouped in albums by event with a built-in General album and the older Photos folders, with a New → Ready to post → Posted status that `marketing.write` sets in bulk; everyone signed in opens it, uploads and downloads. `GET /api/content/albums`, `GET /api/content/items?album=`, `POST /api/content/uploads` (+ `/complete`), `POST /api/content/status`, `POST /api/content/move`; delete is `POST /api/photos/<id>/archive` with Undo. Kitchen › Photos and Inventory › Photos hold each area's own photos with a label and date, and confirm every delete (`GET /api/photos?area=kitchen|inventory`, `PATCH /api/photos/<id>`). Details: `docs/features/attachments.md`.
- Global search (header, see [Global search](docs/features/global-search.md#global-search)) finds real clients, leads, events, venues, inventory items and vendors; demo proposals are no longer in it. The header bell shows the signed-in person's real notifications (see [Notifications](docs/features/notifications.md#notifications)). Purchasing and Help are labeled placeholders; Reports holds the time-tracking reports, and Admin and Sales Managers can open operational reports. Proposals still use demo client fixtures. The employee profile and header show the signed-in staff member. Admin manages invitations and access in Settings → Manage users.

Demo fixtures: 35 clients, 40 proposals, 50 items, 15 vendors, 10 events, 8 employee profiles, activity and attachment metadata. The separate development database seed is described in [Development](docs/development.md).

## Architecture

React + strict TypeScript + Vite; Tailwind CSS; Radix/shadcn-style components; Lucide; React Router; TanStack Table; Recharts; dnd-kit. Shared components live in `src/components`, feature screens in `src/features`, and the typed demo fixtures in `shared/demo-fixtures.ts`. `src/styles/globals.css` holds the tokens, base element styles and shared components; styles used by a single feature live next to it as `src/features/<area>/<feature>.css`, imported by its screens so they load after the global sheet. Rich text (SOPs, setup and BEO notes) uses TipTap free core in `src/components/rich-text`: `RichTextEditor` stores TipTap JSON, and `RichTextView`/`renderRichText` render it to DOMPurify-sanitized HTML for screen and print. Headings, bold, italic, bulleted/numbered/checklist lists (nestable) and http(s)/mailto/tel links are supported; pasted Google Docs content keeps that formatting and drops everything else.

A Hono Worker in `worker/` handles the API, and one `wrangler.jsonc` serves `dist/` as static assets on the same origin. App and API infer record types from the Zod schemas in `shared/`; `shared/records.ts` describes only demo fixtures. The demo client and item schemas remain because Dashboard, Proposals and the development seed still consume those fixtures. Route screens load lazily; chart, editor, auth and observability dependencies have separate chunks. CI enforces a 500 kB JavaScript chunk budget. The build typechecks both targets before bundling. The async `RecordService<T>` adapter loads fixtures from `/api/demo/*`, validates writes through the API, and keeps changes in browser memory until refresh. Demo endpoints validate and echo writes; they do not persist records. Context publishes loaded snapshots for rendering; screens await mutations before reporting success. Database access lives in `worker/db/` (see [Database](docs/development.md#database)). Binding decisions, principles, and terms are in [docs/architecture.md](docs/architecture.md).

### Folder map

Every area (leads, sales, events, beo, inventory, kitchen, tasks, staff, documents, settings, home) uses the same folder name in `src/features/`, `worker/routes/`, `worker/records/` and the test folders; shared types and rules live in `shared/`. The full layout is in [REPO_MAP.md](REPO_MAP.md#system-layout).

## Documentation map

[REPO_MAP.md](REPO_MAP.md) lists every feature with its code, its doc in `docs/features/` and its main tests, and the shared building blocks with theirs. [docs/repo-index.md](docs/repo-index.md) is the generated lookup of every API mount, page path and area file. Build, database and deployment: [docs/development.md](docs/development.md).
