import { useEffect, useId, useRef, useState, type ComponentType, type ReactNode } from "react";
import { Info } from "lucide-react";
import { useCopy } from "../../app/copy";
import { formatStoredValue } from "../../../shared/time";

// A table's sideways scroll box. While more of the table is out of
// view on the right, its right edge fades, so a clipped last column reads as
// "scrolls" rather than "cut off".
export function TableScroll({ className, children }: { className?: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [more, setMore] = useState(false);
  useEffect(() => {
    const box = ref.current;
    if (!box) return;
    const check = () => setMore(box.scrollWidth - box.clientWidth - box.scrollLeft > 1);
    check();
    const observer = new ResizeObserver(check);
    observer.observe(box);
    if (box.firstElementChild) observer.observe(box.firstElementChild);
    box.addEventListener("scroll", check, { passive: true });
    return () => {
      observer.disconnect();
      box.removeEventListener("scroll", check);
    };
  }, []);
  return (
    <div ref={ref} className={["table-scroll", className].filter(Boolean).join(" ")} data-scroll-more={more || undefined}>
      {children}
    </div>
  );
}

// Plain text in a cell: one line, cut with an ellipsis past the column's
// limit, the full value in a tooltip.
export function CellText({ text }: { text: string }) {
  return <span className="cell-text" title={text}>{text}</span>;
}

// A cell that is plain text shows a stored date or time in the
// shared format, on one line cut with an ellipsis, the full text on hover.
export const cellContent = (node: ReactNode): ReactNode =>
  typeof node === "string" && node !== "" ? <CellText text={formatStoredValue(node)} /> : node;

// A table cell's body: a column's cell function runs here (its own component,
// so its hooks keep their order), so the text it returns, the column's raw
// value included, goes through cellContent. flexRender would wrap the function
// in an element and hide the text.
export function CellBody<Context>({ render, context }: { render: unknown; context: Context }) {
  if (typeof render === "function") return <>{cellContent((render as (context: Context) => ReactNode)(context))}</>;
  if (render == null || typeof render === "string") return <>{cellContent(render as string | null | undefined)}</>;
  const Component = render as ComponentType<Context & object>;
  return <Component {...(context as Context & object)} />;
}

// A table's how-to sentence as a small info tip by its title, its
// text shown on hover or focus (and always read by a screen reader).
export function InfoTip({ children, className }: { children: ReactNode; className?: string }) {
  const id = useId();
  const label = useCopy("shared.info-tip.label", "About this table");
  return (
    <span className={["info-tip", className].filter(Boolean).join(" ")}>
      <button type="button" className="info-tip-button" aria-label={label} aria-describedby={id}><Info size={14} aria-hidden="true" /></button>
      <span role="tooltip" id={id} className="info-tip-text">{children}</span>
    </span>
  );
}
