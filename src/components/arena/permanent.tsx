"use client";

import { memo, type CSSProperties } from "react";
import type { CardView } from "@/lib/arena/view";
import { CardBack, CardFace } from "./card-face";
import { hover } from "./hover";
import { SEAT_COLORS } from "./seat-colors";

/** A card's width for its height. */
export const CARD_RATIO = 0.7176;

/** How a card stands out right now. */
export interface Mark {
  /** Can be clicked for what's being asked. */
  can?: boolean;
  /** Chosen already; a number shows which one it was. */
  picked?: number | true;
  /** You could do something with it. */
  ready?: boolean;
  /** A word over it: who it's attacking, what it blocks. */
  tag?: { text: string; color?: string };
}

export interface CardEvents {
  onCard: (card: CardView, el: HTMLElement, all: boolean) => void;
}

const BADGE: Record<string, string> = {
  flying: "Fly", "first strike": "1st", "double strike": "2x", deathtouch: "Dth", hexproof: "Hex", shroud: "Shr", indestructible: "Ind", lifelink: "Lnk", menace: "Men", reach: "Rch", trample: "Trm", vigilance: "Vig", haste: "Hst",
};

const SIZED = /^([+-])\d\/[+-]\d$/;
/** Counters in a few characters: "+1/+1 ×3", or just "+3" where there's no room. */
const counterText = (kind: string, n: number, small = false) => {
  const sign = kind.match(SIZED)?.[1];
  if (sign) return small ? `${sign === "-" ? "−" : "+"}${n}` : `${kind}${n > 1 ? ` ×${n}` : ""}`;
  return small ? `◆${n}` : `${n} ${kind}`;
};

/**
 * A permanent as it lies on the table: turned sideways when tapped, with its
 * size, damage and counters on top, whatever is attached tucked behind it, and
 * identical tokens or lands as one pile with a count.
 */
export const Permanent = memo(function Permanent({ card, height, mark, onCard }: { card: CardView; height: number; mark?: Mark } & CardEvents) {
  const width = height * CARD_RATIO;
  const small = height < 92;
  // Labels shrink with the card, down to what can still be read.
  const type = Math.max(8, Math.min(12, height * 0.115));
  const tucked = card.attachments.length;
  const tuck = Math.min(16, height * 0.16);
  const badges = height >= 84 ? card.keywords.filter((k) => BADGE[k]).slice(0, height >= 120 ? 4 : 2) : [];
  return (
    <div className="relative shrink-0 transition-[width] duration-200 ease-out" style={{ width: card.tapped ? height : width, height: height + tucked * tuck }}>
      {card.attachments.map((a, i) => (
        <button
          key={a.id}
          type="button"
          data-card={a.id}
          data-ids={a.id}
          data-fly={a.id}
          data-place={`${a.controller}:battlefield`}
          aria-label={`${a.name}, attached to ${card.name}`}
          onPointerEnter={() => hover({ card: a })}
          onClick={(e) => onCard(a, e.currentTarget, e.shiftKey)}
          className="arena-card absolute top-0 left-1/2 rounded-[4.75%]"
          style={{ width, height, marginLeft: -width / 2 + (i % 2 ? 5 : -3), top: i * tuck }}
        >
          <CardFace card={a} plain />
        </button>
      ))}
      <button
        type="button"
        data-card={card.id}
        data-ids={card.ids.join(" ")}
        data-fly={card.id}
        data-place={`${card.controller}:battlefield`}
        data-tapped={card.tapped || undefined}
        data-can={mark?.can || undefined}
        data-ready={mark?.ready || undefined}
        data-picked={mark?.picked !== undefined || undefined}
        data-attacking={card.attacking ? true : undefined}
        aria-label={describe(card)}
        onPointerEnter={() => hover({ card })}
        onFocus={() => hover({ card })}
        onClick={(e) => onCard(card, e.currentTarget, e.shiftKey)}
        className="arena-card arena-permanent absolute left-1/2 rounded-[4.75%]"
        style={{ width, height, marginLeft: -width / 2, top: tucked * tuck, "--target": card.attacking ? SEAT_COLORS[card.attacking.to] : undefined } as CSSProperties}
      >
        {card.ids.length > 1 && <span aria-hidden className="absolute inset-0 -z-10 translate-x-[5%] -translate-y-[4%] rounded-[inherit] border border-white/20 bg-subtle" />}
        <span className="block h-full w-full overflow-hidden rounded-[inherit]">{card.faceDown ? <CardBack /> : <CardFace card={card} plain={small} />}</span>
        {card.sick && !card.tapped && <span aria-hidden className="arena-sick absolute inset-0 rounded-[inherit]" />}
      </button>
      {/* Read upright even when the card is sideways. */}
      <span className="pointer-events-none absolute inset-x-0 bottom-0" style={{ height, fontSize: type }}>
        {card.ids.length > 1 && <Chip className="absolute top-0 right-0 bg-foreground text-background">×{card.ids.length}</Chip>}
        {(badges.length > 0 || card.counters.length > 0 || card.goaded || card.ringBearer || card.note) && (
          <span className="absolute top-0 left-0 flex max-w-full flex-col items-start gap-px">
            {card.counters.slice(0, small ? 2 : 5).map((c) => (
              <Chip key={c.kind} className={c.kind === "-1/-1" || c.kind === "stun" ? "bg-[#ff8a7a] text-[#2a0905]" : "bg-[#9be7c0] text-[#04210f]"}>
                {counterText(c.kind, c.n, small)}
              </Chip>
            ))}
            {badges.map((k) => (
              <Chip key={k} className="bg-background/85 text-foreground/90">
                {BADGE[k]}
              </Chip>
            ))}
            {card.goaded && <Chip className="bg-[#ff8a7a] text-[#2a0905]">Goaded</Chip>}
            {card.ringBearer && <Chip className="bg-[#ffd76a] text-[#2a1c00]">Ring</Chip>}
            {card.note && <Chip className="max-w-full truncate bg-accent text-on-accent">{card.note}</Chip>}
          </span>
        )}
        {(card.power !== undefined || card.loyalty !== undefined) && (
          <span
            className={`absolute right-0 bottom-0 rounded-[0.35em] border border-black/40 px-[0.4em] text-[1.12em] leading-tight font-bold tabular-nums shadow-md ${
              card.damage > 0 ? "bg-[#ff8a7a] text-[#2a0905]" : card.grown === "up" ? "bg-[#9be7c0] text-[#04210f]" : card.grown === "down" ? "bg-[#ffc48a] text-[#2a1500]" : "bg-[#eef2fb] text-[#0b1020]"
            }`}
          >
            {card.loyalty ?? `${card.power}/${(card.toughness ?? 0) - card.damage}`}
          </span>
        )}
        {mark?.tag && (
          <span className="absolute inset-x-0 top-[42%] mx-auto w-fit max-w-[130%] truncate rounded-full px-[0.6em] py-px font-semibold text-[#04101f] shadow-lg" style={{ background: mark.tag.color ?? "var(--glow)" }}>
            {mark.tag.text}
          </span>
        )}
        {typeof mark?.picked === "number" && (
          <span className="absolute inset-0 m-auto flex size-6 items-center justify-center rounded-full bg-accent text-xs font-bold text-on-accent shadow-[0_0_14px_rgb(90_176_255/0.9)]">{mark.picked}</span>
        )}
      </span>
    </div>
  );
});

function Chip({ children, className }: { children: React.ReactNode; className: string }) {
  return <span className={`rounded-[0.3em] px-[0.35em] text-[0.88em] leading-[1.45] font-bold whitespace-nowrap shadow ${className}`}>{children}</span>;
}

/** A permanent in words, for screen readers. */
function describe(card: CardView): string {
  return [
    card.ids.length > 1 ? `${card.ids.length} ${card.name}` : card.name,
    card.power !== undefined ? `${card.power}/${card.toughness}` : undefined,
    card.loyalty !== undefined ? `loyalty ${card.loyalty}` : undefined,
    card.tapped ? "tapped" : undefined,
    card.attacking ? "attacking" : undefined,
    ...card.counters.map((c) => counterText(c.kind, c.n)),
  ]
    .filter(Boolean)
    .join(", ");
}
