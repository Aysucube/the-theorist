"use client";

import type { Step } from "@/lib/arena/types";
import type { TableView } from "@/lib/arena/view";
import { SEAT_COLORS } from "./seat-colors";
import { arena, useArenaSettings } from "./store";

const STEPS: { step: Step; also?: Step[]; label: string; long: string }[] = [
  { step: "upkeep", also: ["untap"], label: "Upkeep", long: "upkeep" },
  { step: "draw", label: "Draw", long: "draw step" },
  { step: "main", label: "Main", long: "first main phase" },
  { step: "combat", label: "Combat", long: "beginning of combat" },
  { step: "attackers", label: "Attack", long: "declare attackers step" },
  { step: "blockers", label: "Block", long: "declare blockers step" },
  { step: "damage", also: ["firstDamage", "combatEnd"], label: "Damage", long: "combat damage step" },
  { step: "main2", label: "Main 2", long: "second main phase" },
  { step: "end", also: ["cleanup"], label: "End", long: "end step" },
];

/**
 * Where the turn is, and where you want to be asked. A lit dot is a stop: with
 * nothing happening, you're only asked in those steps (whenever something is on
 * the stack that you could answer, you always are).
 */
export function PhaseStrip({ view }: { view: TableView }) {
  const { settings, update } = useArenaSettings();
  const mine = view.seats[view.active]?.you ?? false;
  const side = mine ? "mine" : "theirs";
  const stops = settings.stops[side];
  const toggle = (step: Step) => {
    update({ stops: { ...settings.stops, [side]: stops.includes(step) ? stops.filter((s) => s !== step) : [...stops, step] } });
    arena.refresh();
  };
  return (
    <div className="flex min-w-0 items-center gap-2">
      <p className="shrink-0 text-xs font-semibold whitespace-nowrap" style={{ color: SEAT_COLORS[view.active] }}>
        Turn {view.turn}
        <span className="hidden font-medium sm:inline"> · {mine ? "yours" : view.seats[view.active]?.name}</span>
        {view.night !== undefined && <span title={view.night ? "It’s night" : "It’s day"}> {view.night ? "☾" : "☀"}</span>}
      </p>
      <ol className="no-scrollbar flex min-w-0 items-center overflow-x-auto rounded-full border border-line bg-surface/80 p-0.5" aria-label="Steps of the turn">
        {STEPS.map(({ step, also, label, long }) => {
          const now = view.step === step || Boolean(also?.includes(view.step));
          const stop = stops.includes(step);
          return (
            <li key={step} aria-current={now ? "step" : undefined}>
              <button
                type="button"
                aria-pressed={stop}
                onClick={() => toggle(step)}
                title={`${stop ? "You’re asked" : "You’re not asked"} in the ${long} of ${mine ? "your turns" : "other players’ turns"}. Click to change.`}
                className={`relative rounded-full px-2 pt-0.5 pb-1.5 text-[11px] leading-4 font-medium whitespace-nowrap transition-colors duration-150 ${now ? "bg-accent text-on-accent" : "text-muted hover:text-foreground"}`}
              >
                {label}
                <span aria-hidden className={`absolute bottom-[3px] left-1/2 size-1 -translate-x-1/2 rounded-full ${stop ? (now ? "bg-on-accent" : "bg-accent") : now ? "bg-on-accent/25" : "bg-line-strong"}`} />
              </button>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
