export type LabelSite = {
  file: string;
  line: number;
  /** How the text is written: a wording element, a prop, an attribute, a plain string. */
  how: string;
  /** The wording key, or "" for a text without one. */
  id: string;
  /** The text as shown, its white space collapsed. */
  text: string;
  /** The text as written in the source, between `start` and `end`. */
  raw: string;
  start: number;
  end: number;
  role: "label" | "sentence" | "document" | "unknown";
  /** What says so: the tag, prop, class or rule. */
  why: string;
};
export const SMALL_WORDS: string[];
export function startCase(source: string): string;
export function sentenceShape(text: string): string | null;
export function scanSource(file: string, text: string): LabelSite[];
export function labelFiles(root?: string): string[];
export function scanLabels(root?: string): LabelSite[];
export function labelProblems(root?: string): LabelSite[];
export function fixLabels(root?: string, also?: (site: LabelSite) => boolean): (LabelSite & { next: string })[];
