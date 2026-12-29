import { describe, expect, it } from "vitest";
import { basic, benchDeck, card, creature } from "./bench";
import { DEFAULT_STOPS, packAnswers, Session, unpackAnswers, YOU, type Handling } from "./session";
import type { Answer } from "./types";

const HANDLING: Handling = { stops: DEFAULT_STOPS, full: false, skip: null, byHand: "mine" };
const PASS: Answer = { action: { do: "pass" } };

const DECK = [
  { card: basic("Forest"), qty: 34 },
  { card: creature("Grizzly Bears", 2, 2, "", { manaCost: "{1}{G}" }), qty: 20 },
  { card: creature("Test Warden", 1, 1, "Whenever another creature enters, you gain 1 life.", { manaCost: "{G}" }), qty: 12 },
  { card: card("Test Tremors", "Enchantment", "Whenever a creature you control enters, this enchantment deals 1 damage to each opponent.", { manaCost: "{G}" }), qty: 12 },
  { card: creature("Craw Wurm", 6, 4, "", { manaCost: "{4}{G}{G}" }), qty: 15 },
];
const table = () => ["You", "Ben", "Cai", "Dee"].map((n) => benchDeck(n, DECK));

/** Plays like someone in a hurry: every land and spell as soon as it's offered. */
function play(session: Session, decisions: number, onAsk?: (session: Session) => void) {
  for (let n = 0; n < decisions && !session.over; ) {
    if (session.step(HANDLING)) continue;
    onAsk?.(session);
    session.answer(decide(session));
    n++;
  }
}
function decide({ ask, game }: Session): Answer {
  if (!ask) return PASS;
  if (ask.ask === "mulligan") return { keep: true };
  if (ask.ask === "priority") {
    const act = game.s.stack.length === 0 ? game.actions(YOU).find((a) => a.do === "land" || a.do === "cast") : undefined;
    return act ? { action: act } : PASS;
  }
  if (ask.ask === "attack") return { attacks: ask.able.map((id) => ({ id, to: game.opponents(YOU)[0] })) };
  if (ask.ask === "order") return { order: ask.items.map((_, i) => i).reverse() };
  if (ask.ask === "block") return { blocks: [] };
  if (ask.ask === "targets") return { targets: ask.legal.slice(0, ask.min) };
  if (ask.ask === "cards") return { ids: ask.ids.slice(0, ask.min) };
  if (ask.ask === "arrange") return { away: [], top: ask.ids };
  return ask.ask === "number" ? { number: ask.min } : { option: 0 };
}
const standing = ({ game: { s } }: Session) => JSON.stringify([s.turn, s.step, s.rng, s.players.map((p) => [p.life, p.hand, p.library.length]), s.battlefield, s.log.length]);

describe("Session", () => {
  it("plays a whole game to a winner", () => {
    const session = new Session(table().slice(0, 2), 11);
    play(session, 2000);
    expect(session.over).toBe(true);
    expect(session.game.s.winner).not.toBeNull();
  });

  it("is the same game again from its answers", () => {
    const session = new Session(table(), 21);
    play(session, 40);
    const again = Session.from(JSON.parse(JSON.stringify(session.save())));
    expect(again && standing(again)).toBe(standing(session));
  });

  it("won't pick up a game whose cards have changed since", () => {
    const session = new Session(table(), 21);
    play(session, 40);
    const saved = session.save();
    expect(Session.from({ ...saved, engine: saved.engine + 1 })).toBeNull();
    expect(Session.from({ ...saved, check: "something else" })).toBeNull();
    expect(Session.from({ ...saved, seed: saved.seed + 1 })).toBeNull();
  });

  it("undoes one decision at a time, all the way back", () => {
    const session = new Session(table(), 31);
    const before: string[] = [];
    play(session, 25, (s) => before.push(standing(s)));
    while (session.canUndo) {
      session.undo();
      expect(standing(session)).toBe(before.pop());
    }
    expect(before).toEqual([]);
  });

  it("asks for the order of the same triggers once, until that's undone", () => {
    const session = new Session(table(), 43);
    const asked: string[] = [];
    let marks = 0;
    play(session, 400, (s) => {
      if (s.ask?.ask !== "order") return;
      asked.push(s.ask.items.map((i) => i.name).sort().join());
      marks = s.marks.length;
    });
    expect(asked.length).toBeGreaterThan(0);
    expect(new Set(asked).size).toBe(asked.length);
    while (session.marks.length > marks) session.undo();
    expect(session.ask?.ask).toBe("order");
  });

  it("stops at every chance to act under full control, and at none until your next turn when skipping", () => {
    const session = new Session(table(), 51);
    play(session, 6);
    const full = { ...HANDLING, full: true };
    while (session.ask?.seat !== YOU) session.step(full);
    expect(session.waiting(full)).toBe(true);
    const turn = session.game.s.turn;
    const skipping: Handling = { ...HANDLING, skip: "mine" };
    while (session.step(skipping));
    expect(session.game.s.turn).toBeGreaterThanOrEqual(turn);
    expect(session.over || session.ask?.ask !== "priority" || session.game.s.active === YOU).toBe(true);
  });

  /** Sends back that many hands, then keeps one. */
  function mulligan(session: Session, times: number) {
    for (let sent = 0; session.game.s.turn === 0; ) {
      if (session.ask?.seat !== YOU) session.step(HANDLING);
      else if (session.ask.ask === "mulligan") session.answer({ keep: sent++ >= times });
      else session.answer(decide(session));
    }
    return session.game.s.players[YOU].hand.length;
  }
  const kept = (session: Session) => session.game.s.log.filter((l) => / keeps? \d/.test(l.text)).map((l) => Number(l.text.match(/\d+$/)![0]));

  it("puts a card back for each regular mulligan after the first", () => {
    expect([0, 1, 2, 4].map((times) => mulligan(new Session(table(), 61), times))).toEqual([7, 7, 6, 4]);
    expect(mulligan(new Session(table(), 61), 20)).toBe(2);
  });

  it("never puts any back for friendly ones, for anyone at the table", () => {
    for (const times of [1, 3, 12]) {
      const session = new Session(table(), 61, "friendly");
      expect(mulligan(session, times)).toBe(7);
      expect(session.game.s.players[YOU].mulligans).toBe(times);
      expect(kept(session)).toEqual([7, 7, 7, 7]);
    }
  });

  it("has the computer hold out for a good hand when another costs nothing, but not forever", () => {
    const landless = ["You", "Ben"].map((n) => benchDeck(n, [{ card: creature("Grizzly Bears", 2, 2, "", { manaCost: "{1}{G}" }), qty: 99 }]));
    const taken = (rule: "regular" | "friendly") => {
      const session = new Session(landless, 61, rule);
      mulligan(session, 0);
      return session.game.s.players[1].mulligans;
    };
    expect([taken("regular"), taken("friendly")]).toEqual([3, 8]);
  });

  it("picks a game up again with the mulligans it began with, regular for older ones", () => {
    const friendly = new Session(table(), 61, "friendly");
    mulligan(friendly, 3);
    const saved = friendly.save();
    expect(standing(Session.from(JSON.parse(JSON.stringify(saved)))!)).toBe(standing(friendly));
    const regular = new Session(table(), 61);
    mulligan(regular, 3);
    const { mulligan: rule, ...older } = regular.save();
    expect(rule).toBe("regular");
    expect(standing(Session.from(older)!)).toBe(standing(regular));
    while (friendly.ask?.ask !== "mulligan") friendly.undo();
    expect(friendly.ask).toMatchObject({ taken: 3, rule: "friendly" });
  });

  it("folds runs of passes together when saving", () => {
    const answers: Answer[] = [PASS, PASS, { keep: true }, PASS];
    expect(packAnswers(answers)).toEqual([2, { keep: true }, 1]);
    expect(unpackAnswers(packAnswers(answers))).toEqual(answers);
  });
});
