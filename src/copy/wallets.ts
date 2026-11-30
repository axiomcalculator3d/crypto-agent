/**
 * COPY_WALLETS parser. Entries are comma separated; each is a wallet, optionally with its own
 * copy ratio after a colon: "0xabc...,0xdef...:0.52". Wallets without a ratio use `defaultRatio`.
 */
export interface CopyWallet {
  wallet: string;
  ratio: number;
}

export function parseCopyWallets(raw: string | undefined, defaultRatio: number): CopyWallet[] {
  const out = new Map<string, CopyWallet>();
  for (const part of (raw ?? "").split(",")) {
    const m = part.trim().match(/^(0x[0-9a-fA-F]{40})(?::([0-9]*\.?[0-9]+))?$/);
    if (!m) continue;
    const ratio = m[2] != null ? Number(m[2]) : defaultRatio;
    if (!(ratio > 0)) continue;
    out.set(m[1]!.toLowerCase(), { wallet: m[1]!.toLowerCase(), ratio });
  }
  return [...out.values()];
}
