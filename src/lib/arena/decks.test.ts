import { describe, expect, it } from "vitest";
import { basic, card, creature } from "./bench";
import { deckSize, playerNames, tableDeck, type TableDeck } from "./decks";

const krenko = { ...creature("Krenko, Mob Boss", 3, 3, "{T}: Create X 1/1 red Goblin creature tokens, where X is the number of Goblins you control.", { typeLine: "Legendary Creature — Goblin Warrior" }), id: "" };
const DETAILS = { "Krenko, Mob Boss": krenko, "Sol Ring": card("Sol Ring", "Artifact", "{T}: Add {C}{C}."), Mountain: basic("Mountain"), "Typo Card": null };

describe("tableDeck", () => {
  it("leads with the first card that can be a commander, and says what it left out", () => {
    const found = tableDeck("Goblins", [{ name: "sol ring", qty: 1 }, { name: "Krenko, Mob Boss", qty: 1 }, { name: "Mountain", qty: 70 }, { name: "Typo Card", qty: 1 }], DETAILS);
    if (!("deck" in found)) throw new Error(found.error);
    expect(found.deck.commanders.map((c) => c.name)).toEqual(["Krenko, Mob Boss"]);
    expect(found.deck.unknown).toEqual(["Typo Card"]);
    expect(deckSize(found.deck)).toBe(72);
  });

  it("turns down lists without a commander or without enough cards", () => {
    expect(tableDeck("x", [{ name: "Mountain", qty: 99 }], DETAILS)).toEqual({ error: expect.stringMatching(/needs a commander/) });
    expect(tableDeck("x", [{ name: "Krenko, Mob Boss", qty: 1 }, { name: "Mountain", qty: 20 }], DETAILS)).toEqual({ error: expect.stringMatching(/^Only 20 cards/) });
  });
});

describe("playerNames", () => {
  const led = (...names: string[]) => names.map((name): TableDeck => ({ name: "", commanders: [creature(name, 1, 1)], cards: [] }));

  it("calls each player by their commander's own name", () => {
    expect(playerNames(led("Krenko, Mob Boss", "Kykar, Wind's Fury", "Jin-Gitaxias // The Great Synthesis"))).toEqual(["Krenko", "Kykar", "Jin-Gitaxias"]);
  });

  it("numbers doubles and cuts long names at a whole word", () => {
    expect(playerNames(led("Krenko, Mob Boss", "Krenko, Tin Street Kingpin", "Ezio Auditore da Firenze"))).toEqual(["Krenko", "Krenko II", "Ezio Auditore"]);
  });
});
