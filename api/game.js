"use strict";
// Игра «Угадай, кто это»: детские фото, угадывание владельца и рейтинг знатоков.
// Всё состояние хранится в ключах объектов, поэтому одного листинга хватает,
// чтобы собрать игру целиком, а одновременные запросы не затирают друг друга:
//   players/<playerId>/<имя>                         — участник
//   photos/<photoId>/<ownerId>/<время>               — фото и его владелец
//   images/<photoId>.jpg                             — само изображение
//   guesses/<photoId>/<playerId>/<ответ>.<0|1>.<время> — попытка угадать
const crypto = require("crypto");

const MAX_IMAGE = 2.5 * 1024 * 1024;
const ID = /^[0-9a-f]{16}$/;
const sha = (s) => crypto.createHash("sha256").update(String(s)).digest("hex");
const newToken = () => crypto.randomBytes(24).toString("hex");
const newId = () => crypto.randomBytes(8).toString("hex");
// Точку тоже кодируем, чтобы имя «..» не превратилось в путь
const encName = (s) => encodeURIComponent(s).replace(/\./g, "%2E");

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

function createGame(storage, opts = {}) {
  const guessFrom = Date.parse(opts.guessFrom || "2026-12-08T00:00:00+03:00");
  const revealAt = Date.parse(opts.revealAt || "2026-12-08T18:00:00+03:00");
  const now = opts.now || (() => Date.now());

  async function load() {
    const players = new Map();
    const photos = new Map();
    const guesses = new Map(); // `${photoId}/${playerId}` → первая попытка
    for (const key of await storage.list("")) {
      const p = key.split("/");
      if (p[0] === "players" && p.length === 3) {
        let name;
        try { name = decodeURIComponent(p[2]); } catch { continue; }
        players.set(p[1], { id: p[1], name, key });
      } else if (p[0] === "photos" && p.length === 4) {
        const ph = { id: p[1], ownerId: p[2], at: Number(p[3]), key };
        // Если у владельца случайно оказалось два фото, оставляем самое новое
        const prev = [...photos.values()].find((x) => x.ownerId === ph.ownerId);
        if (prev && prev.at >= ph.at) continue;
        if (prev) photos.delete(prev.id);
        photos.set(ph.id, ph);
      } else if (p[0] === "guesses" && p.length === 4) {
        const [answerId, ok, at] = p[3].split(".");
        const g = { photoId: p[1], playerId: p[2], answerId, correct: ok === "1", at: Number(at), key };
        const k = `${g.photoId}/${g.playerId}`;
        const prev = guesses.get(k);
        if (!prev || g.at < prev.at) guesses.set(k, g); // засчитывается только первая попытка
      }
    }
    for (const [k, g] of guesses) if (!photos.has(g.photoId)) guesses.delete(k);
    return { players, photos, guesses: [...guesses.values()] };
  }

  function auth(st, token) {
    if (!token || typeof token !== "string") return null;
    return st.players.get(sha(token).slice(0, 16)) || null;
  }
  function needAuth(st, token) {
    const me = auth(st, token);
    if (!me) throw new HttpError(401, "Сначала представьтесь");
    return me;
  }
  const phase = () => {
    const t = now();
    return t >= revealAt ? "revealed" : t >= guessFrom ? "guessing" : "upload";
  };
  function cleanName(name) {
    const s = String(name || "").replace(/\s+/g, " ").trim();
    if (s.length < 2 || s.length > 40) throw new HttpError(400, "Имя должно быть от 2 до 40 символов");
    return s;
  }

  async function state(token) {
    const st = await load();
    const me = auth(st, token);
    const ph = phase();
    const revealed = ph === "revealed";
    const nameOf = (id) => st.players.get(id)?.name || "Участник";
    const myPhoto = me && [...st.photos.values()].find((p) => p.ownerId === me.id);

    const photos = [...st.photos.values()]
      .sort((a, b) => a.at - b.at)
      .map((p, i) => {
        const gs = st.guesses.filter((g) => g.photoId === p.id);
        const mine = me && gs.find((g) => g.playerId === me.id);
        const out = { id: p.id, n: i + 1, mine: !!me && p.ownerId === me.id };
        if (mine) out.myGuess = { name: nameOf(mine.answerId), correct: mine.correct };
        if (revealed || out.mine) {
          out.owner = nameOf(p.ownerId);
          out.guessed = gs.filter((g) => g.correct).length;
          out.guesses = gs.length;
        }
        return out;
      });

    const options = [...st.photos.values()]
      .filter((p) => !me || p.ownerId !== me.id)
      .map((p) => ({ id: p.ownerId, name: nameOf(p.ownerId) }))
      .sort((a, b) => a.name.localeCompare(b.name, "ru"));

    const board = new Map();
    for (const g of st.guesses) {
      if (!st.players.has(g.playerId)) continue;
      const r = board.get(g.playerId) || { id: g.playerId, correct: 0, total: 0, last: 0 };
      r.total++;
      if (g.correct) { r.correct++; r.last = Math.max(r.last, g.at); }
      board.set(g.playerId, r);
    }
    // Больше угаданных — выше; при равенстве выше тот, кто набрал счёт раньше
    const leaderboard = [...board.values()]
      .sort((a, b) => b.correct - a.correct || a.last - b.last || a.total - b.total)
      .map((r, i) => ({ place: i + 1, name: nameOf(r.id), correct: r.correct, total: r.total, me: !!me && r.id === me.id }));

    return {
      phase: ph, guessFrom, revealAt, serverTime: now(),
      me: me ? { name: me.name, photoId: myPhoto?.id || null } : null,
      players: st.players.size, photos, options, leaderboard,
    };
  }

  async function join(token, name) {
    name = cleanName(name);
    const st = await load();
    const me = auth(st, token);
    const taken = [...st.players.values()].find((p) => p.name.toLowerCase() === name.toLowerCase() && (!me || p.id !== me.id));
    if (taken) throw new HttpError(409, "Такое имя уже есть. Добавьте фамилию или первую букву фамилии");
    if (me) {
      if (me.name !== name) {
        await storage.put(`players/${me.id}/${encName(name)}`, "", "text/plain");
        await storage.del(me.key);
      }
      return { token };
    }
    const t = newToken();
    await storage.put(`players/${sha(t).slice(0, 16)}/${encName(name)}`, "", "text/plain");
    return { token: t };
  }

  async function upload(token, image) {
    const st = await load();
    const me = needAuth(st, token);
    if (phase() === "revealed") throw new HttpError(403, "Игра закончилась, ответы уже открыты");
    const m = /^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/.exec(String(image || ""));
    if (!m) throw new HttpError(400, "Нужна картинка в формате JPEG");
    const buf = Buffer.from(m[1], "base64");
    if (buf.length < 100 || buf.length > MAX_IMAGE) throw new HttpError(400, "Слишком большое или пустое изображение");
    if (buf[0] !== 0xff || buf[1] !== 0xd8) throw new HttpError(400, "Нужна картинка в формате JPEG");

    const id = newId();
    await storage.put(`images/${id}.jpg`, buf, "image/jpeg");
    await storage.put(`photos/${id}/${me.id}/${now()}`, "", "text/plain");
    await removePhotosOf(st, me.id);
    return { photoId: id };
  }

  async function removePhotosOf(st, ownerId) {
    const old = [...st.photos.values()].filter((p) => p.ownerId === ownerId);
    const keys = old.flatMap((p) => [p.key, `images/${p.id}.jpg`,
      ...st.guesses.filter((g) => g.photoId === p.id).map((g) => g.key)]);
    await Promise.all(keys.map((k) => storage.del(k)));
  }

  async function removePhoto(token) {
    const st = await load();
    const me = needAuth(st, token);
    if (phase() === "revealed") throw new HttpError(403, "Игра закончилась, ответы уже открыты");
    await removePhotosOf(st, me.id);
    return { ok: true };
  }

  async function guess(token, photoId, answerId) {
    const st = await load();
    const me = needAuth(st, token);
    const ph = phase();
    if (ph === "upload") throw new HttpError(403, "Угадывать можно будет с 8 декабря");
    if (ph === "revealed") throw new HttpError(403, "Игра закончилась, ответы уже открыты");
    const photo = st.photos.get(String(photoId));
    if (!photo) throw new HttpError(404, "Фото не найдено");
    if (photo.ownerId === me.id) throw new HttpError(400, "Это ваше фото 🙂");
    if (!ID.test(String(answerId)) || ![...st.photos.values()].some((p) => p.ownerId === answerId)) {
      throw new HttpError(400, "Выберите участника из списка");
    }
    const prev = st.guesses.find((g) => g.photoId === photo.id && g.playerId === me.id);
    if (prev) return { correct: prev.correct, already: true };
    const correct = photo.ownerId === answerId;
    await storage.put(`guesses/${photo.id}/${me.id}/${answerId}.${correct ? 1 : 0}.${now()}`, "", "text/plain");
    return { correct };
  }

  async function image(photoId) {
    if (!ID.test(String(photoId))) throw new HttpError(404, "Фото не найдено");
    const buf = await storage.get(`images/${photoId}.jpg`);
    if (!buf) throw new HttpError(404, "Фото не найдено");
    return buf;
  }

  // Общий обработчик HTTP-запроса: { method, query, body } → { status, headers, body, binary }
  async function handle(req) {
    const cors = {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type",
    };
    const json = (status, data) => ({
      status, headers: { ...cors, "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
      body: JSON.stringify(data),
    });
    try {
      if (req.method === "OPTIONS") return { status: 204, headers: cors, body: "" };
      if (req.method === "GET" && req.query?.photo) {
        const buf = await image(req.query.photo);
        return { status: 200, binary: true, body: buf,
          headers: { ...cors, "Content-Type": "image/jpeg", "Cache-Control": "public, max-age=31536000, immutable" } };
      }
      if (req.method !== "POST") return json(405, { error: "Метод не поддерживается" });
      let b;
      try { b = JSON.parse(req.body || "{}"); } catch { return json(400, { error: "Некорректный запрос" }); }
      switch (b.a) {
        case "state": return json(200, await state(b.token));
        case "join": return json(200, await join(b.token, b.name));
        case "upload": return json(200, await upload(b.token, b.image));
        case "remove": return json(200, await removePhoto(b.token));
        case "guess": return json(200, await guess(b.token, b.photoId, b.answerId));
        default: return json(400, { error: "Неизвестное действие" });
      }
    } catch (e) {
      if (e instanceof HttpError) return json(e.status, { error: e.message });
      console.error(e);
      return json(500, { error: "Ошибка сервера, попробуйте ещё раз" });
    }
  }

  return { handle, state, join, upload, removePhoto, guess, image };
}

module.exports = { createGame, HttpError };
