import { nameThePage } from "./crm-name";

// The public home page: what the app is, for someone who isn't signed in at the
// site's root address. Its words are in index.html, so they can be read without
// running the app (Google's check of the sign-in's branding reads them there);
// this only puts them on the page and takes them off. The sign-in page has its own address, so Back
// and a refresh keep it; any other address asks a signed-out person to sign in.
export const HOME_HASH = "#/";
export const SIGN_IN_HASH = "#/sign-in";

export const atHome = () => ["", HOME_HASH].includes(window.location.hash);
export const atSignIn = () => window.location.hash === SIGN_IN_HASH;

// Whether this browser holds a sign-in (Supabase's saved session), read without
// the sign-in library: its settings may be what failed to load.
export const signedInBefore = () => {
  try {
    return Object.keys(localStorage).some((key) => /^sb-.+-auth-token$/.test(key));
  } catch {
    return false;
  }
};

const listeners = new Set<() => void>();
export function onAddressChange(listener: () => void): () => void {
  listeners.add(listener);
  window.addEventListener("hashchange", listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("hashchange", listener);
  };
}

// Replaces the address without telling the app's router, which may still be
// showing the page being left (an unsaved-changes question, a page crossfade).
export function goToSignIn() {
  window.history.replaceState(window.history.state, "", SIGN_IN_HASH);
  for (const listener of listeners) listener();
}

// Takes the page out of the document rather than hiding it: its `main` and
// heading would otherwise stand beside the app's own.
let taken: HTMLElement | null = null;
export function showHomePage(shown: boolean) {
  const page = document.getElementById("home");
  if (page && !shown) {
    taken = page;
    page.remove();
  } else if (!page && shown && taken) document.body.prepend(taken);
  nameThePage();
}
