import { describe, expect, it } from "vitest";
import { parseCopyWallets } from "../src/copy/wallets.ts";

const A = "0xB392b0234600393289f7a5a0dc32af604ea0fc73";
const B = "0xa991049a265f0f29f8a1a8856b170ad799c10935";

describe("parseCopyWallets", () => {
  it("reads wallets with and without a per-wallet ratio", () => {
    expect(parseCopyWallets(` ${A} , ${B}:0.52 `, 0.02)).toEqual([
      { wallet: A.toLowerCase(), ratio: 0.02 },
      { wallet: B, ratio: 0.52 },
    ]);
  });
  it("drops junk, zero ratios and duplicates", () => {
    expect(parseCopyWallets(`0x123,${B}:0,${A}:abc,${A}:.5,${A.toLowerCase()}:0.3`, 0.02)).toEqual([{ wallet: A.toLowerCase(), ratio: 0.3 }]);
    expect(parseCopyWallets(undefined, 0.02)).toEqual([]);
  });
});
