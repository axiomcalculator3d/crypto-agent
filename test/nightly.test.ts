import { describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.ts";
import { realizedLabels, reviewMarkdown } from "../src/review/nightly.ts";
import type { Candle } from "../src/types.ts";
import { CANDLE_MS } from "../src/types.ts";

const cfg = loadConfig({ strategy: { horizon: 2 } });
const cs: Candle[] = [
  { t: 0, o: 100, h: 100, l: 100, c: 100, v: 1 },
  { t: CANDLE_MS, o: 100, h: 104, l: 99.9, c: 103, v: 1 },
  { t: 2 * CANDLE_MS, o: 103, h: 103, l: 103, c: 103, v: 1 },
  { t: 3 * CANDLE_MS, o: 103, h: 103, l: 103, c: 103, v: 1 },
];
const v = (ts: number) => ({ ts, symbol: "A", close: 100, atr: 1, pLong: 0.4, pShort: 0.2, confidence: 0.1, choice: "long", action: "hold" });

describe("nightly review", () => {
  it("labels verdicts only after their horizon has passed", () => {
    const l = realizedLabels([v(0), v(2 * CANDLE_MS)], new Map([["A", cs]]), cfg);
    expect(l).toHaveLength(1);
    expect(l[0]!.y).toBe("long");
  });

  it("writes a report with account, calibration and proposals", () => {
    const md = reviewMarkdown({
      since: 0, until: 4 * CANDLE_MS, mode: "paper-sim", verdicts: [v(0)], candles: new Map([["A", cs]]),
      trades: [{ symbol: "A", side: "long", pnl: 12, reason: "target", pWin: 0.5 }],
      equity: [{ ts: 0, equity: 1000 }, { ts: 1, equity: 1012 }],
      events: [{ ts: 0, level: "warn", message: "data error" }], cfg,
    });
    expect(md).toContain("1000.00 → 1012.00");
    expect(md).toContain("Calibração ao vivo (1 previsões");
    expect(md).toContain("nenhuma entrada no período");
    expect(md).toContain("data error");
  });
});
