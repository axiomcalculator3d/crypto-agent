/** Console always; Telegram too when TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID are set (free). */
export function makeAlerter(env: Record<string, string | undefined>) {
  const token = env.TELEGRAM_BOT_TOKEN;
  const chat = env.TELEGRAM_CHAT_ID;
  return async (level: "info" | "warn" | "error", msg: string) => {
    const line = `${new Date().toISOString()} [${level}] ${msg}`;
    if (level === "error") console.error(line);
    else console.log(line);
    if (!token || !chat || level === "info") return;
    try {
      await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ chat_id: chat, text: `[crypto-agent ${level}] ${msg}` }),
        signal: AbortSignal.timeout(10_000),
      });
    } catch {
      console.error(`${line} (telegram send failed)`);
    }
  };
}
