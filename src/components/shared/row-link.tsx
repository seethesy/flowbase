import type { MouseEvent, MutableRefObject } from "react";
import { useNavigate, type NavigateFunction } from "react-router-dom";
import { rowOpenProps } from "./row-open";
import { T } from "../../app/copy";
import { InfoTip } from "./table-scroll";

// Rows that open their record's page. A plain click on the row
// opens the page here; Ctrl-click, Cmd-click or a middle-click opens it in a
// new tab, as a link would, and the list stays put. The row's first plain
// cell is a real link to the page, so the browser's own link menu works too.

// The app runs on a hash router: a page's address is "#<path>".
export const rowTabHref = (path: string) => `#${path}`;
export function openInNewTab(path: string) {
  window.open(rowTabHref(path), "_blank", "noopener");
}

// Puts the router's navigate into a ref, so a table outside a router (a unit
// test) still renders when it has no row links.
export function RowNavigator({ target }: { target: MutableRefObject<NavigateFunction | null> }) {
  target.current = useNavigate();
  return null;
}

const fromLink = (event: MouseEvent<HTMLElement>) =>
  event.target instanceof Element && event.target.closest("a[href]") !== null && event.currentTarget.contains(event.target.closest("a[href]"));

// Props for a <tr> that opens `path`.
export function rowLinkProps(path: string, navigate: () => void) {
  const open = rowOpenProps(navigate);
  return {
    ...open,
    // Ctrl/Cmd-click anywhere on the row, even on a cell that edits in place,
    // opens a new tab. A link handles its own.
    onClickCapture: (event: MouseEvent<HTMLElement>) => {
      if (!(event.ctrlKey || event.metaKey) || event.button !== 0 || fromLink(event)) return;
      event.preventDefault();
      event.stopPropagation();
      openInNewTab(path);
    },
    // A middle-click: no autoscroll, then a new tab.
    onMouseDown: (event: MouseEvent<HTMLElement>) => {
      if (event.button === 1 && !fromLink(event)) event.preventDefault();
    },
    onAuxClick: (event: MouseEvent<HTMLElement>) => {
      if (event.button !== 1 || fromLink(event)) return;
      event.preventDefault();
      openInNewTab(path);
    },
  };
}

// The hint of a list whose rows open their page: an info tip by
// the table's title, or a table's `tip`.
export const rowLinkTip = <T id="shared.row-link.hint">Click opens the page · Ctrl or middle-click opens it in a new tab</T>;
export function RowLinkHint() {
  return <InfoTip className="row-link-hint">{rowLinkTip}</InfoTip>;
}
