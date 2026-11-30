// Text input with the shared focus ring.
import type { ComponentProps } from "react";
import { FOCUS_RING, cn } from "../../lib/utils.js";

export function Input({ className, ...props }: ComponentProps<"input">) {
  return <input className={cn(`w-full rounded-md border border-border bg-background px-2 py-1.5 text-sm text-foreground ${FOCUS_RING}`, className)} {...props} />;
}
