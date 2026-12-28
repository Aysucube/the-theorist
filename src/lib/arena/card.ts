// Turns a card's details into what it does at the table: its cost, its body,
// its keywords, and every ability its rules text gives it. Whatever can't be
// read is listed in `unread`, and shown on the card so it can be done by hand.
import type { CardDetails } from "@/lib/types";
import { parseCond } from "./conditions";
import { parseCosts } from "./costs";
import { KEYWORDS, kwList, parseEffects, parseMana, parseModes, parseToken, reader } from "./effects-text";
import { colorsOf, parseCost } from "./mana";
import { COLOR_WORDS, NUM, NUMBERS, parseAmount, parseCount, parseNoun, parseNumber, parseTarget, singular, type Reading } from "./nouns";
import { OVERRIDES } from "./overrides";
import { parseTrigger } from "./triggers-text";
import type { Ability, Activated, Amount, CardDef, Color, Cond, Cost, Effect, Except, Filter, Mana, Scope, Static, TokenSpec, Trigger } from "./types";

export type CardInput = Pick<CardDetails, "name" | "typeLine" | "manaCost" | "colorIdentity" | "imageUrl" | "layout" | "oracleText" | "keywords" | "cmc" | "power" | "toughness" | "loyalty" | "back">;

/** What a card that's face down looks like to everyone. */
export const FACE_DOWN = "face-down";

const SUPERS = ["Legendary", "Basic", "Snow", "World", "Token", "Ongoing"];
const BASIC_MANA: Record<string, Mana> = { Plains: "W", Island: "U", Swamp: "B", Mountain: "R", Forest: "G" };

function typesOf(typeLine: string): { types: string[]; subs: string[]; supers: string[] } {
  const [left, right = ""] = typeLine.split(/\s+—\s+/);
  const words = left.split(/\s+/).filter(Boolean);
  return {
    supers: words.filter((w) => SUPERS.includes(w)).map((w) => w.toLowerCase()),
    types: words.filter((w) => !SUPERS.includes(w)).map((w) => w.toLowerCase()),
    subs: right.split(/\s+/).filter(Boolean),
  };
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Rules text ready to read: no reminders, and "~" wherever it names itself. */
export function normalize(text: string, name: string, typeLine: string): string {
  let s = text.replace(/\u2212/g, "-").replace(/[‘’]/g, "'").replace(/[“”]/g, '"');
  s = s.replace(/ ?\([^()]*\)/g, "");
  const names = new Set([name]);
  const comma = name.split(",")[0];
  if (comma !== name) names.add(comma);
  if (/Legendary/.test(typeLine)) {
    // "Lathril", "Atla Palani", "Muldrotha": how legends name themselves.
    const the = name.split(/ (?:the|of|von|van|de) /i)[0];
    if (the !== name) names.add(the);
    const first = comma.split(" ")[0];
    // "Sliver Overlord" is a Sliver, and says "Sliver" about all of them.
    if (first.length > 3 && !/^(The|Lord|King|Queen|Captain|Doctor|Commander|General)$/.test(first) && !typeLine.split("—").pop()!.split(" ").includes(first)) names.add(first);
  }
  for (const n of [...names].filter(Boolean).sort((a, b) => b.length - a.length)) s = s.replace(new RegExp(`(?<![A-Za-z])${escape(n)}(?![A-Za-z])`, "g"), "~");
  return s
    .replace(/\b[Tt]his (?:creature|permanent|artifact|enchantment|land|Aura|Equipment|Vehicle|Saga|token|card|planeswalker|battle|Siege|Class|spell|Spacecraft|Room|Case)\b/g, "~")
    .replace(/enters the battlefield/g, "enters")
    .replace(/enter the battlefield/g, "enter")
    .trim();
}

// --- Static abilities -----------------------------------------------------------------------

function scopeOf(text: string): Scope | null {
  const s = text.trim();
  if (/^~$/.test(s)) return "self";
  if (/^(?:equipped|enchanted) (?:creature|permanent|land|artifact)$/i.test(s)) return "host";
  const n = parseNoun(s.replace(/^(?:each|all) /i, ""));
  if (!n || n.zone || n.card || n.spell) return null;
  return { ...n.f, ...(/^(?:each )?other /i.test(s) ? { other: true as const } : {}) };
}

function pt(v: string, x: Amount | undefined): Amount | null {
  const sign = v.startsWith("-") ? -1 : 1;
  const body = v.slice(1);
  if (/x/i.test(body)) return x === undefined ? null : sign === 1 ? x : { a: "math", op: "*", l: x, r: -1 };
  return sign * Number(body);
}

/** What a quoted ability gives: abilities, keywords, or both. */
interface Inner {
  abilities: Ability[];
  kws: string[];
}

type Plain = Static extends infer S ? (S extends Static ? Omit<S, "t" | "text"> : never) : never;
const st = (text: string, ...list: (Plain | null | undefined | false)[]): Static[] => list.filter((x): x is Plain => Boolean(x)).map((x) => ({ t: "static", text, ...x }) as Static);

/** A line that's simply true while the permanent is there. */
function parseStatic(line: string, on: Reading, make: (text: string) => Inner | null): Static[] | null {
  const s = line.trim().replace(/\.$/, "");
  let m: RegExpMatchArray | null;
  const text = line;

  // Grand Abolisher: said as one thing.
  if (/^during your turn, your opponents can't cast spells or activate abilities of artifacts, creatures, or enchantments$/i.test(s)) return st(text, { s: "cantCast", who: "opps", when: "yourTurn", still: true });
  // Only from the graveyard: Anger, Wonder, Filth.
  if ((m = s.match(/^as long as ~ is in your graveyard(?: and (.+?))?, (.+)$/i))) {
    const c = m[1] ? parseCond(m[1], on) : null;
    const inner = parseStatic(`${m[2]}.`, on, make);
    return m[1] && !c ? null : (inner?.map((x) => ({ ...x, text, from: "graveyard" as const, ...(c ? { if: x.if ? { c: "and" as const, of: [c, x.if] } : c } : {}) }) as Static) ?? null);
  }
  if ((m = s.match(/^(?:as long as (.+?)|during your turn|(\w+) — as long as (.+?)), (.+)$/i))) {
    if (/^~ is in the command zone or on the battlefield$/i.test(m[1] ?? m[3] ?? "")) {
      const both = parseStatic(`${m[4]}.`, { ...on, it: { r: "self" } }, make);
      return both && both.flatMap((b) => [{ ...b, text }, { ...b, text, from: "command" as const }]);
    }
    const c: Cond | null = /^during your turn/i.test(s) ? { c: "yourTurn" } : parseCond(m[1] ?? m[3], on);
    const body = c && parseStatic(`${m[4]}.`, { ...on, it: { r: "self" } }, make);
    return body && body.map((b) => ({ ...b, if: c!, text }));
  }
  if ((m = s.match(/^(.+?) as long as (.+)$/i))) {
    const c = parseCond(m[2], on);
    const body = c && parseStatic(`${m[1]}.`, on, make);
    return body && body.map((b) => ({ ...b, if: c!, text }));
  }

  if (/ also gets? /.test(s)) return parseStatic(text.replace(/ also (gets?) /, " $1 "), on, make);
  if ((m = s.match(/^(.*?spells you cast) cost \{X\} less to cast, where X is (.+)$/i))) {
    const by = parseAmount(m[2], { ...on, it: { r: "self" } });
    const one = by === null ? null : parseStatic(`${m[1]} cost {1} less to cast.`, on, make);
    return one?.map((x) => (x.s === "cost" ? { ...x, text, less: by! } : x)) ?? null;
  }
  if ((m = s.match(/^activated abilities of (.+?) cost \{(\d+|X)\} less to activate(?:, where X is (.+))?$/i))) {
    const n = parseNoun(m[1]);
    const less = m[3] ? parseAmount(m[3], { ...on, it: { r: "self" } }) : Number(m[2]);
    return n && less !== null ? st(text, { s: "abilityCost", f: n.f, less }) : null;
  }
  // The engine never takes them below one mana.
  if (/^this effect can't reduce the mana in that cost to less than one mana$/i.test(s)) return [];
  if (/^your opponents can't cast spells during combat$/i.test(s)) return st(text, { s: "cantCast", who: "opps", when: "combat" });
  // Nothing reaches the graveyard: Rest in Peace, Leyline of the Void, Vren.
  if ((m = s.match(/^if (?:a|an) (.*?)(?:cards?|cards? or token|token or cards?) would be put into (a|your|an opponent's) graveyard(?: from anywhere)?, (?:exile it instead|instead exile it(?: with an? (?:\w+) counter on it)?|exile (?:it|that card) instead)$/i)) && !/~/.test(s)) {
    const n = m[1].trim() ? parseNoun(`${m[1]}card`) : { f: undefined };
    return n && st(text, { s: "graveExile", f: n.f, who: /your/i.test(m[2]) ? "you" : /opponent/i.test(m[2]) ? "opps" : "each" });
  }
  if ((m = s.match(/^if (?:a|an|another) (.+?) would die, (?:exile it instead|instead exile it)$/i)) && !/~/.test(s)) {
    const n = parseNoun(m[1]);
    return n && st(text, { s: "graveExile", f: { ...n.f, who: undefined }, who: n.f.who ?? "each", dies: true });
  }
  if (/^if you would proliferate, proliferate twice instead$/i.test(s)) return st(text, { s: "moreProliferate" });
  if (/^a player losing unspent mana causes that player to lose that much life$/i.test(s)) return st(text, { s: "manaBurn" });
  // Fighting with toughness: Arcades, Doran, Felothar.
  if ((m = s.match(/^(.+?) assigns? combat damage equal to (?:its|their) toughness rather than (?:its|their) power(?: and can attack as though (?:it|they) didn't have defender)?$/i))) {
    const to = scopeOf(m[1]);
    return to && st(text, { s: "byToughness", to }, /defender$/.test(s) && { s: "attackAnyway", to });
  }
  if ((m = s.match(/^(.+?) can attack as though (?:it|they) (didn't have defender|had haste)$/i))) {
    const to = scopeOf(m[1]);
    return to && st(text, /haste/.test(m[2]) ? { s: "kw", to, kws: ["haste"] } : { s: "attackAnyway", to });
  }
  // Arriving with more: "Each other Angel you control enters with an additional +1/+1 counter".
  if ((m = s.match(new RegExp(`^(?:each |)(.+?) enters? with (an|${NUM}|a number of) (?:additional )?([+-]1/[+-]1|\\w+) counters? on (?:it|them)(?: for each (.+)|,? where X is (.+)| equal to (.+))?$`, "i"))) && !/^~$/.test(m[1])) {
    const to = scopeOf(m[1]);
    const mine: Reading = { ...on, it: { r: "self" } };
    const each = m[4] ? parseCount(m[4].replace(/ already control$/, " control"), mine) : null;
    const whole = m[5] ?? m[6];
    const n = whole ? parseAmount(whole, mine) : parseNumber(m[2], mine);
    if (!to || typeof to === "string" || n === null || (m[4] && each === null)) return null;
    return st(text, { s: "entersWith", f: to, kind: m[3].toLowerCase(), n: each === null ? n : n === 1 ? each : { a: "math", op: "*", l: each, r: n as number } });
  }
  if ((m = s.match(/^(.+?) enters? untapped$/i))) {
    const n = parseNoun(m[1]);
    return n && st(text, { s: "entersUntapped", f: n.f });
  }
  // Spells that are given something: "Sliver spells you cast have cascade".
  if ((m = s.match(/^(?:each )?(.*?)spells? you cast( from your hand)?( with .+?)?( from your hand)? (?:has|have|gains?) (?:"?((?:cascade(?:, cascade)?|storm|convoke|improvise|delve|affinity for \w+)\.?)"?)$/i))) {
    const n = m[1].trim() || m[3] ? parseNoun(`${m[1]}spell${m[3] ?? ""}`) : { f: {} };
    const kws = m[5].toLowerCase().replace(/[."]/g, "").replace(/affinity for /, "affinity ").split(", ");
    return n && st(text, { s: "spellKw", f: n.f, kws, hand: m[2] || m[4] ? true : undefined });
  }
  if ((m = s.match(/^(?:each )?(.*?)(?:spells? you cast|cards? in your (hand|graveyard))( from your hand)?( with .+?)? (?:has|have|gains?) (blitz|dash|evoke|flashback|escape|warp|freerunning)(?: (\{.+\}))?(?: as you cast (?:it|them))?$/i)) && !/^(?:escape|freerunning)$/i.test(m[5])) {
    const n = m[1].trim() || m[4] ? parseNoun(`${m[1]}${m[2] ? "card" : "spell"}${m[4] ?? ""}`) : { f: {} };
    return n && st(text, { s: "alt", f: { ...n.f, not: [...(n.f.not ?? []), "land"] }, kind: m[5].toLowerCase() as "blitz", cost: m[6] ? parseCost(m[6]) : undefined, hand: m[3] || /hand/i.test(m[2] ?? "") ? true : undefined });
  }
  // Its cost is the card's own, which is what the engine takes when none is given.
  if (/^(?:the|its) (?:blitz|dash|evoke|flashback|warp) cost is equal to (?:its|that card's|the card's) mana cost$/i.test(s)) return [];
  if (/^you may pay \{W\}\{U\}\{B\}\{R\}\{G\} rather than pay the mana cost for spells (?:that )?you cast$/i.test(s)) return st(text, { s: "alt", f: {}, kind: "free", cost: parseCost("{W}{U}{B}{R}{G}") });
  // From the graveyard, once or one of each.
  if (/^during each of your turns, you may play a land and cast a permanent spell of each permanent type from your graveyard$/i.test(s)) return st(text, { s: "playGrave", f: { types: ["permanent"] }, each: true }).map((x) => ({ ...x, if: { c: "yourTurn" as const } }));
  if ((m = s.match(/^you may play lands and cast (.*?)spells from your graveyard$/i))) {
    const n = m[1].trim() ? parseNoun(`${m[1]}spell`) : { f: {} };
    return n && st(text, { s: "playGrave", f: m[1].trim() ? { any: [{ types: ["land"] }, n.f] } : {} });
  }
  if ((m = s.match(/^(once )?during each of your turns, you may (?:cast|play) (?:a|an|one) (.+?)(?: spell| card)?( with .+?)? from your graveyard$/i)) || (m = s.match(/^()(?:during your turn, )?you may cast (.+?) spells( with .+?)? from your graveyard$/i))) {
    const n = parseNoun(`${m[2]} spell${m[3] ?? ""}`);
    return n && st(text, { s: "playGrave", f: { ...n.f, ...(/land/i.test(m[2]) ? {} : { not: [...(n.f.not ?? []), "land"] }) }, once: /each of your turns/i.test(s) ? true : undefined }).map((x) => (/turn/i.test(s) ? { ...x, if: { c: "yourTurn" as const } } : x));
  }
  if ((m = s.match(/^you may play (.+?) lands from your graveyard$/i))) {
    const n = parseNoun(`${m[1]} land`);
    return n && st(text, { s: "playGrave", f: n.f });
  }
  if ((m = s.match(/^(?:during your turn, )?you may (?:play lands and cast (.*?)spells|play cards|cast (.*?)spells|play lands) from among cards exiled with ~$|^(?:during your turn, )?you may play (?:cards|lands and cast spells) exiled with ~$/i))) {
    const kind = (m[1] ?? m[2] ?? "").trim();
    const n = kind ? parseNoun(`${kind} spell`) : { f: undefined };
    return n && st(text, { s: "playExiled", f: n.f && m[1] ? { any: [{ types: ["land"] }, n.f] } : n.f }).map((x) => (/^during/i.test(s) ? { ...x, if: { c: "yourTurn" as const } } : x));
  }
  if ((m = s.match(/^for each \{(\w)\} in a cost, you may pay 2 life rather than pay that mana$/i))) return st(text, { s: "lifeFor", m: m[1].toUpperCase() as Mana });
  if ((m = s.match(/^(?:you don't|players don't) lose unspent (?:(\w+) )?mana as steps and phases end$/i))) return st(text, { s: "keepMana", m: m[1] ? COLOR_WORDS[m[1].toLowerCase()] : undefined });
  if ((m = s.match(/^if you would lose unspent mana, that mana becomes (\w+) instead$/i))) return st(text, { s: "keepMana", into: /colorless/i.test(m[1]) ? "C" : COLOR_WORDS[m[1].toLowerCase()] });
  if ((m = s.match(/^the "legend rule" doesn't apply to (.+?)(?: you control)?$/i))) {
    const n = parseNoun(m[1]);
    return n && st(text, { s: "noLegendRule", f: Object.keys(n.f).length > 0 ? n.f : undefined });
  }
  if ((m = s.match(/^if (?:one or more|a) (?:creature )?tokens? would be created under your control, (?:those tokens|that token) plus (that many|an additional|a) (.+? tokens?) are created instead$/i))) {
    const t = parseToken(`a ${m[2].replace(/tokens$/, "token")}`, on);
    return t && st(text, { s: "moreTokens", times: 1, also: [t.token] });
  }
  if (/^if you would create (?:a|one or more) Clues?, Foods?, or Treasures? tokens?, instead create one of each$/i.test(s.replace(/ tokens,/, ",")) || /^if you would create one or more Clue, Food, or Treasure tokens, instead create that many Clue tokens, that many Food tokens, and that many Treasure tokens$/i.test(s)) {
    const kinds = ["Clue", "Food", "Treasure"];
    return st(text, { s: "moreTokens", times: 1, only: kinds, also: kinds.map((k) => parseToken(`a ${k} token`, on)!.token) });
  }
  if ((m = s.match(/^prevent all (combat |noncombat )?damage that would be dealt to (.+)$/i))) {
    const to = scopeOf(m[2]);
    return to && st(text, { s: "prevent", to, combat: m[1] ? !/non/i.test(m[1]) : undefined });
  }
  if (/^if damage would be dealt to ~, prevent that damage and put that many \+1\/\+1 counters on (?:it|him|her|them|~)$/i.test(s)) return st(text, { s: "prevent", to: "self", counters: true });
  if ((m = s.match(/^if you would draw a card(?: (except the first one you draw in each of your draw steps))?, (?:draw two cards instead|instead draw two cards|you draw two cards instead)$/i))) return st(text, { s: "moreDraw", times: 2, extra: m[1] ? true : undefined });
  if (/^skip your draw step$/i.test(s)) return st(text, { s: "skipDraw" });
  if ((m = s.match(/^(permanents|creatures|artifacts|creatures and artifacts) entering(?: the battlefield)? don't cause abilities (?:of permanents your opponents control )?to trigger$/i))) return st(text, { s: "hushEnter", f: /creatures and/i.test(m[1]) ? { any: [{ types: ["creature"] }, { types: ["artifact"] }] } : /permanents/i.test(m[1]) ? {} : { types: [singular(m[1].toLowerCase())] }, who: /opponents/i.test(s) ? "opps" : "each" });
  if ((m = s.match(/^(.+?) can't attack you(?: or planeswalkers you control)?$/i))) {
    const to = scopeOf(m[1]);
    return to && st(text, { s: "cant", what: "attackYou", to });
  }
  // More kinds of thing: "Artifacts you control are Foods in addition to their other types and have ...".
  if ((m = s.match(/^(.+?) (?:has|have) base power and toughness (\d+)\/(\d+) and (?:is|are) (?:an? )?([\w ]+?)()() in addition to (?:its|their) other (?:types|creature types)()$/i)) || (m = s.match(/^(.+?) (?:is|are) (?:(?:an? )?(\d+)\/(\d+) |)(?:an? )?([\w ]+?)(?: with base power and toughness (\d+)\/(\d+))? in addition to (?:its|their) other (?:types|creature types|card types|colors and types|colors)(?: and (?:has|have) (.+))?$/i))) {
    const to = scopeOf(m[1]);
    const words = m[4].split(/\s+/).filter((w) => w && !/^and$/i.test(w));
    const known = words.every((w) => /^[A-Z]/.test(w) || /^(?:artifact|creature|enchantment|land)s?$/i.test(w));
    if (to && known) {
      const types = words.filter((w) => /^[a-z]/.test(w)).map((w) => w.toLowerCase().replace(/s$/, ""));
      const subs = words.filter((w) => /^[A-Z]/.test(w)).map(singular);
      const [p, t2] = [m[2] ?? m[5], m[3] ?? m[6]];
      const more = m[7] ? parseStatic(`${m[1]} has ${m[7]}.`, on, make) : [];
      if (!more) return null;
      return [...st(text, p ? { s: "setPT", to, p: Number(p), t2: Number(t2), types: types.length > 0 ? types : undefined, subs } : { s: "gain", to, abilities: [], types, subs }), ...more.map((b) => ({ ...b, text }))];
    }
  }

  // Bonuses.
  if ((m = s.match(/^(.+?) gets? ([+-](?:\d+|x))\/([+-](?:\d+|x))(?: for each (.+?))?(?:,? where X is (.+?))?(?:,? and (?:has|have) (.+?))?(?:,? where X is (.+))?$/i))) {
    const to = scopeOf(m[1]);
    const xText = m[5] ?? m[7];
    const x = xText ? (parseAmount(xText, { ...on, it: { r: "self" } }) ?? undefined) : undefined;
    if (!to || (xText && x === undefined)) return null;
    let p = pt(m[2], x);
    let t2 = pt(m[3], x);
    if (p === null || t2 === null) return null;
    if (m[4]) {
      const count = parseCount(m[4], { ...on, it: { r: "self" } });
      if (!count) return null;
      p = p === 0 ? 0 : p === 1 ? count : { a: "math", op: "*", l: count, r: p as number };
      t2 = t2 === 0 ? 0 : t2 === 1 ? count : { a: "math", op: "*", l: count, r: t2 as number };
    }
    const out = st(text, { s: "pt", to, p, t2 });
    if (m[6]) {
      const more = parseStatic(`${m[1]} has ${m[6]}.`, on, make);
      if (!more) return null;
      out.push(...more.map((b) => ({ ...b, text })));
    }
    return out;
  }
  if ((m = s.match(/^(.+?) (?:has|have) (.+)$/i))) {
    const to = scopeOf(m[1]);
    if (to) {
      const quoted = [...m[2].matchAll(/"([^"]+)"/g)].map((q) => q[1]);
      const plain = m[2].replace(/"[^"]+"/g, "").replace(/(?:,? and |, )\s*$/, "").replace(/^\s*(?:and|,)\s*/, "").trim();
      const kws = plain ? kwList(plain) : [];
      if (kws) {
        const abilities: Ability[] = [];
        for (const q of quoted) {
          const read = make(q);
          if (!read) return null;
          abilities.push(...read.abilities);
          kws.push(...read.kws);
        }
        const out = st(text, kws.length > 0 && { s: "kw", to, kws }, abilities.length > 0 && { s: "gain", to, abilities });
        if (out.length > 0) return out;
      }
    }
  }
  // Lands that are more kinds of land: Urborg, Yavimaya, Dryad of the Ilysian Grove.
  if ((m = s.match(/^(each land|lands you control|nonbasic lands you control) (?:is|are) (?:an? )?(Plains|Islands?|Swamps?|Mountains?|Forests?|every basic land type) in addition to (?:its|their) other (?:land )?types$/i))) {
    const to = scopeOf(m[1]);
    const kinds = /every/i.test(m[2]) ? Object.keys(BASIC_MANA) : [singular(m[2])];
    return to && st(text, { s: "gain", to, subs: kinds, abilities: [{ t: "activated", costs: [{ p: "tap" }], effects: [{ k: "mana", who: "you", units: [kinds.map((k) => BASIC_MANA[k])] }], targets: [], mana: true, text }] });
  }
  if ((m = s.match(/^(.+?) (?:is|are) every creature type$/i))) {
    const to = scopeOf(m[1]);
    return to && st(text, { s: "kw", to, kws: ["changeling"] });
  }
  if (/^the same is true for creature spells you control/i.test(s)) return [];
  if ((m = s.match(/^untap (?:all )?(.+?) during each other player's untap step$/i))) {
    const n = parseNoun(m[1]);
    return n && st(text, { s: "untapOthers", f: n.f });
  }
  if ((m = s.match(/^you may play lands from your graveyard$/i))) return st(text, { s: "playGrave", f: { types: ["land"] } });
  if ((m = s.match(/^(.+?) (?:loses?|lose) all abilities(?: and (?:has|have) base power and toughness (\d+)\/(\d+))?$/i))) {
    const to = scopeOf(m[1]);
    return to && st(text, { s: "setPT", to, p: m[2] ? Number(m[2]) : -1, t2: m[3] ? Number(m[3]) : -1, loses: true });
  }
  if ((m = s.match(/^enchanted (?:creature|permanent) (?:loses all abilities and )?(?:is|becomes) (?:a |an )?(.*?)(?:with base power and toughness |)(\d+)\/(\d+)(.*)$/i))) {
    const words = `${m[1]} ${m[4]}`.split(/\s+/);
    return st(text, { s: "setPT", to: "host", p: Number(m[2]), t2: Number(m[3]), loses: /loses all/i.test(s) ? true : undefined, subs: words.filter((w) => /^[A-Z]/.test(w)) });
  }
  if ((m = s.match(/^~'s power and toughness are each equal to (.+)$/i))) {
    const n = parseAmount(m[1], { ...on, it: { r: "self" } });
    return n === null ? null : st(text, { s: "setPT", to: "self", p: n, t2: n });
  }
  if ((m = s.match(/^~'s (power|toughness) is equal to (.+)$/i))) {
    const n = parseAmount(m[2], { ...on, it: { r: "self" } });
    return n === null ? null : st(text, m[1] === "power" ? { s: "pt", to: "self", p: n, t2: 0 } : { s: "pt", to: "self", p: 0, t2: n });
  }

  // What can and can't happen.
  if ((m = s.match(/^(.+?) can't be blocked(?: by creatures with power \d+ or (?:less|greater)| except by .+)?$/i))) {
    const to = scopeOf(m[1]);
    if (/except by two or more/.test(s)) return to && st(text, { s: "kw", to, kws: ["menace"] });
    return to && st(text, { s: "cant", what: "beBlocked", to });
  }
  if ((m = s.match(/^(.+?) can't be blocked by more than one creature$/i))) {
    const to = scopeOf(m[1]);
    return to && st(text, { s: "cant", what: "beBlockedByMore", to });
  }
  if ((m = s.match(/^(.+?) can't (attack or block|block|attack) unless (.+)$/i))) {
    const to = scopeOf(m[1]);
    const c = parseCond(m[3], on);
    return to && c && st(text, /attack/i.test(m[2]) && { s: "cant", what: "attack", to, if: { c: "not", of: c } }, /block/i.test(m[2]) && { s: "cant", what: "block", to, if: { c: "not", of: c } });
  }
  if (/^~ isn't a creature$/i.test(s)) return st(text, { s: "notCreature" });
  if (/^you may cast ~ from your graveyard$/i.test(s)) return st(text, { s: "castGrave" });
  if ((m = s.match(/^(.+?) can't (attack or block|block|attack)(?:,? and its activated abilities can't be activated(?: unless they're mana abilities)?)?$/i))) {
    const to = scopeOf(m[1]);
    return to && st(text, /attack/i.test(m[2]) && { s: "cant", what: "attack", to }, /block/i.test(m[2]) && { s: "cant", what: "block", to });
  }
  if ((m = s.match(/^(.+?) (?:doesn't|don't) untap during (?:your|its controller's|their controllers') untap steps?$/i))) {
    const to = scopeOf(m[1]);
    return to && st(text, { s: "cant", what: "untap", to });
  }
  if ((m = s.match(/^(.+?) attacks? each (?:combat|turn) if able$/i))) {
    const to = scopeOf(m[1]);
    return to && st(text, { s: "mustAttack", to });
  }
  if ((m = s.match(/^(?:~|this spell) can't be countered$/i))) return st(text, { s: "cant", what: "beCountered", to: "self" });
  if ((m = s.match(/^(.*?)spells you control can't be countered$/i))) {
    const n = m[1].trim() ? parseNoun(m[1].trim()) : { f: {} };
    return n && st(text, { s: "cant", what: "beCountered", to: { ...n.f, who: "you" } });
  }
  if (/^(?:your opponents|players|each opponent|opponents) can't gain life$/i.test(s)) return st(text, { s: "cant", what: "gainLife", to: "self", who: /opponent/i.test(s) ? "opps" : "each" });
  if (/^each opponent can't draw more than one card each turn$|^each player can't draw more than one card each turn$/i.test(s)) return st(text, { s: "cant", what: "draw2", to: "self", who: /opponent/.test(s) ? "opps" : "each" });
  if (/^your opponents can't cast spells during your turn$|^each opponent can cast spells only any time they could cast a sorcery$/i.test(s)) return st(text, { s: "cantCast", who: "opps", when: "yourTurn" });
  if ((m = s.match(/^creatures can't attack you(?: or planeswalkers you control)? unless their controller pays \{(\d+|x)\} for each (?:creature they control that's attacking you|of those creatures)(?:, where X is (.+))?$/i))) {
    const n = /x/i.test(m[1]) ? (m[2] ? parseAmount(m[2], on) : null) : Number(m[1]);
    return n !== null ? st(text, { s: "attackTax", n }) : null;
  }

  // Costs.
  if ((m = s.match(/^the (first|second) (.*?)spell you cast each turn costs \{(\d+)\} less to cast(?: for each (.+))?$/i))) {
    const n = m[2].trim() ? parseNoun(`${m[2]}spell`) : { f: {} };
    const each = m[4] ? parseCount(m[4], on) : null;
    if (!n || (m[4] && !each)) return null;
    const by = Number(m[3]);
    return st(text, { s: "cost", f: n.f, who: "you", less: each ? (by === 1 ? each : { a: "math", op: "*", l: each, r: by }) : by, nth: /first/i.test(m[1]) ? 1 : 2 });
  }
  if ((m = s.match(/^each (.*?)spell you cast( .+?)? costs (\{\d+\} (?:less|more) to cast.*)$/i))) return parseStatic(`${m[1]}spells you cast${m[2] ?? ""} cost ${m[3]}.`, on, make);
  if ((m = s.match(/^(.*?)spells( of the chosen type)? you cast cost ((?:\{[WUBRG]\})+) less to cast$/i))) {
    const n = m[1].trim() ? parseNoun(`${m[1]}spell`) : { f: {} };
    return n && st(text, { s: "cost", f: { ...n.f, ...(m[2] ? { chosen: "type" as const } : {}) }, who: "you", less: 0, pips: [...m[3].matchAll(/\{(\w)\}/g)].map((x) => x[1] as Mana) });
  }
  if ((m = s.match(/^(.*?)spells you cast (with (?:power|toughness|mana value|flying) ?.*?|that are .+?) cost \{(\d+)\} (less|more) to cast$/i))) {
    const n = parseNoun(`${m[1]}spell ${m[2]}`);
    return n && st(text, { s: "cost", f: n.f, who: "you", less: Number(m[3]) * (/more/i.test(m[4]) ? -1 : 1) });
  }
  if ((m = s.match(/^(.*?)spells (?:you cast )?(?:(?:from your|of the chosen).+? )?(?:you cast )?cost \{(\d+)\} (less|more) to cast(?: for each (.+))?$/i)) || (m = s.match(/^(.*?)spells (?:your opponents|an opponent) casts? cost \{(\d+)\} (more) to cast()$/i))) {
    const kind = m[1].trim().replace(/^the /i, "");
    const n = kind ? parseNoun(`${kind} spell`) : { f: {} };
    const each = m[4] ? parseCount(m[4], on) : null;
    if (!n || (m[4] && !each)) return null;
    const f: Filter = { ...n.f, ...(/of the chosen type/i.test(s) ? { chosen: "type" as const } : {}) };
    const by = Number(m[2]) * (/more/i.test(m[3]) ? -1 : 1);
    return st(text, { s: "cost", f, who: /opponents? cast/i.test(s) ? "opps" : /you cast/i.test(s) ? "you" : "each", less: each ? (by === 1 ? each : { a: "math", op: "*", l: each, r: by }) : by });
  }

  // Rules of the turn.
  if ((m = s.match(/^you may play (an|two|three|any number of) additional lands? (?:on|during) each of your turns$/i))) return st(text, { s: "lands", n: /any/i.test(m[1]) ? 99 : (NUMBERS[m[1].toLowerCase()] ?? 1) });
  if (/^you have no maximum hand size$/i.test(s)) return st(text, { s: "noMaxHand" });
  if (/^(?:play with the top card of your library revealed|you may look at the top card of your library any time)$/i.test(s)) return [];
  if ((m = s.match(/^you may (?:play lands(?: and cast (.+?))?|cast (.+?)) from the top of your library$/i))) {
    const kind = m[1] ?? m[2];
    if (!m[1] && !m[2]) return st(text, { s: "playTop", f: { types: ["land"] } });
    if (/^spells$/i.test(kind)) return st(text, { s: "playTop", ...(m[1] ? {} : { f: { not: ["land"] } }) });
    const n = parseNoun(kind.replace(/ spells$/i, " spell"));
    return n && st(text, { s: "playTop", f: m[1] ? { any: [{ types: ["land"] }, n.f] } : n.f });
  }
  if ((m = s.match(/^you may cast (.*?)spells as though they had flash$/i))) {
    const n = m[1].trim() ? parseNoun(m[1].trim()) : { f: {} };
    return n && st(text, { s: "flash", f: n.f });
  }

  // Doublers.
  if (/^if (?:an effect would create one or more|one or more|you would create one or more|you would create a|a) (?:creature )?tokens?.*(?:twice that many|double)/i.test(s)) return st(text, { s: "moreTokens", times: 2 });
  if (/^if (?:an effect would create|one or more|you would create).* tokens?.* plus (?:one|an additional)/i.test(s)) return st(text, { s: "moreTokens", times: 1, plus: 1 });
  if ((m = s.match(/^if (?:an effect would put|you would put|one or more|a player would put|counters would be put).*counters?.*(twice that many|double|that many plus (one|two))/i))) return st(text, { s: "moreCounters", times: m[2] ? 1 : 2, plus: m[2] ? NUMBERS[m[2]] : undefined, kind: /\+1\/\+1/.test(s) ? "+1/+1" : undefined });
  if ((m = s.match(/^if (?:a|an|another) (?!.*source )(.+?) you control( that .+?)? would deal (?:combat |noncombat )?damage.*?(?:double|twice|triple|that much damage plus (\d+))/i))) {
    const n = parseNoun(`${m[1]}${m[2] ?? ""}`);
    return n && st(text, { s: "moreDamage", times: /triple/i.test(s) ? 3 : m[3] ? 1 : 2, plus: m[3] ? Number(m[3]) : undefined, f: n.f, to: /to an opponent/i.test(s) ? "opps" : undefined });
  }
  if ((m = s.match(/^if (?:a|an|another) (.*?)source you control would deal .*?(?:double|twice|triple|that much damage plus (\d+))/i))) {
    const n = m[1].trim() ? parseNoun(m[1].trim()) : { f: {} };
    return n && st(text, { s: "moreDamage", times: /triple/i.test(s) ? 3 : m[2] ? 1 : 2, plus: m[2] ? Number(m[2]) : undefined, f: Object.keys(n.f).length > 0 ? n.f : undefined, to: /to an opponent|to a player or permanent an opponent|an opponent or a permanent an opponent/i.test(s) ? "opps" : undefined });
  }
  if ((m = s.match(/^if you would gain life, you gain (?:twice that much life|that much life plus (\d+))(?: instead)?$/i))) return st(text, { s: "moreLife", times: m[1] ? 1 : 2, plus: m[1] ? Number(m[1]) : undefined });
  if ((m = s.match(/^if (.+?) (?:entering|dying|attacking)(?: the battlefield)?(?: under your control)? causes a triggered ability of (?:a permanent|a creature) you control(?: or .+?)? to trigger, that ability triggers an additional time$/i))) {
    const n = parseNoun(m[1].replace(/ entering.*$/, ""));
    return n && st(text, { s: "moreTriggers", on: /dying/.test(s) ? "dies" : /attacking/.test(s) ? "attacks" : "enters", f: n.f });
  }
  if ((m = s.match(/^if a triggered ability of (.+?) triggers, (?:it|that ability) triggers an additional time$/i))) {
    const n = parseNoun(m[1]);
    return n && st(text, { s: "moreTriggers", on: "any", f: n.f });
  }
  if ((m = s.match(/^(?:if you tap a permanent for mana, it produces (twice|three times) as much of that mana instead)$/i))) return st(text, { s: "moreMana", times: m[1] === "twice" ? 2 : 3 });
  if ((m = s.match(/^(.+?) (?:your opponents|an opponent) controls? enter tapped$/i)) || (m = s.match(/^(.+?) entering under your opponents' control enter tapped$/i)) || (m = s.match(/^(.+?) enter tapped$/i))) {
    const n = parseNoun(m[1]);
    return n && st(text, { s: "entersTapped", f: { ...n.f, ...(/opponent/.test(s) ? { who: "opps" as const } : {}) } });
  }
  if ((m = s.match(/^(?:activated abilities of .+|.+ can't be the targets?.+)$/i))) return null;
  return null;
}

// --- Keyword lines ---------------------------------------------------------------------------

const manaCostText = "((?:\\{[^}]+\\})+)";

/** A line of keywords ("Flying, vigilance") or one keyword with a cost. True when all of it was read. */
function readKeywords(line: string, def: CardDef, on: () => Reading): boolean {
  const s = line.trim().replace(/\.$/, "");
  let m: RegExpMatchArray | null;
  const mana = (text: string): Cost[] => [{ p: "mana", cost: parseCost(text) }];

  if ((m = s.match(new RegExp(`^Equip(?: (.+?))?(?: |—)${manaCostText}$`)))) {
    const n = m[1] ? parseNoun(m[1]) : null;
    if (m[1] && !n) return false;
    def.abilities.push({ t: "activated", costs: mana(m[2]), effects: [{ k: "attach", what: { r: "self" }, to: { r: "target", i: 0 } }], targets: [{ f: { types: ["creature"], who: "you", ...(n?.f ?? {}) }, zone: "battlefield", min: 1, max: 1, text: "target creature you control" }], sorcery: true, equip: true, text: s });
    return true;
  }
  if ((m = s.match(/^Equip—(.+)$/)) || (m = s.match(/^Reconfigure (.+)$/))) {
    const costs = parseCosts(m[1], on());
    if (!costs) return false;
    def.abilities.push({ t: "activated", costs, effects: [{ k: "attach", what: { r: "self" }, to: { r: "target", i: 0 } }], targets: [{ f: { types: ["creature"], who: "you", other: true }, zone: "battlefield", min: 1, max: 1, text: "target creature you control" }], sorcery: true, equip: true, text: s });
    return true;
  }
  if ((m = s.match(new RegExp(`^((?:Basic )?\\w+ ?)?[Cc]ycling(?: |—)(.+)$`)))) {
    const costs = parseCosts(m[2], on());
    if (!costs) return false;
    const kind = m[1]?.trim();
    const land = kind ? (kind === "Basic land" || /^Basic$/i.test(kind) ? { types: ["basic", "land"] } : /^Land$/i.test(kind) ? { types: ["land"] } : { subs: [singular(kind)] }) : null;
    def.abilities.push({ t: "activated", from: "hand", costs: [...costs, { p: "discardSelf" }], effects: land ? [{ k: "search", who: "you", f: land, n: 1, to: "hand" }] : [{ k: "draw", who: "you", n: 1 }], targets: [], text: s });
    return true;
  }
  if ((m = s.match(/^Enchant (.+)$/))) {
    if (/player|opponent/i.test(m[1])) return false;
    const spec = parseTarget(`target ${m[1]}`);
    if (!spec) return false;
    def.enchant = spec;
    return true;
  }
  if ((m = s.match(/^(Kicker|Multikicker)(?: |—)(.+)$/))) {
    const costs = parseCosts(m[2].replace(/ and\/or .+$/, ""), on());
    if (!costs) return false;
    def.kicker = costs;
    if (m[1] === "Multikicker") def.multikicker = true;
    return true;
  }
  if ((m = s.match(/^(Flashback|Overload|Evoke)(?: |—)(.+)$/))) {
    const costs = parseCosts(m[2], on());
    if (!costs) return false;
    const cost = costs.find((c) => c.p === "mana");
    def.alt.push({ kind: m[1].toLowerCase() as "flashback", cost: cost?.p === "mana" ? cost.cost : { generic: 0, pips: [], x: 0 }, extra: costs.filter((c) => c.p !== "mana") });
    return true;
  }
  if ((m = s.match(/^Escape—((?:\{[^}]+\})+), Exile (\w+) other cards from your graveyard$/))) {
    def.alt.push({ kind: "escape", cost: parseCost(m[1]), extra: [{ p: "exileGrave", f: { other: true }, n: NUMBERS[m[2]] ?? 1 }] });
    return true;
  }
  if ((m = s.match(/^Affinity for (.+)$/))) {
    const n = parseNoun(m[1]);
    if (!n) return false;
    def.cheaper = { a: "count", f: { ...n.f, who: "you" } };
    return true;
  }
  if ((m = s.match(new RegExp(`^(Morph|Megamorph|Disguise)(?: |—)(.+)$`)))) {
    const costs = parseCosts(m[2], on());
    if (!costs) return false;
    def.morph = costs;
    return true;
  }
  if ((m = s.match(new RegExp(`^(Dash|Blitz|Warp|Spectacle|Disturb|Foretell) ${manaCostText}$`)))) {
    const kind = m[1].toLowerCase() as "dash";
    def.alt.push({ kind, cost: parseCost(m[2]), if: m[1] === "Spectacle" ? { c: "amount", l: { a: "turn", what: "lost", who: "opps" }, n: { op: ">=", n: 1 } } : undefined });
    if (m[1] === "Foretell") def.abilities.push({ t: "activated", from: "hand", costs: [...mana("{2}"), { p: "exileSelf" }], if: { c: "yourTurn" }, effects: [{ k: "mayPlay", what: { r: "self" }, until: "ever" }], targets: [], text: s });
    return true;
  }
  if ((m = s.match(new RegExp(`^Plot ${manaCostText}$`)))) {
    def.abilities.push({ t: "activated", from: "hand", sorcery: true, costs: [...mana(m[1]), { p: "exileSelf" }], effects: [{ k: "mayPlay", what: { r: "self" }, until: "ever", free: true }], targets: [], text: s });
    return true;
  }
  if ((m = s.match(new RegExp(`^(Ninjutsu|Commander ninjutsu) ${manaCostText}$`)))) {
    const costs: Cost[] = [...mana(m[2]), { p: "returnOther", f: { types: ["creature"], who: "you", unblocked: true }, n: 1 }];
    const effects: Effect[] = [{ k: "return", what: { r: "self" }, to: "battlefield", tapped: true, attacking: true }];
    def.abilities.push({ t: "activated", from: "hand", costs, effects, targets: [], text: s });
    if (/^Commander/.test(s)) def.abilities.push({ t: "activated", from: "command", costs, effects, targets: [], text: s });
    return true;
  }
  if ((m = s.match(/^(Crew|Saddle) (\d+)$/))) {
    const costs: Cost[] = [{ p: "tapOthers", f: { types: ["creature"], who: "you", other: true }, n: 1, power: Number(m[2]) }];
    if (m[1] === "Saddle") def.abilities.push({ t: "activated", costs, sorcery: true, effects: [{ k: "pump", what: { r: "self" }, p: 0, t: 0, kws: ["saddled"] }], targets: [], text: s });
    else def.abilities.push({ t: "activated", costs, effects: [{ k: "setPT", what: { r: "self" }, p: def.power ?? 0, t: def.toughness ?? 0, types: ["creature"] }], targets: [], text: s });
    return true;
  }
  if ((m = s.match(new RegExp(`^Echo(?: |—)(.+)$`)))) {
    const costs = parseCosts(m[1], on());
    if (!costs) return false;
    const n: Amount = { a: "counters", of: { r: "self" }, kind: "echo" };
    def.abilities.push(trigger(s, { on: "upkeep", who: "you", if: { c: "amount", l: n, n: { op: "=", n: 0 } }, effects: [{ k: "counters", on: { r: "self" }, kind: "echo", n: 1 }, { k: "may", cost: costs, do: [], else: [{ k: "sacrificeIt", what: { r: "self" } }], why: `pay ${m[1]}` }] }));
    return true;
  }
  if ((m = s.match(/^(Vanishing|Fading) (\d+)$/))) {
    (def.enters.counters ??= []).push({ kind: "time", n: Number(m[2]) });
    def.abilities.push(trigger(s, { on: "upkeep", who: "you", effects: [{ k: "removeCounters", on: { r: "self" }, kind: "time", n: 1 }, { k: "if", c: { c: "amount", l: { a: "counters", of: { r: "self" }, kind: "time" }, n: { op: "=", n: 0 } }, then: [{ k: "sacrificeIt", what: { r: "self" } }] }] }));
    return true;
  }
  if ((m = s.match(/^(Offspring|Squad) (.+)$/))) {
    const costs = parseCosts(m[2], on());
    if (!costs) return false;
    def.kicker = costs;
    if (m[1] === "Squad") def.multikicker = true;
    const copy: Effect = { k: "copyToken", who: "you", n: { a: "kicked" }, of: { r: "self" } };
    def.abilities.push(trigger(s, { on: "enters", self: true, if: { c: "kicked" }, effects: m[1] === "Squad" ? [copy] : [copy, { k: "setPT", what: { r: "it" }, p: 1, t: 1, lasting: true }] }));
    return true;
  }
  if ((m = s.match(/^Firebending X, where X is (.+)$/i))) {
    const n = parseAmount(m[1], { ...on(), it: { r: "self" } });
    if (n === null) return false;
    def.abilities.push(trigger(s, { on: "attacks", self: true, effects: [{ k: "mana", who: "you", units: [["R"]], n, lasts: true }] }));
    return true;
  }
  if (/^Station$/.test(s)) {
    // Another creature's power becomes charge; sorcery speed, and even a sick one can.
    def.abilities.push({ t: "activated", costs: [{ p: "tapOthers", f: { types: ["creature"], who: "you", other: true }, n: 1 }], sorcery: true, effects: [{ k: "counters", on: { r: "self" }, kind: "charge", n: { a: "stat", stat: "power", of: { r: "paid" } } }], targets: [], text: "Tap another untapped creature you control: Put charge counters equal to its power on ~." });
    return true;
  }
  if (/^Start your engines!$/i.test(s)) {
    def.keywords.push("start your engines");
    return true;
  }
  if (/^Exploit$/.test(s)) {
    def.abilities.push(trigger(s, { on: "enters", self: true, effects: [{ k: "exploit" }] }));
    return true;
  }
  if (/^Jump-start$/.test(s)) {
    def.alt.push({ kind: "flashback", cost: parseCost(def.manaCost), extra: [{ p: "discard", n: 1 }] });
    return true;
  }
  if (/^Undaunted$/.test(s)) {
    def.cheaper = { a: "opponents" };
    return true;
  }
  if (/^(?:Job select|For Mirrodin!)$/.test(s)) {
    const token: TokenSpec = /^Job/.test(s) ? { name: "Hero", types: ["creature"], subs: ["Hero"], colors: [], power: 1, toughness: 1, keywords: [] } : { name: "Rebel", types: ["creature"], subs: ["Rebel"], colors: ["R"], power: 2, toughness: 2, keywords: [] };
    def.abilities.push(trigger(s, { on: "enters", self: true, effects: [{ k: "token", who: "you", n: 1, token }, { k: "attach", what: { r: "self" }, to: { r: "it" } }] }));
    return true;
  }
  if (/^(?:Daybound|Nightbound|Rebound|Aftermath)$/.test(s)) {
    def.keywords.push(s.toLowerCase());
    return true;
  }
  if ((m = s.match(new RegExp(`^${manaCostText}: Level (\\d+)$`)))) {
    const level = Number(m[2]);
    def.abilities.push({ t: "activated", costs: mana(m[1]), sorcery: true, if: { c: "amount", l: { a: "counters", of: { r: "self" }, kind: "level" }, n: { op: "=", n: level - 2 } }, effects: [{ k: "levelUp", n: level }], targets: [], text: s });
    return true;
  }
  if ((m = s.match(new RegExp(`^Unearth ${manaCostText}$`)))) {
    def.abilities.push({ t: "activated", from: "graveyard", costs: mana(m[1]), sorcery: true, effects: [{ k: "return", what: { r: "self" }, to: "battlefield", haste: true, until: "end" }], targets: [], text: s });
    return true;
  }
  if ((m = s.match(new RegExp(`^(Embalm|Eternalize|Encore)(?: |—)${manaCostText}(?:, Discard a card)?$`)))) {
    def.abilities.push({ t: "activated", from: "graveyard", costs: [...mana(m[2]), { p: "exileSelf" }], sorcery: true, effects: [{ k: "copyToken", who: "you", n: m[1] === "Encore" ? { a: "opponents" } : 1, of: { r: "self" }, haste: m[1] === "Encore" ? true : undefined, until: m[1] === "Encore" ? "end" : undefined }], targets: [], text: s });
    return true;
  }
  if ((m = s.match(new RegExp(`^(?:Monstrosity|Adapt|Level up|Outlast|Scavenge)`)))) return false;
  if ((m = s.match(/^Ward(?: |—)(.+)$/))) {
    const costs = parseCosts(m[1], on());
    if (!costs) return false;
    def.keywords.push(`ward ${m[1].replace(/\.$/, "")}`);
    return true;
  }
  if ((m = s.match(new RegExp(`^Cumulative upkeep(?: |—)${manaCostText}$`)))) {
    def.abilities.push(trigger(s, { on: "upkeep", who: "you", effects: [{ k: "cumulative", cost: parseCost(m[1]) }] }));
    return true;
  }
  if ((m = s.match(/^Hideaway (\d+)$/))) {
    def.abilities.push(trigger(s, { on: "enters", self: true, effects: [{ k: "hideaway", n: Number(m[1]) }] }));
    return true;
  }
  if (/^Riot$/.test(s)) {
    def.keywords.push("riot");
    return true;
  }
  if ((m = s.match(/^Partner(?: with .+)?$|^(?:Friends forever|Choose a Background|Doctor's companion|Companion —.+|Partner—.+)$/))) return true;
  if ((m = s.match(/^(Annihilator|Toxic|Afterlife|Fabricate|Rampage|Bushido|Mobilize|Modular|Crew|Vanishing|Fading|Ripple|Renown|Afflict|Backup|Casualty|Bloodthirst|Devour|Dredge|Firebending) (\d+)$/))) return number(m[1], Number(m[2]), def, s);
  if ((m = s.match(/^Devoid$/))) {
    def.colors = [];
    return true;
  }
  if (/^Split second$/i.test(s)) {
    def.keywords.push("split second");
    return true;
  }
  if ((m = s.match(new RegExp(`^(?:Flying, )?([Pp]rotection from .+)$`)))) {
    const kws = m[1].replace(/^P/, "p").split(/, (?=protection)| and from /).map((k) => kwList(k.startsWith("protection") ? k : `protection from ${k}`)?.[0]);
    const more = /^Flying/.test(s) ? ["flying"] : [];
    if (!kws.every((k): k is string => k !== undefined)) return false;
    def.keywords.push(...more, ...kws);
    return true;
  }
  const kws = kwList(s);
  if (kws) {
    def.keywords.push(...kws);
    return true;
  }
  // "Trample, firebending 4, haste": each on its own.
  const parts = s.split(", ");
  if (parts.length > 1 && !/[.:—]/.test(s)) {
    const trial: CardDef = { ...def, keywords: [], abilities: [], alt: [], enters: { ...def.enters } };
    if (parts.every((p) => readKeywords(p[0].toUpperCase() + p.slice(1), trial, on))) {
      def.keywords.push(...trial.keywords);
      def.abilities.push(...trial.abilities);
      def.alt.push(...trial.alt);
      def.enters = trial.enters;
      return true;
    }
  }
  return false;
}

const trigger = (text: string, t: Omit<Trigger, "t" | "text" | "targets"> & { targets?: Trigger["targets"] }): Trigger => ({ t: "trigger", text, targets: [], ...t });

function number(name: string, n: number, def: CardDef, text: string): boolean {
  if (name === "Annihilator") def.abilities.push(trigger(text, { on: "attacks", self: true, effects: [{ k: "sacrifice", who: "defending", f: { types: ["permanent"] }, n }] }));
  else if (name === "Toxic") def.keywords.push(`toxic ${n}`);
  else if (name === "Afterlife") def.abilities.push(trigger(text, { on: "dies", self: true, effects: [{ k: "token", who: "you", n, token: { name: "Spirit", types: ["creature"], subs: ["Spirit"], colors: ["W", "B"], power: 1, toughness: 1, keywords: ["flying"] } }] }));
  else if (name === "Fabricate") def.abilities.push(trigger(text, { on: "enters", self: true, effects: [{ k: "counters", on: { r: "self" }, kind: "+1/+1", n }] }));
  else if (name === "Bushido") def.abilities.push(...(["blocks", "blocked"] as const).map((on) => trigger(text, { on, self: true, effects: [{ k: "pump", what: { r: "self" }, p: n, t: n, kws: [] }] })));
  else if (name === "Mobilize") def.abilities.push(trigger(text, { on: "attacks", self: true, effects: [{ k: "token", who: "you", n, tapped: true, attacking: true, token: { name: "Warrior", types: ["creature"], subs: ["Warrior"], colors: ["R"], power: 1, toughness: 1, keywords: [] } }, { k: "delayed", when: "end", do: [{ k: "sacrificeIt", what: { r: "it" } }] }] }));
  else if (name === "Firebending") def.abilities.push(trigger(text, { on: "attacks", self: true, effects: [{ k: "mana", who: "you", units: [["R"]], n, lasts: true }] }));
  else if (name === "Bloodthirst") (def.enters.counters ??= []).push({ kind: "+1/+1", n: { a: "math", op: "*", l: { a: "math", op: "half", l: { a: "turn", what: "lost", who: "opps", most: true }, r: 2 }, r: n } });
  else if (name === "Modular") (def.enters.counters ??= []).push({ kind: "+1/+1", n });
  else if (name === "Afflict") def.abilities.push(trigger(text, { on: "blocked", self: true, effects: [{ k: "life", who: "defending", n, lose: true }] }));
  else if (name === "Renown") def.abilities.push(trigger(text, { on: "combatDamage", self: true, if: { c: "amount", l: { a: "counters", of: { r: "self" }, kind: "renown" }, n: { op: "=", n: 0 } }, effects: [{ k: "counters", on: { r: "self" }, kind: "+1/+1", n }, { k: "counters", on: { r: "self" }, kind: "renown", n: 1 }] }));
  else return false;
  return true;
}

type Spelled = Omit<Trigger, "t" | "text" | "targets"> & { targets?: Trigger["targets"] };

/** Keywords that are really triggered abilities, spelled out. */
const SPELLED = new Map<string, Trigger[]>();
{
  const you: Filter = { types: ["creature"], who: "you" };
  const add = (kw: string, t: Spelled) => SPELLED.set(kw, [...(SPELLED.get(kw) ?? []), trigger(kw[0].toUpperCase() + kw.slice(1), t)]);
  add("prowess", { on: "cast", who: "you", f: { not: ["creature"] }, effects: [{ k: "pump", what: { r: "self" }, p: 1, t: 1, kws: [] }] });
  add("exalted", { on: "attacks", nth: -1, f: you, effects: [{ k: "pump", what: { r: "that" }, p: 1, t: 1, kws: [] }] });
  add("battle cry", { on: "attacks", self: true, effects: [{ k: "pump", what: { r: "all", f: { ...you, attacking: true, other: true } }, p: 1, t: 0, kws: [] }] });
  add("undying", { on: "dies", self: true, if: { c: "amount", l: { a: "counters", of: { r: "self" }, kind: "+1/+1" }, n: { op: "=", n: 0 } }, effects: [{ k: "return", what: { r: "self" }, to: "battlefield" }, { k: "counters", on: { r: "self" }, kind: "+1/+1", n: 1 }] });
  add("persist", { on: "dies", self: true, if: { c: "amount", l: { a: "counters", of: { r: "self" }, kind: "-1/-1" }, n: { op: "=", n: 0 } }, effects: [{ k: "return", what: { r: "self" }, to: "battlefield" }, { k: "counters", on: { r: "self" }, kind: "-1/-1", n: 1 }] });
  add("extort", { on: "cast", who: "you", effects: [{ k: "may", cost: [{ p: "mana", cost: { generic: 0, pips: [{ of: ["W", "B"] }], x: 0 } }], do: [], then: [{ k: "life", who: "opps", n: 1, lose: true }, { k: "life", who: "you", n: { a: "opponents" } }], why: "Pay {W/B} for extort" }] });
  add("evolve", { on: "enters", f: { ...you, other: true, power: { op: ">=", n: { a: "math", op: "+", l: { a: "stat", stat: "power", of: { r: "self" } }, r: 1 } } }, effects: [{ k: "counters", on: { r: "self" }, kind: "+1/+1", n: 1 }] });
  add("mentor", { on: "attacks", self: true, targets: [{ f: { ...you, attacking: true, power: { op: "<=", n: { a: "math", op: "+", l: { a: "stat", stat: "power", of: { r: "self" } }, r: -1 } } }, zone: "battlefield", min: 0, max: 1, text: "target attacking creature with lesser power" }], effects: [{ k: "counters", on: { r: "target", i: 0 }, kind: "+1/+1", n: 1 }] });
  add("training", { on: "attacks", self: true, if: { c: "controls", who: "you", f: { ...you, attacking: true, other: true, power: { op: ">=", n: { a: "math", op: "+", l: { a: "stat", stat: "power", of: { r: "self" } }, r: 1 } } }, n: { op: ">=", n: 1 } }, effects: [{ k: "counters", on: { r: "self" }, kind: "+1/+1", n: 1 }] });
  add("melee", { on: "attacks", self: true, effects: [{ k: "pump", what: { r: "self" }, p: 1, t: 1, kws: [] }] });
  add("myriad", { on: "attacks", self: true, effects: [{ k: "copyToken", who: "you", n: { a: "math", op: "+", l: { a: "opponents" }, r: -1 }, of: { r: "self" }, until: "end", tapped: true }] });
  add("cascade", { on: "cast", self: true, who: "you", effects: [{ k: "cascade" }] });
  add("storm", { on: "cast", self: true, who: "you", effects: [{ k: "storm" }] });
  add("living weapon", { on: "enters", self: true, effects: [{ k: "token", who: "you", n: 1, token: { name: "Phyrexian Germ", types: ["creature"], subs: ["Phyrexian", "Germ"], colors: ["B"], power: 0, toughness: 0, keywords: [] } }, { k: "attach", what: { r: "self" }, to: { r: "it" } }] });
  add("dethrone", { on: "attacks", self: true, if: { c: "mostLife" }, effects: [{ k: "counters", on: { r: "self" }, kind: "+1/+1", n: 1 }] });
}

/** What a keyword does by going off, or nothing when it isn't that kind of keyword. */
export function keywordTriggers(kw: string): Trigger[] | undefined {
  const known = SPELLED.get(kw);
  if (known) return known;
  const n = kw.match(/^(annihilator|afterlife|mobilize|firebending) (\d+)$/);
  if (!n) return undefined;
  const def = { abilities: [], keywords: [] as string[], enters: {} } as unknown as CardDef;
  number(n[1][0].toUpperCase() + n[1].slice(1), Number(n[2]), def, kw[0].toUpperCase() + kw.slice(1));
  const made = def.abilities.filter((x): x is Trigger => x.t === "trigger");
  SPELLED.set(kw, made);
  return made;
}
function spellOut(def: CardDef) {
  for (const kw of new Set(def.keywords)) def.abilities.push(...(keywordTriggers(kw) ?? []));
}

// --- Whole cards -------------------------------------------------------------------------------

const EVENT_COMMA = /, /g;

/** Reads one ability line onto the card. Returns what couldn't be read. */
function readLine(line: string, bullets: string[], def: CardDef): string[] {
  const self = { types: def.types, subs: def.subs };
  const fresh = (): Reading => ({ targets: [], it: null, that: null, self });
  const spell = def.types.includes("instant") || def.types.includes("sorcery");
  // Ability words have no rules meaning: "Landfall — Whenever...".
  const exhaust = /^Exhaust — /.test(line.trim());
  const s = line.trim().replace(/^(?!Choose|Max speed|Equip|Ward|Kicker|Escape|Flashback|Cycling|Evoke|Overload|Partner|Companion|Echo|Morph|Megamorph|Disguise|Squad|Whenever|When|At|If|As|[IV, ]+ — )[A-Z][\w'’ !?,.-]*? — (?=[A-Z~{])/, "");
  if (!s) return [];
  let m: RegExpMatchArray | null;

  // Sagas: "I, II — effect".
  if ((m = s.match(/^((?:[IVX]+(?:, )?)+) — (.+)$/))) {
    const chapters = m[1].split(", ").map((r) => ["I", "II", "III", "IV", "V", "VI", "VII"].indexOf(r) + 1);
    def.chapters = Math.max(def.chapters ?? 0, ...chapters);
    const on = fresh();
    const read = bullets.length > 0 ? parseModes(m[2], bullets, fresh) : null;
    const body = read ? { effects: [read.effect], unread: read.unread } : parseEffects(m[2].replace(/^[A-Z][\w' ]+ — /, ""), on);
    for (const nth of chapters) def.abilities.push(trigger(m[2], { on: "chapter", self: true, nth, effects: body.effects, targets: on.targets }));
    return body.unread;
  }

  // Sieges: what it does depends on what was chosen.
  if ((m = s.match(/^As ~ enters, choose ([\w' ]+?) or ([\w' ]+?)\.?$/)) && bullets.length === 2) {
    def.enters.pick = [m[1], m[2]];
    return bullets.flatMap((b) => {
      const one = b.replace(/^•\s*/, "").match(/^([\w' ]+?) — (.+)$/);
      if (!one) return [b];
      const inner: CardDef = { ...def, abilities: [], keywords: [], unread: [] };
      const left = readLine(one[2], [], inner);
      const chosen: Cond = { c: "picked", name: one[1] };
      for (const x of inner.abilities) def.abilities.push({ ...x, if: x.if ? { c: "and", of: [chosen, x.if] } : chosen });
      if (inner.keywords.length > 0) def.abilities.push({ t: "static", s: "kw", to: "self", kws: inner.keywords, if: chosen, text: one[2] });
      return left;
    });
  }

  // Only at top speed.
  if ((m = s.match(/^Max speed — (.+)$/))) {
    const inner: CardDef = { ...def, abilities: [], keywords: [], unread: [] };
    const left = readLine(m[1], bullets, inner);
    const flat: Cond = { c: "amount", l: { a: "mark", kind: "speed", who: "you" }, n: { op: ">=", n: 4 } };
    for (const x of inner.abilities) def.abilities.push({ ...x, if: x.if ? { c: "and", of: [flat, x.if] } : flat });
    if (inner.keywords.length > 0) def.abilities.push({ t: "static", s: "kw", to: "self", kws: inner.keywords, if: flat, text: s });
    return left;
  }

  // Spacecraft: what it has once there's enough charge on it.
  if ((m = s.match(/^(\d+)\+ \| (.+)$/))) {
    const inner: CardDef = { ...def, abilities: [], keywords: [], unread: [] };
    const left = readLine(m[2], bullets, inner);
    const charged: Cond = { c: "amount", l: { a: "counters", of: { r: "self" }, kind: "charge" }, n: { op: ">=", n: Number(m[1]) } };
    for (const x of inner.abilities) def.abilities.push({ ...x, if: x.if ? { c: "and", of: [charged, x.if] } : charged });
    if (inner.keywords.length > 0) def.abilities.push({ t: "static", s: "kw", to: "self", kws: inner.keywords, if: charged, text: s });
    if (def.subs.includes("Spacecraft") && def.power !== undefined) {
      // The last of its levels is the one that makes it a creature.
      def.abilities = def.abilities.filter((x) => !(x.t === "static" && x.text === "charged"));
      def.abilities.push({ t: "static", s: "setPT", to: "self", p: def.power, t2: def.toughness ?? 0, types: ["creature"], if: charged, text: "charged" });
    }
    return left;
  }

  if (readKeywords(s, def, fresh)) return [];

  if ((m = s.match(/^As ~ transforms into ~, (.+)$/i))) return readLine(`When ~ transforms into ~, ${m[1]}`, bullets, def);
  if (/^A deck with this commander has no maximum deck size\.?$|^Compleated$/i.test(s)) return [];
  if ((m = s.match(/^Each (.+? cards?) in your graveyard has escape\. The escape cost is equal to the card's mana cost plus exile (\w+) other cards from your graveyard\.?$/i))) {
    const n = parseNoun(m[1]);
    if (!n) return [s];
    def.abilities.push({ t: "static", s: "alt", f: n.f, kind: "escape", extra: [{ p: "exileGrave", f: { other: true }, n: NUMBERS[m[2]] ?? 3 }], text: s });
    return [];
  }
  if ((m = s.match(/^You may play lands and cast spells from the top of your library\. If you cast a spell this way, pay life equal to its mana value rather than pay its mana cost\.?$/i))) {
    def.abilities.push({ t: "static", s: "playTop", life: true, text: s });
    return [];
  }

  // How it enters.
  const entersOk = readEnters(s, def, fresh);
  if (entersOk) return [];

  // Planeswalker abilities.
  if (def.types.includes("planeswalker") && (m = s.match(/^\[?([+-]?)(\d+|X)\]?: (.+)$/))) {
    const on = fresh();
    const read = bullets.length > 0 ? parseModes(m[3], bullets, fresh) : null;
    const body = read ? { effects: [read.effect], unread: read.unread } : parseEffects(m[3], on);
    def.abilities.push({ t: "activated", costs: [{ p: "loyalty", n: m[2] === "X" ? { a: "x" } : Number(m[2]), sign: m[1] === "-" ? -1 : 1 }], effects: body.effects, targets: on.targets, sorcery: true, loyalty: true, text: s });
    return body.unread;
  }

  // Costs and options for casting it.
  if ((m = s.match(/^As an additional cost to cast ~, (.+)$/i))) {
    const options = m[1].replace(/\.$/, "").split(/ or (?=pay |sacrifice |discard )/i);
    const costs = parseCosts(options[0], fresh());
    if (costs && options.length === 1) {
      def.extraCosts.push(...costs);
      return [];
    }
    // "sacrifice a creature or pay {3}": the mana half is always possible.
    const other = options[1] && parseCosts(options[1], fresh());
    if (other) {
      def.extraCosts.push(...other);
      return [];
    }
    return [s];
  }
  if ((m = s.match(/^If you control a commander, you may cast ~ without paying its mana cost\.?$/i))) {
    def.alt.push({ kind: "free", cost: parseCost(""), if: { c: "controls", who: "you", f: { commander: true }, n: { op: ">=", n: 1 } } });
    return [];
  }
  if ((m = s.match(/^You may (pay .+?|discard .+?|return .+?|exile .+?|sacrifice .+?) rather than pay ~'s mana cost\.?$/i)) || (m = s.match(/^If it's not your turn, you may (.+?) rather than pay ~'s mana cost\.?$/i))) {
    const costs = parseCosts(m[1].replace(/^exile an? (\w+) card from your hand$/i, "discard a $1 card"), fresh());
    if (!costs) return [s];
    const mana = costs.find((c) => c.p === "mana");
    def.alt.push({ kind: "free", cost: mana?.p === "mana" ? mana.cost : parseCost(""), extra: costs.filter((c) => c.p !== "mana"), if: /not your turn/i.test(s) ? { c: "not", of: { c: "yourTurn" } } : undefined });
    return [];
  }
  if ((m = s.match(/^~ costs \{(\d+)\} less to cast(?: for each (.+?)|, where .+| if (.+))?\.?$/i)) || (m = s.match(/^~ costs \{(X)\} less to cast, where X is (.+?)\.?$/i))) {
    const by = m[1] === "X" ? 1 : Number(m[1]);
    const count = m[2] ? (m[1] === "X" ? parseAmount(m[2], { ...fresh(), it: { r: "self" } }) : parseCount(m[2], { ...fresh(), it: { r: "self" } })) : null;
    if (m[3] || !count) return [s];
    def.cheaper = by === 1 ? count : { a: "math", op: "*", l: count, r: by };
    return [];
  }
  if (/^~ can be your commander\.?$|^A deck can have any number of cards named ~\.?$|^(?:~ is the chosen type in addition to its other types|~ is every creature type)\.?$|^You may cast ~ as though it had flash/i.test(s)) {
    if (/as though it had flash/i.test(s)) def.keywords.push("flash");
    return [];
  }

  if (/^Whenever you tap a permanent for \{C\}, add an additional \{C\}\.?$/i.test(s)) {
    def.abilities.push({ t: "static", s: "moreMana", f: { who: "you" }, units: [["C"]], makes: "C", text: s });
    return [];
  }
  if ((m = s.match(/^Whenever (?:enchanted land|enchanted Forest|enchanted permanent) is tapped for mana, its controller adds (?:an additional )?(.+?)\.?$/i))) {
    const made = parseMana(m[1].replace(/^one mana of/, "one mana of"), fresh());
    if (made?.k === "mana") {
      def.abilities.push({ t: "static", s: "moreMana", host: true, units: made.units, text: s });
      return [];
    }
  }
  if ((m = s.match(/^Whenever you tap (?:a|an) (.+?) for mana, add (?:an additional )?(\{\w\}|one mana of any type that (?:land|permanent) produced)\.?$/i))) {
    const n = parseNoun(m[1]);
    if (n) {
      def.abilities.push({ t: "static", s: "moreMana", f: { ...n.f, who: "you" }, units: /^\{/.test(m[2]) ? [[m[2][1] as Mana]] : [["W", "U", "B", "R", "G", "C"]], text: s });
      return [];
    }
  }

  // Triggered abilities. The first comma may belong to the event, so later ones are tried too.
  if (/^(?:When|Whenever|At) /.test(s)) {
    const body = s.replace(/^(?:When|Whenever|At) /, "");
    for (const comma of body.matchAll(EVENT_COMMA)) {
      const heads = parseTrigger(body.slice(0, comma.index));
      if (!heads) continue;
      const unread: string[] = [];
      let rest = body.slice(comma.index! + 2);
      for (const [i, head] of heads.entries()) {
        const on = fresh();
        on.it = head.it ?? null;
        on.that = head.that ?? null;
        let what = rest;
        let once: true | undefined;
        what = what.replace(/ ?(?:~|This ability) triggers only once each turn\.?/i, () => ((once = true), "")).replace(/ ?Do this only once each turn\.?/i, () => ((once = true), ""));
        let cond: Cond | undefined;
        // Eminence: the same ability works from the command zone too.
        let eminent = false;
        what = what.replace(/^if ~ is in the command zone or on the battlefield, /i, () => ((eminent = true), ""));
        let home = false;
        what = what.replace(/^if ~ is in the command zone, /i, () => ((home = true), ""));
        const gate = what.match(/^if (.+?), (.+)$/i);
        if (gate && !/\binstead\b/.test(gate[2].split(".")[0])) {
          const c = parseCond(gate[1], on);
          if (c) {
            cond = c;
            what = gate[2];
          }
        }
        const modal = bullets.length > 0 ? parseModes(what, bullets, () => ({ ...fresh(), it: head.it ?? null, that: head.that ?? null })) : null;
        const read = modal ? { effects: [modal.effect], unread: modal.unread } : parseEffects(what[0].toUpperCase() + what.slice(1), on);
        const { it: _it, that: _that, ...bare } = head;
        void _it;
        void _that;
        if (bare.if) cond = cond ? { c: "and", of: [bare.if, cond] } : bare.if;
        def.abilities.push({ t: "trigger", ...bare, once: once ?? bare.once, if: cond, effects: read.effects, targets: on.targets, text: s });
        if (home) (def.abilities[def.abilities.length - 1] as Trigger).from = "command";
        if (eminent) def.abilities.push({ ...(def.abilities[def.abilities.length - 1] as Trigger), from: "command" });
        if (i === 0) unread.push(...read.unread);
        rest = body.slice(comma.index! + 2);
      }
      return unread;
    }
    return [s];
  }

  // Activated abilities: "cost: effect".
  if ((m = s.match(/^([^:"]+): (.+)$/))) {
    const on = fresh();
    const costs = parseCosts(m[1], on);
    if (costs) {
      on.it = costs.some((c) => c.p === "sac") ? { r: "it" } : null;
      let what = m[2];
      const ability: Activated = { t: "activated", costs, effects: [], targets: on.targets, text: s, single: exhaust || undefined };
      what = what
        .replace(/ ?Activate only as a sorcery(?: and only once each turn)?\.?/i, (x) => ((ability.sorcery = true), void (/once/.test(x) && (ability.once = true)), ""))
        .replace(/ ?Activate only once each turn\.?/i, () => ((ability.once = true), ""))
        .replace(/ ?Activate only during your turn(?:, before attackers are declared)?\.?/i, () => ((ability.if = { c: "yourTurn" }), ""))
        .replace(/ ?Activate only if ([^.]+)\.?/i, (x, c: string) => {
          const cond = parseCond(c, on);
          if (!cond) return x;
          ability.if = cond;
          return "";
        })
        .replace(/ ?~ costs? \{\d+\} less to activate for each [^.]+\.?| ?This ability costs? \{\d+\} less to activate for each [^.]+\.?/i, "");
      const modal = bullets.length > 0 ? parseModes(what, bullets, fresh) : null;
      const add = what.match(/^Add ([^.]+)\.?(.*)$/);
      const made = add && parseMana(add[1], on);
      const read = modal ? { effects: [modal.effect], unread: modal.unread } : made ? { effects: [made], unread: [] as string[] } : parseEffects(what, on);
      if (made && add![2].trim()) {
        const more = parseEffects(add![2].trim(), on);
        read.effects.push(...more.effects.filter((e) => e.k !== "byHand"));
      }
      ability.effects = read.effects;
      if (read.effects.some((e) => e.k === "mana") && on.targets.length === 0) ability.mana = true;
      def.abilities.push(ability);
      return read.unread;
    }
    if (!spell) return [s];
  }

  // Statics on permanents (and "can't be countered" on spells).
  if (!spell || /can't be countered/i.test(s)) {
    const make = (text: string): Inner | null => {
      const inner: CardDef = { ...def, abilities: [], keywords: [], unread: [] };
      const left = readLine(normalizeInner(text), [], inner);
      return left.length === 0 && inner.abilities.length + inner.keywords.length > 0 ? { abilities: inner.abilities, kws: inner.keywords } : null;
    };
    // Full stops inside quotes don't end the sentence.
    const quotes: string[] = [];
    const sentences = s.replace(/"([^"]*)"/g, (_m, q: string) => (quotes.push(q), `"⟦${quotes.length - 1}⟧"`)).split(/(?<=\.)\s+(?=[A-Z~])/).map((one) => one.replace(/⟦(\d+)⟧/g, (_m, i: string) => quotes[Number(i)]));
    const out: Static[] = [];
    const missed: string[] = [];
    for (const one of sentences) {
      const before = out[out.length - 1];
      if (before?.s === "playGrave" && /^If (?:a spell|that spell|a card|a permanent spell|it) cast this way would be put into your graveyard, exile it instead\.?$|^If a spell cast this way would be put into your graveyard, exile it instead\.?$/i.test(one)) {
        before.exile = true;
        continue;
      }
      if (/^This effect reduces only the amount of colored mana you pay\.?$|^(?:This|The) (?:effect|ability) doesn't .+$/i.test(one)) continue;
      const read = parseStatic(one, { ...fresh(), it: { r: "self" } }, make);
      if (read) out.push(...read);
      else if (!/^(?:It's still a land|They're still lands|Damage can't be prevented this turn)\.?$/.test(one)) missed.push(one);
    }
    def.abilities.push(...out);
    if (missed.length === 0 || !spell) return missed;
  }

  // Instants and sorceries.
  const on: Reading = { targets: def.targets, it: null, that: null, self };
  if (bullets.length > 0) {
    const read = parseModes(s, bullets, fresh);
    if (read) {
      def.effects.push(read.effect);
      return read.unread;
    }
  }
  const read = parseEffects(s, on);
  def.effects.push(...read.effects);
  return read.unread;
}

/** An ability given in quotes: "It gains "Whenever this creature attacks..."". */
reader.inner = (text) => {
  const def: CardDef = { ...definition(FACE_DOWN), types: ["creature"], subs: [], abilities: [], keywords: [], unread: [], alt: [], enters: {}, effects: [], targets: [], extraCosts: [] };
  const left = readLine(normalizeInner(text), [], def);
  return left.length === 0 && def.abilities.length > 0 && def.keywords.length === 0 ? def.abilities : null;
};

const normalizeInner = (text: string) => text.replace(/\b[Tt]his (?:creature|permanent|artifact|enchantment|land|token)\b/g, "~");

function readEnters(s: string, def: CardDef, fresh: () => Reading): boolean {
  let m: RegExpMatchArray | null;
  const e = def.enters;
  const line = s.replace(/\.$/, "");
  if (/^~ enters tapped$/i.test(line)) {
    e.tapped = true;
    return true;
  }
  if ((m = line.match(/^~ enters tapped unless (.+)$/i))) {
    const c = parseCond(m[1], fresh());
    e.tapped = true;
    if (c) e.unless = c;
    // "unless a player has 13 or less life" and the rarer ones just enter tapped.
    return true;
  }
  if ((m = line.match(/^(?:As ~ enters, you may (?:pay (\d+) life|reveal .+? from your hand)\. If you don't, (?:it|~) enters tapped)$/i))) {
    e.tapped = true;
    if (m[1]) e.payLife = Number(m[1]);
    else e.unless = { c: "yourTurn" };
    return true;
  }
  if ((m = line.match(/^~ enters (tapped )?with (.+?) ([+-]1\/[+-]1|\w+) counters? on it(?: for each (.+)|,? where X is (.+)| equal to (.+))?$/i))) {
    const on: Reading = { ...fresh(), it: { r: "self" } };
    if (m[5]) {
      const x = parseAmount(m[5], on);
      if (!x) return false;
      on.x = x;
    }
    let n: Amount | null = /number of/i.test(m[2]) ? (m[6] ? parseAmount(m[6], on) : null) : parseNumber(m[2].replace(/^an additional$/i, "one"), on);
    if (n !== null && m[4]) {
      const count = parseCount(m[4], on);
      if (!count) return false;
      n = n === 1 ? count : { a: "math", op: "*", l: count, r: n as number };
    }
    if (n === null) return false;
    (e.counters ??= []).push({ kind: m[3].toLowerCase(), n });
    if (m[1]) e.tapped = true;
    return true;
  }
  if ((m = line.match(/^You may have ~ enter as a copy of (?:any|a|an) (.+?)(?: on the battlefield)?(?:, except (.+))?$/i))) {
    const n = parseNoun(m[1]);
    if (!n || n.zone === "graveyard") return false;
    e.copy = { f: n.f, types: /artifact in addition/.test(m[2] ?? "") ? ["artifact"] : undefined, haste: /haste/.test(m[2] ?? "") ? true : undefined };
    return true;
  }
  if ((m = line.match(/^As ~ enters, choose (?:a|an) (creature type|color)(?: other than \w+)?$/i))) {
    e.choose = m[1] === "color" ? "color" : "type";
    return true;
  }
  return false;
}

const cache = new Map<string, CardDef>();

/** What a card does at the table. Read once per card and kept. */
export function compileCard(card: CardInput): CardDef {
  const known = cache.get(card.name);
  if (known) return known;
  const front = card.name.split(" // ")[0];
  const faces = card.oracleText.split("\n—\n");
  const lines = card.typeLine.split(" // ");
  // Split and room cards print both halves on one side; only the first half is played.
  const def = compileFace(card.name, front, lines[0], faces[0] ?? "", (card.manaCost ?? "").split(" // ")[0], card);
  const other = card.name.split(" // ")[1];
  if (lines[1] && other && !/^(?:art_series|reversible)/.test(card.layout)) {
    const turns = /^(?:transform|modal_dfc|meld|flip)$/.test(card.layout);
    // A face with no text leaves only one piece of text; it's the back's when the front's is a vanilla body.
    const text = faces[1] ?? "";
    const back = compileFace(`${card.name}#back`, other, lines[1], text, card.back?.manaCost ?? "", {
      ...card, power: card.back?.power, toughness: card.back?.toughness, loyalty: card.back?.loyalty, imageUrl: turns && card.layout !== "flip" ? card.imageUrl?.replace("/front/", "/back/") : card.imageUrl,
    });
    if (!turns || card.layout === "modal_dfc") back.cmc = back.cost ? back.cost.generic + back.cost.pips.length : 0;
    cache.set(back.key, back);
    if (back.types.includes("land")) def.back = back;
    else if (card.layout === "modal_dfc" || !turns) def.half = back.key;
    if (card.layout === "transform" || card.layout === "flip") {
      def.other = back.key;
      back.other = def.key;
    }
    def.unread.push(...back.unread.map((line) => `${other}: ${line}`));
  }
  cache.set(def.key, def);
  return def;
}

/** The same card with something changed about it, for "a copy, except it's a 4/4 black Zombie". */
export function compileCopy(of: CardDef, x: Except): CardDef {
  const key = `copy:${of.key}:${JSON.stringify(x)}`;
  const known = cache.get(key);
  if (known) return known;
  const types = x.only && x.types ? x.types : [...new Set([...of.types, ...(x.types ?? [])])];
  const subs = x.only && x.subs ? x.subs : [...new Set([...of.subs, ...(x.subs ?? [])])];
  const supers = x.notLegendary ? of.supers.filter((s) => s !== "legendary") : of.supers;
  const extra = { ...of, abilities: [] as Ability[], keywords: x.kws ?? [] };
  spellOut(extra);
  const cap = (s: string) => s[0].toUpperCase() + s.slice(1);
  const def: CardDef = {
    ...of, key, types, subs, supers,
    typeLine: `${[...supers, ...types].map(cap).join(" ")}${subs.length > 0 ? ` — ${subs.join(" ")}` : ""}`,
    colors: x.colors ? (x.only ? x.colors : [...new Set([...of.colors, ...x.colors])]) : of.colors,
    power: x.p ?? of.power, toughness: x.t ?? of.toughness,
    keywords: [...new Set([...of.keywords, ...(x.kws ?? [])])],
    abilities: [...of.abilities, ...extra.abilities, ...(x.abilities ?? [])],
  };
  cache.set(key, def);
  return def;
}

export const definition = (key: string): CardDef => {
  const def = cache.get(key) ?? (key === FACE_DOWN ? faceDown() : undefined);
  if (!def) throw new Error(`No card called ${key} at this table`);
  return def;
};

function compileFace(key: string, name: string, typeLine: string, oracle: string, manaCost: string, card: CardInput): CardDef {
  const { types, subs, supers } = typesOf(typeLine);
  const num = (v: string | undefined) => (v !== undefined && /^-?\d+$/.test(v) ? Number(v) : v !== undefined ? 0 : undefined);
  const isLand = types.includes("land");
  const def: CardDef = {
    key,
    name,
    image: card.imageUrl,
    layout: card.layout,
    typeLine,
    text: oracle,
    manaCost,
    cost: isLand || !manaCost ? null : parseCost(manaCost),
    cmc: card.cmc,
    colors: colorsOf(manaCost),
    identity: card.colorIdentity.filter((c): c is Color => "WUBRG".includes(c)),
    types,
    subs,
    supers,
    power: types.includes("creature") || subs.includes("Vehicle") || subs.includes("Spacecraft") ? num(card.power) : undefined,
    toughness: types.includes("creature") || subs.includes("Vehicle") || subs.includes("Spacecraft") ? num(card.toughness) : undefined,
    loyalty: types.includes("planeswalker") ? (num(card.loyalty) ?? 4) : undefined,
    keywords: [],
    abilities: [],
    effects: [],
    targets: [],
    extraCosts: [],
    alt: [],
    enters: {},
    unread: [],
  };
  for (const sub of subs) if (isLand && BASIC_MANA[sub]) def.abilities.push({ t: "activated", costs: [{ p: "tap" }], effects: [{ k: "mana", who: "you", units: [[BASIC_MANA[sub]]] }], targets: [], mana: true, text: `{T}: Add {${BASIC_MANA[sub]}}.` });
  readText(def, OVERRIDES[name] ?? oracle, name, typeLine);
  if (OVERRIDES[name]) def.text = oracle;
  spellOut(def);
  def.keywords = [...new Set(def.keywords)];
  return def;
}

function readText(def: CardDef, oracle: string, name: string, typeLine: string) {
  const text = normalize(oracle, name, typeLine);
  const lines = text.split("\n").map((l) => l.trim()).filter(Boolean);
  for (let i = 0; i < lines.length; i++) {
    const bullets: string[] = [];
    if (/(?:—|:|\.)$/.test(lines[i]) && lines[i + 1]?.startsWith("•")) while (lines[i + 1]?.startsWith("•")) bullets.push(lines[++i]);
    const line = bullets.length > 0 ? lines[i - bullets.length] : lines[i];
    if (line.startsWith("•")) continue;
    def.unread.push(...readLine(line, bullets, def));
  }
}

function faceDown(): CardDef {
  const def = compileFace(FACE_DOWN, "Face-down creature", "Creature", "", "", { name: FACE_DOWN, typeLine: "Creature", colorIdentity: [], layout: "facedown", oracleText: "", keywords: [], cmc: 0, power: "2", toughness: "2" });
  cache.set(FACE_DOWN, def);
  return def;
}

/** A token as a card of its own, so it's treated like any other permanent. */
export function compileToken(spec: TokenSpec, power: number | undefined, toughness: number | undefined): CardDef {
  const key = `token:${JSON.stringify([spec.name, spec.types, spec.subs, spec.colors, power, toughness, spec.keywords, spec.text])}`;
  const known = cache.get(key);
  if (known) return known;
  const typeLine = `${spec.legendary ? "Legendary " : ""}Token ${spec.types.map((t) => t[0].toUpperCase() + t.slice(1)).join(" ")}${spec.subs.length > 0 ? ` — ${spec.subs.join(" ")}` : ""}`;
  const words = [spec.keywords.map((k) => k[0].toUpperCase() + k.slice(1)).join(", "), spec.text].filter(Boolean).join("\n");
  const def: CardDef = {
    key,
    name: spec.name,
    layout: "token",
    typeLine,
    text: words,
    manaCost: "",
    cost: null,
    cmc: 0,
    colors: spec.colors,
    identity: spec.colors,
    types: spec.types,
    subs: spec.subs,
    supers: spec.legendary ? ["legendary", "token"] : ["token"],
    power,
    toughness,
    keywords: [],
    abilities: [],
    effects: [],
    targets: [],
    extraCosts: [],
    alt: [],
    enters: {},
    token: true,
    unread: [],
  };
  readText(def, words, spec.name, typeLine);
  spellOut(def);
  cache.set(key, def);
  return def;
}

/** Whether everything on the card is carried out by the engine. */
export const fullyRead = (def: CardDef) => def.unread.length === 0;

export { KEYWORDS, COLOR_WORDS, NUM, parseTrigger };
export type { Effect };
