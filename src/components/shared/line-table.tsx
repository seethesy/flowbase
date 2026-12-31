import type { ComponentProps } from "react";
import "./line-table.css";

// A small table inside a card. Where its columns have no room (a phone, a
// narrow column) each row becomes a line of its own: the name (the cell with
// `data-line="name"`) across the card, then the other cells' facts under it. A
// fact that says nothing without its heading, such as a number, names it in
// `data-label`, which only the line shows. `data-line="none"` leaves a cell with
// no value out of the line; `data-line="mark"` is a sign before the name.
export function LineTable(props: ComponentProps<"table">) {
  return <div className="line-table"><table {...props} /></div>;
}
