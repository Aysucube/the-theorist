import { describe, expect, it } from "vitest";
import type { CardView } from "@/lib/arena/view";
import { fitHeight } from "./board";

const cards = (n: number, tapped = 0) => Array.from({ length: n }, (_, i) => ({ tapped: i < tapped, attachments: [] }) as unknown as CardView);

describe("fitHeight", () => {
  it("never goes over the most it's given, and stays big enough to click", () => {
    expect(fitHeight(cards(1), 1000, 400, 168).height).toBe(168);
    expect(fitHeight(cards(80), 200, 60, 168).height).toBe(34);
  });

  it("shrinks cards as more arrive, and starts a new line when that keeps them bigger", () => {
    const heights = [4, 10, 20, 40].map((n) => fitHeight(cards(n), 900, 300, 168));
    expect(heights.map((h) => h.height)).toEqual([...heights.map((h) => h.height)].sort((a, b) => b - a));
    expect(heights[0].lines).toBe(1);
    expect(heights[3].lines).toBeGreaterThan(1);
  });

  it("leaves room for tapped cards lying on their side", () => {
    expect(fitHeight(cards(8, 8), 700, 200, 168).height).toBeLessThan(fitHeight(cards(8), 700, 200, 168).height);
  });
});
