/**
 * Verifies the Binance adapter against Binance Demo Trading (fake money):
 * open the smallest BTCUSDT long, place stop + target as algo orders, read them back,
 * replace them (reconcile path), then cancel and close, and confirm the account is flat.
 * Refuses to run unless the adapter is on the demo host.
 * Run: npm run demo-smoke
 */
import { BinanceExchange } from "../src/exchange/binance.ts";
import { roundStep } from "../src/exchange/Exchange.ts";

const key = process.env.BINANCE_DEMO_API_KEY;
const secret = process.env.BINANCE_DEMO_API_SECRET;
if (!key || !secret) {
  console.error("Faltam BINANCE_DEMO_API_KEY e BINANCE_DEMO_API_SECRET no .env");
  process.exit(1);
}
const SYMBOL = "BTCUSDT";
const ex = new BinanceExchange("demo", key, secret);
let step = 0;
const ok = (msg: string) => console.log(`OK ${++step}. ${msg}`);
let opened = false;

try {
  await ex.init([SYMBOL], 3);
  ok("conectado ao Demo Trading (host demo conferido), margem isolada, alavancagem 3x");
  const eq = await ex.equity();
  ok(`equity demo: ${eq.toFixed(2)} USDT`);
  const before = (await ex.positions()).filter((p) => p.symbol === SYMBOL);
  if (before.length) throw new Error(`já existe posição em ${SYMBOL}; feche no site demo antes do teste`);
  const r = await ex.rules(SYMBOL);
  const candles = await ex.closedCandles(SYMBOL, 20);
  const px = candles.at(-1)!.c;
  ok(`regras ${JSON.stringify(r)}; último fechamento ${px}; ${candles.length} candles fechados`);
  const qty = Math.max(r.minQty, roundStep((r.minNotional * 1.2) / px + r.step, r.step));
  const fill = await ex.marketOrder(SYMBOL, "buy", qty, `smoke${Date.now().toString(36)}`, false);
  opened = true;
  ok(`entrada a mercado: ${fill.qty} @ ${fill.price}`);
  const pos = (await ex.positions()).find((p) => p.symbol === SYMBOL);
  if (!pos || pos.side !== "long") throw new Error(`posição não apareceu corretamente: ${JSON.stringify(pos)}`);
  ok(`posição lida: ${pos.side} ${pos.qty} @ ${pos.entry}`);
  await ex.placeStop(SYMBOL, "long", fill.price * 0.97, `sm-s-${Date.now().toString(36)}`);
  await ex.placeTakeProfit(SYMBOL, "long", fill.price * 1.03, `sm-t-${Date.now().toString(36)}`);
  ok("stop (-3%) e alvo (+3%) enviados como algo orders");
  let prot = await ex.protection(SYMBOL);
  if (!prot.stop || !prot.tp) throw new Error(`proteção não foi lida de volta: ${JSON.stringify(prot)}`);
  ok(`proteção lida de volta: ${JSON.stringify(prot)}`);
  await ex.cancelProtection(SYMBOL);
  prot = await ex.protection(SYMBOL);
  if (prot.stop || prot.tp) throw new Error(`cancelamento não removeu as ordens: ${JSON.stringify(prot)}`);
  ok("cancelamento das algo orders confirmado");
  await ex.placeStop(SYMBOL, "long", fill.price * 0.97, `sm-s2-${Date.now().toString(36)}`);
  await ex.placeTakeProfit(SYMBOL, "long", fill.price * 1.03, `sm-t2-${Date.now().toString(36)}`);
  prot = await ex.protection(SYMBOL);
  if (!prot.stop || !prot.tp) throw new Error("recolocar proteção falhou");
  ok("recolocação (caminho da reconciliação) confirmada");
  await ex.cancelProtection(SYMBOL);
  const exit = await ex.marketOrder(SYMBOL, "sell", pos.qty, `smx${Date.now().toString(36)}`, true);
  opened = false;
  ok(`saída reduce-only: ${exit.qty} @ ${exit.price}`);
  const after = (await ex.positions()).filter((p) => p.symbol === SYMBOL);
  if (after.length) throw new Error(`posição ainda aberta: ${JSON.stringify(after)}`);
  ok(`conta zerada em ${SYMBOL}; equity ${(await ex.equity()).toFixed(2)} USDT`);
  console.log("\nTESTE DEMO PASSOU: a integração com a Binance funciona de ponta a ponta.");
} catch (e) {
  console.error(`\nFALHOU no passo ${step + 1}: ${(e as Error).message}`);
  if (opened) {
    try {
      await ex.cancelProtection(SYMBOL);
      const p = (await ex.positions()).find((x) => x.symbol === SYMBOL);
      if (p) await ex.marketOrder(SYMBOL, p.side === "long" ? "sell" : "buy", p.qty, `smc${Date.now().toString(36)}`, true);
      console.error("posição de teste fechada na limpeza");
    } catch (e2) {
      console.error(`ATENÇÃO: feche a posição de teste no site demo à mão (${(e2 as Error).message})`);
    }
  }
  process.exit(1);
}
