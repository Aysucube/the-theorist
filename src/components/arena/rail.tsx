"use client";

import { useEffect, useRef } from "react";
import type { LogLine } from "@/lib/arena/types";
import type { StackView } from "@/lib/arena/view";
import { CardFace } from "./card-face";
import { hover } from "./hover";
import { RulesText } from "./rules-text";
import { SEAT_COLORS } from "./seat-colors";

const KIND = { spell: "Spell", activated: "Ability", triggered: "Trigger" } as const;

/**
 * The stack: the last thing on it is on top and resolves first. Everything
 * says what it does and what it's aimed at, and can be picked when something
 * is choosing among spells.
 */
export function StackPanel({ stack, names, legal, picked, onPick }: { stack: StackView[]; names: string[]; legal: Set<string>; picked: Set<string>; onPick: (key: string) => void }) {
  return (
    <section aria-label="The stack" className="flex max-h-[42%] min-h-0 shrink-0 flex-col gap-1.5">
      <h2 className="flex items-baseline justify-between text-[11px] font-medium text-muted">
        <span className="eyebrow">Stack</span>
        {stack.length > 1 && <span>Top resolves first</span>}
      </h2>
      <ol className="flex min-h-0 flex-col gap-1.5 overflow-x-hidden overflow-y-auto">
        {stack.map((item, i) => {
          const key = `s${item.id}`;
          const can = legal.has(key);
          return (
            <li key={item.id} className="arena-stacked">
              <button
                type="button"
                data-stack={item.id}
                data-can={can || undefined}
                data-picked={picked.has(key) || undefined}
                onClick={() => can && onPick(key)}
                onPointerEnter={() => hover({ def: item.def })}
                className="arena-item flex w-full gap-2 rounded-xl border border-line-strong bg-surface p-1.5 text-left"
                style={{ boxShadow: `inset 3px 0 0 ${SEAT_COLORS[item.controller]}` }}
              >
                <span data-fly={item.kind === "spell" ? item.source : undefined} data-place="stack" className="ml-1 h-14 w-10 shrink-0 overflow-hidden rounded-[3px]">
                  <CardFace card={{ name: item.name, image: item.image, typeLine: "", text: "", manaCost: "", colors: [] }} plain />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-baseline justify-between gap-1.5">
                    <span className="truncate text-xs font-semibold">
                      {item.name}
                      {item.x > 0 && <span className="text-accent"> X={item.x}</span>}
                    </span>
                    {i === 0 && <span className="shrink-0 rounded-full bg-accent/15 px-1.5 text-[9.5px] leading-4 font-semibold text-accent">Next</span>}
                  </span>
                  <span className="block text-[10px] text-muted">
                    {KIND[item.kind]} · {names[item.controller]}
                  </span>
                  <span className="mt-0.5 line-clamp-3 text-[11px] leading-snug text-foreground/80">
                    <RulesText text={item.text} />
                  </span>
                  {item.targets.length > 0 && <span className="mt-0.5 block truncate text-[11px] font-medium text-glow">→ {item.targets.map((t) => t.label).join(", ")}</span>}
                </span>
              </button>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

/** Everything that's happened, newest at the bottom. */
export function GameLog({ log }: { log: LogLine[] }) {
  const box = useRef<HTMLOListElement>(null);
  const near = useRef(true);
  useEffect(() => {
    // Follow along, unless someone has scrolled up to read.
    if (near.current) box.current?.scrollTo({ top: box.current.scrollHeight });
  }, [log.length]);
  return (
    <ol
      ref={box}
      onScroll={(e) => {
        const el = e.currentTarget;
        near.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
      }}
      aria-label="Game log"
      className="min-h-0 flex-1 overflow-y-auto pr-1 text-[11.5px] leading-snug"
    >
      {log.slice(-160).map((line) =>
        line.kind === "turn" ? (
          <li key={line.n} className="mt-2.5 mb-1 border-t border-line pt-2 font-semibold first:mt-0 first:border-0 first:pt-0" style={{ color: line.seat !== undefined ? SEAT_COLORS[line.seat] : undefined }}>
            {line.text}
          </li>
        ) : (
          <li
            key={line.n}
            onPointerEnter={() => line.cards?.[0] && hover({ def: line.cards[0] })}
            className={`rounded px-1.5 py-0.5 hover:bg-subtle ${line.kind === "hand" ? "text-[#ffcf97]" : line.kind === "damage" ? "text-[#ffb3a8]" : line.kind === "gain" ? "text-[#9fe3c0]" : line.kind === "win" ? "font-semibold text-glow" : "text-foreground/75"}`}
          >
            {line.text}
          </li>
        ),
      )}
    </ol>
  );
}
