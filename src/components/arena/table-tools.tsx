"use client";

import { Menu } from "@base-ui/react/menu";
import { useState } from "react";
import type { Handling } from "@/lib/arena";
import { arena, useArenaSettings, type Snapshot, type Speed } from "./store";

const SPEEDS: [Speed, string][] = [
  ["slow", "Slow"],
  ["normal", "Normal"],
  ["fast", "Fast"],
  ["instant", "Instant"],
];
const HANDS: [Handling["byHand"], string][] = [
  ["mine", "For my cards"],
  ["all", "For everyone’s cards"],
  ["never", "Never"],
];

/** Undo, how fast the others play, and the way out. */
export function TableTools({ snapshot, onHelp, onNew, onRail }: { snapshot: Snapshot; onHelp: () => void; onNew: () => void; onRail: () => void }) {
  const { settings, update } = useArenaSettings();
  const [conceding, setConceding] = useState(false);
  const change = (next: Parameters<typeof update>[0]) => {
    update(next);
    arena.refresh();
  };
  return (
    <div className="flex items-center gap-1">
      <button type="button" className="btn btn-ghost btn-xs" onClick={() => arena.undo()} disabled={!snapshot.canUndo} title="Undo your last move (Ctrl Z)">
        Undo
      </button>
      <button type="button" aria-pressed={snapshot.full} className={`btn btn-xs ${snapshot.full ? "btn-primary" : "btn-ghost"}`} onClick={() => arena.setFull(!snapshot.full)} title="Ask me at every single chance to act (F)">
        Full control
      </button>
      <button type="button" className="btn btn-ghost btn-xs lg:hidden" onClick={onRail}>
        Log
      </button>
      <button type="button" className="btn btn-ghost btn-xs px-2" onClick={onHelp} aria-label="How to play here" title="How to play here (?)">
        ?
      </button>
      <Menu.Root onOpenChange={(open) => !open && setConceding(false)}>
        <Menu.Trigger className="btn btn-secondary btn-xs">Table</Menu.Trigger>
        <Menu.Portal>
          <Menu.Positioner sideOffset={6} align="end" collisionPadding={8} className="z-[70] outline-none">
            <Menu.Popup className="menu-popup">
              <Menu.RadioGroup value={settings.speed} onValueChange={(speed: Speed) => change({ speed })}>
                <Menu.Group>
                  <Menu.GroupLabel className="px-2.5 pt-1.5 pb-1 text-[10.5px] font-medium text-muted">Speed of play</Menu.GroupLabel>
                  {SPEEDS.map(([value, label]) => (
                    <Choice key={value} value={value} label={label} />
                  ))}
                </Menu.Group>
              </Menu.RadioGroup>
              <div className="menu-separator" />
              <Menu.RadioGroup value={settings.byHand} onValueChange={(byHand: Handling["byHand"]) => change({ byHand })}>
                <Menu.Group>
                  <Menu.GroupLabel className="px-2.5 pt-1.5 pb-1 text-[10.5px] font-medium text-muted">Stop for parts done by hand</Menu.GroupLabel>
                  {HANDS.map(([value, label]) => (
                    <Choice key={value} value={value} label={label} />
                  ))}
                </Menu.Group>
              </Menu.RadioGroup>
              <div className="menu-separator" />
              <Menu.Item className="menu-item" onClick={() => arena.leave()}>
                Leave the table <span className="text-[11px] text-muted">{snapshot.view?.over ? "" : "It’s saved"}</span>
              </Menu.Item>
              {!snapshot.view?.over && (
                <Menu.Item
                  className="menu-item text-[#ff8a7a]"
                  closeOnClick={conceding}
                  onClick={() => {
                    if (!conceding) return setConceding(true);
                    arena.forget();
                    onNew();
                  }}
                >
                  {conceding ? "Click again to give up this game" : "Give up and start a new game"}
                </Menu.Item>
              )}
            </Menu.Popup>
          </Menu.Positioner>
        </Menu.Portal>
      </Menu.Root>
    </div>
  );
}

function Choice({ value, label }: { value: string; label: string }) {
  return (
    <Menu.RadioItem value={value} closeOnClick={false} className="menu-item">
      {label}
      <Menu.RadioItemIndicator className="text-accent">✓</Menu.RadioItemIndicator>
    </Menu.RadioItem>
  );
}
