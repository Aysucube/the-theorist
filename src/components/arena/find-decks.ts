import { parseDeckList, type DeckCard } from "@/lib/deck";
import { tableDeck, type DecksRequest, type DecksResponse, type TableDeck } from "@/lib/arena/decks";
import type { SavedDeck } from "@/lib/deck-beta/store";
import type { CardDetails } from "@/lib/types";
import type { SeatChoice } from "./store";

export type Found = { deck: TableDeck } | { error: string };

/** Card names in one request (see MAX_DECK_CARDS). */
const BATCH = 150;

async function post<T>(url: string, body: unknown): Promise<T> {
  const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const answer = (await res.json().catch(() => null)) as (T & { error?: string }) | null;
  if (!res.ok || !answer) throw new Error(res.status === 429 ? "Too many decks at once. Wait a minute." : (answer?.error ?? "That didn’t work. Try again."));
  return answer;
}

/** A list of your own, with every card's details. */
async function fromList(name: string, cards: DeckCard[], commander?: string): Promise<Found> {
  if (cards.length === 0) return { error: "Paste a deck list first." };
  const names = [...new Set([...(commander ? [commander] : []), ...cards.map((c) => c.name)])];
  const details: Record<string, CardDetails | null> = {};
  for (let i = 0; i < names.length; i += BATCH) Object.assign(details, (await post<{ cards: Record<string, CardDetails | null> }>("/api/deck-beta/cards", { names: names.slice(i, i + BATCH) })).cards);
  const lead = commander && details[commander] ? [commander] : [];
  const found = tableDeck(name, cards, details, lead);
  // A pasted list goes by whoever leads it.
  return "deck" in found && !name ? { deck: { ...found.deck, name: found.deck.commanders[0].name } } : found;
}

/**
 * The deck for each seat asked for, all at once: yours from this device, the
 * rest from the deck sites. `avoid` names commanders already sitting down.
 */
export async function findDecks(choices: SeatChoice[], saved: SavedDeck[], avoid: string[]): Promise<Found[]> {
  const out: Found[] = choices.map(() => ({ error: "Not found." }));
  const wished = choices.flatMap((c, i) => (c.from === "random" || c.from === "commander" ? [{ i, wish: { site: c.site, strength: c.strength, ...(c.from === "commander" ? { commander: c.name } : {}) } }] : []));
  const explain = (error: unknown): Found => ({ error: error instanceof TypeError ? "Couldn’t connect. Check your internet and try again." : error instanceof Error ? error.message : "That didn’t work. Try again." });
  await Promise.all([
    ...choices.map(async (c, i) => {
      if (c.from === "list") out[i] = await fromList("", parseDeckList(c.text)).catch(explain);
      if (c.from === "saved") {
        const deck = saved.find((d) => d.id === c.id);
        out[i] = deck ? await fromList(deck.name, deck.cards, deck.commander).catch(explain) : { error: "That deck isn’t in My Decks anymore. Pick another." };
      }
    }),
    wished.length > 0 &&
      post<DecksResponse>("/api/arena/decks", { wishes: wished.map((w) => w.wish), avoid } satisfies DecksRequest)
        .then(({ decks }) => decks.forEach((d, at) => (out[wished[at].i] = d)))
        .catch((error) => wished.forEach(({ i }) => (out[i] = explain(error)))),
  ]);
  return out;
}
