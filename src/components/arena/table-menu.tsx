"use client";

import { Menu } from "@base-ui/react/menu";
import type { ReactNode } from "react";
import { toast } from "sonner";
import type { Manual, Zone } from "@/lib/arena/types";
import type { CardView, Play, SeatView } from "@/lib/arena/view";
import { RulesText } from "./rules-text";
import { arena } from "./store";

/** What a menu was opened on, and where. `plays` alone is what a click shows; a right-click has everything. */
export interface MenuAt {
  on: { card: CardView; playsOnly?: boolean } | { seat: SeatView };
  rect: DOMRect;
}
/** Something the menu needs typed in. */
export type Typed = { ask: "note" | "stack"; card: CardView } | { ask: "token" } | { ask: "counter"; card: CardView } | { ask: "life"; seat: SeatView };

const byHand = (op: Manual) => {
  if (arena.manual(op) === "soon") toast("That will happen as soon as you have priority.");
};

/** The menu for a card or a player: what the rules let you do, then anything at all by hand. */
export function TableMenu({ at, seats, onClose, onType }: { at: MenuAt | null; seats: SeatView[]; onClose: () => void; onType: (typed: Typed) => void }) {
  return (
    <Menu.Root open={at !== null} onOpenChange={(open) => !open && onClose()} modal={false}>
      <Menu.Portal>
        <Menu.Positioner anchor={at ? { getBoundingClientRect: () => at.rect } : undefined} side="top" align="start" sideOffset={6} collisionPadding={8} className="z-[70] outline-none">
          <Menu.Popup className="menu-popup max-h-[min(70dvh,30rem)] max-w-80 overflow-y-auto">
            {at && ("card" in at.on ? <CardItems card={at.on.card} playsOnly={at.on.playsOnly} seats={seats} onType={onType} /> : <SeatItems seat={at.on.seat} onType={onType} />)}
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  );
}

function Item({ children, onClick, hint }: { children: ReactNode; onClick: () => void; hint?: string }) {
  return (
    <Menu.Item className="menu-item" onClick={onClick}>
      <span className="min-w-0">{children}</span>
      {hint && <kbd className="shrink-0 text-[10px] text-muted">{hint}</kbd>}
    </Menu.Item>
  );
}
function Sub({ label, children }: { label: string; children: ReactNode }) {
  return (
    <Menu.SubmenuRoot>
      <Menu.SubmenuTrigger className="menu-item">
        {label} <span className="text-muted">›</span>
      </Menu.SubmenuTrigger>
      <Menu.Portal>
        <Menu.Positioner sideOffset={2} alignOffset={-4} collisionPadding={8} className="z-[71] outline-none">
          <Menu.Popup className="menu-popup max-h-[60dvh] overflow-y-auto">{children}</Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.SubmenuRoot>
  );
}
const Heading = ({ children }: { children: ReactNode }) => <p className="px-2.5 pt-1.5 pb-1 text-[10.5px] font-medium text-muted">{children}</p>;

export function playIt(play: Play) {
  arena.act(play.action);
}

function CardItems({ card, playsOnly, seats, onType }: { card: CardView; playsOnly?: boolean; seats: SeatView[]; onType: (typed: Typed) => void }) {
  const onTable = card.zone === "battlefield";
  const plays = [...card.plays].sort((a, b) => Number(a.mana ?? false) - Number(b.mana ?? false));
  const go = (to: Zone, pos?: "top" | "bottom") => byHand({ m: "move", ids: [card.id], to, pos });
  return (
    <>
      <Heading>{card.name}</Heading>
      {plays.map((play, i) => (
        <Item key={i} onClick={() => playIt(play)}>
          <span className={`line-clamp-3 leading-snug ${play.mana ? "" : "font-medium text-glow"}`}>
            <RulesText text={play.label} />
          </span>
        </Item>
      ))}
      {!playsOnly && (
        <>
          {plays.length > 0 && <div className="menu-separator" />}
          <Heading>By hand</Heading>
          {onTable && (
            <>
              <Item hint="T" onClick={() => byHand({ m: "tap", ids: card.ids, tapped: !card.tapped })}>
                {card.tapped ? "Untap" : "Tap"}
              </Item>
              <Sub label="Counters">
                <Item onClick={() => byHand({ m: "counters", id: card.id, kind: "+1/+1", n: 1 })}>Add +1/+1</Item>
                <Item onClick={() => byHand({ m: "counters", id: card.id, kind: "-1/-1", n: 1 })}>Add -1/-1</Item>
                {card.loyalty !== undefined && <Item onClick={() => byHand({ m: "counters", id: card.id, kind: "loyalty", n: 1 })}>Add loyalty</Item>}
                {card.loyalty !== undefined && <Item onClick={() => byHand({ m: "counters", id: card.id, kind: "loyalty", n: -1 })}>Remove loyalty</Item>}
                {card.counters.map((c) => (
                  <Item key={c.kind} onClick={() => byHand({ m: "counters", id: card.id, kind: c.kind, n: -1 })}>
                    Remove {c.kind}
                  </Item>
                ))}
                <Item onClick={() => onType({ ask: "counter", card })}>Another kind…</Item>
              </Sub>
              <Sub label="Power and toughness">
                {[
                  [1, 1],
                  [2, 2],
                  [3, 3],
                  [-1, -1],
                  [-2, -2],
                ].map(([p, t]) => (
                  <Item key={p} onClick={() => byHand({ m: "pt", id: card.id, p, t })}>
                    {p > 0 ? "+" : ""}
                    {p}/{t > 0 ? "+" : ""}
                    {t} this turn
                  </Item>
                ))}
              </Sub>
              <Sub label="Give it">
                {["flying", "trample", "haste", "lifelink", "deathtouch", "first strike", "double strike", "vigilance", "menace", "reach", "hexproof", "indestructible"].map((kw) => (
                  <Item key={kw} onClick={() => byHand({ m: "kw", id: card.id, kw })}>
                    {kw[0].toUpperCase() + kw.slice(1)} this turn
                  </Item>
                ))}
              </Sub>
              <Item hint="X" onClick={() => byHand({ m: "copy", id: card.id, n: 1 })}>
                Make a token copy
              </Item>
              <Sub label="Give control to">
                {seats
                  .filter((s) => !s.lost && s.seat !== card.controller)
                  .map((s) => (
                    <Item key={s.seat} onClick={() => byHand({ m: "control", id: card.id, seat: s.seat })}>
                      {s.name}
                    </Item>
                  ))}
              </Sub>
              <Item hint="K" onClick={() => onType({ ask: "stack", card })}>
                Put an ability on the stack…
              </Item>
              <Item onClick={() => onType({ ask: "note", card })}>{card.note ? "Change its note…" : "Write a note on it…"}</Item>
            </>
          )}
          <Sub label="Move to">
            {!onTable && <Item onClick={() => go("battlefield")}>Battlefield</Item>}
            {card.zone !== "hand" && <Item onClick={() => go("hand")}>Hand</Item>}
            {card.zone !== "graveyard" && <Item onClick={() => go("graveyard")}>Graveyard</Item>}
            {card.zone !== "exile" && <Item onClick={() => go("exile")}>Exile</Item>}
            <Item onClick={() => go("library", "top")}>Top of library</Item>
            <Item onClick={() => go("library", "bottom")}>Bottom of library</Item>
            {card.commander && card.zone !== "command" && <Item onClick={() => go("command")}>Command zone</Item>}
          </Sub>
        </>
      )}
    </>
  );
}

function SeatItems({ seat, onType }: { seat: SeatView; onType: (typed: Typed) => void }) {
  const s = seat.seat;
  return (
    <>
      <Heading>{seat.name}, by hand</Heading>
      <Sub label="Life">
        {[1, 5, -1, -5].map((n) => (
          <Item key={n} onClick={() => byHand({ m: "life", seat: s, n })}>
            {n > 0 ? `Gain ${n}` : `Lose ${-n}`}
          </Item>
        ))}
        <Item onClick={() => onType({ ask: "life", seat })}>Set it to…</Item>
      </Sub>
      <Sub label="Poison">
        <Item onClick={() => byHand({ m: "poison", seat: s, n: 1 })}>Add one</Item>
        <Item onClick={() => byHand({ m: "poison", seat: s, n: -1 })}>Remove one</Item>
      </Sub>
      <Item onClick={() => byHand({ m: "draw", seat: s, n: 1 })}>Draw a card</Item>
      <Item onClick={() => byHand({ m: "mill", seat: s, n: 1 })}>Mill a card</Item>
      <Item onClick={() => byHand({ m: "shuffle", seat: s })}>Shuffle the library</Item>
      <Item onClick={() => byHand({ m: "monarch", seat: s })}>Make them the monarch</Item>
      {seat.you && (
        <>
          <div className="menu-separator" />
          <Item onClick={() => byHand({ m: "scry", n: 1 })}>Scry 1</Item>
          <Sub label="Search your library">
            <Item onClick={() => byHand({ m: "search", to: "hand" })}>To your hand</Item>
            <Item onClick={() => byHand({ m: "search", to: "battlefield" })}>Onto the battlefield</Item>
            <Item onClick={() => byHand({ m: "search", to: "battlefield", tapped: true })}>Onto the battlefield tapped</Item>
            <Item onClick={() => byHand({ m: "search", to: "graveyard" })}>Into your graveyard</Item>
            <Item onClick={() => byHand({ m: "search", to: "top" })}>To the top</Item>
          </Sub>
          <Sub label="Add mana">
            {(["W", "U", "B", "R", "G", "C"] as const).map((c) => (
              <Item key={c} onClick={() => byHand({ m: "mana", add: { [c]: 1 } })}>
                <RulesText text={`{${c}}`} />
              </Item>
            ))}
          </Sub>
          <Item onClick={() => onType({ ask: "token" })}>Make a token…</Item>
        </>
      )}
    </>
  );
}
