import * as React from "react";
import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import { clsx } from "clsx";
import { twMerge } from "tailwind-merge";
import { OWN_SOUND } from "../../app/sounds";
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
}
export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild = false, ownSound = false, ...props }, ref) => {
    const Comp = asChild ? Slot : "button";
    return (
      <Comp
        className={twMerge(clsx(buttonVariants({ variant, size, className })))}
        ref={ref}
        {...(ownSound ? { [OWN_SOUND]: "" } : {})}
        {...props}
      />
    );
  },
);
Button.displayName = "Button";
