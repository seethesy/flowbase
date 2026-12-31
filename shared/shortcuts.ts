import { z } from "zod";

// The app's keyboard shortcuts, one list for everything that uses or shows
// them: the key handler (src/app/shortcuts.ts), Show shortcuts, Help, the
// tooltips and Settings › Keyboard shortcuts. Each person may change their own
// (users.shortcuts); what may be chosen is in shared/shortcut-rules.ts.
//
// Keys are written the same for every device: "mod" is Ctrl on Windows and ⌘
// on a Mac, "shift+n" is Shift with a letter, and "g d" is one key, then the
// other. A character typed with Shift is that character ("?").

export const shortcutGroups = ["general", "create", "go-to"] as const;
export type ShortcutGroup = (typeof shortcutGroups)[number];
export const shortcutGroupNames: Record<ShortcutGroup, string> = { general: "General", create: "Create", "go-to": "Go to" };

export const shortcutIds = [
  "search", "quick-actions", "save", "sidebar", "edit-record", "cancel-editing", "show-shortcuts", "close",
  "new-task", "new-lead",
  "go-dashboard", "go-leads", "go-events", "go-calendar", "go-tasks",
] as const;
export type ShortcutId = (typeof shortcutIds)[number];

export type Shortcut = {
  group: ShortcutGroup;
  name: string;
  // The default keys.
  keys: string;
  // Can't be changed: Esc closes and cancels, one thing at a press.
  fixed?: true;
  // The page a Go to shortcut opens.
  to?: string;
};

export const shortcuts: Record<ShortcutId, Shortcut> = {
  search: { group: "general", name: "Search", keys: "mod+k" },
  "quick-actions": { group: "general", name: "Open or Close Quick Actions", keys: "mod+j" },
  save: { group: "general", name: "Save", keys: "mod+s" },
  sidebar: { group: "general", name: "Collapse or Expand Sidebar", keys: "mod+b" },
  "edit-record": { group: "general", name: "Edit This Record", keys: "e" },
  "cancel-editing": { group: "general", name: "Cancel Editing", keys: "esc", fixed: true },
  "show-shortcuts": { group: "general", name: "Show Shortcuts", keys: "?" },
  close: { group: "general", name: "Close a Drawer or Dialog", keys: "esc", fixed: true },
  "new-task": { group: "create", name: "New Task", keys: "n" },
  "new-lead": { group: "create", name: "New Lead", keys: "shift+n" },
  "go-dashboard": { group: "go-to", name: "Go to Dashboard", keys: "g d", to: "/" },
  "go-leads": { group: "go-to", name: "Go to Leads", keys: "g l", to: "/leads" },
  // The calendar and the events table are one page.
  "go-events": { group: "go-to", name: "Go to Events", keys: "g e", to: "/events/overview" },
  "go-calendar": { group: "go-to", name: "Go to Calendar", keys: "g c", to: "/events/overview" },
  "go-tasks": { group: "go-to", name: "Go to Tasks", keys: "g t", to: "/tasks" },
};

// What a person changed: an action's own keys, or null for no shortcut. An
// action left out has its default.
export type ShortcutChanges = Partial<Record<ShortcutId, string | null>>;
export type ShortcutKeys = Record<ShortcutId, string | null>;

// Every action's keys in force.
export const shortcutKeys = (changes: ShortcutChanges): ShortcutKeys =>
  Object.fromEntries(shortcutIds.map((id) => {
    const own = shortcuts[id].fixed ? undefined : changes[id];
    return [id, own === undefined ? shortcuts[id].keys : own];
  })) as ShortcutKeys;

// GET and PUT /api/auth/shortcuts.
export const shortcutsSchema = z.object({ shortcuts: z.partialRecord(z.enum(shortcutIds), z.string().nullable()) });
export type ShortcutsSetting = z.infer<typeof shortcutsSchema>;

export const shortcutDevices = ["windows", "mac"] as const;
export type ShortcutDevice = (typeof shortcutDevices)[number];

// Keys as a device names them, one entry per press: ["Ctrl+K"], ["G", "D"].
export const pressNames = (keys: string, device: ShortcutDevice): string[] =>
  keys.split(" ").map((press) => {
    if (press === "esc") return "Esc";
    const mod = press.startsWith("mod+");
    const rest = mod ? press.slice(4) : press;
    const shift = rest.startsWith("shift+");
    const key = (shift ? rest.slice(6) : rest).toUpperCase();
    return `${mod && device === "windows" ? "Ctrl+" : ""}${shift ? "Shift+" : ""}${mod && device === "mac" ? "⌘" : ""}${key}`;
  });
export const keysText = (keys: string, device: ShortcutDevice): string => pressNames(keys, device).join(" then ");
