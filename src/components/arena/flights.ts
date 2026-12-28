"use client";

import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";
import { arena, type Snapshot } from "./store";

interface Spot {
  x: number;
  y: number;
  width: number;
  height: number;
  place: string;
  el: HTMLElement;
}

const EASE = "cubic-bezier(0.32, 0.72, 0, 1)";
const FLIGHT_MS = 380;
const SHIFT_MS = 260;
/** Past this many at once (a wheel, a board wipe) the rest just appear. */
const MOST = 28;

/** Nothing flies in a hidden window either: it would all take off at once on coming back. */
const still = () => arena.pace === 0 || document.hidden || matchMedia("(prefers-reduced-motion: reduce)").matches;

function spots(root: HTMLElement): Map<number, Spot> {
  const out = new Map<number, Spot>();
  for (const el of root.querySelectorAll<HTMLElement>("[data-fly]")) {
    const r = el.getBoundingClientRect();
    // A card lying sideways is measured upright: its center and its own size.
    out.set(Number(el.dataset.fly), { x: r.x + r.width / 2, y: r.y + r.height / 2, width: el.offsetWidth, height: el.offsetHeight, place: el.dataset.place ?? "", el });
  }
  return out;
}

/**
 * Cards move instead of blinking from place to place: from a hand to the
 * stack, on to the battlefield, off to a graveyard. Where everything was is
 * noted just before the table changes, and each card that's somewhere else
 * afterwards flies there; ones that only shift along make room gently.
 */
export function useFlights(root: RefObject<HTMLElement | null>, sky: RefObject<HTMLElement | null>, snapshot: Snapshot) {
  const before = useRef<{ spots: Map<number, Spot>; places: Map<number, string>; game: number } | null>(null);
  const shifts = useRef(new Map<number, Animation>());

  const shown = useRef(snapshot);

  useLayoutEffect(() => {
    const was = before.current;
    before.current = null;
    shown.current = snapshot;
    const table = root.current;
    const above = sky.current;
    if (!was || !table || !above || was.game !== snapshot.game) return;
    shifts.current.forEach((a) => a.cancel());
    shifts.current.clear();
    const now = spots(table);
    const pace = Math.min(1.25, Math.max(0.5, arena.pace));
    const pile = (place: string | undefined) => {
      const el = place && table.querySelector(`[data-pile="${place}"]`);
      const r = el ? el.getBoundingClientRect() : undefined;
      return r && { x: r.x + r.width / 2, y: r.y + r.height / 2 };
    };
    let flying = 0;

    const fly = (look: HTMLElement, size: { width: number; height: number }, from: { x: number; y: number; scale: number }, to: { x: number; y: number; scale: number }, done?: () => void) => {
      if (++flying > MOST) return done?.();
      const ghost = document.createElement("div");
      ghost.className = "arena-ghost";
      ghost.style.cssText = `width:${size.width}px;height:${size.height}px;margin:${-size.height / 2}px 0 0 ${-size.width / 2}px`;
      const face = look.cloneNode(true) as HTMLElement;
      for (const el of [face, ...face.querySelectorAll<HTMLElement>("[data-fly],[data-card],[data-ids]")]) for (const name of ["fly", "card", "ids", "place", "can", "ready"]) delete el.dataset[name];
      // It lies in the ghost's box now, wherever it was on the table.
      face.style.cssText += ";position:absolute;inset:0;width:100%;height:100%;margin:0;opacity:1";
      ghost.append(face);
      above.append(ghost);
      const at = (p: { x: number; y: number; scale: number }) => `translate(${p.x}px, ${p.y}px) scale(${p.scale})`;
      const middle = { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 - 26, scale: Math.max(from.scale, to.scale) * 1.08 };
      const flight = ghost.animate([{ transform: at(from) }, { transform: at(middle), offset: 0.5 }, { transform: at(to) }], { duration: FLIGHT_MS * pace, easing: EASE });
      flight.finished
        .catch(() => {})
        .finally(() => {
          ghost.remove();
          done?.();
        });
    };

    for (const [id, spot] of now) {
      const old = was.spots.get(id);
      if (old && old.place === spot.place) {
        const dx = old.x - spot.x;
        const dy = old.y - spot.y;
        if (Math.abs(dx) + Math.abs(dy) < 2) continue;
        shifts.current.set(id, spot.el.animate([{ translate: `${dx}px ${dy}px` }, { translate: "0 0" }], { duration: SHIFT_MS * pace, easing: EASE }));
        continue;
      }
      const from = old ?? pile(was.places.get(id));
      const entering = spot.place.endsWith(":battlefield");
      if (!from) {
        // A token out of nothing.
        if (entering) spot.el.animate([{ scale: 0.6, opacity: 0 }, { scale: 1, opacity: 1 }], { duration: 260 * pace, easing: EASE });
        continue;
      }
      // A permanent's labels lie over it, so they wait with it.
      const whole = spot.el.classList.contains("arena-permanent") ? (spot.el.parentElement ?? spot.el) : spot.el;
      const hide = whole.animate([{ opacity: 0 }, { opacity: 0 }], { duration: 4000 });
      fly(spot.el, spot, { x: from.x, y: from.y, scale: old ? old.height / spot.height : 0.35 }, { x: spot.x, y: spot.y, scale: 1 }, () => {
        hide.cancel();
        if (entering && spot.el.isConnected) spot.el.animate([{ boxShadow: "0 0 0 2px rgb(143 220 255 / 0.95), 0 0 34px 6px rgb(90 176 255 / 0.75)" }, { boxShadow: "0 0 0 0 rgb(143 220 255 / 0), 0 0 0 0 rgb(90 176 255 / 0)" }], { duration: 520, easing: "ease-out" });
      });
    }

    // Gone from the table: off to wherever it went, or up in light if it no longer exists.
    for (const [id, old] of was.spots) {
      if (now.has(id)) continue;
      const to = snapshot.places.get(id);
      if (to === old.place) continue;
      const at = pile(to);
      if (at) fly(old.el, old, { x: old.x, y: old.y, scale: 1 }, { ...at, scale: 0.3 });
      else if (old.place.endsWith(":battlefield") && !to) fly(old.el, old, { x: old.x, y: old.y, scale: 1 }, { x: old.x, y: old.y, scale: 0.2 });
    }
  }, [snapshot, root, sky]);

  useEffect(() => {
    const stop = arena.subscribe(() => {
      // The first change of several before the next redraw is the one that counts.
      if (!root.current || before.current) return;
      before.current = still() ? null : { spots: spots(root.current), places: shown.current.places, game: shown.current.game };
    });
    return () => void stop();
  }, [root]);
}
