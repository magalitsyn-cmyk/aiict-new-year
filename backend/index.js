"use strict";
// API адвент-календаря Центра ИИЦТ (Yandex Cloud Functions).
// Один HTTP-обработчик: POST с JSON { action, token, ... }. Плюс таймер для ежедневных push-уведомлений.
const crypto = require("crypto");
const webpush = require("web-push");
const D = require("./data.js");
const store = require("./store.js");
const { santaReply } = require("./santa.js");
const sealer = require("./seal.js");
const quiz = require("./quiz.js");
const kino = require("./kino.js");

const MSK = 3 * 3600 * 1000;
const SITE = process.env.SITE_URL || "https://aiict-new-year.website.yandexcloud.net/";
const now = () => (process.env.NOW_OVERRIDE ? new Date(process.env.NOW_OVERRIDE) : new Date());
// Итоги открываются в 00:00 по Москве в день оглашения; до этого голос можно менять
const RESULTS_AT = Date.UTC(D.YEAR, 11, D.VOTE_RESULTS_DAY) - MSK;
const voteOpen = () => now().getTime() < RESULTS_AT;
const LETTERS_AT = Date.UTC(D.YEAR, 11, D.LETTERS_OPEN_DAY) - MSK;
const lettersOpen = () => now().getTime() >= LETTERS_AT;
// «ЧЧ:ММ» → миллисекунды от начала суток
const hmMs = (hm) => { const [h, m] = hm.split(":").map(Number); return (h * 60 + m) * 60e3; };

// «Оскар отдела»: голосуем с 00:00 OSCAR_DAY до 00:00 OSCAR_RESULTS_DAY по Москве, затем итоги видят все
const OSCAR_FROM = Date.UTC(D.YEAR, 11, D.OSCAR_DAY) - MSK;
const OSCAR_TO = Date.UTC(D.YEAR, 11, D.OSCAR_RESULTS_DAY) - MSK;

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
function checkPin(pin, { strict } = {}) {
  const p = String(pin || "");
  // Новые PIN-коды — ровно 6 цифр: по PIN-коду без имени входят, поэтому короткие легко подобрать.
  // Старые PIN-коды из 4–5 цифр продолжают работать.
  if (strict ? !/^\d{6}$/.test(p) : !/^\d{4,6}$/.test(p)) fail(400, strict ? "PIN-код — ровно 6 цифр" : "PIN-код — от 4 до 6 цифр");
  return p;
}
const hashPin = (pin, salt) => crypto.scryptSync(pin, salt, 32).toString("hex");
const pinMatches = (u, pin) => crypto.timingSafeEqual(Buffer.from(hashPin(pin, u.salt), "hex"), Buffer.from(u.hash, "hex"));

// Секрет сервера для индекса PIN-кодов: по PIN-коду быстро находим пользователя, сам PIN не хранится
let pepper;
async function getPepper() {
  if (pepper) return pepper;
  try { await store.put({ pk: "config", sk: "pepper", value: crypto.randomBytes(32).toString("hex") }, { ifNotExists: true }); }
  catch (e) { if (e.code !== "EXISTS") throw e; }
  pepper = (await store.get("config", "pepper")).value;
  return pepper;
}
const pinKey = async (pin) => crypto.createHmac("sha256", await getPepper()).update("pin:" + pin).digest("hex");

// Ограничение попыток по IP: перебор PIN-кодов и проверка «занят ли PIN» при регистрации
const RL_MAX = 10, RL_WINDOW = 15 * 60 * 1000;
async function rateCheck(ip) {
  const r = await store.get("rl", ip);
  if (r && r.until > Date.now() && r.n >= RL_MAX) fail(429, "Слишком много попыток. Попробуйте через 15 минут");
}
async function rateFail(ip) {
  let r = await store.get("rl", ip);
  if (!r || r.until <= Date.now()) r = { pk: "rl", sk: ip, n: 0, until: Date.now() + RL_WINDOW };
  r.n += 1;
  await store.put(r);
}

// Администраторы — список id «фамилия|имя» через запятую (переменная ADMINS)
const ADMINS = new Set((process.env.ADMINS || "галицын|максим").split(",").map((x) => x.trim().toLowerCase().replace(/ё/g, "е")).filter(Boolean));
const isAdmin = (u) => ADMINS.has(u.sk);

// sv — версия сессий пользователя: при сбросе PIN увеличивается, и все старые входы перестают действовать
async function newSession(u) {
  const token = crypto.randomBytes(24).toString("base64url");
  await store.put({ pk: "session", sk: token, uid: u.sk, sv: u.sv || 0, at: Date.now() });
  return { token, user: publicUser(u) };
}
const joinedOf = (u) => ((u.jv || 1) === D.DAY_MOVES_V ? u.joined || [] : D.moveJoined(u.joined));
const publicUser = (u) => ({
  id: u.sk, last: u.last, first: u.first, name: displayName(u), joined: joinedOf(u),
  ...(isAdmin(u) ? { admin: true } : {}), ...(u.mustChange ? { mustChange: true } : {}),
});

async function auth(token) {
  if (!token) fail(401, "Нужно войти");
  const s = await store.get("session", String(token));
  if (!s) fail(401, "Сессия истекла, войдите снова");
  const u = await store.get("user", s.uid);
  if (!u || (s.sv || 0) !== (u.sv || 0)) { await store.del("session", s.sk); fail(401, "Сессия истекла, войдите снова"); }
  // События сдвигались по датам — переносим отметки «Буду участвовать» на новые дни (один раз)
  if ((u.jv || 1) !== D.DAY_MOVES_V) { u.joined = joinedOf(u); u.jv = D.DAY_MOVES_V; await store.put(u); }
  return u;
}

// Все, кому подходит PIN: по индексу и среди старых аккаунтов (зарегистрированы по ФИО, ещё без индекса)
async function findByPin(pin) {
  const key = await pinKey(pin);
  const found = [];
  const idx = await store.get("pin", key);
  if (idx) {
    const u = await store.get("user", idx.uid);
    if (u && pinMatches(u, pin)) found.push(u);
  }
  for (const u of await store.query("user")) {
    if (!u.pinKey && pinMatches(u, pin)) found.push(u);
  }
  return { key, found };
}

// Назначить пользователю PIN: он должен быть уникальным, индекс PIN-кодов обновляется.
// false — PIN-код занят другим участником.
async function setPin(u, pin) {
  const { key, found } = await findByPin(pin);
  if (found.some((x) => x.sk !== u.sk)) return false;
  try { await store.put({ pk: "pin", sk: key, uid: u.sk }, { ifNotExists: true }); }
  catch (e) {
    if (e.code !== "EXISTS") throw e;
    // Запись индекса осталась от удалённого пользователя или старого PIN — владельца у этого PIN нет.
    // Но PIN из заявки на регистрацию, которая ждёт решения, занят
    const idx = await store.get("pin", key);
    if (idx?.uid !== u.sk) {
      if ((await store.get("pending", idx.uid))?.status === "pending") return false;
      await store.put({ pk: "pin", sk: key, uid: u.sk });
    }
  }
  if (u.pinKey && u.pinKey !== key) await store.del("pin", u.pinKey);
  u.salt = crypto.randomBytes(16).toString("hex");
  u.hash = hashPin(pin, u.salt);
  u.pinKey = key;
  return true;
}

async function changePin(u, { old, pin }, ip) {
  pin = checkPin(pin, { strict: true });
  await rateCheck(ip);
  if (!u.mustChange && !pinMatches(u, checkPin(old))) { await rateFail(ip); fail(403, "Текущий PIN-код указан неверно"); }
  if (!(await setPin(u, pin))) { await rateFail(ip); fail(422, "Этот PIN-код уже занят. Придумайте другой"); }
  delete u.mustChange;
  await store.put(u);
  return { user: publicUser(u) };
}

// Регистрация — только заявка: аккаунт появляется, когда её одобрит администратор (запись pending, sk = id).
// PIN-код из заявки сразу занимает место в индексе: по нему человек узнаёт решение при попытке входа.
// Администраторы (переменная ADMINS) регистрируются сразу — иначе одобрять было бы некому.
const regTaken = (last, first) => `${last} ${first} уже зарегистрирован(а). Перейдите на вкладку «Вход» и введите свой PIN-код`;
async function register({ last, first, pin }, ip) {
  last = cleanName(last, "фамилию"); first = cleanName(first, "имя"); pin = checkPin(pin, { strict: true });
  await rateCheck(ip);
  const sk = userId(last, first);
  if (await store.get("user", sk)) fail(409, regTaken(last, first));
  const prev = await store.get("pending", sk);
  if (prev?.status === "pending") fail(409, `Заявка на имя ${last} ${first} уже подана и ждёт одобрения администратора`);
  const { key, found } = await findByPin(pin);
  const idx = await store.get("pin", key);
  // PIN-код из отклонённой заявки свободен: прежнюю заявку заменяет новая
  const idxPending = idx && !found.length && idx.uid !== sk ? await store.get("pending", idx.uid) : null;
  if (idxPending?.status === "rejected") { await store.del("pending", idxPending.sk); await store.del("pin", key); }
  try {
    if (found.length) { const e = new Error("exists"); e.code = "EXISTS"; throw e; }
    // Повторная заявка после отказа с тем же PIN-кодом: запись индекса уже наша
    if (idx?.uid === sk) await store.put({ pk: "pin", sk: key, uid: sk });
    else await store.put({ pk: "pin", sk: key, uid: sk }, { ifNotExists: true });
  } catch (e) {
    if (e.code !== "EXISTS") throw e;
    await rateFail(ip);
    fail(422, "Этот PIN-код уже занят. Придумайте другой");
  }
  if (prev?.pinKey && prev.pinKey !== key) await store.del("pin", prev.pinKey);
  const salt = crypto.randomBytes(16).toString("hex");
  const base = { sk, last, first, salt, hash: hashPin(pin, salt), pinKey: key, at: Date.now() };
  if (!ADMINS.has(sk)) {
    await store.put({ pk: "pending", ...base, status: "pending" });
    console.log(`registration request: ${sk}`);
    // Администраторам — push о новой заявке (не ждём доставки дольше обычного)
    await withDeadline(sendPush((x) => ADMINS.has(x.uid), { title: "Новая заявка на регистрацию",
      body: `${last} ${first} ждёт одобрения`, url: SITE + "#admin", tag: "aiict-pending" }).catch(() => {}), PUSH_DEADLINE);
    return { pending: true, name: `${last} ${first}` };
  }
  const u = { pk: "user", ...base, joined: [], jv: D.DAY_MOVES_V, sv: 0 };
  try { await store.put(u, { ifNotExists: true }); }
  catch (e) {
    await store.del("pin", key);
    if (e.code === "EXISTS") fail(409, regTaken(last, first));
    throw e;
  }
  return newSession(u);
}

// По PIN-коду не нашёлся участник — может быть, это заявка: сообщаем, что с ней
async function pendingByPin(key, pin) {
  const idx = await store.get("pin", key);
  const p = idx && (await store.get("pending", idx.uid));
  if (!p || !pinMatches(p, pin)) return;
  if (p.status === "rejected") fail(403, `Администратор отклонил заявку на регистрацию${p.reason ? `. Причина: ${p.reason}` : ""}`);
  fail(403, "Заявка на регистрацию ещё не одобрена администратором. Попробуйте войти позже");
}

async function login({ pin }, ip) {
  pin = checkPin(pin);
  await rateCheck(ip);
  const { key, found } = await findByPin(pin);
  if (!found.length) { await pendingByPin(key, pin); await rateFail(ip); fail(403, "Неверный PIN-код"); }
  if (found.length > 1) fail(409, "Такой PIN-код у нескольких участников. Напишите организаторам, чтобы его сменить");
  const u = found[0];
  if (!u.pinKey) {
    // Старый аккаунт: добавляем PIN-код в индекс, дальше вход будет мгновенным
    try { await store.put({ pk: "pin", sk: key, uid: u.sk }, { ifNotExists: true }); u.pinKey = key; await store.put(u); }
    catch (e) { if (e.code !== "EXISTS") throw e; }
  }
  return newSession(u);
}

/* ===== Вход по биометрии (WebAuthn, passkeys) ===== */
// Ключ создаёт устройство (Face ID, Touch ID, отпечаток, Windows Hello); сервер хранит только открытый ключ.
const b64u = (b) => Buffer.from(b).toString("base64url");
const fromB64u = (s) => Buffer.from(String(s || ""), "base64url");
const sha256 = (b) => crypto.createHash("sha256").update(b).digest();
const CHALLENGE_TTL = 5 * 60 * 1000;
const SITE_ORIGIN = new URL(SITE).origin;
const allowedOrigin = (o) => o === SITE_ORIGIN || /^http:\/\/localhost(:\d+)?$/.test(o);

async function newChallenge(kind, uid) {
  const challenge = b64u(crypto.randomBytes(32));
  await store.put({ pk: "chal", sk: challenge, kind, uid: uid || null, at: Date.now() });
  return challenge;
}
// Проверка clientDataJSON и authenticatorData; одноразовый challenge удаляется
async function checkCeremony(kind, { clientDataJSON, authenticatorData }) {
  let cd;
  try { cd = JSON.parse(fromB64u(clientDataJSON).toString("utf8")); } catch { fail(400, "Некорректный ответ устройства"); }
  if (cd.type !== (kind === "reg" ? "webauthn.create" : "webauthn.get")) fail(400, "Некорректный ответ устройства");
  const ch = await store.get("chal", String(cd.challenge));
  if (!ch || ch.kind !== kind) fail(400, "Запрос устарел, попробуйте ещё раз");
  await store.del("chal", ch.sk);
  if (Date.now() - ch.at > CHALLENGE_TTL) fail(400, "Запрос устарел, попробуйте ещё раз");
  if (!allowedOrigin(cd.origin)) fail(400, "Неизвестный адрес сайта");
  const ad = fromB64u(authenticatorData);
  if (ad.length < 37) fail(400, "Некорректный ответ устройства");
  const rpId = new URL(cd.origin).hostname;
  if (!ad.subarray(0, 32).equals(sha256(rpId))) fail(400, "Ключ создан для другого сайта");
  const flags = ad[32];
  if (!(flags & 0x01) || !(flags & 0x04)) fail(400, "Устройство не подтвердило личность (биометрия или код)");
  return { ch, ad, rpId, signCount: ad.readUInt32BE(33) };
}

async function passkeyOptions(u) {
  const creds = (await store.query("cred")).filter((c) => c.uid === u.sk);
  return {
    challenge: await newChallenge("reg", u.sk),
    user: { id: b64u(sha256("user:" + u.sk).subarray(0, 16)), name: displayName(u), displayName: displayName(u) },
    exclude: creds.map((c) => c.sk),
  };
}
async function passkeyAdd(u, { id, publicKey, alg, clientDataJSON, authenticatorData }) {
  const { ch, signCount } = await checkCeremony("reg", { clientDataJSON, authenticatorData });
  if (ch.uid !== u.sk) fail(400, "Запрос устарел, попробуйте ещё раз");
  if (!id || String(id).length > 1400) fail(400, "Некорректный ключ");
  try { crypto.createPublicKey({ key: fromB64u(publicKey), format: "der", type: "spki" }); }
  catch { fail(400, "Устройство не поддерживается: обновите браузер"); }
  await store.put({ pk: "cred", sk: String(id), uid: u.sk, publicKey: String(publicKey), alg: Number(alg) || -7, signCount, at: Date.now() });
  return { ok: true, id };
}
async function passkeyLoginOptions() {
  return { challenge: await newChallenge("auth") };
}
async function passkeyLogin({ id, clientDataJSON, authenticatorData, signature }, ip) {
  await rateCheck(ip);
  const cred = await store.get("cred", String(id || ""));
  if (!cred) { await rateFail(ip); fail(404, "Биометрия для этого устройства не настроена. Войдите по PIN-коду"); }
  const { signCount } = await checkCeremony("auth", { clientDataJSON, authenticatorData });
  const key = crypto.createPublicKey({ key: fromB64u(cred.publicKey), format: "der", type: "spki" });
  const data = Buffer.concat([fromB64u(authenticatorData), sha256(fromB64u(clientDataJSON))]);
  const algo = cred.alg === -8 ? null : "sha256"; // Ed25519 без хеша; ES256 и RS256 — SHA-256
  let ok = false;
  try { ok = crypto.verify(algo, data, key, fromB64u(signature)); } catch { ok = false; }
  if (!ok) { await rateFail(ip); fail(403, "Не удалось подтвердить вход. Войдите по PIN-коду"); }
  if (signCount && cred.signCount && signCount <= cred.signCount) fail(403, "Ключ устройства мог быть скопирован. Войдите по PIN-коду");
  const u = await store.get("user", cred.uid);
  if (!u) fail(404, "Пользователь не найден");
  if (signCount) { cred.signCount = signCount; await store.put(cred); }
  return newSession(u);
}
async function passkeyRemove(u, { id }) {
  const c = await store.get("cred", String(id || ""));
  if (c && c.uid === u.sk) await store.del("cred", c.sk);
  return { ok: true };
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

/* ===== «Оскар отдела»: шуточные номинации ===== */
// Запись oscar, sk = голосующий, picks = { id номинации: id коллеги }. Наружу — только мои голоса,
// число проголосовавших и (после закрытия) число голосов у каждого номинанта. Кто за кого — не видит никто.
const OSCAR_IDS = new Set(D.OSCAR_NOMS.map((n) => n.id));
const oscarState = () => { const t = now().getTime(); return t < OSCAR_FROM ? "soon" : t < OSCAR_TO ? "open" : "closed"; };
function oscarTally(votes, users) {
  const names = Object.fromEntries(users.map((x) => [x.id, x.name]));
  const res = {};
  for (const n of D.OSCAR_NOMS) {
    const c = {};
    for (const v of votes) { const id = v.picks?.[n.id]; if (id && names[id] && id !== v.sk) c[id] = (c[id] || 0) + 1; }
    res[n.id] = Object.entries(c).map(([id, k]) => ({ id, name: names[id], votes: k }))
      .sort((a, b) => b.votes - a.votes || a.name.localeCompare(b.name, "ru"));
  }
  return res;
}
async function oscarGet(u) {
  const [votes, users] = await Promise.all([store.query("oscar"), listUsers()]);
  const ids = new Set(users.map((x) => x.id));
  const mine = votes.find((v) => v.sk === u.sk);
  const my = Object.fromEntries(Object.entries(mine?.picks || {}).filter(([n, id]) => OSCAR_IDS.has(n) && ids.has(id)));
  const state = oscarState();
  const res = { state, opensAt: OSCAR_FROM, closesAt: OSCAR_TO, candidates: users.filter((x) => x.id !== u.sk), my,
    voters: votes.filter((v) => ids.has(v.sk) && Object.keys(v.picks || {}).length).length };
  // Итоги — всем после закрытия; администратору — заранее, чтобы успеть подготовить награды
  if (state === "closed" || (isAdmin(u) && state === "open")) res.results = oscarTally(votes, users);
  return res;
}
async function oscarSet(u, { picks }) {
  const st = oscarState();
  if (st === "soon") fail(403, `Голосование откроется ${D.OSCAR_DAY} декабря`);
  if (st === "closed") fail(403, "Голосование завершено");
  if (!picks || typeof picks !== "object" || Array.isArray(picks)) fail(400, "Нет голосов");
  const ids = new Set((await listUsers()).map((x) => x.id));
  const clean = {};
  for (const [n, id] of Object.entries(picks)) {
    if (!OSCAR_IDS.has(n)) fail(400, "Такой номинации нет");
    if (id == null || id === "") continue;
    if (!ids.has(id)) fail(400, "Номинант не найден");
    if (id === u.sk) fail(400, "За себя голосовать нельзя — даже если очень хочется");
    clean[n] = id;
  }
  if (Object.keys(clean).length) await store.put({ pk: "oscar", sk: u.sk, picks: clean, at: Date.now() });
  else await store.del("oscar", u.sk);
  return oscarGet(u);
}

/* ===== Турнир по дартсу ===== */
// Запись darts, sk = участник, score = сумма очков за DARTS_THROWS бросков. В таблице — все зарегистрированные:
// новый пользователь появляется в ней сам. Результаты видят все, заносит и исправляет только администратор.
async function dartsGet(u) {
  const [scores, users] = await Promise.all([store.query("darts"), store.query("user")]);
  const by = new Map(scores.map((s) => [s.sk, s.score]));
  const rows = users.map((x) => ({ id: x.sk, name: displayName(x), score: by.has(x.sk) ? by.get(x.sk) : null,
    joined: joinedOf(x).includes(D.DARTS_DAY), ...(x.sk === u.sk ? { me: true } : {}) }))
    .sort((a, b) => (b.score ?? -1) - (a.score ?? -1) || a.name.localeCompare(b.name, "ru"));
  // Места: при равенстве очков — одно место на всех (1, 1, 3…)
  rows.forEach((r, i) => { if (r.score != null) r.place = i && rows[i - 1].score === r.score ? rows[i - 1].place : i + 1; });
  return { throws: D.DARTS_THROWS, max: D.DARTS_MAX, rows, played: rows.filter((r) => r.score != null).length,
    ...(isAdmin(u) ? { canEdit: true } : {}) };
}
async function dartsSet(admin, { id, score }) {
  const u = await targetUser(id);
  if (score == null || score === "") await store.del("darts", u.sk);
  else {
    const n = Number(score);
    if (!Number.isInteger(n) || n < 0 || n > D.DARTS_MAX) fail(400, `Очки — целое число от 0 до ${D.DARTS_MAX}`);
    await store.put({ pk: "darts", sk: u.sk, score: n, at: Date.now(), by: admin.sk });
  }
  console.log(`admin ${admin.sk}: darts ${u.sk} = ${score ?? "—"}`);
  return dartsGet(admin);
}

/* ===== Викторины: «Новый год по всему миру» и «Новогоднее кино и сказки» ===== */
// Каждому — свои 10 вопросов из банка (backend/quiz.js, backend/kino.js). Вопросы приходят по одному, правильный ответ
// клиент узнаёт только после своего ответа. Время на вопрос считает сервер: опоздавший ответ не засчитывается.
// Открыта в свой день с 00:00 до времени окончания по Москве (начатую можно доиграть).
function makeQuiz({ pk, bank, day, end, dq = {} }) {
  const FROM = Date.UTC(D.YEAR, 11, day) - MSK;
  const TO = FROM + hmMs(end);
  const state = () => { const t = now().getTime(); return t < FROM ? "soon" : t >= TO ? "closed" : "open"; };
  async function board(u) {
    const [all, users] = await Promise.all([store.query(pk), store.query("user")]);
    const names = Object.fromEntries(users.map((x) => [x.sk, displayName(x)]));
    // Дисквалификация — по фамилии без учёта регистра.
    const dqBy = Object.fromEntries(Object.entries(dq).map(([k, v]) => [k.toLowerCase(), v]));
    const dqOf = Object.fromEntries(users.map((x) => [x.sk, dqBy[String(x.last || "").toLowerCase()]]));
    const done = all.filter((r) => r.done && names[r.sk])
      .map((r) => ({ name: names[r.sk], score: r.score, ms: r.ms, me: r.sk === u.sk || undefined, dq: dqOf[r.sk] || undefined }))
      .sort((a, b) => !!a.dq - !!b.dq || b.score - a.score || a.ms - b.ms || a.name.localeCompare(b.name, "ru"));
    const ok = done.filter((r) => !r.dq);
    let place = 0;
    ok.forEach((r, i) => { if (i === 0 || r.score !== ok[i - 1].score || r.ms !== ok[i - 1].ms) place = i + 1; r.place = place; });
    return { board: done, playing: all.filter((r) => !r.done && names[r.sk]).length };
  }
  const review = (r) => r.qs.map((item, i) => {
    const a = r.answers[i] || {};
    return { ...bank.publicQuestion(item), correct: bank.correctIndex(item), chosen: a.c ?? -1, ok: !!a.ok, fact: bank.factOf(item) };
  });
  async function get(u) {
    const r = await store.get(pk, u.sk);
    const res = { state: state(), from: FROM, to: TO, total: bank.PER_USER, limit: bank.LIMIT_MS,
      status: !r ? "new" : r.done ? "done" : "running", ...(await board(u)) };
    if (r && !r.done) {
      const i = r.answers.length;
      res.i = i;
      res.score = r.answers.filter((a) => a.ok).length;
      res.q = bank.publicQuestion(r.qs[i]);
      res.left = Math.max(0, bank.LIMIT_MS - (now().getTime() - r.shownAt));
    }
    if (r && r.done) { res.score = r.score; res.ms = r.ms; res.review = review(r); }
    return res;
  }
  async function start(u, { promise }) {
    if (state() !== "open") fail(403, state() === "soon" ? "Викторина ещё не началась" : "Викторина завершена");
    if (!promise) fail(400, "Пообещайте отвечать без интернета и подсказок");
    const item = { pk, sk: u.sk, qs: bank.pickSet(), answers: [], shownAt: now().getTime(), startedAt: now().getTime(), done: false };
    try { await store.put(item, { ifNotExists: true }); } catch (e) { if (e.code !== "EXISTS") throw e; }
    return get(u);
  }
  async function answer(u, { i, choice }) {
    const r = await store.get(pk, u.sk);
    if (!r) fail(400, "Сначала начните викторину");
    if (r.done) fail(400, "Вы уже ответили на все вопросы");
    // Повторная отправка того же ответа (сеть) — просто показываем текущее состояние
    if (Number(i) !== r.answers.length) return { ...(await get(u)), stale: true };
    const t = now().getTime();
    const ms = Math.max(0, t - r.shownAt);
    const item = r.qs[r.answers.length];
    const c = Number.isInteger(choice) && choice >= 0 && choice < 4 ? choice : -1;
    const late = ms > bank.LIMIT_MS + bank.GRACE_MS;
    const ok = !late && c === bank.correctIndex(item);
    r.answers.push({ c: late ? -1 : c, ok, ms: Math.min(ms, bank.LIMIT_MS) });
    r.shownAt = t;
    if (r.answers.length >= r.qs.length) {
      r.done = true;
      r.score = r.answers.filter((a) => a.ok).length;
      r.ms = r.answers.reduce((s, a) => s + a.ms, 0);
      r.at = t;
    }
    await store.put(r);
    return { ...(await get(u)), last: { ok, late, correct: bank.correctIndex(item), chosen: late ? -1 : c, fact: bank.factOf(item) } };
  }
  return { get, start, answer };
}
const QUIZZES = {
  quiz: makeQuiz({ pk: "quiz", bank: quiz, day: D.QUIZ_DAY, end: D.QUIZ_END_TIME, dq: D.QUIZ_DQ || {} }),
  kino: makeQuiz({ pk: "kino", bank: kino, day: D.KINO_DAY, end: D.KINO_END_TIME }),
};

/* ===== Ящик Деда Мороза ===== */
// Писем у человека может быть несколько (до LETTERS_MAX). До дня финала письма видит только автор,
// потом — все (подпись только по желанию автора). Первое письмо человека исторически лежит под sk = u.sk,
// новые — под sk = "<u.sk>~<случайное>" с полем uid; владельца находит letterOwner.
const LETTERS_MAX = 10;
const letterOwner = (l) => l.uid || l.sk;
const myLetters = (all, u) => all.filter((l) => letterOwner(l) === u.sk).sort((a, b) => (a.first0 || a.at || 0) - (b.first0 || b.at || 0));
async function letterGet(u) {
  const [all, alive] = await Promise.all([store.query("letter"), aiAlive()]);
  const mine = myLetters(all, u).map((l) => ({ id: l.sk, text: l.text, signed: !!l.signed, at: l.at, ...replyTo(l, alive) }));
  const res = {
    open: lettersOpen(), opensAt: LETTERS_AT, count: all.length, max: LETTERS_MAX,
    mine, my: mine[mine.length - 1] || null, // my — последнее письмо, для старых версий приложения
  };
  if (res.open) {
    // Случайный, но стабильный порядок — авторов нельзя угадать по времени отправки
    const key = (l) => crypto.createHash("sha256").update("order:" + l.sk).digest("hex");
    res.letters = all.sort((a, b) => (key(a) < key(b) ? -1 : 1))
      .map((l, i) => ({ n: i + 1, text: l.text, from: l.signed ? l.name : null, mine: letterOwner(l) === u.sk, reply: replyTo(l).reply }));
  }
  return res;
}
// Шуточный ответ Деда Мороза: автор видит его сразу, остальные — когда ящик откроется.
// По имени обращаемся только в подписанных письмах, чтобы ответ не раскрыл анонимного автора.
// Если подключена нейросеть (Claude по подписке через GitHub Actions, см. .github/workflows/santa-replies.yml),
// ответ пишет она; пока ответа нет — «Дед Мороз пишет ответ», а если он так и не пришёл — ответ из шаблонов.
const SANTA_SECRET = process.env.SANTA_SECRET || "";
const AI_WAIT = 4 * 3600 * 1000; // сколько ждём ответа Claude, прежде чем показать шаблонный (Claude заходит раз в 2 часа)
const letterName = (l) => (l.signed ? l.first || String(l.name || "").split(" ").pop() : null);
// Отпечаток письма: ответ нейросети действителен, пока не изменились текст, подпись или имя
const letterHash = (l) => crypto.createHash("sha256").update(JSON.stringify([l.text, letterName(l)])).digest("hex").slice(0, 32);
// «Пишет ответ» показываем, только если за письмами заходили в последние 3 часа (Claude ходит раз в 2 часа
// днём) — иначе, например ночью, сразу шаблон; ответ Claude потом его заменит
const aiAlive = async () => !!SANTA_SECRET && Date.now() - ((await store.get("config", "santa"))?.at || 0) < 3 * 3600 * 1000;
function replyTo(l, alive = false) {
  if (l.ai && l.aiFor === letterHash(l)) return { reply: l.ai, by: "ai" };
  if (alive && !lettersOpen() && Date.now() - (l.at || 0) < AI_WAIT) return { reply: null, pending: true };
  return { reply: santaReply(l.text, { name: letterName(l), year: D.YEAR }), by: "template" };
}
async function ownLetter(u, id) {
  const l = id ? await store.get("letter", String(id)) : null;
  if (!l || letterOwner(l) !== u.sk) fail(404, "Письмо не найдено");
  return l;
}
// Без id — новое письмо, с id — правка своего
async function letterSet(u, { id, text, signed }) {
  if (lettersOpen()) fail(403, "Ящик уже открыт: письма читаем на финале");
  const t = String(text || "").trim();
  if (t.length < 3) fail(400, "Напишите хотя бы пару слов");
  if (t.length > 2000) fail(400, "Письмо длиннее 2000 символов");
  let rec;
  if (id) {
    // Ответ нейросети переносим: если письмо по сути не изменилось, он остаётся в силе (см. letterHash)
    const prev = await ownLetter(u, id);
    const keep = prev.ai ? { ai: prev.ai, aiFor: prev.aiFor, aiAt: prev.aiAt } : {};
    rec = { pk: "letter", sk: prev.sk, ...(prev.uid ? { uid: prev.uid } : {}), first0: prev.first0 || prev.at, ...keep };
  } else {
    const all = await store.query("letter");
    if (myLetters(all, u).length >= LETTERS_MAX) fail(400, `Не больше ${LETTERS_MAX} писем от одного человека`);
    const free = !all.some((l) => l.sk === u.sk);
    rec = free ? { pk: "letter", sk: u.sk } : { pk: "letter", sk: `${u.sk}~${crypto.randomBytes(6).toString("hex")}`, uid: u.sk };
    rec.first0 = Date.now();
  }
  await store.put({ ...rec, text: t, signed: !!signed, name: displayName(u), first: u.first, at: Date.now() });
  return letterGet(u);
}
// Без id — последнее письмо (старые версии приложения)
async function letterDelete(u, { id } = {}) {
  if (lettersOpen()) fail(403, "Ящик уже открыт: письма читаем на финале");
  if (!id) id = myLetters(await store.query("letter"), u).pop()?.sk;
  if (id) await store.del("letter", (await ownLetter(u, id)).sk);
  return letterGet(u);
}

/* ===== Доска итогов: стикеры «Чем я горжусь в 2026 году» ===== */
// Запись sticker, sk = время + случайный хвост. Стикеры видят все сразу, но все они анонимные: наружу не уходит
// ничего, что указывает на автора (ни id, ни имя, ни время) — даже администратору.
// Хлопки 👏 — множество id пользователей, наружу — только число и «хлопнул ли я». Каждый может похлопать
// не больше чем BOARD_CLAPS чужим стикерам. На стикере с наибольшим числом хлопков — кубок 🏆; в 00:00 по Москве
// BOARD_RESULTS_DAY открывается имя его автора (при ничьей — всех лидеров), а доска замирает.
const STICKER_MAX = 5, STICKER_LEN = 300, BOARD_CLAPS = 3;
const STICKER_COLORS = ["yellow", "pink", "green", "blue", "orange", "violet"];
const BOARD_FROM = Date.UTC(D.YEAR, 11, D.BOARD_DAY) - MSK;
const boardOpen = () => now().getTime() >= BOARD_FROM;
const BOARD_RESULTS_AT = Date.UTC(D.YEAR, 11, D.BOARD_RESULTS_DAY) - MSK;
const boardRevealed = () => now().getTime() >= BOARD_RESULTS_AT;
const clapCount = (s) => (s.claps || []).length;
async function boardList(u) {
  const all = await store.query("sticker", { desc: true });
  const top = Math.max(0, ...all.map(clapCount));
  const revealed = boardRevealed();
  const stickers = all.map((s) => {
    const claps = s.claps || [], winner = top > 0 && claps.length === top;
    return { id: s.sk, text: s.text, color: s.color, mine: s.uid === u.sk, claps: claps.length, clapped: claps.includes(u.sk),
      ...(winner ? { winner: true } : {}), ...(winner && revealed ? { from: s.name } : {}),
      ...((s.uid === u.sk && !revealed) || isAdmin(u) ? { canDelete: true } : {}) };
  });
  return { stickers, max: STICKER_MAX, mine: all.filter((s) => s.uid === u.sk).length, authors: new Set(all.map((s) => s.uid)).size,
    clapMax: BOARD_CLAPS, clapsUsed: all.filter((s) => (s.claps || []).includes(u.sk)).length,
    open: boardOpen(), opensAt: BOARD_FROM, revealed, resultsAt: BOARD_RESULTS_AT };
}
function cleanSticker({ text, color }) {
  const t = String(text || "").trim().replace(/\n{3,}/g, "\n\n");
  if (t.length < 2) fail(400, "Напишите, чем вы гордитесь");
  if (t.length > STICKER_LEN) fail(400, `Стикер длиннее ${STICKER_LEN} символов`);
  return { text: t, color: STICKER_COLORS.includes(color) ? color : STICKER_COLORS[0] };
}
const boardLocked = () => {
  if (!boardOpen()) fail(403, `Доска откроется ${D.BOARD_DAY} декабря`);
  if (boardRevealed()) fail(403, "Итоги доски уже подведены: стикеры и хлопки больше не меняются");
};
async function boardAdd(u, req) {
  boardLocked();
  const { text, color } = cleanSticker(req);
  const mine = (await store.query("sticker")).filter((s) => s.uid === u.sk).length;
  if (mine >= STICKER_MAX) fail(400, `Можно повесить не больше ${STICKER_MAX} стикеров`);
  const ts = Date.now();
  await store.put({ pk: "sticker", sk: `${String(ts).padStart(13, "0")}-${crypto.randomBytes(3).toString("hex")}`,
    uid: u.sk, name: displayName(u), text, color, at: ts, claps: [] });
  return boardList(u);
}
async function ownSticker(u, id) {
  const s = await store.get("sticker", String(id || ""));
  if (!s) fail(404, "Стикер не найден");
  return s;
}
async function boardEdit(u, req) {
  boardLocked();
  const s = await ownSticker(u, req.id);
  if (s.uid !== u.sk) fail(403, "Изменить стикер может только автор");
  const { text, color } = cleanSticker(req);
  await store.put({ ...s, text, color, name: displayName(u) });
  return boardList(u);
}
async function boardDelete(u, { id }) {
  const s = await ownSticker(u, id);
  if (s.uid !== u.sk && !isAdmin(u)) fail(403, "Снять стикер может только автор или администратор");
  if (!isAdmin(u)) boardLocked();
  await store.del("sticker", s.sk);
  if (s.uid !== u.sk) console.log(`admin ${u.sk}: deleted sticker ${s.sk}`);
  return boardList(u);
}
async function boardClap(u, { id }) {
  boardLocked();
  const s = await ownSticker(u, id);
  if (s.uid === u.sk) fail(400, "Своему стикеру хлопать нельзя");
  const claps = new Set(s.claps || []);
  if (claps.has(u.sk)) claps.delete(u.sk);
  else {
    const used = (await store.query("sticker")).filter((x) => (x.claps || []).includes(u.sk)).length;
    if (used >= BOARD_CLAPS) fail(400, `Похлопать можно только ${BOARD_CLAPS} стикерам. Снимите хлопок с другого, чтобы отдать его этому`);
    claps.add(u.sk);
  }
  await store.put({ ...s, claps: [...claps] });
  return boardList(u);
}

/* ===== «Новогодний стол» к финалу ===== */
// Запись feast, sk = время + хвост: { kind: "cook" | "buy", title, cat (блюдо), qty, note, uid/name (кто добавил,
// у стартовых позиций — null), taker/takerName (кто готовит или покупает), done (покупка куплена) }.
// «Сделаю сам» — кто какое блюдо приносит; блюдо без хозяина — свободный слот «Кто возьмёт?».
// «Нужно купить» — нужно → беру (имя) → куплено. Править и удалять позицию может тот, кто её добавил, или администратор;
// отказаться от взятой — тот, кто взял. В FEAST_LOCK дня финала список замирает (администратор может править и позже).
const FEAST_CAT_IDS = new Set(D.FEAST_CATS.map((c) => c.id));
const FEAST_BUY_CAT_IDS = new Set(D.FEAST_BUY_CATS.map((c) => c.id));
// Категория позиции; у покупок, добавленных до появления категорий, — из стартового списка или «Другое»
function feastCat(x) {
  if (x.cat) return x.cat;
  if (x.kind !== "buy") return D.FEAST_CATS[0].id;
  const m = /^0{13}-s(\d+)$/.exec(x.sk || "");
  return (m && D.FEAST_SEED[+m[1]]?.cat) || "other";
}
const FEAST_LOCK_AT = Date.UTC(D.YEAR, 11, D.FEAST_DAY) - MSK + hmMs(D.FEAST_LOCK);
const feastLocked = () => now().getTime() >= FEAST_LOCK_AT;
const FEAST_MAX = 300, FEAST_PER_USER = 20;
// Стартовый список кладём один раз: удалённую администратором позицию не возвращаем
async function feastSeed() {
  if (await store.get("config", "feastseed")) return;
  await Promise.all(D.FEAST_SEED.map((x, i) => store.put({ pk: "feast", sk: `0000000000000-s${String(i).padStart(2, "0")}`,
    kind: x.kind, title: x.title, cat: feastCat(x), qty: x.qty || "", note: "", uid: null, name: null, at: 0 }, { ifNotExists: true })
    .catch((e) => { if (e.code !== "EXISTS") throw e; })));
  await store.put({ pk: "config", sk: "feastseed", at: Date.now() });
}
const feastCanEdit = (u, x) => isAdmin(u) || (!feastLocked() && !!x.uid && x.uid === u.sk);
async function feastGet(u) {
  await feastSeed();
  const all = await store.query("feast");
  const items = all.map((x) => ({ id: x.sk, kind: x.kind, title: x.title, cat: x.cat || null, qty: x.qty || "", note: x.note || "",
    by: x.name || null, mine: !!x.uid && x.uid === u.sk, taker: x.takerName || null, takenByMe: x.taker === u.sk, done: !!x.done,
    ...(feastCanEdit(u, x) ? { canEdit: true } : {}) }));
  const buy = all.filter((x) => x.kind === "buy"), cook = all.filter((x) => x.kind === "cook");
  return { items, locked: feastLocked(), lockAt: FEAST_LOCK_AT, admin: isAdmin(u) || undefined,
    stats: { cook: cook.length, cookFree: cook.filter((x) => !x.taker).length, buy: buy.length, bought: buy.filter((x) => x.done).length,
      buyFree: buy.filter((x) => !x.taker).length },
    my: all.filter((x) => x.taker === u.sk).map((x) => ({ kind: x.kind, title: x.title, qty: x.qty || "", done: !!x.done })) };
}
function cleanFeast({ kind, title, cat, qty, note }, prev) {
  const k = prev ? prev.kind : kind;
  if (k !== "cook" && k !== "buy") fail(400, "Выберите раздел: «Сделаю сам» или «Нужно купить»");
  const t = String(title || "").trim().replace(/\s+/g, " ");
  if (t.length < 2) fail(400, k === "cook" ? "Напишите, какое блюдо" : "Напишите, что купить");
  if (t.length > 80) fail(400, "Слишком длинное название (до 80 символов)");
  const q = String(qty || "").trim().replace(/\s+/g, " ").slice(0, 40);
  const n = String(note || "").trim().replace(/\s+/g, " ").slice(0, 120);
  const ids = k === "cook" ? FEAST_CAT_IDS : FEAST_BUY_CAT_IDS;
  // При правке без категории оставляем прежнюю
  const c = ids.has(cat) ? cat : prev && cat === undefined ? feastCat(prev) : k === "cook" ? D.FEAST_CATS[0].id : "other";
  return { kind: k, title: t, qty: q, note: n, cat: c };
}
function feastOpenOrFail(u) {
  if (feastLocked() && !isAdmin(u)) fail(403, "Список стола уже закрыт: финал начался");
}
async function feastItem(id) {
  const x = await store.get("feast", String(id || ""));
  if (!x) fail(404, "Позиция не найдена — возможно, её уже удалили");
  return x;
}
async function feastAdd(u, req) {
  feastOpenOrFail(u);
  const data = cleanFeast(req);
  const all = await store.query("feast");
  if (all.length >= FEAST_MAX) fail(400, "Список и так огромный — хватит на всех!");
  if (!isAdmin(u) && all.filter((x) => x.uid === u.sk).length >= FEAST_PER_USER) fail(400, `Можно добавить не больше ${FEAST_PER_USER} позиций`);
  const ts = Date.now();
  // Своё блюдо по умолчанию готовит сам автор; take: false — просто слот «Кто возьмёт?». Покупку автор берёт, только если сам отметил
  const take = data.kind === "cook" ? req.take !== false : req.take === true;
  await store.put({ pk: "feast", sk: `${String(ts).padStart(13, "0")}-${crypto.randomBytes(3).toString("hex")}`, ...data,
    uid: u.sk, name: displayName(u), at: ts, ...(take ? { taker: u.sk, takerName: displayName(u) } : {}) });
  return feastGet(u);
}
async function feastEdit(u, req) {
  feastOpenOrFail(u);
  const x = await feastItem(req.id);
  if (!feastCanEdit(u, x)) fail(403, "Изменить позицию может только тот, кто её добавил");
  await store.put({ ...x, ...cleanFeast(req, x) });
  return feastGet(u);
}
async function feastDelete(u, { id }) {
  feastOpenOrFail(u);
  const x = await feastItem(id);
  if (!feastCanEdit(u, x)) fail(403, "Удалить позицию может только тот, кто её добавил");
  await store.del("feast", x.sk);
  if (x.uid !== u.sk) console.log(`admin ${u.sk}: deleted feast ${x.sk}`);
  return feastGet(u);
}
async function feastTake(u, { id }) {
  feastOpenOrFail(u);
  const x = await feastItem(id);
  if (x.taker && x.taker !== u.sk) fail(409, `Уже взял(а) ${x.takerName}`);
  await store.put({ ...x, taker: u.sk, takerName: displayName(u) });
  return feastGet(u);
}
async function feastDrop(u, { id }) {
  feastOpenOrFail(u);
  const x = await feastItem(id);
  if (!x.taker) return feastGet(u);
  if (x.taker !== u.sk && !isAdmin(u)) fail(403, "Отказаться может только тот, кто взял");
  const { taker, takerName, done, ...rest } = x;
  await store.put(rest);
  return feastGet(u);
}
async function feastDone(u, { id, done }) {
  feastOpenOrFail(u);
  const x = await feastItem(id);
  if (x.kind !== "buy") fail(400, "Отметка «куплено» — только для покупок");
  if (x.taker && x.taker !== u.sk && !isAdmin(u)) fail(403, `Эту покупку взял(а) ${x.takerName}`);
  // «Уже купил» на свободной позиции — сразу и взять, и отметить
  await store.put({ ...x, done: !!done, ...(x.taker ? {} : { taker: u.sk, takerName: displayName(u) }) });
  return feastGet(u);
}
// Накануне финала — личное напоминание каждому, кто что-то взял
async function feastReminders() {
  const all = await store.query("feast");
  const by = new Map();
  for (const x of all) if (x.taker && !(x.kind === "buy" && x.done)) by.set(x.taker, [...(by.get(x.taker) || []), x]);
  for (const [uid, list] of by) {
    const what = list.map((x) => x.title + (x.qty ? ` (${x.qty})` : "")).join(", ");
    await sendPush((s) => s.uid === uid, { title: "🥗 Завтра новогодний стол!", body: cut(`Вы обещали: ${what}`, 230),
      tag: "feast", url: SITE + "#feast" }).catch((e) => console.error("feast push", e));
  }
  return by.size;
}

/* ===== «Рифмоплёт»: общее стихотворение по строчке ===== */
// Запись rhyme, sk = время + случайный хвост, { uid, text, at }. Первую строку задаёт data.js (RHYME_FIRST).
// Пишем с RHYME_DAY до конца RHYME_OPEN_DAY - 1, видна только последняя строка — и только тому, кто сейчас может
// продолжить. Следующую строку человек добавляет, когда после его последней появилось RHYME_GAP строк коллег.
// Целиком стихотворение открывается всем в 00:00 RHYME_OPEN_DAY (без авторов) — администратору тоже не раньше;
// после этого администратор может убрать неуместную строку.
const RHYME_FROM = Date.UTC(D.YEAR, 11, D.RHYME_DAY) - MSK;
const RHYME_TO = Date.UTC(D.YEAR, 11, D.RHYME_OPEN_DAY) - MSK;
const RHYME_LEN = 100;
const rhymeState = () => { const t = now().getTime(); return t < RHYME_FROM ? "soon" : t < RHYME_TO ? "open" : "reveal"; };
// Сколько строк коллег ещё нужно, чтобы я мог написать снова (0 — можно)
function rhymeWait(lines, uid) {
  let i = lines.length - 1;
  while (i >= 0 && lines[i].uid !== uid) i--;
  return i < 0 ? 0 : Math.max(0, D.RHYME_GAP - (lines.length - 1 - i));
}
async function rhymeGet(u) {
  const lines = await store.query("rhyme");
  const state = rhymeState();
  const last = lines[lines.length - 1];
  const wait = rhymeWait(lines, u.sk);
  const lastMine = !!last && last.uid === u.sk;
  const res = { state, opensAt: RHYME_FROM, revealAt: RHYME_TO, gap: D.RHYME_GAP, max: RHYME_LEN,
    count: lines.length + 1, authors: new Set(lines.map((l) => l.uid)).size,
    my: lines.filter((l) => l.uid === u.sk).length, wait, lastMine };
  // Последняя строка: продолжающему — чтобы подхватить рифму, автору — чтобы её можно было поправить
  if (state === "open" && (wait === 0 || lastMine)) res.last = last ? last.text : D.RHYME_FIRST;
  if (state === "reveal") {
    res.lines = [{ n: 1, text: D.RHYME_FIRST, first: true },
      ...lines.map((l, i) => ({ n: i + 2, text: l.text, ...(l.uid === u.sk ? { mine: true } : {}),
        ...(isAdmin(u) ? { id: l.sk } : {}) }))];
  }
  return res;
}
function cleanLine(text) {
  const t = String(text || "").replace(/\s+/g, " ").trim();
  if (t.length < 3) fail(400, "Напишите строку стихотворения");
  if (t.length > RHYME_LEN) fail(400, `Строка длиннее ${RHYME_LEN} символов`);
  return t;
}
function rhymeOpenOrFail() {
  const st = rhymeState();
  if (st === "soon") fail(403, `«Рифмоплёт» начнётся ${D.RHYME_DAY} декабря`);
  if (st === "reveal") fail(403, "Стихотворение уже дописано: читаем его на финале");
}
async function rhymeAdd(u, { text }) {
  rhymeOpenOrFail();
  const t = cleanLine(text);
  const lines = await store.query("rhyme");
  const wait = rhymeWait(lines, u.sk);
  if (wait) fail(400, `Следующую строку можно добавить, когда коллеги напишут ещё ${wait} ${["строку", "строки", "строк"][wait === 1 ? 0 : wait < 5 ? 1 : 2]}`);
  // Порядок строк — по sk, поэтому время строго растёт даже для строк, пришедших в одну миллисекунду
  const ts = Math.max(Date.now(), lines.length ? Number(lines[lines.length - 1].sk.split("-")[0]) + 1 : 0);
  await store.put({ pk: "rhyme", sk: `${String(ts).padStart(13, "0")}-${crypto.randomBytes(3).toString("hex")}`, uid: u.sk, text: t, at: ts });
  // Тому, чья строка теперь отстоит на RHYME_GAP, снова можно писать — сообщаем
  const back = lines[lines.length - D.RHYME_GAP];
  if (back && back.uid !== u.sk && !lines.slice(lines.length - D.RHYME_GAP + 1).some((l) => l.uid === back.uid)) {
    try {
      await sendPush((s) => s.uid === back.uid, { title: "📜 Рифмоплёт ждёт вас", tag: "rhyme", url: SITE + "#rhyme",
        body: `Коллеги написали ещё ${D.RHYME_GAP} строки — можно добавить следующую.` });
    } catch (e) { console.error("rhyme push", e); }
  }
  return rhymeGet(u);
}
// Свою строку можно изменить или убрать, пока её никто не продолжил
async function rhymeLastMine(u) {
  rhymeOpenOrFail();
  const last = (await store.query("rhyme", { desc: true, limit: 1 }))[0];
  if (!last || last.uid !== u.sk) fail(400, "Строку уже продолжили — изменить её больше нельзя");
  return last;
}
async function rhymeEdit(u, { text }) {
  const last = await rhymeLastMine(u);
  await store.put({ ...last, text: cleanLine(text) });
  return rhymeGet(u);
}
async function rhymeDelete(u, { id }) {
  if (id != null && isAdmin(u)) {
    const l = await store.get("rhyme", String(id));
    if (!l) fail(404, "Строка не найдена");
    await store.del("rhyme", l.sk);
    if (l.uid !== u.sk) console.log(`admin ${u.sk}: deleted rhyme line ${l.sk}`);
  } else await store.del("rhyme", (await rhymeLastMine(u)).sk);
  return rhymeGet(u);
}

/* ===== Комплимент по жребию ===== */
// Жребий (kdraw, sk = id тянувшего) — { to }: тянется один раз, комплимент этому человеку обязателен.
// Комплименты (kompl, sk = "автор>адресат") — один на пару, текст можно изменить. Адресат видит только текст:
// ни автора, ни времени отправки. Чужие комплименты не видит никто, включая администратора.
const KOMPL_AT = Date.UTC(D.YEAR, 11, D.KOMPL_DAY) - MSK;
const komplOpen = () => now().getTime() >= KOMPL_AT;
const komplKey = (from, to) => `${from}>${to}`;
// Непрозрачный id полученного комплимента: по нему клиент отмечает новые, но не узнаёт автора
const komplId = (c) => crypto.createHmac("sha256", "kompl").update(c.sk).digest("hex").slice(0, 16);

async function komplGet(u) {
  const [draw, all, users] = await Promise.all([store.get("kdraw", u.sk), store.query("kompl"), listUsers()]);
  const names = new Map(users.map((x) => [x.id, x.name]));
  const target = draw && names.has(draw.to) ? draw.to : null;
  const sent = all.filter((c) => c.from === u.sk && names.has(c.to));
  const mustDone = !!target && sent.some((c) => c.to === target);
  const byNew = (a, b) => (b.at || 0) - (a.at || 0);
  return {
    open: komplOpen(), opensAt: KOMPL_AT, total: all.length,
    draw: target ? { id: target, name: names.get(target) } : null,
    mustDone,
    sent: sent.sort(byNew).map((c) => ({ to: c.to, name: names.get(c.to), text: c.text, must: c.to === target })),
    received: all.filter((c) => c.to === u.sk).sort(byNew).map((c) => ({ id: komplId(c), text: c.text, must: !!c.must })),
    // Остальным коллегам можно писать по желанию — после обязательного комплимента
    people: mustDone ? users.filter((x) => x.id !== u.sk) : [],
  };
}

async function komplDraw(u) {
  if (!komplOpen()) fail(403, `Жребий откроется ${D.KOMPL_DAY} декабря`);
  const users = await listUsers();
  const ids = new Set(users.map((x) => x.id));
  const prev = await store.get("kdraw", u.sk);
  if (prev && ids.has(prev.to)) return komplGet(u); // жребий тянут один раз
  const others = users.filter((x) => x.id !== u.sk);
  if (!others.length) fail(400, "Пока некому писать: других участников ещё нет");
  // Чтобы каждому достался хотя бы один обязательный комплимент, тянем из тех, кого вытягивали реже всех;
  // среди них — сначала тех, кто сам ещё не тянул (так последнему не останется только он сам)
  const draws = (await store.query("kdraw")).filter((d) => d.sk !== u.sk && ids.has(d.to));
  const times = new Map(), drew = new Set(draws.map((d) => d.sk));
  for (const d of draws) times.set(d.to, (times.get(d.to) || 0) + 1);
  const min = Math.min(...others.map((x) => times.get(x.id) || 0));
  let pool = others.filter((x) => (times.get(x.id) || 0) === min);
  if (pool.some((x) => !drew.has(x.id))) pool = pool.filter((x) => !drew.has(x.id));
  const to = pool[crypto.randomInt(pool.length)].id;
  try { await store.put({ pk: "kdraw", sk: u.sk, to, at: Date.now() }, prev ? {} : { ifNotExists: true }); }
  catch (e) { if (e.code !== "EXISTS") throw e; } // повторное нажатие на другом устройстве — остаётся первый жребий
  return komplGet(u);
}

async function komplSend(u, { to, text }) {
  if (!komplOpen()) fail(403, `Комплименты откроются ${D.KOMPL_DAY} декабря`);
  const t = String(text || "").trim();
  if (t.length < 3) fail(400, "Напишите хотя бы пару слов");
  if (t.length > 1000) fail(400, "Комплимент длиннее 1000 символов");
  to = String(to || "");
  if (to === u.sk) fail(400, "Комплимент себе — это прекрасно, но здесь пишем коллегам");
  if (!(await store.get("user", to))) fail(404, "Коллега не найден");
  const draw = await store.get("kdraw", u.sk);
  if (!draw) fail(400, "Сначала вытяните жребий");
  const must = to === draw.to;
  if (!must && !(await store.get("kompl", komplKey(u.sk, draw.to)))) fail(400, "Сначала напишите обязательный комплимент — тому, кого вытянули по жребию");
  const prev = await store.get("kompl", komplKey(u.sk, to));
  await store.put({ pk: "kompl", sk: komplKey(u.sk, to), from: u.sk, to, text: t, must, at: prev?.at || Date.now() });
  if (!prev) {
    // Уведомление адресату — без имени автора
    try {
      await sendPush((s) => s.uid === to, { title: "💌 Вам комплимент!", tag: "kompl", url: SITE + "#kompl",
        body: "Кто-то из коллег написал вам анонимный тёплый комплимент. Прочитать его можете только вы." });
    } catch (e) { console.error("kompl push", e); }
  }
  return komplGet(u);
}

async function komplDelete(u, { to }) {
  const draw = await store.get("kdraw", u.sk);
  if (draw && draw.to === to) fail(400, "Обязательный комплимент удалить нельзя, но его можно изменить");
  await store.del("kompl", komplKey(u.sk, String(to || "")));
  return komplGet(u);
}

/* ===== Новогодний плейлист (Яндекс Музыка) ===== */
// Одна песня на человека; ссылку можно заменить или удалить. Список видят все.
const YM_HOST = /^(?:www\.)?music\.yandex\.(?:ru|com|by|kz|uz)$/;
function parseYandexMusic(raw) {
  let url;
  try { url = new URL(String(raw || "").trim()); } catch { fail(400, "Вставьте ссылку на песню в Яндекс Музыке"); }
  if (!/^https?:$/.test(url.protocol) || !YM_HOST.test(url.hostname)) fail(400, "Нужна ссылка на music.yandex.ru");
  const p = url.pathname.replace(/\/+$/, "");
  let m;
  if ((m = p.match(/^\/album\/(\d+)\/track\/(\d+)$/))) return { album: m[1], track: m[2] };
  if ((m = p.match(/^\/track\/(\d+)$/))) return { album: null, track: m[1] };
  // Ссылка со страницы сингла или альбома — песню найдём внутри альбома
  if ((m = p.match(/^\/album\/(\d+)$/))) return { album: m[1], track: null };
  fail(400, "Это не ссылка на песню. В Яндекс Музыке откройте песню → «Поделиться» → «Скопировать ссылку»");
}

// Данные из API Яндекс Музыки (функция работает в России; из-за рубежа API закрыт)
const YM_API = process.env.YM_API || "https://api.music.yandex.net";
async function ymGet(path) {
  try {
    const r = await fetch(YM_API + path, { headers: { "Accept-Language": "ru", "User-Agent": "aiict-advent" }, signal: AbortSignal.timeout(5000) });
    if (!r.ok) { console.warn("ym", path, r.status); return null; }
    return (await r.json())?.result ?? null;
  } catch (e) { console.warn("ym", path, e.message); return null; }
}
const trackTitle = (t) => {
  const artists = (t.artists || []).map((a) => a?.name).filter(Boolean).join(", ");
  const name = t.version ? `${t.title} (${t.version})` : t.title;
  return (artists ? `${artists} — ${name}` : name).slice(0, 120);
};
const norm = (x) => String(x || "").toLowerCase().replace(/ё/g, "е").replace(/[^a-zа-я0-9]+/g, " ").trim();

// Ссылка (+ название, если вписано) → { album, track, title }. title — из Яндекс Музыки, если удалось узнать.
async function resolveSong(url, typed) {
  const s = parseYandexMusic(url);
  if (s.track) {
    if (typed && s.album) return { ...s, title: null }; // всё известно, API не нужен
    const t = (await ymGet(`/tracks/${s.track}`))?.[0];
    return { album: s.album || (t?.albums?.[0]?.id ? String(t.albums[0].id) : null), track: s.track, title: t?.title ? trackTitle(t) : null };
  }
  const a = await ymGet(`/albums/${s.album}/with-tracks`);
  const tracks = (a?.volumes || []).flat().filter((t) => t?.id && t.title);
  if (!tracks.length) fail(400, "Это ссылка на альбом, а песню в нём найти не удалось. Откройте саму песню → «⋯» → «Поделиться» → «Скопировать ссылку»");
  let t = tracks.length === 1 ? tracks[0] : null;
  if (!t && typed) {
    const q = norm(typed);
    t = tracks.find((x) => norm(x.title) === q) || tracks.find((x) => q.includes(norm(x.title)) || norm(x.title).includes(q));
  }
  if (!t) fail(400, `Это ссылка на альбом «${a.title}» (${tracks.length} песен). Впишите название нужной песни или скопируйте ссылку на саму песню`);
  return { album: s.album, track: String(t.id), title: trackTitle(t) };
}

async function songLookup({ url, title }) {
  const r = await resolveSong(url, String(title || "").trim());
  if (!r.title) fail(404, "Не удалось узнать название. Впишите его вручную");
  return r;
}

const ymLink = (s) => `https://music.yandex.ru${s.album ? `/album/${s.album}` : ""}/track/${s.track}`;

// Песен у человека может быть много. Старые записи (одна на человека) хранились с sk = id пользователя.
const SONGS_PER_USER = 30;
const songOwner = (s) => s.uid || s.sk;
async function songList(u) {
  const all = await store.query("song");
  const admin = isAdmin(u);
  const songs = all.sort((a, b) => a.at - b.at).map((s) => ({
    id: s.sk, uid: songOwner(s), name: s.name, title: s.title, album: s.album, track: s.track, url: ymLink(s), at: s.at,
    mine: songOwner(s) === u.sk, canDelete: admin || songOwner(s) === u.sk,
  }));
  return { songs, myCount: songs.filter((s) => s.mine).length, limit: SONGS_PER_USER };
}
async function songAdd(u, { url, title }) {
  let t = String(title || "").trim().replace(/\s+/g, " ");
  const r = await resolveSong(url, t);
  const all = await store.query("song");
  const dup = all.find((s) => s.track === r.track);
  if (dup) fail(409, `Эта песня уже в плейлисте: «${dup.title}», добавил(а) ${dup.name}`);
  if (!t) t = r.title || "";
  if (t.length < 2) fail(400, "Не удалось узнать название. Впишите исполнителя и название вручную");
  if (t.length > 120) fail(400, "Название длиннее 120 символов");
  if (all.filter((s) => songOwner(s) === u.sk).length >= SONGS_PER_USER) fail(400, `Можно добавить не больше ${SONGS_PER_USER} песен`);
  // Время строго растёт — порядок песен однозначен даже при добавлении в одну миллисекунду
  const at = Math.max(Date.now(), ...all.map((s) => (s.at || 0) + 1));
  await store.put({ pk: "song", sk: `${String(at).padStart(13, "0")}-${crypto.randomBytes(3).toString("hex")}`,
    uid: u.sk, name: displayName(u), title: t, album: r.album, track: r.track, at });
  return songList(u);
}
async function songDelete(u, { id }) {
  if (!id) fail(400, "Не указана песня");
  const s = await store.get("song", String(id));
  if (s) {
    if (songOwner(s) !== u.sk && !isAdmin(u)) fail(403, "Удалять можно только свои песни");
    await store.del("song", s.sk);
  }
  return songList(u);
}

/* ===== Фотоальбом и голосование за лучшее фото ===== */
// Файлы лежат в публичном бакете сайта (photos/…), список и голоса — в базе.
// Браузер загружает фото напрямую в Object Storage по подписанной ссылке (SigV4), функция файлы не пропускает через себя.
const S3_HOST = "storage.yandexcloud.net";
const PHOTO_BUCKET = process.env.BUCKET || "";
const PHOTO_TYPES = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };
const PHOTOS_PER_USER = 30;
const PHOTO_URL_TTL = 15 * 60; // секунд на загрузку
// Файлы фото не меняются (у каждого свой случайный адрес) — браузер может хранить их в кэше сколько угодно
const PHOTO_CACHE = "public, max-age=31536000, immutable";
// Миниатюра для сетки альбома: photos/<id>_t.jpg (оригинал открывается по нажатию)
const thumbKey = (id) => `photos/${id}_t.jpg`;
// Альбомы: общий «День фотографий» (7 декабря) и «Ёлка из подручного» (11 декабря) — у каждого своё голосование до 16:30,
// фото, загруженные позже, идут вне конкурса (late): голосовать за них нельзя, в победители они не попадают.
// Фото без поля album (загруженные до появления альбомов) относятся к общему альбому.
// «Снежинки» (8 декабря): по одной снежинке на человека, голосование анонимное — авторов не видит никто (даже администратор), пока не подведены итоги.
const ALBUMS = { photos: "photovote", trees: "treevote", flakes: "flakevote" };
const ALBUM_LIMIT = { flakes: 1 };
const ANON_ALBUMS = new Set(["flakes"]);
const albumOf = (a) => (a === "trees" || a === "flakes" ? a : "photos");
// В «Снежинках» до итогов число голосов не видно (кроме администратора), после — голосование закрыто, открыты голоса и авторы
const albumResultsAt = (album) => { const [d, h, m] = D.ALBUM_RESULTS[album]; return Date.UTC(D.YEAR, 11, d, h, m) - MSK; };
const albumClosed = (album) => now().getTime() >= albumResultsAt(album);
// В «Снежинках» после итогов загрузка закрыта; в остальных альбомах можно загружать дальше — вне конкурса
const uploadClosed = (album) => album === "flakes" && albumClosed(album);
const hiddenVotes = (album) => album === "flakes" && !albumClosed(album);
const photoAlbum = (p) => albumOf(p.album);

const rfc3986 = (s) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase());
const hmac = (key, data) => crypto.createHmac("sha256", key).update(data).digest();
// Подписанная ссылка (query-string SigV4, подписан только заголовок host)
// headers — дополнительные подписанные заголовки (имена в нижнем регистре): браузер обязан прислать их ровно такими
function presign({ method, host, path, expires, accessKey, secretKey, region = "ru-central1", service = "s3", date = new Date(), headers = {} }) {
  const hdrs = { host, ...headers };
  const names = Object.keys(hdrs).sort();
  const signedHeaders = names.join(";");
  const amzDate = date.toISOString().replace(/[-:]/g, "").replace(/\.\d+/, "");
  const day = amzDate.slice(0, 8);
  const scope = `${day}/${region}/${service}/aws4_request`;
  const q = {
    "X-Amz-Algorithm": "AWS4-HMAC-SHA256", "X-Amz-Credential": `${accessKey}/${scope}`,
    "X-Amz-Date": amzDate, "X-Amz-Expires": String(expires), "X-Amz-SignedHeaders": signedHeaders,
  };
  const query = Object.keys(q).sort().map((k) => `${rfc3986(k)}=${rfc3986(q[k])}`).join("&");
  const canonPath = path.split("/").map(rfc3986).join("/");
  const canon = [method, canonPath, query, ...names.map((h) => `${h}:${hdrs[h]}`), "", signedHeaders, "UNSIGNED-PAYLOAD"].join("\n");
  const toSign = ["AWS4-HMAC-SHA256", amzDate, scope, sha256(canon).toString("hex")].join("\n");
  const kSign = [day, region, service, "aws4_request"].reduce((k, d) => hmac(k, d), "AWS4" + secretKey);
  return `https://${host}${canonPath}?${query}&X-Amz-Signature=${hmac(kSign, toSign).toString("hex")}`;
}

// Без бакета (локальный запуск) файлы принимает dev-server по адресу /dev-photos/
const photoStorage = {
  local: !PHOTO_BUCKET || !process.env.DB_ACCESS_KEY_ID,
  publicUrl(key) { return this.local ? `/dev-photos/${key}` : `https://${S3_HOST}/${PHOTO_BUCKET}/${key}`; },
  signed(method, key, expires = PHOTO_URL_TTL) {
    if (this.local) return `/dev-photos/${key}`;
    return presign({ method, host: S3_HOST, path: `/${PHOTO_BUCKET}/${key}`, expires,
      headers: method === "PUT" ? { "cache-control": PHOTO_CACHE } : {},
      accessKey: process.env.DB_ACCESS_KEY_ID, secretKey: process.env.DB_SECRET_ACCESS_KEY });
  },
  async exists(key) {
    if (this.local) return (globalThis.__devPhotos || new Map()).has(key);
    const r = await fetch(this.signed("HEAD", key, 60), { method: "HEAD", signal: AbortSignal.timeout(5000) });
    return r.ok;
  },
  async remove(key) {
    if (this.local) { globalThis.__devPhotos?.delete(key); return; }
    await fetch(this.signed("DELETE", key, 60), { method: "DELETE", signal: AbortSignal.timeout(5000) }).catch(() => {});
  },
};

async function photoList(u, { album } = {}) {
  album = albumOf(album);
  const [photos, votes, users] = await Promise.all([store.query("photo"), store.query(ALBUMS[album]), store.query("user")]);
  const exists = new Set(users.map((x) => x.sk));
  const ready = photos.filter((p) => p.ready && photoAlbum(p) === album);
  const ids = new Set(ready.map((p) => p.sk));
  const counts = {};
  let my = null;
  const late = new Set(ready.filter((p) => p.late).map((p) => p.sk));
  for (const v of votes) {
    if (!ids.has(v.photo) || late.has(v.photo) || !exists.has(v.sk)) continue;
    counts[v.photo] = (counts[v.photo] || 0) + 1;
    if (v.sk === u.sk) my = v.photo;
  }
  const admin = isAdmin(u);
  const closed = albumClosed(album);
  const anon = ANON_ALBUMS.has(album) && !closed;
  // Пока голоса скрыты, порядок не должен их выдавать: сортируем только по времени
  const hidden = hiddenVotes(album);
  const list = ready.map((p) => ({
    id: p.sk, url: photoStorage.publicUrl(p.key), thumb: p.thumb ? photoStorage.publicUrl(p.thumb) : null, name: anon && p.uid !== u.sk ? null : p.name, at: p.at,
    votes: hidden && !admin ? null : counts[p.sk] || 0,
    ...(p.late ? { late: true } : {}),
    // После итогов конкурсные фото не удалить (кроме администратора), чтобы не менять победителя; внеконкурсные — можно
    mine: p.uid === u.sk, canDelete: admin || (p.uid === u.sk && (!closed || !!p.late)),
  })).sort((a, b) => (a.late ? 1 : 0) - (b.late ? 1 : 0) || (hidden ? 0 : b.votes - a.votes) || b.at - a.at);
  return { album, photos: list, my, voters: hidden && !admin ? null : votes.filter((v) => ids.has(v.photo) && !late.has(v.photo) && exists.has(v.sk)).length,
    limit: ALBUM_LIMIT[album] || PHOTOS_PER_USER, anon, closed, resultsAt: albumResultsAt(album), ...(album === "flakes" ? { hidden } : {}) };
}

async function photoUpload(u, { type, album }) {
  album = albumOf(album);
  if (uploadClosed(album)) fail(403, "Голосование закрыто, победитель объявлен — загрузка закрыта");
  const ext = PHOTO_TYPES[type];
  if (!ext) fail(400, "Подходят фото в формате JPG, PNG или WebP");
  // Незавершённые загрузки старше часа не считаются
  const own = (await store.query("photo")).filter((p) => p.uid === u.sk && photoAlbum(p) === album);
  // В альбоме с малым лимитом незавершённая загрузка не должна держать место: прежние черновики удаляем
  if (ALBUM_LIMIT[album]) await Promise.all(own.filter((p) => !p.ready).map((p) => store.del("photo", p.sk)));
  const mine = own.filter((p) => p.ready || (!ALBUM_LIMIT[album] && Date.now() - p.at < 3600e3));
  const limit = ALBUM_LIMIT[album] || PHOTOS_PER_USER;
  if (mine.length >= limit) fail(429, limit === 1 ? "Можно загрузить только одно фото — удалите прежнее, чтобы заменить" : `Можно загрузить не больше ${limit} фото`);
  const id = `${String(Date.now()).padStart(13, "0")}-${crypto.randomBytes(4).toString("hex")}`;
  const key = `photos/${id}.${ext}`;
  // Черновик: в альбом попадёт после подтверждения загрузки (photo.add)
  await store.put({ pk: "photo", sk: id, uid: u.sk, name: displayName(u), key, album, ready: false, at: Date.now() });
  return { id, url: photoStorage.signed("PUT", key), thumbUrl: photoStorage.signed("PUT", thumbKey(id)), cache: PHOTO_CACHE };
}

async function photoAdd(u, { id }) {
  const p = await store.get("photo", String(id || ""));
  if (!p || p.uid !== u.sk) fail(404, "Фото не найдено");
  if (!p.ready) {
    if (!(await photoStorage.exists(p.key))) fail(400, "Файл не загрузился, попробуйте ещё раз");
    p.ready = true;
    p.at = Date.now();
    // Загружено после итогов — вне конкурса
    if (albumClosed(photoAlbum(p))) { if (uploadClosed(photoAlbum(p))) fail(403, "Голосование закрыто, победитель объявлен — загрузка закрыта"); p.late = true; }
    // Миниатюра необязательна: без неё в сетке покажется оригинал
    if (await photoStorage.exists(thumbKey(p.sk)).catch(() => false)) p.thumb = thumbKey(p.sk);
    await store.put(p);
  }
  return photoList(u, { album: p.album });
}

// Миниатюра для фото, загруженного до их появления: её готовит браузер автора или администратора.
// Без done — ссылка для загрузки, с done — проверка, что файл на месте.
async function photoThumb(u, { id, done }) {
  const p = await store.get("photo", String(id || ""));
  if (!p || !p.ready) fail(404, "Фото не найдено");
  if (p.uid !== u.sk && !isAdmin(u)) fail(403, "Миниатюру добавляет только автор или администратор");
  if (p.thumb) return { ok: true };
  const key = thumbKey(p.sk);
  if (!done) return { url: photoStorage.signed("PUT", key), cache: PHOTO_CACHE };
  if (!(await photoStorage.exists(key))) fail(400, "Миниатюра не загрузилась");
  p.thumb = key;
  await store.put(p);
  return { ok: true };
}

async function photoVote(u, { id, album }) {
  album = albumOf(album);
  if (albumClosed(album)) fail(403, "Голосование закрыто — победитель уже объявлен");
  const target = id ? String(id) : null;
  if (!target) { await store.del(ALBUMS[album], u.sk); return photoList(u, { album }); }
  const p = await store.get("photo", target);
  if (!p || !p.ready || photoAlbum(p) !== album) fail(404, "Фото не найдено");
  if (p.uid === u.sk) fail(400, "За своё фото голосовать нельзя");
  await store.put({ pk: ALBUMS[album], sk: u.sk, photo: target, at: Date.now() });
  return photoList(u, { album });
}

async function photoDelete(u, { id }) {
  const p = await store.get("photo", String(id || ""));
  if (!p) fail(404, "Фото не найдено");
  if (p.uid !== u.sk && !isAdmin(u)) fail(403, "Удалить фото может только автор или администратор");
  if (!isAdmin(u) && albumClosed(photoAlbum(p)) && !p.late) fail(403, "Голосование закрыто — фото уже не удалить");
  await photoStorage.remove(p.key);
  await photoStorage.remove(thumbKey(p.sk));
  await store.del("photo", p.sk);
  if (p.uid !== u.sk) console.log(`admin ${u.sk}: deleted photo ${p.sk} of ${p.uid}`);
  return photoList(u, { album: p.album });
}

/* ===== «Угадай, кто это»: детские фото ===== */
// Каждый загружает одно своё детское фото (запись kid, sk = id пользователя).
// До KIDS_OPEN_AT чужие фото не отдаются никому; с KIDS_OPEN_AT — всем, но без владельцев:
// у фото только случайный pid, и файл лежит по адресу kids/<pid>.<ext>, по которому автора не узнать.
// Догадки (kidguess, sk = id пользователя) — { pid: id предполагаемого владельца }, их можно менять до KIDS_REVEAL_AT.
// В KIDS_REVEAL_AT открываются владельцы, верные догадки и таблица лучших угадчиков.
const KIDS_OPEN_AT = Date.UTC(D.YEAR, 11, D.KIDS_DAY) - MSK;
const KIDS_REVEAL_AT = KIDS_OPEN_AT + hmMs(D.KIDS_REVEAL_TIME);
const kidsPhase = () => { const t = now().getTime(); return t < KIDS_OPEN_AT ? "upload" : t < KIDS_REVEAL_AT ? "guess" : "reveal"; };

async function kidsList(u) {
  const [kids, guesses, users] = await Promise.all([store.query("kid"), store.query("kidguess"), store.query("user")]);
  const names = new Map(users.map((x) => [x.sk, displayName(x)]));
  const ready = kids.filter((k) => k.ready && names.has(k.sk));
  const phase = kidsPhase();
  const admin = isAdmin(u);
  const mineRec = ready.find((k) => k.sk === u.sk);
  const base = { phase, openAt: KIDS_OPEN_AT, revealAt: KIDS_REVEAL_AT, now: now().getTime(), count: ready.length,
    mine: mineRec ? { id: mineRec.pid, url: photoStorage.publicUrl(mineRec.key) } : null };
  if (phase === "upload") {
    // До открытия администратор видит список участников (без фото), чтобы при необходимости убрать лишнее
    return { ...base, photos: [], ...(admin ? { uploaders: ready.map((k) => ({ id: k.pid, name: names.get(k.sk) })) } : {}) };
  }
  const myGuess = guesses.find((g) => g.sk === u.sk)?.map || {};
  // Порядок фото — по случайному pid: по нему не восстановить ни автора, ни время загрузки
  const order = [...ready].sort((a, b) => (a.pid < b.pid ? -1 : 1));
  // Выбирать можно из всех зарегистрированных, а не только из загрузивших фото — так угадать сложнее
  const candidates = users.map((x) => ({ id: x.sk, name: names.get(x.sk) })).sort((a, b) => a.name.localeCompare(b.name, "ru"));
  if (phase === "guess") {
    return { ...base, candidates, photos: order.map((k) => ({
      id: k.pid, url: photoStorage.publicUrl(k.key), mine: k.sk === u.sk, guess: k.sk === u.sk ? null : myGuess[k.pid] || null,
      ...(admin ? { canDelete: true } : {}),
    })), guessers: guesses.filter((g) => names.has(g.sk) && Object.keys(g.map || {}).length).length };
  }
  // Итоги
  const owner = new Map(ready.map((k) => [k.pid, k.sk]));
  const right = {}, scores = [];
  for (const g of guesses) {
    if (!names.has(g.sk)) continue;
    let n = 0, total = 0;
    for (const [pid, who] of Object.entries(g.map || {})) {
      if (!owner.has(pid) || owner.get(pid) === g.sk) continue;
      total++;
      if (owner.get(pid) === who) { n++; right[pid] = (right[pid] || 0) + 1; }
    }
    if (total) scores.push({ name: names.get(g.sk), right: n, total, me: g.sk === u.sk });
  }
  scores.sort((a, b) => b.right - a.right || a.total - b.total || a.name.localeCompare(b.name, "ru"));
  return { ...base, candidates, scores, photos: order.map((k) => ({
    id: k.pid, url: photoStorage.publicUrl(k.key), mine: k.sk === u.sk, owner: names.get(k.sk), right: right[k.pid] || 0,
    guess: k.sk === u.sk ? null : myGuess[k.pid] || null, guessName: names.get(myGuess[k.pid]) || null,
    correct: k.sk !== u.sk && myGuess[k.pid] === k.sk, ...(admin ? { canDelete: true } : {}),
  })) };
}

async function kidsUpload(u, { type }) {
  const ext = PHOTO_TYPES[type];
  if (!ext) fail(400, "Подходят фото в формате JPG, PNG или WebP");
  const phase = kidsPhase();
  const rec = await store.get("kid", u.sk);
  if (phase === "reveal") fail(403, "Игра закончилась: ответы уже открыты");
  if (phase === "guess" && rec?.ready) fail(403, "Фото уже открыты всем, заменить своё нельзя");
  const pid = crypto.randomBytes(16).toString("hex");
  const draft = { pid, key: `kids/${pid}.${ext}`, at: Date.now() };
  // Черновик хранится рядом с текущим фото: заменит его после подтверждения загрузки (kids.add)
  await store.put({ ...(rec || { pk: "kid", sk: u.sk, ready: false }), draft });
  return { id: pid, url: photoStorage.signed("PUT", draft.key), cache: PHOTO_CACHE };
}

async function kidsAdd(u, { id }) {
  const rec = await store.get("kid", u.sk);
  if (!rec?.draft || rec.draft.pid !== String(id || "")) fail(404, "Фото не найдено");
  if (kidsPhase() === "reveal" || (kidsPhase() === "guess" && rec.ready)) fail(403, "Заменить фото уже нельзя");
  if (!(await photoStorage.exists(rec.draft.key))) fail(400, "Файл не загрузился, попробуйте ещё раз");
  if (rec.ready && rec.key) await photoStorage.remove(rec.key);
  await store.put({ pk: "kid", sk: u.sk, pid: rec.draft.pid, key: rec.draft.key, ready: true, at: Date.now() });
  return kidsList(u);
}

// Своё фото автор убирает до открытия; администратор — в любой момент (id — pid фото)
async function kidsDelete(u, { id }) {
  const admin = isAdmin(u);
  let rec;
  if (id && admin) rec = (await store.query("kid")).find((k) => k.pid === String(id));
  else {
    rec = await store.get("kid", u.sk);
    if (rec && kidsPhase() !== "upload") fail(403, "Фото уже открыты всем, удалить своё нельзя");
  }
  if (!rec) fail(404, "Фото не найдено");
  if (rec.key) await photoStorage.remove(rec.key);
  if (rec.draft) await photoStorage.remove(rec.draft.key);
  await store.del("kid", rec.sk);
  if (rec.sk !== u.sk) console.log(`admin ${u.sk}: deleted kid photo of ${rec.sk}`);
  return kidsList(u);
}

async function kidsGuess(u, { id, who }) {
  const phase = kidsPhase();
  if (phase === "upload") fail(403, `Угадывать можно с ${D.KIDS_DAY} декабря`);
  if (phase === "reveal") fail(403, "Ответы уже открыты, догадки менять нельзя");
  const kids = (await store.query("kid")).filter((k) => k.ready);
  const target = kids.find((k) => k.pid === String(id || ""));
  if (!target) fail(404, "Фото не найдено");
  if (target.sk === u.sk) fail(400, "Это ваше фото");
  const g = (await store.get("kidguess", u.sk)) || { pk: "kidguess", sk: u.sk, map: {} };
  if (!who) delete g.map[target.pid];
  else {
    if (String(who) === u.sk) fail(400, "Своё фото вы уже знаете 🙂");
    if (!(await store.get("user", String(who)))) fail(400, "Такого участника нет");
    g.map[target.pid] = String(who);
  }
  g.at = Date.now();
  await store.put(g);
  return kidsList(u);
}

/* ===== Чат ===== */
// Реакции хранятся в самом сообщении ({ "👍": { uid: имя } }), а каждое изменение
// пишется в журнал chatrx — по нему клиенты при опросе узнают о новых реакциях на старые сообщения.
// Реакция — любой один эмодзи (без текста и разметки); разных реакций на сообщении — не больше 20
const EMOJI_RE = /^(?:\p{Extended_Pictographic}|\p{Regional_Indicator})[\p{Extended_Pictographic}\p{Emoji_Component}\u200d\ufe0f\u20e3\p{Regional_Indicator}\p{Emoji_Modifier}]*$/u;
const MAX_REACTIONS = 20;
const rxOverlap = (c) => String(Math.max(0, (parseInt(String(c).slice(0, 13), 10) || 0) - 5000)).padStart(13, "0");
async function rxCursor() { return (await store.query("chatrx", { desc: true, limit: 1 }))[0]?.sk || ""; }

async function chatList(u, { after, rxAfter }) {
  if (after) {
    const [messages, rx] = await Promise.all([
      store.query("chat", { after: String(after), limit: 200 }),
      // С перекрытием в 5 секунд: запись, сделанная в ту же миллисекунду, что и курсор, не потеряется
      rxAfter != null ? store.query("chatrx", { after: rxOverlap(rxAfter), limit: 500 }) : [],
    ]);
    // Последнее состояние реакций по каждому сообщению (по номеру версии — порядок внутри миллисекунды случайный)
    const latest = {};
    for (const r of rx) if (!latest[r.msg] || (r.v || 0) > (latest[r.msg].v || 0)) latest[r.msg] = r;
    const reactions = {};
    for (const r of Object.values(latest)) reactions[r.msg] = { v: r.v || 0, list: reactOut(r.reactions), ...(r.deleted ? { deleted: true } : {}) };
    return { messages: messages.map(msgOut), reactions, rx: rx.length ? rx[rx.length - 1].sk : rxAfter ?? (await rxCursor()) };
  }
  const [last, rx] = await Promise.all([store.query("chat", { desc: true, limit: 100 }), rxCursor()]);
  return { messages: last.reverse().map(msgOut), reactions: {}, rx };
}
const reactOut = (r) => Object.entries(r || {}).filter(([, who]) => Object.keys(who).length)
  .map(([e, who]) => ({ e, uids: Object.keys(who), names: Object.values(who) }));
const msgOut = (m) => ({ id: m.sk, uid: m.uid, name: m.name, text: m.text, ts: m.ts,
  ...(m.reply ? { reply: m.reply } : {}), rv: m.rv || 0, reactions: reactOut(m.reactions) });

async function chatSend(u, { text, replyTo }) {
  const t = String(text || "").trim();
  if (!t) fail(400, "Пустое сообщение");
  if (t.length > 1000) fail(400, "Сообщение длиннее 1000 символов");
  let reply;
  if (replyTo) {
    const o = await store.get("chat", String(replyTo));
    if (!o) fail(404, "Сообщение, на которое вы отвечаете, не найдено");
    reply = { id: o.sk, uid: o.uid, name: o.name, text: o.text.length > 120 ? o.text.slice(0, 119) + "…" : o.text };
  }
  const ts = Date.now();
  const m = { pk: "chat", sk: `${String(ts).padStart(13, "0")}-${crypto.randomBytes(3).toString("hex")}`, uid: u.sk, name: u.sk === "santa" ? u.name : displayName(u), text: t, ts, ...(reply ? { reply } : {}) };
  await store.put(m);
  // Сообщение уже сохранено: уведомления — по возможности. Медленный или упавший push-сервис
  // не должен превращать отправку в «ошибку сервера» (человек повторит — и появится дубль)
  await withDeadline(sendPush((s) => s.chat && s.uid !== u.sk, { title: `💬 ${m.name}${reply ? ` → ${reply.name}` : ""}`, body: t.slice(0, 140), tag: "chat", url: SITE + "#chat" }), PUSH_DEADLINE)
    .catch((e) => console.error("chat push failed", e && e.message));
  return { message: msgOut(m) };
}

// Поставить или снять реакцию (повторное нажатие снимает)
async function chatReact(u, { id, emoji }) {
  if (typeof emoji !== "string" || emoji.length > 16 || !EMOJI_RE.test(emoji)) fail(400, "Реакция — один смайлик");
  const m = await store.get("chat", String(id || ""));
  if (!m) fail(404, "Сообщение не найдено");
  const r = m.reactions || {};
  const who = r[emoji] || {};
  if (!r[emoji] && Object.keys(r).length >= MAX_REACTIONS) fail(400, "На сообщении уже слишком много разных реакций");
  if (who[u.sk]) delete who[u.sk]; else who[u.sk] = displayName(u);
  if (Object.keys(who).length) r[emoji] = who; else delete r[emoji];
  m.reactions = r;
  m.rv = (m.rv || 0) + 1;
  await store.put(m);
  const ts = Date.now();
  await store.put({ pk: "chatrx", sk: `${String(ts).padStart(13, "0")}-${crypto.randomBytes(3).toString("hex")}`, msg: m.sk, v: m.rv, reactions: r, ts });
  return { id: m.sk, rv: m.rv, reactions: reactOut(r) };
}

// Удалить своё сообщение (администратор — любое). В журнал chatrx пишется отметка с версией выше
// любой реакции — по ней остальные клиенты убирают сообщение при опросе.
async function chatDelete(u, { id }) {
  const m = await store.get("chat", String(id || ""));
  if (!m) return { id: String(id || ""), deleted: true };
  if (m.uid !== u.sk && !isAdmin(u)) fail(403, "Удалять можно только свои сообщения");
  await store.del("chat", m.sk);
  const ts = Date.now();
  await store.put({ pk: "chatrx", sk: `${String(ts).padStart(13, "0")}-${crypto.randomBytes(3).toString("hex")}`, msg: m.sk, v: (m.rv || 0) + 1, deleted: true, ts });
  return { id: m.sk, deleted: true };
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

// chat не передан — сохраняем прежнюю настройку (сервер хранит её, а не браузер, который мог её забыть)
async function pushSubscribe(u, { sub, chat }) {
  if (!sub || !sub.endpoint || !sub.keys) fail(400, "Некорректная подписка");
  const sk = subKey(sub.endpoint);
  const old = typeof chat === "boolean" ? null : await store.get("sub", sk);
  const on = typeof chat === "boolean" ? chat : !!(old && old.uid === u.sk && old.chat);
  await store.put({ pk: "sub", sk, uid: u.sk, sub, chat: on, at: Date.now() });
  return { ok: true, chat: on };
}
async function pushUnsubscribe(u, { endpoint }) {
  const s = await store.get("sub", subKey(endpoint));
  if (s && s.uid === u.sk) await store.del("sub", s.sk);
  return { ok: true };
}
// Не ждать дольше ms: ответ пользователю важнее, чем дождаться всех push-сервисов
const PUSH_DEADLINE = 4000;
function withDeadline(p, ms) {
  let t;
  return Promise.race([p, new Promise((res) => { t = setTimeout(() => res({ timeout: true }), ms); })]).finally(() => clearTimeout(t));
}
// urgency "high" — иначе Android в режиме экономии откладывает доставку на часы
async function sendPush(filter, payload, { urgency = "high" } = {}) {
  await getVapid();
  const subs = (await store.query("sub")).filter(filter);
  const results = await Promise.allSettled(subs.map((s) =>
    webpush.sendNotification(s.sub, JSON.stringify(payload), { TTL: 6 * 3600, urgency, timeout: 8000 }).catch(async (e) => {
      if (e.statusCode === 404 || e.statusCode === 410) await store.del("sub", s.sk);
      else console.error("push failed", e.statusCode, String(e.body || e.message).slice(0, 200));
      throw e;
    })));
  return { sent: results.filter((r) => r.status === "fulfilled").length, total: subs.length };
}

// Последний день рассылки напоминаний о задании дня
const PUSH_LAST_DAY = 30;
const cut = (t, n) => (t.length > n ? t.slice(0, n - 1).trimEnd() + "…" : t);

// Текст уведомления: какое задание сегодня и что подготовить к следующему дню
function dayPushPayload(day, next) {
  const task = [day.text, ...(day.list || [])].join(" ");
  let body = `Задание: ${cut(task, 170)}`;
  if (day.d === D.LETTERS_OPEN_DAY - 1) body += " Последний день, чтобы написать письмо Деду Морозу!";
  else if (day.d === D.VOTE_RESULTS_DAY - 1) body += " Сегодня последний день, чтобы проголосовать или изменить голос!";
  if (day.d === D.OSCAR_RESULTS_DAY - 1) body += " Последний день голосования в «Оскаре отдела»!";
  if (day.d === D.RHYME_OPEN_DAY - 1) body += " Последний день, чтобы дописать строку в «Рифмоплёт»!";
  if (next && next.prep) body += `\nК следующему дню (${next.d} дек.): ${cut(next.prep, 90)}`;
  return { title: `${day.emoji} ${day.d} декабря — ${day.title}`, body, tag: `day-${day.d}`, url: SITE };
}

// Ежедневное уведомление (таймер в 09:30 по Москве, каждый день; в дни без события — пропуск)
async function dailyPush() {
  const m = new Date(now().getTime() + MSK);
  if (m.getUTCFullYear() !== D.YEAR || m.getUTCMonth() !== 11) return { skipped: "не декабрь" };
  if (m.getUTCDate() > PUSH_LAST_DAY) return { skipped: "рассылка закончена" };
  const i = D.DAYS.findIndex((d) => d.d === m.getUTCDate());
  if (i < 0) return { skipped: "нет события" };
  const day = D.DAYS[i];
  const payload = dayPushPayload(day, D.DAYS[i + 1]);
  if (day.d === D.VOTE_RESULTS_DAY) {
    const t = await tally();
    const w = (arr) => (arr.length ? arr.filter((x) => x.votes === arr[0].votes).map((x) => x.name).join(", ") : "—");
    payload.body = `Дед Мороз: ${w(t.dm)}. Снегурочка: ${w(t.sn)}.\n` + payload.body;
  }
  const r = await sendPush(() => true, payload, { urgency: "normal" });
  if (day.d === D.FEAST_DAY - 1) {
    try { r.feast = await feastReminders(); } catch (e) { console.error("feast reminders", e); }
  }
  return r;
}

/* ===== Администрирование ===== */
function requireAdmin(u) { if (!isAdmin(u)) fail(403, "Доступно только администратору"); }

async function adminUsers() {
  const [users, votes, letters, draws, kompls, oscars] = await Promise.all([store.query("user"), store.query("vote"), store.query("letter"),
    store.query("kdraw"), store.query("kompl"), store.query("oscar")]);
  const oscarDone = new Set(oscars.filter((v) => Object.keys(v.picks || {}).length).map((v) => v.sk));
  // Только факт участия — за кого голосовали и что написали, администратор не видит
  const voted = new Set(votes.filter((v) => v.dm || v.sn).map((v) => v.sk));
  const wrote = new Set(letters.map(letterOwner));
  // Комплимент: только «обязательный написан» — кому и что, не видно
  const komplDone = new Set(draws.filter((d) => kompls.some((c) => c.sk === komplKey(d.sk, d.to))).map((d) => d.sk));
  const pending = await store.query("pending");
  const req = (p) => ({ id: p.sk, name: displayName(p), at: p.at || null, ...(p.reason ? { reason: p.reason } : {}), ...(p.decidedAt ? { decidedAt: p.decidedAt } : {}) });
  return {
    pending: pending.filter((p) => p.status === "pending").map(req).sort((a, b) => a.at - b.at),
    rejected: pending.filter((p) => p.status === "rejected").map(req).sort((a, b) => (b.decidedAt || 0) - (a.decidedAt || 0)),
    users: users.map((u) => ({
      id: u.sk, name: displayName(u), at: u.at || null, admin: isAdmin(u) || undefined,
      mustChange: !!u.mustChange || undefined,
      joined: (u.joined || []).length, voted: voted.has(u.sk), letter: wrote.has(u.sk), kompl: komplDone.has(u.sk), oscar: oscarDone.has(u.sk),
    })).sort((a, b) => a.name.localeCompare(b.name, "ru")),
  };
}
async function targetUser(id) {
  const u = await store.get("user", String(id || ""));
  if (!u) fail(404, "Пользователь не найден");
  return u;
}
async function targetPending(id) {
  const p = await store.get("pending", String(id || ""));
  if (!p) fail(404, "Заявка не найдена");
  return p;
}
// Одобрение заявки: появляется аккаунт с тем PIN-кодом, который человек задал при регистрации
async function adminApprove(admin, { id }) {
  const p = await targetPending(id);
  if (await store.get("user", p.sk)) { await store.del("pending", p.sk); fail(409, `${displayName(p)} уже зарегистрирован(а)`); }
  // PIN-код могли занять, пока заявка ждала (например, сбросом PIN другому участнику): тогда при входе
  // по нему нашлись бы двое — одобряем с временным PIN, его нужно будет передать человеку
  const idx = await store.get("pin", p.pinKey);
  const u = { pk: "user", sk: p.sk, last: p.last, first: p.first, salt: p.salt, hash: p.hash, pinKey: p.pinKey,
    joined: [], jv: D.DAY_MOVES_V, sv: 0, at: Date.now() };
  let pin = null;
  if (idx && idx.uid !== p.sk) {
    delete u.pinKey;
    for (let i = 0; ; i++) {
      if (i >= 20) fail(500, "Не удалось подобрать свободный PIN-код, попробуйте ещё раз");
      pin = String(crypto.randomInt(0, 1000000)).padStart(6, "0");
      if (await setPin(u, pin)) break;
    }
    u.mustChange = true;
  } else if (!idx) await store.put({ pk: "pin", sk: p.pinKey, uid: p.sk });
  await store.put(u);
  await store.del("pending", p.sk);
  console.log(`admin ${admin.sk}: approved ${p.sk}`);
  return { ok: true, name: displayName(u), ...(pin ? { pin } : {}) };
}
// Отказ: заявка остаётся с причиной — человек увидит её, когда попробует войти по своему PIN-коду.
// Повторная заявка (или регистрация другого человека с тем же PIN) заменяет отклонённую
async function adminReject(admin, { id, reason }) {
  const p = await targetPending(id);
  const r = String(reason || "").trim().replace(/\s+/g, " ");
  if (r.length > 300) fail(400, "Причина длиннее 300 символов");
  await store.put({ ...p, status: "rejected", reason: r || null, decidedAt: Date.now(), by: admin.sk });
  console.log(`admin ${admin.sk}: rejected ${p.sk}`);
  return { ok: true, name: displayName(p) };
}
// Убрать заявку совсем (например, отклонённую): имя и PIN-код освобождаются
async function adminDropRequest(admin, { id }) {
  const p = await targetPending(id);
  const idx = p.pinKey && (await store.get("pin", p.pinKey));
  if (idx?.uid === p.sk) await store.del("pin", p.pinKey);
  await store.del("pending", p.sk);
  console.log(`admin ${admin.sk}: dropped request ${p.sk}`);
  return { ok: true };
}

// Новый временный PIN (6 цифр, уникальный): старые входы на всех устройствах завершаются,
// при входе попросим сменить PIN. Вход по биометрии на устройствах человека продолжает работать.
async function adminResetPin(admin, { id }) {
  const u = await targetUser(id);
  let pin;
  for (let i = 0; ; i++) {
    if (i >= 20) fail(500, "Не удалось подобрать свободный PIN-код, попробуйте ещё раз");
    pin = String(crypto.randomInt(0, 1000000)).padStart(6, "0");
    if (await setPin(u, pin)) break;
  }
  u.mustChange = true;
  u.sv = (u.sv || 0) + 1;
  await store.put(u);
  console.log(`admin ${admin.sk}: PIN reset for ${u.sk}`);
  return { pin, name: displayName(u) };
}
// Удаление учётной записи вместе с голосом, письмом, комплиментами, песней, стикерами, PIN-кодом, биометрией и push-подписками (сообщения в чате остаются)
// Итоги конкурсов (викторины, голосования, фотоконкурсы, дартс, доска, «Угадай, кто это») считаются на лету
// по оставшимся записям, поэтому после удаления победители пересчитываются сами.
async function adminDelete(admin, { id }) {
  const u = await targetUser(id);
  if (u.sk === admin.sk) fail(400, "Нельзя удалить самого себя");
  await removeUser(u);
  console.log(`admin ${admin.sk}: deleted ${u.sk}`);
  return { ok: true };
}
async function removeUser(u) {
  const [subs, creds, songs, kid, kompls, stickers, letters, feast, photos] = await Promise.all([store.query("sub"), store.query("cred"), store.query("song"), store.get("kid", u.sk),
    store.query("kompl"), store.query("sticker"), store.query("letter"), store.query("feast"), store.query("photo")]);
  const mine = (list) => list.filter((x) => x.uid === u.sk);
  if (kid?.key) await photoStorage.remove(kid.key);
  // Фото в альбомах и конкурсах: файлы и записи (голоса за них перестают считаться)
  for (const p of mine(photos)) {
    await photoStorage.remove(p.key).catch(() => {});
    await photoStorage.remove(thumbKey(p.sk)).catch(() => {});
  }
  await Promise.all([store.del("vote", u.sk), ...letters.filter((l) => letterOwner(l) === u.sk).map((l) => store.del("letter", l.sk)), store.del("photovote", u.sk), store.del("treevote", u.sk), store.del("flakevote", u.sk),
    store.del("kid", u.sk), store.del("kidguess", u.sk), store.del("quiz", u.sk), store.del("kino", u.sk), store.del("oscar", u.sk), store.del("darts", u.sk), store.del("kdraw", u.sk),
    ...kompls.filter((x) => x.from === u.sk || x.to === u.sk).map((x) => store.del("kompl", x.sk)),
    ...songs.filter((x) => songOwner(x) === u.sk).map((x) => store.del("song", x.sk)),
    ...mine(stickers).map((x) => store.del("sticker", x.sk)),
    ...mine(feast).map((x) => store.del("feast", x.sk)),
    ...feast.filter((x) => x.uid !== u.sk && x.taker === u.sk).map(({ taker, takerName, done, ...x }) => store.put(x)),
    ...(u.pinKey ? [store.del("pin", u.pinKey)] : []),
    ...mine(photos).map((x) => store.del("photo", x.sk)),
    // Хлопки удалённого на чужих стикерах снимаем
    ...stickers.filter((x) => x.uid !== u.sk && (x.claps || []).includes(u.sk)).map((x) => store.put({ ...x, claps: x.claps.filter((c) => c !== u.sk) })),
    ...mine(subs).map((x) => store.del("sub", x.sk)), ...mine(creds).map((x) => store.del("cred", x.sk))]);
  await store.del("user", u.sk);
}

// Аккаунты, удалённые по решению организаторов: если такой есть в базе — удаляем при первом запросе к функции.
// Сверяем имя без учёта регистра и с заменой похожих кириллических букв на латинские. Выполняется один раз:
// отметка в config/purge, чтобы повторно одобренная заявка с тем же именем не удалилась снова.
const REMOVED_USERS = ["T-loo T-loo"];
const LOOKALIKE = { а: "a", в: "b", е: "e", ё: "e", к: "k", м: "m", н: "h", о: "o", р: "p", с: "c", т: "t", у: "y", х: "x" };
const foldName = (s) => String(s).toLowerCase().replace(/\s+/g, " ").trim().replace(/[авеёкмнорстух]/g, (c) => LOOKALIKE[c]);
let purgeChecked = false;
async function purgeRemoved() {
  if (purgeChecked) return;
  const mark = (await store.get("config", "purge")) || { pk: "config", sk: "purge", done: [] };
  const todo = REMOVED_USERS.filter((n) => !mark.done.includes(n));
  if (todo.length) {
    const users = await store.query("user");
    for (const n of todo) {
      for (const u of users.filter((x) => foldName(displayName(x)) === foldName(n) && !ADMINS.has(x.sk))) {
        await removeUser(u);
        console.log(`purged ${u.sk}`);
      }
      mark.done.push(n);
    }
    await store.put(mark);
  }
  purgeChecked = true;
}

/* ===== Ответы нейросети (вызывает GitHub Actions) ===== */
// Доступ — по общему секрету SANTA_SECRET. Наружу не уходят ни id пользователя, ни имя автора
// анонимного письма: письмо обозначается непрозрачным id, имя передаётся только у подписанных.
function requireSanta(req) {
  const a = Buffer.from(String(req.secret || "")), b = Buffer.from(SANTA_SECRET);
  if (!SANTA_SECRET || a.length !== b.length || !crypto.timingSafeEqual(a, b)) fail(403, "Нет доступа");
}
// Сообщение в общий чат от имени Деда Мороза (объявления; запускает workflow santa-chat.yml)
async function santaChat(req) {
  requireSanta(req);
  return chatSend({ sk: "santa", name: "Дед Мороз 🎅" }, { text: req.text });
}
// Ключи сервера для конвертов (см. seal.js): закрытый живёт только в базе
let santaKeys;
async function getSantaKeys() {
  if (santaKeys) return santaKeys;
  if (!(await store.get("config", "santakey"))) {
    const k = sealer.keygen();
    try { await store.put({ pk: "config", sk: "santakey", ...k }, { ifNotExists: true }); } catch (e) { if (e.code !== "EXISTS") throw e; }
  }
  santaKeys = await store.get("config", "santakey");
  return santaKeys;
}
const letterRef = (l) => crypto.createHmac("sha256", SANTA_SECRET).update("letter:" + l.sk).digest("hex").slice(0, 24);
// Дешёвая проверка для GitHub Actions: только число писем без ответа, без текстов.
// ready — у бота есть токен Claude: тогда отмечаем «за письмами заходят», и автор видит «Ожидаю ответа».
async function santaCount(req) {
  requireSanta(req);
  if (req.ready) await store.put({ pk: "config", sk: "santa", at: Date.now() });
  const all = await store.query("letter");
  return { total: all.length, waiting: all.filter((l) => !(l.ai && l.aiFor === letterHash(l))).length };
}
async function santaPending(req) {
  requireSanta(req);
  await store.put({ pk: "config", sk: "santa", at: Date.now() });
  const all = await store.query("letter");
  const todo = all.filter((l) => !(l.ai && l.aiFor === letterHash(l))).sort((a, b) => (a.at || 0) - (b.at || 0));
  const letters = todo.slice(0, Math.min(Number(req.limit) || 20, 50))
    .map((l) => ({ id: letterRef(l), hash: letterHash(l), text: l.text, name: letterName(l) }));
  if (!req.pubkey) return { total: all.length, letters };
  // Через GitHub (публичные логи) — только конверт, открыть который может тот, кто прислал pubkey.
  // Ответы он запечатает открытым ключом сервера (serverKey) и вернёт в santa.save как sealed.
  let sealed;
  try { sealed = sealer.seal({ letters }, req.pubkey); } catch { fail(400, "Неверный открытый ключ"); }
  return { total: all.length, waiting: letters.length, sealed, serverKey: (await getSantaKeys()).publicKey };
}
async function santaSave(req) {
  requireSanta(req);
  let replies = req.replies;
  if (req.sealed) {
    try { replies = sealer.open(req.sealed, (await getSantaKeys()).privateKey).replies; } catch { fail(400, "Не удалось открыть конверт с ответами"); }
  }
  const byRef = new Map((await store.query("letter")).map((l) => [letterRef(l), l]));
  let saved = 0;
  for (const r of (Array.isArray(replies) ? replies : []).slice(0, 50)) {
    const l = byRef.get(String(r.id));
    const text = String(r.reply || "").trim().slice(0, 3000);
    // Письмо могли изменить, пока нейросеть думала: такой ответ уже не подходит
    if (!l || r.hash !== letterHash(l) || text.length < 20) continue;
    await store.put({ ...l, ai: text, aiFor: r.hash, aiAt: Date.now() });
    saved++;
  }
  return { saved };
}

/* ===== Бюджет праздника ===== */
// Запись expense, sk = время + случайный хвост: { uid, name, amount (в копейках), text, at }.
// Траты видят все участники; изменить или удалить запись может её автор или администратор.
const BUDGET_MAX = 1_000_000 * 100; // 1 млн ₽ в копейках — защита от опечаток
const BUDGET_TEXT = 120;
const BUDGET_PER_USER = 100;
function cleanAmount(v) {
  const s = String(v ?? "").replace(/[\s\u00a0₽]|руб\.?/gi, "").replace(",", ".");
  if (!/^\d+(\.\d{1,2})?$/.test(s)) fail(400, "Укажите сумму числом, например 1500 или 349,90");
  const k = Math.round(Number(s) * 100);
  if (k <= 0) fail(400, "Сумма должна быть больше нуля");
  if (k > BUDGET_MAX) fail(400, "Слишком большая сумма — проверьте, нет ли опечатки");
  return k;
}
function cleanExpenseText(text) {
  const t = String(text || "").replace(/\s+/g, " ").trim();
  if (t.length < 2) fail(400, "Напишите, что купили");
  if (t.length > BUDGET_TEXT) fail(400, `Описание длиннее ${BUDGET_TEXT} символов`);
  return t;
}
async function budgetList(u) {
  const all = (await store.query("expense")).sort((a, b) => b.at - a.at);
  const admin = isAdmin(u);
  const people = new Map();
  for (const e of all) {
    const p = people.get(e.uid) || { name: e.name, sum: 0, count: 0, me: e.uid === u.sk };
    p.sum += e.amount; p.count++;
    people.set(e.uid, p);
  }
  return {
    items: all.map((e) => ({ id: e.sk, name: e.name, amount: e.amount, text: e.text, at: e.at,
      ...(e.uid === u.sk ? { mine: true } : {}), ...(e.uid === u.sk || admin ? { canEdit: true } : {}) })),
    total: all.reduce((s, e) => s + e.amount, 0),
    people: [...people.values()].sort((a, b) => b.sum - a.sum),
    maxText: BUDGET_TEXT,
  };
}
async function budgetAdd(u, req) {
  const amount = cleanAmount(req.amount), text = cleanExpenseText(req.text);
  const all = await store.query("expense");
  if (all.filter((e) => e.uid === u.sk).length >= BUDGET_PER_USER) fail(400, `Можно внести не больше ${BUDGET_PER_USER} трат`);
  const at = Date.now();
  await store.put({ pk: "expense", sk: `${String(at).padStart(13, "0")}-${crypto.randomBytes(3).toString("hex")}`,
    uid: u.sk, name: displayName(u), amount, text, at });
  return budgetList(u);
}
async function ownExpense(u, id) {
  const e = await store.get("expense", String(id || ""));
  if (!e) fail(404, "Запись не найдена");
  if (e.uid !== u.sk && !isAdmin(u)) fail(403, "Изменять можно только свои траты");
  return e;
}
async function budgetEdit(u, req) {
  const e = await ownExpense(u, req.id);
  await store.put({ ...e, amount: cleanAmount(req.amount), text: cleanExpenseText(req.text) });
  if (e.uid !== u.sk) console.log(`admin ${u.sk}: edited expense ${e.sk}`);
  return budgetList(u);
}
async function budgetDelete(u, { id }) {
  const e = await ownExpense(u, id);
  await store.del("expense", e.sk);
  if (e.uid !== u.sk) console.log(`admin ${u.sk}: deleted expense ${e.sk}`);
  return budgetList(u);
}

/* ===== Маршрутизация ===== */
async function route(req, ip) {
  const a = req.action;
  await purgeRemoved();
  if (a === "config") return { vapidPublicKey: (await getVapid()).publicKey, resultsAt: RESULTS_AT, now: now().getTime() };
  if (a === "register") return register(req, ip);
  if (a === "login") return login(req, ip);
  if (a === "passkey.loginOptions") return passkeyLoginOptions();
  if (a === "passkey.login") return passkeyLogin(req, ip);
  if (a === "santa.count") return santaCount(req);
  if (a === "santa.pending") return santaPending(req);
  if (a === "santa.save") return santaSave(req);
  if (a === "santa.chat") return santaChat(req);
  const u = await auth(req.token);
  switch (a) {
    case "me": return { user: publicUser(u) };
    case "logout": await store.del("session", String(req.token)); return { ok: true };
    case "setJoined": {
      const days = new Set(D.DAYS.map((d) => d.d));
      u.joined = [...new Set((req.joined || []).map(Number))].filter((n) => days.has(n));
      u.jv = D.DAY_MOVES_V;
      await store.put(u);
      return { user: publicUser(u) };
    }
    case "pin.change": return changePin(u, req, ip);
    case "admin.users": requireAdmin(u); return adminUsers();
    case "admin.resetPin": requireAdmin(u); return adminResetPin(u, req);
    case "admin.delete": requireAdmin(u); return adminDelete(u, req);
    case "admin.approve": requireAdmin(u); return adminApprove(u, req);
    case "admin.reject": requireAdmin(u); return adminReject(u, req);
    case "admin.dropRequest": requireAdmin(u); return adminDropRequest(u, req);
    case "vote.get": return voteGet(u);
    case "vote.set": return voteSet(u, req);
    case "oscar.get": return oscarGet(u);
    case "oscar.set": return oscarSet(u, req);
    case "darts.get": return dartsGet(u);
    case "darts.set": requireAdmin(u); return dartsSet(u, req);
    case "quiz.get": case "kino.get": return QUIZZES[a.split(".")[0]].get(u);
    case "quiz.start": case "kino.start": return QUIZZES[a.split(".")[0]].start(u, req);
    case "quiz.answer": case "kino.answer": return QUIZZES[a.split(".")[0]].answer(u, req);
    case "letter.get": return letterGet(u);
    case "letter.set": return letterSet(u, req);
    case "letter.delete": return letterDelete(u, req);
    case "board.list": return boardList(u);
    case "board.add": return boardAdd(u, req);
    case "board.edit": return boardEdit(u, req);
    case "board.delete": return boardDelete(u, req);
    case "board.clap": return boardClap(u, req);
    case "feast.get": return feastGet(u);
    case "feast.add": return feastAdd(u, req);
    case "feast.edit": return feastEdit(u, req);
    case "feast.delete": return feastDelete(u, req);
    case "feast.take": return feastTake(u, req);
    case "feast.drop": return feastDrop(u, req);
    case "feast.done": return feastDone(u, req);
    case "rhyme.get": return rhymeGet(u);
    case "rhyme.add": return rhymeAdd(u, req);
    case "rhyme.edit": return rhymeEdit(u, req);
    case "rhyme.delete": return rhymeDelete(u, req);
    case "kompl.get": return komplGet(u);
    case "kompl.draw": return komplDraw(u);
    case "kompl.send": return komplSend(u, req);
    case "kompl.delete": return komplDelete(u, req);
    case "song.list": return songList(u);
    case "song.lookup": return songLookup(req);
    case "song.add": case "song.set": return songAdd(u, req);
    case "song.delete": return songDelete(u, req);
    case "photo.list": return photoList(u, req);
    case "photo.upload": return photoUpload(u, req);
    case "photo.add": return photoAdd(u, req);
    case "photo.vote": return photoVote(u, req);
    case "photo.delete": return photoDelete(u, req);
    case "photo.thumb": return photoThumb(u, req);
    case "kids.list": return kidsList(u);
    case "kids.upload": return kidsUpload(u, req);
    case "kids.add": return kidsAdd(u, req);
    case "kids.delete": return kidsDelete(u, req);
    case "kids.guess": return kidsGuess(u, req);
    case "budget.list": return budgetList(u);
    case "budget.add": return budgetAdd(u, req);
    case "budget.edit": return budgetEdit(u, req);
    case "budget.delete": return budgetDelete(u, req);
    case "chat.list": return chatList(u, req);
    case "chat.send": return chatSend(u, req);
    case "chat.react": return chatReact(u, req);
    case "chat.delete": return chatDelete(u, req);
    case "push.subscribe": return pushSubscribe(u, req);
    case "push.unsubscribe": return pushUnsubscribe(u, req);
    case "passkey.options": return passkeyOptions(u);
    case "passkey.add": return passkeyAdd(u, req);
    case "passkey.remove": return passkeyRemove(u, req);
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
    const ip = event.requestContext?.identity?.sourceIp || event.headers?.["X-Real-Ip"] || "unknown";
    const res = await route(JSON.parse(body), String(ip));
    return { statusCode: 200, headers: HEADERS, body: JSON.stringify(res) };
  } catch (e) {
    if (!(e instanceof HttpError)) console.error(e);
    return { statusCode: e.status || 500, headers: HEADERS, body: JSON.stringify({ error: e instanceof HttpError ? e.message : "Ошибка сервера, попробуйте ещё раз" }) };
  }
};
module.exports._internal = { adminApprove, dailyPush, feastReminders, dayPushPayload, tally, presign };
