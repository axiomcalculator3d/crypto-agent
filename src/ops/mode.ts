export type RunMode = "paper-sim" | "demo" | "live";

export const LIVE_CONFIRM_PHRASE = "EU_ENTENDO_O_RISCO";

export interface ModeInputs {
  env: Record<string, string | undefined>;
  /** Contents of live.approved, or null if the file does not exist. */
  liveApprovedFile: string | null;
  /** Today's date, YYYY-MM-DD (UTC). */
  today: string;
}

export interface ModeResult {
  mode: RunMode;
  warnings: string[];
}

const hasDemoKeys = (env: ModeInputs["env"]) => Boolean(env.BINANCE_DEMO_API_KEY && env.BINANCE_DEMO_API_SECRET);
const hasLiveKeys = (env: ModeInputs["env"]) => Boolean(env.BINANCE_API_KEY && env.BINANCE_API_SECRET);

/**
 * Live needs all three locks (MODE=live, LIVE_CONFIRM phrase, live.approved dated today or later)
 * plus live keys. Anything missing falls back to a safe mode with a warning; never the other way.
 */
export function resolveMode({ env, liveApprovedFile, today }: ModeInputs): ModeResult {
  const warnings: string[] = [];
  const requested = (env.MODE ?? "paper-sim").trim();
  const fallback = (): RunMode => (hasDemoKeys(env) ? "demo" : "paper-sim");

  if (requested === "live") {
    const missing: string[] = [];
    if (env.LIVE_CONFIRM !== LIVE_CONFIRM_PHRASE) missing.push(`LIVE_CONFIRM=${LIVE_CONFIRM_PHRASE} no .env`);
    const approvedDate = liveApprovedFile?.trim().slice(0, 10) ?? "";
    if (!/^\d{4}-\d{2}-\d{2}$/.test(approvedDate) || approvedDate < today)
      missing.push(`arquivo live.approved com a data de hoje (${today}) ou posterior`);
    if (!hasLiveKeys(env)) missing.push("BINANCE_API_KEY e BINANCE_API_SECRET no .env");
    if (missing.length === 0) return { mode: "live", warnings };
    const fb = fallback();
    warnings.push(`MODE=live recusado; faltando: ${missing.join("; ")}. Rodando em ${fb}.`);
    return { mode: fb, warnings };
  }
  if (requested === "demo") {
    if (hasDemoKeys(env)) return { mode: "demo", warnings };
    warnings.push("MODE=demo sem BINANCE_DEMO_API_KEY/SECRET; rodando em paper-sim.");
    return { mode: "paper-sim", warnings };
  }
  if (requested !== "paper-sim") warnings.push(`MODE=${requested} desconhecido; rodando em paper-sim.`);
  return { mode: "paper-sim", warnings };
}
