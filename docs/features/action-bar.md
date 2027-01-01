# Action bar

The action bar (`src/features/home/action-bar.tsx`, drawn by the app shell) is a small dark pill on every signed-in page: centred at the bottom of the page area until the person drags it somewhere else. It holds a drag handle, then quick actions: **Taskify** (with its arrow), a divider, the pinned lead or event, then a divider and **Minimize**. **Dictate** sits after Taskify when it is switched on; it is switched off now ([Dictate](#dictate)). A quick action whose feature isn't built or is switched off is not drawn, so the bar never shows a dead button.

## The bar

- Each button is an icon with its name in a small label above it on hover, on keyboard focus and on a long press (touch). The name is also its accessible name (`BarButton`, `src/features/home/action-bar-button.tsx`). The drag handle and the round icon have no long press, since a press there drags, and their accessible names also say how to move them.
- **Minimize** turns the bar into a round icon (a lightning bolt, labelled Actions) at the same place; pressing the icon opens the bar there again. The choice is kept per person on this device (local storage, `flowbase.action-bar.collapsed.<user id>`). The bar and the icon fade and slide in over 150 ms, with no motion when reduce motion is on. Keyboard focus goes with it: to the icon, and back to the bar's first button.
- **Moving it** ([below](#moving-the-bar)): by the handle at the bar's left end, or by the round icon.
- **Sizes:** the open bar is about 40px tall, a tenth smaller than the selection bar and the editor's Quick Actions, which share its styles (`--action-bar-scale`, `src/features/home/action-bar.css`). The round icon is 33px across; on a touch screen its tap area is 44px.
- Pressing a bar button never takes focus or the text selection from the page (the press's default is prevented), so an action can work on the focused field or the selected text.
- Layers: the bar sits on `--z-action-bar`, above drawers and dialogs and below menus and toasts. Drawers and dialogs ignore presses and focus on the bar and on a toast (`ignoreActionBar`, `src/components/shared/dialog.tsx`), so using it or a toast's Undo doesn't close them; the bar keeps taking presses while a drawer or dialog is open, and its `aria-live` keeps it reachable by assistive tech then. On a phone the bar is away while one is open ([On a phone](#on-a-phone)).
- It never covers a bar the page keeps along the bottom of the screen: the structured editors' phone Save bar (`.doc-phone-bar`), a drawer's or bottom sheet's buttons (`.drawer-foot`), the buttons of the bar's own popups and anything marked `data-bottom-bar`. When one of those is under it, the bar sits just above it (`src/features/home/bottom-bars.ts`; `--action-bar-lift` at the bottom centre), moved or not. The Back to Top and Jump to Bottom buttons stay at the right, clear of the bar's place at the bottom centre; on a phone they rise above a bar that was moved under them (`riseOver`, `src/components/layout/page-jump.tsx`).
- Hidden while a select list is open (a list inside a drawer or dialog would otherwise sit under the bar), and while a photo of a Photos card is open over the whole window, whose tools are in the same place. Not shown in print, while the live editor is open (it has its own Quick Actions button in the same place: [Page layouts](../page-layouts.md)), or on pages without the app shell (sign-in, print and offline pages).
- On a phone (760px wide or less) the buttons are 44px in a pill about 49px tall, the bar keeps clear of the screen's bottom safe area, and it fits a 360px screen on one line.
- Keyboard: the bar is a toolbar named "Quick Actions". [Its shortcut](#its-shortcut) opens and closes it; Tab reaches it too, the arrow keys (and Home and End) move between its buttons, and Esc closes a menu it opened. The handle is a Tab stop of its own, before the buttons; there the arrow keys move the bar.

### On a phone

At 640px and under the bar steps aside while it would be in the way, and comes back by itself as it was: open or minimized, where the person put it. It fades and slides a little; with reduced motion it goes and comes at once.

- **A field has the focus** (`src/features/home/use-bar-away.ts`): a text box, a multi-line box or the text editor. Selecting text in the field brings the bar back while the text is selected, so Taskify can take it; a field that selects its own text as it gets the focus doesn't. A check box or a select list's button isn't a field here.
- **The page scrolls down**: the bar is back once the page rests or goes up.
- **Something is open over the page**: the slide-in menu, a dialog, a drawer, a bottom sheet or a menu, the bar's own popups included (`action-bar.css`).

The bar stays while it is itself in use: while its menu or the transcript panel is open, while it records, and while the keyboard is on it. While it is away its shortcut does nothing.

The page keeps free space at its end as tall as the bar with the room around it (`--action-bar-room`), so the last button or page number scrolls clear of it. A field that gets the focus is scrolled clear of the keyboard, the top bar and a page's own bottom bar (`useFieldInView`, `src/components/layout/field-in-view.ts`).

### Its shortcut

Ctrl+J (⌘J on a Mac, or the person's own [shortcut](keyboard-shortcuts.md)) opens the bar when it is minimized and minimizes it when it is open, wherever the focus is, in a field too. The labels of Minimize and of the round icon show the keys. Held down, the keys act once.

- Opening moves the focus to the bar's first button. Closing puts it back where it was before it came to the bar, with the cursor at the same place; when that is gone, it goes to the round icon. A focus that never was on the bar stays where it is, so closing the bar from a field leaves the person typing there. Over an open drawer or dialog the focus stays in it.
- What the bar has open closes with it: a menu, the transcript, the Tasks and Pull Lists popups and Review Tasks. A transcript and changed rows in Review Tasks are asked about first, and the bar stays open when they are kept. The pin stays.
- In edit mode the shortcut does the same with the editor's own Quick Actions ([Page layouts](../page-layouts.md)). Both follow `useBarShortcut` (`src/components/shared/bar-shortcut.ts`).

## Moving the bar

The handle ("Move the Actions bar. Drag, or use the arrow keys. Home puts it back.") and the round icon move the bar (`src/features/home/use-bar-place.ts`), by mouse, touch or keyboard:

- **Drag:** the bar follows the pointer and stays where it is let go. A press that travels less than 4px (8px for a finger) is a click, so a plain press on the icon opens the bar, and a drag never does. While dragged the bar has a stronger shadow and no labels.
- **Keyboard:** the arrow keys move it 16px, with Shift 64px; Home puts it back at the bottom centre.
- **Page area:** the whole bar stays 8px inside the area beside the sidebar and under the top bar, whatever it is dragged to. It moves back in when the window or the area gets smaller, and returns when there is room again. The top bar's room stays free after the page has scrolled, so the bar never moves as the page scrolls.
- **Remembered** per person on this device (local storage, `flowbase.action-bar.place.<user id>`): the bar's centre as a share of the page area (`src/features/home/action-bar-place.ts`). With none saved the bar sits at the bottom centre.
- **What it opens:** from the upper half of the page area the labels, menus and transcript panel open downward and the Taskify arrow points down; from the lower half they open upward. Near a side the menus and the panel line up with it, a label moves in from the edge, and a long menu scrolls, so nothing is cut off. On a phone the menus stay bottom sheets.

## Taskify

Taskify (a checklist icon, `src/features/home/taskify.tsx`) turns text into tasks, reviewed in the shared review list (**Review Tasks**, `TaskReviewDialog`, [Tasks](tasks.md)) before anything is created.

- While text is selected on the page it lights up (filled green, with the line count) and its label reads "Taskify 2 selected lines". It reads a selection anywhere: page text (notes, messages, record fields), a text box or multi-line box (its own selection, kept when a keyboard user tabs to the bar) and the rich-text editor (its paragraphs and list items as lines), by mouse or by touch (`readSelection`, `src/features/home/selected-text.ts`). The selection when the button is pressed is used, so a tap that clears it doesn't lose it.
- With text selected, pressing it opens Review Tasks at once. With nothing selected it opens a small menu (like the pin menu; a bottom sheet on a phone) headed "Tasks go to <record>" or "Tasks go to no record", with **From Selection** (greyed, "Select text first") and **Say the Tasks**. The arrow beside the button ("More Ways to Taskify") and a long press on a touch screen open the same menu with text selected too. Say the Tasks is not drawn where the browser can't record, and is greyed with "Needs a connection" offline.
- **Say the Tasks** records from the microphone (the recording strip, up to a minute, Stop and Discard, and the messages described under [Dictate](#dictate)). After Stop the transcript panel shows the text to edit, the tag "For: <record>", and Discard, Again and **Make Tasks**. Nothing is created from the audio; Discard creates nothing and opens no list. Make tasks drops the transcript and opens Review Tasks.
- The text is split by fixed rules in the browser, never by an AI model and never sent anywhere (`taskifyText` in `src/features/tasks/taskify-split.ts`, one function for both): one task per line, list item or bullet; a selection that is one paragraph is split at sentence ends; bullets, numbers and checkbox marks are taken off, blank lines dropped and spaces trimmed; a line over 120 characters keeps its first sentence as the title and the rest as notes. Dates come from headings and date lines, below. What was said is also split at "next", "also" and "then" when they begin a phrase, and a phrase that is only a date or time belongs to the task before it ("Order rentals. Friday at two." is one task due Friday at 2 PM).
- **Headings:** a line that holds only a day dates every line under it, up to the first blank line or the next heading, and is never a task itself. It can be a date ("12/17", "Dec 17", "December 17"), Today, Tomorrow, a weekday (the next such day, or today), or **This Week's To-Do** (also This Week's To Do and This Week) and **Next Week**, which mean the Friday of that week, weeks running Monday to Sunday. Letter case and a colon at the end don't matter. The tasks get the day with no time. A line that names its own date or time keeps it: under "12/17", "Call the florist 12/19 at 3pm" is due Dec 19 at 3 PM and "Meet the crew at 9 AM" is due Dec 17 at 9 AM. Its words stay as they are, and a date that says something else ("the menu for Friday", "open until 5 PM") isn't taken as the due date.
- **Date lines:** any other line that holds only a date, a time or both ("tomorrow 2 PM", "Jan 4, 9:00 AM", "Due Friday", or a day with no task under it) is the due date of the task beside it: of the task below when the first line is such a line, otherwise of the task above; one with no task on that side is ignored. A date with no year is the next such date, a date with no time is due at the end of that day, and a time alone is today's; today, tomorrow and weekdays are New York days.
- Review tasks is the review list in entry mode: every row starts unticked, with its own due date from a heading, a date line or its own words (else the shared Due), and the duplicate flags of New Task's Add Many. The record is the pinned lead or event (an event when the pin has one, else the lead), else the lead or event whose page is open, else none; Due starts as today, Assignee and Manager as New Task starts them. A line under the list says where the rows came from ("Made from 2 selected lines in Planning notes." or "Made from what you said."). At most 50 rows are made; a line above the list says how many more were left out. Create works as in Generate Tasks.
- Only people who may create tasks see Taskify.

## Dictate

Dictate is switched off: the bar shows no Dictate button and no key or menu starts it. `DICTATE_ON` in `src/features/home/dictate-switch.ts` is the one switch; setting it to `true` brings the button back with everything below. Its code, wording and the speech-to-text endpoint stay, and Taskify's Say the Tasks, which uses the same recorder and panel, works either way.

Dictate (a microphone) speaks a short note or a field's text into the page (`src/features/home/dictate.tsx`). When switched on:

- Pressing it records from the microphone (the browser asks the first time). The bar shows a level meter, the time as "0:07 of 1:00", **Stop** and **Discard** in place of its buttons; recording stops by itself at one minute. A mouse press leaves focus in the field; a keyboard press moves it to Stop, and Space or Enter there ends the recording.
- After Stop the clip goes to speech to text ("Transcribing…"), then a panel opens above the bar (below one near the top): the transcript in an editable box, a tag "Into: <field name>" naming the field that had focus when Dictate was pressed (its label, accessible name or placeholder), and Discard, Again and **Insert**. With no text field in focus (or the field gone), **Copy** takes Insert's place and copies the text. On a phone the bar is away while a field has the focus, so a note dictated there is copied.
- Insert puts the text at that field's cursor as a typed edit: plain text boxes, multi-line boxes and the rich-text editor (where it takes the formatting at the cursor and leaves the formatting around it alone). Undo works and the form counts it as an unsaved change; nothing is saved by Dictate itself. Nothing is inserted, saved or sent anywhere before Insert or Copy.
- Again records a new clip and replaces the transcript. Discard and Esc close the panel (or drop the recording) and the text; Esc is taken by the panel first, so it doesn't close a form underneath. Inside an open form the panel keeps the focus it is given.
- The recording lives in the browser's memory only until it is sent, then is dropped: never saved on the device (no local storage or IndexedDB) or kept for later. The microphone is released when recording ends.
- Without a connection the button is greyed with the label "Needs a connection". A browser that can't record (no `MediaRecorder`, or neither WebM/Opus nor MP4/AAC) shows no Dictate button.
- Messages in the panel: microphone blocked (how to allow it from the address bar's site settings), no microphone found, "Didn't catch that. Try again." for an empty transcript, "Couldn't transcribe. Try again." when the service fails, and the limit message; each with Again.
- Screen readers hear "Recording", "Transcribing…" and "Transcript ready to check" (the bar's live region). On a phone the panel is a bottom sheet above the bar with 44px buttons.
- The recorder and panel are shared by every voice action: `useVoiceCapture()` (`src/features/home/voice-capture.ts`: phase, elapsed, level, editable text, error; `start(purpose)`, `stop`, `discard`, `again`), `RecordingStrip` and `TranscriptPanel` (`src/features/home/voice-panel.tsx`), whose main button is the caller's (Insert or Copy for Dictate, Make Tasks for Taskify). The bar holds one capture and shows the panel of whichever action started it.

## Pinned lead or event

Each person can pin one lead or event (`src/features/home/pinned-record.tsx`). The pin is saved with the person on the server, one row per person in `action_bar_pins` (removed with the person), so it follows them to another device; nobody else sees it.

- With nothing pinned, the pin button pins the record the page belongs to: a lead page, an event page, or one of its pages (proposal, BEO, event operations, kitchen menu). A proposal pins its lead (or, for someone who may open the event but not the lead, the event). On any other page it says "Open a lead or event to pin it." (`pageRecord` in `shared/action-bar-pin.ts`).
- A lead and the event made from it are one pin: pinning either gives the same menu. The bar then shows the pin icon and the record's short name (cut with an ellipsis; the full name is in its label). An event pin is named by the event's title; a lead pin by its event name, else the person's name.
- Pressing the pinned button opens a menu headed by the record's name, with a row for each of its parts: Lead (status pill), Proposal (current version and whether it was sent, "v3 sent"), Event (status pill), BEO, Tasks (open tasks on the event), Pull Lists and Food. The Proposal row opens the lead's Active Proposal, else its newest. Food opens the kitchen's page of the event. Tasks and Pull Lists open over the page the person is on ([Pull Lists and Tasks popups](#pull-lists-and-tasks-popups)); the other rows go to their page.
- A row for something that doesn't exist yet is greyed with the reason: "No event yet" for the Event, BEO, Tasks, Pull Lists and Food rows of a lead without an event; "No proposal yet", "No BEO yet", "No pull list yet", "No food yet" otherwise. An event made without a lead has no Lead or Proposal row. A lead that has an event opens the event ([Leads](leads.md), What a lead opens), so a pinned record has no Lead row while it has an event the person can open, a Canceled one too.
- Rows the person can't open are not sent: Lead needs the lead (Leads area), Proposal the proposals, Event, Pull Lists and Food the event, BEO the BEOs area and Tasks the Tasks area. Whoever edits pull lists always has the Pull Lists row, before the first line is on one too; anyone else has it while a list of the event is theirs to pull, greyed while the event has none. A lead whose event the person can't open shows none of the event's rows.
- The row for the page being viewed is highlighted (`activeRow`). Below the rows: On This Event, then **Pin This Page Instead** (only on a page of a different lead or event) and **Unpin**.
- The menu opens upward from the bar and closes on Esc, an outside press or leaving the page. Up and Down move between its rows and buttons. On a phone it is a bottom sheet with 44px rows that scrolls when it is taller than three quarters of the screen, and a toast shows at the top of the screen, clear of it.
- Statuses and counts are read again when the menu opens and follow live updates while the bar is on screen (query key `action-bar-pin`).
- A pin whose record was archived, or that the person can no longer open, reads as no pin and shows no error. The saved pin is left as it is, so it shows again when the record can be opened again; pinning another record replaces it.
- `usePinnedRecord()` gives other quick actions the pinned record (Taskify uses it as the default record for new tasks).

### On This Event

Under the rows, **On This Event** lists Food and Drinks (`src/features/home/pin-event-tabs.tsx`), each with **Remove** while the event has it and **Add** while it doesn't. It shows when the pinned record has an event and the person may edit it.

- Add and Remove make the same change as the tabs of the event's Menu card, with the same question before a tab with rows goes and the same rules for what is kept (Tabs an event has, [Core records](core-records.md)); both places use `src/features/events/event-tab-change.tsx`.
- The change shows at once on whatever page of the event is open. A toast says "Drinks removed · Fall gala" with **Undo**, and the menu stays open. The question and the toast aren't presses outside the menu.

### Pull Lists and Tasks popups

The Pull Lists and Tasks rows open a dialog over the page, named after the part and the event ("Tasks · Fall gala"; `src/features/home/action-popup.tsx`). The page and its address stay as they are. Its foot has a line saying changes show on the event at once, **Generate Pull Lists** or **Generate Tasks**, and **Done**. Done, ×, Esc and an outside press close it, and focus goes back to the pin button. A link followed from it closes it too. A dialog, question or menu opened from it closes alone first.

- **Pull Lists** (`pull-lists-popup.tsx`) holds what the event's Pull List card holds: its tabs with Add and Remove, sections with Add Section, lines, add row, schedule and Print, with the card's rules for who sees and changes what. Generate Pull Lists is the card's Generate, for whoever has it there. An event with no pull list says so and offers Add.
- **Tasks** (`tasks-popup.tsx`) holds the checklist of the Tasks card on the event's Operations page ([Tasks](tasks.md)). **Open**, **Done** and **All** beside the name, each with its count, choose the tasks shown; it starts on Open, with finished tasks in the Done fold as on the card. A task's name opens the task over the popup. Generate Tasks is the card's Generate. The card's warnings above the list stay on the card.
- What is saved in a popup shows on the page under it without a reload: while one is open, the screens a save changes load again (`useOwnSavesShown`, `src/app/own-saves.ts`), as a tab otherwise skips the ping of its own save. On This Event does the same after each change (`refetchOwnSave`).
- The popups end above the bar, which stays usable. On a phone (640px wide or less) they fill the screen, their lines scroll inside, the bar is away, and toasts show at the top.
- Both load with the first press, not with the bar.

## API

`GET /api/home/action-bar-pin` answers with the signed-in person's pinned record (`pinnedRecordSchema`: name, lead and event ids, the event's title, the proposals they can open, the rows they may open) or `null`; `PUT` with `{ kind: "lead" | "event" | "proposal", id }` pins it (404 for a record the person can't open) and answers with the pinned record; `DELETE` unpins (204). Every signed-in person may use them (`auth.read`), only for their own pin (`worker/records/home/action-bar-pin.ts`). They send no realtime ping: nobody else's screen changes.

### Speech to text

`POST /api/transcribe?seconds=<clip length>` takes one clip as the request body (`Content-Type` `audio/webm` or `audio/mp4`) and answers `{ text, seconds }` (`worker/routes/home/transcribe.ts`, `shared/transcription.ts`). Any signed-in person may use it; it sends no realtime ping.

- Refused before any engine call: a clip over 60 seconds (`CLIP_TOO_LONG`, 413), over 4 MB (`CLIP_TOO_LARGE`, 413), or not WebM or MP4 by type or by its first bytes (`UNSUPPORTED_AUDIO`, 415). Over a person's limit: `RATE_LIMITED` (429). The engine failing or taking over 30 seconds: `TRANSCRIPTION_FAILED` (502, "Couldn't transcribe. Try again."). No engine available here: `TRANSCRIPTION_UNAVAILABLE` (503).
- Silence answers empty text with 200.
- The engine sits behind one interface (`worker/records/home/transcription.ts`). The Worker var `TRANSCRIBE_ENGINE` picks it: `workers-ai` (the default) is Cloudflare Workers AI Whisper (`@cf/openai/whisper-large-v3-turbo`) through the `AI` binding, in English with a hint of catering words and voice-activity filtering; `test` answers a fixed sentence without calling anything (the browser tests). The `AI` binding is set for production in `wrangler.jsonc`; plain `wrangler dev` has none and answers 503.
- Nothing is kept: the clip is held in memory for the request only and never written to the database, file storage, logs, Sentry or the audit log; the text is returned and not logged or stored. Failures log only the engine and the kind of failure.
- Use is counted, one row per clip sent to the engine in `transcription_usage`: who, when, the clip's seconds, the engine and whether it worked. No text and no audio.
- Limits per person, counted from those rows: `TRANSCRIBE_PER_MINUTE` clips a minute (6 by default) and `TRANSCRIBE_PER_DAY` clips in 24 hours (150 by default), both Worker vars.
