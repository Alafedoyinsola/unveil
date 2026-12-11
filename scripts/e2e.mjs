// End-to-end run of a full commission against a live chain and the real Walrus testnet.
//
//   Local:  npm run chain   (other terminal)   ->  npm run deploy:local  ->  npm run e2e
//   Arc:    CHAIN=5042002 CLIENT_KEY=0x.. FREELANCER_KEY=0x.. npm run e2e
//
// Uses the exact same sealing code and Walrus client as the web app.
import { JsonRpcProvider, Wallet, Contract, parseEther, formatEther } from "ethers";
import { ABI, NETWORKS, DEV_KEYS } from "../web/lib/chain.js";
import { deriveBuyerKey, deriveShareA, sealWork, openWork } from "../web/lib/seal.js";
import { walrusFor } from "../web/lib/walrus.js";
import DEPLOYMENTS from "../web/deployments.js";

const chainId = Number(process.env.CHAIN || 31337);
const net = NETWORKS[chainId];
const dep = DEPLOYMENTS[chainId];
if (!dep) throw new Error(`No deployment for chain ${chainId}. Deploy first.`);

const provider = new JsonRpcProvider(net.rpc, chainId, { staticNetwork: true });
const local = chainId === 31337;
const client = new Wallet(local ? DEV_KEYS.client : process.env.CLIENT_KEY, provider);
const freelancer = new Wallet(local ? DEV_KEYS.freelancer : process.env.FREELANCER_KEY, provider);
const stranger = Wallet.createRandom();
const walrus = walrusFor(net.walrus);
const c = new Contract(dep.address, ABI, provider);
const amount = parseEther(process.env.AMOUNT || (local ? "250" : "1"));
const link = (h) => (net.explorer ? `${net.explorer}/tx/${h}` : h);
const t0 = Date.now();
const step = (s) => console.log(`\n[${((Date.now() - t0) / 1000).toFixed(1)}s] ${s}`);

step(`Unveil on ${net.name} at ${dep.address}`);
console.log(`  buyer  ${client.address}  ${formatEther(await provider.getBalance(client.address))} USDC`);
console.log(`  seller ${freelancer.address}  ${formatEther(await provider.getBalance(freelancer.address))} USDC`);

step("1. Buyer derives key, stores brief on Walrus, locks USDC on Arc");
const buyerKey = await deriveBuyerKey(client, chainId, dep.address);
const brief = await walrus.upload(new TextEncoder().encode(JSON.stringify({ title: "E2E logo pack", brief: "Three logo variants, SVG + PNG." })), 2);
console.log(`  brief blob   ${brief.blobId}`);
const latest = (await provider.getBlock("latest")).timestamp;
let tx = await c.connect(client).createJob(freelancer.address, "E2E logo pack", brief.blobId, buyerKey.compressedPublicKey, latest + 86400, 120, { value: amount });
let rc = await tx.wait();
const id = c.interface.parseLog(rc.logs.find((l) => l.address.toLowerCase() === dep.address.toLowerCase())).args.id;
console.log(`  job #${id}      ${link(tx.hash)}`);

step("2. Seller encrypts, seals half B to buyer, stores on Walrus, commits on Arc");
const work = new TextEncoder().encode(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><circle cx="5" cy="5" r="4" fill="#a8432f"/></svg>\n<!-- secret deliverable ${Date.now()} -->`);
const job0 = await c.getJob(id);
const shareA = await deriveShareA(freelancer, chainId, dep.address, id);
const sealed = await sealWork(work, "logo.svg", "image/svg+xml", job0.buyerPubKey, shareA);
// Publish the sealed work through Morse (Walrus blob + Sui record) when it is set up.
const morse = await import("../server/morse.mjs");
let cipherBlob, morseRef = "";
if (morse.loadKey() && morse.loadConfig()) {
  const m = await morse.publish(sealed.cipher, { name: `unveil-e2e-${chainId}-job-${id}` });
  cipherBlob = { blobId: m.blobId }; morseRef = m.morseRef;
  console.log(`  morse entry  ${m.morseRef}  (Sui tx ${m.digest})`);
} else {
  cipherBlob = await walrus.upload(sealed.cipher, 2);
  console.log("  (Morse not set up: stored on Walrus directly)");
}
console.log(`  sealed blob  ${cipherBlob.blobId}  (${sealed.cipher.length} bytes)`);
const raw = await walrus.download(cipherBlob.blobId);
console.log(`  walrus readback matches ciphertext: ${Buffer.compare(Buffer.from(raw), Buffer.from(sealed.cipher)) === 0}`);
console.log(`  plaintext visible in ciphertext? ${Buffer.from(raw).includes(Buffer.from("secret deliverable"))}`);
tx = await c.connect(freelancer).deliver(id, cipherBlob.blobId, "", morseRef, sealed.contentHash, sealed.shareAHash, sealed.ephemeralPubKey, sealed.sealedShareB);
await tx.wait();
console.log(`  delivered    ${link(tx.hash)}`);

step("3. Buyer accepts");
tx = await c.connect(client).accept(id); await tx.wait();
console.log(`  accepted     ${link(tx.hash)}`);

step("4. Seller unveils: reveals half A and gets paid in one transaction");
tx = await c.connect(freelancer).unveil(id, shareA); rc = await tx.wait();
const gas = rc.gasUsed * (rc.gasPrice ?? rc.effectiveGasPrice ?? 0n);
const before = await provider.getBalance(freelancer.address, rc.blockNumber - 1);
const after = await provider.getBalance(freelancer.address, rc.blockNumber);
console.log(`  unveiled     ${link(tx.hash)}`);
console.log(`  seller received ${formatEther(after - before + gas)} USDC (escrow was ${formatEther(amount)})`);

step("5. Buyer fetches from Walrus and opens");
const job = await c.getJob(id);
const again = await deriveBuyerKey(client, chainId, dep.address);
const opened = await openWork(await walrus.download(job.cipherBlobId), again, job);
if (morseRef) {
  const rec = await morse.readEntry(Number(morseRef.split("/").pop()));
  console.log(`  morse record on Sui: entry "${rec.name}", ${rec.revisions.length} revision(s); Arc stores ${job.morseRef}`);
}
console.log(`  ${opened.name}  verified=${opened.verified}  matches original=${Buffer.compare(Buffer.from(opened.bytes), Buffer.from(work)) === 0}`);

step("6. A stranger with the public half A and the public blob tries to open it");
try {
  await openWork(await walrus.download(job.cipherBlobId), await deriveBuyerKey(stranger, chainId, dep.address), job);
  console.log("  !! stranger opened it: FAIL"); process.exitCode = 1;
} catch { console.log("  refused: sealed to the buyer ✓"); }

if (!opened.verified) process.exitCode = 1;
step(process.exitCode ? "E2E FAILED" : "E2E PASSED");
