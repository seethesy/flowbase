import type { CSSProperties } from "react";

// A colour that says which thing this is (a card's icon, a kind of check), as
// the two tokens of a chip: its words or icon, and the soft fill behind them.
// Each has its Light and Dark value in src/styles/tokens.css. It marks identity
// only: a name always stands beside it.
export type Tone = { text: `--${string}`; fill: `--${string}` };

// For a pill (.pill) in that colour.
export const pillTone = ({ text, fill }: Tone) =>
  ({ "--pill-fg": `var(${text})`, "--pill-bg": `var(${fill})` }) as CSSProperties;
