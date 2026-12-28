import { describe, expect, it } from "vitest";
import { askedOfYou, saidToYou } from "./wording";

describe("saidToYou", () => {
  it.each([
    ["You casts Sol Ring", "You cast Sol Ring"],
    ["You scries 2", "You scry 2"],
    ["You loses 2 life (38)", "You lose 2 life (38)"],
    ["You has the initiative", "You have the initiative"],
    ["You searches and finds nothing", "You search and find nothing"],
    ["You mills to radiation and loses 3 life", "You mill to radiation and lose 3 life"],
    ["You casts Search and finds", "You cast Search and finds"],
    ["Turn 4: You", "Turn 4: your turn"],
    ["Krenko attacks You with Goblin", "Krenko attacks you with Goblin"],
    ["Goblin deals 3 to You (37)", "Goblin deals 3 to you (37)"],
    ["Krenko casts You See a Guard Approach", "Krenko casts You See a Guard Approach"],
  ])("%s", (said, heard) => {
    expect(saidToYou(said)).toBe(heard);
  });
});

describe("askedOfYou", () => {
  it("drops the card's own name and speaks to you", () => {
    expect(askedOfYou("Path to Exile: may search their library for a basic land card", "Path to Exile")).toBe("Search your library for a basic land card");
  });
});
