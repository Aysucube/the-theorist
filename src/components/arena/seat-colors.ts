import type { CSSProperties } from "react";
import type { Seat } from "@/lib/arena/types";

/** Each seat's own color, for its name, its frame and its arrows. You're the app's blue. */
export const SEAT_COLORS = ["#5ab0ff", "#c792ff", "#ffb35c", "#5fd9a8"];
export const seatStyle = (seat: Seat): CSSProperties => ({ "--seat": SEAT_COLORS[seat % SEAT_COLORS.length] }) as CSSProperties;
