// One game as the table screen plays it: you in the first seat, the computer in
// the rest. It asks you only when there's something to decide, moves everyone
// else along a decision at a time so the screen can show it, and remembers what
// you answered. The engine always plays the same answers out the same way, so
// undoing a move or coming back to a game later is playing it again up to there.
import { Brain } from "./ai";
import { ENGINE, newGame, type ArenaDeck, type Game } from "./game";
import type { Answer, Ask, Mulligan, Seat, Step } from "./types";

/** Your seat. */
export const YOU: Seat = 0;

/** Steps you want to be asked in even with an empty stack: on your turns, and on everyone else's. */
export interface Stops {
  mine: Step[];
  theirs: Step[];
}
export interface Handling {
  stops: Stops;
  /** Ask me every single time (MTG Arena's full control). */
  full: boolean;
  /** Passing on purpose: until the end of this turn, or until my next one. */
  skip: "turn" | "mine" | null;
  /** Stop when a card needs me to do part of it by hand: my cards, everyone's, or never. */
  byHand: "mine" | "all" | "never";
}
export const DEFAULT_STOPS: Stops = { mine: ["main", "main2"], theirs: ["end"] };

/** Answers as they're kept: a number stands for that many passes in a row. */
type Kept = Answer | number;
export interface SavedGame {
  engine: number;
  seed: number;
  decks: ArenaDeck[];
  /** Not there in games from before there was a choice, which were regular. */
  mulligan?: Mulligan;
  answers: Kept[];
  /** Where your own decisions are among the answers, for undo. */
  marks: number[];
  /** How the log stood, to be sure the same answers led to the same game. */
  check: string;
  savedAt: number;
}

const isPass = (a: Answer) => "action" in a && a.action.do === "pass";

export function packAnswers(answers: Answer[]): Kept[] {
  const kept: Kept[] = [];
  for (const a of answers) {
    const last = kept[kept.length - 1];
    if (!isPass(a)) kept.push(a);
    else if (typeof last === "number") kept[kept.length - 1] = last + 1;
    else kept.push(1);
  }
  return kept;
}
export const unpackAnswers = (kept: Kept[]): Answer[] => kept.flatMap((a) => (typeof a === "number" ? Array.from({ length: a }, (): Answer => ({ action: { do: "pass" } })) : [a]));

type Items = Extract<Ask, { ask: "order" }>["items"];
const named = (item: Items[number]) => `${item.name}: ${item.text}`;
const together = (items: Items) => items.map(named).sort().join("\n");

export class Session {
  game!: Game;
  /** What's being decided right now, and by whom; null once the game is over. */
  ask: Ask | null = null;
  readonly answers: Answer[] = [];
  readonly marks: number[] = [];
  private flow!: Generator<Ask, void, Answer>;
  private brains: Brain[] = [];
  /** Log lines seen when you last decided something, to notice work left for you since. */
  private seen = 0;
  /** How you've ordered triggers that go off together, by which ones they are, so each set is only asked about once. */
  private readonly orders = new Map<string, string[]>();

  constructor(readonly decks: ArenaDeck[], readonly seed: number, readonly mulligan: Mulligan = "regular", answers: Answer[] = [], marks: number[] = []) {
    this.replay(answers, marks);
  }

  static from(saved: SavedGame): Session | null {
    if (saved.engine !== ENGINE) return null;
    try {
      const session = new Session(saved.decks, saved.seed, saved.mulligan, unpackAnswers(saved.answers), saved.marks);
      return session.check() === saved.check ? session : null;
    } catch {
      // Answers that no longer fit: a card's text or the computer's judgment changed since.
      return null;
    }
  }
  private check(): string {
    const { log, turn, players, rng } = this.game.s;
    return [turn, log.length, rng, ...players.map((p) => p.life)].join();
  }
  save(): SavedGame {
    return { engine: ENGINE, seed: this.seed, decks: this.decks, mulligan: this.mulligan, answers: packAnswers(this.answers), marks: [...this.marks], check: this.check(), savedAt: Date.now() };
  }

  /** Starts over and gives the same answers again. */
  private replay(answers: Answer[], marks: number[]) {
    this.game = newGame(this.seed, this.decks, [YOU], this.mulligan);
    this.brains = this.decks.map((_, seat) => new Brain(this.game, seat, this.seed));
    this.flow = this.game.play();
    this.answers.length = 0;
    this.marks.length = 0;
    this.marks.push(...marks);
    this.orders.clear();
    this.ask = this.flow.next().value ?? null;
    let at = 0;
    while (this.ask) {
      if (this.ask.seat !== YOU) this.feed(this.brains[this.ask.seat].decide(this.ask));
      else if (at < answers.length) {
        this.give(answers[at++]);
      } else break;
    }
    this.seen = this.game.s.log.length;
  }
  private give(answer: Answer) {
    if (this.ask?.ask === "order" && "order" in answer) {
      const { items } = this.ask;
      this.orders.set(together(items), answer.order.map((i) => named(items[i])));
    }
    this.answers.push(answer);
    this.feed(answer);
  }
  private feed(answer: Answer) {
    this.ask = this.flow.next(answer).value ?? null;
  }

  get over(): boolean {
    return this.ask === null;
  }
  /** Whether the table is waiting for you, once `handling` has had its say. */
  waiting(handling: Handling): boolean {
    return this.ask?.seat === YOU && this.automatic(handling) === null;
  }

  /** One decision by anyone but you, or one you've asked to have made for you. False when it's up to you, or over. */
  step(handling: Handling): boolean {
    if (!this.ask) return false;
    if (this.ask.seat !== YOU) {
      this.feed(this.brains[this.ask.seat].decide(this.ask));
      return true;
    }
    const auto = this.automatic(handling);
    if (!auto) return false;
    this.give(auto);
    return true;
  }

  answer(answer: Answer) {
    if (!this.ask || this.ask.seat !== YOU) return;
    this.marks.push(this.answers.length);
    this.seen = this.game.s.log.length;
    this.give(answer);
  }

  get canUndo(): boolean {
    return this.marks.length > 0;
  }
  /** Back to just before the last thing you decided. */
  undo() {
    const mark = this.marks[this.marks.length - 1];
    if (mark === undefined) return;
    this.replay(this.answers.slice(0, mark), this.marks.slice(0, -1));
  }

  /** The answer to give on your behalf, or null to ask you: passing, and what you've settled before. */
  private automatic(handling: Handling): Answer | null {
    const ask = this.ask;
    if (!ask || handling.full) return null;
    // Ending the turn early means staying home, unless something has to attack.
    if (ask.ask === "attack" && handling.skip === "turn" && ask.must.length === 0) return { attacks: [] };
    if (ask.ask === "order") {
      const before = this.orders.get(together(ask.items));
      if (!before) return null;
      const left = ask.items.map((item, i) => ({ i, name: named(item) }));
      return { order: before.map((name) => left.splice(left.findIndex((x) => x.name === name), 1)[0].i) };
    }
    if (ask.ask !== "priority") return null;
    const g = this.game;
    const s = g.s;
    const pass: Answer = { action: { do: "pass" } };
    if (handling.byHand !== "never" && s.log.slice(this.seen).some((l) => l.todo && (handling.byHand === "all" || l.seat === YOU))) return null;
    const top = s.stack[s.stack.length - 1];
    if (top) {
      // Your own things resolve once nobody responds.
      if (top.controller === YOU || !this.canAct()) return pass;
      const atYou = top.targets.flat().some((t) => ("player" in t ? t.player === YOU : "obj" in t ? g.known(t.obj).controller === YOU && s.objs[t.obj].zone !== "gone" : s.stack.some((i) => i.id === t.stack && i.controller === YOU)));
      return atYou || (top.kind === "spell" && !handling.skip) ? null : pass;
    }
    const mine = s.active === YOU;
    if (handling.skip === "mine" ? !mine : handling.skip === "turn") return pass;
    if (mine && s.step === "main") return null;
    if (handling.stops[mine ? "mine" : "theirs"].includes(s.step)) return DEFAULT_STOPS[mine ? "mine" : "theirs"].includes(s.step) && !this.canAct() ? pass : null;
    // Being attacked is worth a look, when there's something to do about it.
    if (!mine && s.step === "attackers" && s.attacks.some((a) => a.to === YOU) && this.canAct()) return null;
    return pass;
  }
  private canAct(): boolean {
    return this.game.actions(YOU).length > 0;
  }
}
