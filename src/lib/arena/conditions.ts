// Reads the "if", "as long as" and "unless" parts of rules text.
import { COLOR_WORDS, NUM, NUMBERS, parseAmount, parseCount, parseNoun, parseNumber, parseRefWord, type Reading } from "./nouns";
import type { Amount, Compare, Cond, Filter } from "./types";

const atLeast = (n: Amount): Compare => ({ op: ">=", n });

const KEYWORD = /^(?:flying|trample|haste|vigilance|deathtouch|lifelink|menace|reach|defender|flash|decayed|hexproof|indestructible|first strike|double strike|toxic|infect)$/i;

/** A condition, or null when it isn't one the engine can check. */
export function parseCond(text: string, on: Reading): Cond | null {
  const s = text.trim().replace(/\.$/, "").replace(/^only if /i, "").replace(/^you've /i, "you ").replace(/^(?:he|she)(?='s| is| was| has| had)/i, "it");
  let m: RegExpMatchArray | null;
  if ((m = s.match(/^(?:this is|it's) the (first|second|third|fourth|fifth) time (?:this ability|it) has resolved this turn$|^it's the (first|second|third|fourth|fifth) time$/i))) return { c: "amount", l: { a: "resolved" }, n: { op: "=", n: ["first", "second", "third", "fourth", "fifth"].indexOf((m[1] ?? m[2]).toLowerCase()) + 1 } };
  if ((m = s.match(/^(a player|an opponent|that player|you|each opponent) lost (?:(\d+) or more )?life this turn$/i))) {
    const who = /^you$/i.test(m[1]) ? "you" : /opponent/i.test(m[1]) ? "opps" : /^that/i.test(m[1]) ? (on.that ?? "that") : "each";
    return { c: "amount", l: { a: "turn", what: "lost", who, most: true }, n: atLeast(Number(m[2] ?? 1)) };
  }
  if ((m = s.match(/^you roll(?:ed)? (?:a )?(\d+)( or higher| or greater)?$/i))) return { c: "amount", l: { a: "that" }, n: { op: m[2] ? ">=" : "=", n: Number(m[1]) } };
  if ((m = s.match(/^(~|it|equipped creature|enchanted creature|that \w+|the sacrificed \w+) (?:has|had) (power|toughness|mana value) (\d+) or (greater|less)$/i))) {
    const of = m[1] === "~" ? ({ r: "self" } as const) : parseRefWord(m[1], on);
    return of && { c: "amount", l: { a: "stat", stat: /mana/i.test(m[2]) ? "cmc" : (m[2].toLowerCase() as "power"), of }, n: { op: /greater/i.test(m[4]) ? ">=" : "<=", n: Number(m[3]) } };
  }
  if ((m = s.match(/^(its|~'s|that \w+'s|the sacrificed \w+'s) (power|toughness|mana value) (?:is|was) (?:(\d+) or (less|greater|more)|(less than or equal to|greater than or equal to|equal to|less than|greater than) (.+))$/i))) {
    const of = parseRefWord(m[1], on);
    const n = m[3] ? Number(m[3]) : parseAmount(m[6], { ...on, it: { r: "self" } });
    if (!of || n === null) return null;
    const how = (m[4] ?? m[5]).toLowerCase();
    const strict = how === "less than" ? -1 : how === "greater than" ? 1 : 0;
    return { c: "amount", l: { a: "stat", stat: /mana/i.test(m[2]) ? "cmc" : (m[2].toLowerCase() as "power"), of }, n: { op: how === "equal to" ? "=" : /less/.test(how) ? "<=" : ">=", n: strict ? { a: "math", op: "+", l: n, r: strict } : n } };
  }
  if ((m = s.match(/^(that player|that opponent|defending player|an opponent|you|a player) (?:has|have) (\d+) or (less|more) life$/i))) {
    const who = /^you$/i.test(m[1]) ? "you" : /^defending/i.test(m[1]) ? "defending" : /^that/i.test(m[1]) ? (on.that ?? "that") : null;
    if (who) return { c: "amount", l: { a: "life", who }, n: { op: /more/i.test(m[3]) ? ">=" : "<=", n: Number(m[2]) } };
    return null;
  }
  if (/^(?:a|another|a nontoken) (?:nonland )?permanent (?:left the battlefield under your control|you controlled left the battlefield) this turn$/i.test(s)) return { c: "amount", l: { a: "turn", what: "left", who: "you" }, n: atLeast(1) };
  if ((m = s.match(/^(you|an opponent|a player) discarded (?:a|one or more) cards? this turn$/i))) return { c: "amount", l: { a: "turn", what: "discarded", who: /^you/i.test(m[1]) ? "you" : /opp/i.test(m[1]) ? "opps" : "each" }, n: atLeast(1) };
  if (/^you descended this turn$|^a permanent card was put into your graveyard from anywhere this turn$/i.test(s)) return { c: "amount", l: { a: "turn", what: "descended", who: "you" }, n: atLeast(1) };
  if (/^(?:a|one or more) creature cards? (?:was|were) put into your graveyard from anywhere this turn$/i.test(s)) return { c: "amount", l: { a: "turn", what: "binned", who: "you" }, n: atLeast(1) };
  if ((m = s.match(/^the ring has tempted you (\w+) or more times this game$/i))) return { c: "tempted", n: NUMBERS[m[1].toLowerCase()] ?? 1 };
  if (/^~ is your Ring-bearer$/i.test(s)) return { c: "is", what: { r: "self" }, f: { bearer: true } };
  if ((m = s.match(/^(~|it) has no ([+-]1\/[+-]1|\w+) counters on it$/i))) return { c: "amount", l: { a: "counters", of: { r: "self" }, kind: m[2] }, n: { op: "=", n: 0 } };
  if ((m = s.match(/^you (?:have|had) no (?:other )?cards in hand$/i))) return { c: "amount", l: { a: "cards", zone: "hand", who: "you" }, n: { op: "=", n: 0 } };
  if ((m = s.match(/^(~|it|that creature|enchanted creature|equipped creature)'s power is greater than its base power$/i))) {
    const what = m[1] === "~" ? ({ r: "self" } as const) : parseRefWord(m[1], on);
    return what && { c: "is", what, f: { boosted: true } };
  }
  if ((m = s.match(/^there are (\w+) or more cards in exile$/i))) return { c: "amount", l: { a: "count", f: {}, zone: "exile", who: "each" }, n: atLeast(NUMBERS[m[1].toLowerCase()] ?? 1) };
  if (/^your life total is less than or equal to half your starting life total$/i.test(s)) return { c: "amount", l: { a: "life", who: "you" }, n: { op: "<=", n: 20 } };
  if (/^an opponent is the monarch$/i.test(s)) return { c: "monarch", opp: true };
  if (/^(?:it|~|that creature) was cast$/i.test(s)) return { c: "wasCast" };
  if (/^it's (?:their|that player's) turn$/i.test(s)) return { c: "theirTurn" };
  if (/^defending player has the most life(?: or is tied for (?:the )?most life)?$/i.test(s)) return { c: "mostLife" };
  if ((m = s.match(/^(it|that creature|that card|that permanent) (didn't have|doesn't have|had|has) (\w+(?: strike)?)$/i)) && KEYWORD.test(m[3])) {
    const is: Cond = { c: "is", what: on.it ?? { r: "it" }, f: { kw: m[3].toLowerCase() } };
    return /n't/i.test(m[2]) ? { c: "not", of: is } : is;
  }
  if ((m = s.match(/^you (don't )?control (it|that creature|that permanent)$/i))) {
    const is: Cond = { c: "is", what: on.it ?? { r: "it" }, f: { who: "you" } };
    return m[1] ? { c: "not", of: is } : is;
  }
  if ((m = s.match(/^there are (\w+) or more (.+? counters? among .+)$/i))) {
    const l = parseCount(m[2], on);
    return l ? { c: "amount", l, n: atLeast(NUMBERS[m[1].toLowerCase()] ?? Number(m[1])) } : null;
  }
  if ((m = s.match(/^(another|an?|two or more|three or more) (.+?)s? entered(?: the battlefield)? under your control this turn$/i))) {
    const n = parseNoun(m[2]);
    return n && { c: "controls", who: "you", f: { ...n.f, thisTurn: "entered", ...(/another/i.test(m[1]) ? { other: true as const } : {}) }, n: atLeast(/two/i.test(m[1]) ? 2 : /three/i.test(m[1]) ? 3 : 1) };
  }
  if ((m = s.match(/^creatures you control have total (power|toughness) (\d+) or greater$/i))) return { c: "amount", l: { a: "total", stat: m[1].toLowerCase() as "power", f: { types: ["creature"], who: "you" } }, n: atLeast(Number(m[2])) };
  if ((m = s.match(/^you have (\w+) or more unspent(?: (\w+))? mana$/i))) return { c: "amount", l: { a: "floating", m: m[2] ? COLOR_WORDS[m[2].toLowerCase()] : undefined }, n: atLeast(NUMBERS[m[1].toLowerCase()] ?? Number(m[1])) };
  if ((m = s.match(/^at least (\w+) mana was spent to cast (?:it|that spell|~)$/i)) || (m = s.match(/^(\w+) or more mana was spent to cast (?:it|that spell|~)$/i))) return { c: "amount", l: { a: "spent" }, n: atLeast(NUMBERS[m[1].toLowerCase()] ?? Number(m[1])) };
  if ((m = s.match(/^(~|it|that creature) is (equipped|enchanted|modified|enchanted or equipped)$/i))) return { c: "is", what: m[1] === "~" ? { r: "self" } : (on.it ?? { r: "self" }), f: { fitted: / or /.test(m[2]) ? "either" : (m[2].toLowerCase() as "equipped") } };
  if ((m = s.match(/^(?:a|an|one or more|at least one) (.+?) cards? (?:is|are|was|were) (?:discarded|milled|exiled|sacrificed|revealed|put into (?:your|a) graveyard) this way$/i)) || (m = s.match(/^you (?:sacrificed|discarded|milled|exiled) (?:a|an|one or more) (.+?)(?: cards?)? this way$/i))) {
    const n = parseNoun(m[1].replace(/ card$/, ""));
    return n && { c: "is", what: { r: "it" }, f: n.f };
  }
  if ((m = s.match(/^you(?:'ve)? drawn (\w+) or more cards this turn$/i))) return { c: "amount", l: { a: "turn", what: "drawn", who: "you" }, n: atLeast(NUMBERS[m[1].toLowerCase()] ?? 1) };
  if ((m = s.match(/^(\w+) or more creatures died this turn$/i))) return { c: "amount", l: { a: "turn", what: "died", who: "each" }, n: atLeast(NUMBERS[m[1].toLowerCase()] ?? 1) };
  if ((m = s.match(/^(.+?) and (you .+|it's .+)$/i))) {
    const a = parseCond(m[1], on);
    const b = a && parseCond(m[2], on);
    if (a && b) return { c: "and", of: [a, b] };
  }
  if ((m = s.match(/^an opponent controls more (.+?) than you$/i)) || (m = s.match(/^that player controls more (.+?) than you$/i))) {
    const n = parseNoun(m[1]);
    return n && { c: "behind", f: n.f };
  }
  if ((m = s.match(/^you attacked with (\w+) or more creatures this turn$/i))) return { c: "controls", who: "you", f: { types: ["creature"], thisTurn: "attacked" }, n: atLeast(NUMBERS[m[1].toLowerCase()] ?? 1) };
  if ((m = s.match(/^creatures you control have total power (\d+) or greater$/i))) return { c: "amount", l: { a: "total", stat: "power", f: { types: ["creature"], who: "you" } }, n: atLeast(Number(m[1])) };
  if ((m = s.match(/^your devotion to (\w+)(?: and (\w+))? is less than (\w+)$/i))) return { c: "amount", l: { a: "devotion", colors: [m[1], m[2]].filter(Boolean).map((c) => COLOR_WORDS[c.toLowerCase()]).filter(Boolean) }, n: { op: "<=", n: (NUMBERS[m[3].toLowerCase()] ?? 5) - 1 } };
  if ((m = s.match(/^you gained (\d+) or more life this turn$/i))) return { c: "amount", l: { a: "turn", what: "gained", who: "you" }, n: atLeast(Number(m[1])) };
  if ((m = s.match(/^an opponent (?:has )?lost (\d+) or more life this turn$/i))) return { c: "amount", l: { a: "turn", what: "lost", who: "opps" }, n: atLeast(Number(m[1])) };
  if (/^a (?:nontoken )?creature died (?:under your control )?this turn$|^a creature you controlled died this turn$/i.test(s)) return { c: "amount", l: { a: "turn", what: "died", who: /you/.test(s) ? "you" : "each" }, n: atLeast(1) };
  if (/^you have the city's blessing$/i.test(s)) return { c: "controls", who: "you", f: { types: ["permanent"] }, n: atLeast(10) };
  if ((m = s.match(/^(?:you have )?(\w+) or less life$/i))) return { c: "amount", l: { a: "life", who: "you" }, n: { op: "<=", n: NUMBERS[m[1].toLowerCase()] ?? Number(m[1]) } };
  if ((m = s.match(/^you control (\w+) or more (.+?) with different (?:names|powers)$/i))) return parseCond(`you control ${m[1]} or more ${m[2]}`, on);
  // In a one-of-each deck this is nearly always so.
  if (/^it doesn't have the same name as /i.test(s)) return { c: "always" };
  if ((m = s.match(/^you control (?:a|an|at least one|one or more) (?:other |another )?(.+)$/i)) || (m = s.match(/^you control (another .+)$/i)) || (m = s.match(/^you control (your commander|a commander)$/i))) {
    if (/commander$/i.test(m[1]) && !/ /.test(m[1].replace(/^(?:your|a) /i, ""))) return { c: "controls", who: "you", f: { commander: true }, n: atLeast(1) };
    const n = parseNoun(m[1]);
    return n && !n.zone ? { c: "controls", who: "you", f: { ...n.f, ...(/another|other/i.test(s) ? { other: true as const } : {}) }, n: atLeast(1) } : null;
  }
  if ((m = s.match(new RegExp(`^you control (${NUM}) or (more|fewer) (.+)$`, "i")))) {
    const n = parseNoun(m[3]);
    const count = parseNumber(m[1], on);
    return n && count !== null ? { c: "controls", who: "you", f: n.f, n: { op: /more/i.test(m[2]) ? ">=" : "<=", n: count } } : null;
  }
  if ((m = s.match(/^you control no (.+)$/i)) || (m = s.match(/^you don't control (?:a |an |any )?(.+)$/i))) {
    const n = parseNoun(m[1]);
    return n && { c: "controls", who: "you", f: n.f, n: { op: "=", n: 0 } };
  }
  if ((m = s.match(/^an opponent controls (?:a |an )?(.+)$/i)) && !/than you/i.test(s)) {
    const n = parseNoun(m[1]);
    return n && { c: "controls", who: "opps", f: n.f, n: atLeast(1) };
  }
  if (/^it's your turn$|^it is your turn$|^during your turn$/i.test(s)) return { c: "yourTurn" };
  if (/^it's not your turn$|^it isn't your turn$/i.test(s)) return { c: "not", of: { c: "yourTurn" } };
  if (/^(?:it|~|this spell) was kicked$/i.test(s)) return { c: "kicked" };
  if (/^(?:you cast it(?: from your hand)?|it was cast|~ was cast|you cast ~|you cast ~ from your hand)$/i.test(s)) return { c: "wasCast" };
  if (/^you(?:'ve)? attacked(?: with a creature)? this turn$/i.test(s)) return { c: "attacked" };
  if (/^you're the monarch$/i.test(s)) return { c: "monarch" };
  if (/^(?:it's )?the first combat phase of (?:the|your) turn$/i.test(s)) return { c: "amount", l: { a: "combats" }, n: { op: "<=", n: 1 } };
  if (/^it's your main phase$/i.test(s)) return { c: "yourTurn" };
  if (/^no mana was spent to cast (?:it|that spell|~)$/i.test(s)) return { c: "amount", l: { a: "spent" }, n: { op: "=", n: 0 } };
  if ((m = s.match(/^the amount of mana spent to cast (?:it|that spell|~) is greater than (.+)$/i))) {
    const n = parseAmount(m[1], { ...on, it: { r: "self" } });
    return n === null ? null : { c: "amount", l: { a: "spent" }, n: { op: ">=", n: { a: "math", op: "+", l: n, r: 1 } } };
  }
  if ((m = s.match(/^you cast (a|an|another|\w+ or more) (.*?)spells? this turn$/i))) {
    const kind = m[2].trim() ? parseNoun(`${m[2].trim()} spell`) : { f: {} };
    return kind && { c: "amount", l: { a: "cast", f: kind.f }, n: atLeast(/another/i.test(m[1]) ? 2 : (NUMBERS[m[1].split(" ")[0].toLowerCase()] ?? 1)) };
  }
  if ((m = s.match(/^you have (?:fewer|less) than (\w+) cards in hand$/i))) return { c: "amount", l: { a: "cards", zone: "hand", who: "you" }, n: { op: "<=", n: (NUMBERS[m[1].toLowerCase()] ?? 1) - 1 } };
  if ((m = s.match(/^(~|it) has (?:counters on (?:it|him|her)|(\w+) or more ([+-]1\/[+-]1|\w+) counters on (?:it|him|her))$/i))) {
    const of = m[1] === "~" ? ({ r: "self" } as const) : (on.it ?? { r: "self" as const });
    return m[2] ? { c: "amount", l: { a: "counters", of, kind: m[3].toLowerCase() }, n: atLeast(NUMBERS[m[2].toLowerCase()] ?? 1) } : { c: "is", what: of, f: { counter: "any" } };
  }
  if ((m = s.match(/^there are (\w+) or more ([+-]1\/[+-]1|\w+) counters on (?:~|it)$/i))) return { c: "amount", l: { a: "counters", of: { r: "self" }, kind: m[2].toLowerCase() }, n: atLeast(NUMBERS[m[1].toLowerCase()] ?? 1) };
  if (/^you have the city's blessing$/i.test(s)) return { c: "controls", who: "you", f: {}, n: atLeast(10) };
  if (/^you have the initiative$/i.test(s)) return { c: "initiative" };
  if (/^it's night$/i.test(s)) return { c: "night" };
  if (/^it's day$/i.test(s)) return { c: "not", of: { c: "night" } };
  if (/^no spells were cast last turn$/i.test(s)) return { c: "amount", l: { a: "lastTurn" }, n: { op: "=", n: 0 } };
  if (/^a player cast two or more spells last turn$/i.test(s)) return { c: "amount", l: { a: "lastTurn", most: true }, n: atLeast(2) };
  if (/^you've completed a dungeon$/i.test(s)) return { c: "amount", l: { a: "dungeons" }, n: atLeast(1) };
  if (/^it isn't that player's turn$/i.test(s)) return { c: "not", of: { c: "yourTurn" } };
  if (/^(?:it was(?:n't| not) cast from (?:your|their) hand|it was cast from (?:anywhere other than (?:your|their) hand|exile|(?:your|a) graveyard))$/i.test(s)) return { c: "eventFrom", zone: "hand", not: true };
  if (/^~ entered from (?:your|a) graveyard|^it entered from (?:your|a) graveyard$/i.test(s)) return { c: "eventFrom", zone: "hand", not: true };
  if ((m = s.match(/^it had counters on it$/i))) return { c: "is", what: on.it ?? { r: "it" }, f: { counter: "any" } };
  if (/^~ (?:attacked or blocked|attacked) this (?:turn|combat)$/i.test(s)) return { c: "is", what: { r: "self" }, f: { thisTurn: "attacked" } };
  if (/^(?:~|it) is (?:attacking|blocking|attacking or blocking)$/i.test(s)) return { c: "is", what: { r: "self" }, f: /attacking or/.test(s) ? { any: [{ attacking: true }, { blocking: true }] } : /attacking/.test(s) ? { attacking: true } : { blocking: true } };
  if ((m = s.match(/^you have (\w+) or more (energy|experience) counters?$/i))) return { c: "amount", l: { a: "mark", kind: m[2].toLowerCase(), who: "you" }, n: atLeast(NUMBERS[m[1].toLowerCase()] ?? 1) };
  if ((m = s.match(/^its (power|toughness|mana value) is (?:less than or equal to|(\d+) or (less|greater))(?: (.+))?$/i))) {
    const n = m[2] ? Number(m[2]) : m[4] ? parseAmount(m[4], on) : null;
    return n === null ? null : { c: "amount", l: { a: "stat", stat: /mana/i.test(m[1]) ? "cmc" : (m[1].toLowerCase() as "power"), of: on.it ?? { r: "it" } }, n: { op: m[3] === "greater" ? ">=" : "<=", n } };
  }
  if ((m = s.match(/^~'s (power|toughness) is (\d+) or (less|greater|more)$/i))) return { c: "amount", l: { a: "stat", stat: m[1].toLowerCase() as "power", of: { r: "self" } }, n: { op: m[3] === "less" ? "<=" : ">=", n: Number(m[2]) } };
  if ((m = s.match(/^you control the (artifact|creature) with the greatest (mana value|power)(?: or tied for the greatest (?:mana value|power))?(?: among (?:creatures|artifacts) on the battlefield)?$/i))) {
    const stat = /mana/i.test(m[2]) ? ("cmc" as const) : ("power" as const);
    const types = [m[1].toLowerCase()];
    return { c: "amount", l: { a: "greatest", stat, f: { types, who: "you" } }, n: { op: ">=", n: { a: "greatest", stat, f: { types } } } };
  }
  if (/^you have two or more opponents$/i.test(s)) return { c: "amount", l: { a: "opponents" }, n: atLeast(2) };
  if ((m = s.match(/^you have (\d+|\w+) or (more|less) life$/i))) return { c: "amount", l: { a: "life", who: "you" }, n: { op: /more/i.test(m[2]) ? ">=" : "<=", n: NUMBERS[m[1].toLowerCase()] ?? Number(m[1]) } };
  if ((m = s.match(/^you have (\w+) or (more|fewer) cards in hand$/i))) return { c: "amount", l: { a: "cards", zone: "hand", who: "you" }, n: { op: /more/i.test(m[2]) ? ">=" : "<=", n: NUMBERS[m[1].toLowerCase()] ?? Number(m[1]) } };
  if (/^you have no cards in hand$/i.test(s)) return { c: "amount", l: { a: "cards", zone: "hand", who: "you" }, n: { op: "=", n: 0 } };
  if ((m = s.match(/^(?:there are )?(\w+) or more cards (?:are )?in your graveyard$/i))) return { c: "amount", l: { a: "cards", zone: "graveyard", who: "you" }, n: atLeast(NUMBERS[m[1].toLowerCase()] ?? Number(m[1])) };
  if ((m = s.match(/^there are (\w+) or more (.+?) cards in your graveyard$/i))) {
    const n = parseNoun(m[2]);
    return n && { c: "amount", l: { a: "count", f: n.f, zone: "graveyard", who: "you" }, n: atLeast(NUMBERS[m[1].toLowerCase()] ?? 1) };
  }
  if (/^a creature died this turn$/i.test(s)) return { c: "amount", l: { a: "turn", what: "died", who: "each" }, n: atLeast(1) };
  if (/^you(?:'ve)? gained life this turn$/i.test(s)) return { c: "amount", l: { a: "turn", what: "gained", who: "you" }, n: atLeast(1) };
  if (/^an opponent lost life this turn$/i.test(s)) return { c: "amount", l: { a: "turn", what: "lost", who: "opps" }, n: atLeast(1) };
  if ((m = s.match(/^you(?:'ve)? cast (?:another spell|(two|three) or more spells) this turn$/i))) return { c: "amount", l: { a: "turn", what: "spells", who: "you" }, n: atLeast(m[1] ? NUMBERS[m[1]] : 2) };
  if ((m = s.match(/^(~|it|this creature) (?:is|'s) (tapped|untapped)$/i)) || (m = s.match(/^(it's|~'s) (tapped|untapped)$/i))) return { c: "selfTapped", tapped: m[2].toLowerCase() === "tapped" };
  if ((m = s.match(new RegExp(`^(?:there are |~ has |it has )(${NUM}|\\w+) or more ([+-]1/[+-]1|\\w+) counters on (?:it|~)$`, "i"))) || (m = s.match(new RegExp(`^(?:~|it) has (${NUM}) or more ([+-]1/[+-]1|\\w+) counters on it$`, "i"))))
    return { c: "amount", l: { a: "counters", of: { r: "self" }, kind: m[2] }, n: atLeast(NUMBERS[m[1].toLowerCase()] ?? Number(m[1])) };
  if ((m = s.match(/^(?:~|it) has (?:a|an) ([+-]1\/[+-]1|\w+) counter on it$/i))) return { c: "amount", l: { a: "counters", of: { r: "self" }, kind: m[1] }, n: atLeast(1) };
  if ((m = s.match(/^(?:it|~) had no ([+-]1\/[+-]1|\w+) counters on it$/i))) return { c: "amount", l: { a: "counters", of: { r: "self" }, kind: m[1] }, n: { op: "=", n: 0 } };
  if ((m = s.match(/^x is (\d+) or more$/i))) return { c: "amount", l: { a: "x" }, n: atLeast(Number(m[1])) };
  if ((m = s.match(/^(it|that card|that creature|that permanent|the revealed card|the discarded card|the exiled card|the sacrificed creature|the sacrificed permanent|equipped creature|enchanted creature) (?:is|'s|was|had)(?: a| an)? (.+)$/i)) || (m = s.match(/^(it)'s (?:a |an )?(.+)$/i))) {
    const what = parseRefWord(m[1], on);
    const negate = /^(?:not|n't) /i.test(m[2]);
    const n = parseNoun(m[2].replace(/^not (?:a |an )?/i, ""));
    if (!what || !n || n.zone) return null;
    const is: Cond = { c: "is", what, f: n.f as Filter };
    return negate ? { c: "not", of: is } : is;
  }
  if ((m = s.match(/^(it|that creature) (?:wasn't|isn't) (?:a |an )?(.+)$/i))) {
    const what = parseRefWord(m[1], on);
    const n = parseNoun(m[2]);
    return what && n ? { c: "not", of: { c: "is", what, f: n.f } } : null;
  }
  return null;
}
