# Action bar

The action bar (`src/features/home/action-bar.tsx`, drawn by the app shell) is a small dark pill centred at the bottom of the page area on every signed-in page. It holds quick actions: the pinned lead or event, then a divider and **Collapse action bar** (named so it never clashes with a page's own Collapse control). A quick action whose feature isn't built is not drawn, so the bar never shows a dead button.

## The bar

- Each button is an icon with its name in a small label above it on hover, on keyboard focus and on a long press (touch). The name is also its accessible name (`BarButton`, `src/features/home/action-bar-button.tsx`).
- **Collapse action bar** hides the bar down to a small **Actions** tab at the bottom edge; pressing the tab brings it back. The choice is kept per person on this device (local storage, `flowbase.action-bar.collapsed.<user id>`). The bar and the tab fade and slide in over 150 ms, with no motion when reduce motion is on.
- Pressing a bar button never takes focus or the text selection from the page (the press's default is prevented), so an action can work on the focused field or the selected text.
- Layers: the bar sits on `--z-action-bar`, above drawers and dialogs and below menus and toasts. Drawers and dialogs ignore presses and focus on the bar (`ignoreActionBar`, `src/components/shared/dialog.tsx`), so using it doesn't close them; the bar keeps taking presses while a drawer or dialog is open, and its `aria-live` keeps it reachable by assistive tech then.
- It never covers a bar the page keeps along the bottom of the screen: the structured editors' phone Save bar (`.doc-phone-bar`), a drawer's or bottom sheet's buttons (`.drawer-foot`) and anything marked `data-bottom-bar`. When one of those is under it, the bar sits just above it (`--action-bar-lift`). The Back to top and Jump to bottom buttons stay at the right, clear of it.
- Not shown in print, while the live editor is open, or on pages without the app shell (sign-in, print and offline pages).
- On a phone (760px wide or less) the buttons are 44px, the bar keeps clear of the screen's bottom safe area, and it fits a 360px screen on one line.
- Keyboard: the bar is a toolbar named "Quick actions". Tab reaches it, the arrow keys (and Home and End) move between its buttons, and Esc closes a menu it opened.

## Pinned lead or event

Each person can pin one lead or event (`src/features/home/pinned-record.tsx`). The pin is saved with the person on the server, one row per person in `action_bar_pins` (removed with the person), so it follows them to another device; nobody else sees it.

- With nothing pinned, the pin button pins the record the page belongs to: a lead page, an event page, or one of its pages (proposal, BEO, event operations, kitchen menu). A proposal pins its lead (or, for someone who may open the event but not the lead, the event). On any other page it says "Open a lead or event to pin it." (`pageRecord` in `shared/action-bar-pin.ts`).
- A lead and the event made from it are one pin: pinning either gives the same menu. The bar then shows the pin icon and the record's short name (cut with an ellipsis; the full name is in its label). An event pin is named by the event's title; a lead pin by its event name, else the person's name.
- Pressing the pinned button opens a menu headed by the record's name, with a row for each of its pages: Lead (status pill), Proposal (current version and whether it was sent, "v3 sent"), Event (status pill), BEO (its status), Tasks (open tasks on the event), Pull lists and Kitchen menu. The Proposal row opens the lead's Active proposal, else its newest. Tasks opens the event's operations page at its Tasks card; Pull lists opens the event page at its pull lists.
- A row for something that doesn't exist yet is greyed with the reason: "No event yet" for the Event, BEO, Tasks, Pull lists and Kitchen menu rows of a lead without an event; "No proposal yet", "No BEO yet", "No pull list yet", "No kitchen menu yet" otherwise. An event made without a lead has no Lead or Proposal row.
- Rows the person can't open are not sent: Lead needs the lead (Leads area), Proposal the proposals, Event, Pull lists and Kitchen menu the event, BEO the BEOs area and Tasks the Tasks area. A lead whose event the person can't open shows none of the event's rows.
- The row for the page being viewed is highlighted (`activeRow`). Below a divider: **Pin this page instead** (only on a page of a different lead or event) and **Unpin**.
- The menu opens upward from the bar and closes on Esc, an outside press or leaving the page. Up and Down move between its rows. On a phone it is a bottom sheet with 44px rows.
- Statuses and counts are read again when the menu opens and follow live updates while the bar is on screen (query key `action-bar-pin`).
- A pin whose record was archived or deleted, or that the person can no longer open, is cleared without an error the next time it is read.
- `usePinnedRecord()` gives other quick actions the pinned record (Taskify uses it as the default record for new tasks).

## API

`GET /api/home/action-bar-pin` answers with the signed-in person's pinned record (`pinnedRecordSchema`: name, lead and event ids, the proposals they can open, the rows they may open) or `null`; `PUT` with `{ kind: "lead" | "event" | "proposal", id }` pins it (404 for a record the person can't open) and answers with the pinned record; `DELETE` unpins (204). Every signed-in person may use them (`auth.read`), only for their own pin (`worker/records/home/action-bar-pin.ts`). They send no realtime ping: nobody else's screen changes.
