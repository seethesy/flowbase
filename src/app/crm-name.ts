import { useSyncExternalStore } from "react";
import { crmNameSchema, STATIC_CRM_NAME } from "../../shared/crm-name";

// What the CRM calls itself in this tab. It comes with the public sign-in config
// at each page load (src/services/auth.ts), so the sign-in page has it too, and
// from an Admin's own save. Until then, or when it can't be read, the name this
// device last knew shows, else the name in the static page.
const STORAGE_KEY = "flowbase.crm-name";

function remembered(): string | null {
  try {
    return crmNameSchema.safeParse(window.localStorage.getItem(STORAGE_KEY)).data ?? null;
  } catch {
    // No storage: private mode, or a test without a browser.
    return null;
  }
}

let current = remembered() ?? STATIC_CRM_NAME;
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

// The tab's title and the loading screen's name, which the static page fills in
// with its own until the app has loaded. The public home page is static, so the
// tab keeps the static name while it is on the page (home-page.ts).
export function nameThePage() {
  if (typeof document === "undefined") return;
  document.title = document.getElementById("home") ? STATIC_CRM_NAME : current;
  const loading = document.querySelector("#splash span");
  if (loading) loading.textContent = current;
}

// The name this device last knew, before the config answers.
if (current !== STATIC_CRM_NAME) nameThePage();

export function setCrmName(next: string | undefined) {
  const parsed = crmNameSchema.safeParse(next);
  if (!parsed.success) return;
  current = parsed.data;
  try {
    window.localStorage.setItem(STORAGE_KEY, current);
  } catch {
    // Not remembered: the next load starts from the static name.
  }
  nameThePage();
  for (const listener of listeners) listener();
}

// For text made outside a component. A component uses useCrmName, or the
// {crmName} placeholder in its wording.
export const currentCrmName = () => current;
export const useCrmName = () => useSyncExternalStore(subscribe, currentCrmName, currentCrmName);
