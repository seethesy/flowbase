---
name: gen-ui-ux
description: Generate repository-aligned UI/UX mockups and interactive prototypes for new features, screens, components, and redesigns. Use when visualizing or exploring an interface before implementation, not for production feature development or review-only design audits.
---

# Generate UI/UX

**In this repository**, read [references/flowbase.md](references/flowbase.md) before you start. It says how to build, render and deliver Flowbase mockups and prototypes, and wins wherever it differs from this file.

## Purpose and Triggers

Create reviewable interface designs that satisfy the requested user workflows and conform to the repository's design standards.

Use for mockups, clickable prototypes, layout alternatives, and visual explorations. Do not modify production interfaces, implement backend functionality, or perform standalone design audits under this skill.

## Required Context

Inspect only sources relevant to the requested interface, in this order:

1. User requirements, target users, workflows, intended devices, and requested fidelity.
2. Repository instructions, design specifications, design system, tokens, accessibility requirements, and relevant feature documentation.
3. Existing screens, shared components, layouts, navigation patterns, styles, assets, and component examples.
4. Relevant data models and application states; manifests and preview tooling when generating code-based prototypes.

Use the Repository Design Standards section to resolve a task-specific design brief internally. Design specifications establish intended behavior; existing interfaces establish current behavior. Do not treat a legacy inconsistency as a design standard.

If repository access is unavailable, stop and request access. If standards are undocumented, infer consistent conventions from representative screens. Ask only about unresolved conflicts or missing requirements that materially affect the design; otherwise use reversible, repository-consistent defaults.

## Repository Design Standards

This section is the repository-specific configuration. The authoritative values live in the files each row names; read them there rather than copying numbers from this table, and resolve anything not listed from those files first, then from representative screens. A row marked `Inherit` has no settled standard: resolve it as described in the resolution rules and do not present the default you choose as a repository rule.

Primary sources: `src/styles/tokens.css` (every colour, radius, shadow, spacing step and layer, light and dark), `src/styles/globals.css` (base element and component looks), `src/components/ui/` and `src/components/shared/` (the shared components), the building-blocks table in `docs/agents-workflow.md` §4.3, `docs/page-layouts.md` and `docs/live-text-editing.md` (page structure and wording), and `docs/features/<area>.md` for the screen's own rules.

### Visual Foundations

| Category | Repository standard |
|---|---|
| Visual identity | Calm, practical operations tool for catering and event staff: light green-tinted page, white cards with a hairline border and a soft shadow, one brand green for primary actions and selection, a dark green sidebar. No gradients, glass or decorative illustration in the app; colour carries meaning (status, record kind, editing). The live editor's indigo is reserved for editing chrome. |
| Color | Semantic tokens only: `--primary`/`--primary-hover` (brand green), `--background`, `--surface`, `--soft`, `--text`, `--muted`, `--border`, `--border-dark`, `--success`/`--warning`/`--error`/`--info` with their `--tone-*` soft fills, `--on-fill` for text on a fill. Feature colours have their own tokens (`--status-*`, `--progress-*`, `--task-*`, `--record-bubble-*`, `--lead-source-*`, `--drink-*`, `--doc-*`, `--time-*`). Editing chrome uses `--editor`, `--editor-soft`. A colour literal or raw `z-index` in app CSS is a lint error. |
| Typography | Inter (Arial fallback), 14px body, line-height 1.5, tabular numbers (`globals.css` `body`, `h1`–`h3`). Page title h1 24px semibold with tight tracking; card titles h2/h3 15–16px semibold; controls, inputs and table text 12px; labels and meta 11px; uppercase eyebrows 10px. Weight 600 for emphasis, 500 for buttons. |
| Spacing | `--space-1`…`--space-6` (4, 8, 12, 16, 24, 32 px); `--gap-control` between an icon or check and its label, `--gap-items` between items in a row. Cards pad about 18–20px. |
| Borders and shapes | `--hairline` borders (1px `--border`); `--border-dark` for outlined buttons. Radii: `--radius` for cards, 8px buttons, 7px inputs, 12px menus, `999px` pills, bubbles and select triggers. |
| Shadows and elevation | `--shadow-card` on cards, `--shadow-button` on filled buttons, a menu shadow on popovers. Layers only from the `--z-*` scale (page → sticky → dock → popover → dialog → menu → toast). |
| Icons | `lucide-react`, outline style, sized to the text (about 14–18px), `currentColor`. An action shows the Plus icon before its words, never a typed "+". Sidebar icons come from `src/app/nav-icons.ts`. |
| Imagery | Little imagery: the company logo (`public/brand/`) on the first-load screen and printed documents, Canva preview tiles, uploaded photos in the content library and documents. Mockups use invented placeholders, never real client photos or the real logo where the output goes to Linear or GitHub. |
| Theming | Light and Dark (the person's Appearance, `data-theme="dark"` on `<html>`); every colour token has its dark value in `tokens.css`, contrast at least 4.5:1 (`tests/core/dark-contrast.test.ts`). Paper (prints, PDFs, client previews, the template builder's pages) is always light (`.theme-light`). Design in Light; check Dark when the change adds colours. |

### UI Components

| Category | Repository standard |
|---|---|
| Component architecture | Reuse before inventing: `Button`, `Dropdown`, `SegmentedControl`, `RoundCheck`, `StatusPill`, people picker (`src/components/ui/`); `Dialog`, `FormDrawer` and the add-form pieces, `RecordBubble`, `MoreMenu`, `EmptyState`, toasts, the table pieces (`src/components/shared/`); `DataTable` and the layout tables and cards (`src/components/`). Buttons, pills, badges, status bubbles and cards have one look set by the shared styles (`tests/core/one-look.test.ts`). A new pattern extends a shared block rather than adding a one-off. |
| Buttons | Variants: primary (filled green, one main action per card or header), outline (secondary), ghost (tertiary, quiet), and red only for deleting (`destructive`, `destructive-outline` for a row's Delete, `destructive-ghost` for an icon). 38px tall, 12px medium text. Labels in sentence case (`tests/core/button-case.test.ts`). |
| Forms and inputs | One input look: hairline border, 7px corners, 38px tall, 12px text. New … forms are a `FormDrawer add` centred card: no line under the title, a Required box, hints behind ⓘ, errors under each field plus a banner only after the first press, a footer reading "Required fields filled", a chosen record as a bubble with ×. Edit and Settings forms keep their hints as text. Times use hour, minute and AM/PM boxes. |
| Cards and containers | White `--surface` card, `--radius`, hairline border, `--shadow-card`; a heading row with a light rule under it; foldable cards with an arrow and the page's Expand/Collapse control. A card keeps its size when empty. Cards sit in `PageGrid` blocks the Admin can move, hide and style. |
| Tables and lists | `DataTable` with a filter row (search, filters, Clear; Saved views, Columns, Export CSV on the right), tinted header row, 12px one-line cells cut with an ellipsis and the full value on hover, 10/25/50/100 rows per page (25 by default), row selection with a bulk bar, Delete key and Undo toast, a sideways scroll box that fades its edge. A record's name in a cell is a `RecordBubble`. At phone width lists show as cards. |
| Charts and visualization | Stat tiles (icon, number, comparison line) and simple `recharts` bar charts with a legend, filled from tokens (`--primary`, `--soft`; `--time-*` for time-tracking splits). The chart is `aria-hidden` and a `DataTable` under it carries the same numbers. |
| Overlays | `Dialog` / `confirmDialog` for every confirmation and modal (never `confirm()`); `FormDrawer` for create and edit forms; `Dropdown` menus and the record header's More menu; small ⓘ hint tips. Escape and the close × dismiss; focus returns to the opener. |
| Badges and indicators | `StatusPill` (solid bubble per status; status colours are settled, never restyled); `RecordBubble` (pale green bubble with a thin green edge for a record that opens its page); skill chips, lead source bubbles, drink type tags, small counters in the sidebar. |
| Feedback components | One toast at the bottom (bold first words, the rest of the line, optional Open, ×, a draining bar); the create sequence (button turns to a check with "Added", the form closes, the new row drops in and glows, a toast with Open); `ErrorText` error lines; a thin loading bar plus a short "Loading…" spinner line after a 200 ms delay. |

### Layout and Navigation

| Category | Repository standard |
|---|---|
| Page structure | Breadcrumb, then the page header (eyebrow where used, h1, status beside the title, buttons on the right), then tabs where the section has them, then `PageGrid` blocks of cards. Record headers show at most: the one main action, Edit (page-wide on record pages), Documents where it applies, and More for everything else, with the destructive item last (`src/components/shared/record-header.tsx`). |
| Grid and layout | `PageGrid` rows and columns of `Block`s (`docs/page-layouts.md`); content fills the area beside the sidebar, desktop frame 1280px wide for designs. |
| Navigation | Dark left sidebar with grouped sections, icons and counts (a slide-in menu on phone, where the top bar shows a back arrow and the page name); tabs under the page header for a section's pages; a breadcrumb trail and Back link; each role sees only the pages it may use. |
| Responsive behavior | Phone layout at 640px and under (`PHONE_QUERY`, `src/components/shared/use-phone.ts`); a few components step at other widths. On phone, lists become cards and drawers become bottom sheets with 44px buttons. Check designs at 1280×800 (with the live editor open when the screen is editable) and 390 wide for phone. Editors and forms must work on a phone. |
| Density | Compact business density: 12px controls and table text, 38px controls, cards padded 18–20px. The live editor's `SpacingField` offers Compact, Fit and Spacious per card. |
| Scrolling and overflow | The page scrolls, the sidebar stays fixed; sticky table headers and bars use the `--z-sticky*` layers; wide tables scroll sideways in their own box; no letter-by-letter wrapping, text wraps at words or truncates with a tooltip; controls never overlap, touch or spill out (`expectNoCrowding`). |
| Content hierarchy | The record's name and status first, then its key facts card, then detail cards; one primary action per area; secondary actions under More; progressive disclosure with folding cards and ⓘ hints. |

### Interaction and Motion

| Category | Repository standard |
|---|---|
| Interaction states | Hover darkens a fill (`--primary-hover`) or tints with `--soft`; focus-visible is a 3px `--focus-ring` outline offset 3px; disabled is 0.45 opacity with a not-allowed cursor; selected rows and options use the soft green; colour changes transition in about 0.16 s. |
| Animations and transitions | Short and functional: the create sequence (check, drop-in, glow, toast), the first-load entrance (logo screen crossfades, sidebar draws in, page fades in, once per tab), a crossfade between pages, the loading bar. All have a `prefers-reduced-motion` alternative that skips or stills the motion. No bouncing, parallax or decorative looping motion. |
| Microinteractions | Saves show their result at once (optimistic) instead of waiting for the server; deletes ask first and offer Undo; a button shows its result in place ("Added"). |
| Gestures | Drag to move cards, fields and columns in the live editor, always with a menu or keyboard alternative; no swipe-only actions. |
| Interaction patterns | Inline editing in tables and on record cards; bulk actions from row selection; the More menu as the contextual menu; Undo toast after deletes; every screen's layout and wording editable live by the Admin (so every text in a design is real copy that can be renamed, not baked into an image). |

### Application States and Content

| Category | Repository standard |
|---|---|
| Application states | One empty look (`EmptyState`: an icon in a soft green circle, one line, the main action as an outline button, centred, card keeps its size); loading bar and "Loading…" line; `ErrorText` for errors; `NoAccess` for a record a role can't open (lock icon, "Ask an Admin", Back); actions a role may not use are hidden, not disabled; offline BEO reading has its own state. |
| Content and microcopy | Plain words staff use (event, lead, client, BEO, proposal), sentence case for buttons, labels and titles, short and direct; no code terms, IDs or UUIDs on screen. All screen text is live-editable copy (`docs/live-text-editing.md`). |
| Data presentation | US English, New York business time, 12-hour clock ("2:30 PM"), US dollars, phone numbers formatted (`shared/time.ts`, `shared/phone.ts`). Representative data is invented: made-up clients, venues, people and prices, never rows from the real data. |

### Accessibility and Usability

| Category | Repository standard |
|---|---|
| Accessibility | WCAG 2.2 AA: text and status colours at least 4.5:1 in Light and Dark, visible focus ring, every control reachable and named, ⓘ hints reachable with Tab and read as the field's description, status never shown by colour alone (a pill always has its label), toasts announced as status, reduced motion honoured. |
| Usability | 38px controls (44px buttons in phone sheets), one obvious main action, destructive actions red and confirmed, Undo where possible, forms that say what is missing only after the first press, no dead ends for a role. |

### Project-Specific Standards

| Category | Repository standard |
|---|---|
| Specialized patterns | Live editor (indigo chrome, inspector with `ColorField`, `SizePick`, `SpacingField`, `Choice`, `Stepper`; the element registry in `src/app/live-edit/element-kinds.ts`); structured proposal and BEO editors with their colour key (`--doc-*`); printable documents through `PrintLayout` on US Letter paper (`docs/features/printable-documents.md`); global search; the notifications bell. |
| Explicit exclusions | No colour literals or raw `z-index` in app CSS; no browser `confirm()`; no plain links for records (use `RecordBubble`); no typed "+" in labels; no second primary button in a card; no red except for deleting and errors; no restyled status colours; no description line under a New … form's title; no real business data, client names or photos in any design. |
| Additional categories | `Inherit` |

**Resolution rules:**

- Load only categories and sources relevant to the requested interface; do not audit the entire design system for each task.
- Follow governing repository instructions and mandatory constraints. Apply explicit task requirements and configured standards where compatible; prefer documented design conventions over inferred patterns. Requested redesigns may depart from existing patterns within mandatory constraints. Resolve material conflicts before generation rather than silently overriding them.
- Use existing tokens before hardcoded equivalents, and existing components, variants, and assets before introducing new patterns. Keep authoritative design files as the single source of truth; reference them rather than duplicating values in this skill.
- Respect explicit exclusions across all categories. Do not change the shared design system under this skill.

## Execution Workflow

1. **Scope.** Identify the user goal, entry point, primary actions, key states, target viewports, and acceptance criteria. Honor requested fidelity and number of alternatives; otherwise produce one high-fidelity design.
2. **Ground.** Resolve only the applicable repository design standards, including project-specific requirements and exclusions, and identify reusable tokens, components, and assets. Preserve established patterns unless the requested improvement warrants a departure permitted by the resolution rules. Evaluate deviations internally.
3. **Choose the medium.** Use a static mockup for visual/layout review and an interactive prototype when the requested outcome depends on navigation, state changes, or interactions. Honor explicit format requests. Prefer supported repository-native preview tooling for code-based prototypes; otherwise use an available standalone preview. Never substitute a static rendering for a requested interactive prototype without authorization.
4. **Generate.** Design the primary flow and relevant responsive and application states. Use realistic synthetic data, meaningful content, clear visual hierarchy, and established design conventions. Include only task-relevant states and controls. Keep prototype interactions functional within scope; simulate external services and persistence locally. For alternatives, keep requirements constant and vary meaningful design decisions.
5. **Validate and refine.** Inspect the rendered artifact at representative viewports and exercise key interactions when supported. Apply the Quality Criteria, correct material defects, and recheck affected areas. Stop when acceptance criteria pass or further validation is blocked. Do not present a materially incomplete or unusable artifact as complete.
6. **Deliver.** Use the repository's established design/prototype location if authorized; otherwise return isolated artifacts. Do not modify production code, add repository dependencies, alter shared design tokens, deploy, or call live services without separate authorization.

## Output Contract

**Return only the generated UI/UX artifacts.** Present viewable mockups or runnable prototypes directly when supported; otherwise return only the artifact links or paths with minimal identifying link labels. Make previews directly usable where supported and package any required runtime resources with the artifact.

Do not include introductions, summaries, explanations, design rationale, recommendations, implementation details, validation reports, supported-flow descriptions, or follow-up offers. Perform analysis and verification internally. Do not generate separate reports or insert explanatory annotations into the design to circumvent this restriction. Ordinary interface copy and necessary in-interface indications of simulated behavior are permitted.

If an essential prerequisite is missing, a material conflict remains unresolved, or the requested medium cannot be produced, return only the minimum necessary clarification or blocker statement. If a material limitation makes the artifact unusable or misleading, resolve it before delivery or treat it as a blocker. This is the only exception to artifact-only delivery, subject to governing instructions.

## Quality Criteria

- **Conformance:** Matches applicable repository design standards, including configured component, motion, and responsive rules; respects exclusions and reuses available tokens and components. Intentional deviations satisfy the resolution rules.
- **Usability:** Primary workflows are discoverable, coherent, and efficient; actions, feedback, navigation, and relevant edge states are clear.
- **Visual quality:** Consistent hierarchy, typography, alignment, spacing, density, and content; no unintended clipping or overlap at checked viewports.
- **Accessibility:** Apply the resolved accessibility target (WCAG 2.2 AA as the fallback for web interfaces). Check applicable contrast, focus, keyboard access, labeling, non-color cues, and target sizes. Assess only observable properties for static mockups.
- **Prototype fidelity:** Requested interactions and transitions work in the preview; simulated behavior cannot be mistaken for live functionality; no deceptive affordances or live side effects.
- **Verification:** Internally distinguish rendered inspection and executed interaction checks from static review. Do not claim compliance or runtime success without evidence. Handle material unresolved requirements and limitations under the Output Contract; do not emit a separate verification report.
