import { useRef, useState } from "react";
import { ImagePlus } from "lucide-react";
import { T } from "../../../app/copy";
import { useResource } from "../../../app/useResource";
import { Button, ErrorText } from "../../../components/shared";
import { Dialog } from "../../../components/shared/dialog";
import { attachmentsApi } from "../../../services/attachments";

// What Insert Table and Insert Image ask first.

const MOST = { columns: 8, rows: 20 } as const;
const within = (value: string, most: number) => Math.max(1, Math.min(most, Math.round(Number(value)) || 1));

export function TableSize({ onInsert, onClose }: { onInsert: (columns: number, rows: number) => void; onClose: () => void }) {
  const [columns, setColumns] = useState("3");
  const [rows, setRows] = useState("3");
  const [over, setOver] = useState<{ columns: number; rows: number } | null>(null);
  const size = over ?? { columns: within(columns, MOST.columns), rows: within(rows, MOST.rows) };
  return (
    <Dialog open size="sm" onClose={onClose} title={<T id="layout-mode.table-size.title">Insert a Table</T>}
      actions={
        <>
          <Button variant="outline" onClick={onClose}><T id="layout-mode.table-size.cancel">Cancel</T></Button>
          <Button onClick={() => onInsert(within(columns, MOST.columns), within(rows, MOST.rows))}><T id="layout-mode.table-size.insert">Insert Table</T></Button>
        </>
      }>
      <form className="doc-layout-table-size" onSubmit={(event) => { event.preventDefault(); onInsert(within(columns, MOST.columns), within(rows, MOST.rows)); }}>
        {/* The same choice as the two boxes, for the mouse. */}
        <div className="doc-layout-table-grid" aria-hidden onMouseLeave={() => setOver(null)}>
          {Array.from({ length: MOST.rows * MOST.columns }, (_, at) => {
            const cell = { columns: (at % MOST.columns) + 1, rows: Math.floor(at / MOST.columns) + 1 };
            return (
              <span key={at} className={cell.columns <= size.columns && cell.rows <= size.rows ? "is-on" : undefined} data-size={`${cell.columns}x${cell.rows}`}
                onMouseEnter={() => setOver(cell)} onClick={() => onInsert(cell.columns, cell.rows)} />
            );
          })}
        </div>
        <div className="doc-layout-table-boxes">
          <label><T id="layout-mode.table-size.columns">Columns</T><input type="number" min={1} max={MOST.columns} value={over ? over.columns : columns} onChange={(event) => setColumns(event.target.value)} /></label>
          <label><T id="layout-mode.table-size.rows">Rows</T><input type="number" min={1} max={MOST.rows} value={over ? over.rows : rows} onChange={(event) => setRows(event.target.value)} /></label>
        </div>
        <button type="submit" hidden />
      </form>
    </Dialog>
  );
}

export type AddedPicture = { id: string; url: string | undefined };
// A picture for the pages: one of the event's photos, or a file.
export function ImagePicker({ eventId, upload, onPick, onClose }: { eventId: string | null; upload: (file: File) => Promise<AddedPicture>; onPick: (picture: AddedPicture) => void; onClose: () => void }) {
  const photos = useResource(["attachments", "event", eventId], () => attachmentsApi.list("event", eventId ?? ""), { enabled: Boolean(eventId) });
  const shown = (photos.data ?? []).filter((one) => one.kind === "photo");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const input = useRef<HTMLInputElement>(null);
  return (
    <Dialog open size="md" onClose={onClose} title={<T id="layout-mode.image-picker.title">Insert an Image</T>}
      actions={
        <>
          <Button variant="outline" onClick={onClose}><T id="layout-mode.image-picker.cancel">Cancel</T></Button>
          <Button disabled={busy} onClick={() => input.current?.click()}><ImagePlus size={14} aria-hidden />{busy ? <T id="layout-mode.image-picker.uploading">Uploading…</T> : <T id="layout-mode.image-picker.upload">Upload Image</T>}</Button>
        </>
      }>
      {shown.length > 0 ? (
        <div className="structured-photo-picker">
          <h4><T id="layout-mode.image-picker.from-event">From the Event's Photos</T></h4>
          <ul>
            {shown.map((one) => (
              <li key={one.id}>
                <button type="button" disabled={busy} aria-label={`Insert ${one.caption || one.fileName}`} onClick={() => onPick({ id: one.id, url: one.urls.display ?? one.urls.thumb })}>
                  {one.urls.thumb ? <img src={one.urls.thumb} alt="" /> : one.fileName}
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : <p className="muted"><T id="layout-mode.image-picker.none">Upload a picture from this device.</T></p>}
      <ErrorText message={error || photos.error} />
      <input ref={input} type="file" accept="image/png,image/jpeg" hidden aria-label="Upload Image"
        onChange={async (event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (!file) return;
          setBusy(true);
          setError("");
          try {
            onPick(await upload(file));
          } catch (cause) {
            setError((cause as Error).message);
          } finally {
            setBusy(false);
          }
        }} />
    </Dialog>
  );
}
