import { createContext, useCallback, useContext, useEffect, useId, useState, type FormEvent, type ReactNode } from "react";
import { AddFormScope, Button, FormField, UnsavedLeaveGuard } from "../../components/shared";
import { T, useCopy } from "../../app/copy";
import { LayoutRow } from "../../app/live-edit/layout-row";
import { SaveMessages, type SaveState } from "./tabs/common";

// The pieces of a settings card's form. Each card saves on its own: one Save,
// unavailable until something in the card changed, with beside it when it saved
// or why it couldn't. A field's hint is behind the ⓘ after its label.

const UnsavedCards = createContext<((card: string, dirty: boolean) => void) | null>(null);

// Around a page of such cards: leaving it with any of them unsaved asks once.
export function SettingsCards({ children }: { children: ReactNode }) {
  const [unsaved, setUnsaved] = useState<readonly string[]>([]);
  const report = useCallback((card: string, dirty: boolean) =>
    setUnsaved((current) => current.includes(card) === dirty ? current : dirty ? [...current, card] : current.filter((each) => each !== card)), []);
  return <UnsavedCards.Provider value={report}>
    {unsaved.length > 0 && <UnsavedLeaveGuard dirty />}
    {children}
  </UnsavedCards.Provider>;
}

// A card's last line: what its save said, then its buttons.
export function SettingsFoot({ save, dirty, children }: { save: SaveState; dirty: boolean; children: ReactNode }) {
  const report = useContext(UnsavedCards);
  const card = useId();
  useEffect(() => {
    report?.(card, dirty);
    return () => report?.(card, false);
  }, [report, card, dirty]);
  return <div className="form-actions settings-foot">
    <SaveMessages error={save.error} notice={dirty ? "" : save.notice} />
    {children}
  </div>;
}

// `name` is the card's title: a screen reader hears which card a Save is for.
// `actions` stand before it.
export function SettingsForm({ name, rowKey, save, dirty, onSubmit, saveLabel, actions, children }: {
  name: string;
  rowKey: string;
  save: SaveState;
  dirty: boolean;
  onSubmit: (event: FormEvent) => void;
  saveLabel?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
}) {
  const label = useCopy("settings.card.save-named", "Save {card}", { card: name });
  return <form className="settings-card-form" noValidate onSubmit={onSubmit}>
    <AddFormScope>{children}</AddFormScope>
    <SettingsFoot save={save} dirty={dirty}>
      <LayoutRow rowKey={`${rowKey}.actions`}>
        {actions}
        <Button shortcut="save" type="submit" aria-label={label} disabled={save.busy || !dirty}>
          {saveLabel ?? <T id="settings.card.save">Save</T>}
        </Button>
      </LayoutRow>
    </SettingsFoot>
  </form>;
}

// A number with its unit beside the box.
export function UnitField({ value, onChange, label, hint, unit, min = 0, max, step = 1 }: {
  value: string;
  onChange: (value: string) => void;
  label: ReactNode;
  hint?: ReactNode;
  unit: ReactNode;
  min?: number;
  max?: number;
  step?: number | "any";
}) {
  return <FormField label={label} hint={hint}>
    <span className="unit-input">
      <input type="number" min={min} max={max} step={step} value={value} onChange={(event) => onChange(event.target.value)} />
      {unit}
    </span>
  </FormField>;
}
