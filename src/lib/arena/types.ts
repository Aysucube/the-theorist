// The battle arena's vocabulary: what a card does once its rules text has been
// read (card.ts), and the state of a game (game.ts). Everything here is plain
// data, so a game can be saved, replayed and tested without a page.

export type Color = "W" | "U" | "B" | "R" | "G";
export type Mana = Color | "C";
export const COLORS: Color[] = ["W", "U", "B", "R", "G"];

/** A seat at the table: 0 is the person playing, 1–3 the computer's. */
export type Seat = number;

/** One colored symbol in a cost: the mana that pays it, and whether 2 life can instead. */
export interface Pip {
  of: Mana[];
  life?: boolean;
}

export interface ManaCost {
  generic: number;
  pips: Pip[];
  /** How many {X} it has. */
  x: number;
}

// --- What cards say -----------------------------------------------------------------

/** Something with a number: "two", "X", "the number of Elves you control". */
export type Amount =
  | number
  | { a: "x" }
  /** "that much", "that many": the number in the event that triggered it, or from the step before. */
  | { a: "that" }
  | { a: "count"; f: Filter; zone?: Zone; who?: Who }
  | { a: "stat"; stat: "power" | "toughness" | "cmc"; of: Ref }
  | { a: "counters"; of: Ref; kind: string }
  | { a: "greatest" | "total"; stat: "power" | "toughness" | "cmc"; f: Filter }
  | { a: "cards"; zone: "hand" | "graveyard" | "library"; who: Who }
  | { a: "life"; who: Who }
  | { a: "turn"; what: "spells" | "drawn" | "gained" | "lost" | "died" | "lands" | "left" | "discarded" | "descended" | "binned"; who: Who; /** The one player it's highest for, not all of them together. */ most?: true }
  | { a: "opponents" }
  /** Counters a player has: energy, experience, rad. */
  | { a: "mark"; kind: string; who: Who }
  /** Spells cast in the turn before: in all, or the most by one player. */
  | { a: "lastTurn"; most?: true }
  /** Dungeons completed. */
  | { a: "dungeons" }
  /** Combat phases so far this turn, this one included. */
  | { a: "combats" }
  /** Spells of a kind you've cast this turn. */
  | { a: "cast"; f: Filter }
  /** Mana spent on the spell being talked about. */
  | { a: "spent" }
  /** Times it was kicked. */
  | { a: "kicked" }
  /** Colors in your commanders' color identity. */
  | { a: "identity" }
  /** Devotion to the color you have the most of. */
  | { a: "bestDevotion" }
  | { a: "devotion"; colors: Color[] }
  | { a: "colors"; f: Filter; /** Of this one thing instead. */ of?: Ref }
  /** Card types among these: one card can add several. */
  | { a: "kinds"; of: Ref }
  /** Counters on everything matching, together. */
  | { a: "among"; kind: string; f: Filter }
  /** How many times this ability has resolved this turn, this time included. */
  | { a: "resolved" }
  /** Auras or Equipment on this. */
  | { a: "worn"; sub: string }
  /** How far apart its power and toughness are. */
  | { a: "gap"; of: Ref }
  /** Mana still unspent. */
  | { a: "floating"; m?: Mana }
  | { a: "math"; op: "+" | "*" | "half" | "halfup"; l: Amount; r: number };

export interface Compare {
  op: "<=" | ">=" | "=";
  n: Amount;
}

/** Which cards or permanents something is about: "nontoken Elves you control with power 2 or less". */
export interface Filter {
  /** Matches any of these instead ("artifact or enchantment"), on top of the rest. */
  any?: Filter[];
  /** Has all of these types or supertypes. */
  types?: string[];
  /** Has none of these: types, supertypes, colors, subtypes or "token". */
  not?: string[];
  /** Has one of these subtypes. */
  subs?: string[];
  colors?: Color[];
  colorless?: true;
  multicolored?: true;
  who?: Who;
  other?: true;
  tapped?: boolean;
  attacking?: true;
  /** Attacking and not blocked. */
  unblocked?: true;
  blocking?: true;
  /** Blocking the thing being talked about. */
  blocks?: true;
  token?: true;
  commander?: true;
  cmc?: Compare;
  power?: Compare;
  toughness?: Compare;
  kw?: string;
  /** Has any of these keywords. */
  kws?: string[];
  noKw?: string;
  /** Has an Equipment on it, an Aura of yours, or either of those or a counter (rule 700.9). */
  fitted?: "equipped" | "enchanted" | "modified" | "either";
  /** Has a counter of this kind ("any" for any). */
  counter?: string;
  chosen?: "type" | "color" | "notType";
  /** Shares a creature type with the thing being talked about. */
  shares?: true;
  named?: string;
  /** Dealt damage, entered, or attacked this turn. */
  thisTurn?: "entered" | "attacked" | "damaged" | "milled";
  /** {X} in its mana cost. */
  hasX?: true;
  /** Its printed power, before anything else. */
  basePower?: Compare;
  /** Toughness greater than its power. */
  bulky?: true;
  /** Yours by ownership, or someone else's than whoever has it now. */
  owned?: "you" | "other";
  /** Their Ring-bearer. */
  bearer?: true;
  /** Power greater than its base power. */
  boosted?: true;
  /** Was dealt damage this turn by the thing being talked about. */
  hurtBy?: true;
  kicked?: true;
  /** Was cast, or entered, from somewhere other than the hand. */
  notFromHand?: true;
}

/** Players: "each opponent", "target player", "that player", "its controller"... */
export type Who =
  | "you"
  | "opps"
  | "each"
  | "others"
  /** The player the triggering event was about, or named in the step before. */
  | "that"
  | "active"
  /** The player being attacked. */
  | "defending"
  | { target: number }
  | { controllerOf: Ref }
  | { ownerOf: Ref };

/** Cards and permanents something points at. */
export type Ref =
  | { r: "target"; i: number }
  | { r: "self" }
  /** What the triggering event was about ("that creature"). */
  | { r: "that" }
  /** What the step before touched ("it", "those tokens"). */
  | { r: "it" }
  /** The creature this Aura or Equipment is on. */
  | { r: "host" }
  /** What was given up to pay for it ("the sacrificed creature"). */
  | { r: "paid" }
  | { r: "all"; f: Filter; zone?: Zone; who?: Who }
  /** Chosen as it resolves, without targeting: "a creature you control". */
  | { r: "choose"; f: Filter; n: Amount; upTo?: true; zone?: Zone; who?: Who };

export interface TokenSpec {
  name: string;
  types: string[];
  subs: string[];
  colors: Color[];
  power?: Amount;
  toughness?: Amount;
  keywords: string[];
  /** Its rules text, for tokens that do something ("Sacrifice this token: Draw a card."). */
  text?: string;
  legendary?: true;
}

/** What's different about a copy: "except it's a 4/4 black Zombie". */
export interface Except {
  p?: number;
  t?: number;
  types?: string[];
  subs?: string[];
  colors?: Color[];
  kws?: string[];
  abilities?: Ability[];
  /** It's only what's said, not that as well. */
  only?: true;
  notLegendary?: true;
}

export type SearchTo = "hand" | "battlefield" | "graveyard" | "top" | "exile";

export type Effect =
  | { k: "draw"; who: Who; n: Amount }
  | { k: "discard"; who: Who; n: Amount | "hand"; random?: true; upTo?: true }
  | { k: "life"; who: Who; n: Amount; lose?: true }
  | { k: "setLife"; who: Who; n: Amount }
  | { k: "damage"; n: Amount; to: Ref | { p: Who }; from?: Ref; divided?: true }
  | { k: "destroy"; what: Ref }
  | { k: "exile"; what: Ref; until?: "leaves" | "end" }
  | { k: "bounce"; what: Ref; to: "hand" | "top" | "bottom" | "shuffle" }
  | { k: "counterSpell"; what: Ref; unless?: Amount | string; exile?: true }
  | { k: "token"; who: Who; n: Amount; token: TokenSpec; tapped?: true; attacking?: true }
  | { k: "copyToken"; who: Who; n: Amount; of: Ref; haste?: true; until?: "end"; tapped?: true; attacking?: true; except?: Except }
  | { k: "counters"; on: Ref; kind: string; n: Amount }
  | { k: "removeCounters"; on: Ref; kind: string; n: Amount }
  | { k: "doubleCounters"; on: Ref; kind: string }
  | { k: "pump"; what: Ref; p: Amount; t: Amount; kws: string[]; lasting?: true; lose?: string[] }
  | { k: "setPT"; what: Ref; p: Amount; t: Amount; types?: string[]; subs?: string[]; kws?: string[]; lasting?: true }
  | { k: "cant"; what: Ref; do: "block" | "beBlocked" | "attack" | "untap"; until?: "next" }
  | { k: "search"; who: Who; f: Filter; n: Amount; to: SearchTo; tapped?: true; rest?: SearchTo; zones?: ("library" | "graveyard")[] }
  | { k: "mill"; who: Who; n: Amount }
  | { k: "scry"; n: Amount; surveil?: true }
  /** Look at the top cards, take some, put the rest away. */
  | { k: "dig"; n: Amount; take: Amount; f?: Filter; to: SearchTo; rest: "bottom" | "graveyard" | "top" | "hand"; tapped?: true; upTo?: true; attacking?: true; /** One of each card type rather than any of them. */ each?: "type"; /** Then some of what's left, somewhere else. */ also?: { f?: Filter; take: number; to: SearchTo; tapped?: true } }
  /** Take cards from a graveyard (untargeted, or the targets). */
  | { k: "return"; what: Ref; to: SearchTo; tapped?: true; control?: Who; haste?: true; until?: "end"; flip?: true; attacking?: true; counters?: { kind: string; n: Amount } }
  | { k: "returnChoose"; who: Who; f: Filter; n: Amount; to: SearchTo; tapped?: true }
  | { k: "putFromHand"; who: Who; f: Filter; n: Amount; tapped?: true; attacking?: true }
  | { k: "sacrifice"; who: Who; f: Filter; n: Amount; upTo?: true }
  | { k: "sacrificeIt"; what: Ref }
  | { k: "tap"; what: Ref; untap?: true; stun?: true }
  | { k: "chooseTap"; f: Filter; n: Amount; untap?: true }
  /** Each unit is one mana and the kinds it can be; `from` narrows "any color" to what the table allows. */
  | { k: "mana"; who: Who; units: Mana[][]; n?: Amount; from?: "identity" | "lands" | "oppLands" | "chosen" | "devotion"; oneColor?: true; /** Stays until the end of combat (firebending). */ lasts?: true }
  | { k: "extraTurn"; who: Who }
  | { k: "extraCombat" }
  /** `to` is who gets it, when that isn't you. */
  | { k: "control"; what: Ref; until?: "end"; untap?: true; haste?: true; to?: Who }
  | { k: "fight"; a: Ref; b: Ref }
  | { k: "proliferate" }
  /** Change what a spell or ability on the stack is aimed at. */
  | { k: "retarget"; what: Ref }
  /** Look at the top cards and put them back in any order. */
  | { k: "arrange"; n: Amount }
  | { k: "peek"; who: Who }
  | { k: "phase"; what: Ref }
  /** "You gain protection from everything until your next turn." */
  | { k: "shield"; who: Who }
  | { k: "gainAbility"; what: Ref; abilities: Ability[]; until?: "end" }
  | { k: "cumulative"; cost: ManaCost }
  | { k: "hideaway"; n: number }
  | { k: "playHeld" }
  /** `spread`: one copy for each other creature of yours it could target. */
  | { k: "copySpell"; what: Ref; n: Amount; spread?: true }
  | { k: "win"; who: Who }
  | { k: "loseGame"; who: Who }
  | { k: "poison"; who: Who; n: Amount }
  | { k: "extraLand"; n: number }
  /** Exile the top cards; they may be played this turn. */
  | { k: "impulse"; n: Amount; until: "turn" | "next" | "ever" | "no"; from?: Who; free?: true; /** Nobody sees what it was but whoever exiled it. */ hidden?: true }
  /** Cast some of the cards just exiled or milled, now, for nothing. */
  | { k: "castFree"; n: Amount; f?: Filter; hand?: true }
  | { k: "shuffle"; who: Who }
  | { k: "sun"; night: boolean }
  /** A card already somewhere else (a graveyard, exile) may be played for a while. */
  | { k: "mayPlay"; what: Ref; until: "turn" | "next" | "ever"; free?: true }
  | { k: "emblem"; text: string }
  | { k: "connive"; what: Ref; n: Amount }
  | { k: "explore"; what: Ref }
  /** Doubles power (and toughness) until end of turn. */
  | { k: "double"; what: Ref; both?: true }
  /** Your spells may be cast any time this turn. */
  | { k: "flashTurn" }
  | { k: "wheel"; who: Who; n: Amount }
  | { k: "shuffleGrave"; who: Who }
  | { k: "exileGrave"; who: Who }
  | { k: "attach"; what: Ref; to: Ref }
  | { k: "goad"; what: Ref; ever?: true }
  | { k: "transform"; what: Ref }
  /** Energy, experience and rad counters. */
  | { k: "mark"; who: Who; kind: string; n: Amount }
  /** A coin flip, or a clash. */
  | { k: "chance"; clash?: true; win: Effect[]; lose: Effect[] }
  | { k: "roll"; sides: number; rows: { lo: number; hi: number; do: Effect[] }[] }
  /** Goes through the library until it finds one of these. */
  | { k: "until"; who: Who; f: Filter; to: "cast" | "hold" | SearchTo; rest: "bottom" | "graveyard" | "shuffle" | "exile"; under?: true; tapped?: true }
  /** Someone shows their hand and you take a card out of it. */
  | { k: "strip"; who: Who; f?: Filter; n: Amount; to: "discard" | "exile" }
  | { k: "moveCounters"; from: Ref; to: Ref; kind?: string }
  /** Is something else too, or (only) something else entirely. */
  | { k: "become"; what: Ref; types?: string[]; subs?: string[]; colors?: Color[]; only?: true; lasting?: true }
  | { k: "ring" }
  | { k: "venture"; undercity?: true }
  | { k: "initiative" }
  | { k: "manifest"; n: Amount; dread?: true; who?: Who }
  | { k: "faceUp"; what?: Ref }
  | { k: "exploit" }
  | { k: "chooseWho"; opp?: true; random?: true }
  | { k: "levelUp"; n: number }
  | { k: "monarch"; who: Who }
  | { k: "fog" }
  | { k: "chooseThing"; what: "type" | "color" }
  | { k: "untapLands"; n: Amount }
  | { k: "reveal"; note: string }
  /** Exile from the top until something castable: under its own mana value, or up to `max` (discover). */
  | { k: "cascade"; max?: Amount }
  | { k: "storm" }
  /** Carried out without losing track of what the step before was about. */
  | { k: "aside"; do: Effect[] }
  /** The spell goes to exile rather than the graveyard once it has resolved. */
  | { k: "exileAfter"; what: Ref }
  | { k: "delayed"; when: "end" | "upkeep" | "main" | "combatEnd"; do: Effect[] }
  | { k: "may"; do: Effect[]; cost?: Cost[]; then?: Effect[]; else?: Effect[]; who?: Who; why?: string }
  | { k: "if"; c: Cond; then: Effect[]; else?: Effect[] }
  | { k: "each"; who: Who; do: Effect[] }
  | { k: "times"; n: Amount; do: Effect[] }
  | { k: "modes"; min: number; max: number; modes: Mode[] }
  /** Part of the card the engine can't carry out; it's shown for the player to do by hand. */
  | { k: "byHand"; text: string };

export interface Mode {
  text: string;
  effects: Effect[];
  targets: TargetSpec[];
}

export type Cond =
  | { c: "controls"; who: Who; f: Filter; n: Compare }
  | { c: "amount"; l: Amount; n: Compare }
  | { c: "kicked" }
  | { c: "wasCast" }
  | { c: "yourTurn" }
  | { c: "attacked" }
  | { c: "selfTapped"; tapped: boolean }
  | { c: "is"; what: Ref; f: Filter }
  | { c: "monarch"; opp?: true }
  /** The player attacked has the most life, or is tied for it. */
  | { c: "mostLife" }
  /** What was chosen as it entered: "Khans", "Dragons". */
  | { c: "picked"; name: string }
  | { c: "tempted"; n: number }
  /** The player this is about is the one whose turn it is. */
  | { c: "theirTurn" }
  | { c: "initiative" }
  | { c: "night" }
  /** The event happened to more than one thing, or had a number like this. */
  | { c: "eventFrom"; zone: Zone; not?: true }
  /** An opponent controls more of these than you. */
  | { c: "behind"; f: Filter }
  | { c: "always" }
  | { c: "not"; of: Cond }
  | { c: "and"; of: Cond[] }
  | { c: "or"; of: Cond[] };

/** What can be chosen when a spell or ability goes on the stack. */
export interface TargetSpec {
  /** Permanents or cards matching this... */
  f?: Filter;
  zone?: "battlefield" | "graveyard" | "stack";
  /** ...or players: any, or opponents only. */
  player?: "any" | "opp";
  /** On the stack: spells, abilities, or either. */
  stack?: "spell" | "ability" | "both";
  min: number;
  max: Amount;
  text: string;
}

export type Cost =
  | { p: "mana"; cost: ManaCost }
  | { p: "tap" }
  | { p: "untap" }
  | { p: "sacSelf" }
  | { p: "sac"; f: Filter; n: Amount }
  | { p: "discard"; f?: Filter; n: Amount | "hand" }
  | { p: "discardSelf" }
  | { p: "life"; n: Amount }
  | { p: "removeCounters"; kind: string; n: Amount }
  /** Creatures tapped to crew or saddle count their power up to `power` instead. */
  | { p: "tapOthers"; f: Filter; n: Amount; power?: number }
  | { p: "exileGrave"; f: Filter; n: Amount }
  | { p: "exileHand"; f: Filter; n: Amount }
  | { p: "exileSelf" }
  | { p: "returnSelf" }
  /** That many -1/-1 counters on a creature of theirs. */
  | { p: "blight"; n: Amount }
  /** Counters off other things of theirs. */
  | { p: "removeOther"; kind: string; n: Amount; f: Filter }
  /** Energy, or another counter a player has. */
  | { p: "marks"; kind: string; n: Amount }
  | { p: "returnOther"; f: Filter; n: Amount }
  | { p: "loyalty"; n: Amount; sign: 1 | -1 };

export type EventKind =
  | "enters"
  | "leaves"
  | "dies"
  | "cast"
  | "attacks"
  | "attackers"
  | "blocks"
  | "blocked"
  | "unblocked"
  | "combatDamage"
  | "damagePlayer"
  | "damaged"
  | "draw"
  | "gain"
  | "lose"
  | "discard"
  | "sacrifice"
  | "tapMana"
  | "tapped"
  | "untapped"
  | "counterAdded"
  | "tokenMade"
  | "targeted"
  | "cycle"
  | "mill"
  /** A card put into a graveyard from anywhere. */
  | "grave"
  | "scry"
  | "upkeep"
  | "drawStep"
  | "main"
  | "main2"
  | "combat"
  | "end"
  | "combatEnd"
  | "chapter"
  | "exploit"
  | "ring"
  | "crime"
  | "proliferate"
  | "explore"
  | "rolled"
  | "flipWon"
  | "dungeon"
  | "searched"
  | "landPlayed"
  | "dayNight"
  /** Any damage, about its source: to a "player" or a "creature". */
  | "damageDealt"
  /** A card left a graveyard. */
  | "leftGrave"
  | "transform"
  | "faceUp"
  /** Not an event: whenever its condition is true ("When you control no Islands"). */
  | "state";

export interface Trigger {
  t: "trigger";
  on: EventKind;
  /** The event is about this card itself... */
  self?: true;
  /** ...the creature it's attached to... */
  host?: true;
  /** ...or anything matching. */
  f?: Filter;
  /** Whose event: whose upkeep, who cast or drew, who was attacked. */
  who?: Who;
  /** Only the first (or nth) time each turn. */
  nth?: number;
  once?: true;
  /** "One or more...": once however many did it together. */
  batch?: true;
  /** Works from the graveyard or the command zone rather than the battlefield. */
  from?: "graveyard" | "command";
  /** The spell targets this card, or something like this. */
  aims?: "self" | Filter;
  /** Only this kind of counter. */
  kind?: string;
  /** The card came from anywhere else. */
  notFrom?: Zone;
  /** The card came from here. */
  came?: Zone;
  if?: Cond;
  may?: true;
  effects: Effect[];
  targets: TargetSpec[];
  text: string;
}

export interface Activated {
  t: "activated";
  costs: Cost[];
  effects: Effect[];
  targets: TargetSpec[];
  /** Makes mana: it doesn't use the stack (rule 605). */
  mana?: true;
  sorcery?: true;
  once?: true;
  /** Exhaust: once, ever. */
  single?: true;
  /** Usable from the hand (cycling) or graveyard. */
  from?: "hand" | "graveyard" | "command";
  if?: Cond;
  loyalty?: true;
  equip?: true;
  text: string;
}

/** Which permanents a static ability reaches. */
export type Scope = "self" | "host" | Filter;

export type Static = { t: "static"; if?: Cond; /** Works from here instead of the battlefield. */ from?: "graveyard" | "command"; text: string } & (
  | { s: "pt"; to: Scope; p: Amount; t2: Amount }
  | { s: "kw"; to: Scope; kws: string[]; lose?: string[] }
  | { s: "gain"; to: Scope; abilities: Ability[]; subs?: string[]; types?: string[] }
  | { s: "setPT"; to: Scope; p: Amount; t2: Amount; types?: string[]; subs?: string[]; colors?: Color[]; loses?: true }
  | { s: "cost"; f: Filter; who: Who; less: Amount; from?: "command"; /** Colored mana it takes off. */ pips?: Mana[]; /** Only the first (or nth) such spell each turn. */ nth?: number }
  /** Spells have more keywords: "Sliver spells you cast have cascade". */
  | { s: "spellKw"; f: Filter; kws: string[]; hand?: true }
  /** "Elves you control enter with an additional +1/+1 counter." */
  | { s: "entersWith"; f: Filter; kind: string; n: Amount }
  | { s: "entersUntapped"; f: Filter }
  /** Deals combat damage by its toughness. */
  | { s: "byToughness"; to: Scope }
  /** Attacks though it has defender. */
  | { s: "attackAnyway"; to: Scope }
  | { s: "noLegendRule"; f?: Filter }
  /** Two life instead of each mana of this color. */
  | { s: "lifeFor"; m: Mana }
  /** Unspent mana stays, or turns into another kind. */
  | { s: "keepMana"; m?: Mana; into?: Mana }
  | { s: "lands"; n: number }
  | { s: "noMaxHand" }
  | { s: "moreTokens"; times: number; plus?: number; /** As many of these as well. */ also?: TokenSpec[]; only?: string[] }
  /** Cards that can be cast another way too: "Creature spells you cast have blitz". */
  | { s: "alt"; f: Filter; kind: AltCost["kind"]; /** Its own mana cost, when there's none here. */ cost?: ManaCost; hand?: true; extra?: Cost[] }
  | { s: "prevent"; to: Scope; combat?: boolean; /** The damage becomes +1/+1 counters. */ counters?: true }
  | { s: "moreDraw"; times: number; plus?: number; /** Not the draw step's own card. */ extra?: true }
  | { s: "skipDraw" }
  /** Things coming in don't set abilities off. */
  | { s: "hushEnter"; f: Filter; who: Who }
  | { s: "moreCounters"; times: number; plus?: number; kind?: string }
  | { s: "moreDamage"; times: number; plus?: number; f?: Filter; to?: "opps" }
  | { s: "moreLife"; times: number; plus?: number }
  | { s: "moreTriggers"; on: "enters" | "dies" | "attacks" | "any"; f?: Filter }
  | { s: "moreMana"; f?: Filter; host?: true; units?: Mana[][]; times?: number; makes?: Mana }
  | { s: "attackTax"; n: Amount }
  | { s: "cant"; what: "attack" | "block" | "beBlocked" | "untap" | "beCountered" | "gainLife" | "draw2" | "beBlockedByMore" | "attackYou"; to: Scope; who?: Who }
  | { s: "mustAttack"; to: Scope }
  | { s: "entersTapped"; f: Filter }
  | { s: "playTop"; f?: Filter; /** For life rather than mana. */ life?: true }
  /** Cards headed for a graveyard are exiled: any, or only what dies. */
  | { s: "graveExile"; f?: Filter; who: Who; dies?: true }
  | { s: "moreProliferate" }
  /** Mana lost at the end of a step is lost as life too. */
  | { s: "manaBurn" }
  /** `once` a turn, or one of `each` permanent type; `exile` when it would go back there. */
  | { s: "playGrave"; f: Filter; once?: true; each?: true; exile?: true; life?: number }
  /** Cards this has exiled. */
  | { s: "playExiled"; f?: Filter }
  /** This card itself may be cast from the graveyard. */
  | { s: "castGrave" }
  | { s: "notCreature" }
  /** Untaps during each other player's untap step. */
  | { s: "untapOthers"; f: Filter }
  | { s: "flash"; f?: Filter }
  | { s: "cantCast"; who: Who; when: "yourTurn" | "offTurn" | "combat"; /** Nor use abilities of artifacts, creatures and enchantments. */ still?: true }
  /** Abilities of these cost less to use, down to one mana. */
  | { s: "abilityCost"; f: Filter; less: Amount }
  | { s: "creatureMana" }
);

export type Ability = Trigger | Activated | Static;

/** How a permanent enters: tapped, with counters, or after a choice. */
export interface Enters {
  tapped?: true;
  /** Tapped unless this holds, or unless its controller pays. */
  unless?: Cond;
  payLife?: number;
  counters?: { kind: string; n: Amount }[];
  choose?: "type" | "color";
  /** One of these names, which its abilities go by: "Khans", "Dragons". */
  pick?: string[];
  /** "You may have it enter as a copy of any creature on the battlefield." */
  copy?: { f: Filter; types?: string[]; haste?: true };
}

export interface AltCost {
  kind: "flashback" | "overload" | "evoke" | "free" | "escape" | "foretell" | "back" | "dash" | "blitz" | "warp" | "spectacle" | "disturb" | "faceDown";
  cost: ManaCost;
  if?: Cond;
  /** Extra costs that come with it (escape exiles other cards). */
  extra?: Cost[];
}

export interface CardDef {
  key: string;
  name: string;
  image?: string;
  layout: string;
  typeLine: string;
  text: string;
  manaCost: string;
  /** Null when it can't be cast (lands). */
  cost: ManaCost | null;
  cmc: number;
  colors: Color[];
  identity: Color[];
  types: string[];
  subs: string[];
  supers: string[];
  power?: number;
  toughness?: number;
  loyalty?: number;
  keywords: string[];
  abilities: Ability[];
  /** What an instant or sorcery does, and what it targets. */
  effects: Effect[];
  targets: TargetSpec[];
  /** Costs on top of mana: "sacrifice a creature", "discard a card". */
  extraCosts: Cost[];
  kicker?: Cost[];
  multikicker?: true;
  alt: AltCost[];
  enters: Enters;
  /** An Aura's "Enchant creature". */
  enchant?: TargetSpec;
  /** Costs less for each of these (affinity and "costs {1} less for each"). */
  cheaper?: Amount;
  chapters?: number;
  /** The land on the back of a modal double-faced card. */
  back?: CardDef;
  /** The face it turns into, or turned from. */
  other?: string;
  /** The half cast instead of the main one: an adventure, or a split card's right side. */
  half?: string;
  /** Turns face up for this. */
  morph?: Cost[];
  token?: true;
  /** Lines of its text the engine can't carry out by itself. */
  unread: string[];
}

// --- A game in progress --------------------------------------------------------------

export type Zone = "library" | "hand" | "battlefield" | "graveyard" | "exile" | "command" | "stack" | "gone";

/** A change that lasts for a while: a pump spell, a loss of abilities. */
export interface Mod {
  p?: number;
  t?: number;
  setP?: number;
  setT?: number;
  types?: string[];
  subs?: string[];
  kws?: string[];
  lose?: string[];
  /** Is nothing but `types` now. */
  only?: true;
  colors?: Color[];
  cant?: ("block" | "beBlocked" | "attack" | "untap")[];
  /** Ends at cleanup, at its controller's next turn, or never. */
  until: "end" | "next" | "ever";
  by?: Seat;
}

export interface Obj {
  id: number;
  def: string;
  /** Counts zone changes: a card that left and came back is a new object (rule 400.7). */
  zcc: number;
  owner: Seat;
  controller: Seat;
  zone: Zone;
  tapped: boolean;
  /** The turn it came under its controller's control, for summoning sickness. */
  since: number;
  damage: number;
  deathtouched?: true;
  counters: Record<string, number>;
  attached?: number;
  commander?: true;
  token?: true;
  back?: true;
  mods: Mod[];
  chosenType?: string;
  chosenColor?: Color;
  picked?: string;
  /** Cards it exiled until it leaves. */
  holding?: number[];
  /** Cards hidden away under it. */
  tucked?: number[];
  /** Turns it was last used, for "once each turn" and loyalty. */
  used: Record<string, number>;
  goadedBy?: Seat[];
  /** For the rest of the game. */
  goadedAlways?: Seat[];
  /** The turn it was put into the graveyard from a library. */
  milled?: number;
  /** What put it in exile, while it's there. */
  exiledBy?: number;
  /** What damaged it this turn. */
  hurtBy?: number[];
  /** Showing its other face. */
  turned?: true;
  /** Face down: a 2/2 with nothing else about it. */
  faceDown?: true;
  ringBearer?: true;
  /** Phased out: treated as though it doesn't exist until its controller's next untap step. */
  phased?: true;
  /** What it really is, while it's a copy of something else. */
  printed?: string;
  /** Abilities something gave it for good. */
  gained?: Ability[];
  /** How many of those end this turn. */
  gainedNow?: Ability[];
  stun?: number;
  /** Until when it may be played from exile: the turn number. */
  playUntil?: { turn: number; by: Seat; free?: true };
  /** Exiled by its adventure: only the other half may be cast from there. */
  mainOnly?: true;
  /** Where it was cast from, while it's on the stack. */
  castFrom?: Zone;
  /** Went to a graveyard or exile since its owner was last asked about the command zone. */
  goHome?: true;
  /** A note the player wrote on it. */
  note?: string;
  controlUntilEnd?: Seat;
  sacrificeAtEnd?: true;
  exileAtEnd?: true;
  cast?: true;
  kicked?: number;
  xPaid?: number;
  attackedTurn?: number;
}

export type TargetRef = { obj: number; zcc: number } | { player: Seat } | { stack: number };

export interface StackItem {
  id: number;
  kind: "spell" | "activated" | "triggered";
  controller: Seat;
  /** The card being cast, or the permanent the ability came from. */
  source: number;
  /** The source's zone-change count when this went on the stack. */
  zcc?: number;
  def: string;
  name: string;
  text: string;
  effects: Effect[];
  specs: TargetSpec[];
  targets: TargetRef[][];
  x: number;
  kicked: number;
  alt?: AltCost["kind"];
  /** What triggered it. */
  event?: GameEvent;
  /** Which of its source's abilities this is, for triggers on a condition. */
  trigger?: number;
  if?: Cond;
  may?: true;
  copy?: true;
  cantBeCountered?: true;
  equip?: true;
  /** What was sacrificed or discarded to pay for it. */
  paid?: number[];
  /** Goes to exile rather than back to the graveyard. */
  exiles?: true;
  /** How much mana it was cast with. */
  spent?: number;
}

export interface GameEvent {
  on: EventKind;
  obj?: number;
  /** Its zone-change count just after the event, to find it again. */
  zcc?: number;
  /** Whose event it is (the caster, the drawer, whose upkeep). */
  player?: Seat;
  /** The player attacked or damaged. */
  to?: Seat;
  n?: number;
  /** How many times this has happened this turn, this one included. */
  nth?: number;
  combat?: boolean;
  zone?: Zone;
  stack?: number;
  kind?: string;
  /** Things that happened together share a group. */
  group?: number;
  /** What was damaged, when the event is about what dealt it. */
  other?: number;
  /** Everything a "one or more" trigger saw at once. */
  objs?: number[];
}

export interface Attack {
  id: number;
  /** The player attacked, and the planeswalker when it's one of theirs. */
  to: Seat;
  walker?: number;
  blockers: number[];
  blocked?: true;
}

export interface Player {
  seat: Seat;
  name: string;
  deckName: string;
  human: boolean;
  life: number;
  poison: number;
  library: number[];
  hand: number[];
  graveyard: number[];
  exile: number[];
  command: number[];
  /** Combat damage taken from each commander (rule 903.10a). */
  commanderDamage: Record<number, number>;
  /** Times each commander was cast from the command zone, for the tax. */
  casts: Record<number, number>;
  pool: Record<Mana, number>;
  landsPlayed: number;
  extraLands: number;
  /** Energy, experience and rad counters. */
  marks: Record<string, number>;
  /** How far the Ring has tempted them. */
  ring: number;
  /** Where they are in a dungeon, and how many they've finished. */
  room?: { dungeon: string; room: number };
  dungeons: number;
  /** Mana that stays until the end of combat. */
  kept?: Partial<Record<Mana, number>>;
  /** May cast anything any time this turn. */
  flashy?: true;
  /** Has protection from everything until the start of this turn of theirs. */
  shielded?: true;
  mulligans: number;
  lost: boolean;
  lostHow?: string;
  /** Tried to draw from an empty library since state-based actions were last checked. */
  drewEmpty?: true;
  colors: Color[];
  /** What happened this turn. */
  turn: { spells: number; drawn: number; gained: number; lost: number; died: number; attacked: boolean; /** Permanents that left the battlefield, cards discarded, permanent and creature cards put into the graveyard. */ left: number; discarded: number; descended: number; binned: number; /** Speed has gone up. */ sped?: true };
}

export type Step = "untap" | "upkeep" | "draw" | "main" | "combat" | "attackers" | "blockers" | "firstDamage" | "damage" | "combatEnd" | "main2" | "end" | "cleanup";

export interface LogLine {
  n: number;
  turn: number;
  seat?: Seat;
  text: string;
  kind: "turn" | "act" | "stack" | "damage" | "gain" | "note" | "hand" | "win";
  /** Cards named in it, for a preview on hover. */
  cards?: string[];
  /** Part of a card the engine leaves to whoever's playing it. */
  todo?: true;
}

/** How opening hands are sent back: by the rules, or the kitchen-table way, for a new seven as often as you like. */
export type Mulligan = "regular" | "friendly";

export interface GameState {
  seed: number;
  rng: number;
  mulligan: Mulligan;
  turn: number;
  active: Seat;
  step: Step;
  /** Who may act now (rule 117); null while something resolves or no one may. */
  priority: Seat | null;
  players: Player[];
  objs: Record<number, Obj>;
  battlefield: number[];
  /** Last in, first out: the last item is the top and resolves next (rule 405). */
  stack: StackItem[];
  attacks: Attack[];
  waiting: { trigger: Trigger; source: number; def: string; controller: Seat; event: GameEvent; index?: number }[];
  delayed: { when: "end" | "upkeep" | "main" | "combatEnd"; controller: Seat; source: number; def: string; effects: Effect[]; it: number[]; turn: number; zcc?: number }[];
  /** Emblems, in the command zone but always working. */
  emblems: number[];
  /** The spell or ability resolving now. */
  resolving: StackItem | null;
  /** Who cast spells that have left the stack this turn, and their mana values. */
  gone: Record<number, Seat>;
  goneCmc: Record<number, number>;
  /** The turn each player last began, for summoning sickness. */
  turnBegan: number[];
  /** Spells cast this turn, for "first noncreature spell each turn". */
  /** How often each ability has resolved this turn. */
  resolved: Record<string, number>;
  castThisTurn: { player: Seat; id: number; def: string }[];
  extraTurns: Seat[];
  /** Whose turn it was in the normal order, so extra turns don't lose anyone's place. */
  lastSeat?: Seat;
  extraCombats: number;
  monarch: Seat | null;
  initiative: Seat | null;
  /** Spells each player cast in the turn before this one. */
  castBefore: number[];
  combats: number;
  /** Cards whose triggers went round forever, and the turn they were told to stop. */
  hushed: Record<string, number>;
  /** Day or night, once something has cared. */
  night?: boolean;
  fog: boolean;
  diedThisTurn: number;
  nextId: number;
  log: LogLine[];
  over: boolean;
  winner: Seat | null;
}

// --- Decisions -----------------------------------------------------------------------

/** Anything a player can do to the table by hand, for what the engine can't carry out. */
export type Manual =
  | { m: "move"; ids: number[]; to: Zone; pos?: "top" | "bottom"; seat?: Seat }
  | { m: "tap"; ids: number[]; tapped: boolean }
  | { m: "counters"; id: number; kind: string; n: number }
  | { m: "life"; seat: Seat; n: number }
  | { m: "poison"; seat: Seat; n: number }
  | { m: "draw"; seat: Seat; n: number }
  | { m: "mill"; seat: Seat; n: number }
  | { m: "scry"; n: number }
  | { m: "shuffle"; seat: Seat }
  | { m: "token"; seat: Seat; token: TokenSpec; n: number }
  | { m: "copy"; id: number; n: number }
  | { m: "control"; id: number; seat: Seat }
  | { m: "attach"; id: number; to: number | null }
  | { m: "pt"; id: number; p: number; t: number; lasting?: true }
  | { m: "kw"; id: number; kw: string; lasting?: true }
  | { m: "note"; id: number; text: string }
  | { m: "mana"; add: Partial<Record<Mana, number>> }
  | { m: "monarch"; seat: Seat }
  | { m: "counterStack"; id: number }
  | { m: "toStack"; id: number; text: string }
  | { m: "search"; to: SearchTo; tapped?: true };

export type Action =
  | { do: "manual"; op: Manual }
  | { do: "pass" }
  | { do: "land"; id: number; back?: true }
  | { do: "cast"; id: number; alt?: AltCost["kind"]; back?: true }
  | { do: "activate"; id: number; ability: number }
  /** Tap for mana into the pool, by hand. */
  | { do: "mana"; id: number; ability: number; color?: Mana }
  | { do: "concede" };

/** Why something is being chosen, so the computer knows whether it wants the best or the worst. */
export type Purpose = "harm" | "help" | "sacrifice" | "discard" | "search" | "return" | "counter" | "bottom" | "tap" | "untap" | "copy" | "keep" | "other";

export type Ask =
  | { ask: "mulligan"; seat: Seat; taken: number; rule: Mulligan }
  | { ask: "priority"; seat: Seat }
  | { ask: "targets"; seat: Seat; spec: TargetSpec; legal: TargetRef[]; min: number; max: number; purpose: Purpose; source: number; text: string; effects: Effect[]; index: number; x: number; canCancel: boolean }
  | { ask: "cards"; seat: Seat; ids: number[]; min: number; max: number; purpose: Purpose; text: string; source?: number; hidden?: true; canCancel?: true }
  | { ask: "option"; seat: Seat; options: string[]; text: string; source?: number; purpose: "yesno" | "mode" | "color" | "type" | "cost" | "player"; effects?: Effect[]; modes?: Mode[]; canCancel?: true; seats?: Seat[] }
  | { ask: "number"; seat: Seat; min: number; max: number; text: string; source?: number; canCancel?: true; /** What the computer would say. */ best?: number }
  | { ask: "attack"; seat: Seat; able: number[]; must: number[]; /** Who some of them may not go at. */ barred?: Record<number, Seat[]> }
  | { ask: "block"; seat: Seat; attackers: number[]; able: number[]; /** Which attackers each of them could block. */ pairs: Record<number, number[]> }
  /** Several triggers of theirs went off together: which goes on the stack first. */
  | { ask: "order"; seat: Seat; items: { source: number; name: string; text: string }[] }
  /** Scry, surveil, or (keepAll) just put them back in order. */
  | { ask: "arrange"; seat: Seat; ids: number[]; surveil?: true; keepAll?: true; text: string };

export type Answer =
  | { keep: boolean }
  | { action: Action }
  | { targets: TargetRef[] }
  | { ids: number[] }
  | { option: number }
  | { number: number }
  | { attacks: { id: number; to: Seat; walker?: number }[] }
  | { blocks: { blocker: number; attacker: number }[] }
  /** Scry and surveil: which go away (bottom or graveyard); the rest stay on top in this order. */
  | { away: number[]; top: number[] }
  | { order: number[] }
  | { cancel: true };
