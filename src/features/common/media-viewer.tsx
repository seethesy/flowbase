import { useRef, useState, type ReactNode } from "react";
import * as RadixDialog from "@radix-ui/react-dialog";
import { ChevronLeft, ChevronRight, X } from "lucide-react";
import { T } from "../../app/copy";
import { Button } from "../../components/shared";
import { useStepKeys } from "./viewed-item";
import "./media-viewer.css";

// The app's viewer for photos and videos: the picture, or the video with its
// controls, over the whole screen, with Previous and Next (the arrow keys too)
// and a side column for what the screen says and does with the item.
export type ViewedMedia = { title: string; kind: "photo" | "video"; display: string | null; original: string | null };

export function MediaViewer({ item, onStep, onClose, first = false, arrowKeys = true, children }: {
  // What it shows; null closes it.
  item: ViewedMedia | null;
  onStep: (by: 1 | -1) => void;
  onClose: () => void;
  // The first item of a list with more to load: Previous is off.
  first?: boolean;
  // Off while a dialog is open over the viewer.
  arrowKeys?: boolean;
  children?: ReactNode;
}) {
  // What opened it gets the keyboard back when it closes.
  const opener = useRef<HTMLElement | null>(null);
  const [wasOpen, setWasOpen] = useState(false);
  if (Boolean(item) !== wasOpen) {
    setWasOpen(Boolean(item));
    if (item && typeof document !== "undefined") opener.current = document.activeElement as HTMLElement | null;
  }
  useStepKeys(Boolean(item) && arrowKeys, onStep);
  return (
    <RadixDialog.Root open={Boolean(item)} onOpenChange={(open) => !open && onClose()}>
      <RadixDialog.Portal>
        <RadixDialog.Overlay className="dialog-overlay" />
        {item && (
          <RadixDialog.Content className="content-lightbox" aria-describedby={undefined}
            onCloseAutoFocus={(event) => {
              event.preventDefault();
              if (opener.current?.isConnected) opener.current.focus();
            }}>
            <div className="content-lightbox__stage">
              <Button variant="outline" aria-label="Previous Item" disabled={first} onClick={() => onStep(-1)}><ChevronLeft size={18} /></Button>
              {!item.original ? <p><T id="content.lightbox.unavailable">This file can't be shown right now.</T></p>
                : item.kind === "video" ? <video controls playsInline preload="metadata" poster={item.display ?? undefined} src={item.original} aria-label={item.title} />
                : <img src={item.display ?? item.original} alt={item.title} />}
              <Button variant="outline" aria-label="Next Item" onClick={() => onStep(1)}><ChevronRight size={18} /></Button>
            </div>
            <aside className="content-lightbox__side">
              <div className="content-lightbox__head">
                <RadixDialog.Title className="content-lightbox__title">{item.title}</RadixDialog.Title>
                <RadixDialog.Close asChild><Button variant="ghost" aria-label="Close"><X size={16} /></Button></RadixDialog.Close>
              </div>
              {children}
            </aside>
          </RadixDialog.Content>
        )}
      </RadixDialog.Portal>
    </RadixDialog.Root>
  );
}
