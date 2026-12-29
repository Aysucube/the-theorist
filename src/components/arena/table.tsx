"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent, type PointerEvent } from "react";
import { createPortal } from "react-dom";
import { toast } from "sonner";
import { canMulligan } from "@/lib/arena";
import type { Seat } from "@/lib/arena/types";
import type { CardView, SeatView, TableView } from "@/lib/arena/view";
import { useAnswering, type Answering } from "./answering";
import { Arrows, type Arrow } from "./arrows";
import { Board } from "./board";
import { useFlights } from "./flights";
import { Hand, Leader } from "./hand";
import { hoveredNow } from "./hover";
import { GameOver, Help, OpeningHand, ZoneViewer } from "./overlays";
import type { Mark } from "./permanent";
import { PhaseStrip } from "./phase-strip";
import { Preview } from "./preview";
import { needsPanel, PromptPanel } from "./prompt";
import { ByHand, PromptBar } from "./prompt-bar";
import { GameLog, StackPanel } from "./rail";
import { Extras, Piles, SeatBadge, type PileZone } from "./seat-panel";
import { SEAT_COLORS, seatStyle } from "./seat-colors";
import { arena, useKeys, type Snapshot } from "./store";
import { playIt, TableMenu, type MenuAt, type Typed } from "./table-menu";
import { TableTools } from "./table-tools";
import { TypedDialog } from "./typed-dialog";

/** The whole table, over the rest of the app: three opponents across the top, you along the bottom, and the stack beside them. */
export function ArenaTable({ snapshot, onNew }: { snapshot: Snapshot; onNew: () => void }) {
  // The page behind mustn't scroll while the table is over it.
  useEffect(() => {
    const { overflow } = document.documentElement.style;
    document.documentElement.style.overflow = "hidden";
    return () => {
      document.documentElement.style.overflow = overflow;
    };
  }, []);
  return snapshot.view && createPortal(<Table key={snapshot.game} snapshot={snapshot} view={snapshot.view} onNew={onNew} />, document.body);
}

function Table({ snapshot, view, onNew }: { snapshot: Snapshot; view: TableView; onNew: () => void }) {
  const root = useRef<HTMLDivElement>(null);
  const sky = useRef<HTMLDivElement>(null);
  const { ask } = snapshot;
  const answering = useAnswering(ask, view);
  const [menu, setMenu] = useState<MenuAt | null>(null);
  const [typed, setTyped] = useState<Typed | null>(null);
  const [open, setOpen] = useState<{ seat: Seat; zone: PileZone } | null>(null);
  const [help, setHelp] = useState(false);
  /** Which of the end screens has been waved away. */
  const [looking, setLooking] = useState<"out" | "over" | null>(null);
  const [rail, setRail] = useState(false);
  useFlights(root, sky, snapshot);

  const you = view.seats.find((s) => s.you)!;
  const others = view.seats.filter((s) => !s.you);
  const panel = needsPanel(ask, snapshot.choices);
  const cards = useMemo(() => new Map(allCards(view, snapshot.choices).flatMap((c) => c.ids.map((id) => [id, c] as const))), [view, snapshot.choices]);
  const markOf = (card: CardView) => mark(card, snapshot, view, answering);

  /** What a click on a card does: answer what's being asked, or play it. */
  const onCard = useCallback(
    (card: CardView, el: HTMLElement, all: boolean) => {
      if (answering.click(card, all)) return;
      if (ask?.ask !== "priority") {
        if (!ask) toast("Wait for your turn to act, or press “Wait, let me act”.", { id: "arena-wait" });
        return;
      }
      const plays = card.plays.filter((p) => !p.mana);
      if (plays.length === 1 && (card.zone === "hand" || card.zone === "command")) playIt(plays[0]);
      else if (card.plays.length > 0) setMenu({ on: { card, playsOnly: true }, rect: el.getBoundingClientRect() });
      else if (card.controller === you.seat && card.zone === "hand") toast(`You can’t play ${card.name} right now.`, { id: "arena-cant", description: "Not enough mana, or not the right moment." });
      else setMenu({ on: { card }, rect: el.getBoundingClientRect() });
      setOpen(null);
    },
    [answering, ask, you.seat],
  );
  const onPlayer = (seat: SeatView, el: HTMLElement) => {
    if (answering.legal.has(`p${seat.seat}`) || ask?.ask === "attack") answering.clickPlayer(seat.seat);
    else setMenu({ on: { seat }, rect: el.getBoundingClientRect() });
  };

  /** Right-click: everything you could do with a card or a player, by hand too. */
  function onContextMenu(e: MouseEvent) {
    const at = e.target as HTMLElement;
    if (at.closest("input, textarea")) return;
    e.preventDefault();
    const rect = new DOMRect(e.clientX, e.clientY, 0, 0);
    const card = cards.get(Number(at.closest<HTMLElement>("[data-card]")?.dataset.card));
    const seat = view.seats.find((s) => String(s.seat) === at.closest<HTMLElement>("[data-player]")?.dataset.player);
    if (card) setMenu({ on: { card }, rect });
    else if (seat) setMenu({ on: { seat }, rect });
  }

  useKeys(
    useCallback(
      (key: string, e: KeyboardEvent) => {
        const stop = () => e.preventDefault();
        const on = document.activeElement;
        // Enter and Space still press whatever button has the focus, except a card, which they'd play by accident.
        const button = on instanceof HTMLButtonElement && !on.dataset.card && !on.dataset.player;
        if ((e.ctrlKey || e.metaKey) && key === "z") return (stop(), arena.undo());
        if (e.ctrlKey || e.metaKey || e.altKey) return;
        if (key === "escape") {
          if (help) setHelp(false);
          else if (open) setOpen(null);
          else if (ask && "canCancel" in ask && ask.canCancel) arena.answer({ cancel: true });
          else if (answering.picked.length + answering.attacks.size + answering.blocks.size > 0 || answering.blocker !== null) answering.clear();
          else if (snapshot.skip) arena.stopNext();
          return;
        }
        if (ask?.ask === "mulligan") {
          if (key === "m") {
            if (canMulligan(ask.rule, ask.taken)) arena.answer({ keep: false });
          }
          else if (key === "enter" && !button) arena.answer({ keep: true });
          return;
        }
        if (key === " " || key === "enter") {
          if (button || menu || open || help) return;
          stop();
          if (ask?.ask === "priority" && key === " ") arena.pass();
          else if (ask && ["targets", "cards", "attack", "block"].includes(ask.ask) && !panel && key === "enter") answering.confirm();
          return;
        }
        if (key === "e" && (!ask || ask.ask === "priority")) arena.pass(you.active ? "turn" : "mine");
        else if (key === "a" && ask?.ask === "attack") answering.everyone();
        else if (key === "f") arena.setFull(!snapshot.full);
        else if (key === "u") arena.undo();
        else if (key === "?") setHelp(true);
        else if (key === "t" || key === "x" || key === "k") {
          const at = hoveredNow();
          const card = at && "card" in at ? cards.get(at.card.id) : undefined;
          if (!card || card.zone !== "battlefield") return;
          if (key === "t") arena.manual({ m: "tap", ids: card.ids, tapped: !card.tapped });
          else if (key === "x") arena.manual({ m: "copy", id: card.id, n: 1 });
          else setTyped({ ask: "stack", card });
        }
      },
      [answering, ask, cards, help, menu, open, panel, snapshot.full, snapshot.skip, you.active],
    ),
  );

  const viewing = open && view.seats[open.seat];
  const source = ask && "source" in ask && ask.source !== undefined ? snapshot.names.get(ask.source) : undefined;
  return (
    <div
      ref={root}
      onContextMenu={onContextMenu}
      onPointerDown={(e: PointerEvent) => {
        // A long press on a phone selects text otherwise.
        if (e.pointerType === "touch") getSelection()?.removeAllRanges();
      }}
      data-stage={panel || undefined}
      className="arena-table fixed inset-0 z-50 grid grid-cols-1 overflow-hidden text-foreground select-none lg:grid-cols-[minmax(0,1fr)_17.5rem]"
    >
      <main className="grid min-h-0 min-w-0 grid-rows-[minmax(0,0.92fr)_auto_minmax(0,1fr)_auto_auto] gap-1.5 p-2">
        <h1 className="sr-only">Battle Arena</h1>
        <div className="arena-foes no-scrollbar grid min-h-0 gap-2 overflow-x-auto sm:overflow-visible" style={{ "--foes": others.map((s) => (s.lost ? "minmax(8rem, 0.32fr)" : "minmax(0, 1fr)")).join(" ") } as CSSProperties}>
          {others.map((s) => (
            <section key={s.seat} aria-label={s.name} data-lost={s.lost || undefined} data-active={s.active || undefined} style={seatStyle(s.seat)} className="arena-side flex min-h-0 min-w-0 flex-col gap-1.5 rounded-2xl p-1.5">
              <header className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
                <Badge seat={s} answering={answering} aiming={ask?.ask === "attack"} onPick={(el) => onPlayer(s, el)} />
                {!s.lost && <Piles seat={s} onOpen={(zone) => setOpen({ seat: s.seat, zone })} />}
              </header>
              {!s.lost && <Extras seat={s} />}
              <div className="min-h-0 flex-1">
                <Board seat={s} max={132} markOf={markOf} onCard={onCard} />
              </div>
            </section>
          ))}
        </div>

        <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
          <PhaseStrip view={view} />
          <TableTools snapshot={snapshot} onHelp={() => setHelp(true)} onNew={onNew} onRail={() => setRail(!rail)} />
        </div>

        <section aria-label="Your side" data-active={you.active || undefined} data-lost={you.lost || undefined} style={seatStyle(you.seat)} className="arena-side relative min-h-0 rounded-2xl p-1.5">
          <Board seat={you} max={168} markOf={markOf} onCard={onCard} />
        </section>

        <div className="flex min-h-11 items-center justify-center">
          <PromptBar snapshot={snapshot} view={view} answering={answering} panel={panel} source={source} />
        </div>

        <div className="grid grid-cols-[auto_minmax(0,1fr)_auto] grid-rows-[auto_clamp(7.5rem,17dvh,10rem)] items-end gap-x-2 gap-y-1.5 sm:h-[clamp(7.5rem,19dvh,11.5rem)] sm:grid-cols-[13rem_minmax(0,1fr)_13rem] sm:grid-rows-[minmax(0,1fr)]">
          <div className="flex flex-col items-start gap-1.5 pb-1" style={seatStyle(you.seat)}>
            <Extras seat={you} />
            <Badge seat={you} answering={answering} aiming={false} onPick={(el) => onPlayer(you, el)} big />
          </div>
          {/* On a phone the hand gets a row to itself, under everything else of yours. */}
          <div className="@container-size relative order-3 col-span-full h-full min-w-0 sm:order-none sm:col-span-1">
            <Hand cards={view.hand} markOf={markOf} onCard={onCard} />
          </div>
          <div className="contents flex-col items-end gap-1.5 sm:flex sm:pb-1">
            <div className="order-2 sm:order-none">
              <Leaders cards={you.command} markOf={markOf} onCard={onCard} />
            </div>
            <div className="order-1 justify-self-end pb-1 sm:order-none sm:pb-0">
              <Piles seat={you} onOpen={(zone) => setOpen({ seat: you.seat, zone })} onMenu={(el) => setMenu({ on: { seat: you }, rect: el.getBoundingClientRect() })} />
            </div>
          </div>
        </div>
      </main>

      {/* Choices that need room float over the table; what's left for you to do sits just above the question. */}
      <div className={`pointer-events-none absolute inset-x-0 z-[53] flex flex-col items-center gap-2 px-3 lg:right-[17.5rem] ${panel ? "top-3 bottom-3 justify-center" : "bottom-[calc(clamp(7.5rem,17dvh,10rem)+10.5rem)] sm:bottom-[calc(clamp(7.5rem,19dvh,11.5rem)+4.2rem)]"}`}>
        <div className="pointer-events-auto flex max-h-full min-h-0 max-w-full flex-col items-center gap-2">
          <ByHand snapshot={snapshot} />
          {panel && ask && <PromptPanel key={`${snapshot.game}-${"text" in ask ? ask.text : ask.ask}-${snapshot.choices.map((c) => c.id).join()}`} ask={ask} choices={snapshot.choices} answering={answering} sourceName={source} />}
        </div>
      </div>

      <aside data-open={rail || undefined} className="arena-rail flex min-h-0 flex-col gap-3 border-l border-line bg-surface/70 p-3">
        <button type="button" className="btn btn-secondary btn-xs self-end lg:hidden" onClick={() => setRail(false)}>
          Close
        </button>
        <Preview />
        {view.stack.length > 0 && (
          <StackPanel stack={view.stack} names={view.seats.map((s) => (s.you ? "You" : s.name))} legal={answering.legal} picked={new Set(answering.picked)} onPick={answering.toggle} />
        )}
        <GameLog log={snapshot.log} />
      </aside>

      <Arrows root={root} arrows={useArrows(view, answering, ask?.ask)} />
      {viewing && open && <ZoneViewer seat={viewing} zone={open.zone} onClose={() => setOpen(null)} onCard={(card, el) => onCard(card, el, false)} />}
      <div ref={sky} aria-hidden className="pointer-events-none fixed inset-0 z-[55]" />
      {ask?.ask === "mulligan" && <OpeningHand hand={view.hand} taken={ask.taken} rule={ask.rule} />}
      {(view.over || you.lost) && looking !== (view.over ? "over" : "out") && <GameOver view={view} onNew={onNew} onLook={() => setLooking(view.over ? "over" : "out")} />}
      {help && <Help onClose={() => setHelp(false)} />}
      {typed && <TypedDialog typed={typed} onClose={() => setTyped(null)} />}
      <TableMenu at={menu} seats={view.seats} onClose={() => setMenu(null)} onType={setTyped} />
    </div>
  );
}

function Badge({ seat, answering, aiming, onPick, big }: { seat: SeatView; answering: Answering; aiming: boolean; onPick: (el: HTMLElement) => void; big?: boolean }) {
  const key = `p${seat.seat}`;
  const at = answering.picked.indexOf(key);
  const coming = [...answering.attacks.values()].filter((a) => a.to === seat.seat && a.walker === undefined).length;
  return (
    <SeatBadge
      seat={seat}
      big={big}
      turnedOn={answering.legal.has(key) || (aiming && !seat.lost)}
      picked={at >= 0 || (aiming && answering.aim.to === seat.seat && answering.aim.walker === undefined)}
      tag={coming > 0 ? `${coming} attacking` : at >= 0 && answering.max > 1 ? String(at + 1) : undefined}
      onPick={onPick}
    />
  );
}

/** Your commander, waiting in the command zone. */
function Leaders({ cards, markOf, onCard }: { cards: CardView[]; markOf: (card: CardView) => Mark | undefined; onCard: (card: CardView, el: HTMLElement, all: boolean) => void }) {
  const leaders = cards.filter((c) => c.commander);
  if (leaders.length === 0) return null;
  return (
    <ul className="flex gap-1.5">
      {leaders.map((card) => (
        <li key={card.id}>
          <Leader card={card} mark={markOf(card)} onCard={onCard} />
        </li>
      ))}
    </ul>
  );
}

function allCards(view: TableView, choices: CardView[]): CardView[] {
  const field = view.seats.flatMap((s) => [...s.creatures, ...s.others, ...s.lands, ...s.graveyard, ...s.exile, ...s.command]);
  return [...choices, ...field, ...field.flatMap((c) => c.attachments), ...view.hand];
}

/** How a card stands out right now, for what's being asked or what you could do with it. */
function mark(card: CardView, { ask }: Snapshot, view: TableView, a: Answering): Mark | undefined {
  const name = (seat: Seat) => view.seats[seat].name;
  if (ask?.ask === "attack") {
    const going = card.ids.flatMap((id) => a.attacks.get(id) ?? []);
    if (going.length > 0) return { can: true, picked: true, tag: { text: `${going.length > 1 ? `${going.length} ` : ""}→ ${name(going[0].to)}`, color: SEAT_COLORS[going[0].to] } };
    if (card.id === a.aim.walker) return { can: true, picked: true };
    return { can: card.ids.some((id) => a.legal.has(`o${id}`)) };
  }
  if (ask?.ask === "block") {
    const blocks = card.ids.filter((id) => a.blocks.has(id));
    return { can: card.ids.some((id) => a.legal.has(`o${id}`)), picked: blocks.length > 0 || (a.blocker !== null && card.ids.includes(a.blocker)) || undefined, tag: blocks.length > 0 ? { text: "Blocking" } : undefined };
  }
  if (ask?.ask === "targets" || ask?.ask === "cards") {
    const at = card.ids.map((id) => a.picked.indexOf(`o${id}`)).filter((i) => i >= 0);
    return { can: card.ids.some((id) => a.legal.has(`o${id}`)), picked: at.length > 0 ? (card.ids.length > 1 ? at.length : a.max > 1 ? at[0] + 1 : true) : undefined };
  }
  if (ask?.ask === "priority" && card.plays.some((p) => !p.mana)) return { ready: true };
  return undefined;
}

function useArrows(view: TableView, answering: Answering, asking: string | undefined): Arrow[] {
  const { attacks, blocks } = answering;
  return useMemo(() => {
    const out: Arrow[] = [];
    const top = view.stack[0];
    for (const t of top?.targets ?? []) {
      const to = t.obj !== undefined ? { card: t.obj } : t.player !== undefined ? { player: t.player } : t.stack !== undefined ? { stack: t.stack } : undefined;
      if (to) out.push({ from: { stack: top.id }, to, color: SEAT_COLORS[top.controller] });
    }
    for (const seat of view.seats) {
      for (const c of [...seat.creatures, ...seat.others]) {
        if (c.attacking) out.push({ from: { card: c.id }, to: c.attacking.walker !== undefined ? { card: c.attacking.walker } : { player: c.attacking.to }, color: SEAT_COLORS[seat.seat] });
        if (c.blocking !== undefined) out.push({ from: { card: c.id }, to: { card: c.blocking }, color: "#eef2fb" });
      }
    }
    if (asking === "attack") for (const [id, at] of attacks) out.push({ from: { card: id }, to: at.walker !== undefined ? { card: at.walker } : { player: at.to }, color: SEAT_COLORS[at.to], draft: true });
    if (asking === "block") for (const [blocker, attacker] of blocks) out.push({ from: { card: blocker }, to: { card: attacker }, color: "#eef2fb", draft: true });
    // A horde attacking the same way is one thick idea, not forty lines.
    return out.length > 24 ? out.slice(0, 24) : out;
  }, [view, attacks, blocks, asking]);
}
