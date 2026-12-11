// Morse integration: every sealed delivery is published as an entry in the "Unveil deliveries"
// Morse publication. Bytes go to Walrus (via the public publisher, which pays storage);
// the record (blob, author, time, revision) goes to Sui through Morse's contracts.
//
// State lives in .morse/ (gitignored): key.json (Sui testnet key) and config.json (publication IDs).
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { SuiGrpcClient } from "@mysten/sui/grpc";
import { Ed25519Keypair } from "@mysten/sui/keypairs/ed25519";
import {
  KeypairAdapter, morseConfig, RpcPublicationReader, createPublication, createCollection,
  addEntry, HttpPublisherWriteAdapter,
} from "@arcadiasystems/morse-sdk";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
export const DIR = path.join(ROOT, ".morse");
const KEY = path.join(DIR, "key.json");
const CFG = path.join(DIR, "config.json");
export const NETWORK = "testnet";
export const PUBLISHER = "https://publisher.walrus-testnet.walrus.space";
export const COLLECTION = "deliveries";

export function loadKey({ create = false } = {}) {
  if (fs.existsSync(KEY)) return Ed25519Keypair.fromSecretKey(JSON.parse(fs.readFileSync(KEY, "utf8")).secretKey);
  if (!create) return null;
  fs.mkdirSync(DIR, { recursive: true });
  const kp = new Ed25519Keypair();
  fs.writeFileSync(KEY, JSON.stringify({ secretKey: kp.getSecretKey(), address: kp.toSuiAddress() }, null, 2), { mode: 0o600 });
  return kp;
}
export const loadConfig = () => (fs.existsSync(CFG) ? JSON.parse(fs.readFileSync(CFG, "utf8")) : null);
export const saveConfig = (c) => fs.writeFileSync(CFG, JSON.stringify(c, null, 2));

export async function suiBalance(address) {
  const config = morseConfig({ network: NETWORK });
  const client = new SuiGrpcClient({ network: NETWORK, baseUrl: config.rpcUrl });
  const r = await client.getBalance({ owner: address });
  return BigInt(r.balance?.balance ?? 0);
}

function clients(kp) {
  const config = morseConfig({ network: NETWORK });
  const client = new SuiGrpcClient({ network: NETWORK, baseUrl: config.rpcUrl });
  const adapter = KeypairAdapter.fromSecretKey(kp.getSecretKey(), client);
  return { config, client, adapter };
}

export async function ensurePublication(kp) {
  const existing = loadConfig();
  if (existing?.publicationId) return existing;
  const { config, adapter } = clients(kp);
  const pub = await createPublication(adapter, config, {
    name: "Unveil deliveries",
    slug: `unveil-deliveries-${kp.toSuiAddress().slice(2, 10)}`,
  });
  await createCollection(adapter, config, {
    publicationId: pub.publicationId, publisherCapId: pub.publisherCapId, name: COLLECTION, storageMode: "blob",
  });
  const c = { network: NETWORK, publicationId: pub.publicationId, publisherCapId: pub.publisherCapId, collection: COLLECTION, owner: kp.toSuiAddress() };
  saveConfig(c);
  return c;
}

/**
 * Publish bytes as a Morse entry. Returns the Walrus blob ID (what the app downloads),
 * the Sui blob object and the Morse entry coordinates.
 */
export async function publish(bytes, { name, contentType = "application/octet-stream", epochs = 10 }) {
  const kp = loadKey();
  const cfg = loadConfig();
  if (!kp || !cfg) throw new Error("Morse is not set up. Run: npm run morse:setup");
  const { config, adapter } = clients(kp);
  const writer = HttpPublisherWriteAdapter.fromConfig({ publisherUrl: PUBLISHER, ownerAddress: kp.toSuiAddress() });
  const blob = await writer.uploadBlob(bytes, { epochs, deletable: true });
  const entry = await addEntry(adapter, config, {
    publicationId: cfg.publicationId, publisherCapId: cfg.publisherCapId, collectionName: cfg.collection,
    name, blobObjectId: blob.blobObjectId, contentType,
  });
  return {
    blobId: blob.blobId, blobObjectId: blob.blobObjectId,
    publicationId: cfg.publicationId, collection: cfg.collection,
    entryId: entry.entryId, revisionId: entry.revisionId, digest: entry.digest,
    morseRef: `morse:${cfg.publicationId}/${cfg.collection}/${entry.entryId}`,
  };
}

/** Read an entry's on-chain record back from Sui (used for verification). */
export async function readEntry(entryId) {
  const kp = loadKey();
  const cfg = loadConfig();
  const { config, client } = clients(kp);
  const reader = RpcPublicationReader.fromMorseConfig(config, client);
  return reader.getEntry(cfg.publicationId, cfg.collection, entryId);
}
