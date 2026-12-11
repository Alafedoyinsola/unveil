// One-time Morse setup: Sui testnet key -> testnet SUI from the faucet -> "Unveil deliveries" publication.
// Safe to re-run: it reuses whatever already exists in .morse/.
import { requestSuiFromFaucetV2, getFaucetHost } from "@mysten/sui/faucet";
import { loadKey, suiBalance, ensurePublication } from "../server/morse.mjs";

const kp = loadKey({ create: true });
const address = kp.toSuiAddress();
console.log(`Sui address  ${address}`);

let bal = await suiBalance(address);
if (bal < 50_000_000n) {
  console.log("Requesting testnet SUI from the faucet…");
  try {
    await requestSuiFromFaucetV2({ host: getFaucetHost("testnet"), recipient: address });
    for (let i = 0; i < 20 && (bal = await suiBalance(address)) < 50_000_000n; i++) await new Promise((r) => setTimeout(r, 1500));
  } catch (e) {
    console.log(`Faucet refused: ${e.message}`);
  }
}
console.log(`SUI balance  ${Number(bal) / 1e9}`);
if (bal < 50_000_000n) {
  console.log(`\nFund this address with testnet SUI, then re-run:\n  https://faucet.sui.io/?address=${address}`);
  process.exit(2);
}

const cfg = await ensurePublication(kp);
console.log(`Publication  ${cfg.publicationId}`);
console.log(`Collection   ${cfg.collection}`);
console.log("Morse is ready.");
