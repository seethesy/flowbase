// Table search: any part of a value, case and accent insensitive,
// alike in the browser and in list routes. "cafe" finds "Café", "zoe" "Zoë".

// The accented letters folded to plain ones, also in SQL (translate()).
const accented: Record<string, string> = {
  a: "àáâãäåāăą", c: "çćč", d: "ďđ", e: "èéêëēėęě", g: "ğ", i: "ìíîïī", l: "ł", n: "ñńň",
  o: "òóôõöøōő", r: "ř", s: "śš", t: "ť", u: "ùúûüūůűų", y: "ýÿ", z: "źżž",
};
const lower = Object.values(accented).join("");
const plain = Object.entries(accented).map(([letter, letters]) => letter.repeat(letters.length)).join("");
// Upper case too, for a database whose lower() leaves accented capitals alone.
export const FOLD_FROM = lower + lower.toUpperCase();
export const FOLD_TO = plain + plain;
const folds = new Map([...FOLD_FROM].map((letter, index) => [letter, FOLD_TO[index]]));

// Lower case without accents: "Crème Brûlée" → "creme brulee".
export const foldText = (text: string) =>
  [...text.toLowerCase()].map((letter) => folds.get(letter) ?? letter).join("")
    .normalize("NFD").replace(/\p{Diacritic}/gu, "");

// A LIKE pattern for text anywhere in a folded value: % and _ typed are matched
// as themselves.
export const containsPattern = (search: string) =>
  `%${foldText(search.trim()).replace(/[\\%_]/g, (letter) => `\\${letter}`)}%`;

// The keys whose label holds the search (a status typed by
// its label, e.g. "in prog" → in_progress).
export const labelMatches = <K extends string>(labels: Record<K, string>, search: string): K[] => {
  const folded = foldText(search.trim());
  return (Object.keys(labels) as K[]).filter((key) => foldText(labels[key]).includes(folded));
};
