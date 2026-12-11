// Minimal Walrus HTTP client (public publisher + aggregator).
export const WALRUS = {
  testnet: {
    publisher: "https://publisher.walrus-testnet.walrus.space",
    aggregator: "https://aggregator.walrus-testnet.walrus.space",
  },
  mainnet: {
    // Mainnet has no free public publisher: point this at your own (see README).
    publisher: "",
    aggregator: "https://aggregator.walrus-mainnet.walrus.space",
  },
};

export function walrusFor(network = "testnet") {
  const w = WALRUS[network];
  return {
    ...w,
    blobUrl: (id) => `${w.aggregator}/v1/blobs/${encodeURIComponent(id)}`,

    /** Store bytes, return { blobId, endEpoch, newly } */
    async upload(bytes, epochs = 5) {
      if (!w.publisher) throw new Error("No Walrus publisher configured for " + network);
      const res = await fetch(`${w.publisher}/v1/blobs?epochs=${epochs}`, { method: "PUT", body: bytes });
      if (!res.ok) throw new Error(`Walrus upload failed (${res.status}): ${await res.text()}`);
      const j = await res.json();
      if (j.newlyCreated) {
        const b = j.newlyCreated.blobObject;
        return { blobId: b.blobId, endEpoch: b.storage?.endEpoch, newly: true };
      }
      if (j.alreadyCertified) return { blobId: j.alreadyCertified.blobId, endEpoch: j.alreadyCertified.endEpoch, newly: false };
      throw new Error("Unexpected Walrus response");
    },

    async download(blobId) {
      const res = await fetch(`${w.aggregator}/v1/blobs/${encodeURIComponent(blobId)}`);
      if (!res.ok) throw new Error(`Walrus read failed (${res.status})`);
      return new Uint8Array(await res.arrayBuffer());
    },
  };
}
