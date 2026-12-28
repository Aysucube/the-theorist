// Mana costs, and paying them: which lands and mana rocks to tap so a cost is
// met with the least useful mana, keeping flexible sources and life for later.
import type { Color, Mana, ManaCost, Pip } from "./types";

export const NO_COST: ManaCost = { generic: 0, pips: [], x: 0 };

/** "{2}{B/G}{X}" as generic mana, colored symbols and Xs. */
export function parseCost(text: string | undefined): ManaCost {
  const cost: ManaCost = { generic: 0, pips: [], x: 0 };
  for (const [, symbol] of (text ?? "").matchAll(/\{([^}]+)\}/g)) {
    const s = symbol.toUpperCase();
    if (/^\d+$/.test(s)) cost.generic += Number(s);
    else if (s === "X" || s === "Y" || s === "Z") cost.x++;
    else if (s === "T" || s === "Q" || s === "S" || s === "E") {
      if (s === "S") cost.generic++;
    } else {
      const parts = s.split("/");
      const of = parts.filter((p): p is Mana => "WUBRGC".includes(p) && p.length === 1);
      const pip: Pip = { of };
      if (parts.includes("P")) pip.life = true;
      if (of.length > 0) cost.pips.push(pip);
      else cost.generic++;
    }
  }
  return cost;
}

export const manaValue = (cost: ManaCost, x = 0) => cost.generic + cost.pips.length + cost.x * x;

export function addCosts(a: ManaCost, b: ManaCost): ManaCost {
  return { generic: a.generic + b.generic, pips: [...a.pips, ...b.pips], x: a.x + b.x };
}

/** Its symbols again, for buttons and messages. */
export function costText(cost: ManaCost): string {
  const parts: string[] = Array.from({ length: cost.x }, () => "{X}");
  if (cost.generic > 0 || (cost.pips.length === 0 && cost.x === 0)) parts.push(`{${cost.generic}}`);
  for (const pip of cost.pips) parts.push(`{${[...pip.of, ...(pip.life ? ["P"] : [])].join("/")}}`);
  return parts.join("");
}

/**
 * Something that can make mana now: a land, a rock, a creature. Each unit is
 * one mana and the kinds it can be. `needs` is generic mana it costs to use
 * (a Signet's {1}).
 */
export interface ManaSource {
  id: number;
  ability: number;
  units: Mana[][];
  needs: number;
  /** How much it hurts to use: 0 a plain land, more for creatures, life and one-shot Treasures. */
  price: number;
  life?: number;
}

export interface Payment {
  /** What to tap or sacrifice, and what each unit was used as. */
  use: { source: ManaSource; as: Mana[] }[];
  /** Taken from mana already floating. */
  pool: Partial<Record<Mana, number>>;
  /** Life paid for Phyrexian symbols and the sources that ask for it. */
  life: number;
}

const canBe = (unit: Mana[], pip: Pip) => unit.some((m) => pip.of.includes(m));

/**
 * How to pay a cost from floating mana and these sources, or null when it
 * can't be. Colored symbols are matched first (moving earlier matches when it
 * helps), then generic mana comes from what's already tapped, then from the
 * least useful sources left.
 */
export function pay(cost: ManaCost, x: number, floating: Record<Mana, number>, sources: ManaSource[], lifeLeft = 0): Payment | null {
  const generic = cost.generic + cost.x * x;
  // Floating mana first: it would be lost anyway.
  interface Unit {
    kinds: Mana[];
    from: ManaSource | null;
    at: number;
  }
  const pool: Unit[] = [];
  for (const m of ["C", "W", "U", "B", "R", "G"] as Mana[]) for (let i = 0; i < (floating[m] ?? 0); i++) pool.push({ kinds: [m], from: null, at: i });

  const flexibility = (s: ManaSource) => new Set(s.units.flat()).size;
  const ordered = [...sources].sort((a, b) => a.price - b.price || a.needs - b.needs || flexibility(a) - flexibility(b) || a.units.length - b.units.length);
  const units: Unit[] = [...pool, ...ordered.flatMap((s) => s.units.map((kinds, at) => ({ kinds, from: s, at })))];
  if (units.length === 0 && generic + cost.pips.filter((p) => !p.life).length > 0) return null;

  // Kuhn's matching: symbol → unit, hardest symbols first.
  const matched = new Map<number, number>();
  const symbols = cost.pips.map((pip, i) => ({ pip, i })).sort((a, b) => units.filter((u) => canBe(u.kinds, a.pip)).length - units.filter((u) => canBe(u.kinds, b.pip)).length);
  const unitOf = new Map<number, number>();
  const tryMatch = (i: number, seen: Set<number>): boolean => {
    for (let u = 0; u < units.length; u++) {
      if (seen.has(u) || !canBe(units[u].kinds, cost.pips[i])) continue;
      seen.add(u);
      const holder = matched.get(u);
      if (holder === undefined || tryMatch(holder, seen)) {
        matched.set(u, i);
        unitOf.set(i, u);
        return true;
      }
    }
    return false;
  };
  let life = 0;
  for (const { pip, i } of symbols) {
    if (tryMatch(i, new Set())) continue;
    if (!pip.life || lifeLeft - life <= 2) return null;
    life += 2;
  }

  const used = new Set<number>(matched.keys());
  const tapped = new Set<ManaSource>();
  for (const u of used) if (units[u].from) tapped.add(units[u].from!);
  let owed = generic;
  let seeded = pool.length > 0 || [...tapped].some((s) => s.needs === 0);
  // What's floating or already being tapped costs nothing more.
  const takeFree = () => {
    for (let u = 0; u < units.length && owed > 0; u++) {
      if (used.has(u) || (units[u].from && !tapped.has(units[u].from!))) continue;
      used.add(u);
      owed--;
    }
  };
  for (const s of tapped) owed += s.needs;
  takeFree();
  for (const s of ordered) {
    if (owed <= 0) break;
    if (tapped.has(s)) continue;
    // A Signet can't pay for itself: something else has to start it off.
    if (s.needs > 0 && (!seeded || s.units.length <= s.needs)) continue;
    tapped.add(s);
    if (s.needs === 0) seeded = true;
    owed += s.needs;
    takeFree();
  }
  if (owed > 0) return null;
  if ([...tapped].some((s) => s.needs > 0) && !seeded) return null;

  // Drop anything that turned out not to be needed, dearest first.
  for (const s of [...tapped].sort((a, b) => b.price - a.price || b.units.length - a.units.length)) {
    const mine = units.flatMap((unit, u) => (unit.from === s ? [u] : []));
    if (mine.some((u) => matched.has(u))) continue;
    const spent = mine.filter((u) => used.has(u)).length;
    const spare = units.filter((unit, u) => !used.has(u) && unit.from !== s && (!unit.from || tapped.has(unit.from))).length;
    if (spare < spent - s.needs) continue;
    if (s.needs === 0 && [...tapped].some((o) => o !== s && o.needs > 0) && ![...tapped].some((o) => o !== s && o.needs === 0) && pool.length === 0) continue;
    tapped.delete(s);
    for (const u of mine) used.delete(u);
    owed = spent - s.needs;
    takeFree();
  }

  const payment: Payment = { use: [], pool: {}, life };
  for (const u of used) {
    if (units[u].from) continue;
    const m = units[u].kinds[0];
    payment.pool[m] = (payment.pool[m] ?? 0) + 1;
  }
  for (const s of tapped) {
    const as = s.units.map((kinds, at) => {
      const u = units.findIndex((unit) => unit.from === s && unit.at === at);
      const symbol = matched.get(u);
      return (symbol !== undefined && kinds.find((m) => cost.pips[symbol].of.includes(m))) || kinds[0];
    });
    payment.use.push({ source: s, as });
    payment.life += s.life ?? 0;
  }
  if (payment.life > 0 && lifeLeft <= payment.life) return null;
  return payment;
}

/** The colors in a mana cost, in WUBRG order. */
export function colorsOf(manaCost: string): Color[] {
  return (["W", "U", "B", "R", "G"] as Color[]).filter((c) => new RegExp(`\\{[^}]*${c}[^}]*\\}`).test(manaCost));
}
