// Color contrast for layout styles, with no imports, so the
// always-loaded live-edit Save check doesn't pull in the layout schemas.

// WCAG AA for normal text.
export const MIN_CONTRAST = 4.5;

// The default text and card colors, for a block that sets only one of them.
export const DEFAULT_TEXT = "#202c27";
export const DEFAULT_BACKGROUND = "#ffffff";

const channel = (value: number) => {
  const c = value / 255;
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};
const luminance = (hex: string) => {
  const n = Number.parseInt(hex.slice(1), 16);
  return 0.2126 * channel((n >> 16) & 255) + 0.7152 * channel((n >> 8) & 255) + 0.0722 * channel(n & 255);
};
// WCAG contrast ratio, 1 to 21.
export function contrastRatio(a: string, b: string): number {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
}
// A button's default fill and words: the app's primary green with
// white words.
export const DEFAULT_BUTTON_FILL = "#327459";
export const DEFAULT_BUTTON_TEXT = "#ffffff";

// Whether a style keeps text readable (4.5:1), checking a single override
// against the default of the other color. A button's colors are
// checked too: its words against its fill (or, with only words set, against
// the default fill).
export function styleContrastOk(
  style: { text?: string; background?: string; buttonFill?: string; buttonText?: string; buttonVariant?: string } | undefined,
): boolean {
  if (!style) return true;
  if ((style.text || style.background) && contrastRatio(style.text ?? DEFAULT_TEXT, style.background ?? DEFAULT_BACKGROUND) < MIN_CONTRAST)
    return false;
  return buttonContrastOk(style);
}
// An Outlined or Text button shows its words (its color) on the
// card's background; a Filled one with no words color set gets a readable one
// (readableText), so only a fill neither white nor dark text reads on fails.
export function buttonContrastOk(style: { buttonFill?: string; buttonText?: string; buttonVariant?: string } | undefined): boolean {
  if (!style || (!style.buttonFill && !style.buttonText)) return true;
  if (style.buttonVariant === "outlined" || style.buttonVariant === "text")
    return contrastRatio(style.buttonText ?? style.buttonFill ?? DEFAULT_BUTTON_FILL, DEFAULT_BACKGROUND) >= MIN_CONTRAST;
  const fill = style.buttonFill ?? DEFAULT_BUTTON_FILL;
  return contrastRatio(style.buttonText ?? readableText(fill), fill) >= MIN_CONTRAST;
}
// The words color that reads on a fill: white (the default) when
// it reads, else the app's dark text when that reads better.
export function readableText(fill: string): string {
  if (contrastRatio(DEFAULT_BUTTON_TEXT, fill) >= MIN_CONTRAST) return DEFAULT_BUTTON_TEXT;
  return contrastRatio(DEFAULT_TEXT, fill) > contrastRatio(DEFAULT_BUTTON_TEXT, fill) ? DEFAULT_TEXT : DEFAULT_BUTTON_TEXT;
}

// A hover color derived from a fill: about 10% darker.
export function darker(hex: string, amount = 0.1): string {
  const n = Number.parseInt(hex.slice(1), 16);
  const part = (shift: number) => Math.max(0, Math.round(((n >> shift) & 255) * (1 - amount)));
  return `#${[16, 8, 0].map((shift) => part(shift).toString(16).padStart(2, "0")).join("")}`;
}
