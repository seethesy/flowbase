import { createContext, Fragment, useContext, useId, useLayoutEffect, useRef, type ReactNode } from "react";

// What is chosen in a filter's control, in words: the chips of a phone's filter
// row show it ("Category: Produce, Dairy"). Every shared control a filter is made
// of reports its own (Dropdown, SearchInput, DateFilter, SegmentedControl, the
// ranges and text boxes of an added filter), so no page writes chip text. A
// checkbox reports nothing: its filter's name says it all.

export type FilterWords = { node: ReactNode; text: string };
type Report = (control: string, words: FilterWords | null) => void;

// Where the controls of one filter report; null everywhere else.
export const FilterWordsContext = createContext<Report | null>(null);

// `read` runs only inside a filter that asks.
export function useFilterWords(read: () => FilterWords | null) {
  const report = useContext(FilterWordsContext);
  const control = useId();
  const words = report ? read() : null;
  const latest = useRef(words);
  latest.current = words;
  const text = words?.text ?? "";
  useLayoutEffect(() => {
    if (!report) return;
    report(control, text ? latest.current : null);
    return () => report(control, null);
  }, [report, control, text]);
}

// Several choices as one line, "Produce, Dairy".
export function listWords(words: FilterWords[]): FilterWords | null {
  if (!words.length) return null;
  return {
    node: words.map((each, index) => <Fragment key={index}>{index > 0 && ", "}{each.node}</Fragment>),
    text: words.map((each) => each.text).join(", "),
  };
}
export const plainWords = (text: string): FilterWords | null => (text ? { node: text, text } : null);
