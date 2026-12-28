"use client";

import { definition } from "@/lib/arena";
import type { CardDef } from "@/lib/arena/types";
import type { CardView } from "@/lib/arena/view";
import { ManaCost } from "../mana";
import { Sigil } from "../theme/sigil";
import { CardFace } from "./card-face";
import { useHovered } from "./hover";
import { RulesText } from "./rules-text";

/** The card under the pointer, big enough to read, with what the engine leaves to you. */
export function Preview() {
  const hovered = useHovered();
  if (!hovered) {
    return (
      <div className="flex min-h-[23rem] flex-col items-center justify-center gap-3 rounded-2xl border border-dashed border-line-strong px-4 py-8 text-center text-xs text-muted">
        <Sigil className="size-14 text-accent/60" />
        Point at any card to read it here. Right-click one for everything you can do with it.
      </div>
    );
  }
  const card: CardView | undefined = "card" in hovered ? hovered.card : undefined;
  const def = definition(card?.def ?? ("def" in hovered ? hovered.def : ""));
  const shown = card ?? def;
  const other = def.other ? definition(def.other) : undefined;
  return (
    <div className="flex min-h-[23rem] shrink-0 flex-col gap-2">
      <div className="arena-preview mx-auto aspect-[488/680] w-full max-w-[15.5rem] rounded-[4.75%] shadow-[0_18px_50px_-18px_rgb(0_0_0/0.9),0_0_30px_-14px_rgb(90_176_255/0.7)]">
        <CardFace card={shown} />
      </div>
      <Words def={def} card={card} />
      {other && (
        <p className="text-[11px] leading-snug text-muted">
          <span className="font-medium text-foreground/80">Other side: {other.name}.</span> <RulesText text={other.text.replace(/~/g, other.name)} />
        </p>
      )}
    </div>
  );
}

function Words({ def, card }: { def: CardDef; card?: CardView }) {
  return (
    <div className="flex flex-col gap-1 text-xs leading-relaxed">
      <p className="flex items-center justify-between gap-2 font-semibold">
        <span className="truncate">{def.name}</span>
        <ManaCost cost={def.manaCost} />
      </p>
      <p className="text-[11px] text-muted">
        {def.typeLine}
        {card?.power !== undefined && ` · ${card.power}/${card.toughness}`}
        {card?.damage ? ` · ${card.damage} damage` : ""}
      </p>
      {/* The picture says it already, unless there isn't one. */}
      {def.text && !def.image && (
        <p className="max-h-36 overflow-y-auto whitespace-pre-line text-foreground/85">
          <RulesText text={def.text.replace(/~/g, def.name)} />
        </p>
      )}
      {def.unread.length > 0 && (
        <div className="rounded-lg border border-[#ffb35c]/35 bg-[#ffb35c]/8 px-2 py-1.5 text-[11px] leading-snug text-[#ffdcb0]">
          <p className="font-semibold">You do this part by hand</p>
          {def.unread.slice(0, 3).map((line, i) => (
            <p key={i} className="mt-0.5 opacity-90">
              <RulesText text={line.replace(/~/g, def.name)} />
            </p>
          ))}
        </div>
      )}
    </div>
  );
}
