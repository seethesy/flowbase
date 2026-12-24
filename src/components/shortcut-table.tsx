import { Fragment, type ReactNode } from "react";
import { LabelT, T, useCopy } from "../app/copy";
import { shortcutDevice, useShortcuts } from "../app/shortcuts";
import {
  pressNames, shortcutDevices, shortcutGroupNames, shortcutGroups, shortcutIds, shortcuts,
  type ShortcutDevice, type ShortcutId,
} from "../../shared/shortcuts";
import { Button } from "./ui/button";
import { Dialog } from "./shared/dialog";
import "./shortcut-table.css";

// Every keyboard shortcut in groups, with its Windows and Mac keys, the device
// in use first: in Show shortcuts, in Help and in Settings, always with the
// person's own keys.

export const ShortcutName = ({ id }: { id: ShortcutId }) => <LabelT id="shortcuts.action" value={id}>{shortcuts[id].name}</LabelT>;

// Keys as key caps: one, or one then the other.
export function Keys({ keys, device }: { keys: string | null; device: ShortcutDevice }) {
  if (!keys) return <span className="muted"><T id="shortcuts.none">None</T></span>;
  return (
    <span className="shortcut-keys">
      {pressNames(keys, device).map((name, index) => (
        <Fragment key={index}>{index > 0 && <> <T id="shortcuts.then">then</T> </>}<kbd>{name}</kbd></Fragment>
      ))}
    </span>
  );
}

export function ShortcutTable({ cell, last, below }: {
  // What a keys cell shows in place of the keys alone (Settings: a button).
  cell?: (id: ShortcutId, device: ShortcutDevice) => ReactNode;
  // A last column, and a line under an action's row.
  last?: (id: ShortcutId) => ReactNode;
  below?: (id: ShortcutId) => ReactNode;
}) {
  const { keys } = useShortcuts();
  const mine = shortcutDevice();
  const devices = [...shortcutDevices].sort((a, b) => Number(b === mine) - Number(a === mine));
  const label = useCopy("shortcuts.table", "Keyboard Shortcuts");
  const columns = 3 + (last ? 1 : 0);
  return (
    <table className="shortcut-table" aria-label={label}>
      <thead>
        <tr>
          <th scope="col"><T id="shortcuts.head.action">Action</T></th>
          {devices.map((device) => (
            <th scope="col" key={device}>
              {device === "windows" ? <T id="shortcuts.head.windows">Windows</T> : <T id="shortcuts.head.mac">Mac</T>}
            </th>
          ))}
          {last && <th><span className="sr-only"><T id="shortcuts.head.reset">Reset</T></span></th>}
        </tr>
      </thead>
      {shortcutGroups.map((group) => (
        <tbody key={group}>
          <tr className="shortcut-group">
            <th scope="colgroup" colSpan={columns}><LabelT id="shortcuts.group" value={group}>{shortcutGroupNames[group]}</LabelT></th>
          </tr>
          {shortcutIds.filter((id) => shortcuts[id].group === group).map((id) => {
            const line = below?.(id);
            return (
              <Fragment key={id}>
                <tr data-shortcut-row={id}>
                  <td><ShortcutName id={id} /></td>
                  {devices.map((device) => <td key={device}>{cell ? cell(id, device) : <Keys keys={keys[id]} device={device} />}</td>)}
                  {last && <td>{last(id)}</td>}
                </tr>
                {line && <tr className="shortcut-line"><td colSpan={columns}>{line}</td></tr>}
              </Fragment>
            );
          })}
        </tbody>
      ))}
    </table>
  );
}

// Show shortcuts (?), over any page.
export function ShortcutsDialog({ onClose }: { onClose: () => void }) {
  return (
    <Dialog open size="md" onClose={onClose} title={<T id="shortcuts.dialog.title">Keyboard Shortcuts</T>}
      actions={<Button variant="outline" onClick={onClose}><T id="shortcuts.dialog.close">Close</T></Button>}>
      <ShortcutTable />
    </Dialog>
  );
}
