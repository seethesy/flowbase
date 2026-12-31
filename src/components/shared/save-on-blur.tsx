import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { AutoGrowTextarea } from "./auto-grow-textarea";

// A text box that saves when it loses focus (or on Enter, for one line). A
// growing box wraps its text and grows instead of cutting it off or
// scrolling; `fillRow` also makes it as tall as its row.
export function SaveOnBlur({ value, onSave, multiline, grow, fillRow, autoFocus, ...props }: {
  value: string;
  onSave: (value: string) => void;
  multiline?: boolean;
  grow?: boolean;
  fillRow?: boolean;
  autoFocus?: boolean;
  "aria-label": string;
  placeholder?: string;
  maxLength?: number;
  inputMode?: "decimal";
  className?: string;
  "data-copy-id"?: string;
}) {
  const [text, setText] = useState(value);
  const field = useRef<HTMLInputElement & HTMLTextAreaElement>(null);
  const growing = useRef<HTMLTextAreaElement>(null);
  // A saved value arriving while the person is typing doesn't overwrite them; a
  // box they are in without having typed takes it, so leaving saves nothing.
  const last = useRef(value);
  useEffect(() => {
    const before = last.current;
    last.current = value;
    const away = document.activeElement !== field.current && document.activeElement !== growing.current;
    setText((text) => (away || text === before ? value : text));
  }, [value]);
  const save = () => { if (text.trim() !== value.trim()) onSave(text.trim()); };
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !multiline) { event.preventDefault(); (event.target as HTMLInputElement).blur(); }
    if (event.key === "Escape" && text !== value) { event.preventDefault(); setText(value); }
  };
  if (grow) {
    return <AutoGrowTextarea {...props} ref={growing} fillRow={fillRow} autoFocus={autoFocus} value={text}
      onFocus={(event) => autoFocus && event.target.select()}
      onChange={(event) => setText(multiline ? event.target.value : event.target.value.replace(/\n/g, " "))} onBlur={save} onKeyDown={onKeyDown} />;
  }
  return multiline
    ? <textarea {...props} ref={field} value={text} rows={3} onChange={(event) => setText(event.target.value)} onBlur={save} onKeyDown={onKeyDown} />
    : <input {...props} ref={field} autoFocus={autoFocus} onFocus={(event) => autoFocus && event.target.select()} value={text}
      onChange={(event) => setText(event.target.value)} onBlur={save} onKeyDown={onKeyDown} />;
}
