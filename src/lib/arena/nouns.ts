// Reads the noun phrases and numbers in rules text: "nontoken Elves you
// control", "up to two target creatures", "the number of cards in your hand".
import type { Amount, Color, Compare, Filter, Ref, TargetSpec, Who, Zone } from "./types";

export const NUMBERS: Record<string, number> = {
  a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, twenty: 20, thirty: 30, another: 1,
};
export const NUM = "(?:an?|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|twenty|thirty|\\d+|x|that many|that much|twice that many|twice that much|twice x|another)";

export const COLOR_WORDS: Record<string, Color> = { white: "W", blue: "U", black: "B", red: "R", green: "G" };

const TYPE_WORDS: Record<string, string> = {
  creature: "creature", creatures: "creature", artifact: "artifact", artifacts: "artifact", enchantment: "enchantment", enchantments: "enchantment",
  land: "land", lands: "land", planeswalker: "planeswalker", planeswalkers: "planeswalker", instant: "instant", instants: "instant",
  sorcery: "sorcery", sorceries: "sorcery", battle: "battle", battles: "battle", permanent: "permanent", permanents: "permanent",
  legendary: "legendary", basic: "basic", snow: "snow", historic: "historic", kindred: "kindred",
};
const OUTLAWS = ["Assassin", "Mercenary", "Pirate", "Rogue", "Warlock"];

const IRREGULAR: Record<string, string> = {
  Elves: "Elf", Dwarves: "Dwarf", Wolves: "Wolf", Werewolves: "Werewolf", Mice: "Mouse", Oxen: "Ox", Zombies: "Zombie", Faeries: "Faerie",
  Heroes: "Hero", Cyclopes: "Cyclops", Plains: "Plains", Thopters: "Thopter", Eldrazi: "Eldrazi", Children: "Child", Pegasi: "Pegasus", Fungi: "Fungus", Genies: "Genie", Allies: "Ally", Kor: "Kor",
};
/** A creature type as it's printed on the type line: "Elves" → "Elf". */
export function singular(word: string): string {
  if (IRREGULAR[word]) return IRREGULAR[word];
  if (/(us|ss|ops|is|folk|Praetor|Eldrazi|Ninja|Samurai|Merfolk)$/.test(word)) return word;
  if (/ies$/.test(word)) return `${word.slice(0, -3)}y`;
  if (/(x|ch|sh)es$/.test(word)) return word.slice(0, -2);
  return word.replace(/s$/, "");
}

/** Splits "a, b, or c" and "a and b" into parts. */
const listParts = (s: string) =>
  s
    .split(/\s*,\s*(?:and\/or|and|or)\s+|\s*,\s*|\s+(?:and\/or|and|or)\s+/)
    .map((p) => p.trim())
    .filter(Boolean);

export interface Noun {
  f: Filter;
  /** Named as cards somewhere other than the battlefield. */
  zone?: Zone;
  zoneWho?: Who;
  /** Whose zone: a target player's graveyard. */
  spell?: boolean;
  card?: boolean;
}

const compare = (n: string, how: string | undefined): Compare => ({ op: how === "or less" || how === "or fewer" ? "<=" : how === "or greater" || how === "or more" ? ">=" : "=", n: /^x$/i.test(n) ? { a: "x" } : Number(n) });

type Suffix = [RegExp, (f: Filter, m: RegExpMatchArray, noun: Noun) => void];
const SUFFIXES: Suffix[] = [
  [/ other than ~$/, (f) => (f.other = true)],
  // Where it's coming from says nothing about the number before it.
  [/ from (your|a|an opponent's|that player's) graveyard$/, (_f, m, n) => ((n.zone = "graveyard"), (n.zoneWho = m[1] === "your" ? "you" : m[1] === "a" ? "each" : m[1] === "that player's" ? "that" : "opps"))],
  [/ you own(?: but don't control| that your opponents control)$/, (f) => ((f.owned = "you"), (f.who = "opps"))],
  [/ you control but don't own$/, (f) => ((f.owned = "other"), (f.who = "you"))],
  [/ (?:you|they) don't own$/, (f) => (f.owned = "other")],
  // Decks here hold one of each card, so these are always so.
  [/ (?:not named ~|(?:that each have|with) different names|other than a card named ~)$/, () => {}],
  [/ with (mana value|power|toughness) (less than|greater than|less than or equal to) ~'s(?: (?:power|toughness|mana value))?$/i, (f, m) => {
    const stat = /mana/i.test(m[1]) ? ("cmc" as const) : (m[1].toLowerCase() as "power");
    const n: Amount = { a: "stat", stat, of: { r: "self" } };
    f[stat] = { op: /less/i.test(m[2]) ? "<=" : ">=", n: /equal/i.test(m[2]) ? n : { a: "math", op: "+", l: n, r: /less/i.test(m[2]) ? -1 : 1 } };
  }],
  [/ with (lesser|equal or lesser|greater) (mana value|power)$/i, (f, m) => {
    const stat = /mana/i.test(m[2]) ? ("cmc" as const) : ("power" as const);
    const n: Amount = { a: "stat", stat, of: { r: "that" } };
    f[stat] = { op: /lesser/i.test(m[1]) ? "<=" : ">=", n: /equal/i.test(m[1]) ? n : { a: "math", op: "+", l: n, r: /lesser/i.test(m[1]) ? -1 : 1 } };
  }],
  [/ with toughness greater than (?:its|their) power$/, (f) => (f.bulky = true)],
  [/ (?:each )?with power greater than (?:its|their) base power$/, (f) => (f.boosted = true)],
  [/ with base power (\d+)(?: (or less|or greater))?$/i, (f, m) => (f.basePower = compare(m[1], m[2]))],
  [/ with \{X\} in (?:its|their) mana costs?$/, (f) => (f.hasX = true)],
  [/ (?:that's |that is |that are )?enchanted by an Aura you control$/, (f) => (f.fitted = "enchanted")],
  [/ (?:that's|that is|that are) (equipped|enchanted|modified|(?:enchanted or equipped|equipped or enchanted))$/, (f, m) => (f.fitted = / or /.test(m[1]) ? "either" : (m[1] as "equipped"))],
  [/ that (?:was|were) put (?:there|into (?:that|your|a) graveyard) from (?:their|your|a|anywhere other than the) (?:library|libraries) this turn$/, (f) => (f.thisTurn = "milled")],
  [/ (?:that's|that are|that is) (?:a |an )?token or (?:a |an )?([A-Z]\w+)$/, (f, m) => (f.any = [{ token: true }, { subs: [singular(m[1])] }])],
  [/ (?:that's|that are|that is) (?:a |an )?([A-Z]\w+)(?:(?: and\/or | or | and )(?:a |an )?([A-Z]\w+))?$/, (f, m) => (f.subs = [m[1], m[2]].filter(Boolean).map(singular))],
  [/ with (mana value|power|toughness) (less than or equal to|equal to or less than|equal to|greater than or equal to|less than|greater than) (.+)$/i, (f, m) => {
    const n = parseAmount(m[3], { targets: [], it: { r: "it" }, that: null, self: { types: [], subs: [] } });
    if (n === null) throw UNREADABLE;
    const strict = /^less than$/i.test(m[2]) ? -1 : /^greater than$/i.test(m[2]) ? 1 : 0;
    f[/mana/i.test(m[1]) ? "cmc" : (m[1].toLowerCase() as "power")] = { op: /less/i.test(m[2]) ? "<=" : /greater/i.test(m[2]) ? ">=" : "=", n: strict ? { a: "math", op: "+", l: n, r: strict } : n };
  }],
  [/ (?:that )?you control$/, (f) => (f.who = "you")],
  [/ you both own and control$/, (f) => (f.who = "you")],
  [/ you own$/, (f) => (f.who = "you")],
  [/ (?:your opponents|an opponent|each opponent|opponents|one of your opponents) controls?$/, (f) => (f.who = "opps")],
  [/ you don't control$/, (f) => (f.who = "opps")],
  [/ (?:that player|they|that opponent) controls?$/, (f) => (f.who = "that")],
  [/ (?:defending player) controls$/, (f) => (f.who = "defending")],
  [/ (?:from|in) your graveyard$/, (_f, _m, n) => ((n.zone = "graveyard"), (n.zoneWho = "you"))],
  [/ (?:from|in) (?:a|any|all|each player's) graveyards?$/, (_f, _m, n) => ((n.zone = "graveyard"), (n.zoneWho = "each"))],
  [/ (?:from|in) (?:an opponent's graveyard|your opponents' graveyards)$/, (_f, _m, n) => ((n.zone = "graveyard"), (n.zoneWho = "opps"))],
  [/ (?:from|in) (?:that player's|their|his or her) graveyard$/, (_f, _m, n) => ((n.zone = "graveyard"), (n.zoneWho = "that"))],
  [/ (?:from|in) your hand$/, (_f, _m, n) => ((n.zone = "hand"), (n.zoneWho = "you"))],
  [/ (?:from|in) your library$/, (_f, _m, n) => ((n.zone = "library"), (n.zoneWho = "you"))],
  [/ on the battlefield$/, () => {}],
  [/ with mana value (\d+|x)(?: (or less|or greater|or fewer|or more))?$/i, (f, m) => (f.cmc = compare(m[1], m[2]))],
  [/ with converted mana cost (\d+|x)(?: (or less|or greater))?$/i, (f, m) => (f.cmc = compare(m[1], m[2]))],
  [/ with power (\d+|x)(?: (or less|or greater))?$/i, (f, m) => (f.power = compare(m[1], m[2]))],
  [/ with toughness (\d+|x)(?: (or less|or greater))?$/i, (f, m) => (f.toughness = compare(m[1], m[2]))],
  [/ with (flying|reach|flash|haste|trample|deathtouch|lifelink|vigilance|menace|first strike) or (flying|reach|flash|haste|trample|deathtouch|lifelink|vigilance|menace|double strike)$/, (f, m) => (f.kws = [m[1], m[2]])],
  [/ with (flying|reach|flash|decayed|defender|trample|deathtouch|lifelink|haste|vigilance|menace|first strike|double strike|hexproof|indestructible|infect|toxic|prowess)$/, (f, m) => (f.kw = m[1])],
  [/ without (flying|reach|defender|trample|deathtouch|lifelink|haste)$/, (f, m) => (f.noKw = m[1])],
  [/ with (?:a|one or more) ([+-]1\/[+-]1|\w+) counters? on (?:it|them)$/, (f, m) => (f.counter = m[1])],
  [/ with ([+-]1\/[+-]1) counters on (?:it|them)$/, (f, m) => (f.counter = m[1])],
  [/ with (?:a counter|counters|one or more counters) on (?:it|them)$/, (f) => (f.counter = "any")],
  [/ (?:that's|that are|that is) (?:attacking you|attacking)$/, (f) => (f.attacking = true)],
  [/ (?:that's|that are|that is) (tapped|untapped)$/, (f, m) => (f.tapped = m[1] === "tapped")],
  [/ (?:that's|that are) (?:one or more|a) (?:color|colors)$/, (f) => (f.colors = ["W", "U", "B", "R", "G"])],
  [/ (?:that isn't|that aren't) of the chosen type$/, (f) => (f.chosen = "notType")],
  [/ of the chosen type(?: you control)?$/, (f, m) => ((f.chosen = "type"), void (/you control/.test(m[0]) && (f.who = "you")))],
  [/ of that type$/, (f) => (f.chosen = "type")],
  [/ that shares? a creature type with (?:it|them|~)$/, (f) => (f.shares = true)],
  [/ that shares? a land type$/, () => {}],
  [/ with a basic land type$/, (f) => (f.subs = ["Plains", "Island", "Swamp", "Mountain", "Forest"])],
  [/ with mana cost \{(\d)\} or \{(\d)\}$/, (f, m) => (f.cmc = { op: "<=", n: Number(m[2]) })],
  [/ of the chosen color$/, (f) => (f.chosen = "color")],
  [/ that (?:entered|entered the battlefield) this turn$/, (f) => (f.thisTurn = "entered")],
  [/ (?:that (?:was|were) )?dealt damage by ~ this turn$/, (f) => (f.hurtBy = true)],
  [/ of (?:your|their) choice$/, () => {}],
  [/ that's (?:a|an) ([A-Z]\w+)(?: or (?:a |an )?([A-Z]\w+))?$/, (f, m) => (f.subs = [m[1], m[2]].filter(Boolean).map(singular))],
  [/ that (?:attacked|attacked you) this turn$/, (f) => (f.thisTurn = "attacked")],
  [/ that (?:was|were) dealt damage this turn$/, (f) => (f.thisTurn = "damaged")],
  [/ named ([A-Z][^,]*)$/, (f, m) => (f.named = m[1])],
  [/ (?:that isn't|that aren't) (?:a |an )?(\w+)$/, (f, m) => (f.not = [...(f.not ?? []), TYPE_WORDS[m[1].toLowerCase()] ?? singular(m[1])])],
];

/** Thrown (and caught in parseNoun) when a phrase ends in something that can't be read. */
const UNREADABLE = new Error("unreadable");

/** One part of a phrase ("nontoken Elf creature"); null when a word isn't understood. */
function readPart(part: string): { f: Filter; card?: boolean; spell?: boolean; generic?: boolean } | null {
  const f: Filter = {};
  let card = false;
  let spell = false;
  let said = false;
  for (const raw of part.split(/\s+/)) {
    const word = raw.replace(/^[“"]|[”"]$/g, "");
    const lower = word.toLowerCase();
    const add = (list: "types" | "not" | "subs", v: string) => ((f[list] = [...(f[list] ?? []), v]), (said = true));
    if (["the", "a", "an", "each", "all", "those", "any", "of", "your"].includes(lower)) continue;
    if (lower === "card" || lower === "cards") card = true;
    else if (lower === "spell" || lower === "spells") spell = true;
    else if (lower === "source" || lower === "sources") said = true;
    else if (lower === "token" || lower === "tokens") {
      f.token = true;
      said = true;
    } else if (lower === "other" || lower === "another") f.other = true;
    else if (lower === "tapped" || lower === "untapped") f.tapped = lower === "tapped";
    else if (lower === "attacking") f.attacking = true;
    else if (lower === "blocking") f.blocking = true;
    else if (lower === "commander" || lower === "commanders") {
      f.commander = true;
      said = true;
    } else if (lower === "colorless") {
      f.colorless = true;
      said = true;
    } else if (lower === "multicolored") {
      f.multicolored = true;
      said = true;
    } else if (lower === "nonbasic") add("not", "basic");
    else if (lower === "outlaw" || lower === "outlaws") {
      f.subs = [...(f.subs ?? []), ...OUTLAWS];
      said = true;
    } else if (lower === "equipped" || lower === "enchanted" || lower === "modified") f.fitted = lower;
    else if (lower === "monocolored" || lower === "target" || lower === "player" || lower === "players" || lower === "opponent") return null;
    else if (COLOR_WORDS[lower]) {
      f.colors = [...(f.colors ?? []), COLOR_WORDS[lower]];
      said = true;
    } else if (TYPE_WORDS[lower]) add("types", TYPE_WORDS[lower]);
    else if (/^non-?/.test(lower) && lower.length > 4) {
      const bare = word.replace(/^non-?/i, "");
      const b = bare.toLowerCase();
      if (COLOR_WORDS[b]) add("not", COLOR_WORDS[b]);
      else if (TYPE_WORDS[b]) add("not", TYPE_WORDS[b]);
      else if (b === "token") add("not", "token");
      else if (/^[A-Z]/.test(bare)) add("not", singular(bare));
      else return null;
    } else if (/^[A-Z][A-Za-z'’-]+$/.test(word)) add("subs", singular(word));
    else return null;
  }
  return { f, card, spell, generic: !said };
}

/** A noun phrase as a filter, or null if any of it isn't understood. */
export function parseNoun(text: string): Noun | null {
  // "Enchanted creature" is the one this is on, not a kind of creature.
  if (/^(?:equipped|enchanted) (?:creature|permanent|land|artifact)(?! you control\b| your opp)\b/i.test(text.trim())) return null;
  let s = ` ${text.trim().replace(/\s+/g, " ")}`;
  const noun: Noun = { f: {} };
  for (let again = true; again; ) {
    again = false;
    for (const [pattern, apply] of SUFFIXES) {
      const m = s.match(pattern);
      if (!m) continue;
      try {
        apply(noun.f, m, noun);
      } catch (e) {
        if (e === UNREADABLE) return null;
        throw e;
      }
      s = s.slice(0, m.index);
      again = true;
      break;
    }
  }
  s = s.trim();
  if (!s) return null;
  // "creature spell with flying" and the like have been peeled; what's left is adjectives and heads.
  const parts = listParts(s).map(readPart);
  if (parts.some((p) => p === null)) return null;
  const read = parts as NonNullable<ReturnType<typeof readPart>>[];
  noun.card = read.some((p) => p.card);
  noun.spell = read.some((p) => p.spell);
  if (read.length === 1) {
    Object.assign(noun.f, { ...read[0].f, ...noun.f });
    return noun;
  }
  // Words that qualify the whole list: "other", "tapped", "attacking".
  for (const p of read) {
    for (const key of ["other", "tapped", "attacking", "token"] as const) {
      if (p.f[key] !== undefined && p === read[0]) {
        (noun.f as Record<string, unknown>)[key] = p.f[key];
        delete p.f[key];
      }
    }
  }
  // "nonartifact, nonblack creature" is one thing, not a list of alternatives.
  const onlyNots = read.slice(0, -1).every((p) => p.f.not && !p.f.types && !p.f.subs && !p.f.colors);
  if (onlyNots) {
    const last = read[read.length - 1].f;
    Object.assign(noun.f, last, { not: [...read.slice(0, -1).flatMap((p) => p.f.not ?? []), ...(last.not ?? [])] });
    return noun;
  }
  const alternatives = read.map((p) => p.f).filter((f) => Object.keys(f).length > 0);
  // "white or blue creature": the head at the end belongs to every color before it.
  const last = alternatives[alternatives.length - 1];
  if (last?.types && alternatives.slice(0, -1).every((f) => (f.colors || f.subs) && !f.types)) for (const f of alternatives.slice(0, -1)) f.types = last.types;
  noun.f.any = alternatives;
  return noun;
}

// --- Numbers ------------------------------------------------------------------------------

export const times = (n: Amount, by: number): Amount => (typeof n === "number" ? n * by : by === 1 ? n : { a: "math", op: "*", l: n, r: by });

/** What pronouns stand for while a line is being read. */
export interface Reading {
  targets: TargetSpec[];
  it: Ref | null;
  that: Who | null;
  /** "X" explained at the end of the sentence: "where X is the number of...". */
  x?: Amount;
  /** This card's own types, to tell what "this" is. */
  self: { types: string[]; subs: string[] };
}

export function parseNumber(text: string, on?: Reading): Amount | null {
  const s = text.trim().toLowerCase();
  if (/^\d+$/.test(s)) return Number(s);
  if (NUMBERS[s] !== undefined) return NUMBERS[s];
  if (s === "x") return on?.x ?? { a: "x" };
  if (s === "twice x") return times(on?.x ?? { a: "x" }, 2);
  if (s === "that many" || s === "that much") return { a: "that" };
  if (s === "twice that many" || s === "twice that much") return times({ a: "that" }, 2);
  return null;
}

/** The thing a possessive points at: "its", "that creature's", "~'s". */
export function parseRefWord(text: string, on: Reading): Ref | null {
  const s = text.trim().replace(/['’]s?$/, "").toLowerCase();
  if (s === "~" || s === "this creature" || s === "this") return { r: "self" };
  if (/^the sacrificed (?:creature|permanent|artifact|token|land|enchantment)$/.test(s)) return (on.it = { r: "paid" });
  // "That Wizard", "that Equipment": whatever kind of thing it was.
  if (/^(?:that|the) [A-Z][a-z]+$/.test(text.trim())) return on.it ?? { r: "it" };
  if (/^(it|its|he|she|him|her|his|the copy|that creature|that card|that permanent|that token|the token|that land|that artifact|that spell|the exiled card|the creature|the discarded card|the revealed card|them|those creatures|those cards|those tokens|those permanents|the tokens|that enchantment|that planeswalker|each of them|each of those creatures|both|that commander|the chosen cards?|the chosen creatures?|that enchanted creature)$/.test(s)) return on.it ?? { r: "it" };
  if (/^(equipped creature|enchanted creature|enchanted permanent|enchanted land|enchanted artifact)$/.test(s)) return { r: "host" };
  return null;
}

/** "the number of creatures you control", "its power", "your life total", "three". */
export function parseAmount(text: string, on: Reading): Amount | null {
  const s = text.trim().replace(/\.$/, "");
  const plain = parseNumber(s, on);
  if (plain !== null) return plain;
  let m: RegExpMatchArray | null;
  if (/^the number of times this ability has resolved this turn$/i.test(s)) return { a: "resolved" };
  if (/^your speed$/i.test(s)) return { a: "mark", kind: "speed", who: "you" };
  if ((m = s.match(/^the difference between (its|~'s|that creature's) power and toughness$/i))) {
    const of = m[1] === "~'s" ? ({ r: "self" } as const) : (on.it ?? ({ r: "self" } as const));
    return { a: "gap", of };
  }
  if (/^the amount of life you(?:'ve)? lost this turn$/i.test(s)) return { a: "turn", what: "lost", who: "you" };
  if (/^the total amount of life (?:your opponents|opponents have|your opponents have) lost this turn$/i.test(s)) return { a: "turn", what: "lost", who: "opps" };
  if ((m = s.match(/^the (power|toughness|mana value) of (.+)$/i))) {
    const of = parseRefWord(m[2], on);
    return of && { a: "stat", stat: /mana/i.test(m[1]) ? "cmc" : (m[1].toLowerCase() as "power"), of };
  }
  if ((m = s.match(/^half (.+?)(?:,? rounded (up|down))?$/i))) {
    const l = parseAmount(m[1], on);
    return l === null ? null : { a: "math", op: m[2]?.toLowerCase() === "down" ? "half" : "halfup", l, r: 2 };
  }
  if (/^the amount of mana spent to cast (?:~|it|that spell)$/i.test(s)) return { a: "spent" };
  if (/^(?:the amount of )?damage (?:those creatures |it |that creature |~ )?dealt to that player$/i.test(s)) return { a: "that" };
  if ((m = s.match(/^the number of (.*?)spells you(?:'ve)? cast this turn$/i))) {
    const n = m[1].trim() ? parseNoun(`${m[1].trim()} spell`) : { f: {} };
    return n && { a: "cast", f: n.f };
  }
  if ((m = s.match(/^(.+?),? plus (?:one|1)$/i))) {
    const l = parseAmount(m[1], on);
    return l && { a: "math", op: "+", l, r: 1 };
  }
  if ((m = s.match(/^(?:one|1) plus (.+)$/i))) {
    const l = parseAmount(m[1], on);
    return l && { a: "math", op: "+", l, r: 1 };
  }
  if ((m = s.match(/^twice (.+)$/i))) {
    const l = parseAmount(m[1], on);
    return l && times(l, 2);
  }
  if ((m = s.match(/^half (.+?),? rounded (up|down)$/i))) {
    const l = parseAmount(m[1], on);
    return l && { a: "math", op: m[2] === "up" ? "halfup" : "half", l, r: 2 };
  }
  if ((m = s.match(/^(?:the )?number of (.+)$/i))) return parseCount(m[1], on);
  if ((m = s.match(/^the (?:greatest|highest) (power|toughness|mana value) among (.+)$/i))) {
    const n = parseNoun(m[2]);
    return n && { a: "greatest", stat: m[1] === "mana value" ? "cmc" : (m[1] as "power"), f: n.f };
  }
  if ((m = s.match(/^the total (power|toughness|mana value) of (.+)$/i))) {
    const n = parseNoun(m[2]);
    return n && { a: "total", stat: m[1] === "mana value" ? "cmc" : (m[1] as "power"), f: n.f };
  }
  if ((m = s.match(/^(.+?) (power|toughness|mana value|converted mana cost)$/i))) {
    const of = parseRefWord(m[1], on);
    return of && { a: "stat", stat: /mana/.test(m[2]) ? "cmc" : (m[2] as "power"), of };
  }
  if (/^your life total$/i.test(s)) return { a: "life", who: "you" };
  if (/^the (?:die roll|result|roll)$/i.test(s)) return { a: "that" };
  if ((m = s.match(/^(.+?) (?:minus|less) (\w+)$/i)) && NUMBERS[m[2].toLowerCase()] !== undefined) {
    const l = parseAmount(m[1], on);
    return l && { a: "math", op: "+", l, r: -NUMBERS[m[2].toLowerCase()] };
  }
  if (/^(?:their|that player's) life total$/i.test(s)) return { a: "life", who: on.that ?? "that" };
  if ((m = s.match(/^your devotion to (\w+)$/i)) && COLOR_WORDS[m[1]]) return { a: "devotion", colors: [COLOR_WORDS[m[1]]] };
  if (/^your devotion to that color$/i.test(s)) return { a: "bestDevotion" };
  if (/^the (?:amount of )?life (?:you )?gained this turn$|^the amount of life you gained this turn$/i.test(s)) return { a: "turn", what: "gained", who: "you" };
  if (/^(?:the )?(?:amount of )?(?:damage dealt(?: this way)?|life lost(?: this way)?|life gained|excess damage)/i.test(s)) return { a: "that" };
  if (/^the damage dealt|^that damage$/i.test(s)) return { a: "that" };
  return null;
}

/** What "for each ..." and "the number of ..." count. */
export function parseCount(text: string, on: Reading): Amount | null {
  const s = text.trim().replace(/\.$/, "").replace(/^differently named /i, "");
  let m: RegExpMatchArray | null;
  if (/^card types? among (?:the )?(?:cards?|spells?|permanents?) (?:discarded|milled|exiled|sacrificed|revealed) this way$/i.test(s)) return { a: "kinds", of: { r: "it" } };
  if ((m = s.match(/^card types? among (.+)$/i))) {
    const n = parseNoun(m[1]);
    return n && { a: "kinds", of: n.zone && n.zone !== "battlefield" ? { r: "all", f: n.f, zone: n.zone, who: n.zoneWho } : { r: "all", f: n.f } };
  }
  if ((m = s.match(/^of (.+?)(?:'s|s') colors$/i))) {
    const of = parseRefWord(m[1], on);
    return of && { a: "colors", f: {}, of };
  }
  if (/^poison counters? your opponents have$/i.test(s)) return { a: "mark", kind: "poison", who: "opps" };
  if ((m = s.match(/^(Aura|Equipment)s? attached to (?:it|~)$/))) return { a: "worn", sub: m[1] };
  if ((m = s.match(/^cards? (?:(your opponents) own )?in exile$/i))) return { a: "count", f: {}, zone: "exile", who: m[1] ? "opps" : "each" };
  if (/^(?:times? you descended|permanent cards? put into your graveyard) this turn$/i.test(s)) return { a: "turn", what: "descended", who: "you" };
  if (/^cards? (?:you've|you) discarded this turn$/i.test(s)) return { a: "turn", what: "discarded", who: "you" };
  if (/^cards? your opponents have discarded this turn$/i.test(s)) return { a: "turn", what: "discarded", who: "opps" };
  if (/^permanents? that left the battlefield under your control this turn$/i.test(s)) return { a: "turn", what: "left", who: "you" };
  if (/^1 life your opponents have lost this turn$/i.test(s)) return { a: "turn", what: "lost", who: "opps" };
  if (/^1 life you(?:'ve)? lost this turn$/i.test(s)) return { a: "turn", what: "lost", who: "you" };
  if ((m = s.match(/^unspent (?:(\w+) )?mana(?: you have)?$/i))) return { a: "floating", m: m[1] ? COLOR_WORDS[m[1].toLowerCase()] : undefined };
  if (/^cards? in your hand$/i.test(s)) return { a: "cards", zone: "hand", who: "you" };
  if (/^cards? in (?:that player's|their) hand$/i.test(s)) return { a: "cards", zone: "hand", who: on.that ?? "that" };
  if (/^cards? in your graveyard$/i.test(s)) return { a: "cards", zone: "graveyard", who: "you" };
  if (/^cards? in (?:that player's|their) graveyard$/i.test(s)) return { a: "cards", zone: "graveyard", who: on.that ?? "that" };
  if (/^cards? in all graveyards$/i.test(s)) return { a: "cards", zone: "graveyard", who: "each" };
  if (/^times? it was kicked$/i.test(s)) return { a: "kicked" };
  if (/^dungeons you've completed$/i.test(s)) return { a: "dungeons" };
  if ((m = s.match(/^(energy|experience|rad) counters? (you have|target player has|that player has)$/i))) return { a: "mark", kind: m[1].toLowerCase(), who: /you/i.test(m[2]) ? "you" : (on.that ?? "that") };
  if (/^\{E\} (?:you have|paid this way)$/i.test(s)) return /paid/.test(s) ? { a: "that" } : { a: "mark", kind: "energy", who: "you" };
  if (/^colors in your commanders?'?s? color identity$|^colors in your commanders' color identity$/i.test(s)) return { a: "identity" };
  if ((m = s.match(/^cards? in (target (?:player|opponent))'s hand$/i))) {
    on.targets.push(parseTarget(m[1])!);
    on.that = { target: on.targets.length - 1 };
    return { a: "cards", zone: "hand", who: on.that };
  }
  if (/^opponents? (?:you have|in the game)$|^opponents?$|^(?:of your )?opponents$/i.test(s)) return { a: "opponents" };
  if ((m = s.match(/^(?:([+-]1\/[+-]1|\w+) )?counters? on (.+)$/i))) {
    const of = parseRefWord(m[2], on);
    if (of) return { a: "counters", of, kind: m[1]?.toLowerCase() ?? "any" };
    const n = parseNoun(m[2]);
    return n && !n.zone && !n.card ? { a: "among", kind: m[1]?.toLowerCase() ?? "any", f: n.f } : null;
  }
  if ((m = s.match(/^(?:([+-]1\/[+-]1|\w+) )?counters? among (.+)$/i))) {
    const n = parseNoun(m[2]);
    return n && !n.zone && !n.card ? { a: "among", kind: m[1]?.toLowerCase() ?? "any", f: n.f } : null;
  }
  if (/^spells? (?:you've|you have) cast this turn$|^other spells? you've cast this turn$/i.test(s)) return { a: "turn", what: "spells", who: "you" };
  if (/^spells? cast (?:before it )?this turn$/i.test(s)) return { a: "turn", what: "spells", who: "each" };
  if (/^(?:nontoken )?creatures? that died this turn$|^creatures? that died under your control this turn$/i.test(s)) return { a: "turn", what: "died", who: /under your/.test(s) ? "you" : "each" };
  if (/^cards? (?:you've|you have) drawn this turn$/i.test(s)) return { a: "turn", what: "drawn", who: "you" };
  if (/^colors? among (.+)$/i.test(s)) {
    const n = parseNoun(s.replace(/^colors? among /i, ""));
    return n && { a: "colors", f: n.f };
  }
  if (/^(?:time|times|1 life (?:you )?(?:gained|lost)|\{\w\} spent)/i.test(s)) return null;
  if (/^(?:non)?(?:land|creature|artifact) cards? (?:milled|discarded|exiled) this way$/i.test(s)) {
    const n = parseNoun(s.replace(/ (?:milled|discarded|exiled) this way$/i, "").replace(/ cards$/i, " card"));
    // A trigger that only sees that kind of card already counts them; a step before counts everything.
    return n && { a: "that" };
  }
  if (/^(?:card|cards) discarded this way$|^(?:creature|permanent|creatures|permanents|cards?) (?:destroyed|exiled|sacrificed|put into a graveyard|returned|milled|tapped) this way$/i.test(s)) return { a: "that" };
  const n = parseNoun(s);
  if (!n) return null;
  if (n.zone && n.zone !== "battlefield") return { a: "count", f: n.f, zone: n.zone, who: n.zoneWho };
  if (n.card || n.spell) return null;
  return { a: "count", f: n.f };
}

// --- Targets -----------------------------------------------------------------------------

const targetCount = (words: string): { min: number; max: Amount } => {
  const s = words.trim().toLowerCase();
  let m: RegExpMatchArray | null;
  if (s === "" || s === "another" || s === "one") return { min: 1, max: 1 };
  if (s === "any number of") return { min: 0, max: 99 };
  if ((m = s.match(/^up to (x|\w+)(?: other)?$/))) return { min: 0, max: m[1] === "x" ? { a: "x" } : (NUMBERS[m[1]] ?? 1) };
  if (s === "one or two") return { min: 1, max: 2 };
  if (s === "one, two, or three") return { min: 1, max: 3 };
  if (s === "x") return { min: 0, max: { a: "x" } };
  const n = NUMBERS[s.replace(/ other$/, "")] ?? 1;
  return { min: n, max: n };
};

/** "up to two target creatures you control" as something to choose; null when it isn't a target we know. */
export function parseTarget(text: string): TargetSpec | null {
  const s = text.trim().replace(/\.$/, "").replace(/^a second target /i, "target ");
  if (/^(?:one |two |three |one or two |one, two, or three |up to two |up to three |any number of )(?:other )?targets$/i.test(s)) return { ...parseTarget("any target")!, ...targetCount(s.replace(/ (?:other )?targets$/i, "")), text: s };
  if (/^any (?:other )?target$/i.test(s)) return { f: { any: [{ types: ["creature"] }, { types: ["planeswalker"] }], ...(/other/.test(s) ? { other: true } : {}) }, zone: "battlefield", player: "any", min: 1, max: 1, text: s };
  const m = s.match(/^((?:up to )?(?:\w+ )?(?:other )?(?:or \w+ )?|any number of |one, two, or three )target (.+)$/i);
  if (!m) return null;
  const { min, max } = targetCount(m[1]);
  let what = m[2];
  const other = /\bother\b|\banother\b/i.test(m[1]) || undefined;
  const spec = (more: Partial<TargetSpec>): TargetSpec => ({ min, max, text: s, ...more });
  if (/^players?$/i.test(what)) return spec({ player: "any" });
  if (/^opponents?$/i.test(what)) return spec({ player: "opp" });
  if (/^player or planeswalker$/i.test(what)) return spec({ player: "any", f: { types: ["planeswalker"] }, zone: "battlefield" });
  if (/^opponent or planeswalker$/i.test(what)) return spec({ player: "opp", f: { types: ["planeswalker"] }, zone: "battlefield" });
  if (/^creature or player$/i.test(what)) return spec({ player: "any", f: { types: ["creature"] }, zone: "battlefield" });
  if (/^creature, player, or planeswalker$/i.test(what)) return spec({ player: "any", f: { any: [{ types: ["creature"] }, { types: ["planeswalker"] }] }, zone: "battlefield" });
  // On the stack.
  if (/^(?:activated or triggered ability|triggered ability|activated ability)(?: you don't control| you control)?$/i.test(what)) return spec({ zone: "stack", stack: "ability", ...(/don't control/.test(what) ? { f: { who: "opps" } } : {}) });
  if (/^spell, activated ability, or triggered ability$/i.test(what) || /^spell or ability$/i.test(what)) return spec({ zone: "stack", stack: "both" });
  if (/\bspells?\b/i.test(what) && !/graveyard/.test(what)) {
    let who: Who | undefined;
    what = what.replace(/ (?:you don't control|an opponent controls)$/, () => ((who = "opps"), "")).replace(/ you control$/, () => ((who = "you"), ""));
    if (/ that targets/.test(what)) return null;
    const n = parseNoun(what);
    return n && spec({ f: { ...n.f, ...(who ? { who } : {}) }, zone: "stack", stack: "spell" });
  }
  const n = parseNoun(what);
  if (!n) return null;
  const f: Filter = { ...n.f, ...(other ? { other: true as const } : {}) };
  if (n.zone === "graveyard") return spec({ f: { ...f, who: n.zoneWho === "each" ? undefined : n.zoneWho }, zone: "graveyard" });
  if (n.zone || n.card) return null;
  return spec({ f, zone: "battlefield" });
}
