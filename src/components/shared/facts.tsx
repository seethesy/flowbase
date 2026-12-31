import { Children, Fragment, type ReactNode } from "react";
import "./facts.css";

const DOT = " · ";

// The dot inside a running line of text: the line never breaks beside it, so
// no line starts or ends with one.
export const FactDot = () => <span className="fact-dot">{DOT}</span>;

// Running text with dots in it. It is one element, so a flex row (a button, a
// pill, a filter) takes the words and their dots as one item.
export const FactText = ({ children }: { children: ReactNode }) => <span className="fact-text">{children}</span>;

export const hasDot = (text: string) => text.includes(DOT);

// The dots of a text that holds its own, such as "Today · {date}", for a
// FactText. Every <T> and `joined` list goes through it.
export function gluedDots(text: string): ReactNode {
  if (!hasDot(text)) return text;
  return text.split(DOT).map((part, index) => <Fragment key={index}>{index > 0 && <FactDot />}{part}</Fragment>);
}

// Facts side by side with a dot between two on the same line: each child is a
// fact, and an empty one (null, false, "") is left out. A fact that doesn't
// fit moves to the next line whole, and the dot at that break isn't shown.
export function Facts({ children, className }: { children: ReactNode; className?: string }) {
  const facts = Children.toArray(children).filter((fact) => fact !== "");
  if (!facts.length) return null;
  return <span className={className ? `facts ${className}` : "facts"}>
    {facts.map((fact, index) => <span className="facts-item" key={index}>
      {index > 0 && <span className="facts-dot">{DOT}</span>}
      <span className="facts-text">{fact}</span>
    </span>)}
  </span>;
}
