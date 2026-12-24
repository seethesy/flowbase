// Start Case for a label built at run time from a stored value or an id
// ("partially_received" → "Partially Received"), the way built-in labels are
// written (docs/design-standards.md, "Content and microcopy"): every word
// capitalised but the small ones, which are capitalised only when they come
// first or follow a hyphen. The rest of a word keeps its spelling (BEO, iCal).
export const SMALL_WORDS = ["of", "and", "the", "to", "for", "in", "on", "a", "an", "or"] as const;
const small = new Set<string>(SMALL_WORDS);

export function startCase(text: string): string {
  let first = true;
  return text.replace(/[\p{L}\p{N}'’]+/gu, (word, offset: number) => {
    const wasFirst = first;
    first = false;
    if (!/^\p{L}/u.test(word)) return word;
    const lower = word.toLowerCase();
    if (small.has(lower) && !wasFirst && text[offset - 1] !== "-") return lower;
    // A name that starts lowercase on purpose (iCal).
    if (/^\p{Ll}/u.test(word) && /\p{Lu}/u.test(word)) return word;
    return word[0].toUpperCase() + word.slice(1);
  });
}

// A stored key or an id as a label: "partially_received" and "item-facts"
// read "Partially Received" and "Item Facts".
export const labelFromKey = (key: string): string => startCase(key.replace(/[-_]+/g, " ").trim());
