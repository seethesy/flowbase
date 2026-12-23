import { useLayoutEffect, type FocusEvent, type KeyboardEvent, type RefObject } from "react";

// A toolbar's keyboard: the arrow keys move between its buttons (marked
// data-bar-button) and pass over one that is disabled, which can't take the
// focus; Tab enters at the one last used.
export function useRovingFocus(toolbar: RefObject<HTMLElement | null>) {
  const buttons = () => [...(toolbar.current?.querySelectorAll<HTMLButtonElement>("[data-bar-button]") ?? [])];
  const usable = () => buttons().filter((button) => !button.disabled);
  const settle = (current: HTMLButtonElement | undefined) => {
    for (const button of buttons()) button.tabIndex = button === current ? 0 : -1;
  };
  useLayoutEffect(() => {
    const all = usable();
    if (!all.some((button) => button.tabIndex === 0)) settle(all[0]);
  });
  return {
    onFocus: (event: FocusEvent<HTMLElement>) => {
      const button = (event.target as HTMLElement).closest<HTMLButtonElement>("[data-bar-button]");
      if (button && toolbar.current?.contains(button)) settle(button);
    },
    onKeyDown: (event: KeyboardEvent<HTMLElement>) => {
      const all = usable();
      const index = all.indexOf(document.activeElement as HTMLButtonElement);
      if (index < 0) return;
      const next = event.key === "ArrowRight" ? all[(index + 1) % all.length]
        : event.key === "ArrowLeft" ? all[(index - 1 + all.length) % all.length]
          : event.key === "Home" ? all[0]
            : event.key === "End" ? all.at(-1)
              : undefined;
      if (!next) return;
      event.preventDefault();
      settle(next);
      next.focus();
    },
  };
}
