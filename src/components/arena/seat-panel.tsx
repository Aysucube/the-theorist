"use client";

import NumberFlow from "@number-flow/react";
import { useState } from "react";
import type { SeatView } from "@/lib/arena/view";
import { scryfallImageAs } from "@/lib/scryfall-images";
import { Pip } from "../mana";
import { RetryingImage } from "../retrying-image";
import { hover } from "./hover";

export type PileZone = "library" | "graveyard" | "exile" | "command";
export const PILE_NAMES: Record<PileZone, string> = { library: "Library", graveyard: "Graveyard", exile: "Exile", command: "Command zone" };
const SHORT: Record<PileZone, string> = { library: "LIB", graveyard: "GY", exile: "EXILE", command: "CMD" };

/** A player's portrait, life and standing. It can be clicked when it's something to choose. */
export function SeatBadge({ seat, turnedOn, picked, tag, onPick, big = false }: { seat: SeatView; turnedOn: boolean; picked: boolean; tag?: string; onPick: (el: HTMLElement) => void; big?: boolean }) {
  const art = scryfallImageAs(seat.portrait, "art_crop");
  return (
    <button
      type="button"
      onClick={(e) => onPick(e.currentTarget)}
      data-player={seat.seat}
      data-can={turnedOn || undefined}
      data-picked={picked || undefined}
      data-lost={seat.lost || undefined}
      aria-label={`${seat.name}, ${seat.lost ? "out of the game" : `${seat.life} life`}${turnedOn ? ". Choose this player." : ""}`}
      className={`arena-seat relative flex min-w-0 items-center gap-2 rounded-xl text-left ${big ? "p-1.5 pr-3" : "p-1 pr-2"}`}
    >
      <span className={`relative shrink-0 overflow-hidden rounded-lg bg-subtle ${big ? "size-14" : "size-10"}`}>
        {art && <RetryingImage url={art} alt="" />}
        {seat.active && <span aria-hidden className="arena-turn absolute inset-0 rounded-[inherit]" />}
      </span>
      <span className="min-w-0">
        <span className="flex items-center gap-1 text-[11px] leading-tight font-medium text-foreground/80">
          <span className="truncate">{seat.name}</span>
          {seat.monarch && <Mark title="The monarch: draws an extra card at the end of their turn">♛</Mark>}
          {seat.initiative && <Mark title="Has the initiative">⚑</Mark>}
        </span>
        {seat.lost ? (
          <span className="block text-xs font-semibold text-[#ff8a7a]">Out</span>
        ) : (
          <span className="flex items-baseline gap-1.5">
            <Life life={seat.life} big={big} />
            {seat.poison > 0 && <Small title="Poison: ten is a loss">☠ {seat.poison}</Small>}
            {seat.marks.map((m) => (
              <Small key={m.kind} title={`${m.kind} counters`}>
                {m.kind === "energy" ? "⚡" : `${m.kind.slice(0, 3)} `}
                {m.n}
              </Small>
            ))}
          </span>
        )}
      </span>
      {tag && <span className="absolute -top-2 right-1 rounded-full bg-glow px-1.5 text-[10px] leading-4 font-bold text-on-accent">{tag}</span>}
    </button>
  );
}

/** Their life, with what just changed floating off it. */
function Life({ life, big }: { life: number; big: boolean }) {
  const [was, setWas] = useState(life);
  const [change, setChange] = useState<{ n: number; key: number }>({ n: 0, key: 0 });
  if (was !== life) {
    setWas(life);
    setChange((c) => ({ n: life - was, key: c.key + 1 }));
  }
  return (
    <span className="relative">
      <span className={`leading-none font-bold tabular-nums ${big ? "text-3xl" : "text-xl"} ${life <= 10 ? "text-[#ff8a7a]" : ""}`}>
        <NumberFlow value={life} />
      </span>
      {change.key > 0 && (
        <span key={change.key} aria-hidden className={`arena-float absolute -top-1 left-full ml-1 text-sm font-bold ${change.n < 0 ? "text-[#ff8a7a]" : "text-[#8ff0bd]"}`}>
          {change.n > 0 ? `+${change.n}` : change.n}
        </span>
      )}
    </span>
  );
}

function Mark({ children, title }: { children: React.ReactNode; title: string }) {
  return (
    <span title={title} className="text-[#ffd76a]">
      {children}
    </span>
  );
}
function Small({ children, title }: { children: React.ReactNode; title: string }) {
  return (
    <span title={title} className="text-[11px] font-semibold text-muted tabular-nums">
      {children}
    </span>
  );
}

/** Library, graveyard, exile and command zone with their counts; a click opens one. */
export function Piles({ seat, onOpen, onMenu }: { seat: SeatView; onOpen: (zone: PileZone) => void; onMenu?: (el: HTMLElement) => void }) {
  const counts: Record<PileZone, number> = { library: seat.library, graveyard: seat.graveyard.length, exile: seat.exile.length, command: seat.command.length };
  return (
    <div className="flex items-center gap-1">
      {!seat.you && (
        <span data-pile={`${seat.seat}:hand`} title={`${seat.hand} cards in hand`} className="arena-pile">
          <span className="text-muted">HAND</span> {seat.hand}
        </span>
      )}
      {(Object.keys(SHORT) as PileZone[]).map((zone) => {
        const cards = zone === "library" ? [] : seat[zone];
        const playable = cards.some((c) => c.plays.some((p) => !p.mana));
        return (
          <button
            key={zone}
            type="button"
            data-pile={`${seat.seat}:${zone}`}
            data-ready={playable || undefined}
            title={`${PILE_NAMES[zone]}: ${counts[zone]}`}
            disabled={zone === "library" && !seat.you}
            onClick={(e) => (zone === "library" ? onMenu?.(e.currentTarget) : onOpen(zone))}
            onPointerEnter={() => {
              const top = zone === "command" ? cards[0] : cards[cards.length - 1];
              if (top) hover({ card: top });
            }}
            className="arena-pile"
          >
            <span className="text-muted">{SHORT[zone]}</span> {counts[zone]}
          </button>
        );
      })}
    </div>
  );
}

/** Damage from commanders so far, the mana floating, the Ring and the dungeon. */
export function Extras({ seat }: { seat: SeatView }) {
  if (seat.commanderDamage.length === 0 && seat.pool.length === 0 && !seat.ring && !seat.room) return null;
  return (
    <div className="flex flex-wrap items-center gap-1.5 text-[10.5px] text-muted">
      {seat.commanderDamage.map((d) => (
        <span key={d.name} title={`Commander damage from ${d.name}: 21 is a loss`} className={`rounded-full border px-1.5 ${d.n >= 14 ? "border-[#ff8a7a]/60 text-[#ff8a7a]" : "border-line-strong"}`}>
          ⚔ {d.name.split(",")[0]} {d.n}/21
        </span>
      ))}
      {seat.pool.length > 0 && (
        <span className="flex items-center gap-0.5" title="Mana ready to spend this step">
          {seat.pool.flatMap(({ mana, n }) => Array.from({ length: Math.min(n, 6) }, (_, i) => <Pip key={`${mana}${i}`} symbol={mana} />))}
        </span>
      )}
      {seat.ring > 0 && <span title="How far the Ring has tempted them">Ring {seat.ring}</span>}
      {seat.room && <span className="truncate">{seat.room}</span>}
    </div>
  );
}
