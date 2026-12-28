import type { NextRequest } from "next/server";
import { DECK_SITES, STRENGTHS, tableDeck, type DecksRequest, type DecksResponse, type DeckWish } from "@/lib/arena/decks";
import { edhrecSlug } from "@/lib/slugs";
import { ARCHIDEKT_PAGES, getArchidektDeck, searchDecks, type FoundDeck } from "@/lib/sources/archidekt";
import { COMMANDER_PAGES, getAverageDeck, getPlayedCommanders } from "@/lib/sources/edhrec";
import { reportSourceError } from "@/lib/sources/http";
import { getCardDetails } from "@/lib/sources/scryfall";

/** Seats at the table. */
const MAX_WISHES = 4;
/** Random picks that turn out not to be a whole deck are tried again this many times. */
const TRIES = 6;

const pick = <T>(list: T[]): T | undefined => list[Math.floor(Math.random() * list.length)];

// POST /api/arena/decks { wishes: [{ site, strength, commander? }], avoid: ["Krenko, Mob Boss"] }
// Decks for the Battle Arena's computer players, with every card's details: one
// led by a commander, or any deck at all from EDHREC's averages or Archidekt.
export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => null)) as DecksRequest | null;
  const wishes = Array.isArray(body?.wishes) ? body.wishes.filter(isWish) : [];
  if (wishes.length === 0 || wishes.length > MAX_WISHES || wishes.length !== body?.wishes.length) {
    return Response.json({ error: `Send { wishes: [...] } with 1 to ${MAX_WISHES} decks to find.` }, { status: 400 });
  }
  const taken = new Set((Array.isArray(body.avoid) ? body.avoid : []).filter((n): n is string => typeof n === "string").slice(0, 8));

  // One at a time would be polite but slow; four at once is still less than opening a page.
  const decks = await Promise.all(wishes.map((wish) => find(wish, taken)));
  return Response.json({ decks } satisfies DecksResponse);
}

function isWish(wish: unknown): wish is DeckWish {
  const w = wish as DeckWish | null;
  return DECK_SITES.some((s) => s.id === w?.site) && STRENGTHS.some((s) => s.id === w?.strength) && (w?.commander === undefined || (typeof w.commander === "string" && w.commander.length > 0 && w.commander.length <= 150));
}

async function find(wish: DeckWish, taken: Set<string>): Promise<DecksResponse["decks"][number]> {
  let trouble: string | undefined;
  const coin = Math.random() < 0.5;
  for (let i = 0; i < TRIES; i++) {
    // "Either" takes them in turn, so one site being down doesn't matter.
    const site = wish.site !== "any" ? wish.site : (i % 2 === 0) === coin ? "edhrec" : "archidekt";
    // EDHREC has one average deck per commander: asking again gives the same answer.
    if (wish.commander && site === "edhrec" && i > 1) continue;
    try {
      const found = site === "edhrec" ? await fromEdhrec(wish, taken) : await fromArchidekt(wish);
      if (!found) continue;
      const lead = found.commanders.join("|");
      if (!wish.commander && taken.has(lead)) continue;
      taken.add(lead);
      const details = await getCardDetails([...found.commanders, ...found.cards.map((c) => c.name)]);
      const deck = tableDeck(found.name, found.cards, details, found.commanders, found.url);
      if ("deck" in deck) return deck;
      trouble = deck.error;
    } catch (error) {
      trouble = reportSourceError("api/arena/decks", error);
    }
  }
  if (trouble) return { error: `Couldn't get a deck (${trouble}). Try again in a moment.` };
  return { error: wish.commander ? `No deck for ${wish.commander} there. Try the other site.` : "Couldn't find a whole deck. Try again." };
}

async function fromEdhrec(wish: DeckWish, taken: Set<string>): Promise<FoundDeck | null> {
  const bracket = wish.strength === "any" ? undefined : wish.strength;
  if (wish.commander) return getAverageDeck(edhrecSlug(wish.commander, "normal"), bracket);
  const commander = pick((await getPlayedCommanders(Math.floor(Math.random() * COMMANDER_PAGES))).filter((c) => !taken.has(c.name)));
  return commander ? getAverageDeck(commander.slug, bracket) : null;
}

async function fromArchidekt(wish: DeckWish): Promise<FoundDeck | null> {
  const bracket = STRENGTHS.find((s) => s.id === wish.strength)?.bracket;
  const page = wish.commander ? 1 : 1 + Math.floor(Math.random() * ARCHIDEKT_PAGES);
  const found = await searchDecks({ page, commander: wish.commander?.split(" // ")[0], bracket });
  const chosen = pick(found);
  if (!chosen) return null;
  const deck = await getArchidektDeck(chosen.id);
  // The search also finds decks that only have the card in them.
  const front = (name: string) => name.split(" // ")[0];
  if (deck && wish.commander && !deck.commanders.some((c) => front(c) === front(wish.commander!))) return null;
  return deck;
}
