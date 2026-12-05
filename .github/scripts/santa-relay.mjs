// Курьер писем Деда Мороза между сайтом и сессией Claude (см. tools/santa/INSTRUCTIONS.md).
// Репозиторий публичный: в лог и во входы workflow попадает только шифротекст (backend/seal.js).
//   node santa-relay.mjs data   — PUBKEY: открытый ключ сессии → печатает конверт с письмами и ключ сервера
//   node santa-relay.mjs count  — сколько писем ждёт ответа (только число)
//   node santa-relay.mjs post   — SEALED: конверт с ответами, запечатанный ключом сервера → сохраняет их
//   node santa-relay.mjs chat   — TEXT: сообщение в общий чат от имени Деда Мороза (объявление, не тайна)
import crypto from "node:crypto";

const { YC_SECRET_ACCESS_KEY, BUCKET = "aiict-new-year", API_URL = "", PUBKEY = "", SEALED = "", LIMIT = "8", TEXT = "" } = process.env;
const die = (msg) => { console.log(`::error::${msg}`); process.exit(1); };
if (!YC_SECRET_ACCESS_KEY) die("Нет секрета YC_SECRET_ACCESS_KEY: из него выводится ключ доступа к API");
const B64 = /^[A-Za-z0-9+/=]+$/;

// Тот же секрет, что deploy/backend.sh передаёт функции
const secret = crypto.createHash("sha256").update("aiict-santa:" + YC_SECRET_ACCESS_KEY.replace(/\s+/g, "")).digest("hex");

async function apiUrl() {
  if (API_URL) return API_URL;
  const r = await fetch(`https://${BUCKET}.website.yandexcloud.net/config.js`, { cache: "no-store" });
  const m = /AIICT_API\s*=\s*"([^"]+)"/.exec(await r.text());
  if (!m) die("Не удалось узнать адрес API из config.js сайта. Задайте переменную репозитория AIICT_API_URL");
  return m[1];
}
const API = await apiUrl();
async function call(action, data) {
  const r = await fetch(API, { method: "POST", headers: { "Content-Type": "text/plain" }, body: JSON.stringify({ action, secret, ...data }) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) die(`API ${action}: HTTP ${r.status} ${j.error || ""}`);
  return j;
}

const mode = process.argv[2];
if (mode === "data") {
  const pubkey = PUBKEY.replace(/\s+/g, "");
  if (!B64.test(pubkey)) die("PUBKEY — не base64");
  const r = await call("santa.pending", { pubkey, limit: Number(LIMIT) });
  console.log(`SANTA_TOTAL=${r.total}`);
  console.log(`SANTA_WAITING=${r.waiting}`);
  console.log(`SANTA_SERVER_KEY=${r.serverKey}`);
  console.log(`SANTA_SEALED=${r.sealed}`);
} else if (mode === "count") {
  // Только число писем без ответа (без текстов) — для звонка Деду Морозу (santa-bell.yml)
  const r = await call("santa.count", { ready: true });
  console.log(`Писем в ящике: ${r.total}, ждут ответа: ${r.waiting}`);
  if (process.env.GITHUB_OUTPUT) (await import("node:fs")).appendFileSync(process.env.GITHUB_OUTPUT, `waiting=${r.waiting}\n`);
} else if (mode === "post") {
  const sealed = SEALED.replace(/\s+/g, "");
  if (!B64.test(sealed)) die("SEALED — не base64");
  const r = await call("santa.save", { sealed });
  console.log(`SANTA_SAVED=${r.saved}`);
} else if (mode === "chat") {
  const text = TEXT.replace(/\\n/g, "\n").trim();
  if (!text) die("TEXT — пустое сообщение");
  const r = await call("santa.chat", { text });
  console.log(`SANTA_CHAT=${r.message.id}`);
} else die("Режим: data, count, post или chat");
