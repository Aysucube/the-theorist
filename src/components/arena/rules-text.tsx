import { Fragment } from "react";
import { Pip } from "../mana";

/** Card text with its {G} and {T} as symbols. */
export function RulesText({ text }: { text: string }) {
  return (
    <>
      {text.split(/(\{[^}]+\})/g).map((part, i) => {
        const symbol = part.match(/^\{([^}]+)\}$/)?.[1];
        if (!symbol) return <Fragment key={i}>{part}</Fragment>;
        if (symbol === "T" || symbol === "Q") return <Tap key={i} untap={symbol === "Q"} />;
        return <Pip key={i} symbol={symbol} className="mx-px align-[-0.2em]" />;
      })}
    </>
  );
}

function Tap({ untap }: { untap: boolean }) {
  return (
    <span className="mx-px inline-flex size-4 items-center justify-center rounded-full bg-zinc-300 align-[-0.2em] text-[10px] leading-none font-bold text-zinc-900" aria-label={untap ? "Untap" : "Tap"} role="img">
      {untap ? "↥" : "↷"}
    </span>
  );
}
