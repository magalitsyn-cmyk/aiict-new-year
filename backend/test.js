"use strict";
// Проверка API на хранилище в памяти: node backend/test.js
const assert = require("assert");
const crypto = require("crypto");
process.env.NOW_OVERRIDE = "2026-12-10T09:00:00+03:00";
process.env.SANTA_SECRET = "test-santa-secret";
const { handler, _internal } = require("./index.js");
const store = require("./store.js");
const raw = async (action, data = {}, ip = "1.1.1.1") => {
  const r = await handler({ httpMethod: "POST", body: JSON.stringify({ action, ...data }), requestContext: { identity: { sourceIp: ip } } });
  return { status: r.statusCode, ...JSON.parse(r.body) };
};
// Регистрация в проверках ниже: заявка сразу одобряется и человек входит по своему PIN-коду
const call = async (action, data = {}, ip) => {
  const r = await raw(action, data, ip);
  if (action !== "register" || !r.pending) return r;
  for (const p of await store.query("pending")) if (p.status === "pending") await _internal.adminApprove({ sk: "test" }, { id: p.sk });
  return raw("login", { pin: data.pin }, ip);
};
(async () => {
  // Аккаунт из списка удалённых организаторами исчезает при первом запросе, вместе с результатом викторины
  await store.put({ pk: "user", sk: "t-loo|t-loo", last: "T-loo", first: "Т-loo", salt: "00", hash: "00", joined: [] });
  await store.put({ pk: "kino", sk: "t-loo|t-loo", done: true, score: 10, ms: 72800, qs: [], answers: [] });
  await raw("config");
  assert.equal(await store.get("user", "t-loo|t-loo"), null, "удалённый организаторами аккаунт убран");
  assert.equal(await store.get("kino", "t-loo|t-loo"), null, "его результат викторины убран");
  assert.deepEqual((await store.get("config", "purge")).done, ["T-loo T-loo"]);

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
  let oleg = (await call("register", { last: "Сидоров-Белый", first: "Олег", pin: "111111" })).token;
  r = await call("register", { last: "<script>", first: "x", pin: "123123" }); assert.equal(r.status, 400);

  // Push-подписка: настройка «о чате» хранится на сервере и не сбрасывается повторной привязкой
  const psub = { endpoint: "https://push.example/abc", keys: { p256dh: "x", auth: "y" } };
  r = await call("push.subscribe", { token: ivan, sub: psub, chat: true }); assert.equal(r.chat, true);
  r = await call("push.subscribe", { token: ivan, sub: psub }); assert.equal(r.chat, true, "привязка без chat сохраняет настройку");
  r = await call("push.subscribe", { token: maria, sub: psub }); assert.equal(r.chat, false, "чужая настройка не наследуется");
  r = await call("push.subscribe", { token: ivan, sub: psub, chat: false }); assert.equal(r.chat, false);
  await call("push.unsubscribe", { token: ivan, endpoint: psub.endpoint });

  // Чат: удалить можно только своё сообщение, остальные узнают об удалении при опросе
  const cm1 = (await call("chat.send", { token: ivan, text: "дубль" })).message.id;
  const cm2 = (await call("chat.send", { token: ivan, text: "дубль" })).message.id;
  const cAfter = (await call("chat.list", { token: maria })).rx;
  r = await call("chat.delete", { token: maria, id: cm2 }); assert.equal(r.status, 403, "чужое сообщение не удалить");
  r = await call("chat.delete", { token: ivan, id: cm2 }); assert.equal(r.status, 200);
  r = await call("chat.list", { token: maria });
  assert.ok(r.messages.some((m) => m.id === cm1) && !r.messages.some((m) => m.id === cm2), "удалённого нет в ленте");
  r = await call("chat.list", { token: maria, after: cm2, rxAfter: cAfter });
  assert.ok(r.reactions[cm2]?.deleted, "клиенты узнают об удалении");
  r = await call("chat.react", { token: maria, id: cm2, emoji: "👍" }); assert.equal(r.status, 404);
  r = await call("chat.delete", { token: ivan, id: cm1 }); assert.equal(r.status, 200);

  // Бюджет: траты видят все, общая сумма, правка и удаление — только своих
  r = await call("budget.add", { token: ivan, amount: "1 500,50", text: "  Мандарины   и конфеты " });
  assert.equal(r.status, 200); assert.equal(r.total, 150050); assert.equal(r.items[0].text, "Мандарины и конфеты");
  await new Promise((ok) => setTimeout(ok, 5)); // траты сортируются по времени: в одну миллисекунду порядок случаен
  r = await call("budget.add", { token: maria, amount: 300, text: "Гирлянда" });
  assert.equal(r.total, 180050); assert.equal(r.items[0].name, "Петрова Мария"); assert.ok(r.items[0].mine && !r.items[1].mine);
  assert.deepEqual(r.people.map((p) => [p.name, p.sum]), [["Иванов Иван", 150050], ["Петрова Мария", 30000]]);
  for (const bad of ["", "abc", "0", "-5", "1.234", "2000000"]) {
    r = await call("budget.add", { token: maria, amount: bad, text: "Ёлка" }); assert.equal(r.status, 400, `сумма «${bad}»`);
  }
  r = await call("budget.add", { token: maria, amount: 10, text: "" }); assert.equal(r.status, 400, "без описания");
  r = await call("budget.list", { token: oleg });
  assert.equal(r.items.length, 2); assert.equal(r.total, 180050); assert.ok(r.items.every((e) => !e.canEdit), "чужие траты не править");
  const bIvan = r.items.find((e) => e.name === "Иванов Иван").id;
  r = await call("budget.edit", { token: maria, id: bIvan, amount: 1, text: "Взлом" }); assert.equal(r.status, 403);
  r = await call("budget.delete", { token: oleg, id: bIvan }); assert.equal(r.status, 403);
  r = await call("budget.edit", { token: ivan, id: bIvan, amount: "1000", text: "Мандарины" }); assert.equal(r.total, 130000);
  r = await call("budget.delete", { token: ivan, id: bIvan }); assert.equal(r.total, 30000); assert.equal(r.people.length, 1);
  r = await call("budget.delete", { token: ivan, id: bIvan }); assert.equal(r.status, 404);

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
  r = await call("letter.set", { token: ivan, id: r.my.id, text: "Хочу больше снега и GPU", signed: true }); assert.equal(r.count, 1, "правка по id не создаёт второе письмо");
  assert.ok(r.my.reply.includes("Иван") && r.my.reply.includes("Дед Мороз"), "Дед Мороз сразу отвечает по имени");
  assert.equal((await call("letter.get", { token: ivan })).my.reply, r.my.reply, "ответ стабильный");
  r = await call("letter.set", { token: oleg, text: "Хочу отпуск", signed: false });
  assert.ok(!r.my.reply.includes("Олег"), "анонимному письму — без имени"); assert.ok(/отпуск|отдых/i.test(r.my.reply), "ответ по теме");
  await call("letter.delete", { token: oleg });
  await call("letter.set", { token: maria, text: "Мира и добра всем" });
  r = await call("letter.get", { token: oleg }); assert.equal(r.my, null); assert.deepEqual(r.mine, []); assert.equal(r.count, 2);
  // Несколько писем: второе письмо — отдельное, со своим ответом; удаляется по id; чужое не трогается
  r = await call("letter.set", { token: oleg, text: "Хочу на море" });
  r = await call("letter.set", { token: oleg, text: "А ещё хочу снеговика" });
  assert.equal(r.mine.length, 2); assert.equal(r.count, 4); assert.ok(r.mine.every((l) => l.reply), "у каждого письма свой ответ");
  assert.equal(r.my.text, "А ещё хочу снеговика", "my — последнее письмо");
  const mariaId0 = (await call("letter.get", { token: maria })).my.id;
  r = await call("letter.set", { token: oleg, id: mariaId0, text: "чужое" }); assert.equal(r.status, 404, "чужое письмо не правится");
  r = await call("letter.delete", { token: oleg, id: mariaId0 }); assert.equal(r.status, 404, "чужое письмо не удаляется");
  for (const l of (await call("letter.get", { token: oleg })).mine) await call("letter.delete", { token: oleg, id: l.id });
  r = await call("letter.get", { token: oleg }); assert.equal(r.mine.length, 0); assert.equal(r.count, 2);

  // Ответы нейросети: GitHub Actions забирает письма и возвращает ответы по секрету
  r = await call("santa.pending", { secret: "wrong" }); assert.equal(r.status, 403, "без секрета нельзя");
  r = await call("santa.count", { secret: "wrong" }); assert.equal(r.status, 403);
  r = await call("santa.count", { secret: "test-santa-secret" });
  assert.equal(r.waiting, 2); assert.equal(r.total, 2); assert.ok(!JSON.stringify(r).includes("GPU"), "в счётчике нет текстов");
  r = await call("santa.pending", { secret: "test-santa-secret" });
  assert.equal(r.letters.length, 2);
  assert.ok(!JSON.stringify(r).includes("Петрова") && !JSON.stringify(r).includes("|"), "наружу не уходят id и имя анонима");
  const ivanL = r.letters.find((l) => l.text.includes("GPU")), mariaL = r.letters.find((l) => l.text.includes("Мира"));
  assert.equal(ivanL.name, "Иван"); assert.equal(mariaL.name, null);
  r = await call("letter.get", { token: maria });
  assert.equal(r.my.pending, true, "пока нейросеть думает — «пишет ответ»"); assert.equal(r.my.reply, null);
  r = await call("santa.save", { secret: "test-santa-secret", replies: [{ id: mariaL.id, hash: "old", reply: "Здравствуй! Это устаревший ответ на старое письмо" }] });
  assert.equal(r.saved, 0, "ответ на изменённое письмо не сохраняется");
  const aiText = "Здравствуй, таинственная душа! Мира и добра пришлю целый мешок.\n\nТвой Дед Мороз 🎅";
  r = await call("santa.save", { secret: "test-santa-secret", replies: [{ id: mariaL.id, hash: mariaL.hash, reply: aiText }] });
  assert.equal(r.saved, 1);
  r = await call("letter.get", { token: maria }); assert.equal(r.my.reply, aiText); assert.equal(r.my.by, "ai");
  const mId = r.my.id;
  r = await call("letter.set", { token: maria, id: mId, text: "Мира и добра всем" }); assert.equal(r.my.reply, aiText, "пересохранение без правок не теряет ответ");
  r = await call("letter.set", { token: maria, id: mId, text: "Мира, добра и снега всем" }); assert.equal(r.my.pending, true, "письмо изменилось — новый ответ");
  r = await call("santa.pending", { secret: "test-santa-secret" }); assert.equal(r.letters.length, 2);
  r = await call("letter.set", { token: maria, id: mId, text: "Мира и добра всем" }); assert.equal(r.my.reply, aiText, "вернули текст — вернулся ответ");
  r = await call("santa.pending", { secret: "test-santa-secret" }); assert.equal(r.letters.length, 1, "ждёт ответа только письмо Ивана");

  // Конверты: через публичный GitHub письма и ответы ходят только шифротекстом
  const sealer = require("./seal.js");
  const sess = sealer.keygen();
  r = await call("santa.pending", { secret: "test-santa-secret", pubkey: sess.publicKey });
  assert.equal(r.letters, undefined, "без открытого текста"); assert.ok(!JSON.stringify(r).includes("GPU"));
  const opened = sealer.open(r.sealed, sess.privateKey).letters;
  assert.equal(opened.length, 1); assert.ok(opened[0].text.includes("GPU"));
  r = await call("santa.pending", { secret: "test-santa-secret", pubkey: "bm90LWEta2V5" }); assert.equal(r.status, 400);
  const env = sealer.seal({ replies: [{ id: opened[0].id, hash: opened[0].hash, reply: "Здравствуй, Иван! Видеокарту везут олени.\n\nТвой Дед Мороз 🎅" }] }, (await call("santa.pending", { secret: "test-santa-secret", pubkey: sess.publicKey })).serverKey);
  r = await call("santa.save", { secret: "test-santa-secret", sealed: "e30=" }); assert.equal(r.status, 400, "битый конверт");
  r = await call("santa.save", { secret: "test-santa-secret", sealed: env }); assert.equal(r.saved, 1);
  r = await call("letter.get", { token: ivan }); assert.ok(r.my.reply.includes("Видеокарту везут олени"));

  // Плейлист: API Яндекс Музыки подменяем
  const realFetch = global.fetch;
  global.fetch = async (u) => {
    const id = String(u).match(/\/tracks\/(\d+)$/)?.[1];
    const al = String(u).match(/\/albums\/(\d+)\/with-tracks$/)?.[1];
    const tr = (id, title) => ({ id, title, artists: [{ name: "Дед Мороз" }], albums: [{ id: Number(al) }] });
    if (al === "13049093") return { ok: true, json: async () => ({ result: { title: "Новый год", volumes: [[tr(9001, "Новый год")]] } }) };
    if (al === "500") return { ok: true, json: async () => ({ result: { title: "Сборник", volumes: [[tr(1, "Ёлочка"), tr(2, "Снежинка")], [tr(3, "Новый год")]] } }) };
    if (id === "777") return { ok: true, json: async () => ({ result: [{ id: 777, title: "Last Christmas", version: "Remastered", artists: [{ name: "Wham!" }], albums: [{ id: 4242 }] }] }) };
    return { ok: false, status: 404, json: async () => ({}) };
  };
  r = await call("song.lookup", { token: oleg, url: "https://music.yandex.ru/track/777?utm_source=x" });
  assert.equal(r.title, "Wham! — Last Christmas (Remastered)"); assert.equal(r.album, "4242");
  r = await call("song.lookup", { token: oleg, url: "https://music.yandex.ru/track/1" }); assert.equal(r.status, 404);
  r = await call("song.add", { token: oleg, url: "https://music.yandex.ru/track/777" });
  const mineOf = (r) => r.songs.filter((x) => x.mine);
  assert.equal(mineOf(r)[0].title, "Wham! — Last Christmas (Remastered)", "название подтянулось"); assert.equal(mineOf(r)[0].album, "4242", "альбом подтянулся");
  r = await call("song.add", { token: oleg, url: "https://music.yandex.ru/track/1" }); assert.equal(r.status, 400, "без названия и без ответа API");
  // Ссылка на альбом-сингл и на сборник
  r = await call("song.lookup", { token: oleg, url: "https://music.yandex.ru/album/13049093?utm_source=web&utm_medium=copy_link" });
  assert.equal(r.track, "9001"); assert.equal(r.title, "Дед Мороз — Новый год");
  r = await call("song.add", { token: oleg, title: "Мой Новый год", url: "https://music.yandex.ru/album/13049093?utm_source=web&utm_medium=copy_link" });
  assert.equal(r.myCount, 2, "много песен у одного человека");
  assert.equal(mineOf(r)[1].url, "https://music.yandex.ru/album/13049093/track/9001"); assert.equal(mineOf(r)[1].title, "Мой Новый год", "своё название сохраняется");
  r = await call("song.add", { token: oleg, url: "https://music.yandex.ru/album/500" }); assert.equal(r.status, 400, "сборник без названия");
  assert.ok(r.error.includes("Сборник"));
  r = await call("song.add", { token: oleg, title: "снежинка", url: "https://music.yandex.ru/album/500" }); assert.equal(mineOf(r)[2].track, "2", "песня по названию");
  r = await call("song.add", { token: oleg, title: "Метель", url: "https://music.yandex.ru/album/404" }); assert.equal(r.status, 400, "альбом не найден");
  for (const s of mineOf(await call("song.list", { token: oleg }))) await call("song.delete", { token: oleg, id: s.id });
  global.fetch = realFetch;
  r = await call("song.add", { token: ivan, title: "Jingle Bells", url: "https://youtube.com/watch?v=1" }); assert.equal(r.status, 400, "только Яндекс Музыка");
  r = await call("song.add", { token: ivan, title: "Jingle Bells", url: "https://music.yandex.ru/artist/123" }); assert.equal(r.status, 400, "не трек");
  r = await call("song.add", { token: ivan, title: "", url: "https://music.yandex.ru/album/1/track/2" }); assert.equal(r.status, 400, "без названия");
  r = await call("song.add", { token: ivan, title: "Frank Sinatra — Jingle Bells", url: "https://music.yandex.ru/album/4058886/track/33311009?utm_source=web&utm_medium=copy_link" });
  assert.equal(r.songs.length, 1); assert.equal(r.songs[0].url, "https://music.yandex.ru/album/4058886/track/33311009");
  await new Promise((r) => setTimeout(r, 2));
  r = await call("song.add", { token: maria, title: "Дискотека Авария — Новогодняя", url: "https://music.yandex.com/track/555/" });
  assert.equal(r.songs.length, 2); assert.equal(r.songs[1].album, null); assert.equal(r.songs[0].mine, false); assert.equal(r.songs[0].canDelete, false);
  await new Promise((r) => setTimeout(r, 2));
  r = await call("song.add", { token: ivan, title: "Mariah Carey — All I Want for Christmas Is You", url: "https://music.yandex.ru/album/1/track/2" });
  assert.equal(r.songs.length, 3); assert.equal(r.myCount, 2); assert.equal(r.songs[0].name, "Иванов Иван", "порядок добавления сохраняется");
  r = await call("song.add", { token: maria, title: "Повтор", url: "https://music.yandex.ru/album/1/track/2" }); assert.equal(r.status, 409, "дубликат");
  const ivanSong = r.songs?.[0]?.id || (await call("song.list", { token: maria })).songs[0].id;
  r = await call("song.delete", { token: maria, id: ivanSong }); assert.equal(r.status, 403, "чужую нельзя");
  // Старая запись (одна песня на человека, sk = id пользователя) продолжает работать
  await store.put({ pk: "song", sk: olegId, name: "Сидоров-Белый Олег", title: "Старая песня", album: "9", track: "99", at: 1 });
  r = await call("song.list", { token: oleg }); assert.equal(r.songs.length, 4); assert.equal(r.songs[0].mine, true); assert.equal(r.songs[0].title, "Старая песня");
  r = await call("song.delete", { token: oleg, id: olegId }); assert.equal(r.songs.length, 3);
  r = await call("song.list", { token: maria });
  r = await call("song.delete", { token: maria, id: r.songs.find((x) => x.mine).id }); assert.equal(r.songs.length, 2);

  // Зависший или упавший push-сервис не превращает отправку в чат в «ошибку сервера»
  {
    const webpush = require("web-push");
    const orig = webpush.sendNotification;
    await call("push.subscribe", { token: maria, sub: { endpoint: "https://push.example/slow", keys: { p256dh: "x", auth: "y" } }, chat: true });
    webpush.sendNotification = () => new Promise(() => {});
    const t0 = Date.now();
    r = await call("chat.send", { token: ivan, text: "проверка push" });
    assert.equal(r.status, 200, "зависший push"); assert.ok(Date.now() - t0 < 6000, "ответ не ждёт push дольше срока");
    webpush.sendNotification = () => Promise.reject(Object.assign(new Error("boom"), { statusCode: 500 }));
    r = await call("chat.send", { token: ivan, text: "проверка push 2" }); assert.equal(r.status, 200, "упавший push");
    webpush.sendNotification = orig;
    await call("push.unsubscribe", { token: maria, endpoint: "https://push.example/slow" });
    for (const m of (await call("chat.list", { token: ivan })).messages) await call("chat.delete", { token: ivan, id: m.id });
  }

  // Чат
  await call("chat.send", { token: ivan, text: "Привет всем!" });
  await new Promise((r) => setTimeout(r, 5)); // разные миллисекунды — порядок сообщений однозначен
  await call("chat.send", { token: maria, text: "Привет, Иван!" });
  r = await call("chat.list", { token: oleg }); assert.equal(r.messages.length, 2); assert.equal(r.messages[1].name, "Петрова Мария");
  r = await call("chat.list", { token: oleg, after: r.messages[0].id }); assert.equal(r.messages.length, 1);
  r = await call("chat.list", { token: "bad" }); assert.equal(r.status, 401);
  // Ответы и реакции
  const first = r0 => r0.messages[0];
  r = await call("chat.list", { token: oleg }); const m1 = first(r), rx0 = r.rx, lastId = r.messages[1].id;
  await new Promise((r) => setTimeout(r, 5));
  r = await call("chat.send", { token: oleg, text: "Ответ", replyTo: m1.id });
  assert.equal(r.message.reply.name, "Иванов Иван"); assert.equal(r.message.reply.text, "Привет всем!");
  r = await call("chat.send", { token: oleg, text: "x", replyTo: "нет" }); assert.equal(r.status, 404);
  for (const bad of ["a", "👍👍x", "<b>", "1", "", "🎄".repeat(9)]) {
    r = await call("chat.react", { token: oleg, id: m1.id, emoji: bad }); assert.equal(r.status, 400, "не смайлик: " + bad);
  }
  for (const ok of ["💩", "🧑‍🎄", "🇷🇺", "❤️‍🔥"]) {
    r = await call("chat.react", { token: oleg, id: lastId, emoji: ok }); assert.equal(r.status, 200, "смайлик: " + ok);
  }
  r = await call("chat.react", { token: oleg, id: m1.id, emoji: "👍" }); assert.deepEqual(r.reactions[0].names, ["Сидоров-Белый Олег"]);
  r = await call("chat.react", { token: maria, id: m1.id, emoji: "👍" }); assert.equal(r.reactions[0].uids.length, 2);
  r = await call("chat.list", { token: ivan, after: lastId, rxAfter: rx0 });
  assert.equal(r.messages.length, 1); assert.equal(r.reactions[m1.id].list[0].uids.length, 2, "реакции на старое сообщение приходят при опросе");
  const rx1 = r.rx;
  r = await call("chat.react", { token: oleg, id: m1.id, emoji: "👍" }); assert.equal(r.reactions[0].uids.length, 1, "повтор снимает реакцию");
  r = await call("chat.list", { token: ivan, after: lastId, rxAfter: rx1 }); assert.equal(r.reactions[m1.id].list[0].uids[0], mariaId);
  r = await call("chat.react", { token: maria, id: m1.id, emoji: "👍" }); assert.deepEqual(r.reactions, [], "последняя реакция снята");
  r = await call("chat.list", { token: ivan, after: lastId, rxAfter: rx1 }); assert.deepEqual(r.reactions[m1.id], { v: 4, list: [] });
  r = await call("chat.list", { token: ivan }); assert.deepEqual(r.messages[0].reactions, []); assert.equal(r.messages[0].rv, 4); assert.ok(r.rx);

  // Администратор: управление пользователями и сброс PIN (свой IP, чтобы не упереться в ограничение попыток)
  const ac = (action, data) => call(action, data, "2.2.2.2");
  r = await ac("admin.users", { token: ivan }); assert.equal(r.status, 403, "не админ");
  r = await ac("register", { last: "Галицын", first: "Максим", pin: "202612" });
  assert.equal(r.user.admin, true); const admin = r.token;
  // Сообщение Деда Мороза в общий чат — только по секрету
  r = await call("santa.chat", { secret: "wrong", text: "Привет!" }); assert.equal(r.status, 403);
  r = await call("santa.chat", { secret: "test-santa-secret", text: "Друзья, сегодня мандарины 🍊" });
  assert.equal(r.message.name, "Дед Мороз 🎅"); assert.equal(r.message.uid, "santa");
  r = await call("chat.list", { token: ivan }); assert.ok(r.messages.some((m) => m.uid === "santa" && m.text.includes("мандарины")));
  for (const m of r.messages.filter((m) => m.uid === "santa")) await call("chat.delete", { token: admin, id: m.id });
  r = await ac("admin.users", { token: admin });
  assert.equal(r.users.length, 5); const iv = r.users.find((x) => x.id === ivanId);
  assert.equal(iv.voted, true); assert.equal(iv.letter, true);
  assert.ok(!JSON.stringify(r).match(/hash|salt|pinKey|GPU|"dm"/), "админ не видит PIN, голоса и письма");
  r = await ac("admin.resetPin", { token: admin, id: olegId });
  assert.match(r.pin, /^\d{6}$/); const tmp = r.pin;
  r = await ac("me", { token: oleg }); assert.equal(r.status, 401, "старые сессии завершены");
  r = await ac("login", { pin: "111111" }); assert.equal(r.status, 403, "старый PIN не подходит");
  r = await ac("login", { pin: tmp });
  assert.equal(r.status, 200); assert.equal(r.user.name, "Сидоров-Белый Олег"); assert.equal(r.user.mustChange, true); oleg = r.token;
  r = await ac("pin.change", { token: oleg, pin: "5555" }); assert.equal(r.status, 400, "новый PIN — 6 цифр");
  r = await ac("pin.change", { token: oleg, pin: "123456" }); assert.equal(r.status, 422, "PIN Ивана занят");
  r = await ac("pin.change", { token: oleg, pin: "555555" }); assert.equal(r.user.mustChange, undefined);
  r = await ac("login", { pin: tmp }); assert.equal(r.status, 403, "временный PIN больше не действует");
  r = await ac("pin.change", { token: oleg, old: "000000", pin: "666666" }); assert.equal(r.status, 403, "нужен текущий PIN");
  r = await ac("pin.change", { token: oleg, old: "555555", pin: "666666" }); assert.equal(r.status, 200);
  r = await ac("login", { pin: "555555" }); assert.equal(r.status, 403, "прежний PIN освобождён из индекса");
  r = await ac("login", { pin: "666666" }); assert.equal(r.user.name, "Сидоров-Белый Олег");
  r = await ac("me", { token: oleg }); assert.equal(r.status, 200, "своя сессия жива после смены PIN");
  // Сброс PIN старого аккаунта (ещё без индекса)
  await store.put({ pk: "user", sk: "древний|аккаунт", last: "Древний", first: "Аккаунт", salt,
    hash: crypto.scryptSync("7777", salt, 32).toString("hex"), joined: [] });
  r = await ac("admin.resetPin", { token: admin, id: "древний|аккаунт" });
  r = await ac("login", { pin: r.pin }); assert.equal(r.user.name, "Древний Аккаунт");
  r = await ac("login", { pin: "7777" }); assert.equal(r.status, 403);
  r = await ac("admin.delete", { token: admin, id: "галицын|максим" }); assert.equal(r.status, 400, "себя нельзя");
  const tmpUser = (await ac("register", { last: "Временный", first: "Тест", pin: "909090" })).token;
  await ac("letter.set", { token: tmpUser, text: "удалить меня" });
  await ac("letter.set", { token: tmpUser, text: "и это письмо тоже" });
  const songs0 = (await call("song.list", { token: ivan })).songs.length;
  r = await ac("song.add", { token: tmpUser, title: "Тест — Песня", url: "https://music.yandex.ru/album/1/track/3" }); assert.equal(r.songs.length, songs0 + 1);
  r = await ac("song.add", { token: tmpUser, title: "Тест — Песня 2", url: "https://music.yandex.ru/album/1/track/4" }); assert.equal(r.songs.length, songs0 + 2);
  r = await ac("song.list", { token: admin }); assert.ok(r.songs.every((x) => x.canDelete), "админ может удалять любые");
  r = await ac("admin.delete", { token: admin, id: "временный|тест" }); assert.equal(r.ok, true);
  r = await ac("me", { token: tmpUser }); assert.equal(r.status, 401);
  r = await ac("letter.get", { token: ivan }); assert.equal(r.count, 2, "письмо удалённого убрано");
  r = await ac("song.list", { token: ivan }); assert.equal(r.songs.length, songs0, "песня удалённого убрана");
  r = await ac("register", { last: "Новый", first: "Тест", pin: "909090" }); assert.equal(r.status, 200, "PIN удалённого освобождён");
  r = await ac("admin.resetPin", { token: admin, id: "нет|такого" }); assert.equal(r.status, 404);

  // Регистрация через одобрение администратора
  r = await raw("register", { last: "Заявкин", first: "Пётр", pin: "717171" }, "3.3.3.3");
  assert.equal(r.pending, true); assert.equal(r.token, undefined, "до одобрения входа нет");
  r = await raw("register", { last: "Заявкин", first: "Пётр", pin: "727272" }, "3.3.3.3"); assert.equal(r.status, 409, "заявка уже подана");
  r = await raw("register", { last: "Другой", first: "Человек", pin: "717171" }, "3.3.3.3"); assert.equal(r.status, 422, "PIN из заявки занят");
  r = await raw("login", { pin: "717171" }, "3.3.3.3"); assert.equal(r.status, 403); assert.match(r.error, /не одобрена/);
  r = await raw("admin.users", { token: ivan }); assert.equal(r.status, 403);
  r = await raw("admin.approve", { token: ivan, id: "заявкин|петр" }); assert.equal(r.status, 403, "одобряет только администратор");
  r = await ac("admin.users", { token: admin });
  assert.deepEqual(r.pending.map((x) => x.name), ["Заявкин Пётр"]); assert.ok(!r.users.some((x) => x.id === "заявкин|петр"));
  assert.ok(!JSON.stringify(r.pending).match(/hash|salt|pinKey/));
  r = await ac("admin.reject", { token: admin, id: "заявкин|петр", reason: "  Не  сотрудник Центра " }); assert.equal(r.ok, true);
  r = await raw("login", { pin: "717171" }, "3.3.3.3"); assert.equal(r.status, 403); assert.match(r.error, /отклонил.*Причина: Не сотрудник Центра/);
  r = await ac("admin.users", { token: admin }); assert.equal(r.pending.length, 0); assert.equal(r.rejected[0].reason, "Не сотрудник Центра");
  // Повторная заявка после отказа — снова на рассмотрении; одобренный входит со своим PIN-кодом
  r = await raw("register", { last: "Заявкин", first: "Пётр", pin: "717171" }, "3.3.3.3"); assert.equal(r.pending, true);
  r = await ac("admin.users", { token: admin }); assert.equal(r.pending.length, 1); assert.equal(r.rejected.length, 0);
  r = await ac("admin.approve", { token: admin, id: "заявкин|петр" }); assert.equal(r.ok, true); assert.equal(r.pin, undefined);
  r = await raw("login", { pin: "717171" }, "3.3.3.3"); assert.equal(r.user.name, "Заявкин Пётр");
  r = await ac("admin.approve", { token: admin, id: "заявкин|петр" }); assert.equal(r.status, 404, "заявки больше нет");
  r = await raw("register", { last: "Заявкин", first: "Пётр", pin: "737373" }, "3.3.3.3"); assert.equal(r.status, 409, "уже зарегистрирован");
  // PIN-код отклонённой заявки свободен для другого человека; заявку можно убрать совсем
  r = await raw("register", { last: "Отказов", first: "Иван", pin: "747474" }, "3.3.3.3");
  await ac("admin.reject", { token: admin, id: "отказов|иван" });
  r = await raw("register", { last: "Новенький", first: "Сергей", pin: "747474" }, "3.3.3.3"); assert.equal(r.pending, true, "PIN отклонённой заявки свободен");
  r = await raw("login", { pin: "747474" }, "3.3.3.3"); assert.match(r.error, /не одобрена/, "это уже заявка Новенького");
  r = await ac("admin.users", { token: admin }); assert.equal(r.rejected.length, 0, "отклонённая заявка заменена");
  r = await ac("admin.dropRequest", { token: admin, id: "новенький|сергей" }); assert.equal(r.ok, true);
  r = await raw("login", { pin: "747474" }, "3.3.3.3"); assert.match(r.error, /Неверный/);
  await ac("admin.delete", { token: admin, id: "заявкин|петр" });

  // Доска итогов: стикеры всегда анонимные, 3 хлопка на человека, кубок и автор победителя в день итогов
  const nowBefore = process.env.NOW_OVERRIDE;
  process.env.NOW_OVERRIDE = "2026-12-14T23:59:00+03:00";
  r = await call("board.list", { token: ivan }); assert.equal(r.open, false);
  r = await call("board.add", { token: ivan, text: "Рановато" }); assert.equal(r.status, 403, "до дня события не клеят");
  process.env.NOW_OVERRIDE = "2026-12-15T00:00:01+03:00";
  r = await call("board.list", { token: ivan }); assert.equal(r.stickers.length, 0); assert.equal(r.max, 5); assert.equal(r.clapMax, 3);
  assert.equal(r.open, true);
  r = await call("board.add", { token: ivan, text: " " }); assert.equal(r.status, 400, "пустой стикер");
  r = await call("board.add", { token: ivan, text: "x".repeat(301) }); assert.equal(r.status, 400, "слишком длинный");
  r = await call("board.add", { token: ivan, text: "Запустили сервис распознавания", color: "green", anon: false });
  assert.equal(r.stickers[0].from, undefined, "подписи нет даже по просьбе"); assert.equal(r.stickers[0].color, "green"); assert.equal(r.mine, 1);
  r = await call("board.add", { token: maria, text: "Тайно выучила японский", color: "hacker" });
  const anonSt = r.stickers.find((s) => s.text.includes("японский"));
  assert.equal(anonSt.color, "yellow"); assert.equal(r.authors, 2);
  r = await call("board.list", { token: oleg });
  assert.ok(!JSON.stringify(r).match(/Петрова|петрова|Мария|Иванов|uid|"at"/), "стикеры не выдают автора");
  assert.ok(r.stickers.every((s) => !s.mine && !s.canDelete));
  r = await call("board.clap", { token: oleg, id: anonSt.id }); assert.equal(r.stickers.find((s) => s.id === anonSt.id).claps, 1);
  assert.equal(r.stickers.find((s) => s.id === anonSt.id).clapped, true); assert.equal(r.clapsUsed, 1);
  assert.equal(r.stickers.find((s) => s.id === anonSt.id).winner, true, "кубок у лидера");
  assert.equal(r.stickers.find((s) => s.id === anonSt.id).from, undefined, "до итогов автор скрыт");
  r = await call("board.clap", { token: ivan, id: anonSt.id }); assert.equal(r.stickers.find((s) => s.id === anonSt.id).claps, 2);
  r = await call("board.clap", { token: oleg, id: anonSt.id }); assert.equal(r.stickers.find((s) => s.id === anonSt.id).claps, 1, "повторный хлопок снимает");
  r = await call("board.clap", { token: maria, id: anonSt.id }); assert.equal(r.status, 400, "себе не хлопают");
  r = await call("board.edit", { token: oleg, id: anonSt.id, text: "Взлом" }); assert.equal(r.status, 403, "чужой не изменить");
  r = await call("board.delete", { token: oleg, id: anonSt.id }); assert.equal(r.status, 403, "чужой не снять");
  r = await call("board.edit", { token: maria, id: anonSt.id, text: "Выучила японский", anon: false, color: "pink" });
  assert.equal(r.stickers.find((s) => s.id === anonSt.id).from, undefined, "подпись не включить");
  assert.equal(r.stickers.find((s) => s.id === anonSt.id).claps, 1, "хлопки сохраняются при правке");
  for (let i = 0; i < 4; i++) r = await call("board.add", { token: ivan, text: `Успех ${i}` });
  assert.equal(r.mine, 5);
  r = await call("board.add", { token: ivan, text: "Шестой" }); assert.equal(r.status, 400, "не больше 5");
  // Лимит хлопков: у Олега 3 хлопка, четвёртый — только после снятия одного
  r = await call("board.list", { token: ivan });
  const ivIds = r.stickers.filter((s) => s.text.startsWith("Успех")).map((s) => s.id);
  for (const id of ivIds.slice(0, 3)) r = await call("board.clap", { token: oleg, id });
  assert.equal(r.clapsUsed, 3);
  r = await call("board.clap", { token: oleg, id: ivIds[3] }); assert.equal(r.status, 400, "не больше 3 хлопков");
  r = await call("board.clap", { token: oleg, id: ivIds[0] }); assert.equal(r.clapsUsed, 2, "хлопок снят");
  r = await call("board.clap", { token: oleg, id: ivIds[3] }); assert.equal(r.clapsUsed, 3, "хлопок перенесён");
  // Сейчас у японского и трёх стикеров Ивана по 1 хлопку — ничья, кубки у всех лидеров. Мария добавляет хлопок — лидер один
  r = await call("board.clap", { token: maria, id: ivIds[1] });
  assert.deepEqual(r.stickers.filter((s) => s.winner).map((s) => s.id), [ivIds[1]], "кубок у единственного лидера");
  r = await ac("board.list", { token: admin }); assert.ok(r.stickers.every((s) => s.canDelete), "админ может снять любой");
  assert.ok(!JSON.stringify(r).match(/Иванов|Петрова/), "админ тоже не видит авторов до итогов");
  // День итогов: автор победителя открыт, остальные анонимны, доска замирает
  {
    const prev = process.env.NOW_OVERRIDE;
    process.env.NOW_OVERRIDE = "2026-12-28T21:00:00Z";
    r = await call("board.list", { token: oleg }); assert.equal(r.revealed, true);
    assert.equal(r.stickers.find((s) => s.winner).from, "Иванов Иван", "автор победителя открыт");
    assert.ok(r.stickers.filter((s) => !s.winner).every((s) => s.from === undefined), "остальные анонимны");
    r = await call("board.clap", { token: ivan, id: anonSt.id }); assert.equal(r.status, 403, "после итогов не хлопают");
    r = await call("board.add", { token: oleg, text: "Опоздал" }); assert.equal(r.status, 403, "после итогов не клеят");
    r = await call("board.delete", { token: ivan, id: ivIds[1] }); assert.equal(r.status, 403, "после итогов не снимают");
    if (prev === undefined) delete process.env.NOW_OVERRIDE; else process.env.NOW_OVERRIDE = prev;
  }
  r = await ac("board.delete", { token: admin, id: anonSt.id }); assert.ok(!r.stickers.some((s) => s.id === anonSt.id));
  r = await call("board.delete", { token: ivan, id: ivIds[2] }); assert.equal(r.mine, 4);
  process.env.NOW_OVERRIDE = "2026-12-15T12:00:00+03:00";
  const tmp2 = (await ac("register", { last: "Стикерный", first: "Тест", pin: "919191" })).token;
  await call("board.add", { token: tmp2, text: "Уйду со стикером" });
  await ac("admin.delete", { token: admin, id: "стикерный|тест" });
  r = await call("board.list", { token: ivan }); assert.ok(!r.stickers.some((s) => s.text === "Уйду со стикером"), "стикеры удалённого убраны");
  const tmp4 = (await ac("register", { last: "Хлопающий", first: "Тест", pin: "939393" })).token;
  r = await call("board.add", { token: maria, text: "Мой стикер для хлопка" });
  const clapSt = r.stickers.find((x) => x.text === "Мой стикер для хлопка").id;
  r = await call("board.clap", { token: tmp4, id: clapSt }); assert.equal(r.stickers.find((x) => x.id === clapSt).claps, 1);
  await store.put({ pk: "photo", sk: "0000000000001-del", uid: "хлопающий|тест", name: "Хлопающий Тест", key: "photos/x.jpg", ready: true, at: 1 });
  await ac("admin.delete", { token: admin, id: "хлопающий|тест" });
  r = await call("board.list", { token: maria }); assert.equal(r.stickers.find((x) => x.id === clapSt).claps, 0, "хлопок удалённого снят");
  assert.equal(await store.get("photo", "0000000000001-del"), null, "фото удалённого убраны");
  await call("board.delete", { token: maria, id: clapSt });
  process.env.NOW_OVERRIDE = nowBefore;

  // «Новогодний стол»: стартовый список, свои блюда, «беру» / «куплено», права и закрытие в день финала
  {
    r = await call("feast.get", { token: ivan });
    assert.equal(r.locked, false);
    assert.equal(r.items.length, 9, "стартовый список"); assert.equal(r.stats.cookFree, 3); assert.equal(r.stats.bought, 0);
    const seedCook = r.items.find((x) => x.title === "Шуба в рюмках"), seedBuy = r.items.find((x) => x.title === "Мандарины");
    assert.equal(seedCook.taker, null); assert.ok(!seedCook.canEdit, "стартовую позицию правит только администратор");
    r = await call("feast.add", { token: ivan, kind: "cook", title: " Тарталетки   с икрой ", cat: "snack", qty: "на 10 чел.", note: "без глютена" });
    const tart = r.items.find((x) => x.title === "Тарталетки с икрой");
    assert.ok(tart && tart.mine && tart.takenByMe && tart.canEdit && tart.by === "Иванов Иван", "своё блюдо готовит сам автор");
    r = await call("feast.add", { token: maria, kind: "cook", title: "Холодец", cat: "nope", take: false });
    const jelly = r.items.find((x) => x.title === "Холодец");
    assert.equal(jelly.taker, null, "слот без хозяина"); assert.equal(jelly.cat, "salad", "неизвестная категория → первая");
    r = await call("feast.add", { token: maria, kind: "buy", title: "Хлеб", qty: "2 батона" });
    const bread = r.items.find((x) => x.title === "Хлеб"); assert.equal(bread.taker, null, "покупка без отметки — свободна");
    assert.equal(bread.cat, "other", "покупка без категории → «Другое»");
    assert.equal(r.items.find((x) => x.title === "Мандарины").cat, "snack", "стартовая покупка — со своей категорией");
    r = await call("feast.add", { token: maria, kind: "buy", title: "Шампанское", cat: "alco" });
    const champ = r.items.find((x) => x.title === "Шампанское"); assert.equal(champ.cat, "alco", "категория «Алкоголь»");
    r = await call("feast.edit", { token: maria, id: champ.id, title: "Шампанское брют" });
    assert.equal(r.items.find((x) => x.id === champ.id).cat, "alco", "правка без категории её не сбрасывает");
    r = await call("feast.add", { token: maria, kind: "cook", title: "Пунш", cat: "alco", take: false });
    assert.equal(r.items.find((x) => x.title === "Пунш").cat, "salad", "у блюд категории «Алкоголь» нет");
    await call("feast.delete", { token: maria, id: champ.id }); await call("feast.delete", { token: maria, id: r.items.find((x) => x.title === "Пунш").id });
    r = await call("feast.add", { token: maria, kind: "party", title: "Что-то" }); assert.equal(r.status, 400);
    r = await call("feast.add", { token: maria, kind: "buy", title: "x" }); assert.equal(r.status, 400, "пустое название");
    r = await call("feast.take", { token: oleg, id: seedCook.id }); assert.equal(r.items.find((x) => x.id === seedCook.id).taker, "Сидоров-Белый Олег");
    r = await call("feast.take", { token: ivan, id: seedCook.id }); assert.equal(r.status, 409, "уже взято");
    r = await call("feast.drop", { token: ivan, id: seedCook.id }); assert.equal(r.status, 403, "отказаться за другого нельзя");
    r = await call("feast.take", { token: ivan, id: seedBuy.id });
    r = await call("feast.done", { token: maria, id: seedBuy.id, done: true }); assert.equal(r.status, 403, "чужую покупку не отметить");
    r = await call("feast.done", { token: ivan, id: seedBuy.id, done: true });
    assert.ok(r.items.find((x) => x.id === seedBuy.id).done); assert.equal(r.stats.bought, 1);
    assert.deepEqual(r.my.map((x) => x.title).sort(), ["Мандарины", "Тарталетки с икрой"], "мои обещания");
    r = await call("feast.done", { token: oleg, id: bread.id, done: true }); // «уже купил» на свободной позиции
    assert.equal(r.items.find((x) => x.id === bread.id).taker, "Сидоров-Белый Олег");
    r = await call("feast.done", { token: oleg, id: tart.id, done: true }); assert.equal(r.status, 400, "блюдо не «покупается»");
    r = await call("feast.drop", { token: ivan, id: seedBuy.id });
    const mand = r.items.find((x) => x.id === seedBuy.id); assert.ok(mand.taker === null && !mand.done, "отказ сбрасывает отметку");
    r = await call("feast.edit", { token: maria, id: tart.id, title: "Чужое" }); assert.equal(r.status, 403);
    r = await call("feast.edit", { token: ivan, id: tart.id, title: "Тарталетки с красной икрой", cat: "snack" });
    assert.ok(r.items.find((x) => x.id === tart.id && x.title === "Тарталетки с красной икрой" && x.takenByMe));
    r = await call("feast.delete", { token: maria, id: tart.id }); assert.equal(r.status, 403);
    r = await ac("feast.edit", { token: admin, id: seedCook.id, title: "Шуба в рюмках", qty: "на 15 чел." });
    assert.equal(r.items.find((x) => x.id === seedCook.id).qty, "на 15 чел."); assert.ok(r.items.every((x) => x.canEdit), "админ правит всё");
    r = await ac("feast.delete", { token: admin, id: seedBuy.id }); assert.ok(!r.items.some((x) => x.id === seedBuy.id));
    r = await call("feast.get", { token: ivan }); assert.ok(!r.items.some((x) => x.id === seedBuy.id), "удалённая стартовая позиция не возвращается");
    // Удалённый пользователь: его позиции убраны, взятые им чужие — снова свободны
    const tmp3 = (await ac("register", { last: "Застольный", first: "Тест", pin: "929292" })).token;
    await call("feast.add", { token: tmp3, kind: "buy", title: "Торт", take: true });
    await call("feast.take", { token: tmp3, id: jelly.id });
    await ac("admin.delete", { token: admin, id: "застольный|тест" });
    r = await call("feast.get", { token: ivan });
    assert.ok(!r.items.some((x) => x.title === "Торт")); assert.equal(r.items.find((x) => x.id === jelly.id).taker, null);
    // Напоминание накануне: кто что взял (купленное не напоминаем)
    const { feastReminders } = require("./index.js")._internal;
    assert.equal(await feastReminders(), 2, "Олегу (шуба) и Ивану (тарталетки)");
    // День финала: до 12:00 ещё можно, потом список замирает (кроме администратора)
    process.env.NOW_OVERRIDE = "2026-12-29T11:59:00+03:00";
    r = await call("feast.take", { token: maria, id: jelly.id }); assert.equal(r.locked, false);
    process.env.NOW_OVERRIDE = "2026-12-29T12:00:00+03:00";
    r = await call("feast.get", { token: maria }); assert.equal(r.locked, true); assert.ok(!r.items.some((x) => x.canEdit));
    r = await call("feast.drop", { token: maria, id: jelly.id }); assert.equal(r.status, 403, "после 12:00 не меняется");
    r = await call("feast.add", { token: maria, kind: "buy", title: "Поздно" }); assert.equal(r.status, 403);
    r = await ac("feast.drop", { token: admin, id: jelly.id }); assert.equal(r.items.find((x) => x.id === jelly.id).taker, null, "админу можно");
    process.env.NOW_OVERRIDE = nowBefore;
  }

  // Подпись ссылок SigV4 — пример из документации AWS (presigned URL, GET test.txt)
  const { presign } = require("./index.js")._internal;
  const signed = presign({ method: "GET", host: "examplebucket.s3.amazonaws.com", path: "/test.txt", expires: 86400,
    accessKey: "AKIAIOSFODNN7EXAMPLE", secretKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
    region: "us-east-1", date: new Date("2013-05-24T00:00:00Z") });
  assert.ok(signed.endsWith("X-Amz-Signature=aeeed9bbccd4d02ee5c0109b86d86835f995330da4c265957d157751f604d404"), "подпись SigV4");
  const signedH = presign({ method: "PUT", host: "h", path: "/b/k", expires: 60, accessKey: "A", secretKey: "S", headers: { "cache-control": "x" } });
  assert.ok(signedH.includes("X-Amz-SignedHeaders=cache-control%3Bhost"), "Cache-Control входит в подпись");

  // Фотоальбом: загрузка, голос (один на человека, не за своё фото), удаление
  globalThis.__devPhotos = new Map();
  process.env.NOW_OVERRIDE = "2026-12-07T12:00:00+03:00";
  r = await call("photo.upload", { token: ivan, type: "image/gif" }); assert.equal(r.status, 400, "формат проверяется");
  r = await call("photo.upload", { token: ivan, type: "image/jpeg" }); assert.equal(r.status, 200);
  const ph1 = r.id; assert.ok(r.url.includes(ph1));
  r = await call("photo.add", { token: ivan, id: ph1 }); assert.equal(r.status, 400, "без файла в альбом не попадает");
  r = await call("photo.list", { token: maria }); assert.equal(r.photos.length, 0, "черновик не виден");
  globalThis.__devPhotos.set(`photos/${ph1}.jpg`, {});
  r = await call("photo.add", { token: maria, id: ph1 }); assert.equal(r.status, 404, "чужое фото подтвердить нельзя");
  r = await call("photo.add", { token: ivan, id: ph1 }); assert.equal(r.photos.length, 1); assert.equal(r.photos[0].name, "Иванов Иван");
  const ph2 = (await call("photo.upload", { token: maria, type: "image/png" })).id;
  globalThis.__devPhotos.set(`photos/${ph2}.png`, {});
  globalThis.__devPhotos.set(`photos/${ph2}_t.jpg`, {});
  r = await call("photo.add", { token: maria, id: ph2 });
  assert.ok(r.photos.find((p) => p.id === ph2).thumb.endsWith(`${ph2}_t.jpg`), "миниатюра подхвачена при загрузке");
  assert.equal(r.photos.find((p) => p.id === ph1).thumb, null, "без миниатюры — null");
  // Миниатюра для старого фото: только автор или администратор
  r = await call("photo.thumb", { token: maria, id: ph1 }); assert.equal(r.status, 403, "чужому фото миниатюру не добавить");
  r = await call("photo.thumb", { token: ivan, id: ph1 }); assert.ok(r.url.includes(`${ph1}_t.jpg`));
  r = await call("photo.thumb", { token: ivan, id: ph1, done: true }); assert.equal(r.status, 400, "без файла не засчитывается");
  globalThis.__devPhotos.set(`photos/${ph1}_t.jpg`, {});
  r = await call("photo.thumb", { token: ivan, id: ph1, done: true }); assert.equal(r.ok, true);
  r = await call("photo.list", { token: maria }); assert.ok(r.photos.every((p) => p.thumb), "теперь миниатюры у всех");
  r = await call("photo.vote", { token: ivan, id: ph1 }); assert.equal(r.status, 400, "за своё фото нельзя");
  r = await call("photo.vote", { token: ivan, id: ph2 }); assert.equal(r.my, ph2);
  r = await call("photo.vote", { token: oleg, id: ph2 });
  r = await call("photo.vote", { token: oleg, id: ph1 }); assert.equal(r.my, ph1, "голос можно перенести");
  assert.deepEqual(r.photos.map((p) => p.votes), [1, 1], "по голосу у каждого фото");
  assert.equal(r.voters, 2);
  r = await call("photo.delete", { token: oleg, id: ph2 }); assert.equal(r.status, 403, "чужое фото не удалить");
  r = await call("photo.delete", { token: maria, id: ph2 }); assert.equal(r.photos.length, 1, "автор удаляет своё");
  assert.ok(!globalThis.__devPhotos.has(`photos/${ph2}.png`), "файл удалён");
  assert.ok(!globalThis.__devPhotos.has(`photos/${ph2}_t.jpg`), "миниатюра удалена");
  r = await call("photo.list", { token: ivan }); assert.equal(r.my, null, "голос за удалённое фото не считается");
  assert.equal(r.photos[0].votes, 1); assert.equal(r.closed, false);

  // В 16:30 голосование в «Дне фотографий» закрывается; позже загруженные фото — вне конкурса
  process.env.NOW_OVERRIDE = "2026-12-07T16:30:00+03:00";
  r = await call("photo.list", { token: ivan }); assert.equal(r.closed, true, "в 16:30 голосование закрыто");
  r = await call("photo.vote", { token: maria, id: ph1 }); assert.equal(r.status, 403, "после 16:30 голосовать нельзя");
  r = await call("photo.delete", { token: ivan, id: ph1 }); assert.equal(r.status, 403, "конкурсное фото после итогов не удалить");
  const late1 = (await call("photo.upload", { token: maria, type: "image/jpeg" })).id;
  assert.ok(late1, "загружать после 16:30 можно");
  globalThis.__devPhotos.set(`photos/${late1}.jpg`, {});
  r = await call("photo.add", { token: maria, id: late1 });
  assert.deepEqual(r.photos.map((p) => [p.id, !!p.late]), [[ph1, false], [late1, true]], "позднее фото — вне конкурса, после конкурсных");
  r = await call("photo.delete", { token: maria, id: late1 }); assert.equal(r.photos.length, 1, "внеконкурсное фото автор удалить может");
  process.env.NOW_OVERRIDE = "2026-12-07T12:00:00+03:00"; // до итогов обоих альбомов

  // Альбом «Ёлки»: отдельный список и отдельное голосование
  const tr1 = (await call("photo.upload", { token: maria, type: "image/jpeg", album: "trees" })).id;
  globalThis.__devPhotos.set(`photos/${tr1}.jpg`, {});
  r = await call("photo.add", { token: maria, id: tr1 });
  assert.equal(r.album, "trees"); assert.deepEqual(r.photos.map((p) => p.id), [tr1], "в альбоме ёлок только ёлки");
  r = await call("photo.list", { token: ivan }); assert.ok(!r.photos.some((p) => p.id === tr1), "ёлка не попала в общий альбом");
  r = await call("photo.vote", { token: oleg, id: tr1 }); assert.equal(r.status, 404, "голос за ёлку только в её альбоме");
  r = await call("photo.vote", { token: oleg, id: tr1, album: "trees" }); assert.equal(r.my, tr1);
  r = await call("photo.list", { token: oleg }); assert.equal(r.my, ph1, "голос в общем альбоме не сбросился");
  process.env.NOW_OVERRIDE = "2026-12-11T16:30:00+03:00";
  r = await call("photo.vote", { token: ivan, id: tr1, album: "trees" }); assert.equal(r.status, 403, "голосование за ёлки закрыто в 16:30 11 декабря");
  r = await call("photo.list", { token: ivan, album: "trees" }); assert.equal(r.closed, true); assert.equal(r.photos[0].votes, 1);
  r = await call("photo.delete", { token: maria, id: tr1 }); assert.equal(r.status, 403, "ёлку-участницу после итогов не удалить");
  r = await call("photo.delete", { token: admin, id: tr1 }); assert.equal(r.album, "trees"); assert.equal(r.photos.length, 0);
  process.env.NOW_OVERRIDE = "2026-12-10T09:00:00+03:00";

  // Альбом «Снежинки»: одна снежинка на человека, авторы скрыты (кроме своей и для администратора), голос — отдельный
  {
    process.env.NOW_OVERRIDE = "2026-12-08T13:00:00+03:00";
    const up = async (token) => { const x = await call("photo.upload", { token, type: "image/jpeg", album: "flakes" }); if (x.id) globalThis.__devPhotos.set(`photos/${x.id}.jpg`, {}); return x; };
    await call("photo.upload", { token: oleg, type: "image/jpeg", album: "flakes" }); // брошенная загрузка не держит место
    const f1 = (await up(oleg)).id;
    r = await call("photo.add", { token: oleg, id: f1 });
    assert.equal(r.album, "flakes"); assert.equal(r.anon, true); assert.equal(r.limit, 1);
    r = await up(oleg); assert.equal(r.status, 429, "вторую снежинку не загрузить");
    r = await call("photo.list", { token: maria, album: "flakes" });
    assert.deepEqual(r.photos.map((p) => p.id), [f1]); assert.equal(r.photos[0].name, null, "автор снежинки скрыт");
    r = await call("photo.list", { token: oleg, album: "flakes" }); assert.ok(r.photos[0].name, "свою снежинку автор видит подписанной");
    r = await call("photo.list", { token: admin, album: "flakes" }); assert.equal(r.photos[0].name, null, "до итогов автора не видит даже администратор");
    r = await call("photo.vote", { token: oleg, id: f1, album: "flakes" }); assert.equal(r.status, 400, "за свою нельзя");
    r = await call("photo.vote", { token: maria, id: f1, album: "flakes" }); assert.equal(r.my, f1);
    assert.equal(r.photos[0].votes, null, "до 16:30 число голосов скрыто"); assert.equal(r.hidden, true); assert.equal(r.voters, null, "и общее число голосов тоже");
    r = await call("photo.list", { token: admin, album: "flakes" }); assert.equal(r.photos[0].votes, 1, "администратор видит голоса заранее");
    r = await call("photo.list", { token: maria }); assert.ok(!r.photos.some((p) => p.id === f1), "снежинка не попала в общий альбом");
    process.env.NOW_OVERRIDE = "2026-12-08T16:30:00+03:00";
    r = await call("photo.list", { token: ivan, album: "flakes" });
    assert.equal(r.closed, true); assert.equal(r.photos[0].votes, 1, "в 16:30 голоса открыты"); assert.ok(r.photos[0].name, "и авторы тоже");
    r = await call("photo.vote", { token: ivan, id: f1, album: "flakes" }); assert.equal(r.status, 403, "после 16:30 голосовать нельзя");
    r = await up(ivan); assert.equal(r.status, 403, "после 16:30 загрузка закрыта");
    r = await call("photo.delete", { token: oleg, id: f1 }); assert.equal(r.status, 403, "автор не удалит после итогов");
    r = await call("photo.delete", { token: admin, id: f1 }); assert.equal(r.photos.length, 0);
    process.env.NOW_OVERRIDE = "2026-12-10T09:00:00+03:00";
  }

  // «Угадай, кто это»: до 9 декабря фото видит только автор, в 00:00 открываются без имён, в 16:30 — владельцы
  {
    const devPut = (url) => globalThis.__devPhotos.set(decodeURIComponent(url.slice("/dev-photos/".length)), {});
    const up = async (token, type = "image/jpeg") => {
      const u = await call("kids.upload", { token, type }); assert.equal(u.status, 200);
      devPut(u.url); return call("kids.add", { token, id: u.id });
    };
    process.env.NOW_OVERRIDE = "2026-12-08T23:59:00+03:00";
    r = await call("kids.upload", { token: ivan, type: "image/gif" }); assert.equal(r.status, 400, "формат проверяется");
    r = await call("kids.upload", { token: ivan, type: "image/jpeg" });
    r = await call("kids.add", { token: ivan, id: r.id }); assert.equal(r.status, 400, "без файла не засчитывается");
    r = await up(ivan); assert.equal(r.phase, "upload"); assert.ok(r.mine.url.includes("kids/")); assert.equal(r.count, 1);
    const firstUrl = r.mine.url;
    r = await up(ivan, "image/png"); assert.equal(r.count, 1, "одно фото на человека: новое заменяет старое");
    assert.ok(!globalThis.__devPhotos.has(decodeURIComponent(firstUrl.slice(12))), "старый файл удалён");
    await up(maria); await up(oleg);
    r = await call("kids.list", { token: maria });
    assert.equal(r.count, 3); assert.deepEqual(r.photos, [], "до 9 декабря чужие фото не видны");
    assert.ok(!r.candidates, "до открытия нет списка участников");
    r = await call("kids.guess", { token: maria, id: "x", who: ivanId }); assert.equal(r.status, 403, "угадывать рано");

    process.env.NOW_OVERRIDE = "2026-12-09T00:00:01+03:00";
    r = await call("kids.list", { token: maria });
    assert.equal(r.phase, "guess"); assert.equal(r.photos.length, 3);
    assert.ok(!JSON.stringify(r.photos).match(/иван|петрова|сидоров|Иванов|Петрова|Сидоров/), "у фото нет владельцев");
    const allUsers = await store.query("user");
    assert.equal(r.candidates.length, allUsers.length, "выбирают из всех зарегистрированных, а не только из загрузивших");
    for (const n of ["Иванов Иван", "Петрова Мария", "Сидоров-Белый Олег"]) assert.ok(r.candidates.some((c) => c.name === n));
    const mineM = r.photos.find((p) => p.mine), others = r.photos.filter((p) => !p.mine);
    const noPhoto = allUsers.find((x) => ![ivanId, mariaId, olegId].includes(x.sk) && x.sk !== mariaId);
    if (noPhoto) {
      r = await call("kids.guess", { token: maria, id: others[0].id, who: noPhoto.sk }); assert.equal(r.status, 200, "можно назвать того, кто фото не загружал");
    }
    r = await call("kids.guess", { token: maria, id: others[0].id, who: "нет|такого" }); assert.equal(r.status, 400, "незарегистрированного назвать нельзя");
    r = await call("kids.guess", { token: maria, id: mineM.id, who: ivanId }); assert.equal(r.status, 400, "своё не угадывают");
    r = await call("kids.delete", { token: maria }); assert.equal(r.status, 403, "после открытия своё не удалить");
    r = await call("kids.upload", { token: maria, type: "image/jpeg" }); assert.equal(r.status, 403, "после открытия не заменить");
    // Мария угадывает оба чужих фото: одно верно, другое нет
    const ownerOf = async (pid) => (await store.query("kid")).find((k) => k.pid === pid).sk;
    const o0 = await ownerOf(others[0].id), o1 = await ownerOf(others[1].id);
    await call("kids.guess", { token: maria, id: others[0].id, who: o1 });
    r = await call("kids.guess", { token: maria, id: others[0].id, who: o0 }); assert.equal(r.photos.find((p) => p.id === others[0].id).guess, o0, "догадку можно менять");
    r = await call("kids.guess", { token: maria, id: others[1].id, who: o0 });
    r = await call("kids.guess", { token: ivan, id: o0 === olegId ? others[0].id : others[1].id, who: mariaId }); assert.equal(r.status, 200);
    r = await call("kids.list", { token: ivan }); assert.equal(r.guessers, 2);

    process.env.NOW_OVERRIDE = "2026-12-09T16:30:00+03:00";
    r = await call("kids.guess", { token: maria, id: others[1].id, who: o1 }); assert.equal(r.status, 403, "после 16:30 догадки закрыты");
    r = await call("kids.list", { token: oleg });
    assert.equal(r.phase, "reveal"); assert.ok(r.photos.every((p) => p.owner), "владельцы открыты");
    r = await call("kids.list", { token: maria });
    assert.equal(r.photos.filter((p) => p.correct).length, 1, "одна верная догадка");
    assert.equal(r.scores[0].name, "Петрова Мария"); assert.equal(r.scores[0].right, 1); assert.equal(r.scores[0].total, 2);
    process.env.NOW_OVERRIDE = "2026-12-10T09:00:00+03:00";
  }

  // Push о задании дня: текст задания и подготовка к следующему дню
  {
    const { dayPushPayload } = require("./index.js")._internal;
    const D = require("./data.js");
    const i = D.DAYS.findIndex((d) => d.d === 4);
    const p = dayPushPayload(D.DAYS[i], D.DAYS[i + 1]);
    assert.ok(p.title.includes("4 декабря") && p.body.startsWith("Задание:"), "уведомление о задании дня");
    assert.ok(p.body.includes("К следующему дню (7 дек.): Праздничный образ"), "подготовка к следующему дню");
    const last = dayPushPayload(D.DAYS[D.DAYS.length - 1], undefined);
    assert.ok(!last.body.includes("К следующему"), "30 декабря без подготовки");
  }

  // «Рифмоплёт»: по строке, следующая — после 3 строк коллег; целиком — только 29 декабря
  {
    const D = require("./data.js");
    process.env.NOW_OVERRIDE = "2026-12-03T23:59:00+03:00";
    r = await call("rhyme.get", { token: ivan }); assert.equal(r.state, "soon"); assert.ok(!r.last && !r.lines);
    r = await call("rhyme.add", { token: ivan, text: "Снежинки кружатся в окне" }); assert.equal(r.status, 403, "до 4 декабря закрыто");
    process.env.NOW_OVERRIDE = "2026-12-04T09:00:00+03:00";
    r = await call("rhyme.get", { token: ivan });
    assert.equal(r.state, "open"); assert.equal(r.last, D.RHYME_FIRST, "первая строка задана заранее"); assert.equal(r.count, 1);
    r = await call("rhyme.add", { token: ivan, text: "  И каждый   сделать всё успел  " });
    assert.equal(r.last, "И каждый сделать всё успел", "пробелы схлопнуты"); assert.equal(r.lastMine, true); assert.equal(r.wait, 3);
    assert.ok(!r.lines, "весь текст не виден");
    r = await call("rhyme.add", { token: ivan, text: "Ещё одна моя строка" }); assert.equal(r.status, 400, "подряд нельзя");
    r = await call("rhyme.edit", { token: ivan, text: "И каждый всё, что мог, успел" }); assert.equal(r.last, "И каждый всё, что мог, успел");
    r = await call("rhyme.get", { token: maria }); assert.equal(r.last, "И каждый всё, что мог, успел", "видна только предыдущая строка");
    r = await call("rhyme.add", { token: maria, text: "x" }); assert.equal(r.status, 400, "слишком коротко");
    r = await call("rhyme.add", { token: maria, text: "Я".repeat(101) }); assert.equal(r.status, 400, "слишком длинно");
    r = await call("rhyme.add", { token: maria, text: "Нейросети пишут код," });
    r = await call("rhyme.edit", { token: ivan, text: "Поздно" }); assert.equal(r.status, 400, "продолженную строку не изменить");
    r = await call("rhyme.delete", { token: ivan }); assert.equal(r.status, 400, "и не удалить");
    r = await call("rhyme.get", { token: ivan }); assert.equal(r.wait, 2); assert.ok(!r.last, "ждущий не видит строк");
    r = await call("rhyme.add", { token: oleg, text: "А мы встречаем Новый год!" });
    r = await call("rhyme.add", { token: maria, text: "Ещё раз я" }); assert.equal(r.status, 400, "Марии ждать ещё 3 строки");
    r = await call("rhyme.add", { token: admin, text: "Удалю потом" }, "2.2.2.2");
    r = await call("rhyme.delete", { token: admin }, "2.2.2.2"); assert.equal(r.count, 4, "автор убирает свою последнюю строку");
    r = await call("rhyme.add", { token: admin, text: "Пусть сбудется всё, что хотел," }, "2.2.2.2");
    r = await call("rhyme.get", { token: ivan }); assert.equal(r.wait, 0); assert.equal(r.last, "Пусть сбудется всё, что хотел,");
    r = await call("rhyme.add", { token: ivan, text: "И праздник будет без забот!" }); assert.equal(r.my, 2); assert.equal(r.count, 6);
    r = await call("rhyme.add", { token: oleg, text: "Спам" }); assert.equal(r.status, 400, "Олегу ждать ещё");
    r = await call("rhyme.get", { token: maria }); assert.equal(r.authors, 4); assert.ok(!JSON.stringify(r).includes("Нейросети"), "своя старая строка тоже скрыта");
    r = await ac("rhyme.get", { token: admin }); assert.ok(!r.lines, "администратор тоже не видит текст до 29 декабря");
    assert.ok(!JSON.stringify(r).includes("Нейросети"), "и не видит чужих строк");
    r = await ac("rhyme.add", { token: admin, text: "Ещё строка" }); assert.equal(r.status, 400, "правило трёх строк и для администратора");
    process.env.NOW_OVERRIDE = "2026-12-29T00:00:01+03:00";
    r = await call("rhyme.add", { token: maria, text: "Поздно" }); assert.equal(r.status, 403, "после 28 декабря не дописать");
    r = await ac("rhyme.get", { token: admin }); assert.equal(r.lines.length, 6, "29 декабря администратор видит текст вместе со всеми");
    const bad = r.lines.find((l) => l.text.includes("Новый год")).id;
    r = await ac("rhyme.delete", { token: admin, id: bad }); assert.equal(r.lines.length, 5, "администратор убирает строку");
    r = await call("rhyme.get", { token: oleg });
    assert.equal(r.state, "reveal"); assert.equal(r.lines.length, 5); assert.equal(r.lines[0].text, D.RHYME_FIRST);
    assert.deepEqual(r.lines.map((l) => l.n), [1, 2, 3, 4, 5]);
    assert.ok(!JSON.stringify(r.lines).match(/uid|иванов|петрова|"id"/), "авторы не раскрываются");
    assert.equal((await call("rhyme.get", { token: ivan })).lines.filter((l) => l.mine).length, 2, "свои строки отмечены");
    process.env.NOW_OVERRIDE = "2026-12-10T09:00:00+03:00";
  }

  // Перенос отметок «Буду участвовать» после сдвига дней
  {
    const u = await store.get("user", "старов|сергей");
    await store.put({ ...u, joined: [3, 4, 18, 25, 28], jv: undefined });
    const tok = (await call("login", { pin: "4321" })).token;
    r = await call("me", { token: tok }); assert.deepEqual(r.user.joined, [3, 7, 21, 28], "отметки переехали на новые дни");
    assert.equal((await store.get("user", "старов|сергей")).jv, 2);
    r = await call("me", { token: tok }); assert.deepEqual(r.user.joined, [3, 7, 21, 28], "перенос только один раз");
  }

  // Push: подписка сохраняется, ключ VAPID создаётся сам
  r = await call("config"); assert.ok(r.vapidPublicKey.length > 60);

  // Викторина: до 10 декабря закрыта
  const Quiz = require("./quiz.js");
  process.env.NOW_OVERRIDE = "2026-12-09T23:59:00+03:00";
  r = await call("quiz.get", { token: maria }); assert.equal(r.state, "soon"); assert.equal(r.status, "new");
  r = await call("quiz.start", { token: maria, promise: true }); assert.equal(r.status, 403);
  process.env.NOW_OVERRIDE = "2026-12-10T12:00:00+03:00";
  r = await call("quiz.start", { token: maria }); assert.equal(r.status, 400, "без обещания не начать");
  r = await call("quiz.start", { token: maria, promise: true });
  assert.equal(r.status, "running"); assert.equal(r.i, 0); assert.equal(r.q.opts.length, 4);
  assert.ok(!("correct" in r.q), "правильный ответ не уходит клиенту заранее");
  {
    const rec = await store.get("quiz", "петрова|мария");
    assert.equal(rec.qs.length, 10); assert.equal(rec.qs.filter((x) => Quiz.BY_ID.get(x.id).pic).length, 4);
    assert.equal(new Set(rec.qs.map((x) => Quiz.BY_ID.get(x.id).topic)).size, 10, "темы не повторяются");
    const again = await call("quiz.start", { token: maria, promise: true });
    assert.deepEqual((await store.get("quiz", "петрова|мария")).qs, rec.qs, "повторный старт не меняет вопросы");
    assert.equal(again.i, 0);
    // Ответы: 7 верных, 1 неверный, 1 опоздание, 1 верный
    for (let i = 0; i < 10; i++) {
      const item = rec.qs[i], right = Quiz.correctIndex(item);
      if (i === 8) process.env.NOW_OVERRIDE = "2026-12-10T12:05:00+03:00"; // прошло 5 минут
      r = await call("quiz.answer", { token: maria, i, choice: i === 7 ? (right + 1) % 4 : right });
      assert.equal(r.last.correct, right);
      if (i === 8) { assert.equal(r.last.late, true); assert.equal(r.last.ok, false); } else assert.equal(r.last.ok, i !== 7);
      if (i === 0) {
        const dup = await call("quiz.answer", { token: maria, i: 0, choice: right });
        assert.equal(dup.stale, true); assert.equal(dup.i, 1, "повторный ответ не засчитывается дважды");
      }
    }
  }
  assert.equal(r.status, "done"); assert.equal(r.score, 8); assert.equal(r.review.length, 10);
  assert.equal(r.board[0].name, "Петрова Мария"); assert.equal(r.board[0].me, true); assert.equal(r.board[0].place, 1);
  r = await call("quiz.answer", { token: maria, i: 10, choice: 0 }); assert.equal(r.status, 400);
  r = await call("quiz.get", { token: oleg }); assert.equal(r.status, "new"); assert.equal(r.board.length, 1);
  assert.ok(!r.board[0].me && !r.review, "чужой разбор не виден");
  process.env.NOW_OVERRIDE = "2026-12-10T16:30:01+03:00";
  r = await call("quiz.start", { token: oleg, promise: true }); assert.equal(r.status, 403, "после 16:30 не начать");
  r = await call("quiz.get", { token: oleg }); assert.equal(r.state, "closed"); assert.equal(r.board.length, 1);
  { // дисквалификация (D.QUIZ_DQ): в конце таблицы, без места, даже с лучшим результатом
    await call("register", { last: "Кулагин", first: "Демон", pin: "135790" });
    await store.put({ pk: "quiz", sk: "кулагин|демон", qs: [], answers: [], done: true, score: 10, ms: 38300 });
    r = await call("quiz.get", { token: oleg }); assert.equal(r.board.length, 2);
    assert.equal(r.board[0].name, "Петрова Мария"); assert.equal(r.board[0].place, 1);
    assert.equal(r.board[1].name, "Кулагин Демон"); assert.equal(r.board[1].dq, "использование допинга"); assert.equal(r.board[1].place, undefined);
    await store.del("quiz", "кулагин|демон"); await store.del("user", "кулагин|демон");
  }

  // Кино-викторина: свой день (16 декабря), свой банк и своя таблица; дисквалификация первой викторины на неё не влияет
  {
    const Kino = require("./kino.js");
    assert.ok(Kino.Q.length >= 80, "в кино-викторине не меньше 80 вопросов");
    assert.equal(new Set(Kino.Q.map((q) => q.id)).size, Kino.Q.length, "id вопросов уникальны");
    for (const q of Kino.Q.filter((x) => x.img)) assert.ok(require("fs").existsSync(require("path").join(__dirname, "..", q.img)), q.img);
    for (const q of Kino.Q) { assert.equal(q.o.length, 4, q.id); assert.equal(new Set(q.o).size, 4, q.id); assert.ok(q.topic && q.q && q.fact, q.id); }
    r = await call("kino.get", { token: maria }); assert.equal(r.state, "soon"); assert.equal(r.status, "new");
    r = await call("kino.start", { token: maria, promise: true }); assert.equal(r.status, 403);
    process.env.NOW_OVERRIDE = "2026-12-16T11:00:00+03:00";
    r = await call("kino.start", { token: maria, promise: true });
    assert.equal(r.status, "running"); assert.equal(r.q.opts.length, 4);
    const rec = await store.get("kino", "петрова|мария");
    assert.equal(rec.qs.length, 10);
    assert.equal(rec.qs.filter((x) => Kino.BY_ID.get(x.id).img).length, 2, "2 настоящих кадра");
    assert.equal(rec.qs.filter((x) => Kino.BY_ID.get(x.id).pic).length, 1, "1 кадр из эмодзи");
    assert.equal(new Set(rec.qs.map((x) => Kino.BY_ID.get(x.id).topic)).size, 10, "фильмы не повторяются");
    for (let i = 0; i < 10; i++) r = await call("kino.answer", { token: maria, i, choice: Kino.correctIndex(rec.qs[i]) });
    assert.equal(r.status, "done"); assert.equal(r.score, 10); assert.equal(r.board.length, 1);
    r = await call("quiz.get", { token: maria }); assert.equal(r.score, 8, "первая викторина не тронута");
    process.env.NOW_OVERRIDE = "2026-12-16T16:30:01+03:00";
    r = await call("kino.start", { token: oleg, promise: true }); assert.equal(r.status, 403, "после 16:30 не начать");
    process.env.NOW_OVERRIDE = "2026-12-10T16:30:01+03:00";
  }

  // Комплимент по жребию
  r = await call("kompl.draw", { token: ivan }); assert.equal(r.status, 403, "до 17 декабря жребий закрыт");
  process.env.NOW_OVERRIDE = "2026-12-17T09:00:00+03:00";
  r = await call("kompl.get", { token: ivan }); assert.equal(r.open, true); assert.equal(r.draw, null); assert.deepEqual(r.people, []);
  r = await call("kompl.send", { token: ivan, to: mariaId, text: "Ты молодец" }); assert.equal(r.status, 400, "без жребия нельзя");
  r = await call("kompl.draw", { token: ivan }); assert.ok(r.draw && r.draw.id !== ivanId); assert.equal(r.mustDone, false);
  r = await call("kompl.draw", { token: ivan }); assert.equal(r.draw.id, (await store.get("kdraw", ivanId)).to, "жребий тянут один раз");
  // Дальше для определённости считаем, что Иван вытянул Марию
  await store.put({ ...(await store.get("kdraw", ivanId)), to: mariaId });
  const ivTo = mariaId, other = olegId;
  r = await call("kompl.send", { token: ivan, to: other, text: "Вне очереди" }); assert.equal(r.status, 400, "сначала обязательный");
  r = await call("kompl.send", { token: ivan, to: ivanId, text: "Я лучший" }); assert.equal(r.status, 400, "не себе");
  r = await call("kompl.send", { token: ivan, to: ivTo, text: "С тобой любая задача решается легко!" });
  assert.equal(r.mustDone, true); assert.equal(r.sent.length, 1); assert.equal(r.sent[0].must, true); assert.ok(r.people.length >= 2);
  r = await call("kompl.delete", { token: ivan, to: ivTo }); assert.equal(r.status, 400, "обязательный не удалить");
  r = await call("kompl.send", { token: ivan, to: other, text: "Спасибо за помощь с проектом" }); assert.equal(r.sent.length, 2);
  r = await call("kompl.send", { token: ivan, to: other, text: "Спасибо за помощь с проектом!" }); assert.equal(r.sent.length, 2, "один на пару — правка");
  const ivToTok = maria, otherTok = oleg;
  r = await call("kompl.get", { token: ivToTok });
  assert.equal(r.received.length, 1); assert.equal(r.received[0].must, true); assert.ok(r.received[0].text.includes("любая задача"));
  assert.ok(!JSON.stringify(r.received).match(/иванов|Иван|from|at"/), "автор комплимента не раскрывается");
  r = await call("kompl.get", { token: otherTok }); assert.equal(r.received[0].text, "Спасибо за помощь с проектом!"); assert.equal(r.received[0].must, false);
  r = await call("kompl.get", { token: admin }); assert.equal(r.received.length, 0, "чужие комплименты не видны");
  r = await ac("admin.users", { token: admin }); assert.equal(r.users.find((x) => x.id === ivanId).kompl, true);
  assert.ok(!JSON.stringify(r).includes("любая задача"), "администратор не видит текст");
  r = await call("kompl.delete", { token: ivan, to: other }); assert.equal(r.sent.length, 1);
  // Жребий старается никого не обделить: пока есть невытянутые, повторов нет
  const toks = [maria, oleg, admin], got = [ivTo];
  for (const tk of toks) { r = await call("kompl.draw", { token: tk }); got.push(r.draw.id); }
  assert.equal(new Set(got).size, got.length, "каждый вытянул нового человека");

  // «Оскар отдела»
  r = await call("oscar.get", { token: ivan }); assert.equal(r.state, "soon"); assert.ok(!r.results);
  r = await call("oscar.set", { token: ivan, picks: { deadline: mariaId } }); assert.equal(r.status, 403, "до 22 декабря закрыто");
  process.env.NOW_OVERRIDE = "2026-12-22T00:00:01+03:00";
  r = await call("oscar.get", { token: ivan }); assert.equal(r.state, "open"); assert.ok(!r.results, "итоги до закрытия не видны");
  assert.ok(!r.candidates.some((c) => c.id === ivanId), "себя в списке нет");
  r = await call("oscar.set", { token: ivan, picks: { deadline: ivanId } }); assert.equal(r.status, 400, "не за себя");
  r = await call("oscar.set", { token: ivan, picks: { nope: mariaId } }); assert.equal(r.status, 400, "нет номинации");
  r = await call("oscar.set", { token: ivan, picks: { deadline: "нет|такого" } }); assert.equal(r.status, 400);
  r = await call("oscar.set", { token: ivan, picks: { deadline: mariaId, memes: olegId, coffee: "" } });
  assert.deepEqual(r.my, { deadline: mariaId, memes: olegId }); assert.equal(r.voters, 1);
  r = await call("oscar.set", { token: oleg, picks: { deadline: mariaId, memes: ivanId } });
  r = await call("oscar.set", { token: maria, picks: { memes: olegId } });
  r = await call("oscar.set", { token: ivan, picks: { deadline: olegId, memes: olegId } }); assert.deepEqual(r.my, { deadline: olegId, memes: olegId }, "голос можно изменить");
  r = await call("oscar.get", { token: maria }); assert.equal(r.voters, 3); assert.deepEqual(r.my, { memes: olegId });
  assert.ok(!JSON.stringify(r).match(/picks|deadline/), "чужие голоса не видны");
  r = await ac("oscar.get", { token: admin }); assert.ok(r.results, "администратор видит итоги заранее");
  assert.equal(r.results.memes[0].name, "Сидоров-Белый Олег"); assert.equal(r.results.memes[0].votes, 2);
  r = await ac("admin.users", { token: admin }); assert.equal(r.users.find((x) => x.id === ivanId).oscar, true);
  assert.ok(!JSON.stringify(r).match(/deadline|memes/), "администратор не видит, кто за кого");
  r = await call("oscar.set", { token: maria, picks: {} }); assert.equal(r.voters, 2, "можно отозвать все голоса");
  r = await call("oscar.set", { token: maria, picks: { memes: olegId } });
  process.env.NOW_OVERRIDE = "2026-12-29T00:00:01+03:00";
  r = await call("oscar.get", { token: ivan }); assert.equal(r.state, "closed");
  assert.equal(r.results.memes[0].votes, 2); assert.equal(r.results.deadline.length, 2, "ничья: два номинанта по голосу");
  assert.deepEqual(r.results.zen, []); assert.ok(!JSON.stringify(r.results).match(/voter|uid|picks/));
  r = await call("oscar.set", { token: ivan, picks: { zen: mariaId } }); assert.equal(r.status, 403, "после закрытия нельзя");

  // Турнир по дартсу: в таблице все зарегистрированные, очки заносит только администратор
  r = await call("darts.get", { token: ivan });
  assert.ok(r.rows.some((x) => x.id === mariaId) && r.rows.some((x) => x.me && x.id === ivanId), "все участники в таблице");
  assert.ok(r.rows.every((x) => x.score === null)); assert.ok(!r.canEdit); assert.equal(r.throws, 20);
  r = await call("darts.set", { token: ivan, id: ivanId, score: 500 }); assert.equal(r.status, 403, "только администратор");
  r = await ac("darts.set", { token: admin, id: ivanId, score: 1201 }); assert.equal(r.status, 400, "больше 1200 не бывает");
  r = await ac("darts.set", { token: admin, id: ivanId, score: 12.5 }); assert.equal(r.status, 400);
  r = await ac("darts.set", { token: admin, id: "нет|такого", score: 10 }); assert.equal(r.status, 404);
  await ac("darts.set", { token: admin, id: ivanId, score: 410 });
  await ac("darts.set", { token: admin, id: mariaId, score: 410 });
  r = await ac("darts.set", { token: admin, id: olegId, score: "385" }); assert.ok(r.canEdit);
  assert.deepEqual(r.rows.slice(0, 3).map((x) => [x.score, x.place]), [[410, 1], [410, 1], [385, 3]], "ничья — одно место");
  assert.equal(r.played, 3);
  r = await ac("darts.set", { token: admin, id: olegId, score: null }); assert.equal(r.played, 2, "результат можно стереть");
  r = await call("darts.get", { token: maria }); assert.equal(r.rows[0].score, 410);
  const dartsNew = (await call("register", { last: "Дартсов", first: "Новичок", pin: "818181" }, "9.9.9.9")).token;
  r = await call("darts.get", { token: dartsNew }); assert.ok(r.rows.find((x) => x.me && x.score === null), "новый участник сразу в таблице");

  // День оглашения
  process.env.NOW_OVERRIDE = "2026-12-24T00:00:01+03:00";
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
  assert.ok(r.letters.every((l) => l.reply), "у каждого письма есть ответ Деда Мороза");
  assert.ok(r.letters.some((l) => l.reply.includes("целый мешок")), "в открытом ящике — ответ нейросети");
  r = await call("letter.set", { token: oleg, text: "Поздно" }); assert.equal(r.status, 403);

  console.log("Все проверки API пройдены");
})().catch((e) => { console.error(e); process.exit(1); });
