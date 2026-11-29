/**
 * Operator-only: clears a latched kill switch after you have looked at what happened.
 * Resets the drawdown peak to current equity so the agent does not re-trigger immediately.
 * Run: npm run reset-kill -- <mode> --confirm
 */
import { existsSync } from "node:fs";
import { Journal } from "../src/journal/journal.ts";

const mode = process.argv[2] ?? "paper-sim";
const path = `state/journal-${mode}.sqlite`;
if (!process.argv.includes("--confirm")) {
  console.log(`Isto libera o kill switch de ${path}. Leia a última revisão em review/ antes. Rode de novo com --confirm.`);
  process.exit(1);
}
if (!existsSync(path)) {
  console.log(`${path} não existe`);
  process.exit(1);
}
const j = new Journal(path);
const eq = j.equitySince(0).at(-1)?.equity;
j.set("killLatched", false);
if (eq) j.set("peakEquity", eq);
j.event(Date.now(), "warn", `kill switch resetado pelo operador (peak = ${eq})`);
j.close();
console.log(`kill switch liberado; pico de equity redefinido para ${eq}`);
