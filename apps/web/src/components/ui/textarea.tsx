// Textarea with the shared focus ring.
import type { ComponentProps } from "react";
import { FOCUS_RING, cn } from "../../lib/utils.js";

export function Textarea({ className, ...props }: ComponentProps<"textarea">) {
  return <textarea className={cn(`w-full rounded-md border border-border bg-background p-2 font-mono text-sm text-foreground ${FOCUS_RING}`, className)} {...props} />;
}
