// How the computer's players think: what a card or a permanent is worth, which
// opponent is the biggest threat, what to cast and when, and how to fight. It
// only looks at what a person in that seat could see.
import { definition } from "./card";
import type { Game } from "./game";
import { isPermanentCard, type Ctx, type Look } from "./table";
import type { Action, Activated, Amount, Answer, Ask, CardDef, Color, Cost, Effect, Filter, Mode, Mulligan, Purpose, Ref, Seat, StackItem, TargetRef, TargetSpec, Who } from "./types";

const KEYWORD_WORTH: Record<string, number> = { flying: 1, trample: 0.6, deathtouch: 1, lifelink: 0.8, "double strike": 2, "first strike": 0.5, vigilance: 0.4, haste: 0.4, hexproof: 0.8, indestructible: 1.5, menace: 0.5, ward: 0.6, infect: 1.5, "protection from everything": 3 };

export class Brain {
  private g: Game;
  private seat: Seat;
  /** What's been tried this turn, so nothing is repeated forever. */
  private tried = new Map<string, number>();
  private turn = -1;
  private dice: number;

  constructor(game: Game, seat: Seat, seed = 1) {
    this.g = game;
    this.seat = seat;
    this.dice = (seed * 7919 + seat * 104729) | 0;
  }

  private chance(): number {
    this.dice = (Math.imul(this.dice, 1103515245) + 12345) & 0x7fffffff;
    return this.dice / 0x7fffffff;
  }

  // --- What things are worth ------------------------------------------------------------------

  /** A permanent on the table. */
  worth(id: number): number {
    const g = this.g;
    const o = g.obj(id);
    const look = g.known(id);
    if (look.types.includes("creature")) {
      let v = 0.5 + Math.max(0, look.power) * 0.9 + Math.max(0, look.toughness) * 0.45;
      for (const k of look.kws) v += KEYWORD_WORTH[k] ?? (k.startsWith("ward") ? 0.6 : 0);
      v += this.abilityWorth(look) + (o.commander ? 1.5 : 0) + (o.token ? -0.3 : Math.min(3, look.cmc * 0.35));
      return v;
    }
    if (look.types.includes("planeswalker")) return 4 + (o.counters.loyalty ?? 0) * 0.6;
    if (look.types.includes("land")) return look.types.includes("basic") ? 1.6 : 2 + this.abilityWorth(look) * 0.6;
    return Math.max(o.token ? 0.8 : 1.5, look.cmc * 0.8 + this.abilityWorth(look));
  }
  private abilityWorth(look: Look): number {
    let v = 0;
    for (const a of look.abilities) v += a.t === "trigger" ? 1.4 : a.t === "static" ? (["moreTokens", "moreCounters", "moreDamage", "moreTriggers", "moreMana"].includes(a.s) ? 4 : 1) : a.mana ? 0.8 : 0.7;
    return Math.min(7, v);
  }

  /** A card somewhere else: hand, graveyard, library. */
  cardWorth(id: number): number {
    const def = this.g.def(id);
    if (def.types.includes("land")) return 2 + Math.min(2, def.abilities.length * 0.4);
    return 2 + def.cmc * 0.7 + Math.min(3, def.abilities.length * 0.8) + (def.unread.length > 0 ? -0.8 : 0);
  }

  private boardOf(seat: Seat): number {
    return this.g.field(seat).reduce((sum, id) => sum + (this.g.is(id, "land") ? 0.5 : this.worth(id)), 0);
  }
  /** How much a player should worry the rest of the table. */
  threat(seat: Seat): number {
    const p = this.g.player(seat);
    return this.boardOf(seat) + p.hand.length * 0.8 + p.life * 0.12;
  }
  private rivals(): Seat[] {
    return this.g.opponents(this.seat).sort((a, b) => this.threat(b) - this.threat(a));
  }

  private ctx(source: number, x = 0): Ctx {
    return { ...this.g.plain(this.seat, source), x, kicked: 0 };
  }
  private n(a: Amount, ctx: Ctx): number {
    const v = this.g.amount(a, ctx);
    return typeof a === "object" && a.a === "that" && v === 0 ? 2 : v;
  }

  /** What a player gains or loses when an effect happens to "who". */
  private share(who: Who, ctx: Ctx, mine: number, theirs: number): number {
    if (typeof who === "object" && "target" in who) return Math.max(0, mine, theirs);
    const seats = this.g.players(who, ctx);
    if (seats.length === 0) return who === "you" ? mine : Math.max(0, theirs);
    return seats.reduce((sum, p) => sum + (p === this.seat ? mine : theirs), 0);
  }

  private group(f: Filter, ctx: Ctx, each: (id: number, mine: boolean) => number): number {
    return this.g.field().reduce((sum, id) => (this.g.matches(id, f, ctx) ? sum + each(id, this.g.obj(id).controller === this.seat) : sum), 0);
  }
  /** Effects that sweep a group, or a pick: good for things of mine, or bad for theirs. */
  private onRef(ref: Ref, ctx: Ctx, each: (id: number, mine: boolean) => number): number {
    if (ref.r === "all") return ref.zone && ref.zone !== "battlefield" ? 1.5 : this.group(ref.f, ctx, each);
    if (ref.r === "target") return 0; // counted with its target
    if (ref.r === "choose") {
      if (ref.zone && ref.zone !== "battlefield") return 0;
      const options = this.g.field().filter((id) => this.g.matches(id, ref.f, ctx)).map((id) => each(id, this.g.obj(id).controller === this.seat));
      return options.length > 0 ? Math.max(...options, ref.upTo ? 0 : -99) : 0;
    }
    return this.g.refs(ref, ctx).reduce((sum, id) => sum + (this.g.obj(id).zone === "battlefield" ? each(id, this.g.obj(id).controller === this.seat) : 0), 0);
  }

  /** How much good some effects do, not counting what they target. */
  value(effects: Effect[], ctx: Ctx): number {
    let v = 0;
    for (const e of effects) v += this.valueOf(e, ctx);
    return v;
  }
  private valueOf(e: Effect, ctx: Ctx): number {
    const g = this.g;
    switch (e.k) {
      case "draw":
        return this.share(e.who, ctx, 2.2, -1.4) * Math.min(12, this.n(e.n, ctx));
      case "discard":
        return this.share(e.who, ctx, -1.2, 1.1) * (e.n === "hand" ? 3 : this.n(e.n, ctx));
      case "life": {
        const n = Math.min(40, this.n(e.n, ctx));
        const mine = g.player(this.seat).life;
        return e.lose ? this.share(e.who, ctx, n >= mine ? -100 : mine < 12 ? -0.6 : -0.22, 0.4) * n : this.share(e.who, ctx, mine < 15 ? 0.5 : 0.2, -0.1) * n;
      }
      case "damage": {
        const n = this.n(e.n, ctx);
        if ("p" in e.to) return this.share(e.to.p, ctx, g.player(this.seat).life <= n ? -100 : -0.3, 0.4) * n;
        return this.onRef(e.to, ctx, (id, mine) => (this.kills(id, n) ? (mine ? -1 : 1) * this.worth(id) : 0));
      }
      case "destroy":
        return this.onRef(e.what, ctx, (id, mine) => (g.has(id, "indestructible") ? 0 : (mine ? -1.1 : 1) * this.worth(id)));
      case "exile":
        if (e.what.r === "all" && e.what.zone) return 1;
        return this.onRef(e.what, ctx, (id, mine) => (mine ? -1.1 : 1.1) * this.worth(id));
      case "bounce":
        return this.onRef(e.what, ctx, (id, mine) => (mine ? -0.7 : 0.7) * this.worth(id));
      case "token": {
        const n = Math.min(30, this.n(e.n, ctx));
        const p = e.token.power === undefined ? 0 : this.n(e.token.power, ctx);
        const t = e.token.toughness === undefined ? 0 : this.n(e.token.toughness, ctx);
        const one = e.token.types.includes("creature") ? (t <= 0 ? 0.3 : 0.6 + p * 0.8 + t * 0.35 + e.token.keywords.length * 0.4) : 1.3;
        return this.share(e.who, ctx, one, -one * 0.8) * n;
      }
      case "copyToken":
        return this.share(e.who, ctx, 4, -3);
      case "counters": {
        const n = Math.min(40, this.n(e.n, ctx));
        const sign = e.kind === "-1/-1" || e.kind === "stun" ? -1 : 1;
        if (e.on.r === "self" && !/1\/[+-]1/.test(e.kind)) return 0.8 * n;
        return this.onRef(e.on, ctx, (_id, mine) => (mine ? 1 : -1) * sign * n * 0.9);
      }
      case "pump": {
        const p = this.n(e.p, ctx);
        const t = this.n(e.t, ctx);
        const fighting = g.s.active === this.seat && (g.s.step === "main" || g.s.step === "combat" || g.s.step === "attackers" || g.s.step === "blockers");
        return this.onRef(e.what, ctx, (id, mine) => (mine ? 1 : -1) * (t < 0 && g.look(id).toughness + t <= 0 ? -this.worth(id) : e.lasting ? p + t * 0.5 : fighting && g.is(id, "creature") && !g.sick(id) ? p * 0.45 + e.kws.length * 0.25 : 0.05 * p));
      }
      case "search":
        return this.share(e.who, ctx, e.f.types?.includes("land") || e.f.subs ? 3.2 : 4, -1.5) * Math.min(3, this.n(e.n, ctx));
      case "mill":
        return this.share(e.who, ctx, 0.15, 0.1) * this.n(e.n, ctx);
      case "scry":
        return 0.5 * Math.min(4, this.n(e.n, ctx));
      case "arrange":
        return 1;
      case "dig":
        return e.to === "battlefield" ? 4 : 2.4 * Math.min(3, this.n(e.take, ctx));
      case "return":
        return e.what.r === "all" ? 6 : e.what.r === "target" ? 0 : 2;
      case "returnChoose":
        return g.player(this.seat).graveyard.some((id) => g.matches(id, e.f, ctx)) ? (e.to === "battlefield" ? 5 : 2.5) : 0;
      case "putFromHand":
        return g.player(this.seat).hand.some((id) => g.matches(id, e.f, ctx)) ? 3 : 0;
      case "sacrifice": {
        const n = Math.min(4, this.n(e.n, ctx));
        return this.share(e.who, ctx, e.upTo ? 0 : -this.cheapest(this.seat, e.f, ctx) * n, 2 * n);
      }
      case "sacrificeIt":
        return e.what.r === "self" ? -this.worth(ctx.source) * 0.8 : 0;
      case "mana":
        return this.share(e.who, ctx, 0.9, -0.5) * e.units.length * (e.n === undefined ? 1 : Math.min(20, this.n(e.n, ctx)));
      case "extraTurn":
        return this.share(e.who, ctx, 9, -9);
      case "extraCombat":
        return this.fighters().length * 1.2;
      case "control":
        return this.onRef(e.what, ctx, (id, mine) => (mine ? 0 : this.worth(id) * (e.until === "end" ? 0.8 : 2)));
      case "proliferate":
        return g.field(this.seat).filter((id) => Object.values(g.obj(id).counters).some((n) => n > 0)).length * 1.1;
      case "wheel": {
        const most = Math.max(...g.alive().map((p) => g.player(p).hand.length));
        return ((typeof e.n === "number" ? e.n : most) - g.player(this.seat).hand.length) * 1.6;
      }
      case "impulse":
        return 1.6 * Math.min(6, this.n(e.n, ctx));
      case "cascade":
        return 4;
      case "emblem":
        return 5;
      case "monarch":
        return this.share(e.who, ctx, 3, -3);
      case "win":
        return this.share(e.who, ctx, 1000, -1000);
      case "loseGame":
        return this.share(e.who, ctx, -1000, 300);
      case "poison":
        return this.share(e.who, ctx, -2, 1.4) * this.n(e.n, ctx);
      case "extraLand":
        return g.player(this.seat).hand.some((id) => g.def(id).types.includes("land")) ? 2 : 0;
      case "untapLands":
        return 0.7 * Math.min(8, this.n(e.n, ctx));
      case "exileGrave":
        return this.share(e.who, ctx, -0.4, 0.5);
      case "tap":
        return this.onRef(e.what, ctx, (_id, mine) => (e.untap ? (mine ? 0.8 : -0.8) : mine ? -0.6 : 0.6));
      case "explore":
      case "connive":
        return 1.6;
      case "double":
        return this.onRef(e.what, ctx, (id, mine) => (mine && !g.sick(id) ? g.look(id).power * 0.6 : 0));
      case "attach":
        return 0.6;
      case "phase":
      case "shield":
      case "fog":
        return this.inDanger() ? 6 : 0.1;
      case "delayed":
        return this.value(e.do, ctx) * 0.8;
      case "may":
        return Math.max(0, this.value([...e.do, ...(e.then ?? [])], ctx)) - 0 + (e.else && e.who && e.who !== "you" ? this.value(e.else, ctx) * 0.7 : 0);
      case "if":
        return g.check(e.c, ctx) ? this.value(e.then, ctx) : this.value(e.else ?? [], ctx);
      case "each":
        return this.value(e.do, ctx);
      case "times":
        return Math.min(12, this.n(e.n, ctx)) * this.value(e.do, ctx);
      case "modes":
        return e.modes.map((m) => this.modeWorth(m, ctx)).sort((a, b) => b - a).slice(0, e.max).reduce((a, b) => a + Math.max(0, b), 0);
      case "byHand":
      case "reveal":
      case "peek":
      case "chooseThing":
      case "chooseWho":
      case "levelUp":
        return e.k === "levelUp" ? 2.5 : 0;
      case "setLife":
        return this.share(e.who, ctx, (this.n(e.n, ctx) - g.player(this.seat).life) * 0.25, (30 - this.n(e.n, ctx)) * 0.15);
      case "doubleCounters":
      case "moveCounters":
      case "gainAbility":
      case "become":
        return 0.8;
      case "setPT":
        return e.what.r === "self" ? (g.s.active === this.seat && g.s.step === "main" && !g.sick(ctx.source) && !g.is(ctx.source, "creature") ? this.n(e.p, ctx) * 0.5 : 0) : 0.5;
      case "transform":
        return 1.5;
      case "mark":
        return this.share(e.who, ctx, e.kind === "rad" ? -0.8 : e.kind === "experience" ? 1.6 : 0.8, e.kind === "rad" ? 0.7 : -0.6) * this.n(e.n, ctx);
      case "chance":
        return (this.value(e.win, ctx) + this.value(e.lose, ctx)) / 2;
      case "roll":
        return e.rows.reduce((sum, row) => sum + (this.value(row.do, ctx) * (Math.min(row.hi, e.sides) - row.lo + 1)) / e.sides, 0);
      case "until":
        return this.share(e.who, ctx, e.to === "hand" ? 2.4 : 4, -2);
      case "strip":
        return this.share(e.who, ctx, -1.2, 1.6) * this.n(e.n, ctx);
      case "ring":
      case "manifest":
        return e.k === "ring" ? 1.6 : 2 * this.n(e.n, ctx);
      case "venture":
      case "initiative":
        return 2.2;
      case "exploit":
        return 0.5;
      case "castFree":
        return 3 * Math.min(3, this.n(e.n, ctx));
      case "aside":
        return this.value(e.do, ctx);
      case "shuffle":
      case "exileAfter":
        return 0;
      default:
        return 0.6;
    }
  }
  private modeWorth(m: Mode, ctx: Ctx): number {
    if (!this.g.targetable(m.targets, ctx)) return -10;
    let v = this.value(m.effects, ctx);
    for (const [i, spec] of m.targets.entries()) v += this.best(spec, m.effects, i, ctx).score;
    return v;
  }
  private cheapest(seat: Seat, f: Filter, ctx: Ctx): number {
    const mine = this.g.field(seat).filter((id) => this.g.matches(id, { ...f, who: undefined }, ctx)).map((id) => this.worth(id));
    return mine.length > 0 ? Math.min(...mine) : 0;
  }
  private kills(id: number, n: number): boolean {
    const o = this.g.obj(id);
    const look = this.g.look(id);
    if (look.types.includes("planeswalker")) return (o.counters.loyalty ?? 0) <= n;
    return look.types.includes("creature") && !look.kws.has("indestructible") && look.toughness - o.damage <= n;
  }

  // --- Targets ----------------------------------------------------------------------------------

  /** How good it is to point some effects at one target. */
  private aimed(t: TargetRef, effects: Effect[], index: number, ctx: Ctx): number {
    const g = this.g;
    const at = (r: Ref) => r.r === "target" && r.i === index;
    const whoAt = (w: Who) => typeof w === "object" && "target" in w && w.target === index;
    const theirs: Ctx = { ...ctx, targets: [] };
    theirs.targets[index] = [t];
    let v = 0;
    const id = "obj" in t ? t.obj : undefined;
    const seat = "player" in t ? t.player : undefined;
    const mine = id !== undefined ? g.look(id).controller === this.seat : seat !== undefined ? seat === this.seat : undefined;
    const good = mine ? 1 : -1;
    const w = id !== undefined ? (g.obj(id).zone === "battlefield" ? this.worth(id) : this.cardWorth(id)) : 0;
    const item = "stack" in t ? g.s.stack.find((i) => i.id === t.stack) : undefined;
    const menace = seat !== undefined && !mine ? 0.5 + this.threat(seat) / Math.max(1, Math.max(...this.rivals().map((p) => this.threat(p)))) * 0.5 : 1;
    for (const e of effects) {
      switch (e.k) {
        case "damage": {
          if ("p" in e.to) {
            if (whoAt(e.to.p)) v -= good * this.n(e.n, theirs) * 0.4 * menace;
          } else if (at(e.to)) {
            const n = this.n(e.n, theirs);
            if (seat !== undefined) v += (g.player(seat).life <= n ? 60 : n * 0.4 * menace) * -good;
            else if (id !== undefined) v += this.kills(id, n) ? -good * w * 1.1 : -good * 0.2;
          }
          break;
        }
        case "destroy":
          if (at(e.what) && id !== undefined) v += g.has(id, "indestructible") ? -0.5 : -good * w;
          break;
        case "exile":
          if (at(e.what)) {
            const back = effects.some((x) => x.k === "return" || (x.k === "delayed" && x.do.some((y) => y.k === "return")));
            if (item) v += item.controller === this.seat ? -5 : this.spellWorth(item);
            else if (id !== undefined) v += back ? (mine ? 1 + this.abilityWorth(g.look(id)) * 0.7 : -1) : g.obj(id).zone === "graveyard" ? (mine ? -0.3 : 0.4 + w * 0.1) : -good * w * 1.1;
          }
          break;
        case "bounce":
          if (at(e.what) && id !== undefined) v += g.obj(id).zone === "graveyard" ? good * 0.5 : -good * w * (g.obj(id).token ? 1 : e.to === "hand" ? 0.6 : 0.9);
          break;
        case "counterSpell":
          if (at(e.what)) v += item ? (item.controller === this.seat ? -20 : this.spellWorth(item)) : 0;
          break;
        case "control":
          if (at(e.what)) v += mine ? -1 : w * (e.until === "end" ? 0.7 : 2);
          break;
        case "pump":
        case "setPT":
          if (at(e.what) && id !== undefined) {
            const p = "kws" in e && e.k === "pump" ? this.n(e.p, theirs) : 1;
            const tough = e.k === "pump" ? this.n(e.t, theirs) : 1;
            if (e.k === "pump" && tough < 0) v += g.look(id).toughness + tough <= 0 ? -good * w : -good * 0.3;
            else {
              const attacking = g.s.attacks.some((a) => a.id === id || a.blockers.includes(id));
              v += good * (0.2 + (attacking ? p * 0.5 + 0.6 : 0.1) + g.look(id).power * 0.05);
            }
          }
          break;
        case "counters":
          if (at(e.on) && id !== undefined) {
            const n = this.n(e.n, theirs);
            v += e.kind === "-1/-1" ? (g.look(id).toughness <= n ? -good * w : -good * n * 0.6) : e.kind === "stun" ? -good * w * 0.4 : good * (n * 0.9 + g.look(id).power * 0.05);
          }
          break;
        case "tap":
          if (at(e.what) && id !== undefined) v += e.untap ? (mine && g.obj(id).tapped ? 1 + g.look(id).power * 0.2 : -0.5) : mine ? -1 : !g.obj(id).tapped && g.is(id, "creature") ? 0.5 + w * 0.15 : 0;
          break;
        case "cant":
          if (at(e.what) && id !== undefined) v += e.do === "beBlocked" ? good * g.look(id).power * 0.5 : -good * 0.6;
          break;
        case "goad":
          if (at(e.what) && id !== undefined) v += mine ? -2 : 0.5 + g.look(id).power * 0.3;
          break;
        case "fight":
          if (id !== undefined) {
            if (at(e.a)) v += good * (g.look(id).power * 0.4 + g.look(id).toughness * 0.2);
            if (at(e.b)) v -= good * w * 0.7;
          }
          break;
        case "return":
        case "mayPlay":
          if (at(e.what)) v += e.k === "return" && e.to === "battlefield" ? 1 + w * 1.1 : w * 0.6;
          break;
        case "copyToken":
          if (at(e.of)) v += w;
          break;
        case "copySpell":
          if (at(e.what)) v += item && item.controller === this.seat ? this.spellWorth(item) : item ? this.spellWorth(item) * 0.6 : 0;
          break;
        case "retarget":
          if (at(e.what)) v += item && item.controller !== this.seat && item.targets.flat().some((x) => ("player" in x ? x.player === this.seat : "obj" in x && g.known(x.obj).controller === this.seat)) ? 4 : -1;
          break;
        case "attach":
          if (at(e.to) && id !== undefined) v += good * (1 + g.look(id).power * 0.4 + (g.sick(id) ? 0 : 0.6));
          break;
        case "double":
        case "doubleCounters":
        case "gainAbility":
        case "explore":
        case "connive":
          v += good * (1 + w * 0.1);
          break;
        case "phase":
          if (at(e.what)) v += mine && this.targetedNow(id) ? 5 : -0.5;
          break;
        case "strip":
          if (whoAt(e.who)) v -= good * 1.6 * menace;
          break;
        case "mark":
          if (whoAt(e.who)) v += good * (e.kind === "rad" ? -1 : 1) * this.n(e.n, theirs);
          break;
        case "until":
          if (whoAt(e.who)) v += good * 3;
          break;
        case "become":
        case "setPT":
          // Turning something big into something small is removal.
          if (at(e.what) && id !== undefined) v += e.k === "setPT" && g.is(id, "creature") ? good * (this.n(e.p, theirs) - g.look(id).power) * 0.8 : good * 0.8;
          break;
        case "sacrificeIt":
          if (at(e.what)) v -= good * w;
          break;
        case "discard":
          if (whoAt(e.who)) v -= good * 1.1 * (e.n === "hand" ? g.player(seat ?? 0).hand.length : Math.min(g.player(seat ?? 0).hand.length, this.n(e.n, theirs))) * menace;
          break;
        case "draw":
          if (whoAt(e.who)) v += good * 2 * this.n(e.n, theirs);
          break;
        case "life":
          if (whoAt(e.who)) v += (e.lose ? -good * (seat !== undefined && g.player(seat).life <= this.n(e.n, theirs) ? 60 : 0.4 * this.n(e.n, theirs)) : good * 0.25 * this.n(e.n, theirs)) * menace;
          break;
        case "mill":
        case "exileGrave":
        case "poison":
        case "sacrifice":
        case "peek":
          if (whoAt(e.who)) v -= good * (e.k === "sacrifice" ? 2.5 : e.k === "poison" ? 1.5 : 0.4) * menace;
          break;
        case "token":
          if (whoAt(e.who)) v += good * 2;
          break;
        case "loseGame":
          if (whoAt(e.who)) v -= good * 200;
          break;
        case "extraTurn":
          if (whoAt(e.who)) v += good * 9;
          break;
        case "if":
          v += this.aimed(t, e.then, index, ctx);
          break;
        case "may":
          v += this.aimed(t, [...e.do, ...(e.then ?? [])], index, ctx);
          break;
        case "delayed":
        case "times":
        case "each":
          v += this.aimed(t, e.do, index, ctx) * 0.8;
          break;
      }
    }
    return v;
  }
  private targetedNow(id: number | undefined): boolean {
    return id !== undefined && this.g.s.stack.some((i) => i.controller !== this.seat && i.targets.flat().some((t) => "obj" in t && t.obj === id));
  }

  /** The best choice of targets for one spec, and how good it is. */
  private best(spec: TargetSpec, effects: Effect[], index: number, ctx: Ctx, legal = this.g.legalTargets(spec, ctx)): { refs: TargetRef[]; score: number } {
    const enchant = effects.length === 0;
    const scored = legal.map((t) => ({ t, v: enchant ? this.auraOn(t, ctx.source) : this.aimed(t, effects, index, ctx) })).sort((a, b) => b.v - a.v);
    const max = Math.max(0, this.g.amount(spec.max, ctx));
    const divided = effects.some((e) => e.k === "damage" && e.divided);
    const refs: TargetRef[] = [];
    let score = 0;
    for (const { t, v } of scored) {
      if (refs.length >= Math.min(max, divided ? 2 : max)) break;
      if (refs.length >= spec.min && v <= 0.05) break;
      refs.push(t);
      score += v;
    }
    return { refs, score };
  }
  private auraOn(t: TargetRef, source: number): number {
    if (!("obj" in t)) return 0;
    const g = this.g;
    const mine = g.look(t.obj).controller === this.seat;
    const def = g.def(source);
    // An Aura that shuts something down goes on theirs; anything else on mine.
    const bad = def.abilities.some((a) => a.t === "static" && ((a.s === "cant" && a.what !== "beBlocked") || (a.s === "setPT" && a.loses) || (a.s === "pt" && typeof a.t2 === "number" && a.t2 < 0)));
    if (def.enchant?.f?.types?.includes("land")) return mine ? (g.obj(t.obj).tapped ? 1.5 : 1.8) : -2;
    return (mine === bad ? -1 : 1) * this.worth(t.obj) * 0.8;
  }

  /** What a spell or ability on the stack is about to do for its controller. */
  private spellWorth(item: StackItem): number {
    const def = definition(item.def);
    if (item.kind !== "spell") return 1.2;
    let v = 1 + def.cmc * 0.9 + (item.x > 3 ? item.x * 0.5 : 0);
    if (this.g.obj(item.source).commander) v += 1.5;
    for (const e of item.effects) {
      if (e.k === "win" || e.k === "extraTurn") v += 10;
      if ((e.k === "destroy" || e.k === "exile" || e.k === "bounce") && e.what.r === "all") v += Math.max(0, this.boardOf(this.seat) * 0.6);
    }
    for (const t of item.targets.flat()) {
      if ("obj" in t && this.g.obj(t.obj).zone === "battlefield" && this.g.obj(t.obj).controller === this.seat) v += this.worth(t.obj) * 0.8;
      else if ("player" in t && t.player === this.seat) v += 1;
    }
    return v;
  }

  // --- Deciding ---------------------------------------------------------------------------------

  decide(ask: Ask): Answer {
    if (this.turn !== this.g.s.turn) {
      this.turn = this.g.s.turn;
      this.tried.clear();
    }
    switch (ask.ask) {
      case "mulligan":
        return { keep: this.keepHand(ask.taken, ask.rule) };
      case "priority":
        return { action: this.act() };
      case "targets":
        return { targets: this.best(ask.spec, ask.effects, ask.index, { ...this.ctx(ask.source, ask.x) }, ask.legal).refs };
      case "cards":
        return { ids: this.pickCards(ask.ids, ask.min, ask.max, ask.purpose) };
      case "option":
        return { option: this.option(ask) };
      case "number":
        return { number: ask.best !== undefined ? Math.max(ask.min, Math.min(ask.max, ask.best)) : ask.max };
      case "attack":
        return { attacks: this.attack(ask.able) };
      case "block":
        return { blocks: this.block(ask.attackers, ask.able) };
      case "order":
        return { order: ask.items.map((_, i) => i) };
      case "arrange":
        return this.arrange(ask.ids, ask.keepAll);
    }
  }

  private keepHand(taken: number, rule: Mulligan): boolean {
    const hand = this.g.player(this.seat).hand.map((id) => this.g.def(id));
    const lands = hand.filter((d) => d.types.includes("land") || d.back).length;
    // Another hand costs nothing at a friendly table, so there's no settling for a poor one, short of looking all day.
    const free = rule === "friendly";
    if (taken >= (free ? 8 : 3)) return true;
    const cheap = hand.filter((d) => !d.types.includes("land") && d.cmc <= 3).length;
    if (lands < 2 || lands > 5) return false;
    return lands > 2 || cheap > 1 || (taken > 0 && !free);
  }

  private lands(): number {
    return this.g.field(this.seat).filter((id) => this.g.is(id, "land")).length;
  }

  private pickCards(ids: number[], min: number, max: number, purpose: Purpose): number[] {
    const g = this.g;
    const onTable = (id: number) => g.obj(id).zone === "battlefield";
    const mine = (id: number) => (onTable(id) ? g.obj(id).controller : g.obj(id).owner) === this.seat;
    const w = (id: number) => (onTable(id) ? this.worth(id) : this.cardWorth(id));
    const best = (list: number[], score: (id: number) => number) => list.map((id) => ({ id, v: score(id) })).sort((a, b) => b.v - a.v);
    const take = (scored: { id: number; v: number }[], floor = 0) => scored.filter((c, i) => i < min || (i < max && c.v > floor)).map((c) => c.id);
    switch (purpose) {
      case "sacrifice":
        return take(best(ids, (id) => -w(id)), max >= 50 ? -0.4 : 999);
      case "discard":
      case "bottom": {
        const lands = this.lands();
        const landsHeld = ids.filter((id) => g.def(id).types.includes("land")).length;
        return take(best(ids, (id) => {
          const def = g.def(id);
          if (def.types.includes("land")) return lands + landsHeld > 6 ? 5 : -6;
          return def.cmc > lands + 3 ? 1 + def.cmc * 0.2 : -this.cardWorth(id);
        }), 999);
      }
      case "search":
      case "return": {
        const missing = this.missingColors();
        const lands = this.lands();
        return take(best(ids, (id) => {
          const def = g.def(id);
          if (def.types.includes("land")) return (lands < 5 ? 4 : 1) + (this.makes(def).some((c) => missing.includes(c)) ? 3 : 0) + this.makes(def).length * 0.3;
          const reach = def.cmc <= lands + 1 ? 1.5 : 0;
          return this.cardWorth(id) + reach + this.value(def.effects, this.ctx(id)) * 0.3;
        }));
      }
      case "harm":
      case "tap":
        return take(best(ids, (id) => (mine(id) ? -w(id) : w(id))));
      case "help":
      case "untap":
        return take(best(ids, (id) => (mine(id) ? w(id) : -w(id))));
      case "copy":
        return take(best(ids, (id) => w(id)));
      case "keep":
        return take(best(ids, (id) => w(id)), 999);
      default:
        return ids.slice(0, min);
    }
  }

  private makes(def: CardDef): Color[] {
    return [...new Set(def.abilities.flatMap((a) => (a.t === "activated" && a.mana ? a.effects.flatMap((e) => (e.k === "mana" ? (e.from === "identity" ? this.g.player(this.seat).colors : e.units.flat()) : [])) : [])))].filter((m): m is Color => m !== "C");
  }
  private missingColors(): Color[] {
    const have = new Set(this.g.manaSources(this.seat).flatMap((s) => s.units.flat()));
    for (const id of this.g.field(this.seat)) for (const c of this.makes(this.g.def(id))) have.add(c);
    return this.g.player(this.seat).colors.filter((c) => !have.has(c));
  }

  private option(ask: Extract<Ask, { ask: "option" }>): number {
    const g = this.g;
    const source = ask.source ?? 1;
    const ctx = this.ctx(source);
    switch (ask.purpose) {
      case "mode": {
        if (!ask.modes) {
          // Riot, and the like: haste when it could attack now, otherwise a counter.
          if (ask.options[0] === "Haste") return g.s.active === this.seat && g.s.step === "main" ? 0 : 1;
          return 0;
        }
        const scored = ask.modes.map((m, i) => ({ i, v: this.modeWorth(m, ctx) })).sort((a, b) => b.v - a.v);
        const done = ask.options.length > ask.modes.length;
        return done && (scored[0]?.v ?? 0) <= 0.1 ? ask.modes.length : (scored[0]?.i ?? 0);
      }
      case "color": {
        const missing = this.missingColors();
        const colors = missing.length > 0 ? missing : g.player(this.seat).colors;
        const names: Record<Color, string> = { W: "White", U: "Blue", B: "Black", R: "Red", G: "Green" };
        const i = ask.options.findIndex((o) => colors.some((c) => names[c] === o));
        return Math.max(0, i);
      }
      case "cost": {
        const life = ask.text.match(/pay (\d+) life/i);
        if (life && /enter untapped/.test(ask.text)) return g.player(this.seat).life > 14 && g.s.active === this.seat ? 0 : 1;
        // Being countered is worth paying to avoid.
        if (ask.effects?.some((e) => e.k === "counterSpell")) return 0;
        if (/cumulative upkeep/.test(ask.text)) return g.available(this.seat) > 2 ? 0 : 1;
        const good = ask.effects ? this.value(ask.effects, ctx) : 1;
        // Someone else's tax ("unless that player pays"): pay it with mana that's spare.
        if (g.obj(source).controller !== this.seat && ask.effects) return g.available(this.seat) >= 2 && this.chance() < 0.7 ? 0 : 1;
        return good > 0.7 ? 0 : 1;
      }
      case "type":
      case "player":
        return 0;
      case "yesno": {
        if (ask.options[0] === "Command zone") return 0;
        if (/targets?$/.test(ask.options[1] ?? "")) return 1;
        if (/^Put it into the graveyard/.test(ask.options[1] ?? "")) return g.def(source).types.includes("land") || this.cardWorth(source) > 4 ? 0 : 1;
        if (/^(Cast|Play) /.test(ask.options[0])) return 0;
        if (!ask.effects || ask.effects.length === 0) return 0;
        let v = this.value(ask.effects, ctx);
        // An effect that points at something chosen already is usually meant well.
        if (v === 0) v = 0.5;
        return v > 0 ? 0 : 1;
      }
    }
  }

  private arrange(ids: number[], keepAll?: true): Answer {
    const lands = this.lands();
    const hand = this.g.player(this.seat).hand.filter((id) => this.g.def(id).types.includes("land")).length;
    const wants = (id: number) => {
      const def = this.g.def(id);
      if (def.types.includes("land")) return lands + hand < 6 ? 5 - hand : -1;
      return def.cmc <= lands + 2 ? this.cardWorth(id) * 0.6 : -0.5;
    };
    const top = [...ids].sort((a, b) => wants(b) - wants(a));
    return keepAll ? { away: [], top } : { away: top.filter((id) => wants(id) < 0), top: top.filter((id) => wants(id) >= 0) };
  }

  // --- With priority ------------------------------------------------------------------------------

  private act(): Action {
    const g = this.g;
    const s = g.s;
    const pass: Action = { do: "pass" };
    const top = s.stack[s.stack.length - 1];
    if (top) {
      if (top.controller === this.seat) return pass;
      return this.respond(top) ?? pass;
    }
    const mine = s.active === this.seat;
    if (mine && (s.step === "main" || s.step === "main2")) return this.build() ?? pass;
    // Instants are best when everyone else is committed: in combat, or right before my turn.
    const fighting = s.attacks.length > 0 && (s.step === "attackers" || s.step === "blockers");
    const beforeMe = s.step === "end" && g.nextAlive(s.active) === this.seat;
    if (fighting || beforeMe) return this.instant(fighting) ?? pass;
    return pass;
  }

  private once(key: string, times = 1): boolean {
    const n = this.tried.get(key) ?? 0;
    if (n >= times) return false;
    this.tried.set(key, n + 1);
    return true;
  }

  private actions(): Action[] {
    return this.g.actions(this.seat);
  }

  /** What casting a card now would be worth. */
  private castWorth(id: number, alt?: string): number {
    const g = this.g;
    // Face down it's a 2/2, and only worth that when nothing better can be cast.
    if (alt === "faceDown") return 1.8;
    if (alt === "dash" || alt === "blitz" || alt === "warp") return this.castWorth(id) - 2;
    const def = (alt === "back" ? g.halfOf(id) : undefined) ?? g.def(id);
    const ctx = this.ctx(id);
    ctx.x = def.cost?.x ? Math.max(0, g.available(this.seat) - def.cmc) : 0;
    if (def.cost?.x && ctx.x < 2) return -5;
    const costs = def.extraCosts.reduce((sum, c) => sum + this.costWorth(c, ctx, id), 0);
    if (!isPermanentCard(def.types)) {
      const known = def.effects.filter((e) => e.k !== "byHand");
      if (known.length === 0) return -5;
      const effects = def.effects;
      let v = this.value(effects, ctx);
      if (alt === "overload") v += 6;
      else {
        for (const [i, spec] of def.targets.entries()) {
          const pick = this.best(spec, effects, i, ctx);
          // It has to be aimed at something, and there's nothing worth it.
          if (spec.min > 0 && pick.score <= 0) return -5;
          v += pick.score;
        }
      }
      return v - costs - (def.effects.length !== known.length ? 0.5 : 0);
    }
    let v = this.cardWorth(id) + (g.obj(id).commander ? 2.5 : 0);
    if (def.types.includes("creature")) v += (def.power ?? 0) * 0.5 + (def.toughness ?? 0) * 0.25;
    // Mana early is worth more than anything else.
    if (def.abilities.some((a) => a.t === "activated" && a.mana)) v += Math.max(0, 7 - this.lands()) * 1.3;
    for (const a of def.abilities) {
      if (a.t !== "trigger" || a.on !== "enters" || !a.self) continue;
      v += this.value(a.effects, ctx) * 0.6;
      for (const [i, spec] of a.targets.entries()) {
        const pick = this.best(spec, a.effects, i, ctx);
        // Something of mine would have to take it.
        if (spec.min > 0 && pick.refs.length > 0 && pick.score < -1) v -= 4;
        else v += pick.score * 0.6;
      }
    }
    if (def.enchant) {
      const pick = this.best(def.enchant, [], 0, ctx);
      if (pick.score <= 0) return -5;
      v = pick.score + 1;
    }
    return v - costs;
  }
  private costWorth(c: Cost, ctx: Ctx, id: number): number {
    const g = this.g;
    if (c.p === "sac") return this.cheapest(this.seat, c.f, ctx) * g.amount(c.n, ctx);
    if (c.p === "discard") return c.n === "hand" ? g.player(this.seat).hand.length * 1.5 : 1.2 * g.amount(c.n, ctx);
    if (c.p === "life") return g.amount(c.n, ctx) * (g.player(this.seat).life > 20 ? 0.25 : 0.8);
    if (c.p === "sacSelf") return this.worth(id) * 0.9;
    if (c.p === "exileHand") return 1.8 * g.amount(c.n, ctx);
    if (c.p === "tap") return g.is(id, "creature") && g.s.active === this.seat && g.s.step === "main" ? g.look(id).power * 0.3 : 0.05;
    if (c.p === "tapOthers") return 0.4 * (c.power ?? g.amount(c.n, ctx));
    if (c.p === "returnOther") return 1;
    if (c.p === "removeCounters") return 0.5;
    return 0;
  }

  /** My main phase: a land, then the best thing I can afford, then abilities. */
  private build(): Action | null {
    const g = this.g;
    const actions = this.actions();
    const land = this.bestLand(actions.filter((a) => a.do === "land"));
    if (land) return land;
    let best: { act: Action; v: number } | null = null;
    const consider = (act: Action, v: number) => {
      if (v > 0.6 && (!best || v > best.v)) best = { act, v };
    };
    for (const act of actions) {
      if (act.do === "cast") {
        const def = (act.alt === "back" ? g.halfOf(act.id) : undefined) ?? g.def(act.id);
        if ((this.tried.get(`c${act.id}`) ?? 0) >= 2) continue;
        // Counterspells and tricks are kept for later.
        if (def.types.includes("instant") && !this.proactive(def)) continue;
        if (act.alt === "evoke") continue;
        const v = this.castWorth(act.id, act.alt);
        // Rituals only when there's something to spend the mana on.
        if (def.effects.length > 0 && def.effects.every((e) => e.k === "mana") && !this.wantsMana(act.id)) continue;
        consider(act, v + def.cmc * 0.35);
      } else if (act.do === "activate") {
        const v = this.abilityNow(act.id, act.ability, true);
        consider(act, v);
      }
    }
    if (!best) return null;
    const act = (best as { act: Action }).act;
    if (act.do === "cast") this.once(`c${act.id}`, 99);
    if (act.do === "activate") this.once(`a${act.id}:${act.ability}`, 99);
    return act;
  }
  private proactive(def: CardDef): boolean {
    return def.effects.some((e) => ["search", "token", "draw", "return", "returnChoose", "dig", "extraTurn", "copyToken", "extraCombat"].includes(e.k)) && this.g.s.step === "main2";
  }
  private wantsMana(except: number): boolean {
    const g = this.g;
    const have = g.available(this.seat);
    return g.player(this.seat).hand.some((id) => id !== except && g.def(id).cost && g.def(id).cmc > have && g.def(id).cmc <= have + 3);
  }

  private bestLand(options: Action[]): Action | null {
    if (options.length === 0) return null;
    const g = this.g;
    const missing = this.missingColors();
    const hand = g.player(this.seat).hand.map((id) => g.def(id)).filter((d) => d.cost);
    const next = g.available(this.seat) + 1;
    const playsNow = hand.some((d) => d.cmc === next);
    let best: { act: Action; v: number } | null = null;
    for (const act of options) {
      if (act.do !== "land") continue;
      const def = g.face(act.id, act.back);
      const makes = this.makes(def);
      // One that sends a land back to hand needs another to send (and is a fine deal once there is one).
      const sendsBack = /return an? (?:untapped )?(?:[\w-]+ )?land you control to its owner['’]s hand/i.test(def.text);
      if (sendsBack && this.lands() === 0) continue;
      let v = (sendsBack ? 2 : 1) + makes.length * 0.3 + makes.filter((c) => missing.includes(c)).length * 2;
      if (def.enters.tapped && !def.enters.payLife) v += playsNow ? -1.5 : 0.5;
      if (def.abilities.some((a) => a.t === "static")) v += 0.4;
      // Spells with a land on the back stay spells while there are real lands.
      if (act.back) v -= this.lands() < 4 ? 0.5 : 4;
      if (!best || v > best.v) best = { act, v };
    }
    return best && best.v > -1 ? best.act : null;
  }

  /** What using an ability now is worth, after its costs. */
  private abilityNow(id: number, index: number, main: boolean): number {
    const g = this.g;
    const a = g.look(id).abilities[index] as Activated;
    if ((this.tried.get(`a${id}:${index}`) ?? 0) >= (a.loyalty ? 1 : 2)) return -5;
    const ctx = this.ctx(id);
    if (a.effects.every((e) => e.k === "byHand")) return -5;
    const loyalty = a.costs.find((c) => c.p === "loyalty");
    const manaCost = a.costs.find((c) => c.p === "mana");
    const spend = manaCost?.p === "mana" ? manaCost.cost.generic + manaCost.cost.pips.length : 0;
    if (manaCost?.p === "mana" && manaCost.cost.x > 0) ctx.x = Math.max(0, g.available(this.seat) - spend);
    if (manaCost?.p === "mana" && manaCost.cost.x > 0 && ctx.x < 1) return -5;
    if (a.equip) return this.equipNow(id, a);
    let v = this.value(a.effects, ctx);
    for (const [i, spec] of a.targets.entries()) {
      const pick = this.best(spec, a.effects, i, ctx);
      if (spec.min > 0 && pick.score <= 0) return -5;
      v += pick.score;
    }
    const cost = a.costs.reduce((sum, c) => sum + this.costWorth(c, ctx, id), 0);
    if (loyalty?.p === "loyalty") return v + (loyalty.sign > 0 ? 1.5 : -g.amount(loyalty.n, ctx) * 0.35) + 1;
    // Cycling is for cards that won't be cast soon.
    if (a.from === "hand") return g.def(id).types.includes("land") ? (this.lands() >= 6 ? 1 : -2) : g.def(id).cmc > this.lands() + 2 ? 1 : -1;
    // Things that only matter in combat wait for it, and mana goes to spells first.
    return v - cost - spend * (main ? 0.45 : 0.2);
  }
  private equipNow(id: number, a: Activated): number {
    const g = this.g;
    const on = g.obj(id).attached;
    const pick = this.best(a.targets[0], a.effects, 0, this.ctx(id));
    const to = pick.refs[0];
    if (!to || !("obj" in to) || to.obj === on || (this.tried.get(`a${id}:e`) ?? 0) > 0) return -5;
    if (on !== undefined && g.look(on).power >= g.look(to.obj).power - 1 && !g.sick(on)) return -5;
    this.once(`a${id}:e`);
    return 1.5 + pick.score * 0.4;
  }

  /** Someone else's spell or ability is about to resolve. */
  private respond(top: StackItem): Action | null {
    const g = this.g;
    if (top.kind === "triggered" && !top.targets.flat().some((t) => "obj" in t && g.obj(t.obj).controller === this.seat)) return null;
    let best: { act: Action; v: number } | null = null;
    for (const act of this.actions()) {
      if (act.do !== "cast" || !this.once(`r${act.id}:${top.id}`)) continue;
      const def = g.def(act.id);
      if (!def.types.includes("instant")) continue;
      const counter = def.effects.some((e) => e.k === "counterSpell" || e.k === "retarget" || (e.k === "modes" && e.modes.some((m) => m.effects.some((x) => x.k === "counterSpell"))));
      const saves = def.effects.some((e) => (e.k === "pump" && (e.kws.includes("indestructible") || e.kws.includes("hexproof"))) || e.k === "phase");
      if (counter) {
        const worth = this.spellWorth(top);
        const needs = def.cmc <= 2 ? 5 : 6;
        const v = worth - needs + (this.threat(top.controller) > this.threat(this.seat) ? 1 : 0);
        if (v > 0 && (!best || v > best.v) && this.castWorth(act.id, act.alt) > 0) best = { act, v };
      } else if (saves && top.targets.flat().some((t) => "obj" in t && g.obj(t.obj).controller === this.seat && this.worth(t.obj) > 4)) {
        if (!best || best.v < 1) best = { act, v: 1 };
      }
    }
    return best?.act ?? null;
  }

  /** Removal and tricks at instant speed. */
  private instant(fighting: boolean): Action | null {
    const g = this.g;
    const key = `i${g.s.step}`;
    if ((this.tried.get(key) ?? 0) >= 4) return null;
    let best: { act: Action; v: number } | null = null;
    const attacked = g.s.attacks.some((a) => a.to === this.seat);
    for (const act of this.actions()) {
      let v = -1;
      if (act.do === "cast") {
        const def = (act.alt === "back" ? g.halfOf(act.id) : undefined) ?? g.def(act.id);
        if ((this.tried.get(`c${act.id}`) ?? 0) >= 2 || act.alt === "faceDown") continue;
        if (def.effects.some((e) => e.k === "counterSpell")) continue;
        v = this.castWorth(act.id, act.alt);
        const fog = def.effects.some((e) => e.k === "fog");
        if (fog) v = attacked && this.incoming() >= g.player(this.seat).life * 0.7 ? 8 : -1;
        else if (fighting) v = attacked || g.s.active === this.seat ? v - 2.2 : -1;
        else v -= isPermanentCard(def.types) ? 0 : 1.2;
      } else if (act.do === "activate" && !fighting) v = this.abilityNow(act.id, act.ability, false) - 0.4;
      if (v > 0.6 && (!best || v > best.v)) best = { act, v };
    }
    if (!best) return null;
    this.once(key, 99);
    const act = best.act;
    if (act.do === "cast") this.once(`c${act.id}`, 99);
    if (act.do === "activate") this.once(`a${act.id}:${act.ability}`, 99);
    return act;
  }

  // --- Combat ---------------------------------------------------------------------------------------

  private fighters(): number[] {
    return this.g.field(this.seat).filter((id) => this.g.canAttack(id));
  }
  /** Damage coming at me from attackers no one has blocked. */
  private incoming(): number {
    return this.g.s.attacks.filter((a) => a.to === this.seat && !a.blocked).reduce((sum, a) => sum + this.g.look(a.id).power * (this.g.has(a.id, "double strike") ? 2 : 1), 0);
  }
  private inDanger(): boolean {
    const g = this.g;
    return this.incoming() >= g.player(this.seat).life || g.s.stack.some((i) => i.controller !== this.seat && i.effects.some((e) => (e.k === "destroy" || e.k === "exile" || e.k === "damage") && !("p" in ("to" in e ? e.to : e.what)) && ("to" in e ? (e.to as Ref) : e.what).r === "all") && this.boardOf(this.seat) > 8);
  }

  private beats(a: number, b: number): boolean {
    const g = this.g;
    const la = g.look(a);
    const lb = g.look(b);
    if (lb.kws.has("indestructible") || g.shieldedFrom(b, a)) return false;
    const first = (la.kws.has("first strike") || la.kws.has("double strike")) && !(lb.kws.has("first strike") || lb.kws.has("double strike"));
    void first;
    return la.power > 0 && (la.kws.has("deathtouch") || la.power * (la.kws.has("double strike") ? 2 : 1) >= lb.toughness - g.obj(b).damage);
  }

  private attack(able: number[]): { id: number; to: Seat; walker?: number }[] {
    const g = this.g;
    const out: { id: number; to: Seat; walker?: number }[] = [];
    const rivals = this.rivals();
    const strong = able.filter((id) => g.force(id) > 0);
    const hit = (id: number) => g.force(id) * (g.has(id, "double strike") ? 2 : 1);
    const blockersOf = new Map(rivals.map((p) => [p, g.field(p).filter((id) => g.is(id, "creature") && !g.obj(id).tapped)]));

    // Can anyone be finished off?
    for (const p of [...rivals].sort((a, b) => g.player(a).life - g.player(b).life)) {
      if (g.attackTax(p) > 0) continue;
      const blockers = blockersOf.get(p)!;
      const free = strong.filter((id) => !blockers.some((b) => g.canBlock(b, id)));
      const rest = strong.filter((id) => !free.includes(id)).sort((a, b) => hit(b) - hit(a));
      const through = free.reduce((sum, id) => sum + hit(id), 0) + rest.slice(blockers.length).reduce((sum, id) => sum + hit(id), 0);
      const poison = [...free, ...rest.slice(blockers.length)].filter((id) => g.has(id, "infect")).reduce((sum, id) => sum + hit(id), 0);
      if (strong.some((id) => g.barred(id, p))) continue;
      if (through >= g.player(p).life || poison + g.player(p).poison >= 10) return strong.map((id) => ({ id, to: p }));
    }

    // Keep enough home to live through what's facing me.
    const facing = rivals.map((p) => g.field(p).filter((id) => g.is(id, "creature")).reduce((sum, id) => sum + g.look(id).power, 0));
    const danger = facing.length > 0 ? Math.max(...facing) : 0;
    const life = g.player(this.seat).life;
    let guards = danger >= life ? strong.length : danger >= life * 0.6 ? Math.ceil(strong.length / 2) : danger >= life * 0.35 ? 1 : 0;
    const order = [...strong].sort((a, b) => hit(b) - hit(a));
    for (const id of order) {
      const look = g.look(id);
      const steady = look.kws.has("vigilance");
      let best: { to: Seat; walker?: number; v: number } | null = null;
      for (const p of rivals) {
        const tax = g.attackTax(p);
        if (g.barred(id, p)) continue;
        if (tax > 0 && g.available(this.seat) < tax * (out.filter((a) => a.to === p).length + 1)) continue;
        const can = blockersOf.get(p)!.filter((b) => g.canBlock(b, id));
        const evades = can.length === 0 || (look.kws.has("menace") && can.length < 2);
        const killers = can.filter((b) => this.beats(b, id));
        // What a block would cost me, and what it would cost them.
        const lose = evades || killers.length === 0 ? 0 : this.worth(id) * (killers.some((b) => !this.beats(id, b) || this.worth(b) < this.worth(id)) ? 0.9 : 0.35);
        const trade = evades ? 0 : can.some((b) => this.beats(id, b)) ? 0.6 : 0;
        const crowd = Math.max(0, out.filter((a) => a.to === p).length - can.length) * 0.2;
        const share = this.threat(p) / Math.max(1, this.threat(rivals[0]));
        const low = g.player(p).life < 15 ? 1.3 : 1;
        const triggers = look.abilities.some((a) => a.t === "trigger" && (a.on === "attacks" || a.on === "combatDamage")) ? 1.4 : 0;
        const commander = g.obj(id).commander && (g.player(p).commanderDamage[id] ?? 0) > 0 ? 0.6 : 0;
        const v = hit(id) * (evades ? 0.55 : 0.3) * (0.6 + share * 0.5) * low + triggers + trade + crowd + commander - lose - tax * 0.4;
        if (!best || v > best.v) best = { to: p, v };
        const walker = g.field(p).filter((w) => g.is(w, "planeswalker")).sort((a, b) => (g.obj(b).counters.loyalty ?? 0) - (g.obj(a).counters.loyalty ?? 0))[0];
        if (walker !== undefined && v + 0.8 > best.v) best = { to: p, walker, v: v + 0.8 };
      }
      if (!best || best.v <= 0.35) continue;
      if (!steady && guards > 0) {
        guards--;
        continue;
      }
      out.push({ id, to: best.to, walker: best.walker });
    }
    return out;
  }

  private block(attackers: number[], able: number[]): { blocker: number; attacker: number }[] {
    const g = this.g;
    const out: { blocker: number; attacker: number }[] = [];
    const free = new Set(able);
    const life = g.player(this.seat).life;
    const hit = (id: number) => g.look(id).power * (g.has(id, "double strike") ? 2 : 1);
    const order = [...attackers].sort((a, b) => hit(b) - hit(a));
    let coming = order.reduce((sum, id) => sum + hit(id), 0);
    const doom = () => coming >= life || order.some((id) => g.obj(id).commander && (g.player(this.seat).commanderDamage[id] ?? 0) + hit(id) >= 21 && !out.some((b) => b.attacker === id));
    for (const a of order) {
      const options = [...free].filter((b) => g.canBlock(b, a));
      if (options.length === 0) continue;
      const menace = g.has(a, "menace");
      const lethal = g.obj(a).commander && (g.player(this.seat).commanderDamage[a] ?? 0) + hit(a) >= 21;
      if (menace) {
        if (options.length < 2) continue;
        const pair = options.sort((x, y) => this.worth(x) - this.worth(y)).slice(0, 2);
        const kill = pair.reduce((sum, b) => sum + g.look(b).power, 0) >= g.look(a).toughness;
        if (!kill && !doom() && !lethal) continue;
        for (const b of pair) {
          out.push({ blocker: b, attacker: a });
          free.delete(b);
        }
        coming -= hit(a);
        continue;
      }
      const scored = options.map((b) => {
        const dies = this.beats(a, b);
        const kills = this.beats(b, a);
        return { b, dies, kills, v: (kills ? this.worth(a) : 0) - (dies ? this.worth(b) : 0) + (dies ? 0 : 0.8) + Math.min(3, hit(a) * 0.2) };
      }).sort((x, y) => y.v - x.v);
      const pick = scored[0];
      const must = doom() || lethal;
      if (pick.v > 0.6 || must) {
        const chosen = must && pick.v <= 0.6 ? scored.sort((x, y) => this.worth(x.b) - this.worth(y.b))[0].b : pick.b;
        out.push({ blocker: chosen, attacker: a });
        free.delete(chosen);
        coming -= g.has(a, "trample") ? Math.min(hit(a), g.look(chosen).toughness) : hit(a);
      }
    }
    return out;
  }
}
