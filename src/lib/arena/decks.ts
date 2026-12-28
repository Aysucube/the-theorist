// Turning deck lists into decks the arena can shuffle up: who leads them, which
// lines count, and whether there's enough of a deck to play.
import { canBeCommander } from "@/lib/commander-rules";
import type { CardDetails } from "@/lib/types";

export type DeckSite = "any" | "edhrec" | "archidekt";
export const DECK_SITES: { id: DeckSite; label: string }[] = [
  { id: "any", label: "Either site" },
  { id: "edhrec", label: "EDHREC" },
  { id: "archidekt", label: "Archidekt" },
];

export type Strength = "any" | "core" | "upgraded" | "optimized" | "cedh";
export const STRENGTHS: { id: Strength; label: string; bracket?: number }[] = [
  { id: "any", label: "Any strength" },
  { id: "core", label: "Casual (bracket 2)", bracket: 2 },
  { id: "upgraded", label: "Upgraded (bracket 3)", bracket: 3 },
  { id: "optimized", label: "Optimized (bracket 4)", bracket: 4 },
  { id: "cedh", label: "cEDH (bracket 5)", bracket: 5 },
];

/** A seat's wish: any deck at all, or one led by a commander. */
export interface DeckWish {
  site: DeckSite;
  strength: Strength;
  commander?: string;
}

/** POST /api/arena/decks { wishes, avoid } */
export interface DecksRequest {
  wishes: DeckWish[];
  /** Commanders already at the table, so nobody random doubles them. */
  avoid?: string[];
}
export interface TableDeck {
  name: string;
  /** Where the list came from, when it's from a deck site. */
  url?: string;
  commanders: CardDetails[];
  cards: { card: CardDetails; qty: number }[];
  /** Cards on the list no one has heard of, left out of the deck. */
  unknown?: string[];
}
/** One answer per wish, in order: its deck, or why there isn't one. */
export interface DecksResponse {
  decks: ({ deck: TableDeck } | { error: string })[];
}

/** As many whole words as fit on a seat, not ending on an "of". */
const cut = (name: string) => (name.length <= 22 ? name : name.slice(0, 23).replace(/\s+\S*$/, "").replace(/(\s(of|the|and|da|de|von|to))+$/i, ""));

/**
 * What to call each computer player: their commander's own name ("Krenko, Mob
 * Boss" is Krenko), numbered when two sit down with the same one.
 */
export function playerNames(decks: TableDeck[]): string[] {
  const short = decks.map(({ commanders: [lead] }) => {
    const name = lead.name.split(" // ")[0];
    const own = name.split(/,| the | of /)[0].trim();
    return cut(own.length >= 3 ? own : name);
  });
  const seen = new Map<string, number>();
  return short.map((name) => {
    const n = (seen.get(name) ?? 0) + 1;
    seen.set(name, n);
    return n === 1 ? name : `${name} ${["II", "III", "IV"][n - 2]}`;
  });
}

/** Fewer cards than this and it isn't worth shuffling. */
export const MIN_CARDS = 60;

/** A list and its cards' details, as a deck. `lead` names the commanders; without it, the list's first card that can be one leads. */
export function tableDeck(name: string, list: { name: string; qty: number }[], details: Record<string, CardDetails | null | undefined>, lead: string[] = [], url?: string): { deck: TableDeck } | { error: string } {
  const at = new Map(Object.entries(details).map(([key, card]) => [key.trim().toLowerCase(), card]));
  const find = (n: string) => at.get(n.trim().toLowerCase()) ?? undefined;
  let commanders = lead.flatMap((n) => find(n) ?? []);
  if (commanders.length === 0) {
    const first = list.map((c) => find(c.name)).find((c) => c && (c.canBeCommander ?? canLead(c)));
    if (!first) return { error: "It needs a commander: put a legendary creature on the list." };
    commanders = [first];
  }
  const led = new Set(commanders.map((c) => c.name));
  const unknown = list.filter((c) => !find(c.name)).map((c) => c.name);
  const cards = list.flatMap(({ name: n, qty }) => {
    const card = find(n);
    return card && !led.has(card.name) ? [{ card, qty: Math.min(qty, 99) }] : [];
  });
  const total = cards.reduce((sum, c) => sum + c.qty, 0);
  if (total < MIN_CARDS) return { error: `Only ${total} cards. A deck needs at least ${MIN_CARDS} besides its commander.` };
  return { deck: { name, url, commanders, cards, ...(unknown.length > 0 ? { unknown } : {}) } };
}

/** For details saved before they said so themselves. */
function canLead(card: CardDetails): boolean {
  return canBeCommander({ typeLine: card.typeLine.split(" // ")[0], oracleText: card.oracleText.split("\n—\n")[0], power: card.power, toughness: card.toughness });
}

export const deckSize = (deck: TableDeck) => deck.commanders.length + deck.cards.reduce((sum, c) => sum + c.qty, 0);
