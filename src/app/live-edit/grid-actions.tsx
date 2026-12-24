import { EyeOff, Lock, Move, Pencil, Unlock } from "lucide-react";
import type { MiniAction } from "./editor-context";
import type { ItemFrame } from "./grid-canvas";

// The same movement and locking controls for page blocks and boxes.
// Availability and order come from the element registry in MiniToolbar.
export function gridActions({ name, locked, frame, edit, hide, hideDisabled, onLock }: {
  name: string; locked: boolean; frame: ItemFrame; edit?: MiniAction;
  hide?: () => void; hideDisabled?: string; onLock: () => void;
}): MiniAction[] {
  const disabled = locked ? `${name} is locked. Unlock it first.` : undefined;
  const icon = { size: 14, "aria-hidden": true } as const;
  return [
    ...(edit ? [edit] : []),
    { id: "move", label: "Move", name: `Move ${name}`, icon: <Move {...icon} />, disabled, onPointerDown: (event) => frame.startMove(event), onClick: (event) => { if (event.detail === 0) frame.pickUp(); } },
    { id: "lock", label: locked ? "Unlock" : "Lock", name: `${locked ? "Unlock" : "Lock"} ${name}`, icon: locked ? <Unlock {...icon} /> : <Lock {...icon} />, pressed: locked, onClick: onLock },
    ...(hide ? [{ id: "hide", label: "Hide", name: `Hide ${name}`, icon: <EyeOff {...icon} />, disabled: disabled ?? hideDisabled, onClick: hide }] : []),
  ];
}
export const editWordsAction = (name: string, onClick: () => void): MiniAction => ({ id: "edit", label: "Edit Words", name: `Edit ${name}`, icon: <Pencil size={14} aria-hidden="true" />, onClick });
