import { useState, type KeyboardEvent, type PointerEvent } from "react";
import { MAX_PICTURE_BYTES, PICTURE_PX, pictureMessages, pictureType, STORED_PICTURE_TYPE } from "../../../shared/picture-file";
import { uploadPicture } from "../../app/profile-pictures";
import { T, useCopy } from "../../app/copy";
import { AppDialog, Button, ErrorText, showToast } from "../../components/shared";
import { clampCrop, MAX_ZOOM, startCrop, type Crop } from "./crop-square";
import "./picture-crop.css";

// Choosing a profile picture: the file is checked, a square of it is picked in
// a preview, and only that square, scaled down, is sent. Loaded when a person
// first chooses a file.

export type ChosenPicture = { url: string; image: HTMLImageElement };

// A file the browser can draw, within the size limit; anything else throws the
// reason to show. `url` is revoked by whoever closes the preview.
export async function openPicture(file: File): Promise<ChosenPicture> {
  if (file.size > MAX_PICTURE_BYTES) throw new Error(pictureMessages.tooLarge);
  if (!pictureType(new Uint8Array(await file.slice(0, 16).arrayBuffer()))) throw new Error(pictureMessages.notAPicture);
  const url = URL.createObjectURL(file);
  const image = new Image();
  image.src = url;
  try {
    await image.decode();
  } catch {
    URL.revokeObjectURL(url);
    throw new Error(pictureMessages.unreadable);
  }
  return { url, image };
}

// The square as it is stored: at most PICTURE_PX wide, never enlarged, a clear
// background turned white.
function drawSquare(image: HTMLImageElement, { x, y, side }: Crop): Promise<Blob> {
  const size = Math.max(1, Math.min(PICTURE_PX, Math.floor(side)));
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext("2d");
  if (!context) throw new Error(pictureMessages.unreadable);
  context.fillStyle = "white";
  context.fillRect(0, 0, size, size);
  context.imageSmoothingQuality = "high";
  context.drawImage(image, x, y, side, side, 0, 0, size, size);
  return new Promise((resolve, reject) =>
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error(pictureMessages.unreadable))), STORED_PICTURE_TYPE, 0.88));
}

// How many screen pixels an arrow key moves the picture.
const STEP = 8;
const arrows: Record<string, [number, number]> = { ArrowLeft: [STEP, 0], ArrowRight: [-STEP, 0], ArrowUp: [0, STEP], ArrowDown: [0, -STEP] };

export function PictureCrop({ userId, picture, onClose }: { userId: string; picture: ChosenPicture; onClose: () => void }) {
  const { naturalWidth: width, naturalHeight: height } = picture.image;
  const [crop, setCrop] = useState(() => startCrop(width, height));
  const [zoom, setZoom] = useState(1);
  const [grabbed, setGrabbed] = useState<{ x: number; y: number } | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const frameName = useCopy("staff.picture.frame", "Part of the picture to use. Drag it or press the arrow keys to move it.");
  const zoomName = useCopy("staff.picture.zoom", "Zoom");
  // Moves the picture under the frame by screen pixels.
  const move = (dx: number, dy: number, frame: HTMLElement) => {
    const perPixel = crop.side / frame.clientWidth;
    setCrop(clampCrop({ ...crop, x: crop.x - dx * perPixel, y: crop.y - dy * perPixel }, width, height));
  };
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (!grabbed) return;
    move(event.clientX - grabbed.x, event.clientY - grabbed.y, event.currentTarget);
    setGrabbed({ x: event.clientX, y: event.clientY });
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const arrow = arrows[event.key];
    if (!arrow) return;
    event.preventDefault();
    move(...arrow, event.currentTarget);
  };
  // Zooming keeps the middle where it is.
  const zoomTo = (next: number) => {
    const side = Math.min(width, height) / next;
    setZoom(next);
    setCrop(clampCrop({ side, x: crop.x + (crop.side - side) / 2, y: crop.y + (crop.side - side) / 2 }, width, height));
  };
  const save = async () => {
    setSaving(true);
    setError("");
    try {
      await uploadPicture(userId, await drawSquare(picture.image, crop));
      showToast({ check: true, lead: <T id="staff.picture.saved">Profile picture saved</T> });
      onClose();
    } catch (cause) {
      setError((cause as Error).message);
      setSaving(false);
    }
  };
  const percent = (part: number) => `${(part / crop.side) * 100}%`;
  return (
    <AppDialog open onClose={() => { if (!saving) onClose(); }} title={<T id="staff.picture.crop-title">Crop Picture</T>}
      actions={<>
        <Button variant="outline" disabled={saving} onClick={onClose}><T id="shared.record-edit.cancel">Cancel</T></Button>
        <Button shortcut="save" disabled={saving} onClick={() => void save()}><T id="shared.record-edit.save">Save</T></Button>
      </>}>
      <div className="picture-crop">
        <ErrorText message={error} />
        <div className="picture-crop__frame" role="group" aria-label={frameName} tabIndex={0} data-grabbed={grabbed ? "" : undefined}
          onKeyDown={onKeyDown}
          onPointerDown={(event) => { event.currentTarget.setPointerCapture?.(event.pointerId); setGrabbed({ x: event.clientX, y: event.clientY }); }}
          onPointerMove={onPointerMove} onPointerUp={() => setGrabbed(null)} onPointerCancel={() => setGrabbed(null)}>
          <img src={picture.url} alt="" draggable={false}
            style={{ width: percent(width), height: percent(height), left: percent(-crop.x), top: percent(-crop.y) }} />
        </div>
        <label className="picture-crop__zoom">
          <span className="field-label"><T id="staff.picture.zoom">Zoom</T></span>
          <input type="range" aria-label={zoomName} min={1} max={MAX_ZOOM} step={0.05} value={zoom} onChange={(event) => zoomTo(Number(event.target.value))} />
        </label>
      </div>
    </AppDialog>
  );
}
