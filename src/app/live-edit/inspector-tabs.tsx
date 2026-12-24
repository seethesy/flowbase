import { useEffect, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Trash2 } from "lucide-react";
import { RoundCheck } from "../../components/ui/round-check";
import { Button } from "../../components/ui/button";
import { activeRoleKeys, followsAdmin, rolesInclude } from "../../../shared/access";
import { roleLabel } from "../../services/users";
import { useEditor, type Inspected, type Removal } from "./editor-context";
import { DeleteLayoutButton } from "./layout-deletion";
import type { CardFoldConfig } from "../../../shared/layout";

// The selected element's tabs in the floating inspector (frame;
// cards and boxes, tables, buttons, headings and filter
// bars). Each kind gives the tabs it has; a tab it doesn't have isn't shown,
// and the inspector keeps the tab the Admin last chose when the next element
// has it too. Edit chrome: its wording isn't wrapped in <T>.

export type { InspectorTabId } from "./element-kinds";
import { controlTabs, describeElement, elementName, type ElementKind, type ElementContext, type InspectorTabId } from "./element-kinds";
type InspectorProps = { name: string; kind?: ElementKind; context?: ElementContext; tabs: Partial<Record<InspectorTabId, ReactNode>> };
const drawnTabs = ({ kind = "block", context, tabs }: InspectorProps) =>
  describeElement(kind, context).tabs.filter((id) => tabs[id] !== undefined);
const order: { id: InspectorTabId; label: string }[] = [
  { id: "content", label: "Content" },
  { id: "layout", label: "Layout" },
  { id: "grid", label: "Grid" },
  { id: "style", label: "Style" },
  { id: "visibility", label: "Visibility" },
];

export function InspectorTabs(props: InspectorProps) {
  const { name: label, kind = "block", tabs } = props;
  const name = elementName(kind, label);
  const editor = useEditor();
  const drawn = drawnTabs(props);
  const shown = order.filter((tab) => drawn.includes(tab.id));
  const current = shown.find((tab) => tab.id === editor?.inspectorTab) ?? shown[0];
  if (!current) return null;
  return (
    <div className="layout-inspector-tabs" data-inspecting={name}>
      <div role="tablist" aria-label={`${name} Settings`} className="layout-inspector-tablist">
        {shown.map((tab) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            id={`inspector-tab-${tab.id}`}
            aria-selected={current.id === tab.id}
            aria-controls={`inspector-panel-${tab.id}`}
            onClick={() => editor?.setInspectorTab(tab.id)}
          >
            {tab.label}
          </button>
        ))}
      </div>
      <div role="tabpanel" id={`inspector-panel-${current.id}`} aria-labelledby={`inspector-tab-${current.id}`} className="layout-inspector-panel">
        {tabs[current.id]}
      </div>
    </div>
  );
}

// The tabs, drawn in the shell's inspector frame while their element is
// selected. Its look controls and `removal` (how it is deleted) are the edit
// mode's Quick Actions' too, whichever tab is open and with the panel hidden.
export function InspectorPortal({ spacingIn, removal, ...props }: InspectorProps & { spacingIn?: InspectorTabId; removal?: Removal }) {
  const { name, kind = "block", context } = props;
  const editor = useEditor();
  const host = editor?.inspectorHost;
  const setInspected = editor?.setInspected;
  const latest = useRef(removal);
  latest.current = removal;
  const offers = JSON.stringify({
    name: elementName(kind, name),
    controls: controlTabs(kind, context, drawnTabs(props), spacingIn),
    removal: removal && { name: removal.name, warning: removal.warning, disabled: removal.disabled },
  });
  useEffect(() => {
    if (!setInspected) return;
    const read = JSON.parse(offers) as Inspected;
    const entry: Inspected = { ...read, removal: read.removal && { ...read.removal, onDelete: () => latest.current?.onDelete() } };
    setInspected(entry);
    return () => setInspected((current) => (current === entry ? null : current));
  }, [offers, setInspected]);
  if (!host) return null;
  return createPortal(<InspectorTabs {...props} />, host);
}

// A checkbox line in a tab.
export function InspectorCheck({
  label,
  checked,
  onChange,
  disabled,
  hint,
}: {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: string;
  hint?: string;
}) {
  return (
    <>
      <label className="layout-inspector-check" title={disabled}>
        <RoundCheck checked={checked} disabled={Boolean(disabled)} onChange={(event) => onChange(event.target.checked)} />
        <span>{label}</span>
      </label>
      {hint && <p className="muted layout-inspector-hint">{hint}</p>}
    </>
  );
}

// The roles an element shows to (custom roles and Admin
// included); every role again means no limit.
export function VisibleToChecks({
  visibleTo,
  onChange,
}: {
  visibleTo: string[] | undefined;
  onChange: (visibleTo: string[] | undefined) => void;
}) {
  const all = activeRoleKeys();
  const current = visibleTo ? all.filter((role) => rolesInclude(visibleTo, role)) : all;
  const hiddenFrom = all.filter((role) => !current.includes(role));
  return (
    <fieldset className="layout-color layout-visible-roles">
      <legend>Visible to</legend>
      {all.map((role) => {
        const locked = followsAdmin(visibleTo, role);
        return (
          <label key={role} className="layout-visible-to" title={locked ? "Sees what Admin sees" : undefined}>
            <RoundCheck
              checked={current.includes(role)}
              disabled={locked}
              onChange={(event) => {
                const next = event.target.checked ? all.filter((r) => r === role || current.includes(r)) : current.filter((r) => r !== role);
                onChange(next.length === all.length ? undefined : next);
              }}
            />
            <span>{roleLabel(role)}</span>
          </label>
        );
      })}
      {hiddenFrom.length > 0 && <p className="layout-inspector-hint">{`Hidden from ${hiddenFrom.map(roleLabel).join(", ")}.`}</p>}
      <p className="muted layout-inspector-hint layout-not-security">
        Not a security setting: it only hides this from a role's screen. What a role may read and change is set in Roles and permissions.
      </p>
    </fieldset>
  );
}

// The Visibility tab: who sees it, then Hide and Delete.
export function VisibilityPanel({
  name,
  visibleTo,
  onVisibleTo,
  onHide,
  hideDisabled,
  onDelete,
  deleteWarning,
  deleteDisabled,
  note,
  extra,
}: {
  name: string;
  visibleTo?: string[];
  // Absent: this element shows to everyone who sees the page.
  onVisibleTo?: (visibleTo: string[] | undefined) => void;
  onHide?: () => void;
  hideDisabled?: string;
  onDelete?: () => void;
  // What stops working when it goes.
  deleteWarning?: string;
  deleteDisabled?: string;
  note?: string;
  // More settings above Hide and Delete ("Show only when…").
  extra?: ReactNode;
}) {
  return (
    <>
      {onVisibleTo ? <VisibleToChecks visibleTo={visibleTo} onChange={onVisibleTo} /> : <p className="muted">{note ?? `${name} shows to everyone who sees this page.`}</p>}
      {extra}
      <div className="layout-inspector-actions">
        {onHide && (
          <Button variant="outline" title={hideDisabled} disabled={Boolean(hideDisabled)} onClick={onHide}>
            Hide
          </Button>
        )}
        {onDelete &&
          (deleteDisabled ? (
            <button type="button" className="layout-delete layout-delete--words" title={deleteDisabled} disabled>
              <Trash2 size={14} /> Delete
            </button>
          ) : (
            <DeleteLayoutButton name={name} onDelete={onDelete} label="Delete" warning={deleteWarning} />
          ))}
      </div>
    </>
  );
}

// Whether people can collapse an organizer and how it starts, in its Layout
// tab. Not set, the page decides: its cards collapse, except on a single-row
// page (`pageFolds` false). "Starts" is Open or Collapsed for a person who
// never folded or unfolded the card. Every change gets a new stamp, so
// everyone's remembered fold for the card is reset once.
export const newFoldStamp = () => Date.now().toString(36);
export function FoldSettings({ fold, pageFolds = true, onChange }: {
  fold: CardFoldConfig | undefined;
  // Whether cards on this page collapse when nothing is set.
  pageFolds?: boolean;
  onChange: (fold: CardFoldConfig | undefined) => void;
}) {
  const allowed = fold ? fold.allowed : pageFolds;
  const start = fold?.start ?? "open";
  return (
    <div className="layout-fold-settings">
      <InspectorCheck label="Can Collapse" checked={allowed} onChange={(next) => onChange({ allowed: next, start, stamp: newFoldStamp() })} />
      {allowed && (
        <fieldset className="layout-style-choice">
          <legend>Starts</legend>
          {(["open", "collapsed"] as const).map((choice) => (
            <button
              key={choice}
              type="button"
              aria-pressed={Boolean(fold) && start === choice}
              onClick={() => (!fold || start !== choice) && onChange({ allowed: true, start: choice, stamp: newFoldStamp() })}
            >
              {choice === "open" ? "Open" : "Collapsed"}
            </button>
          ))}
        </fieldset>
      )}
      <p className="layout-inspector-hint">
        {!fold
          ? pageFolds ? "Not set: the page decides how it starts." : "Not set: cards on this page don't collapse."
          : fold.allowed ? "Everyone sees a fold arrow; each person's own choice is remembered on their device."
          : "It has no fold arrow and always shows open."}
      </p>
      {fold && (
        <button type="button" className="layout-inspector-action" onClick={() => onChange(undefined)}>
          Use the Page's Setting
        </button>
      )}
    </div>
  );
}
