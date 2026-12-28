"use client";

import { useLayoutEffect, useRef, useState } from "react";
import type { CardView, SeatView } from "@/lib/arena/view";
import { CARD_RATIO, Permanent, type CardEvents, type Mark } from "./permanent";

const GAP = 5;
/** Room around a row for the glow of its cards. */
const EDGE = 4;

/**
 * The tallest cards that still fit a row's cards in its space, over as many
 * lines as that takes. Sideways cards are as wide as they were tall.
 */
export function fitHeight(cards: CardView[], width: number, height: number, max: number): { height: number; lines: number } {
  const units = cards.reduce((sum, c) => sum + (c.tapped ? 1 : CARD_RATIO), 0);
  const tuck = Math.max(0, ...cards.map((c) => c.attachments.length)) * 0.16;
  let best = { height: 0, lines: 1 };
  for (let lines = 1; lines <= 5; lines++) {
    const tall = (height - GAP * (lines - 1)) / lines / (1 + tuck);
    // A line can't be filled exactly, so allow for one card's worth of slack once there's more than one.
    const wide = (width * lines - GAP * cards.length) / (units + (lines > 1 ? lines * 0.5 : 0));
    const h = Math.min(tall, wide, max);
    if (h > best.height) best = { height: h, lines };
  }
  return { height: Math.max(34, Math.floor(best.height)), lines: best.lines };
}

function useSize() {
  const ref = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const fit = (width: number, height: number) => setSize((s) => (Math.abs(s.width - width) < 1 && Math.abs(s.height - height) < 1 ? s : { width, height }));
    const observer = new ResizeObserver(([entry]) => fit(entry.contentRect.width, entry.contentRect.height));
    // The observer only reports once a frame is drawn, which a hidden window never does.
    fit(el.clientWidth, el.clientHeight);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return [ref, size] as const;
}

function Row({ cards, max, share, markOf, onCard, align = "center" }: { cards: CardView[]; max: number; share: number; markOf: (card: CardView) => Mark | undefined; align?: "center" | "start" | "end" } & CardEvents) {
  const [ref, size] = useSize();
  const { height } = fitHeight(cards, size.width - EDGE * 2, size.height - EDGE * 2, max);
  return (
    <div ref={ref} className="min-h-0 min-w-0 overflow-hidden" style={{ flex: `${share} 1 0%` }}>
      {size.width > 0 && (
        <div className={`flex h-full flex-wrap content-center items-center overflow-y-auto no-scrollbar ${align === "start" ? "justify-start" : align === "end" ? "justify-end" : "justify-center"}`} style={{ gap: GAP, padding: EDGE }}>
          {cards.map((c) => (
            <Permanent key={c.id} card={c} height={height} mark={markOf(c)} onCard={onCard} />
          ))}
        </div>
      )}
    </div>
  );
}

/** One player's side of the table: creatures toward the middle, everything else behind them. */
export function Board({ seat, max, markOf, onCard }: { seat: SeatView; max: number; markOf: (card: CardView) => Mark | undefined } & CardEvents) {
  // The more creatures there are, the more of the side they get: nobody studies lands.
  const share = 1.25 + Math.min(0.85, Math.max(0, seat.creatures.length - 5) * 0.12);
  const front = seat.creatures.length > 0 && <Row key="front" cards={seat.creatures} max={max} share={share} markOf={markOf} onCard={onCard} />;
  const behind = (seat.others.length > 0 || seat.lands.length > 0) && (
    <div key="behind" className="flex min-h-0 gap-2" style={{ flex: `${seat.creatures.length > 0 ? 1 : 1.25} 1 0%` }}>
      {seat.others.length > 0 && <Row cards={seat.others} max={max * 0.9} share={span(seat.others)} markOf={markOf} onCard={onCard} align={seat.lands.length > 0 ? "end" : "center"} />}
      {seat.lands.length > 0 && <Row cards={seat.lands} max={max * 0.82} share={span(seat.lands)} markOf={markOf} onCard={onCard} align={seat.others.length > 0 ? "start" : "center"} />}
    </div>
  );
  return <div className="flex h-full min-h-0 flex-col gap-1.5">{seat.you ? [front, behind] : [behind, front]}</div>;
}

const span = (cards: CardView[]) => Math.max(1.5, cards.reduce((sum, c) => sum + (c.tapped ? 1 : CARD_RATIO), 0));
