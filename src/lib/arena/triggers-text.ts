// Reads the "when", "whenever" and "at" part of a triggered ability: which event
// sets it off, whose, and what "it" and "that player" mean in the rest.
import { parseCond } from "./conditions";
import { NUMBERS, parseNoun, type Reading } from "./nouns";
import type { Cond, EventKind, Filter, Trigger, Who, Zone } from "./types";

export type Head = Pick<Trigger, "on" | "self" | "host" | "f" | "who" | "nth" | "batch" | "from" | "once" | "kind" | "aims" | "came" | "notFrom" | "if"> & { that?: Who | null; it?: Reading["it"] };

const SELF = "(?:~|it)";

/** "a creature you control", "another Elf", "one or more creatures": who set it off. */
function trigNoun(text: string): { f: Filter; batch?: true } | null {
  let s = text.trim();
  const batch = /^one or more /i.test(s) ? (true as const) : undefined;
  s = s.replace(/^one or more /i, "");
  if (/^(?:~|it) or another /i.test(s)) {
    const n = parseNoun(s.replace(/^(?:~|it) or another /i, ""));
    return n && !n.zone ? { f: n.f, batch } : null;
  }
  const another = /^another /i.test(s) || /^other /i.test(s);
  s = s.replace(/^(?:a|an|another|other) /i, "");
  // "An equipped creature" is any of them; without the article it's the one this is on.
  const n = parseNoun(/^(?:equipped|enchanted)/i.test(s) && s !== text.trim() ? `a ${s}` : s);
  if (!n || n.zone || n.card || n.spell) return null;
  return { f: { ...n.f, ...(another ? { other: true as const } : {}) }, batch };
}

/** The "whenever ..." part as one or more events. */
export const parseTrigger = (text: string): Head[] | null => common(text.trim()) ?? rarer(text.trim());

function common(s: string): Head[] | null {
  let m: RegExpMatchArray | null;
  const it: Reading["it"] = { r: "that" };

  // Bowmasters: "~ enters and whenever an opponent draws a card".
  if ((m = s.match(/^(~ enters) and whenever (.+)$/i))) {
    const b = parseTrigger(m[2]);
    return b && [{ on: "enters", self: true }, ...b];
  }
  // "When ~ enters and whenever you gain life", "whenever A and whenever B".
  if ((m = s.match(/^(.+?),? (?:and|or) when(?:ever)? (.+)$/i))) {
    const a = parseTrigger(m[1]);
    const b = a && parseTrigger(m[2]);
    if (a && b) return [...a, ...b];
  }
  if ((m = s.match(/^(a player casts a spell) or (a creature attacks)$/i))) return [...(parseTrigger(m[1]) ?? []), ...(parseTrigger(m[2]) ?? [])];
  if (/^you create or sacrifice a token$/i.test(s)) return [{ on: "tokenMade", who: "you", it }, { on: "sacrifice", who: "you", f: { token: true }, it }];
  // Two events for one ability: "~ enters or attacks".
  if ((m = s.match(/^(.+?) (enters|attacks|dies|blocks|leaves the battlefield|deals combat damage to a player|becomes tapped)(?: the battlefield)? (?:or|and whenever it) (enters|attacks|dies|blocks|leaves the battlefield|deals combat damage to a player|becomes tapped|is put into a graveyard from the battlefield|becomes the target of a spell(?: or ability)?)$/i))) {
    const a = parseTrigger(`${m[1]} ${m[2]}`);
    const b = parseTrigger(`${m[1]} ${m[3]}`);
    return a && b && [...a, ...b];
  }
  if ((m = s.match(/^(?:~|it) enters and at the beginning of (your upkeep|combat on your turn|your end step)$/i))) {
    const b = parseTrigger(`the beginning of ${m[1]}`);
    return b && [{ on: "enters", self: true }, ...b];
  }

  if (new RegExp(`^${SELF} enters$`, "i").test(s)) return [{ on: "enters", self: true, it: { r: "self" } }];
  if (new RegExp(`^(?:${SELF} dies|${SELF} is put into (?:a|your) graveyard from the battlefield)$`, "i").test(s)) return [{ on: "dies", self: true, it: { r: "self" } }];
  if (new RegExp(`^${SELF} is put into a graveyard from anywhere$`, "i").test(s)) return [{ on: "grave", self: true, it: { r: "self" } }];
  if ((m = s.match(/^(one or more |an? )(.*?)cards? (?:is|are) put into your graveyard from (anywhere|your library|the battlefield)( other than the battlefield)?$/i))) {
    const n = m[2].trim() ? parseNoun(`${m[2].trim()} card`) : { f: {} };
    return n && [{ on: /library/.test(m[3]) ? "mill" : "grave", who: "you", f: n.f, batch: /one or more/i.test(m[1]) ? true : undefined, notFrom: m[4] ? "battlefield" : undefined, it }];
  }
  if (/^you(?:'ve)? put one or more \+1\/\+1 counters on ~$/i.test(s)) return [{ on: "counterAdded", self: true, batch: true, it: { r: "self" } }];
  if (new RegExp(`^${SELF} leaves the battlefield$`, "i").test(s)) return [{ on: "leaves", self: true, it: { r: "self" } }];
  if (new RegExp(`^${SELF} attacks(?: a player| an opponent| one of your opponents| the player with the most life(?: or tied for most life)?)?(?: while saddled)?$`, "i").test(s) && !/saddled/.test(s)) return [{ on: "attacks", self: true, that: "defending", it: { r: "self" }, ...(/most life/i.test(s) ? { if: { c: "mostLife" } as Cond } : {}) }];
  if (new RegExp(`^${SELF} blocks(?: a creature)?$`, "i").test(s)) return [{ on: "blocks", self: true, it }];
  if (new RegExp(`^${SELF} becomes blocked(?: by a creature)?$`, "i").test(s)) return [{ on: "blocked", self: true, it }];
  if (new RegExp(`^${SELF} attacks and isn't blocked$`, "i").test(s)) return [{ on: "unblocked", self: true, that: "defending", it: { r: "self" } }];
  if (new RegExp(`^${SELF} deals combat damage to (?:a player|an opponent|a player or planeswalker|a player or battle|one or more players)$`, "i").test(s)) return [{ on: "combatDamage", self: true, that: "that", it: { r: "self" } }];
  if (new RegExp(`^${SELF} deals (?:combat )?damage(?: to (?:a player|an opponent|a creature|any target))?$`, "i").test(s)) return [{ on: "damagePlayer", self: true, that: "that", it: { r: "self" } }];
  if (new RegExp(`^${SELF} is dealt damage$`, "i").test(s)) return [{ on: "damaged", self: true, it: { r: "self" } }];
  if (new RegExp(`^${SELF} becomes tapped$`, "i").test(s)) return [{ on: "tapped", self: true, it: { r: "self" } }];
  if (new RegExp(`^${SELF} becomes untapped$`, "i").test(s)) return [{ on: "untapped", self: true, it: { r: "self" } }];
  if (new RegExp(`^${SELF} becomes the target of a spell(?: or ability)?(?: an opponent controls)?$`, "i").test(s)) return [{ on: "targeted", self: true, who: /opponent/.test(s) ? "opps" : undefined, it: { r: "self" } }];
  if (/^you cast ~$/i.test(s)) return [{ on: "cast", self: true, who: "you" }];
  if (/^you're dealt combat damage$/i.test(s)) return [{ on: "combatDamage", who: "defending" }];
  if (/^you're dealt damage$/i.test(s)) return [{ on: "damagePlayer", who: "defending" }];

  // The creature an Aura or Equipment is on.
  if (/^equipped creature attacks$|^enchanted creature attacks$/i.test(s)) return [{ on: "attacks", host: true, that: "defending", it: { r: "host" } }];
  if (/^(?:equipped|enchanted) creature dies$/i.test(s)) return [{ on: "dies", host: true, it }];
  if (/^(?:equipped|enchanted) creature deals (?:combat )?damage to (?:a player|an opponent|a player or planeswalker)$/i.test(s)) return [{ on: "combatDamage", host: true, that: "that", it: { r: "host" } }];
  if (/^enchanted (?:land|forest|permanent) (?:is|becomes) tapped for mana$/i.test(s)) return [{ on: "tapMana", host: true, that: "that", it: { r: "host" } }];

  // Turns and steps.
  if ((m = s.match(/^(?:at )?the beginning of (your|each|each player's|each opponent's|each other player's|the|enchanted player's) (upkeep|draw step|end step|precombat main phase|first main phase|main phase|postcombat main phase|second main phase)$/i))) {
    const w = m[1].toLowerCase();
    const who: Who | undefined = w === "your" ? "you" : /opponent|other/.test(w) ? "opps" : undefined;
    const step = m[2].toLowerCase();
    const on: EventKind = step === "upkeep" ? "upkeep" : step === "draw step" ? "drawStep" : step === "end step" ? "end" : /post|second/.test(step) ? "main2" : "main";
    return [{ on, who, that: "active" }];
  }
  if (/^(?:at )?the beginning of combat on your turn$|^(?:at )?the beginning of your combat step$/i.test(s)) return [{ on: "combat", who: "you" }];
  if (/^(?:at )?the beginning of (?:each )?combat$|^(?:at )?the beginning of each combat$/i.test(s)) return [{ on: "combat", that: "active" }];
  if (/^(?:at )?the beginning of each of your main phases$/i.test(s)) return [{ on: "main", who: "you" }, { on: "main2", who: "you" }];

  // Casting.
  if ((m = s.match(/^(you|an opponent|a player|another player|any player|each opponent|one of your opponents) casts? (?:your|their) (first|second|third|fourth|fifth) (.*?) ?spell (?:each turn|in a turn)$/i))) {
    const kind = m[3].trim() ? parseNoun(`${m[3].trim()} spell`) : null;
    if (m[3].trim() && !kind) return null;
    const nth = ["first", "second", "third", "fourth", "fifth"].indexOf(m[2].toLowerCase()) + 1;
    return [{ on: "cast", who: /^you$/i.test(m[1]) ? "you" : /opponent|another/i.test(m[1]) ? "opps" : undefined, nth, f: kind?.f, that: "that", it }];
  }
  if ((m = s.match(/^(you|an opponent|a player|another player) casts? (?:a|an|another|your next) (.*?) ?spells?( of the chosen type)?(?: from your hand)?( during your turn)?$/i))) {
    const who: Who | undefined = /^you$/i.test(m[1]) ? "you" : /opponent|another/i.test(m[1]) ? "opps" : undefined;
    const kind = m[2].trim();
    if (!kind) return [{ on: "cast", who, that: "that", it }];
    const n = parseNoun(`${kind} spell`);
    return n && [{ on: "cast", who, f: { ...n.f, ...(m[2 + 1] ? { chosen: "type" as const } : {}) }, that: "that", it }];
  }
  if ((m = s.match(/^you cast (?:a |an )?spells? (?:with|that|of) (.+)$/i))) {
    const n = parseNoun(`spell ${/^mana|^power/.test(m[1]) ? "with" : ""} ${m[1]}`.replace(/  +/g, " "));
    return n && [{ on: "cast", who: "you", f: n.f, it }];
  }
  if (/^you cast or copy (?:a|an) (.+?) spell$/i.test(s)) {
    const n = parseNoun(`${s.match(/^you cast or copy (?:a|an) (.+?) spell$/i)![1]} spell`);
    return n && [{ on: "cast", who: "you", f: n.f, it }];
  }

  // Drawing, discarding, life.
  if ((m = s.match(/^(you|an opponent|a player|another player|each player) draws? (?:a card|one or more cards|(?:your|their) (first|second|third) card (?:each turn|in a turn)|a card except the first one (?:you|they) draw in each of (?:your|their) draw steps?)$/i))) {
    const nth = m[2] ? ["first", "second", "third"].indexOf(m[2].toLowerCase()) + 1 : undefined;
    return [{ on: "draw", who: /^you$/i.test(m[1]) ? "you" : /opponent|another/i.test(m[1]) ? "opps" : undefined, nth, that: "that", ...(/except the first/.test(s) ? { f: { named: "~extra" } } : {}) }];
  }
  if ((m = s.match(/^(you|an opponent|a player) (gains?|loses?) life$/i))) return [{ on: /gain/i.test(m[2]) ? "gain" : "lose", who: /^you$/i.test(m[1]) ? "you" : /opponent/i.test(m[1]) ? "opps" : undefined, that: "that" }];
  if ((m = s.match(/^(you|an opponent|a player|each opponent) discards? (?:a|one or more|an?) (.*?)cards?$/i))) {
    const n = m[2].trim() ? parseNoun(m[2].trim()) : { f: undefined };
    return n && [{ on: "discard", who: /^you$/i.test(m[1]) ? "you" : /opponent/i.test(m[1]) ? "opps" : undefined, f: n.f, batch: /one or more/.test(s) ? true : undefined, that: "that", it }];
  }
  if (/^you cycle or discard a card$|^you cycle a card$|^you cycle or discard another card$/i.test(s)) return [{ on: /discard/.test(s) ? "discard" : "cycle", who: "you", it }];
  if (/^you scry$|^you scry or surveil$|^you surveil$/i.test(s)) return [{ on: "scry", who: "you" }];
  if ((m = s.match(/^(you|an opponent|a player) sacrifices? (.+)$/i))) {
    const n = trigNoun(m[2]);
    return n && [{ on: "sacrifice", who: /^you$/i.test(m[1]) ? "you" : /opponent/i.test(m[1]) ? "opps" : undefined, f: n.f, batch: n.batch, that: "that", it }];
  }

  // Attacking as a group.
  if ((m = s.match(/^you attack(?: with (?:(\w+) or more |one or more )(.+?)| a player)?$/i))) {
    const n = m[2] ? parseNoun(m[2]) : null;
    if (m[2] && !n) return null;
    return [{ on: "attackers", who: "you", nth: m[1] ? (NUMBERS[m[1].toLowerCase()] ?? 1) : undefined, f: n?.f, that: "defending" }];
  }
  if (/^(?:one or more creatures|a creature|creatures) (?:an opponent controls )?attacks? you(?: or a planeswalker you control)?$/i.test(s)) return [{ on: "attacks", who: "defending", f: { types: ["creature"], who: "opps" }, that: { controllerOf: { r: "that" } }, it, batch: /one or more/i.test(s) ? true : undefined }];

  // Tokens and counters.
  if (/^you create (?:one or more|a) (?:creature )?tokens?$/i.test(s)) return [{ on: "tokenMade", who: "you", batch: true, it }];
  if ((m = s.match(/^(?:one or more|a) ([+-]1\/[+-]1) counters? (?:is|are) put on (~|it|.+)$/i))) {
    if (/^(?:~|it)$/.test(m[2])) return [{ on: "counterAdded", self: true, batch: true, it: { r: "self" } }];
    const n = trigNoun(m[2]);
    return n && [{ on: "counterAdded", f: n.f, batch: true, it }];
  }
  if ((m = s.match(/^you put (?:one or more|a) ([+-]1\/[+-]1) counters? on (.+)$/i))) {
    const n = trigNoun(m[2]);
    return n && [{ on: "counterAdded", f: n.f, batch: true, it }];
  }
  if ((m = s.match(/^you tap (?:a|an) (.+?) for mana$/i))) {
    const n = trigNoun(m[1]);
    return n && [{ on: "tapMana", who: "you", f: n.f, it }];
  }

  // Other permanents coming, going, fighting.
  if ((m = s.match(/^(.+?) enters?(?: under your control)?$/i))) {
    const n = trigNoun(m[1]);
    return n && [{ on: "enters", f: { ...n.f, ...(/under your control/i.test(s) ? { who: "you" as const } : {}) }, batch: n.batch, that: { controllerOf: { r: "that" } }, it }];
  }
  if ((m = s.match(/^(.+?) (?:dies?|(?:is|are) put into (?:a|your) graveyard from (?:the battlefield|anywhere))$/i))) {
    const orSelf = m[1].match(/^~ or (.+)$/i);
    const n = trigNoun(orSelf ? orSelf[1].replace(/^another /i, "a ") : m[1]);
    return n && [{ on: "dies", f: n.f, batch: n.batch, that: { controllerOf: { r: "that" } }, it }];
  }
  if ((m = s.match(/^(.+?) leaves? the battlefield$/i))) {
    const n = trigNoun(m[1]);
    return n && [{ on: "leaves", f: n.f, batch: n.batch, it }];
  }
  if ((m = s.match(/^(.+?) (?:attacks?|attacks a player)(?: alone)?(?: one of your opponents| an opponent)?$/i))) {
    const n = trigNoun(m[1]);
    return n && [{ on: "attacks", f: n.f, batch: n.batch, that: "defending", it, ...(/alone/.test(s) ? { nth: -1 } : {}) }];
  }
  if ((m = s.match(/^(.+?) deals? combat damage to (?:a player|an opponent|one or more players|one of your opponents|a player or planeswalker)$/i))) {
    const n = trigNoun(m[1]);
    return n && [{ on: "combatDamage", f: n.f, batch: n.batch, that: "that", it }];
  }
  if ((m = s.match(/^(.+?) becomes? tapped$/i))) {
    const n = trigNoun(m[1]);
    return n && [{ on: "tapped", f: n.f, batch: n.batch, it }];
  }
  if ((m = s.match(/^(.+?) (?:is|are) dealt (?:combat |noncombat )?damage$/i)) && !/^(?:~|it|you)$/i.test(m[1]) && !/noncombat/.test(s)) {
    const n = trigNoun(m[1]);
    return n && [{ on: "damaged", f: n.f, batch: n.batch, that: { controllerOf: { r: "that" } }, it }];
  }
  if ((m = s.match(/^(.+?) becomes? the target of a spell(?: or ability)?(?: an opponent controls)?$/i))) {
    const n = trigNoun(m[1]);
    return n && [{ on: "targeted", f: n.f, who: /opponent controls$/.test(s) ? "opps" : undefined, it }];
  }
  return null;
}

const caster = (s: string): Who | undefined => (/^you$/i.test(s) ? "you" : /opponent|another/i.test(s) ? "opps" : undefined);
const and = (a: Cond | undefined, b: Cond): Cond => (a ? { c: "and", of: [a, b] } : b);
const NONE: Reading = { targets: [], it: { r: "self" }, that: null, self: { types: [], subs: [] } };

/** Events with something added: "for the first time each turn", "during your turn", "while you control a Dragon". */
function qualified(s: string): Head[] | null {
  let m: RegExpMatchArray | null;
  const only = (body: string, add: (h: Head) => Head) => parseTrigger(body)?.map(add) ?? null;
  if ((m = s.match(/^(.+) for the first time (?:each|this) turn$/i))) return only(m[1], (h) => ({ ...h, once: true }));
  if ((m = s.match(/^(.+) during (your|an opponent's|each opponent's|another player's) turn$/i))) {
    const c: Cond = /your/i.test(m[2]) ? { c: "yourTurn" } : { c: "not", of: { c: "yourTurn" } };
    return only(m[1], (h) => ({ ...h, if: and(h.if, c) }));
  }
  if ((m = s.match(/^(.+) while saddled$/i))) return only(m[1], (h) => ({ ...h, if: and(h.if, { c: "is", what: { r: "self" }, f: { kw: "saddled" } }) }));
  if ((m = s.match(/^(.+?) while (.+)$/i))) {
    const c = parseCond(m[2], NONE);
    return c && only(m[1], (h) => ({ ...h, if: and(h.if, c) }));
  }
  return null;
}

/** The less common events. */
function rarer(s: string): Head[] | null {
  let m: RegExpMatchArray | null;
  const it: Reading["it"] = { r: "that" };
  const me: Reading["it"] = { r: "self" };
  if (/^an opponent loses life for the first time during each of their turns$/i.test(s)) return [{ on: "lose", who: "opps", nth: 1, that: "that", if: { c: "theirTurn" } }];
  const extra = qualified(s);
  if (extra) return extra;
  if ((m = s.match(/^(you|a player|an opponent) plays? a card from exile$|^(you|a player|an opponent) plays? a land from exile or casts? a spell from exile$/i))) {
    const who = caster(m[1] ?? m[2]);
    return [{ on: "landPlayed", who, came: "exile", that: "that", it }, { on: "cast", who, came: "exile", that: "that", it }];
  }
  if ((m = s.match(/^(you|a player|an opponent) plays? a land from (exile|(?:your|a|their) graveyard)$/i))) return [{ on: "landPlayed", who: caster(m[1]), came: /exile/i.test(m[2]) ? "exile" : "graveyard", that: "that", it }];
  if ((m = s.match(/^(.+?) enters?(?: the battlefield)? from (exile|(?:your|a) graveyard)(?: under your control)?$/i)) && !/^~$/.test(m[1])) {
    const from: Zone = /exile/i.test(m[2]) ? "exile" : "graveyard";
    return parseTrigger(`${m[1]} enters`)?.map((h) => ({ ...h, came: from })) ?? null;
  }
  if ((m = s.match(/^(.+?) enters(?: under your control)? or (you cast .+ from (?:exile|your graveyard))$/i))) {
    const a = parseTrigger(`${m[1]} enters`);
    const b = parseTrigger(m[2]);
    if (a && b) return [...a, ...b];
  }

  // Legends who are two people: "~ enter", "~ attack".
  if ((m = s.match(/^~ (enter|attack|die|leave)( .*)?$/i))) return parseTrigger(`~ ${m[1]}s${m[2] ?? ""}`);
  // Whatever an Aura or Equipment is on, worded like the card itself.
  if ((m = s.match(/^(?:enchanted|equipped) (?:creature|permanent|land|artifact|\w+) (.+)$/i))) {
    const heads = parseTrigger(`~ ${m[1]}`);
    return heads?.every((h) => h.self) ? heads.map(({ self: _self, ...h }) => (void _self, { ...h, host: true as const, it: /dies|leaves/.test(h.on) ? { r: "that" as const } : { r: "host" as const } })) : null;
  }
  if ((m = s.match(/^(you|an opponent|a player) (draws?|casts?) (?:your|their) (first|second|third) (card|spell) during (your|each of their|their) turns?$/i))) {
    const nth = ["first", "second", "third"].indexOf(m[3].toLowerCase()) + 1;
    return [{ on: /draw/i.test(m[2]) ? "draw" : "cast", who: caster(m[1]), nth, that: "that", if: /^your$/i.test(m[5]) ? { c: "yourTurn" } : { c: "theirTurn" }, ...(/cast/i.test(m[2]) ? { it } : {}) }];
  }
  if ((m = s.match(/^~ and at least one other creature attack$/i))) return [{ on: "attacks", self: true, that: "defending", it: me, if: { c: "controls", who: "you", f: { types: ["creature"], attacking: true }, n: { op: ">=", n: 2 } } }];
  if (/^~ enters untapped$/i.test(s)) return [{ on: "enters", self: true, it: me, if: { c: "selfTapped", tapped: false } }];
  if (/^~ enters from (?:a|your) graveyard$/i.test(s)) return [{ on: "enters", self: true, it: me, came: "graveyard" }];
  if (/^you unlock this door$/i.test(s)) return [{ on: "enters", self: true, it: me }];
  if ((m = s.match(/^(.+?) and whenever you fully unlock a Room$/i))) return parseTrigger(m[1]);
  if (/^~ (?:dies|leaves the battlefield) or is put into exile(?: from the battlefield)?$/i.test(s)) return [{ on: "leaves", self: true, it: me }];
  if (/^~ blocks or becomes blocked(?: by (?:a creature|one or more creatures))?$/i.test(s)) return [{ on: "blocks", self: true, it: me }, { on: "blocked", self: true, it: me }];
  if ((m = s.match(/^~ and at least (\w+) other creatures attack$/i))) return [{ on: "attacks", self: true, that: "defending", it: me, if: { c: "controls", who: "you", f: { types: ["creature"], attacking: true }, n: { op: ">=", n: (NUMBERS[m[1].toLowerCase()] ?? 1) + 1 } } }];
  if (/^~ attacks alone$/i.test(s)) return [{ on: "attacks", self: true, nth: -1, that: "defending", it: me }];
  if (/^~ exploits a creature$/i.test(s)) return [{ on: "exploit", self: true, it: me }];
  if (/^~ (?:transforms(?: into ~)?|enters or transforms into ~)$/i.test(s)) return [...(/enters/.test(s) ? [{ on: "enters" as const, self: true as const, it: me }] : []), { on: "transform", self: true, it: me }];
  if ((m = s.match(/^~ becomes level (\d+)$/i))) return [{ on: "counterAdded", self: true, kind: "level", nth: Number(m[1]) - 1 }];
  if (/^~ becomes monstrous$/i.test(s)) return [{ on: "counterAdded", self: true, kind: "monstrous", it: me }];
  if (/^~ becomes the target of a spell or ability you control$/i.test(s)) return [{ on: "targeted", self: true, who: "you", it: me }];
  if (/^~ is dealt combat damage$|^a source deals damage to ~$/i.test(s)) return [{ on: "damaged", self: true, it: me }];
  if (/^~ deals (?:combat )?damage to (?:a creature|an opponent's creature)$/i.test(s)) return [{ on: "damageDealt", self: true, kind: "creature", it }];
  if (/^~ deals damage$/i.test(s)) return [{ on: "damageDealt", self: true, that: "that", it: me }];
  if (/^~ deals combat damage$/i.test(s)) return [{ on: "combatDamage", self: true, that: "that", it: me }];
  if ((m = s.match(/^(.+?) is turned face up$/i))) {
    if (/^~$/.test(m[1])) return [{ on: "faceUp", self: true, it: me }];
    const n = trigNoun(m[1]);
    return n && [{ on: "faceUp", f: n.f, it }];
  }
  if (/^you sacrifice ~$/i.test(s)) return [{ on: "sacrifice", self: true, it: me }];
  if (/^you cycle ~$/i.test(s)) return [{ on: "cycle", self: true, it: me }];
  if ((m = s.match(/^(a player|an opponent|you) cycles? (?:a|another) card$/i))) return [{ on: "cycle", who: caster(m[1]), it }];

  // Turns.
  if (/^(?:the )?end of combat$/i.test(s)) return [{ on: "combatEnd", that: "active" }];
  if (/^the beginning of combat on each opponent's turn$/i.test(s)) return [{ on: "combat", who: "opps", that: "active" }];
  if (/^the beginning of each of your postcombat main phases$/i.test(s)) return [{ on: "main2", who: "you" }];
  if ((m = s.match(/^the beginning of the (upkeep|end step) of enchanted (?:creature|permanent|land|artifact)'s controller$/i))) return [{ on: /upkeep/i.test(m[1]) ? "upkeep" : "end", who: { controllerOf: { r: "host" } }, that: "active", it: { r: "host" } }];
  if (/^(?:day becomes night or night becomes day|it becomes day|it becomes night)$/i.test(s)) return [{ on: "dayNight" }];

  // Casting, in every other wording.
  if ((m = s.match(/^(you|an opponent|a player|another player) casts? (?:your|their) (first|second|third) spell$/i))) return [{ on: "cast", who: caster(m[1]), nth: ["first", "second", "third"].indexOf(m[2].toLowerCase()) + 1, that: "that", it }];
  if ((m = s.match(/^(you|an opponent|a player|another player) casts? (?:a|an|one or more) (.*?)spells? that targets? (?:only )?(.+)$/i))) {
    const kind = m[2].trim() ? parseNoun(`${m[2].trim()} spell`) : { f: undefined };
    const aims = /^~$/.test(m[3]) ? "self" : trigNoun(m[3].replace(/^one or more /i, "a "))?.f;
    return kind && aims ? [{ on: "cast", who: caster(m[1]), f: kind.f, aims, that: "that", it: aims === "self" ? me : it }] : null;
  }
  if ((m = s.match(/^(you|an opponent|a player|another player) casts? (?:a|an) (.*?)spell from (anywhere other than (?:your|their) hand|exile|(?:your|their|a) graveyard)$/i))) {
    const kind = m[2].trim() ? parseNoun(`${m[2].trim()} spell`) : { f: undefined };
    return kind && [{ on: "cast", who: caster(m[1]), f: kind.f, that: "that", it, ...(/anywhere/i.test(m[3]) ? { notFrom: "hand" as const } : /exile/i.test(m[3]) ? { came: "exile" as const } : { came: "graveyard" as const }) }];
  }
  if ((m = s.match(/^(you|an opponent|a player|another player) casts? (?:a|an) (.*?)(kicked )?spell( .+)?$/i))) {
    const n = parseNoun(`${m[2]}spell${m[4] ?? ""}`);
    return n && [{ on: "cast", who: caster(m[1]), f: { ...n.f, ...(m[3] ? { kicked: true as const } : {}) }, that: "that", it }];
  }
  if ((m = s.match(/^you play a land or cast a spell$/i))) return [{ on: "landPlayed", who: "you" }, { on: "cast", who: "you", it }];
  if ((m = s.match(/^(you|an opponent|a player|another player) plays? a land$/i))) return [{ on: "landPlayed", who: caster(m[1]), that: "that", it }];

  // What players do.
  if (/^you commit a crime$/i.test(s)) return [{ on: "crime", who: "you" }];
  if (/^you proliferate$/i.test(s)) return [{ on: "proliferate", who: "you" }];
  if (/^you win a coin flip$/i.test(s)) return [{ on: "flipWon", who: "you" }];
  if (/^you complete a dungeon$/i.test(s)) return [{ on: "dungeon", who: "you" }];
  if (/^the ring tempts you$|^you choose a creature as your Ring-bearer$/i.test(s)) return [{ on: "ring", who: "you" }];
  if ((m = s.match(/^you roll (?:one or more dice|a die|a (\d+)( or higher)?)$/i))) return [{ on: "rolled", who: "you", ...(m[1] ? { if: { c: "amount", l: { a: "that" }, n: { op: m[2] ? ">=" : "=", n: Number(m[1]) } } as Cond } : {}) }];
  if (/^an opponent searches their library$/i.test(s)) return [{ on: "searched", who: "opps", that: "that" }];
  if ((m = s.match(/^(?:a player|an opponent) attacks(?: with (?:creatures|(\w+) or more creatures)| one of your opponents)?$/i))) return [{ on: "attackers", who: /^an opponent/i.test(s) ? "opps" : undefined, nth: m[1] ? NUMBERS[m[1].toLowerCase()] : undefined, that: "that" }];
  if (/^a player attacks you$/i.test(s)) return [{ on: "attacks", who: "defending", batch: true, that: "that" }];
  if ((m = s.match(/^(?:a|one or more) (.*?)cards? leaves? your graveyard$/i)) || (m = s.match(/^one or more (.*?)cards? leave your graveyard$/i))) {
    const n = m[1].trim() ? parseNoun(`${m[1].trim()} card`) : { f: undefined };
    return n && [{ on: "leftGrave", who: "you", f: n.f, batch: true, it }];
  }
  if ((m = s.match(/^(?:a|an|one or more) (.*?)(?:cards? )?(?:is|are) put into (your|an opponent's|a) graveyard from (?:anywhere(?: other than the battlefield)?|(?:your|their|a) library|the battlefield)$/i))) {
    const n = m[1].trim() ? parseNoun(`${m[1].trim()} card`) : { f: undefined };
    const on: EventKind = /library$/i.test(s) ? "mill" : /from the battlefield$/i.test(s) ? "dies" : "grave";
    return n && [{ on, who: /^your$/i.test(m[2]) ? "you" : /opponent/i.test(m[2]) ? "opps" : undefined, f: n.f, batch: /^one or more/i.test(s) ? true : undefined, notFrom: /other than the battlefield/i.test(s) ? "battlefield" : undefined, that: "that", it }];
  }
  if ((m = s.match(/^one or more (.*?)cards are milled$/i))) {
    const n = m[1].trim() ? parseNoun(`${m[1].trim()} card`) : { f: undefined };
    return n && [{ on: "mill", f: n.f, batch: true, it }];
  }
  if ((m = s.match(/^(a player|an opponent|you) taps? (?:a|an) (.+?) for mana$/i))) {
    const n = trigNoun(`a ${m[2]}`);
    return n && [{ on: "tapMana", who: caster(m[1]), f: n.f, that: "that", it }];
  }
  if (/^a source you control deals noncombat damage to an opponent$/i.test(s)) return [{ on: "damagePlayer", who: "opps", kind: "noncombat", f: { who: "you" }, that: "that", it }];
  if (/^a (?:source an opponent controls|creature) deals (?:combat )?damage to you$/i.test(s)) return [{ on: /combat/.test(s) ? "combatDamage" : "damagePlayer", who: "defending", that: { controllerOf: { r: "that" } }, it }];
  if ((m = s.match(/^(.+?) becomes? untapped$/i))) {
    const n = trigNoun(m[1]);
    return n && [{ on: "untapped", f: n.f, batch: n.batch, that: { controllerOf: { r: "that" } }, it }];
  }
  if ((m = s.match(/^(.+?) explores?$/i))) {
    const n = trigNoun(m[1]);
    return n && [{ on: "explore", f: n.f, it }];
  }
  if ((m = s.match(/^(.+?) (blocks?|becomes? blocked)(?: a creature| by a creature)?$/i))) {
    const n = trigNoun(m[1]);
    return n && [{ on: /^block/i.test(m[2]) ? "blocks" : "blocked", f: n.f, batch: n.batch, that: "defending", it }];
  }
  if ((m = s.match(/^(.+?) deals? damage(?: to (?:a player|an opponent))?$/i))) {
    const n = trigNoun(m[1]);
    return n && [{ on: "damagePlayer", f: n.f, batch: n.batch, that: "that", it }];
  }
  if ((m = s.match(/^(?:a|one or more|the \w+) (\w+) counters? (?:is|are) (?:put on|removed from) ~$/i)) && /put on/i.test(s)) return [{ on: "counterAdded", self: true, kind: m[1].toLowerCase(), batch: true, it: me }];
  if ((m = s.match(/^you put (?:one or more|a) counters? on (.+)$/i))) {
    const n = /^~$/.test(m[1]) ? null : trigNoun(m[1]);
    return n ? [{ on: "counterAdded", who: "you", f: n.f, batch: true, it }] : /^~$/.test(m[1]) ? [{ on: "counterAdded", self: true, batch: true, it: me }] : null;
  }
  if ((m = s.match(/^(?:one or more|a) counters? (?:is|are) put on (.+)$/i))) {
    const n = /^~$/.test(m[1]) ? null : trigNoun(m[1]);
    return n ? [{ on: "counterAdded", f: n.f, batch: true, it }] : /^~$/.test(m[1]) ? [{ on: "counterAdded", self: true, batch: true, it: me }] : null;
  }
  if ((m = s.match(/^you put (?:one or more|a) (\w+) counters? on (.+)$/i))) {
    const n = trigNoun(m[2]);
    return n && [{ on: "counterAdded", who: "you", f: n.f, kind: m[1].toLowerCase(), batch: true, it }];
  }

  // Two events in one: "~ enters or is turned face up", "~ attacks or becomes the target of a spell".
  for (const joint of s.matchAll(/ or (?:whenever )?| and when(?:ever)? /g)) {
    const left = parseTrigger(s.slice(0, joint.index));
    if (!left) continue;
    const rest = s.slice(joint.index! + joint[0].length);
    const lead = s.match(/^(~|it|you|(?:enchanted|equipped) \w+|a player|an opponent)\b/i)?.[1];
    const right = parseTrigger(rest) ?? (lead ? parseTrigger(`${lead} ${rest}`) : null);
    if (right) return [...left, ...right];
  }
  // Not an event at all, but something that becomes true: "you control no Islands".
  if (/^(?:you control no |there are no |~ has |you control \w+ or (?:more|fewer))/i.test(s)) {
    const c = parseCond(s, NONE);
    return c && [{ on: "state", if: c, it: me }];
  }
  return null;
}
