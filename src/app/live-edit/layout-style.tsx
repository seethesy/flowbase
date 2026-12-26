/* eslint complexity: ["error", 100] -- the style panel is one list of options, each shown for some kinds of element. */
import { elementKinds, type StyleKind } from "./element-kinds";
import { useId, useState, type CSSProperties, type ReactNode } from "react";
import {
  contrastRatio,
  DEFAULT_BACKGROUND,
  DEFAULT_TEXT,
  MIN_CONTRAST,
  buttonShapeOptions,
  buttonVariantOptions,
  cardPresetOptions,
  presetPx,
  shadowOptions,
  styleContrastOk,
  textSizeOptions,
  type BlockStyle,
} from "../../../shared/layout";
import { buttonContrastOk, DEFAULT_BUTTON_FILL, readableText } from "../../../shared/contrast";
import { cardPresetNames, DEFAULT_ACCENT, presetLook, presetOf, presetStyle, type CardPreset } from "../../../shared/card-presets";
import type { OrganizerKind } from "../../../shared/organizers";
import { Choice, ColorField, SizePick, SpacingField, blockSpacing, boxSpacing, inlineSpacing } from "./inspector-controls";
import { InspectorCheck } from "./inspector-tabs";
export { Choice, SpacingField as SpacingControl, blockSpacing, boxSpacing, inlineSpacing, hasCustomSpacing } from "./inspector-controls";
export type { SpacingDefaults } from "./inspector-controls";

// The look of a block, box, heading or button: text and background colors, border,
// corners, padding, title bar, accent stripe and presets. Colors:
// the shared ColorField (Flowbase colors, Your colors, a hex input
// and Default). Text color reaches headings, labels, values and free text; links,
// status pills and buttons keep their own colors (see .layout-styled in
// globals.css). Edit chrome, so its wording isn't wrapped in <T>.

// The Style tab's presets are the four organizer presets in
// shared/card-presets.ts (Soft, Outline, Stripe, Oreo). Saved looks from the
// old list (Standard, Elevated, Minimal, Plain, Highlight, Warning) keep
// rendering as they did; Standard shows as Soft, the rest as Custom.

// Drops undefined options; no option left means the default look.
export function cleanStyle(style: BlockStyle): BlockStyle | undefined {
  const next = Object.fromEntries(Object.entries(style).filter(([, value]) => value !== undefined && value !== false)) as BlockStyle;
  return Object.keys(next).length ? next : undefined;
}

// What the Style tab offers: a card (presets, title bar,
// shadow), a box in a card, an inline item (a heading or a filter bar), or a
// button (its colors, then the look around it).
export type { StyleKind } from "./element-kinds";

const contrastMessage = (ratio: number) =>
  `These colors are hard to read (${ratio.toFixed(1)}:1; needs ${MIN_CONTRAST}:1). Pick colors further apart to save.`;

// A button's shape, size, style and color, and on an organizer the
// defaults for every button inside it. The words get a readable color
// automatically, with an override; the words themselves are edited on the
// canvas or in the Content tab.
const shapeNames = { rounded: "Rounded", pill: "Pill", square: "Square" } as const;
const variantNames = { filled: "Filled", outlined: "Outlined", text: "Text" } as const;
const sizeLetters = { small: "S", normal: "M", large: "L" } as const;
export function ButtonControls({ style, onChange, version = 0 }: { style: BlockStyle | undefined; onChange: (style: BlockStyle | undefined) => void; version?: number }) {
  const set = (values: Partial<BlockStyle>) => onChange(cleanStyle({ ...style, ...values }));
  const ok = buttonContrastOk(style);
  const fill = style?.buttonFill ?? DEFAULT_BUTTON_FILL;
  const unfilled = style?.buttonVariant === "outlined" || style?.buttonVariant === "text";
  const ratio = unfilled
    ? contrastRatio(style?.buttonText ?? fill, DEFAULT_BACKGROUND)
    : contrastRatio(style?.buttonText ?? readableText(fill), fill);
  return (
    <div className="layout-button-controls" role="group" aria-label="Button Look">
      <Choice label="Shape" value={style?.buttonShape} options={buttonShapeOptions} names={shapeNames} onChange={(buttonShape) => set({ buttonShape })} />
      <SizePick
        label="Button Size"
        value={style?.buttonSize}
        options={textSizeOptions}
        names={sizeLetters}
        onChange={(buttonSize) => set({ buttonSize })}
      />
      <Choice label="Button Style" value={style?.buttonVariant} options={buttonVariantOptions} names={variantNames} onChange={(buttonVariant) => set({ buttonVariant })} />
      <ColorField key={`button-${version}`} label="Button Color" value={style?.buttonFill} onChange={(value) => set({ buttonFill: value })} />
      <ColorField key={`button-text-${version}`} label="Button Text Color" value={style?.buttonText} onChange={(value) => set({ buttonText: value })} />
      <p className="muted layout-inspector-hint">
        {style?.buttonText ? "Set by you." : unfilled ? "Text is the button color." : "Text color is picked automatically to read on the button."} Hover is about 10% darker.
      </p>
      {!ok && (
        <p role="alert" className="live-copy-error">
          {contrastMessage(ratio)}
        </p>
      )}
    </div>
  );
}
const buttonPreview = (style: BlockStyle | undefined) =>
  [
    style?.buttonShape ? shapeNames[style.buttonShape] : "Rounded",
    style?.buttonSize ? sizeLetters[style.buttonSize] : "M",
    style?.buttonVariant ? variantNames[style.buttonVariant] : "Filled",
  ].join(" · ");

// One part of the Style tab: a header with a small preview of its
// current values; only one part is open at a time.
type SectionId = "card" | "title" | "text" | "buttons" | "table";
function Section({ id, title, preview, colors = [], open, onToggle, children }: {
  id: SectionId; title: string; preview: string; colors?: (string | undefined)[]; open: boolean; onToggle: (id: SectionId) => void; children: ReactNode;
}) {
  const panel = useId();
  return (
    <section className={`layout-style-section${open ? " is-open" : ""}`}>
      <button type="button" className="layout-style-section-head" data-holds={id === "card" ? "background border spacing" : undefined} aria-expanded={open} aria-controls={panel} onClick={() => onToggle(id)}>
        <span className="layout-style-section-title">{title}</span>
        <span className="layout-style-section-preview" data-section-preview={id}>
          {colors.filter(Boolean).map((color, index) => (
            <span key={index} className="layout-style-dot" style={{ background: color }} aria-hidden="true" />
          ))}
          {preview}
        </span>
        <span aria-hidden="true">{open ? "▾" : "›"}</span>
      </button>
      {open && (
        <div id={panel} role="group" aria-label={title} className="layout-style-section-body">
          {children}
        </div>
      )}
    </section>
  );
}
// The Style tab's contents : an organizer's
// four presets and its accent color, then the card's parts in an accordion
// (Card, Title, Text, Buttons, Table), one open at a time; the 4.5:1 guard.
// Every change applies at once (Undo takes it back).
// The inspector's names for style options, for the "Mixed" note.
const styleOptionNames: Record<string, string> = {
  text: "Text Color", background: "Background Color", border: "Border", accent: "Accent Color",
  radius: "Corners", radiusPx: "Corners", shadow: "Shadow", titleSize: "Title Size", titleHidden: "Title Bar", titleColor: "Title Color",
  padding: "Spacing", paddingPx: "Spacing", margin: "Spacing", borderWidth: "Border Width", borderStyle: "Spacing",
  buttonFill: "Button Color", buttonText: "Button Text Color", buttonBorder: "Button Border",
  buttonShape: "Button Shape", buttonSize: "Button Size", buttonVariant: "Button Style",
  preset: "Preset", tableHeader: "Table Header", tableStripes: "Striped Rows",
};
const cornerOptions = ["0", "8", "16"] as const;
const shadowNames = { none: "None", small: "Soft", large: "Lifted" } as const;
const borderWidths = ["1", "2", "3"] as const;
const evenWidth = (sides: BlockStyle["borderWidth"]) =>
  sides && sides.top === sides.right && sides.top === sides.bottom && sides.top === sides.left ? String(sides.top) : undefined;
// A preset chip's picture, drawn as the selected organizer kind (a
// Card's title and lines, Fields' boxes, a Table's header and rows, a Note's
// notes doc) in the look presetLook gives that kind.
const previewParts: Record<OrganizerKind, ReactNode> = {
  card: <><i /><i /></>,
  fields: <><i /><i /><i /><i /></>,
  table: <><i /><i /><i /><i /></>,
  note: <i />,
};
export function PresetPreview({ kind, preset }: { kind: OrganizerKind; preset: CardPreset }) {
  const look = presetLook(kind, preset);
  const className = [
    "layout-preset-preview",
    `layout-preset-preview--${kind}`,
    look.frame === "accent" && "is-outlined",
    look.shadow && "has-shadow",
    look.edge && "has-edge",
    look.band && "has-band",
    `parts-${look.parts}`,
  ].filter(Boolean).join(" ");
  return (
    <span className={className} aria-hidden="true" data-preview-kind={kind}>
      <span className="layout-preset-preview__title" />
      <span className="layout-preset-preview__parts">{previewParts[kind]}</span>
    </span>
  );
}

// A change from a preset or Default look: the caller replaces the whole style
// (with several elements selected, each keeps its own spacing and accent).
export type StyleReset = { reset: true; preset?: CardPreset };
export function StylePanel({
  style,
  onChange,
  kind = "card",
  mixed,
  spacing: showSpacing = true,
  organizer = kind === "card",
  organizerKind = null,
  table = false,
  header,
}: {
  style: BlockStyle | undefined;
  onChange: (style: BlockStyle | undefined, reset?: StyleReset) => void;
  kind?: StyleKind;
  // False where the element's Layout tab has its spacing instead.
  spacing?: boolean;
  // With several elements selected, the options that differ show
  // "Mixed"; changing one sets it for all.
  mixed?: ReadonlySet<string>;
  // A card that shows the presets and the Title and Buttons parts
  // (not a text on the page), and a Rows table (the Table part).
  organizer?: boolean;
  // The organizer it is (a Note too), whose four previews the
  // presets show; absent on a card, Card's.
  organizerKind?: OrganizerKind | null;
  table?: boolean;
  // An organizer's header bar (its title) shown or hidden.
  header?: { shown: boolean; onShown: (shown: boolean) => void };
}) {
  const label = (text: string, ...keys: (keyof BlockStyle)[]) => (keys.some((key) => mixed?.has(key)) ? `${text} (Mixed)` : text);
  // Bumped by a preset or Default, so the color fields show the new colors.
  const [version, setVersion] = useState(0);
  const [open, setOpen] = useState<SectionId | null>(kind === "button" ? "buttons" : "card");
  const toggle = (id: SectionId) => setOpen((current) => (current === id ? null : id));
  const set = <K extends keyof BlockStyle>(key: K, value: BlockStyle[K] | undefined) =>
    onChange(cleanStyle({ ...style, [key]: value }));
  const patch = (values: Partial<BlockStyle>) => onChange(cleanStyle({ ...style, ...values }));
  const ok = styleContrastOk({ text: style?.text, background: style?.background });
  const ratio = contrastRatio(style?.text ?? DEFAULT_TEXT, style?.background ?? DEFAULT_BACKGROUND);
  const options = elementKinds[kind === "inline" ? "heading" : kind === "card" ? "block" : kind].styles;
  const spacing = kind === "box" ? boxSpacing : kind === "card" ? blockSpacing : inlineSpacing;
  const presets = kind === "card" && (organizer || organizerKind !== null);
  const current = presetOf(style);
  const buttonValues = (from: BlockStyle | undefined) =>
    from
      ? { buttonFill: from.buttonFill, buttonText: from.buttonText, buttonBorder: from.buttonBorder, buttonShape: from.buttonShape, buttonSize: from.buttonSize, buttonVariant: from.buttonVariant }
      : {};
  const borderNone = style?.border === "none";
  const width = evenWidth(style?.borderWidth);
  const corners = style?.radiusPx ?? (style?.radius ? presetPx.radius[style.radius] : spacing.radius);
  const cardPreview = [
    borderNone ? "No Border" : `Border ${width ?? 1} px`,
    `${corners} px corners`,
    ...(options.includes("shadow") ? [`${shadowNames[style?.shadow ?? (current === "outline" ? "none" : "small")]} shadow`] : []),
  ].join(" · ");
  const titleSizeLetter = { small: "S", normal: "M", large: "L" }[style?.titleSize ?? "normal"];
  return (
    <div className="layout-style-panel" onClick={(event) => event.stopPropagation()}>
      {mixed && mixed.size > 0 && (
        <p className="muted layout-inspector-hint layout-mixed">{`Mixed: ${[...new Set([...mixed].map((key) => styleOptionNames[key] ?? key))].join(", ")} differ between the selected elements. A change you make here applies to all of them.`}</p>
      )}
      {header && <InspectorCheck label="Show Header" checked={header.shown} onChange={header.onShown} />}
      {presets && (
        <>
          <fieldset className="layout-style-choice layout-style-presets">
            <legend>{label("Presets", "preset")}</legend>
            {cardPresetOptions.map((preset) => (
              <button
                type="button"
                key={preset}
                className={`layout-preset-chip layout-preset-chip--${preset}`}
                aria-pressed={current === preset}
                style={{ "--layout-accent": style?.accent ?? DEFAULT_ACCENT } as CSSProperties}
                onClick={() => {
                  onChange(presetStyle(preset, style), { reset: true, preset });
                  setVersion((n) => n + 1);
                }}
              >
                <PresetPreview kind={organizerKind ?? "card"} preset={preset} />
                {cardPresetNames[preset]}
              </button>
            ))}
            {current === "custom" && (
              <span className="layout-preset-custom" role="status">
                Custom
              </span>
            )}
          </fieldset>
          <ColorField key={`accent-${version}`} label={label("Accent Color", "accent")} value={style?.accent} onChange={(value) => set("accent", value)} />
        </>
      )}
      <div className="layout-style-accordion">
        <Section
          id="card"
          title={kind === "box" ? "Box" : kind === "button" ? "Around the button" : kind === "inline" ? "Look" : "Card"}
          preview={cardPreview}
          colors={[style?.background ?? DEFAULT_BACKGROUND, borderNone ? undefined : style?.border]}
          open={open === "card"}
          onToggle={toggle}
        >
          <ColorField control="background" key={`background-${version}`} label={label("Background Color", "background")} value={style?.background} onChange={(value) => set("background", value)} />
          <fieldset className="layout-style-choice" data-control="border">
            <legend>{label("Border", "border")}</legend>
            <button type="button" aria-pressed={borderNone} onClick={() => set("border", borderNone ? undefined : "none")}>
              No Border
            </button>
          </fieldset>
          {!borderNone && (
            <>
              <ColorField key={`border-${version}`} label={label("Border Color", "border")} value={style?.border} onChange={(value) => set("border", value)} />
              <Choice
                label={label("Border Width", "borderWidth")}
                value={width as (typeof borderWidths)[number] | undefined}
                options={borderWidths}
                names={{ "1": "1 px", "2": "2 px", "3": "3 px" }}
                onChange={(value) => patch({ borderWidth: value ? { top: Number(value), right: Number(value), bottom: Number(value), left: Number(value) } : undefined })}
              />
            </>
          )}
          {options.includes("accent") && !presets && (
            <ColorField key={`stripe-${version}`} label={label("Accent Stripe", "accent")} value={style?.accent} onChange={(value) => set("accent", value)} />
          )}
          <Choice
            label={label("Corners", "radius", "radiusPx")}
            value={style?.radiusPx !== undefined && cornerOptions.includes(String(style.radiusPx) as (typeof cornerOptions)[number]) ? (String(style.radiusPx) as (typeof cornerOptions)[number]) : undefined}
            options={cornerOptions}
            names={{ "0": "0 px", "8": "8 px", "16": "16 px" }}
            onChange={(value) => patch({ radiusPx: value === undefined ? undefined : Number(value), radius: undefined })}
          />
          {options.includes("shadow") && (
            <Choice label={label("Shadow", "shadow")} value={style?.shadow} options={shadowOptions} names={shadowNames} onChange={(value) => set("shadow", value)} />
          )}
          {showSpacing && <SpacingField key={`spacing-${version}`} style={style} set={patch} defaults={spacing} />}
        </Section>
        {kind === "card" && organizer && options.includes("titleSize") && (
          <Section
            id="title"
            title="Title"
            preview={`Size ${titleSizeLetter}`}
            colors={[style?.titleColor]}
            open={open === "title"}
            onToggle={toggle}
          >
            {/* Hiding the title is deleting its heading, not a style. */}
            <SizePick
              label={label("Title Size", "titleSize")}
              value={style?.titleSize}
              names={{ small: "S", normal: "M", large: "L" }}
              onChange={(value) => set("titleSize", value)}
            />
            <ColorField key={`title-${version}`} label={label("Title Color", "titleColor")} value={style?.titleColor} onChange={(value) => set("titleColor", value)} />
          </Section>
        )}
        <Section id="text" title="Text" preview={style?.text ? "Your color" : "Default"} colors={[style?.text ?? DEFAULT_TEXT]} open={open === "text"} onToggle={toggle}>
          <ColorField key={`text-${version}`} label={label("Text Color", "text")} value={style?.text} onChange={(value) => set("text", value)} />
          <p className="layout-style-preview" style={{ color: style?.text ?? DEFAULT_TEXT, background: style?.background ?? DEFAULT_BACKGROUND }}>
            Sample text
          </p>
          {!ok && (
            <p role="alert" className="live-copy-error">
              {contrastMessage(ratio)}
            </p>
          )}
        </Section>
        {(kind === "button" || (presets && organizer)) && (
          <Section
            id="buttons"
            title={kind === "button" ? "Button" : "Buttons"}
            preview={buttonPreview(style)}
            colors={[style?.buttonFill]}
            open={open === "buttons"}
            onToggle={toggle}
          >
            {kind !== "button" && <p className="muted layout-inspector-hint">Defaults for every button in this organizer; a button's own Style tab wins.</p>}
            <ButtonControls style={style} onChange={onChange} version={version} />
          </Section>
        )}
        {table && (
          <Section
            id="table"
            title="Table"
            preview={[style?.tableHeader ? "Header Color" : "Default Header", style?.tableStripes ? "striped" : "plain rows"].join(" · ")}
            colors={[style?.tableHeader]}
            open={open === "table"}
            onToggle={toggle}
          >
            <ColorField key={`table-${version}`} label={label("Header Color", "tableHeader")} value={style?.tableHeader} onChange={(value) => set("tableHeader", value)} />
            <fieldset className="layout-style-choice">
              <legend>{label("Rows", "tableStripes")}</legend>
              <button type="button" aria-pressed={Boolean(style?.tableStripes)} onClick={() => set("tableStripes", style?.tableStripes ? undefined : true)}>
                Striped Rows
              </button>
            </fieldset>
          </Section>
        )}
      </div>
      <button
        type="button"
        className="layout-inspector-action"
        onClick={() => {
          if (presets || kind === "card") onChange(undefined, { reset: true });
          else onChange(cleanStyle(buttonValues(style)));
          setVersion((n) => n + 1);
        }}
      >
        Default Look
      </button>
    </div>
  );
}

export { styleClass, styleVars } from "./layout-style-view";
