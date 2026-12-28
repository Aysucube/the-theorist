"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import type { Answer, Ask } from "@/lib/arena/types";
import type { CardView } from "@/lib/arena/view";
import { askedOfYou } from "@/lib/arena/wording";
import { Pip } from "../mana";
import type { Answering } from "./answering";
import { CardFace } from "./card-face";
import { hover } from "./hover";
import { RulesText } from "./rules-text";
import { arena, useKeys } from "./store";

const COLOR_PIPS: Record<string, string> = { White: "W", Blue: "U", Black: "B", Red: "R", Green: "G", Colorless: "C" };

/** Whether a question opens a panel over the table, rather than being answered on it. */
export const needsPanel = (ask: Ask | null, choices: CardView[]): boolean => ask !== null && (["option", "number", "order", "arrange"].includes(ask.ask) || choices.length > 0);

/** Questions that need more room than a line: choosing modes, colors and numbers, searching a library, ordering cards. */
export function PromptPanel({ ask, choices, answering, sourceName }: { ask: Ask; choices: CardView[]; answering: Answering; sourceName?: string }) {
  // Out of the way for a moment, to look at the table before deciding.
  const [aside, setAside] = useState(false);
  // The panel takes the focus, not its first answer: Space meant for passing mustn't choose something.
  const panel = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!panel.current?.contains(document.activeElement)) panel.current?.focus();
  }, [aside]);
  useKeys((key) => {
    const at = Number(key) - 1;
    if (!aside && ask.ask === "option" && at >= 0 && at < ask.options.length) send({ option: at });
  });
  if (aside) {
    return (
      <button type="button" onClick={() => setAside(false)} className="btn btn-primary pop-in">
        Back to the choice
      </button>
    );
  }
  return (
    <section
      ref={panel}
      tabIndex={-1}
      role="dialog"
      aria-label="Your choice"
      className="pop-in flex max-h-full w-full max-w-3xl flex-col gap-3 rounded-2xl border border-line-strong bg-surface/97 p-4 outline-none shadow-[0_24px_70px_-20px_rgb(0_0_0/0.9),0_0_44px_-16px_rgb(90_176_255/0.5)] backdrop-blur"
    >
      <header className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          {sourceName && <p className="eyebrow truncate">{sourceName}</p>}
          <h2 className="text-[15px] leading-snug font-semibold text-balance">
            <RulesText text={"text" in ask ? askedOfYou(ask.text, sourceName) : titleFor(ask)} />
          </h2>
        </div>
        <button type="button" onClick={() => setAside(true)} className="btn btn-ghost btn-xs shrink-0 text-muted">
          See the table
        </button>
      </header>
      {ask.ask === "option" && <Options ask={ask} />}
      {ask.ask === "number" && <NumberChoice key={ask.text} ask={ask} />}
      {ask.ask === "order" && <Order ask={ask} />}
      {ask.ask === "arrange" && <Arrange ask={ask} cards={choices} />}
      {(ask.ask === "cards" || ask.ask === "targets") && <Pick ask={ask} cards={choices} answering={answering} />}
    </section>
  );
}

const titleFor = (ask: Ask) => (ask.ask === "order" ? "These go off together. Which should happen first?" : "Your choice");
const send = (answer: Answer) => arena.answer(answer);

function Options({ ask }: { ask: Extract<Ask, { ask: "option" }> }) {
  const pips = ask.purpose === "color";
  const long = !pips && ask.options.some((o) => o.length > 26);
  return (
    <div className="min-h-0 overflow-y-auto">
      <div className={long ? "flex flex-col gap-1.5" : "flex flex-wrap gap-2"}>
        {ask.options.map((option, i) => (
          <button
            key={i}
            type="button"
            onClick={() => send({ option: i })}
            className={long ? "rounded-xl border border-line-strong bg-subtle/60 px-3.5 py-2.5 text-left text-[13px] leading-snug transition-colors duration-150 hover:border-accent/60 hover:bg-accent/10" : `btn ${i === 0 && ask.purpose === "yesno" ? "btn-primary" : "btn-secondary"}`}
          >
            {pips && COLOR_PIPS[option] && <Pip symbol={COLOR_PIPS[option]} />}
            <span>
              <RulesText text={option} />
            </span>
            {i < 9 && <kbd className="ml-1.5 hidden font-sans text-[10px] opacity-55 lg:inline">{i + 1}</kbd>}
          </button>
        ))}
        {ask.canCancel && <Cancel />}
      </div>
    </div>
  );
}

function NumberChoice({ ask }: { ask: Extract<Ask, { ask: "number" }> }) {
  const [n, setN] = useState(ask.best ?? ask.max);
  const clamp = (v: number) => Math.max(ask.min, Math.min(ask.max, v));
  return (
    <form
      className="flex flex-wrap items-center gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        send({ number: n });
      }}
    >
      <button type="button" className="btn btn-secondary px-3" onClick={() => setN(clamp(n - 1))} disabled={n <= ask.min} aria-label="One less">
        −
      </button>
      <output className="min-w-10 text-center text-2xl font-bold tabular-nums">{n}</output>
      <button type="button" className="btn btn-secondary px-3" onClick={() => setN(clamp(n + 1))} disabled={n >= ask.max} aria-label="One more">
        +
      </button>
      {ask.max - ask.min > 2 && <input type="range" min={ask.min} max={ask.max} value={n} onChange={(e) => setN(Number(e.target.value))} aria-label="How many" className="min-w-40 flex-1 accent-[var(--accent)]" />}
      <button type="submit" autoFocus className="btn btn-primary">
        Choose {n}
      </button>
      {ask.canCancel && <Cancel />}
    </form>
  );
}

const move = <T,>(list: T[], from: number, to: number): T[] => {
  const next = [...list];
  next.splice(to, 0, ...next.splice(from, 1));
  return next;
};

/** Triggers that went off together: shown in the order they'll happen, which is the reverse of how they go on the stack. */
function Order({ ask }: { ask: Extract<Ask, { ask: "order" }> }) {
  const [order, setOrder] = useState(() => ask.items.map((_, i) => i));
  return (
    <>
      <ol className="flex min-h-0 flex-col gap-1.5 overflow-y-auto">
        {order.map((item, at) => (
          <li key={item} className="flex items-center gap-2 rounded-xl border border-line-strong bg-subtle/60 p-2 text-[12.5px] leading-snug">
            <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-accent/15 text-xs font-bold text-accent">{at + 1}</span>
            <span className="min-w-0 flex-1">
              <b className="mr-1.5 font-semibold">{ask.items[item].name}</b>
              <RulesText text={ask.items[item].text.replace(/~/g, "it")} />
            </span>
            <button type="button" className="btn btn-ghost btn-xs" disabled={at === 0} onClick={() => setOrder(move(order, at, at - 1))} aria-label="Sooner">
              ↑
            </button>
            <button type="button" className="btn btn-ghost btn-xs" disabled={at === order.length - 1} onClick={() => setOrder(move(order, at, at + 1))} aria-label="Later">
              ↓
            </button>
          </li>
        ))}
      </ol>
      <div className="flex items-center gap-3">
        <button type="button" autoFocus className="btn btn-primary" onClick={() => send({ order: [...order].reverse() })}>
          In this order
        </button>
        <p className="text-xs text-muted">The last one put on the stack happens first; that’s worked out for you. This order is kept for the rest of the game.</p>
      </div>
    </>
  );
}

/** Scry, surveil and cards put back on top: each stays (in order) or goes. */
function Arrange({ ask, cards }: { ask: Extract<Ask, { ask: "arrange" }>; cards: CardView[] }) {
  const [top, setTop] = useState(ask.ids);
  const [away, setAway] = useState<number[]>([]);
  const at = new Map(cards.map((c) => [c.id, c]));
  const gone = ask.surveil ? "Graveyard" : "Bottom";
  const show = (id: number, children: ReactNode) => {
    const card = at.get(id);
    return (
      card && (
        <li key={id} className="flex w-[7.2rem] shrink-0 flex-col gap-1.5">
          <div className="aspect-[488/680] w-full rounded-[4.75%]" onPointerEnter={() => hover({ card })}>
            <CardFace card={card} />
          </div>
          <div className="flex justify-center gap-1">{children}</div>
        </li>
      )
    );
  };
  return (
    <>
      <div className="flex min-h-0 gap-4 overflow-x-auto">
        <div className="min-w-0">
          <p className="mb-1.5 text-[11px] text-muted">On top, next draw first</p>
          <ul className="flex min-h-40 gap-2">
            {top.map((id, i) =>
              show(
                id,
                <>
                  <button type="button" className="btn btn-ghost btn-xs px-1.5" disabled={i === 0} onClick={() => setTop(move(top, i, i - 1))} aria-label="Sooner">
                    ←
                  </button>
                  {!ask.keepAll && (
                    <button
                      type="button"
                      className="btn btn-secondary btn-xs px-2"
                      onClick={() => {
                        setTop(top.filter((x) => x !== id));
                        setAway([...away, id]);
                      }}
                    >
                      {gone}
                    </button>
                  )}
                  <button type="button" className="btn btn-ghost btn-xs px-1.5" disabled={i === top.length - 1} onClick={() => setTop(move(top, i, i + 1))} aria-label="Later">
                    →
                  </button>
                </>,
              ),
            )}
          </ul>
        </div>
        {away.length > 0 && (
          <div className="border-l border-line pl-4">
            <p className="mb-1.5 text-[11px] text-muted">{ask.surveil ? "Into the graveyard" : "On the bottom"}</p>
            <ul className="flex gap-2">
              {away.map((id) =>
                show(
                  id,
                  <button
                    type="button"
                    className="btn btn-secondary btn-xs px-2"
                    onClick={() => {
                      setAway(away.filter((x) => x !== id));
                      setTop([...top, id]);
                    }}
                  >
                    Keep on top
                  </button>,
                ),
              )}
            </ul>
          </div>
        )}
      </div>
      <button type="button" autoFocus className="btn btn-primary self-start" onClick={() => send({ away, top })}>
        Done
      </button>
    </>
  );
}

/** Cards laid out to choose from: a library being searched, a graveyard, the top few cards. */
function Pick({ ask, cards, answering }: { ask: Extract<Ask, { ask: "cards" | "targets" }>; cards: CardView[]; answering: Answering }) {
  const [find, setFind] = useState("");
  // One picture per card, however many copies.
  const groups = new Map<string, CardView[]>();
  for (const c of cards) groups.set(`${c.def}|${c.owner}`, [...(groups.get(`${c.def}|${c.owner}`) ?? []), c]);
  const words = find.trim().toLowerCase();
  const shown = [...groups.values()].filter(([c]) => !words || `${c.name} ${c.typeLine} ${c.text}`.toLowerCase().includes(words));
  if (cards.length > 12) shown.sort(([a], [b]) => a.name.localeCompare(b.name));
  const { picked, min, max, ready, toggle, confirm } = answering;
  return (
    <>
      {groups.size > 12 && <input type="search" autoFocus value={find} onChange={(e) => setFind(e.target.value)} placeholder="Find by name, type or text" aria-label="Find a card" className="field" />}
      <ul className="grid min-h-0 flex-1 grid-cols-[repeat(auto-fill,minmax(6.6rem,1fr))] gap-2.5 overflow-y-auto p-1">
        {shown.map((copies) => {
          const chosen = copies.filter((c) => picked.includes(`o${c.id}`));
          const next = copies.find((c) => !picked.includes(`o${c.id}`)) ?? copies[0];
          return (
            <li key={copies[0].id}>
              <button
                type="button"
                data-can
                data-picked={chosen.length > 0 || undefined}
                onClick={() => toggle(`o${chosen.length > 0 && chosen.length === copies.length ? copies[0].id : max > 1 || chosen.length === 0 ? next.id : chosen[0].id}`)}
                onPointerEnter={() => hover({ card: copies[0] })}
                aria-label={copies[0].name}
                className="arena-card relative block aspect-[488/680] w-full rounded-[4.75%]"
              >
                <CardFace card={copies[0]} />
                {copies.length > 1 && <span className="absolute top-1 left-1 rounded bg-foreground px-1 text-[10px] leading-4 font-bold text-background">×{copies.length}</span>}
                {chosen.length > 0 && <span className="absolute inset-0 m-auto flex size-7 items-center justify-center rounded-full bg-accent text-xs font-bold text-on-accent">{chosen.length > 1 ? chosen.length : "✓"}</span>}
              </button>
            </li>
          );
        })}
      </ul>
      <div className="flex items-center gap-3">
        <button type="button" className="btn btn-primary" disabled={!ready} onClick={confirm}>
          {picked.length === 0 && min === 0 ? "Take nothing" : `Choose${picked.length > 0 ? ` ${picked.length}` : ""}`}
        </button>
        <p className="text-xs text-muted">{countText(min, max, picked.length)}</p>
        {ask.canCancel && <Cancel />}
      </div>
    </>
  );
}

export function countText(min: number, max: number, have: number): string {
  if (max === 1) return min === 0 ? "Up to one" : "Pick one";
  if (min === max) return `Pick ${min} (${have} so far)`;
  return max > 40 ? `Any number (${have} so far)` : `${min > 0 ? `${min} to ${max}` : `Up to ${max}`} (${have} so far)`;
}

function Cancel() {
  return (
    <button type="button" className="btn btn-ghost text-muted" onClick={() => send({ cancel: true })}>
      Cancel
    </button>
  );
}
