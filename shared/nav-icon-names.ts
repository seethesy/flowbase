// The icons a sidebar heading or tab can show, by name. The browser
// maps each name to its lucide-react icon in src/app/nav-icons.ts (the picker
// and the sidebar read that one map); the saved navigation document stores the
// name, checked against this list.
export const navIconNames = [
  "dashboard", "inbox", "calendar", "calendar-check", "contact", "users", "package", "boxes", "chef-hat", "utensils",
  "wine", "image", "camera", "file-text", "folder", "book", "notebook", "chart", "trending-up", "receipt",
  "dollar", "credit-card", "wallet", "truck", "store", "shopping-cart", "tag", "clipboard", "list-todo", "clock",
  "briefcase", "handshake", "building", "map-pin", "mail", "phone", "megaphone", "star", "heart", "gift",
  "party", "sparkles", "wrench", "settings", "help", "message-circle", "hand-coins",
] as const;
export type NavIconName = (typeof navIconNames)[number];
export const isNavIconName = (value: unknown): value is NavIconName =>
  typeof value === "string" && (navIconNames as readonly string[]).includes(value);
