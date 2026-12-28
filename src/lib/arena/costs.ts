// Reads what an ability or an additional cost asks for: "{2}, {T}, Sacrifice a creature".
import { NUM, parseAmount, parseNoun, parseNumber, type Reading } from "./nouns";
import { parseCost } from "./mana";
import type { Cost, Filter } from "./types";

/** Every part of a cost, or null if any of it isn't understood. */
export function parseCosts(text: string, on: Reading): Cost[] | null {
  const out: Cost[] = [];
  // Commas split parts, except inside "sacrifice an artifact, creature, or land".
  const parts = text
    .trim()
    .replace(/\.$/, "")
    .split(/,\s*(?=\{|sacrifice|discard|pay|remove|tap|untap|exile|return|put|mill|reveal|forage)/i)
    .flatMap((p) => p.split(/ and (?=pay |sacrifice |discard |exile |\{|\d+ life)/i));
  for (const raw of parts) {
    const p = raw.trim();
    let m: RegExpMatchArray | null;
    if (/^\{T\}$/i.test(p)) out.push({ p: "tap" });
    else if (/^\{Q\}$/i.test(p)) out.push({ p: "untap" });
    else if (/^(?:pay )?(?:\{[^}]+\})+$/i.test(p)) {
      const energy = (p.match(/\{E\}/g) ?? []).length;
      const mana = p.replace(/\{E\}/g, "").replace(/^pay /i, "").trim();
      if (energy > 0) out.push({ p: "marks", kind: "energy", n: energy });
      if (mana) out.push({ p: "mana", cost: parseCost(mana) });
    } else if ((m = p.match(/^pay (\d+|x|half your) life(?:, rounded up)?$/i))) {
      const half = /half/i.test(m[1]);
      out.push({ p: "life", n: half ? { a: "math", op: "halfup", l: { a: "life", who: "you" }, r: 2 } : parseNumber(m[1], on)! });
    } else if ((m = p.match(/^(\d+) life$/i))) out.push({ p: "life", n: Number(m[1]) });
    else if ((m = p.match(/^pay life equal to (.+)$/i))) {
      const n = parseAmount(m[1], on);
      if (n === null) return null;
      out.push({ p: "life", n });
    } else if ((m = p.match(new RegExp(`^exile (${NUM}) (.*?)cards? from your hand$`, "i")))) {
      const what = m[2].trim() ? parseNoun(`${m[2].trim()} card`) : { f: {} };
      if (!what) return null;
      out.push({ p: "exileHand", n: parseNumber(m[1], on) ?? 1, f: what.f });
    } else if ((m = p.match(/^pay (\w+) \{E\}$/i)) && parseNumber(m[1], on) !== null) out.push({ p: "marks", kind: "energy", n: parseNumber(m[1], on)! });
    else if (/^forage$/i.test(p)) out.push({ p: "exileGrave", n: 3, f: {} });
    else if ((m = p.match(/^blight (\d+|x)$/i))) out.push({ p: "blight", n: parseNumber(m[1], on)! });
    else if ((m = p.match(/^pay an amount of \{E\} equal to (.+)$/i))) {
      const n = parseAmount(m[1], on);
      if (n === null) return null;
      out.push({ p: "marks", kind: "energy", n });
    } else if ((m = p.match(new RegExp(`^remove (${NUM}) (?:([+-]1/[+-]1|\\w+) )?counters? from (?:among )?(?:a |an |another )?(.+ you control)$`, "i"))) && m[2] !== "or") {
      const n = parseNumber(m[1], on);
      const what = parseNoun(m[3]);
      if (n === null || !what || what.zone) return null;
      out.push({ p: "removeOther", kind: m[2]?.toLowerCase() ?? "any", n, f: { ...what.f, ...(/ another /i.test(p) ? { other: true as const } : {}) } });
    } else if (/^sacrifice (?:~|it)$/i.test(p)) out.push({ p: "sacSelf" });
    else if ((m = p.match(new RegExp(`^sacrifice (${NUM}|x) (.+)$`, "i")))) {
      const n = parseNumber(m[1], on);
      const what = parseNoun(m[2]);
      if (n === null || !what || what.zone) return null;
      out.push({ p: "sac", n, f: { ...what.f, ...(/^another$/i.test(m[1]) ? { other: true as const } : {}) } });
    } else if (/^discard ~$/i.test(p)) out.push({ p: "discardSelf" });
    else if (/^discard your hand$/i.test(p)) out.push({ p: "discard", n: "hand" });
    else if ((m = p.match(new RegExp(`^discard (${NUM}) (.*?)cards?(?: at random)?$`, "i")))) {
      const n = parseNumber(m[1], on);
      const what = m[2].trim() ? parseNoun(`${m[2].trim()} card`) : null;
      if (n === null || (m[2].trim() && !what)) return null;
      out.push({ p: "discard", n, f: what?.f });
    } else if ((m = p.match(new RegExp(`^remove (${NUM}|all|any number of) ([+-]1/[+-]1|\\w+) counters? from (?:~|it)$`, "i")))) {
      const n = parseNumber(m[1], on);
      if (n === null) return null;
      out.push({ p: "removeCounters", kind: m[2].toLowerCase(), n });
    } else if ((m = p.match(new RegExp(`^tap (${NUM}) (?:other )?untapped (.+)$`, "i")))) {
      const n = parseNumber(m[1], on);
      const what = parseNoun(m[2]);
      if (n === null || !what) return null;
      const f: Filter = { ...what.f, ...(/^tap another|other untapped/i.test(p) ? { other: true as const } : {}) };
      out.push({ p: "tapOthers", n, f });
    } else if (/^exile ~(?: from your (?:graveyard|hand))?$/i.test(p)) out.push({ p: "exileSelf" });
    else if ((m = p.match(new RegExp(`^exile (${NUM}) (other )?(.*?)cards? from your graveyard$`, "i")))) {
      const n = parseNumber(m[1], on);
      const what = m[3].trim() ? parseNoun(`${m[3].trim()} card`) : { f: {} };
      if (n === null || !what) return null;
      out.push({ p: "exileGrave", n, f: { ...what.f, ...(m[2] || /another/i.test(m[1]) ? { other: true as const } : {}) } });
    } else if (/^return ~ to its owner's hand$/i.test(p)) out.push({ p: "returnSelf" });
    else if ((m = p.match(new RegExp(`^return (${NUM}) (.+) to (?:its owner's|their owner's|your) hand$`, "i")))) {
      const n = parseNumber(m[1], on);
      const what = parseNoun(m[2]);
      if (n === null || !what || what.zone) return null;
      out.push({ p: "returnOther", n, f: what.f });
    } else return null;
  }
  return out.length > 0 ? out : null;
}
