import type { ReactNode } from "react";
import { X } from "lucide-react";
import { T } from "../../app/copy";
import { useOwnSavesShown } from "../../app/own-saves";
import { AppDialog, Button } from "../../components/shared";
import "./action-popup.css";

// A part of the pinned event opened over the page from the action bar's pin
// menu (pull-lists-popup.tsx, tasks-popup.tsx): named after the part and the
// event, its own controls and × beside the name, and a foot with Generate and
// Done. It holds what the event's card holds, so a change here shows on the
// page underneath at once. Done, ×, Esc and a press outside close it, and focus
// goes back to the bar. On a phone it fills the screen.
export function ActionPopup({ name, event, className, aside, generate, onClose, children }: {
  name: ReactNode;
  // The event's title.
  event: string;
  className: string;
  aside?: ReactNode;
  generate?: ReactNode;
  onClose: () => void;
  children: ReactNode;
}) {
  useOwnSavesShown();
  return (
    <AppDialog open size="lg" className={`action-popup ${className}`} onClose={onClose}
      title={<>{name} · {event}</>}
      aside={<>
        {aside}
        <Button variant="ghost" size="icon" aria-label="Close" onClick={onClose}><X size={16} aria-hidden="true" /></Button>
      </>}
      actions={<>
        <p className="action-popup__hint"><T id="home.action-popup.hint">Changes here show on the event at once.</T></p>
        {generate}
        <Button onClick={onClose}><T id="home.action-popup.done">Done</T></Button>
      </>}>
      {children}
    </AppDialog>
  );
}
