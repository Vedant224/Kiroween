// Badge: a small label, used for concepts and statuses.
import type { ComponentProps } from "react";
import { cn } from "../../lib/utils.js";

export function Badge({ className, ...props }: ComponentProps<"span">) {
  return <span className={cn("inline-block rounded-full border border-border px-2 py-0.5 text-xs font-medium text-muted", className)} {...props} />;
}
