// Reads what a spell or ability does, a sentence at a time, into effects the
// engine can carry out. A sentence it doesn't know becomes a "by hand" note, so
// the rest of the card still works and nothing is quietly skipped.
import { COLOR_WORDS, NUM, NUMBERS, parseAmount, parseCount, parseNoun, parseNumber, parseRefWord, parseTarget, singular, times, type Reading } from "./nouns";
import { parseCond } from "./conditions";
import { parseCosts } from "./costs";
import type { Ability, Amount, Effect, Except, Filter, Mana, Mode, Ref, SearchTo, TokenSpec, Who } from "./types";

export const KEYWORDS = [
  "flying", "first strike", "double strike", "deathtouch", "haste", "hexproof", "indestructible", "lifelink", "menace", "reach", "trample", "vigilance",
  "defender", "shroud", "flash", "prowess", "infect", "wither", "fear", "intimidate", "shadow", "horsemanship", "skulk", "changeling", "convoke", "delve",
  "improvise", "storm", "cascade", "exalted", "persist", "undying", "battle cry", "extort", "evolve", "mentor", "training", "myriad", "living weapon", "decayed", "melee", "ascend", "dethrone", "riot", "islandwalk", "swampwalk", "forestwalk", "mountainwalk", "plainswalk",
];
export const kwList = (s: string): string[] | null => {
  const parts = s
    .toLowerCase()
    .replace(/\.$/, "")
    .replace(/(protection from \w+)((?:,? (?:and )?from \w+)+)/g, (_m, a: string, rest: string) => a + rest.replace(/,? (?:and )?from /g, ", protection from "))
    .split(/\s*,\s*and\s+|\s*,\s*|\s+and\s+/)
    .map((p) => p.trim())
    .filter(Boolean);
  const out: string[] = [];
  for (const p of parts) {
    if (KEYWORDS.includes(p)) out.push(p);
    else if (/^protection from (white|blue|black|red|green|all colors|everything|multicolored|monocolored|artifacts|creatures)$/.test(p)) out.push(p);
    else if (/^hexproof from (white|blue|black|red|green|monocolored|multicolored)$/.test(p)) out.push(p);
    // "Protection from Humans": by creature type.
    else if (/^protection from [a-z]+s$/.test(p) && new RegExp(`from [A-Z]${p.slice(17)}`).test(s)) out.push(`protection from ${singular(p[16].toUpperCase() + p.slice(17)).toLowerCase()}`);
    else if (/^(ward|toxic|annihilator|afterlife|mobilize|firebending) (\{[^}]+\}|\d+)$/.test(p)) out.push(p);
    else if (p === "protection from each color") out.push("protection from all colors");
    else if (p === "hexproof from each color") out.push("hexproof");
    else return null;
  }
  return out.length > 0 ? out : null;
};

const ALL_COLORS: Mana[] = ["W", "U", "B", "R", "G"];

/** Named tokens everyone knows, by what they do. */
const NAMED_TOKENS: Record<string, Partial<TokenSpec>> = {
  Treasure: { types: ["artifact"], subs: ["Treasure"], text: "{T}, Sacrifice this token: Add one mana of any color." },
  Food: { types: ["artifact"], subs: ["Food"], text: "{2}, {T}, Sacrifice this token: You gain 3 life." },
  Clue: { types: ["artifact"], subs: ["Clue"], text: "{2}, Sacrifice this token: Draw a card." },
  Blood: { types: ["artifact"], subs: ["Blood"], text: "{1}, {T}, Discard a card, Sacrifice this token: Draw a card." },
  Gold: { types: ["artifact"], subs: ["Gold"], text: "Sacrifice this token: Add one mana of any color." },
  Map: { types: ["artifact"], subs: ["Map"], text: "{1}, {T}, Sacrifice this token: Put a +1/+1 counter on target creature you control. Activate only as a sorcery." },
  Powerstone: { types: ["artifact"], subs: ["Powerstone"], text: "{T}: Add {C}." },
  Junk: { types: ["artifact"], subs: ["Junk"], text: "{T}, Sacrifice this token: Exile the top card of your library. You may play that card this turn. Activate only as a sorcery." },
  Shard: { types: ["enchantment"], subs: ["Shard"], text: "{2}, Sacrifice this token: Scry 1, then draw a card." },
  Lander: { types: ["artifact"], subs: ["Lander"], text: "{2}, {T}, Sacrifice this token: Search your library for a basic land card, put it onto the battlefield tapped, then shuffle." },
};

/** "a 1/1 green Elf Warrior creature token with flying" */
export function parseToken(text: string, on: Reading): { n: Amount; token: TokenSpec; tapped?: true; attacking?: true } | null {
  let s = text.trim().replace(/\.$/, "");
  let tapped: true | undefined;
  let attacking: true | undefined;
  let every = false;
  s = s.replace(/ (?:that's|that are|that is) tapped and attacking(?: that (?:player|opponent)| .*)?$/i, () => ((tapped = true), (attacking = true), ""));
  s = s.replace(/ (?:that's|that are) all colors$/i, () => ((every = true), ""));
  // "Boo, a legendary 1/1 red Hamster creature token": its name comes first.
  let called: string | undefined;
  s = s.replace(/^([A-Z][\w' -]+?), (?=an? )/, (_m, n: string) => ((called = n), ""));
  let rules: string | undefined;
  s = s.replace(/ (?:with|and has|and have|that has|that have) "([^"]+)"( and "([^"]+)")?$/i, (_m, a: string, _b, c: string | undefined) => ((rules = c ? `${a}\n${c}` : a), ""));
  const counted = s.match(new RegExp(`^(${NUM})(?: number of)? (.+)$`, "i"));
  let n: Amount | null = counted ? parseNumber(counted[1], on) : null;
  let rest = counted ? counted[2] : s;
  // "a number of 1/1 ... tokens equal to X", "... for each X"
  const equal = rest.match(/^(?:number of )?(.+? tokens?) equal to (.+)$/i);
  if (equal) {
    n = parseAmount(equal[2], on);
    rest = equal[1].replace(/^number of /, "");
  }
  const each = rest.match(/^(.+?) for each (.+)$/i);
  if (each) {
    const count = parseCount(each[2], on);
    if (!count) return null;
    n = typeof n === "number" ? times(count, n) : count;
    rest = each[1];
  }
  if (n === null) return null;
  rest = rest.replace(/^tapped and attacking /i, () => ((tapped = true), (attacking = true), "")).replace(/^tapped /i, () => ((tapped = true), ""));
  const named = rest.match(/^(\w+) tokens?$/);
  if (named && NAMED_TOKENS[named[1]]) return { n, tapped, attacking, token: { name: named[1], types: [], subs: [], colors: [], keywords: [], ...NAMED_TOKENS[named[1]] } };
  const m = rest.match(/^(?:(legendary) )?(?:(\d+|x)\/(\d+|x) )?((?:(?:white|blue|black|red|green|colorless|and|,) ?)*)(.*?)(?:tokens?)(?: named ([^"]+?))?(?: with (.+))?$/i);
  if (!m) return null;
  const words = m[5].trim().split(/\s+/).filter(Boolean);
  const token: TokenSpec = { name: "", types: [], subs: [], colors: [], keywords: [] };
  for (const w of (m[4] ?? "").toLowerCase().split(/[\s,]+/)) if (COLOR_WORDS[w]) token.colors.push(COLOR_WORDS[w]);
  for (const w of words) {
    if (/^(creature|artifact|enchantment|land)$/i.test(w)) token.types.push(w.toLowerCase());
    else if (/^[A-Z]/.test(w)) token.subs.push(w);
    else return null;
  }
  if (token.types.length === 0) return null;
  const pt = rest.match(/(\d+|x)\/(\d+|x)/i);
  if (pt) {
    token.power = /x/i.test(pt[1]) ? (on.x ?? { a: "x" }) : Number(pt[1]);
    token.toughness = /x/i.test(pt[2]) ? (on.x ?? { a: "x" }) : Number(pt[2]);
  }
  if (m[7]) {
    const kws = kwList(m[7]);
    if (!kws) return null;
    token.keywords = kws;
  }
  if (m[1]) token.legendary = true;
  if (every) token.colors = ["W", "U", "B", "R", "G"];
  token.name = called || m[6]?.trim() || token.subs.join(" ") || token.types.join(" ");
  if (rules) token.text = rules;
  return { n, token, tapped, attacking };
}

/** "{G}{G}", "{B} or {G}", "one mana of any color": what a mana ability adds. */
export function parseMana(text: string, on: Reading): Effect | null {
  let s = text.trim().replace(/\.$/, "").replace(/ to your mana pool$/, "").replace(/^add /i, "");
  let n: Amount | undefined;
  let m: RegExpMatchArray | null;
  if ((m = s.match(/^(.+?) for each (.+)$/i))) {
    const count = parseCount(m[2], on);
    if (!count) return null;
    n = count;
    s = m[1];
  }
  if ((m = s.match(/^an amount of mana of that color equal to (.+)$/i))) {
    const count = parseAmount(m[1], on);
    return count === null ? null : { k: "mana", who: "you", units: [ALL_COLORS], n: count, from: /devotion/.test(m[1]) ? "devotion" : undefined, oneColor: true };
  }
  if ((m = s.match(/^an amount of (\{\w\}) equal to (.+)$/i))) {
    const count = parseAmount(m[2], on);
    if (!count) return null;
    return { k: "mana", who: "you", units: [[m[1][1] as Mana]], n: count };
  }
  if (/^(?:\{[WUBRGC]\})+$/i.test(s)) return { k: "mana", who: "you", units: [...s.matchAll(/\{(\w)\}/g)].map((x) => [x[1].toUpperCase() as Mana]), n };
  // "{B} or {G}", "{W}, {U}, or {B}", "{C}{C} or {G}" isn't one unit, so only single symbols.
  if (/^\{[WUBRGC]\}(?:(?:, | or |, or )\{[WUBRGC]\})+$/i.test(s)) return { k: "mana", who: "you", units: [[...s.matchAll(/\{(\w)\}/g)].map((x) => x[1].toUpperCase() as Mana)], n };
  // "{B}{B}, {B}{G}, or {G}{G}": filter lands, either color for each.
  if (/^\{\w\}\{\w\}(?:(?:, | or |, or )\{\w\}\{\w\})+$/i.test(s)) {
    const kinds = [...new Set([...s.matchAll(/\{(\w)\}/g)].map((x) => x[1].toUpperCase() as Mana))];
    return { k: "mana", who: "you", units: [kinds, kinds] };
  }
  if ((m = s.match(new RegExp(`^(${NUM}|x) mana (?:of|in) (.+)$`, "i")))) {
    const count = parseNumber(m[1], on);
    if (count === null) return null;
    const of = m[2].toLowerCase();
    const any = { k: "mana" as const, who: "you" as const, units: [ALL_COLORS], n: count === 1 ? n : n ? n : count };
    if (/^any color$|^any one color$|^any combination of colors$/.test(of)) return { ...any, oneColor: /any one/.test(of) || undefined };
    if (/^any type$/.test(of)) return { ...any, units: [[...ALL_COLORS, "C"]] };
    if (/^any combination of (.+)$/.test(of)) {
      const kinds = [...m[2].matchAll(/\{(\w)\}/g)].map((x) => x[1].toUpperCase() as Mana);
      return kinds.length > 0 ? { ...any, units: [kinds] } : null;
    }
    if (/^any color in your commander's color identity$/.test(of)) return { ...any, from: "identity" };
    if (/^the chosen color$|^that color$/.test(of)) return { ...any, from: "chosen" };
    if (/^any (?:color|type) that a land an opponent controls could produce$/.test(of)) return { ...any, from: "oppLands" };
    if (/^any (?:color|type) that a land you control could produce$/.test(of)) return { ...any, from: "lands" };
    if (/^any color among /.test(of)) return any;
  }
  return null;
}

const TO: [RegExp, SearchTo, true?][] = [
  [/^(?:onto the battlefield|on the battlefield) tapped/, "battlefield", true],
  [/^(?:onto the battlefield|on the battlefield)/, "battlefield"],
  [/^into (?:your|their|its owner's) hand/, "hand"],
  [/^into (?:your|their) graveyard/, "graveyard"],
  [/^on top/, "top"],
];

/** Puts what X turned out to be wherever X is still written. */
export function fill<T>(v: T, x: Amount): T {
  if (Array.isArray(v)) return v.map((y) => fill(y, x)) as T;
  if (!v || typeof v !== "object") return v;
  if ((v as { a?: string }).a === "x") return x as T;
  return Object.fromEntries(Object.entries(v).map(([k, y]) => [k, fill(y, x)])) as T;
}

/** "It isn't legendary and it's a 4/4 black Zombie": what a copy has that the original doesn't. */
function parseExcept(text: string): Except | null {
  const quotes: string[] = [];
  const s = text.trim().replace(/\.$/, "").replace(/"([^"]*)"/g, (_m, q: string) => (quotes.push(q), `«${quotes.length - 1}»`));
  const x: Except = {};
  for (const raw of s.split(/,? and (?=it\b|they\b|the token|has |have |isn't |gains? )|, (?=it\b|they\b|the token)/i)) {
    const p = raw.trim().replace(/,$/, "").replace(/^(?:it's|they're) /i, "is ").replace(/^(?:it|they|the tokens?) /i, "").replace(/^are /i, "is ");
    let m: RegExpMatchArray | null;
    if (/^(?:isn't|aren't|is not|is no longer|is not) legendary$/i.test(p)) x.notLegendary = true;
    else if (/^loses? all other card types$/i.test(p)) x.only = true;
    else if ((m = p.match(/^(?:has|have|gains?) (.+)$/i))) {
      const abilities = [...m[1].matchAll(/«(\d+)»/g)].flatMap((q) => reader.inner(quotes[Number(q[1])]) ?? [null]);
      if (abilities.some((a) => a === null)) return null;
      const plain = m[1].replace(/«\d+»/g, "").replace(/(?:,? and|,)\s*$/, "").replace(/^\s*(?:and|,)\s*/, "").trim();
      const kws = plain ? kwList(plain) : [];
      if (!kws) return null;
      if (kws.length > 0) x.kws = [...(x.kws ?? []), ...kws];
      if (abilities.length > 0) x.abilities = [...(x.abilities ?? []), ...(abilities as Ability[])];
    } else if ((m = p.match(/^is (?:an? )?(?:(\d+)\/(\d+) ?)?(.*?)( in addition to its other (?:colors and types|types|creature types|colors))?(?: (?:with|and has) (.+))?$/i))) {
      if (m[1]) {
        x.p = Number(m[1]);
        x.t = Number(m[2]);
      }
      for (const w of m[3].split(/\s+/).filter((w) => w && !/^and$/i.test(w))) {
        const lower = w.toLowerCase();
        if (COLOR_WORDS[lower]) x.colors = [...(x.colors ?? []), COLOR_WORDS[lower]];
        else if (/^(?:artifact|creature|enchantment|land)$/i.test(w)) x.types = [...(x.types ?? []), lower];
        else if (/^[A-Z]/.test(w)) x.subs = [...(x.subs ?? []), w];
        else return null;
      }
      if (!m[4] && (x.colors || x.subs) && !x.types) x.only = true;
      const kws = m[5] ? kwList(m[5]) : [];
      if (!kws) return null;
      if (kws.length > 0) x.kws = [...(x.kws ?? []), ...kws];
    } else if (p) return null;
  }
  return x;
}

/** What an object phrase points at, adding a target when it is one. */
export function parseRef(text: string, on: Reading): Ref | null {
  const s = text.trim().replace(/\.$/, "");
  const word = parseRefWord(s, on);
  if (word) return word;
  if (/\btarget\b/i.test(s)) {
    const read = parseTarget(s.replace(/^each of /i, ""));
    if (!read) return null;
    const spec = on.x === undefined ? read : fill(read, on.x);
    on.targets.push(spec);
    on.it = { r: "target", i: on.targets.length - 1 };
    if (spec.player && !spec.f) on.that = { target: on.targets.length - 1 };
    return on.it;
  }
  let m: RegExpMatchArray | null;
  if ((m = s.match(/^(?:all|each|every) (?:of )?(.+)$/i)) || (!new RegExp(`^(?:up to |any number of |${NUM} )`, "i").test(s) && (m = s.match(/^((?:.* )?(?:creatures|permanents|artifacts|lands|enchantments|planeswalkers|tokens|[A-Z]\w+s)\b.*)$/i)))) {
    const n = parseNoun(m[1]);
    if (!n || n.spell) return null;
    if (n.zone && n.zone !== "battlefield") return { r: "all", f: n.f, zone: n.zone, who: n.zoneWho };
    return n.card ? null : { r: "all", f: n.f };
  }
  if ((m = s.match(new RegExp(`^(up to )?(${NUM}|any number of) (.+)$`, "i")))) {
    const any = /^any number/i.test(m[2]);
    if (any) m[1] = "up to ";
    const count = any ? 99 : parseNumber(m[2], on);
    const n = parseNoun(m[3]);
    if (count === null || !n || n.spell) return null;
    if (n.zone && n.zone !== "battlefield") return { r: "choose", f: n.f, n: count, upTo: m[1] ? true : undefined, zone: n.zone, who: n.zoneWho };
    if (n.card) return null;
    return { r: "choose", f: { ...n.f, ...(/^another$/i.test(m[2]) ? { other: true as const } : {}) }, n: count, upTo: m[1] ? true : undefined };
  }
  return null;
}

/** A player phrase at the start of a sentence, and the rest of it as a bare verb phrase. */
function subject(s: string, on: Reading): { who: Who; rest: string } | null {
  let m: RegExpMatchArray | null;
  const rest = (x: string) => x.replace(/^(\w+)/, (v) => bare(v));
  if ((m = s.match(/^each opponent (.+)$/i))) return { who: "opps", rest: rest(m[1]) };
  if ((m = s.match(/^(?:each other player|each other player) (.+)$/i))) return { who: "others", rest: rest(m[1]) };
  if ((m = s.match(/^each player (.+)$/i))) return { who: "each", rest: rest(m[1]) };
  if ((m = s.match(/^(target (?:player|opponent)) (.+)$/i))) {
    on.targets.push(parseTarget(m[1])!);
    on.that = { target: on.targets.length - 1 };
    return { who: on.that, rest: rest(m[2]) };
  }
  if ((m = s.match(/^((?:up to )?\w+ target (?:players?|opponents?)) (?:each )?(.+)$/i))) {
    on.targets.push(parseTarget(m[1])!);
    on.that = { target: on.targets.length - 1 };
    return { who: on.that, rest: rest(m[2]) };
  }
  if ((m = s.match(/^(?:that player|that opponent|the player|they|he or she) (.+)$/i))) return { who: on.that ?? "that", rest: rest(m[1]) };
  if ((m = s.match(/^defending player (.+)$/i))) return { who: "defending", rest: rest(m[1]) };
  if ((m = s.match(/^(?:its|that (?:creature|permanent|spell|land|artifact|enchantment)'s|the creature's) controller (.+)$/i))) return { who: { controllerOf: on.it ?? { r: "it" } }, rest: rest(m[1]) };
  if ((m = s.match(/^(?:its|that (?:creature|permanent|card)'s) owner (.+)$/i))) return { who: { ownerOf: on.it ?? { r: "it" } }, rest: rest(m[1]) };
  if ((m = s.match(/^you (?!may\b|control\b|have\b|win\b|choose\b)(.+)$/i))) return { who: "you", rest: m[1] };
  return null;
}
/** "loses" → "lose", "searches" → "search", "scries" → "scry". */
const bare = (verb: string) => {
  const v = verb.toLowerCase();
  if (v === "has") return "have";
  if (v === "does") return "do";
  if (/(?:ch|sh|x|ss|zz)es$/.test(v)) return v.slice(0, -2);
  if (/ies$/.test(v)) return `${v.slice(0, -3)}y`;
  return /[^s]s$/.test(v) ? v.slice(0, -1) : v;
};

const forEach = (s: string, on: Reading): { rest: string; count: Amount } | null => {
  const m = s.match(/^(.+?) for each (.+)$/i);
  if (!m) return null;
  const count = parseCount(m[2], on);
  return count === null ? null : { rest: m[1], count };
};

/** What a player does: "draw two cards", "lose 3 life", "sacrifice a creature". */
function playerDoes(who: Who, text: string, on: Reading): Effect[] | null {
  const s = text.trim().replace(/\.$/, "");
  let m: RegExpMatchArray | null;
  if (who !== "you" && (m = s.match(/^may (.+)$/i))) {
    const body = playerDoes(who, m[1], on);
    return body && [{ k: "may", who, do: body, why: s }];
  }
  const scaled = forEach(s, on);

  if ((m = s.match(new RegExp(`^draw (?:an )?(${NUM})?(?: additional)? ?cards?$`, "i")))) {
    const n = parseNumber(m[1] ?? "a", on);
    return n === null ? null : [{ k: "draw", who, n }];
  }
  if ((m = s.match(/^draw cards equal to (.+)$/i))) {
    const n = parseAmount(m[1], on);
    return n === null ? null : [{ k: "draw", who, n }];
  }
  if ((m = s.match(/^draw (?:that many cards|cards equal to that number)(?: plus (one|two))?$/i))) return [{ k: "draw", who, n: m[1] ? { a: "math", op: "+", l: { a: "that" }, r: NUMBERS[m[1].toLowerCase()] } : { a: "that" } }];
  if (/^discard any number of cards$/i.test(s)) return [{ k: "discard", who, n: 99, upTo: true }];
  if ((m = s.match(/^discard cards equal to (.+)$/i))) {
    const n = parseAmount(m[1], on);
    return n === null ? null : [{ k: "discard", who, n }];
  }
  if (/^draw a card$/i.test(scaled?.rest ?? "")) return [{ k: "draw", who, n: scaled!.count }];
  if ((m = s.match(/^discard (?:your|their|his or her) hand$/i))) return [{ k: "discard", who, n: "hand" }];
  if ((m = s.match(new RegExp(`^discard (${NUM}) cards?( at random)?$`, "i")))) {
    const n = parseNumber(m[1], on);
    return n === null ? null : [{ k: "discard", who, n, random: m[2] ? true : undefined }];
  }
  if ((m = s.match(new RegExp(`^(gain|lose) (${NUM}) life$`, "i")))) {
    const n = parseNumber(m[2], on);
    return n === null ? null : [{ k: "life", who, n, lose: m[1].toLowerCase() === "lose" ? true : undefined }];
  }
  if (scaled && (m = scaled.rest.match(new RegExp(`^(gain|lose) (${NUM}) life$`, "i")))) {
    const n = parseNumber(m[2], on);
    return typeof n === "number" ? [{ k: "life", who, n: times(scaled.count, n), lose: m[1].toLowerCase() === "lose" ? true : undefined }] : null;
  }
  if ((m = s.match(/^(gain|lose) life equal to (.+)$/i))) {
    const n = parseAmount(m[2], on);
    return n === null ? null : [{ k: "life", who, n, lose: m[1].toLowerCase() === "lose" ? true : undefined }];
  }
  if ((m = s.match(/^lose half (?:your|their) life, rounded (up|down)$/i))) return [{ k: "life", who, n: { a: "math", op: m[1] === "up" ? "halfup" : "half", l: { a: "life", who }, r: 2 }, lose: true }];
  if ((m = s.match(new RegExp(`^mill (${NUM}) cards?$`, "i")))) {
    const n = parseNumber(m[1], on);
    return n === null ? null : [{ k: "mill", who, n }];
  }
  if ((m = s.match(/^put the top (\w+)? ?cards? of (?:your|their) library into (?:your|their) graveyard$/i))) {
    const n = parseNumber(m[1] ?? "a", on);
    return n === null ? null : [{ k: "mill", who, n }];
  }
  if ((m = s.match(new RegExp(`^sacrifice (${NUM}) (.+?)(?: of (?:their|your|his or her) choice)?$`, "i")))) {
    const n = parseNumber(m[1], on);
    const what = parseNoun(m[2]);
    if (n === null || !what || what.zone) return null;
    const f: Filter = { ...what.f, ...(/^another$/i.test(m[1]) ? { other: true as const } : {}) };
    return [{ k: "sacrifice", who, n, f }];
  }
  if ((m = s.match(/^sacrifice any number of (.+)$/i))) {
    const what = parseNoun(m[1]);
    return what && !what.zone ? [{ k: "sacrifice", who, n: 99, f: what.f, upTo: true }] : null;
  }
  if ((m = s.match(/^sacrifice (?:all|each) (.+)$/i))) {
    const what = parseNoun(m[1]);
    return what && !what.zone ? [{ k: "sacrifice", who, n: 99, f: what.f }] : null;
  }
  if (/^sacrifice (.+)$/i.test(s)) {
    const what = parseRefWord(s.replace(/^sacrifice /i, ""), on);
    return what && [{ k: "sacrificeIt", what }];
  }
  // "Create a Food token or a Treasure token."
  if ((m = s.match(/^create (an? .+? tokens?) or (an? .+? tokens?)$/i))) {
    const a = playerDoes(who, `create ${m[1]}`, on);
    const b = playerDoes(who, `create ${m[2]}`, on);
    return a && b && [{ k: "modes", min: 1, max: 1, modes: [{ text: `Create ${m[1]}.`, effects: a, targets: [] }, { text: `Create ${m[2]}.`, effects: b, targets: [] }] }];
  }
  if ((m = s.match(/^creates? (.+)$/i))) {
    const copy = m[1].match(new RegExp(`^(${NUM}) (tapped )?(?:(and attacking) )?tokens? (?:that's|that are) (tapped and attacking and (?:that's |that are )?)?(?:a copy|copies) of (.+?)( that's tapped and attacking)?(?:,? except (.+))?$`, "i"));
    if (copy) {
      const n = parseNumber(copy[1], on);
      const of = parseRef(copy[5], on);
      const except = copy[7] ? parseExcept(copy[7]) : undefined;
      if (n === null || !of || except === null) return null;
      on.it = { r: "it" };
      const attacking = copy[3] || copy[4] || copy[6] ? (true as const) : undefined;
      return [{ k: "copyToken", who, n, of, tapped: copy[2] || attacking ? true : undefined, attacking, except }];
    }
    const t = parseToken(m[1], on);
    if (!t) return null;
    on.it = { r: "it" };
    return [{ k: "token", who, ...t }];
  }
  if (/^investigate$/i.test(s)) return playerDoes(who, "create a Clue token", on);
  if ((m = s.match(/^investigate (twice|(\w+) times)$/i))) return playerDoes(who, `create ${m[1] === "twice" ? "two" : m[2]} Clue tokens`, on);
  if ((m = s.match(new RegExp(`^(scry|surveil) (\\d+|x)$`, "i")))) {
    const n = parseNumber(m[2], on)!;
    return [{ k: "scry", n, surveil: /surveil/i.test(m[1]) ? true : undefined }];
  }
  if ((m = s.match(new RegExp(`^get (${NUM}) poison counters?$`, "i")))) return [{ k: "poison", who, n: parseNumber(m[1], on)! }];
  if (/^win the game$/i.test(s)) return [{ k: "win", who }];
  if (/^lose the game$/i.test(s)) return [{ k: "loseGame", who }];
  if (/^become the monarch$/i.test(s)) return [{ k: "monarch", who }];
  if (/^shuffle (?:your|their) (?:hand and )?graveyard into (?:your|their) library$/i.test(s)) return [{ k: "shuffleGrave", who }];
  if (/^shuffle(?: (?:your|their) library)?$/i.test(s)) return [];
  if (/^gain protection from everything until your next turn$/i.test(s)) return [{ k: "shield", who }];
  if ((m = s.match(/^get an emblem with "(.+)"$/i))) return [{ k: "emblem", text: m[1] }];
  if (/^exile (?:your|their) graveyard$/i.test(s)) return [{ k: "exileGrave", who }];
  if (/^take an extra turn after this one$/i.test(s)) return [{ k: "extraTurn", who }];
  if ((m = s.match(/^add (.+)$/i))) {
    const mana = parseMana(m[1], on);
    return mana && [{ ...mana, who } as Effect];
  }
  // To the top of the library: Vampiric, Mystical, Enlightened Tutor.
  if ((m = s.match(/^search (?:your|their) library for (.+?),? (?:reveal (?:it|that card), )?then shuffle and put (?:it|that card|the card) on top(?: of (?:your|their) library)?$/i))) {
    const what = searchFor(m[1].replace(/,$/, ""), on);
    return what && [{ k: "search", who, ...what, to: "top" }];
  }
  // Tutors and ramp: "search your library for a basic land card, put it onto the battlefield tapped, then shuffle"
  if ((m = s.match(/^search (?:your|their|his or her) library(?: and\/or graveyard| and graveyard)? for (.+?)(?:, reveal (?:it|them|that card|those cards))?,? (?:and )?put (?:it|them|that card|those cards|the card) (.+?)(?:,? then shuffle| and shuffle)?(?: (?:your|their) library)?$/i))) {
    const what = searchFor(m[1], on);
    const to = m[2].match(/^(.+?)(?:,? then shuffle.*)?$/)![1];
    const where = TO.find(([p]) => p.test(to));
    if (!what || !where) return null;
    if (/and\/or graveyard|and graveyard/.test(s)) what.zones = ["library", "graveyard"];
    return [{ k: "search", who, ...what, to: where[1], tapped: where[2] }];
  }
  // Cultivate: one onto the battlefield, the other into the hand.
  if ((m = s.match(/^search your library for up to two (.+?), reveal those cards, put one onto the battlefield tapped and the other into your hand,? then shuffle$/i))) {
    const what = parseNoun(m[1]);
    return what && [
      { k: "search", who, f: what.f, n: 1, to: "battlefield", tapped: true },
      { k: "search", who, f: what.f, n: 1, to: "hand" },
    ];
  }
  if ((m = s.match(/^search your library for (.+?),? (?:then )?shuffle,? (?:and|then) put (?:it|that card|the card) on top(?: of (?:your|it))?.*$/i)) || (m = s.match(/^search your library for (.+?), (?:reveal it, )?then shuffle and put (?:it|that card) on top$/i))) {
    const what = searchFor(m[1].replace(/, reveal it$/, ""), on);
    return what && [{ k: "search", who, ...what, to: "top" }];
  }
  // From the hand onto the battlefield.
  if ((m = s.match(new RegExp(`^put (up to )?(${NUM}|any number of) (.+?) (?:cards? )?from (?:your|their) hand onto the battlefield( tapped)?( and attacking)?(?: that (?:player|opponent))?$`, "i")))) {
    const n = /any number/i.test(m[2]) ? 99 : parseNumber(m[2], on);
    const what = parseNoun(m[3]);
    return n !== null && what ? [{ k: "putFromHand", who, f: what.f, n, tapped: m[4] ? true : undefined, attacking: m[5] ? true : undefined }] : null;
  }
  if ((m = s.match(new RegExp(`^return (up to )?(${NUM}) (.+? cards?) from your graveyard to (your hand|the battlefield)( tapped)?$`, "i")))) {
    const n = parseNumber(m[2], on);
    const what = parseNoun(m[3]);
    return n !== null && what ? [{ k: "returnChoose", who, f: what.f, n, to: m[4] === "your hand" ? "hand" : "battlefield", tapped: m[5] ? true : undefined }] : null;
  }
  if (who !== "you" && (m = s.match(new RegExp(`^get (${NUM}) (experience|rad) counters?$`, "i")))) return [{ k: "mark", who, kind: m[2].toLowerCase(), n: parseNumber(m[1], on)! }];
  return null;
}

function searchFor(text: string, on: Reading): { f: Filter; n: Amount; zones?: ("library" | "graveyard")[] } | null {
  const m = text.trim().match(new RegExp(`^(?:up to )?(${NUM}|any number of) (.+)$`, "i"));
  if (!m) return null;
  const n = /any number/i.test(m[1]) ? 99 : parseNumber(m[1], on);
  if (n === null) return null;
  if (/^cards?$/i.test(m[2])) return { f: {}, n };
  // "basic Forest, Plains, or Island card" and "Forest or Plains card"
  const what = parseNoun(m[2]);
  return what && { f: what.f, n };
}

const pump = (p: string, t: string, on: Reading): { p: Amount; t: Amount } => {
  const read = (v: string): Amount => {
    const sign = v.startsWith("-") ? -1 : 1;
    const body = v.replace(/^[+-]/, "");
    return /x/i.test(body) ? times(on.x ?? { a: "x" }, sign) : sign * Number(body);
  };
  return { p: read(p), t: read(t) };
};

const tidy = (text: string) => text.trim().replace(/\.$/, "").replace(/^then,? /i, "").replace(/^(?:also|instead),? /i, "").trim();

/** One instruction, already without its full stop: as a whole, or in pieces. Null when it isn't understood. */
export function instruction(text: string, on: Reading): Effect[] | null {
  const saved = snapshot(on);
  for (const read of [whole, more, joined]) {
    const done = read(tidy(text), on);
    if (done) return done;
    restore(on, saved);
  }
  return null;
}

function whole(s: string, on: Reading): Effect[] | null {
  if (!s) return [];
  let m: RegExpMatchArray | null;

  // "X" explained at the end.
  if (!on.x && (m = s.match(/^(.+?),? where X is (.+)$/))) {
    const x = parseAmount(m[2], on);
    if (!x) return null;
    const was = on.x;
    on.x = x;
    const out = instruction(m[1], on);
    on.x = was;
    return out && fill(out, x);
  }

  if ((m = s.match(/^you may pay ((?:\{[^}]+\})+) if (.+)$/i))) {
    const c = parseCond(m[2], on);
    const cost = parseCosts(m[1], on);
    return c && cost && [{ k: "if", c, then: [{ k: "may", cost, do: [], why: `pay ${m[1]}` }] }];
  }
  if ((m = s.match(/^double the number of each kind of counter on (.+)$/i))) {
    const on2 = parseRef(m[1], on);
    return on2 && [{ k: "doubleCounters", on: on2, kind: "any" }];
  }
  if ((m = s.match(/^creatures of the creature type of your choice get ([+-]\d+)\/([+-]\d+)(?: and gain (.+?))? until end of turn$/i))) {
    const kws = m[3] ? kwList(m[3]) : [];
    return kws && [{ k: "chooseThing", what: "type" }, { k: "pump", what: { r: "all", f: { types: ["creature"], chosen: "type" } }, p: Number(m[1]), t: Number(m[2]), kws }];
  }
  // One player going through their library: "target opponent exiles cards from the top until they exile a land card".
  if ((m = s.match(/^(.+?) (?:exiles?|reveals?) cards from the top of (?:their|your) library until (?:they|you) (?:exile|reveal) (?:a|an) (.+?)$/i))) {
    const who = playerPhrase(m[1], on);
    const what = parseNoun(m[2]);
    return who && what && /exile/i.test(s) ? [{ k: "until", who, f: what.f, to: "hold", rest: "exile" }] : null;
  }
  // "Attach up to one target Equipment to it": "it" is whoever this is about, not the Equipment.
  if ((m = s.match(/^attach (.*\btarget\b.+?) to (it|him|her|them|~)$/i))) {
    const to = m[2] === "~" ? ({ r: "self" } as const) : (on.it ?? ({ r: "self" } as const));
    const what = parseRef(m[1], on);
    return what && [{ k: "attach", what, to }];
  }
  if ((m = s.match(/^(?:it becomes|it's) (night|day)$/i))) return [{ k: "sun", night: /night/i.test(m[1]) }];
  if (/^(?:it becomes day|become day)$/i.test(s)) return [{ k: "sun", night: false }];
  if (/^shuffle your library$/i.test(s)) return [{ k: "shuffle", who: "you" }];
  if ((m = s.match(/^cast (an?|any number of|up to \w+) (.*?)(?:spells?|cards?)( .+?)? from (among (?:them|those cards|(?:the )?(?:nonland )?cards exiled this way|the exiled cards)|your hand) without paying (?:its|their) mana costs?$/i))) {
    const what = parseNoun(`${m[2]}spell${m[3] ?? ""}`);
    if (!what) return null;
    const n = /any number/i.test(m[1]) ? 99 : (NUMBERS[m[1].replace(/^up to /i, "").toLowerCase()] ?? 1);
    return [{ k: "castFree", n, f: Object.keys(what.f).length > 0 ? what.f : undefined, hand: /hand/i.test(m[4]) ? true : undefined }];
  }
  if ((m = s.match(/^(target opponent|an opponent|that player|target player) gains control of (.+)$/i))) {
    const to = playerPhrase(m[1], on);
    const what = to && parseRef(m[2], on);
    return to && what ? [{ k: "control", what, to }] : null;
  }
  if ((m = s.match(/^(.+?) (?:is|are) goaded for the rest of the game$/i))) {
    const what = parseRef(m[1], on);
    return what && [{ k: "goad", what, ever: true }];
  }
  if ((m = s.match(/^put your choice of (.+?) or (.+?) on (.+)$/i))) {
    const modes = [m[1], m[2]].map((c): Mode | null => {
      const mine: Reading = { ...on, targets: [] };
      const effects = instruction(`put ${c} on ${m![3]}`, mine);
      return effects && { text: `Put ${c} on ${m![3]}.`, effects, targets: mine.targets };
    });
    return modes.every((x): x is Mode => x !== null) ? [{ k: "modes", min: 1, max: 1, modes }] : null;
  }
  if (/^turn a permanent you control face up$/i.test(s)) return [{ k: "faceUp", what: { r: "all", f: { who: "you" } } }];
  if ((m = s.match(/^copy (?:it|that spell) for each other creature you control that (?:it|the spell) could target$/i))) return [{ k: "copySpell", what: on.it ?? { r: "it" }, n: 1, spread: true }];
  if (/^each copy targets a different one of (?:those|them).*$/i.test(s)) return [];

  // Sentences that change nothing the engine tracks.
  if (/^(?:it|they|that creature|those creatures|a creature destroyed this way) can't be regenerated(?: this turn)?$/i.test(s)) return [];
  if (/^(?:you may )?(?:choose new targets for (?:the|that|those) cop(?:y|ies)|reveal (?:it|that card|them)|shuffle(?: your library)?)$/i.test(s)) return [];
  if (/^if you search your library this way, shuffle$/i.test(s)) return [];
  if (/^until your next turn, your life total can't change and you gain protection from everything$/i.test(s)) return [{ k: "shield", who: "you" }];
  if ((m = s.match(/^(.+?) phases? out$/i))) {
    const what = parseRef(m[1], on);
    return what && [{ k: "phase", what }];
  }
  if (/^you may choose new targets for (target spell(?: or ability)?|target instant or sorcery spell)$/i.test(s) || /^change the target of (target spell(?: or ability)?)(?: with a single target)?$/i.test(s)) {
    const what = parseRef(/instant/.test(s) ? "target instant or sorcery spell" : /ability/.test(s) ? "target spell or ability" : "target spell", on);
    return what && [{ k: "retarget", what }];
  }
  if ((m = s.match(new RegExp(`^look at the top (${NUM}) cards of your library,? then put them back in any order$`, "i")))) return [{ k: "arrange", n: parseNumber(m[1], on)! }];
  if ((m = s.match(/^look at (target (?:player|opponent))'s hand$/i))) {
    on.targets.push(parseTarget(m[1])!);
    on.that = { target: on.targets.length - 1 };
    return [{ k: "peek", who: on.that }];
  }
  if (/^you may play the exiled card without paying its mana cost(?: if .+)?$/i.test(s)) {
    const gate = s.match(/ if (.+)$/i);
    const c = gate ? parseCond(gate[1], on) : null;
    if (gate && !c) return null;
    return c ? [{ k: "if", c, then: [{ k: "playHeld" }] }] : [{ k: "playHeld" }];
  }
  if (/^(?:you may )?look at the top card of (?:your|their|that player's) library(?: any time)?$/i.test(s)) return [];
  if (/^(?:it|that token|that creature|those tokens|those creatures|they) (?:attacks?|blocks?) this (?:combat|turn) if able$/i.test(s)) return [];
  if ((m = s.match(/^you and (target (?:player|opponent)|that player|that opponent|each opponent) each (.+)$/i))) {
    const a = playerDoes("you", m[2], on);
    const b = a && instruction(`${m[1]} ${m[2]}`, on);
    return a && b && [...a, ...b];
  }
  if ((m = s.match(/^(?:you may )?(?:cast|play) (that card|it|those cards|them|target .+? from your graveyard) (this turn|until (?:the )?end of (?:turn|your next turn))(?: without paying its mana cost)?$/i))) {
    const what = parseRef(m[1], on);
    return what && [{ k: "mayPlay", what, until: /next/.test(m[2]) ? "next" : "turn", free: /without paying/.test(s) ? true : undefined }];
  }
  if (/^(?:you may )?cast (?:that card|it|the exiled card|the copy) without paying its mana cost$/i.test(s)) return [{ k: "mayPlay", what: on.it ?? { r: "it" }, until: "turn", free: true }];
  if (/^you may cast spells this turn as though they had flash$/i.test(s)) return [{ k: "flashTurn" }];
  if ((m = s.match(/^(?:discover) (\d+|x)$/i))) return [{ k: "cascade", max: parseNumber(m[1], on)! }];
  if ((m = s.match(/^monstrosity (\d+|x)$/i))) return [{ k: "if", c: { c: "amount", l: { a: "counters", of: { r: "self" }, kind: "monstrous" }, n: { op: "=", n: 0 } }, then: [{ k: "counters", on: { r: "self" }, kind: "+1/+1", n: parseNumber(m[1], on)! }, { k: "counters", on: { r: "self" }, kind: "monstrous", n: 1 }] }];
  if ((m = s.match(/^adapt (\d+|x)$/i))) return [{ k: "if", c: { c: "amount", l: { a: "counters", of: { r: "self" }, kind: "+1/+1" }, n: { op: "=", n: 0 } }, then: [{ k: "counters", on: { r: "self" }, kind: "+1/+1", n: parseNumber(m[1], on)! }] }];
  if ((m = s.match(/^(.+?) connives?(?: (\d+|x))?$/i))) {
    const what = parseRef(m[1], on);
    return what && [{ k: "connive", what, n: m[2] ? parseNumber(m[2], on)! : 1 }];
  }
  if ((m = s.match(/^(.+?) explores?$/i))) {
    const what = parseRef(m[1], on);
    return what && [{ k: "explore", what }];
  }
  // Regeneration, as not being destroyed this turn.
  if ((m = s.match(/^regenerate (.+)$/i))) {
    const what = parseRef(m[1], on);
    return what && [{ k: "pump", what, p: 0, t: 0, kws: ["indestructible"] }];
  }
  if ((m = s.match(/^double (?:the power( and toughness)? of (.+)|(target .+?|~)'s power( and toughness)?) until end of turn$/i))) {
    const what = parseRef(m[2] ?? m[3], on);
    return what && [{ k: "double", what, both: m[1] || m[4] ? true : undefined }];
  }
  if (/^(?:spend this mana only|this mana can't be spent|activate only|this ability can't|you don't lose this mana|damage can't be prevented|the damage can't be prevented|(?:target )?players? can't (?:cast|gain))/i.test(s)) return [];

  // Choices and conditions.
  if ((m = s.match(/^you may pay ((?:\{[^}]+\})+|\d+ life)(?: and (.+))?$/i))) {
    const cost = parseCosts(m[2] ? `${m[1]}, ${m[2]}` : m[1], on);
    return cost && [{ k: "may", cost, do: [], why: s }];
  }
  if ((m = s.match(/^(that player|that opponent|they|its controller|an opponent) may pay ((?:\{[^}]+\})+|\d+ life)$/i))) {
    const cost = parseCosts(m[2], on);
    const who: Who = /its controller/i.test(m[1]) ? { controllerOf: on.it ?? { r: "it" } } : (on.that ?? "that");
    return cost && [{ k: "may", who, cost, do: [], why: s }];
  }
  if ((m = s.match(/^you may (sacrifice (?:~|(?:an?|another|two|three) .+?)|discard (?:a|your|two) (?:hand|.*cards?)|exile .+? from your graveyard|tap .+?|pay .+?)$/i))) {
    const cost = parseCosts(m[1], on);
    if (cost) return [{ k: "may", cost, do: [], why: s }];
  }
  if ((m = s.match(/^you may (?:have )?(.+)$/i))) {
    const body = instruction(m[1].replace(/^~ deal /i, "~ deals "), on);
    return body && [{ k: "may", do: body, why: s }];
  }
  if (/^any (?:opponent|player) may /i.test(s)) return null;
  if ((m = s.match(/^if (.+?), (.+)$/i))) {
    const c = parseCond(m[1], on);
    const then = c && instruction(m[2], on);
    return then && [{ k: "if", c, then }];
  }
  if ((m = s.match(/^(.+) if (.+)$/i)) && !/^as /.test(m[2])) {
    const c = parseCond(m[2], on);
    if (c) {
      const then = instruction(m[1], on);
      if (then) return [{ k: "if", c, then }];
    }
  }
  if ((m = s.match(/^for each (.+?), (.+)$/i))) {
    const n = parseCount(m[1], on);
    const body = n === null ? null : instruction(m[2], on);
    return body && [{ k: "times", n: n!, do: body }];
  }
  // "Draw a card unless that player pays {1}" (Rhystic Study) and "counter it unless..."
  if ((m = s.match(/^(.+?) unless (that player|its controller|they|that opponent|target player|you|any player|defending player) pays? ((?:\{[^}]+\})+|\d+ life)(?: for each (.+))?$/i))) {
    if (/^counter /i.test(m[1])) {
      const what = parseRef(m[1].replace(/^counter /i, ""), on);
      const each = m[4] ? parseCount(m[4], on) : null;
      if (!what || (m[4] && !each)) return null;
      return [{ k: "counterSpell", what, unless: each ?? m[3] }];
    }
    const body = instruction(m[1], on);
    const cost = parseCosts(m[3], on);
    if (!body || !cost || m[4]) return null;
    const who: Who = /^you$/i.test(m[2]) ? "you" : /its controller/i.test(m[2]) ? { controllerOf: on.it ?? { r: "it" } } : /defending/i.test(m[2]) ? "defending" : (on.that ?? "that");
    const flat = body.length === 1 && body[0].k === "may" && !body[0].cost ? body[0].do : body;
    return [{ k: "may", who, cost, do: [], else: flat, why: `pay ${m[3]}` }];
  }

  // Player verbs, with or without a subject.
  const subj = subject(s, on);
  if (subj) {
    const done = playerDoes(subj.who, subj.rest, on);
    if (done) {
      if (subj.who !== "you") on.that = on.that ?? subj.who;
      return done;
    }
    if (subj.who === "you" && !/^(?:you|~)\b/i.test(subj.rest)) return instruction(subj.rest, on);
  }
  const mine = playerDoes("you", s, on);
  if (mine) return mine;

  // Damage.
  if ((m = s.match(new RegExp(`^(.+?) deals? (${NUM}|damage equal to .+?|half .+?) ?(?:damage )?(divided as you choose among|to|among) (.+)$`, "i")))) {
    const from = /^(~|it|this spell)$/i.test(m[1]) ? undefined : parseRef(m[1], on);
    if (from === null) return null;
    let what = m[2];
    let to = m[4];
    // "deals damage equal to its power to target creature"
    if (/^damage equal to/i.test(what)) what = what.replace(/^damage equal to /i, "");
    const each = forEach(to, on);
    let n = parseAmount(what, on);
    if (n === null) return null;
    if (each && typeof n === "number") {
      n = times(each.count, n);
      to = each.rest;
    }
    const divided = /divided/i.test(m[3]) ? (true as const) : undefined;
    const out: Effect[] = [];
    for (const part of to.split(/ and (?=each |you$|to |target )/i).map((x) => x.replace(/^to /, ""))) {
      const who = playerPhrase(part, on);
      if (who) out.push({ k: "damage", n, to: { p: who }, from: from ?? undefined });
      else {
        const ref = parseRef(part, on);
        if (!ref) return null;
        out.push({ k: "damage", n, to: ref, from: from ?? undefined, divided });
      }
    }
    return out;
  }
  if ((m = s.match(/^(.+?) deals? damage to (.+?) equal to (.+)$/i))) {
    const n = parseAmount(m[3], on);
    const from = /^(~|it|this spell)$/i.test(m[1]) ? undefined : parseRef(m[1], on);
    if (!n || from === null) return null;
    const who = playerPhrase(m[2], on);
    const ref = who ? null : parseRef(m[2], on);
    return who ? [{ k: "damage", n, to: { p: who }, from: from ?? undefined }] : ref && [{ k: "damage", n, to: ref, from: from ?? undefined }];
  }

  // Things done to permanents.
  if ((m = s.match(/^destroy (.+)$/i))) {
    const what = many(m[1], on);
    return what && what.map((w) => ({ k: "destroy", what: w }));
  }
  if ((m = s.match(/^exile (?:the top (?:(\w+) )?cards? of your library)$/i))) {
    const n = parseNumber(m[1] ?? "one", on);
    on.it = { r: "it" };
    return n === null ? null : [{ k: "impulse", n, until: "turn" }];
  }
  if (/^exile (?:target player's|that player's|target opponent's) graveyard$/i.test(s)) {
    if (/target/i.test(s)) {
      on.targets.push(parseTarget(/opponent/i.test(s) ? "target opponent" : "target player")!);
      on.that = { target: on.targets.length - 1 };
    }
    return [{ k: "exileGrave", who: on.that ?? "that" }];
  }
  if (/^exile (?:all|each player's|all cards from all|each opponent's) graveyards?$/i.test(s)) return [{ k: "exileGrave", who: /opponent/.test(s) ? "opps" : "each" }];
  if ((m = s.match(/^exile (.+?)( until ~ leaves the battlefield)?$/i))) {
    const what = many(m[1], on);
    return what && what.map((w) => ({ k: "exile", what: w, until: m![2] ? ("leaves" as const) : undefined }));
  }
  if ((m = s.match(/^return (.+?) to (?:its|their) owner(?:'s|s') hands?$/i)) || (m = s.match(/^return (.+?) to (?:your|their) hand$/i))) {
    const phrase = m[1];
    const grave = / from .*graveyards?$/.test(phrase);
    const what = parseRef(phrase, on);
    if (!what) return null;
    return [grave || (what.r === "target" && on.targets[what.i]?.zone === "graveyard") ? { k: "return", what, to: "hand" } : { k: "bounce", what, to: "hand" }];
  }
  if ((m = s.match(/^(?:return|put) (.+?) (?:to|onto) the battlefield( tapped)?(?: under (your|its owner's|their owners'|their owner's|your|their) control)?( tapped)?(?: with (.+))?$/i))) {
    const with_ = m[5]?.match(new RegExp(`^(${NUM}|an additional) ([+-]1/[+-]1|\\w+) counters? on (?:it|them)$`, "i"));
    const some = with_ && parseNumber(with_[1].replace(/^an additional$/i, "one"), on);
    if (m[5] && (!with_ || some === null)) return null;
    if (/^~ and /i.test(m[1])) {
      const other = parseRef(m[1].replace(/^~ and /i, ""), on);
      return other && [{ k: "return", what: { r: "self" }, to: "battlefield" }, { k: "return", what: other, to: "battlefield", tapped: m[2] || m[4] ? true : undefined }];
    }
    const what = parseRef(m[1], on);
    if (!what) return null;
    if (with_) {
      const counters = { kind: with_[2].toLowerCase(), n: some! };
      if (what.r === "choose" && what.zone === "graveyard") return [{ k: "returnChoose", who: "you", f: what.f, n: what.n, to: "battlefield", tapped: m[2] || m[4] ? true : undefined }, { k: "counters", on: { r: "it" }, ...counters }];
      return [{ k: "return", what, to: "battlefield", tapped: m[2] || m[4] ? true : undefined, control: m[3] === "your" ? "you" : undefined, counters }];
    }
    if (what.r === "choose" && what.zone === "graveyard") return [{ k: "returnChoose", who: "you", f: what.f, n: what.n, to: "battlefield", tapped: m[2] || m[4] ? true : undefined }];
    return [{ k: "return", what, to: "battlefield", tapped: m[2] || m[4] ? true : undefined, control: m[3] === "your" ? "you" : undefined }];
  }
  if ((m = s.match(/^put (.+?) on (?:the )?(top|bottom) of (?:its|their|your) (?:owner(?:'s|s') )?librar(?:y|ies)(?: in (?:any|a random) order)?$/i))) {
    const what = parseRef(m[1], on);
    return what && [{ k: "bounce", what, to: m[2].toLowerCase() as "top" }];
  }
  if ((m = s.match(/^(?:shuffle (.+?) into (?:its|their) owner(?:'s|s') librar(?:y|ies)|the owner of (.+?) shuffles it into their library)$/i))) {
    const what = parseRef(m[1] ?? m[2], on);
    return what && [{ k: "bounce", what, to: "shuffle" }];
  }
  if ((m = s.match(/^counter (.+)$/i))) {
    const what = parseRef(m[1], on);
    return what && [{ k: "counterSpell", what }];
  }
  if ((m = s.match(/^(tap|untap) (.+)$/i))) {
    const untap = /untap/i.test(m[1]) ? (true as const) : undefined;
    const lands = m[2].match(new RegExp(`^up to (${NUM}) lands$`, "i"));
    if (untap && lands) return [{ k: "untapLands", n: parseNumber(lands[1], on)! }];
    const what = parseRef(m[2], on);
    return what && [{ k: "tap", what, untap }];
  }
  if ((m = s.match(/^(it|that creature|those creatures|they|that permanent|target .+?) (?:doesn't|don't|won't|can't) untap during (?:its|their) controller'?s?'? next untap steps?$/i))) {
    const what = parseRef(m[1], on);
    return what && [{ k: "tap", what, stun: true }];
  }

  // Counters.
  if ((m = s.match(/^put (.+)$/i))) {
    const done = putCounters(m[1], on);
    if (done) return done;
  }
  if ((m = s.match(/^(.+?) enters? with (.+)$/i)) && parseRefWord(m[1], on)) return putCounters(`${m[2].replace(/ on (?:it|them)$/i, "")} on it`, on);
  if ((m = s.match(new RegExp(`^remove (${NUM}|all) ([+-]1/[+-]1|\\w+) counters? from (.+)$`, "i")))) {
    const n = /all/i.test(m[1]) ? 999 : parseNumber(m[1], on);
    const what = parseRef(m[3], on);
    return n !== null && what ? [{ k: "removeCounters", on: what, kind: m[2], n }] : null;
  }
  if ((m = s.match(/^double the number of ([+-]1\/[+-]1|\w+) counters on (.+)$/i))) {
    const what = parseRef(m[2], on);
    return what && [{ k: "doubleCounters", on: what, kind: m[1] }];
  }
  if (/^proliferate(?: twice)?$/i.test(s)) return /twice/i.test(s) ? [{ k: "proliferate" }, { k: "proliferate" }] : [{ k: "proliferate" }];
  if (/^populate$/i.test(s)) return [{ k: "copyToken", who: "you", n: 1, of: { r: "choose", f: { types: ["creature"], token: true, who: "you" }, n: 1 } }];
  if ((m = s.match(/^amass (\w+) (\d+|x)$/i))) return amass(singular(m[1]), parseNumber(m[2], on)!);
  if ((m = s.match(/^(?:bolster|support) (\d+)$/i))) return [{ k: "counters", on: { r: "choose", f: { types: ["creature"], who: "you" }, n: 1 }, kind: "+1/+1", n: Number(m[1]) }];
  if ((m = s.match(/^(?:goad) (.+)$/i))) {
    const what = parseRef(m[1], on);
    return what && [{ k: "goad", what }];
  }

  // Power, toughness and abilities until end of turn.
  if ((m = s.match(/^until end of turn, (.+)$/i))) return instruction(`${m[1]} until end of turn`, on);
  // Craterhoof words it the other way round.
  if ((m = s.match(/^(.+?) gains? (.+?) and gets? ([+-](?:\d+|x)\/[+-](?:\d+|x)) until end of turn$/i))) return instruction(`${m[1]} gets ${m[3]} and gains ${m[2]} until end of turn`, on);
  if ((m = s.match(/^(.+?) (?:gets?|has) ([+-](?:\d+|x)\/[+-](?:\d+|x))(?: and (?:gains?|has|have) (.+?))?(?: until end of turn| this turn)(?: for each (.+))?$/i)) || (m = s.match(/^(.+?) gets? ([+-](?:\d+|x)\/[+-](?:\d+|x)) until end of turn()? for each (.+)$/i))) {
    const what = parseRef(m[1], on);
    const kws = m[3] ? kwList(m[3]) : [];
    if (!what || !kws) return null;
    const [ps, ts] = m[2].split("/");
    let { p, t } = pump(ps, ts, on);
    if (m[4]) {
      const count = parseCount(m[4], on);
      if (!count || typeof p !== "number" || typeof t !== "number") return null;
      p = times(count, p);
      t = times(count, t);
    }
    return [{ k: "pump", what, p, t, kws }];
  }
  if ((m = s.match(/^(.+?) gets? ([+-](?:\d+|x)\/[+-](?:\d+|x)) for each (.+?) until end of turn$/i))) {
    const what = parseRef(m[1], on);
    const count = parseCount(m[3], on);
    const [ps, ts] = m[2].split("/");
    const { p, t } = pump(ps, ts, on);
    if (!what || !count || typeof p !== "number" || typeof t !== "number") return null;
    return [{ k: "pump", what, p: times(count, p), t: times(count, t), kws: [] }];
  }
  if ((m = s.match(/^(.+?) (?:gains?|has|have) (.+?) until end of turn$/i)) || (m = s.match(/^(.+?) gains? (haste)$/i))) {
    const kws = kwList(m[2]);
    const what = kws && parseRef(m[1], on);
    if (what) return [{ k: "pump", what, p: 0, t: 0, kws: kws! }];
  }
  if ((m = s.match(/^(.+?) (?:gains?|has) (.+?) until your next turn$/i))) {
    const kws = kwList(m[2]);
    const what = kws && parseRef(m[1], on);
    if (what) return [{ k: "pump", what, p: 0, t: 0, kws: kws! }];
  }
  if ((m = s.match(/^(.+?) can't be blocked this turn(?: except by .+)?$/i))) {
    const what = parseRef(m[1], on);
    return what && [{ k: "cant", what, do: "beBlocked" }];
  }
  if ((m = s.match(/^(.+?) can't (block|attack)(?: or (?:block|attack))?(?: this turn)?$/i))) {
    const what = parseRef(m[1], on);
    return what && [{ k: "cant", what, do: m[2].toLowerCase() as "block" }];
  }
  if ((m = s.match(/^(.+?) (?:becomes?|is|are) (?:a |an )?(\d+)\/(\d+) (.*?)creatures?(?: with (.+?))?(?: until end of turn)?(?:\. it's still a land)?$/i))) {
    const what = parseRef(m[1], on);
    const kws = m[5] ? kwList(m[5]) : [];
    const words = m[4].trim().split(/\s+/).filter(Boolean);
    if (!what || !kws) return null;
    return [{ k: "setPT", what, p: Number(m[2]), t: Number(m[3]), types: ["creature", ...(words.some((w) => /^artifact$/i.test(w)) ? ["artifact"] : [])], subs: words.filter((w) => /^[A-Z]/.test(w)), kws, lasting: /until end of turn/.test(s) ? undefined : true }];
  }
  if ((m = s.match(/^(.+?) ha(?:s|ve) base power and toughness (\d+|x)\/(\d+|x) until end of turn$/i)) && /x|have/i.test(m[0].slice(m[1].length))) {
    const what = parseRef(m[1], on);
    const read = (v: string): Amount => (/x/i.test(v) ? (on.x ?? { a: "x" }) : Number(v));
    return what && [{ k: "setPT", what, p: read(m[2]), t: read(m[3]) }];
  }
  if ((m = s.match(/^(.+?) has base power and toughness (\d+)\/(\d+) until end of turn$/i))) {
    const what = parseRef(m[1], on);
    return what && [{ k: "setPT", what, p: Number(m[2]), t: Number(m[3]) }];
  }
  if (/^it's still a land$/i.test(s) || /^they're still lands$/i.test(s)) return [];

  // Control, fighting, attaching, copying.
  if ((m = s.match(/^gain control of (.+?)( until end of turn)?$/i))) {
    const what = parseRef(m[1], on);
    return what && [{ k: "control", what, until: m[2] ? "end" : undefined }];
  }
  if ((m = s.match(/^(.+?) fights? (.+)$/i))) {
    const a = parseRef(m[1], on);
    const b = a && parseRef(m[2], on);
    return a && b ? [{ k: "fight", a, b }] : null;
  }
  if ((m = s.match(/^attach (.+?) to (.+)$/i))) {
    const what = parseRef(m[1], on);
    const to = what && parseRef(m[2], on);
    return what && to ? [{ k: "attach", what, to }] : null;
  }
  if ((m = s.match(/^copy (target .+?spell.*?|that spell|it|this spell)(?: twice)?$/i))) {
    const what = parseRef(m[1], on);
    return what && [{ k: "copySpell", what, n: /twice/.test(s) ? 2 : 1 }];
  }
  if (/^transform (?:~|it)$/i.test(s)) return [{ k: "transform", what: { r: "self" } }];

  // The whole table.
  if (/^prevent all combat damage that would be dealt (?:this turn|this combat)$/i.test(s)) return [{ k: "fog" }];
  if (/^(?:after this (?:main )?phase, )?there is an additional combat phase(?: after this (?:phase|one))?(?:,? followed by an additional main phase)?$/i.test(s)) return [{ k: "extraCombat" }];
  if ((m = s.match(/^(?:play|you may play) (?:an|(\w+)) additional lands?(?: this turn)?$/i))) return [{ k: "extraLand", n: m[1] ? (NUMBERS[m[1]] ?? 1) : 1 }];
  if (/^choose (?:a|another) creature type$/i.test(s)) return [{ k: "chooseThing", what: "type" }];
  if (/^choose a color$/i.test(s)) return [{ k: "chooseThing", what: "color" }];
  if ((m = s.match(/^choose ((?:up to )?(?:\w+ )?(?:other )?target .+)$/i))) return parseRef(m[1], on) && [];
  if (/^(?:the monarch|you become the monarch)$/i.test(s)) return [{ k: "monarch", who: "you" }];
  if (/^you win the game$/i.test(s)) return [{ k: "win", who: "you" }];
  if (/^play (?:that card|those cards|it|them)/i.test(s)) return [];
  return null;
}

/** Rarer instructions, tried once the everyday ones have been. */
function more(s: string, on: Reading): Effect[] | null {
  let m: RegExpMatchArray | null;
  const it = (): Ref => on.it ?? { r: "it" };

  // Things that only remind or that the engine always does.
  if (/^(?:repeat this process|activate |this effect|it's still|they're still|reveal (?:it|them|those cards|that card|the top card of your library))/i.test(s) && !/^repeat|^activate|top card/i.test(s)) return [];

  // Counters on players.
  if ((m = s.match(/^(?:get )?((?:\{E\})+)$/i))) return [{ k: "mark", who: "you", kind: "energy", n: m[1].length / 3 }];
  if ((m = s.match(new RegExp(`^get (${NUM}) (\\{E\\}|experience counters?|rad counters?)$`, "i")))) {
    const n = parseNumber(m[1], on);
    return n === null ? null : [{ k: "mark", who: "you", kind: /E/.test(m[2]) ? "energy" : m[2].split(" ")[0].toLowerCase(), n }];
  }
  if ((m = s.match(/^get an amount of \{E\} equal to (.+)$/i))) {
    const n = parseAmount(m[1], on);
    return n === null ? null : [{ k: "mark", who: "you", kind: "energy", n }];
  }
  if ((m = s.match(/^get ((?:\{E\})+) for each (.+)$/i))) {
    const n = parseCount(m[2], on);
    return n === null ? null : [{ k: "mark", who: "you", kind: "energy", n: times(n, m[1].length / 3) }];
  }

  // Named actions.
  if (/^the ring tempts you$/i.test(s)) return [{ k: "ring" }];
  if (/^(?:venture into the dungeon)$/i.test(s)) return [{ k: "venture" }];
  if (/^(?:you )?take the initiative$/i.test(s)) return [{ k: "initiative" }];
  if ((m = s.match(/^manifest (dread|the top (?:(\w+) )?cards? of your library)$/i))) return [{ k: "manifest", n: parseNumber(m[2] ?? "one", on) ?? 1, dread: /dread/i.test(m[1]) ? true : undefined }];
  if (/^learn$/i.test(s)) return [{ k: "may", do: [{ k: "discard", who: "you", n: 1 }, { k: "draw", who: "you", n: 1 }], why: "discard a card to draw a card" }];
  if ((m = s.match(/^earthbend (\d+|x)$/i))) {
    on.targets.push(parseTarget("target land you control")!);
    const land: Ref = { r: "target", i: on.targets.length - 1 };
    return [{ k: "setPT", what: land, p: 0, t: 0, types: ["creature"], kws: ["haste"], lasting: true }, { k: "counters", on: land, kind: "+1/+1", n: parseNumber(m[1], on)! }];
  }
  if ((m = s.match(/^incubate (\d+|x)$/i)))
    return [{ k: "token", who: "you", n: 1, token: { name: "Incubator", types: ["artifact"], subs: ["Incubator"], colors: [], keywords: [], text: "{2}: This artifact becomes a 0/0 Phyrexian creature. It's still an artifact." } }, { k: "counters", on: { r: "it" }, kind: "+1/+1", n: parseNumber(m[1], on)! }];
  if ((m = s.match(/^blight (\d+|x)$/i))) return [{ k: "counters", on: { r: "choose", f: { types: ["creature"], who: "you" }, n: 1 }, kind: "-1/-1", n: parseNumber(m[1], on)! }];
  if ((m = s.match(/^firebending (\d+|x)$/i))) return [{ k: "mana", who: "you", units: [["R"]], n: parseNumber(m[1], on)! }];
  if ((m = s.match(/^detain (.+)$/i))) {
    const what = parseRef(m[1], on);
    return what && [{ k: "cant", what, do: "attack", until: "next" }, { k: "cant", what, do: "block", until: "next" }];
  }
  if (/^connive$/i.test(s)) return [{ k: "connive", what: { r: "self" }, n: 1 }];
  if ((m = s.match(/^(?:turn (.+?) face up)$/i)) && parseRefWord(m[1], on)?.r === "self") return [{ k: "faceUp" }];
  if ((m = s.match(/^transform (.+)$/i))) {
    const what = parseRef(m[1], on);
    return what && [{ k: "transform", what }];
  }
  if ((m = s.match(/^(~|it) (?:transforms|becomes? transformed)$/i))) return [{ k: "transform", what: { r: "self" } }];
  if ((m = s.match(/^return (.+?) to the battlefield transformed(?: under (?:your|its owner's|their owner's) control)?$/i))) {
    const what = parseRef(m[1], on);
    return what && [{ k: "return", what, to: "battlefield", flip: true }];
  }
  if ((m = s.match(/^exile (~|it),? then return (?:him|her|it|them) to the battlefield transformed(?: under (?:your|its owner's|his owner's|her owner's|their owner's) control)?$/i))) return [{ k: "exile", what: { r: "self" } }, { k: "return", what: { r: "it" }, to: "battlefield", flip: true }];

  // Chance.
  if (/^flip a coin$/i.test(s)) return [{ k: "chance", win: [], lose: [] }];
  if (/^clash with an opponent$/i.test(s)) return [{ k: "chance", clash: true, win: [], lose: [] }];
  if ((m = s.match(/^roll a (?:d(\d+)|(\w+)-sided die)$/i))) return [{ k: "roll", sides: m[1] ? Number(m[1]) : (NUMBERS[m[2].toLowerCase()] ?? 6), rows: [] }];
  if ((m = s.match(/^choose (an opponent|a player)( at random)?$/i))) {
    on.that = "that";
    return [{ k: "chooseWho", opp: /opponent/i.test(m[1]) ? true : undefined, random: m[2] ? true : undefined }];
  }

  // From a graveyard, a hand or a library.
  if ((m = s.match(/^return (up to )?(.+?) from (?:your|a|their|that player's|its owner's) graveyard to (?:your|its owner's|their owner's|their) hand$/i)) && /^(?:~|it|this card|that card)$/i.test(m[2])) return [{ k: "return", what: /^(?:~|this card)$/i.test(m[2]) ? { r: "self" } : it(), to: "hand" }];
  if ((m = s.match(/^(?:return|put) (~|this card|it|that card|them|those cards) (?:from (?:your|a|their|that player's|its owner's) graveyard |from exile )?(?:to|onto) the battlefield( tapped)?(?: and attacking)?(?: under (your|its owner's|their owners'|their owner's|that player's) control)?( tapped)?(?: with (.+?))?$/i))) {
    const what = /^(?:~|this card)$/i.test(m[1]) ? ({ r: "self" } as const) : it();
    let counters: { kind: string; n: Amount } | undefined;
    if (m[5]) {
      const c = m[5].match(new RegExp(`^(${NUM}|an additional) ([+-]1/[+-]1|\\w+) counters? on (?:it|them)$`, "i"));
      const n = c && parseNumber(c[1].replace(/^an additional$/i, "one"), on);
      if (!c || n === null) return null;
      counters = { kind: c[2].toLowerCase(), n };
    }
    return [{ k: "return", what, to: "battlefield", tapped: m[2] || m[4] ? true : undefined, control: m[3] === "your" ? "you" : undefined, attacking: /and attacking/i.test(s) ? true : undefined, counters }];
  }
  if ((m = s.match(/^put (it|that card|them|those cards|the revealed cards?) into (?:your|their|its owner's|that player's) (hand|graveyard)$/i))) return [{ k: "return", what: it(), to: m[2].toLowerCase() as "hand" }];
  if ((m = s.match(new RegExp(`^put (${NUM}) cards? from your hand on (?:the )?(top|bottom) of your library(?: in any order)?$`, "i")))) return [{ k: "bounce", what: { r: "choose", f: {}, n: parseNumber(m[1], on) ?? 1, zone: "hand", who: "you" }, to: m[2].toLowerCase() as "top" }];
  if ((m = s.match(new RegExp(`^put (up to )?(${NUM}|any number of) (.+? cards?) from (?:your graveyard|your hand or graveyard|among cards in your graveyard) onto the battlefield( tapped)?(?: under your control)?(?: with an? (\\w+) counter on it)?$`, "i")))) {
    const n = /any number/i.test(m[2]) ? 99 : parseNumber(m[2], on);
    const what = parseNoun(m[3]);
    return n !== null && what ? [{ k: "returnChoose", who: "you", f: what.f, n, to: "battlefield", tapped: m[4] ? true : undefined }, ...(m[5] ? [{ k: "counters" as const, on: { r: "it" as const }, kind: m[5].toLowerCase(), n: 1 }] : [])] : null;
  }
  if ((m = s.match(/^(?:reveal the top card of your library and put (?:it|that card) into your hand)$/i))) return [{ k: "dig", n: 1, take: 1, to: "hand", rest: "top" }];
  if ((m = s.match(/^put the top card of your library into your hand$/i))) return [{ k: "dig", n: 1, take: 1, to: "hand", rest: "top" }];
  if ((m = s.match(new RegExp(`^(?:exile|you may exile) (up to )?(${NUM}|any number of) (.*?cards?) from (?:your|a|their|that player's|an opponent's) graveyard$`, "i")))) {
    const n = /any number/i.test(m[2]) ? 99 : parseNumber(m[2], on);
    const what = parseNoun(m[3]);
    return n !== null && what ? [{ k: "exile", what: { r: "choose", f: what.f, n, upTo: m[1] || n === 99 ? true : undefined, zone: "graveyard", who: /your grave/i.test(s) ? "you" : "opps" } }] : null;
  }
  if ((m = s.match(/^exile (?:it|that card|them) instead of putting (?:it|them) into .+$/i))) return [{ k: "exile", what: it() }];
  if ((m = s.match(new RegExp(`^(?:exile|you may exile) the top (?:(${NUM}) )?cards? of (each player's|each opponent's|that player's|their|target opponent's|target player's) library(?: face down)?$`, "i")))) {
    const who = playerPhrase(m[2].replace(/'s$/, "").replace(/^their$/i, "that player"), on);
    const n = parseNumber(m[1] ?? "one", on);
    return who && n !== null ? [{ k: "impulse", n, until: "turn", from: who }] : null;
  }
  if ((m = s.match(/^(that player|target player|target opponent|each opponent|they|each player) reveals? (?:their|his or her) hand$/i))) {
    const who = playerPhrase(m[1].replace(/^they$/i, "that player"), on);
    return who && [{ k: "peek", who }];
  }

  // Counters moving about.
  if ((m = s.match(/^move (?:a|one|(all|any number of)) ([+-]1\/[+-]1 )?counters? from (.+?) onto (.+)$/i))) {
    const from = parseRef(m[3], on);
    const to = from && parseRef(m[4], on);
    return from && to ? [{ k: "moveCounters", from, to, kind: m[2]?.trim() }] : null;
  }
  if ((m = s.match(/^put (?:its|those|that creature's|their) counters on (.+)$/i))) {
    const to = parseRef(m[1], on);
    return to && [{ k: "moveCounters", from: it(), to }];
  }
  if ((m = s.match(/^(?:put|distribute) (?:a|(\w+)) ([+-]1\/[+-]1) counters? among (?:any number of|up to \w+|one or two|one, two, or three) (target )?(.+)$/i))) {
    const n = parseNumber(m[1] ?? "one", on);
    const what = m[3] ? parseRef(`up to three target ${m[4]}`, on) : parseRef(`a ${m[4].replace(/s\b/, "")}`, on);
    return n !== null && what ? [{ k: "counters", on: what, kind: m[2], n: m[3] ? 1 : n }] : null;
  }

  // Becoming something else.
  if ((m = s.replace(/^it's /i, "it is ").match(/^(it|that \w+|they|those \w+|the token|the tokens?|target .+?) (?:is|are|becomes?) (?:a |an )?(.+?) in addition to (?:its|their) other (?:types|colors|creature types|colors and types)(?: until end of turn)?$/i))) {
    const what = parseRef(m[1], on) ?? (/^(?:it|that|they|those|the)/i.test(m[1]) ? it() : null);
    const words = m[2].split(/\s+(?:and\s+)?/).filter((w) => w !== "and");
    if (!what || !words.every((w) => /^[A-Z]/.test(w) || /^(?:artifact|creature|enchantment|land|legendary|white|blue|black|red|green)$/.test(w))) return null;
    const colors = words.flatMap((w) => COLOR_WORDS[w] ?? []);
    return [{ k: "become", what, types: words.filter((w) => /^[a-z]/.test(w) && !COLOR_WORDS[w]), subs: words.filter((w) => /^[A-Z]/.test(w)).map((w) => (/^(?:they|those)/i.test(m![1]) ? singular(w) : w)), colors: colors.length > 0 ? colors : undefined, lasting: /until end of turn/i.test(s) ? undefined : true }];
  }
  if ((m = s.match(/^(it|that \w+)(?:'s| is) an? (enchantment|artifact)$/i))) return [{ k: "become", what: it(), types: [m[2]], only: true, lasting: true }];

  // What a just-made token, or anything else, has.
  if ((m = s.match(/^(it|that \w+|they|those \w+|the tokens?|~|creatures you control|target .+?) (?:gains?|has|have) (.+?)(?: until end of turn)?$/i))) {
    const what = /^(?:it|they|the tokens?)$/i.test(m[1]) ? it() : parseRef(m[1], on);
    const quoted = [...m[2].matchAll(/"([^"]+)"/g)].map((q) => q[1]);
    const plain = m[2].replace(/"[^"]+"/g, "").replace(/(?:,? and |, )\s*$/, "").replace(/^\s*(?:and|,)\s*/, "").replace(/,? and$/, "").trim();
    const kws = plain ? kwList(plain) : [];
    if (what && kws && (kws.length > 0 || quoted.length > 0)) {
      // Something quoted inside it wears single quotes: Urza's Saga's Constructs.
      const abilities = quoted.flatMap((q) => reader.inner(q.replace(/ '([^']+(?:'\w[^']*)*)'$/, ' "$1"')) ?? [null]);
      if (abilities.some((a) => a === null)) return null;
      const lasting = !/until end of turn$/i.test(s) || undefined;
      const out: Effect[] = [];
      if (kws.length > 0) out.push({ k: "pump", what, p: 0, t: 0, kws, lasting });
      if (abilities.length > 0) out.push({ k: "gainAbility", what, abilities: abilities as Ability[], until: lasting ? undefined : "end" });
      return out;
    }
  }
  if ((m = s.match(/^(.+?) loses? all abilities(?: until end of turn)?$/i))) {
    const what = parseRef(m[1], on);
    return what && [{ k: "pump", what, p: 0, t: 0, kws: [], lose: ["all"] }];
  }
  if ((m = s.match(/^(.+?) can't (attack|block|attack or block)(?: you)?(?: or planeswalkers you control)? (?:until your next turn|during .+? next turn)$/i))) {
    const what = parseRef(m[1], on);
    return what && [...(/attack/i.test(m[2]) ? [{ k: "cant" as const, what, do: "attack" as const, until: "next" as const }] : []), ...(/block/i.test(m[2]) ? [{ k: "cant" as const, what, do: "block" as const, until: "next" as const }] : [])];
  }
  if ((m = s.match(/^(.+?) (?:gets?) ([+-](?:\d+|x)\/[+-](?:\d+|x))(?: and gains? (.+?))? until your next turn$/i))) return instruction(`${m[1]} gets ${m[2]}${m[3] ? ` and gains ${m[3]}` : ""} until end of turn`, on);

  // "Each opponent loses 1 life unless they discard a card", and other prices.
  if ((m = s.match(/^(.+?) unless (that player|its controller|they|that opponent|target player|you|any player|defending player|he or she) (.+)$/i))) {
    const body = instruction(m[1], on);
    const costs = parseCosts(bareVerb(m[3]).replace(/\bof their choice\b/i, "").replace(/\btheir\b/i, "your").replace(/ or pays? .+$/i, "").trim(), on);
    if (!body || !costs) return null;
    const who: Who = /^you$/i.test(m[2]) ? "you" : /its controller/i.test(m[2]) ? { controllerOf: it() } : /defending/i.test(m[2]) ? "defending" : (on.that ?? "that");
    // "Each opponent ... unless they": every one of them decides on their own.
    const each = m[1].match(/^each (opponent|player|other player)\b/i);
    if (each) {
      const seats: Who = /opponent/i.test(each[1]) ? "opps" : /other/i.test(each[1]) ? "others" : "each";
      const mine = instruction(m[1].replace(/^each (?:opponent|player|other player) (\w+)/i, (_x, v: string) => `you ${bareVerb(v)}`), { ...on, targets: [] });
      return mine && [{ k: "each", who: seats, do: [{ k: "may", cost: costs, do: [], else: mine, why: m[3] }] }];
    }
    const flat = body.length === 1 && body[0].k === "may" && !body[0].cost ? body[0].do : body;
    return [{ k: "may", who, cost: costs, do: [], else: flat, why: m[3] }];
  }
  if ((m = s.match(/^(that player|that opponent|they|its controller|target opponent|each opponent|each player|defending player) may (?:have |)(.+)$/i))) {
    const who = playerPhrase(m[1].replace(/^they$/i, "that player"), on);
    const cost = parseCosts(m[2].replace(/\btheir\b/i, "your"), on);
    if (who && cost) return [{ k: "may", who, cost, do: [], why: m[2] }];
    const body = who && instruction(m[2], { ...on, targets: on.targets });
    return who && body && [{ k: "each", who, do: [{ k: "may", do: body, why: m[2] }] }];
  }

  if ((m = s.match(/^draw cards equal to the difference$/i))) return [{ k: "draw", who: "you", n: { a: "math", op: "+", l: { a: "math", op: "*", l: { a: "cards", zone: "hand", who: "you" }, r: -1 }, r: 7 } }];
  if ((m = s.match(/^return (.+?) to the battlefield( tapped)?(?: and)? transformed(?: under (?:your|its owner's|their owner's) control)?$/i))) {
    const what = parseRef(m[1], on);
    return what && [{ k: "return", what, to: "battlefield", flip: true, tapped: m[2] ? true : undefined }];
  }
  // Anything a player could be told to do, done by someone else: "each opponent manifests the top card of their library".
  const other = subject(s, on);
  if (other && other.who !== "you" && !/\byou(?:r)?\b|\btarget\b/i.test(other.rest)) {
    const inner: Reading = { ...on, targets: [], it: null, that: null };
    const rest = other.rest.replace(/\btheir\b/gi, "your").replace(/\bthey control\b/gi, "you control").replace(/\bthey\b/gi, "you");
    const body = instruction(rest, inner);
    if (body && inner.targets.length === 0) return [{ k: "each", who: other.who, do: body }];
  }

  // Damage worded other ways round.
  if ((m = s.match(/^(.+?) deals? that much damage to (.+)$/i))) return instruction(`${m[1]} deals damage equal to that much to ${m[2]}`, on);
  if ((m = s.match(new RegExp(`^(?:prevent|the next) .+$`, "i")))) return null;
  if (/^skip /i.test(s)) return null;
  return null;
}
const bareVerb = (s: string) => s.replace(/^(\w+)/, (v) => bare(v));

/** The card reader, for abilities in quotes. It gives itself here, since it needs this file too. */
export const reader: { inner: (text: string) => Ability[] | null } = { inner: () => null };

/** Two instructions in one sentence. The second may lean on the first's subject. */
function joined(s: string, on: Reading): Effect[] | null {
  for (const joint of [/, then /i, /, and /i, / and /i, /, /]) {
    let from = 0;
    for (;;) {
      const rest = s.slice(from);
      const at = rest.search(joint);
      if (at < 0) break;
      const found = rest.match(joint)!;
      const left = s.slice(0, from + at);
      const right = s.slice(from + at + found[0].length);
      const saved = snapshot(on);
      const a = instruction(left, on);
      if (a) {
        let b = instruction(right, on);
        if (!b) {
          const lead = subjectWords(s);
          if (lead) b = instruction(`${lead} ${right}`, on);
        }
        if (!b) {
          const lead = objectWords(s);
          if (lead) b = instruction(`${lead} ${right}`, on);
        }
        if (b) return [...a, ...b];
      }
      restore(on, saved);
      from += at + found[0].length;
    }
  }
  return null;
}

const snapshot = (on: Reading) => ({ targets: [...on.targets], it: on.it, that: on.that });
const restore = (on: Reading, s: ReturnType<typeof snapshot>) => {
  on.targets.length = 0;
  on.targets.push(...s.targets);
  on.it = s.it;
  on.that = s.that;
};
const subjectWords = (s: string) => s.match(/^(each opponent|each player|each other player|that player|its controller|they|defending player)\b/i)?.[1].replace(/^target (player|opponent)$/i, "that player") ?? (/^target (?:player|opponent)\b/i.test(s) ? "that player" : null);
const objectWords = (s: string) => /^((?:~|it|that \w+|the token) deals)\b/i.exec(s)?.[1] ?? (/^creates? /i.test(s) ? "create" : null) ?? /^(it|that (?:token|creature|permanent)|those (?:tokens|creatures))\b/i.exec(s)?.[1] ?? (/^put .+? counters? on /i.test(s) ? "put" : /^(?:target|up to \w+ target|another target)\b.*? (?:gets?|gains?|can't|becomes?)\b/i.test(s) ? "that creature" : /^(~|it|that creature)\b/i.test(s) ? "~" : (s.match(/^((?:other )?creatures you control|(?:each )?creature you control|equipped creature|enchanted creature)\b/i)?.[1] ?? null));

/** "target creature and target enchantment", "all artifacts and enchantments" */
function many(text: string, on: Reading): Ref[] | null {
  const one = parseRef(text, on);
  if (one) return [one];
  const parts = text.split(/ and (?=target |up to |all |another )/i);
  if (parts.length < 2) return null;
  const out = parts.map((p) => parseRef(p.replace(/, $/, ""), on));
  return out.every((r) => r !== null) ? (out as Ref[]) : null;
}

function playerPhrase(text: string, on: Reading): Who | null {
  const s = text.trim().toLowerCase();
  if (s === "you") return "you";
  if (s === "each opponent" || s === "each of your opponents") return "opps";
  if (s === "each player") return "each";
  if (s === "each other player") return "others";
  if (s === "that player" || s === "that opponent" || s === "them") return on.that ?? "that";
  if (s === "defending player" || s === "the player or planeswalker it's attacking" || s === "the player it's attacking" || s === "the player or planeswalker that creature is attacking" || s === "the player that creature is attacking") return "defending";
  if (s === "its controller" || s === "that creature's controller" || s === "that permanent's controller" || s === "that spell's controller" || s === "that land's controller") return { controllerOf: on.it ?? { r: "it" } };
  if (s === "its owner") return { ownerOf: on.it ?? { r: "it" } };
  if (/^target (player|opponent)$/.test(s)) {
    on.targets.push(parseTarget(s)!);
    on.that = { target: on.targets.length - 1 };
    return on.that;
  }
  return null;
}

function putCounters(text: string, on: Reading): Effect[] | null {
  const s = text.trim().replace(/\.$/, "");
  const equal = s.match(/^a number of ([+-]1\/[+-]1|\w+) counters equal to (.+?) on (.+)$/i);
  if (equal) {
    const n = parseAmount(equal[2], on);
    const what = n === null ? null : parseRef(equal[3], on);
    return what && [{ k: "counters", on: what, kind: equal[1].toLowerCase(), n: n! }];
  }
  let m = s.match(new RegExp(`^(?:up to )?(${NUM}|a number of) ((?:[+-]\\d/[+-]\\d|[a-z]+(?: strike)?)) counters? on (.+?)(?: equal to (.+))?$`, "i"));
  if (m) {
    let n = /number of/i.test(m[1]) ? (m[4] ? parseAmount(m[4], on) : null) : parseNumber(m[1], on);
    if (n === null) return null;
    let phrase = m[3];
    const each = forEach(phrase, on);
    if (each && typeof n === "number") {
      n = times(each.count, n);
      phrase = each.rest;
    }
    const divided = phrase.match(/^(?:among )?/);
    void divided;
    const what = parseRef(phrase, on);
    if (!what) return null;
    return [{ k: "counters", on: what, kind: m[2].toLowerCase(), n }];
  }
  // "distribute three +1/+1 counters among one, two, or three target creatures"
  m = s.match(/^(\w+) ([+-]1\/[+-]1) counters among (.+)$/i);
  if (m) {
    const n = parseNumber(m[1], on);
    const what = parseRef(m[3], on);
    return n && what ? [{ k: "counters", on: what, kind: m[2], n: 1 }] : null;
  }
  return null;
}

const amass = (type: string, n: Amount): Effect[] => [
  {
    k: "if",
    c: { c: "controls", who: "you", f: { subs: ["Army"], types: ["creature"] }, n: { op: "=", n: 0 } },
    then: [{ k: "token", who: "you", n: 1, token: { name: `${type} Army`, types: ["creature"], subs: [type, "Army"], colors: ["B"], power: 0, toughness: 0, keywords: [] } }],
  },
  { k: "counters", on: { r: "choose", f: { subs: ["Army"], types: ["creature"], who: "you" }, n: 1 }, kind: "+1/+1", n },
];

// --- Whole paragraphs -------------------------------------------------------------------------

/** Texts that only make sense read together, before splitting into sentences. */
const PARAGRAPHS: [RegExp, (m: RegExpMatchArray, on: Reading) => Effect[] | null][] = [
  // Hydroid Krasis.
  [
    /[Yy]ou gain half X life and draw half X cards\. Round down each time\.?/,
    () => {
      const half = { a: "math", op: "half", l: { a: "x" }, r: 2 } as const;
      return [{ k: "life", who: "you", n: half }, { k: "draw", who: "you", n: half }];
    },
  ],
  // Living Death.
  [
    /Each player exiles all creature cards from their graveyard, then sacrifices all creatures they control, then puts all cards they exiled this way onto the battlefield\.?/,
    () => [
      { k: "exile", what: { r: "all", f: { types: ["creature"] }, zone: "graveyard", who: "each" } },
      { k: "aside", do: [{ k: "sacrificeIt", what: { r: "all", f: { types: ["creature"] } } }] },
      { k: "return", what: { r: "it" }, to: "battlefield" },
    ],
  ],
  // Whatever's found goes into play, over and over: "until you reveal X creature cards" is beyond this.
  // Feather: the spell comes back once it's done.
  [
    /[Ee]xile that card instead of putting it into your graveyard as it resolves\. If you do, return it to your hand at the beginning of the next end step\.?/,
    () => [{ k: "exileAfter", what: { r: "that" } }, { k: "delayed", when: "end", do: [{ k: "return", what: { r: "it" }, to: "hand" }] }],
  ],
  [
    /[Yy]ou may reveal the top card of your library\. If (?:a|an) (.+?) card is revealed this way, put it onto the battlefield( tapped)?\.?/,
    (m) => {
      const what = parseNoun(`${m[1]} card`);
      return what && [{ k: "dig", n: 1, take: 1, f: what.f, to: "battlefield", tapped: m[2] ? true : undefined, rest: "top", upTo: true }];
    },
  ],
  // Urza: whatever comes up, for nothing.
  [/Shuffle your library, then exile the top card\. Until end of turn, you may play that card without paying its mana cost\.?/, () => [{ k: "shuffle", who: "you" }, { k: "impulse", n: 1, until: "turn", free: true }]],
  // Kynaios and Tiro.
  [
    /Each player may put a land card from their hand onto the battlefield, then each opponent who didn't draws a card\.?/,
    () => {
      const land: Effect = { k: "putFromHand", who: "you", f: { types: ["land"] }, n: 1 };
      return [land, { k: "each", who: "opps", do: [land, { k: "if", c: { c: "amount", l: { a: "that" }, n: { op: "=", n: 0 } }, then: [{ k: "draw", who: "you", n: 1 }] }] }];
    },
  ],
  // Gonti and his kind: theirs, face down, yours to play for good.
  [
    /(?:Look at|look at) the top card of (that player's|target opponent's|defending player's) library, then exile it face down\. You may (?:play|cast) that card for as long as it remains exiled(?:, and (?:mana of any type|you may spend mana as though it were mana of any \w+)[^.]*)?\.?/,
    (m, on) => {
      const from = playerPhrase(m[1].replace(/'s$/, ""), on);
      return from && [{ k: "impulse", n: 1, until: "ever", from, hidden: true }];
    },
  ],
  // Atraxa, Grand Unifier.
  [
    new RegExp(`Reveal the top (${NUM}) cards of your library\\. For each card type, you may put a card of that type from among the revealed cards into your hand\\. Put the rest on the bottom of your library in a random order\\.?`),
    (m, on) => [{ k: "dig", n: parseNumber(m[1], on)!, take: 99, to: "hand", rest: "bottom", each: "type", upTo: true }],
  ],
  // Choco: one into the hand, the lands onto the battlefield, the rest away.
  [
    /(?:Look at|look at) that many cards from the top of your library\. You may put one of them into your hand\. Then put any number of land cards from among them onto the battlefield tapped and the rest into your graveyard\.?/,
    () => [{ k: "dig", n: { a: "that" }, take: 1, to: "hand", rest: "graveyard", upTo: true, also: { f: { types: ["land"] }, take: 99, to: "battlefield", tapped: true } }],
  ],
  // Etali: something from everyone, all for nothing.
  [
    /Each (player|opponent) exiles cards from the top of their library until they exile a nonland card\. You may cast any number of spells from among the nonland cards exiled this way without paying their mana costs\.?/,
    (m) => [{ k: "until", who: m[1] === "opponent" ? "opps" : "each", f: { not: ["land"] }, to: "hold", rest: "exile" }, { k: "castFree", n: 99 }],
  ],
  // The top card if it's the right kind, a card otherwise.
  [
    /[Rr]eveal the top card of your library\. If it's (?:a|an) (.+?) card, put it onto the battlefield( tapped)?\. Otherwise, draw a card\.?/,
    (m) => {
      const what = parseNoun(`${m[1]} card`);
      return what && [{ k: "dig", n: 1, take: 1, f: what.f, to: "battlefield", tapped: m[2] ? true : undefined, rest: "top" }, { k: "if", c: { c: "amount", l: { a: "that" }, n: { op: "=", n: 0 } }, then: [{ k: "draw", who: "you", n: 1 }] }];
    },
  ],
  // Winota: someone out of the library, straight into the fight.
  [
    new RegExp(`(?:Look at|Reveal) the top (${NUM}) cards of your library\\. You may put (an?|up to \\w+) (.+?) cards? from among them onto the battlefield tapped and attacking\\. (?:(It|They) gains? ([^.]+?) until end of turn\\. )?Put the rest(?: of the cards)? on the bottom of your library in (?:a random|any) order\\.?`),
    (m, on) => {
      const n = parseNumber(m[1], on);
      const what = parseNoun(`${m[3]} card`);
      const kws = m[5] ? kwList(m[5]) : [];
      if (n === null || !what || !kws) return null;
      const take = NUMBERS[m[2].replace(/^up to /, "")] ?? 1;
      return [{ k: "dig", n, take, f: what.f, to: "battlefield", tapped: true, attacking: true, rest: "bottom", upTo: true }, ...(kws.length > 0 ? [{ k: "pump" as const, what: { r: "it" as const }, p: 0, t: 0, kws }] : [])];
    },
  ],
  // Pacts: a bill for next turn.
  [
    /At the beginning of your next upkeep, pay ((?:\{[^}]+\})+)\. If you don't, you lose the game\.?/,
    (m, on) => {
      const cost = parseCosts(m[1], on);
      return cost && [{ k: "delayed", when: "upkeep", do: [{ k: "may", cost, do: [], else: [{ k: "loseGame", who: "you" }], why: `pay ${m[1]}` }] }];
    },
  ],
  // Dice with a table of results.
  [
    /[Rr]oll a d(\d+)\.?((?:\s*(?:\d+(?:-\d+)?|\d+\+) \| .+?(?=\s*(?:\d+(?:-\d+)?|\d+\+) \||$))+)/,
    (m, on) => {
      const rows = [...m[2].matchAll(/(\d+)(?:-(\d+)|(\+))? \| (.+?)(?=\s*(?:\d+(?:-\d+)?|\d+\+) \||$)/g)].map((row) => {
        const read = parseEffects(row[4], on);
        return { lo: Number(row[1]), hi: row[3] ? 99 : Number(row[2] ?? row[1]), do: read.effects };
      });
      return [{ k: "roll", sides: Number(m[1]), rows }];
    },
  ],
  // Through the library until the right card turns up.
  [
    /(?:(You|That player|Its controller|Each player|Each opponent|Target player|Target opponent|you|that player|its controller|they|They) )?(?:[Rr]eveals?|[Ee]xiles?) cards from the top of (?:your|their) library until (?:you|they|that player) (?:reveals?|exiles?) (?:a|an) (.+?)\. (?:(?:You|They|That player) (?:may )?(cast (?:that card|it) without paying (?:its|that card's) mana cost)|(?:(?:You|They|That player) )?(?:may )?[Pp]uts? (?:that card|it) (into (?:your|their) hand|onto the battlefield)( tapped)?(?: under (?:your|their) control)?)(?:(?:,? (?:and|then) (?:put )?|\. (?:Then )?(?:[Pp]ut |they put |that player puts )?)(?:the rest|all other cards revealed this way|the exiled cards(?: not cast this way)?|all (?:other )?(?:cards )?(?:exiled|revealed)(?: cards)?(?: this way)?|the other cards)[^.]*? (on the bottom of (?:your|their) library(?: in (?:a random|any) order)?|into (?:your|their) graveyard|into (?:your|their) library))?\.?/,
    (m, on) => {
      const who = !m[1] || /^you$/i.test(m[1]) ? "you" : playerPhrase(m[1].replace(/^they$/i, "that player"), on);
      const under = / with (?:lesser mana value|mana value less than .+)$/i.test(m[2]);
      const what = parseNoun(m[2].replace(/ with (?:lesser mana value|mana value less than .+)$/i, "").replace(/ cards?$/, " card"));
      if (!who || !what) return null;
      const f: Filter = { ...what.f };
      return [{ k: "until", who, f, to: m[3] ? "cast" : /hand/.test(m[4]) ? "hand" : "battlefield", tapped: m[5] ? true : undefined, under: under || undefined, rest: /graveyard/.test(m[6] ?? "") ? "graveyard" : /bottom/.test(m[6] ?? "") ? "bottom" : /library/.test(m[6] ?? "") ? "shuffle" : "exile" }];
    },
  ],
  // Thoughtseize and company.
  [
    /(Target (?:player|opponent)|Each opponent|That player|target (?:player|opponent)|that player|each opponent) reveals (?:their|his or her) hand\. You (?:may )?choose (an?|one|two|up to two) (.*?)cards? from (?:it|among them)\. (?:That player|They) (?:discards?|exiles?) (?:that card|those cards|it)\.?/,
    (m, on) => {
      const who = playerPhrase(m[1], on);
      const what = m[3].trim() ? parseNoun(`${m[3].trim()} card`) : { f: undefined };
      return who && what && [{ k: "strip", who, f: what.f, n: /two/.test(m[2]) ? 2 : 1, to: /exile/.test(m[0]) ? "exile" : "discard" }];
    },
  ],
  [
    /(Target (?:player|opponent)|Each opponent|That player|target (?:player|opponent)|that player) reveals (?:their|his or her) hand\. You (?:may )?(?:choose|exile) (an?|one) (.*?)card from (?:it|among them)(?: and exile (?:that card|it)|\. Exile (?:that card|it))?\.?/,
    (m, on) => {
      const who = playerPhrase(m[1], on);
      const what = m[3].trim() ? parseNoun(`${m[3].trim()} card`) : { f: undefined };
      return who && what && /exile/i.test(m[0]) ? [{ k: "strip", who, f: what.f, n: 1, to: "exile" }] : null;
    },
  ],
  // A land onto the battlefield, anything else into the hand: Risen Reef, Coiling Oracle.
  [
    /(?:[Ll]ook at|[Rr]eveal) the top card of your library\. If it's (?:a|an) (.+?)(?: card)?, (?:you may )?put (?:it|that card) onto the battlefield( tapped)?\. (?:If you don't put (?:the|that) card onto the battlefield, |Otherwise, )(?:you may )?put (?:it|that card) into your hand\.?/,
    (m) => {
      const what = parseNoun(`${m[1]} card`);
      return what && [{ k: "dig", n: 1, take: 1, f: what.f, to: "battlefield", tapped: m[2] ? true : undefined, rest: "hand" }];
    },
  ],
  // Dark Confidant: a card, for its mana value in life.
  [
    /[Rr]eveal the top card of your library and put that card into your hand\. You lose life equal to its mana value\.?/,
    () => [{ k: "dig", n: 1, take: 1, to: "hand", rest: "top" }, { k: "life", who: "you", n: { a: "stat", stat: "cmc", of: { r: "it" } }, lose: true }],
  ],
  // Impulse, Fact-style digging: look at the top N, take one, the rest away.
  [
    new RegExp(`(?:You may )?[Ll]ook at the top (${NUM}) cards of your library\\. (?:You may )?[Pp]ut (${NUM}|any number|up to \\w+) (?:of (?:them|those cards) )?(?:into your hand|(onto the battlefield)) and (?:the rest|the other)(?: of those cards)? (on the bottom of your library|into your graveyard)(?: in (?:any|a random) order)?\\.?`),
    (m, on) => {
      const n = parseNumber(m[1], on);
      const take = parseNumber(m[2].replace(/^up to /, ""), on) ?? 1;
      return n === null ? null : [{ k: "dig", n, take, to: m[3] ? "battlefield" : "hand", rest: /graveyard/.test(m[4]) ? "graveyard" : "bottom", upTo: /^up to/.test(m[2]) ? true : undefined }];
    },
  ],
  // "Look at the top N. You may reveal a creature card from among them and put it into your hand. Put the rest on the bottom..."
  [
    new RegExp(`(?:You may )?(?:[Ll]ook at|[Rr]eveal) the top (${NUM}) cards of your library\\.? (?:You may|Then you may|you may) (?:reveal|put) (${NUM}|up to \\w+|any number of) (.+?)(?: cards?)? from among (?:them|those cards|the revealed cards)(?: and put (?:it|them|that card|the revealed cards?))?,? (into your hand|onto the battlefield)( tapped)?\\. (?:Then )?[Pp]ut the rest (on the bottom(?: of your library)?|into your graveyard)(?: in (?:any|a random) order)?\\.?`),
    (m, on) => {
      const n = parseNumber(m[1], on);
      const take = /any number/.test(m[2]) ? 99 : (parseNumber(m[2].replace(/^up to /, ""), on) ?? 1);
      const what = parseNoun(m[3]);
      if (n === null || !what) return null;
      return [{ k: "dig", n, take, f: what.f, to: /hand/.test(m[4]) ? "hand" : "battlefield", tapped: m[5] ? true : undefined, rest: /graveyard/.test(m[6]) ? "graveyard" : "bottom", upTo: true }];
    },
  ],
  // "Reveal the top N cards. Put all X cards revealed this way into your hand and the rest..."
  [
    new RegExp(`Reveal the top (${NUM}) cards of your library\\. Put all (.+?) cards? revealed this way (into your hand|onto the battlefield)( tapped)? and the rest (on the bottom of your library|into your graveyard)(?: in (?:any|a random) order)?\\.?`),
    (m, on) => {
      const n = parseNumber(m[1], on);
      const what = parseNoun(m[2]);
      return n !== null && what ? [{ k: "dig", n, take: 99, f: what.f, to: /hand/.test(m[3]) ? "hand" : "battlefield", tapped: m[4] ? true : undefined, rest: /graveyard/.test(m[5]) ? "graveyard" : "bottom" }] : null;
    },
  ],
  // Brainstorm and friends.
  [/[Dd]raw three cards, then put two cards from your hand on top of your library in any order\.?/, () => [{ k: "draw", who: "you", n: 3 }, { k: "bounce", what: { r: "choose", f: {}, n: 2, zone: "hand", who: "you" }, to: "top" }]],
  // Ragavan and company: someone else's top card.
  [
    new RegExp(`[Ee]xile the top (?:(${NUM}) )?cards? of (that player's|target opponent's|each opponent's|each player's|defending player's) library\\. (?:Until (?:the )?end of (turn|your next turn), you may (?:cast|play) (?:that card|it|those cards|them|spells from among those cards)|You may (?:cast|play) (?:that card|it|those cards|them) (this turn|until (?:the )?end of your next turn))[^.]*\\.?`),
    (m, on) => {
      const n = parseNumber(m[1] ?? "one", on);
      const from = m[2] === "target opponent's" ? null : playerPhrase(m[2].replace(/'s$/, ""), on);
      return n === null || !from ? null : [{ k: "impulse", n, until: /next/.test(`${m[3]}${m[4]}`) ? "next" : "turn", from }];
    },
  ],
  // "Reveal that many cards from the top. Put any number of Dinosaur creature cards from among them onto the battlefield..."
  [
    new RegExp(`(?:[Rr]eveal|[Ll]ook at) (?:the top (${NUM}) cards of your library|that many cards from the top of your library)(?:,? where X is ([^.]+))?\\. (?:You may )?[Pp]ut (?:(up to \\w+|${NUM}|any number of|all) )?(.+? cards?) from among them (into your hand|onto the battlefield)( tapped)?(?:\\. Put| and) the rest (on the bottom of your library|into your graveyard)(?: in (?:any|a random) order)?\\.?`),
    (m, on) => {
      const x = m[2] ? parseAmount(m[2], on) : undefined;
      if (x === null) return null;
      const n = m[1] ? (x !== undefined && /^x$/i.test(m[1]) ? x : parseNumber(m[1], on)) : ({ a: "that" } as const);
      const take = !m[3] || /any number|all/.test(m[3]) ? 99 : (parseNumber(m[3].replace(/^up to /, ""), on) ?? 1);
      const what = parseNoun(m[4]);
      return n === null || !what ? null : [{ k: "dig", n, take, f: what.f, to: /hand/.test(m[5]) ? "hand" : "battlefield", tapped: m[6] ? true : undefined, rest: /graveyard/.test(m[7]) ? "graveyard" : "bottom", upTo: true }];
    },
  ],
  // "Mill four cards. You may put a land card from among them into your hand."
  [
    new RegExp(`(?:You )?[Mm]ill (${NUM}) cards?(?:\\. (?:You may|Then you may|you may)|, then you may) (?:put|return) (${NUM}|up to \\w+|any number of) (.+?)(?: cards?)? from among (?:them|those cards|the milled cards|the cards milled this way) (into your hand|to your hand|onto the battlefield)( tapped)?\\.?`),
    (m, on) => {
      const n = parseNumber(m[1], on);
      const take = /any number/.test(m[2]) ? 99 : (parseNumber(m[2].replace(/^up to /, ""), on) ?? 1);
      const what = m[3] === "" || m[3] === "card" ? { f: {} } : parseNoun(m[3]);
      return n === null || !what ? null : [{ k: "dig", n, take, f: what.f, to: /hand/.test(m[4]) ? "hand" : "battlefield", tapped: m[5] ? true : undefined, rest: "graveyard", upTo: true }];
    },
  ],
  // Play what's exiled from the top.
  [
    new RegExp(`(?:[Ee]xile|then exile) the top (?:(${NUM}) )?cards? of your library\\. (?:You may play (?:that card|it|those cards|them|cards exiled this way) (this turn|until (?:the )?end of your next turn|until end of turn|until your next end step)|(Until (?:the )?end of (?:turn|your next turn)), you may play (?:that card|it|those cards|them))\\.?`),
    (m, on) => {
      const n = parseNumber(m[1] ?? "one", on);
      return n === null ? null : [{ k: "impulse", n, until: /next/.test(`${m[2]}${m[3]}`) ? "next" : "turn" }];
    },
  ],
  // Blink.
  [
    /[Ee]xile ((?:up to \w+ (?:other )?|another )?target [^.]+?|~|it),? then return (?:that card|it|those cards|them|the exiled cards?) to the battlefield( tapped)? under (?:its owner's|their owners'|your|their owner's) control\.?/,
    (m, on) => {
      const what = parseRef(m[1], on);
      return what && [{ k: "exile", what }, { k: "return", what: { r: "it" }, to: "battlefield", tapped: m[2] ? true : undefined }];
    },
  ],
  [
    /[Ee]xile ((?:up to \w+ (?:other )?|another )?target [^.]+?|~|it)\. (?:Return (?:that card|it|those cards|them|the exiled card) to the battlefield( tapped)? under (?:its owner's|their owners'|your|their owner's) control|If you do, return (?:that card|it) .*?) at the beginning of the next end step\.?/,
    (m, on) => {
      const what = parseRef(m[1], on);
      return what && [{ k: "exile", what }, { k: "delayed", when: "end", do: [{ k: "return", what: { r: "it" }, to: "battlefield", tapped: m[2] ? true : undefined }] }];
    },
  ],
  // Threaten.
  [
    /[Gg]ain control of (target [^.]+?) until end of turn\. Untap (?:that \w+|it)\. (?:It gains haste until end of turn|It gains (.+?) until end of turn)\.?/,
    (m, on) => {
      const what = parseRef(m[1], on);
      return what && [{ k: "control", what, until: "end", untap: true, haste: true }];
    },
  ],
  // Polymorph-style exile with a consolation prize is read a sentence at a time; Chaos Warp isn't.
  [
    /The owner of (target permanent) shuffles it into their library, then reveals the top card of their library\. If it's a permanent card, they put it onto the battlefield\.?/,
    (m, on) => {
      const what = parseRef(m[1], on);
      return what && [{ k: "bounce", what, to: "shuffle" }, { k: "each", who: { ownerOf: what }, do: [{ k: "dig", n: 1, take: 1, f: { types: ["permanent"] }, to: "battlefield", rest: "top" }] }];
    },
  ],
  // Herald's Horn: the top card, if it's the right kind.
  [
    /[Ll]ook at the top card of your library\. If it's (?:a|an) (.+?), you may reveal it and put it into your hand\.?/,
    (m) => {
      const what = parseNoun(m[1]);
      return what && [{ k: "dig", n: 1, take: 1, f: what.f, to: "hand", rest: "top", upTo: true }];
    },
  ],
  [/Each player discards their hand, then draws cards equal to the greatest number of cards a player discarded this way\.?/, () => [{ k: "wheel", who: "each", n: { a: "that" } }]],
  // Everyone wheels.
  [/Each player (?:shuffles their hand and graveyard into their library|discards their hand), then draws (?:seven|that many) cards\.?/, (m) => (/that many/.test(m[0]) ? null : [{ k: "wheel", who: "each", n: 7 }])],
];

const SENTENCES = /(?<=[.!])\s+(?=[A-Z~“"•])/;

/** Sentences that mean nothing without the one before. */
const LEANS = /\b(?:it|its|they|them|their|those|this way|the rest|the other|the exiled|the revealed|the chosen|the cop(?:y|ies)|the tokens?|if you do|if you don't|when you do|otherwise|instead|that (?:card|creature|token|permanent|player|opponent|spell|land|many|much|artifact|enchantment))\b/i;

/** Everything a paragraph does. Sentences that aren't understood come back as "by hand". */
export function parseEffects(text: string, on: Reading): { effects: Effect[]; unread: string[] } {
  const quotes: string[] = [];
  let s = text.trim().replace(/"([^"]*)"(?=(\s+[A-Z])?)/g, (_m, q: string, next?: string) => (quotes.push(q), `"⟦${quotes.length - 1}⟧"${next && /[.!]$/.test(q) ? "." : ""}`));
  // One X for the whole paragraph, wherever it's explained.
  const x = on.x ? null : s.match(/,? where X is ([^."]+)/);
  if (x && !/\b(?:its|that|those|this way)\b/i.test(x[1]) && s.indexOf("where X is") === s.lastIndexOf("where X is")) {
    const n = parseAmount(x[1], on);
    if (n !== null) {
      on.x = n;
      s = s.replace(x[0], "");
    }
  }
  const open = (x: string) => x.replace(/⟦(\d+)⟧/g, (_m, i: string) => quotes[Number(i)]);
  const effects: Effect[] = [];
  const unread: string[] = [];
  const held: Effect[][] = [];
  for (const [pattern, make] of PARAGRAPHS) {
    const m = s.match(pattern);
    if (!m) continue;
    const saved = snapshot(on);
    const made = make(m, on);
    if (!made) {
      restore(on, saved);
      continue;
    }
    held.push(made);
    on.it = { r: "it" };
    s = `${s.slice(0, m.index)}⟪${held.length - 1}⟫. ${s.slice(m.index! + m[0].length)}`.trim();
  }
  // Whether the sentence before was left to the player: whatever leans on it is theirs too.
  let lost = false;
  const byHand = (sentence: string) => {
    unread.push(sentence);
    effects.push({ k: "byHand", text: sentence });
    lost = true;
  };
  for (const raw of s.split(SENTENCES)) {
    const sentence = open(raw).trim();
    if (!sentence || sentence === ".") continue;
    if (lost && LEANS.test(sentence)) {
      byHand(sentence);
      continue;
    }
    lost = false;
    const kept = sentence.match(/^(.*?)⟪(\d+)⟫\.?$/);
    if (kept) {
      const lead = kept[1].trim().replace(/,? then$/, "").replace(/,$/, "");
      if (lead) {
        const before = instruction(lead, on);
        if (before) effects.push(...before);
        else byHand(lead);
      }
      effects.push(...held[Number(kept[2])]);
      continue;
    }
    const last = effects[effects.length - 1];
    const flip = sentence.match(/^(?:If (?:you|that player) (win|lose)s?(?: the (?:flip|clash))?|(?:If it comes up )?(heads|tails)), (.+)$/i);
    if (flip && last?.k === "chance") {
      const then = instruction(flip[3], on);
      if (then) {
        last[/lose|tails/i.test(flip[1] ?? flip[2]) ? "lose" : "win"].push(...then);
        continue;
      }
    }
    const follow = sentence.match(/^(?:If you do|When you do|If (?:they|that player|the player) do(?:es)?), (.+)$/i);
    if (follow && last) {
      const then = instruction(follow[1], on);
      if (then) {
        // The offer may itself be inside a condition: "you may pay {5} if that player has 10 or less life".
        const offer = last.k === "if" && last.then[last.then.length - 1]?.k === "may" ? (last.then[last.then.length - 1] as Extract<Effect, { k: "may" }>) : last;
        if (offer.k === "may") offer.then = [...(offer.then ?? []), ...then];
        else effects.push(...then);
        continue;
      }
    }
    const otherwise = sentence.match(/^(?:If you don't|If (?:they|that player|the player|its controller) doesn?'t?|If (?:the player|they) don't|Otherwise|If no one does), (.+)$/i);
    if (otherwise && (last?.k === "may" || last?.k === "if")) {
      const other = instruction(otherwise[1], on);
      if (other) {
        last.else = [...(last.else ?? []), ...other];
        continue;
      }
    }
    if (last?.k === "counterSpell" && /^If that spell is countered this way, exile it instead of putting it into its owner's graveyard\.?$/i.test(sentence)) {
      last.exile = true;
      continue;
    }
    // "If X, do this instead."
    const instead = sentence.match(/^If (.+?), (?:instead )?(.+?)(?: instead)?\.?$/i);
    if (instead && /\binstead\b/i.test(sentence) && last) {
      const c = parseCond(instead[1], on);
      const both = c && instead[2].match(/^create (?:that token|those tokens) and (.+)$/i);
      const more = both && instruction(`create ${both[1]}`, on);
      const then = more ? [last, ...more] : c && instruction(instead[2], on);
      if (c && then) {
        effects[effects.length - 1] = { k: "if", c, then, else: [last] };
        continue;
      }
    }
    // Delayed: "at the beginning of the next end step, sacrifice it"
    const later = sentence.match(/^(?:At the beginning of (?:the|your) next (end step|upkeep|main phase|turn's upkeep)|At end of combat), (.+)$/i);
    const tail = later ? null : sentence.match(/^(.+?) at (?:the beginning of (?:the|your) next (end step|upkeep|turn's upkeep)|(end of combat))\.?$/i);
    if (later || tail) {
      const body = instruction((later ? later[2] : tail![1]).replace(/^(sacrifice|exile) (?:it|them|that token|those tokens)$/i, "$1 it").replace(/^return it to the battlefield( tapped)? under its owner's control$/i, "return it to the battlefield$1"), on);
      if (body) {
        const step = later ? later[1] : tail![2];
        const when = !step ? "combatEnd" : /upkeep/.test(step) ? "upkeep" : /main/.test(step) ? "main" : "end";
        effects.push({ k: "delayed", when, do: body });
        continue;
      }
    }
    const saved = snapshot(on);
    const read = instruction(sentence, on);
    if (read) {
      // Only cast now, not whenever they like this turn.
      const first = read[0]?.k === "may" ? read[0].do[0] : read[0];
      if (first?.k === "castFree" && last?.k === "impulse") last.until = "no";
      // "That card" and "it" from here on are what was just found, not what set this off.
      if (on.it?.r !== "target" && read.some((e) => ["dig", "until", "impulse", "strip", "putFromHand", "returnChoose"].includes(e.k))) on.it = { r: "it" };
      effects.push(...read);
    } else {
      restore(on, saved);
      byHand(sentence);
    }
  }
  if (on.x === undefined) return { effects, unread };
  on.targets.splice(0, on.targets.length, ...fill(on.targets, on.x));
  return { effects: fill(effects, on.x), unread };
}

/** "Choose one —" and its bullets. */
export function parseModes(head: string, bullets: string[], make: () => Reading): { effect: Effect; unread: string[] } | null {
  const h = head.toLowerCase();
  let min = 1;
  let max = 1;
  if (/one or more/.test(h)) max = bullets.length;
  else if (/one or both/.test(h)) max = 2;
  else if (/any number/.test(h)) {
    min = 0;
    max = bullets.length;
  } else if (/up to (\w+)/.test(h)) {
    min = 0;
    max = NUMBERS[h.match(/up to (\w+)/)![1]] ?? 1;
  } else if (/choose (\w+)/.test(h)) min = max = NUMBERS[h.match(/choose (\w+)/)![1]] ?? 1;
  const unread: string[] = [];
  const modes: Mode[] = bullets.map((b) => {
    const text = b.replace(/^•\s*/, "").replace(/^[A-Z][\w' ]+ — /, "").trim();
    const on = make();
    const read = parseEffects(text, on);
    unread.push(...read.unread);
    return { text, effects: read.effects, targets: on.targets };
  });
  return modes.length > 0 ? { effect: { k: "modes", min, max: Math.min(max, modes.length), modes }, unread } : null;
}
