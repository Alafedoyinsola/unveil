// Static server for web/ plus the Morse relay:
//   GET  /api/morse/status   -> { ready, address, publicationId }
//   POST /api/morse/publish  -> body = bytes; headers x-entry-name, x-content-type
//                               publishes the bytes as a Morse entry (Walrus blob + Sui record)
const http = require("http"), fs = require("fs"), path = require("path");
const root = path.join(__dirname, "..", "web");
const port = Number(process.env.PORT || 5173);
const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png" };
const MAX = 64 * 1024 * 1024;
let morse;
const getMorse = () => (morse ??= import("../server/morse.mjs"));

function json(res, code, body) {
  res.writeHead(code, { "content-type": "application/json", "cache-control": "no-store" });
  res.end(JSON.stringify(body));
}

async function api(req, res, url) {
  const m = await getMorse();
  if (url === "/api/morse/status") {
    const kp = m.loadKey(), cfg = m.loadConfig();
    return json(res, 200, { ready: !!(kp && cfg), address: kp?.toSuiAddress() ?? null, publicationId: cfg?.publicationId ?? null, collection: cfg?.collection ?? null, network: m.NETWORK });
  }
  if (url === "/api/morse/publish" && req.method === "POST") {
    const chunks = []; let size = 0;
    for await (const c of req) { size += c.length; if (size > MAX) return json(res, 413, { error: "File too large" }); chunks.push(c); }
    const name = String(req.headers["x-entry-name"] || `unveil-${Date.now()}`).replace(/[^\w.-]/g, "-").slice(0, 120);
    const contentType = String(req.headers["x-content-type"] || "application/octet-stream");
    try {
      const out = await m.publish(new Uint8Array(Buffer.concat(chunks)), { name, contentType });
      console.log(`Morse entry ${out.morseRef}  blob ${out.blobId}`);
      return json(res, 200, out);
    } catch (e) {
      console.error("Morse publish failed:", e);
      return json(res, 502, { error: e.message || String(e) });
    }
  }
  return json(res, 404, { error: "Not found" });
}

http.createServer((req, res) => {
  const url = decodeURIComponent(req.url.split("?")[0]);
  if (url.startsWith("/api/")) return api(req, res, url).catch((e) => json(res, 500, { error: e.message }));
  const file = path.normalize(path.join(root, url === "/" ? "index.html" : url));
  if (!file.startsWith(root)) { res.writeHead(403); return res.end(); }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404); return res.end("Not found"); }
    res.writeHead(200, { "content-type": types[path.extname(file)] || "application/octet-stream", "cache-control": "no-store" });
    res.end(data);
  });
}).listen(port, () => console.log(`Unveil running at http://localhost:${port}`));
