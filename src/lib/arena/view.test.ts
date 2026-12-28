import { describe, expect, it } from "vitest";
import { Bench, card, creature } from "./bench";
import { piles, viewOf } from "./view";

const TOKEN_MAKER = card("Dragon Fodder", "Sorcery", "Create two 1/1 red Goblin creature tokens.", { manaCost: "{1}{R}" });

describe("viewOf", () => {
  it("shows you your hand, and only counts everyone else's", () => {
    const t = new Bench();
    t.hand(0, TOKEN_MAKER);
    t.hand(1, TOKEN_MAKER);
    const view = viewOf(t.game, 0);
    expect(view.hand.map((c) => c.name)).toEqual(["Dragon Fodder"]);
    expect(view.seats[1].hand).toBe(1);
    expect(JSON.stringify(view.seats[1])).not.toContain("Dragon Fodder");
    expect(JSON.stringify(viewOf(t.game, 0))).not.toContain("NaN");
  });

  it("offers what a card could do right now", () => {
    const t = new Bench();
    const fodder = t.hand(0, TOKEN_MAKER);
    const plays = () => viewOf(t.game, 0).hand.find((c) => c.id === fodder)!.plays.filter((p) => p.action.do === "cast");
    expect(plays()).toEqual([]);
    t.lands(0, "Mountain", 2);
    expect(plays().length).toBe(1);
  });

  it("shows the stack with the top first", () => {
    const t = new Bench();
    t.lands(0, "Mountain", 2);
    const bolt = card("Lightning Bolt", "Instant", "Lightning Bolt deals 3 damage to any target.", { manaCost: "{R}" });
    t.cast(0, t.hand(0, bolt), { player: 1 });
    t.cast(0, t.hand(0, bolt), { player: 2 });
    const { stack } = viewOf(t.game, 0);
    expect(stack.length).toBe(2);
    expect(stack[0].id).toBe(t.s.stack[1].id);
  });
});

describe("piles", () => {
  it("piles up tokens that are alike, and not ones that differ", () => {
    const t = new Bench();
    t.lands(0, "Mountain", 2);
    t.cast(0, t.hand(0, TOKEN_MAKER));
    t.settle();
    t.field(0, creature("Goblin Guide", 2, 2));
    const cards = () => piles(viewOf(t.game, 0).seats[0].creatures.filter((c) => /Goblin/.test(c.name)));
    expect(cards().map((c) => c.name).sort()).toEqual(["Goblin", "Goblin Guide"]);
    t.game.addCounters(t.game.field(0).find((id) => t.s.objs[id].token)!, "+1/+1", 1);
    expect(cards().length).toBe(3);
  });
});
