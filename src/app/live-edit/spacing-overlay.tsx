import { useEffect, useState } from "react";
import { createPortal } from "react-dom";

// The selected element's box model on the canvas while its spacing
// control is in use, like a browser's box-model view: margin tinted orange,
// the border as an indigo line and padding tinted green, each band with its
// px values. Measured every frame while shown, so it follows each − / + step
// before release. Edit chrome: its wording isn't wrapped in <T>.

type Bands = { margin: number[]; border: number[]; padding: number[]; outer: DOMRect; inner: DOMRect; scale: number };

const px = (value: string) => Number.parseFloat(value) || 0;
const sides = (style: CSSStyleDeclaration, prefix: "margin" | "padding" | "border") =>
  (["Top", "Right", "Bottom", "Left"] as const).map((side) => px(style.getPropertyValue(`${prefix}-${side.toLowerCase()}${prefix === "border" ? "-width" : ""}`)));

// The element carrying the style's margin, and the card surface inside it
// carrying its border and padding (the spacing CSS puts them there).
export function spacingParts(target: HTMLElement) {
  const outer = target.matches(".layout-box") ? target : (target.querySelector<HTMLElement>(":scope > .layout-box") ?? target);
  const inner = outer.matches(".layout-box") ? outer : (outer.querySelector<HTMLElement>(":is(.panel, .dashboard-card, section)") ?? outer);
  return { outer, inner };
}

function measure(target: HTMLElement): Bands {
  const { outer, inner } = spacingParts(target);
  const outerRect = outer.getBoundingClientRect();
  // The live-edit zoom: CSS px to screen px.
  const scale = outer.offsetWidth ? outerRect.width / outer.offsetWidth : 1;
  const innerStyle = getComputedStyle(inner);
  return {
    margin: sides(getComputedStyle(outer), "margin"),
    border: sides(innerStyle, "border"),
    padding: sides(innerStyle, "padding"),
    outer: outerRect,
    inner: inner.getBoundingClientRect(),
    scale,
  };
}

const label = (name: string, values: number[]) =>
  `${name} ${values.every((value) => value === values[0]) ? Math.round(values[0]) : values.map(Math.round).join(" ")}`;

export function SpacingOverlay({ target }: { target: () => HTMLElement | null }) {
  const [bands, setBands] = useState<Bands | null>(null);
  useEffect(() => {
    let frame = 0;
    const tick = () => {
      const element = target();
      setBands(element ? measure(element) : null);
      frame = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(frame);
  }, [target]);
  if (!bands) return null;
  const { margin, border, padding, outer, inner, scale } = bands;
  const s = (values: number[]) => values.map((value) => `${value * scale}px`).join(" ");
  const marginBox = { left: outer.left - margin[3] * scale, top: outer.top - margin[0] * scale, width: outer.width + (margin[1] + margin[3]) * scale, height: outer.height + (margin[0] + margin[2]) * scale };
  const paddingBox = { left: inner.left + border[3] * scale, top: inner.top + border[0] * scale, width: inner.width - (border[1] + border[3]) * scale, height: inner.height - (border[0] + border[2]) * scale };
  return createPortal(
    <div className="layout-spacing-overlay" aria-hidden="true" data-testid="spacing-overlay">
      <div className="layout-spacing-band is-margin" style={{ ...marginBox, borderWidth: s(margin) }}>
        <span className="layout-spacing-value">{label("margin", margin)}</span>
      </div>
      <div className="layout-spacing-band is-border" style={{ left: inner.left, top: inner.top, width: inner.width, height: inner.height, borderWidth: s(border.map((value) => Math.max(value, 1))) }}>
        <span className="layout-spacing-value">{label("border", border)}</span>
      </div>
      <div className="layout-spacing-band is-padding" style={{ ...paddingBox, borderWidth: s(padding) }}>
        <span className="layout-spacing-value">{label("padding", padding)}</span>
      </div>
    </div>,
    document.body,
  );
}
