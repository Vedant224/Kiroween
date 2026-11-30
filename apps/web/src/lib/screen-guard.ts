// Tells an async request whether the user has left the screen that started it. Pure: no React, no DOM.
// Take a ticket before the request, and check `isCurrent(ticket)` after it; a reply for an old screen is dropped.

export interface ScreenGuard<T> {
  /** Records a move to `next`. Moving to the screen the user is already on is not a change. */
  move(next: T): void;
  /** The number of screen changes so far. */
  ticket(): number;
  /** True when no screen change happened since `ticket` was taken (a move away and back counts as a change). */
  isCurrent(ticket: number): boolean;
}

export function createScreenGuard<T>(initial: T): ScreenGuard<T> {
  let current = initial;
  let changes = 0;
  return {
    move(next) {
      if (next === current) return;
      current = next;
      changes += 1;
    },
    ticket: () => changes,
    isCurrent: (ticket) => ticket === changes,
  };
}
