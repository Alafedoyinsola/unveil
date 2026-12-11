import { BrowserProvider, JsonRpcProvider, Contract, Wallet, formatEther, parseEther, isAddress, getAddress, keccak256 } from "ethers";
import { deriveBuyerKey, deriveShareA, sealWork, openWork } from "./lib/seal.js";
import { walrusFor } from "./lib/walrus.js";
import { ABI, STATUS, NETWORKS, DEV_KEYS } from "./lib/chain.js";
import DEPLOYMENTS from "./deployments.js";

/* ============================================================ state */
const params = new URLSearchParams(location.search);
const DEV = params.get("dev"); // client | freelancer | stranger
// Scripted wallets: Hardhat test accounts on the local chain, or keys a local recorder injects
// (window.__UNVEIL_KEYS) when it drives the app on another network via ?chain=.
const DEV_CHAIN = Number(params.get("chain")) || 31337;
const SCRIPTED_KEYS = window.__UNVEIL_KEYS || (DEV_CHAIN === 31337 ? DEV_KEYS : {});

const S = {
  chainId: null, net: null, addr: null,
  read: null, c: null, walrus: null,
  signer: null, account: null,
  buyerKeys: new Map(),     // account -> SigningKey (kept in memory for this tab only)
  jobsCache: new Map(),
  timer: null,
};

const $ = (sel, el = document) => el.querySelector(sel);
const view = $("#view");
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const short = (a) => (a ? `${a.slice(0, 6)}…${a.slice(-4)}` : "—");
const shortHash = (h) => (h ? `${h.slice(0, 10)}…${h.slice(-8)}` : "—");
const usdc = (wei) => {
  const n = Number(formatEther(wei));
  return n.toLocaleString(undefined, { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 6 });
};
const now = () => Math.floor(Date.now() / 1000);
const ZERO = "0x" + "0".repeat(64);
/** Publishes bytes as a Morse entry through the local relay (scripts/serve.js). */
async function publishMorse(bytes, name) {
  const res = await fetch("/api/morse/publish", {
    method: "POST", body: bytes, headers: { "x-entry-name": name, "x-content-type": "application/octet-stream" },
  });
  const out = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`Morse publish failed: ${out.error || res.status}. Is Morse set up (npm run morse:setup)?`);
  return out;
}
const parseMorse = (ref) => {
  const m = /^morse:(0x[0-9a-fA-F]+)\/([\w-]+)\/(\d+)$/.exec(ref || "");
  return m ? { publicationId: m[1], collection: m[2], entryId: Number(m[3]) } : null;
};
const same = (a, b) => a && b && a.toLowerCase() === b.toLowerCase();

function fmtDur(s) {
  s = Math.max(0, Math.floor(s));
  const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  if (d) return `${d}d ${h}h`;
  if (h) return `${h}h ${m}m`;
  if (m) return `${m}m ${String(sec).padStart(2, "0")}s`;
  return `${sec}s`;
}
const fmtDate = (t) => new Date(Number(t) * 1000).toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });

function toast(msg, err = false) {
  const el = document.createElement("div");
  el.className = "toast" + (err ? " err" : "");
  el.textContent = msg;
  $("#toasts").append(el);
  setTimeout(() => el.remove(), err ? 7000 : 4200);
}

function errMsg(e) {
  if (e?.code === "ACTION_REJECTED" || e?.info?.error?.code === 4001) return "You declined the request in your wallet.";
  const data = e?.data || e?.info?.error?.data || e?.error?.data;
  if (data && S.c) {
    try {
      const name = S.c.interface.parseError(data)?.name;
      const nice = {
        BadInput: "Some details are invalid.", NotClient: "Only the buyer can do that.", NotFreelancer: "Only the seller can do that.",
        WrongStatus: "This commission is not at that stage.", TooLate: "That deadline has passed.", TooEarly: "It's too early for that.",
        BadShare: "That key does not match the one committed at delivery.", TransferFailed: "The USDC transfer failed.",
      }[name];
      if (nice) return nice;
    } catch {}
  }
  if (/insufficient funds/i.test(e?.message || "")) return "Not enough USDC in this wallet (USDC pays gas on Arc).";
  return e?.shortMessage || e?.reason || e?.message || String(e);
}

/* ============================================================ progress modal */
async function runSteps(title, steps) {
  const modal = $("#progress"), list = $("#progressSteps"), close = $("#progressClose");
  $("#progressTitle").textContent = title;
  list.innerHTML = steps.map((s) => `<li><div>${esc(s.label)}<small></small></div></li>`).join("");
  close.classList.add("hidden");
  modal.classList.remove("hidden");
  const ctx = {};
  const items = [...list.children];
  for (let i = 0; i < steps.length; i++) {
    const li = items[i];
    li.className = "active";
    const detail = (t) => ($("small", li).textContent = t);
    try {
      await steps[i].run(ctx, detail);
      li.className = "done";
    } catch (e) {
      li.className = "fail";
      detail(errMsg(e));
      console.error(e);
      close.classList.remove("hidden");
      await new Promise((r) => (close.onclick = r));
      modal.classList.add("hidden");
      throw e;
    }
  }
  await new Promise((r) => setTimeout(r, 650));
  modal.classList.add("hidden");
  return ctx;
}

/* ============================================================ wallet */
async function connect() {
  try {
    if (DEV) {
      if (!SCRIPTED_KEYS[DEV]) throw new Error(`No scripted wallet for "${DEV}" on this network`);
      S.signer = new Wallet(SCRIPTED_KEYS[DEV], S.read);
      S.account = S.signer.address;
    } else {
      if (!window.ethereum) return toast("No wallet found. Install MetaMask or Rabby, then reload.", true);
      await window.ethereum.request({ method: "eth_requestAccounts" });
      await ensureChain();
      const bp = new BrowserProvider(window.ethereum, undefined, { pollingInterval: 1000 });
      S.signer = await bp.getSigner();
      S.account = await S.signer.getAddress();
    }
    paintWallet();
    route();
  } catch (e) {
    toast(errMsg(e), true);
  }
}

async function ensureChain() {
  const hex = "0x" + S.chainId.toString(16);
  const current = await window.ethereum.request({ method: "eth_chainId" });
  if (parseInt(current, 16) === S.chainId) return;
  try {
    await window.ethereum.request({ method: "wallet_switchEthereumChain", params: [{ chainId: hex }] });
  } catch (e) {
    if (e.code !== 4902 && e?.data?.originalError?.code !== 4902) throw e;
    await window.ethereum.request({
      method: "wallet_addEthereumChain",
      params: [{
        chainId: hex, chainName: S.net.name, rpcUrls: [S.net.rpc],
        nativeCurrency: { name: "USDC", symbol: "USDC", decimals: 18 },
        blockExplorerUrls: S.net.explorer ? [S.net.explorer] : [],
      }],
    });
  }
}

async function writer() {
  if (!S.signer) {
    await connect();
    if (!S.signer) throw new Error("Connect a wallet first.");
  }
  if (!DEV) await ensureChain();
  return S.c.connect(S.signer);
}

async function buyerKey() {
  const k = S.buyerKeys.get(S.account);
  if (k) return k;
  const key = await deriveBuyerKey(S.signer, S.chainId, S.addr);
  S.buyerKeys.set(S.account, key);
  return key;
}

async function paintWallet() {
  const btn = $("#connectBtn");
  if (!S.account) { btn.textContent = DEV ? `Use dev ${DEV}` : "Connect wallet"; return; }
  let bal = "";
  try { bal = ` · ${Number(formatEther(await S.read.getBalance(S.account))).toLocaleString(undefined, { maximumFractionDigits: 2 })} USDC`; } catch {}
  btn.textContent = `${short(S.account)}${bal}`;
}

/* ============================================================ data */
async function getJob(id, fresh = false) {
  if (!fresh && S.jobsCache.has(id)) return S.jobsCache.get(id);
  const j = await S.c.getJob(id);
  const job = {
    id, client: j.client, freelancer: j.freelancer, amount: j.amount,
    createdAt: Number(j.createdAt), deliverBy: Number(j.deliverBy), reviewWindow: Number(j.reviewWindow),
    deliveredAt: Number(j.deliveredAt), acceptedAt: Number(j.acceptedAt), status: Number(j.status),
    title: j.title, briefBlobId: j.briefBlobId, buyerPubKey: j.buyerPubKey,
    cipherBlobId: j.cipherBlobId, previewBlobId: j.previewBlobId, morseRef: j.morseRef, contentHash: j.contentHash,
    shareAHash: j.shareAHash, ephemeralPubKey: j.ephemeralPubKey, sealedShareB: j.sealedShareB, shareA: j.shareA,
  };
  S.jobsCache.set(id, job);
  return job;
}

async function listJobs(limit = 60) {
  const count = Number(await S.c.jobCount());
  const ids = [];
  for (let i = count; i >= 1 && ids.length < limit; i--) ids.push(i);
  return Promise.all(ids.map((id) => getJob(id, true)));
}

const REVEAL_WINDOW = 2 * 86400;
function phase(j) {
  const t = now();
  const reviewEnds = j.deliveredAt + j.reviewWindow;
  return {
    reviewEnds,
    inReview: j.status === 2 && t <= reviewEnds,
    lapsed: j.status === 2 && t > reviewEnds,
    canUnveil: j.status === 3 || (j.status === 2 && t > reviewEnds),
    overdue: j.status === 1 && t > j.deliverBy,
    refundAt:
      j.status === 1 ? j.deliverBy :
      j.status === 3 ? j.acceptedAt + REVEAL_WINDOW :
      j.status === 2 ? reviewEnds + REVEAL_WINDOW : null,
  };
}

function statusLabel(j) {
  const p = phase(j);
  if (j.status === 1) return p.overdue ? "Overdue" : "Awaiting delivery";
  if (j.status === 2) return p.inReview ? "Sealed · in review" : "Sealed · review lapsed";
  if (j.status === 3) return "Accepted · awaiting unveil";
  if (j.status === 4) return "Unveiled · paid";
  if (j.status === 5) return "Refunded";
  return STATUS[j.status];
}

const roleOf = (j) => (same(j.client, S.account) ? "client" : same(j.freelancer, S.account) ? "freelancer" : "visitor");

/* ============================================================ router */
function route() {
  clearInterval(S.timer);
  const h = location.hash || "#/";
  document.querySelectorAll(".topnav a").forEach((a) => a.classList.toggle("active", a.getAttribute("href") === h));
  if (!S.addr) return renderSetup();
  const m = h.match(/^#\/job\/(\d+)/);
  if (m) return renderJob(Number(m[1]));
  if (h.startsWith("#/new")) return renderNew();
  if (h.startsWith("#/ledger")) return renderLedger();
  return renderHome();
}

/* ============================================================ views */
function sealArt() {
  return `
  <div class="seal-art" aria-hidden="true">
    <div class="glow"></div>
    <svg viewBox="0 0 400 400">
      <defs>
        <radialGradient id="wax" cx="38%" cy="32%" r="75%">
          <stop offset="0" stop-color="#cf6a50"/><stop offset=".55" stop-color="#a8432f"/><stop offset="1" stop-color="#5e2217"/>
        </radialGradient>
        <path id="ring" d="M200,200 m-150,0 a150,150 0 1,1 300,0 a150,150 0 1,1 -300,0"/>
      </defs>
      <g class="seal-ring">
        <circle cx="200" cy="200" r="178" fill="none" stroke="#2b2722"/>
        <circle cx="200" cy="200" r="122" fill="none" stroke="#2b2722"/>
        <text font-family="Inter" font-size="13" letter-spacing="6.2" fill="#8f7546">
          <textPath href="#ring">SEALED ON WALRUS · SETTLED ON ARC · ONE KEY · ONE TRANSACTION · </textPath>
        </text>
      </g>
      <path d="M200 92 C246 90 290 116 302 160 C318 206 300 262 256 290 C214 318 152 312 118 278 C84 244 82 184 106 144 C126 112 160 94 200 92 Z" fill="url(#wax)"/>
      <circle cx="200" cy="200" r="78" fill="none" stroke="rgba(255,230,210,.18)" stroke-width="2"/>
      <text x="200" y="236" text-anchor="middle" font-family="Instrument Serif, Georgia" font-size="112" fill="#f3e3cd" opacity=".93">U</text>
    </svg>
  </div>`;
}

async function renderHome() {
  view.innerHTML = `
  <section class="hero">
    <div>
      <div class="eyebrow">Sealed delivery escrow · Arc × Walrus</div>
      <h1 style="margin-top:22px">The work stays sealed<br>until the money <i>moves.</i></h1>
      <p class="lede">Unveil locks USDC on Arc and stores the finished work, encrypted, on Walrus.
      The key that opens it is released by the same transaction that pays the seller.
      Nobody has to go first, and nobody can walk away with both.</p>
      <div class="btn-row">
        <a class="btn btn-wax btn-lg" href="#/new">Commission work</a>
        <a class="btn btn-ghost btn-lg" href="#/ledger">Open the ledger</a>
      </div>
    </div>
    ${sealArt()}
  </section>

  <section class="proof-strip">
    <div><div class="n">I</div><h4>Buyer locks USDC <span class="chip chip-arc">Arc</span></h4>
      <p>The brief goes to Walrus. The buyer signs once to create a private key that only they can re-create, on any device.</p></div>
    <div><div class="n">II</div><h4>Seller seals the work <span class="chip chip-walrus">Walrus</span><span class="chip chip-morse">Morse</span></h4>
      <p>Encrypted in the browser and published through Morse: the bytes on Walrus, a tamper-proof record on Sui. The key is split: one half sealed to the buyer, the other hash-locked on Arc.</p></div>
    <div><div class="n">III</div><h4>Unveil: pay and release at once <span class="chip chip-arc">Arc</span></h4>
      <p>The seller reveals their half to claim the USDC. The buyer combines both halves and checks the file against the hash committed at delivery.</p></div>
  </section>

  <section class="section">
    <div class="section-head"><h2>Why it can't be gamed</h2></div>
    <div class="why">
      <div class="card"><h3>The seller can't take the money and run</h3>
        <p>The contract only pays out against the exact key half committed at delivery, and the file on Walrus is content-addressed, so it can't be swapped afterwards.</p></div>
      <div class="card"><h3>The buyer can't take the file and run</h3>
        <p>Before payment the buyer holds only half a key. The other half appears in the transaction that pays the seller: not one block earlier.</p></div>
      <div class="card"><h3>Public settlement, private file</h3>
        <p>The revealed half is on-chain for anyone to see, and opens nothing on its own. The other half is sealed to the buyer's key with ECDH.</p></div>
      <div class="card"><h3>Silence isn't a weapon</h3>
        <p>If the buyer never responds, the review window lapses and the seller can unveil. If the seller vanishes, the buyer gets a refund.</p></div>
    </div>
  </section>

  <section class="section">
    <div class="section-head"><h2>Recent commissions</h2><a href="#/ledger">Full ledger →</a></div>
    <div id="recent" class="ledger"><div class="empty">Loading the ledger…</div></div>
  </section>`;
  try {
    const jobs = await listJobs(6);
    $("#recent").innerHTML = ledgerRows(jobs);
  } catch (e) {
    $("#recent").innerHTML = `<div class="empty">Couldn't read the ledger: ${esc(errMsg(e))}</div>`;
  }
}

function ledgerRows(jobs) {
  if (!jobs.length) return `<div class="empty">No commissions yet. <a href="#/new">Create the first one →</a></div>`;
  return `
    <div class="ledger-row ledger-head"><span>#</span><span>Commission</span><span class="hide-sm">Buyer → Seller</span><span class="hide-sm">Status</span><span style="text-align:right">USDC</span></div>
    ${jobs.map((j) => `
    <a class="ledger-row" href="#/job/${j.id}">
      <span class="id">${j.id}</span>
      <span><span class="t">${esc(j.title)}</span>${roleOf(j) !== "visitor" ? `<span class="you">${roleOf(j) === "client" ? "you buy" : "you sell"}</span>` : ""}</span>
      <span class="hide-sm mono muted">${short(j.client)} → ${short(j.freelancer)}</span>
      <span class="hide-sm status st-${j.status}">${esc(statusLabel(j))}</span>
      <span class="amt" style="text-align:right">${usdc(j.amount)}</span>
    </a>`).join("")}`;
}

async function renderLedger() {
  view.innerHTML = `
  <div class="section-head" style="margin-bottom:28px">
    <div><div class="eyebrow">Public ledger</div><h2 style="margin-top:12px">Every commission, in the open.</h2>
    <p class="muted" style="max-width:620px">Terms, timing and commitments are public on Arc. The work itself stays sealed on Walrus.</p></div>
    <div class="btn-row"><button class="btn btn-ghost" data-f="all">All</button><button class="btn btn-ghost" data-f="mine">Mine</button></div>
  </div>
  <div id="ledger" class="ledger"><div class="empty">Loading…</div></div>`;
  let jobs = [];
  const paint = (f) => {
    const list = f === "mine" ? jobs.filter((j) => roleOf(j) !== "visitor") : jobs;
    $("#ledger").innerHTML = f === "mine" && !S.account ? `<div class="empty">Connect a wallet to see your commissions.</div>` : ledgerRows(list);
  };
  view.querySelectorAll("[data-f]").forEach((b) => (b.onclick = () => paint(b.dataset.f)));
  try { jobs = await listJobs(); paint("all"); }
  catch (e) { $("#ledger").innerHTML = `<div class="empty">${esc(errMsg(e))}</div>`; }
}

function renderNew() {
  view.innerHTML = `
  <div class="job-grid">
    <div>
      <div class="eyebrow">New commission</div>
      <h2 style="margin:12px 0 26px">Lock the money. <i>Seal the deal.</i></h2>
      <form id="newForm" class="card" autocomplete="off">
        <label class="field"><span>Seller's wallet address</span>
          <input name="freelancer" placeholder="0x…" required spellcheck="false" />
        </label>
        <label class="field"><span>Title</span>
          <input name="title" maxlength="80" placeholder="Brand identity for Northwind" required />
        </label>
        <label class="field"><span>Brief</span>
          <textarea name="brief" placeholder="What should be delivered, in what format, and what counts as done."></textarea>
          <small>Stored on Walrus. Its blob ID is recorded on Arc with the job.</small>
        </label>
        <div class="grid-2">
          <label class="field"><span>Amount</span>
            <div class="input-affix"><input name="amount" type="number" min="0.000001" step="any" placeholder="250" required /><em>USDC</em></div>
          </label>
          <label class="field"><span>Deliver within</span>
            <select name="deliverIn">
              <option value="3600">1 hour</option><option value="86400">1 day</option>
              <option value="259200" selected>3 days</option><option value="604800">7 days</option><option value="1209600">14 days</option>
            </select>
          </label>
        </div>
        <label class="field"><span>Review window after delivery</span>
          <select name="review">
            <option value="120">2 minutes (demo)</option><option value="3600">1 hour</option>
            <option value="86400" selected>24 hours</option><option value="259200">3 days</option>
          </select>
          <small>If you don't accept or reject in time, the seller can unveil and get paid.</small>
        </label>
        <button class="btn btn-wax btn-lg" style="width:100%">Lock USDC & create commission</button>
      </form>
    </div>
    <aside class="card action">
      <div class="eyebrow">What happens</div>
      <h3 style="margin:12px 0 16px">Three things, one click.</h3>
      <ol class="muted" style="padding-left:18px;margin:0;display:grid;gap:12px">
        <li><b style="color:var(--ink)">You sign a message</b> (free). It creates your private buyer key. The public half goes on-chain so the seller can seal the work to you.</li>
        <li><b style="color:var(--ink)">The brief is stored on Walrus</b> and referenced by its blob ID.</li>
        <li><b style="color:var(--ink)">USDC is locked on Arc</b> until you accept, reject, or a deadline passes.</li>
      </ol>
      <p class="notice" style="margin-top:22px">Same wallet, same signature, same key: you can open your delivery later from any device.</p>
    </aside>
  </div>`;
  $("#newForm").onsubmit = async (ev) => {
    ev.preventDefault();
    const f = Object.fromEntries(new FormData(ev.target));
    if (!isAddress(f.freelancer)) return toast("That seller address isn't valid.", true);
    let value;
    try { value = parseEther(String(f.amount)); } catch { return toast("Enter a valid amount.", true); }
    try {
      const c = await writer();
      if (same(f.freelancer, S.account)) return toast("You can't commission yourself.", true);
      const ctx = await runSteps("Creating your commission", [
        { label: "Sign to create your private buyer key", run: async (x, d) => { x.key = await buyerKey(); d(x.key.compressedPublicKey.slice(0, 22) + "…"); } },
        { label: "Store the brief on Walrus", run: async (x, d) => {
            const body = new TextEncoder().encode(JSON.stringify({ title: f.title, brief: f.brief, buyer: S.account, createdAt: new Date().toISOString() }));
            x.brief = (await S.walrus.upload(body, 10)).blobId; d(x.brief);
        } },
        { label: `Lock ${f.amount} USDC in escrow on Arc`, run: async (x, d) => {
            const deliverBy = now() + Number(f.deliverIn);
            const tx = await c.createJob(getAddress(f.freelancer), f.title, x.brief, x.key.compressedPublicKey, deliverBy, Number(f.review), { value });
            d(tx.hash);
            const rc = await tx.wait();
            const log = rc.logs.map((l) => { try { return S.c.interface.parseLog(l); } catch { return null; } }).find((l) => l?.name === "JobCreated");
            x.id = Number(log.args.id);
        } },
      ]);
      toast(`Commission #${ctx.id} is live.`);
      paintWallet();
      location.hash = `#/job/${ctx.id}`;
    } catch (e) { if (!$("#progress").classList.contains("hidden")) return; toast(errMsg(e), true); }
  };
}

/* ---------- job page ---------- */
async function renderJob(id) {
  view.innerHTML = `<div class="empty card">Reading commission #${id} from Arc…</div>`;
  let j;
  try { j = await getJob(id, true); } catch (e) { view.innerHTML = `<div class="empty card">${esc(errMsg(e))}</div>`; return; }
  if (!j.client || j.status === 0) { view.innerHTML = `<div class="empty card">Commission #${id} doesn't exist.</div>`; return; }
  paintJob(j);
  // keep it live: countdowns every second, chain state every 6s
  let tick = 0;
  S.timer = setInterval(async () => {
    document.querySelectorAll("[data-until]").forEach((el) => (el.textContent = fmtDur(Number(el.dataset.until) - now())));
    if (++tick % 6) return;
    try {
      const fresh = await getJob(id, true);
      const crossed = phase(fresh).inReview !== phase(j).inReview || phase(fresh).overdue !== phase(j).overdue;
      if (fresh.status !== j.status || crossed) { j = fresh; paintJob(j); }
    } catch {}
  }, 1000);
}

function link(kind, v) {
  if (!v) return "";
  if (kind === "addr" && S.net.explorer) return `<a href="${S.net.explorer}/address/${v}" target="_blank" rel="noopener">↗</a>`;
  if (kind === "blob") return `<a href="${S.walrus.blobUrl(v)}" target="_blank" rel="noopener">↗</a>`;
  if (kind === "morse") { const pub = parseMorse(v)?.publicationId; return pub ? `<a href="https://suiscan.xyz/testnet/object/${pub}" target="_blank" rel="noopener">↗</a>` : ""; }
  return "";
}
const who = (a) => `<span class="mono">${short(a)}</span>${same(a, S.account) ? '<span class="you">you</span>' : ""} ${link("addr", a)}`;

function paintJob(j) {
  const p = phase(j), role = roleOf(j);
  const step = j.status === 5 ? -1 : { 1: 0, 2: 1, 3: 2, 4: 3 }[j.status];
  const tl = [
    ["Funded", fmtDate(j.createdAt)],
    ["Sealed on Walrus", j.deliveredAt ? fmtDate(j.deliveredAt) : `by ${fmtDate(j.deliverBy)}`],
    ["Accepted", j.acceptedAt ? fmtDate(j.acceptedAt) : p.lapsed || j.status === 4 && !j.acceptedAt ? "by silence" : "—"],
    ["Unveiled & paid", j.status === 4 ? "settled" : "—"],
  ];
  const proofs = [
    ["Brief", j.briefBlobId, "blob", "Walrus"],
    ["Buyer public key", j.buyerPubKey, null, "Arc"],
    ["Sealed work", j.cipherBlobId, "blob", "Walrus"],
    ["Morse entry", j.morseRef, "morse", "Morse"],
    ["Preview", j.previewBlobId, "blob", "Walrus"],
    ["Content hash (sha256)", j.contentHash !== ZERO ? j.contentHash : "", null, "Arc"],
    ["Key half A · lock", j.shareAHash !== ZERO ? j.shareAHash : "", null, "Arc"],
    ["Key half B · sealed", j.sealedShareB !== ZERO ? j.sealedShareB : "", null, "Arc"],
    ["Key half A · revealed", j.shareA !== ZERO ? j.shareA : "", null, "Arc"],
  ];

  view.innerHTML = `
  <div class="job-head">
    <div>
      <div class="eyebrow">Commission #${j.id} · <span class="status st-${j.status}" style="letter-spacing:0;text-transform:none">${esc(statusLabel(j))}</span></div>
      <h2 style="margin-top:12px">${esc(j.title)}</h2>
    </div>
    <div class="job-amount"><span class="v">${usdc(j.amount)}</span><span class="u">USDC ${j.status === 4 ? "paid" : j.status === 5 ? "refunded" : "in escrow"}</span></div>
  </div>

  <div class="card" style="margin-bottom:22px">
    <div class="timeline">
      ${tl.map(([l, s], i) => `<div class="tl ${step === -1 ? (i === 0 ? "done" : "refunded") : i < step || (i === step && i === 3) ? "done" : i === step ? "done now" : ""}">
        <span class="b"></span><div class="l">${step === -1 && i === 3 ? "Refunded" : l}</div><div class="s">${step === -1 && i === 3 ? "money returned" : esc(s)}</div></div>`).join("")}
    </div>
  </div>

  <div class="job-grid">
    <div>
      <div class="card">
        <div class="card-title"><h3>Brief</h3><span class="chip chip-walrus">Walrus</span></div>
        <p id="brief" class="brief faint">Fetching from Walrus…</p>
        <dl class="kv" style="margin-top:24px">
          <dt>Buyer</dt><dd>${who(j.client)}</dd>
          <dt>Seller</dt><dd>${who(j.freelancer)}</dd>
          <dt>Deliver by</dt><dd>${fmtDate(j.deliverBy)}</dd>
          <dt>Review window</dt><dd>${fmtDur(j.reviewWindow)}</dd>
        </dl>
      </div>
      ${j.previewBlobId ? `
      <div class="card">
        <div class="card-title"><h3>Public preview</h3><span class="chip chip-walrus">Walrus</span></div>
        <div id="preview" class="preview"><span class="faint">Loading preview…</span></div>
      </div>` : ""}
      <div class="card">
        <div class="card-title"><h3>Proof</h3><span class="faint" style="font-size:13px">every commitment, on-chain or content-addressed</span></div>
        <div class="proofs">
          ${proofs.map(([k, v, kind, where]) => `
          <div class="proof"><span class="k">${k}</span><span class="v ${v ? "lit" : ""}" title="${esc(v)}">${v ? esc(v) : "—"}</span>
            <span>${v ? (kind ? link(kind, v) : "") + ` <span class="chip ${where === "Arc" ? "chip-arc" : where === "Morse" ? "chip-morse" : "chip-walrus"}">${where}</span>` : ""}</span></div>`).join("")}
        </div>
      </div>
    </div>
    <aside id="action">${actionCard(j, p, role)}</aside>
  </div>`;

  wireAction(j, p, role);
  loadBrief(j);
  if (j.previewBlobId) loadPreview(j.previewBlobId);
}

async function loadBrief(j) {
  const el = $("#brief");
  if (!j.briefBlobId) { el.textContent = "No brief attached."; return; }
  try {
    const b = JSON.parse(new TextDecoder().decode(await S.walrus.download(j.briefBlobId)));
    el.textContent = b.brief || "No details given.";
    el.classList.remove("faint");
  } catch { el.textContent = "The brief couldn't be read from Walrus (testnet blobs can expire)."; }
}

function sniff(b) {
  const h = [...b.subarray(0, 12)].map((x) => x.toString(16).padStart(2, "0")).join("");
  if (h.startsWith("89504e47")) return "image/png";
  if (h.startsWith("ffd8ff")) return "image/jpeg";
  if (h.startsWith("47494638")) return "image/gif";
  if (h.startsWith("52494646") && h.slice(16, 24) === "57454250") return "image/webp";
  if (h.startsWith("25504446")) return "application/pdf";
  const t = new TextDecoder().decode(b.subarray(0, 400));
  if (/<svg[\s>]/i.test(t)) return "image/svg+xml";
  return /^[\x09\x0a\x0d\x20-\x7e -￿]*$/.test(t) ? "text/plain" : "application/octet-stream";
}

function renderBytes(el, bytes, type) {
  type = type && type !== "application/octet-stream" ? type : sniff(bytes);
  const url = URL.createObjectURL(new Blob([bytes], { type }));
  if (type.startsWith("image/")) el.innerHTML = `<img src="${url}" alt="">`;
  else if (type.startsWith("text/") || type === "application/json") el.innerHTML = `<pre>${esc(new TextDecoder().decode(bytes.subarray(0, 20000)))}</pre>`;
  else el.innerHTML = `<a class="btn btn-ghost" href="${url}" target="_blank" rel="noopener">Open ${esc(type)}</a>`;
}

async function loadPreview(blobId) {
  const el = $("#preview");
  try { renderBytes(el, await S.walrus.download(blobId)); }
  catch { el.innerHTML = `<span class="faint">Preview unavailable.</span>`; }
}

function actionCard(j, p, role) {
  const card = (cls, body) => `<div class="card action ${cls}">${body}</div>`;
  const cd = (t, label) => `<div class="countdown" data-until="${t}">${fmtDur(t - now())}</div><div class="faint" style="margin-bottom:20px;font-size:13px">${label}</div>`;
  const connectHint = !S.account ? `<button class="btn btn-ghost" data-act="connect" style="width:100%">Connect to act on this</button>` : "";

  // ---- Released
  if (j.status === 4) {
    if (role === "client") return card("wax", `
      <div class="eyebrow">Unveiled</div><h3>Your work is ready to open.</h3>
      <p>The seller revealed key half A and was paid. Combine it with your sealed half B to decrypt the file, then check it against the hash committed at delivery.</p>
      <button class="btn btn-wax btn-lg" data-act="open" style="width:100%">Open the work</button>
      <div id="opened"></div>`);
    if (role === "freelancer") return card("", `
      <div class="eyebrow">Settled</div><h3>Paid ${usdc(j.amount)} USDC.</h3>
      <p>Your key half was revealed in the payment transaction. Only the buyer can combine it with the sealed half to open the work.</p>`);
    return card("", `
      <div class="eyebrow">Settled in public</div><h3>Paid. Still private.</h3>
      <p>Key half A is public on Arc and the sealed file is public on Walrus, yet neither opens the work without the buyer's key. Try it.</p>
      ${S.account ? `<button class="btn btn-ghost btn-lg" data-act="try" style="width:100%">Try to open it as a stranger</button><div id="opened"></div>` : connectHint}`);
  }

  // ---- Refunded
  if (j.status === 5) return card("", `
    <div class="eyebrow">Closed</div><h3>Refunded to the buyer.</h3>
    <p>${j.cipherBlobId ? "The delivery was never unveiled, so the work stays sealed: the buyer never received key half A." : "Nothing was delivered before the deadline."}</p>`);

  // ---- Funded
  if (j.status === 1) {
    if (role === "freelancer" && !p.overdue) return card("wax", `
      <div class="eyebrow">Your move</div><h3>Seal & deliver.</h3>
      ${cd(j.deliverBy, "left to deliver")}
      <label class="field"><span>Final work</span>
        <div class="drop" data-drop="work"><input type="file" data-file="work"><b>Choose the file</b><br><small class="faint">Encrypted in your browser before it leaves this device</small></div></label>
      <label class="field"><span>Public preview <span class="faint">(optional)</span></span>
        <div class="drop" data-drop="preview"><input type="file" data-file="preview"><b>Choose a preview</b><br><small class="faint">Watermarked, low-res, or a sample: stored unencrypted</small></div></label>
      <button class="btn btn-wax btn-lg" data-act="deliver" style="width:100%" disabled>Seal & deliver</button>`);
    if (role === "client" && p.overdue) return card("", `
      <div class="eyebrow">Overdue</div><h3>Nothing was delivered in time.</h3><p>You can take your USDC back now.</p>
      <button class="btn btn-wax btn-lg" data-act="refund" style="width:100%">Refund ${usdc(j.amount)} USDC</button>`);
    return card("", `
      <div class="eyebrow">${p.overdue ? "Overdue" : "Awaiting delivery"}</div>
      <h3>${role === "client" ? "The seller is working." : "Funded and waiting."}</h3>
      ${p.overdue ? `<p>The deadline passed. The buyer can refund.</p>` : cd(j.deliverBy, "until the delivery deadline")}
      ${role === "client" ? `<p class="notice">If nothing arrives in time, you can refund yourself: no one has to approve it.</p>` : connectHint}`);
  }

  // ---- Delivered
  if (j.status === 2) {
    if (role === "client" && p.inReview) return card("wax", `
      <div class="eyebrow">Delivered · sealed</div><h3>Review the delivery.</h3>
      ${cd(p.reviewEnds, "left to accept or reject")}
      <p>The work is encrypted on Walrus. Check the preview and the brief. Accepting lets the seller unveil: they get paid and you get the key, in the same transaction.</p>
      <div class="btn-row" style="flex-direction:column">
        <button class="btn btn-wax btn-lg" data-act="accept">Accept delivery</button>
        <button class="btn btn-ghost" data-act="reject">Reject & refund (work stays sealed)</button>
      </div>`);
    if (role === "freelancer" && p.canUnveil) return unveilCard(j, true);
    if (role === "freelancer") return card("", `
      <div class="eyebrow">Sealed · in review</div><h3>Waiting for the buyer.</h3>
      ${cd(p.reviewEnds, "left in the review window")}
      <p class="notice">If the buyer stays silent, you can unveil and collect once the window ends.</p>`);
    if (role === "client" && p.lapsed) return card("", `
      <div class="eyebrow">Review lapsed</div><h3>The seller can now unveil.</h3>
      <p>Your review window ended without a decision, which counts as acceptance. ${p.refundAt > now() ? `If the seller doesn't unveil, you can refund in <span data-until="${p.refundAt}">${fmtDur(p.refundAt - now())}</span>.` : ""}</p>
      ${p.refundAt <= now() ? `<button class="btn btn-ghost" data-act="refund" style="width:100%">Refund ${usdc(j.amount)} USDC</button>` : ""}`);
    return card("", `<div class="eyebrow">Sealed</div><h3>Delivered and sealed on Walrus.</h3>
      <p>${p.inReview ? "The buyer is reviewing the preview." : "The review window has ended; the seller can unveil."}</p>${connectHint}`);
  }

  // ---- Accepted
  if (j.status === 3) {
    if (role === "freelancer") return unveilCard(j, false);
    if (role === "client") return card("", `
      <div class="eyebrow">Accepted</div><h3>Waiting for the unveil.</h3>
      <p>The seller's next transaction pays them and releases your key half in one step. Nothing else can move the money.</p>
      ${p.refundAt <= now()
        ? `<button class="btn btn-ghost" data-act="refund" style="width:100%">Seller didn't unveil · refund</button>`
        : `<p class="notice">If they don't unveil, you can refund in <span data-until="${p.refundAt}">${fmtDur(p.refundAt - now())}</span>.</p>`}`);
    return card("", `<div class="eyebrow">Accepted</div><h3>Waiting for the seller to unveil.</h3>${connectHint}`);
  }
  return "";
}

const unveilCard = (j, bySilence) => `
  <div class="card action wax">
    <div class="eyebrow">${bySilence ? "Review lapsed · accepted by silence" : "Accepted"}</div>
    <h3>Unveil & get paid.</h3>
    <p>Sign once to re-create your key half. The contract checks it against the lock you committed, releases it to the buyer and pays you ${usdc(j.amount)} USDC in the same transaction.</p>
    <button class="btn btn-wax btn-lg" data-act="unveil" style="width:100%">Unveil & collect ${usdc(j.amount)} USDC</button>
  </div>`;

function wireAction(j) {
  const on = (act, fn) => view.querySelectorAll(`[data-act="${act}"]`).forEach((b) => (b.onclick = fn));
  const files = {};
  view.querySelectorAll("[data-drop]").forEach((drop) => {
    const input = $("input", drop), key = drop.dataset.drop;
    const set = (file) => {
      files[key] = file;
      $("b", drop).textContent = file.name;
      $("small", drop).textContent = `${(file.size / 1024).toFixed(1)} KB · ${file.type || "file"}`;
      const btn = $('[data-act="deliver"]');
      if (btn) btn.disabled = !files.work;
    };
    drop.onclick = (e) => { if (e.target !== input) input.click(); };
    input.onchange = () => input.files[0] && set(input.files[0]);
    drop.ondragover = (e) => { e.preventDefault(); drop.classList.add("over"); };
    drop.ondragleave = () => drop.classList.remove("over");
    drop.ondrop = (e) => { e.preventDefault(); drop.classList.remove("over"); e.dataTransfer.files[0] && set(e.dataTransfer.files[0]); };
  });

  const act = async (title, steps, done) => {
    try {
      await writer();
      const ctx = await runSteps(title, steps);
      if (done) toast(done);
      paintWallet();
      const fresh = await getJob(j.id, true);
      paintJob(fresh);
      return ctx;
    } catch (e) {
      if ($("#progress").classList.contains("hidden")) toast(errMsg(e), true);
    }
  };
  const send = (fn) => async (x, d) => { const tx = await fn(x); d(tx.hash); await tx.wait(); };

  on("connect", connect);

  on("deliver", () => act("Sealing your delivery", [
    { label: "Sign to create your delivery key (half A)", run: async (x, d) => { x.shareA = await deriveShareA(S.signer, S.chainId, S.addr, j.id); d("never leaves this device until you're paid"); } },
    { label: "Encrypt the work and seal half B to the buyer", run: async (x, d) => {
        const bytes = new Uint8Array(await files.work.arrayBuffer());
        x.sealed = await sealWork(bytes, files.work.name, files.work.type || "application/octet-stream", j.buyerPubKey, x.shareA);
        d(`AES-256-GCM · ${(x.sealed.cipher.length / 1024).toFixed(1)} KB sealed`);
    } },
    { label: files.preview ? "Publish the sealed work through Morse (Walrus + Sui) and store the preview" : "Publish the sealed work through Morse (Walrus + Sui)", run: async (x, d) => {
        const [cipher, preview] = await Promise.all([
          publishMorse(x.sealed.cipher, `unveil-${S.chainId}-${S.addr.slice(2, 10).toLowerCase()}-job-${j.id}`).then((m) => { x.morseRef = m.morseRef; return m; }),
          files.preview ? files.preview.arrayBuffer().then((b) => S.walrus.upload(new Uint8Array(b), 10)) : null,
        ]);
        x.cipherBlob = cipher.blobId; x.previewBlob = preview?.blobId;
        d(x.morseRef ? `${x.morseRef.replace(/^morse:0x(\w{6})\w*/, "morse:0x$1…")} · blob ${x.cipherBlob}` : x.cipherBlob);
    } },
    { label: "Commit the delivery on Arc", run: async (x, d) => {
        const tx = await S.c.connect(S.signer).deliver(j.id, x.cipherBlob, x.previewBlob || "", x.morseRef || "", x.sealed.contentHash, x.sealed.shareAHash, x.sealed.ephemeralPubKey, x.sealed.sealedShareB);
        d(tx.hash); await tx.wait();
    } },
  ], "Delivered. The work is sealed on Walrus and recorded through Morse."));

  on("accept", () => act("Accepting the delivery", [
    { label: "Accept on Arc", run: send(() => S.c.connect(S.signer).accept(j.id)) },
  ], "Accepted. The seller can now unveil."));

  on("reject", () => {
    if (!confirm("Reject this delivery? Your USDC comes back and the work stays sealed: you won't be able to open it.")) return;
    act("Rejecting the delivery", [{ label: "Reject and refund on Arc", run: send(() => S.c.connect(S.signer).reject(j.id)) }], "Refunded.");
  });

  on("refund", () => act("Refunding", [{ label: "Refund on Arc", run: send(() => S.c.connect(S.signer).refund(j.id)) }], "Refunded."));

  on("unveil", () => act("Unveiling", [
    { label: "Sign to re-create your key half A", run: async (x) => { x.shareA = await deriveShareA(S.signer, S.chainId, S.addr, j.id); } },
    { label: "Check it matches the lock committed at delivery", run: async (x, d) => {
        if (keccak256(x.shareA) !== j.shareAHash) throw new Error("This wallet's key doesn't match the delivery lock.");
        d("keccak256(half A) matches ✓");
    } },
    { label: `Reveal half A and collect ${usdc(j.amount)} USDC`, run: send((x) => S.c.connect(S.signer).unveil(j.id, x.shareA)) },
  ], `Paid ${usdc(j.amount)} USDC.`));

  const open = async (asStranger) => {
    const out = $("#opened");
    try {
      if (!S.signer) await connect();
      const ctx = await runSteps(asStranger ? "Trying to open it" : "Opening your work", [
        { label: "Sign to re-create your buyer key", run: async (x) => { x.key = await buyerKey(); } },
        { label: "Fetch the sealed work from Walrus", run: async (x, d) => { x.cipher = await S.walrus.download(j.cipherBlobId); d(`${(x.cipher.length / 1024).toFixed(1)} KB · ${j.cipherBlobId}`); } },
        { label: "Unseal half B, combine with half A, decrypt", run: async (x, d) => {
            try { x.file = await openWork(x.cipher, x.key, j); }
            catch { if (asStranger) { x.denied = true; d("key mismatch: decryption refused"); return; } throw new Error("Decryption failed. Is this the buyer's wallet?"); }
            d(`${x.file.name} · ${(x.file.bytes.length / 1024).toFixed(1)} KB`);
        } },
        ...(asStranger ? [] : [{ label: "Verify against the hash committed at delivery", run: async (x, d) => d(x.file.verified ? "sha256 matches ✓" : "MISMATCH") }]),
      ]);
      if (ctx.denied) {
        out.innerHTML = `<div class="opened" style="border-color:#6a3328;background:rgba(168,67,47,.07)"><span class="bad">Sealed.</span>
          <p class="muted" style="margin:8px 0 0">The public key half and the public file weren't enough. Half B is sealed to the buyer's key, and this wallet isn't the buyer.</p></div>`;
        return;
      }
      const f = ctx.file;
      const url = URL.createObjectURL(new Blob([f.bytes], { type: f.type }));
      out.innerHTML = `
        <div class="opened">
          <div class="${f.verified ? "ok" : "bad"}">${f.verified ? "✓ Matches the hash committed at delivery" : "✗ Does not match the committed hash"}</div>
          <div class="mono faint" style="margin:6px 0 14px">${shortHash(f.hash)}</div>
          <div style="margin-bottom:12px"><b>${esc(f.name)}</b> <span class="faint">· ${(f.bytes.length / 1024).toFixed(1)} KB</span></div>
          <div id="openedPreview" class="preview" style="margin-bottom:14px"></div>
          <a class="btn btn-primary" style="width:100%" href="${url}" download="${esc(f.name)}">Download</a>
        </div>`;
      renderBytes($("#openedPreview"), f.bytes, f.type);
    } catch (e) {
      if ($("#progress").classList.contains("hidden")) toast(errMsg(e), true);
    }
  };
  on("open", () => open(false));
  on("try", () => open(true));
}

function renderSetup() {
  view.innerHTML = `
  <section class="hero"><div>
    <div class="eyebrow">Setup</div>
    <h1 style="margin-top:22px">Deploy the contract<br><i>to begin.</i></h1>
    <p class="lede">No Unveil contract is configured for this network yet. Run the deploy script, then reload.</p>
    <pre class="card mono" style="white-space:pre-wrap">npm run deploy:arc</pre>
  </div>${sealArt()}</section>`;
}

/* ============================================================ boot */
function boot() {
  const ids = Object.keys(DEPLOYMENTS).map(Number);
  S.chainId = DEV ? DEV_CHAIN : ids.includes(5042002) ? 5042002 : ids[0] || 5042002;
  S.net = NETWORKS[S.chainId];
  S.addr = DEPLOYMENTS[S.chainId]?.address || null;
  S.read = new JsonRpcProvider(S.net.rpc, S.chainId, { staticNetwork: true, pollingInterval: 1000 });
  S.walrus = walrusFor(S.net.walrus);
  if (S.addr) S.c = new Contract(S.addr, ABI, S.read);

  $("#netName").textContent = S.net.name + (DEV && DEV_CHAIN === 31337 ? ` · dev ${DEV}` : "");
  $("#netPill").classList.add("live");
  if (S.addr) {
    $("#contractLink").innerHTML = S.net.explorer
      ? `Contract <a href="${S.net.explorer}/address/${S.addr}" target="_blank" rel="noopener">${short(S.addr)}</a>`
      : `Contract ${short(S.addr)}`;
  }
  $("#connectBtn").onclick = connect;
  if (window.ethereum && !DEV) {
    window.ethereum.on?.("accountsChanged", () => { S.signer = null; S.account = null; connect(); });
    window.ethereum.on?.("chainChanged", () => location.reload());
    window.ethereum.request({ method: "eth_accounts" }).then((a) => a.length && connect()).catch(() => {});
  }
  if (DEV) connect();
  paintWallet();
  addEventListener("hashchange", route);
  route();
}

boot();
