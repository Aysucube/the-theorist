import { describe, expect, it, vi } from "vitest";
import { parseDeck, parseSearch, type RawDeck } from "./archidekt";

vi.mock("next/cache", () => ({ cacheLife: () => {} }));

const entry = (name: string, quantity = 1, ...categories: string[]) => ({ quantity, categories, card: { oracleCard: { name } } });
const deck = (cards: RawDeck["cards"]): RawDeck => ({
  id: 7,
  name: "Goblins!",
  categories: [{ name: "Commander", includedInDeck: true, isPremier: true }, { name: "Ideas", includedInDeck: false }, { name: "Maybeboard", includedInDeck: true }],
  cards,
});

describe("parseDeck", () => {
  it("takes the commander and the 99, and leaves out what isn't in the deck", () => {
    const found = parseDeck(deck([entry("Krenko, Mob Boss", 1, "Commander"), entry("Mountain", 60, "Land"), entry("Relentless Rats", 39), entry("Sol Ring", 1, "Ideas"), entry("Opt", 1, "Maybeboard"), { ...entry("Shock"), deletedAt: "2026-01-01" }]));
    expect(found).toEqual({ name: "Goblins!", url: "https://archidekt.com/decks/7", commanders: ["Krenko, Mob Boss"], cards: [{ name: "Mountain", qty: 60 }, { name: "Relentless Rats", qty: 39 }] });
  });

  it("turns down decks without a commander, or that aren't finished", () => {
    expect(parseDeck(deck([entry("Mountain", 100, "Land")]))).toBeNull();
    expect(parseDeck(deck([entry("Krenko, Mob Boss", 1, "Commander"), entry("Mountain", 40)]))).toBeNull();
    expect(parseDeck({})).toBeNull();
  });
});

describe("parseSearch", () => {
  it("keeps public decks of exactly 100 cards", () => {
    const results = [{ id: 1, name: "Whole", size: 100, edhBracket: 3 }, { id: 2, name: "Half", size: 52 }, { id: 3, name: "Hidden", size: 100, private: true }, { id: 4, name: "Unrated", size: 100, edhBracket: null }];
    expect(parseSearch({ results })).toEqual([{ id: 1, name: "Whole", bracket: 3 }, { id: 4, name: "Unrated", bracket: undefined }]);
    expect(parseSearch({})).toEqual([]);
  });
});
