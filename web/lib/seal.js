// Unveil sealing protocol. Runs unchanged in the browser and in Node (tests).
//
//   K       = shareA XOR shareB                (AES-256-GCM key for the work)
//   shareA  = keccak256(seller signature)      hash-locked on Arc, revealed when the seller is paid
//   shareB  = random                           sealed to the buyer:  sealedB = shareB XOR keccak256(ECDH(eph, buyer))
//
// The revealed shareA is public, but without shareB it opens nothing, and only the
// buyer's key (derived from their wallet signature) can unseal shareB.
import { SigningKey, Wallet, keccak256, getBytes, hexlify, toUtf8Bytes, concat } from "ethers";

const subtle = globalThis.crypto.subtle;

export const buyerKeyMessage = (chainId, contract) =>
  `Unveil · buyer key\n\nNetwork: ${chainId}\nContract: ${contract.toLowerCase()}\n\n` +
  `Signing creates the private key that opens work delivered to you. It is free and sends no transaction.`;

export const shareAMessage = (chainId, contract, jobId) =>
  `Unveil · delivery key\n\nNetwork: ${chainId}\nContract: ${contract.toLowerCase()}\nJob: #${jobId}\n\n` +
  `Signing creates the key that releases this delivery. It is free and sends no transaction.`;

/** Buyer's ECDH key, re-derivable on any device from one wallet signature. */
export async function deriveBuyerKey(signer, chainId, contract) {
  const sig = await signer.signMessage(buyerKeyMessage(chainId, contract));
  return new SigningKey(keccak256(sig));
}

/** Seller's share A for one job, re-derivable from one wallet signature (nothing to store or lose). */
export async function deriveShareA(signer, chainId, contract, jobId) {
  const sig = await signer.signMessage(shareAMessage(chainId, contract, jobId));
  return keccak256(sig);
}

export const xor32 = (a, b) => {
  const x = getBytes(a), y = getBytes(b), out = new Uint8Array(32);
  for (let i = 0; i < 32; i++) out[i] = x[i] ^ y[i];
  return hexlify(out);
};

export async function sha256(bytes) {
  return hexlify(new Uint8Array(await subtle.digest("SHA-256", bytes)));
}

const wrapKey = (signingKey, otherPub) => keccak256(signingKey.computeSharedSecret(otherPub));

async function aesKey(hex) {
  return subtle.importKey("raw", getBytes(hex), "AES-GCM", false, ["encrypt", "decrypt"]);
}

/** Envelope: [u32 header length][header JSON {name,type,size}][file bytes] */
function pack(bytes, name, type) {
  const header = toUtf8Bytes(JSON.stringify({ name, type, size: bytes.length }));
  const len = new Uint8Array(4);
  new DataView(len.buffer).setUint32(0, header.length);
  return getBytes(concat([len, header, bytes]));
}

function unpack(buf) {
  const n = new DataView(buf.buffer, buf.byteOffset).getUint32(0);
  const meta = JSON.parse(new TextDecoder().decode(buf.subarray(4, 4 + n)));
  return { meta, bytes: buf.subarray(4 + n) };
}

/**
 * Seller side. Returns the ciphertext to upload to Walrus and the values to commit on Arc.
 * @param {Uint8Array} bytes  the work
 * @param {string} buyerPubKey  33-byte compressed key stored in the job
 * @param {string} shareA  from deriveShareA
 */
export async function sealWork(bytes, name, type, buyerPubKey, shareA) {
  const shareB = hexlify(globalThis.crypto.getRandomValues(new Uint8Array(32)));
  const K = xor32(shareA, shareB);
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await subtle.encrypt({ name: "AES-GCM", iv }, await aesKey(K), pack(bytes, name, type)));
  const cipher = getBytes(concat([iv, ct]));

  const eph = new SigningKey(Wallet.createRandom().privateKey);
  return {
    cipher,
    contentHash: await sha256(bytes),
    shareAHash: keccak256(shareA),
    ephemeralPubKey: eph.compressedPublicKey,
    sealedShareB: xor32(shareB, wrapKey(eph, buyerPubKey)),
  };
}

/** Buyer side: can the buyer's key unseal share B? (Run before accepting: a free sanity check.) */
export function unsealShareB(buyerKey, ephemeralPubKey, sealedShareB) {
  return xor32(sealedShareB, wrapKey(buyerKey, ephemeralPubKey));
}

/** Buyer side, after the seller unveils: decrypt and verify against the on-chain commitment. */
export async function openWork(cipher, buyerKey, job) {
  const shareB = unsealShareB(buyerKey, job.ephemeralPubKey, job.sealedShareB);
  const K = xor32(job.shareA, shareB);
  const buf = getBytes(cipher);
  const plain = new Uint8Array(
    await subtle.decrypt({ name: "AES-GCM", iv: buf.subarray(0, 12) }, await aesKey(K), buf.subarray(12))
  );
  const { meta, bytes } = unpack(plain);
  const hash = await sha256(bytes);
  return { ...meta, bytes, hash, verified: hash === job.contentHash };
}
