import { loadHistory } from "../src/data/binance.ts";
const symbols = (process.argv[2] ?? "BTCUSDT,ETHUSDT,SOLUSDT,BNBUSDT,XRPUSDT,DOGEUSDT,ADAUSDT,LINKUSDT").split(",");
const days = Number(process.argv[3] ?? 540);
for (const s of symbols) {
  const h = await loadHistory(s, days);
  console.log(`${s}: ${h.candles.length} candles, ${h.funding.length} funding, ${new Date(h.candles[0]!.t).toISOString().slice(0,10)} -> ${new Date(h.candles.at(-1)!.t).toISOString()}`);
}
