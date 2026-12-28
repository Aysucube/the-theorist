"use client";

import { useState } from "react";
import type { Answer, Ask, Seat, TargetRef } from "@/lib/arena/types";
import type { CardView, TableView } from "@/lib/arena/view";
import { arena } from "./store";

/** Something that can be pointed at: a card ("o12"), a player ("p2") or something on the stack ("s40"). */
export type Key = string;
export const keyOf = (t: TargetRef): Key => ("player" in t ? `p${t.player}` : "stack" in t ? `s${t.stack}` : `o${t.obj}`);

interface Draft {
  ask: Ask | null;
  /** Chosen so far, in order. */
  picked: Key[];
  /** Who each attacker is going at. */
  attacks: Map<number, { to: Seat; walker?: number }>;
  /** Where the next attacker you click goes. */
  aim: { to: Seat; walker?: number };
  blocks: Map<number, number>;
  /** The blocker waiting for something to block. */
  blocker: number | null;
}

/**
 * What you've chosen so far for the question the table is asking, by clicking
 * cards and players, and the answer it adds up to. A new question starts clean;
 * the player you attacked last stays the one you're aiming at.
 */
export function useAnswering(ask: Ask | null, view: TableView) {
  const foes = view.seats.filter((s) => !s.you && !s.lost).map((s) => s.seat);
  const [draft, setDraft] = useState<Draft>(() => fresh(ask, { to: foes[0] ?? 1 }));
  const live = draft.ask === ask ? draft : fresh(ask, foes.includes(draft.aim.to) ? { to: draft.aim.to } : { to: foes[0] ?? 1 });
  if (live !== draft) setDraft(live);
  const change = (next: Partial<Draft>) => setDraft((d) => ({ ...d, ...next }));

  const legal = new Set<Key>();
  let min = 0;
  let max = 0;
  if (ask?.ask === "targets") {
    for (const t of ask.legal) legal.add(keyOf(t));
    ({ min, max } = ask);
  } else if (ask?.ask === "cards") {
    for (const id of ask.ids) legal.add(`o${id}`);
    ({ min, max } = ask);
  } else if (ask?.ask === "attack") {
    // Anything that may not go at whoever's being aimed at stays dim.
    for (const id of ask.able) if (live.attacks.has(id) || !ask.barred?.[id]?.includes(live.aim.to)) legal.add(`o${id}`);
  }
  else if (ask?.ask === "block") for (const id of live.blocker === null ? ask.able : [...ask.able, ...(ask.pairs[live.blocker] ?? [])]) legal.add(`o${id}`);

  function send(answer: Answer) {
    arena.answer(answer);
  }
  function answerWith(picked: Key[]) {
    if (ask?.ask === "targets") {
      const refs = picked.flatMap((k) => ask.legal.find((t) => keyOf(t) === k) ?? []);
      send({ targets: refs });
    } else if (ask?.ask === "cards") send({ ids: picked.map((k) => Number(k.slice(1))) });
  }

  function toggle(key: Key) {
    if (!legal.has(key)) return;
    if (live.picked.includes(key)) return change({ picked: live.picked.filter((k) => k !== key) });
    // Choosing exactly one thing is done the moment it's clicked.
    if (max === 1 && min === 1) return answerWith([key]);
    change({ picked: max === 1 ? [key] : live.picked.length < max ? [...live.picked, key] : live.picked });
  }

  /** A click on a permanent (or a pile of them), for whatever is being asked. True when it meant something. */
  function click(card: CardView, all: boolean): boolean {
    if (ask?.ask === "targets" || ask?.ask === "cards") {
      const ids = card.ids.map((id) => `o${id}`).filter((k) => legal.has(k));
      if (ids.length === 0) return false;
      const next = ids.find((k) => !live.picked.includes(k));
      if (all && max > 1) change({ picked: next ? [...new Set([...live.picked, ...ids])].slice(0, max) : live.picked.filter((k) => !ids.includes(k)) });
      else toggle(next ?? ids[0]);
      return true;
    }
    if (ask?.ask === "attack") {
      // A planeswalker of theirs can be attacked too.
      if (card.loyalty !== undefined && foes.includes(card.controller)) {
        change({ aim: { to: card.controller, walker: card.id } });
        return true;
      }
      const ids = card.ids.filter((id) => ask.able.includes(id) && (live.attacks.has(id) || !ask.barred?.[id]?.includes(live.aim.to)));
      if (ids.length === 0) return false;
      const attacks = new Map(live.attacks);
      const home = ids.filter((id) => !attacks.has(id));
      if (home.length === 0) for (const id of ids) attacks.delete(id);
      else for (const id of all || ids.length === 1 ? home : home.slice(0, 1)) attacks.set(id, live.aim);
      change({ attacks });
      return true;
    }
    if (ask?.ask === "block") {
      if (ask.attackers.includes(card.id)) {
        if (live.blocker === null || !ask.pairs[live.blocker]?.includes(card.id)) return false;
        change({ blocks: new Map(live.blocks).set(live.blocker, card.id), blocker: null });
        return true;
      }
      const ids = card.ids.filter((id) => ask.able.includes(id));
      if (ids.length === 0) return false;
      const free = ids.find((id) => !live.blocks.has(id));
      const blocks = new Map(live.blocks);
      if (free === undefined) for (const id of ids) blocks.delete(id);
      // With only one attacker there's nothing to choose.
      else if (ask.pairs[free].length === 1) blocks.set(free, ask.pairs[free][0]);
      change({ blocks, blocker: free === undefined || ask.pairs[free].length === 1 || live.blocker === free ? null : free });
      return true;
    }
    return false;
  }

  function clickPlayer(seat: Seat) {
    if (ask?.ask === "attack" && foes.includes(seat)) change({ aim: { to: seat } });
    else toggle(`p${seat}`);
  }

  const everyone = () => {
    if (ask?.ask !== "attack") return;
    const attacks = new Map(live.attacks);
    for (const id of ask.able) if (!attacks.has(id) && !ask.barred?.[id]?.includes(live.aim.to)) attacks.set(id, live.aim);
    change({ attacks });
  };

  const ready = ask?.ask === "targets" || ask?.ask === "cards" ? live.picked.length >= min : true;
  function confirm() {
    if (!ask || !ready) return;
    if (ask.ask === "attack") send({ attacks: [...live.attacks].map(([id, at]) => ({ id, ...at })) });
    else if (ask.ask === "block") send({ blocks: [...live.blocks].map(([blocker, attacker]) => ({ blocker, attacker })) });
    else answerWith(live.picked);
  }

  return { ...live, legal, min, max, ready, toggle, click, clickPlayer, everyone, confirm, clear: () => setDraft(fresh(ask, live.aim)) };
}
export type Answering = ReturnType<typeof useAnswering>;

const fresh = (ask: Ask | null, aim: Draft["aim"]): Draft => ({ ask, picked: [], attacks: new Map(), aim, blocks: new Map(), blocker: null });
