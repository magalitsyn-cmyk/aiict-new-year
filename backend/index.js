"use strict";
// API адвент-календаря Центра ИИЦТ (Yandex Cloud Functions).
// Один HTTP-обработчик: POST с JSON { action, token, ... }. Плюс таймер для ежедневных push-уведомлений.
const crypto = require("crypto");
const webpush = require("web-push");
const D = require("./data.js");
const store = require("./store.js");

const MSK = 3 * 3600 * 1000;
const SITE = process.env.SITE_URL || "https://aiict-new-year.website.yandexcloud.net/";
const now = () => (process.env.NOW_OVERRIDE ? new Date(process.env.NOW_OVERRIDE) : new Date());
// Итоги открываются в 00:00 по Москве в день оглашения; до этого голос можно менять
const RESULTS_AT = Date.UTC(D.YEAR, 11, D.VOTE_RESULTS_DAY) - MSK;
const voteOpen = () => now().getTime() < RESULTS_AT;
const LETTERS_AT = Date.UTC(D.YEAR, 11, D.LETTERS_OPEN_DAY) - MSK;
const lettersOpen = () => now().getTime() >= LETTERS_AT;

class HttpError extends Error { constructor(status, msg) { super(msg); this.status = status; } }
const fail = (status, msg) => { throw new HttpError(status, msg); };

/* ===== Пользователи ===== */
const NAME_RE = /^[A-Za-zА-Яа-яЁё]+(?:[ '\-][A-Za-zА-Яа-яЁё]+)*$/;
function cleanName(s, label) {
  const v = String(s || "").trim().replace(/\s+/g, " ");
  if (!v) fail(400, `Укажите ${label}`);
  if (v.length > 40 || !NAME_RE.test(v)) fail(400, `${label[0].toUpperCase() + label.slice(1)}: только буквы, дефис или пробел`);
  return v.split(/([ \-'])/).map((p) => (p.length > 1 || /[A-Za-zА-Яа-яЁё]/.test(p) ? p[0].toUpperCase() + p.slice(1).toLowerCase() : p)).join("");
}
const userId = (last, first) => `${last}|${first}`.toLowerCase().replace(/ё/g, "е");
const displayName = (u) => `${u.last} ${u.first}`;
function checkPin(pin) {
  const p = String(pin || "");
  if (!/^\d{4,6}$/.test(p)) fail(400, "PIN-код — от 4 до 6 цифр");
  return p;
}
const hashPin = (pin, salt) => crypto.scryptSync(pin, salt, 32).toString("hex");
function setPin(u, pin) {
  u.salt = crypto.randomBytes(16).toString("hex");
  u.hash = hashPin(pin, u.salt);
  u.failed = 0; u.lockUntil = 0;
}
const pinMatches = (u, pin) => crypto.timingSafeEqual(Buffer.from(hashPin(pin, u.salt), "hex"), Buffer.from(u.hash, "hex"));

// Администраторы — список id «фамилия|имя» через запятую (переменная ADMINS)
const ADMINS = new Set((process.env.ADMINS || "галицын|максим").split(",").map((x) => x.trim().toLowerCase().replace(/ё/g, "е")).filter(Boolean));
const isAdmin = (u) => ADMINS.has(u.sk);

// sv — версия сессий пользователя: при сбросе PIN увеличивается, и все старые входы перестают действовать
async function newSession(u) {
  const token = crypto.randomBytes(24).toString("base64url");
  await store.put({ pk: "session", sk: token, uid: u.sk, sv: u.sv || 0, at: Date.now() });
  return { token, user: publicUser(u) };
}
const publicUser = (u) => ({
  id: u.sk, last: u.last, first: u.first, name: displayName(u), joined: u.joined || [],
  ...(isAdmin(u) ? { admin: true } : {}), ...(u.mustChange ? { mustChange: true } : {}),
});

async function auth(token) {
  if (!token) fail(401, "Нужно войти");
  const s = await store.get("session", String(token));
  if (!s) fail(401, "Сессия истекла, войдите снова");
  const u = await store.get("user", s.uid);
  if (!u || (s.sv || 0) !== (u.sv || 0)) { await store.del("session", s.sk); fail(401, "Сессия истекла, войдите снова"); }
  return u;
}

async function changePin(u, { old, pin }) {
  pin = checkPin(pin);
  if (!u.mustChange && !pinMatches(u, checkPin(old))) fail(403, "Текущий PIN-код указан неверно");
  setPin(u, pin);
  delete u.mustChange;
  await store.put(u);
  return { user: publicUser(u) };
}

async function register({ last, first, pin }) {
  last = cleanName(last, "фамилию"); first = cleanName(first, "имя"); pin = checkPin(pin);
  const u = { pk: "user", sk: userId(last, first), last, first, joined: [], sv: 0, at: Date.now() };
  setPin(u, pin);
  try { await store.put(u, { ifNotExists: true }); }
  catch (e) { if (e.code === "EXISTS") fail(409, `${last} ${first} уже зарегистрирован(а). Перейдите на вкладку «Вход» и введите свой PIN-код`); throw e; }
  return newSession(u);
}

async function login({ last, first, pin }) {
  last = cleanName(last, "фамилию"); first = cleanName(first, "имя"); pin = checkPin(pin);
  const u = await store.get("user", userId(last, first));
  if (!u) fail(404, `${last} ${first} ещё не зарегистрирован(а). Проверьте написание или перейдите на вкладку «Регистрация»`);
  if (u.lockUntil > Date.now()) fail(429, "Слишком много попыток. Попробуйте через 15 минут");
  if (!pinMatches(u, pin)) {
    u.failed = (u.failed || 0) + 1;
    if (u.failed >= 5) { u.failed = 0; u.lockUntil = Date.now() + 15 * 60 * 1000; }
    await store.put(u);
    fail(403, "Неверный PIN-код");
  }
  if (u.failed) { u.failed = 0; await store.put(u); }
  return newSession(u);
}

/* ===== Голосование ===== */
async function listUsers() {
  return (await store.query("user")).map((u) => ({ id: u.sk, name: displayName(u) }))
    .sort((a, b) => a.name.localeCompare(b.name, "ru"));
}

async function tally() {
  const [votes, users] = await Promise.all([store.query("vote"), listUsers()]);
  const names = Object.fromEntries(users.map((u) => [u.id, u.name]));
  const count = (role) => {
    const c = {};
    for (const v of votes) if (v[role] && names[v[role]]) c[v[role]] = (c[v[role]] || 0) + 1;
    return Object.entries(c).map(([id, n]) => ({ id, name: names[id], votes: n }))
      .sort((a, b) => b.votes - a.votes || a.name.localeCompare(b.name, "ru"));
  };
  return { voters: votes.filter((v) => v.dm || v.sn).length, dm: count("dm"), sn: count("sn") };
}

async function voteGet(u) {
  const [mine, users] = await Promise.all([store.get("vote", u.sk), listUsers()]);
  const open = voteOpen();
  const res = {
    open, resultsAt: RESULTS_AT,
    candidates: users.filter((x) => x.id !== u.sk),
    my: { dm: mine?.dm || null, sn: mine?.sn || null },
  };
  const t = await tally();
  res.voters = t.voters; // только число проголосовавших — без имён
  if (!open) { res.results = { dm: t.dm, sn: t.sn }; }
  return res;
}

async function voteSet(u, { dm, sn }) {
  if (!voteOpen()) fail(403, "Голосование завершено");
  const ids = new Set((await listUsers()).map((x) => x.id));
  for (const [v, label] of [[dm, "Деда Мороза"], [sn, "Снегурочки"]]) {
    if (v == null || v === "") continue;
    if (!ids.has(v)) fail(400, `Кандидат на роль ${label} не найден`);
    if (v === u.sk) fail(400, "Нельзя голосовать за себя");
  }
  if (dm && sn && dm === sn) fail(400, "Один человек не может быть и Дедом Морозом, и Снегурочкой");
  await store.put({ pk: "vote", sk: u.sk, dm: dm || null, sn: sn || null, at: Date.now() });
  return voteGet(u);
}

/* ===== Ящик Деда Мороза ===== */
// Одно письмо на человека. До дня финала письма видит только автор, потом — все (подпись только по желанию автора).
async function letterGet(u) {
  const [mine, all] = await Promise.all([store.get("letter", u.sk), store.query("letter")]);
  const res = {
    open: lettersOpen(), opensAt: LETTERS_AT, count: all.length,
    my: mine ? { text: mine.text, signed: !!mine.signed, at: mine.at } : null,
  };
  if (res.open) {
    // Случайный, но стабильный порядок — авторов нельзя угадать по времени отправки
    const key = (l) => crypto.createHash("sha256").update("order:" + l.sk).digest("hex");
    res.letters = all.sort((a, b) => (key(a) < key(b) ? -1 : 1))
      .map((l, i) => ({ n: i + 1, text: l.text, from: l.signed ? l.name : null, mine: l.sk === u.sk }));
  }
  return res;
}
async function letterSet(u, { text, signed }) {
  if (lettersOpen()) fail(403, "Ящик уже открыт: письма читаем на финале");
  const t = String(text || "").trim();
  if (t.length < 3) fail(400, "Напишите хотя бы пару слов");
  if (t.length > 2000) fail(400, "Письмо длиннее 2000 символов");
  await store.put({ pk: "letter", sk: u.sk, text: t, signed: !!signed, name: displayName(u), at: Date.now() });
  return letterGet(u);
}
async function letterDelete(u) {
  if (lettersOpen()) fail(403, "Ящик уже открыт: письма читаем на финале");
  await store.del("letter", u.sk);
  return letterGet(u);
}

/* ===== Чат ===== */
async function chatList(u, { after }) {
  if (after) return { messages: (await store.query("chat", { after: String(after), limit: 200 })).map(msgOut) };
  const last = await store.query("chat", { desc: true, limit: 100 });
  return { messages: last.reverse().map(msgOut) };
}
const msgOut = (m) => ({ id: m.sk, uid: m.uid, name: m.name, text: m.text, ts: m.ts });

async function chatSend(u, { text }) {
  const t = String(text || "").trim();
  if (!t) fail(400, "Пустое сообщение");
  if (t.length > 1000) fail(400, "Сообщение длиннее 1000 символов");
  const ts = Date.now();
  const m = { pk: "chat", sk: `${String(ts).padStart(13, "0")}-${crypto.randomBytes(3).toString("hex")}`, uid: u.sk, name: displayName(u), text: t, ts };
  await store.put(m);
  await sendPush((s) => s.chat && s.uid !== u.sk, { title: `💬 ${m.name}`, body: t.slice(0, 140), tag: "chat", url: SITE + "#chat" });
  return { message: msgOut(m) };
}

/* ===== Push-уведомления (Web Push, VAPID) ===== */
let vapid;
async function getVapid() {
  if (vapid) return vapid;
  let c = await store.get("config", "vapid");
  if (!c) {
    const k = webpush.generateVAPIDKeys();
    try { await store.put({ pk: "config", sk: "vapid", publicKey: k.publicKey, privateKey: k.privateKey }, { ifNotExists: true }); } catch (e) { if (e.code !== "EXISTS") throw e; }
    c = await store.get("config", "vapid");
  }
  vapid = c;
  webpush.setVapidDetails(SITE.replace(/\/$/, ""), c.publicKey, c.privateKey);
  return c;
}
const subKey = (endpoint) => crypto.createHash("sha256").update(String(endpoint)).digest("hex").slice(0, 40);

async function pushSubscribe(u, { sub, chat }) {
  if (!sub || !sub.endpoint || !sub.keys) fail(400, "Некорректная подписка");
  await store.put({ pk: "sub", sk: subKey(sub.endpoint), uid: u.sk, sub, chat: !!chat, at: Date.now() });
  return { ok: true };
}
async function pushUnsubscribe(u, { endpoint }) {
  const s = await store.get("sub", subKey(endpoint));
  if (s && s.uid === u.sk) await store.del("sub", s.sk);
  return { ok: true };
}
async function sendPush(filter, payload) {
  await getVapid();
  const subs = (await store.query("sub")).filter(filter);
  const results = await Promise.allSettled(subs.map((s) =>
    webpush.sendNotification(s.sub, JSON.stringify(payload), { TTL: 6 * 3600 }).catch(async (e) => {
      if (e.statusCode === 404 || e.statusCode === 410) await store.del("sub", s.sk);
      throw e;
    })));
  return { sent: results.filter((r) => r.status === "fulfilled").length, total: subs.length };
}

// Ежедневное уведомление (таймер в 09:00 по Москве, пн–пт)
async function dailyPush() {
  const m = new Date(now().getTime() + MSK);
  if (m.getUTCFullYear() !== D.YEAR || m.getUTCMonth() !== 11) return { skipped: "не декабрь" };
  const day = D.DAYS.find((d) => d.d === m.getUTCDate());
  if (!day) return { skipped: "нет события" };
  let body = day.text.length > 160 ? day.text.slice(0, 157) + "…" : day.text;
  if (day.d === D.VOTE_RESULTS_DAY) {
    const t = await tally();
    const w = (arr) => (arr.length ? arr.filter((x) => x.votes === arr[0].votes).map((x) => x.name).join(", ") : "—");
    body = `Дед Мороз: ${w(t.dm)}. Снегурочка: ${w(t.sn)}.`;
  } else if (day.d === D.LETTERS_OPEN_DAY - 1) {
    body += " Последний день, чтобы написать письмо Деду Морозу!";
  } else if (day.d === D.VOTE_RESULTS_DAY - 1) {
    body += " Сегодня последний день, чтобы проголосовать или изменить голос!";
  }
  return sendPush(() => true, { title: `${day.emoji} ${day.title}`, body, tag: `day-${day.d}`, url: SITE });
}

/* ===== Администрирование ===== */
function requireAdmin(u) { if (!isAdmin(u)) fail(403, "Доступно только администратору"); }

async function adminUsers() {
  const [users, votes, letters] = await Promise.all([store.query("user"), store.query("vote"), store.query("letter")]);
  // Только факт участия — за кого голосовали и что написали, администратор не видит
  const voted = new Set(votes.filter((v) => v.dm || v.sn).map((v) => v.sk));
  const wrote = new Set(letters.map((l) => l.sk));
  const t = Date.now();
  return {
    users: users.map((u) => ({
      id: u.sk, name: displayName(u), at: u.at || null, admin: isAdmin(u) || undefined,
      locked: u.lockUntil > t || undefined, mustChange: !!u.mustChange || undefined,
      joined: (u.joined || []).length, voted: voted.has(u.sk), letter: wrote.has(u.sk),
    })).sort((a, b) => a.name.localeCompare(b.name, "ru")),
  };
}
async function targetUser(id) {
  const u = await store.get("user", String(id || ""));
  if (!u) fail(404, "Пользователь не найден");
  return u;
}
// Новый временный PIN: старые входы на всех устройствах завершаются, при входе попросим сменить PIN
async function adminResetPin(admin, { id }) {
  const u = await targetUser(id);
  const pin = String(crypto.randomInt(0, 10000)).padStart(4, "0");
  setPin(u, pin);
  u.mustChange = true;
  u.sv = (u.sv || 0) + 1;
  await store.put(u);
  console.log(`admin ${admin.sk}: PIN reset for ${u.sk}`);
  return { pin, name: displayName(u) };
}
async function adminUnlock(admin, { id }) {
  const u = await targetUser(id);
  u.failed = 0; u.lockUntil = 0;
  await store.put(u);
  return { ok: true };
}
// Удаление учётной записи вместе с голосом, письмом и push-подписками (сообщения в чате остаются)
async function adminDelete(admin, { id }) {
  const u = await targetUser(id);
  if (u.sk === admin.sk) fail(400, "Нельзя удалить самого себя");
  const subs = (await store.query("sub")).filter((s) => s.uid === u.sk);
  await Promise.all([store.del("vote", u.sk), store.del("letter", u.sk), ...subs.map((s) => store.del("sub", s.sk))]);
  await store.del("user", u.sk);
  console.log(`admin ${admin.sk}: deleted ${u.sk}`);
  return { ok: true };
}

/* ===== Маршрутизация ===== */
async function route(req) {
  const a = req.action;
  if (a === "config") return { vapidPublicKey: (await getVapid()).publicKey, resultsAt: RESULTS_AT, now: now().getTime() };
  if (a === "register") return register(req);
  if (a === "login") return login(req);
  const u = await auth(req.token);
  switch (a) {
    case "me": return { user: publicUser(u) };
    case "logout": await store.del("session", String(req.token)); return { ok: true };
    case "setJoined": {
      const days = new Set(D.DAYS.map((d) => d.d));
      u.joined = [...new Set((req.joined || []).map(Number))].filter((n) => days.has(n));
      await store.put(u);
      return { user: publicUser(u) };
    }
    case "pin.change": return changePin(u, req);
    case "admin.users": requireAdmin(u); return adminUsers();
    case "admin.resetPin": requireAdmin(u); return adminResetPin(u, req);
    case "admin.unlock": requireAdmin(u); return adminUnlock(u, req);
    case "admin.delete": requireAdmin(u); return adminDelete(u, req);
    case "vote.get": return voteGet(u);
    case "vote.set": return voteSet(u, req);
    case "letter.get": return letterGet(u);
    case "letter.set": return letterSet(u, req);
    case "letter.delete": return letterDelete(u);
    case "chat.list": return chatList(u, req);
    case "chat.send": return chatSend(u, req);
    case "push.subscribe": return pushSubscribe(u, req);
    case "push.unsubscribe": return pushUnsubscribe(u, req);
    default: fail(400, "Неизвестное действие");
  }
}

const HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
  "Content-Type": "application/json; charset=utf-8",
  "Cache-Control": "no-store",
};

module.exports.handler = async (event) => {
  const type = event?.messages?.[0]?.event_metadata?.event_type || "";
  if (type.includes("TimerMessage")) {
    const r = await dailyPush();
    console.log("daily push", JSON.stringify(r));
    return { statusCode: 200, body: JSON.stringify(r) };
  }
  if (event.httpMethod === "OPTIONS") return { statusCode: 204, headers: HEADERS, body: "" };
  if (event.httpMethod !== "POST") return { statusCode: 200, headers: HEADERS, body: JSON.stringify({ ok: true, service: "aiict-api" }) };
  try {
    let body = event.body || "{}";
    if (event.isBase64Encoded) body = Buffer.from(body, "base64").toString("utf8");
    const res = await route(JSON.parse(body));
    return { statusCode: 200, headers: HEADERS, body: JSON.stringify(res) };
  } catch (e) {
    if (!(e instanceof HttpError)) console.error(e);
    return { statusCode: e.status || 500, headers: HEADERS, body: JSON.stringify({ error: e instanceof HttpError ? e.message : "Ошибка сервера, попробуйте ещё раз" }) };
  }
};
module.exports._internal = { dailyPush, tally };
