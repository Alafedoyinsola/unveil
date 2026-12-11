// Records the Unveil demo by driving the real app in Edge.
// Prereqs: local chain + fresh deploy + `npm run serve`; voice clips in video/audio.
// Output: video/raw/*.webm + video/scenes.json (timings for build.py)
import { chromium } from "playwright-core";
import fs from "fs";
import { execFileSync } from "child_process";

import { Wallet } from "ethers";
const BASE = "http://localhost:5173";
// Local chain by default. On Arc: CHAIN=5042002 with CLIENT_KEY / FREELANCER_KEY in the environment
// (set by video/record-arc.ps1 from hidden prompts; never written to disk).
const CHAIN = Number(process.env.CHAIN || 31337);
const ARC = CHAIN !== 31337;
const AUDIO = ARC ? "video/audio-arc" : "video/audio";
const AMT = process.env.AMOUNT || (ARC ? "25" : "250");
const SELLER = ARC ? new Wallet(process.env.FREELANCER_KEY).address : "0x70997970C51812dc3A010C7d01b50e0d17dc79C8";
const KEYS = ARC ? { client: process.env.CLIENT_KEY, freelancer: process.env.FREELANCER_KEY, stranger: Wallet.createRandom().privateKey } : null;
const Q = ARC ? `&chain=${CHAIN}` : "";
const RAW = ARC ? "video/raw-arc" : "video/raw";
const SPEED = 6; // fast-forward factor applied later to marked waits
const dur = (k) => Number(execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", `${AUDIO}/${k}.mp3`]).toString());

const OVERLAY = `
(() => {
  const css = \`
  #__cur{position:fixed;left:0;top:0;width:26px;height:26px;z-index:2147483647;pointer-events:none;transform:translate(-3px,-2px);transition:transform .05s;filter:drop-shadow(0 3px 6px rgba(0,0,0,.6))}
  #__ring{position:fixed;width:44px;height:44px;border-radius:50%;border:2px solid #d2b27a;z-index:2147483646;pointer-events:none;opacity:0;transform:translate(-50%,-50%) scale(.4)}
  #__ring.go{animation:__r .55s ease-out}
  @keyframes __r{0%{opacity:.9;transform:translate(-50%,-50%) scale(.4)}100%{opacity:0;transform:translate(-50%,-50%) scale(1.5)}}
  #__cap{position:fixed;left:50%;bottom:22px;transform:translateX(-50%);z-index:2147483645;max-width:78%;text-align:center;
    font:500 17px/1.35 Inter,system-ui,sans-serif;color:#f1ebe0;background:rgba(14,12,10,.86);border:1px solid #3a342d;
    padding:13px 24px;border-radius:14px;backdrop-filter:blur(10px);box-shadow:0 18px 40px -12px rgba(0,0,0,.7);transition:opacity .35s}
  #__cap:empty{opacity:0}
  #__role{position:fixed;left:24px;bottom:34px;z-index:2147483645;font:600 12px/1 Inter,sans-serif;letter-spacing:2px;text-transform:uppercase;
    padding:10px 14px;border-radius:10px;color:#15120f;background:#d2b27a;transition:opacity .3s}
  #__role:empty{opacity:0}
  #__role.seller{background:#c25a43;color:#f6ecdb} #__role.stranger{background:#7d7569;color:#f1ebe0}
  #__ff{position:fixed;right:24px;top:84px;z-index:2147483645;font:600 12px/1 JetBrains Mono,monospace;letter-spacing:1px;color:#0c0b0a;
    background:#8fd9c9;padding:9px 12px;border-radius:8px;opacity:0;transition:opacity .25s}
  #__ff.on{opacity:1}\`;
  const add = () => {
    if (document.getElementById("__cur")) return;
    const s = document.createElement("style"); s.textContent = css; document.head.append(s);
    const cur = document.createElement("div"); cur.id = "__cur";
    cur.innerHTML = '<svg viewBox="0 0 24 24" width="26" height="26"><path d="M3 2l7.5 19 2.6-7.9L21 10.5z" fill="#f6ecdb" stroke="#15120f" stroke-width="1.4" stroke-linejoin="round"/></svg>';
    const ring = document.createElement("div"); ring.id = "__ring";
    const cap = document.createElement("div"); cap.id = "__cap";
    const role = document.createElement("div"); role.id = "__role";
    const ff = document.createElement("div"); ff.id = "__ff";
    document.body.append(cur, ring, cap, role, ff);
    const p = window.__lastMouse || [640, 360];
    cur.style.left = p[0] + "px"; cur.style.top = p[1] + "px";
  };
  addEventListener("mousemove", (e) => {
    window.__lastMouse = [e.clientX, e.clientY];
    sessionStorage.setItem("__m", JSON.stringify(window.__lastMouse));
    const c = document.getElementById("__cur"); if (c) { c.style.left = e.clientX + "px"; c.style.top = e.clientY + "px"; }
  }, true);
  addEventListener("mousedown", (e) => {
    const r = document.getElementById("__ring"); if (!r) return;
    r.style.left = e.clientX + "px"; r.style.top = e.clientY + "px"; r.classList.remove("go"); void r.offsetWidth; r.classList.add("go");
  }, true);
  try { window.__lastMouse = JSON.parse(sessionStorage.getItem("__m")); } catch {}
  window.__cap = (t) => { add(); document.getElementById("__cap").textContent = t || ""; };
  window.__role = (r) => { add(); const el = document.getElementById("__role"); el.textContent = r || ""; el.className = (r || "").toLowerCase(); };
  window.__ffOn = (on) => { add(); const el = document.getElementById("__ff"); el.textContent = "▶▶ ${SPEED}× · WAITING ON NETWORK"; el.classList.toggle("on", on); };
  if (document.readyState !== "loading") add(); else addEventListener("DOMContentLoaded", add);
})();`;

const card = (inner) => `<!DOCTYPE html><html><head>
<link href="https://fonts.googleapis.com/css2?family=Instrument+Serif:ital@0;1&family=Inter:wght@400;500;600&display=swap" rel="stylesheet">
<style>
 body{margin:0;height:100vh;display:grid;place-items:center;color:#f1ebe0;font-family:Inter,sans-serif;overflow:hidden;
  background:radial-gradient(900px 500px at 80% 0%,rgba(168,67,47,.18),transparent 60%),radial-gradient(800px 500px at 0% 100%,rgba(210,178,122,.08),transparent 60%),#0c0b0a}
 .in{animation:in 1.1s cubic-bezier(.2,.7,.2,1) both} .d1{animation-delay:.35s}.d2{animation-delay:.8s}.d3{animation-delay:1.3s}.d4{animation-delay:1.8s}
 @keyframes in{from{opacity:0;transform:translateY(14px)}}
 .seal{width:120px;height:120px;border-radius:50%;margin:0 auto 34px;display:grid;place-items:center;font:72px/1 'Instrument Serif',serif;color:#f3e3cd;
  background:radial-gradient(circle at 35% 30%,#cf6a50,#a8432f 55%,#5e2217);box-shadow:0 0 0 10px rgba(168,67,47,.13),0 30px 80px -10px rgba(168,67,47,.55)}
 h1{font:400 108px/1 'Instrument Serif',serif;margin:0;letter-spacing:-1px} h2{font:400 58px/1.08 'Instrument Serif',serif;margin:0}
 i{color:#d2b27a} .eb{font:500 13px/1 Inter;letter-spacing:4px;text-transform:uppercase;color:#d2b27a}
 .sub{font-size:22px;color:#b9b0a2;margin-top:22px} .c{text-align:center}
 .row{display:grid;grid-template-columns:1fr 1fr;gap:26px;margin-top:44px;text-align:left}
 .box{border:1px solid #2b2722;background:#171513;border-radius:16px;padding:28px 30px;width:380px}
 .box b{display:block;font:400 30px/1.15 'Instrument Serif',serif;margin-bottom:10px} .box span{color:#b9b0a2;font-size:17px}
 .x{color:#e07a66} .chip{display:inline-block;font:600 12px/1 Inter;letter-spacing:1.5px;padding:8px 11px;border-radius:7px;margin:0 6px}
 .arc{color:#9cc2ff;background:rgba(80,130,255,.12);border:1px solid rgba(120,160,255,.25)} .wal{color:#8fd9c9;background:rgba(60,190,160,.10);border:1px solid rgba(90,200,175,.25)}
 .lines{margin-top:34px;display:grid;gap:14px;font-size:24px;color:#b9b0a2} .lines b{color:#f1ebe0;font-weight:500}
</style></head><body><div class="c">${inner}</div></body></html>`;

const TITLE = card(`<div class="seal in">U</div><div class="eb in d1">Arc × Walrus</div>
  <h1 class="in d1" style="margin-top:20px">Unveil</h1><div class="sub in d2">The work stays sealed until the money <i>moves.</i></div>`);
const PROBLEM = card(`<div class="eb in">The standoff</div><h2 class="in d1" style="margin-top:18px">Someone always has to go first.</h2>
  <div class="row"><div class="box in d2"><b>Buyer pays first</b><span class="x">→ the seller can vanish.</span></div>
  <div class="box in d3"><b>Seller delivers first</b><span class="x">→ the buyer can take it and walk.</span></div></div>`);
const OUTRO = card(`<div class="seal in" style="width:92px;height:92px;font-size:54px;margin-bottom:26px">U</div>
  <h2 class="in d1">Walrus and Morse hold the work.<br>Arc holds the money.<br><i>One transaction swaps them.</i></h2>
  <div class="in d3" style="margin-top:34px"><span class="chip arc">ARC · USDC ESCROW + HASH-LOCK</span><span class="chip wal">WALRUS + MORSE · SEALED WORK, RECORD ON SUI</span></div>
  <div class="sub in d4">Unveil · no middleman, nobody goes first</div>`);

const browser = await chromium.launch({ channel: "msedge" });
const ctx = await browser.newContext({
  viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1.5,
  recordVideo: { dir: RAW, size: { width: 1920, height: 1080 } },
});
await ctx.addInitScript(OVERLAY);
if (KEYS) await ctx.addInitScript((k) => { window.__UNVEIL_KEYS = k; }, KEYS);
const page = await ctx.newPage();
const T0 = Date.now();
const t = () => (Date.now() - T0) / 1000;
const PACE = Number(process.env.PACE || 0.55); // shortens every scripted pause (2-minute limit)
const wait = (ms) => page.waitForTimeout(ms > 150 ? ms * PACE : ms);
const scenes = [];
let cur = null;

async function scene(key, fn) {
  cur = { key, start: t(), ff: [], audio: dur(key) };
  await fn();
  // hold until the (sped-up) scene is at least as long as its narration
  const saved = () => cur.ff.reduce((s, [a, b]) => s + (b - a) * (1 - 1 / SPEED), 0);
  while (t() - cur.start - saved() < cur.audio + 0.7) await page.waitForTimeout(100);
  cur.end = t();
  scenes.push(cur);
  console.log(`${key}  ${(cur.end - cur.start).toFixed(1)}s  ff=${cur.ff.length}`);
}
async function ff(fn) {
  await page.evaluate(() => window.__ffOn(true)).catch(() => {});
  const a = t();
  await fn();
  const b = t();
  await page.evaluate(() => window.__ffOn(false)).catch(() => {});
  cur.ff.push([a + 0.4, b - 0.3]); // keep a beat of real time on each side
}
const cap = (s) => page.evaluate((s) => window.__cap(s), s);
const role = (r) => page.evaluate((r) => window.__role(r), r);
// The app re-renders on every chain poll, so an element can be detached for a moment: retry.
async function boxOf(loc) {
  for (let i = 0; i < 20; i++) {
    await loc.scrollIntoViewIfNeeded({ timeout: 2000 }).catch(() => {});
    const b = await loc.boundingBox().catch(() => null);
    if (b && b.width > 0) return b;
    await page.waitForTimeout(150);
  }
  return null;
}
async function glide(loc, click = true) {
  const box = await boxOf(loc);
  if (!box) { if (click) await loc.click({ timeout: 15000 }); return; }
  const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
  await page.mouse.move(x, y, { steps: 28 });
  await wait(260);
  if (click) { await page.mouse.down(); await wait(70); await page.mouse.up(); await loc.click({ force: true, trial: false }).catch(() => {}); }
}
async function typeInto(sel, text) {
  const loc = page.locator(sel);
  await glide(loc, false);
  await loc.click();
  await page.keyboard.type(text, { delay: 22 });
  await wait(150);
}
const smooth = (y) => page.evaluate((y) => window.scrollTo({ top: y, behavior: "smooth" }), y);
const smoothTo = (sel, block = "start", offset = 90) => page.evaluate(([s, o]) => {
  const el = document.querySelector(s); window.scrollTo({ top: el.getBoundingClientRect().top + scrollY - o, behavior: "smooth" });
}, [sel, offset]);
const modalDone = () => page.waitForFunction(() => document.querySelector("#progress").classList.contains("hidden"), null, { timeout: 120000 });
async function go(path) {
  await page.goto(BASE + path);
  await page.waitForLoadState("networkidle").catch(() => {});
  await wait(900);
}

// ---------------------------------------------------------------- script
await page.mouse.move(640, 420);

await scene("s00_title", async () => { await page.setContent(TITLE); await wait(500); });
await scene("s01_problem", async () => { await page.setContent(PROBLEM); await wait(500); });

await scene("s02_home", async () => {
  await go(`/?dev=client${Q}#/`);
  await role("Buyer");
  await cap("USDC locked on Arc · work sealed on Walrus via Morse · key released in the paying transaction");
  await wait(4200);
  await smoothTo(".proof-strip", "start", 140);
  await page.mouse.move(420, 520, { steps: 30 });
  await wait(4500);
  await page.mouse.move(900, 520, { steps: 30 });
  await wait(2500);
  await smoothTo(".why", "start", 170);
  await wait(2500);
});

let jobId;
await scene("s03_create", async () => {
  await go(`/?dev=client${Q}#/new`);
  await role("Buyer");
  await cap(`The buyer commissions work and locks ${AMT} USDC`);
  await typeInto('input[name="freelancer"]', SELLER);
  await typeInto('input[name="title"]', "Brand identity for Northwind");
  await typeInto('textarea[name="brief"]', "Primary logo and monogram. SVG + PNG, dark and light versions.");
  await typeInto('input[name="amount"]', AMT);
  await page.selectOption('select[name="review"]', "120");
  await glide(page.locator("#newForm button"), false);
  await cap("One signature creates the buyer's key · brief → Walrus · USDC → escrow on Arc");
  await page.mouse.down(); await page.mouse.up();
  await page.locator("#newForm").evaluate((f) => f.requestSubmit());
  await wait(1600);
  await ff(() => page.waitForURL(/#\/job\/\d+/, { timeout: 120000 }));
  jobId = page.url().match(/job\/(\d+)/)[1];
  await wait(900);
  await cap(`Commission #${jobId} is live: ${AMT} USDC in escrow on Arc`);
  await wait(2500);
});

await scene("s04_deliver", async () => {
  await go(`/?dev=freelancer${Q}#/job/${jobId}`);
  await role("Seller");
  await cap("The seller delivers: final logo + watermarked preview");
  const drop = (key) => page.locator(`[data-drop="${key}"]`);
  await glide(drop("work"), false);
  await page.evaluate(async () => {
    const put = (key, file) => { const dt = new DataTransfer(); dt.items.add(file);
      document.querySelector(`[data-drop="${key}"]`).dispatchEvent(new DragEvent("drop", { dataTransfer: dt, bubbles: true, cancelable: true })); };
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 480 300"><rect width="480" height="300" fill="#0f1b2d"/><circle cx="240" cy="150" r="88" fill="none" stroke="#d2b27a" stroke-width="12"/><text x="240" y="186" font-family="Georgia" font-size="104" text-anchor="middle" fill="#f1ebe0">N</text><text x="240" y="276" font-family="Georgia" font-size="20" letter-spacing="9" text-anchor="middle" fill="#d2b27a">NORTHWIND</text></svg>`;
    put("work", new File([svg], "northwind-logo-final.svg", { type: "image/svg+xml" }));
    window.__svg = svg;
  });
  await wait(900);
  await glide(drop("preview"), false);
  await page.evaluate(async () => {
    const put = (key, file) => { const dt = new DataTransfer(); dt.items.add(file);
      document.querySelector(`[data-drop="${key}"]`).dispatchEvent(new DragEvent("drop", { dataTransfer: dt, bubbles: true, cancelable: true })); };
    const img = new Image(); img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(window.__svg);
    await img.decode();
    const cv = document.createElement("canvas"); cv.width = 480; cv.height = 300; const g = cv.getContext("2d");
    g.filter = "blur(2.5px)"; g.drawImage(img, 0, 0); g.filter = "none";
    g.fillStyle = "rgba(241,235,224,.22)"; g.font = "bold 38px Georgia"; g.save(); g.translate(240, 150); g.rotate(-0.35); g.textAlign = "center";
    for (let y = -220; y <= 220; y += 64) g.fillText("PREVIEW · PREVIEW · PREVIEW", 0, y); g.restore();
    put("preview", new File([await new Promise((r) => cv.toBlob(r, "image/png"))], "preview.png", { type: "image/png" }));
  });
  await wait(900);
  await cap("Encrypted in the browser · published through Morse: bytes on Walrus, record on Sui");
  await glide(page.locator('[data-act="deliver"]'));
  await wait(2600);
  await ff(modalDone);
  await wait(1200);
});

await scene("s05_proof", async () => {
  await cap("Every commitment is public: Morse entry, Walrus blobs, hashes and the key lock on Arc");
  await smoothTo(".proofs", "start", 150);
  await wait(1200);
  for (const i of [0, 2, 3, 5, 6, 7]) {
    const row = page.locator(".proof").nth(i);
    const b = await boxOf(row);
    if (!b) continue;
    await page.mouse.move(b.x + b.width * 0.55, b.y + b.height / 2, { steps: 14 });
    await wait(650);
  }
});

await scene("s06_accept", async () => {
  await go(`/?dev=client${Q}#/job/${jobId}`);
  await role("Buyer");
  await cap("The buyer checks the public preview… and accepts. No money moves yet.");
  await smoothTo("#preview", "start", 200);
  await page.mouse.move(380, 470, { steps: 25 });
  await wait(2800);
  await glide(page.locator('[data-act="accept"]'));
  await modalDone();
  await wait(1500);
});

await scene("s07_unveil", async () => {
  await go(`/?dev=freelancer${Q}#/job/${jobId}`);
  await role("Seller");
  await cap("Unveil: the seller reveals their key half and is paid, in one Arc transaction");
  await wait(1200);
  await glide(page.locator('[data-act="unveil"]'));
  await modalDone();
  await smooth(0);
  await cap(`Paid ${AMT} USDC · key half A now public on Arc`);
  await page.mouse.move(1110, 26, { steps: 30 });
  await wait(2200);
  await page.mouse.move(800, 190, { steps: 30 });
  await wait(1500);
});

await scene("s08_open", async () => {
  await go(`/?dev=client${Q}#/job/${jobId}`);
  await role("Buyer");
  await cap("The buyer opens the work: fetch from Walrus → combine key halves → decrypt → verify");
  await glide(page.locator('[data-act="open"]'));
  await modalDone();
  await wait(500);
  await smoothTo("#preview", "start", 150);
  await wait(900);
  await cap("✓ Matches the hash committed at delivery · preview (left) vs the real work (right)");
  await page.mouse.move(980, 300, { steps: 25 });
  await wait(1600);
  await page.mouse.move(380, 420, { steps: 30 });
  await wait(1600);
});

await scene("s09_stranger", async () => {
  await go(`/?dev=stranger${Q}#/job/${jobId}`);
  await role("Stranger");
  await cap("Key half A is public on Arc. The file is public on Walrus. Can a stranger open it?");
  await wait(1600);
  await glide(page.locator('[data-act="try"]'));
  await modalDone();
  await smoothTo("#action", "start", 120);
  await cap("Sealed. Settlement is public, the work stays private.");
  await page.mouse.move(980, 330, { steps: 25 });
  await wait(1200);
});

await scene("s10_outro", async () => { await page.setContent(OUTRO); await wait(500); });
await wait(600);

const videoPath = await page.video().path();
await ctx.close();
await browser.close();
const out = ARC ? "Unveil-demo-arc.mp4" : "Unveil-demo.mp4";
fs.writeFileSync("video/scenes.json", JSON.stringify({ video: videoPath, speed: SPEED, audio: AUDIO.replace("video/", ""), out, chain: CHAIN, jobId, scenes }, null, 2));
console.log("saved", videoPath);
