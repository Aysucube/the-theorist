"use client";

// The game on the table: runs its session, a step at a time so everyone's moves
// can be watched, and hands the screen a fresh picture after each. Lives outside
// React, so leaving the page and coming back finds the same game going.
import { useEffect, useSyncExternalStore } from "react";
import { DEFAULT_STOPS, Session, YOU, type ArenaDeck, type Handling, type SavedGame, type Stops } from "@/lib/arena";
import type { DeckSite, Strength } from "@/lib/arena/decks";
import type { Action, Answer, Ask, LogLine, Manual, Mulligan } from "@/lib/arena/types";
import { cardsOf, placesOf, viewOf, type CardView, type TableView } from "@/lib/arena/view";
import type { DeckRelated } from "@/lib/deck-beta/related";
import { createLocalStore } from "@/lib/local-store";

// --- What's remembered -------------------------------------------------------------

export type Speed = "slow" | "normal" | "fast" | "instant";
const SPEEDS: Record<Speed, number> = { slow: 1.9, normal: 1, fast: 0.35, instant: 0 };

/** Which deck sits in a seat. */
export type SeatChoice =
  | { from: "random"; site: DeckSite; strength: Strength }
  | { from: "commander"; name: string; site: DeckSite; strength: Strength }
  | { from: "saved"; id: string }
  | { from: "list"; text: string };

export interface ArenaSettings {
  speed: Speed;
  stops: Stops;
  byHand: Handling["byHand"];
  /** For the next game; regular until you've picked one. */
  mulligan?: Mulligan;
  seats: SeatChoice[];
}
const RANDOM: SeatChoice = { from: "random", site: "any", strength: "any" };
const DEFAULTS: ArenaSettings = { speed: "normal", stops: DEFAULT_STOPS, byHand: "mine", seats: [RANDOM, RANDOM, RANDOM, RANDOM] };

const settingsStore = createLocalStore<ArenaSettings>(
  "commander-ph:arena-settings",
  DEFAULTS,
  (v): v is ArenaSettings => {
    const s = v as ArenaSettings | null;
    return typeof s === "object" && s !== null && s.speed in SPEEDS && Array.isArray(s.stops?.mine) && Array.isArray(s.stops?.theirs) && Array.isArray(s.seats) && s.seats.length === 4;
  },
);
export function useArenaSettings() {
  const settings = settingsStore.useValue();
  return { settings, update: (change: Partial<ArenaSettings>) => settingsStore.set({ ...settingsStore.get(), ...change }) };
}

// The decks are big and never change during a game; the moves are small and change with every one.
type Table = Pick<SavedGame, "engine" | "seed" | "decks" | "mulligan">;
type Moves = Pick<SavedGame, "answers" | "marks" | "check" | "savedAt"> & { seed: number };
const tableStore = createLocalStore<Table | null>("commander-ph:arena-table", null, (v): v is Table | null => v === null || (typeof v === "object" && Array.isArray((v as Table).decks)));
const movesStore = createLocalStore<Moves | null>("commander-ph:arena-moves", null, (v): v is Moves | null => v === null || (typeof v === "object" && Array.isArray((v as Moves).answers)));

/** The game left unfinished last time, if there is one. */
export function useUnfinishedGame(): { decks: ArenaDeck[]; savedAt: number } | null {
  const table = tableStore.useValue();
  const moves = movesStore.useValue();
  return table && moves && moves.seed === table.seed ? { decks: table.decks, savedAt: moves.savedAt } : null;
}

// --- The game ----------------------------------------------------------------------

export interface Snapshot {
  view: TableView | null;
  /** What you're being asked, while the table waits for you. */
  ask: Ask | null;
  /** The cards it's about, when they aren't lying on the table: a library, a graveyard, the top few cards. */
  choices: CardView[];
  /** Where each card is, for showing the ones that move. */
  places: Map<number, string>;
  /** The name of what's asking, by card. */
  names: Map<number, string>;
  /** Everything said so far. */
  log: LogLine[];
  /** Parts of cards left for you to carry out. */
  todo: LogLine[];
  canUndo: boolean;
  skip: Handling["skip"];
  full: boolean;
  /** Going to stop at your next chance to act. */
  holding: boolean;
  /** Counts games, so a new one starts the screen afresh. */
  game: number;
}
const NOTHING: Snapshot = { view: null, ask: null, choices: [], places: new Map(), names: new Map(), log: [], todo: [], canUndo: false, skip: null, full: false, holding: false, game: 0 };

/** The cards a question is about that have to be laid out to choose from. */
function elsewhere(ask: Ask | null, zoneOf: (id: number) => string): number[] {
  if (ask?.ask === "arrange") return ask.ids;
  if (ask?.ask === "targets") return ask.legal.flatMap((t) => ("obj" in t && zoneOf(t.obj) !== "battlefield" ? [t.obj] : []));
  if (ask?.ask === "cards") return ask.ids.every((id) => zoneOf(id) === "battlefield") || ask.ids.every((id) => zoneOf(id) === "hand") ? [] : ask.ids;
  return [];
}

/** How long to look at something someone else did, in milliseconds. */
function pauseFor(line: LogLine): number {
  if (line.kind === "turn") return 650;
  if (line.kind === "win") return 900;
  if (line.kind === "stack") return / casts? | activates? | triggers/.test(line.text) ? 850 : 380;
  if (line.kind === "damage" || line.kind === "gain") return 380;
  if (line.kind === "hand") return 0;
  return / attacks? /.test(line.text) ? 950 : 420;
}

/** Work on the table this long at most before letting the screen catch up. */
const BURST_MS = 24;

class Runner {
  private session: Session | null = null;
  private snapshot = NOTHING;
  private readonly listeners = new Set<() => void>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private skip: { kind: "turn" | "mine"; turn: number } | null = null;
  private full = false;
  private hold = false;
  private readonly queued: Manual[] = [];
  private readonly done = new Set<number>();
  private games = 0;

  subscribe = (notify: () => void) => {
    this.listeners.add(notify);
    return () => this.listeners.delete(notify);
  };
  get = () => this.snapshot;
  /** How fast things should move on screen; 0 is not at all. */
  get pace() {
    return SPEEDS[settingsStore.get().speed];
  }

  private handling(): Handling {
    const { stops, byHand } = settingsStore.get();
    return { stops, byHand, full: this.full || this.hold, skip: this.skip?.kind ?? null };
  }

  start(decks: ArenaDeck[], seed: number, mulligan: Mulligan = "regular") {
    this.begin(new Session(decks, seed, mulligan));
    tableStore.set({ engine: this.session!.save().engine, seed, decks, mulligan });
    this.save();
  }
  /** Picks the unfinished game back up. False when it was played under older rules. */
  resume(): boolean {
    const table = tableStore.get();
    const moves = movesStore.get();
    const session = table && moves && moves.seed === table.seed ? Session.from({ ...table, ...moves }) : null;
    if (!session) {
      this.forget();
      return false;
    }
    this.begin(session);
    return true;
  }
  private begin(session: Session) {
    clearTimeout(this.timer);
    this.session = session;
    this.skip = null;
    this.hold = this.full = false;
    this.queued.length = 0;
    this.done.clear();
    this.games++;
    void loadTokenArt(session.decks);
    this.publish();
    // A breath before anything happens.
    this.timer = setTimeout(() => this.pump(), 500);
  }
  /** Leaves the table; the game stays saved unless it's over. */
  leave() {
    clearTimeout(this.timer);
    if (this.session?.over) this.forget();
    this.session = null;
    this.snapshot = { ...NOTHING, game: this.games };
    this.listeners.forEach((notify) => notify());
  }
  forget() {
    tableStore.set(null);
    movesStore.set(null);
  }
  private save() {
    const session = this.session;
    if (!session) return;
    const { answers, marks, check, savedAt } = session.save();
    movesStore.set({ seed: session.seed, answers, marks, check, savedAt });
  }

  /** Plays on until it's your call, stopping on the way for anything worth seeing. */
  private pump() {
    clearTimeout(this.timer);
    const session = this.session;
    if (!session) return;
    const began = performance.now();
    const log = session.game.s.log;
    let seen = log.length;
    for (;;) {
      const s = session.game.s;
      if (this.skip && (this.skip.kind === "turn" ? s.turn !== this.skip.turn : s.active === YOU && s.turn !== this.skip.turn)) this.skip = null;
      if (session.ask?.seat === YOU && session.ask.ask === "priority" && this.queued.length > 0) {
        session.answer({ action: { do: "manual", op: this.queued.shift()! } });
        continue;
      }
      if (!session.step(this.handling())) break;
      const wait = log.slice(seen).reduce((ms, line) => Math.max(ms, pauseFor(line)), 0) * SPEEDS[settingsStore.get().speed];
      seen = log.length;
      if (wait > 0 || performance.now() - began > BURST_MS) {
        this.publish();
        this.timer = setTimeout(() => this.pump(), wait);
        return;
      }
    }
    this.hold = false;
    this.publish();
    this.save();
  }

  private publish() {
    const session = this.session;
    if (!session) return;
    const g = session.game;
    const { byHand } = settingsStore.get();
    const ask = session.ask?.seat === YOU && session.waiting(this.handling()) ? session.ask : null;
    this.snapshot = {
      view: viewOf(g, YOU),
      ask,
      // The same question keeps the same cards, so what's been picked so far stays put.
      choices: ask && ask === this.snapshot.ask ? this.snapshot.choices : cardsOf(g, YOU, elsewhere(ask, (id) => g.s.objs[id].zone)),
      places: placesOf(g),
      names: new Map(ask && "source" in ask && ask.source !== undefined ? [[ask.source, g.known(ask.source).name]] : []),
      log: [...g.s.log],
      todo: g.s.log.filter((l) => l.todo && l.turn >= g.s.turn - 1 && !this.done.has(l.n) && (byHand === "all" || l.seat === YOU)).slice(-4),
      canUndo: session.canUndo,
      skip: this.skip?.kind ?? null, full: this.full, holding: this.hold, game: this.games,
    };
    this.listeners.forEach((notify) => notify());
  }

  answer(answer: Answer) {
    if (!this.snapshot.ask) return;
    this.session?.answer(answer);
    this.publish();
    this.pump();
  }
  act(action: Action) {
    this.answer({ action });
  }
  /** Something done to the table by hand: now if you have priority, or as soon as you do. */
  manual(op: Manual): "now" | "soon" {
    const now = this.snapshot.ask?.ask === "priority";
    if (now) this.answer({ action: { do: "manual", op } });
    else this.queued.push(op);
    return now ? "now" : "soon";
  }
  undo() {
    const session = this.session;
    if (!session?.canUndo) return;
    clearTimeout(this.timer);
    this.skip = null;
    this.queued.length = 0;
    session.undo();
    this.publish();
    this.pump();
  }
  pass(until?: "turn" | "mine") {
    if (until && this.session) this.skip = { kind: until, turn: this.session.game.s.turn };
    if (this.snapshot.ask?.ask === "priority") this.act({ do: "pass" });
    else this.publish();
  }
  setFull(full: boolean) {
    this.full = full;
    this.refresh();
  }
  /** Stop at the next chance to act, and stop skipping. */
  stopNext() {
    this.hold = true;
    this.skip = null;
    this.publish();
  }
  finished(line: LogLine) {
    this.done.add(line.n);
    this.publish();
  }
  /** After a setting changes: what counts as waiting for you may have too. */
  refresh() {
    this.publish();
    if (!this.snapshot.ask && this.session && !this.session.over) this.pump();
  }
}

export const arena = new Runner();
export const useArena = (): Snapshot => useSyncExternalStore(arena.subscribe, arena.get, () => NOTHING);

// --- Token pictures ------------------------------------------------------------------

// Scryfall's art for the tokens these decks make, by name and size ("goblin|1/1"), and by name alone.
let art: Record<string, string> = {};
const artListeners = new Set<() => void>();

async function loadTokenArt(decks: ArenaDeck[]) {
  await Promise.all(
    decks.map(async (deck) => {
      try {
        const names = [...deck.commanders, ...deck.cards.map((c) => c.card)].filter((c) => /token|emblem|treasure|food|clue/i.test(c.oracleText)).map((c) => c.name);
        if (names.length === 0) return;
        const res = await fetch("/api/deck-beta/related", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ names }) });
        if (!res.ok) return;
        const { tokens } = (await res.json()) as DeckRelated;
        const next = { ...art };
        for (const t of tokens) {
          if (!t.imageUrl) continue;
          next[`${t.name.toLowerCase()}|${t.stats ?? ""}`] ??= t.imageUrl;
          next[t.name.toLowerCase()] ??= t.imageUrl;
        }
        art = next;
        artListeners.forEach((notify) => notify());
      } catch {
        // Without pictures, tokens are drawn as plain cards.
      }
    }),
  );
}
const subscribeArt = (notify: () => void) => {
  artListeners.add(notify);
  return () => artListeners.delete(notify);
};
export function useTokenArt(): Record<string, string> {
  return useSyncExternalStore(subscribeArt, () => art, () => art);
}

/** The keyboard, while the table is up: handlers get the key as typed in lower case. */
export function useKeys(onKey: (key: string, e: KeyboardEvent) => void) {
  useEffect(() => {
    const listen = (e: KeyboardEvent) => {
      const at = e.target as HTMLElement | null;
      if (e.defaultPrevented || at?.closest("input, textarea, select, [contenteditable], [role=menu], [role=dialog] input")) return;
      onKey(e.key.toLowerCase(), e);
    };
    window.addEventListener("keydown", listen);
    return () => window.removeEventListener("keydown", listen);
  }, [onKey]);
}
