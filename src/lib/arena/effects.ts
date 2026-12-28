// Carries out what spells and abilities say, one effect at a time, stopping to
// ask whoever has a choice to make.
import { compileCard, compileCopy, definition } from "./card";
import { DUNGEONS, roomsOf, UNDERCITY } from "./dungeons";
import { parseEffects } from "./effects-text";
import type { Reading } from "./nouns";
import { parseCosts } from "./costs";
import { parseCost } from "./mana";
import { Moves, type Entering, type Flow, type Hit } from "./moves";
import { isCreatureType, isPermanentCard, type CastWay, type Ctx, type Look } from "./table";
import type { Activated, AltCost, CardDef, Color, Cost, Effect, Filter, Mana, ManaCost, Mode, Purpose, Ref, SearchTo, Seat, StackItem, TargetRef, TargetSpec, Who } from "./types";

const COLOR_NAMES: Record<Color, string> = { W: "White", U: "Blue", B: "Black", R: "Red", G: "Green" };
const ORDER: Color[] = ["W", "U", "B", "R", "G"];

/** Whether an effect helps or hurts what it points at. */
export function purposeOf(effects: Effect[], index: number): Purpose {
  const at = (r: Ref | { p: Who } | undefined): boolean => {
    if (!r) return false;
    if ("p" in r) return typeof r.p === "object" && "target" in r.p && r.p.target === index;
    return r.r === "target" && r.i === index;
  };
  const whoAt = (w: Who) => typeof w === "object" && "target" in w && w.target === index;
  for (const e of effects) {
    switch (e.k) {
      case "damage":
        if (at(e.to)) return "harm";
        if (e.from && at(e.from)) return "help";
        break;
      case "destroy":
      case "sacrificeIt":
      case "goad":
        if (at(e.what)) return "harm";
        break;
      case "exile":
      case "phase":
        if (at(e.what)) return effects.some((x) => x.k === "return" || (x.k === "delayed" && x.do.some((y) => y.k === "return"))) || e.k === "phase" ? "help" : "harm";
        break;
      case "bounce":
        if (at(e.what)) return "harm";
        break;
      case "counterSpell":
        if (at(e.what)) return "counter";
        break;
      case "control":
        if (at(e.what)) return "harm";
        break;
      case "fight":
        if (at(e.a)) return "help";
        if (at(e.b)) return "harm";
        break;
      case "pump":
        if (at(e.what)) return (typeof e.p === "number" && e.p < 0) || (typeof e.t === "number" && e.t < 0) || (typeof e.t === "object" && e.t.a === "math" && e.t.r === -1) ? "harm" : "help";
        break;
      case "cant":
        if (at(e.what)) return e.do === "beBlocked" ? "help" : "harm";
        break;
      case "tap":
        if (at(e.what)) return e.untap ? "untap" : "tap";
        break;
      case "counters":
        if (at(e.on)) return e.kind === "-1/-1" || e.kind === "stun" ? "harm" : "help";
        break;
      case "copyToken":
        if (at(e.of)) return "copy";
        break;
      case "copySpell":
        if (at(e.what)) return "copy";
        break;
      case "return":
      case "mayPlay":
        if (at(e.what)) return "return";
        break;
      case "discard":
      case "mill":
      case "strip":
      case "sacrifice":
      case "poison":
      case "exileGrave":
      case "loseGame":
        if (whoAt(e.who)) return "harm";
        break;
      case "life":
        if (whoAt(e.who)) return e.lose ? "harm" : "help";
        break;
      case "draw":
      case "token":
        if (whoAt(e.who)) return "help";
        break;
      case "attach":
      case "setPT":
      case "doubleCounters":
      case "gainAbility":
      case "explore":
      case "connive":
      case "double":
      case "transform":
      case "become":
        if (at("on" in e ? e.on : "to" in e ? e.to : e.what)) return "help";
        break;
      case "if": {
        const inner = purposeOf([...e.then, ...(e.else ?? [])], index);
        if (inner !== "other") return inner;
        break;
      }
      case "may": {
        const inner = purposeOf([...e.do, ...(e.then ?? []), ...(e.else ?? [])], index);
        if (inner !== "other") return inner;
        break;
      }
      case "times":
      case "each":
      case "delayed": {
        const inner = purposeOf(e.do, index);
        if (inner !== "other") return inner;
        break;
      }
    }
  }
  return "other";
}

/** The same effects with their targets numbered from further along. */
export function shift<T>(value: T, by: number): T {
  if (by === 0 || value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map((v) => shift(v, by)) as T;
  const o = value as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(o)) out[k] = (k === "i" && o.r === "target") || (k === "target" && typeof v === "number") ? (v as number) + by : shift(v, by);
  return out as T;
}

/** Overload: "target" becomes "each". */
export function overloaded(effects: Effect[], specs: TargetSpec[]): Effect[] {
  const swap = (value: unknown): unknown => {
    if (value === null || typeof value !== "object") return value;
    if (Array.isArray(value)) return value.map(swap);
    const o = value as Record<string, unknown>;
    if (o.r === "target" && typeof o.i === "number") return { r: "all", f: specs[o.i]?.f ?? {} };
    return Object.fromEntries(Object.entries(o).map(([k, v]) => [k, swap(v)]));
  };
  return swap(effects) as Effect[];
}

export abstract class Effects extends Moves {
  abstract castNow(seat: Seat, way: CastWay, free: boolean): Flow<boolean>;
  /** Turns every daybound and nightbound card the right way up. */
  abstract turnTo(cares?: number[]): void;

  // --- Asking ------------------------------------------------------------------------------

  *pickCards(seat: Seat, ids: number[], min: number, max: number, purpose: Purpose, text: string, more: { source?: number; hidden?: true } = {}): Flow<number[]> {
    max = Math.min(max, ids.length);
    min = Math.min(min, max);
    if (max <= 0) return [];
    // Nothing to decide: every one of them, and no fewer.
    if (min === ids.length) return ids;
    const ans = yield { ask: "cards", seat, ids, min, max, purpose, text, ...more };
    const picked = "ids" in ans ? [...new Set(ans.ids)].filter((id) => ids.includes(id)).slice(0, max) : [];
    for (const id of ids) if (picked.length < min && !picked.includes(id)) picked.push(id);
    return picked;
  }
  *pickOption(seat: Seat, options: string[], text: string, purpose: "yesno" | "mode" | "color" | "type" | "cost" | "player", more: { source?: number; effects?: Effect[]; modes?: Mode[]; seats?: Seat[] } = {}): Flow<number> {
    if (options.length === 1) return 0;
    const ans = yield { ask: "option", seat, options, text, purpose, ...more };
    return "option" in ans && ans.option >= 0 && ans.option < options.length ? ans.option : 0;
  }

  *chooseThing(seat: Seat, id: number, what: "type" | "color"): Flow {
    const o = this.s.objs[id];
    if (what === "color") {
      const i = yield* this.pickOption(seat, ORDER.map((c) => COLOR_NAMES[c]), `${this.name(id)}: choose a color`, "color", { source: id });
      o.chosenColor = ORDER[i];
      this.log("act", `${this.who(seat)} chooses ${COLOR_NAMES[ORDER[i]].toLowerCase()} for ${this.name(id)}`, seat, [id]);
    } else {
      const kinds = this.kinds(seat);
      const i = yield* this.pickOption(seat, kinds, `${this.name(id)}: choose a creature type`, "type", { source: id });
      o.chosenType = kinds[i];
      this.log("act", `${this.who(seat)} chooses ${kinds[i]} for ${this.name(id)}`, seat, [id]);
    }
    this.touch();
  }
  /** Creature types worth naming: the ones in this player's deck, most common first. */
  kinds(seat: Seat): string[] {
    const count = new Map<string, number>();
    for (const o of Object.values(this.s.objs)) {
      if (o.owner !== seat || o.token) continue;
      const def = definition(o.def);
      if (def.types.includes("creature")) for (const sub of def.subs) if (isCreatureType(sub)) count.set(sub, (count.get(sub) ?? 0) + 1);
    }
    const kinds = [...count].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([k]) => k);
    return kinds.length > 0 ? kinds : ["Human", "Elf", "Zombie", "Goblin", "Dragon"];
  }

  /** The objects an effect is about, choosing them now when it says to. */
  protected *resolveRef(ref: Ref, ctx: Ctx, purpose: Purpose, gone = false): Flow<number[]> {
    if (ref.r !== "choose") return this.refs(ref, ctx, gone);
    const n = this.amount(ref.n, ctx);
    const options = this.zoneOf(ref.zone ?? "battlefield", ref.zone && ref.zone !== "battlefield" ? (ref.who ? this.players(ref.who, ctx) : [ctx.you]) : this.alive()).filter((id) => this.matches(id, ref.f, ctx));
    return yield* this.pickCards(ctx.you, options, ref.upTo ? 0 : n, n, purpose, `${this.name(ctx.source)}: choose ${n === 1 ? "one" : `${ref.upTo ? "up to " : ""}${n}`}`, { source: ctx.source });
  }

  // --- Targets and modes -------------------------------------------------------------------

  /** Chooses targets for every spec. Null when the player backs out or it can't be done. */
  *aim(seat: Seat, source: number, effects: Effect[], specs: TargetSpec[], ctx: Ctx, canCancel: boolean, stackId?: number): Flow<TargetRef[][] | null> {
    const out: TargetRef[][] = [];
    ctx.targets = out;
    for (const [index, spec] of specs.entries()) {
      const max = Math.max(0, this.amount(spec.max, ctx));
      let legal = this.legalTargets(spec, ctx, stackId);
      // "Another target creature": not one already chosen for this spell.
      if (/\b(?:another|other)\b/i.test(spec.text)) legal = legal.filter((t) => !out.flat().some((u) => "obj" in t && "obj" in u && t.obj === u.obj));
      if (legal.length < spec.min) return null;
      if (legal.length === 0 || max === 0) {
        out.push([]);
        continue;
      }
      if (!canCancel && spec.min === legal.length && max === spec.min) {
        out.push(legal);
        continue;
      }
      const ans = yield { ask: "targets", seat, spec, legal, min: spec.min, max: Math.min(max, legal.length), purpose: purposeOf(effects, index), source, text: spec.text, effects, index, x: ctx.x, canCancel };
      if ("cancel" in ans && canCancel) return null;
      const same = (a: TargetRef, b: TargetRef) => ("player" in a ? "player" in b && a.player === b.player : "stack" in a ? "stack" in b && a.stack === b.stack : "obj" in b && a.obj === b.obj);
      const chosen: TargetRef[] = [];
      for (const t of "targets" in ans ? ans.targets : []) {
        const real = legal.find((l) => same(l, t));
        if (real && !chosen.some((c) => same(c, real)) && chosen.length < max) chosen.push(real);
      }
      for (const l of legal) if (chosen.length < spec.min && !chosen.includes(l)) chosen.push(l);
      out.push(chosen);
    }
    return out;
  }

  /** Replaces "choose one" with what was chosen. Null when the player backs out. */
  *chooseModes(seat: Seat, source: number, effects: Effect[], specs: TargetSpec[], ctx: Ctx, canCancel: boolean): Flow<{ effects: Effect[]; specs: TargetSpec[]; text?: string } | null> {
    const out: Effect[] = [];
    const all = [...specs];
    const said: string[] = [];
    for (const e of effects) {
      if (e.k !== "modes") {
        out.push(e);
        continue;
      }
      const picked: number[] = [];
      while (picked.length < e.max) {
        const open = e.modes.map((m, i) => ({ m, i })).filter(({ m, i }) => !picked.includes(i) && this.targetable(m.targets, ctx));
        if (open.length === 0) break;
        const done = picked.length >= e.min;
        const options = [...open.map(({ m }) => m.text), ...(done ? ["Done"] : [])];
        if (options.length === 1 && !canCancel) {
          picked.push(open[0].i);
          continue;
        }
        const ans = yield { ask: "option", seat, options, text: e.max > 1 ? `${this.name(source)}: choose ${e.min === e.max ? e.max : `up to ${e.max}`} (${picked.length} chosen)` : `${this.name(source)}: choose one`, source, purpose: "mode", modes: open.map(({ m }) => m), ...(canCancel ? { canCancel: true as const } : {}) };
        if ("cancel" in ans && canCancel) return null;
        const i = "option" in ans ? ans.option : 0;
        if (i >= open.length) break;
        picked.push(open[Math.max(0, i)].i);
      }
      if (picked.length < e.min && !(e.min > 0 && picked.length > 0)) return null;
      for (const i of picked.sort((a, b) => a - b)) {
        out.push(...shift(e.modes[i].effects, all.length));
        all.push(...e.modes[i].targets);
        said.push(e.modes[i].text);
      }
    }
    return { effects: out, specs: all, text: said.length > 0 ? said.join(" ") : undefined };
  }

  // --- Paying ------------------------------------------------------------------------------

  /** Uses a mana ability: it doesn't go on the stack (rule 605.3b). */
  *makeMana(id: number, index: number, as?: Mana[], want: Color[] = []): Flow {
    const o = this.s.objs[id];
    const seat = o.controller;
    const p = this.s.players[seat];
    const ability = this.look(id).abilities[index] as Activated;
    const units = this.manaUnits(id, ability, want);
    const others = ability.effects.filter((e) => e.k !== "mana" && e.k !== "byHand");
    const isLand = this.is(id, "land");
    if (ability.once) o.used[`a${index}`] = this.s.turn;
    for (const c of ability.costs) {
      if (c.p === "tap") {
        o.tapped = true;
        this.touch();
        this.emit({ on: "tapped", obj: id, player: seat });
        this.emit({ on: "tapMana", obj: id, player: seat, kind: isLand ? "land" : undefined });
      } else if (c.p === "life") this.loseLife(seat, this.amount(c.n, this.plain(seat, id)));
      else if (c.p === "removeCounters") this.removeCounters(id, c.kind, this.amount(c.n, this.plain(seat, id)));
      else if (c.p === "sacSelf") this.sacrifice(seat, [id]);
    }
    for (const [i, unit] of units.entries()) p.pool[as?.[i] && unit.includes(as[i]) ? as[i] : unit[0]]++;
    if (others.length > 0) yield* this.run(others, this.plain(seat, id));
  }

  /** Pays mana, tapping what's least useful first. False if it can't be. */
  *spend(seat: Seat, cost: ManaCost, x = 0, except: number[] = [], def?: CardDef, card = -1): Flow<boolean> {
    const p = this.s.players[seat];
    const plan = this.plan(seat, cost, x, except, def ? this.helpers(seat, def, card) : []);
    if (!plan) return false;
    const want = [...new Set(cost.pips.flatMap((pip) => pip.of))].filter((m): m is Color => m !== "C");
    let needs = 0;
    const sourceLife = plan.use.reduce((sum, u) => sum + (u.source.life ?? 0), 0);
    // Plain sources first, so a Signet has something to run on.
    for (const { source, as } of [...plan.use].sort((a, b) => a.source.needs - b.source.needs)) {
      needs += source.needs;
      if (source.ability === -1) {
        this.setTapped(source.id, true);
        p.pool[as[0]]++;
      } else if (source.ability === -2) {
        this.move(source.id, "exile");
        p.pool.C++;
      } else {
        // The right one of several one-mana abilities on the same permanent.
        const list = this.look(source.id).abilities;
        let index = source.ability;
        if (source.units.length === 1 && source.needs === 0) {
          const found = list.findIndex((a, i) => a.t === "activated" && a.mana && this.manaUnits(source.id, a, want).some((unit) => unit.includes(as[0])) && (i === source.ability || a.costs.every((c) => c.p === "tap")));
          if (found >= 0 && !this.manaUnits(source.id, list[index] as Activated, want).some((unit) => unit.includes(as[0]))) index = found;
        }
        yield* this.makeMana(source.id, index, as, want);
      }
    }
    const phyrexian = plan.life - sourceLife;
    const due = { ...cost, generic: cost.generic + needs };
    const from = this.plan2(p.pool, due, x, phyrexian > 0 ? p.life : 0);
    if (!from) return false;
    for (const [m, n] of Object.entries(from)) p.pool[m as Mana] = Math.max(0, p.pool[m as Mana] - n);
    if (phyrexian > 0) this.loseLife(seat, phyrexian);
    this.touch();
    return true;
  }
  protected abstract plan2(pool: Record<Mana, number>, cost: ManaCost, x: number, life: number): Partial<Record<Mana, number>> | null;

  /** Pays everything but the mana, choosing what to give up. Returns what was used, or null if it can't be paid. */
  *payParts(seat: Seat, id: number, costs: Cost[], ctx: Ctx): Flow<number[] | null> {
    if (!costs.every((c) => this.canPayPart(seat, id, c, ctx.x))) return null;
    const used: number[] = [];
    const p = this.s.players[seat];
    const o = this.s.objs[id];
    const name = this.name(id);
    for (const c of costs) {
      const n = "n" in c && c.n !== "hand" ? this.amount(c.n, ctx) : 0;
      if (c.p === "tap") this.setTapped(id, true);
      else if (c.p === "untap") this.setTapped(id, false);
      else if (c.p === "sacSelf") {
        used.push(id);
        this.sacrifice(seat, [id]);
      } else if (c.p === "sac") {
        const ids = yield* this.pickCards(seat, this.field(seat).filter((x) => this.matches(x, c.f, ctx)), n, n, "sacrifice", `${name}: sacrifice ${n === 1 ? "one" : n}`, { source: id });
        used.push(...ids);
        this.sacrifice(seat, ids);
      } else if (c.p === "discard") {
        const ids = c.n === "hand" ? p.hand.filter((x) => x !== id) : yield* this.pickCards(seat, p.hand.filter((x) => x !== id && (!c.f || this.matches(x, c.f, ctx))), n, n, "discard", `${name}: discard ${n === 1 ? "a card" : `${n} cards`}`, { source: id });
        used.push(...ids);
        this.discard(seat, ids);
      } else if (c.p === "discardSelf") {
        this.discard(seat, [id]);
        this.own(id, { on: "cycle", obj: id, player: seat }, seat);
        this.emit({ on: "cycle", obj: id, player: seat });
      } else if (c.p === "life") this.loseLife(seat, n);
      else if (c.p === "removeCounters") this.removeCounters(id, c.kind, n);
      else if (c.p === "tapOthers" && c.power !== undefined) {
        // Crewing and saddling: however many it takes to reach that much power.
        const able = this.field(seat).filter((y) => !this.s.objs[y].tapped && this.matches(y, c.f, ctx)).sort((a, b) => this.look(b).power - this.look(a).power);
        const ids = [...(yield* this.pickCards(seat, able, 1, able.length, "tap", `${name}: tap creatures with total power ${c.power}`, { source: id }))];
        const total = () => ids.reduce((sum, y) => sum + Math.max(0, this.look(y).power), 0);
        for (const y of able) if (total() < c.power && !ids.includes(y)) ids.push(y);
        for (const y of ids) this.setTapped(y, true);
      } else if (c.p === "tapOthers") for (const x of yield* this.pickCards(seat, this.field(seat).filter((y) => !this.s.objs[y].tapped && this.matches(y, c.f, ctx)), n, n, "tap", `${name}: tap ${n}`, { source: id })) {
        used.push(x);
        this.setTapped(x, true);
      } else if (c.p === "blight") for (const x of yield* this.pickCards(seat, this.field(seat).filter((y) => this.is(y, "creature")), 1, 1, "sacrifice", `${name}: put ${n} -1/-1 counter${n === 1 ? "" : "s"} on a creature`, { source: id })) this.addCounters(x, "-1/-1", n, seat);
      else if (c.p === "removeOther") {
        let left = n;
        while (left > 0) {
          const from = this.field(seat).filter((y) => this.matches(y, c.f, ctx) && this.markers(y, c.kind) > 0);
          const [x] = yield* this.pickCards(seat, from, 1, 1, "sacrifice", `${name}: remove a counter (${left} to go)`, { source: id });
          if (x === undefined) break;
          const kind = c.kind === "any" ? Object.entries(this.s.objs[x].counters).find(([, k]) => k > 0)![0] : c.kind;
          this.removeCounters(x, kind, 1);
          left--;
        }
      } else if (c.p === "exileGrave") for (const x of yield* this.pickCards(seat, p.graveyard.filter((y) => y !== id && this.matches(y, c.f, ctx)), n, n, "discard", `${name}: exile ${n} from your graveyard`, { source: id })) {
        used.push(x);
        this.move(x, "exile");
      } else if (c.p === "exileHand") for (const x of yield* this.pickCards(seat, p.hand.filter((y) => y !== id && this.matches(y, c.f, ctx)), n, n, "discard", `${name}: exile ${n} from your hand`, { source: id })) {
        used.push(x);
        this.move(x, "exile");
      } else if (c.p === "marks") p.marks[c.kind] = Math.max(0, (p.marks[c.kind] ?? 0) - n);
      else if (c.p === "exileSelf") this.move(id, "exile");
      else if (c.p === "returnSelf") this.move(id, "hand");
      else if (c.p === "returnOther") for (const x of yield* this.pickCards(seat, this.field(seat).filter((y) => this.matches(y, c.f, ctx)), n, n, "sacrifice", `${name}: return ${n} to hand`, { source: id })) this.move(x, "hand");
      else if (c.p === "loyalty") {
        o.used.loyalty = this.s.turn;
        if (c.sign > 0) this.addCounters(id, "loyalty", n);
        else this.removeCounters(id, "loyalty", n);
      }
    }
    return used;
  }

  /** Whether a player can pay a cost asked of them as something resolves. */
  affordable(seat: Seat, id: number, costs: Cost[], x = 0): boolean {
    return costs.every((c) => (c.p === "mana" ? this.plan(seat, c.cost, x) !== null : this.canPayPart(seat, id, c, x)));
  }
  *payAll(seat: Seat, id: number, costs: Cost[], ctx: Ctx): Flow<number[] | null> {
    for (const c of costs) if (c.p === "mana" && !(yield* this.spend(seat, c.cost, ctx.x))) return null;
    return yield* this.payParts(seat, id, costs.filter((c) => c.p !== "mana"), ctx);
  }

  // --- Effects -------------------------------------------------------------------------------

  protected look0(id: number, seat: Seat): Look {
    const o = this.s.objs[id];
    return o.zone === "battlefield" ? this.look(id) : { ...(this.last.get(id)?.look ?? this.base(o.def)), controller: seat };
  }

  *run(effects: Effect[], ctx: Ctx): Flow {
    for (const [i, e] of effects.entries()) {
      if (this.s.over || this.s.players[ctx.you].lost) return;
      // Several sentences in a row left to the player are one thing to do.
      if (e.k === "byHand") {
        if (effects[i - 1]?.k === "byHand") continue;
        let end = i;
        while (effects[end + 1]?.k === "byHand") end++;
        this.note(ctx.you, effects.slice(i, end + 1).map((x) => (x as typeof e).text).join(" "), ctx.source);
      } else yield* this.one(e, ctx);
      this.touch();
    }
  }

  private *one(e: Effect, ctx: Ctx): Flow {
    const s = this.s;
    const me = ctx.you;
    const src = ctx.source;
    switch (e.k) {
      case "draw": {
        for (const p of this.players(e.who, ctx)) {
          const n = this.amount(e.n, ctx);
          const got = this.draw(p, n);
          if (got.length > 0) this.log("act", `${this.who(p)} draws ${got.length === 1 ? "a card" : `${got.length} cards`}`, p);
          if (p === me) ctx.it = got;
        }
        return;
      }
      case "discard": {
        let most = 0;
        const gone: number[] = [];
        for (const p of this.players(e.who, ctx)) {
          const hand = s.players[p].hand;
          const n = e.n === "hand" ? hand.length : Math.min(hand.length, this.amount(e.n, ctx));
          const ids = e.n === "hand" ? [...hand] : e.random ? this.mix([...hand]).slice(0, n) : yield* this.pickCards(p, [...hand], e.upTo ? 0 : n, n, "discard", `Discard ${n === 1 ? "a card" : e.upTo ? "any number of cards" : `${n} cards`}`, { source: src });
          this.discard(p, ids);
          most = Math.max(most, ids.length);
          gone.push(...ids);
        }
        ctx.it = gone;
        ctx.that = most;
        return;
      }
      case "life": {
        let total = 0;
        for (const p of this.players(e.who, ctx)) {
          const n = this.amount(e.n, ctx);
          total += n;
          if (e.lose) this.loseLife(p, n);
          else this.gainLife(p, n);
        }
        if (e.lose) ctx.that = total;
        return;
      }
      case "setLife":
        for (const p of this.players(e.who, ctx)) {
          const n = this.amount(e.n, ctx) - s.players[p].life;
          if (n > 0) this.gainLife(p, n);
          else this.loseLife(p, -n);
        }
        return;
      case "damage":
        return yield* this.damageEffect(e, ctx);
      case "destroy": {
        const ids = yield* this.resolveRef(e.what, ctx, "harm");
        ctx.it = this.destroy(ids);
        ctx.that = ctx.it.length;
        return;
      }
      case "exile": {
        if (e.what.r === "target") {
          const t = ctx.targets[e.what.i]?.[0];
          if (t && "stack" in t) return void this.counter(t.stack, true);
        }
        const ids = (yield* this.resolveRef(e.what, ctx, e.what.r === "choose" && e.what.zone ? "discard" : "harm")).filter((id) => s.objs[id].zone !== "exile" && s.objs[id].zone !== "gone");
        const source = s.objs[src];
        // "Until this leaves": if it already has, nothing happens (rule 610.3b).
        if (e.until === "leaves" && (source.zone !== "battlefield" || (ctx.zcc !== undefined && source.zcc !== ctx.zcc))) return;
        this.together(() => {
          for (const id of ids) this.move(id, "exile");
        });
        for (const id of ids) if (s.objs[id].zone === "exile") s.objs[id].exiledBy = src;
        if (e.until === "leaves") source.holding = [...(source.holding ?? []), ...ids.filter((id) => s.objs[id].zone === "exile")];
        if (ids.length > 0) this.log("act", `${this.name(src)} exiles ${ids.length > 4 ? `${ids.length} cards` : ids.map((id) => this.name(id)).join(", ")}`, me, [src, ...ids.slice(0, 4)]);
        ctx.it = ids;
        ctx.that = ids.length;
        return;
      }
      case "bounce": {
        const ids = yield* this.resolveRef(e.what, ctx, e.what.r === "choose" && e.what.zone === "hand" ? "bottom" : "harm");
        const libraries = new Set<Seat>();
        this.together(() => {
          for (const id of ids) {
            libraries.add(s.objs[id].owner);
            if (e.to === "hand") this.move(id, "hand");
            else this.move(id, "library", e.to === "bottom" ? "bottom" : "top");
          }
        });
        if (e.to === "shuffle") for (const p of libraries) this.shuffle(p);
        if (ids.length > 0 && !(e.what.r === "choose" && e.what.zone === "hand")) this.log("act", `${ids.map((id) => this.name(id)).slice(0, 5).join(", ")} ${ids.length > 1 ? "go" : "goes"} to ${e.to === "hand" ? "hand" : "the library"}`, me, ids.slice(0, 5));
        ctx.it = ids;
        return;
      }
      case "counterSpell":
        return yield* this.counterEffect(e, ctx);
      case "token": {
        const made: number[] = [];
        for (const p of this.players(e.who, ctx)) {
          const n = this.amount(e.n, ctx);
          const how: Entering = { tapped: e.tapped, attacking: e.attacking ? (ctx.defending ?? ctx.event?.to ?? s.attacks.find((a) => a.id === src)?.to ?? this.opponents(p)[0]) : undefined };
          made.push(...(yield* this.tokens(p, e.token, n, ctx, how)));
        }
        ctx.it = made;
        ctx.that = made.length;
        return;
      }
      case "copyToken": {
        const of = (yield* this.resolveRef(e.of, ctx, "copy", true))[0];
        if (of === undefined) return;
        const made: number[] = [];
        const attacking = e.attacking ? (ctx.defending ?? ctx.event?.to ?? s.attacks.find((a) => a.id === src)?.to ?? this.opponents(me)[0]) : undefined;
        const def = e.except ? compileCopy(this.def(of), e.except).key : s.objs[of].def;
        for (const p of this.players(e.who, ctx)) made.push(...(yield* this.tokensOf(p, def, this.amount(e.n, ctx), { tapped: e.tapped, haste: e.haste, attacking }, ctx)));
        if (e.until === "end") for (const id of made) s.objs[id].exileAtEnd = true;
        ctx.it = made;
        return;
      }
      case "counters": {
        const ids = yield* this.resolveRef(e.on, ctx, e.kind === "-1/-1" ? "harm" : "help");
        for (const id of ids) {
          const n = this.amount(e.n, ctx);
          if (e.kind === "stun") s.objs[id].stun = (s.objs[id].stun ?? 0) + n;
          else this.addCounters(id, e.kind, n, me);
          if (n > 0 && s.objs[id].zone === "battlefield") this.log("act", `${n === 1 ? "A" : n} ${e.kind} counter${n === 1 ? "" : "s"} on ${this.name(id)}`, me, [id]);
        }
        ctx.it = ids;
        return;
      }
      case "removeCounters":
        for (const id of yield* this.resolveRef(e.on, ctx, "other")) this.removeCounters(id, e.kind, this.amount(e.n, ctx));
        return;
      case "doubleCounters":
        for (const id of yield* this.resolveRef(e.on, ctx, "help")) for (const [kind, n] of Object.entries(s.objs[id].counters)) if (n > 0 && (e.kind === "any" || e.kind === kind)) this.addCounters(id, kind, n);
        return;
      case "pump": {
        const ids = yield* this.resolveRef(e.what, ctx, "help");
        const p = this.amount(e.p, ctx);
        const t = this.amount(e.t, ctx);
        for (const id of ids) this.addMod(id, { p, t, kws: e.kws.length > 0 ? e.kws : undefined, lose: e.lose, until: e.lasting ? "ever" : "end" });
        ctx.it = ids;
        return;
      }
      case "double": {
        const ids = yield* this.resolveRef(e.what, ctx, "help");
        for (const id of ids) this.addMod(id, { p: Math.max(0, this.look(id).power), t: e.both ? Math.max(0, this.look(id).toughness) : 0, until: "end" });
        return;
      }
      case "setPT":
        for (const id of yield* this.resolveRef(e.what, ctx, "help")) this.addMod(id, { setP: this.amount(e.p, ctx), setT: this.amount(e.t, ctx), types: e.types, subs: e.subs, kws: e.kws, until: e.lasting ? "ever" : "end" });
        return;
      case "cant":
        for (const id of yield* this.resolveRef(e.what, ctx, e.do === "beBlocked" ? "help" : "harm")) this.addMod(id, { cant: [e.do], until: e.until ?? "end", by: me });
        return;
      case "search":
        return yield* this.searchEffect(e, ctx);
      case "mill": {
        let milled: number[] = [];
        for (const p of this.players(e.who, ctx)) milled = [...milled, ...this.mill(p, this.amount(e.n, ctx))];
        ctx.it = milled;
        ctx.that = milled.length;
        return;
      }
      case "scry":
        yield* this.scry(me, this.amount(e.n, ctx), e.surveil);
        return;
      case "arrange": {
        const ids = s.players[me].library.slice(0, this.amount(e.n, ctx));
        if (ids.length < 2) return;
        const ans = yield { ask: "arrange", seat: me, ids, text: `${this.name(src)}: put these back in any order`, keepAll: true };
        const top = "top" in ans ? ans.top.filter((id) => ids.includes(id)) : ids;
        s.players[me].library.splice(0, ids.length, ...top, ...ids.filter((id) => !top.includes(id)));
        return;
      }
      case "dig":
        return yield* this.digEffect(e, ctx);
      case "return": {
        const ids = (yield* this.resolveRef(e.what, ctx, "return")).filter((id) => ["graveyard", "exile", "hand", "library"].includes(s.objs[id].zone));
        const attacking = e.attacking ? (ctx.defending ?? ctx.event?.to ?? this.opponents(me)[0]) : undefined;
        ctx.it = yield* this.putAway(ids, e.to, { controller: e.control ? me : undefined, tapped: e.tapped, haste: e.haste, flip: e.flip, attacking });
        if (e.counters && e.to === "battlefield") for (const id of ctx.it) this.addCounters(id, e.counters.kind, this.amount(e.counters.n, ctx), me);
        if (e.until === "end") for (const id of ctx.it) s.objs[id].exileAtEnd = true;
        return;
      }
      case "returnChoose":
        for (const p of this.players(e.who, ctx)) {
          const n = this.amount(e.n, ctx);
          const options = s.players[p].graveyard.filter((id) => this.matches(id, e.f, { ...ctx, you: p }));
          const ids = yield* this.pickCards(p, options, Math.min(n, options.length), n, "return", `${this.name(src)}: return ${n === 1 ? "a card" : n >= 99 ? "any number" : `${n} cards`}`, { source: src });
          ctx.it = yield* this.putAway(ids, e.to, { tapped: e.tapped });
        }
        return;
      case "putFromHand": {
        const all: number[] = [];
        for (const p of this.players(e.who, ctx)) {
          const options = s.players[p].hand.filter((id) => this.matches(id, e.f, { ...ctx, you: p }) && isPermanentCard(this.def(id).types));
          const ids = yield* this.pickCards(p, options, 0, this.amount(e.n, ctx), "return", `${this.name(src)}: put onto the battlefield`, { source: src });
          if (ids.length > 0) this.log("act", `${this.who(p)} puts ${ids.map((id) => this.name(id)).join(", ")} onto the battlefield`, p, ids);
          all.push(...(yield* this.enter(ids, { controller: p, tapped: e.tapped, attacking: e.attacking ? (ctx.defending ?? ctx.event?.to ?? this.opponents(p)[0]) : undefined })));
        }
        ctx.that = all.length;
        ctx.it = all;
        return;
      }
      case "sacrifice": {
        const chosen: { p: Seat; ids: number[] }[] = [];
        for (const p of this.players(e.who, ctx)) {
          const n = this.amount(e.n, ctx);
          const options = this.field(p).filter((id) => this.matches(id, { ...e.f, who: undefined }, { ...ctx, you: p }));
          chosen.push({ p, ids: yield* this.pickCards(p, options, e.upTo ? 0 : n, n, "sacrifice", `Sacrifice ${n === 1 ? "one" : n >= 99 ? "any number" : n}`, { source: src }) });
        }
        this.together(() => {
          for (const { p, ids } of chosen) this.sacrifice(p, ids);
        });
        ctx.it = chosen.flatMap((c) => c.ids);
        ctx.that = ctx.it.length;
        return;
      }
      case "exileAfter": {
        const ids = this.refs(e.what, ctx);
        for (const item of s.stack) if (item.kind === "spell" && ids.includes(item.source)) item.exiles = true;
        ctx.it = ids;
        return;
      }
      case "aside": {
        const { it, that } = ctx;
        yield* this.run(e.do, ctx);
        ctx.it = it;
        ctx.that = that;
        return;
      }
      case "sacrificeIt": {
        const ids = this.refs(e.what, ctx);
        for (const id of ids) this.sacrifice(s.objs[id].controller, [id]);
        return;
      }
      case "tap": {
        const ids = yield* this.resolveRef(e.what, ctx, e.untap ? "untap" : "tap");
        for (const id of ids) {
          if (e.stun) {
            s.objs[id].stun = (s.objs[id].stun ?? 0) + 1;
            continue;
          }
          this.setTapped(id, !e.untap);
        }
        ctx.it = ids;
        return;
      }
      case "chooseTap": {
        const ids = yield* this.pickCards(me, this.field().filter((id) => this.matches(id, e.f, ctx)), 0, this.amount(e.n, ctx), e.untap ? "untap" : "tap", this.name(src), { source: src });
        for (const id of ids) this.setTapped(id, !e.untap);
        return;
      }
      case "untapLands": {
        const n = this.amount(e.n, ctx);
        const lands = this.field(me).filter((id) => this.is(id, "land") && s.objs[id].tapped);
        // Lands that make the most mana first.
        lands.sort((a, b) => this.worth(b) - this.worth(a));
        for (const id of lands.slice(0, n)) this.setTapped(id, false);
        return;
      }
      case "mana":
        return yield* this.manaEffect(e, ctx);
      case "extraTurn":
        for (const p of this.players(e.who, ctx)) {
          s.extraTurns.push(p);
          this.log("act", `${this.who(p)} will take an extra turn`, p);
        }
        return;
      case "extraCombat":
        s.extraCombats++;
        return;
      case "control": {
        const ids = yield* this.resolveRef(e.what, ctx, e.to ? "sacrifice" : "harm");
        const taker = e.to ? this.players(e.to, ctx)[0] : me;
        if (taker === undefined) return;
        for (const id of ids) {
          const o = s.objs[id];
          if (e.until === "end" && o.controlUntilEnd === undefined) o.controlUntilEnd = o.controller;
          this.setControl(id, taker);
          if (e.untap) this.setTapped(id, false);
          if (e.haste) this.addMod(id, { kws: ["haste"], until: "end" });
          this.log("act", `${this.who(taker)} gains control of ${this.name(id)}`, taker, [id]);
        }
        ctx.it = ids;
        return;
      }
      case "fight": {
        const a = (yield* this.resolveRef(e.a, ctx, "help"))[0];
        const b = (yield* this.resolveRef(e.b, ctx, "harm"))[0];
        if (a === undefined || b === undefined || !this.is(a, "creature") || !this.is(b, "creature")) return;
        const [la, lb] = [this.look(a), this.look(b)];
        this.hurt([
          { source: a, look: la, to: { id: b }, n: la.power },
          { source: b, look: lb, to: { id: a }, n: lb.power },
        ]);
        return;
      }
      case "proliferate": {
        const options = this.field().filter((id) => Object.values(s.objs[id].counters).some((n) => n > 0));
        const good = (id: number) => (s.objs[id].controller === me) !== ((s.objs[id].counters["-1/-1"] ?? 0) > 0);
        const ids = s.players[me].human ? yield* this.pickCards(me, options, 0, options.length, "help", "Proliferate: choose any number", { source: src }) : options.filter(good);
        for (const id of ids) for (const kind of Object.keys(s.objs[id].counters)) this.addCounters(id, kind, 1);
        for (const p of this.opponents(me)) if (s.players[p].poison > 0) s.players[p].poison++;
        for (const kind of Object.keys(s.players[me].marks)) if (s.players[me].marks[kind] > 0 && kind !== "rad") s.players[me].marks[kind]++;
        this.log("act", `${this.who(me)} proliferates`, me, [src]);
        this.emit({ on: "proliferate", player: me });
        // Tekuthal: once more for each.
        if (!ctx.again) for (let i = this.on("moreProliferate").filter((x) => x.you === me).length; i > 0; i--) yield* this.run([e], { ...ctx, again: true });
        return;
      }
      case "retarget": {
        const t = e.what.r === "target" ? ctx.targets[e.what.i]?.[0] : undefined;
        const item = t && "stack" in t ? s.stack.find((i) => i.id === t.stack) : undefined;
        if (!item || item.specs.length === 0) return;
        const theirs: Ctx = { ...this.plain(item.controller, item.source), x: item.x, kicked: item.kicked };
        // The chooser picks, but what's legal still depends on whose spell it is.
        const legal = item.specs.map((spec) => this.legalTargets(spec, theirs, item.id));
        for (const [i, spec] of item.specs.entries()) {
          if (item.targets[i].length === 0 || legal[i].length === 0) continue;
          const ans = yield { ask: "targets", seat: me, spec, legal: legal[i], min: 0, max: item.targets[i].length, purpose: "other", source: item.source, text: `New target for ${item.name}`, effects: item.effects, index: i, x: item.x, canCancel: false };
          if ("targets" in ans && ans.targets.length > 0) item.targets[i] = ans.targets;
        }
        this.log("stack", `${this.who(me)} changes the target of ${item.name}`, me, [item.source]);
        return;
      }
      case "peek":
        for (const p of this.players(e.who, ctx)) {
          if (s.players[me].human) yield { ask: "cards", seat: me, ids: [...s.players[p].hand], min: 0, max: 0, purpose: "other", text: `${this.who(p)}'s hand`, source: src };
        }
        return;
      case "phase":
        for (const id of yield* this.resolveRef(e.what, ctx, "help")) {
          s.objs[id].phased = true;
          s.attacks = s.attacks.filter((a) => a.id !== id);
          for (const other of s.battlefield) if (s.objs[other].attached === id) s.objs[other].phased = true;
        }
        this.log("act", `${this.name(src)}: phased out`, me, [src]);
        return;
      case "shield":
        for (const p of this.players(e.who, ctx)) s.players[p].shielded = true;
        return;
      case "flashTurn":
        s.players[me].flashy = true;
        return;
      case "gainAbility":
        for (const id of yield* this.resolveRef(e.what, ctx, "help")) {
          s.objs[id].gained = [...(s.objs[id].gained ?? []), ...e.abilities];
          if (e.until === "end") s.objs[id].gainedNow = [...(s.objs[id].gainedNow ?? []), ...e.abilities];
        }
        return;
      case "cumulative": {
        const o = s.objs[src];
        if (o.zone !== "battlefield") return;
        this.addCounters(src, "age", 1);
        const cost: ManaCost = { generic: 0, pips: [], x: 0 };
        for (let i = 0; i < (o.counters.age ?? 0); i++) {
          cost.generic += e.cost.generic;
          cost.pips.push(...e.cost.pips);
        }
        const pays = this.plan(me, cost) !== null && (yield* this.pickOption(me, ["Pay", "Sacrifice it"], `${this.name(src)}: cumulative upkeep (${o.counters.age})`, "cost", { source: src })) === 0;
        if (!pays || !(yield* this.spend(me, cost))) this.sacrifice(me, [src]);
        return;
      }
      case "hideaway": {
        const ids = s.players[me].library.slice(0, e.n);
        const pick = yield* this.pickCards(me, ids, Math.min(1, ids.length), 1, "search", `${this.name(src)}: hide one away`, { source: src, hidden: true });
        for (const id of this.mix(ids.filter((id) => !pick.includes(id)))) this.move(id, "library", "bottom");
        for (const id of pick) this.move(id, "exile");
        s.objs[src].tucked = pick;
        return;
      }
      case "playHeld": {
        const id = s.objs[src].tucked?.[0];
        if (id === undefined || s.objs[id].zone !== "exile") return;
        if ((yield* this.pickOption(me, [`Play ${this.name(id)}`, "Not now"], `${this.name(src)}: play the hidden card for free?`, "yesno", { source: src })) !== 0) return;
        delete s.objs[src].tucked;
        yield* this.playFree(me, id);
        return;
      }
      case "copySpell":
        return yield* this.copyEffect(e, ctx);
      case "win":
        for (const p of this.players(e.who, ctx)) for (const q of this.opponents(p)) this.leave(q, `${this.name(src)}: ${this.who(p)} wins the game`);
        return;
      case "loseGame":
        for (const p of this.players(e.who, ctx)) this.leave(p, `lost to ${this.name(src)}`);
        return;
      case "poison":
        for (const p of this.players(e.who, ctx)) {
          s.players[p].poison += this.amount(e.n, ctx);
          this.log("damage", `${this.who(p)} has ${s.players[p].poison} poison counters`, p);
        }
        return;
      case "extraLand":
        s.players[me].extraLands += e.n;
        return;
      case "impulse": {
        const all: number[] = [];
        for (const p of e.from ? this.players(e.from, ctx) : [me]) {
          const ids = s.players[p].library.slice(0, this.amount(e.n, ctx));
          for (const id of ids) {
            this.move(id, "exile");
            s.objs[id].exiledBy = src;
            if (e.until !== "no") s.objs[id].playUntil = { turn: this.untilTurn(me, e.until), by: me, ...(e.free ? { free: true as const } : {}) };
          }
          if (ids.length > 0 && e.hidden) this.log("act", `${this.who(me)} exiles ${ids.length === 1 ? "a card" : `${ids.length} cards`} from ${this.who(p)}'s library face down and may play ${ids.length > 1 ? "them" : "it"}`, me, [src]);
          else if (ids.length > 0) this.log("act", `${this.who(me)} exiles ${ids.map((id) => this.name(id)).join(", ")}${e.until === "no" ? "" : ` and may play ${ids.length > 1 ? "them" : "it"}`}`, me, ids);
          all.push(...ids);
        }
        ctx.it = all;
        return;
      }
      case "castFree": {
        // One at a time, each on the stack above the last; whatever isn't cast stays where it is.
        const from = (e.hand ? s.players[me].hand : ctx.it).filter((id) => ["exile", "graveyard", "hand"].includes(s.objs[id].zone) && !this.def(id).types.includes("land") && (!e.f || this.matches(id, e.f, ctx)));
        let left = [...from];
        for (let n = this.amount(e.n, ctx); n > 0 && left.length > 0; n--) {
          const [id] = yield* this.pickCards(me, left, 0, 1, "return", `${this.name(src)}: cast one for free?`, { source: src });
          if (id === undefined) break;
          left = left.filter((x) => x !== id);
          yield* this.playFree(me, id);
        }
        return;
      }
      case "shuffle":
        for (const p of this.players(e.who, ctx)) this.shuffle(p);
        return;
      case "sun":
        if (s.night === e.night) return;
        s.night = e.night;
        this.log("act", e.night ? "Night falls" : "Day breaks", me, [src]);
        this.touch();
        this.emit({ on: "dayNight" });
        this.turnTo();
        return;
      case "mayPlay": {
        const ids = this.refs(e.what, ctx, true).filter((id) => s.objs[id].zone === "exile" || s.objs[id].zone === "graveyard");
        for (const id of ids) s.objs[id].playUntil = { turn: this.untilTurn(me, e.until), by: me, ...(e.free ? { free: true as const } : {}) };
        return;
      }
      case "wheel": {
        const seats = this.players(e.who, ctx);
        const typed = e.n;
        const counts = new Map(seats.map((p) => [p, s.players[p].hand.length]));
        const most = Math.max(0, ...counts.values());
        const back = /shuffles their hand/.test(this.def(src).text);
        for (const p of seats) {
          if (back) {
            for (const id of [...s.players[p].hand, ...s.players[p].graveyard]) this.move(id, "library");
            this.shuffle(p);
          } else this.discard(p, [...s.players[p].hand]);
        }
        for (const p of seats) this.draw(p, typeof typed === "number" ? typed : most);
        this.log("act", `Everyone wheels into ${typeof typed === "number" ? typed : most} cards`, me, [src]);
        return;
      }
      case "shuffleGrave":
        for (const p of this.players(e.who, ctx)) {
          for (const id of [...s.players[p].graveyard]) this.move(id, "library");
          this.shuffle(p);
        }
        return;
      case "exileGrave":
        for (const p of this.players(e.who, ctx)) for (const id of [...s.players[p].graveyard]) this.move(id, "exile");
        return;
      case "attach": {
        const what = (yield* this.resolveRef(e.what, ctx, "help"))[0];
        const to = (yield* this.resolveRef(e.to, ctx, "help"))[0];
        if (what === undefined || to === undefined || what === to || s.objs[what].zone !== "battlefield" || s.objs[to].zone !== "battlefield") return;
        s.objs[what].attached = to;
        this.log("act", `${this.name(what)} is attached to ${this.name(to)}`, me, [what, to]);
        return;
      }
      case "goad":
        for (const id of yield* this.resolveRef(e.what, ctx, "harm")) {
          s.objs[id].goadedBy = [...(s.objs[id].goadedBy ?? []), me];
          if (e.ever) s.objs[id].goadedAlways = [...(s.objs[id].goadedAlways ?? []), me];
        }
        return;
      case "transform":
        for (const id of yield* this.resolveRef(e.what, ctx, "help")) this.turnOver(id);
        return;
      case "mark":
        for (const p of this.players(e.who, ctx)) {
          const n = this.amount(e.n, ctx);
          if (n <= 0) continue;
          s.players[p].marks[e.kind] = (s.players[p].marks[e.kind] ?? 0) + n;
          this.log("act", `${this.who(p)} gets ${n} ${e.kind}${e.kind === "energy" ? "" : ` counter${n === 1 ? "" : "s"}`} (${s.players[p].marks[e.kind]})`, p, [src]);
        }
        return;
      case "chance": {
        let won: boolean;
        if (e.clash) {
          const them = this.opponents(me)[Math.floor(this.rand() * this.opponents(me).length)];
          const tops = [me, them].map((p) => s.players[p].library[0]);
          const [mine, theirs] = tops.map((id) => (id === undefined ? 0 : this.def(id).cmc));
          won = mine > theirs;
          this.log("act", `${this.who(me)} clashes with ${this.who(them)}: ${tops.map((id) => (id === undefined ? "nothing" : this.name(id))).join(" against ")}`, me, [src]);
        } else won = this.rand() < 0.5;
        if (won && !e.clash) this.emit({ on: "flipWon", player: me });
        this.log("act", `${this.who(me)} ${won ? "wins" : "loses"} the ${e.clash ? "clash" : "flip"}`, me, [src]);
        return yield* this.run(won ? e.win : e.lose, ctx);
      }
      case "roll": {
        const n = 1 + Math.floor(this.rand() * e.sides);
        this.log("act", `${this.who(me)} rolls a d${e.sides}: ${n}`, me, [src]);
        ctx.that = n;
        this.emit({ on: "rolled", player: me, n });
        return yield* this.run(e.rows.find((r) => r.lo <= n && n <= r.hi)?.do ?? [], ctx);
      }
      case "until":
        return yield* this.untilEffect(e, ctx);
      case "strip":
        for (const p of this.players(e.who, ctx)) {
          const hand = [...s.players[p].hand];
          const options = hand.filter((id) => !e.f || this.matches(id, e.f, { ...ctx, you: p }));
          const n = this.amount(e.n, ctx);
          this.log("act", `${this.who(p)} reveals their hand to ${this.who(me)}`, me, [src]);
          if (options.length === 0) {
            if (s.players[me].human && hand.length > 0) yield { ask: "cards", seat: me, ids: hand, min: 0, max: 0, purpose: "other", text: `${this.who(p)}'s hand has nothing to take`, source: src };
            continue;
          }
          const ids = yield* this.pickCards(me, options, Math.min(n, options.length), n, "harm", `${this.who(p)}'s hand: take ${n === 1 ? "a card" : n}`, { source: src });
          if (e.to === "discard") this.discard(p, ids);
          else for (const id of ids) this.move(id, "exile");
          this.log("act", `${this.who(p)} loses ${ids.map((id) => this.name(id)).join(", ")}`, p, ids);
          ctx.it = ids;
        }
        return;
      case "moveCounters": {
        const from = (yield* this.resolveRef(e.from, ctx, "other", true))[0];
        const to = (yield* this.resolveRef(e.to, ctx, "help"))[0];
        if (from === undefined || to === undefined || from === to) return;
        const here = s.objs[from].zone === "battlefield";
        const counters = here ? s.objs[from].counters : (this.last.get(from)?.counters ?? {});
        for (const [kind, n] of Object.entries(counters)) {
          if (n <= 0 || (e.kind && kind !== e.kind)) continue;
          if (here) this.removeCounters(from, kind, n);
          this.addCounters(to, kind, n, me);
        }
        return;
      }
      case "become":
        for (const id of yield* this.resolveRef(e.what, ctx, "help")) this.addMod(id, { types: e.types, subs: e.subs, colors: e.colors, only: e.only, until: e.lasting ? "ever" : "end" });
        return;
      case "ring":
        return yield* this.ringEffect(ctx);
      case "venture":
        return yield* this.ventureEffect(ctx, e.undercity);
      case "initiative":
        this.seize(me);
        return;
      case "manifest": {
        const all: number[] = [];
        for (const p of e.who ? this.players(e.who, ctx) : [me]) {
          let ids = s.players[p].library.slice(0, e.dread ? 2 : this.amount(e.n, ctx));
          if (e.dread && ids.length > 1) {
            const keep = yield* this.pickCards(p, ids, 1, 1, "return", `${this.name(src)}: put one onto the battlefield face down`, { source: src, hidden: true });
            for (const id of ids) if (!keep.includes(id)) this.move(id, "graveyard");
            ids = keep;
          }
          all.push(...(yield* this.enter(ids, { controller: p, faceDown: true })));
          if (ids.length > 0) this.log("act", `${this.who(p)} puts ${ids.length === 1 ? "a card" : `${ids.length} cards`} onto the battlefield face down`, p, [src]);
        }
        ctx.it = all;
        return;
      }
      case "faceUp": {
        const [one] = e.what ? yield* this.pickCards(me, this.refs(e.what, ctx).filter((id) => s.objs[id].faceDown), 0, 1, "help", `${this.name(src)}: turn one face up?`, { source: src }) : [src];
        if (one === undefined) return;
        const o = s.objs[one];
        if (o.zone !== "battlefield" || !o.faceDown || !o.printed) return;
        o.def = o.printed;
        delete o.printed;
        delete o.faceDown;
        delete o.gained;
        this.touch();
        this.log("act", `${this.who(o.controller)} turns ${this.name(one)} face up`, o.controller, [one]);
        this.emit({ on: "faceUp", obj: one, player: o.controller });
        return;
      }
      case "exploit": {
        const ids = yield* this.pickCards(me, this.field(me).filter((id) => this.is(id, "creature")), 0, 1, "sacrifice", `${this.name(src)} exploits: sacrifice a creature?`, { source: src });
        if (ids.length === 0) return;
        this.sacrifice(me, ids);
        this.emit({ on: "exploit", obj: src, player: me });
        return;
      }
      case "chooseWho": {
        const seats = e.opp ? this.opponents(me) : this.fromYou(me);
        const i = e.random ? Math.floor(this.rand() * seats.length) : yield* this.pickOption(me, seats.map((p) => this.who(p)), `${this.name(src)}: choose ${e.opp ? "an opponent" : "a player"}`, "player", { source: src, seats });
        ctx.who = seats[i];
        this.log("act", `${this.who(me)} chooses ${this.who(seats[i])}`, me, [src]);
        return;
      }
      case "levelUp":
        this.addCounters(src, "level", 1);
        this.log("act", `${this.name(src)} reaches level ${e.n}`, me, [src]);
        return;
      case "monarch":
        for (const p of this.players(e.who, ctx)) this.crown(p);
        return;
      case "fog":
        s.fog = true;
        return;
      case "chooseThing":
        if (e.what === "color") ctx.chosenColor = ORDER[yield* this.pickOption(me, ORDER.map((c) => COLOR_NAMES[c]), `${this.name(src)}: choose a color`, "color", { source: src })];
        else {
          const kinds = this.kinds(me);
          ctx.chosenType = kinds[yield* this.pickOption(me, kinds, `${this.name(src)}: choose a creature type`, "type", { source: src })];
        }
        return;
      case "reveal":
        return;
      case "cascade":
        return yield* this.cascade(e, ctx);
      case "storm": {
        const item = s.stack.find((i) => i.id === ctx.event?.stack);
        const n = s.castThisTurn.length - 1;
        if (item) for (let i = 0; i < Math.min(n, 60); i++) yield* this.copyOnStack(item, me);
        return;
      }
      case "delayed":
        s.delayed.push({ when: e.when, controller: me, source: src, def: s.objs[src].def, effects: e.do, it: [...ctx.it], turn: s.turn });
        return;
      case "may":
        return yield* this.mayEffect(e, ctx);
      case "if":
        return yield* this.run(this.check(e.c, ctx) ? e.then : (e.else ?? []), ctx);
      case "each":
        for (const p of this.players(e.who, ctx)) yield* this.run(e.do, { ...ctx, you: p, who: p });
        return;
      case "times": {
        const n = Math.min(100, this.amount(e.n, ctx));
        const opponents = typeof e.n === "object" && e.n.a === "opponents" ? this.opponents(me) : null;
        for (let i = 0; i < n; i++) yield* this.run(e.do, opponents ? { ...ctx, who: opponents[i], defending: opponents[i] } : ctx);
        return;
      }
      case "modes": {
        const chosen = yield* this.chooseModes(me, src, [e], [], ctx, false);
        if (!chosen) return;
        const targets = yield* this.aim(me, src, chosen.effects, chosen.specs, { ...ctx }, false);
        if (targets) yield* this.run(chosen.effects, { ...ctx, targets });
        return;
      }
      case "emblem": {
        const name = `${this.name(src)} emblem`;
        const def = compileCard({ name: `${name}: ${e.text}`, typeLine: "Emblem", colorIdentity: [], layout: "emblem", oracleText: e.text, keywords: [], cmc: 0 });
        const o = this.make(def.key, me, "command");
        s.emblems.push(o.id);
        this.log("act", `${this.who(me)} gets an emblem: “${e.text}”`, me, [src]);
        return;
      }
      case "connive": {
        for (const id of yield* this.resolveRef(e.what, ctx, "help")) {
          const p = s.objs[id].controller;
          const n = this.amount(e.n, ctx);
          this.draw(p, n);
          const hand = [...s.players[p].hand];
          const ids = yield* this.pickCards(p, hand, Math.min(n, hand.length), n, "discard", `${this.name(id)} connives: discard ${n === 1 ? "a card" : `${n} cards`}`, { source: id });
          const spells = ids.filter((x) => !this.def(x).types.includes("land")).length;
          this.discard(p, ids);
          this.addCounters(id, "+1/+1", spells);
        }
        return;
      }
      case "explore": {
        for (const id of yield* this.resolveRef(e.what, ctx, "help")) {
          const p = s.objs[id].controller;
          this.emit({ on: "explore", obj: id, player: p });
          const top = s.players[p].library[0];
          if (top === undefined) continue;
          this.log("act", `${this.name(id)} explores and reveals ${this.name(top)}`, p, [id, top]);
          if (this.def(top).types.includes("land")) this.move(top, "hand");
          else {
            this.addCounters(id, "+1/+1", 1);
            if ((yield* this.pickOption(p, ["Leave it on top", "Put it into the graveyard"], `${this.name(top)} was revealed`, "yesno", { source: top })) === 1) this.move(top, "graveyard");
          }
        }
        return;
      }
      case "byHand":
        this.note(me, e.text, src);
        return;
    }
  }

  /** Something the engine leaves to the player, said out loud so it isn't missed. */
  note(seat: Seat, text: string, source: number) {
    this.log("hand", `${this.name(source)}: ${text.replace(/~/g, this.name(source))}`, seat, [source]);
    this.s.log[this.s.log.length - 1].todo = true;
  }

  private untilTurn(seat: Seat, until: "turn" | "next" | "ever"): number {
    if (until === "ever") return 1e9;
    if (until === "turn") return this.s.turn;
    // The end of their next turn: once around the table.
    const order = this.s.players.length;
    let n = 1;
    for (let p = this.nextAlive(this.s.active); p !== seat && n < order; p = this.nextAlive(p)) n++;
    return this.s.turn + n;
  }

  protected worth(id: number): number {
    return this.look(id).abilities.reduce((best, a) => (a.t === "activated" && a.mana ? Math.max(best, this.manaUnits(id, a).length) : best), 0);
  }

  *scry(seat: Seat, n: number, surveil?: true): Flow {
    const p = this.s.players[seat];
    const ids = p.library.slice(0, n);
    if (ids.length === 0) return;
    const ans = yield { ask: "arrange", seat, ids, surveil, text: surveil ? `Surveil ${ids.length}` : `Scry ${ids.length}` };
    if ("away" in ans) {
      const away = ans.away.filter((id) => ids.includes(id));
      const top = ans.top.filter((id) => ids.includes(id) && !away.includes(id));
      const rest = ids.filter((id) => !away.includes(id) && !top.includes(id));
      p.library.splice(0, ids.length, ...top, ...rest, ...away);
      for (const id of away) this.move(id, surveil ? "graveyard" : "library", "bottom");
      this.log("act", `${p.name} ${surveil ? "surveils" : "scries"} ${ids.length}${away.length > 0 ? ` (${away.length} ${surveil ? "to the graveyard" : "to the bottom"})` : ""}`, seat);
    }
    this.emit({ on: "scry", player: seat, n: ids.length });
  }

  private *damageEffect(e: Extract<Effect, { k: "damage" }>, ctx: Ctx): Flow {
    const n = this.amount(e.n, ctx);
    const from = e.from ? (yield* this.resolveRef(e.from, ctx, "help", true))[0] : ctx.source;
    if (from === undefined) return;
    const look = this.look0(from, ctx.you);
    const hits: Hit[] = [];
    if ("p" in e.to) for (const seat of this.players(e.to.p, ctx)) hits.push({ source: from, look, to: { seat }, n });
    else if (e.to.r === "target") {
      const chosen = (ctx.targets[e.to.i] ?? []).filter((t) => !("obj" in t) || this.s.objs[t.obj].zcc === t.zcc);
      let left = n;
      for (const [i, t] of chosen.entries()) {
        let share = n;
        if (e.divided) {
          const others = chosen.length - i - 1;
          share = others === 0 ? left : yield* this.pickNumber(ctx.you, Math.min(1, left), Math.max(0, left - others), `${this.name(ctx.source)}: how much to ${"player" in t ? this.who(t.player) : "obj" in t ? this.name(t.obj) : "it"}? (${left} left)`, ctx.source, "obj" in t ? Math.max(1, this.look(t.obj).toughness - this.s.objs[t.obj].damage) : undefined);
          left -= share;
        }
        if ("player" in t) hits.push({ source: from, look, to: { seat: t.player }, n: share });
        else if ("obj" in t) hits.push({ source: from, look, to: { id: t.obj }, n: share });
      }
    } else for (const id of yield* this.resolveRef(e.to, ctx, "harm")) hits.push({ source: from, look, to: { id }, n });
    ctx.that = this.hurt(hits);
    ctx.it = hits.flatMap((h) => ("id" in h.to ? [h.to.id] : []));
  }

  *pickNumber(seat: Seat, min: number, max: number, text: string, source: number, best?: number): Flow<number> {
    if (max <= min) return max;
    const ans = yield { ask: "number", seat, min, max, text, source, best };
    return "number" in ans ? Math.min(max, Math.max(min, Math.floor(ans.number))) : max;
  }

  /** Takes a spell or ability off the stack without resolving it. */
  counter(stackId: number, exile = false): boolean {
    const s = this.s;
    const item = s.stack.find((i) => i.id === stackId);
    if (!item) return false;
    if (item.kind === "spell" && (item.cantBeCountered || this.on("cant").some((e) => e.st.what === "beCountered" && e.st.to !== "self" && e.st.to !== "host" && this.stackMatches(item, e.st.to, this.plain(e.you, e.id))))) {
      this.log("stack", `${item.name} can't be countered`, item.controller, [item.source]);
      return false;
    }
    this.log("stack", `${item.name}${item.kind === "spell" ? "" : "'s ability"} is countered`, item.controller, [item.source]);
    this.forget(item.id, item.controller, definition(item.def).cmc);
    s.stack.splice(s.stack.indexOf(item), 1);
    if (item.kind === "spell" && !item.copy) {
      this.move(item.source, exile || item.alt === "flashback" || item.alt === "escape" ? "exile" : "graveyard");
    }
    this.touch();
    return true;
  }

  private *counterEffect(e: Extract<Effect, { k: "counterSpell" }>, ctx: Ctx): Flow {
    const ids = e.what.r === "target" ? (ctx.targets[e.what.i] ?? []).flatMap((t) => ("stack" in t ? [t.stack] : [])) : ctx.event?.stack !== undefined ? [ctx.event.stack] : [];
    for (const id of ids) {
      const item = this.s.stack.find((i) => i.id === id);
      if (!item) continue;
      if (e.unless !== undefined) {
        const costs: Cost[] | null = typeof e.unless === "string" ? parseCosts(e.unless, { targets: [], it: null, that: null, self: { types: [], subs: [] } }) : [{ p: "mana", cost: parseCost(`{${this.amount(e.unless, ctx)}}`) }];
        const seat = item.controller;
        if (costs && this.affordable(seat, item.source, costs)) {
          const text = typeof e.unless === "string" ? e.unless : `{${this.amount(e.unless, ctx)}}`;
          const pays = (yield* this.pickOption(seat, [`Pay ${text}`, "Don't pay"], `${this.name(ctx.source)}: pay ${text} or ${item.name} is countered`, "cost", { source: ctx.source, effects: [{ k: "counterSpell", what: { r: "that" } }] })) === 0;
          if (pays && (yield* this.payAll(seat, item.source, costs, this.plain(seat, item.source)))) {
            this.log("stack", `${this.who(seat)} pays ${text} for ${item.name}`, seat, [item.source]);
            continue;
          }
        }
      }
      if (this.counter(id, e.exile)) ctx.it = [item.source];
    }
  }

  private *searchEffect(e: Extract<Effect, { k: "search" }>, ctx: Ctx): Flow {
    const s = this.s;
    for (const p of this.players(e.who, ctx)) {
      const zones = e.zones ?? ["library"];
      const pool = zones.flatMap((z) => s.players[p][z]);
      const mine: Ctx = { ...ctx, you: p };
      const options = pool.filter((id) => this.matches(id, e.f, mine) && (e.to !== "battlefield" || isPermanentCard(this.def(id).types)));
      const n = this.amount(e.n, ctx);
      const ids = yield* this.pickCards(p, options, 0, n, "search", `${this.name(ctx.source)}: search for ${n === 1 ? "a card" : n >= 99 ? "any number of cards" : `up to ${n} cards`}`, { source: ctx.source, hidden: true });
      const shown = Object.keys(e.f).length > 0 || e.to === "battlefield" || e.to === "graveyard" || !s.players[p].human;
      const names = Object.keys(e.f).length > 0 || e.to === "battlefield" || e.to === "graveyard" ? ids.map((id) => this.name(id)).join(", ") : ids.length === 1 ? "a card" : `${ids.length} cards`;
      void shown;
      if (zones.includes("library")) this.emit({ on: "searched", player: p });
      this.log("act", ids.length > 0 ? `${this.who(p)} finds ${names}` : `${this.who(p)} searches and finds nothing`, p, names.startsWith("a card") || /^\d+ cards/.test(names) ? undefined : ids);
      if (e.to === "top") {
        for (const id of ids) this.move(id, "exile");
        this.shuffle(p);
        for (const id of ids) this.move(id, "library", "top");
      } else {
        ctx.it = yield* this.putAway(ids, e.to, { controller: e.to === "battlefield" ? p : undefined, tapped: e.tapped });
        this.shuffle(p);
      }
    }
  }

  /** Moves chosen cards where an effect sends them. */
  protected *putAway(ids: number[], to: SearchTo, how: Entering = {}): Flow<number[]> {
    if (to === "battlefield") return yield* this.enter(ids, how);
    this.together(() => {
      for (const id of ids) this.move(id, to === "top" ? "library" : to, "top");
    });
    return ids;
  }

  /** "Reveal cards from the top of your library until you reveal a..." */
  private *untilEffect(e: Extract<Effect, { k: "until" }>, ctx: Ctx): Flow {
    const hits: number[] = [];
    for (const p of this.players(e.who, ctx)) {
      const pile = this.s.players[p].library;
      const under = e.under ? this.known(ctx.event?.obj ?? ctx.source).cmc : Infinity;
      const at = pile.findIndex((id) => this.matches(id, e.f, { ...ctx, you: p }) && this.def(id).cmc < under);
      const seen = pile.slice(0, at < 0 ? pile.length : at + 1);
      const hit = at < 0 ? undefined : pile[at];
      // Set aside where everyone can see them, then sorted out together.
      for (const id of seen) this.move(id, "exile");
      this.log("act", hit === undefined ? `${this.who(p)} finds nothing` : `${this.who(p)} goes through ${seen.length} card${seen.length === 1 ? "" : "s"} to ${this.name(hit)}`, p, hit === undefined ? [ctx.source] : [hit]);
      if (hit !== undefined) {
        hits.push(hit);
        ctx.it = [hit];
        if (e.to === "hold") this.s.objs[hit].exiledBy = ctx.source;
        else if (e.to === "cast") {
          if ((yield* this.pickOption(ctx.you, [`Cast ${this.name(hit)}`, "Don't"], `${this.name(ctx.source)}: cast ${this.name(hit)} for free?`, "yesno", { source: hit })) === 0) yield* this.playFree(ctx.you, hit);
        } else ctx.it = yield* this.putAway([hit], e.to, { controller: e.to === "battlefield" ? p : undefined, tapped: e.tapped });
      }
      if (e.rest === "exile") continue;
      const rest = seen.filter((id) => this.s.objs[id].zone === "exile" && (id !== hit || e.to === "cast"));
      if (e.rest === "graveyard") this.together(() => rest.forEach((id) => this.move(id, "graveyard")));
      else for (const id of this.mix(rest)) this.move(id, "library", "bottom");
      if (e.rest === "shuffle") this.shuffle(p);
    }
    if (e.to === "hold") ctx.it = hits;
  }

  /** The Ring tempts you: one more of its abilities, and a new bearer (rule 701.54). */
  private *ringEffect(ctx: Ctx): Flow {
    const me = ctx.you;
    const p = this.s.players[me];
    p.ring = Math.min(4, p.ring + 1);
    this.log("act", `The Ring tempts ${p.name}`, me, [ctx.source]);
    const mine = this.field(me).filter((id) => this.is(id, "creature"));
    const pick = (yield* this.pickCards(me, mine, Math.min(1, mine.length), 1, "help", "Choose your Ring-bearer", { source: ctx.source }))[0];
    for (const o of Object.values(this.s.objs)) {
      if (o.controller !== me || !o.ringBearer) continue;
      delete o.ringBearer;
      o.gained = o.gained?.filter((a) => !a.text.startsWith("The Ring"));
    }
    if (pick !== undefined) {
      const o = this.s.objs[pick];
      o.ringBearer = true;
      o.gained = [
        ...(o.gained ?? []),
        ...(p.ring >= 2 ? [{ t: "trigger" as const, on: "attacks" as const, self: true as const, effects: [{ k: "draw" as const, who: "you" as const, n: 1 }, { k: "discard" as const, who: "you" as const, n: 1 }], targets: [], text: "The Ring: draw a card, then discard a card." }] : []),
        ...(p.ring >= 3 ? [{ t: "trigger" as const, on: "blocked" as const, self: true as const, effects: [{ k: "delayed" as const, when: "combatEnd" as const, do: [{ k: "sacrificeIt" as const, what: { r: "all" as const, f: { blocks: true as const } } }] }], targets: [], text: "The Ring: whatever blocks it is sacrificed at end of combat." }] : []),
        ...(p.ring >= 4 ? [{ t: "trigger" as const, on: "combatDamage" as const, self: true as const, effects: [{ k: "life" as const, who: "opps" as const, n: 3, lose: true as const }], targets: [], text: "The Ring: each opponent loses 3 life." }] : []),
      ];
      this.log("act", `${this.name(pick)} is ${p.name}'s Ring-bearer`, me, [pick]);
    }
    this.touch();
    this.emit({ on: "ring", player: me });
  }

  /** Into a dungeon, or a room further on (rule 701.49). The room's ability goes on the stack. */
  private *ventureEffect(ctx: Ctx, undercity?: true): Flow {
    const p = this.s.players[ctx.you];
    if (!p.room) {
      const names = undercity ? [UNDERCITY] : Object.keys(DUNGEONS);
      const i = yield* this.pickOption(ctx.you, names, "Venture into which dungeon?", "mode", { source: ctx.source });
      p.room = { dungeon: names[i], room: 0 };
    } else {
      const next = roomsOf(p.room.dungeon)[p.room.room].next;
      const rooms = roomsOf(p.room.dungeon);
      const i = yield* this.pickOption(ctx.you, next.map((n) => `${rooms[n].name}: ${rooms[n].text}`), `${p.room.dungeon}: which room next?`, "mode", { source: ctx.source });
      p.room = { ...p.room, room: next[i] };
    }
    const { dungeon, room: at } = p.room;
    const room = roomsOf(dungeon)[at];
    this.log("act", `${p.name} enters ${room.name} (${dungeon})`, ctx.you, [ctx.source]);
    if (room.next.length === 0) {
      p.dungeons++;
      delete p.room;
      this.log("act", `${p.name} completes ${dungeon}`, ctx.you, [ctx.source]);
      this.emit({ on: "dungeon", player: ctx.you });
    }
    const on: Reading = { targets: [], it: null, that: null, self: { types: [], subs: [] } };
    const { effects } = parseEffects(room.text, on);
    this.s.waiting.push({ trigger: { t: "trigger", on: "enters", effects, targets: on.targets, text: `${room.name}: ${room.text}` }, source: ctx.source, def: this.s.objs[ctx.source].def, controller: ctx.you, event: { on: "enters", player: ctx.you } });
  }

  private *digEffect(e: Extract<Effect, { k: "dig" }>, ctx: Ctx): Flow {
    const p = this.s.players[ctx.you];
    const ids = p.library.slice(0, this.amount(e.n, ctx));
    if (ids.length === 0) return;
    const take = Math.min(this.amount(e.take, ctx), ids.length);
    const options = ids.filter((id) => (!e.f || this.matches(id, e.f, ctx)) && (e.to !== "battlefield" || isPermanentCard(this.def(id).types)));
    // Show everything looked at, even when nothing in it can be taken.
    const picked = e.each ? yield* this.oneOfEach(options, ctx) : options.length === 0 && !p.human ? [] : yield* this.pickCards(ctx.you, options, e.upTo ? 0 : Math.min(take, options.length), take, "search", `${this.name(ctx.source)}: take ${take >= 99 ? "any number" : take === 1 ? "one" : `up to ${take}`} of the top ${ids.length}`, { source: ctx.source, hidden: true });
    let rest = ids.filter((id) => !picked.includes(id));
    if (e.also) {
      const more = e.also;
      const others = rest.filter((id) => (!more.f || this.matches(id, more.f, ctx)) && (more.to !== "battlefield" || isPermanentCard(this.def(id).types)));
      const second = others.length === 0 ? [] : yield* this.pickCards(ctx.you, others, 0, more.take, "search", `${this.name(ctx.source)}: take ${more.take >= 99 ? "any number" : `up to ${more.take}`} of the rest`, { source: ctx.source, hidden: true });
      rest = rest.filter((id) => !second.includes(id));
      yield* this.putAway(second, more.to, { controller: more.to === "battlefield" ? ctx.you : undefined, tapped: more.tapped });
    }
    if (e.rest === "graveyard") {
      this.together(() => {
        for (const id of rest) {
          this.move(id, "graveyard");
          this.emit({ on: "mill", obj: id, player: ctx.you });
        }
      });
    } else if (e.rest === "hand") for (const id of rest) this.move(id, "hand");
    else if (e.rest === "bottom") for (const id of this.mix(rest)) this.move(id, "library", "bottom");
    ctx.it = yield* this.putAway(picked, e.to, { controller: e.to === "battlefield" ? ctx.you : undefined, tapped: e.tapped, attacking: e.attacking ? (ctx.defending ?? ctx.event?.to ?? this.opponents(ctx.you)[0]) : undefined });
    ctx.that = picked.length;
    if (picked.length > 0) this.log("act", `${p.name} takes ${e.f || e.to === "battlefield" ? picked.map((id) => this.name(id)).join(", ") : picked.length === 1 ? "a card" : `${picked.length} cards`}`, ctx.you, e.f || e.to === "battlefield" ? picked : undefined);
  }

  /** "For each card type, you may take a card of that type." */
  private *oneOfEach(ids: number[], ctx: Ctx): Flow<number[]> {
    const out: number[] = [];
    for (const type of ["creature", "land", "artifact", "enchantment", "planeswalker", "instant", "sorcery", "battle"]) {
      const some = ids.filter((id) => !out.includes(id) && this.def(id).types.includes(type));
      if (some.length > 0) out.push(...(yield* this.pickCards(ctx.you, some, 0, 1, "search", `${this.name(ctx.source)}: take ${/^[aeiou]/.test(type) ? "an" : "a"} ${type}`, { source: ctx.source, hidden: true })));
    }
    return out;
  }

  private *manaEffect(e: Extract<Effect, { k: "mana" }>, ctx: Ctx): Flow {
    for (const p of this.players(e.who, ctx)) {
      const n = e.n === undefined ? 1 : Math.min(200, this.amount(e.n, ctx));
      const colors = this.s.players[p].colors;
      let same: Mana | undefined;
      for (let i = 0; i < n; i++) {
        for (const unit of e.units) {
          let kinds = e.from === "identity" ? unit.filter((m) => colors.includes(m as Color)) : unit;
          if (kinds.length === 0) kinds = unit;
          let m: Mana | undefined = same ?? kinds[0];
          if (!same && kinds.length > 1) {
            // All of it one color unless the player says otherwise each time.
            const i2 = n > 6 && i > 0 ? -1 : yield* this.pickOption(p, kinds.map((k) => (k === "C" ? "Colorless" : COLOR_NAMES[k])), `${this.name(ctx.source)}: add which mana?`, "color", { source: ctx.source });
            m = kinds[Math.max(0, i2)];
            if (e.oneColor || n > 6) same = m;
          }
          if (!m) continue;
          this.s.players[p].pool[m]++;
          if (e.lasts) (this.s.players[p].kept ??= {})[m] = (this.s.players[p].kept?.[m] ?? 0) + 1;
        }
      }
      this.log("act", `${this.who(p)} adds ${n * e.units.length} mana`, p);
    }
  }

  private *mayEffect(e: Extract<Effect, { k: "may" }>, ctx: Ctx): Flow {
    for (const p of this.players(e.who ?? "you", ctx)) {
      const costs = e.cost ?? [];
      const body = [...e.do, ...(e.then ?? [])];
      const can = this.affordable(p, ctx.source, costs, ctx.x);
      // "You may" about something that isn't possible any more isn't a question.
      const why = (e.why ?? e.do.map((x) => ("text" in x ? x.text : "")).join(" ")).replace(/~/g, this.name(ctx.source));
      const yes = can && (yield* this.pickOption(p, costs.length > 0 ? ["Pay", "Don't"] : ["Yes", "No"], `${this.name(ctx.source)}: ${why}?`, costs.length > 0 ? "cost" : "yesno", { source: ctx.source, effects: body.length > 0 ? body : e.else ? [{ k: "each", who: "you", do: e.else }] : [] })) === 0;
      const inner: Ctx = p === ctx.you ? ctx : { ...ctx };
      if (!yes) {
        if (e.else) yield* this.run(e.else, inner);
        continue;
      }
      if (costs.length > 0) {
        const paid = yield* this.payAll(p, ctx.source, costs, { ...ctx, you: p });
        if (!paid) {
          if (e.else) yield* this.run(e.else, inner);
          continue;
        }
        if (paid.length > 0) ctx.it = paid;
      }
      yield* this.run(e.do, inner);
      if (e.then) yield* this.run(e.then, inner);
    }
  }

  /** A copy of a spell or ability, made on the stack rather than cast (rule 707.10). */
  private pushCopy(item: StackItem, seat: Seat, targets: StackItem["targets"]) {
    this.s.stack.push({ ...item, id: this.s.nextId++, controller: seat, copy: true, targets });
    this.log("stack", `${this.who(seat)} copies ${item.name}`, seat, [item.source]);
    this.touch();
  }
  *copyOnStack(item: StackItem, seat: Seat): Flow {
    const copy: StackItem = { ...item, id: this.s.nextId++, controller: seat, copy: true, targets: item.targets.map((t) => [...t]) };
    if (copy.specs.length > 0) {
      const again = (yield* this.pickOption(seat, ["Keep the same targets", "Choose new targets"], `Copy of ${item.name}`, "yesno", { source: item.source })) === 1;
      if (again) {
        const targets = yield* this.aim(seat, item.source, item.effects, item.specs, { ...this.plain(seat, item.source), x: item.x, kicked: item.kicked }, false);
        if (targets) copy.targets = targets;
      }
    }
    this.s.stack.push(copy);
    this.log("stack", `${this.who(seat)} copies ${item.name}`, seat, [item.source]);
    this.touch();
  }
  private *copyEffect(e: Extract<Effect, { k: "copySpell" }>, ctx: Ctx): Flow {
    const id = e.what.r === "target" ? ctx.targets[e.what.i]?.flatMap((t) => ("stack" in t ? [t.stack] : []))[0] : ctx.event?.stack;
    const item = this.s.stack.find((i) => i.id === id);
    if (item && e.spread) {
      const spec = item.specs[0];
      const now = item.targets.flat().flatMap((t) => ("obj" in t ? [t.obj] : []));
      const others = spec ? this.legalTargets(spec, { ...this.plain(ctx.you, item.source), x: item.x }).filter((t) => "obj" in t && !now.includes(t.obj) && this.is(t.obj, "creature") && this.s.objs[t.obj].controller === ctx.you) : [];
      for (const t of others.slice(0, 40)) this.pushCopy(item, ctx.you, [[t]]);
      return;
    }
    if (item) for (let i = 0; i < Math.min(20, this.amount(e.n, ctx)); i++) yield* this.copyOnStack(item, ctx.you);
  }

  private *cascade(e: Extract<Effect, { k: "cascade" }>, ctx: Ctx): Flow {
    const p = this.s.players[ctx.you];
    const under = e.max !== undefined ? this.amount(e.max, ctx) + 1 : this.def(ctx.source).cmc;
    const seen: number[] = [];
    let hit: number | undefined;
    while (p.library.length > 0) {
      const id = p.library[0];
      this.move(id, "exile");
      seen.push(id);
      const def = this.def(id);
      if (!def.types.includes("land") && def.cmc < under) {
        hit = id;
        break;
      }
    }
    if (hit !== undefined) {
      this.log("act", `${p.name} ${e.max !== undefined ? "discovers" : "cascades into"} ${this.name(hit)}`, ctx.you, [hit]);
      const cast = (yield* this.pickOption(ctx.you, [`Cast ${this.name(hit)}`, e.max !== undefined ? "Put it into your hand" : "Don't cast it"], `${this.name(ctx.source)}: cast ${this.name(hit)} for free?`, "yesno", { source: hit })) === 0;
      if (cast) yield* this.playFree(ctx.you, hit);
      else if (e.max !== undefined) this.move(hit, "hand");
    }
    for (const id of this.mix(seen.filter((id) => this.s.objs[id].zone === "exile"))) this.move(id, "library", "bottom");
  }

  /** Casts or plays a card without paying for it. */
  *playFree(seat: Seat, id: number): Flow<boolean> {
    if (this.def(id).types.includes("land")) {
      yield* this.enter([id], { controller: seat });
      return true;
    }
    return yield* this.castNow(seat, { id }, true);
  }
}

export type { AltCost, Filter };
