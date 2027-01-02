import { useRef, useState, type DragEvent } from "react";
import { X } from "lucide-react";
import { T } from "../../app/copy";
import { Button } from "../../components/shared";
import { useUploadError } from "./upload-error";
import "./upload-queue.css";

// A card that files are added to, with Upload or by dropping them anywhere on
// it: an event's Content and Files, the Photos card of Inventory.

type Adding = { key: number; name: string; state: "waiting" | "uploading" | "failed"; error?: string };
let nextKey = 0;

// The files being added: each is checked at once (`check` answers what is wrong
// with one), then sent one after another, and one that fails says why without
// stopping the rest.
export function useUploadQueue({ check, send, onAdded }: {
  check: (file: File) => string | undefined;
  send: (file: File) => Promise<unknown>;
  onAdded: () => void;
}) {
  const [adding, setAdding] = useState<Adding[]>([]);
  const line = useRef<Promise<void>>(Promise.resolve());
  const uploadError = useUploadError();
  const set = (key: number, change: Partial<Adding>) =>
    setAdding((now) => now.map((one) => (one.key === key ? { ...one, ...change } : one)));
  const dismiss = (key: number) => setAdding((now) => now.filter((one) => one.key !== key));
  const upload = async (file: File, key: number) => {
    set(key, { state: "uploading" });
    try {
      await send(file);
      dismiss(key);
      onAdded();
    } catch (cause) {
      set(key, { state: "failed", error: uploadError(cause) });
    }
  };
  const add = (files: File[]) => {
    const entries = files.map((file) => ({ file, key: ++nextKey, problem: check(file) }));
    setAdding((now) => [...now, ...entries.map(({ file, key, problem }): Adding =>
      ({ key, name: file.name, state: problem ? "failed" : "waiting", error: problem }))]);
    for (const { file, key, problem } of entries) if (!problem) line.current = line.current.then(() => upload(file, key));
  };
  return { adding, add, dismiss };
}

export function UploadQueue({ uploads, label }: { uploads: Pick<ReturnType<typeof useUploadQueue>, "adding" | "dismiss">; label: string }) {
  if (!uploads.adding.length) return null;
  return (
    <ul className="upload-queue" aria-label={label}>
      {uploads.adding.map((one) => (
        <li key={one.key} data-state={one.state}>
          <span className="upload-queue__name">{one.name}</span>
          <span className="upload-queue__state" role={one.state === "failed" ? "alert" : undefined}>
            {one.state === "waiting" ? <T id="events.content.waiting">Waiting</T>
              : one.state === "uploading" ? <T id="events.content.uploading">Uploading…</T>
              : one.error}
          </span>
          {one.state === "uploading" && <progress aria-label={`Uploading ${one.name}`} />}
          {one.state === "failed" && (
            <Button variant="ghost" size="icon" aria-label={`Dismiss ${one.name}`} onClick={() => uploads.dismiss(one.key)}><X size={14} /></Button>
          )}
        </li>
      ))}
    </ul>
  );
}

// The whole card takes a drop; a drop area inside handles one made on it.
export function useFileDrop(allowed: boolean, onFiles: (files: File[]) => void) {
  const [dragging, setDragging] = useState(false);
  const carriesFiles = (event: DragEvent) => allowed && event.dataTransfer.types.includes("Files");
  return {
    dragging,
    drop: {
      onDragOver: (event: DragEvent) => {
        if (!carriesFiles(event)) return;
        event.preventDefault();
        setDragging(true);
      },
      onDragLeave: (event: DragEvent) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false);
      },
      onDrop: (event: DragEvent) => {
        setDragging(false);
        if (!carriesFiles(event) || event.defaultPrevented) return;
        event.preventDefault();
        onFiles([...event.dataTransfer.files]);
      },
    },
  };
}
