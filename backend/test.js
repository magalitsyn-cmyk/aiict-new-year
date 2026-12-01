"use strict";
// Проверка API на хранилище в памяти: node backend/test.js
const assert = require("assert");
const crypto = require("crypto");
process.env.NOW_OVERRIDE = "2026-12-10T09:00:00+03:00";
const { handler } = require("./index.js");
const store = require("./store.js");
const call = async (action, data = {}, ip = "1.1.1.1") => {
  const r = await handler({ httpMethod: "POST", body: JSON.stringify({ action, ...data }), requestContext: { identity: { sourceIp: ip } } });
  return { status: r.statusCode, ...JSON.parse(r.body) };
};
(async () => {
  let r = await call("register", { last: " иванов ", first: "иван", pin: "123456" });
  assert.equal(r.status, 200); assert.equal(r.user.name, "Иванов Иван");
  const ivan = r.token;
  r = await call("register", { last: "Иванов", first: "Иван", pin: "999999" });
  assert.equal(r.status, 409, "дубликат");
  r = await call("register", { last: "Новиков", first: "Пётр", pin: "1234" });
  assert.equal(r.status, 400, "новый PIN — 6 цифр");
  r = await call("register", { last: "Новиков", first: "Пётр", pin: "123456" });
  assert.equal(r.status, 422, "PIN занят");
  r = await call("login", { pin: "000000" });
  assert.equal(r.status, 403, "неверный PIN");
  r = await call("login", { pin: "123456" });
  assert.equal(r.status, 200, "вход со второго устройства только по PIN"); assert.notEqual(r.token, ivan);
  assert.equal(r.user.name, "Иванов Иван");
  const maria = (await call("register", { last: "Петрова", first: "Мария", pin: "432100" })).token;
  const oleg = (await call("register", { last: "Сидоров-Белый", first: "Олег", pin: "111111" })).token;
  r = await call("register", { last: "<script>", first: "x", pin: "123123" }); assert.equal(r.status, 400);

  // Старый аккаунт (до входа по одному PIN): находится по PIN-коду и попадает в индекс
  const salt = "00ff";
  await store.put({ pk: "user", sk: "старов|сергей", last: "Старов", first: "Сергей", salt,
    hash: crypto.scryptSync("4321", salt, 32).toString("hex"), joined: [] });
  r = await call("register", { last: "Новиков", first: "Пётр", pin: "432100" }); assert.equal(r.status, 422);
  r = await call("login", { pin: "4321" }); assert.equal(r.status, 200); assert.equal(r.user.name, "Старов Сергей");
  assert.ok((await store.get("user", "старов|сергей")).pinKey, "PIN старого аккаунта проиндексирован");
  r = await call("login", { pin: "4321" }); assert.equal(r.user.name, "Старов Сергей");

  // Перебор PIN-кодов с одного адреса ограничен
  for (let i = 0; i < 6; i++) await call("login", { pin: String(200000 + i) }, "6.6.6.6");
  r = await call("login", { pin: "123456" }, "6.6.6.6"); assert.equal(r.status, 200, "10 ошибок ещё не набрано");
  for (let i = 0; i < 4; i++) await call("login", { pin: String(300000 + i) }, "6.6.6.6");
  r = await call("login", { pin: "123456" }, "6.6.6.6"); assert.equal(r.status, 429, "блокировка после 10 ошибок");

  // Биометрия (WebAuthn): имитируем устройство с ключом ES256
  const ORIGIN = "http://localhost:8787";
  const dev = crypto.generateKeyPairSync("ec", { namedCurve: "P-256" });
  const authData = (count) => {
    const b = Buffer.alloc(37);
    crypto.createHash("sha256").update("localhost").digest().copy(b, 0);
    b[32] = 0x05; b.writeUInt32BE(count, 33);
    return b;
  };
  const cdj = (type, challenge, origin = ORIGIN) => Buffer.from(JSON.stringify({ type, challenge, origin }));
  r = await call("passkey.options", { token: maria }); assert.ok(r.challenge);
  const credId = crypto.randomBytes(16).toString("base64url");
  r = await call("passkey.add", { token: maria, id: credId, alg: -7,
    publicKey: dev.publicKey.export({ format: "der", type: "spki" }).toString("base64url"),
    clientDataJSON: cdj("webauthn.create", r.challenge).toString("base64url"), authenticatorData: authData(0).toString("base64url") });
  assert.equal(r.status, 200, "ключ добавлен");
  const assertion = async (count, origin) => {
    const { challenge } = await call("passkey.loginOptions");
    const cd = cdj("webauthn.get", challenge, origin), ad = authData(count);
    const sig = crypto.sign("sha256", Buffer.concat([ad, crypto.createHash("sha256").update(cd).digest()]), dev.privateKey);
    return call("passkey.login", { id: credId, clientDataJSON: cd.toString("base64url"),
      authenticatorData: ad.toString("base64url"), signature: sig.toString("base64url") });
  };
  r = await assertion(1); assert.equal(r.status, 200); assert.equal(r.user.name, "Петрова Мария");
  r = await assertion(1); assert.equal(r.status, 403, "повтор счётчика отклонён");
  r = await assertion(2, "https://evil.example"); assert.equal(r.status, 400, "чужой сайт отклонён");
  r = await call("passkey.remove", { token: maria, id: credId }); assert.equal(r.ok, true);
  r = await assertion(3); assert.equal(r.status, 404, "удалённый ключ не работает");

  // Голосование: тайное, можно менять
  r = await call("vote.get", { token: ivan });
  assert.equal(r.open, true); assert.equal(r.candidates.length, 3); assert.equal(r.results, undefined);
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

  // Плейлист
  r = await call("song.set", { token: ivan, title: "Jingle Bells", url: "https://youtube.com/watch?v=1" }); assert.equal(r.status, 400, "только Яндекс Музыка");
  r = await call("song.set", { token: ivan, title: "Jingle Bells", url: "https://music.yandex.ru/artist/123" }); assert.equal(r.status, 400, "не трек");
  r = await call("song.set", { token: ivan, title: "", url: "https://music.yandex.ru/album/1/track/2" }); assert.equal(r.status, 400, "без названия");
  r = await call("song.set", { token: ivan, title: "Frank Sinatra — Jingle Bells", url: "https://music.yandex.ru/album/4058886/track/33311009?utm_source=web&utm_medium=copy_link" });
  assert.equal(r.songs.length, 1); assert.equal(r.my.album, "4058886"); assert.equal(r.my.url, "https://music.yandex.ru/album/4058886/track/33311009");
  r = await call("song.set", { token: maria, title: "Дискотека Авария — Новогодняя", url: "https://music.yandex.com/track/555/" });
  assert.equal(r.songs.length, 2); assert.equal(r.my.album, null); assert.equal(r.songs[0].mine, false);
  r = await call("song.set", { token: ivan, title: "Mariah Carey — All I Want for Christmas Is You", url: "https://music.yandex.ru/album/1/track/2" });
  assert.equal(r.songs.length, 2, "одна песня на человека"); assert.equal(r.songs[0].name, "Иванов Иван", "порядок добавления сохраняется");
  r = await call("song.list", { token: oleg }); assert.equal(r.songs.length, 2); assert.equal(r.my, null);
  r = await call("song.delete", { token: maria }); assert.equal(r.songs.length, 1);

  // Чат
  await call("chat.send", { token: ivan, text: "Привет всем!" });
  await new Promise((r) => setTimeout(r, 5)); // разные миллисекунды — порядок сообщений однозначен
  await call("chat.send", { token: maria, text: "Привет, Иван!" });
  r = await call("chat.list", { token: oleg }); assert.equal(r.messages.length, 2); assert.equal(r.messages[1].name, "Петрова Мария");
  r = await call("chat.list", { token: oleg, after: r.messages[0].id }); assert.equal(r.messages.length, 1);
  r = await call("chat.list", { token: "bad" }); assert.equal(r.status, 401);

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
