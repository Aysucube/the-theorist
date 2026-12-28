"use client";

import { useCallback, useSyncExternalStore } from "react";
import type { CardDef, Color } from "@/lib/arena/types";
import { getImageStatus, subscribeImage } from "@/lib/image-loader";
import { ManaCost } from "../mana";
import { Sigil } from "../theme/sigil";
import { useTokenArt } from "./store";

const FRAMES: Record<Color, string> = { W: "#e9dfb6", U: "#5f9fd6", B: "#6b6070", R: "#d0705a", G: "#5da77a" };
function frame(colors: Color[]): string {
  if (colors.length === 0) return "#8b93a7";
  if (colors.length === 1) return FRAMES[colors[0]];
  return `linear-gradient(120deg, ${colors.map((c) => FRAMES[c]).join(", ")})`;
}

type Shown = Pick<CardDef, "name" | "image" | "typeLine" | "text" | "manaCost" | "colors"> & { power?: number; toughness?: number; token?: boolean };

/** A card's picture, or a plain drawn card until there is one (tokens Scryfall has no art for never get one). */
export function CardFace({ card, plain = false }: { card: Shown; /** Small on the table: leave out the text. */ plain?: boolean }) {
  const art = useTokenArt();
  const image = card.image ?? (card.token ? (art[`${card.name.toLowerCase()}|${card.power !== undefined ? `${card.power}/${card.toughness}` : ""}`] ?? art[card.name.toLowerCase()]) : undefined);
  const src = useCardImage(image);
  // eslint-disable-next-line @next/next/no-img-element
  if (src) return <img src={src} alt="" draggable={false} width={488} height={680} className="h-full w-full rounded-[inherit] object-cover" />;
  return (
    <span className="@container flex h-full w-full flex-col overflow-hidden rounded-[inherit] p-[4%] text-left text-[#0b1020]" style={{ background: frame(card.colors) }}>
      <span className="flex min-w-0 items-center justify-between gap-1 rounded-[3px] bg-white/75 px-[5%] py-[2%] text-[clamp(7px,9cqw,15px)] leading-tight font-semibold">
        <span className={plain ? "line-clamp-2" : "truncate"}>{card.name}</span>
        {!plain && <ManaCost cost={card.manaCost} />}
      </span>
      <span className="relative my-[4%] flex min-h-0 flex-1 items-center justify-center rounded-[3px] bg-[#0b1222]/80 text-white/50">
        <Sigil className="size-[70%] opacity-60" />
      </span>
      {!plain && (
        <span className="max-h-[42%] overflow-hidden rounded-[3px] bg-white/80 px-[5%] py-[3%] text-[clamp(7px,5.2cqw,12px)] leading-snug">
          <span className="block font-semibold">{card.typeLine}</span>
          <span className="whitespace-pre-line">{card.text}</span>
        </span>
      )}
    </span>
  );
}

function useCardImage(url: string | undefined): string | undefined {
  const subscribe = useCallback((notify: () => void) => (url ? subscribeImage(url, notify) : () => {}), [url]);
  const read = () => (url ? getImageStatus(url).src : undefined);
  return useSyncExternalStore(subscribe, read, () => undefined) ?? undefined;
}

/** The back every hidden card shows. */
export function CardBack() {
  return (
    <span className="arena-back flex h-full w-full items-center justify-center rounded-[inherit]">
      <Sigil className="size-[72%] text-accent/70" />
    </span>
  );
}
