"use client";

import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";
import type { Seat } from "@/lib/arena/types";

/** One end of an arrow: a card, a player, or something on the stack. */
export type End = { card: number } | { player: Seat } | { stack: number };
export interface Arrow {
  from: End;
  to: End;
  color: string;
  /** Not decided yet: drawn dashed. */
  draft?: boolean;
}

function find(root: HTMLElement, end: End): HTMLElement | null {
  if ("card" in end) return root.querySelector(`[data-ids~="${end.card}"]`);
  return root.querySelector("player" in end ? `[data-player="${end.player}"]` : `[data-stack="${end.stack}"]`);
}

/**
 * Who's attacking whom, what blocks what, and what a spell is aimed at. The
 * paths are set directly rather than through React, following cards for as
 * long as they're still moving.
 */
export function Arrows({ root, arrows }: { root: RefObject<HTMLElement | null>; arrows: Arrow[] }) {
  const svg = useRef<SVGSVGElement>(null);
  const latest = useRef(arrows);

  const draw = () => {
    const table = root.current;
    const paths = svg.current?.querySelectorAll<SVGGElement>("g");
    if (!table || !paths) return;
    latest.current.forEach((arrow, i) => {
      const g = paths[i];
      const from = find(table, arrow.from)?.getBoundingClientRect();
      const to = find(table, arrow.to)?.getBoundingClientRect();
      if (!g) return;
      g.style.visibility = from && to ? "" : "hidden";
      if (!from || !to) return;
      const [x1, y1] = [from.x + from.width / 2, from.y + from.height / 2];
      let [x2, y2] = [to.x + to.width / 2, to.y + to.height / 2];
      const length = Math.hypot(x2 - x1, y2 - y1) || 1;
      // Stop at the edge of what it points to, not on top of it.
      const short = Math.min(length * 0.4, Math.min(to.width, to.height) * 0.42);
      x2 -= ((x2 - x1) / length) * short;
      y2 -= ((y2 - y1) / length) * short;
      const bend = Math.min(60, length * 0.16);
      const cx = (x1 + x2) / 2 - ((y2 - y1) / length) * bend;
      const cy = (y1 + y2) / 2 + ((x2 - x1) / length) * bend;
      const angle = Math.atan2(y2 - cy, x2 - cx);
      const wing = (turn: number) => `${x2 - 13 * Math.cos(angle + turn)} ${y2 - 13 * Math.sin(angle + turn)}`;
      const [line, head] = g.querySelectorAll("path");
      line.setAttribute("d", `M${x1} ${y1}Q${cx} ${cy} ${x2} ${y2}`);
      head.setAttribute("d", `M${wing(0.42)}L${x2} ${y2}L${wing(-0.42)}`);
    });
  };

  useLayoutEffect(() => {
    latest.current = arrows;
    draw();
    const until = performance.now() + 700;
    let frame = 0;
    const follow = () => {
      draw();
      if (performance.now() < until) frame = requestAnimationFrame(follow);
    };
    if (arrows.length > 0) frame = requestAnimationFrame(follow);
    return () => cancelAnimationFrame(frame);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- redraws whenever the arrows do
  }, [arrows]);
  useEffect(() => {
    const again = () => draw();
    window.addEventListener("resize", again);
    document.addEventListener("scroll", again, { capture: true, passive: true });
    return () => {
      window.removeEventListener("resize", again);
      document.removeEventListener("scroll", again, { capture: true });
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- draw reads everything it needs from refs
  }, []);

  return (
    <svg ref={svg} aria-hidden className="pointer-events-none fixed inset-0 z-[52] h-full w-full">
      {arrows.map((a, i) => (
        <g key={i} fill="none" stroke={a.color} strokeLinecap="round" strokeLinejoin="round" opacity={0.85} style={{ filter: `drop-shadow(0 0 5px ${a.color})` }}>
          <path strokeWidth={2.5} strokeDasharray={a.draft ? "7 6" : undefined} />
          <path strokeWidth={3} />
        </g>
      ))}
    </svg>
  );
}
