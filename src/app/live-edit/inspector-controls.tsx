import { pct } from "./grid-canvas";
import { useState } from "react";
import {
  borderStyleOptions,
  presetPx,
  SPACING_MAX,
  spacingPresetOf,
  spacingPresetOptions,
  spacingPresets,
  spacingPresetStyle,
  textAlignOptions,
  textSizeOptions,
  TEXT_PX,
  titleSizeOptions,
  type BlockStyle,
  type FontStyle,
  type Sides,
  type SpacingPreset,
} from "../../../shared/layout";
import { TEXT_SIZES, withFont, type TextKind } from "../../../shared/text-style";
import { Dropdown } from "../../components/ui/Dropdown";
import { RoundCheck } from "../../components/ui/round-check";
import { ColorField } from "./color-palette";
export { ColorField };

// Shared editor controls. Preset labels and saved values stay compatible;
// callers can supply the follow-up editor's wording without a local copy.
export function Choice<V extends string>({
  label,
  value,
  options,
  names,
  onChange,
  selected = true,
  control,
}: {
  // Which look control it is, for the edit mode's Quick Actions.
  control?: string;
  label: string;
  value: V | undefined;
  options: readonly V[];
  names: Record<V, string>;
  onChange: (value: V | undefined) => void;
  // False while a custom value overrides the choice.
  selected?: boolean;
}) {
  return (
    <fieldset className="layout-style-choice" data-control={control}>
      <legend>{label}</legend>
      {options.map((option) => (
        <button
          type="button"
          key={option}
          aria-pressed={selected && value === option}
          onClick={() => onChange(selected && value === option ? undefined : option)}
        >
          {names[option]}
        </button>
      ))}
    </fieldset>
  );
}

// Spacing (in the Layout tab): quick actions
// Compact / Fit / Spacious (margin and padding in px, saved as custom px so
// older saved presets keep rendering as they did) and Custom, with − / +
// steppers for Padding, Margin and Border width and a "Link sides" toggle that
// opens top, right, bottom and left. While the pointer is over it, focus is in
// it or a value changes, `onReveal` asks the canvas to outline the element's
// margin, border and padding (SpacingOverlay).
export type SpacingDefaults = { padding: Sides; radius: number };
export const blockSpacing: SpacingDefaults = { padding: { top: 20, right: 20, bottom: 20, left: 20 }, radius: 10 };
// A heading, button or filter: no spacing of its own.
export const inlineSpacing: SpacingDefaults = { padding: { top: 0, right: 0, bottom: 0, left: 0 }, radius: 0 };
export const boxSpacing: SpacingDefaults = { padding: { top: 4, right: 6, bottom: 4, left: 6 }, radius: 6 };
const all = (px: number): Sides => ({ top: px, right: px, bottom: px, left: px });
const sideNames = ["top", "right", "bottom", "left"] as const;
const sideLabels = { top: "Top", right: "Right", bottom: "Bottom", left: "Left" } as const;
const customKeys = ["paddingPx", "margin", "borderWidth", "borderStyle", "radiusPx"] as const;
export const hasCustomSpacing = (style: BlockStyle | undefined) => customKeys.some((key) => style?.[key] !== undefined);
const presetNames: Record<SpacingPreset, string> = { compact: "Compact", fit: "Fit", spacious: "Spacious" };
const linked = (value: Sides) => value.top === value.right && value.top === value.bottom && value.top === value.left;

function SidesControl({ label, value, max, perSide, onChange }: { label: string; value: Sides; max: number; perSide: boolean; onChange: (value: Sides) => void }) {
  if (!perSide)
    return (
      <div className="layout-px-row">
        <span>{label}</span>
        <Stepper label={`${label} px`} value={value.top} min={0} max={max} onChange={(px) => onChange(all(px))} />
      </div>
    );
  return (
    <div className="layout-px-sides" role="group" aria-label={label}>
      <span className="layout-px-sides-label">{label}</span>
      {sideNames.map((side) => (
        <div key={side} className="layout-px-row">
          <span>{side}</span>
          <Stepper label={`${label} ${sideLabels[side]} px`} value={value[side]} min={0} max={max} onChange={(px) => onChange({ ...value, [side]: px })} />
        </div>
      ))}
    </div>
  );
}

export function SpacingField({
  style,
  set,
  defaults = blockSpacing,
  onReveal,
}: {
  style: BlockStyle | undefined;
  set: (patch: Partial<BlockStyle>) => void;
  defaults?: SpacingDefaults;
  // Show (true) or hide (false) the canvas's spacing overlay.
  onReveal?: (shown: boolean) => void;
}) {
  const preset = spacingPresetOf(style);
  const [open, setOpen] = useState(() => preset === "custom");
  const padding = style?.paddingPx ?? (style?.padding ? all(presetPx.padding[style.padding]) : defaults.padding);
  const margin = style?.margin ?? all(0);
  const borderWidth = style?.borderWidth ?? all(style?.border === "none" ? 0 : 1);
  const [perSide, setPerSide] = useState(() => !linked(padding) || !linked(margin) || !linked(borderWidth));
  // A value change keeps the overlay up until the pointer and focus leave.
  const change = (patch: Partial<BlockStyle>) => {
    onReveal?.(true);
    set(patch);
  };
  const openCustom = () => {
    // Start from what the element looks like now: nothing moves.
    change({ paddingPx: padding, margin, padding: undefined });
    setOpen(true);
  };
  return (
    <fieldset
      className="layout-style-choice layout-spacing"
      data-control="spacing"
      onPointerEnter={() => onReveal?.(true)}
      onPointerLeave={(event) => {
        if (!event.currentTarget.contains(document.activeElement)) onReveal?.(false);
      }}
      onFocus={() => onReveal?.(true)}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null) && !event.currentTarget.matches(":hover")) onReveal?.(false);
      }}
    >
      <legend>Spacing</legend>
      {spacingPresetOptions.map((option) => (
        <button
          type="button"
          key={option}
          aria-pressed={!open && preset === option}
          title={option === "fit" ? "No spacing of its own: lined up with the page's cards" : `Margin ${spacingPresets[option].margin} px, padding ${spacingPresets[option].padding} px`}
          onClick={() => {
            change(spacingPresetStyle(option));
            setOpen(false);
          }}
        >
          {presetNames[option]}
        </button>
      ))}
      <button type="button" aria-pressed={open} aria-expanded={open} onClick={() => (open ? setOpen(false) : openCustom())}>
        Custom
      </button>
      {!open && preset === null && style?.padding && (
        <p className="muted layout-inspector-hint">{`Saved earlier as ${{ compact: "Compact", normal: "Normal", roomy: "Roomy" }[style.padding]} (padding ${presetPx.padding[style.padding]} px).`}</p>
      )}
      {open && (
        <div className="layout-px-panel">
          <SidesControl label="Padding" value={padding} max={SPACING_MAX.padding} perSide={perSide} onChange={(value) => change({ paddingPx: value, padding: undefined })} />
          <SidesControl label="Margin" value={margin} max={SPACING_MAX.margin} perSide={perSide} onChange={(value) => change({ margin: value })} />
          <SidesControl label="Border Width" value={borderWidth} max={SPACING_MAX.border} perSide={perSide} onChange={(value) => change({ borderWidth: value })} />
          <div className="layout-px-row">
            <span>Border Style</span>
            <Dropdown
              aria-label="Border Style"
              value={style?.borderStyle ?? "solid"}
              options={borderStyleOptions.map((option) => ({ value: option, label: { solid: "Solid", dashed: "Dashed", none: "None" }[option] }))}
              onValueChange={(value) => change({ borderStyle: value as BlockStyle["borderStyle"], borderWidth: borderWidth })}
            />
          </div>
          <label className="layout-px-link">
            <RoundCheck
              checked={!perSide}
              onChange={(event) => {
                setPerSide(!event.target.checked);
                // Linking again sets every side to the top's value.
                if (event.target.checked) change({ paddingPx: all(padding.top), margin: all(margin.top), ...(style?.borderWidth && { borderWidth: all(borderWidth.top) }) });
              }}
            />
            Link Sides
          </label>
        </div>
      )}
    </fieldset>
  );
}

export function Stepper({ label, value, min = 0, max = 100, onChange, choices }: { label: string; value: number; min?: number; max?: number; onChange: (value: number) => void; choices?: { value: number; label: string }[] }) {
  const set = (next: number) => onChange(Math.min(max, Math.max(min, Math.round(Number.isFinite(next) ? next : min))));
  if (choices) return <Dropdown aria-label={label} value={String(value)} options={choices.map((choice) => ({ ...choice, value: String(choice.value) }))} onValueChange={(next) => onChange(Number(next))} />;
  return <span className="layout-stepper">
    <button type="button" aria-label={`Decrease ${label}`} disabled={value <= min} onClick={() => set(value - 1)}>−</button>
    <input type="number" aria-label={label} min={min} max={max} value={value} onChange={(event) => set(Number(event.target.value))} />
    <button type="button" aria-label={`Increase ${label}`} disabled={value >= max} onClick={() => set(value + 1)}>+</button>
  </span>;
}
type PresetSizeProps<V extends string> = {
  label: string; value: V | undefined; names?: Record<V, string>; options?: readonly V[]; selected?: boolean;
  onChange: (value: V | undefined) => void;
  exact?: { value: number; min?: number; max?: number; onChange: (value: number) => void };
};
// A % (basis points), or with `px` a row's height in whole px.
type PercentSizeProps = { percent: true; px?: boolean; label: string; value: number; onApply: (value: number) => void; suffix: string };
export function SizePick<V extends string = NonNullable<BlockStyle["titleSize"]>>(props: PresetSizeProps<V> | PercentSizeProps) {
  if ("percent" in props) return <PercentSize {...props} />;
  const { label, value, names = { small: "S", normal: "M", large: "L" } as Record<V, string>, options = titleSizeOptions as unknown as readonly V[], selected, onChange, exact } = props;
  return <><Choice label={label} value={value} options={options} names={names} selected={selected} onChange={onChange} />
    {exact && <Stepper label={`${label} Exact`} {...exact} />}</>;
}

function PercentSize({ label, value, onApply, suffix, px = false }: Omit<PercentSizeProps, "percent">) {
  const apply = (text: string) => {
    const number = Number(text.replace(/%|px/gi, "").trim());
    if (!text.trim() || !Number.isFinite(number)) return;
    const next = Math.round(px ? number : number * 100);
    if (next !== value) onApply(next);
  };
  return (
    <label className="layout-inspector-number">
      <span>{label}</span>
      <input
        key={value}
        aria-label={label}
        defaultValue={px ? String(value) : pct(value)}
        inputMode="decimal"
        size={6}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            apply(event.currentTarget.value);
          }
        }}
        onBlur={(event) => apply(event.currentTarget.value)}
      />
      <span>{suffix}</span>
    </label>
  );
}

// ---- Text sizes ----------------------------------------------------------
// S/M/L for any text, with the kind's px in each button's title, saved in the
// text's style (`font`); Default clears it. The Advanced controls
// (exact size, bold, italic, underline, strikethrough, highlight, align, line
// height, letter case) moved to the top bar's Page defaults, per kind of text;
// a text saved with its own Advanced look still draws it, and Default clears it.
export function TextStyleControls({ kind, style, onChange }: { kind: TextKind; style: BlockStyle | undefined; onChange: (style: BlockStyle | undefined) => void }) {
  const font: FontStyle = style?.font ?? {};
  const size = font.size ?? (kind === "heading" ? style?.titleSize : undefined);
  const set = (patch: Partial<FontStyle>) => onChange(withFont(style, { ...font, ...(kind === "heading" && style?.titleSize && !font.size ? { size: style.titleSize } : {}), ...patch }));
  const sizes = TEXT_SIZES[kind];
  return (
    <div className="layout-text-style" role="group" aria-label="Text Size">
      <fieldset className="layout-style-choice">
        <legend>Size</legend>
        {textSizeOptions.map((option) => (
          <button
            type="button"
            key={option}
            title={`${sizes[option]} px`}
            aria-label={`Size ${{ small: "S", normal: "M", large: "L" }[option]} (${sizes[option]} px)`}
            aria-pressed={!font.px && size === option}
            onClick={() => set({ size: !font.px && size === option ? undefined : option, px: undefined })}
          >
            {{ small: "S", normal: "M", large: "L" }[option]}
          </button>
        ))}
      </fieldset>
      <p className="muted layout-inspector-hint">Exact sizes, bold, italic and the rest are set for each kind of text in Page Defaults.</p>
      <button type="button" className="layout-px-sides-toggle" disabled={!style?.font && !(kind === "heading" && style?.titleSize)} onClick={() => onChange(withFont(style, undefined))}>
        Default Text
      </button>
    </div>
  );
}

// The Advanced text controls (in Page defaults): an
// exact size, bold, italic, underline, strikethrough, highlight, align, line
// height and letter case for one kind of text. `name` prefixes each control's
// accessible name ("Body Text Bold").
export type AdvancedLook = { px?: number; bold?: boolean; italic?: boolean; underline?: boolean; strike?: boolean; highlight?: string; align?: (typeof textAlignOptions)[number]; lineHeight?: number; upper?: boolean };
export function AdvancedText({ name, look, basePx, onChange, sizeLocked }: { name: string; look: AdvancedLook; basePx: number; onChange: (look: AdvancedLook) => void; sizeLocked?: string }) {
  const set = (patch: Partial<AdvancedLook>) => onChange({ ...look, ...patch });
  const check = (key: "bold" | "italic" | "underline" | "strike", label: string) => (
    <label key={key} className="layout-inspector-check">
      <RoundCheck aria-label={`${name} ${label}`} checked={Boolean(look[key])} onChange={(event) => set({ [key]: event.target.checked || undefined })} />
      <span>{label}</span>
    </label>
  );
  return (
    <div className="layout-px-panel layout-text-advanced" role="group" aria-label={`${name} Advanced`}>
      <div className="layout-px-row">
        <span>Exact Size</span>
        {sizeLocked ? (
          <span className="muted">{`${look.px ?? basePx} px · ${sizeLocked}`}</span>
        ) : (
          <HalfStepper label={`${name} Exact Size px`} value={look.px ?? basePx} min={TEXT_PX.min} max={TEXT_PX.max} onChange={(px) => set({ px })} />
        )}
      </div>
      <div className="layout-text-checks">
        {check("bold", "Bold")}
        {check("italic", "Italic")}
        {check("underline", "Underline")}
        {check("strike", "Strikethrough")}
      </div>
      <ColorField label={`${name} Highlight`} value={look.highlight} onChange={(highlight) => set({ highlight })} />
      <Choice label={`${name} Align`} value={look.align} options={textAlignOptions} names={{ left: "Left", center: "Center", right: "Right" }} onChange={(align) => set({ align })} />
      <div className="layout-px-row">
        <span>Line Height</span>
        <Dropdown
          aria-label={`${name} Line Height`}
          value={look.lineHeight ? String(look.lineHeight) : ""}
          options={[{ value: "", label: "Default" }, ...lineHeights.map((value) => ({ value: String(value), label: String(value) }))]}
          onValueChange={(value) => set({ lineHeight: value ? Number(value) : undefined })}
        />
      </div>
      <div className="layout-px-row">
        <span>Letter Case</span>
        <Dropdown
          aria-label={`${name} Letter Case`}
          value={look.upper ? "upper" : "typed"}
          options={[{ value: "typed", label: "Aa" }, { value: "upper", label: "AA" }]}
          onValueChange={(value) => set({ upper: value === "upper" || undefined })}
        />
      </div>
    </div>
  );
}
// A px value in half-px steps (Field labels are 10.5 px).
function HalfStepper({ label, value, min, max, onChange }: { label: string; value: number; min: number; max: number; onChange: (value: number) => void }) {
  const set = (next: number) => onChange(Math.min(max, Math.max(min, Math.round((Number.isFinite(next) ? next : min) * 2) / 2)));
  return <span className="layout-stepper">
    <button type="button" aria-label={`Decrease ${label}`} disabled={value <= min} onClick={() => set(value - 0.5)}>−</button>
    <input type="number" step={0.5} aria-label={label} min={min} max={max} value={value} onChange={(event) => set(Number(event.target.value))} />
    <button type="button" aria-label={`Increase ${label}`} disabled={value >= max} onClick={() => set(value + 0.5)}>+</button>
  </span>;
}
const lineHeights = [1, 1.2, 1.4, 1.6, 1.8, 2] as const;

// S, M and L on a text's mini toolbar: three actions whose ids
// the registry lists (`small`, `normal`, `large`) for every kind of text.
export function textSizeActions(kind: TextKind, name: string, style: BlockStyle | undefined, onChange: (style: BlockStyle | undefined) => void) {
  const font = style?.font ?? {};
  const size = font.px ? undefined : (font.size ?? (kind === "heading" ? style?.titleSize : undefined));
  return textSizeOptions.map((option) => {
    const letter = { small: "S", normal: "M", large: "L" }[option];
    return {
      id: option,
      label: letter,
      name: `Size ${letter}: ${name}`,
      pressed: size === option,
      onClick: () => onChange(withFont(style, { ...font, size: size === option ? undefined : option, px: undefined })),
    };
  });
}
