"use strict";
// Проверка API на хранилище в памяти: node backend/test.js
const assert = require("assert");
process.env.NOW_OVERRIDE = "2026-12-10T09:00:00+03:00";
const { handler } = require("./index.js");
const call = async (action, data = {}) => {
  const r = await handler({ httpMethod: "POST", body: JSON.stringify({ action, ...data }) });
  return { status: r.statusCode, ...JSON.parse(r.body) };
};
(async () => {
  let r = await call("register", { last: " иванов ", first: "иван", pin: "1234" });
  assert.equal(r.status, 200); assert.equal(r.user.name, "Иванов Иван");
  const ivan = r.token;
  r = await call("register", { last: "Иванов", first: "Иван", pin: "9999" });
  assert.equal(r.status, 409, "дубликат");
  r = await call("login", { last: "ИВАНОВ", first: "Иван", pin: "0000" });
  assert.equal(r.status, 403, "неверный PIN");
  r = await call("login", { last: "Иванов", first: "Иван", pin: "1234" });
  assert.equal(r.status, 200, "вход со второго устройства"); assert.notEqual(r.token, ivan);
  const maria = (await call("register", { last: "Петрова", first: "Мария", pin: "4321" })).token;
  let oleg = (await call("register", { last: "Сидоров-Белый", first: "Олег", pin: "111111" })).token;
  r = await call("register", { last: "<script>", first: "x", pin: "1234" }); assert.equal(r.status, 400);

  // Голосование: тайное, можно менять
  r = await call("vote.get", { token: ivan });
  assert.equal(r.open, true); assert.equal(r.candidates.length, 2); assert.equal(r.results, undefined);
  const id = (name) => r.candidates.find((c) => c.name === name)?.id;
  const olegId = "сидоров-белый|олег", mariaId = "петрова|мария", ivanId = "иванов|иван";
  r = await call("vote.set", { token: ivan, dm: ivanId }); assert.equal(r.status, 400, "за себя нельзя");
  r = await call("vote.set", { token: ivan, dm: olegId, sn: mariaId }); assert.equal(r.my.dm, olegId);
  r = await call("vote.set", { token: ivan, dm: olegId, sn: null }); assert.equal(r.my.sn, null, "голос изменён");
  r = await call("vote.set", { token: maria, dm: ivanId, sn: null });
  r = await call("vote.set", { token: oleg, dm: ivanId, sn: mariaId });
  assert.equal(r.voters, 3); assert.equal(r.results, undefined, "итоги скрыты до оглашения");
  assert.ok(!JSON.stringify(r).includes('"dm":"' + ivanId + '","sn"') || r.my.dm === ivanId);

  // Ящик Деда Мороза
  r = await call("letter.set", { token: ivan, text: "Хочу больше снега", signed: false });
  assert.equal(r.count, 1); assert.equal(r.letters, undefined, "письма скрыты до финала");
  r = await call("letter.set", { token: ivan, text: "Хочу больше снега и GPU", signed: true }); assert.equal(r.count, 1);
  await call("letter.set", { token: maria, text: "Мира и добра всем" });
  r = await call("letter.get", { token: oleg }); assert.equal(r.my, null); assert.equal(r.count, 2);

  // Чат
  await call("chat.send", { token: ivan, text: "Привет всем!" });
  await call("chat.send", { token: maria, text: "Привет, Иван!" });
  r = await call("chat.list", { token: oleg }); assert.equal(r.messages.length, 2); assert.equal(r.messages[1].name, "Петрова Мария");
  r = await call("chat.list", { token: oleg, after: r.messages[0].id }); assert.equal(r.messages.length, 1);
  r = await call("chat.list", { token: "bad" }); assert.equal(r.status, 401);

  // Администратор: управление пользователями и сброс PIN
  r = await call("admin.users", { token: ivan }); assert.equal(r.status, 403, "не админ");
  r = await call("register", { last: "Галицын", first: "Максим", pin: "2026" });
  assert.equal(r.user.admin, true); const admin = r.token;
  r = await call("admin.users", { token: admin });
  assert.equal(r.users.length, 4); const iv = r.users.find((x) => x.id === ivanId);
  assert.equal(iv.voted, true); assert.equal(iv.letter, true);
  assert.ok(!JSON.stringify(r).match(/hash|salt|GPU|"dm"/), "админ не видит PIN, голоса и письма");
  for (let i = 0; i < 5; i++) await call("login", { last: "Петрова", first: "Мария", pin: "0000" });
  r = await call("login", { last: "Петрова", first: "Мария", pin: "4321" }); assert.equal(r.status, 429, "блокировка");
  r = await call("admin.users", { token: admin }); assert.equal(r.users.find((x) => x.id === mariaId).locked, true);
  r = await call("admin.unlock", { token: admin, id: mariaId }); assert.equal(r.ok, true);
  r = await call("login", { last: "Петрова", first: "Мария", pin: "4321" }); assert.equal(r.status, 200, "разблокирована");
  r = await call("admin.resetPin", { token: admin, id: olegId });
  assert.match(r.pin, /^\d{4}$/); const tmp = r.pin;
  r = await call("me", { token: oleg }); assert.equal(r.status, 401, "старые сессии завершены");
  r = await call("login", { last: "Сидоров-Белый", first: "Олег", pin: "111111" }); assert.equal(r.status, 403, "старый PIN не подходит");
  r = await call("login", { last: "Сидоров-Белый", first: "Олег", pin: tmp });
  assert.equal(r.status, 200); assert.equal(r.user.mustChange, true); oleg = r.token;
  r = await call("pin.change", { token: oleg, pin: "5555" }); assert.equal(r.user.mustChange, undefined);
  r = await call("pin.change", { token: oleg, old: "0000", pin: "6666" }); assert.equal(r.status, 403, "нужен текущий PIN");
  r = await call("pin.change", { token: oleg, old: "5555", pin: "6666" }); assert.equal(r.status, 200);
  r = await call("me", { token: oleg }); assert.equal(r.status, 200, "своя сессия жива после смены PIN");
  r = await call("admin.delete", { token: admin, id: "галицын|максим" }); assert.equal(r.status, 400, "себя нельзя");
  const tmpUser = (await call("register", { last: "Временный", first: "Тест", pin: "1234" })).token;
  await call("letter.set", { token: tmpUser, text: "удалить меня" });
  r = await call("admin.delete", { token: admin, id: "временный|тест" }); assert.equal(r.ok, true);
  r = await call("me", { token: tmpUser }); assert.equal(r.status, 401);
  r = await call("letter.get", { token: ivan }); assert.equal(r.count, 2, "письмо удалённого убрано");
  r = await call("admin.resetPin", { token: admin, id: "нет|такого" }); assert.equal(r.status, 404);

  // Push: подписка сохраняется, ключ VAPID создаётся сам
  r = await call("config"); assert.ok(r.vapidPublicKey.length > 60);

  // День оглашения
  process.env.NOW_OVERRIDE = "2026-12-23T00:00:01+03:00";
  r = await call("vote.get", { token: maria });
  assert.equal(r.open, false); assert.equal(r.results.dm[0].name, "Иванов Иван"); assert.equal(r.results.dm[0].votes, 2);
  assert.ok(!JSON.stringify(r.results).match(/voter|uid/), "в итогах нет информации о голосовавших");
  r = await call("vote.set", { token: maria, dm: olegId }); assert.equal(r.status, 403, "после оглашения менять нельзя");

  // Финал: ящик открыт
  process.env.NOW_OVERRIDE = "2026-12-29T09:00:00+03:00";
  r = await call("letter.get", { token: oleg });
  assert.equal(r.open, true); assert.equal(r.letters.length, 2);
  assert.ok(r.letters.some((l) => l.from === "Иванов Иван" && l.text.includes("GPU")));
  assert.ok(r.letters.some((l) => l.from === null && l.text.includes("Мира")), "анонимное письмо без имени");
  r = await call("letter.set", { token: oleg, text: "Поздно" }); assert.equal(r.status, 403);

  console.log("Все проверки API пройдены");
})().catch((e) => { console.error(e); process.exit(1); });
