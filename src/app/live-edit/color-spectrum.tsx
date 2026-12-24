import { useState, type PointerEvent } from "react";
import { isHexColor } from "../../../shared/layout-palette";

// HSV keeps the hue while white/black is selected. Arrow keys change the
// spectrum's saturation/brightness; the native range supplies hue keys.
export function toHsv(hex: string): [number, number, number] {
  const [r, g, b] = (isHexColor(hex) ? hex.slice(1).match(/../g)! : ["ff", "ff", "ff"]).map((part) => parseInt(part, 16) / 255);
  const high = Math.max(r, g, b), low = Math.min(r, g, b), delta = high - low;
  const hue = !delta ? 0 : high === r ? ((g - b) / delta + 6) % 6 : high === g ? (b - r) / delta + 2 : (r - g) / delta + 4;
  return [hue * 60, high ? delta / high : 0, high];
}
export function hsvHex(h: number, s: number, v: number): string {
  const channel = (n: number) => {
    const k = (n + h / 60) % 6;
    return Math.round(255 * v * (1 - s * Math.max(0, Math.min(k, 4 - k, 1)))).toString(16).padStart(2, "0");
  };
  return `#${channel(5)}${channel(3)}${channel(1)}`;
}
export function ColorSpectrum({ label, value, onChange }: { label: string; value?: string; onChange: (hex: string) => void }) {
  const [savedHue, setHue] = useState(0);
  const [colorHue, saturation, brightness] = toHsv(value ?? "#ffffff");
  const hue = saturation && brightness ? colorHue : savedHue;
  const set = (h: number, s: number, v: number) => { setHue(h); onChange(hsvHex(h, Math.max(0, Math.min(1, s)), Math.max(0, Math.min(1, v)))); };
  const pointer = (event: PointerEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    if (rect.width && rect.height) set(hue, (event.clientX - rect.left) / rect.width, 1 - (event.clientY - rect.top) / rect.height);
  };
  return <div className="layout-color-spectrum">
    <div className="layout-color-plane" role="slider" tabIndex={0} aria-label={`${label} Spectrum`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(saturation * 100)}
      aria-valuetext={`${Math.round(saturation * 100)}% saturation, ${Math.round(brightness * 100)}% brightness`}
      style={{ backgroundColor: hsvHex(hue, 1, 1) }}
      onPointerDown={(event) => { event.currentTarget.setPointerCapture(event.pointerId); event.currentTarget.focus(); pointer(event); }}
      onPointerMove={(event) => { if (event.buttons === 1) pointer(event); }}
      onKeyDown={(event) => {
        if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"].includes(event.key)) return;
        event.preventDefault();
        const step = event.shiftKey ? 0.1 : 0.01;
        set(hue, event.key === "Home" ? 0 : event.key === "End" ? 1 : saturation + (event.key === "ArrowRight" ? step : event.key === "ArrowLeft" ? -step : 0), brightness + (event.key === "ArrowUp" ? step : event.key === "ArrowDown" ? -step : 0));
      }}>
      <span className="layout-color-point" style={{ left: `${saturation * 100}%`, top: `${(1 - brightness) * 100}%` }} />
    </div>
    <input className="layout-color-hue" type="range" min={0} max={360} aria-label={`${label} Hue`} value={hue} onChange={(event) => set(Number(event.target.value), saturation, brightness)} />
  </div>;
}
