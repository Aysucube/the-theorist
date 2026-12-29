"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { canMulligan, putBack } from "@/lib/arena";
import type { Mulligan } from "@/lib/arena/types";
import type { CardView, SeatView, TableView } from "@/lib/arena/view";
import { Sigil } from "../theme/sigil";
import { CardFace } from "./card-face";
import { hover } from "./hover";
import { PILE_NAMES, type PileZone } from "./seat-panel";
import { SEAT_COLORS } from "./seat-colors";
import { arena } from "./store";

/** Your opening hand, to keep or send back. The first mulligan is free, as in Commander, and at a friendly table so are the rest. */
export function OpeningHand({ hand, taken, rule }: { hand: CardView[]; taken: number; rule: Mulligan }) {
  const lands = hand.filter((c) => /\bLand\b/.test(c.typeLine)).length;
  const back = putBack(rule, taken);
  const free = putBack(rule, taken + 1) === 0;
  return (
    <div className="absolute inset-0 z-[56] flex flex-col items-center justify-center gap-6 bg-background/80 p-4 backdrop-blur-sm lg:right-[17.5rem]">
      <div className="text-center">
        <h2 className="text-2xl font-semibold tracking-[-0.03em]">Your opening hand</h2>
        <p className="mt-1 text-sm text-muted">
          {lands} {lands === 1 ? "land" : "lands"} and {hand.length - lands} spells.
          {back > 0 && ` Keep it and ${back === 1 ? "one card goes" : `${back} cards go`} to the bottom.`}
        </p>
      </div>
      <ul key={taken} className="flex max-w-full flex-wrap justify-center gap-2.5 overflow-y-auto">
        {hand.map((card, i) => (
          <li key={card.id} className="arena-dealt w-[clamp(5.5rem,10vw,10.5rem)]" style={{ animationDelay: `${i * 55}ms` }}>
            <div className="aspect-[488/680] rounded-[4.75%] shadow-[0_14px_36px_-14px_rgb(0_0_0/0.9)]" onPointerEnter={() => hover({ card })}>
              <CardFace card={card} />
            </div>
          </li>
        ))}
      </ul>
      <div className="flex gap-3">
        <button type="button" className="btn btn-secondary btn-lg" onClick={() => arena.answer({ keep: false })} disabled={!canMulligan(rule, taken)}>
          Mulligan <kbd className="font-sans text-[11px] text-muted">{free ? "M · free" : "M"}</kbd>
        </button>
        <button type="button" autoFocus className="btn btn-primary btn-lg" onClick={() => arena.answer({ keep: true })}>
          Keep hand <kbd className="font-sans text-[11px] opacity-60">Enter</kbd>
        </button>
      </div>
    </div>
  );
}

/** Everything in someone's graveyard, exile or command zone. */
export function ZoneViewer({ seat, zone, onCard, onClose, children }: { seat: SeatView; zone: PileZone; onCard: (card: CardView, el: HTMLElement) => void; onClose: () => void; children?: ReactNode }) {
  const cards = zone === "library" ? [] : seat[zone];
  return (
    <div className="absolute inset-0 z-[54] flex items-center justify-center bg-background/65 p-4" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <section role="dialog" aria-label={`${seat.name}: ${PILE_NAMES[zone]}`} className="pop-in surface flex max-h-full w-full max-w-3xl flex-col gap-3 p-4">
        <header className="flex items-center justify-between gap-4">
          <h2 className="text-[15px] font-semibold">
            <span style={{ color: SEAT_COLORS[seat.seat] }}>{seat.name}</span> · {PILE_NAMES[zone]} <span className="font-normal text-muted">{cards.length}</span>
          </h2>
          <button type="button" autoFocus className="btn btn-ghost btn-xs text-muted" onClick={onClose}>
            Close
          </button>
        </header>
        {cards.length === 0 ? (
          <p className="py-8 text-center text-sm text-muted">Nothing there.</p>
        ) : (
          <ul className="grid min-h-0 grid-cols-[repeat(auto-fill,minmax(7rem,1fr))] gap-2.5 overflow-y-auto p-1">
            {/* The newest on top. */}
            {[...cards].reverse().map((card) => (
              <li key={card.id}>
                <button
                  type="button"
                  data-card={card.id}
                  data-ready={card.plays.some((p) => !p.mana) || undefined}
                  aria-label={card.name}
                  onPointerEnter={() => hover({ card })}
                  onClick={(e) => onCard(card, e.currentTarget)}
                  className="arena-card block aspect-[488/680] w-full rounded-[4.75%]"
                >
                  <CardFace card={card} />
                </button>
              </li>
            ))}
          </ul>
        )}
        {children}
      </section>
    </div>
  );
}

/** The end of the game, or of your part in it. */
export function GameOver({ view, onNew, onLook }: { view: TableView; onNew: () => void; onLook: () => void }) {
  const winner = view.winner === null ? undefined : view.seats[view.winner];
  const you = view.seats.find((s) => s.you);
  const title = !view.over ? "You’re out" : !winner ? "It’s a draw" : winner.you ? "You win!" : `${winner.name} wins`;
  return (
    <div className="absolute inset-0 z-[57] flex items-center justify-center bg-background/75 p-4 backdrop-blur-sm">
      <section role="dialog" aria-label={title} className="pop-in relative flex w-full max-w-md flex-col items-center gap-4 overflow-hidden rounded-3xl border border-line-strong bg-surface px-6 py-10 text-center shadow-[0_0_80px_-20px_rgb(90_176_255/0.7)]">
        <Sigil turn className="pointer-events-none absolute -top-24 size-80 text-accent opacity-20" />
        <p className="eyebrow">Turn {view.turn}</p>
        <h2 className="text-4xl font-semibold tracking-[-0.04em]">{title}</h2>
        {!winner?.you && you?.lostHow && <p className="text-sm text-muted">{you.lostHow.charAt(0).toUpperCase() + you.lostHow.slice(1)}.</p>}
        <div className="mt-2 flex flex-wrap justify-center gap-2">
          <button type="button" autoFocus className="btn btn-primary" onClick={onNew}>
            {view.over ? "Play again" : "New game"}
          </button>
          <button type="button" className="btn btn-secondary" onClick={onLook}>
            {view.over ? "Look at the table" : "Watch the rest"}
          </button>
          {arena.get().canUndo && (
            <button type="button" className="btn btn-ghost" onClick={() => arena.undo()}>
              Undo
            </button>
          )}
        </div>
      </section>
    </div>
  );
}

const KEYS: [string, string][] = [
  ["Space", "Pass, or let the top of the stack happen"],
  ["Enter", "Confirm what you’ve chosen"],
  ["1 – 9", "Choose an option from a list"],
  ["E", "End your turn, or pass until it’s yours"],
  ["Esc", "Cancel, or close what’s open"],
  ["A", "Attack with everything"],
  ["Ctrl Z", "Undo your last move"],
  ["F", "Full control: ask me every time"],
  ["T", "Tap or untap the card you’re pointing at"],
  ["X", "Make a token copy of it"],
  ["K", "Put an ability of it on the stack"],
  ["Shift click", "Take the whole pile"],
];

/** How the table works, for a first game. */
export function Help({ onClose }: { onClose: () => void }) {
  const box = useRef<HTMLElement>(null);
  useEffect(() => box.current?.focus(), []);
  return (
    <div className="absolute inset-0 z-[58] flex items-center justify-center bg-background/70 p-4" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <section ref={box} tabIndex={-1} role="dialog" aria-label="How to play here" className="pop-in surface flex max-h-full w-full max-w-2xl flex-col gap-4 overflow-y-auto p-6 text-sm leading-relaxed outline-none">
        <h2 className="text-lg font-semibold">How this table works</h2>
        <ul className="flex list-disc flex-col gap-1.5 pl-5 text-foreground/85">
          <li>Glowing cards are ones you can play or use right now. Click one, or drag it up from your hand. Mana is paid for you, from the lands you’ll miss least.</li>
          <li>Spells and abilities go on the stack. Everyone gets a chance to answer, and the last one added happens first.</li>
          <li>Triggers go off by themselves. You’re asked only when there’s a choice to make.</li>
          <li>You’re asked to act in the steps with a lit dot, and whenever something you could answer is on the stack. Click a step to change its dot.</li>
          <li>A few cards have a part the table can’t carry out. It tells you, in orange: right-click any card or player to do it by hand.</li>
        </ul>
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-[13px]">
          {KEYS.map(([key, what]) => (
            <div key={key} className="contents">
              <dt>
                <kbd className="rounded-md border border-line-strong bg-subtle px-1.5 py-0.5 font-sans text-[11px]">{key}</kbd>
              </dt>
              <dd className="text-muted">{what}</dd>
            </div>
          ))}
        </dl>
        <button type="button" className="btn btn-primary self-start" onClick={onClose}>
          Got it
        </button>
      </section>
    </div>
  );
}
