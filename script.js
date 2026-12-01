"use strict";

/* ===== Данные календаря ===== */
const YEAR = 2026;
const DM = "img/ded-moroz.svg";
const SN = "img/snegurochka.svg";

const WEEKS = [
  { emoji: "🎄", name: "Неделя 1", theme: "Разгон" },
  { emoji: "✂️", name: "Неделя 2", theme: "Мастерская" },
  { emoji: "☕", name: "Неделя 3", theme: "Тепло" },
  { emoji: "🚂", name: "Неделя 4", theme: "Финишная прямая" },
  { emoji: "🥂", name: "Последние дни", theme: "Финал" },
];

const DAYS = [
  { d: 1, w: 0, emoji: "🎶", title: "Старт",
    text: "Вешаем календарь и гирлянду. Каждый добавляет одну песню в общий новогодний плейлист, и с этого дня он тихо играет в кабинете.",
    prep: "Одна любимая новогодняя песня для плейлиста" },
  { d: 2, w: 0, emoji: "✉️", img: [DM], title: "Письмо Деду Морозу",
    text: "Каждый пишет письмо Деду Морозу: одно желание для себя и одно для всего Центра на 2027 год. Письма опускаем в почтовый ящик Деда Мороза, а на финале он анонимно зачитает самые интересные.",
    prep: "Конверты, бумага и коробка — «почтовый ящик Деда Мороза»" },
  { d: 3, w: 0, emoji: "🍊", title: "Мандариновая дегустация вслепую",
    text: "Пробуем 3–4 сорта, угадываем страну и выбираем чемпиона.",
    prep: "3–4 сорта мандаринов, повязка на глаза" },
  { d: 4, w: 0, emoji: "📸", title: "День фотографий", photos: true,
    text: "Делаем индивидуальные и групповые фото. Обрабатываем их ИИ и загружаем готовые снимки сюда, в общий альбом, а потом голосуем за самое понравившееся.",
    prep: "Праздничный образ для фото и идея, как обработать снимок с помощью ИИ" },

  { d: 7, w: 1, emoji: "❄️", title: "Снежинки",
    text: "В обед каждый вырезает свою снежинку и клеит её на окно.",
    prep: "Бумага и ножницы" },
  { d: 8, w: 1, emoji: "👶", title: "«Угадай, кто это»",
    text: "Каждый присылает своё детское фото с новогоднего утренника, все угадывают.",
    prep: "Прислать организатору детское фото с утренника" },
  { d: 9, w: 1, emoji: "🏰", img: [DM], title: "Викторина «Вотчина Деда Мороза»",
    text: "За обедом смотрим короткую видеоэкскурсию по Великому Устюгу, а потом устраиваем викторину о Деде Морозе и Снегурочке: откуда они родом, как их встречают в разных городах и какие у них традиции.",
    prep: "Видеоэкскурсия и 10 вопросов для викторины" },
  { d: 10, w: 1, emoji: "🎄", title: "Именная ёлка",
    text: "Расписываем прозрачные шары и вешаем на ёлку или пихтовые ветки.",
    prep: "Прозрачные шары, маркеры по стеклу" },
  { d: 11, w: 1, emoji: "🧶", title: "День новогоднего свитера",
    text: "Приходим в самом праздничном или самом нелепом свитере, голосуем за лучший.",
    prep: "Самый праздничный (или самый нелепый) свитер" },

  { d: 14, w: 2, emoji: "🏆", title: "Доска итогов",
    text: "Каждый клеит стикер «Чем я горжусь в 2026 году».",
    prep: "Стикеры, маркеры, свободная доска" },
  { d: 15, w: 2, emoji: "🍫", title: "Бар горячего шоколада",
    text: "Какао, маршмеллоу, сливки, корица.",
    prep: "Какао, маршмеллоу, сливки, корица" },
  { d: 16, w: 2, emoji: "💌", title: "Комплимент по жребию",
    text: "Тянем имя коллеги и пишем ему анонимный тёплый комплимент на открытке.",
    prep: "Открытки и шапка с именами" },
  { d: 17, w: 2, emoji: "🍵", title: "Чайная дегустация",
    text: "Каждый приносит необычный чай, выбираем «чай года».",
    prep: "Пачка необычного чая" },
  { d: 18, w: 2, emoji: "🎬", title: "Кинообед",
    text: "За обедом смотрим фрагмент «Иронии судьбы» или «Чародеев», потом викторина по цитатам.",
    prep: "Фрагмент фильма и вопросы для викторины" },

  { d: 21, w: 3, emoji: "🏅", title: "Номинации «Оскар отдела»",
    text: "Придумываем шуточные номинации («Самый стойкий к совещаниям», «Повелитель дедлайнов»), голосуем анонимно.",
    prep: "Список номинаций и коробка для голосования" },
  { d: 22, w: 3, emoji: "🍷", title: "Глинтвейн-день",
    text: "Безалкогольный глинтвейн весь день греется в мультиварке.",
    prep: "Мультиварка, виноградный сок, специи, апельсин" },
  { d: 23, w: 3, emoji: "🗳️", img: [DM, SN], title: "Выбираем Деда Мороза и Снегурочку",
    text: "Тайным голосованием выбираем коллег, которые станут Дедом Морозом и Снегурочкой. Остальные помогают собрать костюмы, посох и мешок подарков.",
    prep: "Бюллетени, коробка для голосования, костюмы Деда Мороза и Снегурочки" },
  { d: 24, w: 3, emoji: "🥠", title: "Печенье с предсказаниями",
    text: "Шуточные предсказания про работу отдела.",
    prep: "Печенье и заготовленные предсказания" },
  { d: 25, w: 3, emoji: "🎁", img: [DM, SN], title: "Подарки из мешка Деда Мороза",
    text: "Дед Мороз и Снегурочка обходят кабинеты с мешком сладких подарков. Чтобы получить подарок, нужно рассказать стишок, спеть песенку или загадать загадку.",
    prep: "Сладкие подарки на каждого и большой мешок" },

  { d: 28, w: 4, emoji: "✍️", title: "Открытки от руки",
    text: "Каждый пишет каждому коллеге по одной строчке пожелания.",
    prep: "Открытки по числу коллег" },
  { d: 29, w: 4, emoji: "🥂", title: "Большой новогодний финал", final: true,
    text: "Объединяем всё в один большой финал:",
    list: [
      "ностальгический стол: оливье в стаканчиках, шуба в рюмках, бутерброды со шпротами;",
      "тост детским шампанским;",
      "вручение «Оскаров отдела»;",
      "раздача открыток, написанных накануне, и записок с пожеланиями из корзины;",
      "общий лотерейный билет вскладчину;",
      "Дед Мороз и Снегурочка зачитывают письма из почтового ящика и поздравляют всех с Новым годом.",
    ],
    prep: "Продукты для стола, детское шампанское, деньги на лотерейный билет, костюмы Деда Мороза и Снегурочки" },
  { d: 30, w: 4, emoji: "🍊", title: "Тихий последний день",
    text: "Без мероприятий: доедаем мандарины, дописываем дела и разъезжаемся пораньше, если получится. Если захочется, можно открыть один из «джокеров»." },
];

/* ===== Утилиты ===== */
const $ = (s) => document.querySelector(s);
const WD = ["вс", "пн", "вт", "ср", "чт", "пт", "сб"];
const WD_FULL = ["воскресенье", "понедельник", "вторник", "среда", "четверг", "пятница", "суббота"];
const dateOf = (day) => new Date(YEAR, 11, day.d);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

const store = {
  get(k, def) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : def; } catch { return def; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* хранилище недоступно */ } },
};

// «Сегодня» можно подменить для проверки: ?date=2026-12-09
function getToday() {
  const q = new URLSearchParams(location.search).get("date");
  if (q && /^\d{4}-\d{2}-\d{2}$/.test(q)) {
    const [y, m, d] = q.split("-").map(Number);
    return new Date(y, m - 1, d);
  }
  const n = new Date();
  return new Date(n.getFullYear(), n.getMonth(), n.getDate());
}
const TODAY = getToday();
const ALT = { [DM]: "Дед Мороз", [SN]: "Снегурочка" };
const iconHtml = (day, cls) => day.img
  ? `<span class="${cls} chars">${day.img.map((src) => `<img src="${src}" alt="${ALT[src]}">`).join("")}</span>`
  : `<span class="${cls}">${day.emoji}</span>`;
const sameDay = (a, b) => a.getTime() === b.getTime();
const stateOf = (day) => {
  const t = dateOf(day);
  return sameDay(t, TODAY) ? "today" : t < TODAY ? "past" : "future";
};

let joined = new Set(store.get("aiict-joined", []));

/* ===== Сегодня ===== */
function renderToday() {
  const el = $("#today");
  const today = DAYS.find((d) => stateOf(d) === "today");
  const next = DAYS.find((d) => stateOf(d) === "future");
  const fmt = (d) => `${WD_FULL[dateOf(d).getDay()]}, ${d.d} декабря`;
  let html = "";

  if (today) {
    html += `<p class="label">Сегодня · ${fmt(today)}</p>
      ${iconHtml(today, "big-emoji")}
      <h3>${esc(today.title)}</h3>
      <p>${esc(today.text)}</p>
      ${today.list ? `<ul>${today.list.map((i) => `<li>${esc(i)}</li>`).join("")}</ul>` : ""}
      <button class="ghost" data-open="${today.d}">Подробнее</button>`;
  } else if (TODAY < dateOf(DAYS[0])) {
    html += `<p class="label">Скоро старт</p><div class="big-emoji">🎄</div>
      <h3>Календарь начнётся 1 декабря</h3><p class="muted">Каждый рабочий день — новое маленькое событие.</p>`;
  } else if (!next) {
    html += `<p class="label">Календарь завершён</p><div class="big-emoji">🎆</div>
      <h3>С Новым 2027 годом!</h3><p class="muted">Спасибо, что были с нами весь декабрь. Капсулу времени откроем через год.</p>`;
  } else {
    html += `<p class="label">Сегодня выходной</p><div class="big-emoji">☃️</div>
      <h3>Отдыхаем!</h3><p class="muted">Следующее событие уже ждёт.</p>`;
  }

  if (next) {
    html += `<div class="next">Дальше: <b>${fmt(next)}</b> — ${next.emoji} ${esc(next.title)}
      ${next.prep ? `<br><span class="muted">Подготовить: ${esc(next.prep)}</span>` : ""}</div>`;
  }
  el.innerHTML = html;
}

/* ===== Календарь ===== */
function renderCalendar() {
  const root = $("#calendar");
  root.innerHTML = WEEKS.map((w, i) => {
    const days = DAYS.filter((d) => d.w === i);
    return `<section class="week" aria-label="${esc(w.name)}">
      <div class="week-head"><span class="w-emoji">${w.emoji}</span><h2>${esc(w.name)}</h2><span class="w-theme">«${esc(w.theme)}»</span></div>
      <div class="days">${days.map(dayCard).join("")}</div>
    </section>`;
  }).join("");
}

function dayCard(day) {
  const st = stateOf(day);
  const isJoined = joined.has(day.d);
  const mark = isJoined ? "✓" : "";
  const cls = ["day", `is-${st}`, day.final ? "is-final" : "", isJoined ? "joined" : ""].join(" ");
  return `<button class="${cls}" id="day-${day.d}" data-open="${day.d}" aria-label="${day.d} декабря: ${esc(day.title)}">
    <div class="date"><b>${day.d}</b><small>${WD[dateOf(day).getDay()]}</small></div>
    <div><div class="title">${iconHtml(day, "t-icon")}${esc(day.title)}</div><div class="teaser">${esc(day.text)}</div></div>
    <div class="mark" aria-hidden="true">${mark}</div>
  </button>`;
}

/* ===== Карточка дня ===== */
function openDay(n) {
  const day = DAYS.find((d) => d.d === n);
  if (!day) return;
  const isJoined = joined.has(day.d);
  $("#sheetBody").innerHTML = `
    <p class="s-date">${WD_FULL[dateOf(day).getDay()]}, ${day.d} декабря · ${esc(WEEKS[day.w].theme)}</p>
    ${iconHtml(day, "s-emoji")}
    <h3>${esc(day.title)}</h3>
    <p>${esc(day.text)}</p>
    ${day.list ? `<ul>${day.list.map((i) => `<li>${esc(i)}</li>`).join("")}</ul>` : ""}
    ${day.prep ? `<div class="prep"><b>Что подготовить:</b> ${esc(day.prep)}</div>` : ""}
    ${day.photos ? albumHtml(day) : ""}
    <div class="actions">
      <button class="btn ${isJoined ? "joined" : ""}" data-join="${day.d}">${isJoined ? "✓ Я участвую" : "Буду участвовать"}</button>
      <button class="btn secondary" data-ics="${day.d}">📅 В календарь</button>
    </div>`;
  const dlg = $("#sheet");
  if (!dlg.open) dlg.showModal();
  if (day.photos) loadAlbum(day.d);
}

function toggleJoin(n) {
  joined.has(n) ? joined.delete(n) : joined.add(n);
  store.set("aiict-joined", [...joined]);
  renderCalendar();
  renderProgress();
  openDay(n);
}

function renderProgress() {
  const total = DAYS.length;
  const count = DAYS.filter((d) => joined.has(d.d)).length;
  $("#progressText").textContent = count
    ? `Вы отметились в ${count} из ${total} событий`
    : `${total} событий за декабрь. Отмечайте, где участвуете, — откройте любой день.`;
  $("#progressBar").style.width = `${Math.round((count / total) * 100)}%`;
}

/* ===== Фотоальбом =====
   Фото хранятся в том же бакете Yandex Object Storage, в папке photos/<день>/.
   Загрузка и просмотр идут напрямую в хранилище (настройка бакета — в README). */
const BUCKET = (location.hostname.match(/^(.+)\.website\.yandexcloud\.net$/) || [])[1] || "aiict-new-year";
const STORAGE = `https://storage.yandexcloud.net/${BUCKET}`;
const MAX_SIDE = 2560;

function albumHtml(day) {
  return `<section class="album" data-album="${day.d}">
    <div class="album-head"><b>📷 Альбом и голосование</b><span class="muted" id="albumCount"></span></div>
    <label class="btn upload">⬆️ Загрузить фото
      <input type="file" accept="image/*" multiple data-upload="${day.d}" hidden>
    </label>
    <p class="muted small" id="albumStatus">Можно выбрать сразу несколько готовых фото.</p>
    <div class="gallery" id="gallery"></div>
  </section>`;
}

// Список объектов по префиксу (с постраничной выдачей)
async function listObjects(prefix) {
  const out = [];
  let token = "";
  do {
    const q = `list-type=2&prefix=${encodeURIComponent(prefix)}&max-keys=1000` +
      (token ? `&continuation-token=${encodeURIComponent(token)}` : "");
    const res = await fetch(`${STORAGE}?${q}`, { cache: "no-store" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const xml = new DOMParser().parseFromString(await res.text(), "application/xml");
    for (const c of xml.getElementsByTagName("Contents")) {
      out.push({
        key: c.getElementsByTagName("Key")[0].textContent,
        time: c.getElementsByTagName("LastModified")[0]?.textContent || "",
      });
    }
    const next = xml.getElementsByTagName("NextContinuationToken")[0];
    token = xml.getElementsByTagName("IsTruncated")[0]?.textContent === "true" && next ? next.textContent : "";
  } while (token);
  return out;
}

/* Голосование: голос — пустой объект votes/<день>/<id участника>/<имя фото>.
   У каждого участника засчитывается только последний голос. */
function voterId() {
  let id = store.get("aiict-voter", "");
  if (!id) { id = Date.now().toString(36) + Math.random().toString(36).slice(2, 10); store.set("aiict-voter", id); }
  return id;
}

async function loadVotes(n) {
  const latest = new Map(); // участник -> { photo, time }
  for (const { key, time } of await listObjects(`votes/${n}/`)) {
    const [, , voter, photo] = key.split("/");
    if (!voter || !photo) continue;
    const prev = latest.get(voter);
    if (!prev || time >= prev.time) latest.set(voter, { photo, time });
  }
  const counts = new Map();
  for (const { photo } of latest.values()) counts.set(photo, (counts.get(photo) || 0) + 1);
  return { counts, mine: latest.get(voterId())?.photo || "" };
}

async function loadAlbum(n) {
  const gal = $("#gallery");
  if (!gal) return;
  try {
    const [objs, votes] = await Promise.all([
      listObjects(`photos/${n}/`),
      loadVotes(n).catch(() => ({ counts: new Map(), mine: "" })),
    ]);
    if (!$("#gallery")) return;
    const photos = objs.map((o) => o.key.split("/").pop()).filter((k) => /\.(jpe?g|png|webp)$/i.test(k));
    const { counts, mine } = votes;
    const top = Math.max(0, ...photos.map((p) => counts.get(p) || 0));
    // Лидеры голосования — первыми, остальные — от новых к старым
    photos.sort((a, b) => (counts.get(b) || 0) - (counts.get(a) || 0) || b.localeCompare(a));
    $("#albumCount").textContent = photos.length ? `${photos.length} фото` : "";
    gal.innerHTML = photos.length
      ? photos.map((p) => {
        const url = `${STORAGE}/photos/${n}/${encodeURIComponent(p)}`;
        const c = counts.get(p) || 0;
        const leader = top > 0 && c === top;
        return `<figure class="${leader ? "leader" : ""}">
          <a href="${url}" target="_blank" rel="noopener"><img src="${url}" alt="" loading="lazy"></a>
          ${leader ? `<span class="crown" title="Лидер голосования">🏆</span>` : ""}
          <button class="vote ${p === mine ? "mine" : ""}" data-vote="${n}" data-photo="${esc(p)}"
            aria-label="${p === mine ? "Ваш голос" : "Голосовать за это фото"}">${p === mine ? "♥" : "♡"} ${c}</button>
        </figure>`;
      }).join("")
      : `<p class="muted small">Пока пусто — загрузите первое фото!</p>`;
    if (photos.length) {
      $("#albumStatus").textContent = mine
        ? "Ваш голос учтён. Можно передумать — нажмите ♡ на другом фото."
        : "Голосуйте за самое понравившееся фото — нажмите ♡. Один голос на человека.";
    }
  } catch {
    gal.innerHTML = `<p class="muted small">Альбом сейчас недоступен. Проверьте интернет и попробуйте позже.</p>`;
  }
}

async function vote(n, photo, btn) {
  btn.disabled = true;
  try {
    const res = await fetch(`${STORAGE}/votes/${n}/${voterId()}/${encodeURIComponent(photo)}`, {
      method: "PUT", body: "", headers: { "Content-Type": "text/plain" },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    await loadAlbum(n);
  } catch {
    btn.disabled = false;
    if ($("#albumStatus")) $("#albumStatus").textContent = "Не удалось проголосовать, попробуйте ещё раз.";
  }
}

// Уменьшаем большие снимки, чтобы загрузка шла быстро; маленькие отправляем как есть
async function prepareImage(file) {
  const web = /^image\/(jpeg|png|webp)$/.test(file.type);
  if (!file.type.startsWith("image/")) throw new Error("Это не изображение");
  let bmp = null;
  try { bmp = await createImageBitmap(file); } catch { /* формат не читается браузером */ }
  if (!bmp) {
    if (web) return file;
    throw new Error("Формат не поддерживается, сохраните фото как JPG или PNG");
  }
  const scale = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height));
  if (web && scale === 1 && file.size < 4e6) return file;
  const c = document.createElement("canvas");
  c.width = Math.round(bmp.width * scale);
  c.height = Math.round(bmp.height * scale);
  c.getContext("2d").drawImage(bmp, 0, 0, c.width, c.height);
  return new Promise((ok, fail) => c.toBlob((b) => (b ? ok(b) : fail(new Error("Не удалось обработать фото"))), "image/jpeg", 0.9));
}

async function uploadPhotos(n, files) {
  const status = $("#albumStatus");
  let done = 0, failed = 0;
  for (const file of files) {
    status.textContent = `Загружаю ${done + failed + 1} из ${files.length}…`;
    try {
      const blob = await prepareImage(file);
      const ext = { "image/png": "png", "image/webp": "webp" }[blob.type] || "jpg";
      const key = `photos/${n}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
      const res = await fetch(`${STORAGE}/${key}`, {
        method: "PUT", body: blob, headers: { "Content-Type": blob.type || "image/jpeg" },
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      done++;
    } catch (err) {
      console.warn("Фото не загружено:", file.name, err);
      failed++;
    }
  }
  await loadAlbum(n);
  if ($("#albumStatus")) {
    $("#albumStatus").textContent = failed
      ? `Загружено ${done} из ${files.length}. Не получилось: ${failed} — попробуйте ещё раз или другой формат (JPG, PNG).`
      : `Готово! Загружено фото: ${done}. Теперь можно голосовать ♡`;
  }
}

document.addEventListener("change", (e) => {
  const input = e.target.closest("[data-upload]");
  if (!input || !input.files.length) return;
  uploadPhotos(Number(input.dataset.upload), [...input.files]);
  input.value = "";
});

/* ===== Экспорт в календарь (.ics) ===== */
function icsEscape(s) { return String(s).replace(/\\/g, "\\\\").replace(/([,;])/g, "\\$1").replace(/\n/g, "\\n"); }
function ymd(dt) { return `${dt.getFullYear()}${String(dt.getMonth() + 1).padStart(2, "0")}${String(dt.getDate()).padStart(2, "0")}`; }
function buildIcs(days) {
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//AIICT//Advent Calendar//RU", "CALSCALE:GREGORIAN",
    "X-WR-CALNAME:Адвент-календарь ИИЦТ"];
  const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d+/, "");
  for (const day of days) {
    const start = dateOf(day);
    const end = new Date(YEAR, 11, day.d + 1);
    const desc = [day.text, ...(day.list || []).map((i) => "• " + i), day.prep ? "Что подготовить: " + day.prep : ""]
      .filter(Boolean).join("\n");
    lines.push("BEGIN:VEVENT", `UID:aiict-${YEAR}-12-${day.d}@aiict`, `DTSTAMP:${stamp}`,
      `DTSTART;VALUE=DATE:${ymd(start)}`, `DTEND;VALUE=DATE:${ymd(end)}`,
      `SUMMARY:${icsEscape(day.emoji + " " + day.title)}`, `DESCRIPTION:${icsEscape(desc)}`, "END:VEVENT");
  }
  lines.push("END:VCALENDAR");
  return lines.join("\r\n");
}
function downloadIcs(days, name) {
  const blob = new Blob([buildIcs(days)], { type: "text/calendar;charset=utf-8" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

/* ===== События интерфейса ===== */
document.addEventListener("click", (e) => {
  const t = e.target.closest("[data-open],[data-join],[data-ics],[data-vote]");
  if (!t) return;
  if (t.dataset.vote) vote(Number(t.dataset.vote), t.dataset.photo, t);
  else if (t.dataset.open) openDay(Number(t.dataset.open));
  else if (t.dataset.join) toggleJoin(Number(t.dataset.join));
  else if (t.dataset.ics) downloadIcs([DAYS.find((d) => d.d === Number(t.dataset.ics))], `aiict-${t.dataset.ics}-dec.ics`);
});
$("#icsAll").addEventListener("click", () => downloadIcs(DAYS, "aiict-advent-2026.ics"));
$("#sheet").addEventListener("click", (e) => { if (e.target === e.currentTarget) e.currentTarget.close(); });

// Подсветка вкладки в мобильной панели
const tabs = [...document.querySelectorAll(".tabbar a")];
function setTab(name) { tabs.forEach((a) => a.classList.toggle("active", a.dataset.tab === name)); }
tabs.forEach((a) => a.addEventListener("click", () => setTab(a.dataset.tab)));
window.addEventListener("scroll", () => {
  const finalTop = $("#day-29")?.getBoundingClientRect().top ?? Infinity;
  const calTop = $("#calendar").getBoundingClientRect().top;
  setTab(finalTop < innerHeight * 0.5 ? "final" : calTop < innerHeight * 0.3 ? "calendar" : "today");
}, { passive: true });

/* ===== Обратный отсчёт ===== */
const NY = new Date(YEAR + 1, 0, 1);
const pad = (n) => String(n).padStart(2, "0");
function tick() {
  const s = Math.max(0, Math.floor((NY - new Date()) / 1000));
  $("#cd-d").textContent = Math.floor(s / 86400);
  $("#cd-h").textContent = pad(Math.floor(s / 3600) % 24);
  $("#cd-m").textContent = pad(Math.floor(s / 60) % 60);
  $("#cd-s").textContent = pad(s % 60);
}

/* ===== Установка как приложение ===== */
let installEvt = null;
window.addEventListener("beforeinstallprompt", (e) => {
  e.preventDefault();
  installEvt = e;
  $("#installBtn").hidden = false;
});
$("#installBtn").addEventListener("click", async () => {
  if (!installEvt) return;
  installEvt.prompt();
  await installEvt.userChoice;
  installEvt = null;
  $("#installBtn").hidden = true;
});
const isIos = /iphone|ipad|ipod/i.test(navigator.userAgent);
const standalone = window.matchMedia("(display-mode: standalone)").matches || navigator.standalone;
if (isIos && !standalone && !store.get("aiict-ios-hint", false)) $("#iosHint").hidden = false;
$("#iosHintClose").addEventListener("click", () => { $("#iosHint").hidden = true; store.set("aiict-ios-hint", true); });

if ("serviceWorker" in navigator && location.protocol === "https:") {
  navigator.serviceWorker.register("sw.js").catch(() => {});
}

/* ===== Снегопад ===== */
function startSnow() {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const c = $("#snow");
  const ctx = c.getContext("2d");
  let flakes = [];
  function resize() {
    c.width = innerWidth;
    c.height = innerHeight;
    flakes = Array.from({ length: Math.min(140, innerWidth / 8) }, () => ({
      x: Math.random() * c.width, y: Math.random() * c.height,
      r: Math.random() * 2.2 + 0.5, v: Math.random() * 0.7 + 0.25, p: Math.random() * 6.28,
    }));
  }
  function draw() {
    ctx.clearRect(0, 0, c.width, c.height);
    ctx.fillStyle = "rgba(255,255,255,.75)";
    for (const f of flakes) {
      f.y += f.v; f.p += 0.01; f.x += Math.sin(f.p) * 0.35;
      if (f.y > c.height) { f.y = -5; f.x = Math.random() * c.width; }
      ctx.beginPath(); ctx.arc(f.x, f.y, f.r, 0, 6.283); ctx.fill();
    }
    requestAnimationFrame(draw);
  }
  addEventListener("resize", resize);
  resize();
  draw();
}

/* ===== Запуск ===== */
renderToday();
renderCalendar();
renderProgress();
tick();
setInterval(tick, 1000);
startSnow();
