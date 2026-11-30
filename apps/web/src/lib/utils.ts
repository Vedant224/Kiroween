// Small class-name helpers for the UI kit: `cn` joins class names and resolves Tailwind conflicts; FOCUS_RING is the shared keyboard focus style.
import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}

/** Visible ring for keyboard users on every control (requirement 11.2). */
export const FOCUS_RING = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";
