import type { Metadata } from "next";
import { ArenaPage } from "@/components/arena/arena-page";
import { PageHeader } from "@/components/theme/page-header";
import { PageTransition } from "@/components/theme/page-transition";

export const metadata: Metadata = {
  title: "Battle Arena",
};

// Everything happens in the browser: the rules, the opponents and the saved game.
export default function BattleArenaPage() {
  return (
    <PageTransition>
      <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col gap-8 px-4 py-12 sm:px-6">
        <PageHeader
          feature="arena"
          eyebrow="You against three commanders"
          description="A full game of Commander against the computer. Choose the four decks or let the sites deal you random ones; the stack, the triggers and the rules take care of themselves."
        />
        <ArenaPage />
      </main>
    </PageTransition>
  );
}
