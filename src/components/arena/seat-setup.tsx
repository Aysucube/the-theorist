"use client";

import { useEffect, useId, useState } from "react";
import { deckSize, DECK_SITES, STRENGTHS, type DeckSite, type Strength } from "@/lib/arena/decks";
import { moveHighlight } from "@/lib/combobox";
import type { SavedDeck } from "@/lib/deck-beta/store";
import { scryfallImageAs } from "@/lib/scryfall-images";
import type { CardDetails } from "@/lib/types";
import { Pip } from "../mana";
import { RetryingImage } from "../retrying-image";
import { Sigil } from "../theme/sigil";
import type { Found } from "./find-decks";
import { seatStyle } from "./seat-colors";
import type { SeatChoice } from "./store";

const WAYS: { from: SeatChoice["from"]; label: string }[] = [
  { from: "random", label: "Random" },
  { from: "commander", label: "By commander" },
  { from: "saved", label: "My Decks" },
  { from: "list", label: "Paste a list" },
];

/** One seat at the table: which deck sits there, and the deck itself once it's been found. */
export function SeatSetup({ seat, choice, found, busy, saved, onChange, onReroll }: { seat: number; choice: SeatChoice; found?: Found; busy: boolean; saved: SavedDeck[]; onChange: (choice: SeatChoice) => void; onReroll: () => void }) {
  const deck = found && "deck" in found ? found.deck : undefined;
  const lead = deck?.commanders[0];
  const art = scryfallImageAs(lead?.imageUrl, "art_crop");
  const colors = new Set<string>(deck?.commanders.flatMap((c) => c.colorIdentity));
  const title = seat === 0 ? "You" : `Opponent ${seat}`;

  function pick(from: SeatChoice["from"]) {
    if (from === choice.from) return;
    const site: DeckSite = "site" in choice ? choice.site : "any";
    const strength: Strength = "strength" in choice ? choice.strength : "any";
    onChange(from === "random" ? { from, site, strength } : from === "commander" ? { from, name: "", site, strength } : from === "saved" ? { from, id: saved[0]?.id ?? "" } : { from, text: "" });
  }

  return (
    <section aria-label={title} style={seatStyle(seat)} className="surface relative flex min-w-0 flex-col focus-within:z-10">
      <div className="relative h-36 overflow-hidden rounded-t-[inherit] bg-subtle">
        {art ? (
          <div key={art} className="arena-arrive absolute inset-0">
            <RetryingImage url={art} alt="" />
          </div>
        ) : (
          <Sigil turn={busy} className="absolute top-1/2 left-1/2 size-52 -translate-x-1/2 -translate-y-1/2 text-[var(--seat)] opacity-35" />
        )}
        <div className="absolute inset-0 bg-gradient-to-t from-surface via-surface/40 to-transparent" />
        <p className="absolute top-3 left-4 rounded-full bg-background/75 px-2.5 py-0.5 text-[11px] font-semibold text-[var(--seat)]">{title}</p>
        <div className="absolute inset-x-4 bottom-2 min-w-0">
          <h2 className="truncate text-lg font-semibold tracking-[-0.02em]">{busy ? "Looking for a deck…" : lead ? deck!.commanders.map((c) => c.name.split(" // ")[0]).join(" & ") : waitingFor(choice, saved)}</h2>
          {deck && !busy && (
            <p className="flex items-center gap-2 text-xs text-muted">
              <span className="flex shrink-0 gap-0.5">
                {[..."WUBRGC"].filter((c) => (colors.size > 0 ? colors.has(c) : c === "C")).map((c) => (
                  <Pip key={c} symbol={c} />
                ))}
              </span>
              <span className="truncate">
                {deckSize(deck)} cards
                {deck.url && (
                  <>
                    {" · "}
                    <a href={deck.url} target="_blank" rel="noreferrer" className="link">
                      {deck.name}
                    </a>
                  </>
                )}
              </span>
            </p>
          )}
        </div>
      </div>
      <div className="flex flex-1 flex-col gap-3 p-4 pt-3">
        <div role="radiogroup" aria-label={`Where ${seat === 0 ? "your" : "this opponent’s"} deck comes from`} className="flex flex-wrap gap-1.5">
          {WAYS.map(({ from, label }) => (
            <button key={from} type="button" role="radio" aria-checked={choice.from === from} className="pill !px-2.5 !py-1 text-xs" onClick={() => pick(from)}>
              {label}
            </button>
          ))}
        </div>
        {choice.from === "commander" && <CommanderPicker value={choice.name} onPick={(name) => onChange({ ...choice, name })} />}
        {choice.from === "saved" &&
          (saved.length > 0 ? (
            <select className="field" aria-label="Which of your decks" value={choice.id} onChange={(e) => onChange({ from: "saved", id: e.target.value })}>
              {!saved.some((d) => d.id === choice.id) && <option value={choice.id}>Choose a deck</option>}
              {saved.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
          ) : (
            <p className="text-xs text-muted">You haven’t saved a deck yet. Make one in Decks, or paste a list.</p>
          ))}
        {choice.from === "list" && (
          <textarea className="field min-h-28 resize-y font-mono text-xs" aria-label="Deck list" placeholder={"1 Krenko, Mob Boss\n1 Sol Ring\n34 Mountain"} value={choice.text} onChange={(e) => onChange({ from: "list", text: e.target.value })} spellCheck={false} />
        )}
        {(choice.from === "random" || choice.from === "commander") && (
          <div className="grid grid-cols-2 gap-2">
            <select className="field !px-2 text-[13px]" aria-label="Strength" value={choice.strength} onChange={(e) => onChange({ ...choice, strength: e.target.value as Strength })}>
              {STRENGTHS.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.label}
                </option>
              ))}
            </select>
            <select className="field !px-2 text-[13px]" aria-label="Deck site" value={choice.site} onChange={(e) => onChange({ ...choice, site: e.target.value as DeckSite })}>
              {DECK_SITES.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.label}
                </option>
              ))}
            </select>
          </div>
        )}
        {found && "error" in found && !busy && (
          <p role="alert" className="text-xs leading-relaxed text-[#ffb3a8]">
            {found.error}
          </p>
        )}
        {deck?.unknown && !busy && <p className="text-xs text-muted">Left out, because no card has that name: {deck.unknown.slice(0, 4).join(", ")}</p>}
        {(found || busy) && (choice.from === "random" || choice.from === "commander") && (
          <button type="button" className="btn btn-ghost btn-xs mt-auto self-start text-accent" onClick={onReroll} disabled={busy}>
            {choice.from === "random" ? "Another random deck" : "Look for another list"}
          </button>
        )}
      </div>
    </section>
  );
}

function waitingFor(choice: SeatChoice, saved: SavedDeck[]): string {
  if (choice.from === "commander") return choice.name || "Pick a commander";
  if (choice.from === "saved") return saved.find((d) => d.id === choice.id)?.name ?? "Pick one of your decks";
  return choice.from === "list" ? "Your own list" : "A random deck";
}

/** A box that only suggests cards that can lead a deck. */
function CommanderPicker({ value, onPick }: { value: string; onPick: (name: string) => void }) {
  const list = useId();
  const [text, setText] = useState(value);
  const [names, setNames] = useState<string[]>([]);
  const [open, setOpen] = useState(false);
  const [highlight, setHighlight] = useState(-1);
  const q = text.trim();

  useEffect(() => {
    if (!open || q.length < 2) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const found = (await (await fetch(`/api/autocomplete?q=${encodeURIComponent(q)}`, { signal: controller.signal })).json()) as { names?: string[] };
        const all = found.names ?? [];
        if (all.length === 0) return setNames([]);
        const res = await fetch("/api/deck-beta/cards", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ names: all }), signal: controller.signal });
        const { cards } = (await res.json()) as { cards?: Record<string, CardDetails | null> };
        setNames(all.filter((n) => cards?.[n]?.canBeCommander).slice(0, 7));
        setHighlight(0);
      } catch {
        // Newer typing took over, or offline: the box still takes a name as typed.
      }
    }, 180);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [q, open]);

  function choose(name: string) {
    setText(name);
    setOpen(false);
    onPick(name);
  }
  const shown = open && q.length >= 2 ? names : [];
  return (
    <div className="relative">
      <input
        role="combobox"
        aria-label="Commander"
        aria-expanded={shown.length > 0}
        aria-controls={list}
        aria-activedescendant={shown[highlight] ? `${list}-${highlight}` : undefined}
        aria-autocomplete="list"
        autoComplete="off"
        className="field"
        placeholder="Atraxa, Praetors’ Voice"
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          setOpen(true);
        }}
        onBlur={() => {
          setOpen(false);
          if (q !== value) onPick(q);
        }}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            setHighlight((h) => moveHighlight(h, e.key === "ArrowDown" ? "down" : "up", shown.length));
          } else if (e.key === "Enter") {
            e.preventDefault();
            choose(shown[highlight] ?? q);
          } else if (e.key === "Escape") setOpen(false);
        }}
      />
      {shown.length > 0 && (
        <ul id={list} role="listbox" aria-label="Commanders" className="menu-popup absolute inset-x-0 top-full z-20 mt-1">
          {shown.map((name, i) => (
            <li
              key={name}
              id={`${list}-${i}`}
              role="option"
              aria-selected={i === highlight}
              data-highlighted={i === highlight || undefined}
              className="menu-item"
              onPointerEnter={() => setHighlight(i)}
              onPointerDown={(e) => {
                e.preventDefault();
                choose(name);
              }}
            >
              {name}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
