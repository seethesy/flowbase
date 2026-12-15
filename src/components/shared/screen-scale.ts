// The live-edit zoom: while an Admin edits, the page's content is
// laid out at the width staff see and drawn scaled (`.page-zoom`). Pointer
// math that turns screen pixels into layout pixels divides by this. The editor
// shell keeps it current; outside the zoomed page it is always 1.
let pageZoom = 1;

export function setPageZoom(zoom: number) {
  pageZoom = Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
}

// Screen pixels per layout pixel for an element: the page zoom inside the
// zoomed page, 1 elsewhere (drawers, dialogs, the editor's own panels).
export function screenScale(element: Element | null | undefined) {
  if (pageZoom === 1 || !element?.closest?.(".page-zoom") || !document.body.classList.contains("workspace-editing")) return 1;
  return pageZoom;
}
