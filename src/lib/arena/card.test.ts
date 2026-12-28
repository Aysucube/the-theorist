import { describe, expect, it } from "vitest";
import { card, creature } from "./bench";
import { compileCard, definition, fullyRead } from "./card";

const read = (name: string, typeLine: string, text: string, extra = {}) => compileCard(card(name, typeLine, text, extra));

describe("compileCard", () => {
  it("reads a cost, keywords and size", () => {
    const def = compileCard(creature("Baneslayer Angel", 5, 5, "Flying, first strike, lifelink, protection from Demons and from Dragons", { manaCost: "{3}{W}{W}", keywords: ["Flying", "First strike", "Lifelink", "Protection"] }));
    expect(def.keywords).toEqual(expect.arrayContaining(["flying", "first strike", "lifelink"]));
    expect([def.power, def.toughness, def.cmc]).toEqual([5, 5, 5]);
    expect(def.types).toEqual(["creature"]);
  });

  it("reads mana abilities, basic lands' included", () => {
    expect(read("Forest", "Basic Land — Forest", "({T}: Add {G}.)").abilities).toMatchObject([{ t: "activated", mana: true }]);
    expect(read("Sol Ring", "Artifact", "{T}: Add {C}{C}.").abilities).toMatchObject([{ t: "activated", mana: true }]);
  });

  it("tells triggers, abilities you pay for and standing effects apart", () => {
    const def = read("Three Part Test", "Artifact", "At the beginning of your upkeep, scry 1.\nCreatures you control get +1/+0.\n{2}, {T}: Draw a card.");
    expect(def.abilities.map((a) => a.t).sort()).toEqual(["activated", "static", "trigger"]);
    expect(fullyRead(def)).toBe(true);
  });

  // What the table can carry out by itself. A wording that stops being read here is a rule the player would have to do by hand.
  it.each([
    ["Swords to Plowshares", "Instant", "Exile target creature. Its controller gains life equal to its power."],
    ["Cultivate", "Sorcery", "Search your library for up to two basic land cards, reveal those cards, put one onto the battlefield tapped and the other into your hand, then shuffle."],
    ["Cyclonic Rift", "Instant", "Return target nonland permanent you don't control to its owner's hand.\nOverload {6}{U} (You may cast this spell for its overload cost. If you do, change \"target\" in its text to \"each.\")"],
    ["Blood Artist", "Creature — Vampire", "Whenever this creature or another creature dies, target player loses 1 life and you gain 1 life."],
    ["Smothering Tithe", "Enchantment", "Whenever an opponent draws a card, that player may pay {2}. If the player doesn't, you create a Treasure token. (It's an artifact with \"{T}, Sacrifice this token: Add one mana of any color.\")"],
    ["Doubling Season", "Enchantment", "If an effect would create one or more tokens under your control, it creates twice that many of those tokens instead.\nIf an effect would put one or more counters on a permanent you control, it puts twice that many of those counters on that permanent instead."],
    ["Skullclamp", "Artifact — Equipment", "Equipped creature gets +1/-1.\nWhenever equipped creature dies, draw two cards.\nEquip {1}"],
    ["Fierce Guardianship", "Instant", "If you control a commander, you may cast this spell without paying its mana cost.\nCounter target noncreature spell."],
    ["Toxic Deluge", "Sorcery", "As an additional cost to cast this spell, pay X life.\nAll creatures get -X/-X until end of turn."],
    ["Eternal Witness", "Creature — Human Shaman", "When this creature enters, you may return target card from your graveyard to your hand."],
    ["Anger", "Creature — Incarnation", "Haste\nAs long as this card is in your graveyard and you control a Mountain, creatures you control have haste."],
    ["Rest in Peace", "Enchantment", "When this enchantment enters, exile all graveyards.\nIf a card or token would be put into a graveyard from anywhere, exile it instead."],
    ["Teferi's Protection", "Instant", "Until your next turn, your life total can't change and you gain protection from everything. All permanents you control phase out. (While they're phased out, they're treated as though they don't exist. They phase in before you untap during your untap step.)\nExile Teferi's Protection."],
  ])("reads all of %s", (name, typeLine, text) => {
    expect(read(name, typeLine, text, { power: "1", toughness: "1", manaCost: "{2}" }).unread).toEqual([]);
  });

  it("keeps what it can't read, word for word, instead of guessing", () => {
    const def = read("Unheard Of Test Card", "Sorcery", "Draw two cards.\nEach player swaps seats with the player to their left.");
    expect(fullyRead(def)).toBe(false);
    expect(def.unread.join()).toContain("swaps seats");
  });

  it("reads both faces of a card that turns over", () => {
    const def = compileCard(card("Test Delver // Test Aberration", "Creature — Human Wizard // Creature — Human Insect", "At the beginning of your upkeep, look at the top card of your library. You may reveal that card. If an instant or sorcery card is revealed this way, transform this creature.\n—\nFlying", { layout: "transform", power: "1", toughness: "1", manaCost: "{U}", back: { power: "3", toughness: "2" } }));
    const back = definition(def.other!);
    expect([def.name, back.name, back.power]).toEqual(["Test Delver", "Test Aberration", 3]);
    expect(back.keywords).toContain("flying");
  });
});
