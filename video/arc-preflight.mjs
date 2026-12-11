// Checks the two wallets before an Arc recording. Reads keys from the environment only.
import { JsonRpcProvider, Wallet, formatEther, parseEther } from "ethers";

const p = new JsonRpcProvider("https://rpc.testnet.arc.io", 5042002, { staticNetwork: true });
const amount = parseEther(process.env.AMOUNT || "25");
const buyer = new Wallet(process.env.CLIENT_KEY);
const seller = new Wallet(process.env.FREELANCER_KEY);
const [bb, sb] = await Promise.all([p.getBalance(buyer.address), p.getBalance(seller.address)]);
console.log(`Buyer   ${buyer.address}  ${Number(formatEther(bb)).toFixed(4)} USDC`);
console.log(`Seller  ${seller.address}  ${Number(formatEther(sb)).toFixed(4)} USDC`);
let ok = true;
if (buyer.address === seller.address) { console.log("!! Buyer and seller must be two different wallets."); ok = false; }
if (bb < amount + parseEther("0.5")) { console.log(`!! Buyer needs at least ${formatEther(amount + parseEther("0.5"))} USDC (escrow + gas).`); ok = false; }
if (sb < parseEther("0.1")) { console.log(`!! Seller needs at least 0.1 USDC for gas. Faucet: https://faucet.circle.com (Arc Testnet) -> ${seller.address}`); ok = false; }
process.exit(ok ? 0 : 1);
