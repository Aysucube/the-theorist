"use client";

import { useSyncExternalStore } from "react";
import type { CardView } from "@/lib/arena/view";

/** What the preview shows: a card at the table, or one only named (in the log, on the stack). */
export type Hovered = { card: CardView } | { def: string; note?: string };

// Kept apart from the table's own state, so moving the pointer only redraws the preview.
let hovered: Hovered | null = null;
const listeners = new Set<() => void>();
const subscribe = (notify: () => void) => {
  listeners.add(notify);
  return () => listeners.delete(notify);
};

/** Stays on the last card pointed at, so a preview can be read without holding still. */
export function hover(next: Hovered) {
  hovered = next;
  listeners.forEach((notify) => notify());
}
export const useHovered = () => useSyncExternalStore(subscribe, () => hovered, () => null);
export const hoveredNow = () => hovered;
