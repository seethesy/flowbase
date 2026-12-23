import { useId, type ReactNode } from "react";
import { Info } from "lucide-react";
import { useHintTip } from "../../components/shared/add-form";

// One setting on a compact line: its name on the left, its control on the
// right. Hovering the name, moving keyboard focus to it or tapping it shows the
// hint, one sentence. `control` gets the ids that name and describe it:
//   <SettingRow name={<T …>Animations</T>} hint={<T …>…</T>}
//     control={(ids) => <RoundCheck role="switch" {...ids} … />} />
// `children` go under the line: a status, a result, an error.
export type SettingControlIds = { "aria-labelledby": string; "aria-describedby": string };

export function SettingRow({ name, hint, control, children }: {
  name: ReactNode;
  hint: ReactNode;
  control: (ids: SettingControlIds) => ReactNode;
  children?: ReactNode;
}) {
  const nameId = useId();
  const { id, anchor, hover, press, tip } = useHintTip<HTMLButtonElement>(hint);
  return (
    <div className="setting-row">
      <span className="setting-row__name" {...hover}>
        <button ref={anchor} type="button" aria-describedby={id} {...press}>
          <span id={nameId}>{name}</span><Info size={14} aria-hidden="true" />
        </button>
        {tip}
      </span>
      <div className="setting-row__control">{control({ "aria-labelledby": nameId, "aria-describedby": id })}</div>
      <div className="setting-row__note">{children}</div>
    </div>
  );
}
