// Deploys Unveil and records the address in web/deployments.js for the app.
const fs = require("fs");
const path = require("path");
const hre = require("hardhat");

async function main() {
  const [deployer] = await hre.ethers.getSigners();
  if (!deployer) throw new Error("No deployer account. Set PRIVATE_KEY (see README).");
  const { chainId } = await hre.ethers.provider.getNetwork();
  const bal = await hre.ethers.provider.getBalance(deployer.address);
  console.log(`Network   ${hre.network.name} (chain ${chainId})`);
  console.log(`Deployer  ${deployer.address}  ·  ${hre.ethers.formatEther(bal)} USDC`);
  if (bal < hre.ethers.parseEther("0.1")) {
    throw new Error(`This wallet needs at least 0.1 USDC for gas. Get some at https://faucet.circle.com (network: Arc Testnet) for ${deployer.address}`);
  }

  const c = await hre.ethers.deployContract("Unveil");
  await c.waitForDeployment();
  const address = await c.getAddress();
  const block = (await c.deploymentTransaction().wait()).blockNumber;
  console.log(`Unveil    ${address}  (block ${block})`);

  const file = path.join(__dirname, "..", "web", "deployments.js");
  const existing = JSON.parse(fs.readFileSync(file, "utf8").replace(/^[\s\S]*?export default\s*/, "").replace(/;\s*$/, "") || "{}");
  existing[Number(chainId)] = { address, block, network: hre.network.name, deployedAt: new Date().toISOString() };
  fs.writeFileSync(file, `// Written by scripts/deploy.js. Keyed by chain ID.\nexport default ${JSON.stringify(existing, null, 2)};\n`);
  console.log(`Saved to web/deployments.js`);
}

main().catch((e) => { console.error(e); process.exit(1); });
