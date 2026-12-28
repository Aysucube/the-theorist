import { describe, expect, it } from "vitest";
import { Bench, card, creature } from "./bench";

const BEAR = creature("Grizzly Bears", 2, 2, "", { manaCost: "{1}{G}" });
const kw = (name: string, power: number, toughness: number, words: string) => creature(name, power, toughness, words, { keywords: words.split(", ") });

describe("combat", () => {
  it("deals damage to players, and to creatures at the same time", () => {
    const t = new Bench();
    const [a, b] = [t.field(0, BEAR), t.field(0, BEAR)];
    const wall = t.field(1, creature("Hill Giant", 3, 3));
    t.attack(0, [[a, 1], [b, 2]], [[wall, a]]);
    expect([t.life(1), t.life(2)]).toEqual([40, 38]);
    expect([t.zone(a), t.zone(b), t.zone(wall)]).toEqual(["graveyard", "battlefield", "battlefield"]);
  });

  it("knows first strike, deathtouch, trample and lifelink", () => {
    const t = new Bench();
    const knight = t.field(0, kw("White Knight", 2, 2, "First strike"));
    const wurm = t.field(0, kw("Trampling Wurm", 6, 6, "Trample"));
    const link = t.field(0, kw("Lifelink Cat", 3, 3, "Lifelink"));
    const [one, two] = [t.field(1, BEAR), t.field(1, BEAR)];
    const rat = t.field(2, kw("Typhoid Rats", 1, 1, "Deathtouch"));
    t.attack(0, [[knight, 1], [wurm, 1], [link, 2]], [[one, knight], [two, wurm], [rat, link]]);
    expect(t.zone(knight)).toBe("battlefield");
    expect(t.zone(one)).toBe("graveyard");
    expect(t.life(1)).toBe(36);
    expect([t.zone(link), t.zone(rat)]).toEqual(["graveyard", "graveyard"]);
    expect(t.life(0)).toBe(43);
  });

  it("taps attackers unless they're vigilant, and keeps new creatures home unless they're hasty", () => {
    const t = new Bench();
    const [bear, angel] = [t.field(0, BEAR), t.field(0, kw("Serra Angel", 4, 4, "Flying, Vigilance"))];
    t.lands(0, "Forest", 2);
    const fresh = t.hand(0, BEAR);
    t.cast(0, fresh);
    t.settle();
    expect(t.game.canAttack(fresh)).toBe(false);
    t.attack(0, [[bear, 1], [angel, 1]]);
    expect([bear, angel].map((id) => t.s.objs[id].tapped)).toEqual([true, false]);
  });

  it("only lets flyers and reach block flyers, and wants two blockers for menace", () => {
    const t = new Bench();
    const bird = t.field(0, kw("Storm Crow", 1, 2, "Flying"));
    const thug = t.field(0, kw("Menacing Thug", 3, 3, "Menace"));
    const [bear, spider] = [t.field(1, BEAR), t.field(1, kw("Giant Spider", 2, 4, "Reach"))];
    expect([bear, spider].map((id) => t.game.canBlock(id, bird))).toEqual([false, true]);
    // One blocker alone isn't a legal block, so it goes through.
    t.attack(0, [[thug, 1]], [[bear, thug]]);
    expect(t.life(1)).toBe(37);
    expect(t.zone(bear)).toBe("battlefield");
  });

  it("keeps creatures from the player they may not attack", () => {
    const t = new Bench();
    t.field(1, card("Ghostly Test Moat", "Enchantment", "Creatures can't attack you."));
    const bear = t.field(0, BEAR);
    expect([1, 2].map((p) => t.game.barred(bear, p))).toEqual([true, false]);
  });
});

describe("what happens by itself", () => {
  it("kills creatures with no toughness, players with no life, and the lesser of two legends", () => {
    const t = new Bench();
    t.lands(0, "Swamp", 1);
    const bear = t.field(1, BEAR);
    t.cast(0, t.hand(0, card("Disfigure", "Instant", "Target creature gets -2/-2 until end of turn.", { manaCost: "{B}" })), bear);
    t.settle();
    expect(t.zone(bear)).toBe("graveyard");
    const isamaru = creature("Isamaru, Hound of Konda", 2, 2, "", { typeLine: "Legendary Creature — Dog" });
    const both = [t.field(0, isamaru), t.field(0, isamaru)];
    t.game.loseLife(3, 40);
    t.to("combat", 0);
    expect(both.map((id) => t.zone(id)).sort()).toEqual(["battlefield", "graveyard"]);
    expect(t.s.players[3].lost).toBe(true);
  });

  it("cancels +1/+1 and -1/-1 counters out, and lets indestructible survive damage", () => {
    const t = new Bench();
    const bear = t.field(0, BEAR);
    t.game.addCounters(bear, "+1/+1", 2);
    t.game.addCounters(bear, "-1/-1", 1);
    const myr = t.field(1, kw("Darksteel Myr", 0, 1, "Indestructible"));
    const giant = t.field(0, creature("Hill Giant", 3, 3));
    t.attack(0, [[giant, 1]], [[myr, giant]]);
    expect(t.size(bear)).toBe("3/3");
    expect(t.s.objs[bear].counters).toEqual({ "+1/+1": 1 });
    expect(t.zone(myr)).toBe("battlefield");
  });

  it("ends the game when one player is left", () => {
    const t = new Bench(2);
    t.game.loseLife(1, 40);
    t.to("combat", 0);
    expect([t.s.over, t.s.winner]).toEqual([true, 0]);
  });
});

describe("commander", () => {
  it("costs two more each time, and may go back to the command zone", () => {
    const t = new Bench();
    t.lands(0, "Swamp", 4);
    const captain = t.s.players[0].command[0];
    const cost = () => t.game.castCost(0, captain).generic;
    expect(cost()).toBe(2);
    t.cast(0, captain);
    t.settle();
    expect(t.zone(captain)).toBe("battlefield");
    t.choose = (ask) => (ask.ask === "option" && ask.purpose === "yesno" ? { option: 0 } : undefined);
    t.game.destroy([captain]);
    t.to("combat", 0);
    expect(t.zone(captain)).toBe("command");
    expect(cost()).toBe(4);
  });

  it("ends a player at 21 combat damage from one commander", () => {
    const t = new Bench();
    t.lands(0, "Swamp", 2);
    const captain = t.s.players[0].command[0];
    t.cast(0, captain);
    t.settle();
    t.s.objs[captain].since = -1;
    t.game.addCounters(captain, "+1/+1", 19);
    t.attack(0, [[captain, 2]]);
    expect(t.s.players[2].lost).toBe(true);
    expect(t.log.some((l) => /21 combat damage/.test(l))).toBe(true);
  });
});

describe("cards", () => {
  it("runs death triggers and lords", () => {
    const t = new Bench();
    t.lands(0, "Swamp", 4);
    t.field(0, creature("Zulaport Cutthroat", 1, 1, "Whenever this creature or another creature you control dies, each opponent loses 1 life and you gain 1 life."));
    const lord = t.field(0, creature("Bear Lord", 2, 2, "Other Bears you control get +1/+1."));
    const bear = t.field(0, BEAR);
    expect([t.size(bear), t.size(lord)]).toEqual(["3/3", "2/2"]);
    t.cast(0, t.hand(0, card("Damnation", "Sorcery", "Destroy all creatures. They can't be regenerated.", { manaCost: "{2}{B}{B}" })));
    t.settle();
    expect([0, 1, 2, 3].map((p) => t.life(p))).toEqual([43, 37, 37, 37]);
  });

  it("makes tokens, twice as many with a doubler", () => {
    const t = new Bench();
    t.lands(0, "Mountain", 4);
    const fodder = card("Dragon Fodder", "Sorcery", "Create two 1/1 red Goblin creature tokens.", { manaCost: "{1}{R}" });
    t.cast(0, t.hand(0, fodder));
    t.settle();
    expect(t.tokens(0)).toBe(2);
    t.field(0, card("Parallel Lives", "Enchantment", "If an effect would create one or more tokens under your control, it creates twice that many of those tokens instead."));
    t.cast(0, t.hand(0, fodder));
    t.settle();
    expect(t.tokens(0)).toBe(6);
  });

  it("gives everyone the choice on a tax", () => {
    const t = new Bench();
    t.field(1, card("Rhystic Study", "Enchantment", "Whenever an opponent casts a spell, you may draw a card unless that player pays {1}."));
    t.lands(0, "Forest", 2);
    const had = t.s.players[1].hand.length;
    t.cast(0, t.hand(0, BEAR));
    expect(t.stack).toEqual(["Grizzly Bears", "Rhystic Study"]);
    t.settle();
    // Both Forests went on the bear, so there's nothing to pay with.
    expect(t.s.players[1].hand.length).toBe(had + 1);
  });

  it("exiles for as long as the card is there", () => {
    const t = new Bench();
    t.lands(0, "Plains", 3);
    const bear = t.field(1, BEAR);
    const ring = t.hand(0, card("Oblivion Test Ring", "Enchantment", "When this enchantment enters, exile target nonland permanent an opponent controls until this enchantment leaves the battlefield.", { manaCost: "{2}{W}" }));
    t.cast(0, ring);
    t.settle();
    expect(t.zone(bear)).toBe("exile");
    t.game.destroy([ring]);
    t.to("combat", 0);
    expect(t.game.field(1).map((id) => t.game.name(id))).toContain("Grizzly Bears");
  });

  it("asks for a side as a Siege enters, and only that side works", () => {
    const t = new Bench();
    t.lands(0, "Swamp", 1);
    const siege = card("Test Siege", "Enchantment", "As this enchantment enters, choose Khans or Dragons.\n• Khans — At the beginning of your end step, you draw a card.\n• Dragons — At the beginning of your end step, you gain 5 life.", { manaCost: "{B}" });
    t.choose = (ask) => (ask.ask === "option" && ask.options.includes("Dragons") ? { option: ask.options.indexOf("Dragons") } : undefined);
    t.cast(0, t.hand(0, siege));
    t.settle();
    const had = t.s.players[0].hand.length;
    t.to("upkeep", 1);
    expect(t.life(0)).toBe(45);
    expect(t.s.players[0].hand.length).toBe(had);
  });

  it("hurts for the mana value of the card Yuriko turns up", () => {
    const t = new Bench();
    const ninja = t.field(0, creature("Yuriko, the Tiger's Shadow", 1, 3, "Whenever a Ninja you control deals combat damage to a player, reveal the top card of your library and put that card into your hand. Each opponent loses life equal to that card's mana value.", { typeLine: "Legendary Creature — Human Ninja" }));
    t.onTop(0, creature("Big Test Beast", 7, 7, "", { manaCost: "{5}{G}{G}" }));
    t.attack(0, [[ninja, 1]]);
    expect([1, 2, 3].map((p) => t.life(p))).toEqual([32, 33, 33]);
    expect(t.s.players[0].hand.map((id) => t.game.name(id))).toContain("Big Test Beast");
  });

  it("leaves one thing to do by hand for the part it can't read", () => {
    const t = new Bench();
    t.lands(0, "Swamp", 1);
    t.cast(0, t.hand(0, card("Baffling Test Rite", "Sorcery", "You gain 2 life. Everyone at the table hums a tune. The tallest player bows.", { manaCost: "{B}" })));
    t.settle();
    expect(t.life(0)).toBe(42);
    const todo = t.s.log.filter((l) => l.todo).map((l) => l.text);
    expect(todo).toEqual(["Baffling Test Rite: Everyone at the table hums a tune. The tallest player bows."]);
  });
});
