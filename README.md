# Unveil

**The work stays sealed until the money moves.**

Unveil is escrow for digital work where neither side has to trust the other. The buyer locks USDC on **Arc**. The seller encrypts the finished work and stores it on **Walrus**. The key that opens the file is released by **the same transaction that pays the seller**: not one block earlier, not one block later.

| | |
|---|---|
| **Demo video** (1:51, recorded live on Arc testnet) | [video/Unveil-demo-arc.mp4](video/Unveil-demo-arc.mp4) |
| **Contract on Arc testnet** | [`0x4B774B1b2Bb88d4FcD84E6d3502735d91e961f8F`](https://testnet.arcscan.app/address/0x4B774B1b2Bb88d4FcD84E6d3502735d91e961f8F) |
| **Morse publication** (Sui testnet) | [`0x4d8bf384…3ff30000`](https://suiscan.xyz/testnet/object/0x4d8bf384d29367f66d667ba3f7f620d24d8adbd70039abb32f1ec61b3ff30000), collection `deliveries` |
| **Settled demo job** | Job #2: 25 USDC, sealed work at Morse entry `deliveries/5`, released by `unveil()` |

```bash
git clone https://github.com/Alafedoyinsola/unveil && cd unveil && npm install
npm test            # 10 contract tests
```

## The problem

Every freelance or digital-goods deal has the same standoff: whoever goes first takes the risk. Pay first and the seller can vanish. Deliver first and the buyer can take the file and dispute. Normal escrow only moves the trust to a middleman, who still has to judge whether "the file was delivered".

## The idea: a key split across two chains' jobs

```
K = shareA ⊕ shareB                          (AES-256-GCM key for the work)

shareB → sealed to the buyer with ECDH       stored on Arc at delivery; only the buyer can open it
shareA → hash-locked on Arc                   keccak256(shareA) committed at delivery,
                                              revealed in the unveil() call that pays the seller
work   → encrypted in the browser             stored on Walrus; its blob ID and sha256 are committed on Arc
```

| Party | Can't cheat because |
|---|---|
| Seller | The contract pays only against the exact `shareA` committed at delivery, and the Walrus blob is content-addressed, so the file can't be swapped later. |
| Buyer | Before payment they hold only `shareB`. `shareA` appears in the transaction that pays the seller. |
| Everyone else | `shareA` is public after settlement but opens nothing without `shareB`, which is sealed to the buyer's key. Settlement is public; the file stays private. |
| A silent buyer | When the review window lapses, silence counts as acceptance and the seller can unveil. |
| A vanished seller | The buyer refunds after the deadline, or 2 days after accepting if the seller never unveils. |

**No keys to store.** Both the buyer's ECDH key and the seller's `shareA` are derived from a wallet signature (`keccak256(signature)`), so the same wallet re-creates them on any device. Nothing is kept in local storage.

## Why Arc and why Walrus

- **Arc** uses USDC as its native gas token, so escrow, gas and payout are all the same dollar. The money is held as plain `msg.value`: one transaction to fund, with no token approvals. Fast finality makes the "pay and reveal" moment feel instant.
- **Walrus** stores the encrypted work, the public preview and the brief as content-addressed blobs. Large files cost almost nothing on-chain, and the blob ID on Arc is a permanent, verifiable pointer to exactly what was delivered.

Neither half works without the other. Arc can't hold a 40 MB design file, and Walrus can't hold money or enforce a deal.

## Morse: the record of what was delivered

Every sealed delivery is published through [Morse](https://www.morsecms.xyz/) as an entry in the
"Unveil deliveries" publication: the ciphertext goes to Walrus, and Morse's Sui contracts record the
blob, the author, the time and the revision. The entry reference (`morse:<publication>/deliveries/<n>`)
is committed on Arc with the delivery, so the Arc escrow, the Walrus bytes and the Sui record all point
at the same file.

Publishing runs through a small relay in `scripts/serve.js` (`POST /api/morse/publish`) holding a Sui
testnet key in `.morse/` (gitignored). The public Walrus publisher pays for storage; the relay pays only
Sui gas. Setup, once:

```bash
npm run morse:setup     # creates the Sui key; fund it at faucet.sui.io, then run again
```

## Lifecycle

```
createJob (payable)  →  Funded
deliver              →  Delivered      (sealed on Walrus, commitments on Arc)
accept   / reject    →  Accepted / Refunded (work stays sealed forever)
unveil(shareA)       →  Released       (seller paid + key revealed, atomically)
refund               →  Refunded       (missed deadline, or seller never unveiled)
```

## Run it

Needs Node 18 or later.

```bash
npm install
npm test                      # 10 contract tests, using the real sealing crypto
```

### Local, with no wallet needed

```bash
npm run chain                 # terminal 1: local chain
npm run deploy:local          # terminal 2
npm run e2e                   # full flow against the real Walrus testnet
npm run serve                 # http://localhost:5173
```

Open three tabs to play every role with built-in dev accounts:
`http://localhost:5173/?dev=client`, `?dev=freelancer` and `?dev=stranger`.

### Arc Testnet

1. Get testnet USDC from Circle's faucet (https://faucet.circle.com, choose Arc Testnet) for the deployer, the buyer wallet and the seller wallet.
2. Deploy:
   ```bash
   npm run deploy:arc            # asks for the deployer key in a hidden prompt
   ```
   This writes the address into `web/deployments.js`, and the app switches to Arc automatically.
3. `npm run serve`, open http://localhost:5173 with MetaMask or Rabby. The app adds Arc Testnet to the wallet if it's missing.
4. Optional live end-to-end run on Arc:
   ```bash
   CHAIN=5042002 CLIENT_KEY=0x... FREELANCER_KEY=0x... npm run e2e
   ```

The web app is a static folder (`web/`), so it can also be hosted anywhere, including as a Walrus Site.

### Mainnet notes

- **Walrus mainnet** has no free public publisher. Set `WALRUS.mainnet.publisher` in `web/lib/walrus.js` to a publisher you run or pay for. The aggregator is already set.
- **Arc mainnet**: add its chain ID, RPC and explorer to `NETWORKS` in `web/lib/chain.js` and to `hardhat.config.js` once it's open for deployments.

## Network details (verified 11 Dec 2026)

| | |
|---|---|
| Arc Testnet chain ID | `5042002` |
| Arc RPC | `https://rpc.testnet.arc.io` |
| Arc explorer | `https://testnet.arcscan.app` |
| Native gas | USDC, 18 decimals (the ERC-20 view at `0x3600…0000` uses 6) |
| Walrus publisher | `https://publisher.walrus-testnet.walrus.space` |
| Walrus aggregator | `https://aggregator.walrus-testnet.walrus.space` |

## Files

```
contracts/Unveil.sol     escrow + hash-lock + commitments
test/Unveil.test.js      10 tests incl. wrong-key, stranger, silence, refunds
web/lib/seal.js          key derivation, split key, ECDH sealing, AES-GCM (browser + Node)
web/lib/walrus.js        Walrus HTTP client
server/morse.mjs         Morse publishing (Walrus blob + Sui record)
web/lib/chain.js         ABI + networks
web/app.js               the app
scripts/deploy.js        deploys and writes web/deployments.js
scripts/e2e.mjs          full live run: Arc (or local) + real Walrus
```

## Honest limits

- The contract can't see inside the encrypted file. A seller could seal junk that still matches their own hash. The public preview, the buyer's review window and the content hash (which the buyer checks after opening) reduce this risk. Full protection would need a zero-knowledge proof of the file's contents, which is the natural next step.
- Testnet Walrus blobs expire after their storage epochs (the app buys 10).
