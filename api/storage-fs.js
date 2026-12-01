"use strict";
// Хранилище в папке на диске — для локального запуска и тестов
const fs = require("fs/promises");
const path = require("path");

module.exports = function fsStorage(root) {
  const full = (key) => {
    const p = path.resolve(root, key);
    if (!p.startsWith(path.resolve(root) + path.sep)) throw new Error("bad key");
    return p;
  };
  async function walk(dir, prefix, out) {
    let entries;
    try { entries = await fs.readdir(dir, { withFileTypes: true }); } catch { return out; }
    for (const e of entries) {
      const key = prefix ? `${prefix}/${e.name}` : e.name;
      if (e.isDirectory()) await walk(path.join(dir, e.name), key, out);
      else out.push(key);
    }
    return out;
  }
  return {
    async list(prefix) { return (await walk(root, "", [])).filter((k) => k.startsWith(prefix)); },
    async get(key) { try { return await fs.readFile(full(key)); } catch { return null; } },
    async put(key, body) { const p = full(key); await fs.mkdir(path.dirname(p), { recursive: true }); await fs.writeFile(p, body); },
    async del(key) {
      const p = full(key);
      await fs.rm(p, { force: true });
      // Убираем опустевшие папки, чтобы не копились
      for (let d = path.dirname(p); d !== path.resolve(root); d = path.dirname(d)) {
        try { await fs.rmdir(d); } catch { break; }
      }
    },
  };
};
