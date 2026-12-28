// The dungeons a player can venture into, room by room. Each room's text is
// read like any other ability's.

export interface Room {
  name: string;
  text: string;
  /** Rooms it leads to; the last room has none. */
  next: number[];
}

export const DUNGEONS: Record<string, Room[]> = {
  "Lost Mine of Phandelver": [
    { name: "Cave Entrance", text: "Scry 1.", next: [1, 2] },
    { name: "Goblin Lair", text: "Create a 1/1 red Goblin creature token.", next: [3, 4] },
    { name: "Mine Tunnels", text: "Create a Treasure token.", next: [4, 5] },
    { name: "Storeroom", text: "Put a +1/+1 counter on target creature.", next: [6] },
    { name: "Dark Pool", text: "Each opponent loses 1 life and you gain 1 life.", next: [6] },
    { name: "Fungi Cavern", text: "Target creature gets -4/-0 until your next turn.", next: [6] },
    { name: "Temple of Dumathoin", text: "Draw a card.", next: [] },
  ],
  "Dungeon of the Mad Mage": [
    { name: "Yawning Portal", text: "You gain 1 life.", next: [1] },
    { name: "Dungeon Level", text: "Scry 1.", next: [2, 3] },
    { name: "Goblin Bazaar", text: "Create a Treasure token.", next: [4] },
    { name: "Twisted Caverns", text: "Target creature can't attack until your next turn.", next: [4] },
    { name: "Lost Level", text: "Scry 2.", next: [5, 6] },
    { name: "Runestone Caverns", text: "Exile the top two cards of your library. You may play them this turn.", next: [7] },
    { name: "Muiral's Graveyard", text: "Create two 1/1 black Skeleton creature tokens.", next: [7] },
    { name: "Deep Mines", text: "Scry 3.", next: [8] },
    { name: "Mad Wizard's Lair", text: "Draw three cards.", next: [] },
  ],
  "Tomb of Annihilation": [
    { name: "Trapped Entry", text: "Each player loses 1 life.", next: [1, 2] },
    { name: "Veils of Fear", text: "Each player loses 2 life unless they discard a card.", next: [3] },
    { name: "Oubliette", text: "Discard a card and sacrifice a creature.", next: [4] },
    { name: "Sandfall Cell", text: "Each player loses 2 life unless they sacrifice a creature.", next: [4] },
    { name: "Cradle of the Death God", text: "Create a legendary 4/4 black God Horror creature token named The Atropal with deathtouch.", next: [] },
  ],
};

/** Where the initiative leads. */
export const UNDERCITY = "Undercity";
export const UNDERCITY_ROOMS: Room[] = [
  { name: "Secret Entrance", text: "Search your library for a basic land card, reveal it, put it into your hand, then shuffle.", next: [1, 2] },
  { name: "Forge", text: "Put two +1/+1 counters on target creature.", next: [3, 4] },
  { name: "Lost Well", text: "Scry 2.", next: [4, 5] },
  { name: "Trap!", text: "Target player loses 5 life.", next: [6] },
  { name: "Arena", text: "Goad target creature.", next: [6, 7] },
  { name: "Stash", text: "Create a Treasure token.", next: [7] },
  { name: "Archives", text: "Draw a card.", next: [8] },
  { name: "Catacombs", text: "Create a 4/1 black Skeleton creature token with menace.", next: [8] },
  { name: "Throne of the Dead Three", text: "Reveal the top ten cards of your library. You may put a creature card from among them onto the battlefield and the rest on the bottom of your library in a random order.", next: [] },
];

export const roomsOf = (dungeon: string): Room[] => (dungeon === UNDERCITY ? UNDERCITY_ROOMS : (DUNGEONS[dungeon] ?? []));
