// Opens every folded card or group an element is in, as its arrow does, for a
// link that points to something inside. True when one was folded: the page is
// drawn again before the element has a place on it.
export function unfoldAround(element: HTMLElement): boolean {
  let folded = false;
  for (let body = element.closest<HTMLElement>("[hidden][id]"); body; body = body.parentElement?.closest<HTMLElement>("[hidden][id]") ?? null) {
    document.querySelector<HTMLElement>(`[aria-expanded="false"][aria-controls="${body.id}"]`)?.click();
    folded = true;
  }
  return folded;
}
