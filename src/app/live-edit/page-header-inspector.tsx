import { isValidElement, useContext, type ReactNode } from "react";
import { T, useCopy, useLiveEdit } from "../copy";
import { placeholderNames } from "../../../shared/copy";
import type { PageLayout } from "./layout-context";
import { headerText } from "./page-header";
import { InspectorCheck, InspectorPortal } from "./inspector-tabs";
import { Choice } from "./inspector-controls";
import { FoldAllContext } from "../../components/shared/card-fold";

function Words({ label, node }: { label: string; node: ReactNode }) {
  const live = useLiveEdit();
  const text = isValidElement<{ id: string; children: string }>(node) && node.type === T ? node : null;
  const id = text?.props.id ?? "page-header.record-value";
  const fallback = text?.props.children ?? headerText(node);
  const value = useCopy(id, fallback);
  return <label className="form-field">{label}<input value={value} disabled={!text} onChange={(event) => live.stage(id, event.target.value, fallback, placeholderNames(fallback))} />
    {!text && <span className="muted">Edit this value in the record.</span>}</label>;
}
export default function HeaderInspector({ layout, title, pageName, nameShown, foldAllShown, subtitle, entries }: {
  layout: PageLayout; title: ReactNode; pageName: ReactNode; nameShown: boolean; foldAllShown: boolean; subtitle?: ReactNode; entries: { id: string; name: string }[];
}) {
  const state = layout.doc?.pageHeader;
  // The page's Collapse / Expand shows only while a card on it can collapse.
  const noCardFolds = !useContext(FoldAllContext)?.cards.size;
  const change = (values: Partial<NonNullable<typeof state>>) => layout.update((doc) => ({ ...doc, pageHeader: { ...doc.pageHeader, ...values } }));
  return <InspectorPortal kind="header" name="Header" tabs={{
    // A page name that repeats the title starts hidden.
    content: <><Words label="Page Name" node={pageName} />
      <InspectorCheck label="Show Page Name" checked={nameShown} onChange={(pageNameShown) => change({ pageNameShown })} />
      <Words label="Title" node={title} />
      <Words label="Subheading" node={subtitle ?? <T id={`page-header.${layout.pageKey}.subheading`}>{""}</T>} />
      <InspectorCheck label="Show Subheading" checked={Boolean(state?.subheadingShown)} onChange={(subheadingShown) => change({ subheadingShown })} />
      <InspectorCheck label="Show Collapse All" checked={foldAllShown} onChange={(foldAll) => change({ foldAll })}
        hint={noCardFolds ? "No card on this page can collapse, so the button is hidden." : undefined} /></>,
    layout: <>{entries.map((entry, index) => {
      const settings = state?.buttons?.[entry.id];
      const update = (value: NonNullable<NonNullable<typeof state>["buttons"]>[string]) => change({ buttons: { ...state?.buttons, [entry.id]: { ...settings, ...value } } });
      const move = (by: number) => { const order = entries.map((item) => item.id); [order[index], order[index + by]] = [order[index + by], order[index]]; change({ order }); };
      return <fieldset key={entry.id}><legend>{entry.name}</legend>
        <div className="page-header-order">
          <button type="button" disabled={index === 0} onClick={() => move(-1)}>Move Earlier</button>
          <button type="button" disabled={index === entries.length - 1} onClick={() => move(1)}>Move Later</button>
        </div>
        <Choice label="Position" options={["left", "right"]} names={{ left: "Left", right: "Right" }} value={settings?.side ?? "right"} onChange={(side) => update({ side })} />
        <Choice label="Appearance" options={["primary", "outline", "ghost"]} names={{ primary: "Primary", outline: "Outline", ghost: "Ghost" }} value={settings?.variant} onChange={(variant) => update({ variant })} />
      </fieldset>;
    })}</>,
    visibility: <InspectorCheck label="Show Header" checked={!state?.hidden} onChange={(shown) => change({ hidden: !shown })} />,
  }} />;
}
