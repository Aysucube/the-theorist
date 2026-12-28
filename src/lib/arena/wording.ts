// The engine speaks of every player in the third person ("You casts Sol
// Ring"). This puts what it says about you the way someone at the table would.

const ODD: Record<string, string> = { has: "have", is: "are", was: "were", does: "do", goes: "go" };

/** "casts" → "cast", "scries" → "scry", "discards" → "discard". */
function plural(verb: string): string {
  if (ODD[verb]) return ODD[verb];
  if (/[^aeiou]ies$/.test(verb)) return verb.replace(/ies$/, "y");
  if (/(?:s|x|z|ch|sh)es$/.test(verb) && !/(?:os|us|is)es$/.test(verb)) return verb.replace(/es$/, "");
  return verb.endsWith("s") && !verb.endsWith("ss") ? verb.slice(0, -1) : verb;
}

/** A line of the log, said to the person sitting in the seat named "You". */
export function saidToYou(text: string): string {
  if (/^Turn \d+: You$/.test(text)) return text.replace(": You", ": your turn");
  const owned = text.match(/^You['’]s (.*)$/);
  if (owned) return `Your ${owned[1]}`;
  const [, verb, rest] = text.match(/^You (\w+)(.*)$/) ?? [];
  // The few lines with a second verb, spelled out so the "and" in a card's name is left alone.
  if (verb) return `You ${plural(verb)}${rest.replace(/ their /g, " your ").replace(/ themselves\b/g, " yourself").replace(/ and (finds|loses)(?= nothing$| \d+ life$)/, (_, second) => ` and ${plural(second)}`)}`;
  // "attacks You with…", "3 to You (37)", "→ You": never the You in a card's name.
  return text.replace(/(attacks|→|, | to| from| at) You(?= with |[,:()]| \(|$)/g, "$1 you").replace(/^(.*[^'’]) You$/, "$1 you");
}

/** A question as its card would ask it: "Path to Exile: may search their library…" is under Path to Exile's name already. */
export function askedOfYou(text: string, card?: string): string {
  const said = (card && text.startsWith(`${card}: `) ? text.slice(card.length + 2) : text).replace(/^(?:You )?may /, "").replace(/ their /g, " your ").replace(/~/g, card ?? "it");
  return said.charAt(0).toUpperCase() + said.slice(1);
}
