// Everything that changes the table: cards moving, damage, life, counters, and
// the events they cause. Every event is shown to every trigger on the table, so
// abilities go off by themselves; settle() then puts them on the stack.
import { compileToken, definition, FACE_DOWN } from "./card";
import { parseCost } from "./mana";
import { isPermanentCard, Table, type Ctx, type Look, type Watcher } from "./table";
import type { Ask, Answer, EventKind, GameEvent, GameState, LogLine, Mod, Obj, Seat, TokenSpec, Trigger, Zone, Static } from "./types";
import { saidToYou } from "./wording";

/** A piece of the game that may stop to ask someone something. */
export type Flow<T = void> = Generator<Ask, T, Answer>;

export interface Entering {
  controller?: Seat;
  tapped?: true;
  /** Attacking this player. */
  attacking?: Seat;
  haste?: true;
  cast?: true;
  x?: number;
  kicked?: number;
  attach?: number;
  /** Showing its other face. */
  flip?: true;
  faceDown?: true;
  /** Made alongside other tokens, so it brings no more of its own. */
  extra?: true;
}

export interface Hit {
  source: number;
  look: Look;
  to: { seat: Seat } | { id: number };
  n: number;
  combat?: boolean;
}

/** The most tokens one player can have. */
const TOKEN_LIMIT = 100;

const PLAYER_ZONES: Zone[] = ["library", "hand", "graveyard", "exile", "command"];
type Pile = "library" | "hand" | "graveyard" | "exile" | "command";

export abstract class Moves extends Table {
  private groups = 0;
  private bundled: number | null = null;
  private snapWatch: Map<EventKind, Watcher[]> | null = null;
  private snapLooks: Map<number, Look> | null = null;
  private seen = new Map<string, GameEvent>();
  /** Cards coming back because what exiled them has left. */
  protected returning: number[] = [];

  constructor(state: GameState) {
    super(state);
  }

  // --- Chance ------------------------------------------------------------------------------

  /** The game's own dice, so the same choices always replay the same game. */
  rand(): number {
    this.s.rng = (this.s.rng + 0x6d2b79f5) | 0;
    let t = this.s.rng;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  mix<T>(list: T[]): T[] {
    for (let i = list.length - 1; i > 0; i--) {
      const j = Math.floor(this.rand() * (i + 1));
      [list[i], list[j]] = [list[j], list[i]];
    }
    return list;
  }
  shuffle(seat: Seat) {
    this.mix(this.s.players[seat].library);
  }

  log(kind: LogLine["kind"], text: string, seat?: Seat, cards?: number[]) {
    this.s.log.push({ n: this.s.log.length + 1, turn: this.s.turn, seat, text: saidToYou(text), kind, cards: cards?.map((id) => this.s.objs[id].def) });
  }
  who(seat: Seat): string {
    return this.s.players[seat].name;
  }

  // --- Objects -----------------------------------------------------------------------------

  make(def: string, owner: Seat, zone: Zone): Obj {
    const o: Obj = { id: this.s.nextId++, def, zcc: 0, owner, controller: owner, zone, tapped: false, since: 0, damage: 0, counters: {}, mods: [], used: {} };
    this.s.objs[o.id] = o;
    return o;
  }

  /** Several things happening at the same moment: they see each other go (rule 603.10a). */
  together<T>(act: () => T): T {
    if (this.bundled !== null) return act();
    this.bundled = ++this.groups;
    this.snapWatch = this.watchers();
    this.snapLooks = new Map(this.field().map((id) => [id, this.look(id)]));
    try {
      return act();
    } finally {
      this.bundled = null;
      this.snapWatch = null;
      this.snapLooks = null;
    }
  }

  emit(ev: GameEvent, watch: Map<EventKind, Watcher[]> = this.watchers()) {
    ev.group ??= this.bundled ?? ++this.groups;
    if (ev.obj !== undefined) ev.zcc ??= this.s.objs[ev.obj].zcc;
    for (const w of watch.get(ev.on) ?? []) this.consider(w, ev);
  }

  /** Shows one trigger an event, and sets it off if it fits. */
  protected consider(w: Watcher, ev: GameEvent) {
    const t = w.trigger;
    if (!this.fires(w, ev)) return;
    if (ev.on === "enters" && ev.obj !== undefined) for (const e of this.on("hushEnter")) if ((e.st.who !== "opps" || w.controller !== e.you) && this.matches(ev.obj, e.st.f, this.plain(e.you, e.id), this.known(ev.obj))) return;
    if (t.batch) {
      const key = `${w.id}:${w.index}:${ev.group}`;
      const first = this.seen.get(key);
      if (first) {
        // Already going off for this moment; it just saw one more.
        if (ev.obj !== undefined) (first.objs ??= first.obj !== undefined ? [first.obj] : []).push(ev.obj);
        first.n = (first.n ?? 1) + (ev.n ?? 1);
        return;
      }
      ev = { ...ev, n: ev.n ?? 1 };
      this.seen.set(key, ev);
      if (this.seen.size > 400) this.seen = new Map([...this.seen].slice(-100));
    }
    if (t.once) {
      const o = this.s.objs[w.id];
      if (o.used[`t${w.index}`] === this.s.turn) return;
      o.used[`t${w.index}`] = this.s.turn;
    }
    let times = 1;
    for (const e of this.on("moreTriggers")) {
      if (e.you !== w.controller) continue;
      const about = e.st.on === "any" ? w.id : ev.obj;
      if (e.st.on !== "any" && e.st.on !== ev.on) continue;
      if (about === undefined || (e.st.f && !this.matches(about, e.st.f, this.plain(e.you, e.id), this.known(about)))) continue;
      times++;
    }
    for (let i = 0; i < times; i++) this.s.waiting.push({ trigger: t, source: w.id, def: w.def, controller: w.controller, event: ev });
  }

  private fires(w: Watcher, ev: GameEvent): boolean {
    const t = w.trigger;
    if (this.s.players[w.controller].lost) return false;
    if (t.self && ev.obj !== w.id) return false;
    if (t.host && (w.attached === undefined || ev.obj !== w.attached)) return false;
    if (t.who === "you" && ev.player !== w.controller) return false;
    if (t.who === "opps" && (ev.player === undefined || ev.player === w.controller)) return false;
    if (t.who === "defending" && ev.to !== w.controller) return false;
    if (typeof t.who === "object" && (ev.player === undefined || !this.players(t.who, { ...this.plain(w.controller, w.id), event: ev }).includes(ev.player))) return false;
    if (t.kind && ev.kind !== t.kind) return false;
    if (t.came && ev.zone !== t.came) return false;
    if (t.notFrom && ev.zone === t.notFrom) return false;
    const ctx: Ctx = { ...this.plain(w.controller, w.id), event: ev, who: ev.player, that: ev.n ?? 0, defending: ev.to, x: this.s.objs[w.id].xPaid ?? 0 };
    if (t.aims) {
      const aims = t.aims;
      const item = this.s.stack.find((i) => i.id === ev.stack);
      if (!item?.targets.flat().some((x) => "obj" in x && (aims === "self" ? x.obj === w.id : this.matches(x.obj, aims, ctx)))) return false;
    }
    if ((ev.on === "lose" || ev.on === "gain") && t.nth !== undefined && ev.nth !== t.nth) return false;
    if (ev.on === "counterAdded" && t.nth !== undefined && this.s.objs[ev.obj!].counters[ev.kind!] !== t.nth) return false;
    if (ev.on === "draw") {
      if (t.f?.named === "~extra" && ev.kind === "step") return false;
      if (t.nth !== undefined && ev.nth !== t.nth) return false;
    } else if (ev.on === "attackers") {
      const n = (ev.objs ?? []).filter((id) => !t.f || this.matches(id, t.f, ctx)).length;
      if (n < Math.max(1, t.nth ?? 1)) return false;
    } else if (ev.on === "chapter") {
      if (ev.n !== t.nth) return false;
    } else {
      if (t.f && (ev.obj === undefined || !this.matches(ev.obj, t.f, ctx, ev.on === "cast" ? { ...this.base(this.s.objs[ev.obj].def), controller: ev.player ?? 0 } : this.known(ev.obj)))) return false;
      if (ev.on === "cast" && t.nth !== undefined) {
        const n = this.s.castThisTurn.filter((c) => c.player === ev.player && (!t.f || this.matches(c.id, { ...t.f, who: undefined }, ctx, this.base(c.def)))).length;
        if (n !== t.nth) return false;
      }
      if (ev.on === "attacks" && t.nth === -1 && this.s.attacks.length !== 1) return false;
    }
    return !t.if || this.check(t.if, ctx);
  }

  /** A trigger on a card that isn't on the battlefield to see it: "When you cast this spell", "When you cycle this". */
  protected own(id: number, ev: GameEvent, controller: Seat) {
    const o = this.s.objs[id];
    const look = { ...this.base(o.def), controller };
    ev.zcc ??= o.zcc;
    ev.group ??= ++this.groups;
    for (const [index, a] of look.abilities.entries()) if (a.t === "trigger" && a.on === ev.on && a.self) this.consider({ id, controller, look, def: o.def, trigger: a, index }, ev);
  }

  private take(id: number) {
    const o = this.s.objs[id];
    if (o.zone === "battlefield") {
      const i = this.s.battlefield.indexOf(id);
      if (i >= 0) this.s.battlefield.splice(i, 1);
    } else if (PLAYER_ZONES.includes(o.zone)) {
      const pile = this.s.players[o.owner][o.zone as Pile];
      const i = pile.indexOf(id);
      if (i >= 0) pile.splice(i, 1);
    } else if (o.zone === "stack") {
      const i = this.s.stack.findIndex((item) => item.kind === "spell" && item.source === id && !item.copy);
      if (i >= 0) {
        this.forget(this.s.stack[i].id, this.s.stack[i].controller, definition(o.def).cmc);
        this.s.stack.splice(i, 1);
      }
    }
  }
  /** Remembers who cast a spell that has left the stack, for "its controller". */
  forget(stackId: number, seat: Seat, cmc: number) {
    this.s.gone[stackId] = seat;
    this.s.goneCmc[stackId] = cmc;
  }

  private reset(o: Obj) {
    o.zcc++;
    o.tapped = false;
    o.damage = 0;
    o.counters = {};
    o.mods = [];
    o.used = {};
    o.controller = o.owner;
    if (o.printed) o.def = o.printed;
    for (const k of ["deathtouched", "attached", "chosenType", "chosenColor", "picked", "holding", "tucked", "goadedBy", "hurtBy", "turned", "faceDown", "ringBearer", "mainOnly", "phased", "printed", "gained", "stun", "playUntil", "castFrom", "controlUntilEnd", "sacrificeAtEnd", "exileAtEnd", "cast", "kicked", "xPaid", "attackedTurn", "note", "goadedAlways", "exiledBy", "milled"] as const) delete o[k];
  }

  /** Moves a card anywhere but onto the battlefield (that's enter). */
  /** Rest in Peace and its kind, for a card on its way to a graveyard. */
  private barsGrave(e: { st: Extract<Static, { s: "graveExile" }>; id: number; you: Seat }, id: number, from: Zone, controller: Seat, creature: boolean) {
    const ctx = this.plain(e.you, e.id);
    if (e.st.dies && (from !== "battlefield" || !creature)) return false;
    // What dies is judged by who controlled it; a card, by whose graveyard it's going to.
    return this.players(e.st.who, ctx).includes(e.st.dies ? controller : this.s.objs[id].owner) && (!e.st.f || this.matches(id, e.st.f, ctx));
  }
  move(id: number, to: Exclude<Zone, "battlefield" | "stack">, pos: "top" | "bottom" = "top") {
    const o = this.s.objs[id];
    const from = o.zone;
    if (from === "gone" || (from === to && to !== "library")) return;
    const watch = this.snapWatch ?? (from === "battlefield" || to === "graveyard" || from === "graveyard" ? this.watchers() : undefined);
    const wasCreature = from === "battlefield" && this.look(id).types.includes("creature");
    const controller = o.controller;
    if (from === "battlefield") {
      this.last.set(id, { look: this.snapLooks?.get(id) ?? this.look(id), counters: { ...o.counters }, attached: o.attached, zcc: o.zcc, hurtBy: o.hurtBy, attacking: this.s.attacks.find((a) => a.id === id)?.to });
      if (o.holding) this.returning.push(...o.holding);
      for (const other of this.s.battlefield) if (this.s.objs[other].attached === id) delete this.s.objs[other].attached;
      this.s.attacks = this.s.attacks.filter((a) => a.id !== id);
      for (const a of this.s.attacks) a.blockers = a.blockers.filter((b) => b !== id);
    }
    if (to === "graveyard" && this.on("graveExile").some((e) => this.barsGrave(e, id, from, controller, wasCreature))) to = "exile";
    // A finality counter: exile instead of the graveyard.
    if (from === "battlefield" && to === "graveyard" && o.counters.finality) to = "exile";
    this.take(id);
    this.reset(o);
    if (from === "library" && to === "graveyard") o.milled = this.s.turn;
    if (o.token) o.zone = "gone";
    else {
      o.zone = to;
      const pile = to === "gone" ? null : this.s.players[o.owner][to as Pile];
      if (pile) {
        if (to === "library" && pos === "top") pile.unshift(id);
        else pile.push(id);
      }
      if (o.commander && to !== "command" && (from === "battlefield" || from === "stack" || to === "graveyard" || to === "exile")) o.goHome = true;
    }
    this.touch();
    if (from === "battlefield") {
      this.s.players[controller].turn.left++;
      this.emit({ on: "leaves", obj: id, player: controller }, watch);
      if (to === "graveyard") {
        if (wasCreature) this.s.players[controller].turn.died++;
        this.emit({ on: "dies", obj: id, player: controller }, watch);
      }
    }
    if (to === "graveyard" && !o.token) {
      const mine = this.s.players[o.owner].turn;
      if (isPermanentCard(definition(o.def).types)) mine.descended++;
      if (definition(o.def).types.includes("creature")) mine.binned++;
      const ev: GameEvent = { on: "grave", obj: id, player: o.owner, zone: from };
      this.emit(ev, watch);
      if (from !== "battlefield") this.own(id, { ...ev }, o.owner);
    }
    if (from === "graveyard") this.emit({ on: "leftGrave", obj: id, player: o.owner }, watch);
  }

  /** Puts cards or tokens onto the battlefield, with everything that happens as they enter. */
  *enter(ids: number[], how: Entering = {}): Flow<number[]> {
    const arrived: number[] = [];
    const left: number[] = [];
    const came = new Map<number, Zone>();
    for (const id of ids) {
      const o = this.s.objs[id];
      if (o.zone === "gone") continue;
      const controller = how.controller ?? o.owner;
      let def = definition(o.def);
      if (!o.token && !def.types.some((t) => ["creature", "artifact", "enchantment", "land", "planeswalker", "battle"].includes(t)) && !(def.back && how.cast)) continue;
      // An Aura that wasn't cast picks what it enchants as it enters (rule 303.4f).
      let attach = how.attach;
      if (def.enchant && attach === undefined) {
        const options = this.field().filter((x) => this.matches(x, def.enchant!.f ?? {}, this.plain(controller, id)));
        if (options.length === 0) continue;
        const pick = yield { ask: "cards", seat: controller, ids: options, min: 1, max: 1, purpose: "help", text: `What does ${def.name} enchant?`, source: id };
        attach = "ids" in pick ? (pick.ids[0] ?? options[0]) : options[0];
      }
      const from = o.zone === "stack" ? (o.castFrom ?? "hand") : o.zone;
      // Extra counters are counted before it's there: "for each Angel you already control".
      const extra = this.on("entersWith").flatMap((e) => {
        const at = this.plain(e.you, e.id);
        if (e.id === id || (e.st.f.who === "you" && e.you !== controller) || !this.matches(id, { ...e.st.f, who: undefined }, at, { ...this.base(o.def), controller })) return [];
        return [{ kind: e.st.kind, n: this.amount(e.st.n, at) }];
      });
      const key = o.def;
      const printed = o.printed;
      this.take(id);
      this.reset(o);
      delete o.goHome;
      // Cast face down, or as its other half: that's how it arrives.
      const as = how.cast && printed ? key : how.faceDown ? FACE_DOWN : how.flip ? definition(o.def).other : undefined;
      if (as) {
        o.printed = printed ?? o.def;
        o.def = as;
        def = definition(as);
        if (how.flip) o.turned = true;
        if (as === FACE_DOWN) this.hide(o);
      }
      if (from === "graveyard") left.push(id);
      came.set(id, from);
      if (how.cast) o.castFrom = from;
      o.controller = controller;
      o.since = this.s.turn;
      if (how.cast) o.cast = true;
      if (how.x) o.xPaid = how.x;
      if (how.kicked) o.kicked = how.kicked;
      if (def.enters.copy) {
        const copy = def.enters.copy;
        const options = this.field().filter((x) => this.matches(x, copy.f, this.plain(controller, id)));
        if (options.length > 0) {
          const pick = yield { ask: "cards", seat: controller, ids: options, min: 0, max: 1, purpose: "copy", text: `${def.name}: enter as a copy of what?`, source: id };
          const of = "ids" in pick ? pick.ids[0] : undefined;
          if (of !== undefined) {
            this.log("act", `${this.who(controller)}'s ${def.name} enters as a copy of ${this.name(of)}`, controller, [id, of]);
            o.printed = o.def;
            o.def = this.s.objs[of].def;
            def = definition(o.def);
            if (copy.types || copy.haste) o.mods.push({ types: copy.types, kws: copy.haste ? ["haste"] : undefined, until: "ever" });
          }
        }
      }
      const ctx: Ctx = { ...this.plain(controller, id), x: how.x ?? 0, kicked: how.kicked ?? 0, cast: how.cast };
      if (def.enters.choose) yield* this.chooseThing(controller, id, def.enters.choose);
      if (def.enters.pick) {
        const ans = yield { ask: "option", seat: controller, options: def.enters.pick, text: `${def.name}: choose one`, source: id, purpose: "mode" };
        o.picked = def.enters.pick["option" in ans ? ans.option : 0] ?? def.enters.pick[0];
        this.log("act", `${this.who(controller)} chooses ${o.picked} for ${def.name}`, controller, [id]);
        this.touch();
      }
      if (how.tapped) o.tapped = true;
      else if (def.enters.tapped && !(def.enters.unless && this.check(def.enters.unless, ctx))) {
        o.tapped = true;
        const price = def.enters.payLife;
        if (price && this.s.players[controller].life > price) {
          const ans = yield { ask: "option", seat: controller, options: [`Pay ${price} life`, "Enter tapped"], text: `${def.name}: pay ${price} life to have it enter untapped?`, source: id, purpose: "cost" };
          if ("option" in ans && ans.option === 0) {
            this.loseLife(controller, price);
            o.tapped = false;
          }
        }
      }
      if (o.tapped && !how.tapped && this.on("entersUntapped").some((e) => e.you === controller && this.matches(id, { ...e.st.f, who: undefined }, this.plain(e.you, e.id), { ...this.base(o.def), controller }))) o.tapped = false;
      if (!o.tapped && this.on("entersTapped").some((e) => this.matches(id, { ...e.st.f, who: undefined }, this.plain(e.you, e.id), { ...this.base(o.def), controller }) && (e.st.f.who === "opps" ? controller !== e.you : e.st.f.who === "you" ? controller === e.you : true))) o.tapped = true;
      if (def.loyalty !== undefined) o.counters.loyalty = def.loyalty;
      if (how.haste) o.mods.push({ kws: ["haste"], until: "ever" });
      if (attach !== undefined) o.attached = attach;
      o.zone = "battlefield";
      this.s.battlefield.push(id);
      this.touch();
      for (const c of def.enters.counters ?? []) this.addCounters(id, c.kind, this.amount(c.n, ctx));
      for (const c of extra) this.addCounters(id, c.kind, c.n);
      if (def.keywords.includes("start your engines") && !this.s.players[controller].marks.speed) this.s.players[controller].marks.speed = 1;
      if (def.keywords.includes("riot") || (def.types.includes("creature") && this.look(id).kws.has("riot"))) {
        const ans = yield { ask: "option", seat: controller, options: ["Haste", "A +1/+1 counter"], text: `${def.name} has riot`, source: id, purpose: "mode" };
        if ("option" in ans && ans.option === 0) o.mods.push({ kws: ["haste"], until: "ever" });
        else this.addCounters(id, "+1/+1", 1);
      }
      if (how.attacking !== undefined && this.s.attacks.length > 0) {
        o.tapped = true;
        this.s.attacks.push({ id, to: how.attacking, blockers: [] });
      }
      arrived.push(id);
    }
    this.touch();
    this.together(() => {
      for (const id of left) this.emit({ on: "leftGrave", obj: id, player: this.s.objs[id].owner });
      for (const id of arrived) this.emit({ on: "enters", obj: id, player: this.s.objs[id].controller, zone: came.get(id) }, this.watchers());
    });
    for (const id of arrived) if (definition(this.s.objs[id].def).chapters) this.addLore(id);
    return arrived;
  }

  /** A face-down card can be turned up for its morph cost, or its mana cost when it's a creature. */
  private hide(o: Obj) {
    const real = definition(o.printed!);
    o.faceDown = true;
    const costs = real.morph ?? (real.types.includes("creature") && real.manaCost ? [{ p: "mana" as const, cost: parseCost(real.manaCost) }] : null);
    if (costs) o.gained = [{ t: "activated", costs, effects: [{ k: "faceUp" }], targets: [], text: "Turn this face up." }];
  }

  addLore(id: number) {
    this.addCounters(id, "lore", 1);
    this.own2(id, { on: "chapter", obj: id, player: this.s.objs[id].controller, n: this.s.objs[id].counters.lore });
  }
  private own2(id: number, ev: GameEvent) {
    for (const w of this.watchers().get(ev.on) ?? []) if (w.id === id) this.consider(w, { ...ev, zcc: this.s.objs[id].zcc, group: ++this.groups });
  }

  abstract chooseThing(seat: Seat, id: number, what: "type" | "color"): Flow;

  *tokens(seat: Seat, spec: TokenSpec, n: number, ctx: Ctx, how: Entering = {}): Flow<number[]> {
    const p = spec.power === undefined ? undefined : this.amount(spec.power, ctx);
    const t = spec.toughness === undefined ? undefined : this.amount(spec.toughness, ctx);
    const def = compileToken(spec, p, t);
    return yield* this.tokensOf(seat, def.key, n, how, ctx);
  }
  *tokensOf(seat: Seat, def: string, n: number, how: Entering = {}, ctx?: Ctx): Flow<number[]> {
    let count = n;
    const kind = definition(def);
    const extra: TokenSpec[] = [];
    for (const e of this.on("moreTokens")) {
      if (e.you !== seat || count <= 0 || (e.st.only && !e.st.only.some((k) => kind.subs.includes(k) || kind.types.includes(k)))) continue;
      count = count * e.st.times + (e.st.plus ?? 0);
      // "Those tokens plus that many Squirrels": the Squirrels don't bring more Squirrels.
      if (e.st.also && !how.extra) extra.push(...e.st.also.filter((x) => !e.st.only || !x.subs.some((sub) => kind.subs.includes(sub))));
    }
    if (count <= 0 || this.s.players[seat].lost) return [];
    // A table only holds so much: past this, doubling tokens stops helping anyone.
    const room = TOKEN_LIMIT - this.field(seat).filter((id) => this.s.objs[id].token).length;
    if (count > room) {
      this.log("note", `${this.who(seat)} has as many tokens as the table can hold (${TOKEN_LIMIT})`, seat);
      count = room;
    }
    if (count <= 0) return [];
    const ids = Array.from({ length: count }, () => {
      const o = this.make(def, seat, "exile");
      o.token = true;
      return o.id;
    });
    const made = yield* this.enter(ids, { ...how, controller: seat });
    this.together(() => {
      for (const id of made) this.emit({ on: "tokenMade", obj: id, player: seat });
    });
    for (const spec of extra) yield* this.tokens(seat, spec, count, ctx ?? this.plain(seat, made[0] ?? 0), { extra: true });
    if (made.length > 0) this.log("act", `${this.who(seat)} creates ${made.length > 1 ? `${made.length} ` : `${/^[aeiou]/i.test(this.name(made[0])) ? "an" : "a"} `}${this.name(made[0])} token${made.length > 1 ? "s" : ""}`, seat, [made[0]]);
    return made;
  }

  // --- Changes to permanents ---------------------------------------------------------------

  addMod(id: number, mod: Mod) {
    if (this.s.objs[id].zone !== "battlefield") return;
    this.s.objs[id].mods.push(mod);
    this.touch();
  }

  addCounters(id: number, kind: string, n: number, by?: Seat) {
    const o = this.s.objs[id];
    if (o.zone !== "battlefield" || n <= 0) return;
    for (const e of this.on("moreCounters")) {
      if (e.you !== o.controller || (e.st.kind && e.st.kind !== kind) || (kind === "lore" && e.st.kind)) continue;
      n = n * e.st.times + (e.st.plus ?? 0);
    }
    o.counters[kind] = Math.min(9999, (o.counters[kind] ?? 0) + n);
    this.touch();
    if (kind !== "loyalty" && kind !== "lore") this.emit({ on: "counterAdded", obj: id, player: by ?? o.controller, n, kind });
  }
  removeCounters(id: number, kind: string, n: number) {
    const o = this.s.objs[id];
    o.counters[kind] = Math.max(0, (o.counters[kind] ?? 0) - n);
    if (o.counters[kind] === 0) delete o.counters[kind];
    this.touch();
  }

  setTapped(id: number, tapped: boolean) {
    const o = this.s.objs[id];
    if (o.zone !== "battlefield" || o.tapped === tapped) return;
    if (!tapped && o.stun) {
      o.stun--;
      if (!o.stun) delete o.stun;
      return;
    }
    o.tapped = tapped;
    this.touch();
    this.emit({ on: tapped ? "tapped" : "untapped", obj: id, player: o.controller });
  }

  setControl(id: number, seat: Seat) {
    const o = this.s.objs[id];
    if (o.zone !== "battlefield" || o.controller === seat) return;
    o.controller = seat;
    o.since = this.s.turn;
    this.s.attacks = this.s.attacks.filter((a) => a.id !== id);
    this.touch();
  }

  /** Destroyed, not just put into the graveyard: indestructible survives it (rule 701.7). */
  destroy(ids: number[]): number[] {
    const doomed = ids.filter((id) => this.s.objs[id].zone === "battlefield" && !this.has(id, "indestructible"));
    this.together(() => {
      for (const id of doomed) this.move(id, "graveyard");
    });
    if (doomed.length > 0) this.log("act", `${doomed.length > 4 ? `${doomed.length} permanents are` : `${doomed.map((id) => this.name(id)).join(", ")} ${doomed.length > 1 ? "are" : "is"}`} destroyed`, undefined, doomed.slice(0, 4));
    return doomed;
  }

  sacrifice(seat: Seat, ids: number[]) {
    const mine = ids.filter((id) => this.s.objs[id].zone === "battlefield" && this.s.objs[id].controller === seat);
    this.together(() => {
      const watch = this.watchers();
      for (const id of mine) this.move(id, "graveyard");
      for (const id of mine) this.emit({ on: "sacrifice", obj: id, player: seat }, watch);
    });
    if (mine.length > 0) this.log("act", `${this.who(seat)} sacrifices ${mine.map((id) => this.name(id)).join(", ")}`, seat, mine);
  }

  // --- Players -----------------------------------------------------------------------------

  draw(seat: Seat, n: number, step = false): number[] {
    const p = this.s.players[seat];
    const drawn: number[] = [];
    let all = 0;
    for (let i = 0; i < n; i++) all += this.on("moreDraw").reduce((k, e) => (e.you !== seat || (e.st.extra && step && i === 0) ? k : k * e.st.times + (e.st.plus ?? 0)), 1);
    for (let i = 0; i < Math.min(all, 500) && !p.lost; i++) {
      if (p.turn.drawn >= 1 && this.on("cant").some((e) => e.st.what === "draw2" && (e.st.who === "opps" ? e.you !== seat : true))) break;
      const id = p.library[0];
      if (id === undefined) {
        p.drewEmpty = true;
        break;
      }
      this.move(id, "hand");
      p.turn.drawn++;
      drawn.push(id);
      this.emit({ on: "draw", obj: id, player: seat, nth: p.turn.drawn, kind: step && i === 0 ? "step" : undefined });
    }
    return drawn;
  }

  discard(seat: Seat, ids: number[]) {
    const mine = ids.filter((id) => this.s.objs[id].zone === "hand");
    if (mine.length === 0) return;
    this.together(() => {
      const watch = this.watchers();
      for (const id of mine) {
        this.move(id, "graveyard");
        this.s.players[seat].turn.discarded++;
        const ev: GameEvent = { on: "discard", obj: id, player: seat };
        this.emit(ev, watch);
        this.own(id, { ...ev }, seat);
      }
    });
    this.log("act", `${this.who(seat)} discards ${mine.map((id) => this.name(id)).join(", ")}`, seat, mine);
  }

  mill(seat: Seat, n: number): number[] {
    const ids = this.s.players[seat].library.slice(0, n);
    this.together(() => {
      for (const id of ids) {
        this.move(id, "graveyard");
        this.emit({ on: "mill", obj: id, player: seat });
      }
    });
    if (ids.length > 0) this.log("act", `${this.who(seat)} mills ${ids.length} card${ids.length === 1 ? "" : "s"}`, seat, ids);
    return ids;
  }

  gainLife(seat: Seat, n: number) {
    const p = this.s.players[seat];
    if (n <= 0 || p.lost) return;
    if (this.on("cant").some((e) => e.st.what === "gainLife" && (e.st.who === "opps" ? e.you !== seat : true))) return;
    for (const e of this.on("moreLife")) if (e.you === seat) n = n * e.st.times + (e.st.plus ?? 0);
    n = Math.min(n, 1e6);
    p.life += n;
    p.turn.gained += n;
    this.touch();
    this.log("gain", `${p.name} gains ${n} life (${p.life})`, seat);
    this.emit({ on: "gain", player: seat, n });
  }
  loseLife(seat: Seat, n: number, quiet = false) {
    const p = this.s.players[seat];
    if (n <= 0 || p.lost) return;
    p.life -= n;
    const first = p.turn.lost === 0;
    p.turn.lost += n;
    this.touch();
    if (!quiet) this.log("damage", `${p.name} loses ${n} life (${p.life})`, seat);
    this.emit({ on: "lose", player: seat, n, nth: first ? 1 : 2 });
    // Start your engines! Once on each of your turns, an opponent losing life speeds you up.
    const racer = this.s.players[this.s.active];
    if (racer && racer.seat !== seat && racer.marks.speed > 0 && racer.marks.speed < 4 && !racer.turn.sped) {
      racer.turn.sped = true;
      racer.marks.speed++;
      this.log("act", `${racer.name}'s speed is ${racer.marks.speed}`, racer.seat);
    }
  }

  /** Damage dealt all at once: a spell's, or a whole combat's. Returns how much got through. */
  hurt(hits: Hit[]): number {
    let dealt = 0;
    this.together(() => {
      const watch = this.watchers();
      for (const hit of hits) {
        let n = hit.n;
        if (n <= 0 || (hit.combat && this.s.fog)) continue;
        const from = hit.look.controller;
        for (const e of this.on("moreDamage")) {
          if (e.you !== from || (e.st.f && !this.matches(hit.source, { ...e.st.f, who: undefined }, this.plain(e.you, e.id), hit.look))) continue;
          const at = "seat" in hit.to ? hit.to.seat : this.s.objs[hit.to.id].controller;
          if (e.st.to === "opps" && at === e.you) continue;
          n = n * e.st.times + (e.st.plus ?? 0);
        }
        n = Math.min(n, 1e6);
        const poisons = hit.look.kws.has("infect");
        if ("seat" in hit.to) {
          const seat = hit.to.seat;
          const p = this.s.players[seat];
          if (p.lost || p.shielded) continue;
          dealt += n;
          if (poisons) p.poison += n;
          else this.loseLife(seat, n, true);
          const toxic = hit.combat ? [...hit.look.kws].reduce((sum, k) => sum + (k.startsWith("toxic ") ? Number(k.slice(6)) || 0 : 0), 0) : 0;
          p.poison += toxic;
          if (hit.combat && this.s.objs[hit.source].commander) p.commanderDamage[hit.source] = (p.commanderDamage[hit.source] ?? 0) + n;
          this.log("damage", `${hit.look.name} deals ${n}${poisons ? " poison" : ""} to ${p.name} (${poisons ? `${p.poison} poison` : p.life})`, seat, [hit.source]);
          if (hit.combat && this.s.monarch === seat && from !== seat) this.crown(from);
          if (hit.combat && this.s.initiative === seat && from !== seat) this.seize(from);
          const ev = { obj: hit.source, player: seat, to: seat, n };
          if (hit.combat) this.emit({ on: "combatDamage", ...ev, combat: true }, watch);
          this.emit({ on: "damagePlayer", ...ev, combat: hit.combat, kind: hit.combat ? "combat" : "noncombat" }, watch);
          this.emit({ on: "damageDealt", ...ev, kind: "player" }, watch);
        } else {
          const id = hit.to.id;
          const o = this.s.objs[id];
          if (o.zone !== "battlefield") continue;
          const look = this.look(id);
          if (this.shieldedFrom(id, hit.source)) continue;
          const wall = this.on("prevent").find((e) => (e.st.combat === undefined || e.st.combat === Boolean(hit.combat)) && this.reaches(e.st.to, e.id, e.you, id));
          if (wall) {
            if (wall.st.counters) this.addCounters(id, "+1/+1", n);
            continue;
          }
          dealt += n;
          if (look.types.includes("planeswalker")) this.removeCounters(id, "loyalty", n);
          if (look.types.includes("creature")) {
            if (poisons || hit.look.kws.has("wither")) o.counters["-1/-1"] = (o.counters["-1/-1"] ?? 0) + n;
            else o.damage += n;
            if (!o.hurtBy?.includes(hit.source)) o.hurtBy = [...(o.hurtBy ?? []), hit.source];
            if (hit.look.kws.has("deathtouch")) o.deathtouched = true;
          }
          this.touch();
          if (!hit.combat) this.log("damage", `${hit.look.name} deals ${n} to ${look.name}`, undefined, [hit.source, id]);
          this.emit({ on: "damaged", obj: id, player: look.controller, n }, watch);
          this.emit({ on: "damageDealt", obj: hit.source, player: look.controller, n, kind: "creature", other: id }, watch);
        }
        if (hit.look.kws.has("lifelink")) this.gainLife(from, n);
      }
    });
    return dealt;
  }

  crown(seat: Seat) {
    if (this.s.monarch === seat || this.s.players[seat].lost) return;
    this.s.monarch = seat;
    this.touch();
    this.log("act", `${this.who(seat)} becomes the monarch`, seat);
  }

  /** Takes the initiative, which sends them into the Undercity (rule 725). */
  seize(seat: Seat) {
    if (this.s.players[seat].lost) return;
    if (this.s.initiative !== seat) this.log("act", `${this.who(seat)} takes the initiative`, seat);
    this.s.initiative = seat;
    this.delve(seat);
  }
  /** Puts "venture into the Undercity" on the stack for whoever has the initiative. */
  delve(seat: Seat) {
    const source = this.s.players[seat].command[0] ?? this.field(seat)[0] ?? this.s.battlefield[0] ?? 1;
    this.s.waiting.push({ trigger: { t: "trigger", on: "upkeep", effects: [{ k: "venture", undercity: true }], targets: [], text: "The initiative: venture into the Undercity." }, source, def: this.s.objs[source].def, controller: seat, event: { on: "upkeep", player: seat } });
  }

  /** Turns a card to its other face (rule 701.27). */
  turnOver(id: number) {
    const o = this.s.objs[id];
    const other = definition(o.def).other;
    if (o.zone !== "battlefield" || !other || !definition(other).types.some((t) => t !== "instant" && t !== "sorcery")) return;
    const was = this.name(id);
    o.printed ??= o.def;
    o.def = other;
    if (o.turned) delete o.turned;
    else o.turned = true;
    const now = definition(other);
    if (now.loyalty !== undefined && !o.counters.loyalty) o.counters.loyalty = now.loyalty;
    this.touch();
    this.log("act", `${was} becomes ${now.name}`, o.controller, [id]);
    this.emit({ on: "transform", obj: id, player: o.controller });
  }

  /** Leaves the game, taking everything they own with them (rule 800.4a). */
  leave(seat: Seat, how: string) {
    const p = this.s.players[seat];
    if (p.lost) return;
    p.lost = true;
    p.lostHow = how;
    this.log("win", `${p.name} is out: ${how}`, seat);
    this.s.stack = this.s.stack.filter((i) => i.controller !== seat && this.s.objs[i.source]?.owner !== seat);
    this.s.waiting = this.s.waiting.filter((w) => w.controller !== seat);
    this.s.delayed = this.s.delayed.filter((d) => d.controller !== seat);
    this.s.emblems = this.s.emblems.filter((id) => this.s.objs[id].controller !== seat);
    for (const id of [...this.s.battlefield]) {
      const o = this.s.objs[id];
      if (o.owner === seat) {
        this.last.set(id, { look: this.look(id), counters: { ...o.counters }, attached: o.attached, zcc: o.zcc, hurtBy: o.hurtBy });
        this.s.battlefield.splice(this.s.battlefield.indexOf(id), 1);
        o.zone = "gone";
        o.zcc++;
        for (const other of this.s.battlefield) if (this.s.objs[other].attached === id) delete this.s.objs[other].attached;
      } else if (o.controller === seat) {
        // What they took goes back to its owner.
        o.controller = o.owner;
        o.since = this.s.turn;
      }
    }
    this.s.attacks = this.s.attacks.filter((a) => a.to !== seat && this.s.objs[a.id].zone === "battlefield");
    for (const a of this.s.attacks) a.blockers = a.blockers.filter((b) => this.s.objs[b].zone === "battlefield");
    if (this.s.initiative === seat) this.s.initiative = this.alive().includes(this.s.active) ? this.s.active : (this.alive()[0] ?? null);
    if (this.s.monarch === seat) this.s.monarch = this.alive().includes(this.s.active) ? this.s.active : (this.alive()[0] ?? null);
    this.touch();
    const left = this.alive();
    if (left.length <= 1) {
      this.s.over = true;
      this.s.winner = left[0] ?? null;
      if (left.length === 1) this.log("win", `${this.who(left[0])} wins the game`, left[0]);
      else this.log("win", "The game is a draw");
    }
  }

  // --- State-based actions (rule 704) --------------------------------------------------------

  /** Does everything the rules do by themselves, all at once. True if anything happened. */
  protected *stateBased(): Flow<boolean> {
    const s = this.s;
    let did = false;
    for (const p of s.players) {
      if (p.lost) continue;
      const slain = Object.entries(p.commanderDamage).find(([, n]) => n >= 21);
      const how = p.life <= 0 ? "no life left" : p.drewEmpty ? "drew from an empty library" : p.poison >= 10 ? "ten poison counters" : slain ? `21 combat damage from ${this.name(Number(slain[0]))}` : null;
      delete p.drewEmpty;
      if (how) {
        this.leave(p.seat, how);
        did = true;
        if (s.over) return false;
      }
    }

    const gone: number[] = [];
    const destroyed: number[] = [];
    for (const id of this.field()) {
      const o = s.objs[id];
      const look = this.look(id);
      if (o.counters["+1/+1"] && o.counters["-1/-1"]) {
        const n = Math.min(o.counters["+1/+1"], o.counters["-1/-1"]);
        this.removeCounters(id, "+1/+1", n);
        this.removeCounters(id, "-1/-1", n);
        did = true;
      }
      if (look.types.includes("creature")) {
        if (look.toughness <= 0) gone.push(id);
        else if ((o.damage >= look.toughness || (o.deathtouched && o.damage > 0)) && !look.kws.has("indestructible")) destroyed.push(id);
      }
      if (look.types.includes("planeswalker") && !(o.counters.loyalty > 0)) gone.push(id);
      if (look.subs.includes("Aura") && !gone.includes(id)) {
        const host = o.attached !== undefined ? s.objs[o.attached] : undefined;
        const spec = this.def(id).enchant;
        if (!host || host.zone !== "battlefield" || (spec?.f && !this.matches(o.attached!, { ...spec.f, who: undefined }, this.plain(o.controller, id))) || this.shieldedFrom(o.attached!, id)) gone.push(id);
      } else if (o.attached !== undefined && (s.objs[o.attached]?.zone !== "battlefield" || !this.is(o.attached, "creature") || look.types.includes("creature"))) {
        delete o.attached;
        this.touch();
        did = true;
      }
      const def = this.def(id);
      if (def.chapters && (o.counters.lore ?? 0) >= def.chapters && !s.stack.some((i) => i.source === id) && !s.waiting.some((w) => w.source === id)) {
        this.sacrifice(o.controller, [id]);
        did = true;
      }
    }
    // The legend rule: its controller keeps one of each name.
    const legends = new Map<string, number[]>();
    for (const id of this.field()) {
      const look = this.look(id);
      if (!look.types.includes("legendary") || gone.includes(id) || destroyed.includes(id)) continue;
      if (this.on("noLegendRule").some((e) => e.you === look.controller && (!e.st.f || this.matches(id, e.st.f, this.plain(e.you, e.id))))) continue;
      const key = `${look.controller}|${look.name}`;
      legends.set(key, [...(legends.get(key) ?? []), id]);
    }
    for (const same of legends.values()) {
      if (same.length < 2) continue;
      const seat = s.objs[same[0]].controller;
      const ans = yield { ask: "cards", seat, ids: same, min: 1, max: 1, purpose: "keep", text: `Legend rule: keep which ${this.name(same[0])}?` };
      const keep = "ids" in ans && ans.ids.length > 0 ? ans.ids[0] : same[0];
      gone.push(...same.filter((id) => id !== keep));
    }
    if (gone.length + destroyed.length > 0) {
      const dying = [...gone, ...destroyed];
      this.together(() => {
        for (const id of dying) this.move(id, "graveyard");
      });
      this.log("damage", `${dying.length > 5 ? `${dying.length} permanents` : dying.map((id) => this.name(id)).join(", ")} ${dying.length > 1 ? "die" : "dies"}`, undefined, dying.slice(0, 5));
      did = true;
    }

    // A commander that went somewhere else may go home instead (rule 903.9a).
    for (const p of s.players) {
      if (p.lost) continue;
      for (const o of Object.values(s.objs)) {
        if (!o.goHome || o.owner !== p.seat) continue;
        delete o.goHome;
        if (o.zone !== "graveyard" && o.zone !== "exile" && o.zone !== "hand" && o.zone !== "library") continue;
        const ans = yield { ask: "option", seat: p.seat, options: ["Command zone", o.zone === "library" ? "Leave it in the library" : `Leave it in ${o.zone === "hand" ? "hand" : o.zone}`], text: `${this.name(o.id)} would go to ${o.zone === "hand" ? "your hand" : `the ${o.zone}`}. Return it to the command zone?`, source: o.id, purpose: "yesno" };
        if ("option" in ans && ans.option === 0) {
          this.move(o.id, "command");
          this.log("act", `${this.name(o.id)} returns to the command zone`, p.seat, [o.id]);
          did = true;
        }
      }
    }
    return did;
  }
}

export type { Trigger };
