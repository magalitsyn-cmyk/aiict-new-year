"use strict";
// Локальный запуск: статика сайта + API на одном порту (данные в памяти).
// node backend/dev-server.js  →  http://localhost:8787
const http = require("http");
const fs = require("fs");
const path = require("path");
const { handler } = require("./index.js");
const ROOT = path.join(__dirname, "..");
const TYPES = { ".html": "text/html; charset=utf-8", ".css": "text/css", ".js": "text/javascript; charset=utf-8",
  ".svg": "image/svg+xml", ".png": "image/png", ".webmanifest": "application/manifest+json" };

http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://x");
  if (url.pathname === "/api") {
    let body = ""; for await (const c of req) body += c;
    const r = await handler({ httpMethod: req.method, body, isBase64Encoded: false, requestContext: { identity: { sourceIp: req.socket.remoteAddress } } });
    res.writeHead(r.statusCode, r.headers); return res.end(r.body);
  }
  // Имитация Object Storage для фотоальбома (в памяти)
  if (url.pathname.startsWith("/dev-photos/")) {
    const photos = (globalThis.__devPhotos ||= new Map());
    const key = decodeURIComponent(url.pathname.slice("/dev-photos/".length));
    if (req.method === "PUT") {
      const chunks = []; for await (const c of req) chunks.push(c);
      photos.set(key, { type: req.headers["content-type"] || "image/jpeg", body: Buffer.concat(chunks) });
      res.writeHead(200); return res.end();
    }
    const f = photos.get(key);
    if (!f) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { "Content-Type": f.type }); return res.end(f.body);
  }
  if (url.pathname === "/config.js") { res.writeHead(200, { "Content-Type": TYPES[".js"] }); return res.end('window.AIICT_API = "/api";'); }
  const file = path.join(ROOT, url.pathname === "/" ? "index.html" : decodeURIComponent(url.pathname));
  if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); return res.end("not found"); }
  res.writeHead(200, { "Content-Type": TYPES[path.extname(file)] || "application/octet-stream" });
  fs.createReadStream(file).pipe(res);
}).listen(process.env.PORT || 8787, () => console.log("http://localhost:" + (process.env.PORT || 8787)));
