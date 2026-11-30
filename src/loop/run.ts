/**
 * The 24/7 agent. Runs one cycle 5 s after every 15-minute candle close, and the
 * nightly review after 00:00 UTC. `--once` runs a single cycle and exits.
 * Start: npm run agent   |   one cycle: npm run agent -- --once
 */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { loadConfigFile } from "../config.ts";
import { DEFAULT_COPY } from "../copy/engine.ts";
import { startCopyFollower } from "../copy/live.ts";
import { parseCopyWallets } from "../copy/wallets.ts";
import { startDashboard } from "../dashboard/server.ts";
import { fetchKlines } from "../data/binance.ts";
import { BinanceExchange } from "../exchange/binance.ts";
import type { Exchange } from "../exchange/Exchange.ts";
import { PaperSimExchange } from "../exchange/paperSim.ts";
import { publicMarketData } from "../exchange/publicData.ts";
import { Journal } from "../journal/journal.ts";
import { makeAlerter } from "../ops/alerts.ts";
import { resolveMode } from "../ops/mode.ts";
import type { ReflexModel } from "../reflex/reflex.ts";
import { readWatchlist, tradableSymbols } from "../research/watchlist.ts";
import { reviewMarkdown } from "../review/nightly.ts";
import { CANDLE_MS } from "../types.ts";
import { runCycle } from "./cycle.ts";

const once = process.argv.includes("--once");
const env = process.env;
const alert = makeAlerter(env);
const today = new Date().toISOString().slice(0, 10);
const { mode, warnings } = resolveMode({
  env,
  liveApprovedFile: existsSync("live.approved") ? readFileSync("live.approved", "utf8") : null,
  today,
});
for (const w of warnings) await alert("warn", w);

if (!existsSync("models/reflex.json")) {
  await alert("error", "models/reflex.json não existe. Rode `npm run fetch` e `npm run backtest` primeiro.");
  process.exit(1);
}
const model = JSON.parse(readFileSync("models/reflex.json", "utf8")) as ReflexModel;
const cfg = loadConfigFile();
const symbols = tradableSymbols(readWatchlist(), mode);
if (symbols.length === 0) {
  await alert("error", `nenhum ativo liberado para ${mode} em research/watchlist.json`);
  process.exit(1);
}
mkdirSync("state", { recursive: true });
mkdirSync("review", { recursive: true });

// one agent at a time: a second copy (logon task + manual start) would double every order
const LOCK = "state/agent.lock";
if (!once && existsSync(LOCK)) {
  const pid = Number(readFileSync(LOCK, "utf8"));
  let alive = false;
  try {
    process.kill(pid, 0);
    alive = true;
  } catch {
    alive = false;
  }
  if (alive && pid !== process.pid) {
    await alert("warn", `outro agente já está rodando (pid ${pid}); saindo`);
    process.exit(0);
  }
}
if (!once) {
  writeFileSync(LOCK, String(process.pid));
  process.on("exit", () => {
    try {
      if (readFileSync(LOCK, "utf8") === String(process.pid)) rmSync(LOCK);
    } catch {}
  });
}
const journal = new Journal(`state/journal-${mode}.sqlite`);

let ex: Exchange;
if (mode === "paper-sim") {
  ex = new PaperSimExchange(publicMarketData(), journal, {
    startEquity: Number(env.PAPER_START_EQUITY ?? 10_000),
    feePct: cfg.strategy.takerFeePct,
    slippagePct: cfg.strategy.slippagePct,
    now: Date.now,
  });
} else if (mode === "demo") {
  ex = new BinanceExchange("demo", env.BINANCE_DEMO_API_KEY!, env.BINANCE_DEMO_API_SECRET!);
} else {
  ex = new BinanceExchange("live", env.BINANCE_API_KEY!, env.BINANCE_API_SECRET!);
}
const prepared = await ex.init(symbols, cfg.risk.maxLeverage);
for (const s of prepared.skipped) await alert("warn", `${s.symbol} ignorado: ${s.reason}`);
if (prepared.ok.length === 0) {
  await alert("error", "nenhum ativo pôde ser preparado na exchange");
  process.exit(1);
}
symbols.splice(0, symbols.length, ...prepared.ok);
await alert(
  mode === "live" ? "warn" : "info",
  `agente iniciado: modo ${mode}, ${symbols.length} ativos, limiar de confiança ${cfg.strategy.minDirectionConfidence}, Kelly ${model.oosSignals >= cfg.strategy.minOosSignals ? "liberado" : "travado no mínimo"}`,
);

async function nightly(now: number) {
  const until = Math.floor(now / 86_400_000) * 86_400_000;
  const since = until - 86_400_000;
  if (journal.get("lastReview", 0) >= until) return;
  const verdicts = journal.verdictsSince(since - 86_400_000).filter((v) => v.ts < until);
  const candles = new Map<string, Awaited<ReturnType<typeof fetchKlines>>>();
  for (const s of new Set(verdicts.map((v) => v.symbol))) candles.set(s, await fetchKlines(s, since - 2 * 86_400_000, now));
  const md = reviewMarkdown({
    since, until, mode, verdicts, candles,
    trades: journal.closedTradesSince(since).filter((t) => t.exitTs < until),
    equity: journal.equitySince(since).filter((e) => e.ts < until),
    events: journal.eventsSince(since).filter((e) => e.ts < until),
    cfg,
  });
  const file = `review/${new Date(since).toISOString().slice(0, 10)}-${mode}.md`;
  writeFileSync(file, md);
  journal.set("lastReview", until);
  await alert("info", `revisão noturna escrita em ${file}`);
}

async function tick() {
  const now = Date.now();
  try {
    const r = await runCycle({ ex, journal, model, cfg, symbols, now: () => now, log: (l, m) => void alert(l, m) });
    const counts: Record<string, number> = {};
    for (const d of r.decisions) counts[d.action] = (counts[d.action] ?? 0) + 1;
    writeFileSync(
      "state/heartbeat.json",
      JSON.stringify({ ts: new Date(now).toISOString(), mode, equity: r.equity, risk: r.risk, decisions: counts }, null, 2),
    );
    for (const d of r.decisions) if (d.action === "enter" || d.action === "exit") await alert("warn", `${d.action.toUpperCase()} ${d.symbol}: ${d.detail}`);
    console.log(`${new Date(now).toISOString()} ciclo ok: equity ${r.equity.toFixed(2)}, risco ${r.risk}, ${JSON.stringify(counts)}`);
  } catch (e) {
    journal.event(now, "error", `cycle failed: ${(e as Error).stack ?? e}`);
    await alert("error", `ciclo falhou: ${(e as Error).message}`);
  }
  try {
    await nightly(now);
  } catch (e) {
    await alert("warn", `revisão noturna falhou: ${(e as Error).message}`);
  }
}

if (once) {
  await tick();
  journal.close();
  process.exit(0);
}

// read-only dashboard on http://localhost:8787 (set DASHBOARD_PORT=0 to disable)
const dashboard = env.DASHBOARD_PORT === "0" ? null : startDashboard();

// paper copy of Polymarket wallets listed in COPY_WALLETS (comma separated, optional ":ratio" per wallet)
const followers = parseCopyWallets(env.COPY_WALLETS, Number(env.COPY_RATIO ?? DEFAULT_COPY.ratio))
  .flatMap(({ wallet, ratio }) => {
    // a Polymarket problem must never take the trading agent down
    try {
      return [
        startCopyFollower({
          wallet,
          cfg: { ...DEFAULT_COPY, bankroll: Number(env.COPY_BANKROLL ?? DEFAULT_COPY.bankroll), ratio },
          log: (l, m) => void alert(l, m),
        }),
      ];
    } catch (e) {
      void alert("error", `cópia de ${wallet} não iniciou: ${(e as Error).message}`);
      return [];
    }
  });

let stopping = false;
const stop = () => {
  stopping = true;
  console.log("parando depois do ciclo atual...");
};
process.on("SIGINT", stop);
process.on("SIGTERM", stop);

while (!stopping) {
  const now = Date.now();
  const next = (Math.floor(now / CANDLE_MS) + 1) * CANDLE_MS + 5_000;
  await new Promise((r) => setTimeout(r, next - now));
  if (stopping) break;
  await tick();
}
dashboard?.close();
for (const f of followers) f.stop();
journal.close();
