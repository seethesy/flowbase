# Generate UI/UX in Flowbase

How to build, render and deliver mockups and prototypes for Flowbase. Where this differs from SKILL.md, this wins. `docs/agents-workflow.md` §3 hard rules apply.

## What the developer means

- A **mockup** is a static PNG of the screen. A **prototype** is a live, interactive page (an HTML page, published as an artifact in Claude projects) showing clicks, states and flows. Make only the kind asked for, and only for the screens asked for.
- When another skill asks for one (`create-issues`, `refine-decision`), use the supplied scope and options. Return the design and PNGs to the calling skill. Let the developer select directly in the design review.
- Use chips grouped by variable to switch alternatives in a prototype. For static comparisons, use separate labelled frames. Keep labels outside the product frame and mark a recommendation only on request.

## Building

- Build every mockup and prototype as a standalone HTML page **outside the repository** (in Claude projects, in the project's shared files, one folder per topic named `<topic>-mockups/` with the HTML under `src/`). Never commit a mockup, prototype, PNG or script: the repository is public.
- Start the page's stylesheet from the real tokens: copy the `:root` values you need from `src/styles/tokens.css` and the matching looks from `src/styles/globals.css` and the component stylesheets. An earlier mockup kit (`*-mockups/src/kit.css` in the project's shared files) may be reused after checking its values against `tokens.css`; fix it where they differ. Inline everything a published artifact needs.
- Draw the screen inside the app shell (dark sidebar, breadcrumb, page header, cards) unless the subject is a single component, so it reads as Flowbase.
- Data is invented: made-up clients, venues, staff, menus and prices. Never use rows, names, photos or documents from `Flowbase-Data`, production or real proposals and BEOs (ADR-27); describe a real sample's layout only. Leave the company's real logo and wording out of anything that goes to Linear, because issues sync to the public repository.
- A "current" screen is a screenshot of the app running locally on the development seed (`npm run db:seed`, `docs/development.md`), never production.

## Rendering and checking

- Render with headless Chromium from a scratch script outside the repository (cloud sessions: `/opt/pw-browsers/chromium`). Never run the Playwright test suite to do it (§3).
- Desktop frames are 1280 wide (1280×800 for a whole screen, the size every UI change is checked at); phone frames are 390 wide. Add the live editor's chrome only when the design is about editing.
- Look at each PNG before delivering it: nothing clipped, overlapping or wrapping letter by letter, text readable, the states asked for all present.

## Delivering

- PNG names: `<screen>-<state>.png`, with `-mockup`, `-prototype` (a still of a prototype state) or `-current` where it helps tell them apart. A prototype also gets a PNG of each key state, because Linear issues carry PNGs.
- In Claude projects, attach the PNGs (and the prototype's artifact link) to the thread reply. Linear attachments are the `create-issues` skill's job (`.agents/skill-context/create-issues.md`, Screens).
