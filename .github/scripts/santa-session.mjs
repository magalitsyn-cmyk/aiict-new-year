// Инструмент сессии Claude, которая пишет ответы Деда Мороза (см. tools/santa/INSTRUCTIONS.md).
// Запускается в контейнере сессии, не в GitHub Actions. Нужен gh с доступом к репозиторию.
//   node .github/scripts/santa-session.mjs fetch          — забрать письма без ответа (печатает их)
//   node .github/scripts/santa-session.mjs send FILE.json — отправить ответы [{ id, hash, reply }]
// Через GitHub ходит только шифротекст; закрытый ключ сессии и письма остаются в WORK.
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const require = createRequire(import.meta.url);
const sealer = require("../../backend/seal.js");
const REPO = process.env.SANTA_REPO || "magalitsyn-cmyk/aiict-new-year";
const REF = process.env.SANTA_REF || "main";
const WORK = process.env.SANTA_WORK || join(tmpdir(), "santa-work");
mkdirSync(WORK, { recursive: true, mode: 0o700 });

const gh = (...args) => execFileSync("gh", ["api", ...args], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const die = (msg) => { console.error(`ОШИБКА: ${msg}`); process.exit(1); };

// Запускает workflow и ждёт его завершения; возвращает лог единственной задачи
async function runWorkflow(file, inputs) {
  const since = Date.now() - 5000;
  const args = ["-X", "POST", `repos/${REPO}/actions/workflows/${file}/dispatches`, "-f", `ref=${REF}`];
  for (const [k, v] of Object.entries(inputs)) args.push("-f", `inputs[${k}]=${v}`);
  gh(...args);
  let run;
  for (let i = 0; i < 60; i++) { // до 10 минут
    await sleep(Number(process.env.SANTA_POLL_MS || 10000));
    const runs = JSON.parse(gh(`repos/${REPO}/actions/workflows/${file}/runs?event=workflow_dispatch&per_page=5`)).workflow_runs;
    run = runs.find((r) => Date.parse(r.created_at) >= since);
    if (run && run.status === "completed") break;
  }
  if (!run || run.status !== "completed") die(`${file} не завершился за 10 минут`);
  const jobs = JSON.parse(gh(`repos/${REPO}/actions/runs/${run.id}/jobs`)).jobs;
  const log = gh(`repos/${REPO}/actions/jobs/${jobs[0].id}/logs`);
  if (run.conclusion !== "success") {
    die(`${file}: ${run.conclusion}. ${log.split("\n").filter((l) => /error|ОШИБКА/i.test(l)).slice(0, 5).join(" | ")}`);
  }
  return log;
}
const value = (log, name) => (new RegExp(`${name}=(\\S+)`).exec(log) || [])[1];

const [cmd, file] = process.argv.slice(2);
if (cmd === "fetch") {
  const k = sealer.keygen();
  writeFileSync(join(WORK, "private.pem"), k.privateKey, { mode: 0o600 });
  const log = await runWorkflow("santa-data.yml", { pubkey: k.publicKey });
  const sealed = value(log, "SANTA_SEALED"), serverKey = value(log, "SANTA_SERVER_KEY");
  if (!sealed || !serverKey) die("в логе santa-data нет конверта");
  writeFileSync(join(WORK, "server.key"), serverKey);
  const { letters } = sealer.open(sealed, k.privateKey);
  writeFileSync(join(WORK, "letters.json"), JSON.stringify(letters, null, 2), { mode: 0o600 });
  console.log(`Писем в ящике: ${value(log, "SANTA_TOTAL")}, ждут ответа: ${letters.length}`);
  console.log(`Письма сохранены в ${join(WORK, "letters.json")}; ответы сложите в ${join(WORK, "replies.json")}`);
  for (const l of letters) {
    console.log(`\n=== id: ${l.id}\nhash: ${l.hash}\nимя: ${l.name || "без подписи"}\n<<<\n${l.text}\n>>>`);
  }
} else if (cmd === "send") {
  if (!file || !existsSync(file)) die("укажите JSON с ответами: [{ id, hash, reply }]");
  const keyFile = join(WORK, "server.key");
  if (!existsSync(keyFile)) die("сначала выполните fetch");
  const replies = JSON.parse(readFileSync(file, "utf8"));
  if (!Array.isArray(replies) || !replies.length) die("в файле нет ответов");
  for (const r of replies) if (!r.id || !r.hash || String(r.reply || "").trim().length < 20) die(`неполный ответ: ${r.id || "?"}`);
  // Вход workflow ограничен ~65 000 знаков: отправляем пачками
  let saved = 0;
  for (let i = 0; i < replies.length; i += 4) {
    const sealed = sealer.seal({ replies: replies.slice(i, i + 4) }, readFileSync(keyFile, "utf8").trim());
    if (sealed.length > 60000) die("конверт слишком большой — сократите ответы");
    const log = await runWorkflow("santa-post.yml", { sealed });
    saved += Number(value(log, "SANTA_SAVED") || 0);
  }
  console.log(`Сохранено ответов: ${saved} из ${replies.length}`);
} else die("команда: fetch или send FILE.json");
