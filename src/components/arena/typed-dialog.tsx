"use client";

import { useState } from "react";
import type { Color, TokenSpec } from "@/lib/arena/types";
import { arena } from "./store";
import type { Typed } from "./table-menu";

const TITLES: Record<Typed["ask"], string> = { note: "Write a note on it", stack: "What does the ability do?", counter: "Which kind of counter?", token: "Make a token", life: "Set life to" };

/** The few things done by hand that have to be typed: notes, an ability's text, a token. */
export function TypedDialog({ typed, onClose }: { typed: Typed; onClose: () => void }) {
  const [text, setText] = useState(typed.ask === "note" ? (typed.card.note ?? "") : typed.ask === "life" ? String(typed.seat.life) : typed.ask === "stack" ? (typed.card.unread[0]?.replace(/~/g, typed.card.name) ?? "") : "");
  const [size, setSize] = useState("1/1");
  const [color, setColor] = useState<Color | "">("");
  const [count, setCount] = useState(1);

  function done() {
    const words = text.trim();
    if (typed.ask === "note") arena.manual({ m: "note", id: typed.card.id, text: words });
    else if (typed.ask === "stack" && words) arena.manual({ m: "toStack", id: typed.card.id, text: words });
    else if (typed.ask === "counter" && words) arena.manual({ m: "counters", id: typed.card.id, kind: words.toLowerCase(), n: 1 });
    else if (typed.ask === "life" && /^-?\d+$/.test(words)) arena.manual({ m: "life", seat: typed.seat.seat, n: Number(words) - typed.seat.life });
    else if (typed.ask === "token" && words) {
      const [, p, t] = size.match(/^(\d+)\s*\/\s*(\d+)$/) ?? [];
      const token: TokenSpec = { name: words, types: p === undefined ? ["artifact"] : ["creature"], subs: [words], colors: color ? [color] : [], keywords: [], ...(p === undefined ? {} : { power: Number(p), toughness: Number(t) }) };
      arena.manual({ m: "token", seat: 0, token, n: count });
    }
    onClose();
  }

  return (
    <div className="absolute inset-0 z-[60] flex items-center justify-center bg-background/60 p-4" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <form
        role="dialog"
        aria-label={TITLES[typed.ask]}
        className="pop-in surface flex w-full max-w-sm flex-col gap-3 p-4"
        onSubmit={(e) => {
          e.preventDefault();
          done();
        }}
        onKeyDown={(e) => e.key === "Escape" && onClose()}
      >
        <h2 className="text-sm font-semibold">{TITLES[typed.ask]}</h2>
        <input autoFocus value={text} onChange={(e) => setText(e.target.value)} className="field" inputMode={typed.ask === "life" ? "numeric" : undefined} placeholder={typed.ask === "token" ? "Goblin" : typed.ask === "counter" ? "charge" : undefined} aria-label={TITLES[typed.ask]} />
        {typed.ask === "token" && (
          <div className="flex gap-2">
            <input value={size} onChange={(e) => setSize(e.target.value)} className="field" aria-label="Power and toughness, or blank for an artifact" placeholder="1/1" />
            <select value={color} onChange={(e) => setColor(e.target.value as Color | "")} className="field" aria-label="Color">
              <option value="">Colorless</option>
              <option value="W">White</option>
              <option value="U">Blue</option>
              <option value="B">Black</option>
              <option value="R">Red</option>
              <option value="G">Green</option>
            </select>
            <input type="number" min={1} max={20} value={count} onChange={(e) => setCount(Math.max(1, Math.min(20, Number(e.target.value) || 1)))} className="field w-20" aria-label="How many" />
          </div>
        )}
        <div className="flex justify-end gap-2">
          <button type="button" className="btn btn-ghost btn-sm" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary btn-sm">
            Done
          </button>
        </div>
      </form>
    </div>
  );
}
