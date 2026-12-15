import { useState } from "react";
import { Button } from "../../components/ui/button";
import { RoundCheck } from "../../components/ui/round-check";
import { confirmDialog } from "../../components/shared/dialog";
import { buttonShapeOptions, buttonVariantOptions, cardPresetOptions, layoutItemGone, textSizeOptions, type LayoutDoc } from "../../../shared/layout";
import { cardPresetNames } from "../../../shared/card-presets";
import {
  BASE_TEXT_PX,
  cleanDefaults,
  cornerOptions,
  DEFAULT_TEXT_SIZES,
  defaultTextKinds,
  defaultTextNames,
  ownsLook,
  resolveDefaults,
  spacingStepNames,
  spacingSteps,
  withoutOwnLook,
  type DefaultText,
  type DefaultTextKind,
  type PageDefaults,
} from "../../../shared/page-defaults";
import { useEditor, type GridHandle } from "./editor-context";
import { useAppDefaults } from "./app-defaults";
import { AdvancedText, Choice, ColorField } from "./inspector-controls";

// "Page defaults ⌄" in the top bar's center opens one panel that
// sets every default of the page being edited at once: its organizers' look,
// colors, spacing and corners, text sizes, field labels, tables and buttons,
// and (folded) each kind of text's Advanced look. The canvas updates live as
// values change; Cancel and Save changes cover it like any edit. Organizers
// with a look of their own keep it; the foot counts them and can reset them.
// The page's set starts from the app defaults: Reset to app defaults drops
// the page's own set, and Use on all pages… makes this page's set the app
// defaults. The Page title's size is set for all pages only. Edit chrome: its
// wording isn't wrapped in <T>.

const sizeLetters = { small: "S", normal: "M", large: "L" } as const;
const cornerKeys = cornerOptions.map(String) as `${(typeof cornerOptions)[number]}`[];
type Corner = (typeof cornerKeys)[number];

export default function PageDefaultsPanel({ grid }: { grid: GridHandle }) {
  const editor = useEditor();
  const app = useAppDefaults();
  const doc = grid.doc as unknown as LayoutDoc;
  const own = doc.defaults;
  const shown = resolveDefaults(own, app.defaults);
  const [advanced, setAdvanced] = useState(false);
  const [titleForAll, setTitleForAll] = useState(false);
  const commit = (next: LayoutDoc) => grid.commit(next);
  const set = (patch: Partial<PageDefaults>) => {
    const defaults = cleanDefaults({ ...own, ...patch });
    const next: LayoutDoc = { ...doc };
    if (defaults) next.defaults = defaults;
    else delete next.defaults;
    commit(next);
  };
  const setText = (kind: DefaultTextKind, look: DefaultText | undefined) => set({ texts: { ...own?.texts, [kind]: look } });
  const textOf = (kind: DefaultTextKind) => shown.texts?.[kind] ?? {};
  const pxOf = (kind: DefaultTextKind) => textOf(kind).px ?? BASE_TEXT_PX[kind];
  // The page title's size is the app's (every header the same).
  const setAppTitle = (px: number | undefined) =>
    app.stage({ ...app.defaults, texts: { ...app.defaults?.texts, pageTitle: { ...app.defaults?.texts?.pageTitle, px } } });
  const organizers = doc.blocks.filter((block) => !layoutItemGone(block) && block.kind !== "text");
  const ownLook = organizers.filter((block) => ownsLook(block.style));
  const sizeOf = (kind: DefaultTextKind) => (Object.entries(DEFAULT_TEXT_SIZES[kind]) as [keyof typeof sizeLetters, number][]).find(([, px]) => px === pxOf(kind))?.[0];
  return (
    <section className="editor-page-defaults-panel" role="region" aria-label="Page defaults">
      <p className="muted editor-hint">{own ? "This page has its own defaults, over the app defaults." : "This page uses the app defaults."}</p>

      <h4 className="layout-inspector-subhead">Organizer look</h4>
      <Choice label="Organizer look" value={shown.preset ?? "soft"} options={cardPresetOptions} names={cardPresetNames} onChange={(preset) => set({ preset })} />

      <h4 className="layout-inspector-subhead">Colors</h4>
      <ColorField label="Accent" value={shown.accent} onChange={(accent) => set({ accent })} />
      <ColorField label="Organizer titles" value={shown.titleColor} onChange={(titleColor) => set({ titleColor })} />
      <ColorField label="Text" value={shown.text} onChange={(text) => set({ text })} />
      <ColorField label="Field labels" value={shown.labelColor} onChange={(labelColor) => set({ labelColor })} />

      <h4 className="layout-inspector-subhead">Spacing and corners</h4>
      <Choice label="Between organizers" value={shown.between} options={spacingSteps} names={spacingStepNames} onChange={(between) => set({ between })} />
      <Choice label="Inside organizers" value={shown.inside} options={spacingSteps} names={spacingStepNames} onChange={(inside) => set({ inside })} />
      <Choice<Corner>
        label="Corners"
        value={shown.corners === undefined ? undefined : (String(shown.corners) as Corner)}
        options={cornerKeys}
        names={Object.fromEntries(cornerKeys.map((key) => [key, key])) as Record<Corner, string>}
        onChange={(corner) => set({ corners: corner === undefined ? undefined : (Number(corner) as PageDefaults["corners"]) })}
      />

      <h4 className="layout-inspector-subhead">Text sizes</h4>
      <div className="editor-page-defaults-sizes">
        {defaultTextKinds.map((kind) => {
          const name = defaultTextNames[kind];
          const header = kind === "pageTitle";
          return (
            <div key={kind} className="editor-page-defaults-size" role="group" aria-label={`${name} size`}>
              <span className="editor-page-defaults-size-name">{`${name} · ${pxOf(kind)} px`}</span>
              {header && !titleForAll ? (
                <button type="button" className="layout-px-sides-toggle" onClick={() => setTitleForAll(true)} title="Every page header stays the same">
                  Set for all pages
                </button>
              ) : (
                <fieldset className="layout-style-choice">
                  <legend className="sr-only">{name}</legend>
                  {textSizeOptions.map((option) => (
                    <button
                      type="button"
                      key={option}
                      aria-label={`${name} ${sizeLetters[option]} (${DEFAULT_TEXT_SIZES[kind][option]} px)${header ? ", all pages" : ""}`}
                      title={`${DEFAULT_TEXT_SIZES[kind][option]} px`}
                      aria-pressed={sizeOf(kind) === option}
                      onClick={() => {
                        const px = sizeOf(kind) === option ? undefined : DEFAULT_TEXT_SIZES[kind][option];
                        if (header) setAppTitle(px);
                        else setText(kind, { ...own?.texts?.[kind], px });
                      }}
                    >
                      {sizeLetters[option]}
                    </button>
                  ))}
                </fieldset>
              )}
            </div>
          );
        })}
      </div>

      <h4 className="layout-inspector-subhead">Field labels</h4>
      <Choice label="Field labels" value={shown.labels ?? "caps"} options={["caps", "plain"] as const} names={{ caps: "Small caps", plain: "Plain" }} onChange={(labels) => set({ labels })} />
      <p className={`editor-page-defaults-sample is-${shown.labels ?? "caps"}`} aria-hidden="true">
        <small>Event date</small>
        <span>Sat, Dec 12</span>
      </p>

      <h4 className="layout-inspector-subhead">Tables</h4>
      <ColorField label="Header fill" value={shown.tableHeader} onChange={(tableHeader) => set({ tableHeader })} />
      <label className="layout-inspector-check">
        <RoundCheck checked={Boolean(shown.tableStripes)} onChange={(event) => set({ tableStripes: event.target.checked || undefined })} />
        <span>Striped rows</span>
      </label>
      <Choice label="Row height" value={shown.tableRows ?? "normal"} options={["compact", "normal"] as const} names={{ compact: "Compact", normal: "Normal" }} onChange={(tableRows) => set({ tableRows })} />

      <h4 className="layout-inspector-subhead">Buttons</h4>
      <Choice label="Shape" value={shown.buttonShape} options={buttonShapeOptions} names={{ rounded: "Rounded", pill: "Pill", square: "Square" }} onChange={(buttonShape) => set({ buttonShape })} />
      <Choice label="Button size" value={shown.buttonSize} options={textSizeOptions} names={sizeLetters} onChange={(buttonSize) => set({ buttonSize })} />
      <Choice label="Button style" value={shown.buttonVariant} options={buttonVariantOptions} names={{ filled: "Filled", outlined: "Outlined", text: "Text" }} onChange={(buttonVariant) => set({ buttonVariant })} />

      <button type="button" className="layout-px-sides-toggle" aria-expanded={advanced} onClick={() => setAdvanced(!advanced)}>
        {advanced ? "Advanced ▾" : "Advanced ›"}
      </button>
      {advanced &&
        defaultTextKinds.map((kind) => (
          <AdvancedText
            key={kind}
            name={defaultTextNames[kind]}
            look={textOf(kind)}
            basePx={BASE_TEXT_PX[kind]}
            sizeLocked={kind === "pageTitle" ? "set for all pages" : undefined}
            onChange={(look) => {
              if (kind !== "pageTitle") return setText(kind, look);
              // The header's other looks are the page's too; its size stays the app's.
              const rest = { ...look };
              delete rest.px;
              setText(kind, rest);
            }}
          />
        ))}

      <div className="editor-page-defaults-foot">
        {ownLook.length > 0 && (
          <p>
            {`${ownLook.length} ${ownLook.length === 1 ? "organizer sets its" : "organizers set their"} own style and ${ownLook.length === 1 ? "keeps" : "keep"} it.`}{" "}
            <Button
              variant="ghost"
              onClick={() => {
                commit({ ...doc, blocks: doc.blocks.map((block) => (ownLook.includes(block) ? { ...block, style: withoutOwnLook(block.style) } : block)) });
                editor?.announce(`${ownLook.length} ${ownLook.length === 1 ? "organizer follows" : "organizers follow"} the page defaults.`);
              }}
            >
              Reset them to the page defaults
            </Button>
          </p>
        )}
        <div className="editor-grid-buttons">
          <Button
            variant="outline"
            disabled={!own}
            onClick={() => {
              const next = { ...doc };
              delete next.defaults;
              commit(next);
              editor?.announce("This page uses the app defaults again.");
            }}
          >
            Reset to app defaults
          </Button>
          <Button
            variant="outline"
            onClick={async () => {
              const ok = await confirmDialog({
                title: "Use these defaults on all pages?",
                body: "They become the app defaults, which every page without its own defaults uses.",
                confirmLabel: "Use on all pages",
              });
              if (!ok) return;
              const all = cleanDefaults({ ...app.defaults, ...own, texts: { ...app.defaults?.texts, ...own?.texts, pageTitle: { ...own?.texts?.pageTitle, px: app.defaults?.texts?.pageTitle?.px } } });
              app.stage(all);
              const next = { ...doc };
              delete next.defaults;
              commit(next);
              editor?.announce("These defaults are the app defaults now, used on every page without its own.");
            }}
          >
            Use on all pages…
          </Button>
        </div>
      </div>
    </section>
  );
}
