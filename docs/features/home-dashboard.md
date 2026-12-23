# Home Dashboard

The home Dashboard (`src/features/home/dashboard.tsx`, page key `dashboard.home`) shows each person their cards: Waiting for your approval (only when something waits), My Leads, My Tasks, All Tasks, Upcoming Events and Working Staff, plus any cards the Admin added. Each built-in card loads its own part, `GET /api/home/dashboard/<part>` with `leads` (My Leads), `tasks` (My Tasks and All Tasks), `events`, `staff` and `approvals` (`worker/records/home/home-dashboard.ts`, schemas in `shared/home-dashboard.ts`), so each card fills as soon as its own data is in while slower ones keep their placeholder, and a part that fails shows its error in its own card; `GET /api/home/dashboard` answers with every part at once. Each leaves out what the person's role can't read.

## The shared layout

The Admin arranges the Dashboard for everyone with live edit, like any page (`PageGrid` in `src/app/live-edit/page-grid.tsx`, saved in `ui_layout`). Which roles see each card is set on Company settings › Staff › Roles & access ([Roles and permissions](roles-and-permissions.md)). With no saved layout the Dashboard uses its own two-column arrangement (`dashboard.css`). Live edit always edits and shows this shared layout, never the Admin's own.

## Each person's own layout

Anyone who can see the Dashboard can arrange it for themselves with **Customize** in the page header. Their layout is saved on the server, one row per person in `dashboard_layouts` (removed with the person), so it follows them to every device. It holds the number of columns (1, 2 or 3), the cards in each column in order, and the cards they hid, named by their block ids (`shared/dashboard-layout.ts`).

- `GET /api/home/dashboard-layout` answers with the signed-in person's layout, or `null` when they have none; `PUT` saves it and `DELETE` removes it (Reset to default). Every signed-in person may use them (`auth.read`), only for their own layout. A save with more than 3 columns, a card in two places or more than 200 cards is a 400 naming the reason. Saves send no realtime ping: nobody else's screen changes.
- On read, cards no longer on the Admin's layout drop out, and cards on it that the person has neither placed nor hidden (added since they saved) join the bottom of their first column (`cleanDashboardLayout`). A card the Admin hid or deleted is not on the Admin's layout.
- With a layout, the Dashboard draws their columns (`DashboardColumns` in `src/features/home/dashboard-columns.tsx`, through `PageGrid`'s `arrange`). Each card is as wide as its column and keeps at least the height the Admin gave it. Without one, the Dashboard is the Admin's layout.
- Role visibility still applies: a card the person's role can't see, or that has nothing to show this time (Waiting for your approval), is neither drawn nor offered in Customize, and keeps its place in the saved layout for when it shows again.
- On a phone (760px wide or less) the columns stack: the first column's cards, then the second's, then the third's.

## Customize

Customize (`DashboardCustomize`) starts from the person's layout or, without one, from the Admin's: each card in the column it sits in, as many columns as the most cards side by side, at most 3 (`dashboardColumnsOf`).

- A 1 / 2 / 3 columns choice. Fewer columns move the removed columns' cards to the bottom of the last remaining column, in order.
- Each card shows a drag handle, its name and Hide over its dimmed, unclickable content. Cards drag within and between columns; a dashed placeholder shows where the card will land.
- Keyboard: Tab to a card's handle, Space or Enter to pick it up, the arrow keys to move it (up and down within a column, left and right between columns), Space or Enter to drop and Escape to put it back. Each move is announced ("My Tasks, column 2, position 1 of 3").
- Hidden cards lists the hidden cards with Show, which puts a card back at the bottom of the first column.
- Reset to default asks once, then removes the person's layout. Done saves and leaves; Cancel or Escape leaves without saving.
- On a phone there is no columns choice; each card has Move up and Move down, which move it through the stacked columns.
