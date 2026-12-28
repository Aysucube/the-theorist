"use client";

import type { ReactNode } from "react";
import type { Ask } from "@/lib/arena/types";
import type { TableView } from "@/lib/arena/view";
import { askedOfYou } from "@/lib/arena/wording";
import type { Answering } from "./answering";
import { hover } from "./hover";
import { countText } from "./prompt";
import { RulesText } from "./rules-text";
import { SEAT_COLORS } from "./seat-colors";
import { arena, type Snapshot } from "./store";

/** What passing does from here, in the words of the turn. */
function passWords(view: TableView): string {
  if (view.stack.length > 0) return view.stack[0].controller === 0 ? "Let it happen" : "Let it resolve";
  if (!view.seats[view.active].you) return "Pass";
  if (view.step === "main") return "Go to combat";
  if (view.step === "main2") return "End turn";
  return "Continue";
}

/** One line on what the table wants from you, and the buttons that answer it. */
export function PromptBar({ snapshot, view, answering, panel, source }: { snapshot: Snapshot; view: TableView; answering: Answering; /** The card that's asking. */ source?: string; /** Its question is in a panel of its own. */ panel: boolean }) {
  const { ask, skip } = snapshot;
  if (view.over) return null;
  if (!ask || skip) return <Watching snapshot={snapshot} view={view} />;
  if (panel || ask.ask === "mulligan") return null;
  return (
    <div role="status" className="arena-prompt pop-in flex flex-wrap items-center justify-center gap-x-3 gap-y-2 rounded-2xl border border-accent/45 bg-surface/95 px-4 py-1.5">
      <Question ask={ask} view={view} answering={answering} source={source} />
    </div>
  );
}

function Question({ ask, view, answering, source }: { ask: Ask; view: TableView; answering: Answering; source?: string }) {
  if (ask.ask === "priority") {
    const mine = view.seats[view.active].you;
    const top = view.stack[0];
    const last = view.step === "main2" || view.step === "end" || view.step === "cleanup";
    return (
      <>
        <Words>{top ? <>{top.controller === 0 ? "Your" : `${view.seats[top.controller].name}’s`} {top.name} is waiting to {top.kind === "spell" ? "resolve" : "happen"}</> : mine ? (view.step === "main" || view.step === "main2" ? "Your move" : `Your ${stepWords(view)}`) : `${view.seats[view.active].name}’s ${stepWords(view)}`}</Words>
        <Go hint="Space" onClick={() => arena.pass()}>
          {passWords(view)}
        </Go>
        {mine && !top && !last && (
          <Other hint="E" onClick={() => arena.pass("turn")}>
            End turn
          </Other>
        )}
        {!mine && (
          <Other hint="E" onClick={() => arena.pass("mine")}>
            Pass until my turn
          </Other>
        )}
      </>
    );
  }
  if (ask.ask === "targets" || ask.ask === "cards") {
    return (
      <>
        <Words>
          {source && <span className="text-accent">{source}: </span>}
          <RulesText text={askedOfYou(ask.text, source)} /> <span className="font-normal text-muted">{countText(answering.min, answering.max, answering.picked.length)}</span>
        </Words>
        {!(answering.min === 1 && answering.max === 1) && (
          <Go hint="Enter" disabled={!answering.ready} onClick={answering.confirm}>
            {answering.picked.length === 0 && answering.min === 0 ? "None" : "Confirm"}
          </Go>
        )}
        {ask.canCancel && (
          <Other hint="Esc" onClick={() => arena.answer({ cancel: true })}>
            Cancel
          </Other>
        )}
      </>
    );
  }
  if (ask.ask === "attack") {
    const n = answering.attacks.size;
    return (
      <>
        <Words>Choose attackers, going at</Words>
        <span role="radiogroup" aria-label="Who to attack" className="flex flex-wrap gap-1">
          {view.seats
            .filter((s) => !s.you && !s.lost)
            .map((s) => (
              <button key={s.seat} type="button" role="radio" aria-checked={answering.aim.to === s.seat} onClick={() => answering.clickPlayer(s.seat)} className="pill !py-1 text-xs" style={answering.aim.to === s.seat ? { background: SEAT_COLORS[s.seat], borderColor: SEAT_COLORS[s.seat] } : undefined}>
                {s.name}
              </button>
            ))}
        </span>
        {n < ask.able.length && (
          <Other hint="A" onClick={answering.everyone}>
            {n === 0 ? "All" : "The rest too"}
          </Other>
        )}
        {n > 0 && <Other onClick={answering.clear}>Clear</Other>}
        <Go hint="Enter" onClick={answering.confirm}>
          {n === 0 ? "Don’t attack" : `Attack with ${n}`}
        </Go>
      </>
    );
  }
  if (ask.ask === "block") {
    const n = answering.blocks.size;
    return (
      <>
        <Words>{answering.blocker !== null ? "Now click the attacker it blocks" : "Click a creature of yours to block with"}</Words>
        {n > 0 && <Other onClick={answering.clear}>Clear</Other>}
        <Go hint="Enter" onClick={answering.confirm}>
          {n === 0 ? "Don’t block" : `Block with ${n}`}
        </Go>
      </>
    );
  }
  return null;
}

const STEP_WORDS: Partial<Record<TableView["step"], string>> = { upkeep: "upkeep", draw: "draw step", main: "main phase", combat: "combat", attackers: "attack", blockers: "attack", firstDamage: "attack", damage: "attack", combatEnd: "combat", main2: "second main phase", end: "end step" };
const stepWords = (view: TableView) => STEP_WORDS[view.step] ?? "turn";

/** While the others play: whose turn it is, and a way to step in. */
function Watching({ snapshot, view }: { snapshot: Snapshot; view: TableView }) {
  const { skip, holding } = snapshot;
  const active = view.seats[view.active];
  return (
    <div role="status" className="flex items-center gap-3 rounded-2xl border border-line bg-surface/85 px-4 py-1.5 text-xs text-muted">
      <span className="spinner size-4" aria-hidden />
      <span>{skip === "mine" ? "Passing until your turn" : skip === "turn" ? "Ending the turn" : active.you ? "Your turn" : `${active.name} is playing`}</span>
      {skip ? (
        <button type="button" className="btn btn-secondary btn-xs" onClick={() => arena.stopNext()}>
          Stop passing
        </button>
      ) : holding ? (
        <span className="font-medium text-accent">You’re next</span>
      ) : (
        !active.you && (
          <button type="button" className="btn btn-ghost btn-xs" onClick={() => arena.stopNext()} title="Ask me the next time I could do something">
            Wait, let me act
          </button>
        )
      )}
    </div>
  );
}

const Words = ({ children }: { children: ReactNode }) => <p className="max-w-xl text-[13px] leading-snug font-medium text-balance">{children}</p>;

function Go({ children, onClick, hint, disabled }: { children: ReactNode; onClick: () => void; hint: string; disabled?: boolean }) {
  return (
    <button type="button" className="btn btn-primary btn-sm" onClick={onClick} disabled={disabled}>
      {children} <kbd className="hidden font-sans text-[10px] opacity-60 lg:inline">{hint}</kbd>
    </button>
  );
}
function Other({ children, onClick, hint }: { children: ReactNode; onClick: () => void; hint?: string }) {
  return (
    <button type="button" className="btn btn-secondary btn-sm" onClick={onClick}>
      {children} {hint && <kbd className="hidden font-sans text-[10px] text-muted lg:inline">{hint}</kbd>}
    </button>
  );
}

/** Parts of cards the engine leaves to you, until you say they're done. */
export function ByHand({ snapshot }: { snapshot: Snapshot }) {
  if (snapshot.todo.length === 0) return null;
  return (
    <ul className="flex max-w-2xl flex-col gap-1.5">
      {snapshot.todo.map((line) => (
        <li key={line.n} onPointerEnter={() => line.cards?.[0] && hover({ def: line.cards[0] })} className="pop-in flex items-center gap-3 rounded-xl border border-[#ffb35c]/45 bg-[#1d1610]/95 px-3 py-1.5 text-[12px] leading-snug text-[#ffdcb0] backdrop-blur">
          <span className="min-w-0 flex-1">
            <b className="mr-1.5 font-semibold text-[#ffb35c]">Yours to do</b>
            <RulesText text={line.text} />
          </span>
          <button type="button" className="btn btn-xs shrink-0 border-[#ffb35c]/50 text-[#ffdcb0]" onClick={() => arena.finished(line)}>
            Done
          </button>
        </li>
      ))}
    </ul>
  );
}
