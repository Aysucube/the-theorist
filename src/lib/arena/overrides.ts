// Staples whose printed wording the reader can't follow, said again in words it
// can. Each says the same thing as the card (or the closest the engine has, in
// which case the comment says what's left out). The card still shows its own text.
export const OVERRIDES: Record<string, string> = {
  // The tax is Esper Sentinel's power, which is nearly always 1.
  "Esper Sentinel": "Whenever an opponent casts their first noncreature spell each turn, draw a card unless that player pays {1}.",
  "Arcane Denial": "Counter target spell. Its controller draws two cards. Draw a card.",
  Victimize: "As an additional cost to cast this spell, sacrifice a creature.\nReturn two target creature cards from your graveyard to the battlefield tapped.",
  // Leaves out cards reaching graveyards from elsewhere, and leaving them.
  "Syr Konrad, the Grim": "Whenever another creature dies, Syr Konrad deals 1 damage to each opponent.\n{1}{B}: Each player mills a card.",
  // The Auras that raise the dead, without the creature going when they do.
  "Animate Dead": "When Animate Dead enters, put target creature card from a graveyard onto the battlefield under your control.",
  Necromancy: "When Necromancy enters, put target creature card from a graveyard onto the battlefield under your control.",
  "Dance of the Dead": "When Dance of the Dead enters, put target creature card from a graveyard onto the battlefield tapped under your control.",
  // Manifest and cloak: a face-down 2/2, without turning it face up.
  "Reality Shift": "Exile target creature. Its controller creates a 2/2 colorless Manifest creature token.",
};
