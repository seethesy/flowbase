import { useEffect } from "react";

// Keeps a full-screen sheet clear of a phone's on-screen keyboard: browsers that
// lay the page out behind the keyboard say how much of the window is left in
// visualViewport, and the sheet's bottom edge follows it (--keyboard-inset), so
// the toolbar at its foot sits right above the keys.
export function useKeyboardInset() {
  useEffect(() => {
    const view = window.visualViewport;
    if (!view) return;
    const root = document.documentElement.style;
    const measure = () =>
      root.setProperty("--keyboard-inset", `${Math.max(0, Math.round(window.innerHeight - view.height - view.offsetTop))}px`);
    measure();
    view.addEventListener("resize", measure);
    view.addEventListener("scroll", measure);
    return () => {
      view.removeEventListener("resize", measure);
      view.removeEventListener("scroll", measure);
      root.removeProperty("--keyboard-inset");
    };
  }, []);
}
