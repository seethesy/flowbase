// The word a count takes: "lead" for one, "leads" for none and for several.
export const plural = (count: number, one: string, many = `${one}s`) => (count === 1 ? one : many);

// A count with its word: "1 lead", "0 leads", "2 entries". Wording an Admin can
// change is a <Plural> (src/app/copy.tsx) instead.
export const counted = (count: number, one: string, many?: string) => `${count} ${plural(count, one, many)}`;
