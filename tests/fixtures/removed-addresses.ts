// The 33 old addresses that only forwarded to a newer page, removed
// from src/app/router.tsx. A `:id` address is listed with a sample id.
export const removedAddresses = [
  // Sales and clients
  "/clients", "/crm", "/crm/cus-1", "/customers", "/customers/cus-1", "/contracts", "/sales", "/sales/reports", "/venues",
  // Reports
  "/reports", "/reports/overview", "/reports/operations",
  // Inventory and kitchen
  "/inventory/orders", "/purchasing", "/inventory/low-stock", "/kitchen/orders", "/inventory/ingredients",
  "/inventory/master", "/inventory/supplies", "/inventory/counts", "/inventory/sections",
  // Events
  "/events", "/calendar", "/day-of",
  // Settings and imports
  "/settings/imports", "/imports", "/imports/master_inventory", "/settings/fields", "/settings/inventory-categories",
  "/settings/locations", "/settings/users", "/settings/permissions", "/settings/archived",
] as const;

// The ones below /inventory read as an inventory item's id (/inventory/:id), so
// they show that page's "Item not found." instead of the not-found page.
export const removedItemAddresses = removedAddresses.filter((path) => /^\/inventory\/[^/]+$/.test(path));

// The removed `:id` addresses: /crm/:id, /customers/:id and /imports/:id.
const removedWithId = ["/crm/", "/customers/", "/imports/"];
// Whether an in-app path (with any ?query or #fragment) is a removed address.
export function isRemovedAddress(path: string) {
  const bare = path.replace(/[?#].*$/, "").replace(/\/+$/, "") || "/";
  if (removedWithId.some((base) => bare.startsWith(base) && !bare.slice(base.length).includes("/"))) return true;
  return (removedAddresses as readonly string[]).includes(bare);
}
