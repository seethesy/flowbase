import { ColorSpectrum } from "./color-spectrum";
import { useId, useState, type KeyboardEvent } from "react";
import { useQuery, type QueryClient } from "@tanstack/react-query";
import {
  addCustomColor,
  flowbaseColorGroups,
  flowbaseColors,
  isHexColor,
  PALETTE_VERSION,
  swatchLabel,
  type PaletteColor,
  type PaletteDoc,
} from "../../../shared/layout-palette";
import { Button } from "../../components/ui/button";
import { useLiveEdit } from "../copy";
import { cleanDefaults, type PageDefaults } from "../../../shared/page-defaults";
import { PALETTE_QUERY_KEY, paletteApi } from "./app-defaults";
import { useCrmName } from "../crm-name";
import { showSaved } from "../saved-value";

// The color palette every live-edit color control shows: the
// Flowbase colors in named groups (Brand, Neutrals and text, ...;
// arrow keys move between them, the name of the swatch under the pointer or
// focus shows under the groups), then "Your colors", the Admin's saved
// colors shared by all Admins (added with "+ Add color (hex)", removed with ✕,
// up to 24), then a hex input and Default. Changes to Your colors are staged
// and saved with the live-edit Save. Edit chrome, so its wording isn't wrapped in <T>.

export { PALETTE_QUERY_KEY, paletteApi } from "./app-defaults";

// Saves Your colors and the app defaults with the live-edit Save;
// what isn't staged keeps its saved value.
export async function savePalette(client: QueryClient, colors: string[] | null, pageDefaults?: PageDefaults | null) {
  const saved = client.getQueryData<{ palette: PaletteDoc | null }>(PALETTE_QUERY_KEY)?.palette ?? (await paletteApi.get()).palette;
  const defaults = pageDefaults === undefined || pageDefaults === null ? saved?.pageDefaults : cleanDefaults(pageDefaults);
  const doc: PaletteDoc = { version: PALETTE_VERSION, colors: colors ?? saved?.colors ?? [], ...(defaults && { pageDefaults: defaults }) };
  showSaved(PALETTE_QUERY_KEY, await paletteApi.save(doc), { client });
}

// Your colors as the controls show them: staged changes, else the saved ones.
export function useCustomColors() {
  const live = useLiveEdit();
  const query = useQuery({ queryKey: PALETTE_QUERY_KEY, queryFn: paletteApi.get, staleTime: 5 * 60_000 });
  const saved = query.data?.palette?.colors ?? [];
  const colors = live.palettePending ?? saved;
  const stage = (next: string[]) =>
    live.stagePalette(next.length === saved.length && next.every((color, index) => color === saved[index]) ? null : next);
  return { colors, stage };
}

type SwatchProps = {
  label: string;
  color: PaletteColor;
  selected: boolean;
  onPick: () => void;
  // A Flowbase swatch is one stop of the groups' arrow-key focus.
  tabIndex?: number;
  onShow?: (color: PaletteColor | null) => void;
  onFocused?: () => void;
};
function Swatch({ label, color, selected, onPick, tabIndex, onShow, onFocused }: SwatchProps) {
  const name = swatchLabel(color);
  return <button type="button" className="layout-swatch" style={{ background: color.hex }} aria-label={`${label}: ${name}`} aria-pressed={selected} title={name}
    data-swatch={tabIndex === undefined ? undefined : color.hex} tabIndex={tabIndex} onClick={onPick}
    onMouseEnter={() => onShow?.(color)} onMouseLeave={() => onShow?.(null)} onFocus={() => { onShow?.(color); onFocused?.(); }} onBlur={() => onShow?.(null)} />;
}

// Left/Right move to the previous/next Flowbase swatch, Up/Down to
// the same place in the previous/next group, Home/End to the first/last; Enter
// or Space picks. The groups are one Tab stop.
function moveSwatchFocus(event: KeyboardEvent<HTMLElement>) {
  const groups = [...event.currentTarget.querySelectorAll<HTMLElement>("[data-swatch-group]")]
    .map((group) => [...group.querySelectorAll<HTMLButtonElement>("[data-swatch]")]);
  const all = groups.flat();
  const current = all.indexOf(document.activeElement as HTMLButtonElement);
  if (current < 0) return;
  const row = groups.findIndex((group) => group.includes(all[current]));
  const column = groups[row].indexOf(all[current]);
  const inRow = (index: number) => groups[index][Math.min(column, groups[index].length - 1)];
  const next = {
    ArrowRight: all[Math.min(current + 1, all.length - 1)],
    ArrowLeft: all[Math.max(current - 1, 0)],
    ArrowDown: inRow(Math.min(row + 1, groups.length - 1)),
    ArrowUp: inRow(Math.max(row - 1, 0)),
    Home: all[0],
    End: all[all.length - 1],
  }[event.key];
  if (!next) return;
  event.preventDefault();
  next.focus();
}

type ColorProps = { label: string; value: string | undefined; onChange: (value: string | undefined) => void };
// `control`: which look control it is, for the edit mode's Quick Actions.
export function ColorField({ control, ...props }: ColorProps & { control?: string }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return <fieldset className="layout-color layout-color-field" data-control={control} onKeyDown={(event) => {
    if (event.key === "Escape" && open) { event.preventDefault(); event.stopPropagation(); setOpen(false); event.currentTarget.querySelector<HTMLButtonElement>("button")?.focus(); }
  }}>
    <legend>{props.label}</legend>
    <button type="button" className="layout-swatch" aria-label={`Pick ${props.label}`} aria-expanded={open} aria-controls={id}
      style={{ background: props.value ?? "transparent" }} onClick={() => setOpen(!open)} />
    {open && <div id={id} role="group" aria-label={`${props.label} Picker`}><ColorPalette {...props} /></div>}
  </fieldset>;
}

// Kept as an expanded palette for consumers which explicitly request one.
export function ColorPalette({ label, value, onChange }: ColorProps) {
  const custom = useCustomColors();
  const crmName = useCrmName();
  const [draft, setDraft] = useState(value ?? "");
  const [adding, setAdding] = useState(false);
  const [newColor, setNewColor] = useState("");
  const [addError, setAddError] = useState("");
  // The swatch under the pointer or focus, named under the groups;
  // the Flowbase swatch that takes the groups' one Tab stop.
  const [shown, setShown] = useState<PaletteColor | null>(null);
  const [focusStop, setFocusStop] = useState<string | null>(null);
  const stop = focusStop ?? (value && flowbaseColors.some((color) => color.hex === value) ? value : flowbaseColorGroups[0].colors[0].hex);
  const pick = (hex: string | undefined) => { setDraft(hex ?? ""); onChange(hex); };
  const add = () => {
    const result = addCustomColor(custom.colors, newColor);
    if ("error" in result) { setAddError(result.error); return; }
    custom.stage(result.colors);
    setNewColor("");
    setAddError("");
    setAdding(false);
  };
  return (
    <fieldset className="layout-color">
      <legend>{label}</legend>
      <ColorSpectrum label={label} value={value} onChange={pick} />
      <div className="layout-palette-groups" role="group" aria-label={`${label}: ${crmName} Colors`} onKeyDown={moveSwatchFocus}>
        {flowbaseColorGroups.map((group) => (
          <div key={group.name} className="layout-palette-group" role="group" aria-label={group.name} data-swatch-group="">
            <span className="layout-palette-heading" aria-hidden="true">{group.name}</span>
            <div className="layout-swatches">
              {group.colors.map((color) => <Swatch key={color.hex} label={label} color={color} selected={value === color.hex} onPick={() => pick(color.hex)}
                tabIndex={color.hex === stop ? 0 : -1} onShow={setShown} onFocused={() => setFocusStop(color.hex)} />)}
            </div>
          </div>
        ))}
        <span className="layout-palette-name" aria-hidden="true">{shown ? swatchLabel(shown) : "\u00a0"}</span>
      </div>
      <div className="layout-palette-custom" role="group" aria-label={`${label}: Your Colors`}>
        <span className="layout-palette-heading">Your Colors</span>
        <div className="layout-swatches">
          {custom.colors.map((hex) => (
            <span key={hex} className="layout-swatch-custom">
              <Swatch label={label} color={{ name: "Your Color", hex }} selected={value === hex} onPick={() => pick(hex)} />
              <button type="button" className="layout-swatch-remove" aria-label={`Remove ${hex} From Your Colors`} title={`Remove ${hex}`} onClick={() => custom.stage(custom.colors.filter((color) => color !== hex))}>✕</button>
            </span>
          ))}
        </div>
        {adding ? (
          <div className="layout-color-row">
            <input aria-label={`${label}: New Color Hex`} value={newColor} maxLength={7} placeholder="#0f766e" autoFocus onChange={(event) => setNewColor(event.target.value)}
              onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); add(); } }} />
            <Button variant="outline" onClick={add}>Add</Button>
            <Button variant="ghost" onClick={() => { setAdding(false); setAddError(""); }}>Cancel</Button>
          </div>
        ) : <button type="button" className="layout-palette-add" onClick={() => setAdding(true)}>+ Add Color (Hex)</button>}
        {addError && <p role="alert" className="live-copy-error">{addError}</p>}
      </div>
      <div className="layout-color-row">
        <input aria-label={`${label} Hex`} value={draft} maxLength={7} placeholder="#rrggbb" aria-invalid={draft !== "" && !isHexColor(draft) ? true : undefined}
          onChange={(event) => { setDraft(event.target.value); if (isHexColor(event.target.value)) onChange(event.target.value.toLowerCase()); }} />
        <Button variant="ghost" onClick={() => pick(undefined)}>Default</Button>
      </div>
    </fieldset>
  );
}
