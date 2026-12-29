import { selectAll } from "css-select";
import { textContent } from "domutils";
import { parseDocument } from "htmlparser2";
import { cacheLife } from "next/cache";
import { copiesOf, enoughFor } from "@/lib/stock";
import type {
  ListingBrief,
  StoreOffer,
  TcgphListing,
  TcgphPrice,
  TcgphPrices,
  TcgphPrint,
  TcgphSummary,
} from "@/lib/types";
import { SourceError, sourceFetch } from "./http";

// TCGph has no public API. Its /card/<slug> page is server-rendered with every
// in-stock printing and store listing, so we read that page (and its follow-on
// pages for heavily reprinted cards) per search and cache the result.
// robots.txt allows these pages; keep request volume low.
const SITE = "https://tcgph.com";
// TCGph can't sort a card's listings by price, so finding the cheapest printing
// means reading every page. Sol Ring spans 4; basic lands about 25.
const MAX_PAGES = 40;
// A short breather between pages keeps a 25-page card from hammering TCGph.
const PAUSE_BETWEEN_PAGES_MS = 250;
// A Commander deck holds at most 99 copies of a card besides the commander, so
// listings for that many copies per store are enough to buy any deck. Basic
// lands have thousands of listings; sending every one would bloat each price
// response and the prices the deck page saves in the browser.
const LISTED_COPIES_PER_STORE = 99;

export interface ParsedCardPage {
  /** Unknown slugs still return 200, but only real card pages carry schema.org Product data. */
  isCardPage: boolean;
  prints: TcgphPrint[];
  /** The next "?page=N" this page links to, if any. */
  nextPage: number | null;
}

type Page = ReturnType<typeof parseDocument>;
type PageNode = Page | Page["children"][number];
type Tag = NonNullable<ReturnType<typeof import("domutils").findOne>>;

/** The tags inside another that match a CSS selector, in page order. */
const find = (query: string, within: PageNode | null | undefined) => (within ? selectAll<PageNode, Tag>(query, within) : []);

/** The nearest tag of this name around a tag. */
function around(tag: Tag, name: string): Tag | undefined {
  let at: PageNode | null = tag;
  while (at && !("name" in at && at.name === name)) at = at.parent;
  return (at as Tag | null) ?? undefined;
}

/** What tags say, on one line. */
const text = (...tags: (Tag | undefined)[]) =>
  tags
    .map((tag) => (tag ? textContent(tag) : ""))
    .join("")
    .replace(/\s+/g, " ")
    .trim();

/** Reads one TCGph card page. `pageUrl` is the card's base URL, used as a fallback link. */
export function parseCardPage(html: string, pageUrl: string, page = 1): ParsedCardPage {
  const document = parseDocument(html);

  const isCardPage = find('script[type="application/ld+json"]', document).some((script) => {
    try {
      return (JSON.parse(textContent(script)) as { "@type"?: string })["@type"] === "Product";
    } catch {
      return false;
    }
  });

  // Each store link carries its data as attributes; group them by printing.
  const prints = new Map<string, TcgphPrint>();
  for (const link of find('a[data-ga-event="store_click"]', document)) {
    const printId = link.attribs["data-card-print-id"] ?? "";
    const priceCentavos = Number(link.attribs["data-ga-price"]);
    if (!printId || !Number.isFinite(priceCentavos)) continue;

    let print = prints.get(printId);
    if (!print) {
      // The printing's details sit beside the listing list (<dl>).
      const block = around(link, "dl")?.parent;
      // Two links go to the printing: the image, then the set name.
      const printLink = find('a[href^="/cards/"]', block).find((a) => find("img", a).length === 0);
      const lines = find("p", block);
      const [setCode, number] = find("span", lines[0]).map((s) => text(s));
      const [finish, language] = find("span", lines[1]).map((s) => text(s));
      // TCGph shows Scryfall's image for the printing (cards.scryfall.io, no rate limit).
      const image = find("img", block)[0]?.attribs.src;
      print = {
        printId,
        setName: text(printLink),
        setCode,
        collectorNumber: number?.replace(/^#/, ""),
        finish,
        language,
        url: printLink?.attribs.href ? SITE + printLink.attribs.href : pageUrl,
        imageUrl: image?.startsWith("https://") ? image : undefined,
        listings: [],
      };
      prints.set(printId, print);
    }

    const row = around(link, "dd");
    const condition = find("span[title]", row)[0];
    const quantity = Number(text(find("span:not([title])", row)[0]).replace(/\D/g, ""));
    const listing: TcgphListing = {
      listingId: link.attribs["data-listing-id"] ?? `${printId}-${print.listings.length}`,
      store: link.attribs["data-ga-store"] ?? text(...find("dt", around(link, "div"))),
      condition: text(condition),
      conditionLabel: condition?.attribs.title,
      quantity: quantity || undefined,
      pricePhp: priceCentavos / 100,
      url: link.attribs.href ?? pageUrl,
    };
    print.listings.push(listing);
  }

  const nextPage = find(`a[href$="?page=${page + 1}"]`, document).length > 0 ? page + 1 : null;
  return { isCardPage, prints: [...prints.values()], nextPage };
}

/** Adds one page's printings to the running total, skipping listings already seen. */
export function mergePrints(into: Map<string, TcgphPrint>, prints: TcgphPrint[]) {
  for (const print of prints) {
    const existing = into.get(print.printId);
    if (!existing) {
      into.set(print.printId, { ...print, listings: [...print.listings] });
      continue;
    }
    for (const listing of print.listings) {
      if (!existing.listings.some((l) => l.listingId === listing.listingId)) {
        existing.listings.push(listing);
      }
    }
  }
}

async function fetchPage(url: string): Promise<string | null> {
  const res = await sourceFetch("TCGph", url, "text/html");
  if (res.status === 404) return null;
  if (!res.ok) throw new SourceError("TCGph", `HTTP ${res.status}`);
  return res.text();
}

export async function getPrices(slug: string): Promise<TcgphPrices | null> {
  "use cache: remote";
  cacheLife("hours");

  const url = `${SITE}/card/${slug}`;
  const html = await fetchPage(url);
  if (!html) return null;

  let page = parseCardPage(html, url);
  if (!page.isCardPage) return null;

  const prints = new Map<string, TcgphPrint>();
  mergePrints(prints, page.prints);

  // Follow "?page=N" links one at a time while the current page links to the next one.
  while (page.nextPage && page.nextPage <= MAX_PAGES) {
    await new Promise((resolve) => setTimeout(resolve, PAUSE_BETWEEN_PAGES_MS));
    const nextHtml = await fetchPage(`${url}?page=${page.nextPage}`);
    if (!nextHtml) break;
    page = parseCardPage(nextHtml, url, page.nextPage);
    mergePrints(prints, page.prints);
  }

  return { url, prints: [...prints.values()] };
}

/** Every listing as one flat list with its printing attached, cheapest first. */
export function cheapestFirst(prices: TcgphPrices): TcgphPrice[] {
  return prices.prints
    .flatMap((print) => print.listings.map((listing) => ({ print, listing })))
    .sort((a, b) => a.listing.pricePhp - b.listing.pricePhp);
}

export function summarizePrices(prices: TcgphPrices): TcgphSummary {
  const brief = ({ print, listing }: TcgphPrice): ListingBrief => ({
    pricePhp: listing.pricePhp,
    store: listing.store,
    condition: listing.condition,
    conditionLabel: listing.conditionLabel,
    url: listing.url,
    quantity: listing.quantity,
    unconfirmed: listing.unconfirmed,
    printing:
      [print.setCode && `${print.setCode} #${print.collectorNumber}`, print.finish]
        .filter(Boolean)
        .join(" · ") || undefined,
  });

  const rows = cheapestFirst(prices);
  // Rows are cheapest first, so each store's listings come out cheapest first,
  // and stores in order of their cheapest listing.
  const byStore = new Map<string, ListingBrief[]>();
  for (const row of rows) {
    const listings = byStore.get(row.listing.store);
    if (listings) listings.push(brief(row));
    else byStore.set(row.listing.store, [brief(row)]);
  }
  const offer = (listings: ListingBrief[]): StoreOffer => ({
    ...listings[0],
    stock: listings.reduce((sum, l) => sum + copiesOf(l), 0),
    listings: enoughFor(listings, LISTED_COPIES_PER_STORE),
  });

  // Each set's cheapest non-foil copy in stock (rows are cheapest first, so the first seen wins).
  const bySet: Record<string, ListingBrief> = {};
  for (const row of rows) {
    const set = row.print.setCode?.toUpperCase();
    if (!set || row.listing.unconfirmed || (row.print.finish && row.print.finish !== "Nonfoil") || bySet[set]) continue;
    bySet[set] = brief(row);
  }

  return {
    url: prices.url,
    cheapest: rows[0] && brief(rows[0]),
    imageUrl: rows[0]?.print.imageUrl ?? prices.prints.find((p) => p.imageUrl)?.imageUrl,
    stores: byStore.size,
    listings: rows.length,
    byStore: [...byStore.values()].map(offer),
    bySet,
  };
}
