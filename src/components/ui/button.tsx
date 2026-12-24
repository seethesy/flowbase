import * as React from "react";
import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import { clsx } from "clsx";
import { twMerge } from "tailwind-merge";
import { OWN_SOUND } from "../../app/sounds";
import { useShortcutTitle } from "../../app/shortcuts";
import type { ShortcutId } from "../../../shared/shortcuts";
const buttonVariants = cva("btn", {
  variants: {
    variant: {
      default: "btn-primary",
      outline: "btn-outline",
      ghost: "btn-ghost",
      // Every button that deletes is red: white on red (a confirm or
      // a page's own delete), red text and border on no fill for a row's Delete
      // in a table or card, or red text alone for an icon.
      destructive: "btn-danger",
      "destructive-outline": "btn-danger-outline",
      "destructive-ghost": "btn-danger-ghost",
    },
    size: { default: "", icon: "btn-icon" },
  },
  defaultVariants: { variant: "default", size: "default" },
});
export interface ButtonProps
  extends
    React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  asChild?: boolean;
  // The press makes a sound of its own (a Delete, a Save), so it plays no
  // Pop (src/app/sounds.ts).
  ownSound?: boolean;
  // The keyboard shortcut that presses this button; its tooltip shows the keys
  // (src/app/shortcut-press.ts).
  shortcut?: ShortcutId;
}
export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild = false, ownSound = false, shortcut, title, ...props }, ref) => {
    const Comp = asChild ? Slot : "button";
    const tooltip = useShortcutTitle(shortcut, title);
    return (
      <Comp
        className={twMerge(clsx(buttonVariants({ variant, size, className })))}
        ref={ref}
        title={tooltip}
        data-shortcut={shortcut}
        {...(ownSound ? { [OWN_SOUND]: "" } : {})}
        {...props}
      />
    );
  },
);
Button.displayName = "Button";
