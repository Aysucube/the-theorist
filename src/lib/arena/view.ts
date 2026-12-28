// What the table screen draws: the engine's state as plain data, from your seat.
// Built fresh after every change, so components never read a game that's moving.
import { definition } from "./card";
import type { Game } from "./game";
import { roomsOf } from "./dungeons";
import type { Action, Color, Mana, Seat, StackItem, Step, Zone } from "./types";

/** Something you could do with a card right now. */
export interface Play {
  action: Action;
  label: string;
  /** Only taps it for mana: offered, but not worth pointing out. */
  mana?: true;
}

export interface CardView {
  id: number;
  /** Identical ones drawn as one pile (tokens, basic lands), this one included. */
  ids: number[];
  def: string;
  name: string;
  image?: string;
  typeLine: string;
  manaCost: string;
  text: string;
  colors: Color[];
  owner: Seat;
  controller: Seat;
  zone: Zone;
  row: "creature" | "land" | "other";
  tapped: boolean;
  /** Can't attack or tap yet. */
  sick: boolean;
  token: boolean;
  commander: boolean;
  faceDown: boolean;
  power?: number;
  toughness?: number;
  /** Bigger or smaller than printed. */
  grown?: "up" | "down";
  damage: number;
  loyalty?: number;
  counters: { kind: string; n: number }[];
  /** Keywords worth a badge. */
  keywords: string[];
  note?: string;
  attachments: CardView[];
  attacking?: { to: Seat; walker?: number };
  blocking?: number;
  goaded: boolean;
  ringBearer: boolean;
  /** Lines of its text you carry out yourself. */
  unread: string[];
  plays: Play[];
}

export interface SeatView {
  seat: Seat;
  name: string;
  deckName: string;
  you: boolean;
  colors: Color[];
  /** Its commander's picture, for the seat's portrait. */
  portrait?: string;
  life: number;
  poison: number;
  marks: { kind: string; n: number }[];
  ring: number;
  room?: string;
  hand: number;
  library: number;
  graveyard: CardView[];
  exile: CardView[];
  command: CardView[];
  /** Combat damage taken from each commander: 21 from one is a loss. */
  commanderDamage: { name: string; by: Seat; n: number }[];
  pool: { mana: Mana; n: number }[];
  monarch: boolean;
  initiative: boolean;
  active: boolean;
  lost: boolean;
  lostHow?: string;
  creatures: CardView[];
  others: CardView[];
  lands: CardView[];
  landsUntapped: number;
}

export interface StackView {
  id: number;
  source: number;
  def: string;
  name: string;
  image?: string;
  kind: StackItem["kind"];
  controller: Seat;
  text: string;
  x: number;
  targets: { label: string; obj?: number; player?: Seat; stack?: number }[];
}

export interface TableView {
  turn: number;
  active: Seat;
  step: Step;
  seats: SeatView[];
  /** Your hand. */
  hand: CardView[];
  /** The top of your library, when something lets you see it. */
  top?: CardView;
  /** Top first: the first one resolves next. */
  stack: StackView[];
  night?: boolean;
  over: boolean;
  winner: Seat | null;
}

const BADGES = ["flying", "first strike", "double strike", "deathtouch", "hexproof", "shroud", "indestructible", "lifelink", "menace", "reach", "trample", "vigilance", "haste", "defender", "infect", "wither", "toxic", "ward", "protection", "skulk", "shadow", "fear", "intimidate", "horsemanship", "saddled"];

const ALT_WORDS: Record<string, string> = {
  flashback: "Cast with flashback", overload: "Cast overloaded", evoke: "Evoke it", free: "Cast without paying its mana cost", escape: "Escape", foretell: "Cast it foretold", dash: "Dash", blitz: "Blitz", warp: "Warp", spectacle: "Cast for its spectacle cost", disturb: "Cast with disturb", faceDown: "Cast face down ({3})",
};

/** Any cards at all as the screen shows them, wherever they are: a library being searched, a graveyard's targets. */
export const cardsOf = (g: Game, you: Seat, ids: number[]): CardView[] => ids.map(cardMaker(g, new Map(), you));

function cardMaker(g: Game, plays: Map<number, Play[]>, you: Seat): (id: number) => CardView {
  const s = g.s;
  const blocks = new Map(s.attacks.flatMap((a) => a.blockers.map((b) => [b, a.id] as const)));
  const under = new Map<number, number[]>();
  for (const id of s.battlefield) {
    const on = s.objs[id].attached;
    if (on !== undefined && s.objs[on]?.zone === "battlefield") under.set(on, [...(under.get(on) ?? []), id]);
  }

  const card = (id: number): CardView => {
    const o = s.objs[id];
    // You may look at your own face-down cards (rule 708.5).
    const def = definition(o.faceDown && o.controller === you && o.printed ? o.printed : o.def);
    const played = o.zone === "battlefield";
    const look = played ? g.look(id) : undefined;
    const types = look?.types ?? def.types;
    const creature = types.includes("creature");
    const attack = s.attacks.find((a) => a.id === id);
    const base = (def.power ?? 0) + (def.toughness ?? 0);
    const now = look ? look.power + look.toughness : base;
    return {
      id, ids: [id], def: o.def, name: look?.name ?? def.name, image: def.image, typeLine: def.typeLine, manaCost: def.manaCost, text: def.text, colors: look?.colors ?? def.colors,
      owner: o.owner, controller: o.controller, zone: o.zone, row: creature ? "creature" : types.includes("land") ? "land" : "other",
      tapped: o.tapped, sick: played && creature && g.sick(id), token: Boolean(o.token), commander: Boolean(o.commander), faceDown: Boolean(o.faceDown),
      ...(creature || (!look && def.power !== undefined) ? { power: look?.power ?? def.power, toughness: look?.toughness ?? def.toughness } : {}),
      grown: look && creature && now !== base ? (now > base ? "up" : "down") : undefined,
      damage: o.damage, loyalty: types.includes("planeswalker") ? (played ? (o.counters.loyalty ?? 0) : def.loyalty) : undefined,
      counters: Object.entries(o.counters).flatMap(([kind, n]) => (n > 0 && kind !== "loyalty" ? [{ kind, n }] : [])),
      keywords: look ? BADGES.filter((k) => [...look.kws].some((x) => x === k || x.startsWith(`${k} `))) : [],
      note: o.note, attachments: (under.get(id) ?? []).map(card),
      attacking: attack && { to: attack.to, walker: attack.walker }, blocking: blocks.get(id),
      goaded: (o.goadedBy?.length ?? 0) > 0, ringBearer: Boolean(o.ringBearer), unread: def.unread, plays: plays.get(id) ?? [],
    };
  };
  return card;
}

/** Where every card is ("2:graveyard"), so the screen can show one flying from where it was. */
export function placesOf(g: Game): Map<number, string> {
  const out = new Map<number, string>();
  for (const p of g.s.players) for (const zone of ["library", "hand", "graveyard", "exile", "command"] as const) for (const id of p[zone]) out.set(id, `${p.seat}:${zone}`);
  for (const id of g.s.battlefield) out.set(id, `${g.s.objs[id].controller}:battlefield`);
  for (const item of g.s.stack) if (item.kind === "spell") out.set(item.source, "stack");
  return out;
}

export function viewOf(g: Game, you: Seat): TableView {
  const s = g.s;
  const card = cardMaker(g, playsOf(g, you), you);
  const seats = s.players.map((p): SeatView => {
    const field = s.battlefield.filter((id) => s.objs[id].controller === p.seat && !s.objs[id].phased && !hosted(g, id)).map(card);
    const row = (kind: CardView["row"]) => piles(field.filter((c) => c.row === kind));
    const lands = row("land");
    const leader = [...p.command, ...Object.keys(s.objs).map(Number)].find((id) => s.objs[id].commander && s.objs[id].owner === p.seat);
    const room = p.room && roomsOf(p.room.dungeon)?.[p.room.room];
    return {
      seat: p.seat, name: p.name, deckName: p.deckName, you: p.seat === you, colors: p.colors, portrait: leader !== undefined ? definition(s.objs[leader].printed ?? s.objs[leader].def).image : undefined,
      life: p.life, poison: p.poison, marks: Object.entries(p.marks).flatMap(([kind, n]) => (n > 0 ? [{ kind, n }] : [])), ring: p.ring, room: room ? `${p.room!.dungeon}: ${room.name}` : undefined,
      hand: p.hand.length, library: p.library.length, graveyard: p.graveyard.map(card), exile: p.exile.map(card), command: p.command.map(card),
      commanderDamage: Object.entries(p.commanderDamage).flatMap(([id, n]) => (n > 0 ? [{ name: g.name(Number(id)), by: s.objs[Number(id)].owner, n }] : [])),
      pool: (Object.entries(p.pool) as [Mana, number][]).flatMap(([mana, n]) => (n > 0 ? [{ mana, n }] : [])),
      monarch: s.monarch === p.seat, initiative: s.initiative === p.seat, active: s.active === p.seat, lost: p.lost, lostHow: p.lostHow,
      creatures: row("creature"), others: row("other"), lands, landsUntapped: lands.reduce((n, c) => n + (c.tapped ? 0 : c.ids.length), 0),
    };
  });

  const me = s.players[you];
  const top = me.library[0];
  return {
    turn: s.turn, active: s.active, step: s.step, seats, hand: me.lost ? [] : me.hand.map(card), top: top !== undefined && g.on("playTop").some((e) => e.you === you) ? card(top) : undefined,
    stack: [...s.stack].reverse().map((i) => stackItem(g, i)), night: s.night, over: s.over, winner: s.winner,
  };
}

/** Attached to something, so it's drawn under that instead. */
function hosted(g: Game, id: number): boolean {
  const on = g.s.objs[id].attached;
  return on !== undefined && g.s.objs[on]?.zone === "battlefield";
}

/** Puts identical cards together, as long as nothing sets one apart. */
export function piles(cards: CardView[]): CardView[] {
  const out: CardView[] = [];
  const at = new Map<string, CardView>();
  for (const c of cards) {
    const alone = c.attachments.length > 0 || c.commander || c.attacking || c.blocking !== undefined || c.damage > 0 || c.note || c.faceDown || !(c.token || c.row === "land");
    const key = [c.def, c.name, c.tapped, c.sick, c.power, c.toughness, c.goaded, c.keywords.join(), c.counters.map((x) => `${x.kind}${x.n}`).join()].join("|");
    const pile = alone ? undefined : at.get(key);
    if (pile) pile.ids.push(c.id);
    else {
      const next = { ...c, ids: [c.id] };
      if (!alone) at.set(key, next);
      out.push(next);
    }
  }
  return out;
}

function stackItem(g: Game, item: StackItem): StackView {
  const def = definition(item.def);
  return {
    id: item.id, source: item.source, def: item.def, name: item.name, image: def.image, kind: item.kind, controller: item.controller, text: item.kind === "spell" ? def.text.replace(/~/g, def.name) : item.text, x: item.x,
    targets: item.targets.flat().map((t) =>
      "player" in t ? { label: g.who(t.player), player: t.player } : "stack" in t ? { label: g.s.stack.find((i) => i.id === t.stack)?.name ?? "a spell that's gone", stack: t.stack } : { label: g.known(t.obj).name, obj: t.obj },
    ),
  };
}

/** Everything you could do with each card, if you have priority. */
function playsOf(g: Game, you: Seat): Map<number, Play[]> {
  const out = new Map<number, Play[]>();
  if (g.s.priority !== you) return out;
  const add = (id: number, play: Play) => out.set(id, [...(out.get(id) ?? []), play]);
  for (const action of g.actions(you)) {
    if (action.do === "land") add(action.id, { action, label: action.back ? `Play ${g.def(action.id).back?.name ?? "the back"} as a land` : "Play this land" });
    else if (action.do === "cast") {
      const half = action.alt === "back" ? g.halfOf(action.id) : undefined;
      add(action.id, { action, label: half ? `Cast ${half.name} ${half.manaCost}`.trim() : action.alt ? (ALT_WORDS[action.alt] ?? "Cast it another way") : `Cast ${g.def(action.id).half ? `${g.def(action.id).name} ` : ""}${costText(g, you, action.id)}`.trim() });
    } else if (action.do === "activate") add(action.id, { action, label: abilityText(g, action.id, action.ability) });
  }
  for (const id of g.field(you)) {
    for (const [ability, a] of g.look(id).abilities.entries()) {
      if (a.t !== "activated" || !a.mana || !a.costs.every((c) => g.canPayPart(you, id, c))) continue;
      const colors = [...new Set(g.manaUnits(id, a).flat())];
      if (colors.length > 5 || colors.length === 0) add(id, { action: { do: "mana", id, ability }, label: abilityText(g, id, ability), mana: true });
      else for (const color of colors) add(id, { action: { do: "mana", id, ability, color }, label: `Tap for {${color}}`, mana: true });
    }
  }
  return out;
}

const abilityText = (g: Game, id: number, ability: number) => (g.look(id).abilities[ability]?.text ?? "Use its ability").replace(/~/g, g.name(id));

/** What it costs right now, taxes and discounts counted. */
function costText(g: Game, you: Seat, id: number): string {
  const cost = g.castCost(you, id);
  const pips = cost.pips.map((p) => `{${[...p.of, ...(p.life ? ["P"] : [])].join("/")}}`).join("");
  return `${"{X}".repeat(cost.x)}${cost.generic > 0 || (pips === "" && cost.x === 0) ? `{${cost.generic}}` : ""}${pips}`;
}

