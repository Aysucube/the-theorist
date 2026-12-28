// The table as it stands: what every permanent looks like once all the bonuses
// are counted, what matches a phrase, what can be targeted, and what can be
// paid for. Nothing here changes the game; moves.ts and game.ts do that.
import { definition, keywordTriggers } from "./card";
import { COLOR_WORDS } from "./nouns";
import { addCosts, pay, type ManaSource, type Payment } from "./mana";
import type {
  Ability, Activated, AltCost, Amount, CardDef, Color, Compare, Cond, Cost, Effect, EventKind, Filter, GameEvent, GameState, Mana, ManaCost, Obj, Player, Ref, Scope, Seat, Static, TargetRef, TargetSpec, Trigger, Who, Zone,
} from "./types";

/** What a permanent (or card) is right now, after everything that changes it. */
export interface Look {
  name: string;
  /** Types and supertypes, "token" included. */
  types: string[];
  subs: string[];
  colors: Color[];
  cmc: number;
  power: number;
  toughness: number;
  kws: Set<string>;
  abilities: Ability[];
  controller: Seat;
}

/** Everything a resolving effect can refer to. */
export interface Ctx {
  you: Seat;
  source: number;
  /** The source's zone-change count when this was created, so a new object isn't mistaken for it. */
  zcc?: number;
  x: number;
  kicked: number;
  targets: TargetRef[][];
  /** "it", "them": what the step before touched. */
  it: number[];
  /** "the sacrificed creature": what was given up to pay for it. */
  paid?: number[];
  /** Times it has resolved this turn. */
  nth?: number;
  /** "that much". */
  that: number;
  /** "that player". */
  who?: Seat;
  defending?: Seat;
  event?: GameEvent;
  chosenType?: string;
  chosenColor?: Color;
  /** Doing it over because something doubled it. */
  again?: true;
  cast?: boolean;
  alt?: AltCost["kind"];
}

export const LAND_TYPES = ["Plains", "Island", "Swamp", "Mountain", "Forest", "Gate", "Desert", "Cave", "Locus", "Sphere", "Town", "Urza's", "Mine", "Tower", "Power-Plant", "Lair"];
const OTHER_SUBS = new Set([...LAND_TYPES, "Aura", "Equipment", "Vehicle", "Saga", "Treasure", "Food", "Clue", "Blood", "Map", "Shrine", "Curse", "Background", "Class", "Room", "Case", "Gold", "Powerstone", "Fortification", "Rune", "Cartouche", "Adventure", "Arcane", "Trap", "Lesson"]);
export const isCreatureType = (sub: string) => !OTHER_SUBS.has(sub);
const PERMANENTS = ["creature", "artifact", "enchantment", "land", "planeswalker", "battle"];
export const isPermanentCard = (types: string[]) => types.some((t) => PERMANENTS.includes(t));

export const landColors: Record<string, Mana> = { Plains: "W", Island: "U", Swamp: "B", Mountain: "R", Forest: "G" };

export interface Watcher {
  id: number;
  controller: Seat;
  look: Look;
  attached?: number;
  def: string;
  /** The trigger and its place among the source's abilities. */
  trigger: Trigger;
  index: number;
}

/** A way of casting a card. */
export interface CastWay {
  id: number;
  alt?: AltCost["kind"];
  back?: true;
}

/** What "affinity for" counts, by name. */
const AFFINITY: Record<string, Filter> = { creatures: { types: ["creature"] }, artifacts: { types: ["artifact"] }, enchantments: { types: ["enchantment"] }, lands: { types: ["land"] } };

const statOf = (look: Look, stat: "power" | "toughness" | "cmc") => look[stat];

export class Table {
  s: GameState;
  /** What each permanent looked like when it last left the battlefield (rule 603.10a). */
  last = new Map<number, { look: Look; counters: Record<string, number>; attached?: number; zcc: number; hurtBy?: number[]; attacking?: Seat }>();
  private looks: Map<number, Look> | null = null;
  private watching: Map<EventKind, Watcher[]> | null = null;
  private statics: { st: Static; id: number; you: Seat }[] = [];
  private bases = new Map<string, Look>();
  /** Which cards do something from a graveyard or the command zone. */
  private reaching = new Map<string, boolean>();
  private sourceCache: { key: string; sources: ManaSource[] } | null = null;

  constructor(state: GameState) {
    this.s = state;
  }

  /** Something changed: everything worked out about the table is stale. */
  touch() {
    this.looks = null;
    this.watching = null;
    this.sourceCache = null;
  }

  obj(id: number): Obj {
    return this.s.objs[id];
  }
  player(seat: Seat): Player {
    return this.s.players[seat];
  }
  def(id: number): CardDef {
    return definition(this.s.objs[id].def);
  }
  name(id: number): string {
    const o = this.s.objs[id];
    return o ? definition(o.def).name : "something";
  }
  alive(): Seat[] {
    return this.s.players.filter((p) => !p.lost).map((p) => p.seat);
  }
  opponents(seat: Seat): Seat[] {
    return this.alive().filter((p) => p !== seat);
  }
  /** Players in turn order starting from the active one. */
  apnap(): Seat[] {
    const n = this.s.players.length;
    return Array.from({ length: n }, (_, i) => (this.s.active + i) % n).filter((p) => !this.s.players[p].lost);
  }
  nextAlive(seat: Seat): Seat {
    const n = this.s.players.length;
    for (let i = 1; i <= n; i++) if (!this.s.players[(seat + i) % n].lost) return (seat + i) % n;
    return seat;
  }

  field(seat?: Seat): number[] {
    return this.s.battlefield.filter((id) => !this.s.objs[id].phased && (seat === undefined || this.s.objs[id].controller === seat));
  }

  // --- What things look like ---------------------------------------------------------------

  base(key: string): Look {
    let look = this.bases.get(key);
    if (!look) {
      const def = definition(key);
      look = { name: def.name, types: [...def.supers, ...def.types], subs: def.subs, colors: def.colors, cmc: def.cmc, power: def.power ?? 0, toughness: def.toughness ?? 0, kws: new Set(def.keywords), abilities: def.abilities, controller: 0 };
      this.bases.set(key, look);
    }
    return look;
  }

  look(id: number): Look {
    const o = this.s.objs[id];
    if (o.zone === "battlefield") {
      const now = this.all().get(id);
      if (now) return now;
    }
    return { ...this.base(o.def), controller: o.zone === "stack" ? o.controller : o.owner };
  }

  /** As it is, or as it last was if it has left the battlefield. */
  known(id: number): Look {
    const o = this.s.objs[id];
    if (o.zone === "battlefield") return this.look(id);
    return this.last.get(id)?.look ?? this.look(id);
  }

  is(id: number, type: string): boolean {
    return this.look(id).types.includes(type);
  }
  has(id: number, kw: string): boolean {
    return this.look(id).kws.has(kw);
  }

  private all(): Map<number, Look> {
    if (this.looks) return this.looks;
    const looks = new Map<number, Look>();
    this.looks = looks;
    const field = this.field();
    for (const id of field) {
      const o = this.s.objs[id];
      const base = this.base(o.def);
      looks.set(id, { ...base, types: [...base.types], subs: [...base.subs], kws: new Set(base.kws), abilities: o.gained ? [...base.abilities, ...o.gained] : base.abilities, controller: o.controller });
    }
    // Changes that last a while: animations, and creatures that lose everything.
    for (const id of field) {
      const o = this.s.objs[id];
      const look = looks.get(id)!;
      for (const m of o.mods) {
        for (const t of m.types ?? []) if (!look.types.includes(t)) look.types.push(t);
        if (m.only) look.types = [...look.types.filter((t) => t === "legendary" || t === "token"), ...(m.types ?? [])];
        if (m.colors) look.colors = m.colors;
        if (m.subs) look.subs.push(...m.subs);
        if (m.lose?.includes("all")) {
          look.abilities = [];
          look.kws.clear();
        }
      }
    }
    // What's always on. Permanents that lose their abilities lose these too.
    const from = [...field.map((id) => ({ id, you: this.s.objs[id].controller })), ...this.s.emblems.map((id) => ({ id, you: this.s.objs[id].controller }))];
    const list: { st: Static; id: number; you: Seat }[] = [];
    const gather = (id: number, you: Seat, abilities: Ability[]) => {
      for (const a of abilities) if (a.t === "static" && !a.from) list.push({ st: a, id, you });
    };
    for (const { id, you, zone } of this.beyond()) for (const a of this.def(id).abilities) if (a.t === "static" && a.from === zone) list.push({ st: a, id, you });
    for (const { id, you } of from) gather(id, you, looks.get(id)?.abilities ?? this.def(id).abilities);
    this.statics = list;
    const holds = ({ st, id, you }: (typeof list)[number]) => !st.if || this.check(st.if, this.plain(you, id));
    const reached = (to: Scope, id: number, you: Seat): number[] => {
      if (to === "self") return looks.has(id) ? [id] : [];
      if (to === "host") {
        const host = this.s.objs[id].attached;
        return host !== undefined && looks.has(host) ? [host] : [];
      }
      const ctx = this.plain(you, id);
      return field.filter((x) => this.matches(x, to, ctx));
    };
    const silenced = new Set<number>();
    for (const e of list) {
      if (e.st.s === "setPT" && e.st.loses && holds(e)) {
        for (const x of reached(e.st.to, e.id, e.you)) {
          looks.get(x)!.abilities = [];
          looks.get(x)!.kws.clear();
          silenced.add(x);
        }
      }
    }
    const live = list.filter((e) => !silenced.has(e.id));
    // Types first, since everything after asks "is it a creature?".
    for (const e of live) {
      if (e.st.s === "notCreature" && looks.has(e.id) && holds(e)) looks.get(e.id)!.types = looks.get(e.id)!.types.filter((t) => t !== "creature");
      if (e.st.s === "gain" && (e.st.subs || e.st.types) && holds(e)) {
        for (const x of reached(e.st.to, e.id, e.you)) {
          looks.get(x)!.subs.push(...(e.st.subs ?? []));
          looks.get(x)!.types.push(...(e.st.types ?? []));
        }
      }
      if (e.st.s === "setPT" && (e.st.types || e.st.subs) && holds(e)) {
        for (const x of reached(e.st.to, e.id, e.you)) {
          looks.get(x)!.types.push(...(e.st.types ?? []));
          if (e.st.subs && e.st.subs.length > 0) looks.get(x)!.subs = [...looks.get(x)!.subs.filter((sub) => !isCreatureType(sub)), ...e.st.subs];
        }
      }
    }
    // Abilities. Granted ones may themselves be always-on, so the list can grow.
    for (let i = 0; i < live.length; i++) {
      const e = live[i];
      if (e.st.s === "kw" && holds(e)) {
        for (const x of reached(e.st.to, e.id, e.you)) {
          for (const k of e.st.kws) looks.get(x)!.kws.add(k);
          for (const k of e.st.lose ?? []) looks.get(x)!.kws.delete(k);
        }
      } else if (e.st.s === "gain" && holds(e)) {
        for (const x of reached(e.st.to, e.id, e.you)) {
          const look = looks.get(x)!;
          look.abilities = [...look.abilities, ...e.st.abilities];
          for (const a of e.st.abilities) if (a.t === "static" && a.s !== "gain") live.push({ st: a, id: x, you: look.controller });
        }
      }
    }
    this.statics = live;
    for (const id of field) {
      const o = this.s.objs[id];
      const look = looks.get(id)!;
      for (const m of o.mods) {
        for (const k of m.kws ?? []) look.kws.add(k);
        for (const k of m.lose ?? []) look.kws.delete(k);
      }
      for (const kind of ["flying", "first strike", "double strike", "deathtouch", "hexproof", "indestructible", "lifelink", "menace", "reach", "trample", "vigilance", "haste"]) if (o.counters[kind]) look.kws.add(kind);
      // Keywords it wasn't printed with can be triggers too: a borrowed prowess, dethrone or annihilator.
      const printed = this.base(o.def).kws;
      for (const k of look.kws) {
        const spelled = printed.has(k) ? undefined : keywordTriggers(k);
        if (spelled) look.abilities = [...look.abilities, ...spelled];
      }
    }
    // Power and toughness: set first, then changed.
    for (const e of live) {
      if (e.st.s !== "setPT" || !holds(e)) continue;
      for (const x of reached(e.st.to, e.id, e.you)) {
        const ctx = this.plain(e.you, e.id);
        const p = this.amount(e.st.p, ctx);
        const t = this.amount(e.st.t2, ctx);
        if (p >= 0) looks.get(x)!.power = p;
        if (t >= 0) looks.get(x)!.toughness = t;
      }
    }
    for (const id of field) {
      for (const m of this.s.objs[id].mods) {
        if (m.setP !== undefined) looks.get(id)!.power = m.setP;
        if (m.setT !== undefined) looks.get(id)!.toughness = m.setT;
      }
    }
    for (const id of field) {
      const o = this.s.objs[id];
      const look = looks.get(id)!;
      const plus = (o.counters["+1/+1"] ?? 0) - (o.counters["-1/-1"] ?? 0);
      look.power += plus;
      look.toughness += plus;
      for (const m of o.mods) {
        look.power += m.p ?? 0;
        look.toughness += m.t ?? 0;
      }
    }
    for (const e of live) {
      if (e.st.s !== "pt" || !holds(e)) continue;
      const ctx = this.plain(e.you, e.id);
      const p = this.amount(e.st.p, ctx);
      const t = this.amount(e.st.t2, ctx);
      for (const x of reached(e.st.to, e.id, e.you)) {
        looks.get(x)!.power += p;
        looks.get(x)!.toughness += t;
      }
    }
    return looks;
  }

  /** Cards in graveyards and command zones with abilities that work from there. */
  private beyond(): { id: number; you: Seat; zone: "graveyard" | "command" }[] {
    const out: { id: number; you: Seat; zone: "graveyard" | "command" }[] = [];
    for (const p of this.s.players) {
      if (p.lost) continue;
      for (const zone of ["graveyard", "command"] as const) {
        for (const id of p[zone]) {
          const key = this.s.objs[id].def;
          let reach = this.reaching.get(key);
          if (reach === undefined) this.reaching.set(key, (reach = this.def(id).abilities.some((a) => a.t !== "activated" && a.from !== undefined)));
          if (reach) out.push({ id, you: p.seat, zone });
        }
      }
    }
    return out;
  }

  /** Every always-on ability of a kind that's working now. */
  on<K extends Static["s"]>(kind: K): { st: Extract<Static, { s: K }>; id: number; you: Seat }[] {
    this.all();
    return this.statics.filter((e) => e.st.s === kind && (!e.st.if || this.check(e.st.if, this.plain(e.you, e.id)))) as never;
  }
  reaches(to: Scope, source: number, you: Seat, id: number): boolean {
    if (to === "self") return id === source;
    if (to === "host") return this.s.objs[source].attached === id;
    return this.matches(id, to, this.plain(you, source));
  }

  /** Every trigger that could go off now, by what sets it off. */
  watchers(): Map<EventKind, Watcher[]> {
    if (this.watching) return this.watching;
    const map = new Map<EventKind, Watcher[]>();
    const add = (id: number, look: Look, zone?: "graveyard" | "command") => {
      for (const [index, a] of look.abilities.entries()) {
        if (a.t !== "trigger" || a.from !== zone) continue;
        const list = map.get(a.on) ?? [];
        list.push({ id, controller: look.controller, look, attached: this.s.objs[id].attached, def: this.s.objs[id].def, trigger: a, index });
        map.set(a.on, list);
      }
    };
    for (const id of this.field()) add(id, this.look(id));
    for (const id of this.s.emblems) add(id, { ...this.base(this.s.objs[id].def), controller: this.s.objs[id].controller });
    for (const { id, you, zone } of this.beyond()) add(id, { ...this.base(this.s.objs[id].def), controller: you }, zone);
    this.watching = map;
    return map;
  }

  plain(you: Seat, source: number): Ctx {
    return { you, source, x: 0, kicked: 0, targets: [], it: [], that: 0 };
  }

  // --- Phrases -----------------------------------------------------------------------------

  players(who: Who, ctx: Ctx): Seat[] {
    if (who === "you") return this.s.players[ctx.you].lost ? [] : [ctx.you];
    if (who === "opps") return this.fromYou(ctx.you).filter((p) => p !== ctx.you);
    if (who === "each") return this.fromYou(ctx.you);
    if (who === "others") return this.fromYou(ctx.you).filter((p) => p !== (ctx.who ?? ctx.you));
    if (who === "active") return [this.s.active];
    if (who === "that") return ctx.who !== undefined ? [ctx.who] : ctx.event?.player !== undefined ? [ctx.event.player] : [];
    if (who === "defending") return ctx.defending !== undefined ? [ctx.defending] : ctx.event?.to !== undefined ? [ctx.event.to] : [];
    if ("target" in who) return (ctx.targets[who.target] ?? []).flatMap((t) => ("player" in t && !this.s.players[t.player].lost ? [t.player] : []));
    if ("controllerOf" in who) {
      const ref = who.controllerOf;
      // The controller of a spell on the stack, or of something that has just gone.
      if (ref.r === "target") {
        const t = ctx.targets[ref.i]?.[0];
        if (t && "stack" in t) return [this.stackOwner(t.stack)].filter((p) => p !== undefined) as Seat[];
        if (t && "obj" in t) return [this.known(t.obj).controller];
        return [];
      }
      if (ref.r === "that" && ctx.event?.stack !== undefined && ctx.event.player !== undefined) return [ctx.event.player];
      const id = this.refs(ref, ctx, true)[0];
      return id === undefined ? [] : [this.known(id).controller];
    }
    const id = this.refs(who.ownerOf, ctx, true)[0];
    return id === undefined ? [] : [this.s.objs[id].owner];
  }
  protected fromYou(you: Seat): Seat[] {
    const n = this.s.players.length;
    return Array.from({ length: n }, (_, i) => (you + i) % n).filter((p) => !this.s.players[p].lost);
  }
  /** Who cast a spell, even once it has left the stack. */
  stackOwner(id: number): Seat | undefined {
    return this.s.stack.find((i) => i.id === id)?.controller ?? this.s.gone[id];
  }

  /** The objects a phrase points at. With `gone`, ones that have since moved are kept too. */
  refs(ref: Ref, ctx: Ctx, gone = false): number[] {
    if (ref.r === "target") return (ctx.targets[ref.i] ?? []).flatMap((t) => ("obj" in t && (gone || this.s.objs[t.obj].zcc === t.zcc) ? [t.obj] : []));
    if (ref.r === "self") {
      const o = this.s.objs[ctx.source];
      return o && (gone || ctx.zcc === undefined || o.zcc === ctx.zcc) ? [ctx.source] : [];
    }
    if (ref.r === "that") {
      const id = ctx.event?.other ?? ctx.event?.obj;
      if (id === undefined) return ctx.it;
      return gone || ctx.event!.zcc === undefined || this.s.objs[id].zcc === ctx.event!.zcc ? [id] : [];
    }
    if (ref.r === "it") return ctx.it.length > 0 ? ctx.it : ctx.event?.obj !== undefined ? this.refs({ r: "that" }, ctx, gone) : [];
    if (ref.r === "paid") return ctx.paid ?? ctx.it;
    if (ref.r === "host") {
      const id = this.s.objs[ctx.source].attached ?? this.last.get(ctx.source)?.attached;
      return id === undefined ? [] : [id];
    }
    if (ref.r === "all") {
      if (ref.zone && ref.zone !== "battlefield") return this.zoneOf(ref.zone, ref.who ? this.players(ref.who, ctx) : [ctx.you]).filter((id) => this.matches(id, ref.f, ctx));
      return this.field().filter((id) => this.matches(id, ref.f, ctx));
    }
    return [];
  }

  zoneOf(zone: Zone, seats: Seat[]): number[] {
    if (zone === "battlefield") return this.field().filter((id) => seats.includes(this.s.objs[id].controller));
    if (zone === "library" || zone === "hand" || zone === "graveyard" || zone === "exile" || zone === "command") return seats.flatMap((p) => this.s.players[p][zone]);
    return [];
  }

  compare(value: number, c: Compare, ctx: Ctx): boolean {
    const n = this.amount(c.n, ctx);
    return c.op === "<=" ? value <= n : c.op === ">=" ? value >= n : value === n;
  }

  /** Whether a card or permanent fits a phrase. */
  matches(id: number, f: Filter, ctx: Ctx, look: Look = this.look(id)): boolean {
    const o = this.s.objs[id];
    if (f.any && !f.any.some((part) => this.matches(id, part, ctx, look))) return false;
    if (f.types) {
      for (const t of f.types) {
        if (t === "permanent") {
          if (!isPermanentCard(look.types)) return false;
        } else if (t === "historic") {
          if (!look.types.includes("artifact") && !look.types.includes("legendary") && !look.subs.includes("Saga")) return false;
        } else if (!look.types.includes(t)) return false;
      }
    }
    if (f.not) {
      for (const t of f.not) {
        if (t === "token" ? o.token : t.length === 1 ? look.colors.includes(t as Color) : look.types.includes(t) || this.isKind(look, t)) return false;
      }
    }
    if (f.subs && !f.subs.some((sub) => this.isKind(look, sub))) return false;
    if (f.colors && !f.colors.some((c) => look.colors.includes(c))) return false;
    if (f.colorless && look.colors.length > 0) return false;
    if (f.multicolored && look.colors.length < 2) return false;
    if (f.who !== undefined) {
      const seat = o.zone === "battlefield" || o.zone === "stack" ? o.controller : look.controller;
      if (f.who === "you" ? seat !== ctx.you : f.who === "opps" ? seat === ctx.you : !this.players(f.who, ctx).includes(seat)) return false;
    }
    if (f.other && id === ctx.source) return false;
    if (f.tapped !== undefined && o.tapped !== f.tapped) return false;
    if (f.attacking && !this.s.attacks.some((a) => a.id === id)) return false;
    if (f.kicked && !o.kicked && !this.s.stack.some((i) => i.source === id && i.kicked > 0)) return false;
    if (f.unblocked && (this.s.step === "attackers" || this.s.step === "combat")) return false;
    if (f.unblocked && !this.s.attacks.some((a) => a.id === id && !a.blocked)) return false;
    if (f.hurtBy && !(o.zone === "battlefield" ? o.hurtBy : this.last.get(id)?.hurtBy)?.includes(ctx.source)) return false;
    if (f.notFromHand && (o.castFrom ?? "hand") === "hand") return false;
    if (f.blocks && !this.s.attacks.some((a) => a.id === ctx.source && a.blockers.includes(id))) return false;
    if (f.blocking && !this.s.attacks.some((a) => a.blockers.includes(id))) return false;
    if (f.token && !o.token) return false;
    if (f.commander && !o.commander) return false;
    if (f.cmc && !this.compare(look.cmc, f.cmc, ctx)) return false;
    if (f.power && !this.compare(look.power, f.power, ctx)) return false;
    if (f.toughness && !this.compare(look.toughness, f.toughness, ctx)) return false;
    if (f.kw && !look.kws.has(f.kw) && !(f.kw === "toxic" && [...look.kws].some((k) => k.startsWith("toxic")))) return false;
    if (f.kws && !f.kws.some((k) => look.kws.has(k))) return false;
    if (f.noKw && look.kws.has(f.noKw)) return false;
    if (f.fitted && !this.fitted(id, f.fitted, ctx.you)) return false;
    if (f.counter) {
      const counters = o.zone === "battlefield" ? o.counters : (this.last.get(id)?.counters ?? o.counters);
      if (!(f.counter === "any" ? Object.values(counters).some((n) => n > 0) : (counters[f.counter] ?? 0) > 0)) return false;
    }
    if (f.owned && (f.owned === "you" ? o.owner !== ctx.you : o.owner === o.controller)) return false;
    if (f.bearer && !this.s.objs[id].ringBearer) return false;
    if (f.boosted && !(look.power > (this.def(id).power ?? 0))) return false;
    if (f.chosen === "type" || f.chosen === "notType") {
      const kind = ctx.chosenType ?? this.s.objs[ctx.source]?.chosenType;
      const fits = kind !== undefined && this.isKind(look, kind);
      if (f.chosen === "type" ? !fits : fits) return false;
    }
    if (f.chosen === "color") {
      const c = ctx.chosenColor ?? this.s.objs[ctx.source]?.chosenColor;
      if (!c || !look.colors.includes(c)) return false;
    }
    if (f.shares) {
      const with_ = ctx.it[0] ?? ctx.event?.obj ?? ctx.source;
      const other = with_ !== undefined ? this.known(with_) : null;
      if (!other || !(other.kws.has("changeling") || look.kws.has("changeling") || other.subs.some((sub) => isCreatureType(sub) && look.subs.includes(sub)))) return false;
    }
    if (f.named && f.named !== "~extra" && look.name !== f.named && !(f.named === "~" && look.name === this.name(ctx.source))) return false;
    if (f.thisTurn === "entered" && o.since !== this.s.turn) return false;
    if (f.thisTurn === "attacked" && o.attackedTurn !== this.s.turn) return false;
    if (f.thisTurn === "damaged" && o.damage === 0) return false;
    if (f.thisTurn === "milled" && o.milled !== this.s.turn) return false;
    if (f.hasX && !this.def(id).cost?.x) return false;
    if (f.basePower && !this.compare(this.def(id).power ?? 0, f.basePower, ctx)) return false;
    if (f.bulky && look.toughness <= look.power) return false;
    return true;
  }
  /** Equipped, enchanted by you, or modified. */
  private fitted(id: number, how: NonNullable<Filter["fitted"]>, you: Seat): boolean {
    if (how === "modified" && Object.values(this.s.objs[id].counters).some((n) => n > 0)) return true;
    return this.s.battlefield.some((x) => {
      if (this.s.objs[x].attached !== id) return false;
      const subs = this.def(x).subs;
      return (how !== "enchanted" && subs.includes("Equipment")) || (how !== "equipped" && subs.includes("Aura") && (how === "either" || this.s.objs[x].controller === you));
    });
  }
  isKind(look: Look, sub: string): boolean {
    return look.subs.includes(sub) || (look.kws.has("changeling") && isCreatureType(sub));
  }

  amount(n: Amount, ctx: Ctx): number {
    if (typeof n === "number") return n;
    switch (n.a) {
      case "x":
        return ctx.x;
      case "that":
        return ctx.that || ctx.event?.n || 0;
      case "count": {
        if (n.zone && n.zone !== "battlefield") return this.zoneOf(n.zone, n.who ? this.players(n.who, ctx) : [ctx.you]).filter((id) => this.matches(id, n.f, ctx)).length;
        return this.field().filter((id) => this.matches(id, n.f, ctx)).length;
      }
      case "stat": {
        const ids = this.refs(n.of, ctx, true);
        if (ids.length > 0) return Math.max(0, statOf(this.known(ids[0]), n.stat));
        if (n.of.r === "target") {
          const t = ctx.targets[n.of.i]?.[0];
          const item = t && "stack" in t ? this.s.stack.find((i) => i.id === t.stack) : undefined;
          if (item) return definition(item.def).cmc + item.x * (definition(item.def).cost?.x ?? 0);
          if (t && "stack" in t) return this.s.goneCmc[t.stack] ?? 0;
        }
        return 0;
      }
      case "counters": {
        const id = this.refs(n.of, ctx, true)[0];
        if (id === undefined) return 0;
        const counters = this.s.objs[id].zone === "battlefield" ? this.s.objs[id].counters : (this.last.get(id)?.counters ?? {});
        return n.kind === "any" ? Object.values(counters).reduce((a, b) => a + b, 0) : (counters[n.kind] ?? 0);
      }
      case "greatest":
        return this.field().filter((id) => this.matches(id, n.f, ctx)).reduce((best, id) => Math.max(best, statOf(this.look(id), n.stat)), 0);
      case "total":
        return this.field().filter((id) => this.matches(id, n.f, ctx)).reduce((sum, id) => sum + Math.max(0, statOf(this.look(id), n.stat)), 0);
      case "cards":
        return this.players(n.who, ctx).reduce((sum, p) => sum + this.s.players[p][n.zone].length, 0);
      case "life":
        return this.players(n.who, ctx).reduce((sum, p) => sum + this.s.players[p].life, 0);
      case "turn": {
        const each = this.players(n.who, ctx).map((p) => (n.what === "lands" ? this.s.players[p].landsPlayed : this.s.players[p].turn[n.what]));
        return n.most ? Math.max(0, ...each) : each.reduce((a, b) => a + b, 0);
      }
      case "resolved":
        return ctx.nth ?? 1;
      case "kinds":
        return new Set(this.refs(n.of, ctx, true).flatMap((id) => this.def(id).types.filter((t) => t !== "token"))).size;
      case "among":
        return this.field().filter((id) => this.matches(id, n.f, ctx)).reduce((sum, id) => sum + (n.kind === "any" ? Object.values(this.s.objs[id].counters).reduce((a, b) => a + b, 0) : (this.s.objs[id].counters[n.kind] ?? 0)), 0);
      case "worn":
        return this.field().filter((id) => this.s.objs[id].attached === ctx.source && this.look(id).subs.includes(n.sub)).length;
      case "gap": {
        const [id] = this.refs(n.of, ctx, true);
        return id === undefined ? 0 : Math.abs(this.known(id).power - this.known(id).toughness);
      }
      case "floating":
        return n.m ? this.s.players[ctx.you].pool[n.m] : Object.values(this.s.players[ctx.you].pool).reduce((a, b) => a + b, 0);
      case "opponents":
        return this.opponents(ctx.you).length;
      case "mark":
        return this.players(n.who, ctx).reduce((sum, p) => sum + (n.kind === "poison" ? this.s.players[p].poison : (this.s.players[p].marks[n.kind] ?? 0)), 0);
      case "lastTurn":
        return n.most ? Math.max(0, ...this.s.castBefore) : this.s.castBefore.reduce((a, b) => a + b, 0);
      case "combats":
        return this.s.combats;
      case "cast":
        return this.s.castThisTurn.filter((c) => c.player === ctx.you && this.matches(c.id, { ...n.f, who: undefined }, ctx, this.base(c.def))).length;
      case "spent":
        return (this.s.stack.find((i) => i.id === ctx.event?.stack) ?? this.s.resolving)?.spent ?? 0;
      case "dungeons":
        return this.s.players[ctx.you].dungeons;
      case "kicked":
        return ctx.kicked || this.s.objs[ctx.source]?.kicked || 0;
      case "identity":
        return this.s.players[ctx.you].colors.length;
      case "devotion":
        return this.devotion(ctx.you, n.colors);
      case "bestDevotion":
        return Math.max(0, ...(["W", "U", "B", "R", "G"] as Color[]).map((c) => this.devotion(ctx.you, [c])));
      case "colors":
        if (n.of) return new Set(this.refs(n.of, ctx, true).flatMap((id) => this.known(id).colors)).size;
        return new Set(this.field().filter((id) => this.matches(id, n.f, ctx)).flatMap((id) => this.look(id).colors)).size;
      case "math": {
        const l = this.amount(n.l, ctx);
        return n.op === "+" ? l + n.r : n.op === "*" ? l * n.r : n.op === "half" ? Math.floor(l / 2) : Math.ceil(l / 2);
      }
    }
  }
  private devotion(seat: Seat, colors: Color[]): number {
    return this.field(seat).reduce((sum, id) => sum + (this.def(id).cost?.pips.filter((p) => p.of.some((m) => colors.includes(m as Color))).length ?? 0), 0);
  }

  check(c: Cond, ctx: Ctx): boolean {
    switch (c.c) {
      case "always":
        return true;
      case "not":
        return !this.check(c.of, ctx);
      case "and":
        return c.of.every((part) => this.check(part, ctx));
      case "or":
        return c.of.some((part) => this.check(part, ctx));
      case "picked":
        return this.s.objs[ctx.source]?.picked === c.name;
      case "tempted":
        return this.s.players[ctx.you].ring >= c.n;
      case "mostLife": {
        const at = ctx.defending ?? ctx.event?.to;
        return at !== undefined && this.alive().every((p) => this.s.players[p].life <= this.s.players[at].life);
      }
      case "theirTurn":
        return (ctx.event?.player ?? ctx.who) === this.s.active;
      case "controls": {
        const seats = this.players(c.who, ctx);
        const count = (list: number[]) => list.filter((id) => this.matches(id, { ...c.f, who: undefined }, ctx)).length;
        // "An opponent controls three or more" is about one opponent, not all of them together.
        if (c.who === "opps") return seats.some((p) => this.compare(count(this.field(p)), c.n, ctx));
        return this.compare(count(this.field().filter((id) => seats.includes(this.s.objs[id].controller))), c.n, ctx);
      }
      case "amount":
        return this.compare(this.amount(c.l, ctx), c.n, ctx);
      case "kicked":
        return (ctx.kicked || this.s.objs[ctx.source]?.kicked || 0) > 0;
      case "wasCast":
        return Boolean(ctx.cast ?? this.s.objs[ctx.source]?.cast);
      case "yourTurn":
        return this.s.active === ctx.you;
      case "attacked":
        return this.s.players[ctx.you].turn.attacked;
      case "selfTapped":
        return this.s.objs[ctx.source].tapped === c.tapped;
      case "is": {
        const id = this.refs(c.what, ctx, true)[0];
        return id !== undefined && this.matches(id, c.f, ctx, this.known(id));
      }
      case "monarch":
        return c.opp ? this.s.monarch !== null && this.s.monarch !== ctx.you : this.s.monarch === ctx.you;
      case "initiative":
        return this.s.initiative === ctx.you;
      case "night":
        return this.s.night === true;
      case "eventFrom": {
        const from = ctx.event?.zone ?? this.s.objs[ctx.source]?.castFrom;
        return from !== undefined && (c.not ? from !== c.zone : from === c.zone);
      }
      case "behind": {
        const mine = this.field(ctx.you).filter((id) => this.matches(id, c.f, ctx)).length;
        return this.opponents(ctx.you).some((p) => this.field(p).filter((id) => this.matches(id, c.f, ctx)).length > mine);
      }
    }
  }

  // --- Targets -----------------------------------------------------------------------------

  /** Colors, for protection. */
  private protectedFrom(look: Look, source: Look, by: "protection" | "hexproof" = "protection"): boolean {
    for (const k of look.kws) {
      if (!k.startsWith(`${by} from `)) continue;
      const from = k.slice(by.length + 6);
      if (source.subs.some((sub) => sub.toLowerCase() === from)) return true;
      if (from === "everything") return true;
      if (from === "all colors" ? source.colors.length > 0 : from === "multicolored" ? source.colors.length > 1 : from === "monocolored" ? source.colors.length === 1 : COLOR_WORDS[from] ? source.colors.includes(COLOR_WORDS[from]) : source.types.includes(from.replace(/s$/, ""))) return true;
    }
    return false;
  }
  /** The combat damage it deals: its power, or its toughness when something says so. */
  force(id: number): number {
    const look = this.look(id);
    return this.on("byToughness").some((e) => this.reaches(e.st.to, e.id, e.you, id)) ? look.toughness : look.power;
  }
  shieldedFrom(id: number, source: number): boolean {
    return this.protectedFrom(this.look(id), this.known(source));
  }

  canTarget(id: number, by: Seat, source: number): boolean {
    const look = this.look(id);
    if (look.kws.has("shroud")) return false;
    if (look.controller !== by && (look.kws.has("hexproof") || this.protectedFrom(look, this.known(source), "hexproof"))) return false;
    return !this.protectedFrom(look, this.known(source));
  }

  legalTargets(spec: TargetSpec, ctx: Ctx, exceptStack?: number): TargetRef[] {
    const out: TargetRef[] = [];
    if (spec.player) for (const p of this.fromYou(ctx.you)) if ((spec.player === "any" || p !== ctx.you) && (!this.s.players[p].shielded || p === ctx.you)) out.push({ player: p });
    if (spec.zone === "stack") {
      for (const item of this.s.stack) {
        if (item.id === exceptStack) continue;
        const spell = item.kind === "spell";
        if (spec.stack === "spell" ? !spell : spec.stack === "ability" ? spell : false) continue;
        if (spec.f && !this.stackMatches(item, spec.f, ctx)) continue;
        out.push({ stack: item.id });
      }
    } else if (spec.zone === "graveyard") {
      const seats = spec.f?.who ? this.players(spec.f.who, ctx) : this.fromYou(ctx.you);
      for (const id of this.zoneOf("graveyard", seats)) if (this.matches(id, { ...spec.f, who: undefined }, ctx)) out.push({ obj: id, zcc: this.s.objs[id].zcc });
    } else if (spec.f) {
      for (const id of this.field()) if (this.matches(id, spec.f, ctx) && this.canTarget(id, ctx.you, ctx.source)) out.push({ obj: id, zcc: this.s.objs[id].zcc });
    }
    return out;
  }
  stackMatches(item: { controller: Seat; def: string; source: number; x: number }, f: Filter, ctx: Ctx): boolean {
    if (f.who === "you" && item.controller !== ctx.you) return false;
    if (f.who === "opps" && item.controller === ctx.you) return false;
    return this.matches(item.source, { ...f, who: undefined }, ctx, { ...this.base(item.def), controller: item.controller });
  }
  stillLegal(t: TargetRef, spec: TargetSpec, ctx: Ctx): boolean {
    if ("player" in t) return !this.s.players[t.player].lost && (!this.s.players[t.player].shielded || t.player === ctx.you);
    if ("stack" in t) return this.s.stack.some((i) => i.id === t.stack);
    const o = this.s.objs[t.obj];
    if (o.zcc !== t.zcc) return false;
    if (spec.zone === "graveyard") return o.zone === "graveyard";
    return o.zone === "battlefield" && !o.phased && this.canTarget(t.obj, ctx.you, ctx.source) && (!spec.f || this.matches(t.obj, spec.f, ctx));
  }
  /** Whether everything that has to be targeted can be. */
  targetable(specs: TargetSpec[], ctx: Ctx): boolean {
    return specs.every((spec) => spec.min === 0 || this.legalTargets(spec, ctx).length >= spec.min);
  }
  /** The same for a spell or ability with modes: enough of them must be possible. */
  doable(effects: Effect[], specs: TargetSpec[], ctx: Ctx): boolean {
    if (!this.targetable(specs, ctx)) return false;
    for (const e of effects) if (e.k === "modes" && e.modes.filter((m) => this.targetable(m.targets, ctx)).length < Math.max(e.min, 1)) return false;
    return true;
  }

  // --- Mana --------------------------------------------------------------------------------

  /** Came under its controller's control too recently to attack or tap (rule 302.6). */
  sick(id: number): boolean {
    const o = this.s.objs[id];
    const look = this.look(id);
    return look.types.includes("creature") && !look.kws.has("haste") && o.since >= this.s.turnBegan[o.controller];
  }

  /** The mana one use of a mana ability makes: one list of kinds for each mana. */
  manaUnits(id: number, ability: Activated, want: Color[] = []): Mana[][] {
    const seat = this.s.objs[id].controller;
    const ctx = this.plain(seat, id);
    const out: Mana[][] = [];
    for (const e of ability.effects) {
      if (e.k !== "mana") continue;
      let units = e.units;
      if (e.from) {
        const kinds: Mana[] =
          e.from === "identity" ? this.s.players[seat].colors
          : e.from === "chosen" ? (this.s.objs[id].chosenColor ? [this.s.objs[id].chosenColor!] : [])
          : e.from === "devotion" ? [this.bestColor(seat, want)]
          : this.landKinds(e.from === "lands" ? [seat] : this.opponents(seat), id);
        units = e.units.map((unit) => unit.filter((m) => kinds.includes(m)));
      } else if (e.oneColor) {
        const best = want[0] ?? this.s.players[seat].colors[0] ?? "W";
        units = e.units.map((unit) => (unit.includes(best) ? [best] : unit.slice(0, 1)));
      }
      units = units.filter((unit) => unit.length > 0);
      const n = e.n === undefined ? 1 : Math.max(0, Math.min(200, this.amount(e.n, ctx)));
      for (let i = 0; i < n; i++) out.push(...units);
    }
    if (out.length > 0 && ability.costs.some((c) => c.p === "tap")) {
      const more: Mana[][] = [];
      for (const e of this.on("moreMana")) {
        if (e.st.host ? this.s.objs[e.id].attached !== id : e.you !== seat) continue;
        if (e.st.f && !this.matches(id, e.st.f, this.plain(e.you, e.id))) continue;
        if (e.st.makes && !out.some((unit) => unit.includes(e.st.makes!))) continue;
        if (e.st.times) for (let i = 1; i < e.st.times; i++) more.push(...out);
        for (const unit of e.st.units ?? []) more.push(unit.length === 6 ? [...new Set(out.flat())] : unit);
      }
      out.push(...more);
    }
    return out;
  }
  private bestColor(seat: Seat, want: Color[]): Color {
    const options = want.length > 0 ? want : this.s.players[seat].colors;
    return [...(options.length > 0 ? options : (["W"] as Color[]))].sort((a, b) => this.devotion(seat, [b]) - this.devotion(seat, [a]))[0];
  }
  private landKinds(seats: Seat[], except: number): Mana[] {
    const kinds = new Set<Mana>();
    for (const p of seats) {
      for (const id of this.field(p)) {
        if (id === except || !this.is(id, "land")) continue;
        for (const a of this.look(id).abilities) if (a.t === "activated" && a.mana) for (const e of a.effects) if (e.k === "mana" && (!e.from || e.from === "identity")) for (const m of e.from ? this.s.players[p].colors : e.units.flat()) kinds.add(m);
      }
    }
    return [...kinds];
  }

  /** Everything a player could tap or sacrifice for mana now. `alt` reads filter lands the other way. */
  manaSources(seat: Seat, want: Color[] = [], alt = false): ManaSource[] {
    const key = `${seat}|${want.join("")}|${alt}`;
    if (this.sourceCache?.key === key) return this.sourceCache.sources;
    const sources: ManaSource[] = [];
    const attacking = this.s.active === seat && (this.s.step === "main" || this.s.step === "upkeep" || this.s.step === "draw");
    for (const id of this.field(seat)) {
      const o = this.s.objs[id];
      const look = this.look(id);
      const creature = look.types.includes("creature");
      let single: ManaSource | null = null;
      let best: ManaSource | null = null;
      for (const [index, a] of look.abilities.entries()) {
        if (a.t !== "activated" || !a.mana) continue;
        if (a.if && !this.check(a.if, this.plain(seat, id))) continue;
        if (a.once && o.used[`a${index}`] === this.s.turn) continue;
        let needs = 0;
        let life = 0;
        let price = creature ? (attacking && !this.sick(id) ? 1.6 : 1.2) : look.types.includes("land") ? 0 : 0.2;
        let ok = true;
        for (const c of a.costs) {
          if (c.p === "tap") ok &&= !o.tapped && !this.sick(id);
          else if (c.p === "mana") needs += c.cost.generic + c.cost.pips.length;
          else if (c.p === "sacSelf") price += 3;
          else if (c.p === "life") {
            life += this.amount(c.n, this.plain(seat, id));
            price += 1;
          } else if (c.p === "removeCounters") {
            ok &&= (o.counters[c.kind] ?? 0) >= this.amount(c.n, this.plain(seat, id));
            price += 0.5;
          } else ok = false;
        }
        if (!ok) continue;
        if (!a.costs.some((c) => c.p === "tap" || c.p === "sacSelf" || c.p === "removeCounters")) continue;
        const units = this.manaUnits(id, a, want);
        if (units.length === 0) continue;
        if (a.effects.some((e) => e.k === "damage" || (e.k === "life" && e.lose))) {
          price += 0.4;
          life += 1;
        }
        const source: ManaSource = { id, ability: index, units, needs, price, life: life || undefined };
        // Several one-mana abilities on one permanent are one source with a choice of color.
        if (units.length === 1 && needs === 0 && !life && !a.costs.some((c) => c.p === "sacSelf")) {
          const had: ManaSource | null = single;
          single = had ? { ...(had as ManaSource), units: [[...new Set([...(had as ManaSource).units[0], ...units[0]])]] } : source;
        } else if (!best || units.length - needs > best.units.length - best.needs) best = source;
      }
      let pick = single;
      if (best && !alt) {
        if (!single || best.units.length - best.needs > 1) pick = best;
        // A painland's colors cost a life, its colorless doesn't: only take the colors when they're wanted.
        else if (best.units.length === 1 && best.needs === 0) pick = want.some((c) => best!.units[0].includes(c) && !single!.units[0].includes(c)) ? { ...best, units: [[...new Set([...best.units[0]])]] } : single;
        else if (best.units.length > best.needs && single.units[0].every((m) => m === "C") && want.length > 0) pick = best;
      }
      if (pick) {
        // Lands that do something else are worth keeping up.
        if (look.types.includes("land") && look.abilities.some((a) => a.t === "activated" && !a.mana)) pick = { ...pick, price: pick.price + 0.3 };
        sources.push(pick);
      }
    }
    this.sourceCache = { key, sources };
    return sources;
  }

  /** How a player would pay this, or null. Their own permanents in `except` can't help. */
  plan(seat: Seat, cost: ManaCost, x = 0, except: number[] = [], extra: ManaSource[] = []): Payment | null {
    const p = this.s.players[seat];
    const want = [...new Set(cost.pips.flatMap((pip) => pip.of))].filter((m): m is Color => m !== "C");
    for (const alt of [false, true]) {
      const sources = [...this.manaSources(seat, want, alt).filter((src) => !except.includes(src.id)), ...extra];
      const plan = pay(cost, x, p.pool, sources, p.life);
      if (plan) return plan;
    }
    return null;
  }

  /** Mana a player could still make, roughly. */
  available(seat: Seat): number {
    const p = this.s.players[seat];
    return Object.values(p.pool).reduce((a, b) => a + b, 0) + this.manaSources(seat).reduce((sum, src) => sum + src.units.length - src.needs, 0);
  }

  // --- Casting -----------------------------------------------------------------------------

  sorceryTime(seat: Seat): boolean {
    return this.s.active === seat && (this.s.step === "main" || this.s.step === "main2") && this.s.stack.length === 0;
  }

  /** The other half of an adventure or split card. */
  halfOf(id: number): CardDef {
    const def = this.def(id);
    return def.half ? definition(def.half) : def;
  }

  /** The half of a card being cast or played. */
  face(id: number, back?: true): CardDef {
    const def = this.def(id);
    return back && def.back ? def.back : def;
  }

  /** What lets this card be played from its owner's graveyard, when something does and hasn't been used up. */
  graveLeave(seat: Seat, id: number) {
    return this.on("playGrave").find((e) => {
      if (e.you !== seat || !this.matches(id, e.st.f, this.plain(seat, e.id))) return false;
      const used = this.s.objs[e.id].used;
      if (e.st.once) return used.grave !== this.s.turn;
      return !e.st.each || this.def(id).types.some((t) => isPermanentCard([t]) && used[`grave:${t}`] !== this.s.turn);
    });
  }

  private mayPlayFrom(seat: Seat, id: number): { ok: boolean; alt?: AltCost["kind"][]; free?: boolean } {
    const o = this.s.objs[id];
    const def = this.def(id);
    const free = o.playUntil?.free;
    if (o.playUntil && o.playUntil.by === seat && o.playUntil.turn >= this.s.turn && (o.zone === "exile" || o.zone === "graveyard")) return { ok: true, free };
    if (o.zone === "exile" && o.exiledBy !== undefined && this.on("playExiled").some((e) => e.id === o.exiledBy && e.you === seat && (!e.st.f || this.matches(id, e.st.f, this.plain(seat, e.id))))) return { ok: true };
    if (o.owner !== seat) return { ok: false };
    if (o.zone === "hand") return { ok: true };
    if (o.zone === "command") return { ok: Boolean(o.commander) };
    if (o.zone === "library") {
      if (this.s.players[seat].library[0] !== id) return { ok: false };
      const able = this.on("playTop").filter((e) => e.you === seat && (!e.st.f || this.matches(id, e.st.f, this.plain(seat, e.id))));
      return able.length > 0 && able.every((e) => e.st.life) && !def.types.includes("land") ? { ok: true, alt: ["free"] } : { ok: able.length > 0 };
    }
    if (o.zone === "graveyard") {
      if (this.graveLeave(seat, id)) return { ok: true };
      if (def.abilities.some((a) => a.t === "static" && a.s === "castGrave" && (!a.if || this.check(a.if, this.plain(seat, id))))) return { ok: true };
      const alt = this.altsOf(seat, id, def).filter((a) => a.kind === "flashback" || a.kind === "escape" || a.kind === "disturb").map((a) => a.kind);
      if (def.half && definition(def.half).keywords.includes("aftermath")) alt.push("back");
      return { ok: alt.length > 0, alt };
    }
    return { ok: false };
  }

  /** Everything the spell costs in mana, after the commander tax and every discount (rule 601.2f). */
  castCost(seat: Seat, id: number, alt?: AltCost["kind"], more?: ManaCost, back?: true): ManaCost {
    const o = this.s.objs[id];
    const def = alt === "back" ? this.halfOf(id) : this.face(id, back);
    if (alt === "faceDown") return { generic: 3, pips: [], x: 0 };
    const way = alt ? this.altsOf(seat, id, def).find((a) => a.kind === alt) : undefined;
    let cost = way?.cost ?? (o.playUntil?.free && o.playUntil.by === seat && o.zone !== "hand" ? { generic: 0, pips: [], x: 0 } : def.cost) ?? { generic: 0, pips: [], x: 0 };
    if (more) cost = addCosts(cost, more);
    let less = 0;
    const off: Mana[] = [];
    const ctx = this.plain(seat, id);
    if (o.zone === "command" || o.castFrom === "command") less -= 2 * (this.s.players[seat].casts[id] ?? 0);
    if (def.cheaper) less += this.amount(def.cheaper, ctx);
    const look = { ...this.base(def.key), controller: seat };
    for (const e of this.on("cost")) {
      if (e.st.who === "you" ? e.you !== seat : e.st.who === "opps" ? e.you === seat : false) continue;
      const at = this.plain(e.you, e.id);
      if (!this.matches(id, { ...e.st.f, who: undefined }, at, look)) continue;
      if (e.st.nth && this.s.castThisTurn.filter((c) => c.player === seat && this.matches(c.id, { ...e.st.f, who: undefined }, at, this.base(c.def))).length !== e.st.nth - 1) continue;
      less += this.amount(e.st.less, at);
      if (e.st.pips) off.push(...e.st.pips);
    }
    for (const kw of this.spellKws(seat, id, def)) if (kw.startsWith("affinity ")) less += this.field(seat).filter((x) => this.matches(x, AFFINITY[kw.slice(9)] ?? { named: "~none" }, ctx)).length;
    let pips = cost.pips;
    for (const m of off) {
      const i = pips.findIndex((p) => p.of.includes(m as Color));
      if (i >= 0) pips = pips.filter((_, at) => at !== i);
    }
    const spare = this.on("lifeFor").filter((e) => e.you === seat).map((e) => e.st.m);
    if (spare.length > 0) pips = pips.map((p) => (p.of.length === 1 && spare.includes(p.of[0]) ? { ...p, life: true as const } : p));
    return { ...cost, pips, generic: Math.max(0, cost.generic - less) };
  }

  /** Counters of a kind on something, or of every kind. */
  markers(id: number, kind: string): number {
    const counters = this.s.objs[id].counters;
    return kind === "any" ? Object.values(counters).reduce((a, b) => a + b, 0) : (counters[kind] ?? 0);
  }

  /** The other ways to cast a card: its own, and any that something on the table gives it. */
  altsOf(seat: Seat, id: number, def: CardDef): AltCost[] {
    const given = this.on("alt");
    if (given.length === 0 && this.s.objs[id].zone !== "library") return def.alt;
    const look = { ...this.base(def.key), controller: seat };
    const from = this.s.objs[id].zone === "stack" ? (this.s.objs[id].castFrom ?? "hand") : this.s.objs[id].zone;
    const more = given.flatMap((e): AltCost[] => {
      const cost = e.st.cost ?? def.cost;
      if (e.you !== seat || !cost || (e.st.hand && from !== "hand") || !this.matches(id, { ...e.st.f, who: undefined }, this.plain(seat, e.id), look)) return [];
      return [{ kind: e.st.kind, cost, extra: e.st.extra }];
    });
    // Bolas's Citadel: life instead of mana, for what's on top of the library.
    if (from === "library" && def.cost && this.on("playTop").some((e) => e.you === seat && e.st.life)) more.push({ kind: "free", cost: { generic: 0, pips: [], x: 0 }, extra: [{ p: "life", n: def.cmc }] });
    return [...def.alt, ...more.filter((a) => !def.alt.some((b) => b.kind === a.kind))];
  }

  /** Keywords a spell is given by what's on the table: cascade, convoke, affinity. */
  spellKws(seat: Seat, id: number, def: CardDef): string[] {
    const look = { ...this.base(def.key), controller: seat };
    const from = this.s.objs[id].zone === "stack" ? this.s.objs[id].castFrom : this.s.objs[id].zone;
    return this.on("spellKw").flatMap((e) => (e.you === seat && (!e.st.hand || from === "hand") && this.matches(id, { ...e.st.f, who: undefined }, this.plain(seat, e.id), look) ? e.st.kws : []));
  }

  /** Creatures for convoke, artifacts for improvise, the graveyard for delve. */
  helpers(seat: Seat, def: CardDef, id: number): ManaSource[] {
    const out: ManaSource[] = [];
    const kws = new Set([...this.base(def.key).kws, ...this.spellKws(seat, id, def)]);
    if (kws.has("convoke")) for (const c of this.field(seat)) if (this.is(c, "creature") && !this.s.objs[c].tapped) out.push({ id: c, ability: -1, units: [[...this.look(c).colors, "C"]], needs: 0, price: 1.8 + this.look(c).power / 10 });
    if (kws.has("improvise")) for (const c of this.field(seat)) if (this.is(c, "artifact") && !this.s.objs[c].tapped) out.push({ id: c, ability: -1, units: [["C"]], needs: 0, price: 0.6 });
    if (kws.has("delve")) for (const c of this.s.players[seat].graveyard) if (c !== id) out.push({ id: c, ability: -2, units: [["C"]], needs: 0, price: 0.05 });
    // Something that also makes mana by itself can only be used one way; its own mana comes first.
    const own = new Set(this.manaSources(seat).map((src) => src.id));
    return out.filter((src) => src.ability === -2 || !own.has(src.id));
  }

  canPayPart(seat: Seat, id: number, c: Cost, x = 0): boolean {
    const o = this.s.objs[id];
    const p = this.s.players[seat];
    const ctx = { ...this.plain(seat, id), x };
    switch (c.p) {
      case "mana":
        return true;
      case "tap":
        return o.zone === "battlefield" && !o.tapped && !this.sick(id);
      case "untap":
        return o.tapped && !this.sick(id);
      case "sacSelf":
        return o.zone === "battlefield";
      case "sac":
        return this.field(seat).filter((y) => this.matches(y, c.f, ctx)).length >= this.amount(c.n, ctx);
      case "discard":
        return c.n === "hand" || p.hand.filter((y) => y !== id && (!c.f || this.matches(y, c.f, ctx))).length >= this.amount(c.n, ctx);
      case "discardSelf":
        return o.zone === "hand";
      case "life":
        return p.life >= this.amount(c.n, ctx);
      case "removeCounters":
        return (o.counters[c.kind] ?? 0) >= Math.max(1, this.amount(c.n, ctx));
      case "tapOthers":
        if (c.power !== undefined) return this.field(seat).filter((y) => !this.s.objs[y].tapped && this.matches(y, c.f, ctx)).reduce((sum, y) => sum + Math.max(0, this.look(y).power), 0) >= c.power;
        return this.field(seat).filter((y) => !this.s.objs[y].tapped && this.matches(y, c.f, ctx)).length >= this.amount(c.n, ctx);
      case "exileGrave":
        return p.graveyard.filter((y) => y !== id && this.matches(y, c.f, ctx)).length >= this.amount(c.n, ctx);
      case "exileHand":
        return p.hand.filter((y) => y !== id && this.matches(y, c.f, ctx)).length >= this.amount(c.n, ctx);
      case "exileSelf":
      case "returnSelf":
        return true;
      case "blight":
        return this.field(seat).some((y) => this.is(y, "creature"));
      case "removeOther":
        return this.field(seat).filter((y) => this.matches(y, c.f, ctx)).reduce((sum, y) => sum + this.markers(y, c.kind), 0) >= this.amount(c.n, ctx);
      case "returnOther":
        return this.field(seat).filter((y) => this.matches(y, c.f, ctx)).length >= this.amount(c.n, ctx);
      case "marks":
        return (p.marks[c.kind] ?? 0) >= this.amount(c.n, ctx);
      case "loyalty":
        return o.used.loyalty !== this.s.turn && (c.sign > 0 || (o.counters.loyalty ?? 0) >= (typeof c.n === "number" ? c.n : 0));
    }
  }

  /** Whether an opponent's rule stops this player casting now. */
  private silenced(seat: Seat, still = false): boolean {
    const fighting = ["combat", "attackers", "blockers", "firstDamage", "damage", "combatEnd"].includes(this.s.step);
    return this.on("cantCast").some((e) => (!still || e.st.still) && (e.st.who === "opps" ? e.you !== seat : true) && (e.st.when === "combat" ? fighting : e.st.when === "yourTurn" ? this.s.active === e.you : this.s.active !== e.you));
  }
  /** What an ability costs in mana, with whatever makes it cheaper: never less than one. */
  abilityMana(seat: Seat, id: number, cost: ManaCost): ManaCost {
    const less = this.on("abilityCost").filter((e) => e.you === seat && this.matches(id, e.st.f, this.plain(e.you, e.id))).reduce((sum, e) => sum + this.amount(e.st.less, this.plain(e.you, e.id)), 0);
    return less > 0 ? { ...cost, generic: Math.max(cost.pips.length + cost.x > 0 ? 0 : Math.min(1, cost.generic), cost.generic - less) } : cost;
  }

  /** The ways this card could be cast right now by someone with priority. */
  waysToCast(seat: Seat, id: number): CastWay[] {
    const def = this.def(id);
    const from = this.mayPlayFrom(seat, id);
    if (!from.ok || this.silenced(seat)) return [];
    const out = this.waysFor(seat, id, def, from);
    if (def.half && !this.s.objs[id].mainOnly && (!from.alt || from.alt.includes("back"))) {
      const half = definition(def.half);
      if ((this.s.objs[id].zone === "graveyard") === half.keywords.includes("aftermath") && this.waysFor(seat, id, half, { free: from.free }).some((w) => !w.alt)) out.push({ id, alt: "back" });
    }
    if (def.morph && this.s.objs[id].zone === "hand" && this.sorceryTime(seat) && this.plan(seat, { generic: 3, pips: [], x: 0 })) out.push({ id, alt: "faceDown" });
    return out;
  }
  private waysFor(seat: Seat, id: number, def: CardDef, from: { alt?: AltCost["kind"][]; free?: boolean }): CastWay[] {
    const out: CastWay[] = [];
    const half = def.key === this.def(id).half ? ("back" as const) : undefined;
    if (def.cost || from.free) {
      const ctx = { ...this.plain(seat, id), kicked: 1, x: 1 };
      const instant = def.types.includes("instant") || def.keywords.includes("flash") || Boolean(this.s.players[seat].flashy) || this.on("flash").some((e) => e.you === seat && (!e.st.f || this.matches(id, e.st.f, this.plain(seat, e.id))));
      if (!instant && !this.sorceryTime(seat)) return [];
      if (def.types.includes("land")) return [];
      if (def.enchant && this.legalTargets(def.enchant, ctx).length === 0) return [];
      if (!def.extraCosts.every((c) => this.canPayPart(seat, id, c))) return [];
      const possible = this.doable(def.effects, def.targets, ctx);
      const helpers = this.helpers(seat, def, id);
      const extraMana = def.extraCosts.reduce<ManaCost | undefined>((sum, c) => (c.p === "mana" ? (sum ? addCosts(sum, c.cost) : c.cost) : sum), undefined);
      if (!from.alt && possible && this.plan(seat, this.castCost(seat, id, half, extraMana), 0, [], helpers)) out.push({ id });
      if (half) return out;
      for (const a of this.altsOf(seat, id, def)) {
        if (from.alt ? !from.alt.includes(a.kind) : a.kind === "flashback" || a.kind === "escape" || a.kind === "disturb" || (a.kind === "warp" && this.s.objs[id].zone !== "hand") || (a.kind === "foretell" && this.s.objs[id].zone !== "exile")) continue;
        if (a.if && !this.check(a.if, ctx)) continue;
        if (!(a.extra ?? []).every((c) => this.canPayPart(seat, id, c))) continue;
        if (!(a.kind === "overload" || possible)) continue;
        if (this.plan(seat, this.castCost(seat, id, a.kind, extraMana), 0, [], helpers)) out.push({ id, alt: a.kind });
      }
    }
    return out;
  }

  landsLeft(seat: Seat): number {
    const p = this.s.players[seat];
    return 1 + p.extraLands + this.on("lands").reduce((sum, e) => sum + (e.you === seat ? e.st.n : 0), 0) - p.landsPlayed;
  }
  canPlayLand(seat: Seat, id: number): { front: boolean; back: boolean } {
    const none = { front: false, back: false };
    if (!this.sorceryTime(seat) || this.landsLeft(seat) <= 0 || this.s.objs[id].zone === "command") return none;
    const def = this.def(id);
    const front = def.types.includes("land");
    const back = Boolean(def.back?.types.includes("land")) && this.s.objs[id].zone === "hand";
    if (!front && !back) return none;
    const from = this.mayPlayFrom(seat, id);
    return from.ok && !from.alt?.length ? { front, back } : none;
  }

  canActivate(seat: Seat, id: number, index: number): boolean {
    const o = this.s.objs[id];
    const a = this.look(id).abilities[index];
    if (!a || a.t !== "activated") return false;
    const zone = a.from ?? "battlefield";
    if (o.zone !== zone || o.phased || (zone === "battlefield" ? o.controller : o.owner) !== seat) return false;
    if (a.sorcery && !this.sorceryTime(seat)) return false;
    if (zone === "battlefield" && !a.loyalty && this.silenced(seat, true) && ["artifact", "creature", "enchantment"].some((t) => this.is(id, t))) return false;
    if (a.once && o.used[`a${index}`] === this.s.turn) return false;
    if (a.single && o.used[`a${index}`] !== undefined) return false;
    const ctx = { ...this.plain(seat, id), x: 1 };
    if (a.if && !this.check(a.if, ctx)) return false;
    if (!a.costs.every((c) => this.canPayPart(seat, id, c))) return false;
    if (!this.doable(a.effects, a.targets, ctx)) return false;
    const mana = a.costs.find((c) => c.p === "mana");
    if (!mana || mana.p !== "mana") return true;
    return this.plan(seat, this.abilityMana(seat, id, mana.cost), 0, this.busy(id, a.costs)) !== null;
  }
  /** A permanent that taps or goes as part of its own cost can't also make the mana for it. */
  busy(id: number, costs: Cost[]): number[] {
    return costs.some((c) => c.p === "tap" || c.p === "sacSelf" || c.p === "untap") ? [id] : [];
  }

  /** Cards a player might play or use from where they are. */
  playable(seat: Seat): number[] {
    const p = this.s.players[seat];
    const top = p.library[0];
    const held = new Set(this.on("playExiled").filter((e) => e.you === seat).map((e) => e.id));
    return [...p.hand, ...p.command, ...p.graveyard, ...this.s.players.flatMap((q) => q.exile.filter((id) => this.s.objs[id].playUntil?.by === seat || held.has(this.s.objs[id].exiledBy ?? -1))), ...(top !== undefined && this.on("playTop").some((e) => e.you === seat) ? [top] : [])];
  }

  abilitiesOf(id: number): Ability[] {
    return this.look(id).abilities;
  }
}
