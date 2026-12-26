import { createContext, lazy, useContext, useState, type ReactNode } from "react";
import { Trash2 } from "lucide-react";
import { ConfirmationDialog } from "../../components/shared/dialog";
import { usePermissions } from "../permissions";
import { useAuth } from "../auth";
import { Selectable } from "./selectable";
import { shownTo, useViewerRole } from "./viewer-role";
import { usePageLayoutContext, usePageLayout } from "./layout-state";
import { layoutItemGone } from "../../../shared/layout";
import type { PageLayout } from "./layout-context";
import { styleClass, styleVars } from "./layout-style-view";

export const LayoutBlockContext = createContext<string | null>(null);
// Who deleted it shows in the Deleted panel: their name.
export function useDeletion() {
  const { actor } = usePermissions();
  const who = useAuth()?.user.name;
  return (name: string) => ({ at: new Date().toISOString(), by: (who || actor?.userId || "Admin").slice(0, 200), name: name.slice(0, 200) || "Item" });
}
// `label`: a button that reads as words (the inspector's "Delete heading").
// `warning`: what stops working when it goes (a built-in card's button).
export function DeleteLayoutButton({ name, onDelete, permanent = false, label, warning }: { name: string; onDelete: () => void; permanent?: boolean; label?: string; warning?: string }) {
  const [open, setOpen] = useState(false);
  return <>
    <button type="button" className={permanent ? "layout-delete layout-delete--permanent" : label ? "layout-delete layout-delete--words" : "layout-delete"} aria-label={label ?? `${permanent ? "Delete Forever" : "Delete"} ${name}`} onClick={() => setOpen(true)}>
      {permanent ? "Delete Forever" : label ? <><Trash2 size={14} /> {label}</> : <Trash2 size={14} />}
    </button>
    <DeleteLayoutDialog open={open} name={name} permanent={permanent} warning={warning} onClose={() => setOpen(false)} onDelete={onDelete} />
  </>;
}
export function DeleteLayoutDialog({ open, name, onDelete, onClose, permanent = false, warning }: { open: boolean; name: string; onDelete: () => void; onClose: () => void; permanent?: boolean; warning?: string }) {
  return (
    <ConfirmationDialog confirmLabel="Confirm" cancelLabel="Cancel" description="Changes apply when you save the layout." open={open} onClose={onClose} title={`${permanent ? "Delete Forever" : "Delete"} ${name}?`}
      onConfirm={() => { onDelete(); onClose(); }}>
      {permanent ? "This can't be undone. Built-in items return only through Reset This Page to the Original." : `${warning ? `${warning} ` : ""}Delete ${name} from this layout? You can restore it from the Deleted panel.`}
    </ConfirmationDialog>
  );
}
const ElementChrome = lazy(() => import("./element-chrome").then((module) => ({ default: module.HeaderChrome })));
// A heading's name in the breadcrumb: "Proposals Header" reads "Proposals Title".
export const headingLabel = (name: string) => name.replace(/ Header$/, " Title");
// A card heading or the page heading: deleted to Deleted
// items, restyled, or shown only to some roles. In live edit it is
// selected like a block: its mini toolbar has Edit words, Style and
// Delete heading, and the inspector its Content, Style and Visibility tabs.
// `layout` is the page's when the heading sits outside its PageGrid (a
// PageHeader); else the surrounding grid's.
export function LayoutHeader({ headerKey, name, children, layout: given }: { headerKey: string; name: string; children: ReactNode; layout?: PageLayout | null }) {
  const context = usePageLayoutContext();
  const layout = given === undefined ? context : given;
  const role = useViewerRole();
  const state = layout?.doc?.headers?.[headerKey];
  if (state && layoutItemGone(state)) return null;
  const look = state?.style;
  // A heading's S/M/L and Advanced look.
  const styled = look ? { className: styleClass(look, "heading"), style: styleVars(look, "heading") } : null;
  if (!layout?.editing) {
    if (!shownTo(state?.visibleTo, role)) return null;
    return styled ? <div {...styled} className={`layout-header-styled ${styled.className}`}>{children}</div> : <>{children}</>;
  }
  const key = `heading:${layout.pageKey}:${headerKey}`;
  return (
    <Selectable
      as="div"
      kind="heading"
      selectionKey={key}
      label={headingLabel(name)}
      className={`layout-header ${styled?.className ?? ""}${state?.visibleTo ? " is-hidden-from" : ""}`}
      style={styled?.style}
      chrome={<ElementChrome layout={layout} headerKey={headerKey} name={name} selectionKey={key} />}
    >
      {children}
    </Selectable>
  );
}
// The page's subtitle: static text, selected like a heading; it
// can be deleted.
export function PageSubtitle({ pageKey, children }: { pageKey: string; children: ReactNode }) {
  const layout = usePageLayout(pageKey, [], null);
  if (layout.doc?.headers?.["page-subtitle"] && layoutItemGone(layout.doc.headers["page-subtitle"])) return null;
  // Its S/M/L and Advanced look, as a subheading.
  const look = layout.doc?.headers?.["page-subtitle"]?.style;
  if (!layout.editing) return <p className={styleClass(look, "subheading") || undefined} style={styleVars(look, "subheading")}>{children}</p>;
  const key = `text:${pageKey}:page-subtitle`;
  return (
    <Selectable as="div" kind="text" selectionKey={key} label="Page Subtitle" className={`layout-subtitle ${styleClass(look, "subheading")}`} style={styleVars(look, "subheading")}
      chrome={<ElementChrome layout={layout} headerKey="page-subtitle" name="Page Subtitle" selectionKey={key} text />}>
      <p>{children}</p>
    </Selectable>
  );
}
export const useLayoutBlockId = () => useContext(LayoutBlockContext);
