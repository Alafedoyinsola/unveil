const { expect } = require("chai");
const { ethers } = require("hardhat");
const { time } = require("@nomicfoundation/hardhat-network-helpers");

const USDC = (n) => ethers.parseEther(String(n)); // Arc native USDC has 18 decimals
const S = { None: 0, Funded: 1, Delivered: 2, Accepted: 3, Released: 4, Refunded: 5 };

describe("Unveil", function () {
  let seal, unveil, addr, chainId, client, freelancer, stranger;
  const work = new TextEncoder().encode("Final logo pack v3: the real deliverable");

  before(async () => {
    seal = await import("../web/lib/seal.js");
  });

  beforeEach(async () => {
    [client, freelancer, stranger] = await ethers.getSigners();
    unveil = await (await ethers.getContractFactory("Unveil")).deploy();
    addr = await unveil.getAddress();
    chainId = (await ethers.provider.getNetwork()).chainId;
  });

  async function createJob({ amount = 250, review = 3600, deliverIn = 86400 } = {}) {
    const buyerKey = await seal.deriveBuyerKey(client, chainId, addr);
    const deliverBy = (await time.latest()) + deliverIn;
    await unveil.connect(client).createJob(
      freelancer.address, "Brand identity", "briefBlob123", buyerKey.compressedPublicKey, deliverBy, review,
      { value: USDC(amount) }
    );
    return { id: await unveil.jobCount(), buyerKey };
  }

  async function deliver(id) {
    const job = await unveil.getJob(id);
    const shareA = await seal.deriveShareA(freelancer, chainId, addr, id);
    const sealed = await seal.sealWork(work, "logo.txt", "text/plain", job.buyerPubKey, shareA);
    await unveil.connect(freelancer).deliver(
      id, "cipherBlob456", "previewBlob789", "morse:0xpub/deliveries/0", sealed.contentHash, sealed.shareAHash, sealed.ephemeralPubKey, sealed.sealedShareB
    );
    return { shareA, sealed };
  }

  it("runs the full sealed exchange and the buyer opens the exact committed work", async () => {
    const { id, buyerKey } = await createJob();
    const { shareA, sealed } = await deliver(id);

    // Before payment, the buyer can unseal share B but share A is still secret.
    expect((await unveil.getJob(id)).shareA).to.equal(ethers.ZeroHash);

    await unveil.connect(client).accept(id);
    const tx = unveil.connect(freelancer).unveil(id, shareA);
    await expect(tx).to.changeEtherBalances([unveil, freelancer], [-USDC(250), USDC(250)]);
    await expect(tx).to.emit(unveil, "Unveiled").withArgs(id, shareA, USDC(250));

    const job = await unveil.getJob(id);
    expect(job.status).to.equal(S.Released);
    expect(job.morseRef).to.equal("morse:0xpub/deliveries/0");

    // The buyer re-derives their key (same signature) and opens the work.
    const again = await seal.deriveBuyerKey(client, chainId, addr);
    expect(again.compressedPublicKey).to.equal(buyerKey.compressedPublicKey);
    const opened = await seal.openWork(sealed.cipher, again, job);
    expect(opened.verified).to.equal(true);
    expect(opened.name).to.equal("logo.txt");
    expect(new TextDecoder().decode(opened.bytes)).to.equal("Final logo pack v3: the real deliverable");
  });

  it("the public share A alone does not open the work for anyone else", async () => {
    const { id } = await createJob();
    const { shareA, sealed } = await deliver(id);
    await unveil.connect(client).accept(id);
    await unveil.connect(freelancer).unveil(id, shareA);
    const job = await unveil.getJob(id);

    const strangerKey = await seal.deriveBuyerKey(stranger, chainId, addr);
    await expect(seal.openWork(sealed.cipher, strangerKey, job)).to.be.rejected;
  });

  it("rejects a wrong share, so the seller cannot get paid without releasing the real key", async () => {
    const { id } = await createJob();
    await deliver(id);
    await unveil.connect(client).accept(id);
    await expect(unveil.connect(freelancer).unveil(id, ethers.id("wrong")))
      .to.be.revertedWithCustomError(unveil, "BadShare");
  });

  it("cannot unveil during the review window before acceptance", async () => {
    const { id } = await createJob();
    const { shareA } = await deliver(id);
    await expect(unveil.unveil(id, shareA)).to.be.revertedWithCustomError(unveil, "WrongStatus");
  });

  it("silence counts as acceptance once the review window passes", async () => {
    const { id } = await createJob({ review: 600 });
    const { shareA } = await deliver(id);
    await time.increase(601);
    await expect(unveil.connect(freelancer).unveil(id, shareA)).to.changeEtherBalance(freelancer, USDC(250));
  });

  it("buyer can reject within the review window: refunded, and the work stays sealed", async () => {
    const { id } = await createJob();
    await deliver(id);
    await expect(unveil.connect(client).reject(id)).to.changeEtherBalance(client, USDC(250));
    expect((await unveil.getJob(id)).status).to.equal(S.Refunded);
    expect((await unveil.getJob(id)).shareA).to.equal(ethers.ZeroHash);
  });

  it("buyer cannot reject after the review window", async () => {
    const { id } = await createJob({ review: 600 });
    await deliver(id);
    await time.increase(601);
    await expect(unveil.connect(client).reject(id)).to.be.revertedWithCustomError(unveil, "TooLate");
  });

  it("refunds when nothing is delivered by the deadline", async () => {
    const { id } = await createJob({ deliverIn: 3600 });
    await expect(unveil.connect(client).refund(id)).to.be.revertedWithCustomError(unveil, "TooEarly");
    await time.increase(3601);
    await expect(deliver(id)).to.be.revertedWithCustomError(unveil, "TooLate");
    await expect(unveil.connect(client).refund(id)).to.changeEtherBalance(client, USDC(250));
  });

  it("refunds if the seller never unveils after acceptance", async () => {
    const { id } = await createJob();
    await deliver(id);
    await unveil.connect(client).accept(id);
    await time.increase(2 * 86400 + 1);
    await expect(unveil.connect(client).refund(id)).to.changeEtherBalance(client, USDC(250));
  });

  it("enforces roles and inputs", async () => {
    const buyerKey = await seal.deriveBuyerKey(client, chainId, addr);
    const later = (await time.latest()) + 3600;
    await expect(unveil.connect(client).createJob(freelancer.address, "x", "", buyerKey.compressedPublicKey, later, 600))
      .to.be.revertedWithCustomError(unveil, "BadInput"); // no money
    await expect(unveil.connect(client).createJob(client.address, "x", "", buyerKey.compressedPublicKey, later, 600, { value: 1 }))
      .to.be.revertedWithCustomError(unveil, "BadInput"); // self-dealing

    const { id } = await createJob();
    await expect(unveil.connect(stranger).deliver(id, "c", "", "", ethers.ZeroHash, ethers.id("x"), buyerKey.compressedPublicKey, ethers.ZeroHash))
      .to.be.revertedWithCustomError(unveil, "NotFreelancer");
    await deliver(id);
    await expect(unveil.connect(freelancer).accept(id)).to.be.revertedWithCustomError(unveil, "NotClient");
    await expect(unveil.connect(stranger).refund(id)).to.be.revertedWithCustomError(unveil, "NotClient");
  });
});
