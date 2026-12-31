# Home Dashboard

The home Dashboard (`src/features/home/dashboard.tsx`, page key `dashboard.home`) shows each person their cards: Waiting for Your Approval (only when something waits), My Leads, My Tasks, All Tasks, Upcoming Events and Working Staff, plus any cards the Admin added. Each built-in card loads its own part, `GET /api/home/dashboard/<part>` with `leads` (My Leads), `tasks` (My Tasks and All Tasks), `events`, `staff` and `approvals` (`worker/records/home/home-dashboard.ts`, schemas in `shared/home-dashboard.ts`), so each card fills as soon as its own data is in while slower ones keep their placeholder, and a part that fails shows its error in its own card; `GET /api/home/dashboard` answers with every part at once. Each leaves out what the person's role can't read.

## The shared layout

The Admin arranges the Dashboard for everyone with live edit, like any page (`PageGrid` in `src/app/live-edit/page-grid.tsx`, saved in `ui_layout`). Which roles see each card is set on Company Settings › Staff › Roles & Access ([Roles and permissions](roles-and-permissions.md)). With no saved layout the Dashboard uses its own two-column arrangement (`dashboard.css`). Live edit always edits and shows this shared layout, never the Admin's own.

## Each person's own layout

Anyone who can see the Dashboard can arrange it for themselves with **Customize** in the page header. Their layout is saved on the server, one row per person in `dashboard_layouts` (removed with the person), so it follows them to every device. It holds the number of columns (1, 2 or 3), the cards in each column in order, and the cards they hid (`shared/dashboard-layout.ts`). A card of the Dashboard is named by its block id, and a card added from another page by its page key and block id (`marketing.overview/open-orders`).

- `GET /api/home/dashboard-layout` answers with the signed-in person's layout, or `null` when they have none; `PUT` saves it and `DELETE` removes it (Reset to Default). Every signed-in person may use them (`auth.read`), only for their own layout. A save with more than 3 columns, a card in two places or more than 200 cards is a 400 naming the reason; one with a card of a page the person can't open is a 403, and nothing is saved. Saves send no realtime ping: nobody else's screen changes.
- On read, cards no longer on the Admin's layout drop out, and cards on it that the person has neither placed nor hidden (added since they saved) join the bottom of their first column (`cleanDashboardLayout`). A card the Admin hid or deleted is not on the Admin's layout. A card from another page drops out once that page no longer has it or the person can't open the page, and never joins by itself: a card the Admin adds to another page is on nobody's Dashboard until they add it.
- With a layout, the Dashboard draws their columns (`DashboardColumns` in `src/features/home/dashboard-columns.tsx`, through `PageGrid`'s `arrange`). Each card is as wide as its column and keeps at least the height the Admin gave it. Without one, the Dashboard is the Admin's layout.
- Role visibility still applies: a card the person's role can't see, or that has nothing to show this time (Waiting for Your Approval), is neither drawn nor offered in Customize, and keeps its place in the saved layout for when it shows again.
- On a phone (640px wide or less) the cards are one carousel ([Page layouts › Cards on a phone](../page-layouts.md#cards-on-a-phone)): the first column's cards, then the second's, then the third's. Up to 760px the columns stack in the same order.
- In a card narrower than about 400px (a phone's, or one of three columns) each row of a list (`src/features/home/dashboard-lists.tsx`) is a line of its own: the name across the card, its date, place and numbers under it. A fact with no value is left out there.
- On a phone (640px wide or less) My Leads, My Tasks, All Tasks, Upcoming Events and Working Staff show their first five lines, then **View All** with the number of rows, which opens the page that lists them all (`FirstLines`). A card added from another page keeps that page's own rows.
- All Tasks leaves out the tasks My Tasks already shows, at every width, and its number counts what is left (`src/features/home/dashboard-tasks.ts`). It lists them while My Tasks isn't on the Dashboard: hidden by the person, or by the Admin (from the person's role, or on a phone).

## Cards from other pages

`GET /api/home/dashboard-cards` lists every card the signed-in person can put on their Dashboard: the Admin's Dashboard cards their role sees, and the cards of the other pages they may open that need no record chosen. Each has its id, title, one-line description, preview kind, and the heading and page it comes from with the page's address (`shared/dashboard-cards.ts`).

- The list is worked out in `shared/dashboard-library.ts`: `libraryPages` names each page with its cards, where it sits in the sidebar and the permission it needs. A page hidden from the role or removed in Company Settings › Navigation offers nothing, and neither does a card the Admin hid or deleted on its page. The Admin's own cards on those pages and on their own tabs are listed too, unless they read a record.
- A new block on a page that needs no record goes in `libraryPages`, or in `notOffered` or `pagesNotOffered` when it is no card for the Dashboard; `tests/core/dashboard-library.test.ts` fails until it is in one of them. A new address also goes in `src/features/home/library-card-pages.ts`.
- An added card is not a copy. Its own page renders out of sight, with its own requests and permission checks, and hands only that card to the Dashboard (`src/features/home/library-card.tsx`, `src/app/live-edit/sole-card.ts`). Its filters and tabs work as on the page but don't change the Dashboard's address (`src/features/home/page-location.tsx`). A link above the card, such as Marketing › Overview, opens its page.

## Customize

Customize (`DashboardCustomize`) starts from the person's layout or, without one, from the Admin's: each card in the column it sits in, as many columns as the most cards side by side, at most 3 (`dashboardColumnsOf`).

- A 1 / 2 / 3 columns choice. Fewer columns move the removed columns' cards to the bottom of the last remaining column, in order.
- Each card shows a drag handle, its name and Hide over its dimmed, unclickable content. Cards drag within and between columns; a dashed placeholder shows where the card will land.
- Keyboard: Tab to a card's handle, Space or Enter to pick it up, the arrow keys to move it (up and down within a column, left and right between columns), Space or Enter to drop and Escape to put it back. Each move is announced ("My Tasks, column 2, position 1 of 3").
- Hidden cards lists the hidden cards with Show, which puts a card back at the bottom of the first column.
- **Add Cards** (`src/features/home/add-cards-dialog.tsx`) opens a dialog with every card the person can add: a search box over card titles and page names, a chip per sidebar heading, and a tile per card with a drawn preview, its page and Add. Add puts the card at the bottom of the first column and turns to Added; Added takes it off (one of the Dashboard's own cards goes to Hidden Cards). The footer counts the changes. The dialog's Done goes back to Customize, whose own Done saves and Cancel drops the changes. On a phone it is a full-screen sheet.
- Reset to Default asks once, then removes the person's layout. Done saves and leaves; Cancel or Escape leaves without saving.
- On a phone there is no columns choice; each card has Move Up and Move Down, which move it through the stacked columns.
