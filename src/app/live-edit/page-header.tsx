import { Children, cloneElement, Fragment, isValidElement, lazy, type ReactNode, type ComponentProps } from "react";
import { Allowed, usePermissions } from "../permissions";
import { canCountItem, canMoveItem } from "../../../shared/policy";
import { RecordEditActions, recordEditActions, UnsavedLeaveGuard } from "../../components/shared/record-edit";
import { RecordHeaderActions, recordHeaderActions } from "../../components/shared/record-header";
import { shownText, T, useLiveEdit } from "../copy";
import { usePageTitle } from "./page-title";
import { usePageLayout, usePageLayoutContext, type PageLayout } from "./layout-state";
import { useSoleCard } from "./sole-card";
import { Selectable } from "./selectable";
import { arrangedRow, rowItemOf } from "./layout-row";
import { FoldAllSlot, FOLD_ALL_RANK, NoFoldAll } from "../../components/shared/card-fold";
import { pageFoldAllShown } from "../../../shared/layout";
import { TrackingNotice } from "../../components/TrackingNotice";
import "./page-title.css";

export type PageHeaderProps = {
  title: ReactNode;
  // Before the title: the picture of the person the page is about.
  lead?: ReactNode;
  // Record warnings stay beside the record name; they aren't editable wording.
  titleAside?: ReactNode;
  subtitle?: ReactNode;
  eyebrow?: ReactNode;
  // After the eyebrow's page name ("Event · Editing"), and a line
  // under the title (the event's date, time, venue, guests and salesperson).
  eyebrowAside?: ReactNode;
  // The record's own kind in place of the page name ("Internal event").
  recordName?: ReactNode;
  belowTitle?: ReactNode;
  children?: ReactNode;
  pageKey?: string;
  // The type's own label stands beside the title (a recipe's Recipe / Menu Item
  // menu), so the page name starts hidden, as one that repeats the title does.
  labelled?: boolean;
  // False: the page offers no Collapse / Expand control unless an Admin
  // turns it on in live editing (its cards keep their own fold arrows).
  foldAll?: boolean;
};
const HeaderInspector = lazy(() => import("./page-header-inspector"));
export const headerText = (node: ReactNode): string =>
  typeof node === "string" || typeof node === "number" ? String(node)
  : Array.isArray(node) ? node.map(headerText).join("")
  : isValidElement<{ children?: ReactNode }>(node) ? headerText(node.props.children) : "";
// Open structural wrappers, retaining permission guards around each action.
function flatten(children: ReactNode, permissions: ReturnType<typeof usePermissions>): ReactNode[] {
  return Children.toArray(children).flatMap((child) => {
    if (!isValidElement<{ children?: ReactNode }>(child)) return [child];
    if (child.type === RecordEditActions) return flatten(recordEditActions(child.props as ComponentProps<typeof RecordEditActions>), permissions);
    // The record header rule (main action, Edit, Documents, More), one item each.
    if (child.type === RecordHeaderActions) return flatten(recordHeaderActions(child.props as ComponentProps<typeof RecordHeaderActions>), permissions);
    if (child.type === Allowed) {
      const props = child.props as ComponentProps<typeof Allowed>;
      const actor = permissions.actor;
      if (!actor || !permissions.can(props.action) || (props.item && ((props.action === "inventory.count" && !canCountItem(actor, props.item)) || (props.action === "inventory.move" && !canMoveItem(actor, props.item))))) return [];
      return flatten(props.children, permissions).map((node, index) => cloneElement(child, { key: `${child.key}-${index}` }, node));
    }
    if (child.type === Fragment || child.type === "div") return flatten(child.props.children, permissions);
    return [child];
  });
}
export function PageHeader(props: PageHeaderProps) {
  const context = usePageLayoutContext();
  // A page drawn for one of its cards only shows no heading.
  if (useSoleCard()) return null;
  return props.pageKey ? <KeyedHeader {...props} pageKey={props.pageKey} /> : <HeaderView {...props} layout={context} />;
}
function KeyedHeader(props: PageHeaderProps & { pageKey: string }) {
  const layout = usePageLayout(props.pageKey, [], null);
  return <HeaderView {...props} layout={layout} />;
}
function HeaderView({ title, lead, titleAside, subtitle, eyebrow, eyebrowAside, recordName, belowTitle, children, labelled = false, foldAll = true, layout }: PageHeaderProps & { layout: PageLayout | null }) {
  const permissions = usePermissions();
  const state = layout?.doc?.pageHeader;
  const recordNames: Record<string, string> = {
    "events.detail": "Event", "leads.detail": "Lead", "events.operations": "Event Operations", "staff.detail": "Staff Member", "tasks.detail": "Task", "sales.invoice": "Invoice",
    "proposals.detail": "Proposal", "proposals.editor": "Proposal", "proposals.option-editor": "Option", "events.beo": "BEO Editor", "beo.detail": "BEO", "clients.detail": "Client",
    "venues.detail": "Venue", "vendors.detail": "Vendor", "recipes.detail": "Recipe", "recipes.menu-item": "Menu Item", "sops.detail": "SOP",
    "inventory.order-detail": "Order List", "notes.doc": "Note", "inventory.detail": "Inventory Item",
    "marketing.influencer": "Influencer",
  };
  const nameDefault = (layout && recordNames[layout.pageKey]) ?? headerText(title);
  const pageName = recordName ?? (layout ? <T id={`page-header.${layout.pageKey}.name`}>{nameDefault}</T> : eyebrow ?? title);
  // The page name starts hidden when it only repeats the title, or a label
  // beside the title says it; the Admin can show it. Tables on the page read the title to do the same.
  const live = useLiveEdit();
  const titleText = shownText(live, title).trim();
  const repeated = shownText(live, pageName).trim().toLocaleLowerCase() === titleText.toLocaleLowerCase();
  const nameShown = state?.pageNameShown ?? !(repeated || labelled);
  // On a phone the top bar names the page and stays in view, so the title is
  // not drawn a second time; it stays when it holds more than the name (a
  // picture, a page name the Admin turned on, or what page-title.css finds
  // beside it, such as a status). A screen reader always has it.
  const inTopBar = usePageTitle(titleText) && !lead && !state?.pageNameShown;
  const all = flatten(children, permissions);
  const isGuard = (child: ReactNode): boolean => isValidElement<{ children?: ReactNode }>(child)
    && (child.type === UnsavedLeaveGuard || (child.type === Allowed && isGuard(child.props.children)));
  // The Admin's "Show collapse all" switch, else the page's default.
  const foldAllShown = pageFoldAllShown(layout?.pageKey, state?.foldAll, foldAll);
  const guards = [...all.filter(isGuard), ...(foldAllShown ? [] : [<NoFoldAll key="no-fold-all" />])];
  const entries = all.filter((child) => !guards.includes(child)).map((child, index) => ({ child, ...(rowItemOf(child) ?? { id: `action-${index}`, name: headerText(child) || `Action ${index + 1}` }) }));
  const order = arrangedRow(state?.order ?? layout?.doc?.rows?.["page-actions"]?.order, entries.map((entry) => entry.id));
  const placed = order.map((id) => entries.find((entry) => entry.id === id)!);
  const actions = (side: "left" | "right") => placed.filter((entry) => (state?.buttons?.[entry.id]?.side ?? "right") === side).map((entry) =>
    <span key={entry.id} className="page-header-action" data-header-action={entry.id} data-variant={state?.buttons?.[entry.id]?.variant}>{entry.child}</span>);
  const body = state?.hidden ? <span className="page-header-placeholder">Header hidden · {entries.length} {entries.length === 1 ? "button hidden" : "buttons hidden"} with it</span> : <>
    {lead && <div className="page-header-lead">{lead}</div>}
    <div className="page-header-title">{(nameShown || eyebrowAside) && <span className="eyebrow">{nameShown && pageName}{eyebrowAside}</span>}<div className="record-title-line"><h1>{title}</h1>{titleAside}</div>
      {belowTitle}
      {state?.subheadingShown && <p className="page-header-subheading">{subtitle ?? (layout && <T id={`page-header.${layout.pageKey}.subheading`}>{""}</T>)}</p>}
    </div>
    <div className="page-header-left">{actions("left")}</div>
    <div className="page-header-right">{foldAllShown && <FoldAllSlot rank={FOLD_ALL_RANK.pageHeading} />}{actions("right")}</div>
  </>;
  if (state?.hidden && !layout?.editing) return <>{guards}</>;
  const className = `page-heading fixed-page-header${state?.hidden ? " is-hidden" : ""}${inTopBar ? " is-in-top-bar" : ""}`;
  // On a phone the time tracking notice sits below the page title.
  if (!layout?.editing) return <>{guards}<div className={className} data-page-header={layout?.pageKey}>{body}</div><TrackingNotice placement="header" /></>;
  return <Selectable as="div" kind="header" label="Header" selectionKey={`header:${layout.pageKey}`} className={className}
    data={{ "data-page-header": layout.pageKey }}
    chrome={<HeaderInspector layout={layout} title={title} pageName={pageName} nameShown={nameShown} foldAllShown={foldAllShown} subtitle={subtitle} entries={placed} />}>
    {guards}{body}
  </Selectable>;
}
