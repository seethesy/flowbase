import { useLayoutEffect, useRef, type ReactNode } from "react";
import { showInTopBar, usePageTitleText } from "../../app/live-edit/page-title";

// The page's name in a phone's top bar: the title of the page's header, with
// an Admin's wording, else (while the page loads, or its title is being typed)
// the breadcrumb's last step. It takes two lines at most. The header leaves out
// its own title while the bar shows the same in full, so a longer name is still
// readable on the page.
export function PhonePageName({ children }: { children: ReactNode }) {
  const title = usePageTitleText();
  const ref = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const name = ref.current;
    if (!name || !title) return;
    // A line that is cut makes it taller by a line.
    const check = () => showInTopBar(name.scrollHeight > name.clientHeight + 4 ? "" : title);
    check();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(check);
    observer?.observe(name);
    return () => {
      observer?.disconnect();
      showInTopBar("");
    };
  }, [title]);
  return <span ref={ref} className="phone-page-name" aria-current="page">{title || children}</span>;
}
