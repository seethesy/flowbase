import * as React from "react";
import { clsx } from "clsx";

// The app's only checkbox: a small check box, a rounded square
// (a circle reads as a single-choice radio). It is a native
// <input type="checkbox"> restyled in CSS, so labels, the Space key, forms and
// screen readers work as before. `indeterminate` shows a dash (e.g. "select all"
// with some rows selected). tests/events/round-check.test.tsx fails on raw checkboxes.
export type RoundCheckProps = Omit<React.InputHTMLAttributes<HTMLInputElement>, "type"> & {
  indeterminate?: boolean;
};
export const RoundCheck = React.forwardRef<HTMLInputElement, RoundCheckProps>(
  ({ indeterminate = false, className, ...props }, ref) => {
    const inner = React.useRef<HTMLInputElement>(null);
    React.useImperativeHandle(ref, () => inner.current as HTMLInputElement);
    // After every render: the browser clears it on a press, also one that changes nothing.
    React.useEffect(() => {
      if (inner.current) inner.current.indeterminate = indeterminate;
    });
    return <input {...props} ref={inner} type="checkbox" className={clsx("round-check", className)} />;
  },
);
RoundCheck.displayName = "RoundCheck";
