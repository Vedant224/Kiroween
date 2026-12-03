// Card: a bordered, slightly translucent surface box with a faint glow (Halloween theme), in the shadcn style.
import type { ComponentProps } from "react";
import { cn } from "../../lib/utils.js";

export function Card({ className, ...props }: ComponentProps<"section">) {
  return <section className={cn("card-glow rounded-lg border border-witch/30 bg-surface/85 p-4", className)} {...props} />;
}

export function CardTitle({ className, ...props }: ComponentProps<"h3">) {
  return <h3 className={cn("text-base font-semibold text-foreground", className)} {...props} />;
}
