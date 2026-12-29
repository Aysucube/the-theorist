"use client";

import { useState } from "react";
import { toast } from "sonner";
import type { ArenaDeck } from "@/lib/arena";
import { playerNames, type TableDeck } from "@/lib/arena/decks";
import type { Mulligan } from "@/lib/arena/types";
import { useDeckLibrary } from "@/lib/deck-beta/store";
import { useHydrated } from "@/lib/local-store";
import { findDecks, type Found } from "./find-decks";
import { SeatSetup } from "./seat-setup";
import { SEAT_COLORS } from "./seat-colors";
import { arena, useArena, useArenaSettings, useUnfinishedGame, type SeatChoice } from "./store";
import { ArenaTable } from "./table";

const SEATS = [0, 1, 2, 3];
const MULLIGANS: { rule: Mulligan; label: string; about: string }[] = [
  { rule: "regular", label: "Regular", about: "The first one is free. After that, each one puts one more card on the bottom when you keep." },
  { rule: "friendly", label: "Friendly", about: "A new seven as often as you like, and no cards go back. The same goes for your opponents." },
];

/** Setting the table: a deck for you and for three opponents, then the game itself. */
export function ArenaPage() {
  const snapshot = useArena();
  const hydrated = useHydrated();
  const { settings, update } = useArenaSettings();
  const { decks: saved } = useDeckLibrary();
  const unfinished = useUnfinishedGame();
  const [found, setFound] = useState<(Found | undefined)[]>([]);
  const [busy, setBusy] = useState<number[]>([]);
  const seats = settings.seats;
  const mulligan = settings.mulligan ?? "regular";
  const ready = SEATS.every((i) => deckAt(found[i]));
  const complete = SEATS.map((i) => problem(seats[i]));

  async function look(which: number[]) {
    setBusy((b) => [...b, ...which]);
    setFound((f) => SEATS.map((i) => (which.includes(i) ? undefined : f[i])));
    const avoid = SEATS.filter((i) => !which.includes(i)).flatMap((i) => deckAt(found[i])?.commanders[0].name ?? []);
    const decks = await findDecks(which.map((i) => seats[i]), saved, avoid);
    setFound((f) => SEATS.map((i) => (which.includes(i) ? decks[which.indexOf(i)] : f[i])));
    setBusy((b) => b.filter((i) => !which.includes(i)));
  }

  function start() {
    const decks = SEATS.map((i) => deckAt(found[i])!);
    const names = playerNames(decks.slice(1));
    arena.start(decks.map((deck, i): ArenaDeck => ({ name: deck.name, player: i === 0 ? "You" : names[i - 1], commanders: deck.commanders, cards: deck.cards })), Math.floor(Math.random() * 2 ** 31), mulligan);
  }

  if (!hydrated) return <div className="skeleton h-96 rounded-2xl" />;
  return (
    <>
      {snapshot.view && (
        <ArenaTable
          snapshot={snapshot}
          onNew={() => {
            arena.leave();
            arena.forget();
          }}
        />
      )}
      <div className="flex flex-col gap-6">
        {unfinished && !snapshot.view && (
          <div className="surface flex flex-wrap items-center justify-between gap-4 p-4">
            <div className="min-w-0">
              <p className="text-sm font-semibold">You left a game in the middle</p>
              <p className="mt-0.5 text-xs text-muted">
                {unfinished.decks.map((d, i) => (
                  <span key={i}>
                    {i > 0 && " · "}
                    <span style={{ color: SEAT_COLORS[i] }}>{i === 0 ? `You with ${d.commanders[0]?.name.split(",")[0]}` : d.player}</span>
                  </span>
                ))}
              </p>
            </div>
            <div className="flex gap-2">
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => arena.forget()}>
                Throw it away
              </button>
              <button type="button" className="btn btn-primary btn-sm" onClick={() => !arena.resume() && toast("The rules or the cards have changed since that game, so it can’t go on. Start a new one.")}>
                Pick it back up
              </button>
            </div>
          </div>
        )}
        <div className="grid gap-4 sm:grid-cols-2">
          {SEATS.map((i) => (
            <SeatSetup
              key={i}
              seat={i}
              choice={seats[i]}
              found={found[i]}
              busy={busy.includes(i)}
              saved={saved}
              onChange={(choice: SeatChoice) => {
                update({ seats: seats.map((s, at) => (at === i ? choice : s)) });
                setFound((f) => SEATS.map((at) => (at === i ? undefined : f[at])));
              }}
              onReroll={() => void look([i])}
            />
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <span id="mulligans" className="text-sm font-semibold">
            Mulligans
          </span>
          <div role="radiogroup" aria-labelledby="mulligans" className="flex gap-1.5">
            {MULLIGANS.map(({ rule, label }) => (
              <button key={rule} type="button" role="radio" aria-checked={mulligan === rule} className="pill !px-2.5 !py-1 text-xs" onClick={() => update({ mulligan: rule })}>
                {label}
              </button>
            ))}
          </div>
          <p className="text-xs text-muted">{MULLIGANS.find((m) => m.rule === mulligan)!.about}</p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {ready ? (
            <>
              <button type="button" className="btn btn-primary btn-lg" onClick={start}>
                Start the battle
              </button>
              <button type="button" className="btn btn-secondary btn-lg" onClick={() => void look(SEATS)}>
                Shuffle the decks again
              </button>
            </>
          ) : (
            <button type="button" className="btn btn-primary btn-lg" disabled={busy.length > 0 || complete.some(Boolean)} onClick={() => void look(SEATS.filter((i) => !deckAt(found[i])))}>
              {busy.length > 0 ? "Finding decks…" : found.some(deckAt) ? "Find the rest" : "Find the decks"}
            </button>
          )}
          <p className="text-xs text-muted">{complete.find(Boolean) ?? "Random decks come from EDHREC’s average decks and from lists people play on Archidekt."}</p>
        </div>
      </div>
    </>
  );
}

const deckAt = (found: Found | undefined): TableDeck | undefined => (found && "deck" in found ? found.deck : undefined);

/** What's still missing before a seat's deck can be looked for. */
function problem(choice: SeatChoice): string | undefined {
  if (choice.from === "commander" && !choice.name.trim()) return "Pick a commander for each seat that’s waiting for one.";
  if (choice.from === "saved" && !choice.id) return "Pick one of your decks.";
  if (choice.from === "list" && !choice.text.trim()) return "Paste a deck list.";
  return undefined;
}
