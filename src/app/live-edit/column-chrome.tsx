import { ChevronLeft, ChevronRight, EyeOff } from "lucide-react";
import { COLUMN_WIDTHS, columnAligns, columnLongTexts, type ColumnConfig } from "../../../shared/layout";
import { Button } from "../../components/ui/button";
import { columnWidthPreset, type ColumnWidthPreset } from "../../components/shared/column-settings";
import { useEditor, type MiniAction } from "./editor-context";
import { Choice, SizePick } from "./inspector-controls";
import { InspectorPortal } from "./inspector-tabs";
import { MiniToolbar } from "./mini-toolbar";

// A selected column's mini toolbar and inspector: its Header (empty
// is the default header), Width (Auto, S, M, L or an exact px), Align, Long
// text, and Move left / Move right / Hide. Every change applies at once (Undo
// takes it back) and is saved with the table's settings, for every viewer.
// Loaded only while a column is selected. Edit chrome: not wrapped in <T>.

const icon = { size: 14, "aria-hidden": true } as const;
const widthNames: Record<ColumnWidthPreset, string> = { auto: "Auto", small: "S", normal: "M", large: "L" };
const alignNames: Record<(typeof columnAligns)[number], string> = { left: "Left", right: "Right" };
const longTextNames: Record<(typeof columnLongTexts)[number], string> = { wrap: "Wrap", cut: "Cut to one line" };

export type ColumnMoves = {
  // Why it can't move that way, or undefined when it can.
  left?: string;
  right?: string;
  onMove: (step: -1 | 1) => void;
};

export function ColumnChrome({
  label,
  defaultHeader,
  config,
  onChange,
  moves,
  onHide,
  hideDisabled,
}: {
  // "Guests column".
  label: string;
  // The header with nothing saved, the placeholder of Header.
  defaultHeader: string;
  config: ColumnConfig;
  onChange: (patch: Partial<Omit<ColumnConfig, "key">>) => void;
  // Absent: the page sets this table's columns and their order.
  moves?: ColumnMoves;
  onHide?: () => void;
  hideDisabled?: string;
}) {
  const editor = useEditor();
  const preset = columnWidthPreset(config.width);
  const setWidth = (value: ColumnWidthPreset | undefined) => {
    if (!value) return;
    onChange({ width: value === "auto" ? undefined : COLUMN_WIDTHS[value] });
  };
  const hide = () => {
    onHide?.();
    editor?.select(editor.selection?.parent ?? null);
  };
  const move = (step: -1 | 1) => {
    moves?.onMove(step);
    editor?.announce(`${label} moved ${step < 0 ? "left" : "right"}.`);
  };
  const actions: MiniAction[] = [
    ...(moves
      ? [
          { id: "left", label: "Move left", name: `Move ${label} left`, icon: <ChevronLeft {...icon} />, disabled: moves.left, onClick: () => move(-1) },
          { id: "right", label: "Move right", name: `Move ${label} right`, icon: <ChevronRight {...icon} />, disabled: moves.right, onClick: () => move(1) },
        ]
      : []),
    ...(onHide ? [{ id: "hide", label: "Hide", name: `Hide ${label}`, icon: <EyeOff {...icon} />, disabled: hideDisabled, onClick: hide }] : []),
  ];
  return (
    <>
      <MiniToolbar kind="column" name={label} actions={actions} />
      <InspectorPortal
        kind="column"
        name={label}
        tabs={{
          content: (
            <div className="layout-column-inspector">
              <label className="form-field">
                <span>Header</span>
                <input
                  value={config.header ?? ""}
                  maxLength={60}
                  placeholder={defaultHeader}
                  aria-label="Column header"
                  onChange={(event) => onChange({ header: event.target.value.trim() ? event.target.value : undefined })}
                />
                <small className="layout-field-help">{`Empty: ${defaultHeader}.`}</small>
              </label>
              <SizePick<ColumnWidthPreset>
                label="Width"
                value={preset ?? undefined}
                selected={preset !== null}
                options={["auto", "small", "normal", "large"]}
                names={widthNames}
                onChange={setWidth}
                exact={{ value: config.width ?? 0, min: 0, max: 1200, onChange: (px) => onChange({ width: px === 0 ? undefined : Math.max(40, px) }) }}
              />
              <small className="layout-field-help">Dragging the header's edge sets an exact width too.</small>
              <Choice control="align" label="Align" value={config.align} options={columnAligns} names={alignNames} onChange={(align) => onChange({ align })} />
              <Choice label="Long text" value={config.longText} options={columnLongTexts} names={longTextNames} onChange={(longText) => onChange({ longText })} />
              <small className="layout-field-help">Cut text shows in full on hover. Neither chosen: as the table draws it.</small>
              {(moves || onHide) && (
                <div className="layout-inspector-actions">
                  {moves && (
                    <>
                      <Button variant="outline" disabled={Boolean(moves.left)} title={moves.left} onClick={() => move(-1)}>
                        Move left
                      </Button>
                      <Button variant="outline" disabled={Boolean(moves.right)} title={moves.right} onClick={() => move(1)}>
                        Move right
                      </Button>
                    </>
                  )}
                  {onHide && (
                    <Button variant="outline" disabled={Boolean(hideDisabled)} title={hideDisabled} onClick={hide}>
                      Hide
                    </Button>
                  )}
                </div>
              )}
            </div>
          ),
        }}
      />
    </>
  );
}
