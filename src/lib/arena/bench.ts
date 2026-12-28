// A table for tests: real cards dealt where the test wants them, every seat
// answering to the test, and the engine loud about its own mistakes.
import type { CardInput } from "./card";
import { compileCard } from "./card";
import { newGame, type ArenaDeck, type Game } from "./game";
import type { Action, Answer, Ask, Seat, Step, TargetRef } from "./types";

const PIPS = /\{([^}]+)\}/g;

export function card(name: string, typeLine: string, oracleText = "", extra: Partial<CardInput> = {}): CardInput {
  const pips = [...(extra.manaCost ?? "").matchAll(PIPS)].map((m) => m[1]);
  return {
    name, typeLine, oracleText, layout: "normal", keywords: [],
    cmc: pips.reduce((n, p) => n + (/^\d+$/.test(p) ? Number(p) : p === "X" ? 0 : 1), 0),
    colorIdentity: [..."WUBRG"].filter((c) => pips.includes(c) || oracleText.includes(`{${c}}`)),
    ...extra,
  };
}
export const creature = (name: string, power: number, toughness: number, oracleText = "", extra: Partial<CardInput> = {}) => card(name, extra.typeLine ?? "Creature — Bear", oracleText, { power: String(power), toughness: String(toughness), ...extra });
export const basic = (name: "Plains" | "Island" | "Swamp" | "Mountain" | "Forest") => card(name, `Basic Land — ${name}`, `({T}: Add {${{ Plains: "W", Island: "U", Swamp: "B", Mountain: "R", Forest: "G" }[name]}}.)`);

export const benchDeck = (player: string, cards: ArenaDeck["cards"] = [{ card: card("Wastes", "Basic Land", "{T}: Add {C}."), qty: 80 }]): ArenaDeck => ({
  name: `${player}'s deck`,
  player,
  commanders: [creature(`Captain ${player}`, 2, 2, "", { typeLine: "Legendary Creature — Human", manaCost: "{2}" })],
  cards,
});

export class Bench {
  readonly game: Game;
  ask!: Ask;
  /** The test's own answers; whatever it leaves gets the plainest one. */
  choose: (ask: Ask) => Answer | undefined = () => undefined;
  private readonly flow: Generator<Ask, void, Answer>;

  /** Four players at the first one's first main phase, with nothing out and empty hands. */
  constructor(seats = 4) {
    const names = ["Ana", "Ben", "Cai", "Dee"].slice(0, seats);
    this.game = newGame(3, names.map((n) => benchDeck(n)), names.map((_, i) => i));
    this.game.strict = true;
    this.flow = this.game.play();
    this.ask = this.flow.next().value as Ask;
    this.to("main", 0);
    for (const p of this.game.s.players) p.hand.length = 0;
  }

  get s() {
    return this.game.s;
  }
  get stack() {
    return this.s.stack.map((i) => this.game.name(i.source));
  }
  get log() {
    return this.s.log.map((l) => l.text);
  }
  life(seat: Seat) {
    return this.s.players[seat].life;
  }
  zone(id: number) {
    return this.s.objs[id].zone;
  }
  /** Power and toughness as they stand. */
  size(id: number) {
    const { power, toughness } = this.game.look(id);
    return `${power}/${toughness}`;
  }
  tokens(seat: Seat) {
    return this.game.field(seat).filter((id) => this.s.objs[id].token).length;
  }

  hand(seat: Seat, c: CardInput): number {
    const o = this.game.make(compileCard(c).key, seat, "hand");
    this.s.players[seat].hand.push(o.id);
    this.game.touch();
    return o.id;
  }
  onTop(seat: Seat, c: CardInput): number {
    const o = this.game.make(compileCard(c).key, seat, "library");
    this.s.players[seat].library.unshift(o.id);
    return o.id;
  }
  grave(seat: Seat, c: CardInput): number {
    const id = this.onTop(seat, c);
    this.game.move(id, "graveyard");
    this.s.waiting = [];
    return id;
  }
  /** Out already, and long enough to attack. */
  field(seat: Seat, c: CardInput): number {
    const id = this.onTop(seat, c);
    const entering = this.game.enter([id]);
    for (let step = entering.next(); !step.done; ) step = entering.next(this.reply(step.value));
    this.s.objs[id].since = -1;
    this.s.objs[id].tapped = false;
    this.s.waiting = [];
    this.game.touch();
    return id;
  }
  lands(seat: Seat, name: Parameters<typeof basic>[0], n: number) {
    for (let i = 0; i < n; i++) this.field(seat, basic(name));
  }

  /** Gives an answer to whatever is being asked. */
  give(answer: Answer) {
    const next = this.flow.next(answer);
    if (next.done) this.ask = { ask: "priority", seat: 0 };
    else this.ask = next.value;
  }
  private reply(ask: Ask): Answer {
    const own = this.choose(ask);
    if (own) return own;
    switch (ask.ask) {
      case "mulligan": return { keep: true };
      case "priority": return { action: { do: "pass" } };
      case "targets": return { targets: ask.legal.slice(0, Math.max(ask.min, 1)) };
      case "cards": return { ids: ask.ids.slice(0, ask.min) };
      case "option": return { option: 0 };
      case "number": return { number: ask.min };
      case "attack": return { attacks: ask.must.map((id) => ({ id, to: this.game.opponents(ask.seat)[0] })) };
      case "block": return { blocks: [] };
      case "order": return { order: ask.items.map((_, i) => i) };
      case "arrange": return { away: [], top: ask.ids };
    }
  }
  /** Answers questions until someone has priority again. */
  private untilPriority() {
    for (let n = 0; this.ask.ask !== "priority" && !this.s.over; n++) {
      if (n > 500) throw new Error(`Stuck on ${this.ask.ask}`);
      this.give(this.reply(this.ask));
    }
  }

  /** Someone does something the moment they have priority; everyone before them passes. */
  act(seat: Seat, action: Action, targets?: (TargetRef | number)[]) {
    this.untilPriority();
    for (let n = 0; this.ask.seat !== seat; n++) {
      if (n > 4) throw new Error(`${seat} never got priority`);
      this.give({ action: { do: "pass" } });
      this.untilPriority();
    }
    const before = this.choose;
    if (targets) {
      const left = targets.map((t) => (typeof t === "number" ? { obj: t, zcc: this.s.objs[t].zcc } : t));
      this.choose = (ask) => (ask.ask === "targets" ? { targets: left.splice(0, Math.max(ask.max === 99 ? left.length : ask.max, 1)) } : before(ask));
    }
    this.give({ action });
    this.untilPriority();
    this.choose = before;
  }
  cast(seat: Seat, id: number, ...targets: (TargetRef | number)[]) {
    this.act(seat, { do: "cast", id }, targets.length ? targets : undefined);
  }
  /** What this seat could do now. */
  can(seat: Seat, id: number) {
    return this.game.actions(seat).some((a) => "id" in a && a.id === id);
  }

  /** Everyone passes until the top of the stack resolves. */
  resolve() {
    const top = this.s.stack[this.s.stack.length - 1]?.id;
    for (let n = 0; this.s.stack.some((i) => i.id === top) && !this.s.over; n++) {
      if (n > 50) throw new Error("Nothing resolved");
      this.give(this.reply(this.ask));
    }
    this.untilPriority();
  }
  /** Everyone passes until the stack is empty. */
  settle() {
    this.untilPriority();
    for (let n = 0; this.s.stack.length > 0 && !this.s.over; n++) {
      if (n > 200) throw new Error("The stack never emptied");
      this.resolve();
    }
  }
  /** Plays on to a step of someone's turn, the next one if it's already that. */
  to(step: Step, seat: Seat) {
    const from = `${this.s.turn}${this.s.step}`;
    for (let n = 0; ; n++) {
      if (n > 3000) throw new Error(`Never got to ${step}`);
      if (this.s.over) return;
      if (this.ask.ask === "priority" && this.ask.seat === this.s.active && this.s.step === step && this.s.active === seat && this.s.stack.length === 0 && `${this.s.turn}${this.s.step}` !== from) return;
      this.give(this.reply(this.ask));
    }
  }
  /** Attacks with these, one player each, and blocks as told; stops after combat, or once damage is dealt. */
  attack(seat: Seat, attacks: [id: number, to: Seat][], blocks: [blocker: number, attacker: number][] = []) {
    const before = this.choose;
    this.choose = (ask) =>
      ask.ask === "attack" && ask.seat === seat
        ? { attacks: attacks.map(([id, to]) => ({ id, to })) }
        : ask.ask === "block"
          ? { blocks: blocks.filter(([b]) => ask.able.includes(b)).map(([blocker, attacker]) => ({ blocker, attacker })) }
          : before(ask);
    this.to("main2", seat);
    this.choose = before;
  }
}
