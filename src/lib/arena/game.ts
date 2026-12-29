// A game of Commander from the opening hands to the last player standing: turns
// and priority (rules 117 and 500), the stack (405 and 608), casting (601),
// combat (506–511), and putting triggers on the stack (603).
import { compileCard, definition, FACE_DOWN, keywordTriggers, type CardInput } from "./card";
import { Effects, overloaded } from "./effects";
import { addCosts, NO_COST, pay } from "./mana";
import type { Flow, Hit } from "./moves";
import { isPermanentCard, type CastWay, type Ctx } from "./table";
import type { Action, Activated, Attack, CardDef, Color, Cost, Effect, GameEvent, GameState, Mana, ManaCost, Manual, Mulligan, Player, Seat, StackItem, Step, Trigger } from "./types";

/** Bump when the rules engine changes in a way that would replay a saved game differently. */
export const ENGINE = 1;

export interface ArenaDeck {
  name: string;
  /** Who's playing it: "You", or the computer player's name. */
  player: string;
  commanders: CardInput[];
  cards: { card: CardInput; qty: number }[];
}

/** Cards that go to the bottom when keeping after this many mulligans; the first is free, as in any game of three or more (rule 103.5c). */
export const putBack = (rule: Mulligan, taken: number): number => (rule === "friendly" ? 0 : Math.max(0, taken - 1));
/** Whether another one is allowed: regular mulligans stop once only two cards would be kept. */
export const canMulligan = (rule: Mulligan, taken: number): boolean => rule === "friendly" || taken < 6;

const EMPTY_POOL = (): Record<Mana, number> => ({ W: 0, U: 0, B: 0, R: 0, G: 0, C: 0 });

export function newGame(seed: number, decks: ArenaDeck[], humans: Seat[] = [0], mulligan: Mulligan = "regular"): Game {
  const state: GameState = {
    seed, rng: seed | 0, mulligan, turn: 0, active: 0, step: "untap", priority: null, players: [], objs: {}, battlefield: [], stack: [], attacks: [], waiting: [], delayed: [],
    emblems: [], resolving: null, gone: {}, goneCmc: {}, turnBegan: decks.map(() => -1), resolved: {}, castThisTurn: [], extraTurns: [], extraCombats: 0, monarch: null, initiative: null, castBefore: [], combats: 0, hushed: {}, fog: false, diedThisTurn: 0, nextId: 1, log: [], over: false, winner: null,
  };
  const game = new Game(state);
  for (const [seat, deck] of decks.entries()) {
    const identity = new Set<Color>();
    for (const c of deck.commanders) for (const color of c.colorIdentity) if ("WUBRG".includes(color)) identity.add(color as Color);
    const p: Player = {
      seat, name: deck.player, deckName: deck.name, human: humans.includes(seat), life: 40, poison: 0, library: [], hand: [], graveyard: [], exile: [], command: [], commanderDamage: {}, casts: {}, pool: EMPTY_POOL(), landsPlayed: 0, extraLands: 0, mulligans: 0, lost: false,
      colors: (["W", "U", "B", "R", "G"] as Color[]).filter((c) => identity.has(c)), marks: {}, ring: 0, dungeons: 0, turn: { spells: 0, drawn: 0, gained: 0, lost: 0, died: 0, left: 0, discarded: 0, descended: 0, binned: 0, attacked: false },
    };
    state.players.push(p);
    for (const c of deck.commanders) {
      const o = game.make(compileCard(c).key, seat, "command");
      o.commander = true;
      p.command.push(o.id);
    }
    for (const { card, qty } of deck.cards) {
      const def = compileCard(card);
      for (let i = 0; i < qty; i++) p.library.push(game.make(def.key, seat, "library").id);
    }
  }
  return game;
}

export class Game extends Effects {
  /** Tests want to see a mistake in the engine; a game in progress would rather carry on without that one effect. */
  strict = false;
  private *safely(what: () => Flow, name: string, source: number, seat: Seat): Flow {
    try {
      yield* what();
    } catch (error) {
      if (this.strict) throw error;
      console.error("[arena]", name, error);
      this.note(seat, "something here went wrong. Do the rest by hand.", source);
    }
  }

  protected plan2(pool: Record<Mana, number>, cost: ManaCost, x: number, life: number) {
    return pay(cost, x, pool, [], life)?.pool ?? null;
  }

  // --- The whole game ----------------------------------------------------------------------

  *play(): Flow {
    const s = this.s;
    for (const p of s.players) this.shuffle(p.seat);
    s.active = Math.floor(this.rand() * s.players.length);
    this.log("turn", `${this.who(s.active)} goes first`, s.active);
    yield* this.mulligans();
    let next = s.active;
    while (!s.over) {
      yield* this.turn(next);
      if (s.over) break;
      const extra = s.extraTurns.pop();
      if (extra !== undefined && !s.players[extra].lost) next = extra;
      else next = this.nextAlive(s.lastSeat ?? next);
      if (extra === undefined) s.lastSeat = next;
      if (s.turn > 600) {
        // A table that can't finish: most life takes it.
        const best = this.alive().sort((a, b) => s.players[b].life - s.players[a].life)[0];
        for (const p of this.opponents(best)) this.leave(p, "time ran out");
      }
    }
  }

  /** Seven cards each, and the London mulligan with the first one free (rules 103.5 and 103.5c), or one that never costs a card. */
  private *mulligans(): Flow {
    const rule = this.s.mulligan;
    const deciding = new Set(this.alive());
    for (const p of deciding) for (let i = 0; i < 7; i++) this.takeCard(p);
    while (deciding.size > 0) {
      for (const seat of this.apnap()) {
        if (!deciding.has(seat)) continue;
        const p = this.s.players[seat];
        const ans = yield { ask: "mulligan", seat, taken: p.mulligans, rule };
        if (!("keep" in ans) || ans.keep || !canMulligan(rule, p.mulligans)) {
          deciding.delete(seat);
          const bottom = putBack(rule, p.mulligans);
          if (bottom > 0) for (const id of yield* this.pickCards(seat, [...p.hand], bottom, bottom, "bottom", `Put ${bottom === 1 ? "a card" : `${bottom} cards`} on the bottom`)) this.move(id, "library", "bottom");
          this.log("act", `${p.name} keeps ${p.hand.length}`, seat);
        } else {
          p.mulligans++;
          for (const id of [...p.hand]) this.move(id, "library");
          this.shuffle(seat);
          for (let i = 0; i < 7; i++) this.takeCard(seat);
          this.log("act", `${p.name} takes a mulligan`, seat);
        }
      }
    }
  }
  /** A card for the opening hand: not a draw, as far as triggers care. */
  private takeCard(seat: Seat) {
    const id = this.s.players[seat].library[0];
    if (id !== undefined) this.move(id, "hand");
  }

  // --- Turns -------------------------------------------------------------------------------

  private to(step: Step) {
    this.s.step = step;
    this.touch();
  }

  private *turn(seat: Seat): Flow {
    const s = this.s;
    const p = s.players[seat];
    s.turn++;
    s.active = seat;
    s.turnBegan[seat] = s.turn;
    s.castBefore = s.players.map((q) => q.turn.spells);
    s.castThisTurn = [];
    s.resolved = {};
    s.gone = {};
    s.goneCmc = {};
    s.extraCombats = 0;
    s.combats = 0;
    for (const q of s.players) {
      q.turn = { spells: 0, drawn: 0, gained: 0, lost: 0, died: 0, left: 0, discarded: 0, descended: 0, binned: 0, attacked: false };
      q.landsPlayed = 0;
      q.extraLands = 0;
      delete q.flashy;
    }
    delete p.shielded;
    this.log("turn", `Turn ${s.turn}: ${p.name}`, seat);

    // Untap: no one gets priority (rule 502.4).
    this.to("untap");
    this.sunAndMoon();
    for (const id of s.battlefield) {
      const o = s.objs[id];
      if (o.phased && o.controller === seat) delete o.phased;
      if (o.controller === seat && o.goadedBy) o.goadedBy = o.goadedAlways && [...o.goadedAlways];
      o.mods = o.mods.filter((m) => !(m.until === "next" && m.by === seat));
    }
    this.touch();
    const held = this.on("cant").filter((e) => e.st.what === "untap");
    for (const id of this.field(seat)) if (s.objs[id].tapped && !held.some((e) => this.reaches(e.st.to, e.id, e.you, id)) && !s.objs[id].mods.some((m) => m.cant?.includes("untap"))) this.setTapped(id, false);
    for (const e of this.on("untapOthers")) if (e.you !== seat) for (const id of this.field(e.you)) if (s.objs[id].tapped && this.matches(id, e.st.f, this.plain(e.you, e.id))) this.setTapped(id, false);

    this.to("upkeep");
    this.emit({ on: "upkeep", player: seat });
    if (s.initiative === seat) this.delve(seat);
    this.due("upkeep");
    yield* this.round();
    if (this.finished(seat)) return;

    this.to("draw");
    if (!this.on("skipDraw").some((e) => e.you === seat)) this.draw(seat, 1, true);
    this.emit({ on: "drawStep", player: seat });
    yield* this.round();
    if (this.finished(seat)) return;

    this.to("main");
    for (const id of this.field(seat)) if (this.def(id).chapters && s.objs[id].since < s.turn) this.addLore(id);
    this.emit({ on: "main", player: seat });
    if ((p.marks.rad ?? 0) > 0) this.radiation(seat);
    this.due("main");
    yield* this.round();
    if (this.finished(seat)) return;

    yield* this.combat(seat);
    if (this.finished(seat)) return;
    while (s.extraCombats > 0) {
      s.extraCombats--;
      yield* this.combat(seat);
      if (this.finished(seat)) return;
    }

    this.to("main2");
    this.emit({ on: "main2", player: seat });
    yield* this.round();
    if (this.finished(seat)) return;

    this.to("end");
    this.emit({ on: "end", player: seat });
    this.due("end");
    if (s.monarch === seat) s.waiting.push({ trigger: { t: "trigger", on: "end", effects: [{ k: "draw", who: "you", n: 1 }], targets: [], text: "The monarch draws a card." }, source: p.command[0] ?? s.battlefield[0] ?? 1, def: definition(s.objs[p.command[0] ?? s.battlefield[0] ?? 1].def).key, controller: seat, event: { on: "end", player: seat } });
    yield* this.round();
    if (this.finished(seat)) return;

    // Cleanup, again if anything goes off during it (rule 514.3a).
    for (let again = true, n = 0; again && n < 10 && !this.finished(seat); n++) {
      this.to("cleanup");
      const max = this.on("noMaxHand").some((e) => e.you === seat) ? Infinity : 7;
      if (p.hand.length > max) this.discard(seat, yield* this.pickCards(seat, [...p.hand], p.hand.length - max, p.hand.length - max, "discard", `Discard down to ${max}`));
      for (const id of s.battlefield) {
        const o = s.objs[id];
        o.damage = 0;
        delete o.deathtouched;
        o.mods = o.mods.filter((m) => m.until !== "end");
        delete o.hurtBy;
        if (o.gainedNow) {
          const over = o.gainedNow;
          delete o.gainedNow;
          o.gained = o.gained?.filter((a) => !over.includes(a));
        }
        if (o.controlUntilEnd !== undefined) {
          const back = o.controlUntilEnd;
          delete o.controlUntilEnd;
          if (!s.players[back].lost) this.setControl(id, back);
        }
      }
      s.fog = false;
      this.touch();
      again = s.waiting.length > 0;
      if (again) yield* this.round();
    }
    this.drain();
  }

  /** Day turns to night after a turn without spells, and back after two (rule 731). */
  private sunAndMoon() {
    const s = this.s;
    const cares = s.battlefield.filter((id) => ["daybound", "nightbound"].some((k) => this.def(id).keywords.includes(k)));
    if (s.night === undefined) {
      if (cares.length === 0) return;
      s.night = false;
    }
    const last = Math.max(0, ...s.castBefore);
    if (!s.night && last === 0 && s.turn > 1) s.night = true;
    else if (s.night && last >= 2) s.night = false;
    else return this.turnTo(cares);
    this.log("act", s.night ? "Night falls" : "Day breaks");
    this.emit({ on: "dayNight" });
    this.turnTo(cares);
  }
  turnTo(cares = this.s.battlefield.filter((id) => ["daybound", "nightbound"].some((k) => this.def(id).keywords.includes(k)))) {
    const s = this.s;
    for (const id of cares) if (this.def(id).keywords.includes("nightbound") !== s.night) this.turnOver(id);
  }

  /** Rad counters: mill that many, and each spell among them costs a life and a counter (rule 122.1i). */
  private radiation(seat: Seat) {
    const p = this.s.players[seat];
    const nonland = this.mill(seat, p.marks.rad).filter((id) => !this.def(id).types.includes("land")).length;
    this.loseLife(seat, nonland);
    p.marks.rad -= Math.min(p.marks.rad, nonland);
    this.log("damage", `${p.name} mills to radiation and loses ${nonland} life`, seat);
  }

  private finished(seat: Seat): boolean {
    if (this.s.over) return true;
    if (!this.s.players[seat].lost) return false;
    // Whoever's turn it was is gone: the turn ends there.
    this.s.attacks = [];
    return true;
  }

  /** Effects waiting for a step: "at the beginning of the next end step...". */
  private due(when: "end" | "upkeep" | "main" | "combatEnd") {
    const s = this.s;
    const mine = s.delayed.filter((d) => d.when === when && (when === "main" ? d.controller === s.active : true) && !(when === "upkeep" && d.turn === s.turn));
    s.delayed = s.delayed.filter((d) => !mine.includes(d));
    for (const d of mine) if (d.zcc === undefined || s.objs[d.source].zcc === d.zcc) s.waiting.push({ trigger: { t: "trigger", on: when === "combatEnd" ? "end" : when, effects: d.effects, targets: [], text: "Delayed trigger" }, source: d.source, def: d.def, controller: d.controller, event: { on: "end", player: s.active, objs: d.it } });
    if (when === "end") {
      for (const id of [...s.battlefield]) {
        const o = s.objs[id];
        if (o.exileAtEnd) this.move(id, "exile");
        else if (o.sacrificeAtEnd) this.sacrifice(o.controller, [id]);
      }
    }
  }

  // --- Priority and the stack ----------------------------------------------------------------

  /** State-based actions, then waiting triggers, until neither has anything left to do (rule 117.5). */
  *settle(): Flow {
    const s = this.s;
    for (let n = 0; n < 200 && !s.over; n++) {
      if (this.returning.length > 0) {
        const back = this.returning.filter((id) => s.objs[id].zone === "exile");
        this.returning = [];
        yield* this.enter(back);
      }
      for (let m = 0; m < 100 && (yield* this.stateBased()); m++);
      if (!s.over) this.stateTriggers();
      if (s.over || s.waiting.length === 0) break;
      const waiting = s.waiting;
      s.waiting = [];
      // Active player's go on first, so everyone after resolves before them (rule 603.3b).
      for (const seat of this.apnap()) {
        const mine = waiting.filter((w) => w.controller === seat);
        for (const w of yield* this.ordered(seat, mine)) yield* this.safely(() => this.trigger(w), definition(w.def).name, w.source, seat);
      }
    }
  }
  /** "When you control no Islands...": goes off when it's so, and not again until that one is done (rule 603.8). */
  private stateTriggers() {
    const s = this.s;
    for (const w of this.watchers().get("state") ?? []) {
      if (!w.trigger.if || s.stack.some((i) => i.source === w.id && i.trigger === w.index) || !this.check(w.trigger.if, this.plain(w.controller, w.id))) continue;
      s.waiting.push({ trigger: w.trigger, source: w.id, def: w.def, controller: w.controller, event: { on: "state", player: w.controller }, index: w.index });
    }
  }
  private *ordered(seat: Seat, mine: GameState["waiting"]): Flow<GameState["waiting"]> {
    if (mine.length < 2 || !this.s.players[seat].human || new Set(mine.map((w) => `${w.def}|${w.trigger.text}`)).size < 2) return mine;
    const ans = yield { ask: "order", seat, items: mine.map((w) => ({ source: w.source, name: this.name(w.source), text: w.trigger.text })) };
    if (!("order" in ans)) return mine;
    const order = ans.order.filter((i, at) => i >= 0 && i < mine.length && ans.order.indexOf(i) === at);
    return [...order, ...mine.map((_, i) => i).filter((i) => !order.includes(i))].map((i) => mine[i]);
  }

  private ctxFor(controller: Seat, source: number, event?: GameEvent): Ctx {
    return { ...this.plain(controller, source), zcc: this.s.objs[source]?.zcc, event, who: event?.player, defending: event?.to, that: event?.n ?? 0, x: this.s.objs[source]?.xPaid ?? this.s.stack.find((i) => i.id === event?.stack)?.x ?? 0, kicked: this.s.objs[source]?.kicked ?? 0, it: event?.objs ? [...event.objs] : [] };
  }

  /** Puts one triggered ability on the stack, choosing its modes and targets (rule 603.3d). */
  private *trigger(w: GameState["waiting"][number]): Flow {
    const s = this.s;
    if (s.players[w.controller].lost || !s.objs[w.source] || s.hushed[w.def] === s.turn) return;
    const ctx = this.ctxFor(w.controller, w.source, w.event);
    const t: Trigger = w.trigger;
    const chosen = yield* this.chooseModes(w.controller, w.source, t.effects, t.targets, ctx, false);
    if (!chosen) return;
    const targets = yield* this.aim(w.controller, w.source, chosen.effects, chosen.specs, ctx, false);
    if (!targets) return;
    const name = definition(w.def).name;
    const item: StackItem = { id: s.nextId++, kind: "triggered", controller: w.controller, source: w.source, zcc: s.objs[w.source].zcc, def: w.def, name, text: (chosen.text ?? t.text).replace(/~/g, name), effects: chosen.effects, specs: chosen.specs, targets, x: ctx.x, kicked: ctx.kicked, event: w.event, if: t.if, trigger: w.index };
    s.stack.push(item);
    this.touch();
    this.log("stack", `${name} triggers${this.aimed(item)}`, w.controller, [w.source]);
    this.targeted(item);
  }

  /** " → Sol Ring, Atraxa" for the log. */
  aimed(item: StackItem): string {
    const names = item.targets.flat().map((t) => ("player" in t ? this.who(t.player) : "stack" in t ? (this.s.stack.find((i) => i.id === t.stack)?.name ?? "a spell") : this.name(t.obj)));
    return names.length > 0 ? ` → ${names.slice(0, 5).join(", ")}${names.length > 5 ? "..." : ""}` : "";
  }

  /** Things that care about being targeted, and ward (rule 702.21). */
  private targeted(item: StackItem) {
    // Aiming at an opponent, or at something of theirs, is a crime.
    if (item.targets.flat().some((t) => ("player" in t ? t.player : "stack" in t ? this.stackOwner(t.stack) : this.s.objs[t.obj].zone === "battlefield" ? this.s.objs[t.obj].controller : this.s.objs[t.obj].owner) !== item.controller)) this.emit({ on: "crime", player: item.controller });
    for (const t of item.targets.flat()) {
      if (!("obj" in t) || this.s.objs[t.obj].zone !== "battlefield") continue;
      const look = this.look(t.obj);
      this.emit({ on: "targeted", obj: t.obj, player: item.controller, stack: item.id });
      if (look.controller === item.controller) continue;
      for (const k of look.kws) {
        if (!k.startsWith("ward ")) continue;
        this.s.waiting.push({ trigger: { t: "trigger", on: "targeted", self: true, effects: [{ k: "counterSpell", what: { r: "that" }, unless: k.slice(5) }], targets: [], text: `Ward ${k.slice(5)}` }, source: t.obj, def: this.s.objs[t.obj].def, controller: look.controller, event: { on: "targeted", obj: t.obj, player: item.controller, stack: item.id } });
      }
    }
  }

  /** Players act in turn until everyone passes in a row on an empty stack (rules 117.3 and 117.4). */
  private *round(): Flow {
    const s = this.s;
    yield* this.settle();
    if (s.over) return;
    let holder = s.players[s.active].lost ? this.nextAlive(s.active) : s.active;
    let passes = 0;
    let failed = 0;
    // Resolutions since anyone last did something: a loop of triggers no one can stop is ended (rule 732.4).
    let going = 0;
    while (!s.over) {
      s.priority = holder;
      const ans = yield { ask: "priority", seat: holder };
      s.priority = null;
      const act: Action = "action" in ans ? ans.action : { do: "pass" };
      let passed = act.do === "pass";
      if (!passed) {
        const done = yield* this.perform(holder, act);
        failed = done ? 0 : failed + 1;
        // The computer never gets stuck on something that turned out not to work.
        if (!done && (!s.players[holder].human || failed > 50)) {
          passed = true;
          yield* this.settle();
        } else {
          yield* this.settle();
          if (done) passes = going = 0;
          if (s.over) return;
          // Whoever acted keeps priority (rule 117.3c), unless that cost them the game.
          if (s.players[holder].lost) holder = this.nextAlive(holder);
          continue;
        }
      }
      passes++;
      if (passes >= this.alive().length) {
        if (s.stack.length === 0) break;
        yield* this.resolveTop();
        if (++going > 300) {
          this.log("note", "These triggers would never end, so the rest of them are skipped", s.active);
          for (const loop of [...s.stack, ...s.waiting]) s.hushed[loop.def] = s.turn;
          for (const item of [...s.stack]) if (item.kind === "spell") this.putDown(item);
          s.stack = [];
          s.waiting = [];
        }
        yield* this.settle();
        if (s.over) return;
        passes = 0;
        holder = s.players[s.active].lost ? this.nextAlive(s.active) : s.active;
        continue;
      }
      holder = this.nextAlive(holder);
    }
    s.priority = null;
    // Unspent mana drains away as the step ends (rule 106.4).
    this.drain();
  }

  /** Empties mana pools, but for what lasts through combat and what something says to keep. */
  private drain() {
    const s = this.s;
    const fighting = ["attackers", "blockers", "firstDamage", "damage"].includes(s.step);
    for (const p of s.players) {
      const was = p.pool;
      if (Object.values(was).every((n) => n === 0)) {
        delete p.kept;
        continue;
      }
      p.pool = EMPTY_POOL();
      if (fighting) for (const [m, n] of Object.entries(p.kept ?? {})) p.pool[m as Mana] = Math.min(n, was[m as Mana]);
      if (!fighting) delete p.kept;
      for (const e of this.on("keepMana")) {
        if (e.you !== p.seat) continue;
        for (const m of Object.keys(was) as Mana[]) {
          if (e.st.m && e.st.m !== m) continue;
          const to = e.st.into ?? m;
          p.pool[to] = Math.min(999, p.pool[to] + (to === m ? was[m] - p.pool[m] : was[m]));
        }
      }
      this.touch();
      const gone = Object.values(was).reduce((a, b) => a + b, 0) - Object.values(p.pool).reduce((a, b) => a + b, 0);
      if (gone > 0 && this.on("manaBurn").length > 0) this.loseLife(p.seat, gone);
    }
  }

  /** The top of the stack resolves (rule 608). */
  private *resolveTop(): Flow {
    const s = this.s;
    const item = s.stack[s.stack.length - 1];
    const ctx: Ctx = { ...this.ctxFor(item.controller, item.source, item.event), zcc: item.zcc, x: item.x, kicked: item.kicked, targets: item.targets, alt: item.alt, cast: item.kind === "spell" && !item.copy };
    if (item.paid && item.paid.length > 0) {
      ctx.it = [...item.paid];
      ctx.paid = [...item.paid];
    }
    if (item.kind !== "spell") {
      const key = `${item.source}:${item.zcc}:${item.trigger ?? ""}:${item.text}`;
      ctx.nth = s.resolved[key] = (s.resolved[key] ?? 0) + 1;
    }
    if (item.kind === "triggered" && item.if && !this.check(item.if, ctx)) {
      s.stack.pop();
      this.log("stack", `${item.name}'s trigger does nothing now`, item.controller, [item.source]);
      this.touch();
      return;
    }
    // Every target gone or illegal: it doesn't resolve (rule 608.2b).
    const chosen = item.targets.flatMap((list, i) => list.map((t) => ({ t, spec: item.specs[i] })));
    if (chosen.length > 0) {
      const legal = item.targets.map((list, i) => list.filter((t) => this.stillLegal(t, item.specs[i], ctx)));
      if (legal.every((list) => list.length === 0)) {
        this.log("stack", `${item.name} fizzles: its target is gone`, item.controller, [item.source]);
        s.stack.pop();
        this.forget(item.id, item.controller, definition(item.def).cmc);
        this.putDown(item);
        this.touch();
        return;
      }
      ctx.targets = legal;
    }
    s.stack.pop();
    this.forget(item.id, item.controller, definition(item.def).cmc + item.x * (definition(item.def).cost?.x ?? 0));
    s.resolving = item;
    this.touch();
    const def = definition(item.def);
    const permanent = item.kind === "spell" && isPermanentCard(def.types) && !def.types.some((t) => t === "instant" || t === "sorcery");
    this.log("stack", `${item.name}${item.kind === "spell" ? "" : "'s ability"} resolves`, item.controller, [item.source]);
    if (permanent) {
      if (item.copy) yield* this.tokensOf(item.controller, item.def, 1);
      else {
        const host = def.enchant ? ctx.targets[0]?.flatMap((t) => ("obj" in t ? [t.obj] : []))[0] : undefined;
        const [id] = yield* this.enter([item.source], { controller: item.controller, cast: true, x: item.x, kicked: item.kicked, attach: host });
        if (id === undefined) this.putDown(item);
        else if (item.alt === "dash" || item.alt === "blitz" || item.alt === "warp") this.passing(id, item);
        else if (item.alt === "evoke") s.waiting.push({ trigger: { t: "trigger", on: "enters", self: true, effects: [{ k: "sacrificeIt", what: { r: "self" } }], targets: [], text: "Evoke: sacrifice it" }, source: id, def: item.def, controller: item.controller, event: { on: "enters", obj: id, player: item.controller } });
      }
    } else {
      yield* this.safely(() => this.run(item.effects, ctx), item.name, item.source, item.controller);
      this.putDown(item);
    }
    s.resolving = null;
    this.touch();
  }

  /** Dash, blitz and warp: here now, gone at the end of the turn. */
  private passing(id: number, item: StackItem) {
    const self = { r: "self" } as const;
    if (item.alt !== "warp") this.addMod(id, { kws: ["haste"], until: "ever" });
    const o = this.s.objs[id];
    if (item.alt === "blitz") o.gained = [...(o.gained ?? []), { t: "trigger", on: "dies", self: true, effects: [{ k: "draw", who: "you", n: 1 }], targets: [], text: "When this creature dies, draw a card." }];
    this.touch();
    const effects: Effect[] = item.alt === "dash" ? [{ k: "bounce", what: self, to: "hand" }] : item.alt === "blitz" ? [{ k: "sacrificeIt", what: self }] : [{ k: "exile", what: self }, { k: "mayPlay", what: self, until: "ever" }];
    this.s.delayed.push({ when: "end", controller: item.controller, source: id, def: item.def, effects, it: [id], turn: this.s.turn, zcc: o.zcc });
  }

  /** A spell that has finished goes to the graveyard, or to exile when it was cast from there. */
  private putDown(item: StackItem) {
    if (item.kind !== "spell" || item.copy) return;
    const o = this.s.objs[item.source];
    if (o.zone !== "stack") return;
    const def = definition(item.def);
    // An adventure waits in exile for the creature to be cast; an omen goes back into the library.
    if (item.alt === "back" && this.s.resolving === item && (def.subs.includes("Adventure") || def.subs.includes("Omen"))) {
      if (def.subs.includes("Omen")) {
        this.move(item.source, "library");
        this.shuffle(o.owner);
      } else {
        this.move(item.source, "exile");
        o.playUntil = { turn: 1e9, by: item.controller };
        o.mainOnly = true;
      }
      return;
    }
    if (item.exiles || (item.alt === "back" && def.keywords.includes("aftermath"))) return this.move(item.source, "exile");
    // Rebound: once more next upkeep, for nothing.
    if (def.keywords.includes("rebound") && o.castFrom === "hand" && this.s.resolving === item) {
      this.move(item.source, "exile");
      o.tucked = [o.id];
      this.s.delayed.push({ when: "upkeep", controller: item.controller, source: o.id, def: o.def, effects: [{ k: "playHeld" }], it: [], turn: this.s.turn, zcc: o.zcc });
      return;
    }
    this.move(item.source, item.alt === "flashback" || item.alt === "escape" ? "exile" : "graveyard");
  }

  // --- Doing things ----------------------------------------------------------------------------

  /** Everything a player could do with priority, mana abilities aside. */
  actions(seat: Seat): Action[] {
    const out: Action[] = [];
    if (this.s.players[seat].lost) return out;
    const split = this.s.stack.some((i) => i.kind === "spell" && definition(i.def).keywords.includes("split second"));
    for (const id of this.playable(seat)) {
      const land = this.canPlayLand(seat, id);
      if (land.front) out.push({ do: "land", id });
      if (land.back) out.push({ do: "land", id, back: true });
      if (split) continue;
      for (const way of this.waysToCast(seat, id)) out.push({ do: "cast", id, alt: way.alt });
      const o = this.s.objs[id];
      if (o.zone === "hand" || o.zone === "graveyard" || o.zone === "command") for (const [ability, a] of this.look(id).abilities.entries()) if (a.t === "activated" && a.from === o.zone && this.canActivate(seat, id, ability)) out.push({ do: "activate", id, ability });
    }
    if (split) return out;
    for (const id of this.field(seat)) for (const [ability, a] of this.look(id).abilities.entries()) if (a.t === "activated" && !a.mana && this.canActivate(seat, id, ability)) out.push({ do: "activate", id, ability });
    return out;
  }

  private *perform(seat: Seat, act: Action): Flow<boolean> {
    switch (act.do) {
      case "pass":
        return true;
      case "land": {
        const can = this.canPlayLand(seat, act.id);
        if (!(act.back ? can.back : can.front)) return false;
        const p = this.s.players[seat];
        const from = this.s.objs[act.id].zone;
        p.landsPlayed++;
        if (act.back) {
          const o = this.s.objs[act.id];
          o.def = this.def(act.id).back!.key;
          // Back to its front face whenever it goes anywhere else.
          const front = o.def.replace(/#back$/, "");
          this.log("act", `${p.name} plays ${this.name(act.id)}`, seat, [act.id]);
          yield* this.enter([act.id], { controller: seat });
          o.printed = front;
          return true;
        }
        if (from === "graveyard") this.useGrave(seat, act.id);
        this.log("act", `${p.name} plays ${this.name(act.id)}${from === "hand" ? "" : ` from ${from === "library" ? "the top of the library" : from}`}`, seat, [act.id]);
        yield* this.enter([act.id], { controller: seat });
        this.emit({ on: "landPlayed", obj: act.id, player: seat, zone: from });
        return true;
      }
      case "cast": {
        const ways = this.waysToCast(seat, act.id);
        const way = ways.find((w) => w.alt === act.alt);
        return way ? yield* this.castNow(seat, way, Boolean(this.s.objs[act.id].playUntil?.free)) : false;
      }
      case "activate":
        return yield* this.activate(seat, act.id, act.ability);
      case "mana": {
        const a = this.look(act.id).abilities[act.ability];
        if (!a || a.t !== "activated" || !a.mana || this.s.objs[act.id].controller !== seat || !a.costs.every((c) => this.canPayPart(seat, act.id, c))) return false;
        const cost = a.costs.find((c) => c.p === "mana");
        if (cost?.p === "mana" && !(yield* this.spend(seat, cost.cost, 0, [act.id]))) return false;
        const units = this.manaUnits(act.id, a);
        yield* this.makeMana(act.id, act.ability, act.color ? units.map((u) => (u.includes(act.color!) ? act.color! : u[0])) : undefined);
        return true;
      }
      case "manual":
        yield* this.manual(seat, act.op);
        return true;
      case "concede":
        this.leave(seat, "conceded");
        return true;
    }
  }

  /** The largest X this player could pay for. */
  private maxX(seat: Seat, cost: ManaCost, id: number, except: number[], def?: CardDef): number {
    if (cost.x === 0) return 0;
    const helpers = def ? this.helpers(seat, def, id) : [];
    let x = 0;
    while (x < 100 && this.plan(seat, cost, x + 1, except, helpers)) x++;
    return x;
  }

  /** Casts a spell, following the steps of rule 601.2. */
  *castNow(seat: Seat, way: CastWay, free: boolean): Flow<boolean> {
    const s = this.s;
    const id = way.id;
    const o = s.objs[id];
    const p = s.players[seat];
    const front = o.def;
    // Its other half, or face down: that's what it is while it's on the stack.
    const as = way.alt === "back" ? this.def(id).half : way.alt === "disturb" ? this.def(id).other : way.alt === "faceDown" ? FACE_DOWN : undefined;
    const def = as ? definition(as) : this.def(id);
    const from = o.zone;
    const alt = way.alt ? this.altsOf(seat, id, definition(front)).find((a) => a.kind === way.alt) : undefined;
    const human = p.human;
    const cancel = human && !free;
    // Worked out before it moves: what lets it be cast from the graveyard, and what it's given for being cast.
    const leave = from === "graveyard" && !way.alt && !o.playUntil ? this.graveLeave(seat, id) : undefined;
    const given = this.spellKws(seat, id, def);

    // Onto the stack (601.2a). It comes straight back if the player changes their mind.
    const pile = from === "battlefield" || from === "stack" || from === "gone" ? null : s.players[o.owner][from as "hand"];
    const at = pile ? pile.indexOf(id) : -1;
    if (pile && at >= 0) pile.splice(at, 1);
    if (as) {
      o.printed ??= front;
      o.def = as;
    }
    o.zone = "stack";
    o.castFrom = from;
    o.controller = seat;
    const item: StackItem = { id: s.nextId++, kind: "spell", controller: seat, source: id, def: o.def, name: def.name, text: def.text, effects: def.effects, specs: def.targets, targets: [], x: 0, kicked: 0, alt: way.alt };
    s.stack.push(item);
    this.touch();
    const undo = (): false => {
      s.stack.splice(s.stack.indexOf(item), 1);
      o.zone = from;
      if (as) {
        o.def = front;
        delete o.printed;
      }
      delete o.castFrom;
      o.controller = o.owner;
      if (pile) pile.splice(Math.max(0, at), 0, id);
      this.touch();
      return false;
    };

    // Modes, kicker and X (601.2b).
    let more: ManaCost | undefined;
    const parts: Cost[] = [...def.extraCosts.filter((c) => c.p !== "mana"), ...(free ? [] : (alt?.extra ?? []))];
    for (const c of def.extraCosts) if (c.p === "mana") more = more ? addCosts(more, c.cost) : c.cost;
    const helpers = this.helpers(seat, def, id);
    if (def.kicker && !free) {
      const kick = def.kicker.find((c) => c.p === "mana");
      const kickParts = def.kicker.filter((c) => c.p !== "mana");
      const kickCost = kick?.p === "mana" ? kick.cost : NO_COST;
      const can = (n: number) => {
        let sum = more ?? NO_COST;
        for (let i = 0; i < n; i++) sum = addCosts(sum, kickCost);
        return kickParts.every((c) => this.canPayPart(seat, id, c)) && this.plan(seat, this.castCost(seat, id, way.alt, sum), 0, [], helpers) !== null;
      };
      let n = 0;
      if (def.multikicker) {
        let max = 0;
        while (max < 30 && can(max + 1)) max++;
        n = max > 0 ? yield* this.pickNumber(seat, 0, max, `${def.name}: kick it how many times?`, id) : 0;
      } else if (can(1)) n = (yield* this.pickOption(seat, ["Kick it", "Don't"], `${def.name}: pay the kicker?`, "cost", { source: id, effects: def.effects })) === 0 ? 1 : 0;
      item.kicked = n;
      for (let i = 0; i < n; i++) more = more ? addCosts(more, kickCost) : kickCost;
      if (n > 0) parts.push(...kickParts);
    }
    const base = way.alt === "overload" ? { effects: overloaded(def.effects, def.targets), specs: [] } : { effects: def.effects, specs: def.enchant ? [def.enchant] : def.targets };
    const ctx: Ctx = { ...this.plain(seat, id), kicked: item.kicked };
    const cost = free ? { ...NO_COST } : this.castCost(seat, id, way.alt, more);
    if (cost.x > 0) {
      const max = this.maxX(seat, cost, id, [], def);
      if (human) {
        const ans = yield { ask: "number", seat, min: 0, max, text: `${def.name}: how much is X?`, source: id, canCancel: true, best: max };
        if ("cancel" in ans) return undo();
        item.x = "number" in ans ? Math.max(0, Math.min(max, Math.floor(ans.number))) : 0;
      } else item.x = max;
      ctx.x = item.x;
    }
    const chosen = yield* this.chooseModes(seat, id, base.effects, base.specs, ctx, cancel);
    if (!chosen) return undo();
    item.effects = chosen.effects;
    item.specs = chosen.specs;
    if (chosen.text) item.text = chosen.text;
    // Targets (601.2c).
    const targets = yield* this.aim(seat, id, item.effects, item.specs, ctx, cancel, item.id);
    if (!targets) return undo();
    item.targets = targets;

    // Pay (601.2f–h). Mana first, so nothing's been given up if it falls through.
    if (!(yield* this.spend(seat, cost, item.x, [], def, id))) return undo();
    item.spent = cost.generic + cost.pips.length + item.x * cost.x;
    const paid = yield* this.payParts(seat, id, parts, ctx);
    if (!paid) return undo();
    item.paid = paid;

    // It's cast (601.2i).
    if (leave) {
      this.useGrave(seat, id, leave);
      if (leave.st.exile) item.exiles = true;
    }
    o.zcc++;
    item.zcc = o.zcc;
    delete o.playUntil;
    delete o.mainOnly;
    if (from === "command") p.casts[id] = (p.casts[id] ?? 0) + 1;
    if (def.keywords.includes("split second") || def.abilities.some((a) => a.t === "static" && a.s === "cant" && a.what === "beCountered" && a.to === "self")) item.cantBeCountered = def.abilities.some((a) => a.t === "static" && a.s === "cant" && a.what === "beCountered" && a.to === "self") ? true : undefined;
    p.turn.spells++;
    s.castThisTurn.push({ player: seat, id, def: o.def });
    this.touch();
    const detail = [item.x > 0 || cost.x > 0 ? `X = ${item.x}` : "", item.kicked ? "kicked" : "", way.alt && !["free", "back", "faceDown"].includes(way.alt) ? way.alt : "", from === "command" ? "from the command zone" : from === "hand" ? "" : `from ${from}`].filter(Boolean).join(", ");
    this.log("stack", `${p.name} casts ${def.name}${detail ? ` (${detail})` : ""}${this.aimed(item)}`, seat, [id]);
    const ev: GameEvent = { on: "cast", obj: id, player: seat, stack: item.id, nth: p.turn.spells, zone: from };
    this.emit(ev);
    this.own(id, { ...ev }, seat);
    for (const kw of given) for (const t of keywordTriggers(kw) ?? []) if (t.on === "cast") s.waiting.push({ trigger: t, source: id, def: o.def, controller: seat, event: { ...ev } });
    this.targeted(item);
    return true;
  }

  /** Uses up a once-a-turn chance to play something from the graveyard. */
  private useGrave(seat: Seat, id: number, leave = this.graveLeave(seat, id)) {
    if (!leave) return;
    const used = this.s.objs[leave.id].used;
    if (leave.st.once) used.grave = this.s.turn;
    if (leave.st.each) {
      const type = this.def(id).types.find((t) => isPermanentCard([t]) && used[`grave:${t}`] !== this.s.turn);
      if (type) used[`grave:${type}`] = this.s.turn;
    }
  }

  private *activate(seat: Seat, id: number, index: number): Flow<boolean> {
    const s = this.s;
    if (!this.canActivate(seat, id, index)) return false;
    const o = s.objs[id];
    const a = this.look(id).abilities[index] as Activated;
    const name = this.name(id);
    const human = s.players[seat].human;
    const ctx: Ctx = { ...this.ctxFor(seat, id), it: [] };
    const manaCost = a.costs.find((c) => c.p === "mana");
    const faceUp = a.effects[0]?.k === "faceUp";
    const cost = manaCost?.p === "mana" ? this.abilityMana(seat, id, manaCost.cost) : NO_COST;
    const except = this.busy(id, a.costs);
    const item: StackItem = { id: s.nextId++, kind: "activated", controller: seat, source: id, def: o.def, name, text: a.text.replace(/~/g, name), effects: a.effects, specs: a.targets, targets: [], x: 0, kicked: 0, equip: a.equip };
    s.stack.push(item);
    this.touch();
    const undo = (): false => {
      s.stack.splice(s.stack.indexOf(item), 1);
      this.touch();
      return false;
    };
    const xCost = a.costs.some((c) => "n" in c && typeof c.n === "object" && c.n.a === "x");
    if (cost.x > 0 || xCost) {
      const loyalty = a.costs.find((c) => c.p === "loyalty");
      const counters = a.costs.find((c) => c.p === "removeCounters");
      const max = cost.x > 0 ? this.maxX(seat, cost, id, except) : loyalty ? (o.counters.loyalty ?? 0) : counters?.p === "removeCounters" ? (o.counters[counters.kind] ?? 0) : Math.min(20, Math.max(this.field(seat).length, s.players[seat].hand.length));
      const ans = yield { ask: "number", seat, min: 0, max, text: `${name}: how much is X?`, source: id, best: max, ...(human ? { canCancel: true as const } : {}) };
      if ("cancel" in ans) return undo();
      item.x = "number" in ans ? Math.max(0, Math.min(max, Math.floor(ans.number))) : 0;
      ctx.x = item.x;
    }
    const chosen = yield* this.chooseModes(seat, id, a.effects, a.targets, ctx, human);
    if (!chosen) return undo();
    item.effects = chosen.effects;
    item.specs = chosen.specs;
    if (chosen.text) item.text = chosen.text;
    const targets = yield* this.aim(seat, id, item.effects, item.specs, ctx, human, item.id);
    if (!targets) return undo();
    item.targets = targets;
    if (!(yield* this.spend(seat, cost, item.x, except))) return undo();
    if (a.once || a.single) o.used[`a${index}`] = s.turn;
    const paid = yield* this.payParts(seat, id, a.costs.filter((c) => c.p !== "mana"), ctx);
    if (!paid) return undo();
    if (faceUp) {
      // Turning something face up doesn't use the stack (rule 116.2b).
      s.stack.splice(s.stack.indexOf(item), 1);
      yield* this.run(a.effects, ctx);
      return true;
    }
    item.paid = paid;
    item.zcc = o.zcc;
    this.touch();
    this.log("stack", `${this.who(seat)} uses ${name}${item.x ? ` (X = ${item.x})` : ""}${this.aimed(item)}`, seat, [id]);
    this.targeted(item);
    return true;
  }

  // --- Combat ----------------------------------------------------------------------------------

  /** Whether a creature could be declared as an attacker (rule 508.1a). */
  canAttack(id: number): boolean {
    const o = this.s.objs[id];
    const look = this.look(id);
    if (!look.types.includes("creature") || o.tapped || this.sick(id)) return false;
    if (look.kws.has("defender") && !this.on("attackAnyway").some((e) => this.reaches(e.st.to, e.id, e.you, id))) return false;
    if (o.mods.some((m) => m.cant?.includes("attack"))) return false;
    return !this.on("cant").some((e) => e.st.what === "attack" && this.reaches(e.st.to, e.id, e.you, id));
  }
  /** Whether a creature could block another, one on one (rules 509.1b and 702). */
  canBlock(id: number, attacker: number): boolean {
    const o = this.s.objs[id];
    const me = this.look(id);
    const it = this.look(attacker);
    if (!me.types.includes("creature") || o.tapped) return false;
    if (o.mods.some((m) => m.cant?.includes("block")) || me.kws.has("decayed")) return false;
    if (this.s.objs[attacker].mods.some((m) => m.cant?.includes("beBlocked"))) return false;
    for (const e of this.on("cant")) {
      if (e.st.what === "block" && this.reaches(e.st.to, e.id, e.you, id)) return false;
      if (e.st.what === "beBlocked" && this.reaches(e.st.to, e.id, e.you, attacker)) return false;
    }
    if (it.kws.has("flying") && !me.kws.has("flying") && !me.kws.has("reach")) return false;
    // Landwalk: unblockable by whoever has that kind of land.
    for (const k of it.kws) if (k.endsWith("walk") && this.field(me.controller).some((l) => this.look(l).subs.some((sub) => `${sub.toLowerCase()}walk` === k))) return false;
    if (it.kws.has("shadow") !== me.kws.has("shadow")) return false;
    if (it.kws.has("horsemanship") && !me.kws.has("horsemanship")) return false;
    if ((it.kws.has("skulk") || this.s.objs[attacker].ringBearer) && me.power > it.power) return false;
    if (it.kws.has("fear") && !me.types.includes("artifact") && !me.colors.includes("B")) return false;
    if (it.kws.has("intimidate") && !me.types.includes("artifact") && !me.colors.some((c) => it.colors.includes(c))) return false;
    return !this.shieldedFrom(attacker, id);
  }
  /** What each attacker aimed at this player costs its controller (Propaganda). */
  attackTax(defender: Seat): number {
    return this.on("attackTax").reduce((sum, e) => (e.you === defender ? sum + this.amount(e.st.n, this.plain(e.you, e.id)) : sum), 0);
  }
  /** Whether something keeps this creature from attacking that player at all. */
  barred(id: number, defender: Seat): boolean {
    return this.on("cant").some((e) => e.st.what === "attackYou" && e.you === defender && this.reaches(e.st.to, e.id, e.you, id));
  }
  mustAttack(id: number): boolean {
    return (this.s.objs[id].goadedBy?.length ?? 0) > 0 || this.on("mustAttack").some((e) => this.reaches(e.st.to, e.id, e.you, id));
  }

  private *combat(seat: Seat): Flow {
    const s = this.s;
    s.attacks = [];
    s.combats++;
    this.to("combat");
    this.emit({ on: "combat", player: seat });
    yield* this.round();
    if (this.finished(seat)) return;

    this.to("attackers");
    yield* this.declareAttacks(seat);
    if (s.attacks.length > 0) {
      yield* this.round();
      if (this.finished(seat)) return;
      this.to("blockers");
      yield* this.declareBlocks(seat);
      yield* this.round();
      if (this.finished(seat)) return;
      const strikers = [...s.attacks.map((a) => a.id), ...s.attacks.flatMap((a) => a.blockers)].filter((id) => this.has(id, "first strike") || this.has(id, "double strike"));
      if (strikers.length > 0) {
        this.to("firstDamage");
        this.strike(true, new Set(strikers));
        yield* this.round();
        if (this.finished(seat)) return;
      }
      this.to("damage");
      this.strike(false, new Set(strikers));
      yield* this.round();
      if (this.finished(seat)) return;
    }
    this.to("combatEnd");
    this.emit({ on: "combatEnd", player: seat });
    this.due("combatEnd");
    yield* this.round();
    s.attacks = [];
    this.touch();
  }

  private *declareAttacks(seat: Seat): Flow {
    const s = this.s;
    const able = this.field(seat).filter((id) => this.canAttack(id));
    if (able.length === 0 || this.opponents(seat).length === 0) return;
    const must = able.filter((id) => this.mustAttack(id));
    const kept = this.on("cant").some((e) => e.st.what === "attackYou") ? Object.fromEntries(able.map((id) => [id, this.opponents(seat).filter((p) => this.barred(id, p))])) : undefined;
    const ans = yield { ask: "attack", seat, able, must, ...(kept ? { barred: kept } : {}) };
    const wanted = "attacks" in ans ? ans.attacks : [];
    const declared = new Map<number, Attack>();
    const others = this.opponents(seat);
    for (const w of wanted) {
      if (!able.includes(w.id) || !others.includes(w.to) || this.barred(w.id, w.to)) continue;
      const walker = w.walker !== undefined && s.objs[w.walker].zone === "battlefield" && s.objs[w.walker].controller === w.to && this.is(w.walker, "planeswalker") ? w.walker : undefined;
      declared.set(w.id, { id: w.id, to: w.to, walker, blockers: [] });
    }
    // Goaded creatures attack someone else if they can (rule 701.15b).
    for (const id of must) {
      const goaders = s.objs[id].goadedBy ?? [];
      const open = others.filter((p) => !goaders.includes(p) && this.attackTax(p) === 0 && !this.barred(id, p));
      const at = declared.get(id);
      const last = open[0] ?? others.find((p) => this.attackTax(p) === 0 && !this.barred(id, p));
      if (!at && last !== undefined) declared.set(id, { id, to: last, blockers: [] });
      else if (at && goaders.includes(at.to) && open.length > 0) declared.set(id, { id, to: open[0], blockers: [] });
    }
    // Taxes are paid now or the creature stays home.
    for (const to of others) {
      const tax = this.attackTax(to);
      const group = [...declared.values()].filter((a) => a.to === to);
      if (tax === 0 || group.length === 0) continue;
      let n = group.length;
      while (n > 0 && !this.plan(seat, { generic: tax * n, pips: [], x: 0 })) n--;
      for (const a of group.slice(n)) declared.delete(a.id);
      if (n > 0) {
        this.log("act", `${this.who(seat)} pays ${tax * n} to attack ${this.who(to)}`, seat);
        yield* this.spend(seat, { generic: tax * n, pips: [], x: 0 });
      }
    }
    s.attacks = [...declared.values()];
    if (s.attacks.length === 0) return;
    s.players[seat].turn.attacked = true;
    for (const a of s.attacks) {
      s.objs[a.id].attackedTurn = s.turn;
      if (!this.has(a.id, "vigilance")) this.setTapped(a.id, true);
    }
    this.touch();
    for (const to of others) {
      const group = s.attacks.filter((a) => a.to === to);
      if (group.length > 0) this.log("act", `${this.who(seat)} attacks ${this.who(to)} with ${group.length > 6 ? `${group.length} creatures` : group.map((a) => this.name(a.id)).join(", ")}`, seat, group.slice(0, 6).map((a) => a.id));
    }
    const attacks = [...s.attacks];
    this.together(() => {
      this.emit({ on: "attackers", player: seat, to: attacks[0].to, objs: attacks.map((a) => a.id), n: attacks.length });
      for (const a of attacks) this.emit({ on: "attacks", obj: a.id, player: seat, to: a.to });
    });
  }

  private *declareBlocks(seat: Seat): Flow {
    const s = this.s;
    for (const p of this.apnap()) {
      if (p === seat) continue;
      const coming = s.attacks.filter((a) => a.to === p).map((a) => a.id);
      if (coming.length === 0) continue;
      const able = this.field(p).filter((id) => coming.some((a) => this.canBlock(id, a)));
      if (able.length === 0) continue;
      const pairs = Object.fromEntries(able.map((id) => [id, coming.filter((a) => this.canBlock(id, a))]));
      const ans = yield { ask: "block", seat: p, attackers: coming, able, pairs };
      const used = new Set<number>();
      for (const b of "blocks" in ans ? ans.blocks : []) {
        const a = s.attacks.find((x) => x.id === b.attacker && x.to === p);
        if (!a || used.has(b.blocker) || !able.includes(b.blocker) || !this.canBlock(b.blocker, b.attacker)) continue;
        used.add(b.blocker);
        a.blockers.push(b.blocker);
      }
    }
    for (const a of s.attacks) {
      // Menace needs two (rule 702.111b); some can be blocked by only one.
      if (a.blockers.length === 1 && this.has(a.id, "menace")) a.blockers = [];
      if (a.blockers.length > 1 && this.on("cant").some((e) => e.st.what === "beBlockedByMore" && this.reaches(e.st.to, e.id, e.you, a.id))) a.blockers = a.blockers.slice(0, 1);
      if (a.blockers.length > 0) a.blocked = true;
    }
    this.touch();
    const list = [...s.attacks];
    this.together(() => {
      for (const a of list) {
        for (const b of a.blockers) this.emit({ on: "blocks", obj: b, player: s.objs[b].controller, to: seat });
        this.emit({ on: a.blocked ? "blocked" : "unblocked", obj: a.id, player: seat, to: a.to });
      }
    });
    for (const a of list) if (a.blockers.length > 0) this.log("act", `${a.blockers.map((b) => this.name(b)).join(", ")} block${a.blockers.length > 1 ? "" : "s"} ${this.name(a.id)}`, a.to, [a.id, ...a.blockers]);
  }

  /** Combat damage, all at once (rule 510.2). */
  private strike(first: boolean, strikers: Set<number>) {
    const s = this.s;
    const hits: Hit[] = [];
    const deals = (id: number) => (first ? this.has(id, "first strike") || this.has(id, "double strike") : !strikers.has(id) || this.has(id, "double strike") || !(this.has(id, "first strike") || this.has(id, "double strike")));
    for (const a of s.attacks) {
      if (s.objs[a.id].zone !== "battlefield") continue;
      const look = this.look(a.id);
      const force = this.force(a.id);
      if (deals(a.id) && force > 0) {
        const walker = a.walker !== undefined && s.objs[a.walker].zone === "battlefield" ? a.walker : undefined;
        const face = (n: number) => hits.push({ source: a.id, look, to: walker !== undefined ? { id: walker } : { seat: a.to }, n, combat: true });
        if (!a.blocked) {
          if (a.walker === undefined || walker !== undefined) face(force);
        } else {
          let left = force;
          for (const [i, b] of a.blockers.entries()) {
            const lb = this.look(b);
            const lethal = look.kws.has("deathtouch") ? 1 : Math.max(0, lb.toughness - s.objs[b].damage);
            const last = i === a.blockers.length - 1;
            const n = last && !look.kws.has("trample") ? left : Math.min(left, lethal);
            if (n > 0) hits.push({ source: a.id, look, to: { id: b }, n, combat: true });
            left -= n;
          }
          if (left > 0 && look.kws.has("trample")) face(left);
        }
      }
      for (const b of a.blockers) {
        const lb = this.look(b);
        if (deals(b) && this.force(b) > 0) hits.push({ source: b, look: lb, to: { id: a.id }, n: this.force(b), combat: true });
      }
    }
    if (hits.length > 0) this.hurt(hits);
  }

  // --- By hand -----------------------------------------------------------------------------------

  /** What a player does to the table themself, for cards the engine can't carry out. */
  private *manual(seat: Seat, op: Manual): Flow {
    const s = this.s;
    const names = (ids: number[]) => ids.slice(0, 4).map((id) => this.name(id)).join(", ");
    const said = (text: string, ids: number[] = []) => this.log("hand", `By hand: ${text}`, seat, ids.slice(0, 4));
    switch (op.m) {
      case "move": {
        if (op.to === "battlefield") {
          yield* this.enter(op.ids, { controller: op.seat ?? seat });
          said(`${names(op.ids)} onto the battlefield`, op.ids);
        } else if (op.to !== "stack") {
          for (const id of op.ids) {
            const on = s.stack.find((i) => i.kind === "spell" && i.source === id);
            if (on) s.stack.splice(s.stack.indexOf(on), 1);
            this.move(id, op.to, op.pos);
          }
          said(`${op.to === "library" || op.to === "hand" ? `${op.ids.length} card${op.ids.length > 1 ? "s" : ""}` : names(op.ids)} to ${op.to === "library" ? `the ${op.pos ?? "top"} of the library` : op.to}`, op.to === "library" || op.to === "hand" ? [] : op.ids);
        }
        return;
      }
      case "tap":
        for (const id of op.ids) this.setTapped(id, op.tapped);
        return;
      case "counters":
        if (op.n > 0) {
          s.objs[op.id].counters[op.kind] = (s.objs[op.id].counters[op.kind] ?? 0) + op.n;
          this.touch();
        } else this.removeCounters(op.id, op.kind, -op.n);
        said(`${op.n > 0 ? "+" : ""}${op.n} ${op.kind} on ${this.name(op.id)}`, [op.id]);
        return;
      case "life":
        s.players[op.seat].life += op.n;
        this.touch();
        said(`${this.who(op.seat)}'s life ${op.n > 0 ? "+" : ""}${op.n} (${s.players[op.seat].life})`);
        return;
      case "poison":
        s.players[op.seat].poison = Math.max(0, s.players[op.seat].poison + op.n);
        said(`${this.who(op.seat)} has ${s.players[op.seat].poison} poison`);
        return;
      case "draw":
        this.draw(op.seat, op.n);
        said(`${this.who(op.seat)} draws ${op.n}`);
        return;
      case "mill":
        this.mill(op.seat, op.n);
        return;
      case "scry":
        yield* this.scry(seat, op.n);
        return;
      case "shuffle":
        this.shuffle(op.seat);
        said(`${this.who(op.seat)} shuffles`);
        return;
      case "token":
        yield* this.tokens(op.seat, op.token, op.n, this.plain(seat, 1));
        return;
      case "copy":
        yield* this.tokensOf(seat, s.objs[op.id].def, op.n);
        return;
      case "control":
        this.setControl(op.id, op.seat);
        said(`${this.who(op.seat)} controls ${this.name(op.id)}`, [op.id]);
        return;
      case "attach":
        if (op.to === null) delete s.objs[op.id].attached;
        else s.objs[op.id].attached = op.to;
        this.touch();
        return;
      case "pt":
        this.addMod(op.id, { p: op.p, t: op.t, until: op.lasting ? "ever" : "end" });
        said(`${this.name(op.id)} gets ${op.p >= 0 ? "+" : ""}${op.p}/${op.t >= 0 ? "+" : ""}${op.t}`, [op.id]);
        return;
      case "kw":
        this.addMod(op.id, { kws: [op.kw], until: op.lasting ? "ever" : "end" });
        said(`${this.name(op.id)} gains ${op.kw}`, [op.id]);
        return;
      case "note":
        if (op.text) s.objs[op.id].note = op.text;
        else delete s.objs[op.id].note;
        return;
      case "mana":
        for (const [m, n] of Object.entries(op.add)) s.players[seat].pool[m as Mana] = Math.max(0, s.players[seat].pool[m as Mana] + (n ?? 0));
        return;
      case "monarch":
        this.crown(op.seat);
        return;
      case "counterStack":
        this.counter(op.id);
        return;
      case "toStack": {
        const o = s.objs[op.id];
        const name = this.name(op.id);
        const effects: Effect[] = [{ k: "byHand", text: op.text }];
        s.stack.push({ id: s.nextId++, kind: "activated", controller: seat, source: op.id, zcc: o.zcc, def: o.def, name, text: op.text, effects, specs: [], targets: [], x: 0, kicked: 0 });
        this.log("stack", `${this.who(seat)} puts an ability of ${name} on the stack: ${op.text}`, seat, [op.id]);
        this.touch();
        return;
      }
      case "search":
        yield* this.run([{ k: "search", who: "you", f: {}, n: 1, to: op.to, tapped: op.tapped }], this.plain(seat, s.players[seat].library[0] ?? 1));
        return;
    }
  }
}
