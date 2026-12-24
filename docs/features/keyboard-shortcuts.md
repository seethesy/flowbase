# Keyboard shortcuts

Every shortcut is in one list, `shared/shortcuts.ts`: its group (General, Create, Go to), name and default keys. The key handler, the **Show shortcuts** dialog (`?`), Help & resources' **Shortcuts** card, the tooltips and Settings › **Keyboard shortcuts** all read it, so an action added there shows everywhere. Keys are written once for both platforms: `mod+k` is Ctrl+K on Windows and ⌘K on a Mac, `shift+n` is Shift+N, `g d` is G then D.

## Pressing one

- One handler listens for the whole app (`useShortcutHandler`, `src/app/shortcuts.ts`), after everything on the page, so a key that a control, a text editor or the page editor took is theirs.
- Letters and sequences never work while typing: in a field, a text editor or a list's search box they only type. In a text editor Ctrl+B, Ctrl+I and Ctrl+U are the editor's. A sequence's second key is waited for 1.5 seconds.
- An action presses the button on screen that does it (`src/app/shortcut-press.ts`): `<Button shortcut="save">` carries the shortcut and shows its keys in the tooltip ("New task (N)"). A button that is missing, hidden or disabled leaves the keys without effect, so a shortcut never does what the person couldn't do by hand: E does nothing on an event they can't edit.
- **Save** presses the Save button of what is open: the dialog or drawer on top, else the form or edit mode on the page. With more than one open form it saves the one the person is in. The field they are in is left first, so a field that saves its value on leaving is included. With nothing to save it does nothing, and the browser's Save page never opens. In the page editor it is Save and keep editing. Mark a new form's save button with `shortcut="save"`; `FormDrawer` and the record pages' Edit do it already.
- **New task** and **New lead** press the page's own button, else open the form over any page, for people who may create one (`src/components/layout/shortcut-actions.tsx`). **Open quick actions** opens the action bar if it is minimized and puts the keyboard on it. **Go to** opens a page the person can see; Go to events and Go to calendar are the same page.
- Over an open dialog or drawer only Save, Search and Open quick actions work; in the page editor only Save, Show shortcuts and Open quick actions.

## Changing them

Settings › **Keyboard shortcuts** (`src/features/settings/tabs/keyboard-shortcuts.tsx`) lists every action with its Windows and Mac keys, the device in use first. Pressing an action's keys waits for new ones: a key, two in a row (the second within a second), or Ctrl (⌘) with a key. Esc cancels, Backspace leaves none. One choice covers both platforms.

- Keys another action has: a line names it, and **Replace** takes them (that action is left with none) or **Cancel** leaves both. A key that starts a sequence clashes with the whole sequence.
- Keys the browser keeps for itself (Ctrl+T, Ctrl+W, Ctrl+N, Ctrl+R, copy, paste and the like) are refused with a message (`shared/shortcut-rules.ts`, checked by the API too). In an ordinary browser tab a few of these act before the page hears them.
- **Close a drawer or dialog** stays Esc.
- **Reset** puts one action back, **Reset all** every one.
- Only what differs from the defaults is saved, on the person's user (`users.shortcuts`, `GET`/`PUT /api/auth/shortcuts`, `src/app/shortcut-setting.ts`). It works at once, follows them to every device, and goes back with the error if the save fails.
