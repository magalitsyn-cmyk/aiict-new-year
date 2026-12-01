"use strict";
// Локальный запуск сайта вместе с игрой: node api/dev-server.js
// Данные игры лежат в папке .data. Время этапов можно подменить:
//   GUESS_FROM=2026-12-01T00:00:00+03:00 REVEAL_AT=2026-12-31T00:00:00+03:00 node api/dev-server.js
const http = require("http");
const fs = require("fs");
const path = require("path");
const { createGame } = require("./game");
const fsStorage = require("./storage-fs");

const ROOT = path.resolve(__dirname, "..");
const PORT = Number(process.env.PORT) || 8000;
const game = createGame(fsStorage(path.join(ROOT, ".data")), {
  guessFrom: process.env.GUESS_FROM, revealAt: process.env.REVEAL_AT,
});
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css",
  ".svg": "image/svg+xml", ".png": "image/png", ".webmanifest": "application/manifest+json", ".json": "application/json" };

http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");
  if (url.pathname === "/api") {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const r = await game.handle({ method: req.method, query: Object.fromEntries(url.searchParams), body: Buffer.concat(chunks).toString("utf8") });
    res.writeHead(r.status, r.headers);
    return res.end(r.body);
  }
  const file = path.join(ROOT, url.pathname === "/" ? "index.html" : decodeURIComponent(url.pathname));
  if (!file.startsWith(ROOT) || file.includes(`${path.sep}.`) || file.startsWith(path.join(ROOT, "api"))) { res.writeHead(404); return res.end(); }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404); return res.end("Not found"); }
    res.writeHead(200, { "Content-Type": TYPES[path.extname(file)] || "application/octet-stream" });
    res.end(data);
  });
}).listen(PORT, () => console.log(`http://localhost:${PORT}`));
