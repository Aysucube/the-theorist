"use client";

import { motion } from "motion/react";
import { useRef } from "react";
import type { CardView } from "@/lib/arena/view";
import { ManaCost } from "../mana";
import { CardFace } from "./card-face";
import { hover } from "./hover";
import type { Mark } from "./permanent";

/** Dragged at least this far up counts as playing it. */
const PLAY_AT = -90;

/** Your hand, fanned along the bottom. Click a card or drag it onto the table to play it. */
export function Hand({ cards, markOf, onCard }: { cards: CardView[]; markOf: (card: CardView) => Mark | undefined; onCard: (card: CardView, el: HTMLElement, all: boolean) => void }) {
  const dragged = useRef(false);
  const middle = (cards.length - 1) / 2;
  return (
    <ul className="arena-hand flex h-full items-end justify-center" style={{ "--n": cards.length } as React.CSSProperties} data-pile="0:hand">
      {cards.map((card, i) => {
        const mark = markOf(card);
        const lean = (i - middle) * Math.min(3.2, 26 / Math.max(1, cards.length));
        return (
          <li key={card.id} className="arena-held relative" style={{ zIndex: i, "--lean": `${lean}deg`, "--dip": `${Math.abs(i - middle) ** 1.6 * 0.9}px` } as React.CSSProperties}>
            <motion.button
              type="button"
              drag
              dragSnapToOrigin
              dragMomentum={false}
              dragElastic={0.9}
              whileDrag={{ scale: 1.05, zIndex: 50 }}
              onDragStart={() => {
                dragged.current = true;
              }}
              onDragEnd={(e, info) => {
                if (info.offset.y < PLAY_AT) onCard(card, (e.target as HTMLElement).closest<HTMLElement>("[data-card]") ?? document.body, false);
                // The click that ends a drag isn't one.
                setTimeout(() => (dragged.current = false), 0);
              }}
              data-card={card.id}
              data-ids={card.id}
              data-fly={card.id}
              data-place="0:hand"
              data-can={mark?.can || undefined}
              data-ready={mark?.ready || undefined}
              data-picked={mark?.picked !== undefined || undefined}
              aria-label={`${card.name}${mark?.ready ? ", you can play it" : ""}`}
              onPointerEnter={() => hover({ card })}
              onFocus={() => hover({ card })}
              onClick={(e) => !dragged.current && onCard(card, e.currentTarget, e.shiftKey)}
              className="arena-card block aspect-[488/680] h-full rounded-[4.75%]"
            >
              <CardFace card={card} />
              {card.manaCost && (
                <span className="absolute -top-1.5 -left-1 rounded-full bg-background/90 px-1 py-0.5 shadow-md">
                  <ManaCost cost={card.manaCost.split(" // ")[0]} />
                </span>
              )}
              {typeof mark?.picked === "number" && <span className="absolute inset-0 m-auto flex size-7 items-center justify-center rounded-full bg-accent text-xs font-bold text-on-accent">{mark.picked}</span>}
            </motion.button>
          </li>
        );
      })}
    </ul>
  );
}

/** Your commander in the command zone, with what it costs to cast now. */
export function Leader({ card, mark, onCard }: { card: CardView; mark?: Mark; onCard: (card: CardView, el: HTMLElement, all: boolean) => void }) {
  const cost = card.plays.find((p) => p.action.do === "cast")?.label.replace(/^Cast\s*/, "");
  return (
    <button
      type="button"
      data-card={card.id}
      data-ids={card.id}
      data-fly={card.id}
      data-place="0:command"
      data-can={mark?.can || undefined}
      data-ready={mark?.ready || undefined}
      data-picked={mark?.picked !== undefined || undefined}
      aria-label={`${card.name}, your commander${mark?.ready ? ", you can cast it" : ""}`}
      onPointerEnter={() => hover({ card })}
      onFocus={() => hover({ card })}
      onClick={(e) => onCard(card, e.currentTarget, e.shiftKey)}
      className="arena-card relative block aspect-[488/680] h-16 sm:h-[clamp(4.5rem,11dvh,7rem)] rounded-[4.75%]"
    >
      <CardFace card={card} plain />
      {cost && /^\{/.test(cost) && (
        <span className="absolute -top-1.5 -left-1 rounded-full bg-background/90 px-1 py-0.5 shadow-md">
          <ManaCost cost={cost} />
        </span>
      )}
    </button>
  );
}
