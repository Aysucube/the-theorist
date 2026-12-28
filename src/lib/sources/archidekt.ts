import { SourceError, sourceFetch } from "./http";
import { keptCopies } from "./kept-copies";

// Archidekt's own pages read these two addresses: a search over public decks,
// and one deck. Used only to find a deck for the Battle Arena's computer
// players, a page of results at a time.
const API = "https://archidekt.com/api/decks";
const SITE = "https://archidekt.com/decks";

const DAY_MS = 24 * 60 * 60 * 1000;
const keep = keptCopies("archidekt", { freshMs: 7 * DAY_MS, keepMs: 60 * DAY_MS });

/** Commander, in Archidekt's list of formats. */
const COMMANDER_FORMAT = 3;
/** The search only ever hands out this many pages of 60. */
export const ARCHIDEKT_PAGES = 16;

export interface ArchidektFind {
  id: number;
  name: string;
  /** Its bracket (1–5), when its owner set one. */
  bracket?: number;
}

/** A deck list by name, whichever site it came from. */
export interface FoundDeck {
  name: string;
  url: string;
  commanders: string[];
  cards: { name: string; qty: number }[];
}

export interface RawSearch {
  results?: { id?: number; name?: string; size?: number; edhBracket?: number | null; private?: boolean }[];
}

export interface RawDeck {
  id?: number;
  name?: string;
  categories?: { name?: string; includedInDeck?: boolean; isPremier?: boolean }[] | null;
  cards?: { quantity?: number; categories?: string[] | null; deletedAt?: string | null; card?: { oracleCard?: { name?: string } } }[];
}

/** The finished 100-card decks on a page of results. */
export function parseSearch(page: RawSearch): ArchidektFind[] {
  return (page.results ?? []).flatMap((d) => (d.id && d.name && d.size === 100 && !d.private ? [{ id: d.id, name: d.name, bracket: d.edhBracket ?? undefined }] : []));
}

const LEFT_OUT = /^(?:side ?board|maybe ?board|considering|tokens?|acquire|cuts?)\b/i;

/** A deck's commanders and cards, or null when it isn't a whole Commander deck. */
export function parseDeck(deck: RawDeck): FoundDeck | null {
  const out = new Set((deck.categories ?? []).filter((c) => c.includedInDeck === false || LEFT_OUT.test(c.name ?? "")).map((c) => c.name));
  const commanders: string[] = [];
  const cards = new Map<string, number>();
  for (const entry of deck.cards ?? []) {
    const name = entry.card?.oracleCard?.name;
    const qty = entry.quantity ?? 0;
    const first = entry.categories?.[0];
    if (!name || qty < 1 || entry.deletedAt || (first !== undefined && out.has(first))) continue;
    if (entry.categories?.includes("Commander")) commanders.push(name);
    else cards.set(name, (cards.get(name) ?? 0) + qty);
  }
  const total = commanders.length + [...cards.values()].reduce((sum, n) => sum + n, 0);
  if (commanders.length < 1 || commanders.length > 2 || total < 98 || total > 101) return null;
  return { name: deck.name ?? "Archidekt deck", url: `${SITE}/${deck.id}`, commanders, cards: [...cards].map(([name, qty]) => ({ name, qty })) };
}

/** Public Commander decks, most viewed first; `commander` narrows it to decks led by that card. */
export async function searchDecks({ page, commander, bracket }: { page: number; commander?: string; bracket?: number }): Promise<ArchidektFind[]> {
  const params = new URLSearchParams({ formats: String(COMMANDER_FORMAT), orderBy: "-viewCount", page: String(page) });
  if (commander) params.set("commanderName", commander);
  if (bracket) params.set("edhBracket", String(bracket));
  return keep(`search?${params}`, async () => {
    const res = await sourceFetch("Archidekt", `${API}/v3/?${params}`, "application/json");
    if (res.status === 404) return [];
    if (!res.ok) throw new SourceError("Archidekt", `HTTP ${res.status}`);
    return parseSearch((await res.json()) as RawSearch);
  });
}

export async function getArchidektDeck(id: number): Promise<FoundDeck | null> {
  return keep(`deck-${id}`, async () => {
    const res = await sourceFetch("Archidekt", `${API}/${id}/`, "application/json");
    if (res.status === 404 || res.status === 403) return null;
    if (!res.ok) throw new SourceError("Archidekt", `HTTP ${res.status}`);
    return parseDeck((await res.json()) as RawDeck);
  });
}
