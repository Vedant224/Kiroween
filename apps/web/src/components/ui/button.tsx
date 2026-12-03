// Button in the shadcn style: variants through class-variance-authority, `asChild` through Radix Slot.
import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import type { ComponentProps } from "react";
import { FOCUS_RING, cn } from "../../lib/utils.js";

const buttonVariants = cva(
  `inline-flex cursor-pointer items-center justify-center rounded-md px-4 py-2 text-sm font-semibold transition-[color,background-color,box-shadow] disabled:cursor-not-allowed disabled:opacity-50 ${FOCUS_RING}`,
  {
    variants: {
      variant: {
        default:
          "bg-accent text-accent-foreground hover:bg-accent/90 hover:shadow-[0_0_16px_rgb(255_138_61/0.55)] focus-visible:shadow-[0_0_16px_rgb(255_138_61/0.55)] disabled:shadow-none",
        secondary: "border border-border bg-surface text-foreground hover:bg-border",
        ghost: "text-foreground hover:bg-surface",
      },
    },
    defaultVariants: { variant: "default" },
  },
);

export type ButtonProps = ComponentProps<"button"> & VariantProps<typeof buttonVariants> & { asChild?: boolean };

export function Button({ className, variant, asChild = false, type = "button", ...props }: ButtonProps) {
  const Component = asChild ? Slot : "button";
  return <Component className={cn(buttonVariants({ variant }), className)} type={asChild ? undefined : type} {...props} />;
}
