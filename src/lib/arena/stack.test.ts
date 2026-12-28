import { describe, expect, it } from "vitest";
import { Bench, card, creature } from "./bench";

const BOLT = card("Lightning Bolt", "Instant", "Lightning Bolt deals 3 damage to any target.", { manaCost: "{R}" });
const COUNTERSPELL = card("Counterspell", "Instant", "Counter target spell.", { manaCost: "{U}{U}" });
const GROWTH = card("Giant Growth", "Instant", "Target creature gets +3/+3 until end of turn.", { manaCost: "{G}" });
const BEAR = creature("Grizzly Bears", 2, 2, "", { manaCost: "{1}{G}" });
const WARDEN = creature("Soul Warden", 1, 1, "Whenever another creature enters, you gain 1 life.", { manaCost: "{W}" });

describe("the stack", () => {
  it("resolves the last thing first, after everyone passes", () => {
    const t = new Bench();
    t.lands(0, "Forest", 1);
    t.lands(1, "Mountain", 1);
    const bear = t.field(0, BEAR);
    t.cast(0, t.hand(0, GROWTH), bear);
    t.cast(1, t.hand(1, BOLT), bear);
    expect(t.stack).toEqual(["Giant Growth", "Lightning Bolt"]);
    // The bolt lands on a 2/2, and the growth has nothing left to grow.
    t.resolve();
    expect(t.zone(bear)).toBe("graveyard");
    expect(t.stack).toEqual(["Giant Growth"]);
    t.resolve();
    expect(t.stack).toEqual([]);
  });

  it("saves the bear when the growth goes on top", () => {
    const t = new Bench();
    t.lands(0, "Mountain", 1);
    t.lands(1, "Forest", 1);
    const bear = t.field(1, BEAR);
    t.cast(0, t.hand(0, BOLT), bear);
    t.cast(1, t.hand(1, GROWTH), bear);
    t.settle();
    expect(t.zone(bear)).toBe("battlefield");
    expect(t.size(bear)).toBe("5/5");
    t.to("upkeep", 1);
    expect(t.size(bear)).toBe("2/2");
  });

  it("keeps priority with whoever acted, then goes around the table", () => {
    const t = new Bench();
    t.lands(0, "Mountain", 2);
    t.cast(0, t.hand(0, BOLT), { player: 2 });
    expect(t.ask).toMatchObject({ ask: "priority", seat: 0 });
    t.cast(0, t.hand(0, BOLT), { player: 3 });
    const order: number[] = [];
    for (let i = 0; i < 4; i++) {
      order.push(t.ask.seat);
      t.give({ action: { do: "pass" } });
    }
    expect(order).toEqual([0, 1, 2, 3]);
    // Only the top one resolved, and the player whose turn it is goes first again.
    expect([t.life(2), t.life(3)]).toEqual([40, 37]);
    expect(t.stack).toEqual(["Lightning Bolt"]);
    expect(t.ask).toMatchObject({ ask: "priority", seat: 0 });
  });

  it("lets a counterspell be countered", () => {
    const t = new Bench();
    t.lands(0, "Mountain", 1);
    t.lands(0, "Island", 2);
    t.lands(1, "Island", 2);
    const bolt = t.hand(0, BOLT);
    t.cast(0, bolt, { player: 1 });
    const boltItem = t.s.stack[0].id;
    t.cast(1, t.hand(1, COUNTERSPELL), { stack: boltItem });
    t.cast(0, t.hand(0, COUNTERSPELL), { stack: t.s.stack[1].id });
    t.settle();
    expect(t.life(1)).toBe(37);
    expect(t.zone(bolt)).toBe("graveyard");
  });

  it("only takes sorcery-speed things in your own main phase with nothing on the stack", () => {
    const t = new Bench();
    t.lands(0, "Mountain", 1);
    t.lands(0, "Forest", 2);
    t.lands(1, "Forest", 2);
    const mine = t.hand(0, BEAR);
    const theirs = t.hand(1, BEAR);
    expect(t.can(0, mine)).toBe(true);
    expect(t.can(1, theirs)).toBe(false);
    t.cast(0, t.hand(0, BOLT), { player: 1 });
    expect(t.can(0, mine)).toBe(false);
    t.settle();
    expect(t.can(0, mine)).toBe(true);
  });

  it("puts triggers on the stack by themselves, over what's already there", () => {
    const t = new Bench();
    t.lands(0, "Forest", 2);
    t.lands(1, "Mountain", 1);
    t.field(0, WARDEN);
    t.cast(0, t.hand(0, BEAR));
    t.resolve();
    expect(t.stack).toEqual(["Soul Warden"]);
    // It can be answered like anything else, and still resolves once its source is gone.
    t.cast(1, t.hand(1, BOLT), t.game.field(0).find((id) => t.game.name(id) === "Soul Warden")!);
    t.settle();
    expect(t.life(0)).toBe(41);
  });

  it("puts the active player's triggers on first, so theirs happen last", () => {
    const t = new Bench();
    t.lands(0, "Forest", 2);
    t.field(0, WARDEN);
    t.field(2, WARDEN);
    t.field(1, WARDEN);
    t.cast(0, t.hand(0, BEAR));
    t.resolve();
    expect(t.s.stack.map((i) => i.controller)).toEqual([0, 1, 2]);
    t.settle();
    expect([0, 1, 2, 3].map((p) => t.life(p))).toEqual([41, 41, 41, 40]);
  });

  it("asks you to order your own triggers", () => {
    const t = new Bench();
    t.lands(0, "Forest", 2);
    t.field(0, WARDEN);
    t.field(0, card("Impact Tremors", "Enchantment", "Whenever a creature you control enters, this enchantment deals 1 damage to each opponent."));
    let asked: string[] = [];
    t.choose = (ask) => {
      if (ask.ask !== "order") return undefined;
      asked = ask.items.map((i) => i.name);
      return { order: [ask.items.findIndex((i) => i.name === "Impact Tremors"), ask.items.findIndex((i) => i.name === "Soul Warden")] };
    };
    t.cast(0, t.hand(0, BEAR));
    t.resolve();
    expect(asked.sort()).toEqual(["Impact Tremors", "Soul Warden"]);
    expect(t.stack).toEqual(["Impact Tremors", "Soul Warden"]);
  });

  it("does nothing when its only target is gone", () => {
    const t = new Bench();
    t.lands(0, "Mountain", 2);
    const bear = t.field(1, BEAR);
    const drain = card("Vampire's Bite Test", "Instant", "Vampire's Bite Test deals 3 damage to target creature. You gain 3 life.", { manaCost: "{R}" });
    t.cast(0, t.hand(0, drain), bear);
    t.cast(0, t.hand(0, BOLT), bear);
    t.settle();
    expect(t.life(0)).toBe(40);
  });

  it("stops everyone from answering a split second spell", () => {
    const t = new Bench();
    t.lands(0, "Swamp", 3);
    t.lands(1, "Island", 2);
    const bear = t.field(1, BEAR);
    t.cast(0, t.hand(0, card("Sudden Death", "Instant", "Split second (As long as this spell is on the stack, players can't cast spells or activate abilities that aren't mana abilities.)\nTarget creature gets -4/-4 until end of turn.", { manaCost: "{1}{B}{B}", keywords: ["Split second"] })), bear);
    expect(t.can(1, t.hand(1, COUNTERSPELL))).toBe(false);
    t.settle();
    expect(t.zone(bear)).toBe("graveyard");
  });

  it("draws the cascade out before the spell that caused it", () => {
    const t = new Bench();
    t.lands(0, "Mountain", 4);
    t.onTop(0, BOLT);
    t.onTop(0, card("Wastes", "Basic Land", "{T}: Add {C}."));
    t.choose = (ask) => (ask.ask === "targets" ? { targets: [{ player: 1 }] } : undefined);
    const elf = t.hand(0, creature("Cascade Test Elf", 3, 2, "Cascade (When you cast this spell, exile cards from the top of your library until you exile a nonland card that costs less. You may cast it without paying its mana cost. Put the exiled cards on the bottom of your library in a random order.)", { manaCost: "{2}{R}{R}", keywords: ["Cascade"] }));
    t.cast(0, elf);
    t.resolve();
    expect(t.stack).toEqual(["Cascade Test Elf", "Lightning Bolt"]);
    t.settle();
    expect(t.life(1)).toBe(37);
    expect(t.zone(elf)).toBe("battlefield");
  });
});
