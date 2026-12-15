import { useState, type DragEvent, type ReactNode } from "react";
import { Upload } from "lucide-react";
import { clsx } from "clsx";
import { T } from "../../app/copy";
import "./upload-drop-zone.css";

// The one file upload control. A dashed box that takes a click (the
// file picker) or a drop, says what it accepts and lists what was chosen. The
// browser's own "Choose Files / No file chosen" input is hidden inside it but
// keeps its accessible name, so labels, keyboard focus and setInputFiles work.
export function UploadDropZone({
  label,
  accept,
  multiple = false,
  disabled = false,
  onFiles,
  files,
  prompt,
  hint,
  className,
}: {
  // The file input's accessible name, e.g. "BEO files".
  label: string;
  accept?: string;
  multiple?: boolean;
  disabled?: boolean;
  onFiles: (files: File[]) => void;
  // The chosen files, listed under the prompt (leave out when the screen shows them itself).
  files?: readonly File[];
  prompt?: ReactNode;
  hint?: ReactNode;
  className?: string;
}) {
  const [dragging, setDragging] = useState(false);
  const over = (event: DragEvent) => {
    event.preventDefault();
    if (!disabled) setDragging(true);
  };
  return (
    <label
      className={clsx("upload-drop-zone", dragging && "is-dragging", disabled && "is-disabled", className)}
      onDragOver={over}
      onDragEnter={over}
      onDragLeave={() => setDragging(false)}
      onDrop={(event) => {
        event.preventDefault();
        setDragging(false);
        if (disabled) return;
        const dropped = [...event.dataTransfer.files];
        if (dropped.length) onFiles(multiple ? dropped : dropped.slice(0, 1));
      }}
    >
      <Upload size={20} aria-hidden className="upload-drop-zone__icon" />
      <span className="upload-drop-zone__prompt">
        {prompt ?? (multiple
          ? <T id="shared.upload.prompt-files">Drop files here or click to choose</T>
          : <T id="shared.upload.prompt-file">Drop a file here or click to choose</T>)}
      </span>
      {hint && <small className="upload-drop-zone__hint">{hint}</small>}
      {files && files.length > 0 && (
        <ul className="upload-drop-zone__files">
          {files.map((file, index) => <li key={`${file.name}-${index}`}>{file.name}</li>)}
        </ul>
      )}
      <input
        type="file"
        className="upload-drop-zone__input"
        aria-label={label}
        accept={accept}
        multiple={multiple}
        disabled={disabled}
        onChange={(event) => {
          onFiles([...(event.target.files ?? [])]);
          // The same file can be chosen again after it changes on disk.
          event.target.value = "";
        }}
      />
    </label>
  );
}

// A form's file field: the field's heading above the drop zone, as
// FormField lays out its other fields. FormField itself is a <label>, which
// can't hold the zone's own <label>.
export function UploadField({ heading, ...zone }: Parameters<typeof UploadDropZone>[0] & { heading: ReactNode }) {
  return (
    <div className="form-field upload-field">
      <span>{heading}</span>
      <UploadDropZone {...zone} />
    </div>
  );
}
